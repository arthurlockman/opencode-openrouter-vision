import { describe, expect, test } from "bun:test"
import type { Plugin } from "@opencode/plugin"
import { normalizeBaseURL, resolveProvider, stripProviderPrefix } from "../src/provider.js"

function context(input: {
  provider?: Record<string, unknown>
  connection?: unknown
  credential?: unknown
}): Plugin.Context {
  return {
    provider: {
      get: async () => {
        if (!input.provider) throw new Error("missing")
        return { data: input.provider }
      },
    },
    integration: {
      connection: {
        active: async () => input.connection,
        resolve: async () => input.credential,
      },
    },
  } as unknown as Plugin.Context
}

const provider = {
  id: "openrouter",
  integrationID: "openrouter",
  name: "OpenRouter",
  activation: "enabled",
  package: "@opencode/ai/providers/openrouter",
  settings: {
    baseURL: "https://gateway.example.com/api/v1/",
    apiKey: "settings-key",
  },
  headers: { "X-Provider": "yes", "X-Shared": "provider" },
  body: { provider: { order: ["google"] }, transforms: ["middle-out"] },
}

const models = [
  {
    id: "vision",
    modelID: "google/gemini-2.5-flash",
    providerID: "openrouter",
    headers: { "X-Model": "yes", "X-Shared": "model" },
    body: { provider: { allow_fallbacks: false } },
    capabilities: { input: ["text", "image"], output: ["text"], tools: true },
  },
] as any

describe("provider resolution", () => {
  test("normalizes model references and base URLs", () => {
    expect(stripProviderPrefix("openrouter", "openrouter/google/gemini")).toBe("google/gemini")
    expect(stripProviderPrefix("openrouter", "google/gemini")).toBe("google/gemini")
    expect(normalizeBaseURL("https://example.com/api/v1///")).toBe("https://example.com/api/v1")
    expect(normalizeBaseURL(undefined)).toBe("https://openrouter.ai/api/v1")
    expect(() => normalizeBaseURL("file:///tmp/key")).toThrow("HTTP or HTTPS")
  })

  test("uses provider settings and merges model request overlays", async () => {
    const resolved = await resolveProvider(
      context({ provider }),
      "openrouter",
      "vision",
      models,
    )
    expect(resolved).toMatchObject({
      providerID: "openrouter",
      integrationID: "openrouter",
      baseURL: "https://gateway.example.com/api/v1",
      apiKey: "settings-key",
      modelID: "google/gemini-2.5-flash",
      label: "openrouter/vision",
      headers: { "X-Provider": "yes", "X-Model": "yes", "X-Shared": "model" },
      body: {
        provider: { order: ["google"], allow_fallbacks: false },
        transforms: ["middle-out"],
      },
    })
  })

  test("falls back to the active OpenCode credential", async () => {
    const resolved = await resolveProvider(
      context({
        provider: { ...provider, settings: { baseURL: provider.settings.baseURL } },
        connection: { type: "credential", id: "cred", label: "OpenRouter", method: "key" },
        credential: { type: "key", key: "connected-key" },
      }),
      "openrouter",
      "google/gemini-2.5-flash",
      models,
    )
    expect(resolved.apiKey).toBe("connected-key")
    expect(resolved.modelID).toBe("google/gemini-2.5-flash")
  })

  test("uses OPENROUTER_API_KEY when no stored credential exists", async () => {
    const previous = process.env.OPENROUTER_API_KEY
    process.env.OPENROUTER_API_KEY = "environment-key"
    try {
      const resolved = await resolveProvider(
        context({ provider: { ...provider, settings: {} } }),
        "openrouter",
        "google/gemini-2.5-flash",
        models,
      )
      expect(resolved.apiKey).toBe("environment-key")
      expect(resolved.baseURL).toBe("https://openrouter.ai/api/v1")
    } finally {
      if (previous === undefined) delete process.env.OPENROUTER_API_KEY
      else process.env.OPENROUTER_API_KEY = previous
    }
  })

  test("reports missing providers and credentials clearly", async () => {
    await expect(resolveProvider(context({}), "openrouter", "vision", models)).rejects.toThrow(
      "not available",
    )

    const previous = process.env.OPENROUTER_API_KEY
    delete process.env.OPENROUTER_API_KEY
    try {
      await expect(
        resolveProvider(
          context({ provider: { ...provider, package: "custom", settings: {} } }),
          "openrouter",
          "vision",
          models,
        ),
      ).rejects.toThrow("No credentials found")
    } finally {
      if (previous !== undefined) process.env.OPENROUTER_API_KEY = previous
    }
  })
})
