# AGENTS.md — DualTran 协作者铁律

此文件对任何在本仓库工作的 agent/协作者生效（Claude Code、其他 AI 工具、人类协作者）。CLAUDE.md 和 AGENTS.md 是完整规则，此文件是不可违反的铁律子集。

## 宿主一致性铁律（最高优先级，2026-11-11，SPEC v2）

任何翻译/设置 UI 改动必须满足五条产品规则（完整规范：`host-conformance/SPEC.md`，
校验器 `scripts/conformance/validate.mjs`）：

1. 目标语言、AI provider、AI model 三处一律选择器（禁止让用户输语言代码/provider id/model id）。
2. **provider 列表 = 内建 + models.dev 合并成单一字母序列表**；禁止 divider / disabled 分隔项 / `──── More ────`；别名去重；自定义 provider 最后。model 列表按 provider 联动、按标签排序，自定义 model 最后。
3. endpoint 的 **value**（不是 placeholder）随 provider 自动带入，用户改过的值不被覆盖。
4. 推理强度默认哨兵 `lowest`，请求前解析 `none → minimal → low`，模型未声明则不发参数。
5. 界面文字全部走 i18n（38 locale 键齐；平台上限只能写进 `conformance.json` 的 `platformLimits` 并给证据）。

**门禁**：改设置 UI 后必须 `npm run conformance`（先跑 12 个内置反例，再校验真实控件），并随 PR 更新 payload 测试；禁止删除断言来“修绿”。新宿主没有 `conformance.json` + payload + CI job 不得发版。旧的「内建 → 分隔 → models.dev」分组已被 2026-11-11 用户口径废止，不要恢复。

## Git 提交铁律

**代码改动完成后，应提交github。
**所有 git message 统一使用英文**（commit message、PR 标题、PR 正文）。禁止中文 commit message。仓库文档（CLAUDE.md / 计划文档）可用中文，但 git 历史必须全英文。

## 并发会话铁律（2026-12-10）

本机可能同时跑多个 agent 会话（Hermes TUI/dashboard/desktop、Codex、Claude Code）。跨会话**没有任何文件锁**：共用工作树里一个会话的 `git checkout/stash/reset` 会静默吃掉另一个会话未提交的改动。

1. **改码前先看有没有别人**：`~/.hermes/scripts/session-worktree.sh status <repo>` 列出同仓库的活跃会话（cwd 命中为准，最近消息里出现仓库路径为提示）。
2. **并行改码必须隔离**：`~/.hermes/scripts/session-worktree.sh new <repo> <slug>` 在 `/root/DualTran-wt/` 下建独立 worktree（分支 `session/<slug>`），不要两个会话共用同一个工作树；用完 `session-worktree.sh rm <repo> <path>`。
3. **共用工作树时**：改前 `git status` 必须干净；禁止用 `git stash` / `checkout` / `reset --hard` 清理别人的改动，脏文件先提交或先问归属。
4. **家用节点串行**：在 home node 上跑任务一律走 `scripts/home-node/node-task.sh`（内部 flock，忙时退出码 75，可 `NODE_TASK_WAIT=<秒>` 排队；只读检查用 `probe`），不要直接 `ssh dual-home node ...` 开跑。
5. **节点浏览器只复用不抢杀**：取浏览器一律 `scripts/home-node/chrome.sh up`（活着就 REUSE；`stop` 只在 9223 不响应时才清理僵死进程）。禁止 kill-and-relaunch。

违反后果：文件被覆盖、节点上两个任务互杀浏览器、E2E 证据串台。

## 状态架构铁律（最高优先级）

1. **SSOT（单一事实源）**：UI 状态（`highlight` / `displayMode` / `intervention` / `googleInFlight` / `aiInFlight`）唯一事实源是 `src/contentScript/uiStateStore.js`。**禁止在闭包/组件内持有状态副本**，禁止裸赋值（`highlight = ...` / `displayMode = ...`），所有变更必须走 `setState()`。
2. **重建派生**：任何跨 SPA 导航/重建（`show()`/`resetForRebuild`）的 UI 初始化，必须从引擎状态派生（`getState()` → `resolveInitialUiState`），**禁止硬编码初始值**。
3. **事件是通知不是查询**：UI 不能只依赖事件（`onXxxChange`）知道状态——事件只在状态变化时触发。必须有查询路径（`getState()`）。
4. **状态机合法表**：状态转换必须合法（见 `uiStateStore` 状态机），非法转换（如页面原文时 AI 高亮）必须被拒绝并告警。
5. **Watchdog 边界**：引擎驱动状态不一致时必须自愈；**用户选择（`intervention=true`）不得被纠正**。

## 测试铁律

1. **测试先行**：bug 修复必须先写复现测试（RED），修复到 GREEN 后才能提交。无测试的修复 = 未完成。
2. **生命周期矩阵**：任何 UI 状态改动必须测试跨重建/跨导航的状态保持（A1 矩阵）。
3. **一致性断言**：任何翻译/恢复/导航相关测试必须附带 UI 状态与引擎状态一致断言（`assertUiStateMatchesEngine`）。
4. **全量验证**：push 前必须 `npm test`（全量 vitest）+ `npm run build` + 5 个 lint 脚本 + E2E（`xvfb-run -a`）。

