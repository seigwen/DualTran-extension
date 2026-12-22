/**
 * DualTran E2E 测试共享基础设施
 *
 * 提供 ErrorCollector 类和共享工具函数，供各个测试场景文件导入使用。
 * 所有函数均从 tests/browser-e2e.mjs 中提取，保持原始逻辑不变。
 *
 * @module setup
 */

import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

// 导入共享测试服务器管理模块
import {
  startAimockServer as _startAimockServer,
  startStaticServer as _startStaticServer,
  stopAimockServer as _stopAimockServer,
  stopStaticServer as _stopStaticServer,
} from "../shared/test-server-manager.mjs";

// 导入共享 host 三态原语（S5, issue #57）：classifier / injector 的唯一
// 浏览器层实现，同时被本文件与 scripts/real-site-verify.mjs（canary 执行器）导入。
import {
  classifyHostStateInPage,
  injectHostStateInPage,
  hostSelectorFor,
} from "../shared/host-state.mjs";

// ─── 路径常量 ────────────────────────────────────────────────

/** 项目根目录（运行脚本时的工作目录） */
const projectRoot = process.cwd();

/** 构建后的扩展目录，Playwright 将加载此目录作为 Chrome 扩展 */
const extensionPath = path.join(projectRoot, "dist", "chrome");

/**
 * 准备 E2E 使用的扩展目录：
 * 把 dist/chrome 拷贝到临时目录，并把 webNavigation 从 optional_permissions
 * 提升为核心 permissions。webNavigation 是"自动翻译点击链接"功能的可选权限，
 * 生产环境由用户在弹窗里授权（原生权限气泡无法在 E2E 中点击）；
 * 测试环境直接预授权，保证 O-C 场景可验证完整链路。产品 manifest 不改动。
 *
 * @returns {Promise<string>} 准备好的扩展目录路径
 */
let preparedExtensionDirPromise = null;
async function prepareExtensionDir() {
  if (preparedExtensionDirPromise) return preparedExtensionDirPromise;
  preparedExtensionDirPromise = (async () => {
    const srcDir = extensionPath;
    const destDir = await fs.mkdtemp(path.join(os.tmpdir(), "dualtran-ext-e2e-"));
    await fs.cp(srcDir, destDir, { recursive: true });

    const manifestPath = path.join(destDir, "manifest.json");
    const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
    if (!Array.isArray(manifest.permissions)) manifest.permissions = [];
    if (!manifest.permissions.includes("webNavigation")) {
      manifest.permissions.push("webNavigation");
    }
    manifest.optional_permissions = (manifest.optional_permissions || []).filter(
      (p) => p !== "webNavigation"
    );
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
    console.log(`[e2e-harness] 已准备扩展目录（预授权 webNavigation）: ${destDir}`);
    return destDir;
  })();
  return preparedExtensionDirPromise;
}

/** 基础测试页面 HTML 路径（含简单段落、选中文本目标等） */
const testPagePath = path.join(projectRoot, "extra", "e2e", "test-page.html");

/** 富内容验证页面 HTML 路径（含表格、列表、多段落，用于更全面的翻译验证） */
const verifyPagePath = path.join(projectRoot, "extra", "e2e", "translation-verify-page.html");

/** 长页面 HTML 路径（200 个 JS 动态生成的段落，用于大页面翻译测试） */
const longPagePath = path.join(projectRoot, "extra", "e2e", "long-page.html");

/** 动态内容页面 HTML 路径（含静态段落 + runtime 注入容器，用于动态内容翻译测试） */
const dynamicContentPagePath = path.join(projectRoot, "extra", "e2e", "dynamic-content.html");

/** 法语版验证页面路径（用于 dontShowIfPageLangIsTargetLang / dontShowIfSelectedTextIsTargetLang 测试） */
const frPagePath = path.join(projectRoot, "extra", "e2e", "translation-verify-page-fr.html");

/** 链接源页面路径（用于 autoTranslateWhenClickingALink 测试） */
const linkSourcePath = path.join(projectRoot, "extra", "e2e", "link-source.html");

/** 链接目标页面路径（用于 autoTranslateWhenClickingALink 测试） */
const linkTargetPath = path.join(projectRoot, "extra", "e2e", "link-target.html");

/** SPA 源页面路径（模拟 Turbo Drive 导航，用于 AI 翻译回退恢复测试） */
const spaSourcePath = path.join(projectRoot, "extra", "e2e", "spa-source.html");

/** SPA 目标页面路径（模拟 Turbo Drive 导航，用于 AI 翻译回退恢复测试） */
const spaTargetPath = path.join(projectRoot, "extra", "e2e", "spa-target.html");

// ═══════════════════════════════════════════════════════════════
// ErrorCollector 类 — 封装错误收集、附加和汇总
// ═══════════════════════════════════════════════════════════════

/**
 * 错误收集器，封装了整个 E2E 运行过程中的错误收集、页面/SW 附加和汇总报告。
 *
 * 替代了原来 browser-e2e.mjs 中的以下独立函数/变量：
 *   - collectedErrors 数组
 *   - recordError()
 *   - attachPageErrorCollector()
 *   - attachServiceWorkerErrorCollector()
 *   - collectExtensionErrors()（现为方法，内部 recordError 调用改为 this.record()）
 *   - printErrorSummary()
 */
export class ErrorCollector {
  constructor() {
    /**
     * 收集的错误数组。每个条目包含来源标识、错误文本和可选的页面 URL。
     * @type {{ source: string, text: string, url?: string }[]}
     */
    this.errors = [];
  }

  /**
   * 记录一条错误到收集器，并立即输出到 stderr。
   *
   * @param {string} source - 错误来源标识（如 "page-console:main"、"sw-console"、"chrome://extensions"）
   * @param {string} text - 错误文本内容
   * @param {string} [url] - 发生错误时的页面 URL
   */
  record(source, text, url) {
    this.errors.push({ source, text, url });
    console.error(`  [${source}] ${text}${url ? ` (${url})` : ""}`);
  }

  /**
   * 将页面的 console.error 和未捕获异常绑定到错误收集器。
   *
   * 监听两种事件：
   *   - "console" 事件中 type === "error" → 记录为 page-console 错误
   *   - "pageerror" 事件 → 记录为 page-error（未捕获的 JS 异常）
   *
   * @param {import("playwright").Page} page - Playwright 页面对象
   * @param {string} label - 标识标签（如 "main"、"google-translate-verify"），用于区分错误来源
   * @returns {Function} 返回一个 detach 函数，调用后取消监听（在 finally 中调用以防内存泄漏）
   */
  attachPage(page, label) {
    // 监听页面 console 中的 error 级别消息
    const onConsole = (msg) => {
      if (msg.type() === "error") {
        this.record(`page-console:${label}`, msg.text(), page.url());
      }
    };
    // 监听页面未捕获的 JavaScript 异常
    const onPageError = (err) => {
      this.record(`page-error:${label}`, String(err), page.url());
    };
    page.on("console", onConsole);
    page.on("pageerror", onPageError);
    // 返回取消监听函数
    return () => {
      page.off("console", onConsole);
      page.off("pageerror", onPageError);
    };
  }

  /**
   * 将 Service Worker 的 console.error 绑定到错误收集器。
   * Service Worker 中的错误通常意味着 aiProxy 或扩展后台逻辑出了问题。
   *
   * @param {import("playwright").Worker} sw - Playwright Service Worker 对象
   */
  attachServiceWorker(sw) {
    sw.on("console", (msg) => {
      if (msg.type() === "error") {
        this.record("sw-console", msg.text(), sw.url());
      }
    });
  }

  /**
   * [0/13] [5/13] 检查 chrome://extensions 页面上的扩展错误。
   *
   * chrome://extensions 使用 Shadow DOM（Polymer/Lit 组件），
   * 需要递归穿透 shadow root 才能找到错误指示器。
   *
   * 检查项目：
   *   - 警告文本（.warnings 区域的 span）
   *   - "Errors" 按钮是否可见（表示有运行时错误）
   *   - 扩展是否被禁用（enableToggle 未勾选）
   *
   * 原为 browser-e2e.mjs 中的独立函数 collectExtensionErrors()，
   * 现重构为 ErrorCollector 的方法。内部的 recordError 调用已替换为 this.record()。
   *
   * @param {import("playwright").Page} page - Playwright 页面对象
   * @param {string|null} extensionId - 扩展 ID（null 表示检查所有扩展）
   * @returns {Promise<string[]>} 发现的错误文本数组
   */
  async collectExtensionErrors(page, extensionId) {
    console.log("  Checking chrome://extensions for extension errors...");
    await page.goto("chrome://extensions", { waitUntil: "load" });
    await page.waitForTimeout(1000); // 等待 Polymer 组件渲染完成

    // 在页面上下文中执行 Shadow DOM 穿透查询
    const errors = await page.evaluate((extId) => {
      const results = [];

      /**
       * 递归穿透 shadow root 查找单个元素。
       * chrome://extensions 的 DOM 嵌套了多层 Shadow DOM，
       * 普通 querySelector 无法穿透。
       */
      function queryShadow(root, selector) {
        const found = root.querySelector(selector);
        if (found) return found;
        const allElements = root.querySelectorAll("*");
        for (const el of allElements) {
          if (el.shadowRoot) {
            const result = queryShadow(el.shadowRoot, selector);
            if (result) return result;
          }
        }
        return null;
      }

      /**
       * 递归穿透 shadow root 查找所有匹配元素。
       */
      function queryShadowAll(root, selector) {
        const found = [...root.querySelectorAll(selector)];
        const allElements = root.querySelectorAll("*");
        for (const el of allElements) {
          if (el.shadowRoot) {
            found.push(...queryShadowAll(el.shadowRoot, selector));
          }
        }
        return found;
      }

      // 找到 extensions-manager 根组件
      const manager = document.querySelector("extensions-manager");
      if (!manager?.shadowRoot) {
        return results;
      }

      // 遍历所有扩展卡片
      const items = queryShadowAll(manager.shadowRoot, "extensions-item");
      for (const item of items) {
        const root = item.shadowRoot || item;
        // 提取扩展 ID
        const idEl = queryShadow(root, "#extension-id");
        const itemId = idEl?.textContent?.trim()?.replace("ID: ", "") || item.id || "";

        // 如果指定了目标扩展 ID，跳过其他扩展
        if (extId && itemId && !itemId.includes(extId)) {
          continue;
        }

        // 检查警告区域
        const warningsEl = queryShadow(root, ".warnings");
        if (warningsEl) {
          const spans = warningsEl.querySelectorAll("span");
          for (const span of spans) {
            const text = span.textContent?.trim();
            if (text) {
              results.push(text);
            }
          }
        }

        // 检查 "Errors" 按钮（出现时表示有运行时错误）
        const errorsButton = queryShadow(root, "#errors-button");
        if (errorsButton) {
          results.push("Extension has runtime errors (Errors button visible)");
        }

        // 检查扩展是否因错误被禁用
        const enableToggle = queryShadow(root, "#enableToggle");
        if (enableToggle) {
          const checked = enableToggle.hasAttribute("checked") || enableToggle.checked;
          if (!checked) {
            results.push("Extension is DISABLED on chrome://extensions page");
          }
        }
      }

      return results;
    }, extensionId);

    // 将发现的错误记录到收集器（原 recordError 调用替换为 this.record()）
    if (errors.length > 0) {
      for (const err of errors) {
        this.record("chrome://extensions", err);
      }
    } else {
      console.log("  No extension errors found on chrome://extensions page.");
      // 额外输出调试信息：检查是否有扩展被列出
      const debugInfo = await page.evaluate(() => {
        const manager = document.querySelector("extensions-manager");
        if (!manager?.shadowRoot) return "no-manager";
        const bodyText = document.body.innerText;
        return bodyText.substring(0, 500); // 截取前 500 字符作为调试参考
      });
      console.log("  Extensions page debug snippet:", debugInfo);
    }

    return errors;
  }

