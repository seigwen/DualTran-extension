import { beforeEach, describe, expect, it, vi } from "vitest";
import { createImageEntryButton } from "../../src/contentScript/imageTranslation/entryButton.js";
import { createImageStatusLayer } from "../../src/contentScript/imageTranslation/statusPill.js";

beforeEach(() => {
  document.documentElement.innerHTML = "<head></head><body></body>";
});

describe("image entry button (manga sites)", () => {
  it("renders localized titles per state and toggles on click", () => {
    const onToggle = vi.fn();
    const t = (key, subs) => (subs ? `${key}:${subs.join("/")}` : key);
    const entry = createImageEntryButton({ document, t, onToggle });
    entry.show();
    const host = entry.getHost();
    expect(host.id).toBe("dualtran-image-entry-host");
    expect(host.className).toContain("notranslate");
    expect(host.getAttribute("translate")).toBe("no");
    const button = entry.getButton();
    expect(button.getAttribute("data-state")).toBe("original");
    expect(button.getAttribute("title")).toBe("imageEntryTranslate");

    entry.setState("translating", { done: 3, total: 12 });
    entry.refresh();
    expect(button.getAttribute("data-state")).toBe("translating");
    expect(button.getAttribute("title")).toBe("imageEntryTranslating:3/12");
    expect(button.querySelector("[data-dualtran-image-entry-progress]").textContent).toBe("3/12");

    entry.setState("translated", { done: 12, total: 12 });
    entry.refresh();
    expect(button.getAttribute("data-state")).toBe("translated");
    expect(button.getAttribute("title")).toBe("imageEntryRestore");

    button.click();
    expect(onToggle).toHaveBeenCalledTimes(1);

    entry.hide();
    expect(host.style.display).toBe("none");
    entry.show();
    expect(host.style.display).toBe("");
    entry.destroy();
    expect(document.getElementById("dualtran-image-entry-host")).toBeNull();
  });

  it("renders the chapter export button disabled until translated images exist", () => {
    const onToggle = vi.fn();
    const onExport = vi.fn();
    const t = (key, subs) => (subs ? `${key}:${subs.join("/")}` : key);
    const entry = createImageEntryButton({ document, t, onToggle, onExport });
    entry.show();
    const exportButton = entry.getExportButton();
    expect(exportButton).not.toBeNull();
    expect(exportButton.id).toBe("dualtran-image-entry-export-btn");
    expect(exportButton.disabled).toBe(true);
    expect(exportButton.getAttribute("title")).toBe("imageExportNone");

    entry.setState("translated", { done: 2, total: 2, translatedCount: 2 });
    entry.refresh();
    expect(exportButton.disabled).toBe(false);
    expect(exportButton.getAttribute("title")).toBe("imageExportChapter");
    exportButton.click();
    expect(onExport).toHaveBeenCalledTimes(1);
    expect(onToggle).not.toHaveBeenCalled();

    entry.setState("original", { translatedCount: 0 });
    entry.refresh();
    expect(exportButton.disabled).toBe(true);
    entry.destroy();
    expect(document.getElementById("dualtran-image-entry-host")).toBeNull();
  });
});

describe("per-image status pill", () => {
  it("shows status text, hides, and wires the retry button", () => {
    const img = document.createElement("img");
    img.getBoundingClientRect = () => ({ left: 30, top: 40 });
    document.body.appendChild(img);
    const onRetry = vi.fn();
    const layer = createImageStatusLayer({ document, t: (key) => key });

    layer.show(img, { text: "imageStateTranslating" });
    expect(layer.count()).toBe(1);
    expect(layer.has(img)).toBe(true);
    const host = document.querySelector(".dualtran-image-status-host");
    expect(host.className).toContain("notranslate");
    expect(host.getAttribute("translate")).toBe("no");
    expect(host.style.left).toBe("34px");
    expect(host.style.top).toBe("44px");
    const retry = host.shadowRoot.querySelector("[data-dualtran-image-status-retry]");
    expect(retry.style.display).toBe("none");

    layer.show(img, { text: "imageStateError", retry: true, onRetry });
    expect(host.shadowRoot.querySelector("[data-dualtran-image-status-label]").textContent).toBe(
      "imageStateError"
    );
    expect(retry.style.display).toBe("");
    retry.click();
    expect(onRetry).toHaveBeenCalledTimes(1);

    layer.hide(img);
    expect(layer.count()).toBe(0);
    expect(document.querySelector(".dualtran-image-status-host")).toBeNull();
  });

  it("destroy removes every pill host", () => {
    const a = document.createElement("img");
    const b = document.createElement("img");
    document.body.append(a, b);
    const layer = createImageStatusLayer({ document, t: (key) => key });
    layer.show(a, { text: "A" });
    layer.show(b, { text: "B" });
    expect(layer.count()).toBe(2);
    layer.destroy();
    expect(layer.count()).toBe(0);
    expect(document.querySelectorAll(".dualtran-image-status-host")).toHaveLength(0);
  });
});