## 代码铁律

1. **精确补丁**：只用 patch 工具 + 精确上下文。禁止 sed/awk 批量替换（历史上有 3 次事故）。
2. **i18n**：`src/` 下所有字符串必须走 i18n（`_locales/`），且每个 locale 值必须是真翻译（非英文镜面 + 账本锚定当前 en；plan 65），注释必须纯英文（CI hard failure）。
3. **规则落档**：任何新规则/新教训必须写入根 `CLAUDE.md`  和 AGENTS.md 或 `tests/CLAUDE.md` 或 dualtran-extension skill，禁止只存在口头/临时记忆中。

## i18n 机制表（spec 47 + plan 65 —— 写文案前查这 7 通道）

| 通道 | 守卫 | 正确姿势 | 陷阱 |
|---|---|---|---|
| 写点（JS） | `check-i18n-writes.js`（CI + pre-push） | 写点经 `getMessageWithFallback`（content-script）/ `i18nOrDefault`（options） | 自写 `typeof chrome` / `chrome &&` 守卫会挂 platform-probe lint 硬失败；`||` 右侧英文仅限「runtime 缺失」最后兜底 |
| 运行时 | `i18n-sentinel.mjs`（E2E 五面哨兵） | 新面接入哨兵；放行三层：自动派生 > `data-i18n-exempt` > register | register 条目必须命中且带理由（stale 报告点名）；跑 E2E 前必 `npm run build` |
| 静态完整性 | `i18nCompleteness.test.js` | 新键与 en 键集平行（i18n:check） | 占位符 token 按名对齐（顺序自由）、映射镜像 en；legacy 字面值样式被冻结 |
| 译者描述 | `i18nDescriptions.test.js` | 新 en 键必带 `description` | 冻结清单只缩：键补了描述必须从清单摘除 |
| 同步管线 | `sync-locales.js`（`i18n:sync` / `i18n:check`） | 缺键英文填充仅限 allowlist 品牌键；其余缺键硬失败 → `i18n:translate` | 旧 `i18n:apply` / `i18n:verify` 已删（依赖从未存在的文件） |
| 真翻译（L4） | `check-i18n-translations.js`（pre-push + CI 硬失败） | 写文案后的落地：`npm run i18n:translate` 全 37 语言真翻译；改 en → 工具报 stale → 重译或复核 restamp | 品牌/合法同形走 allowlist（带理由，失效即红）；手工改任意语言译文不受限；账本 `i18n-translation-ledger.json` 锚定 en 版本 |
| manifest | `manifestValidation.test.js` | 可本地化头字段走 `__MSG_` | description 变更影响 chrome://extensions 卡片文案 |

## 诊断铁律（状态 bug）

1. 先用 `uiStateStore.dumpLog()` 回溯状态变更历史——**禁止直接改代码盲猜**。
2. 对照 skill「状态同步失败模式清单」（M1-M5）定位模式。
3. 修复后补：生命周期矩阵测试 + 一致性断言 + 防呆 lint。

## 平台铁律（Windows / Linux 双宿主机）

1. **E2E 必须在交互会话里跑**：SSH 会话没有窗口站，有头 Chrome 直接以 `0x80000003` 退出（`Invalid file descriptor to ICU data`）。Windows 上用计划任务投递：`schtasks /Create /TN … /IT` + `schtasks /Run`，跑完删除。
2. **E2E 前必须 `npm run build`**：`dist/chrome` 不存在时全部场景 fatal（ENOENT）。
3. **Playwright 浏览器版本必须与 `node_modules/playwright` 对齐**：错位报 `Executable doesn't exist at …chromium-NNNN`，跑 `npx playwright install chromium`。
4. **clone 后立刻 `git config core.autocrlf false` 再重置索引**：默认 CRLF 会让锚串类测试（`certCases` / `checkIntentGates` / `mockFidelity`）全红——不是代码问题。
5. **断言不得依赖界面语言**：UI 有 38 个 locale，写死英文词的正则在 zh-CN 机器上必然假红。就绪信号用属性标记（如 `data-dualtran-popup-ready`），语言名用 i18n 模板（`chrome.i18n.getMessage(key)` 不传参时占位符为空）比较，不要 grep 英文。

## 违反后果

- 违反状态架构铁律 → 状态 bug 复发（5 次历史事故的温床）
- 违反测试先行 → 用户明确禁止（历史教训：无测试推送被发怒）
- 违反精确补丁 → 代码损坏（历史上有 3 次批量替换事故）

---

参考：
- 完整规则：`CLAUDE.md`和`AGENTS.md`
- 测试规则：`tests/CLAUDE.md`
- 架构计划：`/root/DualTran-manage/08-ui-state-ssot-plan.md`
- 复盘分析：`/root/DualTran-manage/07-spa-highlight-bug-test-architecture-analysis.md`
