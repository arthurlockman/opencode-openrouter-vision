import { describe, expect, test } from "bun:test"
import type { Plugin } from "@opencode/plugin"
import { DescriptionCache, descriptionCacheKey } from "../src/cache.js"
import type { ImageInput } from "../src/messages.js"

const image: ImageInput = {
  mime: "image/png",
  name: "test.png",
  url: "data:image/png;base64,AAAA",
  cacheMaterial: "image/png\0AAAA",
  origin: "attachment",
}

function storage(): Plugin.Context["storage"] {
  const values = new Map<string, unknown>()
  return {
    get: async (key) => values.get(key) as any,
    set: async (key, value) => {
      values.set(key, value)
    },
    remove: async (key) => {
      values.delete(key)
    },
    scan: async () => ({ entries: [] }),
  }
}

describe("DescriptionCache", () => {
  test("keys include model and prompt", () => {
    expect(descriptionCacheKey(image, "a", "one")).not.toBe(descriptionCacheKey(image, "b", "one"))
    expect(descriptionCacheKey(image, "a", "one")).not.toBe(descriptionCacheKey(image, "a", "two"))
  })

  test("loads once and persists across instances", async () => {
    const store = storage()
    let calls = 0
    const load = async () => {
      calls++
      return "description"
    }

    const first = new DescriptionCache(store, true, "openrouter/vision", "prompt")
    expect(await first.describe(image, load)).toBe("description")
    expect(await first.describe(image, load)).toBe("description")
    expect(calls).toBe(1)

    const second = new DescriptionCache(store, true, "openrouter/vision", "prompt")
    expect(await second.describe(image, load)).toBe("description")
    expect(calls).toBe(1)
  })

  test("dedupes concurrent loads", async () => {
    const cache = new DescriptionCache(undefined, true, "openrouter/vision", "prompt")
    let calls = 0
    const load = async () => {
      calls++
      await new Promise((resolve) => setTimeout(resolve, 5))
      return "description"
    }
    const [a, b] = await Promise.all([cache.describe(image, load), cache.describe(image, load)])
    expect(a).toBe("description")
    expect(b).toBe("description")
    expect(calls).toBe(1)
  })

  test("disabled cache does not persist", async () => {
    const cache = new DescriptionCache(undefined, false, "openrouter/vision", "prompt")
    let calls = 0
    const load = async () => `description ${++calls}`
    expect(await cache.describe(image, load)).toBe("description 1")
    expect(await cache.describe(image, load)).toBe("description 2")
  })
})
