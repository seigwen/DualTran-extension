/**
 * DualTran E2E i18n 国际化测试场景
 *
 * 验证选项页在不同 locale 下的 i18n 行为：
 *   I1: 中文 locale → 验证中文文本渲染
 *   I2: 英文 locale → 验证英文文本渲染
 *   I3: 不存在的 locale → 验证 fallback 到英文
 *   I4: 德语 locale → 第三语言真翻译抽查（DOM == _locales/de 值 且 值 ≠ en；plan 65）
 *
 * 技术方案：
 *   Chrome 的 UI 语言由 --lang 启动参数控制，
 *   chrome.i18n.getMessage() 根据该值选择 _locales/{lang}/messages.json。
 *   使用 runWithIsolatedExtensionContext 的 locale 选项实现。
 *
 * @module i18n-behavior
 */

// ─── 模块元数据 ─────────────────────────────────────────────────

/** 测试场景名称 */
export const name = "i18n-behavior";

/** 此场景不需要 Mock LLM 服务器 */
export const needsMock = false;

/** 不纳入 smoke 子集（需要特定 Chrome 启动参数） */
export const smoke = false;

// ─── 从 setup.mjs 导入共享工具函数 ─────────────────────────────

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  runWithIsolatedExtensionContext,
} from "./setup.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * de/en locale files — I4 (plan 65) asserts the RUNTIME DOM equals the
 * German values and that those values are not English (a real translation).
 */
const DE_MESSAGES = JSON.parse(
  readFileSync(resolve(__dirname, "../../src/_locales/de/messages.json"), "utf8")
);
const EN_MESSAGES = JSON.parse(
  readFileSync(resolve(__dirname, "../../src/_locales/en/messages.json"), "utf8")
);
const ZH_CN_MESSAGES = JSON.parse(
  readFileSync(resolve(__dirname, "../../src/_locales/zh_CN/messages.json"), "utf8")
);

// ─── 期望值常量 ──────────────────────────────────────────────────

/**
 * 各 locale 下期望的 i18n 文本。
 * 这些值直接来自 _locales/{lang}/messages.json。
 */
const EXPECTED_TEXTS = {
  "zh-CN": {
    lblSettings: "设置",
    lblAiProvider: "AI 提供商",
    displayModeLabel: "译文显示方式",
    bilingualOption: "双语对照",
    colorResetLabel: "设为原文同色",
    aiThresholdLabel: "仅对单词数超过此值的文本应用 AI 翻译",
  },
  "en": {
    lblSettings: "Settings",
    lblAiProvider: "AI provider",
    displayModeLabel: "Translation display mode",
    bilingualOption: "Bilingual view",
    colorResetLabel: "Match original text color",
    aiThresholdLabel: "Only apply AI translation to text with more words than this",
  },
};

/**
 * AI 面板的动态文案期望值（#155）——直接来自各 locale 的 messages.json：
 * provider 面板四个 label（`$PROVIDER_NAME$` 占位符替换后）、API-key 帮助链接、
 * 两个「+」按钮的 tooltip。en 断言兼防 $PROVIDER_NAME$ 字面泄漏。
 */
const EXPECTED_AI_PANEL = {
  "zh-CN": {
    apiKeyLabel: "OpenAI API 密钥",
    apiKeyLink: "如何获取 OpenAI API 密钥？",
    modelLabel: "OpenAI 模型",
    reasoningLabel: "OpenAI 推理深度",
    addProviderTitle: "添加列表中不存在的自定义提供商",
    addModelTitle: "添加自定义模型",
  },
  "en": {
    apiKeyLabel: "OpenAI API Key",
    apiKeyLink: "How to get OpenAI API Key?",
    modelLabel: "OpenAI Model",
    reasoningLabel: "OpenAI Reasoning Depth",
    addProviderTitle: "Add a custom provider not in the list",
    addModelTitle: "Add a custom model",
  },
};

/** 读取「译文显示方式」设置项的 label 与 newLine 选项文案（i18n 渲染后的真实文本）。 */
async function readDisplayModeCopy(page) {
  return page.evaluate(() => ({
    label: (document.querySelector('[data-i18n="lblWhereToDisplayTranslatedText"]')?.textContent ?? "").trim(),
    bilingualOption: (document.querySelector('#whereToDisplayTranslatedText option[value="newLine"]')?.textContent ?? "").trim(),
  }));
}

