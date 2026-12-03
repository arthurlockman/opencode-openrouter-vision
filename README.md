# opencode-openrouter-vision

An OpenCode V2 plugin that lets text-only models work with images by sending them to a configurable OpenRouter vision model and inserting the resulting descriptions into the model request.

The plugin reuses the OpenRouter provider already configured in OpenCode, including credentials connected through `/connect`, `OPENROUTER_API_KEY`, provider settings, custom base URLs, and provider headers.

> This is a vision proxy, not true multimodal support. The selected model receives textual descriptions of images, so small details and spatial relationships can be lost.

## Configuration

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

`model` is required so the plugin never silently chooses a potentially expensive model. It is the OpenRouter model ID, without the OpenCode provider prefix.

## Development

```sh
bun install
bun run check
```
