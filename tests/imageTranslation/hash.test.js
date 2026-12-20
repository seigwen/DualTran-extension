import { describe, expect, it } from "vitest";
import { base64ToBytes, sha256Hex } from "../../src/core/imageTranslation/hash.js";

describe("imageTranslation hash helpers", () => {
  it("computes standard SHA-256 hex vectors", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    );
  });

  it("hashes raw bytes identically to the UTF-8 string form", () => {
    const bytes = new TextEncoder().encode("hello world");
    expect(sha256Hex(bytes)).toBe(sha256Hex("hello world"));
    expect(sha256Hex(bytes.buffer)).toBe(sha256Hex("hello world"));
    expect(sha256Hex(bytes)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("decodes base64 image bytes", () => {
    expect(Array.from(base64ToBytes("QUJD"))).toEqual([65, 66, 67]);
    expect(Array.from(base64ToBytes(""))).toEqual([]);
    expect(sha256Hex(base64ToBytes("QUJD"))).toBe(sha256Hex("ABC"));
  });
});
