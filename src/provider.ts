import type { Plugin } from "@opencode/plugin"
import { isRecord } from "./messages.js"

type ProviderInfo = Awaited<ReturnType<Plugin.Context["provider"]["get"]>>["data"]
type ModelInfo = Awaited<ReturnType<Plugin.Context["model"]["list"]>>["data"][number]

export interface ResolvedProvider {
  readonly providerID: string
  readonly integrationID: string
  readonly baseURL: string
  readonly apiKey: string
  readonly headers: Record<string, string>
  readonly body: Record<string, unknown>
  /** Model ID sent to OpenRouter. */
  readonly modelID: string
  /** OpenCode-style label used in descriptions and logs. */
  readonly label: string
  readonly model?: ModelInfo
}

const DEFAULT_OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export function normalizeBaseURL(value: unknown): string {
  const baseURL = nonEmpty(value) ?? DEFAULT_OPENROUTER_BASE_URL
  let parsed: URL
  try {
    parsed = new URL(baseURL)
  } catch {
    throw new Error(`Invalid OpenRouter base URL: ${baseURL}`)
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`OpenRouter base URL must use HTTP or HTTPS: ${baseURL}`)
  }
  return baseURL.replace(/\/+$/, "")
}

export function stripProviderPrefix(providerID: string, model: string): string {
  const prefix = `${providerID}/`
  return model.startsWith(prefix) ? model.slice(prefix.length) : model
}

function mergeBody(base: Record<string, unknown>, overlay: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(overlay)) {
    const previous = result[key]
    result[key] = isRecord(previous) && isRecord(value) ? mergeBody(previous, value) : value
  }
  return result
}

async function credentialKey(
  ctx: Plugin.Context,
  integrationID: string,
): Promise<string | undefined> {
  try {
    const connection = await ctx.integration.connection.active(integrationID)
    if (!connection) return undefined
    const credential = await ctx.integration.connection.resolve(connection)
    if (!credential) return undefined
    if (credential.type === "key") return nonEmpty(credential.key)
    if (credential.type === "oauth") return nonEmpty(credential.access)
    return undefined
  } catch {
    return undefined
  }
}

function findModel(models: readonly ModelInfo[], providerID: string, requested: string): ModelInfo | undefined {
  return models.find(
    (model) =>
      model.providerID === providerID && (model.id === requested || model.modelID === requested),
  )
}

export async function resolveProvider(
  ctx: Plugin.Context,
  providerID: string,
  requestedModel: string,
  models?: readonly ModelInfo[],
): Promise<ResolvedProvider> {
  let provider: ProviderInfo
  try {
    provider = (await ctx.provider.get({ providerID })).data
  } catch {
    throw new Error(
      `OpenCode provider ${JSON.stringify(providerID)} is not available. Configure it or connect it with /connect first.`,
    )
  }

  const requested = stripProviderPrefix(providerID, requestedModel)
  const model = models ? findModel(models, providerID, requested) : undefined
  const integrationID = provider.integrationID ?? providerID
  const settings = provider.settings ?? {}
  const configuredKey = nonEmpty(settings.apiKey)
  const connectedKey = configuredKey ? undefined : await credentialKey(ctx, integrationID)
  const environmentKey =
    providerID === "openrouter" || provider.package.includes("openrouter")
      ? nonEmpty(process.env.OPENROUTER_API_KEY)
      : undefined
  const apiKey = configuredKey ?? connectedKey ?? environmentKey

  if (!apiKey) {
    throw new Error(
      `No credentials found for OpenCode provider ${JSON.stringify(providerID)}. ` +
        `Connect it with /connect, set its apiKey, or provide OPENROUTER_API_KEY to the OpenCode server.`,
    )
  }

  const headers: Record<string, string> = {
    ...(provider.headers ?? {}),
    ...(model?.headers ?? {}),
  }
  const body = mergeBody(provider.body ?? {}, model?.body ?? {})
  const modelID = model?.modelID ?? requested

  return {
    providerID,
    integrationID,
    baseURL: normalizeBaseURL(settings.baseURL),
    apiKey,
    headers,
    body,
    modelID,
    label: `${providerID}/${model?.id ?? requested}`,
    model,
  }
}
