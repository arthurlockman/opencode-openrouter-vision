import { Plugin } from "@opencode/plugin"
import { DescriptionCache } from "./cache.js"
import type { ImageInput } from "./messages.js"
import { ModelCatalog, supportsImage } from "./models.js"
import { parseOptions } from "./options.js"
import { requestVisionDescription } from "./openrouter.js"
import { resolveProvider, stripProviderPrefix, type ResolvedProvider } from "./provider.js"
import { replaceImages } from "./transform.js"

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default Plugin.define({
  id: "openrouter-vision",
  async setup(ctx) {
    const options = parseOptions(ctx.options)
    const catalog = new ModelCatalog(ctx)
    const configuredModel = stripProviderPrefix(options.provider, options.model)
    const configuredLabel = `${options.provider}/${configuredModel}`

    let connection: Promise<ResolvedProvider> | undefined
    let cacheState: { readonly key: string; readonly cache: DescriptionCache } | undefined

    const getConnection = (): Promise<ResolvedProvider> => {
      connection ??= catalog
        .all()
        .then((models) => resolveProvider(ctx, options.provider, options.model, models))
        .then((resolved) => {
          if (resolved.model && !supportsImage(resolved.model)) {
            throw new Error(
              `Configured vision model ${resolved.label} does not advertise image input support.`,
            )
          }
          return resolved
        })
      return connection
    }

    const getCache = (resolved: ResolvedProvider): DescriptionCache => {
      const key = `${resolved.providerID}/${resolved.modelID}`
      if (!cacheState || cacheState.key !== key) {
        cacheState = {
          key,
          cache: new DescriptionCache(ctx.storage, options.cache, key, options.prompt),
        }
      }
      return cacheState.cache
    }

    const describe = async (image: ImageInput): Promise<string> => {
      const resolved = await getConnection()
      return getCache(resolved).describe(image, () =>
        requestVisionDescription(
          {
            baseURL: resolved.baseURL,
            apiKey: resolved.apiKey,
            modelID: resolved.modelID,
            headers: resolved.headers,
            body: resolved.body,
            maxTokens: options.maxTokens,
            timeout: options.timeout,
          },
          {
            prompt: options.prompt,
            imageURL: image.url,
            extraBody: options.extraBody,
          },
        ),
      )
    }

    const registration = await ctx.session.hook("context", async (event) => {
      try {
        const model = await catalog.get(event.model.providerID, event.model.id)
        if (!model || supportsImage(model)) return

        await replaceImages(event.messages, {
          modelLabel: configuredLabel,
          maxImages: options.maxImagesPerRequest,
          maxImageBytes: options.maxImageBytes,
          describe,
        })
      } catch (error) {
        console.error(`[openrouter-vision] ${errorMessage(error)}`)
      }
    })

    const controller = new AbortController()
    void (async () => {
      try {
        for await (const _ of ctx.event.subscribe({
          types: [
            "config.updated",
            "provider.updated",
            "model.updated",
            "credential.updated",
            "credential.switched",
          ],
          signal: controller.signal,
        })) {
          connection = undefined
          cacheState = undefined
          catalog.invalidate()
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error(`[openrouter-vision] event subscription failed: ${errorMessage(error)}`)
        }
      }
    })()

    return async () => {
      controller.abort()
      await registration.dispose()
    }
  },
})
