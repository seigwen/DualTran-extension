"use strict";

/**
 * Enhance short static <select> elements (2–3 options) into accessible radio
 * groups. The original <select> stays in the DOM (hidden) so existing
 * `el.onchange` / `el.value` code paths and storage handlers keep working.
 *
 * Not converted:
 *   - selects with fewer than 2 or more than 3 options (long / dynamic lists)
 *   - `.add` selects (translate-site/language add pickers)
 *   - `[data-keep-select]` selects (language, provider, model, reasoning)
 *   - selects with disabled options or multiple selection
 *   - selects without an id
 */

const patchedPrototypes = new WeakSet();
const enhancedSelects = new WeakMap();
const selectSyncs = new WeakMap();

function isEligibleSelect(select, excludedIds) {
  if (!select || select.tagName !== "SELECT") return false;
  if (!select.id) return false;
  if (select.multiple) return false;
  if (excludedIds.has(select.id)) return false;
  if (select.classList.contains("add")) return false;
  if (select.hasAttribute("data-keep-select")) return false;
  if (select.hasAttribute("data-dt-radio-enhanced")) return false;
  if (select.classList.contains("dt-select-hidden")) return false;
  const options = Array.from(select.options);
  if (options.length < 2 || options.length > 3) return false;
  if (options.some((option) => option.disabled)) return false;
  return true;
}

/**
 * Wrap HTMLSelectElement.prototype.value once per realm so that code assigning
 * `select.value = x` also updates the enhanced radio group. A per-instance
 * defineProperty does not work on jsdom's proxy-wrapped DOM elements (the proxy
 * set trap rejects accessor descriptors), and the prototype hook keeps the
 * original getter/setter semantics intact for every other select.
 */
function ensureValueHook(win) {
  const proto = win && win.HTMLSelectElement && win.HTMLSelectElement.prototype;
  if (!proto || patchedPrototypes.has(proto)) return;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
  if (!descriptor || typeof descriptor.get !== "function" || typeof descriptor.set !== "function") {
    return;
  }
  patchedPrototypes.add(proto);
  Object.defineProperty(proto, "value", {
    configurable: true,
    enumerable: descriptor.enumerable,
    get() {
      return descriptor.get.call(this);
    },
    set(next) {
      descriptor.set.call(this, next);
      const radioSync = enhancedSelects.get(this);
      if (radioSync) radioSync();
      const selectSync = selectSyncs.get(this);
      if (selectSync) selectSync();
    },
  });
}

function findLabelFor(doc, selectId) {
  for (const label of doc.querySelectorAll("label[for]")) {
    if (label.getAttribute("for") === selectId) return label;
  }
  return null;
}

function applyGroupLabel(select, group, doc) {
  const ariaLabelledby = select.getAttribute("aria-labelledby");
  if (ariaLabelledby) {
    group.setAttribute("aria-labelledby", ariaLabelledby);
    return;
  }
  const ariaLabel = select.getAttribute("aria-label");
  if (ariaLabel) {
    group.setAttribute("aria-label", ariaLabel);
    return;
  }
  const label = findLabelFor(doc, select.id);
  if (label) {
    if (!label.id) label.id = `${select.id}-label`;
    group.setAttribute("aria-labelledby", label.id);
    return;
  }
  const previous = select.previousElementSibling;
  if (previous && previous.tagName === "P") {
    const text = (previous.textContent || "").trim();
    if (text) group.setAttribute("aria-label", text);
  }
}

