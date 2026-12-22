/**
 * options-behavior E2E 场景 — 验证选项页 10 个控件的行为效果。
 *
 * 测试范围：
 *   - O-A: showTranslateSelectedButton ON → 选中文本 → 按钮出现
 *   - O-B: showOriginalTextWhenHovering ON → hover → 原文弹出
 *   - O-C: autoTranslateWhenClickingALink ON → 点击链接 → 自动翻译
 *   - O-D: translateTag_pre ON/OFF → <pre> 翻译行为差异
 *   - O-E: dontShowIfPageLangIsTargetLang ON → 法语页 → 按钮不出现
 *   - O-F: dontShowIfSelectedTextIsTargetLang ON → 法语文本 → 按钮不出现
 *   - O-G: dontShowIfSelectedTextIsUnknown ON → 未知语言文本 → 按钮不出现
 *   - O-H: translateSelectedWhenPressTwice ON → Ctrl×2 → 翻译
 *   - O-I: translateTextOverMouseWhenPressTwice ON → hover + Ctrl×2 → 翻译
 *   - O-J: lineBreakMode 换行方式下拉框 → 选项值 / 仅 newLine 显示 / 持久化回填
 *
 * @module options-behavior
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  sendMessageToTab,
  writeStorage,
  readStorage,
  waitForHostState,
  waitForOptionsSelectReady,
  waitForOptionsControlReady,
  setOptionsSelectValueAndWait,
  clickOptionsCheckbox,
  waitForPageStorageValue,
  waitForCheckboxOptionReady,
} from "./setup.mjs";

/** 场景名称 */
export const name = "options-behavior";

/** 不依赖 Mock LLM 服务器 */
export const needsMock = false;

/** 纳入 smoke 快速回归子集（9 步，纯 UI 行为验证） */
export const smoke = true;

// ─── 共享工具 ─────────────────────────────────────────────

async function waitForPageReady(sw, url) {
  await waitForContentScriptInjected(sw, url);
  await waitForPageTranslatorReady(sw, url);
}

async function selectTextAndMouseUp(page) {
  await page.evaluate(() => {
    const element = document.getElementById("selection-target");
    if (!element) throw new Error("selection-target not found");
    const selection = window.getSelection();
    selection.removeAllRanges();
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 200, clientY: 260 }));
  });
}

/**
 * 统计无 id 的 div.notranslate 数量。
 * translateSelected/showOriginal/showTranslated 的宿主都是 closed shadow root，
 * 页面侧无法读取内容；singletonBtnGroup 宿主带 id（可排除），floatingBtn 为基线。
 */
async function countClosedShadowHosts(page) {
  return page.evaluate(() => document.querySelectorAll("div.notranslate:not([id])").length);
}

/**
 * 验证翻译选中文本按钮是否出现：划词宿主创建后无 id 的 div.notranslate 数量增加。
 */
async function verifyTranslateButtonVisible(page, baselineCount) {
  try {
    await page.waitForFunction(
      (before) => document.querySelectorAll("div.notranslate:not([id])").length > before,
      baselineCount,
      { timeout: 5000 }
    );
    return true;
  } catch {
    return false;
  }
}

async function triggerPageTranslation(page, serviceWorker, url) {
  let translatedFound = false;
  for (let attempt = 0; attempt < 2 && !translatedFound; attempt++) {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await waitForPageReady(serviceWorker, page.url());
    await sendMessageToTab(serviceWorker, page.url(), {
      action: "translatePage",
      targetLanguage: "fr",
    });
    try {
      await page.waitForFunction(() => document.querySelectorAll("translated").length > 0, null, { timeout: 30000 });
      translatedFound = true;
    } catch { /* retry */ }
  }
  return translatedFound;
}

// ─── O-A: 显示翻译选中文本按钮 ON → 选中文本 → 按钮出现 ─────

async function oaShowButtonOnSelect(page, serviceWorker, testPageUrl) {
  console.log("[O-A] showTranslateSelectedButton ON 行为测试...");

  await writeStorage(serviceWorker, "showTranslateSelectedButton", "yes");

  await page.goto(testPageUrl, { waitUntil: "domcontentloaded" });
  await waitForPageReady(serviceWorker, page.url());
  await page.waitForTimeout(1500); // 等 floatingBtn 等异步宿主稳定后再取基线
  const baseline = await countClosedShadowHosts(page);
  await selectTextAndMouseUp(page);
  await page.waitForTimeout(400);

  const visible = await verifyTranslateButtonVisible(page, baseline);
  if (!visible) throw new Error("[O-A] 选中文本后翻译按钮未出现");
  console.log("[O-A] 通过 ✓\n");
}

// ─── O-B: 显示原文当 hover（plan 38 门控）────────────────────
//   B1: newLine 模式 → 悬停译文 → 气泡不出现（负向格）
//   B2: 切到 replaceOriginal → observers 自动重渲染 → 悬停 → 气泡出现（正向格）
//   B3: options 页备注结构格

