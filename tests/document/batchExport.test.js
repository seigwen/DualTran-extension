import { describe, expect, it, beforeEach } from "vitest";
import "fake-indexeddb/auto";
import JSZip from "jszip";
import {
  saveJob,
  saveJobFile,
  clearAllJobs,
  clearHistory,
} from "../../src/document/jobStore.js";
import { exportBatchZip } from "../../src/document/batchExport.js";

function readBlob(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function fileOf(name, text) {
  const bytes = new TextEncoder().encode(text);
  return {
    name,
    type: "text/plain",
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

describe("batch export ZIP", () => {
  beforeEach(async () => {
    await clearAllJobs();
    await clearHistory();
  });

  it("packs completed jobs with the chosen mode and skips failed items", async () => {
    const items = [
      { id: "q1", name: "a.txt", status: "done", jobId: "job-a" },
      { id: "q2", name: "b.txt", status: "done", jobId: "job-b" },
      { id: "q3", name: "c.txt", status: "failed", jobId: "job-c" },
    ];
    for (const [id, name, text, translation] of [
      ["job-a", "a.txt", "Hello", "你好"],
      ["job-b", "b.txt", "World", "世界"],
    ]) {
      await saveJob({
        id,
        name,
        format: "txt",
        size: 10,
        targetLanguage: "zh-CN",
        serviceKey: "google",
        options: {},
        translations: { s0: translation },
        edited: {},
        status: "done",
      });
      await saveJobFile(id, new Blob([text], { type: "text/plain" }));
    }
    const exported = await exportBatchZip(items, { mode: "bilingual" });
    expect(exported.included).toHaveLength(2);
    expect(exported.skipped).toHaveLength(0);
    const zip = await JSZip.loadAsync(await readBlob(exported.blob));
    const names = Object.keys(zip.files).sort();
    expect(names).toEqual(["a.bilingual.txt", "b.bilingual.txt"]);
    const a = await zip.file("a.bilingual.txt").async("string");
    expect(a).toContain("Hello");
    expect(a).toContain("你好");
  });

  it("adds a numeric suffix for duplicate names", async () => {
    const items = [];
    for (const id of ["dup-1", "dup-2"]) {
      await saveJob({
        id,
        name: "same.txt",
        format: "txt",
        size: 5,
        translations: { s0: "Text" },
        edited: {},
        status: "done",
      });
      await saveJobFile(id, new Blob(["Same"], { type: "text/plain" }));
      items.push({ id, name: "same.txt", status: "done", jobId: id });
    }
    const exported = await exportBatchZip(items, { mode: "translation" });
    const zip = await JSZip.loadAsync(await readBlob(exported.blob));
    const names = Object.keys(zip.files).sort();
    expect(names).toEqual(["same.translation (2).txt", "same.translation.txt"]);
    const content = await zip.file("same.translation.txt").async("string");
    expect(content).toContain("Text");
  });
});
