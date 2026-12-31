import { describe, expect, it } from "vitest";
import "fake-indexeddb/auto";
import { saveHandoff, takeHandoff, cleanupHandoffs } from "../../src/lib/documentHandoff.js";

describe("document handoff store", () => {
  it("round-trips a PDF blob through IndexedDB and deletes it on take", async () => {
    const id = await saveHandoff({
      name: "paper.pdf",
      type: "application/pdf",
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: "application/pdf" }),
    });
    const record = await takeHandoff(id);
    expect(record.name).toBe("paper.pdf");
    expect(record.blob).toBeInstanceOf(Blob);
    expect(record.blob.size).toBe(3);
    expect(await takeHandoff(id)).toBeNull();
  });

  it("cleans up stale handoffs", async () => {
    const id = await saveHandoff({ name: "old.pdf", blob: new Blob(["x"]) });
    await cleanupHandoffs(-1);
    expect(await takeHandoff(id)).toBeNull();
  });
});