  /**
   * 打印 E2E 错误汇总报告。
   *
   * 将收集到的错误分为两类：
   *   1. 可操作错误（actionable）：需要修复的真实问题
   *   2. 已知良性错误（benign）：预期中的 404 等非致命问题
   *
   * 进一步从可操作错误中提取致命错误：
   *   - 来自 chrome://extensions 的错误（扩展加载失败）
   *   - 页面未捕获异常（page-error:*）
   *   - Service Worker console 错误（sw-console）
   *
   * 原为 browser-e2e.mjs 中的 printErrorSummary()，
   * 现使用 this.errors 替代全局 collectedErrors 数组。
   *
   * @returns {Array} 致命错误数组（决定脚本退出码）
   */
  printSummary() {
    // 已知良性错误模式（404 资源加载失败是自动化测试中的正常现象）
    const knownBenignPatterns = [
      /Failed to load resource.*404/,
      /Failed to load resource.*the server responded with a status of 404/,
    ];

    /** 判断错误是否为已知良性错误 */
    const isKnownBenign = (err) =>
      knownBenignPatterns.some((pattern) => pattern.test(err.text));

    const benignErrors = this.errors.filter(isKnownBenign);
    const actionableErrors = this.errors.filter((e) => !isKnownBenign(e));

    console.log("\n========================================");
    console.log("       E2E Error Summary");
    console.log("========================================");
    if (this.errors.length === 0) {
      console.log("No errors collected during the entire E2E run.");
    } else {
      // 输出可操作错误
      if (actionableErrors.length > 0) {
        console.log(`${actionableErrors.length} actionable error(s):\n`);
        for (let i = 0; i < actionableErrors.length; i++) {
          const err = actionableErrors[i];
          console.log(`  ${i + 1}. [${err.source}] ${err.text}`);
          if (err.url) {
            console.log(`     URL: ${err.url}`);
          }
        }
      }
      // 输出已知良性错误
      if (benignErrors.length > 0) {
        console.log(`\n${benignErrors.length} known pre-existing issue(s) (non-fatal):`);
        for (const err of benignErrors) {
          console.log(`  - [${err.source}] ${err.text.substring(0, 120)}`);
        }
      }
    }
    console.log("========================================\n");

    // 提取致命错误（决定脚本是否以非零退出码退出）
    const fatalErrors = actionableErrors.filter((e) =>
      e.source === "chrome://extensions" ||      // 扩展加载错误
      e.source.startsWith("page-error:") ||      // 页面未捕获异常
      e.source === "sw-console"                  // Service Worker 错误
    );

    return fatalErrors;
  }
}

// ═══════════════════════════════════════════════════════════════
// 模块私有 — 旧版错误收集基础设施
//
// 以下函数为 browser-e2e.mjs 中 extract 的原始函数保留向后兼容。
// runWithIsolatedExtensionContext() 内部仍引用 attachServiceWorkerErrorCollector，
// 因此需要保留模块私有的辅助函数。外部代码应使用 ErrorCollector 类。
// ═══════════════════════════════════════════════════════════════

/**
 * 收集的错误数组。每个条目包含来源标识、错误文本和可选的页面 URL。
 * @type {{ source: string, text: string, url?: string }[]}
 */
const _collectedErrors = [];

/**
 * 记录一条错误到收集器，并立即输出到 stderr。
 *
 * @param {string} source - 错误来源标识
 * @param {string} text - 错误文本内容
 * @param {string} [url] - 发生错误时的页面 URL
 */
function _recordError(source, text, url) {
  _collectedErrors.push({ source, text, url });
  console.error(`  [${source}] ${text}${url ? ` (${url})` : ""}`);
}

/**
 * 将 Service Worker 的 console.error 绑定到旧版错误收集器。
 *
 * @param {import("playwright").Worker} sw - Playwright Service Worker 对象
 */
function _attachServiceWorkerErrorCollector(sw) {
  sw.on("console", (msg) => {
    if (msg.type() === "error") {
      _recordError("sw-console", msg.text(), sw.url());
    }
  });
}

// ═══════════════════════════════════════════════════════════════
// 共享工具函数
//
// 以下 11 个函数从 tests/browser-e2e.mjs 中复制而来，逻辑未做任何修改。
// ═══════════════════════════════════════════════════════════════

/**
 * 轮询等待 HTTP 服务器就绪。
 * 每 300ms 发起一次 GET 请求，直到收到响应或超时。
 * 用于等待 Mock LLM 服务器启动完成。
 *
 * @param {string} url - 健康检查 URL（如 http://127.0.0.1:8788/health）
 * @param {number} timeoutMs - 超时毫秒数，默认 15 秒
 * @returns {Promise<void>} 服务器就绪时 resolve，超时时 reject
 */
export function waitForServer(url, timeoutMs = 15_000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      const req = http.get(url, (res) => {
        res.resume(); // 消费响应体，避免内存泄漏
        resolve();
      });
      req.on("error", () => {
        if (Date.now() - started >= timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
          return;
        }
        setTimeout(poll, 300); // 300ms 后重试
      });
    };
    poll();
  });
}

/**
 * 从 Playwright 浏览器上下文中发现扩展的 ID。
 *
 * Chrome 扩展加载后会注册一个 Service Worker，其 URL 格式为：
 *   chrome-extension://{extensionId}/background/sw.js
 * 从该 URL 的 host 部分提取扩展 ID。
 *
 * @param {import("playwright").BrowserContext} context - Playwright 浏览器上下文
 * @param {number} serviceWorkerTimeoutMs - 等待 Service Worker 出现的超时毫秒数
 * @returns {Promise<string>} 扩展 ID 字符串
 * @throws {Error} 超时未发现 Service Worker
 */
export async function findExtensionId(context, serviceWorkerTimeoutMs = 15_000) {
  const started = Date.now();
  while (Date.now() - started < serviceWorkerTimeoutMs) {
    // 尝试获取已存在的 Service Worker
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      // 如果还没有，等待 serviceworker 事件（最多 1 秒）
      serviceWorker = await context.waitForEvent("serviceworker", { timeout: 1_000 }).catch(() => null);
    }
    if (serviceWorker?.url()) {
      // 从 Service Worker URL 提取 host（即扩展 ID）
      return new URL(serviceWorker.url()).host;
    }
  }
  throw new Error("Failed to discover extension service worker");
}

/**
 * 获取扩展的 Service Worker 实例。
 * 与 findExtensionId 类似，但返回完整的 Worker 对象（用于后续 evaluate 调用）。
 *
 * @param {import("playwright").BrowserContext} context - Playwright 浏览器上下文
 * @param {number} serviceWorkerTimeoutMs - 等待超时毫秒数
 * @returns {Promise<import("playwright").Worker>} Service Worker 实例
 * @throws {Error} 超时未发现 Service Worker
 */
export async function getExtensionServiceWorker(context, serviceWorkerTimeoutMs = 15_000) {
  const started = Date.now();
  while (Date.now() - started < serviceWorkerTimeoutMs) {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent("serviceworker", { timeout: 1_000 }).catch(() => null);
    }
    if (serviceWorker) {
      return serviceWorker;
    }
  }
  throw new Error("Failed to discover extension service worker");
}

/**
 * 轮询等待内容脚本注入到指定标签页。
 *
 * 通过 Service Worker 向目标标签页发送 "contentScriptIsInjected" 消息，
 * 如果内容脚本已注入，它会回复 true。
 *
 * 这是必要的等待步骤，因为 Chrome 注入 Content Script 需要时间，
 * 在注入完成前发送翻译命令会导致消息丢失。
 *
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {string} tabUrl - 目标标签页的 URL
 * @param {number} timeoutMs - 超时毫秒数
 * @returns {Promise<void>} 内容脚本已注入时 resolve
 * @throws {Error} 超时未注入
 */
export async function waitForContentScriptInjected(serviceWorker, tabUrl, timeoutMs = 15_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    // 在 Service Worker 上下文中执行：查找目标标签页并发送检测消息
    const isInjected = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((item) => item.url === targetUrl);
      if (!tab?.id) {
        return false; // 标签页尚未加载
      }
      return await new Promise((resolve) => {
        chrome.tabs.sendMessage(tab.id, { action: "contentScriptIsInjected" }, (response) => {
          if (chrome.runtime.lastError) {
            resolve(false); // 内容脚本尚未注入，sendMessage 会报错
            return;
          }
          resolve(response === true);
        });
      });
    }, tabUrl);

    if (isInjected) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 250)); // 250ms 后重试
  }

  throw new Error("Timed out waiting for content script injection");
}

/**
 * 轮询等待页面翻译器（pageTranslator）初始化完成。
 *
 * 发送 "getCurrentPageLanguageState" 消息探测翻译器是否就绪。
 * 翻译器就绪后才能接受翻译命令。
 *
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {string} tabUrl - 目标标签页的 URL
 * @param {number} timeoutMs - 超时毫秒数
 * @returns {Promise<any>} 翻译器的语言状态响应
 * @throws {Error} 超时未就绪
 */
export async function waitForPageTranslatorReady(serviceWorker, tabUrl, timeoutMs = 15_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const result = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((item) => item.url === targetUrl);
      if (!tab?.id) {
        return { ready: false };
      }

      return await new Promise((resolve) => {
        chrome.tabs.sendMessage(tab.id, { action: "getCurrentPageLanguageState" }, (response) => {
          if (chrome.runtime.lastError) {
            resolve({ ready: false, error: chrome.runtime.lastError.message });
            return;
          }
          resolve({ ready: true, response });
        });
      });
    }, tabUrl);

    if (result?.ready) {
      return result.response;
    }

    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error("Timed out waiting for page translator readiness");
}

/**
 * 通过 Service Worker 向指定标签页发送消息。
 *
 * 这是 E2E 测试中触发扩展功能的核心方法。所有翻译命令
 * （translatePage、TranslateSelectedText 等）都通过此函数发送。
 *
 * 特殊处理：如果收到 "The message port closed before a response was received"
 * 错误，将其视为正常情况（某些消息不需要回复），返回 null 而非抛错。
 *
 * @param {import("playwright").Worker} serviceWorker - 扩展 Service Worker
 * @param {string} tabUrl - 目标标签页的 URL
 * @param {Object} message - 要发送的消息对象（如 { action: "translatePage", targetLanguage: "fr" }）
 * @returns {Promise<any>} 内容脚本的响应，或 null
 */
export async function sendMessageToTab(serviceWorker, tabUrl, message) {
  return serviceWorker.evaluate(async ({ targetUrl, payload }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((item) => item.url === targetUrl);
    if (!tab?.id) {
      throw new Error(`Tab not found for URL: ${targetUrl}`);
    }

    return await new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(tab.id, payload, (response) => {
        if (chrome.runtime.lastError) {
          // "消息端口关闭"是正常的——某些消息不需要回复
          if (chrome.runtime.lastError.message?.includes("The message port closed before a response was received")) {
            resolve(null);
            return;
          }
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response ?? null);
      });
    });
  }, { targetUrl: tabUrl, payload: message });
}

/**
 * Plan 127 — read the content-script's indicator lifecycle ledger through the
 * ACTIVE tab. The URL lookup used by sendMessageToTab is unreliable on hosts
 * outside the granted permissions; active-tab id works for arbitrary pages.
 */
export async function readIndicatorAudit(serviceWorker, page) {
  await page.bringToFront();
  return serviceWorker.evaluate(async () => {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tabId = tabs[0]?.id;
    if (!tabId) return null;
    return await new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, { action: "getIndicatorAudit" }, (response) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response ?? null);
      });
    });
  });
}

/**
 * Plan 127 — wait until the page has had a stable quiescent translator state
 * for `stableMs`: no loading indicators, no detached-target records, no
 * duplicate records. A single sample is not enough on dynamic pages.
 */
export async function waitForTranslationQuiescence(page, serviceWorker, options = {}) {
  const { timeoutMs = 15_000, stableMs = 1_000, pollMs = 100 } = options;
  const started = Date.now();
  let stableSince = null;
  let last = null;

  while (Date.now() - started < timeoutMs) {
    last = await readIndicatorAudit(serviceWorker, page);
    const bad = !last || last.loading > 0 || last.detachedTargets > 0 || last.duplicates > 0;
    if (bad) {
      stableSince = null;
    } else {
      if (stableSince === null) stableSince = Date.now();
      if (Date.now() - stableSince >= stableMs) {
        return last;
      }
    }
    await page.waitForTimeout(pollMs);
  }

  const dom = await page
    .evaluate(() => ({
      loading: document.querySelectorAll(
        '.dualtran-block-indicator[data-state="loading"]'
      ).length,
      spinners: document.querySelectorAll(".dualtran-block-spinner").length,
      url: location.href,
    }))
    .catch(() => ({ error: "page unavailable" }));

  throw new Error(
    `Translation quiescence not reached within ${timeoutMs}ms.\n` +
      `  audit: ${JSON.stringify(last)}\n` +
      `  dom: ${JSON.stringify(dom)}`
  );
}

/** Assert plan-127 quiescence invariant; throws with the full audit dump. */
export async function assertTranslationQuiescence(page, serviceWorker, label = "translation") {
  const audit = await waitForTranslationQuiescence(page, serviceWorker);
  if (!audit || audit.loading !== 0 || audit.detachedTargets !== 0 || audit.duplicates !== 0) {
    throw new Error(`${label}: indicator quiescence failed: ${JSON.stringify(audit)}`);
  }
  return audit;
}

/**
 * Plan 127 visual gate: a translation checkpoint may not capture a page with
 * a live loading spinner. DOM count catches indicators even if the ledger is
 * older than the current build; when a service worker is supplied, the audit
 * also rejects detached targets and duplicate records.
 */
export async function assertNoLoadingIndicators(page, serviceWorker = null, label = "visual") {
  if (serviceWorker) {
    const audit = await waitForTranslationQuiescence(page, serviceWorker, { timeoutMs: 15_000 });
    if (audit.loading > 0 || audit.detachedTargets > 0 || audit.duplicates > 0) {
      throw new Error(`[${label}] indicator audit not quiescent: ${JSON.stringify(audit)}`);
    }
    return;
  }
  const dom = await page.evaluate(() => ({
    loading: document.querySelectorAll(
      '.dualtran-block-indicator[data-state="loading"]'
    ).length,
    spinners: document.querySelectorAll(".dualtran-block-spinner").length,
  }));
  if (dom.loading > 0 || dom.spinners > 0) {
    throw new Error(
      `[${label}] loading indicator(s) present at a settled checkpoint: ${JSON.stringify(dom)}`
    );
  }
}

