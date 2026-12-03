import { createHash } from "node:crypto"
import type { Plugin } from "@opencode/plugin"
import { isRecord, type ImageInput } from "./messages.js"
import { PROMPT_VERSION } from "./prompt.js"

type Storage = Plugin.Context["storage"]

interface CacheEntry {
  readonly description: string
  readonly model: string
  readonly createdAt: number
}

export function descriptionCacheKey(image: ImageInput, model: string, prompt: string): string {
  return createHash("sha256")
    .update(model)
    .update("\0")
    .update(PROMPT_VERSION)
    .update("\0")
    .update(prompt)
    .update("\0")
    .update(image.cacheMaterial)
    .digest("hex")
}

export class DescriptionCache {
  private readonly memory = new Map<string, string>()
  private readonly inflight = new Map<string, Promise<string>>()

  constructor(
    private readonly storage: Storage | undefined,
    private readonly enabled: boolean,
    private readonly model: string,
    private readonly prompt: string,
    private readonly maxMemoryEntries = 200,
  ) {}

  key(image: ImageInput): string {
    return descriptionCacheKey(image, this.model, this.prompt)
  }

  private storageKey(key: string): string {
    return `description/${key}`
  }

  private remember(key: string, description: string): void {
    this.memory.delete(key)
    this.memory.set(key, description)
    while (this.memory.size > this.maxMemoryEntries) {
      const oldest = this.memory.keys().next().value
      if (oldest === undefined) break
      this.memory.delete(oldest)
    }
  }

  async get(image: ImageInput): Promise<string | undefined> {
    if (!this.enabled) return undefined
    const key = this.key(image)
    const cached = this.memory.get(key)
    if (cached !== undefined) return cached
    if (!this.storage) return undefined

    try {
      const value = await this.storage.get(this.storageKey(key))
      if (!isRecord(value) || typeof value.description !== "string") return undefined
      this.remember(key, value.description)
      return value.description
    } catch {
      return undefined
    }
  }

  async set(image: ImageInput, description: string): Promise<void> {
    if (!this.enabled) return
    const key = this.key(image)
    this.remember(key, description)
    if (!this.storage) return
    const entry: CacheEntry = { description, model: this.model, createdAt: Date.now() }
    try {
      await this.storage.set(this.storageKey(key), {
        description: entry.description,
        model: entry.model,
        createdAt: entry.createdAt,
      })
    } catch {
      // A cache write failure must not fail the model request.
    }
  }

  async describe(image: ImageInput, load: () => Promise<string>): Promise<string> {
    const cached = await this.get(image)
    if (cached !== undefined) return cached

    const key = this.key(image)
    const existing = this.inflight.get(key)
    if (existing) return existing

    const request = load()
      .then(async (description) => {
        await this.set(image, description)
        return description
      })
      .finally(() => {
        this.inflight.delete(key)
      })

    this.inflight.set(key, request)
    return request
  }
}
