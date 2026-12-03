import type { Plugin } from "@opencode/plugin"

export type ModelInfo = Awaited<ReturnType<Plugin.Context["model"]["list"]>>["data"][number]

export function supportsImage(model: ModelInfo): boolean {
  return model.capabilities.input.some((input) => input.startsWith("image"))
}

export class ModelCatalog {
  private models: readonly ModelInfo[] = []
  private loadedAt = 0
  private pending?: Promise<void>

  constructor(
    private readonly ctx: Plugin.Context,
    private readonly ttlMs = 5_000,
  ) {}

  invalidate(): void {
    this.loadedAt = 0
  }

  private async refresh(force = false): Promise<void> {
    if (!force && Date.now() - this.loadedAt < this.ttlMs) return
    if (this.pending) return this.pending
    this.pending = this.ctx.model
      .list()
      .then((result) => {
        this.models = result.data
        this.loadedAt = Date.now()
      })
      .catch(() => {
        // Keep the previous catalog if a refresh fails.
      })
      .finally(() => {
        this.pending = undefined
      })
    return this.pending
  }

  async get(providerID: string, modelID: string): Promise<ModelInfo | undefined> {
    await this.refresh()
    const find = () =>
      this.models.find(
        (model) =>
          model.providerID === providerID && (model.id === modelID || model.modelID === modelID),
      )
    const found = find()
    if (found || Date.now() - this.loadedAt < 1_000) return found
    await this.refresh(true)
    return find()
  }

  async all(): Promise<readonly ModelInfo[]> {
    await this.refresh()
    return this.models
  }
}
