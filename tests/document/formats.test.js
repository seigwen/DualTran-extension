import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { parseDocumentFile, exportDocumentFile, previewDocumentHtml } from "../../src/document/formats/index.js";

function fileOf(name, data, type = "") {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return {
    name,
    type,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

function setTranslation(parsed, map) {
  for (const seg of parsed.segments) {
    if (Object.prototype.hasOwnProperty.call(map, seg.id)) {
      seg.translation = map[seg.id];
      seg.status = "done";
    }
  }
}

function readBlob(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

async function blobText(blob) {
  return new TextDecoder().decode(await readBlob(blob));
}

describe("TXT adapter", () => {
  it("splits paragraphs and exports bilingual / translation-only", async () => {
    const parsed = await parseDocumentFile(fileOf("note.txt", "Hello world.\n\nSecond  line.\nMore."), {
      format: "txt",
      options: { documentTranslationTxtBlankLines: false },
    });
    expect(parsed.segments.length).toBe(3);
    setTranslation(parsed, { s0: "你好世界。", s1: "第二行。", s2: "更多。" });
    const bilingual = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "bilingual", fileName: "note.txt" })).blob);
    expect(bilingual).toContain("Hello world.\n你好世界。");
    const only = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "translation", fileName: "note.txt" })).blob);
    expect(only.trim()).toBe("你好世界。\n\n第二行。\n\n更多。");
    expect(previewDocumentHtml(parsed, parsed.segments, { mode: "bilingual" })).toContain("dt-trans");
  });

  it("honors the blank-line paragraph separator option", async () => {
    const parsed = await parseDocumentFile(fileOf("note.txt", "Line one.\nLine two.\n\nLine three."), {
      format: "txt",
      options: { documentTranslationTxtBlankLines: true },
    });
    expect(parsed.segments.map((s) => s.text)).toEqual(["Line one. Line two.", "Line three."]);
  });
});

describe("Markdown adapter", () => {
  it("translates headings, paragraphs, lists, tables and protects inline code", async () => {
    const md = "# Title\n\nHello `code` and [link](https://example.com).\n\n- item one\n- item two\n\n| A | B |\n| --- | --- |\n| x | y |\n\n```js\nconst a = 1;\n```\n";
    const parsed = await parseDocumentFile(fileOf("doc.md", md), { format: "markdown", options: {} });
    expect(parsed.segments.some((s) => s.text.includes("⟦"))).toBe(true);
    const titleSeg = parsed.segments.find((s) => s.meta.kind === "heading");
    const paraSeg = parsed.segments.find((s) => s.meta.kind === "paragraph");
    const linkSeg = parsed.segments.find((s) => s.text.includes("https://example.com") === false && s.meta.kind === "paragraph");
    titleSeg.translation = "标题";
    titleSeg.status = "done";
    // Replace the placeholder token with a translated sentence keeping the token.
    const token = paraSeg.meta.tokens[0];
    paraSeg.translation = `你好 ⟦0⟧ 和 [链接](⟦1⟧)。`;
    paraSeg.status = "done";
    void linkSeg;
    const exported = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "bilingual", fileName: "doc.md" })).blob);
    expect(exported).toContain("# Title\n\n# 标题");
    expect(exported).toContain("你好 `code` 和 [链接](https://example.com)。");
    expect(exported).toContain("```js\nconst a = 1;\n```");
    expect(exported).not.toContain("⟦");
    const only = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "translation", fileName: "doc.md" })).blob);
    expect(only).toContain("# 标题");
    expect(only).not.toContain("Hello");
    expect(previewDocumentHtml(parsed, parsed.segments, { mode: "bilingual" })).toContain("<h1");
  });
});

describe("HTML adapter", () => {
  const html = "<html><head><title>T</title></head><body><article><h1>Hello</h1><p>This is <b>bold</b> text.</p><p>Second para.</p><ul><li>Item one</li><li>Item two</li></ul><script>var x=1;</script></article></body></html>";

  it("parses blocks and exports bilingual HTML safely", async () => {
    const parsed = await parseDocumentFile(fileOf("page.html", html), {
      format: "html",
      options: { documentTranslationDisplayMode: "bilingual" },
    });
    expect(parsed.segments.length).toBe(5);
    setTranslation(parsed, { s0: "你好", s1: "这是粗体文本。", s2: "第二段。", s3: "项目一", s4: "项目二" });
    const out = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "bilingual", fileName: "page.html" })).blob);
    expect(out).toContain("dualtran-translation");
    expect(out).toContain("你好");
    expect(out).toContain("<script>var x=1;</script>");
  });

  it("preserves inline tags in translation-only mode", async () => {
    const parsed = await parseDocumentFile(fileOf("page.html", html), {
      format: "html",
      options: { documentTranslationDisplayMode: "translation" },
    });
    const boldSegs = parsed.segments.filter((s) => s.meta.blockIndex === 1);
    expect(boldSegs.length).toBeGreaterThan(1);
    for (const seg of boldSegs) {
      seg.translation = seg.text === "This is" ? "这是" : seg.text === "bold" ? "粗体" : "文本。";
      seg.status = "done";
    }
    const out = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "translation", fileName: "page.html" })).blob);
    expect(out).toContain("<b>粗体</b>");
    expect(out).toContain("这是");
  });
});

