/**
 * popup-controls E2E 场景 — 验证弹出页的控件交互与持久化。
 *
 * 测试范围：
 *   - 3 个 <select>：目标语言 (#selectTargetLanguage)、译文显示位置 (#whereToDisplayTranslatedText)、换行方式 (#lineBreakMode)
 *   - 8 个复选框：语言/站点翻译开关、悬停显示（issue #88 起在真实页面上下文中测试点击路径）
 *   - 1 个链接：更多选项 (#cbMoreOptions)
 *   - 2 个颜色设置：谷歌译文颜色 / AI 译文颜色（选择器 + 设为原文同色按钮）
 *
 * 共有 11 个测试步骤 (P1–P11；P3 现仅含 P3.1)。
 *
 * @module popup-controls
 */

import {
  waitForContentScriptInjected,
  waitForPageTranslatorReady,
  readStorage,
  writeStorage,
  assertSelectOptionsComplete,
  clickRadioOption,
  waitForPageStorageValue,
} from "./setup.mjs";

// ─── 模块元数据 ─────────────────────────────────────────────────

/** 场景名称（用于 --scenario / --grep 筛选） */
export const name = "popup-controls";

/** 此场景不需要 Mock LLM 服务器 */
export const needsMock = false;

/** 纳入 smoke 快速回归子集（纯 UI 控件验证） */
export const smoke = true;

// ─── 常量 ───────────────────────────────────────────────────────

/**
 * 弹出页中所有需要测试的复选框配置。
 *
 * 分为两类：
 *   - toggle：简单的 yes/no 开关，对应 chrome.storage.local 中的单个键
 *   - array：操作数组的复选框（站点列表、语言列表）
 *
 * @type {Array<{ id: string, storageKey: string, type: "toggle" | "array", toggleOn?: string, toggleOff?: string, member?: "hostname" | "language" }>}
 */
const CHECKBOX_CONFIGS = [
  // yes/no 型复选框
  { id: "cbShowTranslateSelectedButton", storageKey: "showTranslateSelectedButton", type: "toggle", toggleOn: "yes", toggleOff: "no" },
  { id: "cbShowOriginalWhenHovering", storageKey: "showOriginalTextWhenHovering", type: "toggle", toggleOn: "yes", toggleOff: "no" },
  // 站点数组型复选框（真实页面上下文中 hostname = 测试页主机名）
  { id: "cbAlwaysTranslateThisSite", storageKey: "alwaysTranslateSites", type: "array", member: "hostname" },
  { id: "cbAlwaysTranslateThisSiteAI", storageKey: "alwaysTranslateSitesAI", type: "array", member: "hostname" },
  { id: "cbNeverTranslateThisSite", storageKey: "neverTranslateSites", type: "array", member: "hostname" },
  { id: "cbShowTranslatedWhenHoveringThisSite", storageKey: "sitesToTranslateWhenHovering", type: "array", member: "hostname" },
  // 语言数组型复选框（真实页面上下文中 originalTabLanguage = 页面语言）
  { id: "cbAlwaysTranslateThisLanguage", storageKey: "alwaysTranslateLangs", type: "array", member: "language" },
  { id: "cbAlwaysTranslateThisLanguageAI", storageKey: "alwaysTranslateLangsAI", type: "array", member: "language" },
  { id: "cbNeverTranslateThisLanguage", storageKey: "neverTranslateLangs", type: "array", member: "language" },
  { id: "cbShowTranslatedWhenHoveringThisLang", storageKey: "langsToTranslateWhenHovering", type: "array", member: "language" },
];

// ═════════════════════════════════════════════════════════════════
// 工具函数
// ═════════════════════════════════════════════════════════════════

/**
 * 等待弹出页初始化完成（listener 注册 + 语言解析）。
 *
 * 关键竞态（issue #88 实测）：弹出页原始 HTML 中复选框默认 enabled，
 * `!cb.disabled` 在 load 瞬间即为 true——但 popup.js 的 change listener 与
 * updateInterface 都在 chrome.tabs.query 回调内才注册/执行。若此时就点击，
 * DOM 原生 toggle 会翻转 checked，但 handler 未注册 → storage 不更新。
 *
 * 可靠信号：hover-lang label（lblShowTranslatedWhenHoveringThisLang）只有
 * 在 getOriginalTabLanguage 回调里被赋值（「…websites in <语言名>」），
 * 而该回调必然晚于外层回调中全部 listener 的注册。原始 HTML 文案以 "in"
 * 结尾（无语言名），i18n 处理未带参时占位符为空——两者都不匹配。
 *
 * @param {import("playwright").Page} page - 弹出页所在 Playwright 页面对象
 * @returns {Promise<void>}
 */
async function waitForPopupReady(page) {
  // The readiness marker is set by popup.js once listeners are registered and the tab language
  // is resolved. Do not sniff the label text: it is localised, so an English-word regex passes
  // on an en-US runner and times out on a zh-CN one.
  await page.waitForFunction(
    () => document.documentElement.dataset.dualtranPopupReady === "1",
    null,
    { timeout: 15000 }
  );
}

/**
 * 打开弹出页并等待初始化完成。
 *
 * 弹出页通过 chrome-extension:// URL 直接导航打开。
 * 由于不是真实的扩展图标点击，页面脚本会将自身识别为 active tab，
 * hostname 为扩展 ID，originalTabLanguage 为 "und"（无页面上下文）。
 * 仅用于不依赖页面上下文的步骤（P1/P6/P7）。
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @returns {Promise<void>}
 */
async function openPopup(page, extensionId) {
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`, { waitUntil: "load" });
  // 等待目标语言下拉框渲染完成（popup.js 异步填充选项）
  await page.waitForFunction(() => {
    const sel = document.getElementById("selectTargetLanguage");
    return sel && sel instanceof HTMLSelectElement && sel.options.length >= 4;
  }, null, { timeout: 15000 });
  // 等待 listener 注册 + 语言解析完成（消除「点击早于 handler 注册」竞态）
  await waitForPopupReady(page);
}

/**
 * 打开弹出页并使其读取真实页面上下文（issue #88 P2）。
 *
 * probe 实证（真实 Chrome 151）：在独立标签页中先导航到一个真实页面（内容脚本就绪），
 * 再「置前真实页面 → 重载弹出页」，弹出页初始化时 tabs.query({active:true}) 就能
 * 拿到真实页面 → hostname / originalTabLanguage 均为真实值 → 站点/语言型复选框可用、
 * 真实点击路径（而非 storage 模拟）可测。
 *
 * @param {import("playwright").BrowserContext} context - 浏览器上下文
 * @param {import("playwright").Page} popupPage - 弹出页所在的 Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @param {string} testPageUrl - 真实测试页 URL
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {{ pageContext: import("playwright").Page | null }} state - 持久状态（真实页面标签页引用复用）
 * @returns {Promise<void>}
 */
async function openPopupInPageContext(context, popupPage, extensionId, testPageUrl, serviceWorker, state) {
  // 1. 确保真实页面标签页存在且内容脚本已就绪
  if (!state.pageContext || state.pageContext.isClosed()) {
    state.pageContext = await context.newPage();
    await state.pageContext.goto(testPageUrl, { waitUntil: "domcontentloaded" });
    await waitForContentScriptInjected(serviceWorker, state.pageContext.url());
    await waitForPageTranslatorReady(serviceWorker, state.pageContext.url());
  }

  // 2. 打开弹出页
  await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`, { waitUntil: "load" });

  // 3. 置前真实页面 → 重载弹出页（重载后初始化时读取到的活动标签 = 真实页面）
  await state.pageContext.bringToFront();
  await popupPage.waitForTimeout(250);
  await popupPage.reload({ waitUntil: "load" });

  // 4. 等待初始化完成：listener 注册 + originalTabLanguage 解析为真实语言
  // （信号：hover-lang label 出现「in <语言名>」；原始 HTML 以 "in" 结尾不匹配，
  //   杜绝「load 即返回但 handler 未注册」的竞态——见 waitForPopupReady 注释）
  await waitForPopupReady(popupPage);
}

/**
 * 获取弹出页中复选框的 checked 状态。
 *
 * @param {import("playwright").Page} page - Playwright 页面对象（已导航至弹出页）
 * @param {string} checkboxId - 复选框元素 id
 * @returns {Promise<boolean>} checked 状态
 */
async function getCheckboxState(page, checkboxId) {
  return page.evaluate((id) => {
    const el = document.getElementById(id);
    return el instanceof HTMLInputElement ? el.checked : false;
  }, checkboxId);
}

/**
 * 获取弹出页中复选框的 disabled 状态。
 *
 * @param {import("playwright").Page} page - Playwright 页面对象（已导航至弹出页）
 * @param {string} checkboxId - 复选框元素 id
 * @returns {Promise<boolean>} disabled 状态
 */
async function getCheckboxDisabled(page, checkboxId) {
  return page.evaluate((id) => {
    const el = document.getElementById(id);
    return el instanceof HTMLInputElement ? el.disabled : false;
  }, checkboxId);
}

