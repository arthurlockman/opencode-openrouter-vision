import { afterEach, describe, expect, test } from "bun:test"
import {
  OpenRouterError,
  parseResponseText,
  requestVisionDescription,
  type OpenRouterConfig,
} from "../src/openrouter.js"

let server: ReturnType<typeof Bun.serve> | undefined

afterEach(() => {
  server?.stop(true)
  server = undefined
})

function config(port: number): OpenRouterConfig {
  return {
    baseURL: `http://127.0.0.1:${port}/api/v1/`,
    apiKey: "secret-key",
    modelID: "google/gemini-2.5-flash",
    headers: { "X-Provider": "test" },
    body: { provider: { order: ["google"] }, transforms: ["middle-out"] },
    maxTokens: 321,
    timeout: 5_000,
  }
}

describe("OpenRouter client", () => {
  test("sends a multimodal chat completion using provider settings", async () => {
    const observed: {
      body?: any
      authorization?: string | null
      providerHeader?: string | null
      path?: string
    } = {}

    server = Bun.serve({
      port: 0,
      async fetch(request) {
        observed.path = new URL(request.url).pathname
        observed.authorization = request.headers.get("authorization")
        observed.providerHeader = request.headers.get("x-provider")
        observed.body = await request.json()
        return Response.json({ choices: [{ message: { content: "A red square." } }] })
      },
    })

    const result = await requestVisionDescription(config(server.port!), {
      prompt: "Describe the image",
      imageURL: "data:image/png;base64,AAAA",
      extraBody: { provider: { allow_fallbacks: false } },
    })

    expect(result).toBe("A red square.")
    expect(observed.path).toBe("/api/v1/chat/completions")
    expect(observed.authorization).toBe("Bearer secret-key")
    expect(observed.providerHeader).toBe("test")
    expect(observed.body).toMatchObject({
      model: "google/gemini-2.5-flash",
      stream: false,
      max_tokens: 321,
      transforms: ["middle-out"],
      provider: { order: ["google"], allow_fallbacks: false },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Describe the image" },
            { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
          ],
        },
      ],
    })
  })

  test("surfaces OpenRouter errors without request credentials", async () => {
    server = Bun.serve({
      port: 0,
      fetch() {
        return Response.json({ error: { message: "Invalid key secret-key" } }, { status: 401 })
      },
    })

    const request = requestVisionDescription(config(server.port!), {
      prompt: "Describe",
      imageURL: "data:image/png;base64,AAAA",
      extraBody: {},
    })
    const error = await request.catch((value) => value)
    expect(error).toBeInstanceOf(OpenRouterError)
    expect(error).toMatchObject({ status: 401, message: expect.stringContaining("Invalid key [redacted]") })
    expect(String(error).includes("secret-key")).toBe(false)
  })

  test("times out slow requests", async () => {
    server = Bun.serve({
      port: 0,
      async fetch() {
        await new Promise((resolve) => setTimeout(resolve, 100))
        return Response.json({ choices: [{ message: { content: "too late" } }] })
      },
    })

    const request = requestVisionDescription(
      { ...config(server.port!), timeout: 10 },
      { prompt: "Describe", imageURL: "data:image/png;base64,AAAA", extraBody: {} },
    )
    const error = await request.catch((value) => value)
    expect(error).toBeInstanceOf(OpenRouterError)
    expect(String(error)).toContain("timed out")
  })

  test("parses text-part responses and rejects empty content", () => {
    expect(
      parseResponseText({
        choices: [{ message: { content: [{ type: "text", text: "Hello " }, { type: "text", text: "world" }] } }],
      }),
    ).toBe("Hello world")
    expect(() => parseResponseText({ choices: [{ message: { content: "" } }] })).toThrow("empty description")
    expect(() => parseResponseText({ error: { message: "bad request" } })).toThrow("bad request")
  })
})