describe("JSON adapter", () => {
  it("translates values by default and keys when selected", async () => {
    const json = JSON.stringify({ title: "Hello", list: ["One", "Two"], nested: { count: 3 } }, null, 2);
    const parsed = await parseDocumentFile(fileOf("data.json", json), { format: "json", options: {} });
    expect(parsed.segments.map((s) => s.text)).toEqual(["Hello", "One", "Two"]);
    setTranslation(parsed, { s0: "你好", s1: "一", s2: "二" });
    const only = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "translation", fileName: "data.json" })).blob);
    expect(JSON.parse(only)).toEqual({ title: "你好", list: ["一", "二"], nested: { count: 3 } });

    const keysParsed = await parseDocumentFile(fileOf("data.json", json), {
      format: "json",
      options: { documentTranslationJsonScope: "key" },
    });
    expect(keysParsed.segments.map((s) => s.text)).toEqual(["title", "list", "nested", "count"]);
    setTranslation(keysParsed, { s0: "标题" });
    const keyOut = await blobText((await exportDocumentFile(keysParsed, keysParsed.segments, { mode: "translation", fileName: "data.json" })).blob);
    expect(JSON.parse(keyOut).标题).toBe("Hello");
  });

  it("throws a coded error on invalid JSON", async () => {
    await expect(parseDocumentFile(fileOf("bad.json", "{ nope"), { format: "json", options: {} })).rejects.toMatchObject({ code: "json_parse_failed" });
  });
});

describe("Subtitle adapter", () => {
  const srt = "1\n00:00:01,000 --> 00:00:02,500\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nWorld\nSecond line\n";

  it("round-trips SRT bilingual and dual-track output", async () => {
    const parsed = await parseDocumentFile(fileOf("sub.srt", srt), { format: "subtitle", options: {} });
    expect(parsed.segments.length).toBe(2);
    setTranslation(parsed, { s0: "你好", s1: "世界\n第二行" });
    const bilingual = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "bilingual", fileName: "sub.srt", settings: {} })).blob);
    expect(bilingual).toContain("Hello\n你好");
    expect(bilingual).toContain("第二行");
    const dual = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "bilingual", fileName: "sub.srt", settings: { subtitleTrack: "dual" } })).blob);
    expect(dual).toContain("1\n00:00:01,000 --> 00:00:02,500\n你好");
    expect(dual).toContain("2\n00:00:01,000 --> 00:00:02,500\nHello");
    expect(dual).toContain("\nWorld\nSecond line");
    const ordered = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "bilingual", fileName: "sub.srt", settings: { subtitleOrder: "translation" } })).blob);
    expect(ordered).toContain("你好\nHello");
    const plain = await blobText((await exportDocumentFile(parsed, parsed.segments, { mode: "translation", fileName: "sub.srt", exportKind: "plainText", settings: {} })).blob);
    expect(plain.trim()).toBe("你好\n世界\n第二行");
  });

  it("parses and renders VTT, ASS and LRC", async () => {
    const vtt = "WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n";
    const vttParsed = await parseDocumentFile(fileOf("sub.vtt", vtt), { format: "subtitle", options: {} });
    setTranslation(vttParsed, { s0: "你好" });
    const vttOut = await blobText((await exportDocumentFile(vttParsed, vttParsed.segments, { mode: "bilingual", fileName: "sub.vtt", settings: {} })).blob);
    expect(vttOut).toMatch(/00:00:00\.000 --> 00:00:02\.000\nHello\n你好/);

    const ass = "[Script Info]\nTitle: Test\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\i1}Hello\\Nworld\n";
    const assParsed = await parseDocumentFile(fileOf("sub.ass", ass), { format: "subtitle", options: {} });
    expect(assParsed.segments[0].text).toContain("Hello");
    setTranslation(assParsed, { s0: "你好 世界" });
    const assOut = await blobText((await exportDocumentFile(assParsed, assParsed.segments, { mode: "bilingual", fileName: "sub.ass", settings: {} })).blob);
    expect(assOut).toContain("[Script Info]");
    expect(assOut).toContain("{\\i1}Hello world\\N你好 世界");

    const lrc = "[00:01.00]Hello\n[00:03.50]World\n";
    const lrcParsed = await parseDocumentFile(fileOf("sub.lrc", lrc), { format: "subtitle", options: {} });
    setTranslation(lrcParsed, { s0: "你好", s1: "世界" });
    const lrcOut = await blobText((await exportDocumentFile(lrcParsed, lrcParsed.segments, { mode: "bilingual", fileName: "sub.lrc", settings: {} })).blob);
    expect(lrcOut).toContain("[00:01.00]Hello");
    expect(lrcOut).toContain("[00:01.00]你好");
    expect(lrcOut).toContain("[00:03.50]世界");
  });
});