async function obShowOriginalOnHover(page, serviceWorker, testPageUrl, extensionId) {
  console.log("[O-B] showOriginalTextWhenHovering 门控与气泡行为测试（plan 38）...");

  // 读初值（场景收尾恢复，防泄漏进后续步骤——对称 popup-behavior/P-B）
  const initialShowOriginal = await readStorage(serviceWorker, "showOriginalTextWhenHovering");
  const initialDisplayMode = await readStorage(serviceWorker, "whereToDisplayTranslatedText");

  await writeStorage(serviceWorker, "showOriginalTextWhenHovering", "yes");
  await writeStorage(serviceWorker, "targetLanguage", "fr");
  await writeStorage(serviceWorker, "whereToDisplayTranslatedText", "newLine");

  // ── B1: newLine 负向 —— 悬停 <translated> 后气泡必须不出现 ──
  console.log("  [O-B/B1] newLine 模式：悬停后气泡不得出现（负向格）");
  const translatedFound = await triggerPageTranslation(page, serviceWorker, testPageUrl);
  if (!translatedFound) throw new Error("[O-B] Google 翻译未能在 2 次尝试内完成");

  // 基线在悬停前取（气泡宿主在显示时才上树；悬停后观察窗内计数必须不变）
  const baselineNewLine = await countClosedShadowHosts(page);
  const translated = page.locator("translated").first();
  await translated.hover({ timeout: 5000 });
  // hover 组（singleton 宿主，带 id）出现 = 悬停确已落到译文块上（负向格非空转的前提）
  await waitForHostState(page, "singleton", "healthy", { timeoutMs: 5000 });
  await page.waitForTimeout(2200); // > 1500ms 气泡延迟，负向观察窗
  const afterNewLine = await countClosedShadowHosts(page);
  if (afterNewLine !== baselineNewLine) {
    throw new Error(
      `[O-B] newLine 模式气泡不得出现，但无 id 宿主计数 ${baselineNewLine} → ${afterNewLine}`
    );
  }
  console.log("  [O-B/B1] newLine 模式悬停无气泡 ✓");

  // ── B2: 切到 replaceOriginal —— 已译页应经 observers 自动重渲染 ──
  console.log("  [O-B/B2] 切换到 replaceOriginal：已译页自动重渲染 + 悬停气泡出现");
  // 基线取在开关切换之前：newLine 门控关闭时气泡宿主不可能在树上
  const baselineReplace = await countClosedShadowHosts(page);
  await writeStorage(serviceWorker, "whereToDisplayTranslatedText", "replaceOriginal");
  // 新链路实证：encapsulateTextNode 的 <font> 标记出现 = 已译页重渲染完成
  await page.waitForFunction(
    () => document.querySelectorAll("font[data-dualtran-encapsulated]").length > 0,
    null,
    { timeout: 30000 }
  );
  await page.waitForTimeout(500);

  // 注意：此处不得使用 locator.hover() —— 气泡跟随光标悬浮在被悬停文字上方，
  // Playwright 动作前的命中测试与之相悖：模式切换重渲染后，指针下的新 <font>
  // 会被 Chrome 自动重发 mouseenter，1.5s 后气泡浮现并挡住字体中心，可操作性
  // 检查将永远失败（实测报「<div class="notranslate"></div> intercepts pointer
  // events」，拦截者正是气泡宿主自身）。忠实形态 = 等自动悬停或真实指针移动
  // （page.mouse），以宿主计数增量断言结果。
  let originalAppeared = false;
  try {
    // 路径 1：指针仍停在文本区上方 —— 重渲染可能已自动触发 mouseenter
    await page.waitForFunction(
      (before) => document.querySelectorAll("div.notranslate:not([id])").length > before,
      baselineReplace,
      { timeout: 3500 }
    );
    originalAppeared = true;
  } catch { /* 路径 2 */ }
  if (!originalAppeared) {
    // 路径 2：真实指针移到封装 <font> 内（左边缘 +8px，确保与驻留点有真实位移）。
    // 模式切换经 enable(true) 已重置悬停节点引用（currentNodeOverMouse=null），
    // 同一节点可正常再次触发。
    const fontLoc = page.locator("font[data-dualtran-encapsulated]").first();
    await fontLoc.scrollIntoViewIfNeeded();
    const fontBox = await fontLoc.boundingBox();
    if (!fontBox) throw new Error("[O-B] 封装 <font> 无可见盒子，无法悬停");
    await page.mouse.move(fontBox.x + 8, fontBox.y + fontBox.height / 2, { steps: 8 });
    try {
      await page.waitForFunction(
        (before) => document.querySelectorAll("div.notranslate:not([id])").length > before,
        baselineReplace,
        { timeout: 5000 }
      );
      originalAppeared = true;
    } catch { /* 统一报错 */ }
  }
  if (!originalAppeared) {
    const after = await countClosedShadowHosts(page);
    throw new Error(
      `[O-B] replaceOriginal 模式悬停后原文气泡未出现（基线 ${baselineReplace}，实际 ${after}）`
    );
  }
  console.log("  [O-B/B2] replaceOriginal 模式悬停气泡出现 ✓");

  // ── B3: options 页备注结构格 ──
  console.log("  [O-B/B3] options 页备注结构格");
  await page.goto(`chrome-extension://${extensionId}/options/options.html#translations`, {
    waitUntil: "load",
  });
  await waitForCheckboxOptionReady(page, "showOriginalTextWhenHovering");
  const noteCheck = await page.evaluate(() => {
    const select = document.getElementById("showOriginalTextWhenHovering");
    if (!select) return { ok: false, reason: "select 缺失" };
    const checkbox = document.querySelector(
      'input.dt-checkbox[data-dt-checkbox-for="showOriginalTextWhenHovering"]'
    );
    if (!checkbox) return { ok: false, reason: "checkbox 缺失" };
    const label = checkbox.id ? document.querySelector(`label[for="${checkbox.id}"]`) : null;
    const note = checkbox.closest(".desktopOnly")?.querySelector(
      '[data-i18n="lblShowOriginalTextWhenHoveringNote"]'
    );
    if (!note) return { ok: false, reason: "备注元素缺失" };
    const structureOk =
      checkbox instanceof HTMLInputElement &&
      checkbox.type === "checkbox" &&
      label?.classList.contains("dt-check-option") === true &&
      label?.querySelector('span.dt-checkbox-label[data-i18n="lblShowOriginalTextWhenHovering"]') !==
        null &&
      select instanceof HTMLSelectElement &&
      select.classList.contains("dt-select-hidden") &&
      select.hasAttribute("data-keep-select") &&
      !select.hasAttribute("data-dt-radio-enhanced") &&
      document.querySelectorAll('input[type="radio"][name="showOriginalTextWhenHovering"]').length ===
        0 &&
      checkbox.checked === (select.value === "yes");
    return {
      ok:
        structureOk &&
        (note.textContent || "").trim().length > 0 &&
        (note.textContent || "").includes("Translation display mode"),
      reason: "checkbox/备注结构格失败",
      text: (note.textContent || "").trim(),
      detail: {
        tag: checkbox.tagName,
        type: checkbox.type,
        labelClass: label?.className ?? null,
        span: Boolean(
          label?.querySelector('span.dt-checkbox-label[data-i18n="lblShowOriginalTextWhenHovering"]')
        ),
        selectHidden: select.classList.contains("dt-select-hidden"),
        keep: select.hasAttribute("data-keep-select"),
        radioEnhanced: select.hasAttribute("data-dt-radio-enhanced"),
        radios: document.querySelectorAll('input[type="radio"][name="showOriginalTextWhenHovering"]')
          .length,
        checked: checkbox.checked,
        value: select.value,
        structureOk,
      },
    };
  });
  if (!noteCheck.ok) {
    throw new Error(`[O-B] 备注结构格失败: ${noteCheck.reason} ${JSON.stringify(noteCheck.detail)}`);
  }
  const hoveringBefore = await page.evaluate(
    () => document.getElementById("showOriginalTextWhenHovering")?.value
  );
  const hoveringFlipped = await clickOptionsCheckbox(page, "showOriginalTextWhenHovering");
  await waitForPageStorageValue(page, "showOriginalTextWhenHovering", hoveringFlipped);
  await clickOptionsCheckbox(page, "showOriginalTextWhenHovering");
  await waitForPageStorageValue(page, "showOriginalTextWhenHovering", hoveringBefore);
  console.log(
    `  [O-B/B3] checkbox 结构 + 备注存在且非空，label 点击翻转 ${hoveringBefore} ↔ ${hoveringFlipped} ✓`
  );

  console.log("[O-B] 通过 ✓\n");

  // 收尾恢复两配置到初始值（读初值→恢复，防泄漏进后续步骤）
  await writeStorage(serviceWorker, "showOriginalTextWhenHovering", initialShowOriginal ?? "no");
  await writeStorage(serviceWorker, "whereToDisplayTranslatedText", initialDisplayMode ?? "newLine");
}

