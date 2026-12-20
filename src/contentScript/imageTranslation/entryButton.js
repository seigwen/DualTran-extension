/**
 * Floating page-level manga entry button (plan 152 P1).
 *
 * Shown on built-in manga sites while `imageMangaEntry` is on. Clicking it
 * translates every large image on the page (and new images as you scroll);
 * clicking again restores all originals.
 */

export function createImageEntryButton({ document, t, onToggle, onExport }) {
  let host = null;
  let shadow = null;
  let button = null;
  let glyph = null;
  let progress = null;
  let exportButton = null;
  let state = "original";
  let done = 0;
  let total = 0;
  let translatedCount = 0;
  let visible = false;

  function ensure() {
    if (host) return;
    const doc = document;
    host = doc.createElement("div");
    host.id = "dualtran-image-entry-host";
    host.className = "notranslate";
    host.setAttribute("translate", "no");
    host.style.cssText = [
      "position: fixed",
      "top: 50%",
      "right: 4px",
      "margin-top: 64px",
      "z-index: 2147483645",
    ].join(";");
    shadow = host.attachShadow({ mode: "open" });
    button = doc.createElement("button");
    button.id = "dualtran-image-entry-btn";
    button.type = "button";
    button.style.cssText = [
      "all: initial",
      "display: flex",
      "flex-direction: column",
      "align-items: center",
      "justify-content: center",
      "width: 40px",
      "height: 40px",
      "border-radius: 999px",
      "background: linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%)",
      "color: #ffffff",
      "box-shadow: 0 10px 22px rgba(37, 99, 235, 0.32)",
      "cursor: pointer",
      "user-select: none",
    ].join(";");
    glyph = doc.createElement("span");
    glyph.textContent = "\u{1F5BC}";
    glyph.style.cssText = "font-size: 18px; line-height: 1;";
    progress = doc.createElement("span");
    progress.setAttribute("data-dualtran-image-entry-progress", "1");
    progress.style.cssText =
      "font: 10px/1.1 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif; color: #ffffff;";
    button.appendChild(glyph);
    button.appendChild(progress);
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      onToggle();
    });
    shadow.appendChild(button);
    exportButton = doc.createElement("button");
    exportButton.id = "dualtran-image-entry-export-btn";
    exportButton.type = "button";
    exportButton.setAttribute("data-dualtran-image-entry-export", "1");
    exportButton.style.cssText = [
      "all: initial",
      "display: block",
      "width: 40px",
      "height: 40px",
      "margin-top: 8px",
      "border-radius: 999px",
      "background: #f3f4f6",
      "color: #1f2937",
      "box-shadow: 0 6px 16px rgba(15, 23, 42, 0.18)",
      "cursor: pointer",
      "user-select: none",
      "font-size: 18px",
      "line-height: 40px",
      "text-align: center",
    ].join(";");
    exportButton.textContent = "\u2913";
    exportButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (exportButton.disabled) return;
      if (typeof onExport === "function") onExport();
    });
    shadow.appendChild(exportButton);
    const root = doc.documentElement || doc.body;
    if (root) root.appendChild(host);
  }

  function applyState() {
    if (!host || !button) return;
    button.setAttribute("data-state", state);
    let label;
    if (state === "translating") {
      label = t("imageEntryTranslating", [String(done), String(total)]);
      progress.textContent = `${done}/${total}`;
      progress.style.display = "";
    } else if (state === "translated") {
      label = t("imageEntryRestore");
      progress.textContent = "";
      progress.style.display = "none";
    } else {
      label = t("imageEntryTranslate");
      progress.textContent = "";
      progress.style.display = "none";
    }
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
    if (exportButton) {
      const canExport = translatedCount > 0;
      const exportLabel = canExport ? t("imageExportChapter") : t("imageExportNone");
      exportButton.disabled = !canExport;
      exportButton.setAttribute("aria-label", exportLabel);
      exportButton.setAttribute("title", exportLabel);
      exportButton.style.opacity = canExport ? "1" : "0.5";
      exportButton.style.cursor = canExport ? "pointer" : "default";
    }
    host.style.display = visible ? "" : "none";
  }

  function setState(next, details = {}) {
    state = next === "translating" || next === "translated" ? next : "original";
    if (typeof details.done === "number") done = details.done;
    if (typeof details.total === "number") total = details.total;
    if (typeof details.translatedCount === "number") translatedCount = details.translatedCount;
    if (state !== "translating") {
      done = state === "translated" ? total : 0;
    }
  }

  function show() {
    ensure();
    visible = true;
    applyState();
  }

  function hide() {
    visible = false;
    if (host) host.style.display = "none";
  }

  function destroy() {
    visible = false;
    if (host && host.parentNode) host.parentNode.removeChild(host);
    host = null;
    shadow = null;
    button = null;
    glyph = null;
    progress = null;
    exportButton = null;
  }

  function refresh() {
    if (visible) applyState();
  }

  return {
    show,
    hide,
    destroy,
    setState,
    refresh,
    getState: () => state,
    getHost: () => host,
    getButton: () => button,
    getExportButton: () => exportButton,
    isVisible: () => Boolean(visible && host && host.style.display !== "none"),
  };
}