/** 读取「谷歌译文颜色」/「AI译文颜色」的「设为原文同色」按钮文案。 */
async function readColorResetCopy(page) {
  return page.evaluate(() => ({
    google: (document.getElementById("resetTranslatedColor")?.textContent ?? "").trim(),
    ai: (document.getElementById("resetAiTranslatedColor")?.textContent ?? "").trim(),
  }));
}

/** 读取 AI 阈值设置项（lblAiImproveForLongerThan）的 label 文案。 */
async function readAiThresholdCopy(page) {
  return page.evaluate(() => ({
    label: (document.querySelector('[data-i18n="lblAiImproveForLongerThan"]')?.textContent ?? "").trim(),
  }));
}

/** 断言 AI 阈值 label 文案（用户指定中文 + 英文源文案）。 */
function assertAiThresholdCopy(actual, expected, stepPrefix) {
  if (actual.label !== expected.aiThresholdLabel) {
    throw new Error(
      `${stepPrefix} lblAiImproveForLongerThan 应为 "${expected.aiThresholdLabel}"，实际为 "${actual.label}"`
    );
  }
  console.log(`  ${stepPrefix} AI 阈值文案 = "${actual.label}" ✓`);
}

/** 断言「设为原文同色」按钮文案（用户指定中文 + 英文源文案）。 */
function assertColorResetCopy(actual, expected, stepPrefix) {
  if (actual.google !== expected.colorResetLabel || actual.ai !== expected.colorResetLabel) {
    throw new Error(
      `${stepPrefix} 「设为原文同色」按钮应为 "${expected.colorResetLabel}"，实际 google="${actual.google}" ai="${actual.ai}"`
    );
  }
  console.log(`  ${stepPrefix} 颜色按钮文案 = "${actual.google}" / "${actual.ai}" ✓`);
}

/** 断言「译文显示方式」/「双语对照」文案（用户指定中文 + 英文源文案）。 */
function assertDisplayModeCopy(actual, expected, stepPrefix) {
  if (actual.label !== expected.displayModeLabel) {
    throw new Error(
      `${stepPrefix} lblWhereToDisplayTranslatedText 应为 "${expected.displayModeLabel}"，实际为 "${actual.label}"`
    );
  }
  if (actual.bilingualOption !== expected.bilingualOption) {
    throw new Error(
      `${stepPrefix} displayTranslatedTextInNewLine 应为 "${expected.bilingualOption}"，实际为 "${actual.bilingualOption}"`
    );
  }
  console.log(`  ${stepPrefix} 设置文案 = "${actual.label}" / "${actual.bilingualOption}" ✓`);
}

/**
 * 读取 video subtitle P2 supported-sites table + site overrides copy
 * (dynamic rows rendered by options.js through chrome.i18n.getMessage).
 */
async function readP2SiteCopy(page) {
  return page.evaluate(() => ({
    overrideHeading: document.querySelector('[data-i18n="videoSubtitleGroupSiteOverrides"]')?.textContent ?? null,
    tableHeader: document.querySelector("#videoSubtitleSupportedSitesTable thead th")?.textContent ?? null,
    firstRowCells: Array.from(document.querySelectorAll("#videoSubtitleSupportedSitesBody tr:first-child td")).map(
      (cell) => cell.textContent
    ),
    firstOverrideLabel: document.querySelector("#videoSubtitleSiteOverridesList label span")?.textContent ?? null,
  }));
}

function assertP2SiteCopy(actual, messages, stepPrefix) {
  const expect = (label, value, expected) => {
    if (value !== expected) {
      throw new Error(`${stepPrefix} ${label} 应为 "${expected}"，实际为 "${value}"`);
    }
    console.log(`  ${stepPrefix} ${label} = "${value}" ✓`);
  };
  expect("videoSubtitleGroupSiteOverrides", actual.overrideHeading, messages.videoSubtitleGroupSiteOverrides.message);
  expect("videoSubtitleSiteColumnSite", actual.tableHeader, messages.videoSubtitleSiteColumnSite.message);
  expect("supported site region", actual.firstRowCells[2], messages.videoSubtitleRegionGlobal.message);
  expect("site override label", actual.firstOverrideLabel, messages.videoSubtitleSiteNetflix.message);
}