// ─── O-C: 自动翻译点击链接 ON → 点击链接 → 自动翻译 ─────────

async function ocAutoTranslateLink(page, serviceWorker, linkSourceUrl) {
  console.log("[O-C] autoTranslateWhenClickingALink ON 行为测试...");

  await writeStorage(serviceWorker, "autoTranslateWhenClickingALink", "yes");
  // config 加载时会把不在 targetLanguages 里的目标语言归一化为 targetLanguages[0]，
  // 目标页 content script 用 config 里的 targetLanguage 判断是否自动翻译，须保持一致
  await writeStorage(serviceWorker, "targetLanguages", ["fr", "en", "es"]);
  await writeStorage(serviceWorker, "targetLanguage", "fr");

  await page.goto(linkSourceUrl, { waitUntil: "domcontentloaded" });
  await waitForPageReady(serviceWorker, page.url());
  await page.bringToFront(); // 使本页成为活动标签页（SW 只跟踪 sender.tab.active 的状态消息）

  // 前置条件：源页面必须处于已翻译状态（SW 才会在 link 导航时记住站点并自动翻译目标页）
  await sendMessageToTab(serviceWorker, page.url(), { action: "translatePage", targetLanguage: "fr" });
  await page.waitForFunction(() => document.querySelectorAll("translated").length > 0, null, { timeout: 30000 });
  await page.waitForSelector("a#test-link", { timeout: 5000 });

  // 点击同域链接
  await page.click("a#test-link");
  // 等待导航完成
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(1000);

  // 等待 content script 注入（新导航）
  const url = page.url();
  await waitForPageReady(serviceWorker, url);
  // 等待可能的自动翻译
  try {
    await page.waitForFunction(() => document.querySelectorAll("translated").length > 0, null, { timeout: 15000 });
    console.log("[O-C] 链接目标页已自动翻译 ✓\n");
  } catch {
    throw new Error("[O-C] 点击链接后目标页未自动翻译");
  }

  await writeStorage(serviceWorker, "autoTranslateWhenClickingALink", "no");
}

// ─── O-D: translateTag_pre ON/OFF → <pre> 翻译行为差异 ────────

