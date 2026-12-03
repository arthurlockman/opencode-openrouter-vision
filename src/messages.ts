export interface MediaSourceBase64 {
  readonly type: "base64"
  readonly data: string
  readonly mediaType?: string
}

export interface MediaSourceBytes {
  readonly type: "bytes"
  readonly data: Uint8Array
  readonly mediaType?: string
}

export interface MediaSourceURL {
  readonly type: "url"
  readonly url: string
  readonly mediaType?: string
}

export interface MediaSourceRef {
  readonly type: "ref"
  readonly mediaType?: string
}

export type MediaSource = MediaSourceBase64 | MediaSourceBytes | MediaSourceURL | MediaSourceRef

export interface MediaAsset {
  readonly source?: MediaSource
  readonly mediaType?: string
  readonly inline?: () => { readonly mime: string; readonly base64: string; readonly dataUrl: string } | undefined
}

export interface MediaPart {
  readonly type: "media"
  readonly media: MediaAsset
  readonly filename?: string
}

export interface FileContent {
  readonly type: "file"
  readonly uri: string
  readonly mime: string
  readonly name?: string | null
}

export interface TextContent {
  readonly type: "text"
  readonly text: string
}

export interface ToolResultPart {
  readonly type: "tool-result"
  readonly result?: {
    readonly type?: string
    readonly value?: unknown
  }
}

export interface MessageLike {
  readonly role?: string
  readonly content?: unknown
}

export interface ImageInput {
  readonly mime: string
  readonly name?: string
  /** A data: URL or an HTTPS URL accepted by OpenRouter. */
  readonly url: string
  /** Stable material used to derive the cache key; never logged. */
  readonly cacheMaterial: string
  readonly origin: "attachment" | "tool"
}

export type ImageExtraction =
  | { readonly type: "image"; readonly image: ImageInput }
  | { readonly type: "unsupported"; readonly reason: string }

export const SUPPORTED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"])

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function isMediaPart(value: unknown): value is MediaPart {
  return isRecord(value) && value.type === "media" && isRecord(value.media)
}

export function isToolResultPart(value: unknown): value is ToolResultPart {
  return isRecord(value) && value.type === "tool-result"
}

export function isFileContent(value: unknown): value is FileContent {
  return isRecord(value) && value.type === "file" && typeof value.uri === "string" && typeof value.mime === "string"
}

export function isImageMime(mime: string): boolean {
  return mime.toLowerCase().startsWith("image/")
}

function base64Bytes(base64: string): number {
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding)
}

function dataURLMime(url: string): string | undefined {
  return /^data:([^;,]+)[^,]*,/i.exec(url)?.[1]?.toLowerCase()
}

function dataURLBase64(url: string): string | undefined {
  return /^data:[^;,]+(?:;[^,]*)?;base64,(.*)$/is.exec(url)?.[1]
}

function checkSize(mime: string, bytes: number | undefined, maxImageBytes: number): ImageExtraction | undefined {
  if (bytes === undefined || bytes <= maxImageBytes) return undefined
  return {
    type: "unsupported",
    reason: `the ${mime} image is ${bytes} bytes, exceeding the configured ${maxImageBytes}-byte limit`,
  }
}

function fromURL(
  url: string,
  declaredMime: string | undefined,
  source: ImageInput["origin"],
  name: string | undefined,
  maxImageBytes: number,
): ImageExtraction {
  if (url.startsWith("data:")) {
    const mime = (dataURLMime(url) ?? declaredMime)?.toLowerCase()
    if (!mime || !isImageMime(mime)) return { type: "unsupported", reason: "the data URL is not an image" }
    if (!SUPPORTED_IMAGE_MIMES.has(mime)) {
      return { type: "unsupported", reason: `unsupported image type ${mime}` }
    }
    const base64 = dataURLBase64(url)
    if (!base64) return { type: "unsupported", reason: "only base64 image data URLs are supported" }
    const tooLarge = checkSize(mime, base64Bytes(base64), maxImageBytes)
    if (tooLarge) return tooLarge
    return {
      type: "image",
      image: { mime, name, url, cacheMaterial: `${mime}\0${base64}`, origin: source },
    }
  }

  if (url.startsWith("https://")) {
    const mime = declaredMime?.toLowerCase()
    if (mime && !SUPPORTED_IMAGE_MIMES.has(mime)) {
      return { type: "unsupported", reason: `unsupported image type ${mime}` }
    }
    return {
      type: "image",
      image: {
        mime: mime ?? "image/*",
        name,
        url,
        cacheMaterial: `${mime ?? "image/*"}\0${url}`,
        origin: source,
      },
    }
  }

  return { type: "unsupported", reason: "only inline image data and HTTPS image URLs are supported" }
}

export function extractMediaImage(
  part: MediaPart,
  maxImageBytes: number,
  origin: ImageInput["origin"] = "attachment",
): ImageExtraction {
  const media = part.media
  const source = media.source
  const declaredMime = (media.mediaType ?? source?.mediaType)?.toLowerCase()
  const name = part.filename

  if (declaredMime && !isImageMime(declaredMime)) {
    return { type: "unsupported", reason: `not an image (${declaredMime})` }
  }

  if (source?.type === "base64") {
    const mime = (source.mediaType ?? declaredMime)?.toLowerCase()
    if (!mime || !SUPPORTED_IMAGE_MIMES.has(mime)) {
      return { type: "unsupported", reason: `unsupported image type ${mime ?? "unknown"}` }
    }
    const tooLarge = checkSize(mime, base64Bytes(source.data), maxImageBytes)
    if (tooLarge) return tooLarge
    return {
      type: "image",
      image: {
        mime,
        name,
        url: `data:${mime};base64,${source.data}`,
        cacheMaterial: `${mime}\0${source.data}`,
        origin,
      },
    }
  }

  if (source?.type === "bytes") {
    const mime = (source.mediaType ?? declaredMime)?.toLowerCase()
    if (!mime || !SUPPORTED_IMAGE_MIMES.has(mime)) {
      return { type: "unsupported", reason: `unsupported image type ${mime ?? "unknown"}` }
    }
    const tooLarge = checkSize(mime, source.data.byteLength, maxImageBytes)
    if (tooLarge) return tooLarge
    const base64 = Buffer.from(source.data).toString("base64")
    return {
      type: "image",
      image: {
        mime,
        name,
        url: `data:${mime};base64,${base64}`,
        cacheMaterial: `${mime}\0${base64}`,
        origin,
      },
    }
  }

  if (source?.type === "url") return fromURL(source.url, source.mediaType ?? declaredMime, origin, name, maxImageBytes)

  const inline = media.inline?.()
  if (inline) {
    const tooLarge = checkSize(inline.mime, base64Bytes(inline.base64), maxImageBytes)
    if (tooLarge) return tooLarge
    return {
      type: "image",
      image: {
        mime: inline.mime,
        name,
        url: inline.dataUrl,
        cacheMaterial: `${inline.mime}\0${inline.base64}`,
        origin,
      },
    }
  }

  return { type: "unsupported", reason: "the image bytes are not available to the vision plugin" }
}

export function extractFileImage(
  file: FileContent,
  maxImageBytes: number,
  origin: ImageInput["origin"] = "tool",
): ImageExtraction {
  if (!isImageMime(file.mime)) return { type: "unsupported", reason: `not an image (${file.mime})` }
  return fromURL(file.uri, file.mime, origin, file.name ?? undefined, maxImageBytes)
}
