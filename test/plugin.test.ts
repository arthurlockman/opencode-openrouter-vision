import { afterEach, describe, expect, test } from "bun:test"
import type { Plugin } from "@opencode/plugin"
import plugin from "../src/index.js"

let server: ReturnType<typeof Bun.serve> | undefined

afterEach(() => {
  server?.stop(true)
  server = undefined
})

const png = Buffer.from("image").toString("base64")

function imageMessage() {
  return {
    role: "user",
    content: [
      { type: "text", text: "What does this say?" },
      {
        type: "media",
        filename: "error.png",
        media: { mediaType: "image/png", source: { type: "base64", data: png, mediaType: "image/png" } },
      },
    ],
  }
}

function harness(input: {
  options: Record<string, unknown>
  models: unknown[]
  baseURL: string
}) {
  const values = new Map<string, unknown>()
  const hooks = new Map<string, (event: any) => Promise<void>>()
  const ctx = {
    options: input.options,
    provider: {
      get: async () => ({
        data: {
          id: "openrouter",
          integrationID: "openrouter",
          name: "OpenRouter",
          activation: "enabled",
          package: "@opencode/ai/providers/openrouter",
          settings: { baseURL: input.baseURL, apiKey: "test-key" },
        },
      }),
    },
    integration: {
      connection: {
        active: async () => undefined,
        resolve: async () => undefined,
      },
    },
    model: {
      list: async () => ({ data: input.models }),
    },
    storage: {
      get: async (key: string) => values.get(key),
      set: async (key: string, value: unknown) => {
        values.set(key, value)
      },
      remove: async (key: string) => {
        values.delete(key)
      },
      scan: async () => ({ entries: [] }),
    },
    session: {
      hook: async (name: string, callback: (event: any) => Promise<void>) => {
        hooks.set(name, callback)
        return { dispose: async () => {} }
      },
    },
    event: {
      subscribe: () => ({
        async *[Symbol.asyncIterator]() {},
      }),
    },
  } as unknown as Plugin.Context

  return {
    ctx,
    hooks: () => [...hooks.keys()],
    run: async (event: any, name = "context") => {
      const hook = hooks.get(name)
      if (!hook) throw new Error(`${name} hook was not registered`)
      await hook(event)
    },
  }
}

const models = [
  {
    id: "text-only",
    modelID: "text-only",
    providerID: "openrouter",
    capabilities: { input: ["text"], output: ["text"], tools: true },
  },
  {
    id: "vision",
    modelID: "google/gemini-2.5-flash",
    providerID: "openrouter",
    capabilities: { input: ["text", "image"], output: ["text"], tools: true },
  },
]

describe("plugin context hook", () => {
  test("describes images for text-only models through the configured provider", async () => {
    let requests = 0
    let requestBody: any
    server = Bun.serve({
      port: 0,
      async fetch(request) {
        requests++
        requestBody = await request.json()
        return Response.json({ choices: [{ message: { content: "The image shows a TypeError." } }] })
      },
    })

    const { ctx, run, hooks } = harness({
      options: { model: "vision" },
      models,
      baseURL: `http://127.0.0.1:${server.port}/api/v1`,
    })
    const cleanup = await plugin.setup(ctx)
    expect(hooks()).toEqual(["context", "compaction", "generate"])
    const first = imageMessage()
    const second = imageMessage()

    await run({ model: { providerID: "openrouter", id: "text-only" }, messages: [first, second] })

    expect(requests).toBe(1)
    expect(requestBody.model).toBe("google/gemini-2.5-flash")
    for (const message of [first, second]) {
      expect((message.content[1] as any).type).toBe("text")
      expect((message.content[1] as any).text).toContain("The image shows a TypeError.")
      expect((message.content[1] as any).text).toContain('name="error.png"')
    }

    // A later request with the same image bytes reuses the persisted description.
    await run({
      model: { providerID: "openrouter", id: "text-only" },
      messages: [imageMessage()],
    })
    expect(requests).toBe(1)

    await cleanup?.()
  })

  test("does nothing when the selected model already supports images", async () => {
    let requests = 0
    server = Bun.serve({
      port: 0,
      fetch() {
        requests++
        return Response.json({ choices: [{ message: { content: "unused" } }] })
      },
    })

    const { ctx, run } = harness({
      options: { model: "vision" },
      models,
      baseURL: `http://127.0.0.1:${server.port}/api/v1`,
    })
    await plugin.setup(ctx)
    const message = imageMessage()

    await run({ model: { providerID: "openrouter", id: "vision" }, messages: [message] })

    expect(requests).toBe(0)
    expect((message.content[1] as any).type).toBe("media")
  })

  test("injects a configuration error instead of throwing when the vision model is text-only", async () => {
    const textOnlyVision = [
      models[0],
      {
        ...models[1],
        capabilities: { input: ["text"], output: ["text"], tools: true },
      },
    ]
    const { ctx, run } = harness({
      options: { model: "vision" },
      models: textOnlyVision,
      baseURL: "http://127.0.0.1:1/api/v1",
    })
    await plugin.setup(ctx)
    const message = imageMessage()

    await run({ model: { providerID: "openrouter", id: "text-only" }, messages: [message] })

    expect((message.content[1] as any).type).toBe("text")
    expect((message.content[1] as any).text).toContain("does not advertise image input support")
  })
})
