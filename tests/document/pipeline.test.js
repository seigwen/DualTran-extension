import { describe, expect, it, vi } from "vitest";
import { runTranslationPipeline } from "../../src/document/pipeline.js";
import { createSegment, segmentStats } from "../../src/core/document/segments.js";
import {
  buildDocumentSystemPrompt,
  buildDocAiMessages,
  parseDocAiResponse,
} from "../../src/core/document/prompt.js";
import {
  saveJob,
  getJob,
  saveJobFile,
  getJobFile,
  updateJobTranslations,
  updateJobStoredPages,
  deleteJob,
  clearAllJobs,
  listHistory,
  deleteHistoryEntry,
  clearHistory,
  pruneJobs,
  getCacheStats,
  buildJobId,
  sha256Hex,
  pruneHistory,
} from "../../src/document/jobStore.js";
import "fake-indexeddb/auto";

describe("document translation pipeline", () => {
  it("dedupes identical texts, batches and retries failed batches by splitting", async () => {
    const segments = [
      createSegment("s0", "Hello"),
      createSegment("s1", "Hello"),
      createSegment("s2", "World"),
      createSegment("s3", "Fail"),
      createSegment("s4", "   "),
    ];
    const calls = [];
    const translator = {
      batchLimits: { maxSegments: 10, maxChars: 1000 },
      async translateBatch(texts) {
        calls.push(texts.slice());
        return {
          outcomes: texts.map((text) => (text === "Fail" ? { ok: false, error: "bad" } : { ok: true, text: `T:${text}` })),
        };
      },
    };
    const stats = await runTranslationPipeline({ segments, translator });
    expect(calls[0]).toEqual(["Hello", "World", "Fail"]);
    expect(segments[0].translation).toBe("T:Hello");
    expect(segments[1].translation).toBe("T:Hello");
    expect(segments[2].translation).toBe("T:World");
    expect(segments[3].status).toBe("failed");
    expect(segments[4].status).toBe("skipped");
    expect(stats.done).toBe(3);
    expect(stats.failed).toBe(1);
  });

  it("passes context builder output to the translator and preserves edited segments", async () => {
    const segments = [createSegment("s0", "Keep me"), createSegment("s1", "Translate me")];
    segments[1].edited = true;
    segments[1].translation = "Edited";
    segments[1].status = "done";
    const seen = [];
    const translator = {
      batchLimits: { maxSegments: 10, maxChars: 1000 },
      async translateBatch(texts, opts) {
        seen.push({ texts, context: opts.context });
        return { outcomes: texts.map((text) => ({ ok: true, text: `X:${text}` })) };
      },
    };
    await runTranslationPipeline({
      segments,
      translator,
      contextBuilder: () => "CTX",
    });
    expect(seen[0].texts).toEqual(["Keep me"]);
    expect(seen[0].context).toBe("CTX");
    expect(segments[1].translation).toBe("Edited");
  });

  it("stops on abort", async () => {
    const segments = [createSegment("s0", "Hello")];
    const controller = new AbortController();
    controller.abort();
    const translator = { batchLimits: { maxSegments: 10, maxChars: 100 }, translateBatch: vi.fn() };
    await expect(
      runTranslationPipeline({ segments, translator, signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(translator.translateBatch).not.toHaveBeenCalled();
  });
});

describe("document prompt protocol", () => {
  it("appends glossary and custom prompt to the system prompt", () => {
    const system = buildDocumentSystemPrompt({
      targetLanguageName: "Chinese",
      documentTitle: "My Paper",
      glossary: [{ from: "Transformer", to: "Transformer 模型" }],
      customPrompt: "Keep citations intact.",
    });
    expect(system).toContain("Transformer");
    expect(system).toContain("Keep citations intact.");
    expect(system).toContain("译泽");
  });

  it("builds messages with context before XML blocks", () => {
    const { messages } = buildDocAiMessages({
      targetLanguageName: "Chinese",
      documentTitle: "Doc",
      context: "Context (preceding paragraphs, for consistency only; do NOT translate this section):\nSRC: a\nDST: b",
      segments: [{ id: "b0", text: "Hello <world> & more" }],
    });
    const user = messages[2].content;
    expect(user.indexOf("Context (preceding")).toBeLessThan(user.indexOf("<译泽"));
    expect(user).toContain("Hello &lt;world&gt; &amp; more");
    expect(messages[0].role).toBe("system");
    expect(messages[1].role).toBe("assistant");
  });

  it("parses only allowed ids and decodes entities", () => {
    const parsed = parseDocAiResponse(
      '<译泽 id="b0">你好 &amp; &lt;世界&gt;</译泽><译泽 id="b1">ignored</译泽>',
      ["b0"]
    );
    expect(parsed.get("b0")).toBe("你好 & <世界>");
    expect(parsed.has("b1")).toBe(false);
    expect(parseDocAiResponse("no xml here", ["b0"]).size).toBe(0);
  });
});

describe("document job store", () => {
  it("stores jobs/files, updates translations and history, and prunes", async () => {
    await clearAllJobs().catch(() => {});
    await clearHistory().catch(() => {});
    const fileHash = await sha256Hex("file-content");
    const id = await buildJobId(fileHash, "fp");
    const job = {
      id,
      fileHash,
      optionsFingerprint: "fp",
      parserVersion: "doc-v1",
      format: "txt",
      name: "note.txt",
      size: 12,
      targetLanguage: "zh-CN",
      serviceKey: "google",
      options: {},
      translations: {},
      edited: {},
      status: "ready",
    };
    await saveJob(job);
    await saveJobFile(id, new Blob(["hello"], { type: "text/plain" }));
    expect((await getJob(id)).name).toBe("note.txt");
    const storedBlob = await getJobFile(id);
    const storedText = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(storedBlob);
    });
    expect(storedText).toBe("hello");
    await updateJobTranslations(id, { translations: { s0: "你好" }, edited: {}, status: "done" });
    const updated = await getJob(id);
    expect(updated.translations.s0).toBe("你好");
    expect(updated.status).toBe("done");
    await updateJobStoredPages(id, [{ page: 1, width: 100, height: 100, blocks: [] }], 1);
    expect((await getJob(id)).storedPages).toHaveLength(1);
    const history = await listHistory();
    expect(history.some((h) => h.id === id)).toBe(true);
    const stats = await getCacheStats();
    expect(stats.count).toBeGreaterThanOrEqual(1);
    await deleteHistoryEntry(id);
    expect((await listHistory()).some((h) => h.id === id)).toBe(false);
    await deleteJob(id);
    expect(await getJob(id)).toBeNull();
    expect(await getJobFile(id)).toBeNull();
  });

  it("prunes jobs beyond the max count and history beyond the max entries", async () => {
    for (let i = 0; i < 4; i += 1) {
      await saveJob({
        id: `prune-${i}`,
        name: `f${i}.txt`,
        format: "txt",
        size: 10,
        translations: {},
        edited: {},
        status: "done",
        updatedAt: Date.now() + i * 1000,
      });
    }
    await pruneJobs({ maxJobs: 2, maxTotalBytes: 1e9, maxAgeMs: 1e9 });
    const remaining = (await listHistory()).filter((h) => h.id.startsWith("prune-"));
    const jobsLeft = [];
    for (let i = 0; i < 4; i += 1) {
      if (await getJob(`prune-${i}`)) jobsLeft.push(i);
    }
    expect(jobsLeft.length).toBeLessThanOrEqual(2);
    void remaining;
    await pruneHistory({ maxEntries: 1, maxAgeMs: 1e9 });
    expect((await listHistory()).length).toBeLessThanOrEqual(1);
    await clearAllJobs();
    await clearHistory();
  });
});
