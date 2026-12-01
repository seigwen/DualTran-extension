/**
 * showToast — DualTran toast 标记契约
 *
 * 回归背景（issue 待建）：Google/AI 按钮高亮时，页面翻译管道会把 Toastify
 * toast 里的文字当成页面内容翻译。根因是 toast root 没有走 DualTran 其他 UI
 * 宿主都遵守的 `.notranslate` 约定。
 *
 * 本文件锁定统一入口的标记：root 必须同时带 `dualtran-toast` + `notranslate`，
 * 并补标准 opt-out `translate="no"`，否则扫描器会再次拾取 toast 文本。
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { showToast, TOAST_CLASS } from "../../src/contentScript/toast.js";

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  document.querySelectorAll(".toastify").forEach((el) => {
    if (el.timeOutValue) clearTimeout(el.timeOutValue);
    el.remove();
  });
  document.body.innerHTML = "";
});

describe("showToast — toast 不得被页面翻译管道拾取", () => {
  it("root 同时带 dualtran-toast 与 notranslate", () => {
    const toast = showToast({ text: "Translation failed" });
    const el = toast.toastElement;

    expect(el).toBeTruthy();
    expect(el.classList.contains(TOAST_CLASS)).toBe(true);
    expect(el.classList.contains("notranslate")).toBe(true);
  });

  it("root 带标准 opt-out translate=\"no\"", () => {
    const toast = showToast({ text: "Translation failed" });

    expect(toast.toastElement.getAttribute("translate")).toBe("no");
  });

  it("保留调用点文本与默认视觉（红色渐变 / 12px）", () => {
    const toast = showToast({ text: "Translation failed: HTTP 429" });
    const el = toast.toastElement;

    // Toastify writes the label via innerText, which jsdom does not implement;
    // assert the option contract plus the styles that jsdom does apply.
    expect(toast.options.text).toBe("Translation failed: HTTP 429");
    expect(el.style.fontSize).toBe("12px");
    // jsdom's CSSOM drops the gradient shorthand on assignment; assert the
    // merged option that Toastify receives.
    expect(toast.options.style.background).toContain("linear-gradient");
  });

  it("按调用点透传 duration 与 position", () => {
    const toast = showToast({ text: "provider required", duration: 8000, position: "right" });
    const el = toast.toastElement;

    expect(toast.options.duration).toBe(8000);
    expect(el.classList.contains("toastify-right")).toBe(true);
  });
});
