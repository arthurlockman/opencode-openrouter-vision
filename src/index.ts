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

interface RequestLike {
  readonly model: { readonly providerID: string; readonly id: string }
  readonly messages: unknown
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

    const getCache = async (): Promise<DescriptionCache> => {
      // Resolve the catalog entry when possible so aliases share the cache of their
      // upstream model. This does not require provider credentials.
      const model = await catalog.get(options.provider, configuredModel)
      const key = `${options.provider}/${model?.modelID ?? configuredModel}`
      if (!cacheState || cacheState.key !== key) {
        cacheState = {
          key,
          cache: new DescriptionCache(ctx.storage, options.cache, key, options.prompt),
        }
      }
      return cacheState.cache
    }

    const lookup = async (image: ImageInput): Promise<string | undefined> => {
      return (await getCache()).get(image)
    }

    const describe = async (image: ImageInput): Promise<string> => {
      const [resolved, cache] = await Promise.all([getConnection(), getCache()])
      return cache.describe(image, () =>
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

    const handleRequest = async (event: RequestLike) => {
      try {
        const model = await catalog.get(event.model.providerID, event.model.id)
        if (!model || supportsImage(model)) return

        await replaceImages(event.messages, {
          modelLabel: configuredLabel,
          maxImages: options.maxImagesPerRequest,
          maxImageBytes: options.maxImageBytes,
          lookup,
          describe,
        })
      } catch (error) {
        console.error(`[openrouter-vision] ${errorMessage(error)}`)
      }
    }

    // Compaction and transient generation requests can also replay stored images.
    // Title requests have no image content, so they do not need the transform.
    const registrations = [
      await ctx.session.hook("context", handleRequest),
      await ctx.session.hook("compaction", handleRequest),
      await ctx.session.hook("generate", handleRequest),
    ]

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
      await Promise.all(registrations.map((registration) => registration.dispose()))
    }
  },
})
