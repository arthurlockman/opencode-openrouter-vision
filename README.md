# opencode-openrouter-vision

An OpenCode V2 plugin that lets text-only models work with images. It sends images to a configurable OpenRouter vision model, then replaces them with textual descriptions before the selected model sees the request.

It handles both prompt attachments and images returned by tools such as `read`. The selected model's persisted history is not modified, so switching to a native vision model later still uses the original images.

> **This is a vision proxy, not true multimodal support.** The selected model receives descriptions, not pixels. Small details, exact layout, and spatial relationships can be lost. Images are sent to OpenRouter, which adds latency and cost.

## Requirements

- OpenCode V2.4.4 or newer
- An OpenRouter-compatible provider configured in OpenCode
- A vision-capable model available through that provider

The plugin reuses the existing OpenCode provider connection. It does **not** need a second API key in the plugin configuration.

## Install

For a published package:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-openrouter-vision",
      "options": {
        "provider": "openrouter",
        "model": "google/gemini-2.5-flash"
      }
    }
  ]
}
```

For a local checkout, point `package` at the plugin directory:

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-openrouter-vision",
      "options": {
        "provider": "openrouter",
        "model": "google/gemini-2.5-flash"
      }
    }
  ]
}
```

`model` is required so the plugin never silently chooses a potentially expensive model. Use the OpenRouter model ID, such as `google/gemini-2.5-flash`. An OpenCode-style reference such as `openrouter/google/gemini-2.5-flash` is also accepted.

## Options

| Option | Default | Description |
| --- | ---: | --- |
| `provider` | `"openrouter"` | OpenCode provider ID used for credentials and endpoint settings |
| `model` | required | Vision model ID or OpenCode `provider/model` reference |
| `prompt` | built-in coding-focused prompt | Instructions given to the vision model |
| `maxTokens` | `1200` | Maximum description tokens |
| `timeout` | `60000` | Vision request timeout in milliseconds |
| `cache` | `true` | Cache descriptions in memory and OpenCode plugin storage |
| `maxImagesPerRequest` | `4` | Maximum uncached images sent to the vision model per request |
| `maxImageBytes` | `20971520` | Maximum size of one inline image |
| `extraBody` | `{}` | Extra OpenRouter request-body fields, merged with provider/model body settings |

### Credential and endpoint reuse

For the selected provider, the plugin resolves:

1. `providers.<id>.settings.apiKey` and `settings.baseURL`.
2. The active OpenCode integration credential, including credentials saved through `/connect`.
3. `OPENROUTER_API_KEY` for the standard `openrouter` provider or OpenRouter-compatible providers.

Provider and model `headers` and `body` overlays are also reused. Custom OpenRouter-compatible gateways can therefore work without duplicating their connection settings.

Example with an explicitly configured provider:

```jsonc
{
  "providers": {
    "openrouter": {
      "settings": {
        "apiKey": "{env:OPENROUTER_API_KEY}",
        "baseURL": "https://openrouter.ai/api/v1"
      }
    }
  },
  "plugins": [
    {
      "package": "opencode-openrouter-vision",
      "options": {
        "model": "google/gemini-2.5-flash",
        "maxImagesPerRequest": 2
      }
    }
  ]
}
```

## How it works

1. The plugin registers OpenCode V2 `context`, `compaction`, and `generate` request hooks.
2. If the selected model advertises image input, the request is left untouched.
3. For a text-only model, the plugin finds image media in user messages and image file content in tool results.
4. Each unique image is sent to the configured OpenRouter model through `/chat/completions`.
5. Image parts are replaced with descriptions in the outgoing request only.
6. Descriptions are cached by image content, model, and prompt version.

The direct OpenRouter call is necessary because OpenCode's current one-shot `generate.text` API is text-only. The call still uses the provider credentials, endpoint, headers, and body settings described above.

## Failure behavior

The plugin fails soft. A failed image becomes a short text note so the main model can tell the user what happened. Other images and the rest of the request continue normally. API keys are redacted from OpenRouter error messages and are never logged by the plugin.

## Limitations

- Image understanding is only as good as the generated description.
- Vision requests add latency and OpenRouter cost.
- These auxiliary requests are not normal OpenCode assistant turns and are not included in session token/cost accounting.
- PDFs, audio, video, and non-image binary attachments are not proxied.
- Remote HTTPS image URLs are passed to OpenRouter; inline images are sent as data URLs.
- Cached descriptions persist in OpenCode plugin storage. Disable `cache` if that is undesirable.

## Development

```sh
bun install
bun test
bun run typecheck
bun run check
```

The test suite covers option validation, credential resolution, image extraction and replacement, persistent caching, OpenRouter request/response handling, and the full plugin context-hook path. The implementation has also been exercised end-to-end with `opencode run` against local mock providers for both direct attachments and `read`-tool images.