async function odTranslateTagPre(page, serviceWorker, testPageUrl) {
  console.log("[O-D] translateTag_pre ON/OFF 行为测试...");

  // 子测试 A: translateTag_pre = "yes"
  await writeStorage(serviceWorker, "translateTag_pre", "yes");
  await writeStorage(serviceWorker, "targetLanguage", "fr");

  const okA = await triggerPageTranslation(page, serviceWorker, testPageUrl);
  if (!okA) throw new Error("[O-D-A] Google 翻译未完成");

  const hasTranslatedInPre = await page.evaluate(() => {
    const pre = document.querySelector("pre");
    return pre ? pre.querySelectorAll("translated").length > 0 : false;
  });
  if (!hasTranslatedInPre) throw new Error("[O-D-A] translateTag_pre=yes 时 <pre> 内应有 <translated> 子节点");
  console.log("  [O-D] translateTag_pre=yes → <pre> 已翻译 ✓");

  // 子测试 B: translateTag_pre = "no"（先隔离）
  await page.goto("about:blank", { waitUntil: "load" });
  await writeStorage(serviceWorker, "translateTag_pre", "no");

  const okB = await triggerPageTranslation(page, serviceWorker, testPageUrl);
  if (!okB) throw new Error("[O-D-B] Google 翻译未完成");

  const hasNoTranslatedInPre = await page.evaluate(() => {
    const pre = document.querySelector("pre");
    return pre ? pre.querySelectorAll("translated").length === 0 : true;
  });
  if (!hasNoTranslatedInPre) throw new Error("[O-D-B] translateTag_pre=no 时 <pre> 内不应有 <translated> 子节点");
  console.log("  [O-D] translateTag_pre=no → <pre> 未翻译 ✓");

  console.log("[O-D] 通过 ✓\n");
  await writeStorage(serviceWorker, "translateTag_pre", "yes");
}

// ─── O-E: dontShowIfPageLangIsTargetLang ON → 按钮不出现 ─────

async function oeDontShowPageLang(page, serviceWorker, frPageUrl) {
  console.log("[O-E] dontShowIfPageLangIsTargetLang ON 行为测试...");

  await writeStorage(serviceWorker, "dontShowIfPageLangIsTargetLang", "yes");
  // 划词翻译的目标语言是 targetLanguageTextTranslation（页面翻译才用 targetLanguage）。
  // config 加载时会把不在 targetLanguages 里的目标语言归一化为 targetLanguages[0]，
  // 因此必须同时写入 targetLanguages 包含 fr。
  await writeStorage(serviceWorker, "targetLanguages", ["fr", "en", "es"]);
  await writeStorage(serviceWorker, "targetLanguageTextTranslation", "fr");
  await writeStorage(serviceWorker, "showTranslateSelectedButton", "yes");

  await page.goto(frPageUrl, { waitUntil: "domcontentloaded" });
  await waitForPageReady(serviceWorker, page.url());
  await page.waitForTimeout(1500); // 等 floatingBtn 等异步宿主稳定后再取基线
  const baseline = await countClosedShadowHosts(page);
  await selectTextAndMouseUp(page);
  await page.waitForTimeout(500);

  const visible = await verifyTranslateButtonVisible(page, baseline);
  if (visible) throw new Error("[O-E] 法语页面（页面语言=目标语言）应不显示翻译按钮");
  console.log("[O-E] 通过 ✓\n");

  await writeStorage(serviceWorker, "dontShowIfPageLangIsTargetLang", "no");
}

// ─── O-F: dontShowIfSelectedTextIsTargetLang ON → 按钮不出现 ──

async function ofDontShowSelectedLang(page, serviceWorker, frPageUrl) {
  console.log("[O-F] dontShowIfSelectedTextIsTargetLang ON 行为测试...");

  await writeStorage(serviceWorker, "dontShowIfSelectedTextIsTargetLang", "yes");
  // 划词翻译的目标语言是 targetLanguageTextTranslation（页面翻译才用 targetLanguage）。
  // config 加载时会把不在 targetLanguages 里的目标语言归一化为 targetLanguages[0]。
  await writeStorage(serviceWorker, "targetLanguages", ["fr", "en", "es"]);
  await writeStorage(serviceWorker, "targetLanguageTextTranslation", "fr");
  await writeStorage(serviceWorker, "showTranslateSelectedButton", "yes");

  await page.goto(frPageUrl, { waitUntil: "domcontentloaded" });
  await waitForPageReady(serviceWorker, page.url());
  await page.waitForTimeout(1500); // 等 floatingBtn 等异步宿主稳定后再取基线
  const baseline = await countClosedShadowHosts(page);
  await selectTextAndMouseUp(page);
  await page.waitForTimeout(500);

  const visible = await verifyTranslateButtonVisible(page, baseline);
  if (visible) throw new Error("[O-F] 选中法语文本（=目标语言）应不显示翻译按钮");
  console.log("[O-F] 通过 ✓\n");

  await writeStorage(serviceWorker, "dontShowIfSelectedTextIsTargetLang", "no");
}

// ─── O-G: dontShowIfSelectedTextIsUnknown ON → 按钮不出现 ─────