describe("DOCX adapter", () => {
  async function makeDocx() {
    const zip = new JSZip();
    zip.file("[Content_Types].xml", "<Types/>");
    zip.file(
      "word/document.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
        <w:p><w:r><w:t>Hello world</w:t></w:r></w:p>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title here</w:t></w:r></w:p>
      </w:body></w:document>`
    );
    zip.file(
      "word/header1.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Header text</w:t></w:r></w:p></w:hdr>`
    );
    return zip.generateAsync({ type: "uint8array" });
  }

  it("parses body + header paragraphs and exports translated DOCX", async () => {
    const bytes = await makeDocx();
    const parsed = await parseDocumentFile(fileOf("doc.docx", bytes), { format: "docx", options: {} });
    const texts = parsed.segments.map((s) => s.text);
    expect(texts).toEqual(["Hello world", "Title here", "Header text"]);
    setTranslation(parsed, { s0: "你好世界", s1: "标题", s2: "页眉" });
    const only = await exportDocumentFile(parsed, parsed.segments, { mode: "translation", fileName: "doc.docx" });
    const zip = await JSZip.loadAsync(await readBlob(only.blob));
    const docXml = await zip.file("word/document.xml").async("string");
    expect(docXml).toContain("你好世界");
    expect(docXml).toContain("标题");
    expect(docXml).not.toContain("Hello world");
    const headerXml = await zip.file("word/header1.xml").async("string");
    expect(headerXml).toContain("页眉");

    const bilingual = await exportDocumentFile(parsed, parsed.segments, { mode: "bilingual", fileName: "doc.docx" });
    const zip2 = await JSZip.loadAsync(await readBlob(bilingual.blob));
    const docXml2 = await zip2.file("word/document.xml").async("string");
    expect(docXml2).toContain("Hello world");
    expect(docXml2).toContain("你好世界");
  });
});

describe("EPUB adapter", () => {
  async function makeEpub() {
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
    zip.file("META-INF/container.xml", `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
    zip.file(
      "OEBPS/content.opf",
      `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="c1" href="chapter1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="chapter2.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`
    );
    zip.file(
      "OEBPS/chapter1.xhtml",
      `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>One</title></head><body><h1>Chapter One</h1><p>First paragraph.</p></body></html>`
    );
    zip.file(
      "OEBPS/chapter2.xhtml",
      `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Two</title></head><body><h1>Chapter Two</h1><p>Second paragraph.</p></body></html>`
    );
    return zip.generateAsync({ type: "uint8array" });
  }

  it("parses chapters and exports a translated EPUB zip", async () => {
    const bytes = await makeEpub();
    const parsed = await parseDocumentFile(fileOf("book.epub", bytes), { format: "epub", options: {} });
    expect(parsed.doc.chapters.length).toBe(2);
    expect(parsed.doc.chapters[0].title).toBe("Chapter One");
    expect(parsed.segments.length).toBe(4);
    setTranslation(parsed, { s0: "第一章", s1: "第一段。", s2: "第二章", s3: "第二段。" });
    const exported = await exportDocumentFile(parsed, parsed.segments, { mode: "bilingual", fileName: "book.epub" });
    const zip = await JSZip.loadAsync(await readBlob(exported.blob));
    const chapter1 = await zip.file("OEBPS/chapter1.xhtml").async("string");
    expect(chapter1).toContain("第一章");
    expect(chapter1).toContain("dualtran-translation");
    expect(await zip.file("mimetype").async("string")).toBe("application/epub+zip");
  });
});