function enhanceOne(select, doc, win) {
  const group = doc.createElement("div");
  group.className = "dt-radio-group";
  group.setAttribute("role", "radiogroup");
  applyGroupLabel(select, group, doc);

  const options = Array.from(select.options);
  const radios = [];
  const EventCtor = (win && win.Event) || Event;

  const syncRadios = () => {
    let current;
    try {
      current = select.value;
    } catch (_error) {
      current = "";
    }
    for (const radio of radios) {
      radio.checked = radio.value === current;
    }
  };

  for (const option of options) {
    const value = option.value;
    const radioId = `${select.id}-${value}`;

    const label = doc.createElement("label");
    label.className = "dt-radio-option";
    label.setAttribute("for", radioId);

    const radio = doc.createElement("input");
    radio.type = "radio";
    radio.className = "dt-radio";
    radio.id = radioId;
    radio.name = select.id;
    radio.value = value;
    radio.checked = value === select.value;

    const text = doc.createElement("span");
    text.className = "dt-radio-label";
    text.textContent = (option.textContent || "").trim();
    const i18nKey = option.getAttribute("data-i18n");
    if (i18nKey) text.setAttribute("data-i18n", i18nKey);

    label.appendChild(radio);
    label.appendChild(text);
    group.appendChild(label);
    radios.push(radio);

    radio.addEventListener("change", (event) => {
      // Keep the parent-level event surface identical to the old <select>:
      // the native change event fired on the radio must not reach ancestors
      // as a second change event.
      if (event && typeof event.stopPropagation === "function") event.stopPropagation();
      if (!radio.checked) return;
      select.value = value;
      syncRadios();
      select.dispatchEvent(new EventCtor("change", { bubbles: true }));
    });
  }

  select.classList.add("dt-select-hidden");
  select.setAttribute("data-dt-radio-enhanced", "1");

  enhancedSelects.set(select, syncRadios);
  select.insertAdjacentElement("afterend", group);
  syncRadios();
}

/**
 * @param {Document|Element} root - subtree to scan
 * @param {{ exclude?: string[] }} [options] - select ids to skip
 * @returns {number} number of selects enhanced
 */
export function enhanceSelectsToRadio(root = document, { exclude = [] } = {}) {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  const doc = root.nodeType === 9 ? root : root.ownerDocument;
  if (!doc) return 0;
  const win = doc.defaultView || (typeof window !== "undefined" ? window : null);
  if (win) ensureValueHook(win);
  const excludedIds = new Set(Array.isArray(exclude) ? exclude : []);
  let count = 0;

  for (const select of Array.from(root.querySelectorAll("select"))) {
    if (!isEligibleSelect(select, excludedIds)) continue;
    enhanceOne(select, doc, win);
    count += 1;
  }
  return count;
}

export default enhanceSelectsToRadio;

/**
 * Register a sync callback for a plain select whose value is mirrored by
 * another control (DUAA-64 checkbox adapters). The value hook installed by
 * `enhanceSelectsToRadio` invokes it whenever code assigns `select.value = ...`.
 */
export function registerSelectSync(select, sync) {
  selectSyncs.set(select, sync);
}

/**
 * Enhance checkbox-backed yes/no settings (DUAA-64). Each `input.dt-checkbox`
 * carrying `data-dt-checkbox-for="<selectId>"` mirrors the hidden `<select>` of
 * that id; the select keeps the "yes" / "no" string values so existing
 * `el.onchange` / `el.value` code and storage consumers stay unchanged.
 *
 * @param {Document|Element} root - subtree to scan
 * @returns {number} number of checkboxes enhanced
 */
export function enhanceSelectsToCheckbox(root = document) {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  const doc = root.nodeType === 9 ? root : root.ownerDocument;
  if (!doc) return 0;
  const win = doc.defaultView || (typeof window !== "undefined" ? window : null);
  if (win) ensureValueHook(win);
  let count = 0;

  for (const checkbox of root.querySelectorAll("input.dt-checkbox[data-dt-checkbox-for]")) {
    const selectId = checkbox.dataset ? checkbox.dataset.dtCheckboxFor : "";
    if (!selectId) continue;
    const select = doc.getElementById(selectId);
    if (!select || select.tagName !== "SELECT" || selectSyncs.has(select)) continue;
    const EventCtor = (win && win.Event) || Event;
    const sync = () => {
      const want = select.value === "yes";
      if (checkbox.checked !== want) checkbox.checked = want;
    };
    selectSyncs.set(select, sync);
    checkbox.addEventListener("change", (event) => {
      // Keep the parent-level event surface identical to the old <select>:
      // the native change event fired on the checkbox must not reach ancestors
      // as a second change event.
      if (event && typeof event.stopPropagation === "function") event.stopPropagation();
      select.value = checkbox.checked ? "yes" : "no";
      select.dispatchEvent(new EventCtor("change", { bubbles: true }));
    });
    sync();
    count += 1;
  }
  return count;
}