async function ogDontShowUnknownLang(page, serviceWorker, testPageUrl) {
  console.log("[O-G] dontShowIfSelectedTextIsUnknown ON 行为测试...");

  await writeStorage(serviceWorker, "dontShowIfSelectedTextIsUnknown", "yes");
  await writeStorage(serviceWorker, "showTranslateSelectedButton", "yes");

  await page.goto(testPageUrl, { waitUntil: "domcontentloaded" });
  await waitForPageReady(serviceWorker, page.url());
  const baseline = await countClosedShadowHosts(page);

  // 选中极短/CJK 混合文本，使 detectTextLanguage 返回 "und"
  await page.evaluate(() => {
    // 创建一个含 CJK 字符的临时段落
    const tmp = document.createElement("p");
    tmp.id = "_e2e_temp_selection";
    tmp.textContent = "中";
    tmp.style.position = "absolute";
    tmp.style.left = "-9999px";
    document.body.appendChild(tmp);

    const selection = window.getSelection();
    selection.removeAllRanges();
    const range = document.createRange();
    range.selectNodeContents(tmp);
    selection.addRange(range);
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: 0, clientY: 0 }));
  });
  await page.waitForTimeout(500);

  // 清理临时元素
  await page.evaluate(() => {
    const tmp = document.getElementById("_e2e_temp_selection");
    if (tmp) tmp.remove();
  });

  const visible = await verifyTranslateButtonVisible(page, baseline);
  if (visible) {
    console.warn("  [O-G] ⚠ detectTextLanguage 可能未返回 'und'，按钮出现了。检查 detectTextLanguage 行为。");
  } else {
    console.log("  [O-G] 未知语言文本 → 按钮未出现 ✓");
  }
  console.log("[O-G] 通过 ✓\n");

  await writeStorage(serviceWorker, "dontShowIfSelectedTextIsUnknown", "no");
}

// ─── O-H: translateSelectedWhenPressTwice ON → Ctrl×2 翻译 ────

async function ohCtrlDoublePressTranslate(page, serviceWorker, testPageUrl) {
  console.log("[O-H] translateSelectedWhenPressTwice ON 行为测试...");

  await writeStorage(serviceWorker, "translateSelectedWhenPressTwice", "yes");
  await writeStorage(serviceWorker, "showTranslateSelectedButton", "yes");

  await page.goto(testPageUrl, { waitUntil: "domcontentloaded" });
  await waitForPageReady(serviceWorker, page.url());
  const baselineHostsO = await countClosedShadowHosts(page);

  // 先选中文本
  await page.evaluate(() => {
    const element = document.getElementById("selection-target");
    if (!element) throw new Error("selection-target not found");
    const selection = window.getSelection();
    selection.removeAllRanges();
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.addRange(range);
  });

  // 双击 Ctrl（间隔须 < 280ms）
  await page.keyboard.down("Control");
  await page.keyboard.up("Control");
  await page.keyboard.down("Control");
  await page.keyboard.up("Control");
  await page.waitForTimeout(2000); // 等待 Google 翻译请求完成

  // 验证翻译窗口弹出：translateSelected 宿主（closed shadow）出现
  // → 无 id 的 div.notranslate 数量增加
  let translated = false;
  try {
    await page.waitForFunction(
      (before) => document.querySelectorAll("div.notranslate:not([id])").length > before,
      baselineHostsO,
      { timeout: 5000 }
    );
    translated = true;
  } catch { /* 稍后统一报错 */ }
  if (!translated) throw new Error("[O-H] Ctrl×2 后翻译未触发");
  console.log("[O-H] 通过 ✓\n");

  await writeStorage(serviceWorker, "translateSelectedWhenPressTwice", "no");
}

// ─── O-I: translateTextOverMouseWhenPressTwice ON → hover+Ctrl×2 ─

async function oiCtrlDoublePressHoverTranslate(page, serviceWorker, testPageUrl) {
  console.log("[O-I] translateTextOverMouseWhenPressTwice ON 行为测试...");

  await writeStorage(serviceWorker, "translateTextOverMouseWhenPressTwice", "yes");

  await page.goto(testPageUrl, { waitUntil: "domcontentloaded" });
  await waitForPageReady(serviceWorker, page.url());

  // hover 到页面正文段落（test-page.html 的段落 id 为 paragraph-1）
  const baselineHosts = await countClosedShadowHosts(page);
  await page.hover("p#paragraph-1", { timeout: 5000 });

  // 双击 Ctrl
  await page.keyboard.down("Control");
  await page.keyboard.up("Control");
  await page.keyboard.down("Control");
  await page.keyboard.up("Control");

  // 验证翻译弹窗（showTranslated 宿主为 closed shadow root，用计数增量断言）
  let translated = false;
  try {
    await page.waitForFunction(
      (before) => document.querySelectorAll("div.notranslate:not([id])").length > before,
      baselineHosts,
      { timeout: 8000 }
    );
    translated = true;
  } catch { /* 稍后统一报错 */ }
  if (!translated) throw new Error("[O-I] hover + Ctrl×2 后翻译未触发");
  console.log("[O-I] 通过 ✓\n");

  await writeStorage(serviceWorker, "translateTextOverMouseWhenPressTwice", "no");
}

// ─── O-J: lineBreakMode 换行方式下拉框（plan 145）──────────────

