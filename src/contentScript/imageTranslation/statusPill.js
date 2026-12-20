/**
 * Per-image status pill layer (plan 152 P1).
 *
 * Shows a small non-translatable pill anchored at the image's top-left corner
 * while the image is being translated or when it failed. Error pills carry a
 * Retry button; success hides the pill (no residual UI).
 */

export function createImageStatusLayer({ document, t }) {
  const entries = new Map(); // img -> { host, shadow, label, retry, onRetry }

  function ensureEntry(img) {
    let entry = entries.get(img);
    if (entry) return entry;
    const doc = document;
    const host = doc.createElement("div");
    host.className = "notranslate dualtran-image-status-host";
    host.setAttribute("translate", "no");
    host.style.cssText = "position: fixed; z-index: 2147483644; pointer-events: none;";
    const shadow = host.attachShadow({ mode: "open" });
    const pill = doc.createElement("div");
    pill.style.cssText = [
      "display: flex",
      "align-items: center",
      "gap: 6px",
      "padding: 4px 8px",
      "border-radius: 999px",
      "background: rgba(17, 24, 39, 0.92)",
      "color: #ffffff",
      "font: 12px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
      "box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25)",
      "max-width: 320px",
    ].join(";");
    const label = doc.createElement("span");
    label.setAttribute("data-dualtran-image-status-label", "1");
    const retry = doc.createElement("button");
    retry.type = "button";
    retry.setAttribute("data-dualtran-image-status-retry", "1");
    retry.textContent = t("imageStateRetry");
    retry.style.cssText = [
      "all: initial",
      "font: 12px/1.2 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
      "color: #93c5fd",
      "background: transparent",
      "border: none",
      "cursor: pointer",
      "padding: 0",
    ].join(";");
    retry.style.display = "none";
    pill.appendChild(label);
    pill.appendChild(retry);
    shadow.appendChild(pill);
    const root = doc.documentElement || doc.body;
    if (root) root.appendChild(host);
    entry = { host, shadow, label, retry, onRetry: null };
    retry.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const current = entries.get(img);
      if (current && typeof current.onRetry === "function") current.onRetry();
    });
    entries.set(img, entry);
    return entry;
  }

  function position(entry, img) {
    const rect =
      typeof img.getBoundingClientRect === "function"
        ? img.getBoundingClientRect()
        : { left: 0, top: 0 };
    entry.host.style.left = `${Math.round(rect.left + 4)}px`;
    entry.host.style.top = `${Math.round(rect.top + 4)}px`;
  }

  function show(img, { text, retry = false, onRetry = null } = {}) {
    if (!img) return;
    const entry = ensureEntry(img);
    entry.label.textContent = text == null ? "" : String(text);
    entry.retry.style.display = retry ? "" : "none";
    entry.host.style.pointerEvents = retry ? "auto" : "none";
    entry.onRetry = retry ? onRetry : null;
    entry.host.style.display = "block";
    position(entry, img);
  }

  function hide(img) {
    const entry = entries.get(img);
    if (!entry) return;
    if (entry.host.parentNode) entry.host.parentNode.removeChild(entry.host);
    entries.delete(img);
  }

  function destroy() {
    for (const img of Array.from(entries.keys())) hide(img);
  }

  return {
    show,
    hide,
    destroy,
    count: () => entries.size,
    has: (img) => entries.has(img),
  };
}
