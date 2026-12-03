import { describe, expect, test } from "bun:test"
import {
  extractFileImage,
  extractMediaImage,
  type MediaPart,
} from "../src/messages.js"

const bytes = Buffer.from("fake image bytes").toString("base64")

describe("image extraction", () => {
  test("extracts base64 media attachments", () => {
    const part: MediaPart = {
      type: "media",
      filename: "diagram.png",
      media: { mediaType: "image/png", source: { type: "base64", data: bytes, mediaType: "image/png" } },
    }
    const result = extractMediaImage(part, 1024)
    expect(result).toEqual({
      type: "image",
      image: {
        mime: "image/png",
        name: "diagram.png",
        url: `data:image/png;base64,${bytes}`,
        cacheMaterial: `image/png\0${bytes}`,
        origin: "attachment",
      },
    })
  })

  test("extracts byte media", () => {
    const data = new TextEncoder().encode("image")
    const result = extractMediaImage(
      { type: "media", media: { source: { type: "bytes", data, mediaType: "image/webp" } } },
      1024,
    )
    expect(result.type).toBe("image")
    if (result.type !== "image") return
    expect(result.image.url).toBe(`data:image/webp;base64,${Buffer.from(data).toString("base64")}`)
  })

  test("extracts tool data URLs", () => {
    const result = extractFileImage(
      { type: "file", uri: `data:image/jpeg;base64,${bytes}`, mime: "image/jpeg", name: "photo.jpg" },
      1024,
    )
    expect(result).toMatchObject({
      type: "image",
      image: { mime: "image/jpeg", name: "photo.jpg", origin: "tool" },
    })
  })

  test("accepts HTTPS URLs", () => {
    const result = extractFileImage(
      { type: "file", uri: "https://example.com/image.png", mime: "image/png" },
      1024,
    )
    expect(result).toMatchObject({ type: "image", image: { url: "https://example.com/image.png" } })
  })

  test("rejects oversized and unsupported images", () => {
    const large = extractMediaImage(
      { type: "media", media: { source: { type: "base64", data: bytes, mediaType: "image/png" } } },
      1,
    )
    expect(large).toMatchObject({ type: "unsupported", reason: expect.stringContaining("exceeding") })

    const svg = extractFileImage(
      { type: "file", uri: "data:image/svg+xml;base64,PHN2Zy8+", mime: "image/svg+xml" },
      1024,
    )
    expect(svg).toMatchObject({ type: "unsupported", reason: expect.stringContaining("unsupported") })
  })
})