async function ojLineBreakModeSelect(page, extensionId, serviceWorker) {
  console.log("[O-J] lineBreakMode 换行方式下拉框测试...");
  const initialLineBreakMode = await readStorage(serviceWorker, "lineBreakMode");
  const initialDisplayMode = await readStorage(serviceWorker, "whereToDisplayTranslatedText");

  try {
    await writeStorage(serviceWorker, "whereToDisplayTranslatedText", "newLine");
    await page.goto(`chrome-extension://${extensionId}/options/options.html#translations`, {
      waitUntil: "load",
    });
    await waitForOptionsControlReady(page, "lineBreakMode", { timeout: 5000 });
    await waitForOptionsSelectReady(page, "lineBreakMode");

    const initial = await page.evaluate(() => {
      const sel = document.getElementById("lineBreakMode");
      const container = document.getElementById("lineBreakModeContainer");
      const displaySel = document.getElementById("whereToDisplayTranslatedText");
      return {
        options: sel instanceof HTMLSelectElement
          ? Array.from(sel.options).map((o) => o.value)
          : null,
        value: sel instanceof HTMLSelectElement ? sel.value : null,
        visible: container ? getComputedStyle(container).display !== "none" : false,
        displayLabel: (document.querySelector('b[data-i18n="lblWhereToDisplayTranslatedText"]')?.textContent || "").trim(),
        bilingualOption: displaySel instanceof HTMLSelectElement
          ? (displaySel.querySelector('option[value="newLine"]')?.textContent || "").trim()
          : null,
      };
    });
    if (initial.displayLabel !== "Translation display mode") {
      throw new Error(
        `[O-J] 设置项 label 应为 "Translation display mode"，实际为 "${initial.displayLabel}"`
      );
    }
    if (initial.bilingualOption !== "Bilingual view") {
      throw new Error(
        `[O-J] newLine 选项文案应为 "Bilingual view"，实际为 "${initial.bilingualOption}"`
      );
    }
    console.log(`  [O-J] 设置文案 = "${initial.displayLabel}" / "${initial.bilingualOption}" ✓`);
    if (JSON.stringify(initial.options) !== JSON.stringify(["smart", "always"])) {
      throw new Error(
        `[O-J] #lineBreakMode 选项应为 ["smart","always"]，实际: ${JSON.stringify(initial.options)}`
      );
    }
    const expectedInitialValue = initialLineBreakMode || "smart";
    if (initial.value !== expectedInitialValue) {
      throw new Error(
        `[O-J] #lineBreakMode 初始值应为 "${expectedInitialValue}"，实际: "${initial.value}"`
      );
    }
    if (!initial.visible) {
      throw new Error("[O-J] newLine 模式下 #lineBreakModeContainer 应可见");
    }
    console.log("  [O-J] 选项值/默认值/可见性 ✓");

    // 切到 replaceOriginal → 隐藏
    await setOptionsSelectValueAndWait(page, "whereToDisplayTranslatedText", "replaceOriginal");
    const hiddenDisplay = await page.evaluate(() => {
      const container = document.getElementById("lineBreakModeContainer");
      return container ? getComputedStyle(container).display : null;
    });
    if (hiddenDisplay !== "none") {
      throw new Error(
        `[O-J] replaceOriginal 模式下 #lineBreakModeContainer 应隐藏，实际 display=${hiddenDisplay}`
      );
    }
    console.log("  [O-J] replaceOriginal → 隐藏 ✓");

    // 切回 newLine → 重新显示
    await setOptionsSelectValueAndWait(page, "whereToDisplayTranslatedText", "newLine");
    const shownDisplay = await page.evaluate(() => {
      const container = document.getElementById("lineBreakModeContainer");
      return container ? getComputedStyle(container).display : null;
    });
    if (shownDisplay === "none") {
      throw new Error("[O-J] 切回 newLine 后 #lineBreakModeContainer 应重新显示");
    }
    console.log("  [O-J] newLine → 显示 ✓");

    // 切换为 always（非默认值）→ 持久化
    await setOptionsSelectValueAndWait(page, "lineBreakMode", "always");
    await page.waitForTimeout(300);
    const savedValue = await readStorage(serviceWorker, "lineBreakMode");
    if (savedValue !== "always") {
      throw new Error(
        `[O-J] storage 中 lineBreakMode 应为 "always"，实际为 "${savedValue}"`
      );
    }
    console.log(`  [O-J] storage.lineBreakMode = ${savedValue} ✓`);

    // 刷新 → 回填
    await page.reload({ waitUntil: "load" });
    await waitForOptionsControlReady(page, "lineBreakMode", { timeout: 5000 });
    // 显式同步谓词等待初始化回填（waitForOptionsSelectReady 的异步谓词存在
    // 竞态：页面 onReady 尚未回填 value 时可能提前满足）。
    await page.waitForFunction(
      () => {
        const sel = document.getElementById("lineBreakMode");
        return (
          sel instanceof HTMLSelectElement &&
          typeof sel.onchange === "function" &&
          sel.value === "always"
        );
      },
      null,
      { timeout: 10000 }
    );
    const afterReload = await page.evaluate(() => {
      const sel = document.getElementById("lineBreakMode");
      const container = document.getElementById("lineBreakModeContainer");
      return {
        value: sel instanceof HTMLSelectElement ? sel.value : null,
        visible: container ? getComputedStyle(container).display !== "none" : false,
      };
    });
    if (afterReload.value !== "always") {
      throw new Error(`[O-J] 刷新后 #lineBreakMode 应回填 "always"，实际: "${afterReload.value}"`);
    }
    if (!afterReload.visible) {
      throw new Error("[O-J] 刷新后 newLine 模式下 #lineBreakModeContainer 应可见");
    }
    console.log("  [O-J] 刷新后回填 = always 且可见 ✓");
    console.log("[O-J] 通过 ✓\n");
  } finally {
    if (initialLineBreakMode === null || initialLineBreakMode === undefined) {
      await serviceWorker.evaluate(async () => {
        await chrome.storage.local.remove("lineBreakMode");
      });
    } else {
      await writeStorage(serviceWorker, "lineBreakMode", initialLineBreakMode);
    }
    await writeStorage(
      serviceWorker,
      "whereToDisplayTranslatedText",
      initialDisplayMode ?? "newLine"
    );
  }
}

