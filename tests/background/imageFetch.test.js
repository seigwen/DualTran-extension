import { describe, expect, it, vi } from "vitest";
import {
  IMAGE_FETCH_ERRORS,
  MAX_IMAGE_URL_LENGTH,
  arrayBufferToBase64,
  createImageFetchHandler,
  fetchImageBase64,
  isFetchableImageUrl,
  validateImageContentType,
} from "../../src/background/imageFetch.js";

function makeResponse({ ok = true, status = 200, contentType = "image/png", bytes = [1, 2, 3], contentLength } = {}) {
  const headerMap = {};
  if (contentType) headerMap["content-type"] = contentType;
  if (contentLength !== undefined) headerMap["content-length"] = String(contentLength);
  return {
    ok,
    status,
    headers: { get: (name) => headerMap[String(name).toLowerCase()] ?? null },
    arrayBuffer: vi.fn(async () => Uint8Array.from(bytes).buffer),
  };
}

describe("background imageFetch", () => {
  it("accepts only http(s) image URLs", () => {
    expect(isFetchableImageUrl("https://example.com/a.png")).toBe(true);
    expect(isFetchableImageUrl("http://example.com/a.png")).toBe(true);
    expect(isFetchableImageUrl("data:image/png;base64,AAAA")).toBe(false);
    expect(isFetchableImageUrl("blob:https://example.com/abc")).toBe(false);
    expect(isFetchableImageUrl("file:///tmp/a.png")).toBe(false);
    expect(isFetchableImageUrl("")).toBe(false);
    expect(isFetchableImageUrl("not a url")).toBe(false);
    expect(isFetchableImageUrl(`https://example.com/${"a".repeat(MAX_IMAGE_URL_LENGTH)}`)).toBe(false);
  });

  it("converts ArrayBuffer to base64", () => {
    expect(arrayBufferToBase64(Uint8Array.from([65, 66, 67]).buffer)).toBe("QUJD");
    const big = new Uint8Array(70000).fill(7);
    expect(arrayBufferToBase64(big.buffer).length).toBeGreaterThan(90000);
  });

  it("rejects gif, svg and non-image content types", () => {
    expect(validateImageContentType("image/gif")).toBe(IMAGE_FETCH_ERRORS.gif_not_supported);
    expect(validateImageContentType("image/svg+xml")).toBe(IMAGE_FETCH_ERRORS.unsupported_type);
    expect(validateImageContentType("text/html")).toBe(IMAGE_FETCH_ERRORS.unsupported_type);
    expect(validateImageContentType("image/png")).toBeNull();
    expect(validateImageContentType("image/webp; charset=binary")).toBeNull();
    expect(validateImageContentType("")).toBeNull();
  });

  it("returns permission_denied without fetching when host permission is missing", async () => {
    const fetchImpl = vi.fn();
    const result = await fetchImageBase64({
      url: "https://example.com/a.png",
      fetchImpl,
      hasHostPermission: async () => false,
    });
    expect(result).toEqual({ ok: false, error: IMAGE_FETCH_ERRORS.permission_denied });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fetches with credentials and returns base64 + media type", async () => {
    const fetchImpl = vi.fn(async () => makeResponse({ bytes: [65, 66, 67] }));
    const result = await fetchImageBase64({
      url: "https://example.com/a.png",
      fetchImpl,
      hasHostPermission: async () => true,
    });
    expect(fetchImpl).toHaveBeenCalledWith("https://example.com/a.png", { credentials: "include" });
    expect(result).toEqual({ ok: true, base64: "QUJD", mediaType: "image/png", bytes: 3 });
  });

  it("maps fetch failures, non-ok responses, gif, size and empty bodies to error codes", async () => {
    expect(
      await fetchImageBase64({
        url: "https://example.com/a.png",
        fetchImpl: async () => {
          throw new Error("net");
        },
      })
    ).toEqual({ ok: false, error: IMAGE_FETCH_ERRORS.fetch_failed });

    expect(
      await fetchImageBase64({
        url: "https://example.com/a.png",
        fetchImpl: async () => makeResponse({ ok: false, status: 404 }),
      })
    ).toEqual({ ok: false, error: IMAGE_FETCH_ERRORS.fetch_failed, status: 404 });

    expect(
      await fetchImageBase64({
        url: "https://example.com/a.gif",
        fetchImpl: async () => makeResponse({ contentType: "image/gif" }),
      })
    ).toEqual({ ok: false, error: IMAGE_FETCH_ERRORS.gif_not_supported });

    expect(
      await fetchImageBase64({
        url: "https://example.com/a.png",
        fetchImpl: async () => makeResponse({ contentLength: 999999 }),
        maxBytes: 1000,
      })
    ).toEqual({ ok: false, error: IMAGE_FETCH_ERRORS.too_large });

    expect(
      await fetchImageBase64({
        url: "https://example.com/a.png",
        fetchImpl: async () => makeResponse({ bytes: new Array(2000).fill(1) }),
        maxBytes: 1000,
      })
    ).toEqual({ ok: false, error: IMAGE_FETCH_ERRORS.too_large });

    expect(
      await fetchImageBase64({
        url: "https://example.com/a.png",
        fetchImpl: async () => makeResponse({ bytes: [] }),
      })
    ).toEqual({ ok: false, error: IMAGE_FETCH_ERRORS.empty });
  });

  it("createImageFetchHandler ignores unrelated messages and handles imageFetch", async () => {
    const handler = createImageFetchHandler({
      fetchImpl: async () => makeResponse(),
      maxBytes: 1024,
      hasHostPermission: async () => true,
    });
    expect(await handler({ action: "somethingElse" })).toBeNull();
    expect(await handler(null)).toBeNull();
    const result = await handler({ action: "imageFetch", url: "https://example.com/a.png" });
    expect(result.ok).toBe(true);
    expect(result.base64).toBe("AQID");
  });

  it("installs the site referer rule before fetching the image (pixiv i.pximg.net)", async () => {
    const order = [];
    const ensureRefererRule = vi.fn(async (spec) => {
      order.push(["ensure", spec]);
      return { ok: true, changed: true };
    });
    const fetchImpl = vi.fn(async () => {
      order.push(["fetch"]);
      return makeResponse({ bytes: [65, 66, 67] });
    });
    const handler = createImageFetchHandler({
      fetchImpl,
      maxBytes: 1024,
      hasHostPermission: async () => true,
      ensureRefererRule,
    });
    const result = await handler({
      action: "imageFetch",
      url: "https://i.pximg.net/img-original/img/2024/01/01/00/00/00/153483227_p0_master1200.jpg",
      referer: "https://www.pixiv.net/artworks/153483227",
    });
    expect(result.ok).toBe(true);
    expect(ensureRefererRule).toHaveBeenCalledWith({
      host: "i.pximg.net",
      referer: "https://www.pixiv.net/",
    });
    expect(order.map(([name]) => name)).toEqual(["ensure", "fetch"]);
  });

  it("ignores an invalid referer, keeps best-effort behavior when rule setup throws", async () => {
    const ensureRefererRule = vi.fn(async () => {
      throw new Error("dnr failed");
    });
    const fetchImpl = vi.fn(async () => makeResponse());
    const handler = createImageFetchHandler({
      fetchImpl,
      maxBytes: 1024,
      hasHostPermission: async () => true,
      ensureRefererRule,
    });

    const invalid = await handler({
      action: "imageFetch",
      url: "https://example.com/a.png",
      referer: "javascript:alert(1)",
    });
    expect(invalid.ok).toBe(true);
    expect(ensureRefererRule).not.toHaveBeenCalled();

    const tolerated = await handler({
      action: "imageFetch",
      url: "https://i.pximg.net/a.jpg",
      referer: "https://www.pixiv.net/",
    });
    expect(tolerated.ok).toBe(true);
    expect(ensureRefererRule).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does not install a referer rule when the host permission is missing", async () => {
    const ensureRefererRule = vi.fn(async () => ({ ok: true, changed: true }));
    const fetchImpl = vi.fn(async () => makeResponse());
    const result = await fetchImageBase64({
      url: "https://i.pximg.net/a.jpg",
      fetchImpl,
      hasHostPermission: async () => false,
      referer: "https://www.pixiv.net/",
      ensureRefererRule,
    });
    expect(result).toEqual({ ok: false, error: IMAGE_FETCH_ERRORS.permission_denied });
    expect(ensureRefererRule).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
