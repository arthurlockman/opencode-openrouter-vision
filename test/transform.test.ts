import { describe, expect, test } from "bun:test"
import type { ImageInput } from "../src/messages.js"
import { replaceImages } from "../src/transform.js"

const png = Buffer.from("png").toString("base64")
const jpeg = Buffer.from("jpeg").toString("base64")

function media(name: string, data: string, mime = "image/png") {
  return {
    type: "media",
    filename: name,
    media: { mediaType: mime, source: { type: "base64", data, mediaType: mime } },
  }
}

describe("replaceImages", () => {
  test("replaces direct attachments and tool-result images with descriptions", async () => {
    const messages = [
      {
        role: "user",
        content: [
          { type: "text", text: "What is wrong?" },
          media("error.png", png),
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            result: {
              type: "content",
              value: [
                { type: "text", text: "Image read" },
                { type: "file", uri: `data:image/jpeg;base64,${jpeg}`, mime: "image/jpeg", name: "photo.jpg" },
              ],
            },
          },
        ],
      },
    ]
    const seen: ImageInput[] = []

    const stats = await replaceImages(messages, {
      modelLabel: "openrouter/vision",
      maxImages: 4,
      maxImageBytes: 1024,
      describe: async (image) => {
        seen.push(image)
        return image.mime === "image/png" ? "A TypeError is visible." : "A red square."
      },
    })

    expect(stats).toEqual({ images: 2, described: 2, cached: 0, failed: 0, omitted: 0 })
    expect(seen.map((image) => [image.name, image.origin])).toEqual([
      ["error.png", "attachment"],
      ["photo.jpg", "tool"],
    ])
    expect(messages[0]!.content[1]).toEqual({
      type: "text",
      text: expect.stringContaining("A TypeError is visible."),
    })
    const toolValue = (messages[1]!.content[0] as any).result.value
    expect(toolValue[0]).toEqual({ type: "text", text: "Image read" })
    expect(toolValue[1]).toEqual({
      type: "text",
      text: expect.stringContaining("A red square."),
    })
  })

  test("leaves non-image media alone", async () => {
    const messages = [
      {
        role: "user",
        content: [
          {
            type: "media",
            media: { mediaType: "application/pdf", source: { type: "base64", data: "cGRm", mediaType: "application/pdf" } },
          },
        ],
      },
    ]
    const stats = await replaceImages(messages, {
      modelLabel: "openrouter/vision",
      maxImages: 4,
      maxImageBytes: 1024,
      describe: async () => "unused",
    })
    expect(stats.images).toBe(0)
    expect((messages[0]!.content[0] as any).type).toBe("media")
  })

  test("cached images do not consume the per-request vision budget", async () => {
    const messages = [{ role: "user", content: [media("one.png", png), media("two.png", jpeg)] }]
    const described: string[] = []
    const stats = await replaceImages(messages, {
      modelLabel: "openrouter/vision",
      maxImages: 1,
      maxImageBytes: 1024,
      lookup: async (image) => (image.name === "one.png" ? "Cached description." : undefined),
      describe: async (image) => {
        described.push(image.name!)
        return "New description."
      },
    })

    expect(stats).toEqual({ images: 2, described: 2, cached: 1, failed: 0, omitted: 0 })
    expect(described).toEqual(["two.png"])
    expect((messages[0]!.content[0] as any).text).toContain("Cached description.")
    expect((messages[0]!.content[1] as any).text).toContain("New description.")
  })

  test("turns failures into text and enforces the image limit", async () => {
    const messages = [
      { role: "user", content: [media("one.png", png), media("two.png", png), media("three.png", png)] },
    ]
    const stats = await replaceImages(messages, {
      modelLabel: "openrouter/vision",
      maxImages: 2,
      maxImageBytes: 1024,
      describe: async () => {
        throw new Error("rate limited")
      },
    })
    expect(stats).toEqual({ images: 3, described: 0, cached: 0, failed: 2, omitted: 1 })
    expect((messages[0]!.content[0] as any).text).toContain("rate limited")
    expect((messages[0]!.content[2] as any).text).toContain("per-request limit of 2")
  })
})
