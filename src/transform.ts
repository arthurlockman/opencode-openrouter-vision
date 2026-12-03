import {
  extractFileImage,
  extractMediaImage,
  isFileContent,
  isImageMime,
  isMediaPart,
  isToolResultPart,
  type ImageExtraction,
  type ImageInput,
} from "./messages.js"
import { formatDescription, formatFailure, formatOmitted, type DescriptionSource } from "./prompt.js"

export interface TransformOptions {
  readonly modelLabel: string
  readonly maxImages: number
  readonly maxImageBytes: number
  /** Returns an already-cached description, if one exists. Cached images do not consume the request budget. */
  readonly lookup?: (image: ImageInput) => Promise<string | undefined>
  readonly describe: (image: ImageInput) => Promise<string>
}

export interface TransformStats {
  images: number
  described: number
  cached: number
  failed: number
  omitted: number
}

function sourceFor(name: string | undefined, origin: DescriptionSource["origin"]): DescriptionSource {
  return { name, origin }
}

function mediaIsImage(part: Parameters<typeof extractMediaImage>[0]): boolean {
  const mime = part.media.mediaType ?? part.media.source?.mediaType
  return mime !== undefined && isImageMime(mime)
}

export async function replaceImages(
  messages: unknown,
  options: TransformOptions,
): Promise<TransformStats> {
  const stats: TransformStats = { images: 0, described: 0, cached: 0, failed: 0, omitted: 0 }
  if (!Array.isArray(messages)) return stats
  let attempted = 0

  const replace = async (
    content: unknown[],
    index: number,
    source: DescriptionSource,
    extract: () => ImageExtraction,
  ) => {
    stats.images++
    const extracted = extract()
    if (extracted.type === "unsupported") {
      content[index] = {
        type: "text",
        text: formatFailure(source, options.modelLabel, extracted.reason),
      }
      stats.failed++
      return
    }

    const cached = await options.lookup?.(extracted.image).catch(() => undefined)
    if (cached !== undefined) {
      content[index] = {
        type: "text",
        text: formatDescription(source, options.modelLabel, cached),
      }
      stats.described++
      stats.cached++
      return
    }

    if (attempted >= options.maxImages) {
      content[index] = { type: "text", text: formatOmitted(source, options.maxImages) }
      stats.omitted++
      return
    }
    attempted++

    try {
      const description = await options.describe(extracted.image)
      content[index] = {
        type: "text",
        text: formatDescription(source, options.modelLabel, description),
      }
      stats.described++
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      content[index] = {
        type: "text",
        text: formatFailure(source, options.modelLabel, reason),
      }
      stats.failed++
    }
  }

  const processToolResult = async (part: unknown) => {
    if (!isToolResultPart(part)) return
    const result = part.result
    if (!result || result.type !== "content" || !Array.isArray(result.value)) return
    const content = result.value as unknown[]
    for (let index = 0; index < content.length; index++) {
      const item = content[index]
      if (!isFileContent(item) || !isImageMime(item.mime)) continue
      await replace(content, index, sourceFor(item.name ?? undefined, "tool"), () =>
        extractFileImage(item, options.maxImageBytes),
      )
    }
  }

  for (const message of messages) {
    if (typeof message !== "object" || message === null || !("content" in message)) continue
    const content = (message as { content?: unknown }).content
    if (!Array.isArray(content)) continue
    const parts = content as unknown[]

    for (let index = 0; index < parts.length; index++) {
      const part = parts[index]
      if (isMediaPart(part)) {
        if (!mediaIsImage(part)) continue
        await replace(parts, index, sourceFor(part.filename, "attachment"), () =>
          extractMediaImage(part, options.maxImageBytes),
        )
        continue
      }
      if (isToolResultPart(part)) await processToolResult(part)
    }
  }

  return stats
}
