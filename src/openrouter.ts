import { isRecord } from "./messages.js"

export interface OpenRouterConfig {
  readonly baseURL: string
  readonly apiKey: string
  readonly modelID: string
  readonly headers: Record<string, string>
  readonly body: Record<string, unknown>
  readonly maxTokens: number
  readonly timeout: number
}

export interface VisionRequest {
  readonly prompt: string
  readonly imageURL: string
  readonly extraBody: Record<string, unknown>
}

export class OpenRouterError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = "OpenRouterError"
    this.status = status
  }
}

function merge(base: Record<string, unknown>, overlay: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(overlay)) {
    const previous = result[key]
    result[key] = isRecord(previous) && isRecord(value) ? merge(previous, value) : value
  }
  return result
}

function errorMessage(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined
  const error = value.error
  if (typeof error === "string") return error
  if (isRecord(error) && typeof error.message === "string") return error.message
  if (typeof value.message === "string") return value.message
  return undefined
}

function contentText(content: unknown): string | undefined {
  if (typeof content === "string") return content.trim() || undefined
  if (!Array.isArray(content)) return undefined
  const text = content
    .flatMap((part) => {
      if (typeof part === "string") return [part]
      if (!isRecord(part)) return []
      if (typeof part.text === "string") return [part.text]
      return []
    })
    .join("")
    .trim()
  return text || undefined
}

export function parseResponseText(value: unknown): string {
  if (!isRecord(value)) throw new OpenRouterError("OpenRouter returned an invalid JSON response")
  const apiError = errorMessage(value)
  if (apiError) throw new OpenRouterError(apiError)

  const choices = value.choices
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new OpenRouterError("OpenRouter response contained no choices")
  }
  const first = choices[0]
  if (!isRecord(first) || !isRecord(first.message)) {
    throw new OpenRouterError("OpenRouter response contained an invalid choice")
  }
  const text = contentText(first.message.content)
  if (!text) throw new OpenRouterError("OpenRouter returned an empty description")
  return text
}

function truncate(value: string, max = 500): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`
}

export async function requestVisionDescription(
  config: OpenRouterConfig,
  request: VisionRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const url = `${config.baseURL.replace(/\/+$/, "")}/chat/completions`
  const headers = new Headers(config.headers)
  headers.set("accept", "application/json")
  headers.set("content-type", "application/json")
  headers.set("authorization", `Bearer ${config.apiKey}`)

  const body = merge(merge(config.body, request.extraBody), {
    model: config.modelID,
    stream: false,
    max_tokens: config.maxTokens,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: request.prompt },
          { type: "image_url", image_url: { url: request.imageURL } },
        ],
      },
    ],
  })

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.timeout)
  const redact = (value: string) =>
    config.apiKey ? value.split(config.apiKey).join("[redacted]") : value

  try {
    let response: Response
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (error) {
      if (controller.signal.aborted) {
        throw new OpenRouterError(`OpenRouter request timed out after ${config.timeout}ms`)
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new OpenRouterError(`OpenRouter request failed: ${redact(message)}`)
    }

    let raw: string
    try {
      raw = await response.text()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new OpenRouterError(`Failed to read OpenRouter response: ${redact(message)}`)
    }

    let parsed: unknown
    try {
      parsed = raw ? JSON.parse(raw) : undefined
    } catch {
      parsed = undefined
    }

    if (!response.ok) {
      const detail = errorMessage(parsed) ?? (raw.trim() ? truncate(raw.trim()) : response.statusText)
      throw new OpenRouterError(
        `OpenRouter returned HTTP ${response.status}: ${redact(detail)}`,
        response.status,
      )
    }

    try {
      return parseResponseText(parsed)
    } catch (error) {
      if (error instanceof OpenRouterError) {
        throw new OpenRouterError(redact(error.message), error.status)
      }
      throw error
    }
  } finally {
    clearTimeout(timer)
  }
}
