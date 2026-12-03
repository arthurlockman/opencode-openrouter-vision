import { describe, expect, test } from "bun:test"
import { DEFAULT_MAX_IMAGE_BYTES, parseOptions } from "../src/options.js"
import { DEFAULT_VISION_PROMPT } from "../src/prompt.js"

describe("parseOptions", () => {
  test("requires a vision model", () => {
    expect(() => parseOptions({})).toThrow("`model` is required")
    expect(() => parseOptions(undefined)).toThrow("`model` is required")
  })

  test("applies defaults", () => {
    const options = parseOptions({ model: "google/gemini-2.5-flash" })
    expect(options).toEqual({
      provider: "openrouter",
      model: "google/gemini-2.5-flash",
      prompt: DEFAULT_VISION_PROMPT,
      maxTokens: 1200,
      timeout: 60_000,
      cache: true,
      maxImagesPerRequest: 4,
      maxImageBytes: DEFAULT_MAX_IMAGE_BYTES,
      extraBody: {},
    })
  })

  test("accepts custom values", () => {
    const options = parseOptions({
      provider: "company-openrouter",
      model: "openrouter/google/gemini-2.5-flash",
      prompt: "Read the screenshot",
      maxTokens: 500,
      timeout: 10_000,
      cache: false,
      maxImagesPerRequest: 2,
      maxImageBytes: 1024,
      extraBody: { provider: { order: ["google"] } },
    })
    expect(options.provider).toBe("company-openrouter")
    expect(options.model).toBe("openrouter/google/gemini-2.5-flash")
    expect(options.prompt).toBe("Read the screenshot")
    expect(options.maxTokens).toBe(500)
    expect(options.timeout).toBe(10_000)
    expect(options.cache).toBe(false)
    expect(options.maxImagesPerRequest).toBe(2)
    expect(options.maxImageBytes).toBe(1024)
    expect(options.extraBody).toEqual({ provider: { order: ["google"] } })
  })

  test("rejects invalid values", () => {
    expect(() => parseOptions({ model: "x", provider: "bad/provider" })).toThrow("`provider`")
    expect(() => parseOptions({ model: "x", maxTokens: 0 })).toThrow("`maxTokens`")
    expect(() => parseOptions({ model: "x", timeout: 999 })).toThrow("`timeout`")
    expect(() => parseOptions({ model: "x", cache: "yes" })).toThrow("`cache`")
    expect(() => parseOptions({ model: "x", extraBody: [] })).toThrow("`extraBody`")
  })
})