/**
 * 等待 AI 面板的动态 label 离开静态初始值（provider 面板就绪）。
 * 初始静态文案为 "Model"；_updatePanelLabels 运行后被替换为
 * "{Provider} Model"（如 "OpenAI 模型"）——以此作为就绪信号。
 */
async function seedOpenAiProvider(page) {
  // SPEC 2.1: a fresh install has provider "". These i18n assertions are about
  // the dynamic provider labels, so seed OpenAI and reload before reading them.
  await page.evaluate(async () => {
    if (globalThis.chrome && chrome.storage && chrome.storage.local) {
      await chrome.storage.local.set({ aiProvider: "openai", registryMigrated: true });
    }
  });
  await page.reload({ waitUntil: "load" });
}

async function waitForAiPanelReady(page) {
  await page.waitForFunction(() => {
    const el = document.getElementById("genericModelLabel");
    return !!el && !!el.textContent && el.textContent !== "Model";
  }, null, { timeout: 15000 });
}

/** 读取 AI 面板的 i18n 可见面（四个 label + 帮助链接 + 两个 tooltip）。 */
async function readAiPanelTexts(page) {
  return page.evaluate(() => ({
    apiKeyLabel: document.getElementById("genericApiKeyLabel")?.textContent ?? null,
    apiKeyLink: document.getElementById("genericApiKeyLink")?.textContent ?? null,
    modelLabel: document.getElementById("genericModelLabel")?.textContent ?? null,
    reasoningLabel: document.getElementById("genericReasoningDepthLabel")?.textContent ?? null,
    addProviderTitle: document.getElementById("btnAddCustomProvider")?.title ?? null,
    addModelTitle: document.getElementById("btnAddCustomModel")?.title ?? null,
  }));
}

/**
 * 断言 AI 面板动态文案与期望集合完全一致（逐字段报错）。
 * @param {Object} actual
 * @param {Object} expected
 * @param {string} stepPrefix - 报错前缀（如 "[I1]"）
 */
function assertAiPanelTexts(actual, expected, stepPrefix) {
  for (const [field, expectedValue] of Object.entries(expected)) {
    const actualValue = actual[field];
    if (actualValue !== expectedValue) {
      throw new Error(
        `${stepPrefix} AI 面板 ${field} 应为 "${expectedValue}"，实际为 "${actualValue}"`
      );
    }
    console.log(`  ${stepPrefix} AI 面板 ${field} = "${actualValue}" ✓`);
  }
}

// ═════════════════════════════════════════════════════════════════
// I1: 中文 locale → 验证中文文本渲染
// ═════════════════════════════════════════════════════════════════

/**
 * [I1] 使用 --lang=zh-CN 启动隔离浏览器上下文，验证选项页渲染中文 i18n 文本。
 *
 * chrome.i18n.translateDocument() 在页面加载时遍历 [data-i18n] 元素，
 * 用 chrome.i18n.getMessage(key) 替换 textContent。
 *
 * @param {Object} scope - 完整的测试 scope 对象（用于错误收集器）
 * @returns {Promise<void>}
 * @throws {Error} 中文文本未正确渲染时抛出
 */