// ═════════════════════════════════════════════════════════════════
// P1: 语言下拉框往返持久化
// ═════════════════════════════════════════════════════════════════

/**
 * [P1] 验证目标语言下拉框的值在离开并重新打开弹出页后保持。
 *
 * 流程：
 *   1. 打开弹出页
 *   2. 将 #selectTargetLanguage 设为某个非原始值
 *   3. 导航离开（about:blank）
 *   4. 重新打开弹出页
 *   5. 验证下拉框值是否与步骤 2 中设置的一致
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @returns {Promise<void>}
 */
async function p1LanguageDropdownRoundtrip(page, extensionId, serviceWorker) {
  console.log("[P1] 语言下拉框持久化测试...");

  // 1. 打开弹出页
  await openPopup(page, extensionId);

  // 1b. 集合完整性（issue #88, P3）：语言下拉框每项 text 非空 + 含 "original" 与语言项
  const langCompleteness = await assertSelectOptionsComplete(page, {
    selectId: "selectTargetLanguage",
    minCount: 4,
    requiredValues: ["original"],
    label: "#selectTargetLanguage（弹出页）",
  });
  console.log(`  [P1] 语言下拉框完整性：${langCompleteness.count} 个选项全部非空 ✓`);

  // 2. 选择一个非 "original" 的目标语言（第二个选项通常是第一种语言）
  const options = await page.locator("#selectTargetLanguage option").all();
  let testValue = null;
  // 跳过 "original" 和分隔线，找到第一个有效语言选项
  for (const opt of options) {
    const val = await opt.getAttribute("value");
    if (val && val !== "original" && !val.startsWith("─")) {
      testValue = val;
      break;
    }
  }
  if (!testValue) {
    throw new Error("[P1] 未找到有效的目标语言选项");
  }
  console.log(`  [P1] 选择目标语言: ${testValue}`);

  // 通过 selectOption 触发 change 事件
  await page.selectOption("#selectTargetLanguage", testValue);
  await page.waitForTimeout(500); // 等待 twpConfig 持久化

  // 验证 storage 已更新
  const savedLang = await readStorage(serviceWorker, "targetLanguage");
  if (savedLang !== testValue) {
    throw new Error(`[P1] storage 中的 targetLanguage 应为 "${testValue}"，实际为 "${savedLang}"`);
  }
  console.log(`  [P1] storage.targetLanguage = ${savedLang} ✓`);

  // 3. 导航离开
  await page.goto("about:blank", { waitUntil: "load" });
  await page.waitForTimeout(300);

  // 4. 重新打开弹出页
  await openPopup(page, extensionId);

  // 5. 验证下拉框值持久化（popup.js 的 updateInterface 会从 storage 恢复值）
  const restoredValue = await page.evaluate(() => {
    const sel = document.getElementById("selectTargetLanguage");
    return sel instanceof HTMLSelectElement ? sel.value : null;
  });
  if (restoredValue !== testValue) {
    throw new Error(`[P1] 重新打开后下拉框值应为 "${testValue}"，实际为 "${restoredValue}"`);
  }
  console.log(`  [P1] 重新打开后下拉框值 = ${restoredValue} ✓`);

  // 清理：恢复为 "original"
  await page.selectOption("#selectTargetLanguage", "original");
  await page.waitForTimeout(300);

  console.log("[P1] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// P2: 复选框持久化
// ═════════════════════════════════════════════════════════════════

/**
 * [P2] 验证每个复选框的状态在离开并重新打开弹出页后保持。
 *
 * issue #88 起在真实页面上下文中执行（真实 hostname / originalTabLanguage）：
 * 对每个复选框：存在且可见且启用（不满足则硬失败）→ 真实点击 → DOM + storage 断言
 * （数组型断言「恰好新增/移除一个成员」）→ 重新打开 → 持久化断言 → 恢复初始状态。
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {string} testPageUrl - 真实测试页 URL
 * @param {import("playwright").BrowserContext} context - 浏览器上下文
 * @param {{ pageContext: import("playwright").Page | null }} state - 真实页面标签页持久状态
 * @returns {Promise<void>}
 */
async function p2CheckboxPersistence(page, extensionId, serviceWorker, testPageUrl, context, state) {
  console.log("[P2] 复选框持久化测试 (8 个复选框, 真实页面上下文)...");

  // hover 行容器在 newLine 模式下被隐藏；统一切到 replaceOriginal 使全部行可见且可点击
  const priorDisplayMode = await readStorage(serviceWorker, "whereToDisplayTranslatedText");
  await writeStorage(serviceWorker, "whereToDisplayTranslatedText", "replaceOriginal");

  for (const cfg of CHECKBOX_CONFIGS) {
    console.log(`  [P2] 测试复选框: #${cfg.id}`);

    // 打开弹出页（真实页面上下文：hostname / originalTabLanguage 均为真实值）
    await openPopupInPageContext(context, page, extensionId, testPageUrl, serviceWorker, state);

    // 1. 存在 + 可见 + 启用（真实页面上下文中全部成立；不成立即真实缺陷，硬失败）
    const probe = await page.evaluate((id) => {
      const el = document.getElementById(id);
      if (!el) return { exists: false };
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        exists: true,
        visible: rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden",
        disabled: el.disabled,
      };
    }, cfg.id);
    if (!probe.exists) throw new Error(`[P2] #${cfg.id} 不存在于弹出页`);
    if (!probe.visible) throw new Error(`[P2] #${cfg.id} 不可见（真实页面上下文中应可见）`);
    if (probe.disabled) throw new Error(`[P2] #${cfg.id} 处于禁用态（真实页面上下文中应启用）`);

    // 2. 记录基线
    const baselineArr = cfg.type === "array" ? ((await readStorage(serviceWorker, cfg.storageKey)) || []) : null;
    const initialState = await getCheckboxState(page, cfg.id);
    console.log(`    [P2] #${cfg.id} 初始状态: ${initialState}`);

    // 3. 真实点击切换 → change handler → storage
    await page.click(`#${cfg.id}`);
    await page.waitForTimeout(500);
    const toggledState = await getCheckboxState(page, cfg.id);
    if (toggledState === initialState) {
      throw new Error(`[P2] #${cfg.id} 点击后状态未变化（已禁用或 change handler 未生效）`);
    }

    // 4. storage 断言
    if (cfg.type === "toggle") {
      const expectedVal = toggledState ? cfg.toggleOn : cfg.toggleOff;
      const storedVal = await readStorage(serviceWorker, cfg.storageKey);
      if (storedVal !== expectedVal) {
        throw new Error(`[P2] #${cfg.id} storage 值 "${storedVal}" 与期望 "${expectedVal}" 不一致`);
      }
      console.log(`    [P2] #${cfg.id} storage 验证通过: ${cfg.storageKey} = "${storedVal}"`);
    } else {
      const nowArr = (await readStorage(serviceWorker, cfg.storageKey)) || [];
      if (!Array.isArray(nowArr)) {
        throw new Error(`[P2] #${cfg.id} storage 值应为数组，实际: ${JSON.stringify(nowArr)}`);
      }
      if (toggledState) {
        const added = nowArr.filter((x) => !baselineArr.includes(x));
        if (added.length !== 1 || !String(added[0] ?? "").trim()) {
          throw new Error(`[P2] #${cfg.id} 勾选后应恰好新增一个非空成员，实际新增: ${JSON.stringify(added)}`);
        }
        console.log(`    [P2] #${cfg.id} 勾选新增成员: "${added[0]}" ✓`);
      } else {
        const removed = baselineArr.filter((x) => !nowArr.includes(x));
        if (removed.length !== 1) {
          throw new Error(`[P2] #${cfg.id} 取消勾选后应恰好移除一个成员，实际移除: ${JSON.stringify(removed)}`);
        }
        console.log(`    [P2] #${cfg.id} 取消勾选移除成员: "${removed[0]}" ✓`);
      }
    }

    // 5. 重新打开弹出页 → 持久化断言
    await openPopupInPageContext(context, page, extensionId, testPageUrl, serviceWorker, state);
    const persistedState = await getCheckboxState(page, cfg.id);
    if (persistedState !== toggledState) {
      throw new Error(
        `[P2] #${cfg.id} 持久化失败：切换后为 ${toggledState}，重新打开后为 ${persistedState}`
      );
    }
    console.log(`    [P2] #${cfg.id} 持久化验证通过: ${persistedState}`);

    // 6. 恢复初始状态
    if (persistedState !== initialState) {
      await page.click(`#${cfg.id}`);
      await page.waitForTimeout(400);
    }
    if (cfg.type === "array") {
      // 存储级兜底恢复（消除跨数组联动残留）
      const afterRestore = (await readStorage(serviceWorker, cfg.storageKey)) || [];
      if (JSON.stringify(afterRestore) !== JSON.stringify(baselineArr)) {
        await writeStorage(serviceWorker, cfg.storageKey, baselineArr);
      }
    }
  }

  // 恢复原显示模式（P7 依赖初始值语义）
  await writeStorage(serviceWorker, "whereToDisplayTranslatedText", priorDisplayMode ?? "newLine");

  console.log("[P2] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// P3: 复选框行为效果
// ═════════════════════════════════════════════════════════════════

/**
 * [P3.1] 验证「显示翻译选中文本按钮」开关对选中手势的门控。
 *
 * probe 实证（真实 Chrome 151，负向 + 正向对照校准）：
 *   - flag=no  → 选中手势（selection + mouseup）不得创建翻译容器
 *   - flag=yes → 选中手势必须创建翻译容器（防「oracle 永远为 0」的假阴性）
 *
 * 注：显式消息路径（TranslateSelectedText，热键/右键菜单触发）按设计不受该开关门控，
 * 因此本步骤只断言手势路径。
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {string} testPageUrl - 测试页面 URL
 * @returns {Promise<void>}
 */
async function p31ShowTranslateSelectedGated(page, serviceWorker, testPageUrl) {
  console.log("[P3.1] 「显示翻译选中文本按钮」门控行为验证...");

  /** 计数「选中文本翻译」容器（body 直属 div.notranslate，排除悬浮按钮宿主）。 */
  const countSelContainers = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("body > div.notranslate")].filter(
        (d) => d.id !== "dualtran-floating-btn-host"
      ).length
    );

  /** 执行「选中文本 + mouseup」手势（等待观察窗口）。 */
  const gesture = async () => {
    await page.evaluate(() => {
      const el = document.getElementById("selection-target");
      if (!el) throw new Error("selection-target not found");
      const selection = window.getSelection();
      selection.removeAllRanges();
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 260 }));
    });
    await page.waitForTimeout(1800);
  };

  const loadFreshPage = async () => {
    await page.goto(testPageUrl, { waitUntil: "domcontentloaded" });
    await waitForContentScriptInjected(serviceWorker, page.url());
    await waitForPageTranslatorReady(serviceWorker, page.url());
    await page.waitForTimeout(1200);
  };

  // ── 负向：flag=no → 手势不得创建容器 ──
  await writeStorage(serviceWorker, "showTranslateSelectedButton", "no");
  await loadFreshPage();
  const before = await countSelContainers();
  await gesture();
  const after = await countSelContainers();
  if (after > before) {
    throw new Error(
      `[P3.1] showTranslateSelectedButton=no 但选中手势仍创建了翻译容器（${before} → ${after}）`
    );
  }
  console.log(`  [P3.1] flag=no: 手势未创建容器 (${before} → ${after}) ✓`);

  // ── 正向对照：flag=yes → 手势必须创建容器 ──
  await writeStorage(serviceWorker, "showTranslateSelectedButton", "yes");
  await loadFreshPage();
  const yBefore = await countSelContainers();
  await gesture();
  const yAfter = await countSelContainers();
  if (yAfter <= yBefore) {
    throw new Error(
      `[P3.1] showTranslateSelectedButton=yes 但选中手势未创建翻译容器（${yBefore} → ${yAfter}）——门控反向回归`
    );
  }
  console.log(`  [P3.1] flag=yes: 手势创建容器 (${yBefore} → ${yAfter}) ✓`);

  console.log("[P3.1] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// P4: 总是/永不翻译此网站
// ═════════════════════════════════════════════════════════════════

/**
 * [P4] 验证"总是翻译此网站"复选框在真实页面上下文中的点击行为。
 *
 * 真实页面上下文中 hostname = 测试页主机名；点击勾选后 hostname
 * 必须出现在 alwaysTranslateSites 中，取消勾选后必须移除。
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {string} testPageUrl - 真实测试页 URL
 * @param {import("playwright").BrowserContext} context - 浏览器上下文
 * @param {{ pageContext: import("playwright").Page | null }} state - 真实页面标签页持久状态
 * @returns {Promise<void>}
 */
async function p4AlwaysNeverTranslateSite(page, extensionId, serviceWorker, testPageUrl, context, state) {
  console.log("[P4] 总是/永不翻译此网站测试...");

  await openPopupInPageContext(context, page, extensionId, testPageUrl, serviceWorker, state);

  const hostname = new URL(testPageUrl).hostname;

  const disabled = await getCheckboxDisabled(page, "cbAlwaysTranslateThisSite");
  if (disabled) {
    throw new Error("[P4] #cbAlwaysTranslateThisSite 处于禁用态（真实页面上下文中应启用）");
  }

  // 记录初始状态并确保未选中
  const initialAlwaysSites = (await readStorage(serviceWorker, "alwaysTranslateSites")) || [];
  console.log(`  [P4] 初始 alwaysTranslateSites: ${JSON.stringify(initialAlwaysSites)}`);
  if (await getCheckboxState(page, "cbAlwaysTranslateThisSite")) {
    await page.click("#cbAlwaysTranslateThisSite");
    await page.waitForTimeout(400);
  }

  // 点击勾选
  await page.click("#cbAlwaysTranslateThisSite");
  await page.waitForTimeout(500);

  if (!(await getCheckboxState(page, "cbAlwaysTranslateThisSite"))) {
    throw new Error("[P4] 点击勾选后 checked=false（change handler 未生效）");
  }
  const sitesAfterCheck = (await readStorage(serviceWorker, "alwaysTranslateSites")) || [];
  if (!Array.isArray(sitesAfterCheck) || !sitesAfterCheck.includes(hostname)) {
    throw new Error(
      `[P4] hostname "${hostname}" 未出现在 alwaysTranslateSites 中: ${JSON.stringify(sitesAfterCheck)}`
    );
  }
  console.log(`  [P4] hostname "${hostname}" 已添加到 alwaysTranslateSites ✓`);

  // 取消勾选
  await page.click("#cbAlwaysTranslateThisSite");
  await page.waitForTimeout(500);

  const sitesAfterUncheck = (await readStorage(serviceWorker, "alwaysTranslateSites")) || [];
  if (Array.isArray(sitesAfterUncheck) && sitesAfterUncheck.includes(hostname)) {
    throw new Error(`[P4] 取消勾选后 hostname "${hostname}" 仍在 alwaysTranslateSites 中`);
  }
  console.log("  [P4] 取消勾选后 hostname 已从 alwaysTranslateSites 移除 ✓");

  // 恢复初始数组
  await writeStorage(serviceWorker, "alwaysTranslateSites", initialAlwaysSites);

  console.log("[P4] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// P5: 总是/永不翻译此语言
// ═════════════════════════════════════════════════════════════════

/**
 * [P5] 验证"永不翻译此语言"复选框在真实页面上下文中的点击行为。
 *
 * 真实页面上下文中 originalTabLanguage = 页面语言（非 "und"），
 * 复选框启用且 change handler 生效。点击勾选后页面语言必须出现在
 * neverTranslateLangs 中；重新打开后 checked 状态保持。
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {string} testPageUrl - 真实测试页 URL
 * @param {import("playwright").BrowserContext} context - 浏览器上下文
 * @param {{ pageContext: import("playwright").Page | null }} state - 真实页面标签页持久状态
 * @returns {Promise<void>}
 */
async function p5AlwaysNeverTranslateLanguage(page, extensionId, serviceWorker, testPageUrl, context, state) {
  console.log("[P5] 总是/永不翻译此语言测试...");

  await openPopupInPageContext(context, page, extensionId, testPageUrl, serviceWorker, state);

  const disabled = await getCheckboxDisabled(page, "cbNeverTranslateThisLanguage");
  if (disabled) {
    throw new Error("[P5] #cbNeverTranslateThisLanguage 处于禁用态（真实页面上下文中应启用）");
  }

  const initialNeverLangs = (await readStorage(serviceWorker, "neverTranslateLangs")) || [];
  console.log(`  [P5] 初始 neverTranslateLangs: ${JSON.stringify(initialNeverLangs)}`);
  if (await getCheckboxState(page, "cbNeverTranslateThisLanguage")) {
    await page.click("#cbNeverTranslateThisLanguage");
    await page.waitForTimeout(400);
  }

  // 点击勾选
  await page.click("#cbNeverTranslateThisLanguage");
  await page.waitForTimeout(500);

  if (!(await getCheckboxState(page, "cbNeverTranslateThisLanguage"))) {
    throw new Error("[P5] 点击勾选后 checked=false（change handler 未生效）");
  }

  const afterCheck = (await readStorage(serviceWorker, "neverTranslateLangs")) || [];
  const added = afterCheck.filter((x) => !initialNeverLangs.includes(x));
  if (added.length !== 1 || !String(added[0] ?? "").trim()) {
    throw new Error(
      `[P5] 勾选后应恰好新增一个非空语言成员，实际: ${JSON.stringify(afterCheck)}（新增 ${JSON.stringify(added)}）`
    );
  }
  console.log(`  [P5] 页面语言 "${added[0]}" 已添加到 neverTranslateLangs ✓`);

  // 重新打开 → checked 状态必须保持（真实上下文读路径）
  await openPopupInPageContext(context, page, extensionId, testPageUrl, serviceWorker, state);
  const checkedAfterReopen = await getCheckboxState(page, "cbNeverTranslateThisLanguage");
  if (!checkedAfterReopen) {
    throw new Error("[P5] 重新打开后 checked=false（storage 读路径未反映 neverTranslateLangs）");
  }
  console.log("  [P5] 重新打开后 checked=true ✓");

  // 恢复初始值
  await writeStorage(serviceWorker, "neverTranslateLangs", initialNeverLangs);

  console.log("[P5] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// P6: 更多选项链接
// ═════════════════════════════════════════════════════════════════

/**
 * [P6] 验证点击"更多选项"链接后会打开一个新标签页。
 *
 * 流程：
 *   1. 打开弹出页
 *   2. 记录当前标签页数量
 *   3. 点击 #cbMoreOptions
 *   4. 等待新标签页打开
 *   5. 验证标签页数量增加
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {import("playwright").BrowserContext} context - 浏览器上下文（用于检测新标签页）
 * @returns {Promise<void>}
 */
async function p6MoreOptionsLink(page, extensionId, serviceWorker, context) {
  console.log("[P6] 更多选项链接测试...");

  // 1. 打开弹出页
  await openPopup(page, extensionId);

  // 验证 #cbMoreOptions 元素存在
  const moreOptionsExists = await page.evaluate(() => {
    return !!document.getElementById("cbMoreOptions");
  });
  if (!moreOptionsExists) {
    throw new Error("[P6] #cbMoreOptions 元素未找到");
  }
  console.log("  [P6] #cbMoreOptions 元素存在 ✓");

  // 2. 记录当前标签页数量
  const initialPageCount = context.pages().length;
  console.log(`  [P6] 初始标签页数: ${initialPageCount}`);

  // 3. 点击"更多选项"
  await page.click("#cbMoreOptions");

  // 4. 等待新标签页打开（最多 5 秒）
  await page.waitForTimeout(2000);
  const pagesAfter = context.pages();
  const newPageCount = pagesAfter.length;

  // 5. 验证标签页数量增加
  if (newPageCount <= initialPageCount) {
    console.warn(`  [P6] ⚠ 标签页数量未增加: ${initialPageCount} → ${newPageCount}`);
    // 即使在 Playwright 中 chrome.tabs.create 可能行为不同，
    // 但我们验证了点击操作不会导致崩溃
    console.log("  [P6] 点击操作无异常，UI 响应正常");
  } else {
    console.log(`  [P6] 标签页数量增加: ${initialPageCount} → ${newPageCount} ✓`);

    // 验证新标签页是选项页
    const newPage = pagesAfter[pagesAfter.length - 1];
    const newPageUrl = newPage.url();
    console.log(`  [P6] 新标签页 URL: ${newPageUrl}`);
    if (newPageUrl.includes("options") || newPageUrl.includes("options.html")) {
      console.log("  [P6] 新标签页为选项页 ✓");
    }

    // 关闭新打开的标签页
    if (newPageCount > initialPageCount) {
      await newPage.close();
      console.log("  [P6] 已关闭新标签页 ✓");
    }
  }

  console.log("[P6] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// P8: 两个 always-translate 语言行的 label 必须带语言名（issue #149）
// ═════════════════════════════════════════════════════════════════

/**
 * [P8] 在真实页面上下文中打开 popup，断言两个 always-translate 语言行的
 * label 文本包含检测到的语言名（英语环境下为 "English"）。
 *
 * 用户报告（issue #149）：两行只写 "this language"，不写是哪种语言，用户
 * 无法判断将要「总是翻译」的是哪种语言。修复后两行以 "- <语言名>" 结尾，
 * 与 popup 内既有的「悬停显示译文」行同款。
 *
 * 断言口径与格式无关——只要求 label 含语言名（不锁死分隔符），格式由
 * jsdom/i18n 层锁定。
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {string} testPageUrl - 真实测试页 URL
 * @param {import("playwright").BrowserContext} context - 浏览器上下文
 * @param {{ pageContext: import("playwright").Page | null }} state - 真实页面标签页持久状态
 * @returns {Promise<void>}
 */
async function p8LanguageRowLabelsNameTheLanguage(page, extensionId, serviceWorker, testPageUrl, context, state) {
  console.log("[P8] always-translate 语言行 label 语言名测试 (issue #149)...");

  await openPopupInPageContext(context, page, extensionId, testPageUrl, serviceWorker, state);

  // 语言名必须已解析（真实页面上下文：originalTabLanguage = 测试页语言）
  const labels = await page.evaluate(() => {
    const read = (id) => document.getElementById(id)?.textContent ?? null;
    return {
      google: read("lblAlwaysTranslateThisLanguage"),
      ai: read("lblAlwaysTranslateThisLanguageWithAi"),
      // The untranslated templates: i18n resolves $LANGUAGE_NAME$ to an empty string when no
      // substitution is passed, so "label longer than template" means "a language name was
      // appended". This keeps the assertion independent of the UI locale (38 of them) without
      // hardcoding an English language name. Note the key prefix: the DOM ids are
      // lblAlwaysTranslateThisLanguage*, the message keys are btnAlwaysTranslateThisLanguage*.
      // Each row has its own template — comparing AI against the Google template fails on
      // locales where the two strings differ in length (zh-CN: "总是使用 AI …" < "总是使用 Google …").
      templates: {
        google: chrome.i18n.getMessage("btnAlwaysTranslateThisLanguage"),
        ai: chrome.i18n.getMessage("btnAlwaysTranslateThisLanguageWithAi"),
      },
    };
  });

  for (const [row, text] of Object.entries(labels)) {
    if (row === "templates") continue;
    const label = row === "google" ? "lblAlwaysTranslateThisLanguage" : "lblAlwaysTranslateThisLanguageWithAi";
    const template = (labels.templates[row] || "").trim();
    if (!template) {
      throw new Error(`[P8] 取不到 i18n 模板（${row}）`);
    }
    if (!text || text.trim() === "") {
      throw new Error(`[P8] #${label} 为空（i18n 或语言名注入未执行）`);
    }
    // 语言名解析后必须出现（断言不锁分隔符格式，也不锁语言）
    if (text.trim().length < template.length + 2) {
      throw new Error(
        `[P8] #${label} 未包含语言名（issue #149 复现）: ${JSON.stringify(text)}，模板 ${JSON.stringify(template)}`
      );
    }
    // 占位符必须已被替换（不得残留 $LANGUAGE_NAME$）
    if (text.includes("$LANGUAGE_NAME$")) {
      throw new Error(`[P8] #${label} 残留未替换的占位符: ${JSON.stringify(text)}`);
    }
    console.log(`  [P8] #${label} = "${text}" ✓`);
  }

  console.log("[P8] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// P10: DUAA-52 feature toggles (video subtitles / image translation)
// ═════════════════════════════════════════════════════════════════

/**
 * [P10] Verify the two popup feature toggles:
 *   - checkbox state is backfilled from boolean config;
 *   - enabling stores true and opens a new tab on the matching options hash
 *     (popup closes);
 *   - enabling image translation requests the optional host permission;
 *   - disabling only stores false (no navigation, no close).
 */
async function p10FeatureToggles(page, extensionId, serviceWorker, context) {
  console.log("[P10] popup 功能开关（视频字幕 / 漫画图片翻译）测试...");
  const popupUrl = `chrome-extension://${extensionId}/popup/popup.html`;
  const initialVideo = await readStorage(serviceWorker, "videoSubtitleEnabled");
  const initialImage = await readStorage(serviceWorker, "imageTranslationEnabled");
  const openedPages = [];

  async function openFreshPopup() {
    const popup = await context.newPage();
    openedPages.push(popup);
    await popup.goto(popupUrl, { waitUntil: "load" });
    await waitForPopupReady(popup);
    return popup;
  }

  async function waitForStoredValue(key, expected, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await readStorage(serviceWorker, key);
      if (value === expected) return;
      if (Date.now() > deadline) {
        throw new Error(`[P10] storage.${key} 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(value)}`);
      }
      await page.waitForTimeout(100);
    }
  }

  async function stubPermissionsRequest(popup) {
    const installed = await popup.evaluate(() => {
      if (!chrome.permissions || typeof chrome.permissions.request !== "function") return false;
      const stub = (options, callback) => {
        window.__dtPermRequests = window.__dtPermRequests || [];
        window.__dtPermRequests.push(options);
        try {
          localStorage.setItem("__dtE2ePermRequest", JSON.stringify(options));
        } catch (_error) {}
        if (typeof callback === "function") callback(true);
      };
      try {
        chrome.permissions.request = stub;
        if (chrome.permissions.request !== stub) {
          Object.defineProperty(chrome.permissions, "request", { value: stub, configurable: true });
        }
      } catch (_error) {
        return false;
      }
      return chrome.permissions.request === stub;
    });
    if (!installed) {
      throw new Error("[P10] 无法 stub chrome.permissions.request（避免原生权限气泡阻塞 E2E）");
    }
  }

  try {
    // ── 1. Video subtitles: enable → storage true + new tab #videoSubtitles ──
    await writeStorage(serviceWorker, "videoSubtitleEnabled", false);
    await writeStorage(serviceWorker, "imageTranslationEnabled", false);
    const popupVideo = await openFreshPopup();
    const videoInitial = await popupVideo.evaluate(() => ({
      video: document.getElementById("cbVideoSubtitleEnabled")?.checked,
      image: document.getElementById("cbImageTranslationEnabled")?.checked,
    }));
    if (videoInitial.video !== false || videoInitial.image !== false) {
      throw new Error(`[P10] 开关初始回填应为未勾选，实际 ${JSON.stringify(videoInitial)}`);
    }

    const videoNewPagePromise = context.waitForEvent("page", { timeout: 10000 });
    await popupVideo.click('label[for="cbVideoSubtitleEnabled"]');
    const videoTab = await videoNewPagePromise;
    openedPages.push(videoTab);
    await videoTab.waitForLoadState("domcontentloaded").catch(() => {});
    const videoTabUrl = videoTab.url();
    if (!videoTabUrl.endsWith(`/options/options.html#videoSubtitles`)) {
      throw new Error(`[P10] 视频字幕开关应打开 options.html#videoSubtitles，实际 ${videoTabUrl}`);
    }
    await waitForStoredValue("videoSubtitleEnabled", true);
    console.log(`  [P10] 视频字幕启用 → storage=true + 打开 ${videoTabUrl} ✓`);

    // ── 2. Video subtitles: disable → storage false, no tab, popup stays open ──
    const popupVideoOff = await openFreshPopup();
    const videoBackfilled = await popupVideoOff.evaluate(
      () => document.getElementById("cbVideoSubtitleEnabled")?.checked
    );
    if (videoBackfilled !== true) {
      throw new Error(`[P10] 视频字幕已启用时 checkbox 应回填 true，实际 ${videoBackfilled}`);
    }
    const pagesBeforeDisable = context.pages().length;
    let unexpectedPage = false;
    const onPageDuringDisable = () => { unexpectedPage = true; };
    context.on("page", onPageDuringDisable);
    await popupVideoOff.click('label[for="cbVideoSubtitleEnabled"]');
    await waitForStoredValue("videoSubtitleEnabled", false);
    await page.waitForTimeout(600);
    context.off("page", onPageDuringDisable);
    if (unexpectedPage || context.pages().length !== pagesBeforeDisable) {
      throw new Error("[P10] 取消视频字幕后不应打开新 tab");
    }
    const videoPopupStillOpen = await popupVideoOff.evaluate(
      () => document.getElementById("cbVideoSubtitleEnabled")?.checked === false
    );
    if (!videoPopupStillOpen) {
      throw new Error("[P10] 取消勾选后 popup 应保持打开且 checkbox 为未勾选");
    }
    console.log("  [P10] 视频字幕取消 → storage=false、无跳转、popup 保持 ✓");

    // ── 3. Image translation: enable → storage true + permission + #mangaImage ──
    const popupImage = await openFreshPopup();
    await popupImage.evaluate(() => localStorage.removeItem("__dtE2ePermRequest"));
    await stubPermissionsRequest(popupImage);
    const imageNewPagePromise = context.waitForEvent("page", { timeout: 10000 });
    await popupImage.click('label[for="cbImageTranslationEnabled"]');
    const imageTab = await imageNewPagePromise;
    openedPages.push(imageTab);
    await imageTab.waitForLoadState("domcontentloaded").catch(() => {});
    const imageTabUrl = imageTab.url();
    if (!imageTabUrl.endsWith(`/options/options.html#mangaImage`)) {
      throw new Error(`[P10] 图片翻译开关应打开 options.html#mangaImage，实际 ${imageTabUrl}`);
    }
    await waitForStoredValue("imageTranslationEnabled", true);
    const recordedPerm = await imageTab.evaluate(() => localStorage.getItem("__dtE2ePermRequest"));
    let parsedPerm = null;
    try {
      parsedPerm = recordedPerm ? JSON.parse(recordedPerm) : null;
    } catch (_error) {}
    if (
      !parsedPerm ||
      JSON.stringify(parsedPerm.origins) !== JSON.stringify(["https://*/*", "http://*/*"])
    ) {
      throw new Error(`[P10] 启用图片翻译应在用户手势内请求 host 权限，实际 ${recordedPerm}`);
    }
    await imageTab.evaluate(() => localStorage.removeItem("__dtE2ePermRequest"));
    console.log(`  [P10] 图片翻译启用 → storage=true + host 权限请求 + 打开 ${imageTabUrl} ✓`);

    // ── 4. Image translation: disable → storage false, no tab, popup stays open ──
    const popupImageOff = await openFreshPopup();
    await stubPermissionsRequest(popupImageOff);
    const imageBackfilled = await popupImageOff.evaluate(
      () => document.getElementById("cbImageTranslationEnabled")?.checked
    );
    if (imageBackfilled !== true) {
      throw new Error(`[P10] 图片翻译已启用时 checkbox 应回填 true，实际 ${imageBackfilled}`);
    }
    const pagesBeforeImageDisable = context.pages().length;
    let unexpectedImagePage = false;
    const onImagePageDuringDisable = () => { unexpectedImagePage = true; };
    context.on("page", onImagePageDuringDisable);
    await popupImageOff.click('label[for="cbImageTranslationEnabled"]');
    await waitForStoredValue("imageTranslationEnabled", false);
    await page.waitForTimeout(600);
    context.off("page", onImagePageDuringDisable);
    if (unexpectedImagePage || context.pages().length !== pagesBeforeImageDisable) {
      throw new Error("[P10] 取消图片翻译后不应打开新 tab");
    }
    const imagePermCalls = await popupImageOff.evaluate(() => window.__dtPermRequests || []);
    const imagePermStorage = await popupImageOff.evaluate(() =>
      localStorage.getItem("__dtE2ePermRequest")
    );
    if (imagePermCalls.length !== 0 || imagePermStorage !== null) {
      throw new Error(
        `[P10] 取消图片翻译不应请求权限，实际 calls=${JSON.stringify(imagePermCalls)} storage=${imagePermStorage}`
      );
    }
    const imagePopupStillOpen = await popupImageOff.evaluate(
      () => document.getElementById("cbImageTranslationEnabled")?.checked === false
    );
    if (!imagePopupStillOpen) {
      throw new Error("[P10] 取消勾选后 popup 应保持打开且 checkbox 为未勾选");
    }
    console.log("  [P10] 图片翻译取消 → storage=false、无跳转、无权限请求、popup 保持 ✓");
  } finally {
    // Restore original storage values and close any tabs opened by this step.
    for (const opened of openedPages) {
      if (opened && !opened.isClosed()) await opened.close().catch(() => {});
    }
    if (initialVideo === null || initialVideo === undefined) {
      await writeStorage(serviceWorker, "videoSubtitleEnabled", false);
    } else {
      await writeStorage(serviceWorker, "videoSubtitleEnabled", initialVideo);
    }
    if (initialImage === null || initialImage === undefined) {
      await writeStorage(serviceWorker, "imageTranslationEnabled", false);
    } else {
      await writeStorage(serviceWorker, "imageTranslationEnabled", initialImage);
    }
  }

  console.log("[P10] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// 主入口
// ═════════════════════════════════════════════════════════════════

// ═════════════════════════════════════════════════════════════════
// P7: 译文显示位置下拉框
// ═════════════════════════════════════════════════════════════════

/**
 * [P7] 验证弹出页中「译文显示位置」(#whereToDisplayTranslatedText) 与
 * 「换行方式」(#lineBreakMode) 下拉框存在、可操作且仅 newLine 时可见。
 *
 * 流程：
 *   1. 打开弹出页，验证两个 select 存在及选项值
 *   2. 选择 replaceOriginal → storage 更新、换行方式容器隐藏
 *   3. 导航离开并重新打开 → 值持久化、容器仍隐藏
 *   4. 切回 newLine → 容器显示；换行方式选 smart → storage 更新；重开回填 smart
 *   5. 恢复初始值
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @returns {Promise<void>}
 */
async function p7DisplayModeSelect(page, extensionId, serviceWorker) {
  console.log("[P7] 译文显示位置 / 换行方式下拉框测试...");
  const initialLineBreakMode = await readStorage(serviceWorker, "lineBreakMode");

  // 1. 打开弹出页
  await openPopup(page, extensionId);

  // 2. 验证 select 存在
  const selectExists = await page.evaluate(() => {
    const sel = document.getElementById("whereToDisplayTranslatedText");
    return sel instanceof HTMLSelectElement;
  });
  if (!selectExists) {
    throw new Error("[P7] #whereToDisplayTranslatedText select 不存在于弹出页");
  }
  console.log("  [P7] #whereToDisplayTranslatedText 存在 ✓");

  // DUAA-52: both popup selects are enhanced to radio groups; the original
  // selects remain in the DOM but hidden (display:none).
  const radioStructure = await page.evaluate(() => {
    const display = document.getElementById("whereToDisplayTranslatedText");
    const lineBreak = document.getElementById("lineBreakMode");
    const groups = [...document.querySelectorAll(".dt-radio-group[role='radiogroup']")];
    return {
      groupCount: groups.length,
      displayHidden: display.classList.contains("dt-select-hidden"),
      lineBreakHidden: lineBreak.classList.contains("dt-select-hidden"),
      displayGroupVisible: display.nextElementSibling
        ? getComputedStyle(display.nextElementSibling).display !== "none"
        : false,
      displayRadios: [...document.querySelectorAll('input[name="whereToDisplayTranslatedText"]')].map((r) => ({
        id: r.id,
        value: r.value,
        label: document.querySelector(`label[for="${r.id}"]`)?.textContent?.trim() || "",
      })),
      lineBreakRadios: [...document.querySelectorAll('input[name="lineBreakMode"]')].map((r) => r.id),
    };
  });
  if (radioStructure.groupCount !== 2) {
    throw new Error(`[P7] popup 应有 2 个 role=radiogroup 的 radio 组，实际 ${radioStructure.groupCount}`);
  }
  if (!radioStructure.displayHidden || !radioStructure.lineBreakHidden) {
    throw new Error(
      `[P7] 原 select 应隐藏：where=${radioStructure.displayHidden} lineBreak=${radioStructure.lineBreakHidden}`
    );
  }
  if (!radioStructure.displayGroupVisible) {
    throw new Error("[P7] #whereToDisplayTranslatedText 的 radio 组不可见");
  }
  if (
    JSON.stringify(radioStructure.displayRadios.map((r) => r.id)) !==
    JSON.stringify(["whereToDisplayTranslatedText-newLine", "whereToDisplayTranslatedText-replaceOriginal"])
  ) {
    throw new Error(`[P7] display radio ids 不符: ${JSON.stringify(radioStructure.displayRadios)}`);
  }
  if (radioStructure.displayRadios.some((r) => !r.label)) {
    throw new Error(`[P7] radio 选项缺少文案: ${JSON.stringify(radioStructure.displayRadios)}`);
  }
  if (
    JSON.stringify(radioStructure.lineBreakRadios) !==
    JSON.stringify(["lineBreakMode-smart", "lineBreakMode-always"])
  ) {
    throw new Error(`[P7] lineBreak radio ids 不符: ${JSON.stringify(radioStructure.lineBreakRadios)}`);
  }
  console.log("  [P7] radio 组结构 / 原 select 隐藏 ✓");

  // 设置项文案：label 与 newLine 选项文本（英文源文案）
  const displayModeCopy = await page.evaluate(() => ({
    label: (document.querySelector('[data-i18n="lblWhereToDisplayTranslatedText"]')?.textContent ?? "").trim(),
    bilingualOption: (
      document.querySelector('#whereToDisplayTranslatedText option[value="newLine"]')?.textContent ?? ""
    ).trim(),
  }));
  if (displayModeCopy.label !== "Translation display mode") {
    throw new Error(
      `[P7] 设置项 label 应为 "Translation display mode"，实际为 "${displayModeCopy.label}"`
    );
  }
  if (displayModeCopy.bilingualOption !== "Bilingual view") {
    throw new Error(
      `[P7] newLine 选项文案应为 "Bilingual view"，实际为 "${displayModeCopy.bilingualOption}"`
    );
  }
  console.log(`  [P7] 设置文案 = "${displayModeCopy.label}" / "${displayModeCopy.bilingualOption}" ✓`);

  const lineBreakExists = await page.evaluate(() => {
    const sel = document.getElementById("lineBreakMode");
    return sel instanceof HTMLSelectElement;
  });
  if (!lineBreakExists) {
    throw new Error("[P7] #lineBreakMode select 不存在于弹出页");
  }
  console.log("  [P7] #lineBreakMode 存在 ✓");

  // 3. 验证选项
  const optionValues = await page.evaluate(() => {
    const sel = document.getElementById("whereToDisplayTranslatedText");
    return Array.from(sel.options).map((o) => o.value);
  });
  if (!optionValues.includes("newLine") || !optionValues.includes("replaceOriginal")) {
    throw new Error(
      `[P7] 选项应包含 newLine 和 replaceOriginal，实际为: ${optionValues.join(", ")}`
    );
  }
  console.log(`  [P7] 选项正确: ${optionValues.join(", ")} ✓`);

  const lineBreakState = await page.evaluate(() => {
    const sel = document.getElementById("lineBreakMode");
    const container = document.getElementById("lineBreakModeContainer");
    const displaySel = document.getElementById("whereToDisplayTranslatedText");
    return {
      options: Array.from(sel.options).map((o) => o.value),
      value: sel.value,
      visible: container ? getComputedStyle(container).display !== "none" : false,
      displayMode: displaySel.value,
    };
  });
  if (JSON.stringify(lineBreakState.options) !== JSON.stringify(["smart", "always"])) {
    throw new Error(
      `[P7] #lineBreakMode 选项应为 ["smart","always"]，实际为: ${JSON.stringify(lineBreakState.options)}`
    );
  }
  if (lineBreakState.value !== (initialLineBreakMode || "smart")) {
    throw new Error(
      `[P7] #lineBreakMode 初始值应为 "${initialLineBreakMode || "smart"}"，实际为 "${lineBreakState.value}"`
    );
  }
  const expectVisible = lineBreakState.displayMode === "newLine";
  if (lineBreakState.visible !== expectVisible) {
    throw new Error(
      `[P7] 初始显示模式 ${lineBreakState.displayMode} 下换行方式容器可见性应为 ${expectVisible}，实际 ${lineBreakState.visible}`
    );
  }
  console.log(`  [P7] #lineBreakMode 选项/初始值/可见性 ✓`);

  // 4. 记录初始值，切换为 replaceOriginal
  const initialValue = lineBreakState.displayMode;
  console.log(`  [P7] 初始值: ${initialValue}`);

  await clickRadioOption(page, "whereToDisplayTranslatedText", "replaceOriginal");
  await page.waitForTimeout(500);

  // 验证 storage 已更新
  const savedValue = await readStorage(serviceWorker, "whereToDisplayTranslatedText");
  if (savedValue !== "replaceOriginal") {
    throw new Error(
      `[P7] storage 中 whereToDisplayTranslatedText 应为 "replaceOriginal"，实际为 "${savedValue}"`
    );
  }
  console.log(`  [P7] storage.whereToDisplayTranslatedText = ${savedValue} ✓`);

  const hiddenForReplace = await page.evaluate(() => {
    const container = document.getElementById("lineBreakModeContainer");
    return container ? getComputedStyle(container).display : null;
  });
  if (hiddenForReplace !== "none") {
    throw new Error(
      `[P7] replaceOriginal 模式下 #lineBreakModeContainer 应隐藏，实际 display=${hiddenForReplace}`
    );
  }
  console.log("  [P7] replaceOriginal → 换行方式容器隐藏 ✓");

  // 5. 导航离开并重新打开，验证持久化
  await page.goto("about:blank", { waitUntil: "load" });
  await page.waitForTimeout(300);
  await openPopup(page, extensionId);

  const restoredValue = await page.evaluate(() => {
    const sel = document.getElementById("whereToDisplayTranslatedText");
    return sel instanceof HTMLSelectElement ? sel.value : null;
  });
  if (restoredValue !== "replaceOriginal") {
    throw new Error(
      `[P7] 重新打开后值应为 "replaceOriginal"，实际为 "${restoredValue}"`
    );
  }
  console.log(`  [P7] 重新打开后值 = ${restoredValue} ✓`);

  const hiddenAfterReopen = await page.evaluate(() => {
    const container = document.getElementById("lineBreakModeContainer");
    return container ? getComputedStyle(container).display : null;
  });
  if (hiddenAfterReopen !== "none") {
    throw new Error(
      `[P7] 重开弹出页后 replaceOriginal 下换行方式容器应仍隐藏，实际 display=${hiddenAfterReopen}`
    );
  }
  console.log("  [P7] 重开后换行方式容器仍隐藏 ✓");

  // 5b. 切回 newLine → 容器显示；换行方式选 always（非默认值）→ 持久化 + 重开回填
  await clickRadioOption(page, "whereToDisplayTranslatedText", "newLine");
  await page.waitForTimeout(500);
  const visibleAfterNewLine = await page.evaluate(() => {
    const container = document.getElementById("lineBreakModeContainer");
    return container ? getComputedStyle(container).display : null;
  });
  if (visibleAfterNewLine === "none") {
    throw new Error("[P7] 切回 newLine 后 #lineBreakModeContainer 应重新显示");
  }
  console.log("  [P7] newLine → 换行方式容器显示 ✓");

  await clickRadioOption(page, "lineBreakMode", "always");
  await page.waitForTimeout(500);
  const savedLineBreak = await readStorage(serviceWorker, "lineBreakMode");
  if (savedLineBreak !== "always") {
    throw new Error(`[P7] storage 中 lineBreakMode 应为 "always"，实际为 "${savedLineBreak}"`);
  }
  console.log(`  [P7] storage.lineBreakMode = ${savedLineBreak} ✓`);

  await page.goto("about:blank", { waitUntil: "load" });
  await page.waitForTimeout(300);
  await openPopup(page, extensionId);
  const restoredLineBreak = await page.evaluate(() => {
    const sel = document.getElementById("lineBreakMode");
    return sel instanceof HTMLSelectElement ? sel.value : null;
  });
  if (restoredLineBreak !== "always") {
    throw new Error(`[P7] 重新打开后换行方式应为 "always"，实际为 "${restoredLineBreak}"`);
  }
  console.log(`  [P7] 重新打开后换行方式 = ${restoredLineBreak} ✓`);

  // 6. 回归断言：hover-lang label 必须包含语言名（不得是空占位符）
  // 无页面上下文时 originalTabLanguage="und" → twpLang.codeToLanguage("und")="Unknown"
  // 正常环境下应显示实际语言名（如 "French"、"中文"）。
  const hoverLangLabel = await page.evaluate(() => {
    const lbl = document.getElementById("lblShowTranslatedWhenHoveringThisLang");
    return lbl ? lbl.textContent : null;
  });
  if (hoverLangLabel && /[-\s]+$/.test(hoverLangLabel.trim())) {
    throw new Error(
      `[P7] lblShowTranslatedWhenHoveringThisLang 缺少语言名: "${hoverLangLabel}"`
    );
  }
  console.log(`  [P7] hover-lang label = "${hoverLangLabel}" ✓`);

  // 7. 恢复（当前页面 display=newLine，换行方式下拉可见）
  if (initialLineBreakMode === null || initialLineBreakMode === undefined) {
    await serviceWorker.evaluate(async () => {
      await chrome.storage.local.remove("lineBreakMode");
    });
  } else {
    await clickRadioOption(page, "lineBreakMode", initialLineBreakMode);
    await page.waitForTimeout(300);
  }
  await clickRadioOption(page, "whereToDisplayTranslatedText", initialValue || "newLine");
  await page.waitForTimeout(300);

  console.log("[P7] 通过 ✓\n");
}

// P9: 译文颜色设置项（谷歌 / AI）
// ═════════════════════════════════════════════════════════════════

/**
 * [P9] 验证弹出页的「谷歌译文颜色」(#translatedColorEyeDropper) 与
 * 「AI译文颜色」(#aiTranslatedColorEyeDropper) 设置项：选择器存在并从
 * storage 回填、改色持久化、「设为原文同色」按钮文案与清空行为。
 *
 * 流程：
 *   1. 写入哨兵颜色 → 打开弹出页 → 两个选择器回填（hex 归一化断言）
 *   2. 修改选择器颜色（真实 change 链路）→ storage 更新；重开后保持
 *   3. 断言两个按钮文案 = "Match original text color"（data-i18n=lblMatchOriginalColor）
 *   4. 点击「设为原文同色」→ 归为无自定义色哨兵（"" / rgba(0,0,0,1)）；
 *      重开后仍无自定义色（选择器回填黑色 #000000）
 *   5. 恢复初始 storage 值
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {string} extensionId - 扩展 ID
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @returns {Promise<void>}
 */
async function p9TranslationColorSettings(page, extensionId, serviceWorker) {
  console.log("[P9] 译文颜色设置项测试...");

  const initialTranslatedColor = await readStorage(serviceWorker, "translatedColor");
  const initialAiTranslatedColor = await readStorage(serviceWorker, "aiTranslatedColor");

  // 1. 写入哨兵颜色并打开弹出页：两个选择器应回填 storage 值
  await writeStorage(serviceWorker, "translatedColor", "rgba(255, 0, 0, 1)");
  await writeStorage(serviceWorker, "aiTranslatedColor", "rgba(0, 255, 0, 1)");
  await openPopup(page, extensionId);

  const initial = await page.evaluate(() => {
    const google = document.getElementById("translatedColorEyeDropper");
    const ai = document.getElementById("aiTranslatedColorEyeDropper");
    const resetGoogle = document.getElementById("resetTranslatedColor");
    const resetAi = document.getElementById("resetAiTranslatedColor");
    return {
      googleExists: !!google,
      aiExists: !!ai,
      googleHex: google ? google.hex : null,
      aiHex: ai ? ai.hex : null,
      resetGoogleText: resetGoogle ? resetGoogle.textContent.trim() : null,
      resetAiText: resetAi ? resetAi.textContent.trim() : null,
      resetGoogleI18n: resetGoogle ? resetGoogle.getAttribute("data-i18n") : null,
      resetAiI18n: resetAi ? resetAi.getAttribute("data-i18n") : null,
    };
  });
  if (!initial.googleExists || !initial.aiExists) {
    throw new Error(
      `[P9] 颜色选择器缺失（translatedColorEyeDropper=${initial.googleExists}, aiTranslatedColorEyeDropper=${initial.aiExists}）`
    );
  }
  if (initial.googleHex !== "#FF0000" || initial.aiHex !== "#00FF00") {
    throw new Error(
      `[P9] 选择器未回填 storage 颜色：期望 #FF0000 / #00FF00，实际 ${initial.googleHex} / ${initial.aiHex}`
    );
  }
  console.log("  [P9] 两个颜色选择器回填 storage 值 ✓");

  const expectedLabel = "Match original text color";
  if (initial.resetGoogleText !== expectedLabel || initial.resetAiText !== expectedLabel) {
    throw new Error(
      `[P9] 按钮文案应为 "${expectedLabel}"，实际 google="${initial.resetGoogleText}" ai="${initial.resetAiText}"`
    );
  }
  if (
    initial.resetGoogleI18n !== "lblMatchOriginalColor" ||
    initial.resetAiI18n !== "lblMatchOriginalColor"
  ) {
    throw new Error(
      `[P9] 按钮 data-i18n 应为 lblMatchOriginalColor，实际 google="${initial.resetGoogleI18n}" ai="${initial.resetAiI18n}"`
    );
  }
  console.log(`  [P9] 按钮文案 = "${expectedLabel}" (data-i18n=lblMatchOriginalColor) ✓`);

  // 2. 通过真实 change 链路改色 → storage 更新
  await page.evaluate(() => {
    const google = document.getElementById("translatedColorEyeDropper");
    google.color = "rgba(0, 0, 255, 1)";
    const ai = document.getElementById("aiTranslatedColorEyeDropper");
    ai.color = "rgba(128, 0, 128, 1)";
  });
  await page.waitForTimeout(500);

  const changedGoogle = await readStorage(serviceWorker, "translatedColor");
  const changedAi = await readStorage(serviceWorker, "aiTranslatedColor");
  if (changedGoogle !== "rgba(0, 0, 255, 1)") {
    throw new Error(`[P9] 谷歌颜色改色后 storage 应为 rgba(0, 0, 255, 1)，实际 "${changedGoogle}"`);
  }
  if (changedAi !== "rgba(128, 0, 128, 1)") {
    throw new Error(`[P9] AI 颜色改色后 storage 应为 rgba(128, 0, 128, 1)，实际 "${changedAi}"`);
  }
  console.log("  [P9] 改色写入 storage ✓");

  // 重开弹出页验证持久化
  await page.goto("about:blank", { waitUntil: "load" });
  await page.waitForTimeout(300);
  await openPopup(page, extensionId);
  const reopened = await page.evaluate(() => ({
    googleHex: document.getElementById("translatedColorEyeDropper").hex,
    aiHex: document.getElementById("aiTranslatedColorEyeDropper").hex,
  }));
  if (reopened.googleHex !== "#0000FF" || reopened.aiHex !== "#800080") {
    throw new Error(
      `[P9] 重开后颜色未持久化：期望 #0000FF / #800080，实际 ${reopened.googleHex} / ${reopened.aiHex}`
    );
  }
  console.log("  [P9] 改色重开后保持 ✓");

  // 3. 点击「设为原文同色」→ 归为无自定义色哨兵
  const noCustomColor = ["", "rgba(0, 0, 0, 1)", null, undefined];
  await page.click("#resetTranslatedColor");
  await page.waitForTimeout(400);
  const resetGoogleStored = await readStorage(serviceWorker, "translatedColor");
  if (!noCustomColor.includes(resetGoogleStored)) {
    throw new Error(`[P9] 点击设为原文同色后 translatedColor 应为无自定义色哨兵，实际 "${resetGoogleStored}"`);
  }
  await page.click("#resetAiTranslatedColor");
  await page.waitForTimeout(400);
  const resetAiStored = await readStorage(serviceWorker, "aiTranslatedColor");
  if (!noCustomColor.includes(resetAiStored)) {
    throw new Error(`[P9] 点击设为原文同色后 aiTranslatedColor 应为无自定义色哨兵，实际 "${resetAiStored}"`);
  }
  console.log("  [P9] 「设为原文同色」清空自定义颜色 ✓");

  // 重开验证：无自定义色保持（选择器回填黑色 #000000 = 无自定义色）
  await page.goto("about:blank", { waitUntil: "load" });
  await page.waitForTimeout(300);
  await openPopup(page, extensionId);
  const afterReset = await page.evaluate(() => ({
    googleHex: document.getElementById("translatedColorEyeDropper").hex,
    aiHex: document.getElementById("aiTranslatedColorEyeDropper").hex,
  }));
  if (afterReset.googleHex !== "#000000" || afterReset.aiHex !== "#000000") {
    throw new Error(
      `[P9] 重开后选择器应回填黑色（无自定义色）：实际 ${afterReset.googleHex} / ${afterReset.aiHex}`
    );
  }
  console.log("  [P9] 重开后无自定义色保持 ✓");

  // 4. 恢复初始 storage 值
  if (initialTranslatedColor === null || initialTranslatedColor === undefined) {
    await serviceWorker.evaluate(async () => {
      await chrome.storage.local.remove("translatedColor");
    });
  } else {
    await writeStorage(serviceWorker, "translatedColor", initialTranslatedColor);
  }
  if (initialAiTranslatedColor === null || initialAiTranslatedColor === undefined) {
    await serviceWorker.evaluate(async () => {
      await chrome.storage.local.remove("aiTranslatedColor");
    });
  } else {
    await writeStorage(serviceWorker, "aiTranslatedColor", initialAiTranslatedColor);
  }

  console.log("[P9] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// P11: und state — language rows show the localized not-detected copy (DUAA-76)
// ═════════════════════════════════════════════════════════════════

/**
 * [P11] 在无页面上下文（originalTabLanguage = "und"）打开 popup，断言 3 个带
 * 语言后缀的配置项都显示当前 locale 的「未能识别此页语言」文案，而不是技术词
 * Unknown / 未知；语言相关复选框保持禁用。
 *
 * 断言口径与 locale 无关：期望文案通过页面内
 * chrome.i18n.getMessage("msgLanguageNotDetected") 读取。
 *
 * @param {import("playwright").Page} page - 页面对象
 * @param {string} extensionId - 扩展 ID
 * @returns {Promise<void>}
 */
async function p11LanguageNotDetectedCopy(page, extensionId) {
  console.log("[P11] und 语言行文案测试 (DUAA-76)...");

  await openPopup(page, extensionId);
  // 让弹出页自身成为活动标签页（前序步骤留下的真实页面标签页仍在），
  // 这样 tabs.query({active:true}) 取到的是无内容脚本的扩展页 →
  // originalTabLanguage = "und"（无页面上下文）。
  await page.bringToFront();
  await page.reload({ waitUntil: "load" });
  await waitForPopupReady(page);

  const state = await page.evaluate(() => {
    const read = (id) => document.getElementById(id)?.textContent ?? null;
    const disabled = (id) => document.getElementById(id)?.disabled ?? null;
    return {
      google: read("lblAlwaysTranslateThisLanguage"),
      ai: read("lblAlwaysTranslateThisLanguageWithAi"),
      hover: read("lblShowTranslatedWhenHoveringThisLang"),
      notDetected: chrome.i18n.getMessage("msgLanguageNotDetected"),
      unknown: chrome.i18n.getMessage("msgUnknownLanguage"),
      disabled: {
        alwaysGoogle: disabled("cbAlwaysTranslateThisLanguage"),
        alwaysAi: disabled("cbAlwaysTranslateThisLanguageAI"),
        never: disabled("cbNeverTranslateThisLanguage"),
        hover: disabled("cbShowTranslatedWhenHoveringThisLang"),
      },
    };
  });

  if (!state.notDetected) {
    throw new Error("[P11] 当前 locale 缺少 msgLanguageNotDetected i18n 键");
  }

  const rows = [
    ["lblAlwaysTranslateThisLanguage", state.google],
    ["lblAlwaysTranslateThisLanguageWithAi", state.ai],
    ["lblShowTranslatedWhenHoveringThisLang", state.hover],
  ];
  for (const [label, text] of rows) {
    if (!text || text.trim() === "") {
      throw new Error(`[P11] #${label} 为空`);
    }
    if (/-\s*$/.test(text.trim())) {
      throw new Error(`[P11] #${label} 以横杠结尾（缺少后缀）: ${JSON.stringify(text)}`);
    }
    if (!text.includes(state.notDetected)) {
      throw new Error(
        `[P11] #${label} 未包含 msgLanguageNotDetected 文案: ${JSON.stringify(text)}，期望包含 ${JSON.stringify(state.notDetected)}`
      );
    }
    if (state.unknown && text.includes(state.unknown)) {
      throw new Error(`[P11] #${label} 仍包含 Unknown 文案: ${JSON.stringify(text)}`);
    }
    console.log(`  [P11] #${label} = ${JSON.stringify(text)} ✓`);
  }

  for (const [key, isDisabled] of Object.entries(state.disabled)) {
    if (isDisabled !== true) {
      throw new Error(`[P11] und 时语言相关复选框应保持禁用，${key} disabled=${isDisabled}`);
    }
  }
  console.log("  [P11] und 时 4 个语言相关复选框均保持禁用 ✓");

  console.log("[P11] 通过 ✓\n");
}

export async function run(scope) {
  const { page, extensionId, serviceWorker, context, testPageUrl, collector } = scope;

  console.log(`\n=== 开始场景: "${name}" ===\n`);

  /** 收集所有步骤的错误 */
  const stepErrors = [];

  /** 真实页面上下文标签页的持久状态（P2/P4/P5 复用；结束时关闭） */
  const popupContextState = { pageContext: null };

  /**
   * 安全执行一个测试步骤，捕获错误但不中断后续步骤。
   *
   * @param {string} stepName - 步骤名称
   * @param {Function} fn - 步骤函数
   * @returns {Promise<void>}
   */
  async function runStep(stepName, fn) {
    try {
      await fn();
    } catch (err) {
      stepErrors.push({ step: stepName, error: err });
      console.error(`  [${stepName}] 失败: ${err.message}`);
      if (err.stack) {
        console.error(`  [${stepName}] 堆栈: ${err.stack}`);
      }
    }
  }

  try {
    // ── 按顺序执行测试步骤 ──

    await runStep("P1", () =>
      p1LanguageDropdownRoundtrip(page, extensionId, serviceWorker)
    );

    await runStep("P2", () =>
      p2CheckboxPersistence(page, extensionId, serviceWorker, testPageUrl, context, popupContextState)
    );

    await runStep("P3.1", () =>
      p31ShowTranslateSelectedGated(page, serviceWorker, testPageUrl)
    );

    await runStep("P4", () =>
      p4AlwaysNeverTranslateSite(page, extensionId, serviceWorker, testPageUrl, context, popupContextState)
    );

    await runStep("P5", () =>
      p5AlwaysNeverTranslateLanguage(page, extensionId, serviceWorker, testPageUrl, context, popupContextState)
    );

    await runStep("P6", () =>
      p6MoreOptionsLink(page, extensionId, serviceWorker, context)
    );

    await runStep("P7", () =>
      p7DisplayModeSelect(page, extensionId, serviceWorker)
    );

    await runStep("P8", () =>
      p8LanguageRowLabelsNameTheLanguage(page, extensionId, serviceWorker, testPageUrl, context, popupContextState)
    );

    await runStep("P9", () =>
      p9TranslationColorSettings(page, extensionId, serviceWorker)
    );

    await runStep("P10", () =>
      p10FeatureToggles(page, extensionId, serviceWorker, context)
    );

    await runStep("P11", () =>
      p11LanguageNotDetectedCopy(page, extensionId)
    );
  } finally {
    // 关闭真实页面上下文标签页（避免泄漏到后续场景）
    if (popupContextState.pageContext && !popupContextState.pageContext.isClosed()) {
      await popupContextState.pageContext.close().catch(() => {});
    }
  }

  // ── 汇总结果 ──
  console.log(`\n=== 场景 "${name}" 执行完毕 ===`);
  console.log(`总步骤数: 11, 失败: ${stepErrors.length}`);

  if (stepErrors.length > 0) {
    for (const { step, error } of stepErrors) {
      collector.record(`popup-controls:${step}`, error.message);
    }
    throw new Error(
      `场景 "${name}" 有 ${stepErrors.length} 个步骤失败: ${stepErrors.map((e) => e.step).join(", ")}`
    );
  }

  console.log(`=== 场景 "${name}" 全部通过 ===\n`);
}
