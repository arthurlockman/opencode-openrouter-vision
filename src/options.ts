import { DEFAULT_VISION_PROMPT } from "./prompt.js"

export interface Options {
  readonly provider: string
  readonly model: string
  readonly prompt: string
  readonly maxTokens: number
  readonly timeout: number
  readonly cache: boolean
  readonly maxImagesPerRequest: number
  readonly maxImageBytes: number
  readonly extraBody: Record<string, unknown>
}

export const DEFAULT_MAX_IMAGE_BYTES = 20 * 1024 * 1024

const defaults = {
  provider: "openrouter",
  prompt: DEFAULT_VISION_PROMPT,
  maxTokens: 1200,
  timeout: 60_000,
  cache: true,
  maxImagesPerRequest: 4,
  maxImageBytes: DEFAULT_MAX_IMAGE_BYTES,
} as const

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function string(input: Record<string, unknown>, key: string, fallback?: string): string | undefined {
  const value = input[key]
  if (value === undefined) return fallback
  if (typeof value !== "string") throw new Error(`\`${key}\` must be a string`)
  const trimmed = value.trim()
  if (!trimmed) throw new Error(`\`${key}\` cannot be empty`)
  return trimmed
}

function integer(
  input: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = input[key]
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`\`${key}\` must be an integer between ${min} and ${max}`)
  }
  return value
}

function boolean(input: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = input[key]
  if (value === undefined) return fallback
  if (typeof value !== "boolean") throw new Error(`\`${key}\` must be a boolean`)
  return value
}

export function parseOptions(value: unknown): Options {
  const input = record(value) ?? {}
  const model = string(input, "model")
  if (!model) {
    throw new Error(
      "`model` is required. Set it to an OpenRouter vision model such as `google/gemini-2.5-flash`.",
    )
  }

  const provider = string(input, "provider", defaults.provider)!
  if (provider.includes("/") || provider.includes("#")) {
    throw new Error("`provider` must be an OpenCode provider ID, without `/` or `#`")
  }

  const extraBody = input.extraBody === undefined ? {} : record(input.extraBody)
  if (!extraBody) throw new Error("`extraBody` must be a JSON object")

  return {
    provider,
    model,
    prompt: string(input, "prompt", defaults.prompt)!,
    maxTokens: integer(input, "maxTokens", defaults.maxTokens, 1, 32_000),
    timeout: integer(input, "timeout", defaults.timeout, 1_000, 300_000),
    cache: boolean(input, "cache", defaults.cache),
    maxImagesPerRequest: integer(input, "maxImagesPerRequest", defaults.maxImagesPerRequest, 1, 20),
    maxImageBytes: integer(input, "maxImageBytes", defaults.maxImageBytes, 1, DEFAULT_MAX_IMAGE_BYTES),
    extraBody,
  }
}