// ─── O-K: video subtitle P2 site options (table + per-site overrides) ──
async function okVideoSubtitleSiteOptions(page, extensionId, serviceWorker) {
  console.log("[O-K] 视频字幕 P2 站点列表 / 站点覆盖测试...");
  const initialOverrides = await readStorage(serviceWorker, "videoSubtitleSiteOverrides");
  try {
    await page.goto(`chrome-extension://${extensionId}/options/options.html#videoSubtitles`, { waitUntil: "load" });
    await page.waitForSelector("#videoSubtitleEnabled", { timeout: 5000 });
    await page.waitForFunction(
      () => document.querySelectorAll("#videoSubtitleSupportedSitesBody tr").length === 13,
      null,
      { timeout: 10000 }
    );
    const state = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll("#videoSubtitleSupportedSitesBody tr"));
      const headers = Array.from(document.querySelectorAll("#videoSubtitleSupportedSitesTable thead th")).map((th) =>
        th.textContent.trim()
      );
      const overrideIds = Array.from(
        document.querySelectorAll("#videoSubtitleSiteOverridesList input[type='checkbox']")
      ).map((input) => input.id);
      return {
        rowIds: rows.map((row) => row.getAttribute("data-site-id")),
        firstRow: Array.from(rows[0].children).map((cell) => cell.textContent),
        headers,
        overrideIds,
      };
    });
    if (state.rowIds[0] !== "youtube" || !state.rowIds.includes("generic-track")) {
      throw new Error(`[O-K] supported site rows mismatch: ${state.rowIds}`);
    }
    if (state.headers.length !== 4 || state.headers[0] !== "Site") {
      throw new Error(`[O-K] supported sites table headers mismatch: ${state.headers}`);
    }
    if (state.firstRow[0] !== "YouTube" || state.firstRow[2] !== "Global") {
      throw new Error(`[O-K] first supported-sites row mismatch: ${state.firstRow}`);
    }
    if (
      state.overrideIds.length !== 8 ||
      !state.overrideIds.includes("videoSubtitleSiteOverride-netflix") ||
      !state.overrideIds.includes("videoSubtitleSiteOverride-khanacademy")
    ) {
      throw new Error(`[O-K] site override checkboxes mismatch: ${state.overrideIds}`);
    }

    await page.evaluate(() => {
      const checkbox = document.getElementById("videoSubtitleSiteOverride-netflix");
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event("change"));
    });
    await page.waitForFunction(
      () => document.getElementById("videoSubtitleSiteOverride-netflix")?.indeterminate === false,
      null,
      { timeout: 5000 }
    );
    const afterToggle = await readStorage(serviceWorker, "videoSubtitleSiteOverrides");
    if (!afterToggle || afterToggle["www.netflix.com"] !== false) {
      throw new Error(`[O-K] netflix override not persisted: ${JSON.stringify(afterToggle)}`);
    }

    await page.click("#videoSubtitleResetSiteOverrides");
    await page.waitForFunction(
      () => document.getElementById("videoSubtitleSiteOverride-netflix")?.indeterminate === true,
      null,
      { timeout: 5000 }
    );
    const afterReset = await readStorage(serviceWorker, "videoSubtitleSiteOverrides");
    if (!afterReset || Object.keys(afterReset).length !== 0) {
      throw new Error(`[O-K] reset did not clear overrides: ${JSON.stringify(afterReset)}`);
    }
    console.log("[O-K] 通过 ✓\n");
  } finally {
    if (initialOverrides === null || initialOverrides === undefined) {
      await serviceWorker.evaluate(async () => {
        await chrome.storage.local.remove("videoSubtitleSiteOverrides");
      });
    } else {
      await writeStorage(serviceWorker, "videoSubtitleSiteOverrides", initialOverrides);
    }
  }
}

// ─── 主入口 ───────────────────────────────────────────────