/**
 * 输出诊断日志转储。
 * 在 AI 翻译失败或页面崩溃时调用，帮助定位问题。
 *
 * 输出三类日志：
 *   1. 拦截到的对话框（可能是 API key 缺失导致的 prompt）
 *   2. 内容脚本中与 AI 相关的 console 日志（按关键词过滤）
 *   3. Service Worker 的最后 30 条 console 日志
 *
 * @param {string[]} aiConsoleLogs - 内容脚本的 console 日志数组
 * @param {string[]} swConsoleLogs - Service Worker 的 console 日志数组
 * @param {string[]} dialogLogs - 拦截到的对话框日志数组
 */
export function dumpDiagnosticLogs(aiConsoleLogs, swConsoleLogs, dialogLogs) {
  console.log("\n  === DIAGNOSTIC DUMP ===");

  // 输出对话框日志
  if (dialogLogs.length > 0) {
    console.log(`  Dialogs (${dialogLogs.length}):`);
    dialogLogs.forEach(d => console.log(`    ${d}`));
  }

  // 过滤与 AI 翻译相关的内容脚本日志（按关键词匹配）
  const aiRelatedLogs = aiConsoleLogs.filter(l =>
    l.includes("aiTranslate") || l.includes("autoImprove") ||
    l.includes("btnList") || l.includes("toBeTranslated") ||
    l.includes("openAiUserType") || l.includes("rateLimitCountDown") ||
    l.includes("hasActiveProvider") || l.includes("translateWithAI") ||
    l.includes("aiProvider") || l.includes("mock") ||
    l.includes("fetchSSE") || l.includes("SSE") ||
    l.includes("recordNew") || l.includes("contentSequence") ||
    l.includes("targetTxt") || l.includes("accumulatedText") ||
    l.includes("error") || l.includes("Error") ||
    l.includes("port") || l.includes("abort") ||
    l.includes("config") || l.includes("译泽") ||
    l.includes("11111") || l.includes("33333") || l.includes("4444")
  );
  console.log(`  Content script AI logs (${aiRelatedLogs.length} of ${aiConsoleLogs.length} total):`);
  aiRelatedLogs.slice(0, 80).forEach(l => console.log(`    ${l}`)); // 最多输出 80 条
  // 如果没有匹配的 AI 日志，输出最后 30 条原始日志
  if (aiRelatedLogs.length === 0) {
    console.log("  Last 30 content script console logs:");
    aiConsoleLogs.slice(-30).forEach(l => console.log(`    ${l}`));
  }

  // 输出 Service Worker 日志
  if (swConsoleLogs.length > 0) {
    console.log(`  Service Worker logs (${swConsoleLogs.length}):`);
    swConsoleLogs.slice(-30).forEach(l => console.log(`    ${l}`)); // 最后 30 条
  }

  console.log("  === END DIAGNOSTIC DUMP ===\n");
}

/**
 * Wait until the options page has initialised a select (or its DUAA-52 radio
 * group): the change handler is bound, the value matches storage, and the
 * enhanced radio state agrees with the select value.
 *
 * @param {import("playwright").Page} page - Playwright page
 * @param {string} selectId - select element id
 * @returns {Promise<void>}
 */
export async function waitForOptionsSelectReady(page, selectId) {
  await page.waitForFunction(async (id) => {
    const select = document.getElementById(id);
    if (!(select instanceof HTMLSelectElement)) {
      return false;
    }

    if (typeof select.onchange !== "function") {
      return false;
    }

    const checkbox = document.querySelector(
      'input.dt-checkbox[data-dt-checkbox-for="' + id + '"]'
    );

    if (select.classList.contains("dt-select-hidden")) {
      if (checkbox) {
        if (checkbox.checked !== (select.value === "yes")) return false;
      } else {
        const group = select.nextElementSibling;
        if (!group || !group.classList.contains("dt-radio-group")) return false;
        const checked = group.querySelector('input[type="radio"]:checked');
        if (!checked || checked.value !== select.value) return false;
      }
    }

    const storedValue = await new Promise((resolve) => {
      chrome.storage.local.get(id, (items) => resolve(items?.[id] ?? null));
    });

    if (storedValue !== null && select.value !== storedValue) return false;
    if (select.classList.contains("dt-select-hidden")) {
      if (checkbox) {
        if (storedValue !== null && checkbox.checked !== (storedValue === "yes")) return false;
      } else {
        const checked = select.nextElementSibling.querySelector('input[type="radio"]:checked');
        if (storedValue !== null && (!checked || checked.value !== storedValue)) return false;
      }
    }
    return true;
  }, selectId, { timeout: 10000 });
}

/**
 * Wait until an options-page control exists and any DUAA-52 radio group next
 * to it has been rendered. Unlike waitForSelector("#id"), this works for the
 * hidden original selects as well as for visible controls.
 *
 * @param {import("playwright").Page} page
 * @param {string} id
 * @param {{ timeout?: number }} [options]
 */
export async function waitForOptionsControlReady(page, id, { timeout = 5000 } = {}) {
  await page.waitForSelector(`#${id}`, { state: "attached", timeout });
  await page.waitForFunction((controlId) => {
    const el = document.getElementById(controlId);
    if (!el) return false;
    if (el.classList && el.classList.contains("dt-select-hidden")) {
      const checkbox = document.querySelector(
        'input.dt-checkbox[data-dt-checkbox-for="' + controlId + '"]'
      );
      if (checkbox) {
        return Boolean(checkbox.id && document.querySelector('label[for="' + checkbox.id + '"]'));
      }
      const group = el.nextElementSibling;
      return Boolean(
        group &&
          group.classList.contains("dt-radio-group") &&
          group.querySelector('input[type="radio"]')
      );
    }
    return true;
  }, id, { timeout });
}

/**
 * Wait until a checkbox-backed select (DUAA-69) is fully initialised: the
 * options change handler is bound, the checkbox + its label exist, and the
 * checkbox mirrors both the hidden select and the persisted storage value.
 *
 * @param {import("playwright").Page} page
 * @param {string} selectId
 * @param {{ timeout?: number }} [options]
 */
export async function waitForCheckboxOptionReady(page, selectId, { timeout = 10000 } = {}) {
  await page.waitForFunction(
    (id) => {
      const select = document.getElementById(id);
      if (!(select instanceof HTMLSelectElement)) return false;
      if (typeof select.onchange !== "function") return false;
      const checkbox = document.querySelector(
        'input.dt-checkbox[data-dt-checkbox-for="' + id + '"]'
      );
      if (!(checkbox instanceof HTMLInputElement)) return false;
      if (!checkbox.id || !document.querySelector('label[for="' + checkbox.id + '"]')) return false;
      return checkbox.checked === (select.value === "yes");
    },
    selectId,
    { timeout }
  );
  const storedValue = await page.evaluate(async (id) => {
    const items = await chrome.storage.local.get(id);
    return items?.[id] ?? null;
  }, selectId);
  if (storedValue !== null) {
    await page.waitForFunction(
      ({ id, expected }) => {
        const select = document.getElementById(id);
        const checkbox = document.querySelector(
          'input.dt-checkbox[data-dt-checkbox-for="' + id + '"]'
        );
        return (
          select instanceof HTMLSelectElement &&
          checkbox instanceof HTMLInputElement &&
          select.value === expected &&
          checkbox.checked === (expected === "yes")
        );
      },
      { id: selectId, expected: storedValue },
      { timeout }
    );
  }
}

/**
 * Click a DUAA-52 radio option label (real pointer click).
 *
 * @param {import("playwright").Page} page
 * @param {string} selectId
 * @param {string} value
 * @param {{ timeout?: number }} [options]
 */
export async function clickRadioOption(page, selectId, value, { timeout = 10000 } = {}) {
  const label = page.locator(`label[for="${selectId}-${value}"]`);
  await label.waitFor({ state: "visible", timeout });
  await label.click();
}

/**
 * Internal: choose an enhanced radio option, using a real pointer click when
 * the label is visible and the same radio change path in DOM when the section
 * is hidden (e.g. a control in another options tab).
 */
