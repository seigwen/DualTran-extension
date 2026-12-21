import { describe, expect, it, vi } from "vitest";
import { JSDOM } from "jsdom";
import { enhanceSelectsToCheckbox, enhanceSelectsToRadio } from "../../src/lib/radioGroup.js";

function createDom(html) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`, {
    url: "https://dualtran.test/",
  });
  return { dom, root: dom.window.document };
}

describe("enhanceSelectsToRadio", () => {
  it("replaces a 2-option select with a radio group while keeping the select in the DOM", () => {
    const { root } = createDom(`
      <select id="displayMode">
        <option value="newLine" data-i18n="displayNewLine">Bilingual view</option>
        <option value="replaceOriginal" data-i18n="displayReplace">Replace original</option>
      </select>
    `);
    const select = root.getElementById("displayMode");
    select.value = "replaceOriginal";

    enhanceSelectsToRadio(root);

    expect(select.classList.contains("dt-select-hidden")).toBe(true);
    expect(root.contains(select)).toBe(true);

    const group = select.nextElementSibling;
    expect(group).not.toBeNull();
    expect(group.className).toBe("dt-radio-group");
    expect(group.getAttribute("role")).toBe("radiogroup");
    expect(group.parentElement).toBe(select.parentElement);

    const radios = [...group.querySelectorAll('input[type="radio"]')];
    expect(radios).toHaveLength(2);
    expect(radios.map((r) => r.id)).toEqual(["displayMode-newLine", "displayMode-replaceOriginal"]);
    expect(radios.map((r) => r.name)).toEqual(["displayMode", "displayMode"]);
    expect(radios.map((r) => r.value)).toEqual(["newLine", "replaceOriginal"]);
    expect(radios.map((r) => r.checked)).toEqual([false, true]);
    expect(radios.every((r) => r.classList.contains("dt-radio"))).toBe(true);

    const labels = [...group.querySelectorAll("label.dt-radio-option")];
    expect(labels).toHaveLength(2);
    expect(labels.map((l) => l.getAttribute("for"))).toEqual([
      "displayMode-newLine",
      "displayMode-replaceOriginal",
    ]);
    const spans = [...group.querySelectorAll("span.dt-radio-label")];
    expect(spans.map((s) => s.textContent)).toEqual(["Bilingual view", "Replace original"]);
    expect(spans.map((s) => s.getAttribute("data-i18n"))).toEqual([
      "displayNewLine",
      "displayReplace",
    ]);
    // data-i18n must live on the text span only: putting it on <label> would
    // make translateDocument overwrite the label's children (the radio input).
    expect(labels[0].hasAttribute("data-i18n")).toBe(false);
  });

  it("enhances 3-option selects but leaves 1-option and >=4-option selects untouched", () => {
    const { root } = createDom(`
      <select id="single"><option value="a">A</option></select>
      <select id="pair"><option value="yes">Yes</option><option value="no">No</option></select>
      <select id="triple">
        <option value="auto">Auto</option><option value="yes">Yes</option><option value="no">No</option>
      </select>
      <select id="many">
        <option value="a">A</option><option value="b">B</option><option value="c">C</option><option value="d">D</option>
      </select>
    `);

    enhanceSelectsToRadio(root);

    expect(root.querySelector("#single").classList.contains("dt-select-hidden")).toBe(false);
    expect(root.querySelector("#single + .dt-radio-group")).toBeNull();
    expect(root.querySelector("#many").classList.contains("dt-select-hidden")).toBe(false);
    expect(root.querySelector("#many + .dt-radio-group")).toBeNull();
    expect(root.querySelectorAll("#pair + .dt-radio-group input")).toHaveLength(2);
    expect(root.querySelectorAll("#triple + .dt-radio-group input")).toHaveLength(3);
  });

  it("skips .add selects, data-keep-select selects, excluded ids, and id-less selects", () => {
    const { root } = createDom(`
      <select id="addSelect" class="add"><option value="a">A</option><option value="b">B</option></select>
      <select id="keepSelect" data-keep-select><option value="a">A</option><option value="b">B</option></select>
      <select id="excludedSelect"><option value="a">A</option><option value="b">B</option></select>
      <select><option value="a">A</option><option value="b">B</option></select>
    `);

    enhanceSelectsToRadio(root, { exclude: ["excludedSelect"] });

    expect(root.querySelectorAll(".dt-radio-group")).toHaveLength(0);
    expect(root.querySelector("#addSelect").classList.contains("dt-select-hidden")).toBe(false);
    expect(root.querySelector("#keepSelect").classList.contains("dt-select-hidden")).toBe(false);
    expect(root.querySelector("#excludedSelect").classList.contains("dt-select-hidden")).toBe(false);
  });

  it("is idempotent", () => {
    const { root } = createDom(`
      <select id="mode"><option value="yes">Yes</option><option value="no">No</option></select>
    `);
    enhanceSelectsToRadio(root);
    enhanceSelectsToRadio(root);
    expect(root.querySelectorAll(".dt-radio-group")).toHaveLength(1);
    expect(root.querySelectorAll('input[type="radio"]')).toHaveLength(2);
  });

  it("updates the select and dispatches a bubbling change event when a radio is chosen", () => {
    const { dom, root } = createDom(`
      <select id="mode"><option value="yes">Yes</option><option value="no">No</option></select>
    `);
    const select = root.getElementById("mode");
    const changeListener = vi.fn();
    select.addEventListener("change", changeListener);
    const parentListener = vi.fn();
    select.parentElement.addEventListener("change", parentListener);
    const propertyHandler = vi.fn();
    select.onchange = propertyHandler;

    enhanceSelectsToRadio(root);

    const noRadio = root.getElementById("mode-no");
    noRadio.checked = true;
    noRadio.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

    expect(select.value).toBe("no");
    expect(changeListener).toHaveBeenCalledTimes(1);
    expect(changeListener.mock.calls[0][0].target).toBe(select);
    expect(parentListener).toHaveBeenCalledTimes(1);
    expect(propertyHandler).toHaveBeenCalledTimes(1);
    expect(root.getElementById("mode-yes").checked).toBe(false);
    expect(noRadio.checked).toBe(true);
  });

  it("keeps radios in sync when code assigns select.value directly", () => {
    const { root } = createDom(`
      <select id="mode"><option value="yes">Yes</option><option value="no">No</option></select>
    `);
    const select = root.getElementById("mode");

    enhanceSelectsToRadio(root);

    select.value = "no";
    expect(root.getElementById("mode-no").checked).toBe(true);
    expect(root.getElementById("mode-yes").checked).toBe(false);

    select.value = "yes";
    expect(root.getElementById("mode-yes").checked).toBe(true);
    expect(root.getElementById("mode-no").checked).toBe(false);
  });

  it("uses an existing label[for] as the group's accessible name", () => {
    const { root } = createDom(`
      <label for="mode">Display mode</label>
      <select id="mode"><option value="yes">Yes</option><option value="no">No</option></select>
    `);
    enhanceSelectsToRadio(root);
    const group = root.querySelector(".dt-radio-group");
    const label = root.querySelector('label[for="mode"]');
    expect(label.id).toBe("mode-label");
    expect(group.getAttribute("aria-labelledby")).toBe("mode-label");
  });

  it("copies select aria-label and falls back to the preceding paragraph for aria-label", () => {
    const { root } = createDom(`
      <select id="explicit" aria-label="Explicit name"><option value="yes">Yes</option><option value="no">No</option></select>
      <p><b>Preceding title</b></p>
      <select id="fromParagraph"><option value="yes">Yes</option><option value="no">No</option></select>
    `);
    enhanceSelectsToRadio(root);
    expect(root.querySelector("#explicit + .dt-radio-group").getAttribute("aria-label")).toBe("Explicit name");
    expect(root.querySelector("#fromParagraph + .dt-radio-group").getAttribute("aria-label")).toBe("Preceding title");
  });
});

function checkboxMarkup(id, { firstOption = "yes" } = {}) {
  const options =
    firstOption === "no"
      ? `<option value="no">No</option><option value="yes">Yes</option>`
      : `<option value="yes">Yes</option><option value="no">No</option>`;
  return `
    <label class="dt-check-option" for="${id}-check">
      <input type="checkbox" class="dt-checkbox" id="${id}-check" data-dt-checkbox-for="${id}">
      <span class="dt-checkbox-label" data-i18n="${id}Label">Label ${id}</span>
    </label>
    <select id="${id}" class="w3-select dt-select-hidden" data-keep-select>${options}</select>
  `;
}

describe("enhanceSelectsToCheckbox", () => {
  it("keeps checkbox-backed selects out of the radio enhancement", () => {
    const { root } = createDom(`
      ${checkboxMarkup("showFloatingBtn")}
      ${checkboxMarkup("showButtonInTheAddressBar")}
      <select id="plainMode"><option value="a">A</option><option value="b">B</option></select>
    `);

    const radioCount = enhanceSelectsToRadio(root);

    expect(radioCount).toBe(1);
    expect(root.querySelectorAll(".dt-radio-group")).toHaveLength(1);
    expect(root.querySelector("#showFloatingBtn").hasAttribute("data-dt-radio-enhanced")).toBe(false);
    expect(root.querySelector("#showFloatingBtn").nextElementSibling?.classList.contains("dt-radio-group")).toBe(false);
    expect(enhanceSelectsToCheckbox(root)).toBe(2);
    expect(root.querySelector("#showFloatingBtn-check").checked).toBe(true);
  });

  it("initializes checked from the select value: yes -> checked, no -> unchecked", () => {
    const { root } = createDom(`
      ${checkboxMarkup("showFloatingBtn")}
      ${checkboxMarkup("translateClickingOnce", { firstOption: "no" })}
    `);
    root.getElementById("showFloatingBtn").value = "yes";
    root.getElementById("translateClickingOnce").value = "no";

    const count = enhanceSelectsToCheckbox(root);

    expect(count).toBe(2);
    expect(root.getElementById("showFloatingBtn-check").checked).toBe(true);
    expect(root.getElementById("translateClickingOnce-check").checked).toBe(false);
    expect(root.querySelectorAll('input[type="radio"]')).toHaveLength(0);
  });

  it("writes yes/no to the select and dispatches one bubbling change event on toggle", () => {
    const { dom, root } = createDom(checkboxMarkup("showFloatingBtn"));
    const select = root.getElementById("showFloatingBtn");
    select.value = "yes";
    const propertyHandler = vi.fn();
    select.onchange = propertyHandler;
    const selectListener = vi.fn();
    select.addEventListener("change", selectListener);
    const parentListener = vi.fn();
    select.parentElement.addEventListener("change", parentListener);

    enhanceSelectsToCheckbox(root);
    const checkbox = root.getElementById("showFloatingBtn-check");

    checkbox.checked = false;
    checkbox.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

    expect(select.value).toBe("no");
    expect(propertyHandler).toHaveBeenCalledTimes(1);
    expect(propertyHandler.mock.calls[0][0].target).toBe(select);
    expect(selectListener).toHaveBeenCalledTimes(1);
    expect(parentListener).toHaveBeenCalledTimes(1);

    checkbox.checked = true;
    checkbox.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

    expect(select.value).toBe("yes");
    expect(propertyHandler).toHaveBeenCalledTimes(2);
    expect(selectListener).toHaveBeenCalledTimes(2);
    expect(parentListener).toHaveBeenCalledTimes(2);
  });

  it("toggles the hidden select value when the checkbox is clicked natively", () => {
    const { root } = createDom(checkboxMarkup("showFloatingBtn"));
    const select = root.getElementById("showFloatingBtn");
    select.value = "yes";
    const changed = [];
    select.onchange = (event) => changed.push(event.target.value);

    enhanceSelectsToCheckbox(root);
    root.getElementById("showFloatingBtn-check").click();

    expect(select.value).toBe("no");
    expect(changed).toEqual(["no"]);
  });

  it("keeps the checkbox in sync when code assigns select.value directly", () => {
    const { root } = createDom(checkboxMarkup("showFloatingBtn"));
    const select = root.getElementById("showFloatingBtn");

    enhanceSelectsToCheckbox(root);
    const checkbox = root.getElementById("showFloatingBtn-check");

    select.value = "no";
    expect(checkbox.checked).toBe(false);
    select.value = "yes";
    expect(checkbox.checked).toBe(true);
  });

  it("is idempotent", () => {
    const { root } = createDom(checkboxMarkup("showFloatingBtn"));
    const select = root.getElementById("showFloatingBtn");
    const handler = vi.fn();
    select.onchange = handler;

    expect(enhanceSelectsToCheckbox(root)).toBe(1);
    expect(enhanceSelectsToCheckbox(root)).toBe(0);

    const checkbox = root.getElementById("showFloatingBtn-check");
    checkbox.checked = false;
    checkbox.dispatchEvent(new root.defaultView.Event("change", { bubbles: true }));
    expect(handler).toHaveBeenCalledTimes(1);
    expect(select.value).toBe("no");
  });
});