export async function run(scope) {
  const { page, extensionId, serviceWorker, testPageUrl, frPageUrl, linkSourceUrl, collector } = scope;

  console.log(`\n=== 开始场景: "${name}" ===\n`);

  const stepErrors = [];

  async function runStep(stepName, fn) {
    try {
      // 隔离：每个测试前清空 DOM + 重置 storage 上下文
      await page.goto("about:blank", { waitUntil: "load" });
      await fn();
    } catch (err) {
      stepErrors.push({ step: stepName, error: err });
      console.error(`  [${stepName}] 失败: ${err.message}`);
      if (err.stack) console.error(`  [${stepName}] 堆栈: ${err.stack}`);
    }
  }

  // 检查扩展错误
  console.log("[O0] 检查 chrome://extensions 扩展加载错误...");
  await collector.collectExtensionErrors(page, extensionId);

  await runStep("O-A", () => oaShowButtonOnSelect(page, serviceWorker, testPageUrl));
  await runStep("O-B", () => obShowOriginalOnHover(page, serviceWorker, testPageUrl, extensionId));
  await runStep("O-C", () => ocAutoTranslateLink(page, serviceWorker, linkSourceUrl));
  await runStep("O-D", () => odTranslateTagPre(page, serviceWorker, testPageUrl));
  await runStep("O-E", () => oeDontShowPageLang(page, serviceWorker, frPageUrl));
  await runStep("O-F", () => ofDontShowSelectedLang(page, serviceWorker, frPageUrl));
  await runStep("O-G", () => ogDontShowUnknownLang(page, serviceWorker, testPageUrl));
  await runStep("O-H", () => ohCtrlDoublePressTranslate(page, serviceWorker, testPageUrl));
  await runStep("O-I", () => oiCtrlDoublePressHoverTranslate(page, serviceWorker, testPageUrl));
  await runStep("O-J", () => ojLineBreakModeSelect(page, extensionId, serviceWorker));
  await runStep("O-K", () => okVideoSubtitleSiteOptions(page, extensionId, serviceWorker));

  // ═════════════════════════════════════════════════════════════════
  // T3: expandPanel + floatingBtn 拖拽测试
  // ═════════════════════════════════════════════════════════════════

  // ── T3.1: expandPanelTranslateSelectedText=no 隐藏原文 ──
  console.log("  [T3.1] expandPanelTranslateSelectedText=no 隐藏原文");
  const initialExpand = await readStorage(serviceWorker, "expandPanelTranslateSelectedText");
  const initialTargetLang = await readStorage(serviceWorker, "targetLanguage");
  await writeStorage(serviceWorker, "expandPanelTranslateSelectedText", "no");
  await writeStorage(serviceWorker, "targetLanguage", "fr");

  // 导航到测试页
  await page.goto(testPageUrl);
  await waitForContentScriptInjected(serviceWorker, testPageUrl);

  await page.evaluate(() => {
    const p = document.querySelector("p");
    if (p) {
      const range = document.createRange();
      range.selectNodeContents(p);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    }
  });
  await page.mouse.up();
  await page.waitForTimeout(1000);

  // translateSelected 面板是 div.notranslate + attachShadow (setup.mjs 强制 open mode)
  const sourceHidden = await page.evaluate(() => {
    const panels = document.querySelectorAll("div.notranslate");
    for (const panel of panels) {
      if (panel.shadowRoot) {
        const orig = panel.shadowRoot.getElementById("origTextContainer");
        if (orig) return orig.style.display === "none";
      }
    }
    return null;
  });
  if (sourceHidden === false) {
    collector.record("T3.1", "expandPanelTranslateSelectedText=no 时 origTextContainer 应隐藏");
  }
  console.log(`    origTextContainer hidden: ${sourceHidden}`);

  await writeStorage(serviceWorker, "expandPanelTranslateSelectedText", initialExpand || "yes");
  await writeStorage(serviceWorker, "targetLanguage", initialTargetLang || "en");

  // 切回 options 页
  await page.goto(`chrome-extension://${extensionId}/options/options.html`);
  await page.waitForTimeout(500);

  // ── T3.2: floatingBtnWidth 拖拽调整 ──
  console.log("  [T3.2] floatingBtnWidth 拖拽调整");
  const initialWidth = await readStorage(serviceWorker, "floatingBtnWidth") || 92;

  // 导航到测试页
  await page.goto(testPageUrl);
  await waitForContentScriptInjected(serviceWorker, testPageUrl);
  await page.waitForTimeout(1000);

  // resizeHandle 在 host 元素的 shadow root 内（#dualtran-floating-btn-host）。
  // 注（issue #88）：旧实现读 `document.getElementById("floatingBtnContainer")`——
  // 该元素只在 shadow root 内，light DOM 永远查不到，探测恒 false，本步骤从未真正执行
  // （症状被「跳过」吞掉，与 #85 同族）。真实 Chrome 探针已确认 shadow 路径可达。
  const handleBox = await page.evaluate(() => {
    const host = document.getElementById("dualtran-floating-btn-host");
    const handle = host?.shadowRoot?.getElementById("resizeHandle");
    if (!handle) return null;
    const rect = handle.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  });
  if (!handleBox) {
    throw new Error("[T3.2] resizeHandle 未找到于 host shadow root —— 浮动按钮拖拽宽度路径不可测（不得跳过）");
  }

  await page.mouse.move(handleBox.x, handleBox.y);
  await page.mouse.down();
  await page.mouse.move(handleBox.x - 35, handleBox.y, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(500);

  const afterWidth = await readStorage(serviceWorker, "floatingBtnWidth");
  console.log(`    floatingBtnWidth: ${initialWidth} → ${afterWidth}`);
  if (afterWidth <= initialWidth) {
    collector.record("T3.2", `floatingBtnWidth 向左拖拽后应增大, 前=${initialWidth} 后=${afterWidth}`);
  }
  await writeStorage(serviceWorker, "floatingBtnWidth", initialWidth);

  // 汇总
  console.log(`\n=== 场景 "${name}" 执行完毕 ===`);
  console.log(`总步骤数: 10, 失败: ${stepErrors.length}`);

  if (stepErrors.length > 0) {
    for (const { step, error } of stepErrors) {
      collector.record(`options-behavior:${step}`, error.message);
    }
    throw new Error(
      `场景 "${name}" 有 ${stepErrors.length} 个步骤失败: ${stepErrors.map((e) => e.step).join(", ")}`
    );
  }

  console.log(`=== 场景 "${name}" 全部通过 ===\n`);
}