async function chooseOptionsRadioOption(page, selectId, value) {
  const selector = `label[for="${selectId}-${value}"]`;
  const state = await page.evaluate(
    ({ labelSelector, radioId }) => {
      const label = document.querySelector(labelSelector);
      const radio = document.getElementById(radioId);
      if (!radio) return { exists: false };
      let visible = false;
      if (label) {
        const style = getComputedStyle(label);
        const rect = label.getBoundingClientRect();
        visible =
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0;
      }
      return { exists: true, visible, checked: radio.checked === true };
    },
    { labelSelector: selector, radioId: `${selectId}-${value}` }
  );
  if (!state.exists) {
    throw new Error(`Radio option not found: ${selectId}-${value}`);
  }
  if (state.checked) {
    // Clicking an already-checked radio does not emit change. Preserve the old
    // helper's semantics: invoke the bound select change handler explicitly.
    await page.evaluate(
      ({ id, expected }) => {
        const select = document.getElementById(id);
        select.value = expected;
        if (typeof select.onchange === "function") select.onchange({ target: select });
        else select.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { id: selectId, expected: value }
    );
    return;
  }
  if (state.visible) {
    await page.locator(selector).click();
  } else {
    await page.evaluate((radioId) => {
      const radio = document.getElementById(radioId);
      radio.click();
    }, `${selectId}-${value}`);
  }
}

/**
 * Internal: set a checkbox-backed select (DUAA-64). Clicking the label exercises
 * the real checkbox change path when visible; sections in other tabs are hidden,
 * so the checkbox activation is triggered directly there. Setting the value
 * explicitly still invokes the bound select change handler (same semantics as
 * chooseOptionsRadioOption for an already-selected radio).
 *
 * @param {import("playwright").Page} page
 * @param {string} selectId
 * @param {string} nextValue
 */
async function chooseOptionsCheckbox(page, selectId, nextValue) {
  if (nextValue !== "yes" && nextValue !== "no") {
    throw new Error(`Checkbox-backed select only supports yes/no: ${selectId} <- ${nextValue}`);
  }
  const wantChecked = nextValue === "yes";
  const state = await page.evaluate(
    ({ id, want }) => {
      const checkbox = document.querySelector(
        'input.dt-checkbox[data-dt-checkbox-for="' + id + '"]'
      );
      if (!checkbox) return { exists: false };
      const label = checkbox.id
        ? document.querySelector('label[for="' + checkbox.id + '"]')
        : null;
      let visible = false;
      if (label) {
        const style = getComputedStyle(label);
        const rect = label.getBoundingClientRect();
        visible =
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0;
      }
      return {
        exists: true,
        checkboxId: checkbox.id,
        visible,
        already: checkbox.checked === want,
      };
    },
    { id: selectId, want: wantChecked }
  );
  if (!state.exists) {
    throw new Error(`Checkbox for select not found: ${selectId}`);
  }
  if (state.already) {
    await page.evaluate(
      ({ id, expected }) => {
        const select = document.getElementById(id);
        select.value = expected;
        if (typeof select.onchange === "function") select.onchange({ target: select });
        else select.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { id: selectId, expected: nextValue }
    );
    return;
  }
  if (state.visible) {
    await page.locator(`label[for="${state.checkboxId}"]`).click();
  } else {
    await page.evaluate((id) => {
      const checkbox = document.querySelector(
        'input.dt-checkbox[data-dt-checkbox-for="' + id + '"]'
      );
      checkbox.click();
    }, selectId);
  }
}

/**
 * Click the visible checkbox label for a checkbox-backed select (DUAA-69) and
 * wait for the hidden select value to flip. Exercises the real pointer path
 * (label -> checkbox change -> hidden select change -> storage handler).
 *
 * @param {import("playwright").Page} page
 * @param {string} selectId
 * @param {{ timeout?: number }} [options]
 * @returns {Promise<"yes"|"no">} the select value after the click
 */
export async function clickOptionsCheckbox(page, selectId, { timeout = 10000 } = {}) {
  const info = await page.evaluate((id) => {
    const select = document.getElementById(id);
    const checkbox = document.querySelector(
      'input.dt-checkbox[data-dt-checkbox-for="' + id + '"]'
    );
    return {
      selectValue: select instanceof HTMLSelectElement ? select.value : null,
      checkboxId: checkbox?.id ?? null,
    };
  }, selectId);
  if (!info.checkboxId) {
    throw new Error(`Checkbox for select not found: ${selectId}`);
  }
  await page.locator(`label[for="${info.checkboxId}"]`).click({ timeout });
  const expected = info.selectValue === "yes" ? "no" : "yes";
  await page.waitForFunction(
    ({ id, expected }) => {
      const select = document.getElementById(id);
      const checkbox = document.querySelector(
        'input.dt-checkbox[data-dt-checkbox-for="' + id + '"]'
      );
      return (
        select instanceof HTMLSelectElement &&
        select.value === expected &&
        checkbox instanceof HTMLInputElement &&
        checkbox.checked === (expected === "yes")
      );
    },
    { id: selectId, expected },
    { timeout }
  );
  return expected;
}

/**
 * Set an options-page select value and wait for persistence. Enhanced selects
 * (DUAA-52) are driven by clicking the matching radio option; checkbox-backed
 * selects (DUAA-64) are driven through the matching checkbox (the select stays
 * hidden in the DOM).
 *
 * @param {import("playwright").Page} page
 * @param {string} selectId - select element id
 * @param {string} nextValue - target value
 * @returns {Promise<void>}
 */
export async function setOptionsSelectValueAndWait(page, selectId, nextValue) {
  // options 页的 select 有两种绑定方式：
  // 1) 属性式（$("#x").onchange = ...，如 #darkMode）——可探测就绪状态；
  // 2) 监听器式（addEventListener("change", ...)，如 #genericModel）——无法探测。
  //
  // 属性式绑定的竞态：页面首次加载时 init（twpConfig.onReady）可能延迟数百毫秒，
  // 期间 onchange 未绑定，dispatch 是空操作，随后 init 用配置默认值覆盖 select。
  // 因此先轮询"onchange 已绑定"（上限 3s，实测 init 延迟 ~200ms），绑定后直接
  // 调用处理器；监听器式 select 轮询超时后 dispatch 一次（同旧行为，调用方
  // 需在 set 前确保页面已初始化）。
  const readyDeadline = Date.now() + 3000;
  for (;;) {
    const ready = await page.evaluate((id) => {
      const select = document.getElementById(id);
      return (
        select instanceof HTMLSelectElement &&
        typeof select.onchange === "function"
      );
    }, selectId);
    if (ready || Date.now() > readyDeadline) break;
    await page.waitForTimeout(100);
  }

  const mode = await page.evaluate((id) => {
    const select = document.getElementById(id);
    if (!(select instanceof HTMLSelectElement)) return "missing";
    const checkbox = document.querySelector(
      'input.dt-checkbox[data-dt-checkbox-for="' + id + '"]'
    );
    if (checkbox) return "checkbox";
    if (
      select.classList.contains("dt-select-hidden") &&
      select.hasAttribute("data-dt-radio-enhanced")
    ) {
      return "radio";
    }
    return "select";
  }, selectId);

  if (mode === "checkbox") {
    await chooseOptionsCheckbox(page, selectId, nextValue);
  } else if (mode === "radio") {
    await chooseOptionsRadioOption(page, selectId, nextValue);
  } else {
    await page.evaluate(({ id, expected }) => {
      const select = document.getElementById(id);
      if (!(select instanceof HTMLSelectElement)) {
        throw new Error(`Select element not found: ${id}`);
      }
      select.value = expected;
      if (typeof select.onchange === "function") {
        select.onchange({ target: select });
      } else {
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }, { id: selectId, expected: nextValue });
  }

  await page.waitForFunction(({ id, expected }) => {
    const select = document.getElementById(id);
    return select instanceof HTMLSelectElement && select.value === expected;
  }, { id: selectId, expected: nextValue }, { timeout: 10000 });

  if (mode === "checkbox") {
    await page.waitForFunction(
      ({ id, expected }) => {
        const checkbox = document.querySelector(
          'input.dt-checkbox[data-dt-checkbox-for="' + id + '"]'
        );
        return checkbox instanceof HTMLInputElement && checkbox.checked === (expected === "yes");
      },
      { id: selectId, expected: nextValue },
      { timeout: 10000 }
    );
  }
}

/**
 * 等待当前 options 页面观察到 storage 中的目标值。
 * 选项页中的 twpConfig.set 会异步写入 `chrome.storage.local`，
 * 因此在刷新页面或断言持久化前，需要等待页面自身也读到相同结果。
 *
 * @param {import("playwright").Page} page - 当前 options 页
 * @param {string} key - storage 键
 * @param {string} expectedValue - 期望值
 * @param {number} timeoutMs - 超时时间
 * @returns {Promise<void>}
 */
export async function waitForPageStorageValue(page, key, expectedValue, timeoutMs = 10000) {
  await page.waitForFunction(async ({ storageKey, expected }) => {
    const items = await chrome.storage.local.get(storageKey);
    return (items?.[storageKey] ?? null) === expected;
  }, { storageKey: key, expected: expectedValue }, { timeout: timeoutMs });
}

/**
 * 在全新的扩展上下文中执行 options 相关测试。
 * 最小复现表明，options 页持久化与暗黑模式在干净上下文中稳定，
 * 而完整 E2E 的前置页面与内容脚本会放大扩展页自身的异步串扰。
 * 这里通过单独的持久化上下文隔离第 11/12 步，保留真实浏览器验证，
 * 同时避免把无关页面状态带入设置页测试。
 *
 * @template T
 * @param {(scope: {
 *   context: import("playwright").BrowserContext,
 *   page: import("playwright").Page,
 *   extensionId: string,
 *   serviceWorker: import("playwright").Worker,
 * }) => Promise<T>} callback - 在隔离上下文中执行的测试逻辑
 * @param {ErrorCollector|null} [collector=null] - 错误收集器实例
 * @param {{ locale?: string, prepareExtDir?: (baseDir: string) => Promise<string>, initScripts?: Function[] }} [options={}] - 额外选项：
 *   - locale: 指定浏览器 UI 语言（--lang）
 *   - prepareExtDir: 可选钩子——接收「已准备的基础扩展目录」，返回实际加载的目录
 *     （哨兵场景用它复制一份并注入自定义 _locales/xx_XX；默认原样使用）
 *   - initScripts: 可选的 context.addInitScript 列表（如 attachShadow closed→open 补丁）
 * @returns {Promise<T>}
 */
export async function runWithIsolatedExtensionContext(callback, collector = null, options = {}) {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "dualtran-options-e2e-"));
  /** 浏览器启动参数 */
  const baseExtDir = await prepareExtensionDir();
  const extDir = options.prepareExtDir ? await options.prepareExtDir(baseExtDir) : baseExtDir;
  const launchArgs = [
    `--disable-extensions-except=${extDir}`,
    `--load-extension=${extDir}`,
  ];
  // 如果指定了 locale，添加 --lang 参数（影响 chrome.i18n.getUILanguage()）
  if (options.locale) {
    launchArgs.push(`--lang=${options.locale}`);
  }
  const isolatedContext = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: launchArgs,
  });
  if (Array.isArray(options.initScripts)) {
    for (const script of options.initScripts) {
      await isolatedContext.addInitScript(script);
    }
  }

  try {
    const extensionId = await findExtensionId(isolatedContext, 30_000);
    const serviceWorker = await getExtensionServiceWorker(isolatedContext, 30_000);
    if (collector) {
      collector.attachServiceWorker(serviceWorker);
    } else {
      _attachServiceWorkerErrorCollector(serviceWorker);
    }
    const page = isolatedContext.pages()[0] || await isolatedContext.newPage();
    // 等待扩展在全新的浏览器上下文中完成初始化
    await page.waitForTimeout(3000);

    // 关闭安装流程自动打开的扩展页（onInstalled → openPageUrl effect），
    // 然后新建一个 about:blank 页面作为测试页。原因：自动打开的 options 页
    // 在测试写入 storage 之前就已加载，其 in-memory config 是陈旧的，且对
    // #hash 的导航不会触发重新加载——会导致 select 显示旧值、持久化断言误判。
    for (const p of isolatedContext.pages()) {
      if (p !== page) await p.close().catch(() => {});
    }
    if (!page.url().startsWith("about:")) {
      await page.goto("about:blank", { waitUntil: "load" }).catch(() => {});
    }
    const freshPage = await isolatedContext.newPage();
    await page.close().catch(() => {});
    await freshPage.bringToFront().catch(() => {});

    // 将模块私有错误收集器的错误合并到 ErrorCollector
    if (collector && _collectedErrors.length > 0) {
      for (const err of _collectedErrors) {
        collector.record(`isolated:${err.source}`, err.text, err.url);
      }
      _collectedErrors.length = 0;
    }

    return await callback({
      context: isolatedContext,
      page: freshPage,
      extensionId,
      serviceWorker,
    });
  } finally {
    await isolatedContext.close().catch(() => {});
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ═══════════════════════════════════════════════════════════════
// 存储工具函数 — chrome.storage.local 读写封装
//
// 通过 Service Worker 上下文操作 chrome.storage.local，
// 供所有场景文件复用。
// ═══════════════════════════════════════════════════════════════

/**
 * 读取 chrome.storage.local 中的一个键（通过 Service Worker 上下文）。
 * @param {import("playwright").Worker} serviceWorker
 * @param {string} key
 * @returns {Promise<any>}
 */
export async function readStorage(serviceWorker, key) {
  return serviceWorker.evaluate(async (k) => {
    const items = await chrome.storage.local.get(k);
    return items?.[k] ?? null;
  }, key);
}

/**
 * 写入 chrome.storage.local 中的一个键（通过 Service Worker 上下文）。
 * @param {import("playwright").Worker} serviceWorker
 * @param {string} key
 * @param {any} value
 * @returns {Promise<void>}
 */
export async function writeStorage(serviceWorker, key, value) {
  await serviceWorker.evaluate(async ({ k, v }) => {
    await chrome.storage.local.set({ [k]: v });
  }, { k: key, v: value });
}

// ═══════════════════════════════════════════════════════════════
// Chrome 内置语言检测前提读取 + 单词路径源语言闸门断言（issue #151）
// ═══════════════════════════════════════════════════════════════

/**
 * 在扩展 Service Worker 内调用 chrome.i18n.detectLanguage —— 与内容脚本
 * fetchSSE.js 的单词路径检测走的是同一浏览器引擎的同一 API。用于把
 * 「单词路径提示词」断言条件化在真实检测读数上（premise-conditioned），
 * 而不是把某台机器上的环境事实写死成假定。
 *
 * @param {import("playwright").Worker} serviceWorker
 * @param {string} text 与场景中实际翻译的单词语料同串
 * @returns {Promise<{isReliable: boolean, language: string|null, percentage: number|null}|null>}
 */
export async function readChromeLanguageDetection(serviceWorker, text) {
  return serviceWorker.evaluate(async (t) => {
    if (!chrome.i18n || typeof chrome.i18n.detectLanguage !== "function") return null;
    const result = await new Promise((resolve) => chrome.i18n.detectLanguage(t, resolve));
    if (!result) return null;
    const top = Array.isArray(result.languages) ? result.languages[0] : null;
    return {
      isReliable: result.isReliable === true,
      language: top?.language ?? null,
      percentage: top?.percentage ?? null,
    };
  }, text);
}

/**
 * 单词路径源语言闸门断言（issue #151 / plan 43）：词典提示词的角色句只有在
 * CLD 读数可信（isReliable === true 且语言码 ≠ "und"）时才允许写死源语言名；
 * 不可信读数必须走语言中立句（由模型自识词语言）。
 *
 * 两个分支都有可失败断言（不 skip、不空转）：CLD 引擎行为变化时自动切换分支，
 * 既不产生假红也不产生假绿。当前两大本地引擎对孤立单词恒 isReliable=false，
 * 可信分支由单测 W3 钉死；引擎升级后本断言无需改动即可接管。
 *
 * @param {string} systemPrompt 实际发往 mock 服务器的请求体 messages[0].content
 * @param {{isReliable: boolean, language: string|null}|null} cld 同一浏览器对同串的检测前提
 * @param {string} label 断言上下文标签
 */
export function assertWordPromptSourceGate(systemPrompt, cld, label) {
  if (!cld) {
    throw new Error(`${label}: chrome.i18n.detectLanguage 前提不可读——拒绝在前提未知时下结论`);
  }
  if (typeof systemPrompt !== "string" || systemPrompt.length === 0) {
    throw new Error(`${label}: 未捕获到单词路径提示词（请求体 messages[0] 缺失）`);
  }
  const NEUTRAL_MARKER = "professional bilingual dictionary translating the word";
  const neutral = systemPrompt.includes(NEUTRAL_MARKER);
  if (cld.isReliable === true) {
    // 对称契约：可信读数必须命名源语言（不可信分支才是中立句）。
    if (neutral) {
      throw new Error(
        `${label}: CLD 读数可信（language=${cld.language}）时提示词必须命名源语言，实际走了中立句`
      );
    }
  } else {
    if (!neutral) {
      throw new Error(
        `${label}: 不可信 CLD 读数（language=${cld.language}, isReliable=false）不得把源语言写死进词典提示词。提示词开头: ${systemPrompt.slice(0, 200)}`
      );
    }
  }
}

/**
 * 读取 chrome.storage.local 中的多个键（通过 Service Worker 上下文）。
 * @param {import("playwright").Worker} serviceWorker
 * @param {string[]} keys
 * @returns {Promise<Object>}
 */
export async function readStorageMulti(serviceWorker, keys) {
  return serviceWorker.evaluate(async (ks) => {
    return await chrome.storage.local.get(ks);
  }, keys);
}

// ═══════════════════════════════════════════════════════════════
// 显示模式遍历原语（内容更新通道一致性套件，issue #98 复发复盘）
// ═══════════════════════════════════════════════════════════════

/**
 * 译文显示模式全集。每个「内容更新通道」都必须在两种模式下各验证一次
 * ——#98 修复留下的 replaceOriginal 半边零覆盖就是这个维度缺失的直接代价。
 *
 * 单一事实源：tests/shared/content-update-channels.mjs 的
 * CHANNEL_DISPLAY_MODES 与此保持一致；`check-content-update-channels.js`
 * 校验场景文件确实做了行为级遍历（本常量 / forEachDisplayMode 的调用点）。
 */
export const DISPLAY_MODES = Object.freeze(["newLine", "replaceOriginal"]);

/**
 * 以「行为级」方式遍历全部显示模式执行同一段验证逻辑。
 *
 * 用法（内容更新通道一致性套件）：
 *   await forEachDisplayMode(scope, async (mode) => {
 *     ... 每个模式独立导航 + 翻译 + 逐通道断言 ...
 *   });
 *
 * 为什么必须是行为级：`check-mode-symmetry.mjs` 旧实现只用文本 `includes`
 * 判定，注释里出现 "newLine"/"replaceOriginal" 即算通过——实测两个场景文件
 * （translation.mjs / dynamic-content-showmore.mjs）在去除注释后两个模式词
 * 零出现，lint 仍然全绿。任何「文本存在性」式判定都可能被注释满足。
 *
 * @param {{serviceWorker: import("playwright").Worker}} scope
 * @param {(mode: string, index: number) => Promise<void>} fn 每个模式的验证体
 * @returns {Promise<void>}
 */
/**
 * 本次运行的显示模式清单（P3 v0.2）。默认双模式全集（模式对称性规则）；
 * 环境变量 E2E_ONLY_MODE=<newLine|replaceOriginal> 时返回单模式——dev /
 * cert 认证用的隔离旋钮（Q5「隔离 replaceOriginal 腿」），CI 不设该变量。
 */
export function getDisplayModesForRun() {
  const only = (process.env.E2E_ONLY_MODE || "").trim();
  if (!only) return DISPLAY_MODES;
  if (!DISPLAY_MODES.includes(only)) {
    throw new Error(`E2E_ONLY_MODE="${only}" is not a display mode (${DISPLAY_MODES.join(" | ")})`);
  }
  console.warn(`[e2e] E2E_ONLY_MODE="${only}" — single-mode isolation (dev / certification knob; CI runs both modes)`);
  return [only];
}

export async function forEachDisplayMode(scope, fn) {
  const { serviceWorker } = scope;
  const modes = getDisplayModesForRun();
  for (let index = 0; index < modes.length; index++) {
    const mode = modes[index];
    await writeStorage(serviceWorker, "whereToDisplayTranslatedText", mode);
    await fn(mode, index);
  }
}

/**
 * 场景边界状态复位（V2 保真度加固，issue #75）。
 *
 * 背景：22 个 E2E 场景共享同一个 page 与同一份 extension storage
 * （setupFull() 只调用一次）。某个场景收尾时残留的状态会成为下一个场景
 * 的「隐式前置」——实证：cross-level-journey 停在
 * whereToDisplayTranslatedText=replaceOriginal + AI 全译态，紧随其后的
 * visual-audit「未翻译基线」因此拍到已翻译的法语页 + 浮动按钮组，
 * 且与第 7 步 replace-original 截图逐字节相同。
 *
 * 两层载体都要复位：
 *   1. chrome.storage.local —— 影响自动翻译触发的配置键
 *      （pageTranslator.js:4069/4110 命中 alwaysTranslate* 即 translatePage）
 *   2. sessionStorage —— AI 标记键 `dualtran:aiApplied:<origin><pathname>`
 *      （pageTranslator.js:4124 命中即强制恢复 AI 翻译）。同 tab 同源导航
 *      不会清空 sessionStorage，故必须显式 clear。
 *
 * 刻意**不**复位 targetLanguage / aiProvider / apiKey* / showFloatingBtn：
 * 各场景自带前置配置（如 visual-audit 的 configureExtensionForAi），
 * 复位它们会破坏场景自身的设置。
 *
 * 默认值取自 src/lib/config.js 的 DefaultConfig。
 * 复位失败不抛错（best-effort，与 screenshotCheckpoint 一致）——真实泄漏
 * 由 visual-audit 的保真度硬断言 / check-visual-fidelity 兜住。
 *
 * @param {{serviceWorker?: import("playwright").Worker, page?: import("playwright").Page, context?: import("playwright").BrowserContext}} scope
 * @returns {Promise<void>}
 */
export async function resetScenarioState(scope) {
  const { serviceWorker, page, context } = scope || {};

  // ── 1) chrome.storage.local：复位影响翻译自动触发的键 ──
  if (serviceWorker) {
    await serviceWorker
      .evaluate(async () => {
        await chrome.storage.local.set({
          whereToDisplayTranslatedText: "newLine",
          lineBreakMode: "smart",
          // #171: block button group display settings（控件族状态污染守卫）
          blockBtnGroupDisplay: "triggered",
          blockBtnGroupAlwaysStyle: "badge",
          blockBtnGroupShowOnHover: "yes",
          blockBtnGroupShowOnClick: "no",
          alwaysTranslateSites: [],
          alwaysTranslateLangs: [],
          alwaysTranslateSitesAI: [],
          alwaysTranslateLangsAI: [],
          neverTranslateSites: [],
          neverTranslateLangs: [],
        });
        // Plan 126: a Google 429 in one scenario must not start the next one
        // inside the persisted rate-limit cooldown.
        globalThis.__dualtranGoogleGate?.reset?.();
      })
      .catch((err) => console.warn(`[reset] chrome.storage 复位失败（忽略）: ${err.message}`));
  }

  // ── 2) sessionStorage：清 AI 标记（遍历所有存活页面，含扩展页）──
  const pages = context?.pages?.() ?? (page ? [page] : []);
  for (const p of pages) {
    await p
      .evaluate(() => {
        try {
          sessionStorage.clear();
        } catch (_) {
          /* about:blank / 受限上下文忽略 */
        }
      })
      .catch(() => {});
  }

  // ── 2b) sessionStorage（跨 origin 兜底，#173 实证）：若上个场景把共享页留在了
  // 其他 origin（例如把页面停在 options 页），步骤 2 只清到「当前 origin」——
  // 测试页 origin 的「AI 已译标记」（pageTranslator 的 getAiAppliedStorageKey）会
  // 存活，下个场景加载同一 URL 时自动恢复整页翻译（实测：selected-panel 单词格
  // 选区被污染 → 10s 超时）。这里把共享页导航回测试页、待其中可能触发的自动恢复
  // 翻译落定后，对该 origin 连清两次（最后一次紧贴离开，缩小恢复成功回写窗口）。
  if (page && !page.isClosed?.() && scope?.testPageUrl) {
    try {
      await page.goto(scope.testPageUrl, { waitUntil: "domcontentloaded" }).catch(() => {});
      await page.waitForTimeout(400);
      for (let i = 0; i < 2; i++) {
        await page
          .evaluate(() => {
            try {
              sessionStorage.clear();
            } catch (_) {
              /* ignore */
            }
          })
          .catch(() => {});
        await page.waitForTimeout(150);
      }
    } catch (err) {
      console.warn(`[reset] 测试页 origin sessionStorage 清除失败（忽略）: ${err.message}`);
    }
  }

  // ── 3) 页面回到中立态（避免下一个场景继承上一个场景的 DOM）──
  if (page && !page.isClosed?.()) {
    await page.goto("about:blank").catch(() => {});
  }
}

/**
 * 递归穿透 shadow root 查找单个元素（供外部复用）。
 * chrome://extensions 的 DOM 嵌套了多层 Shadow DOM。
 *
 * @param {Element|ShadowRoot} root - 起始根节点
 * @param {string} selector - CSS 选择器
 * @returns {Element|null} 找到的第一个元素，或 null
 */
export function queryShadow(root, selector) {
  const found = root.querySelector(selector);
  if (found) return found;
  const allElements = root.querySelectorAll("*");
  for (const el of allElements) {
    if (el.shadowRoot) {
      const result = queryShadow(el.shadowRoot, selector);
      if (result) return result;
    }
  }
  return null;
}

/**
 * 递归穿透 shadow root 查找所有匹配元素（供外部复用）。
 *
 * @param {Element|ShadowRoot} root - 起始根节点
 * @param {string} selector - CSS 选择器
 * @returns {Element[]} 找到的所有匹配元素数组
 */
export function queryShadowAll(root, selector) {
  const found = [...root.querySelectorAll(selector)];
  const allElements = root.querySelectorAll("*");
  for (const el of allElements) {
    if (el.shadowRoot) {
      found.push(...queryShadowAll(el.shadowRoot, selector));
    }
  }
  return found;
}

// ═══════════════════════════════════════════════════════════════
// 视觉捕获助手（V1, issue #67）
//
// 截图管道 + 动画静止等待。截图产物落 /tmp/e2e-shots/<scenario>/<id>.png，
// 由 CI artifact 上传（14 天）供 AI 视觉审查与失败取证使用。
// ═══════════════════════════════════════════════════════════════

/** 截图产物根目录（可用 E2E_SHOTS_DIR 覆盖，测试隔离用）。 */
export function shotsRootDir() {
  return process.env.E2E_SHOTS_DIR || "/tmp/e2e-shots";
}

/** 把任意字符串消毒成安全文件名片段（防路径逃逸）。 */
function sanitizeSegment(segment) {
  return String(segment).replace(/[^a-zA-Z0-9_-]/g, "-").replace(/^\.+/, "").replace(/\.+$/, "") || "unnamed";
}

/**
 * 等待页面视觉静止：连续 settleFrames 帧签名不变即视为静止。
 *
 * 签名 = 文档高度 + 滚动位置 + 已挂载动画/过渡元素计数 + 扩展 host 数量。
 * 覆盖 options.css 的 400ms transition 与页面内 Toastify 动画；超时后
 * 返回 { stable: false } 而不是抛错（截图仍然进行，报告里能看到未静止）。
 *
 * @param {import("playwright").Page} page
 * @param {{ timeoutMs?: number, settleFrames?: number, frameWaitMs?: number }} [opts]
 * @returns {Promise<{ stable: boolean, frames: number, elapsedMs: number }>}
 */
export async function waitForVisualStability(page, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 3_000;
  const settleFrames = opts.settleFrames ?? 2;
  const frameWaitMs = opts.frameWaitMs ?? 80;
  const startedAt = Date.now();
  let lastSignature = null;
  let identical = 0;
  let frames = 0;

  while (Date.now() - startedAt < timeoutMs) {
    let signature;
    try {
      signature = await page.evaluate(() => {
        const animations =
          (document.getAnimations ? document.getAnimations().length : 0) | 0;
        return [
          document.documentElement.scrollHeight,
          window.scrollY | 0,
          animations,
          document.querySelectorAll("[id^='dualtran-']").length,
        ].join("|");
      });
    } catch {
      // 页面导航中（execution context destroyed）——按签名变化处理
      signature = `err|${Date.now()}`;
    }
    frames++;
    if (signature === lastSignature) {
      identical++;
      if (identical >= settleFrames) {
        return { stable: true, frames, elapsedMs: Date.now() - startedAt };
      }
    } else {
      identical = 0;
    }
    lastSignature = signature;
    await page.waitForTimeout(frameWaitMs).catch(() => {});
  }
  return { stable: false, frames, elapsedMs: Date.now() - startedAt };
}

/**
 * 捕获一个视觉检查点截图。BEST-EFFORT 语义：截图自身失败返回 null 且
 * 绝不抛错（它常在场景失败路径里被调用，不能掩盖原始错误）。
 *
 * @param {import("playwright").Page} page
 * @param {string} id - 检查点 id（稳定、[a-z0-9-]+，见 visual-checks.mjs）
 * @param {{ scenario?: string, root?: string, stability?: boolean, fullPage?: boolean }} [opts]
 * @returns {Promise<{ id: string, scenario: string, path: string, capturedAt: string } | null>}
 */
export async function screenshotCheckpoint(page, id, opts = {}) {
  const scenario = sanitizeSegment(opts.scenario || "default");
  const safeId = sanitizeSegment(id);
  const root = opts.root || shotsRootDir();
  const dir = path.join(root, scenario);
  const filePath = path.join(dir, `${safeId}.png`);

  try {
    await fs.mkdir(dir, { recursive: true });
    if (opts.stability !== false) {
      await waitForVisualStability(page, opts.stabilityOpts || {});
    }
    await page.screenshot({
      path: filePath,
      fullPage: opts.fullPage === true,
      // 确定性（验收 2）：截图瞬间禁用 CSS 动画/过渡——否则 400ms
      // transition（options.css）会造成同构建两跑的像素级差异。
      animations: "disabled",
    });
    console.log(`[capture] ${path.relative(root, filePath)}`);
    return { id: safeId, scenario, path: filePath, capturedAt: new Date().toISOString() };
  } catch (err) {
    console.warn(`[capture] screenshot failed for "${safeId}" (best-effort, ignored): ${err.message}`);
    return null;
  }
}

/**
 * 场景失败时的最佳努力现场截图（V1, issue #67, VQ2 ①b 失败兜底）。
 *
 * 绝不抛错——原始场景错误优先；截图失败只留一行 warn。
 *
 * @param {{ page?: import("playwright").Page }} scope - setup 作用域
 * @param {string} scenarioName - 失败场景名（产物 failures/failure-<name>.png）
 * @returns {Promise<void>}
 */
export async function captureFailureShot(scope, scenarioName) {
  try {
    const page = scope?.page;
    if (!page || page.isClosed?.()) return;
    await screenshotCheckpoint(page, `failure-${scenarioName}`, { scenario: "failures" });
  } catch (shotErr) {
    console.warn(`[capture] failure shot for "${scenarioName}" failed (ignored): ${shotErr.message}`);
  }
}

// ═══════════════════════════════════════════════════════════════
// 浏览器启动 / 服务器管理
//
// 提供浏览器启动、静态页面服务器、Mock 服务器及两层 setup 函数。
// ═══════════════════════════════════════════════════════════════

/**
 * 使用 Playwright 启动持久化浏览器上下文并加载扩展。
 *
 * 关键配置：
 *   - --disable-extensions-except 和 --load-extension：加载指定扩展
 *   - --no-first-run：跳过首次运行向导
 *   - headless: false：扩展不支持 headless 模式（Chrome 限制）
 *   - 使用 Playwright 内置的 Chromium（非系统 Chrome），确保 Windows 兼容性
 *   - viewport 固定 1280×720 @ DSF=1：视觉截图产物可复现的前提（V1, issue #67）
 *   - recordVideo（E2E_VIDEO=1 时启用）：诊断模式的失败现场录像
 *
 * @returns {Promise<import("playwright").BrowserContext>} Playwright 浏览器上下文
 */
export async function launchExtensionBrowser() {
  const extDir = await prepareExtensionDir();
  // 视觉确定性（V1, issue #67）：显式 pin 视口与像素比，否则 xvfb 下窗口
  // 尺寸取决于 X server 配置，截图不可复现。
  const context = await chromium.launchPersistentContext("", {
    args: [
      `--disable-extensions-except=${extDir}`,  // 仅加载我们的扩展
      `--load-extension=${extDir}`,             // 从准备好的扩展目录加载（预授权 webNavigation）
      "--no-first-run",                                // 跳过 Chrome 首次运行向导
      "--no-default-browser-check",                    // 跳过默认浏览器检查
    ],
    headless: false, // Chrome 扩展必须在非 headless 模式下运行
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    // 诊断模式录像（VQ2 ②b）：Playwright 的 recordVideo 只能在启动时开/关，
    // 无法事后补录；默认关闭，E2E_VIDEO=1 时录制进 /tmp/e2e-videos。
    ...(process.env.E2E_VIDEO === "1"
      ? { recordVideo: { dir: process.env.E2E_VIDEO_DIR || "/tmp/e2e-videos", size: { width: 1280, height: 720 } } }
      : {}),
  });
  // 猴子补丁：将所有页面的 attachShadow({ mode: "closed" }) 强制改为 mode: "open"
  // 以便 Playwright 的 evaluate() 可以访问 shadow DOM 内部内容进行行为验证
  await context.addInitScript(() => {
    const orig = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function(init) {
      return orig.call(this, { ...init, mode: 'open' });
    };
  });
  return context;
}

/**
 * 启动本地静态 HTTP 服务器，托管 E2E 测试页面。
 *
 * 委托给 tests/shared/test-server-manager.mjs 的 startStaticServer()，
 * 统一与 MCP E2E 的静态服务器逻辑。
 *
 * Playwright 需要通过 HTTP（而非 file://）访问测试页面，
 * 因为 Chrome 扩展的 Content Script 只注入到 http/https 页面。
 *
 * @returns {Promise<{ server: http.Server, baseUrl: string }>} 服务器实例和基础 URL
 */
export async function startStaticTestPageServer() {
  return _startStaticServer();
}

/**
 * 启动 Mock LLM 服务器作为子进程。
 * 根据 mockServerConfig 决定启动哪个脚本（legacy 或 aimock）。
 *
 * 对于 aimock 模式，委托给共享模块的 startAimockServer()。
 * 对于 legacy 模式，保持原有子进程启动逻辑。
 *
 * @param {Object} mockServerConfig - Mock 服务器配置对象
 * @param {string} mockServerConfig.startScript - 启动脚本路径
 * @param {Object} [mockServerConfig.env] - 额外的环境变量
 * @param {number} [mockServerConfig.port] - 服务器端口
 * @returns {Promise<import("node:child_process").ChildProcess>} 子进程对象（最终需要 kill）
 */
export async function startMockServer(mockServerConfig) {
  // aimock 模式使用共享模块
  if (mockServerConfig.mode === "aimock" || mockServerConfig.port === 8788) {
    const result = await _startAimockServer(mockServerConfig.port || 8788);
    return result.process;
  }

  // legacy 模式保持原有逻辑
  const child = spawn("node", [mockServerConfig.startScript], {
    cwd: projectRoot,
    env: {
      ...process.env,            // 继承当前环境变量
      ...mockServerConfig.env,   // 覆盖 mock 专用变量（如端口号）
    },
    stdio: ["ignore", "pipe", "pipe"], // stdin 忽略，stdout/stderr 通过管道捕获
  });
  // 将子进程的输出管道到主进程（便于在终端看到 mock 服务器日志）
  child.stdout.on("data", (chunk) => process.stdout.write(chunk));
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  return child;
}

// ═══════════════════════════════════════════════════════════════
// 两层 setup 函数
//
// setupBasic() — 最小化 setup（无 Mock 服务器），用于不需要 AI 翻译的测试
// setupFull()  — 完整 setup（含 Mock 服务器），用于需要 AI 翻译的测试
// teardown()   — 统一资源清理
// ═══════════════════════════════════════════════════════════════

/**
 * 最小化 E2E 测试环境 setup。
 *
 * 启动静态页面服务器 + 浏览器扩展，不含 Mock LLM 服务器。
 * 适用于仅需 Google 翻译、按钮 UI、选项页等不涉及 AI 翻译的测试场景。
 *
 * @returns {Promise<{
 *   context: import("playwright").BrowserContext,
 *   page: import("playwright").Page,
 *   extensionId: string,
 *   serviceWorker: import("playwright").Worker,
 *   testPageUrl: string,
 *   verifyPageUrl: string,
 *   longPageUrl: string,
 *   dynamicContentPageUrl: string,
 *   staticServer: { server: http.Server, baseUrl: string },
 *   collector: ErrorCollector
 * }>} setup 作用域对象
 */
export async function setupBasic() {
  const collector = new ErrorCollector();
  const staticServer = await startStaticTestPageServer();
  const testPageUrl = `${staticServer.baseUrl}/test-page.html`;
  const verifyPageUrl = `${staticServer.baseUrl}/translation-verify-page.html`;
  const longPageUrl = `${staticServer.baseUrl}/long-page.html`;
  const dynamicContentPageUrl = `${staticServer.baseUrl}/dynamic-content.html`;
  const frPageUrl = `${staticServer.baseUrl}/translation-verify-page-fr.html`;
  const linkSourceUrl = `${staticServer.baseUrl}/link-source.html`;
  const linkTargetUrl = `${staticServer.baseUrl}/link-target.html`;
  const spaSourceUrl = `${staticServer.baseUrl}/spa-source.html`;
  const spaTargetUrl = `${staticServer.baseUrl}/spa-target.html`;
  const context = await launchExtensionBrowser();
  const page = context.pages()[0] || await context.newPage();
  collector.attachPage(page, "main");
  const extensionId = await findExtensionId(context, 30_000);
  const serviceWorker = await getExtensionServiceWorker(context, 30_000);
  collector.attachServiceWorker(serviceWorker);
  return { context, page, extensionId, serviceWorker, testPageUrl, verifyPageUrl, longPageUrl, dynamicContentPageUrl, frPageUrl, linkSourceUrl, linkTargetUrl, spaSourceUrl, spaTargetUrl, staticServer, collector };
}

/**
 * 完整 E2E 测试环境 setup。
 *
 * 启动 Mock LLM 服务器 + 静态页面服务器 + 浏览器扩展。
 * 适用于需要 AI 翻译的完整端到端测试场景。
 *
 * 通过参数或环境变量控制 mock 模式：
 *   - opts.mockMode = "legacy" → 使用传统 mock 服务器（端口 8787）
 *   - opts.mockMode = "aimock" → 使用 aimock 服务器（端口 8788）
 *   - BROWSER_E2E_MOCK_MODE 环境变量作为 fallback
 *
 * @param {{ mockMode?: string }} [opts] - 可选参数
 * @param {string} [opts.mockMode] - mock 模式（"legacy" | "aimock"），优先级高于环境变量
 * @returns {Promise<{
 *   context: import("playwright").BrowserContext,
 *   page: import("playwright").Page,
 *   extensionId: string,
 *   serviceWorker: import("playwright").Worker,
 *   testPageUrl: string,
 *   verifyPageUrl: string,
 *   longPageUrl: string,
 *   dynamicContentPageUrl: string,
 *   staticServer: { server: http.Server, baseUrl: string },
 *   mockServer: import("node:child_process").ChildProcess,
 *   mockServerConfig: Object,
 *   collector: ErrorCollector
 * }>} setup 作用域对象
 */
export async function setupFull(opts = {}) {
  const collector = new ErrorCollector();
  const { resolveMockModeConfig } = await import("./browser-e2e-config.mjs");
  const mockMode = opts.mockMode || process.env.BROWSER_E2E_MOCK_MODE || "aimock";
  const mockServerConfig = resolveMockModeConfig({
    projectRoot,
    mockMode,
  });
  const mockServer = await startMockServer(mockServerConfig);
  console.log(`Using mock mode: ${mockServerConfig.mode}`);
  await waitForServer(mockServerConfig.healthUrl);
  const staticServer = await startStaticTestPageServer();
  const testPageUrl = `${staticServer.baseUrl}/test-page.html`;
  const verifyPageUrl = `${staticServer.baseUrl}/translation-verify-page.html`;
  const longPageUrl = `${staticServer.baseUrl}/long-page.html`;
  const dynamicContentPageUrl = `${staticServer.baseUrl}/dynamic-content.html`;
  const frPageUrl = `${staticServer.baseUrl}/translation-verify-page-fr.html`;
  const linkSourceUrl = `${staticServer.baseUrl}/link-source.html`;
  const linkTargetUrl = `${staticServer.baseUrl}/link-target.html`;
  const spaSourceUrl = `${staticServer.baseUrl}/spa-source.html`;
  const spaTargetUrl = `${staticServer.baseUrl}/spa-target.html`;
  const context = await launchExtensionBrowser();
  const page = context.pages()[0] || await context.newPage();
  collector.attachPage(page, "main");
  const extensionId = await findExtensionId(context, 30_000);
  const serviceWorker = await getExtensionServiceWorker(context, 30_000);
  collector.attachServiceWorker(serviceWorker);
  return { context, page, extensionId, serviceWorker, testPageUrl, verifyPageUrl, longPageUrl, dynamicContentPageUrl, frPageUrl, linkSourceUrl, linkTargetUrl, spaSourceUrl, spaTargetUrl, staticServer, mockServer, mockServerConfig, collector };
}

/**
 * 统一资源清理函数。
 *
 * 依次关闭浏览器上下文、静态页面服务器和 Mock 服务器子进程。
 * 每个清理步骤都有独立的 try/catch，确保一个清理失败不会影响其他清理。
 *
 * @param {Object} scope - setup 函数返回的作用域对象
 * @param {import("playwright").BrowserContext} [scope.context] - 浏览器上下文
 * @param {{ server: http.Server, baseUrl: string }} [scope.staticServer] - 静态页面服务器
 * @param {import("node:child_process").ChildProcess} [scope.mockServer] - Mock 服务器子进程
 */
export async function teardown(scope) {
  if (scope.context) await scope.context.close().catch(() => {});
  if (scope.staticServer?.server) await new Promise((resolve) => scope.staticServer.server.close(resolve));
  if (scope.mockServer) scope.mockServer.kill("SIGTERM");
}

/**
 * Assert no duplicate <translated> elements per parent.
 * Each parent element should have at most 1 <translated> child, except that a
 * block split on source <br> boundaries legitimately yields up to
 * (source <br> count + 1) <translated> children (plan 145: both engines split
 * <br> lines into independent translation blocks).
 * Returns the total translated count for chaining.
 * @param {import("playwright").Page} page
 * @returns {Promise<number>} total translated element count
 */
export async function assertNoDuplicateTranslations(page) {
  const result = await page.evaluate(() => {
    const all = document.querySelectorAll("translated");
    // Group by DIRECT parent element (each content block should have at most 1
    // <translated>, or one per <br>-split line).
    const parentCount = new Map();
    all.forEach(t => {
      const p = t.parentElement;
      if (p) {
        parentCount.set(p, (parentCount.get(p) || 0) + 1);
      }
    });
    const duplicates = [];
    parentCount.forEach((count, p) => {
      // Count source <br> boundaries (exclude the layout <br> scaffold inside
      // <translated>).
      const sourceBrCount = p.querySelectorAll
        ? [...p.querySelectorAll("br")].filter(
            (br) => !br.classList.contains("dualtran-layout-br")
          ).length
        : 0;
      const allowed = Math.max(1, sourceBrCount + 1);
      if (count > allowed) {
        let desc = p.tagName.toLowerCase();
        if (p.id) desc = `#${p.id}`;
        else if (p.className) desc = `${p.tagName.toLowerCase()}.${String(p.className).split(/\s+/)[0]}`;
        duplicates.push([`${desc} (y=${p.getBoundingClientRect().top|0})`, count, allowed]);
      }
    });
    return { total: all.length, duplicates };
  });

  if (result.duplicates.length > 0) {
    throw new Error(
      `[DualTran Test] Duplicate translations detected: ${result.duplicates.map(([k, v, allowed]) => `${k}\u00d7${v} (max ${allowed})`).join(", ")}. ` +
      `Total: ${result.total}`
    );
  }
  return result.total;
}

export async function assertTranslationCount(page, minExpected) {
  const count = await page.evaluate(() => document.querySelectorAll("translated").length);
  if (count < minExpected) {
    throw new Error(
      `[DualTran Test] Expected at least ${minExpected} translated elements, but found ${count}`
    );
  }
  return count;
}

/**
 * Assert no duplicate translation elements in replaceOriginal mode.
 * Each .dualtran-result-container should have at most 1
 * .dualtran-aitranslatedtext-replacemode child.
 * Returns the total AI span count for chaining.
 * @param {import("playwright").Page} page
 * @returns {Promise<number>} total AI span count
 */
export async function assertReplaceOriginalNoDuplicates(page) {
  const result = await page.evaluate(() => {
    const containers = document.querySelectorAll(".dualtran-result-container");
    const allAiSpans = document.querySelectorAll(".dualtran-aitranslatedtext-replacemode");
    const duplicates = [];
    containers.forEach(c => {
      const count = c.querySelectorAll(":scope > .dualtran-aitranslatedtext-replacemode").length;
      if (count > 1) {
        let desc = c.tagName.toLowerCase();
        if (c.id) desc = `#${c.id}`;
        else if (c.className) desc = `${c.tagName.toLowerCase()}.${String(c.className).split(/\s+/)[0]}`;
        duplicates.push([`${desc} (y=${c.getBoundingClientRect().top|0})`, count]);
      }
    });
    return { total: allAiSpans.length, duplicates };
  });

  if (result.duplicates.length > 0) {
    throw new Error(
      `[DualTran Test] Duplicate replaceOriginal translations detected: ${result.duplicates.map(([k, v]) => `${k}\u00d7${v}`).join(", ")}. ` +
      `Total: ${result.total}`
    );
  }
  return result.total;
}

/**
 * Assert no duplicate translation elements, mode-aware.
 * Reads whereToDisplayTranslatedText config from the page and dispatches
 * to the appropriate assertion function.
 * @param {import("playwright").Page} page
 * @returns {Promise<number>} total translation element count
 */
export async function assertNoDuplicateTranslationElements(page) {
  const mode = await page.evaluate(() => {
    return window.__dualtran_test_config?.whereToDisplayTranslatedText || "newLine";
  });

  if (mode === "replaceOriginal") {
    return assertReplaceOriginalNoDuplicates(page);
  }
  return assertNoDuplicateTranslations(page);
}

// ═════════════════════════════════════════════════════════════════
// 集合完整性 oracle（issue #88, P3）
// ═════════════════════════════════════════════════════════════════

/**
 * 集合完整性断言（issue #88, P3）：列表/集合类 UI 必须同时断言
 *   1. 集合非空（count ≥ minCount）
 *   2. 每个成员都有非空、去重后非平凡的文本
 *   3. （可选）文本不在预期值集合之外 / 必含指定值
 *
 * 背景：#85 的首行空白逃逸的直接原因之一，是断言只验证「列表存在」而不验证
 * 「每项都有内容」——oracle 测的是存在性而非完整性。此 helper 把「每项非空」
 * 下沉为通用模式；`assertAllHaveNonEmptyText` 是 hotkeys H8、popup 语言下拉、
 * provider 列表等列表类 UI 的默认断言。
 *
 * 用法（页面上下文）：
 *   const r = await assertAllHaveNonEmptyText(page, {
 *     selector: "#KeyboardShortcuts .shortcut-row",
 *     labelSelector: ":scope > div",     // 可选：取行内某个子元素文本
 *     minCount: 1,
 *     label: "hotkeys list",
 *   });
 *
 * @param {import("playwright").Page} page - Playwright 页面对象
 * @param {Object} opts
 * @param {string} opts.selector - 成员选择器（容器内每个成员）
 * @param {string} [opts.containerSelector] - 容器选择器（缺省 = document）
 * @param {string} [opts.labelSelector] - 取成员内某子元素的 textContent（缺省 = 成员自身）
 * @param {number} [opts.minCount=1] - 最少成员数（0 允许空集合）
 * @param {string} [opts.label="collection"] - 报错信息中的集合名
 * @returns {Promise<{ count: number, texts: string[] }>}
 */
export async function assertAllHaveNonEmptyText(page, opts = {}) {
  const {
    selector,
    containerSelector = null,
    labelSelector = null,
    minCount = 1,
    label = "collection",
  } = opts;
  if (!selector) throw new Error("[assertAllHaveNonEmptyText] selector 必填");

  const result = await page.evaluate(({ selector, containerSelector, labelSelector }) => {
    const container = containerSelector ? document.querySelector(containerSelector) : document;
    if (!container) return { containerMissing: true, containerSelector };
    const members = [...container.querySelectorAll(selector)];
    const texts = members.map((el) => {
      const target = labelSelector ? (el.matches?.(labelSelector) ? el : el.querySelector(labelSelector)) : el;
      return (target?.textContent ?? "").trim();
    });
    return { containerMissing: false, count: members.length, texts };
  }, { selector, containerSelector, labelSelector });

  if (result.containerMissing) {
    throw new Error(`[set-completeness] ${label}: 容器 "${result.containerSelector}" 不存在`);
  }
  if (result.count < minCount) {
    throw new Error(
      `[set-completeness] ${label}: 成员数 ${result.count} < 期望最小 ${minCount}（选择器 "${selector}"）`
    );
  }
  const empty = result.texts.map((t, i) => (t === "" ? i : -1)).filter((i) => i >= 0);
  if (empty.length > 0) {
    // 只报前 20 个索引，避免巨大列表刷屏
    const shown = empty.slice(0, 20).join(", ");
    throw new Error(
      `[set-completeness] ${label}: ${empty.length}/${result.count} 个成员文本为空（索引 ${shown}${empty.length > 20 ? ", …" : ""}）`
    );
  }
  return { count: result.count, texts: result.texts };
}

/**
 * 断言下拉框/选择器的选项集合完整（issue #88, P3）：
 *   1. 选项数 ≥ minCount；
 *   2. 每项 text（或 value）非空；
 *   3. requiredValues（可选）必须全部存在（按 value 匹配）。
 *
 * @param {import("playwright").Page} page
 * @param {Object} opts
 * @param {string} opts.selectId - <select> 的 id
 * @param {number} [opts.minCount=1]
 * @param {string[]} [opts.requiredValues=[]] - 必须存在的 option value
 * @param {string[]} [opts.requiredText] - 必须出现的文本片段（可选）
 * @param {string} [opts.label]
 * @returns {Promise<{ count: number, values: string[] }>}
 */
export async function assertSelectOptionsComplete(page, opts = {}) {
  const { selectId, minCount = 1, requiredValues = [], label = selectId } = opts;
  if (!selectId) throw new Error("[assertSelectOptionsComplete] selectId 必填");

  const result = await page.evaluate(({ selectId }) => {
    const sel = document.getElementById(selectId);
    if (!sel) return { missing: true };
    const options = [...sel.querySelectorAll("option")];
    return {
      missing: false,
      count: options.length,
      values: options.map((o) => o.value),
      texts: options.map((o) => (o.textContent ?? "").trim()),
    };
  }, { selectId });

  if (result.missing) {
    throw new Error(`[set-completeness] ${label}: <select id="${selectId}"> 不存在`);
  }
  if (result.count < minCount) {
    throw new Error(`[set-completeness] ${label}: 选项数 ${result.count} < 期望最小 ${minCount}`);
  }
  const emptyTexts = result.texts.map((t, i) => (t === "" ? i : -1)).filter((i) => i >= 0);
  if (emptyTexts.length > 0) {
    throw new Error(
      `[set-completeness] ${label}: ${emptyTexts.length}/${result.count} 个选项文本为空（索引 ${emptyTexts.slice(0, 20).join(", ")}）`
    );
  }
  const missingValues = requiredValues.filter((v) => !result.values.includes(v));
  if (missingValues.length > 0) {
    throw new Error(`[set-completeness] ${label}: 缺少必需值 [${missingValues.join(", ")}]`);
  }
  return { count: result.count, values: result.values };
}

/**
 * Read the three-state classification of a host component on the page.
 *
 * Shared classifier (S2, issue #49): `absent` (no host at all) / `shell`
 * (host present but no shadowRoot — Turbo snapshot cloneNode artifact) /
 * `healthy` (host with shadowRoot). Mirrors the established classifier in
 * navigation-recovery.mjs Scene 6 and real-site-verify.mjs step 9.
 *
 * @param {import("playwright").Page} page
 * @param {"floating"|"singleton"} component
 * @returns {Promise<{count: number, state: "absent"|"shell"|"healthy", hasButtons: boolean, hostFound: boolean}>}
 */
export async function readHostState(page, component) {
  const hostId = hostSelectorFor(component);
  return page.evaluate(classifyHostStateInPage, hostId);
}

/**
 * Inject a failure state for a persistent host component (S2, issue #49).
 *
 * Injection method (from the 8th bug diagnosis): produce the failure DOM
 * SHAPE directly instead of replaying a multi-step navigation journey —
 * an order of magnitude faster, and the trigger under test is poked
 * explicitly afterwards.
 *
 * Injection semantics (DOM shape):
 *   - absent    : remove every host copy.
 *   - detached  : remove the host (DOM-identical to absent — the handle
 *                 difference, null vs stale JS reference, cannot be
 *                 injected from the page; that dimension lives in the
 *                 jsdom unit layer by design).
 *   - shell     : cloneNode(true) replaceWith — real Turbo snapshot
 *                 semantics (shadow root is NOT cloned). Do NOT use
 *                 remove+recreate: the missing shadowRoot is the very
 *                 thing that makes a shell pass existence checks.
 *   - duplicate : cloneNode(true) append after the healthy host
 *                 (healthy-first; the flavor that used to survive
 *                 indefinitely), or before it with order="shell-first".
 *
 * Returns the post-injection classification so the caller can assert the
 * injected shape before proceeding.
 *
 * @param {import("playwright").Page} page
 * @param {"floating"|"singleton"} component
 * @param {"absent"|"detached"|"shell"|"duplicate"} state
 * @param {{order?: "healthy-first"|"shell-first"}} [opts]
 * @returns {Promise<{count: number, state: "absent"|"shell"|"healthy"}>} post-injection classification
 */
export async function injectHostState(page, component, state, opts = {}) {
  const hostId = hostSelectorFor(component);
  const order = opts.order === "shell-first" ? "shell-first" : "healthy-first";

  return page.evaluate(injectHostStateInPage, { id: hostId, state, order });
}

/**
 * Assert the tri-state classification of a persistent host component (S4, issue #53).
 *
 * Wraps readHostState with an assertion matrix over the three meaningful
 * states (absent / shell / healthy). A two-state `exists` boolean cannot
 * distinguish a Turbo snapshot shell (host present, shadow root absent)
 * from a functional host — exactly how the Scene 3 false-green survived.
 * `"healthy"` additionally requires hasButtons (component-aware readiness:
 * floating needs btnOriginal/btnGoogle/btnAi; singleton needs
 * .dualtran-btn-group).
 *
 * Semantics:
 *   - "healthy" : state === "healthy" && hasButtons === true
 *   - "shell"   : state === "shell" (hasButtons structurally false, unchecked)
 *   - "absent"  : state === "absent"
 *   - "any"     : state/hasButtons unchecked (opts.count still enforced)
 *   - opts.count: assert exact replica count (e.g. 1 to enforce convergence)
 *
 * On failure, throws with the full classification JSON + optional label.
 * Returns the classification object so callers can reuse it (logging,
 * downstream reads).
 *
 * @param {import("playwright").Page} page
 * @param {"floating"|"singleton"} component
 * @param {"healthy"|"shell"|"absent"|"any"} expected
 * @param {{count?: number, label?: string}} [opts]
 * @returns {Promise<{count: number, state: "absent"|"shell"|"healthy", hasButtons: boolean, hostFound: boolean}>}
 */
export async function assertHostState(page, component, expected, opts = {}) {
  const state = await readHostState(page, component);
  const label = opts.label ? `[${opts.label}] ` : "";
  const detail = JSON.stringify(state);

  if (typeof opts.count === "number" && state.count !== opts.count) {
    throw new Error(
      `${label}assertHostState: host "${component}" count mismatch — expected count=${opts.count}, got ${detail}`
    );
  }

  if (expected === "any") return state;

  if (expected === "healthy") {
    if (state.state !== "healthy") {
      throw new Error(
        `${label}assertHostState: host "${component}" expected healthy, got ${detail} ` +
          `(shell = host leaked from Turbo cloneNode snapshot, shadow root not cloned)`
      );
    }
    if (!state.hasButtons) {
      throw new Error(
        `${label}assertHostState: host "${component}" is healthy but hasButtons=false — ${detail}`
      );
    }
    return state;
  }

  if (state.state !== expected) {
    throw new Error(
      `${label}assertHostState: host "${component}" expected ${JSON.stringify(expected)}, got ${detail}`
    );
  }
  return state;
}

/** Pure predicate shared by assertHostState / waitForHostState (no page access). */
function hostStateMatches(state, expected, count) {
  if (typeof count === "number" && state.count !== count) return false;
  if (expected === "any") return true;
  if (expected === "healthy") return state.state === "healthy" && state.hasButtons === true;
  return state.state === expected;
}

/**
 * Poll readHostState until the expected tri-state classification appears (S4, issue #53).
 *
 * The wait counterpart of assertHostState. Sites that previously waited on
 * `!!document.getElementById(host)` now wait on a HEALTHY host: a shell
 * appearing on the hover path is a failure state and must time out rather
 * than silently pass. Polling tolerates the millisecond-scale creation gap
 * between <translated> entering the DOM and the host being created in a
 * later async batch.
 *
 * On timeout, throws with the last observed classification JSON.
 *
 * @param {import("playwright").Page} page
 * @param {"floating"|"singleton"} component
 * @param {"healthy"|"shell"|"absent"|"any"} [expected="healthy"]
 * @param {{count?: number, timeoutMs?: number, pollMs?: number, label?: string}} [opts]
 * @returns {Promise<{count: number, state: "absent"|"shell"|"healthy", hasButtons: boolean, hostFound: boolean}>} last (matching) classification
 */
export async function waitForHostState(page, component, expected = "healthy", opts = {}) {
  const timeoutMs = typeof opts.timeoutMs === "number" ? opts.timeoutMs : 10000;
  const pollMs = typeof opts.pollMs === "number" ? opts.pollMs : 200;
  const label = opts.label ? `[${opts.label}] ` : "";
  const start = Date.now();
  let last = null;

  while (Date.now() - start < timeoutMs) {
    last = await readHostState(page, component);
    if (hostStateMatches(last, expected, opts.count)) return last;
    await page.waitForTimeout(pollMs);
  }

  last = await readHostState(page, component);
  if (hostStateMatches(last, expected, opts.count)) return last;
  throw new Error(
    `${label}waitForHostState timed out after ${timeoutMs}ms — expected ${JSON.stringify(expected)}` +
      (typeof opts.count === "number" ? ` with count=${opts.count}` : "") +
      `, last observed: ${JSON.stringify(last)}`
  );
}

/**
 * Dump the floating UI store's change log (plan 30 / D6; extracted from
 * floating-btn-three-state.mjs in plan 40 part C / #141 so EVERY
 * highlight/SSOT assertion failure names the writer that moved the highlight
 * — first-responder evidence for state-desync bugs: the store is the SSOT,
 * and "which writer" is the first question for a state failure).
 *
 * Never throws (a dump failure must not mask the original assertion error).
 */
export async function dumpUiStateLog(serviceWorker, pageUrl, label) {
  try {
    const log = await sendMessageToTab(serviceWorker, pageUrl, {
      action: "getFloatingUiStateLog",
    });
    console.log(`  [${label}] uiStateStore change log (last entries first):`);
    for (const entry of (log || []).slice(-12).reverse()) {
      console.log(
        `    - ${entry.source}: ${JSON.stringify(entry.patch)} ` +
          `→ before=${JSON.stringify({ highlight: entry.before?.highlight, intervention: entry.before?.intervention, aiModeActive: entry.before?.aiModeActive, aiRenderState: entry.before?.aiRenderState, pageLanguageState: entry.before?.pageLanguageState })} ` +
          `after=${JSON.stringify({ highlight: entry.after?.highlight, intervention: entry.after?.intervention, aiModeActive: entry.after?.aiModeActive, aiRenderState: entry.after?.aiRenderState, pageLanguageState: entry.after?.pageLanguageState })}`
      );
    }
  } catch (dumpErr) {
    console.log(`  [${label}] change-log dump failed: ${dumpErr.message}`);
  }
}

/**
 * Page-context visible-truth reader (plan 40 part C / #141, E2E v3).
 *
 * Serialized into page.evaluate — keep it dependency-free. Mirrors the
 * jsdom-side tests/shared/visible-block-truth.mjs classification for the two
 * block shapes (newLine dual-span / replaceOriginal node-carried) but for ALL
 * visible blocks at once, because the E2E assertion asks a page-level
 * question: "what engine's text is the user actually seeing?"
 *
 * `none` blocks (no visible translation span and no node text) are excluded
 * from the verdict by the caller; this reader reports raw modes only.
 */
export function readVisibleTruthInPage() {
  const isVisible = (el) => {
    if (!el) return false;
    if (el.style && el.style.display === "none") return false;
    if (el.style && el.style.visibility === "hidden") return false;
    let node = el;
    while (node && node.style) {
      if (node.style.display === "none") return false;
      node = node.parentElement;
    }
    return true;
  };

  const blocks = [];
  const seen = new Set();
  for (const el of document.querySelectorAll("translated, [data-dualtran-block]")) {
    if (seen.has(el)) continue;
    seen.add(el);
    if (el.isConnected === false) continue;

    const googleSpan = el.querySelector(".dualtran-google");
    const aiSpan = el.querySelector(".dualtran-ai, .dualtran-aitranslatedtext-replacemode");
    const googleVisible = !!googleSpan && isVisible(googleSpan) && !!(googleSpan.textContent || "").trim();
    const aiVisible = !!aiSpan && isVisible(aiSpan) && !!(aiSpan.textContent || "").trim();
    const containerVisible = isVisible(el);

    let visibleMode;
    if (!containerVisible) visibleMode = "original";
    else if (aiVisible) visibleMode = "ai";
    else if (googleVisible) visibleMode = "google";
    else if (googleSpan) visibleMode = "original";
    else visibleMode = "none";

    blocks.push({ visibleMode });
  }
  return blocks;
}

/**
 * Assert UI state matches engine state (A2 — state consistency invariant).
 *
 * Reads pageTranslator's live state (via the content script's exposed
 * getState) and the floating button's highlight, and asserts they agree:
 *   - engine pageLanguageState === "original" → Original highlighted
 *   - engine pageLanguageState === "translated" + AI flow started
 *     (aiRenderState !== "idle" && aiModeActive) → AI highlighted
 *   - engine pageLanguageState === "translated" + otherwise → Google highlighted
 *
 * This is the cross-module consistency check that would have caught the
 * SPA back-nav highlight bug (PR #23): the page was translated but the
 * rebuilt button group highlighted Original.
 *
 * @param {import("playwright").Page} page
 * @param {Object} [opts] — { expectTranslated: boolean } to assert the page
 *   is in the expected language state before checking highlight.
 */
export async function assertUiStateMatchesEngine(page, serviceWorker, opts = {}) {
  const highlight = await page.evaluate(() => {
    const host = document.getElementById("dualtran-floating-btn-host");
    const root = host?.shadowRoot || null;
    const read = (id) => {
      const el = root?.getElementById(id) || null;
      return !!el?.classList.contains("dualtran-floating-btn-active");
    };
    return {
      original: read("btnOriginal"),
      google: read("btnGoogle"),
      ai: read("btnAi"),
    };
  });

  // Query the engine's live state through the content script message
  // handler (getCurrentUiState) — the same state the floating button
  // initializes from on rebuild.
  const engine = await sendMessageToTab(serviceWorker, page.url(), {
    action: "getCurrentUiState",
  });

  if (!engine || typeof engine.pageLanguageState !== "string") {
    throw new Error(
      `[DualTran Test] Could not read engine state via getCurrentUiState: ${JSON.stringify(engine)}`
    );
  }

  // Plan 30 / Q5b: PRIMARY assertion — the actual highlight must equal the
  // INTENT SSOT (uiStateStore.highlight, the single source every writer
  // (click / intent event / derivation) lands in). The engine-derivation
  // remains as the fallback verdict when the store query is unavailable
  // (older builds) — derivation and SSOT must agree except inside a
  // latched divergence window, which IS the legal midstate the model allows.
  const storeState = await sendMessageToTab(serviceWorker, page.url(), {
    action: "getFloatingUiState",
  });

  let expected;
  if (storeState && typeof storeState.highlight === "string") {
    expected = storeState.highlight;
    const { pageLanguageState, aiRenderState, aiModeActive } = engine;
    const derived = pageLanguageState === "translated"
      ? (aiRenderState !== "idle" && aiModeActive ? "ai" : "google")
      : "original";
    // Divergence is legal ONLY while the intent latch is set (explicit intent
    // awaiting derivation catch-up). Without the latch, SSOT must equal the
    // derivation — otherwise a writer is out of the model.
    if (expected !== derived && !storeState.intervention) {
      throw new Error(
        `[DualTran Test] SSOT/derivation divergence without latch: ` +
        `store=${JSON.stringify(storeState)}, engine=${JSON.stringify(engine)}, derived=${derived}`
      );
    }
  } else {
    const { pageLanguageState, aiRenderState, aiModeActive } = engine;
    const aiFlowStarted = aiRenderState !== "idle" && aiModeActive;
    expected = pageLanguageState === "translated"
      ? (aiFlowStarted ? "ai" : "google")
      : "original";
  }

  if (opts.expectTranslated && engine.pageLanguageState !== "translated") {
    throw new Error(
      `[DualTran Test] Expected page translated, engine says ${engine.pageLanguageState}`
    );
  }

  const actual = highlight.ai ? "ai" : highlight.google ? "google" : "original";
  if (actual !== expected) {
    await dumpUiStateLog(serviceWorker, page.url(), "assertUiStateMatchesEngine/highlight");
    throw new Error(
      `[DualTran Test] State consistency violation: engine=${JSON.stringify(engine)}, ` +
      `expected highlight=${expected}, actual=${actual}`
    );
  }

  // ── v3 (plan 40 part C / #141): visible-truth cross-check ──
  // "The highlight is right but the page visibly shows the other engine's
  // text" was the display-side half of #134 that no assertion could see.
  // Sampling is only legal when the state is SETTLED: plan-30 lists exactly
  // two legal "highlight ≠ visible" midstates — AI in flight (aiRenderState
  // "loading": highlight ai, page still shows Google + spinner) and AI failed
  // (aiRenderState "error": highlight ai + ⚠ while the page keeps Google
  // text). Everything else must agree, including AI success (highlight ai,
  // page shows AI text — the #134 case where BOTH were wrong together).
  // The check demands the settled premise and ≥3 definitive blocks, and
  // fails loudly (never vacuous-passes) when the premise is not met.
  if (opts.expectVisible === true) {
    if (engine.pageLanguageState !== "translated") {
      throw new Error(
        `[DualTran Test] expectVisible requires a translated page, engine says ${engine.pageLanguageState}`
      );
    }
    // Bounded settle wait: the AI flow may still be flagged "loading" for a
    // moment after its text arrived (onFinished races the DOM write). Poll
    // engine state up to 8s; a flow stuck in loading/error BEYOND the window
    // fails loudly (legal midstates must not be sampled, and a permanently
    // loading flow is itself a defect worth flagging here).
    const settleDeadline = Date.now() + 8_000;
    let settledEngine = engine;
    while (
      (settledEngine.aiRenderState === "loading" || settledEngine.aiRenderState === "error") &&
      Date.now() < settleDeadline
    ) {
      await new Promise((r) => setTimeout(r, 400));
      settledEngine = await sendMessageToTab(serviceWorker, page.url(), {
        action: "getCurrentUiState",
      });
    }
    if (settledEngine.aiRenderState === "loading" || settledEngine.aiRenderState === "error") {
      throw new Error(
        `[DualTran Test] expectVisible: AI flow still ${settledEngine.aiRenderState} after 8s — ` +
        `plan-30 legal midstates must be transient; a stuck flow is a defect`
      );
    }
    const blocks = await page.evaluate(readVisibleTruthInPage);
    const definitive = blocks.filter((b) => b.visibleMode === "google" || b.visibleMode === "ai");
    if (definitive.length < 3) {
      throw new Error(
        `[DualTran Test] expectVisible needs >=3 visible blocks with a definitive mode, found ${definitive.length} ` +
        `(blocks=${blocks.length}, modes=${JSON.stringify(blocks.map((b) => b.visibleMode))})`
      );
    }
    const sampled = definitive.slice(0, 10);
    const expectedVisible = expected;
    const mismatched = sampled.filter((b) => b.visibleMode !== expectedVisible);
    if (mismatched.length > 0) {
      await dumpUiStateLog(serviceWorker, page.url(), "assertUiStateMatchesEngine/visible");
      throw new Error(
        `[DualTran Test] Visible-truth cross-check FAILED: highlight=${expectedVisible} but ` +
        `${mismatched.length}/${sampled.length} visible blocks show the other mode ` +
        `(modes=${JSON.stringify(sampled.map((b) => b.visibleMode))})`
      );
    }
  }
}