async function i1ChineseLocale(scope) {
  console.log("[I1] 中文 locale i18n 验证...");

  await runWithIsolatedExtensionContext(async ({ page, extensionId }) => {
    // 导航到选项页 AI 区块（#155：AI 面板动态文案必须在真实 locale 下正确渲染）
    await page.goto(`chrome-extension://${extensionId}/options/options.html#ai`, { waitUntil: "load" });

    // 等待 i18n.translateDocument() 执行完成
    // translateDocument 在 i18n.js 加载时自动执行（typeof chrome.tabs !== "undefined" 时）
    await page.waitForTimeout(2000);

    // 读取 [data-i18n="lblSettings"] 的 textContent
    const settingsText = await page.evaluate(() => {
      const el = document.querySelector('[data-i18n="lblSettings"]');
      return el ? el.textContent : null;
    });

    // 读取 [data-i18n="lblAiProvider"] 的 textContent
    const aiProviderText = await page.evaluate(() => {
      const el = document.querySelector('[data-i18n="lblAiProvider"]');
      return el ? el.textContent : null;
    });

    console.log(`  [I1] lblSettings = "${settingsText}" (期望: "${EXPECTED_TEXTS["zh-CN"].lblSettings}")`);
    console.log(`  [I1] lblAiProvider = "${aiProviderText}" (期望: "${EXPECTED_TEXTS["zh-CN"].lblAiProvider}")`);

    // 验证中文文本
    if (settingsText !== EXPECTED_TEXTS["zh-CN"].lblSettings) {
      throw new Error(
        `[I1] lblSettings 应为 "${EXPECTED_TEXTS["zh-CN"].lblSettings}"，实际为 "${settingsText}"`
      );
    }
    console.log(`  [I1] lblSettings 中文正确 ✓`);

    if (aiProviderText !== EXPECTED_TEXTS["zh-CN"].lblAiProvider) {
      throw new Error(
        `[I1] lblAiProvider 应为 "${EXPECTED_TEXTS["zh-CN"].lblAiProvider}"，实际为 "${aiProviderText}"`
      );
    }
    console.log(`  [I1] lblAiProvider 中文正确 ✓`);

    // 设置项文案：译文显示方式 / 双语对照（用户指定中文）
    assertDisplayModeCopy(await readDisplayModeCopy(page), EXPECTED_TEXTS["zh-CN"], "[I1]");
    assertColorResetCopy(await readColorResetCopy(page), EXPECTED_TEXTS["zh-CN"], "[I1]");
    assertAiThresholdCopy(await readAiThresholdCopy(page), EXPECTED_TEXTS["zh-CN"], "[I1]");
    // P2: supported-sites table + site auto-enable overrides copy
    assertP2SiteCopy(await readP2SiteCopy(page), ZH_CN_MESSAGES, "[I1]");

    // #155：AI 面板动态文案（$PROVIDER_NAME$ 替换后的 label / 帮助链接 / tooltip）
    await seedOpenAiProvider(page);
    await waitForAiPanelReady(page);
    const aiPanelTexts = await readAiPanelTexts(page);
    assertAiPanelTexts(aiPanelTexts, EXPECTED_AI_PANEL["zh-CN"], "[I1]");
  }, scope.collector, { locale: "zh-CN" });

  console.log("[I1] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// I2: 英文 locale → 验证英文文本渲染
// ═════════════════════════════════════════════════════════════════

/**
 * [I2] 使用 --lang=en 启动隔离浏览器上下文，验证选项页渲染英文 i18n 文本。
 *
 * @param {Object} scope - 完整的测试 scope 对象
 * @returns {Promise<void>}
 * @throws {Error} 英文文本未正确渲染时抛出
 */
async function i2EnglishLocale(scope) {
  console.log("[I2] 英文 locale i18n 验证...");

  await runWithIsolatedExtensionContext(async ({ page, extensionId }) => {
    // 导航到选项页 AI 区块
    await page.goto(`chrome-extension://${extensionId}/options/options.html#ai`, { waitUntil: "load" });

    // 等待 i18n 初始化
    await page.waitForTimeout(2000);

    // 读取 i18n 文本
    const settingsText = await page.evaluate(() => {
      const el = document.querySelector('[data-i18n="lblSettings"]');
      return el ? el.textContent : null;
    });

    const aiProviderText = await page.evaluate(() => {
      const el = document.querySelector('[data-i18n="lblAiProvider"]');
      return el ? el.textContent : null;
    });

    console.log(`  [I2] lblSettings = "${settingsText}" (期望: "${EXPECTED_TEXTS.en.lblSettings}")`);
    console.log(`  [I2] lblAiProvider = "${aiProviderText}" (期望: "${EXPECTED_TEXTS.en.lblAiProvider}")`);

    // 验证英文文本
    if (settingsText !== EXPECTED_TEXTS.en.lblSettings) {
      throw new Error(
        `[I2] lblSettings 应为 "${EXPECTED_TEXTS.en.lblSettings}"，实际为 "${settingsText}"`
      );
    }
    console.log(`  [I2] lblSettings 英文正确 ✓`);

    if (aiProviderText !== EXPECTED_TEXTS.en.lblAiProvider) {
      throw new Error(
        `[I2] lblAiProvider 应为 "${EXPECTED_TEXTS.en.lblAiProvider}"，实际为 "${aiProviderText}"`
      );
    }
    console.log(`  [I2] lblAiProvider 英文正确 ✓`);

    // 设置项文案（英文源）：Translation display mode / Bilingual view
    assertDisplayModeCopy(await readDisplayModeCopy(page), EXPECTED_TEXTS.en, "[I2]");
    assertColorResetCopy(await readColorResetCopy(page), EXPECTED_TEXTS.en, "[I2]");
    assertAiThresholdCopy(await readAiThresholdCopy(page), EXPECTED_TEXTS.en, "[I2]");
    // P2: supported-sites table + site auto-enable overrides copy
    assertP2SiteCopy(await readP2SiteCopy(page), EN_MESSAGES, "[I2]");

    // #155：en 断言兼防 $PROVIDER_NAME$ 字面泄漏（相等断言天然覆盖）
    await seedOpenAiProvider(page);
    await waitForAiPanelReady(page);
    const aiPanelTexts = await readAiPanelTexts(page);
    assertAiPanelTexts(aiPanelTexts, EXPECTED_AI_PANEL.en, "[I2]");
  }, scope.collector, { locale: "en" });

  console.log("[I2] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// I3: 不存在的 locale → fallback 到英文
// ═════════════════════════════════════════════════════════════════

/**
 * [I3] 使用不存在的 locale（xx-XX）启动浏览器，验证 Chrome 回退到英文。
 *
 * Chrome 的 i18n fallback 行为：
 *   1. 查找 _locales/xx-XX/ → 不存在
 *   2. 查找 _locales/xx/ → 不存在
 *   3. 回退到 _locales/en/（manifest.json 中的默认 locale）
 *
 * @param {Object} scope - 完整的测试 scope 对象
 * @returns {Promise<void>}
 * @throws {Error} fallback 文本不正确时抛出
 */
async function i3FallbackLocale(scope) {
  console.log("[I3] 不存在的 locale → fallback 验证...");

  await runWithIsolatedExtensionContext(async ({ page, extensionId }) => {
    // 导航到选项页
    await page.goto(`chrome-extension://${extensionId}/options/options.html#translations`, { waitUntil: "load" });

    // 等待 i18n 初始化
    await page.waitForTimeout(2000);

    // 读取 i18n 文本
    const settingsText = await page.evaluate(() => {
      const el = document.querySelector('[data-i18n="lblSettings"]');
      return el ? el.textContent : null;
    });

    const aiProviderText = await page.evaluate(() => {
      const el = document.querySelector('[data-i18n="lblAiProvider"]');
      return el ? el.textContent : null;
    });

    console.log(`  [I3] lblSettings = "${settingsText}" (期望 fallback: "${EXPECTED_TEXTS.en.lblSettings}")`);
    console.log(`  [I3] lblAiProvider = "${aiProviderText}" (期望 fallback: "${EXPECTED_TEXTS.en.lblAiProvider}")`);

    // 验证回退到英文
    if (settingsText !== EXPECTED_TEXTS.en.lblSettings) {
      throw new Error(
        `[I3] lblSettings 应 fallback 为 "${EXPECTED_TEXTS.en.lblSettings}"，实际为 "${settingsText}"`
      );
    }
    console.log(`  [I3] lblSettings fallback 到英文正确 ✓`);

    if (aiProviderText !== EXPECTED_TEXTS.en.lblAiProvider) {
      throw new Error(
        `[I3] lblAiProvider 应 fallback 为 "${EXPECTED_TEXTS.en.lblAiProvider}"，实际为 "${aiProviderText}"`
      );
    }
    console.log(`  [I3] lblAiProvider fallback 到英文正确 ✓`);

    // #155：不存在的 locale 下 AI 面板动态文案同样回退到英文
    await seedOpenAiProvider(page);
    await waitForAiPanelReady(page);
    const aiPanelTexts = await readAiPanelTexts(page);
    assertAiPanelTexts(aiPanelTexts, EXPECTED_AI_PANEL.en, "[I3]");
  }, scope.collector, { locale: "xx-XX" });

  console.log("[I3] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// I4: 德语 locale → 真翻译抽查（plan 65）
// ═════════════════════════════════════════════════════════════════

/**
 * [I4] 使用 --lang=de 启动隔离浏览器上下文，断言运行时 DOM 等于
 * `src/_locales/de/messages.json` 的真实译文，且该译文不等于英文原文。
 * 这是「38 语言真翻译」保证（plan 65）在运行时层的抽查面：静态门禁保证
 * 值是真翻译，本格保证这些值真的进了构建、被 runtime 选中并渲染。
 *
 * @param {Object} scope - 完整的测试 scope 对象
 * @returns {Promise<void>}
 * @throws {Error} 德语真翻译前提被破坏（值 == en）或渲染不一致时抛出
 */
async function i4RealTranslationLocale(scope) {
  console.log("[I4] 德语 locale 真翻译抽查...");

  const deSettings = DE_MESSAGES.lblSettings.message;
  const deAiProvider = DE_MESSAGES.lblAiProvider.message;

  // 前提：德语值必须是真翻译（≠ en）——否则本格自身失去意义。
  if (deSettings === EN_MESSAGES.lblSettings.message) {
    throw new Error(`[I4] 真翻译前提被破坏: de lblSettings == en ("${deSettings}")`);
  }
  if (deAiProvider === EN_MESSAGES.lblAiProvider.message) {
    throw new Error(`[I4] 真翻译前提被破坏: de lblAiProvider == en ("${deAiProvider}")`);
  }

  await runWithIsolatedExtensionContext(async ({ page, extensionId }) => {
    await page.goto(`chrome-extension://${extensionId}/options/options.html#ai`, { waitUntil: "load" });
    await page.waitForTimeout(2000);

    const settingsText = await page.evaluate(() => {
      const el = document.querySelector('[data-i18n="lblSettings"]');
      return el ? el.textContent : null;
    });
    const aiProviderText = await page.evaluate(() => {
      const el = document.querySelector('[data-i18n="lblAiProvider"]');
      return el ? el.textContent : null;
    });

    console.log(`  [I4] lblSettings = "${settingsText}" (期望: "${deSettings}")`);
    console.log(`  [I4] lblAiProvider = "${aiProviderText}" (期望: "${deAiProvider}")`);

    if (settingsText !== deSettings) {
      throw new Error(`[I4] lblSettings 应为 "${deSettings}"，实际为 "${settingsText}"`);
    }
    console.log(`  [I4] lblSettings 德语正确 ✓`);

    if (aiProviderText !== deAiProvider) {
      throw new Error(`[I4] lblAiProvider 应为 "${deAiProvider}"，实际为 "${aiProviderText}"`);
    }
    console.log(`  [I4] lblAiProvider 德语正确 ✓`);

    // AI 面板动态文案（$PROVIDER_NAME$ 替换后的两个 label）同样必须为德语真翻译。
    await seedOpenAiProvider(page);
    await waitForAiPanelReady(page);
    const aiPanelTexts = await readAiPanelTexts(page);
    const providerName = "OpenAI";
    assertAiPanelTexts(
      aiPanelTexts,
      {
        apiKeyLabel: DE_MESSAGES.lblProviderApiKey.message.replace("$PROVIDER_NAME$", providerName),
        modelLabel: DE_MESSAGES.lblProviderModel.message.replace("$PROVIDER_NAME$", providerName),
      },
      "[I4]"
    );
  }, scope.collector, { locale: "de" });

  console.log("[I4] 通过 ✓\n");
}


// ═════════════════════════════════════════════════════════════════
// I5: 多语言抽样 + RTL —— 全部期望值来自 _locales/<code>
// ═════════════════════════════════════════════════════════════════

/** 抽样语言：拉丁/中日/西里尔/阿拉伯/繁体/葡语，覆盖脚本与 RTL。 */
const I5_LOCALES = ["ja", "ru", "tr", "ar", "zh_TW", "pt_BR"];

/**
 * [I5] 用真实 locale 启动扩展，断言选项页文案等于该 locale 的 messages.json，
 * 除 RTL 语言外不得出现 dir=rtl，且不得渲染原始 key。
 *
 * 期望值全部读目录文件——机翻更新后测试不需要跟着改。
 */
async function i5LocaleSweep(scope) {
  console.log("[I5] 多语言抽样 + RTL 验证...");

  for (const code of I5_LOCALES) {
    const chromeLocale = code.replace("_", "-");
    const catalogue = JSON.parse(
      readFileSync(resolve(__dirname, `../../src/_locales/${code}/messages.json`), "utf8")
    );
    const expectedSettings = catalogue.lblSettings.message;
    const expectedProvider = catalogue.lblAiProvider.message;

    await runWithIsolatedExtensionContext(async ({ page, extensionId }) => {
      await page.goto(`chrome-extension://${extensionId}/options/options.html#ai`, { waitUntil: "load" });
      await page.waitForTimeout(1500);

      const state = await page.evaluate(() => {
        const read = (key) => {
          const node = document.querySelector(`[data-i18n="${key}"]`);
          return node ? node.textContent : null;
        };
        const leaks = Array.from(document.querySelectorAll("[data-i18n]"))
          .filter((node) => {
            const key = node.getAttribute("data-i18n");
            const text = (node.textContent || "").trim();
            return text === key || text === "";
          })
          .map((node) => node.getAttribute("data-i18n"));
        return {
          settings: read("lblSettings"),
          provider: read("lblAiProvider"),
          leaks,
          dir: document.documentElement.getAttribute("dir"),
          uiLang: chrome.i18n.getUILanguage(),
          hasTranslateDocument: typeof chrome.i18n.translateDocument,
        };
      });

      if (state.settings !== expectedSettings) {
        throw new Error(`[I5:${code}] lblSettings 应为 "${expectedSettings}"，实际为 "${state.settings}"`);
      }
      if (state.provider !== expectedProvider) {
        throw new Error(`[I5:${code}] lblAiProvider 应为 "${expectedProvider}"，实际为 "${state.provider}"`);
      }
      if (state.leaks.length > 0) {
        throw new Error(`[I5:${code}] 未翻译的 key: ${state.leaks.join(", ")}`);
      }
      const wantsRtl = ["ar", "fa", "he", "ug"].includes(code);
      if (wantsRtl && state.dir !== "rtl") {
        throw new Error(
          `[I5:${code}] RTL 语言必须设置 dir=rtl，实际为 "${state.dir}" (uiLang=${state.uiLang}, translateDocument=${state.hasTranslateDocument})`
        );
      }
      if (!wantsRtl && state.dir === "rtl") {
        throw new Error(`[I5:${code}] 非 RTL 语言不应设置 dir=rtl`);
      }
      if (expectedSettings === EN_MESSAGES.lblSettings.message && code !== "en") {
        throw new Error(`[I5:${code}] 目录仍是英文原文，翻译没有生效`);
      }
    }, scope.collector, { locale: chromeLocale });

    console.log(`  [I5:${code}] ✓`);
  }

  console.log("[I5] 通过 ✓\n");
}

// ═════════════════════════════════════════════════════════════════
// run(scope) — 测试主入口
// ═════════════════════════════════════════════════════════════════

/**
 * 执行 i18n 国际化 E2E 测试场景的全部 4 个步骤。
 *
 * 每个步骤使用独立的隔离浏览器上下文（不同的 --lang 参数），
 * 确保各 locale 测试之间互不干扰。
 *
 * @param {Object} scope - setupBasic() 返回的作用域对象
 * @param {import("./setup.mjs").ErrorCollector} scope.collector - 错误收集器实例
 * @returns {Promise<void>}
 */
export async function run(scope) {
  const { collector } = scope;

  console.log(`\n=== 开始场景: "${name}" ===\n`);

  // ── I1: 中文 locale ──
  await i1ChineseLocale(scope);

  // ── I2: 英文 locale ──
  await i2EnglishLocale(scope);

  // ── I3: 不存在的 locale → fallback ──
  await i3FallbackLocale(scope);

  // ── I4: 德语 locale → 真翻译抽查（plan 65）──
  await i4RealTranslationLocale(scope);

  // ── I5: 多语言抽样 + RTL ──
  await i5LocaleSweep(scope);

  console.log(`=== 场景 "${name}" 全部通过 ===\n`);
}
