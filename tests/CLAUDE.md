# tests/CLAUDE.md

DualTran test directory. Uses **Vitest + jsdom** for unit/integration tests, **Playwright** for browser E2E tests, and **node tests/mcp-e2e/start-test-servers.js** for MCP E2E component-level quick verification.

---

## Running Tests

```bash
npm test                                        # run all vitest tests
npx vitest run tests/ai/                        # run a specific subdirectory
npx vitest run tests/ai/sseClient.test.js       # run a single file
npx vitest run --coverage                       # with coverage
npm run test:browser-e2e                        # browser E2E (aimock mock, port 8788)
npm run test:browser-e2e:aimock                 # same as above (backward-compatible alias)
```

---

## Directory Structure & Test Scope

```
tests/
├── ai/                  # AI-related modules: sseClient, mock server, provider registration/migration/adapter
├── background/          # Service Worker background logic (~75 test files, four-layer decomposition, see below)
├── contentScript/       # Content script UI: translation button states, SSE message parsing, page translator
├── options/             # Options page UI: AI model selection/refresh, provider sync/switch, dark mode
├── popup/               # Popup page: PDF detection, language switching, text translation
├── lib/                 # Core library: config, i18n, languages, platformInfo
├── services/            # Translation services: translation cache, Google Translate API
├── integration/         # Cross-module integration: config change flow, messaging, popup↔background, storage sync, translation pipeline
├── manifest/            # Static validation: manifest.json structure, build artifact integrity
├── static/              # Static validation: i18n completeness, package.json sanity, GitHub templates (#121)
├── scripts/             # Script config tests: browser-e2e-config parsing
├── util/                # Utility functions: language detection, word count
├── mock-server/         # Mock LLM server (see mock-server/CLAUDE.md)
├── mcp-e2e/             # MCP E2E test helper scripts (see §MCP E2E below)
├── fixtures/            # Test data (see §Fixtures below)
└── shared/              # Shared test infrastructure (test-server-manager.mjs)
```

---

## Translation Test Rules

### 翻译不变量清单（每次翻译操作后必须断言）

1. **【元素数量不变量】** 每个内容块最多有 1 个翻译输出元素
   - newLine: `parent.querySelectorAll(':scope > translated').length <= 1`
   - replaceOriginal: `container.querySelectorAll('.dualtran-aitranslatedtext-replacemode').length <= 1`
   - **判定规则：断言翻译成功的测试必须同时断言此不变量。缺少此断言的测试不得合并。**

2. **【时间稳定不变量】** 翻译完成后等待 ≥ 3 秒，DOM 结构不应变化
   - Soak 测试捕获 serial feedback loop（`isDynamicTranslating` guard 无法防止的类型）
   - E2E: `assertNoDuplicateTranslationElements(page)` → `sleep(5000)` → 再次断言

3. **【副作用不变量】** 翻译操作不应修改未被翻译的节点
   - 记录翻译前的非翻译节点集合，翻译 + soak 后断言集合不变

4. **【Observer 不变量】** 翻译输出不应被 MutationObserver 当作新内容
   - jsdom: 模拟 observer 拾取 → 断言 `getNewNodes()` 不含 DualTran 生成元素
   - 使用 `_isDualTranGeneratedNode(node)` 进行判定

### 模式对称性规则

**任何翻译行为测试（jsdom 或 E2E）必须同时覆盖 newLine 和 replaceOriginal 两种模式。如果只测了一种模式，PR 不得合并。**

- 使用 `assertNoDuplicateTranslationElements(page)`（模式感知，自动选择正确的断言策略）
- 替代旧的 `assertNoDuplicateTranslations(page)`（仅检查 `<translated>` 元素，对 replaceOriginal 无效）
- E2E 矩阵测试：`observer-feedback-loop.mjs` 覆盖 {newLine, replaceOriginal} × {showOriginal=yes, no}
- **行为级判定（#98 复发复盘）**：模式覆盖必须是**真实遍历**（`forEachDisplayMode(` / `DISPLAY_MODES` 枚举）——只提到模式名的**注释不算数**。`check-mode-symmetry.mjs` 去注释后判定；豁免须写在文件头，格式 `// mode-symmetry-allow: <理由>`。新增「存在性」式 lint 时，必须先写「纯注释样本 → 必须红」的自测格（声明级假绿的教训）。

### 内容更新通道一致性（Content-Update Channel Conformance，#98 复发复盘）

**「翻译后站点更新内容不被翻译」是一个多通道维度，禁止按站点/功能名枚举。任何此类修复必须在通道 SSOT 登记，并满足四方面门禁。**

- **SSOT**：`tests/shared/content-update-channels.mjs`。每通道必填 `id / mechanism / provenance（issue 号或真机捕获日期）/ status / simulator / scenarioRefs / unitRefs / canary`。`provenance` 必填——防「凭空机制」。
- **诊断入口**：收到「内容不翻译」报告的第一动作 = 把症状映射到通道 id → 定位 src 处理点 → 查该通道的「通道 × 显示模式」一致性格是否存在。**映射失败 = SSOT 缺通道 = 流程逃逸**，须补通道 + 补格 + 补模拟页，而不是再修一次个案。
- **四方一致（`check-content-update-channels.js` 强制，N1–N6）**：通道 ↔ 模拟页 `✅ 已模拟` 声明 ↔ 场景（行为级双模式遍历）↔ 单测引用，任一缺失即硬失败；豁免通道须带 `reason` + `upstreamImpact`。
- **oracle 三层**（`content-update-conformance.mjs`）：① 覆盖比例（译文区域 ≥ 0.5 × 展开后源长度）；② **通道证明 sentinel**（展开文本尾部唯一英文尾句：newLine 下源尾句必须保留且译文较基线增长 ≥ 0.5 × 尾句长度；replaceOriginal 下尾句必须从容器消失）；③ 陈旧排除 + 无重复 + soak 稳定。**负向对照格必备**（css-only-reveal 无突变时必须零变化）。
- **RED 校准顺序铁律**：先对**干净产物**确认新断言零误报（阴性），再对**缺陷产物**确认命中（阳性）。反序会把假阳性写进门禁。
- **修复覆盖对称性**：修复声明 N 个根因，就必须有 N 个可红的覆盖面（双模式都问）。「撤掉这半修复，哪条断言会红？」答不上来的半边 = 当场补格。
- **warn-as-terminal 禁令（家族 E 残余）**：产出声明性产物（截图/检查点/翻译轮询）的等待超时一律 throw；禁止 `capturing anyway` / `照拍` / `反正…继续` 措辞（`check-assertion-strength.js` 窄规则扫描，豁免标记 `capture-anyway-allow`）。
- **真机取证手续**：`scripts/record-mutations.mjs`（`--url= --seconds= --ua-profile=chrome-desktop`）录制突变分类，输出 JSON 供通道映射；bot 墙站点（x.com）须 client-hints 伪装（内置该 profile）。诊断脚本必须落地为可复用工具——不随调试会话死亡。

### 断言强度分级（Assertion Strength Ladder）

**任何测试断言必须无条件执行。禁止条件包裹 expect 的假绿模式。**

| 级别 | 模式 | 状态 | 规则 |
|---|---|---|---|
| L0 | 无断言 | ❌ 禁止 | 测试必须至少有一个断言 |
| L1 | 条件断言 `if (x) { expect(...) }` | ❌ 禁止 | 假绿模式，`check-assertion-strength.js` CI 强制 |
| L2 | 无条件断言 | ✅ 最低要求 | 功能测试标准 |
| L3 | 负向不变量断言 | ✅ 呈现测试要求 | 样式/呈现类测试必须达到 |
| L4 | computed style 断言（真实渲染） | ✅ E2E 要求 | 浏览器层验证 |

**豁免机制**：合法条件断言（可选字段验证、数据驱动分支、负向断言、条件测试注册）在 if 行或上一行加 `// assertion-strength-allow` 注释。

**CI 检查**：`node scripts/check-assertion-strength.js`（hard failure）。

### 样式断言分层（Style Assertion Layering）

**任何样式相关 bug 修复必须同时加 jsdom inline 断言 + E2E computed 断言。单层断言不满足要求。**

| 层 | 位置 | 断言方式 | 可靠性 | 用途 |
|---|---|---|---|---|
| 单元层 | jsdom | `el.style.color`（inline style） | 可靠 | 锁定代码行为 |
| 集成层 | E2E | `getComputedStyle(el).color` | 真实浏览器 | 锁定用户可见行为 |
| 视觉层 | E2E 截图 + AI 审查（V1, #67） | `visual-audit` 场景截图 → 清单审查 | 最真实 | 捕获布局/颜色/遮挡/截断类回归 |

**jsdom 假绿陷阱**：纯文本节点没有 `.style`，对 `textNode` 断言颜色必然通过。样式断言必须落在**元素节点**上（`<font>`、`<b>`、`<translated>` 等）。

### 视觉检查点（Visual Checkpoints，V1 issue #67）

**视觉层 = 确定性捕获（底座）+ AI 视觉审查（主轴）。** 程序化断言只能检查**已写出的**不变量；「没写断言的视觉异常」（错位/遮挡/截断/层次错乱）由本层兜底。

| 件 | 位置 | 作用 |
|---|---|---|
| 检查点清单 | `tests/browser-e2e/visual-checks.mjs` | 每个 checkpoint 的 `id` + `capture` 描述 + `expect[]` 判据 + `programmatic[]` + `mustDifferFrom[]`（SSOT） |
| 捕获场景 | `tests/browser-e2e/visual-audit.mjs` | 走完整用户旅程，每检查点 `screenshotCheckpoint(page, id)` 截图（静止等待后）+ 保真度硬断言 |
| 捕获助手 | `setup.mjs` → `screenshotCheckpoint` / `waitForVisualStability` / `resetScenarioState` | 产物落 `/tmp/e2e-shots/<scenario>/<id>.png`；失败兜底（best-effort） |
| 失败兜底 | `run-all.mjs` | 任何场景失败自动截 `failures/failure-<scenario>.png` |
| 场景隔离 | `setup.mjs` → `resetScenarioState` + `run-all.mjs` 场景循环边界 | 复位 storage + 清 sessionStorage（issue #75 污染根因） |
| 录像 | `E2E_VIDEO=1`（启动时开关） | 诊断模式，产物 `/tmp/e2e-videos`；无法事后补录 |
| 审查输入 | `scripts/visual-review.mjs` | 取产物（`--run <id>` 或 `--dir`）→ `visual-review-input.json` 供分析 |
| lint | `scripts/check-visual-checks.js` | 清单 ↔ 捕获**双向覆盖**；`expect[]` 非空；id 格式/唯一；**`programmatic` 断言双向覆盖**（规则 6） |
| 保真度门禁 | `scripts/check-visual-fidelity.mjs` | 声明的 `mustDifferFrom` 对不得渲染成同一状态（差异 < 0.1% = hard fail）；CI + `npm run check:visual-fidelity` |
| 效度演练 | `VISUAL_SELFTEST=inject` | 三种注入（遮挡/移位/隐藏）→ 分析必须命中；`clean` → 必须零误报 |

**规则：**
1. 新增/修改截图点必须同步更新 `visual-checks.mjs`（lint 强制双向覆盖）；`expect[]` 是审查判据，必须写清「该图应呈现什么」。
2. 悬停目标纪律沿用「Hover Target Fidelity」——截图前确保页面处于**真实指针可达**的状态。
3. **录制/截图产物不入库**（artifacts 生命周期管理）；清单文件是代码资产、入库、走 review。
4. **清单/捕获变更时必须演练一次效度对照**（`VISUAL_SELFTEST=inject` 阳性 + `clean` 阴性），结果贴对应 issue 评论。
5. **机械可判的 `expect[]` 必须下沉为程序化硬断言（`programmatic[]`）**（issue #75）。`expect[]` 由 AI 审查消费，而审查**无法让构建失败**；凡「元素计数 / 文本缺失 / 跨图差异」这类可机械判定的期望，必须在捕获场景里写成真断言，让 E2E 自己失败。声明的函数名必须在捕获该检查点的文件里有调用点（lint 规则 6a）；三个保真度关键检查点（`baseline-untranslated` / `after-google-translation` / `replace-original-mode`）**必须**至少声明一条（规则 6b）。
6. **声称「捕获不同状态」的检查点必须声明 `mustDifferFrom[]`**（issue #75）。`check-visual-fidelity.mjs` 会断言这些对不得渲染成同一状态。⚠️ 只声明**语义上必须不同**的对——有些检查点（如 `after-ai-translation` 与 `floating-three-state`）会**合法地收敛**到相同渲染，误声明会造成假阳性（已实证：干净 run 中两者逐字节相同）。阈值 0.1%（实测真实状态变化 ≥5.7%，#75 缺陷为 0.0000%）。
7. **确定性 ≠ 保真度**（issue #75 核心教训）。「同构建两跑 0 像素差」只证明可重复性，**不证明**某张截图拍到的就是它声明的那一刻。跨场景污染会让检查点拍到上一个场景的残留状态。诊断手法：对同一次运行的截图做 **sha256 交叉比对**——「不同检查点却字节相同」是保真度违规的强信号（肉眼逐张审查极易漏）。
8. **场景边界必须隔离**（issue #75）。22 个场景共享同一 page 与同一份 storage；新场景**不得依赖**前序场景的残留状态（`run-all.mjs` 已在每个场景前调 `resetScenarioState`）。若某场景需要特定前置，在场景内显式设置。

### 样式不变量（负向断言）

翻译操作不应：
- 改变未翻译节点的样式
- 应用配置外的颜色（replaceOriginal 模式不得应用 translatedColor/aiTranslatedColor）
- 改变原文节点的字体/大小/布局
- 给滚动容器（overflow-y auto/scroll）或视口高度应用外壳加 `unlimit-height`（见 CLAUDE.md「高度限制解除范围规则」；E2E `scroll-shell.mjs`）
- 把 **block 形态**的 `<translated>` 留在 grid 等压缩容器里成为被压缩的 flex/grid item（见 CLAUDE.md「译文块容器规则」/「双语对照换行排版规则」；flex 锚点走 inline 形态原地显示；E2E `translation-layout.mjs`）
- 为迁就译文块而修改站方容器的 className / inline style（只允许移动扩展自己的 `<translated>` 节点）

**规则：每个翻译成功测试必须至少一个负向断言。**

### 双语对照换行排版不变量（Bilingual Line-Break Layout，plan 145 / DUAA-17）

newLine 模式的 `<translated>` 有两种形态（判定与阈值见 CLAUDE.md「双语对照换行排版规则」）——测试按下列负向不变量锁定：

- **block 形态：** 外层 `<translated>` 的 `style.display === "inline"`（**禁止** `display:block`）；首子节点 `<br class="dualtran-layout-br">` + `.dualtran-layout-box`（`display:inline-block`、`margin:8px 0`、`padding:0`）；**禁止** `padding-top:4px` 残留。E2E computed：单行段落块高 64px、h2 88px；长译文 box 宽度 = 容器宽、短译文收缩、居中段 box 居中；styled 段继承字号/行高/颜色。
- **inline 形态（smart 短段；flex 锚点两模式）：** **无** `<br>`；`.dualtran-inline-gap` 文本 === `"\u00a0\u00a0"`；box `display:inline` 且无 margin；容器高度不增加。引擎 span 显示为 `"inline"`（**禁止** `"block"`）。
- **默认模式：** `lineBreakMode` 默认 `smart`（`DEFAULT_LINE_BREAK_MODE` 单源）；缺失值必须按 smart 解析（`tests/lib/lineBreakLayout.test.js` 断言 missing→smart；`pageTranslator.integration.test.js` 断言 unset 时短标签 inline；options/popup E2E 断言初始选中 Smart wrap）。专门断言 block 形态的用例必须显式 pin `lineBreakMode = "always"`，不得依赖默认值。
- **smart 边界矩阵（IT 实测，严格小于）：** `trimmed.length < 24 && trimmed.split("\n").length < 2 && trimmed.split(" ").length < 4` → inline；`>=24` 字符 / `>=4` 空格切词（NBSP 不切词）/ 含换行 → block；`display` 含 `flex` → 两模式都 inline。
- **分段边界（IT `Dl` parity，DUAA-17 后续）：** 站点把 `a`/`span`/`time` 样式化为 `flex`/`block` 时，每个字段必须成为独立 piece / `<translated>`（负向：卡片的标题、任务标题、编号、时间不得合并成一条译文；侧栏菜单译文必须留在自身 label span 内、**禁止**成为 flex 容器直接子项）；computed `display` 为 inline 级别（`inline/inline-block/inline-flex/inline-grid/inline-table/contents/ruby*/math`）或空值/`none` 不拆段（负向：行内标签段落不得过度拆分）；**文本类块标签**（`p`、`h1`–`h6`、`li`、`dt`、`dd`、`figcaption`、`blockquote`、`address`）必须按 computed display 判定——站点把 `h2`/`h1` 设为 `display:inline` 时，前面的 kicker 与标题必须合为一个 piece 且保持源文顺序（负向：kicker 译文不得作为独立 inline 块落在标题译文之后；`display:block` 的标题仍须拆开）；`<code>` 在 `<pre>` 外必须翻译、`<pre>` 内必须跳过；blockified 的 grid/flex 单元格各自持有 `<translated>`（grid/flex row **禁止**直接持有 `<translated>`），直接挂在 grid 容器上的文本仍由 141 迁移保护。参考 `tests/lib/lineBreakLayout.test.js`、`tests/contentScript/pageTranslator.integration.test.js`「IT block segmentation parity」与 E2E `translation-layout.mjs`。
- **迁移边界（141）：** inline 形态**禁止**被 `relocateTranslatedElementForLayout` 迁移（负向：留在原父元素）；block 形态在 grid 容器仍被迁出（正向）。
- **形态切换：** 重译短→长（或切换 lineBreakMode 后重译）必须 inline↔block 切换且保留 `.dualtran-google`/`.dualtran-ai` 节点身份与文本；旧扁平结构（直接子 span）迁移进 box。
- **replaceOriginal：** 不生成 `<translated>` / layout 结构（负向）。
- **参考实现：** `tests/lib/lineBreakLayout.test.js`（含 `isBlockBoundaryDisplay`）、`tests/contentScript/translatedLayout.test.js`、`tests/contentScript/bilingualLayout.aiUiState.test.js`、`tests/contentScript/pageTranslator.integration.test.js`「bilingual line-break layout — always/smart mode」+「IT block segmentation parity」、E2E `tests/browser-e2e/bilingual-linebreak.mjs` + `tests/browser-e2e/translation-layout.mjs`（独立分段 + 141 grid-direct 迁移 + inline-flex inline）。

### 视频字幕（Video Subtitles，plan 148 / DUAA-26）

- **单元（纯函数，`src/core/videoSubtitle/*`）：** `tests/videoSubtitle/parsers.test.js`（JSON3/XML/VTT + P2 TTML/DFXP、Bilibili JSON、cue JSON、textTrack cues，含畸形/截断）、`cues.test.js`（含 `pickTextTrackIndex` subtitles→default→首个可用）、`batch.test.js`、`style.test.js`、`sites.test.js`（12 个专门站点含 P3 会议 teams/zoom/googlemeet + generic-track、capture URL/body 规则、pageHook matches、`resolveAutoEnable` 矩阵含会议开关/覆盖优先级）；P3 新增 `export.test.js`（SRT/VTT 格式、时间戳、文件名清理、排序/空 cue/重叠 clamp、双语/仅译文/原文回退、VTT 转义）、`asrSplit.test.js`（`<split id>` 组包、JSON 严格解析——未知 id/改写文字/条数不符/空句均拒绝、按长度分配时间、应用与回退、批上限）、`meeting.test.js`（规范化、去重、前一条 clamp、旧 cue 裁剪/上限、同毫秒 id 去重）、`live.test.js`（时间基 id、滚动窗口合并/裁剪/去重）；`style.test.js` 窗口位置 clamp/拖动换算，`cues.test.js` 阅读速度归一化/语言匹配/clamp。
- **jsdom 集成（控制器）：** `tests/videoSubtitle/content.integration.test.js` — opt-in 生命周期、双语/仅译文/跟随网页翻译、顺序/学习模式/样式变量、ASR 合并/环境音过滤/人工字幕优先、目标语言同语不翻译、SPA 换视频、平台机翻 tlang 对齐、AI `<译泽>` 协议 + 拆半重试、Google 失败冷却、快捷面板；P2：通用 `<track>` 选轨/动态 add-remove-change/跨域不可读/无 `<video>` 不挂 UI/关闭恢复 mode、Bilibili/Netflix/Disney+/Udemy/Coursera/Hulu/TED 捕获响应、Khan textTracks、站点覆盖决议（override 优先于全局 autoEnable，总开关仍最优先）。P3：快捷面板 SRT/VTT 下载（无 cue 禁用、下载失败只进状态行、仅译文模式只导出译文——均用注入的 `download` dep）、AI 智能分句（关闭零请求；开启后拆句并重新翻译；畸形输出静默回退；`provider-required` 设 `lastError` 且保留合并 cue；超时回退——用捕获的 `setTimeout` 回调触发）、会议 DOM 字幕（Google Meet/Teams/Zoom：捕获字幕、原生隐藏、去重、上一条 clamp、`videoSubtitleMeetingAutoEnable` 关闭时零 cue/零请求、开启后渲染）、YouTube 直播（`isLive` + track 加载 `live-*` cue 并翻译、状态不再报 live unsupported、`_refreshLiveTrack` 追加新 cue 且保留已译缓存）、快捷键 session toggle（`toggleSubtitlesSession` 不写 config、总开关关返回 false）、窗口拖动（存值恢复、pointerdown/move/up 写 `videoSubtitleWindowPosition`、小于 3px 不算拖动、重置回 5%/8%、越界值渲染时 clamp）、阅读速度（`videoSubtitleReadingSpeed` 延长 end 并在改配置时重建）。
- **E2E：** `tests/browser-e2e/video-subtitle.mjs`（`needsMock=false`，Google 用 SW fetch mock；fixtures：`extra/e2e/video-subtitle.html` → `https://www.youtube.com/video-subtitle-fixture`，`extra/e2e/video-subtitle-track.html` → `https://video.example.com/watch`，`extra/e2e/video-subtitle-bilibili.html` → `https://www.bilibili.com/video/BV1dualtranfixture` + `aisubtitle.hdslb.com` 捕获响应）— 默认关零请求、覆盖层/原生字幕隐藏、显示模式/顺序/样式实时生效、快捷面板、总开关关恢复、options 持久化 + 预览 + 重置 + P2 站点表/站点覆盖 toggle+reset；通用 `<track>` 关闭零 VTT 请求→开启渲染→切换 default 中文轨（skipTranslation）→关闭恢复 mode；Bilibili pageHook 捕获 JSON→双语覆盖层+原生字幕隐藏。同步断言：`options-behavior` O-K（站点表/覆盖/重置）、`options-mobile`（360 phone-sections 视频字幕站点表/覆盖行数）、`i18n-behavior` I1/I2（P2 文案 zh/en）。P3 步骤：2b 通过 SW `chrome.tabs.sendMessage({action:"toggle-video-subtitle"})` 广播到所有 tab（`tabs.query({})` 不返回 url 因为无 tabs 权限；逐个 tab 发送并计数）断言 session 隐藏/恢复且不写 config；4b 用 Playwright `page.waitForEvent("download")` 断言 SRT/VTT 文件名与内容（content script 在 ISOLATED world，page.evaluate 里的 `URL.createObjectURL`/`HTMLAnchorElement.prototype.click` monkeypatch 影响不到它）；7b 新开关持久化与重置窗口位置；10 会议 fixture（`extra/e2e/video-subtitle-meeting.html` 路由到 `https://meet.google.com/dualtran-fixture`，`__dtSetCaption` 写 `[jsname="tgaKEf"]`）挂载 fixed、原生隐藏、两条字幕替换、`videoSubtitleMeetingAutoEnable=false` 重载后无输出/不隐藏原生；11 直播 fixture（`extra/e2e/video-subtitle-live.html` 路由到 `https://www.youtube.com/video-subtitle-live-fixture`，`/api/timedtext` 对 `fixture-live-1` 返回可变 `liveTimedTextBody`）加载即翻译、更新 body 后 2s 轮询刷新出新 cue 并翻译。**注意：** fixture 的 `targetLanguages` 必须包含目标语言（`twpConfig` 加载时会把不在 `targetLanguages` 里的 `targetLanguage` 重置为 `targetLanguages[0]`，否则会误判为同语轨而跳过翻译）；Bilibili 捕获场景必须等覆盖层挂载（controller `start()` 已注册消息监听）后再触发 `fetch`，否则 pageHook 在 document_start 发出的 `subtitleResponse` 会早于消息监听丢失；fixture 的 `Object.defineProperty(video, "currentTime", …)` 只在页面主世界生效（ISOLATED content script 读到原生 `currentTime=0`），所以依赖时间的 E2E 断言要把 cue 放在 `tStartMs: 0`（直播 fixture 即如此，滚动窗口的刷新事件也用 t=0 的两个不同文本 cue）。
- **manifest：** `tests/manifest/videoSubtitlePageHook.test.js` — pageHook 仅 1 条、`document_start`、`all_frames`、`world: MAIN`、matches 必须等于 `getPageHookMatchPatterns()`（禁止 `<all_urls>`；TED/Khan/通用站/会议站无 pageHook；Chrome/Firefox 透传一致）；`manifestValidation.test.js` 断言带 `suggested_key` 的命令 ≤4（P3 的 `hotkey-toggle-video-subtitle` = Alt+U 使总数到 4），`tests/background/commandHelpers.test.js` 断言它映射到 `{action:"toggle-video-subtitle"}`。
- **不变量：** 默认关时零 host / 零 timedtext 请求 / 通用站零 controller 零 VTT 请求；`videoSubtitleStyle` 写回必须经 `normalizeVideoSubtitleStyle`（存储恒为规范化值）；覆盖层文本只走 `textContent`；同语言字幕轨/捕获轨 `skipTranslation=true` 不发翻译请求；跨域/抛错 `<track>` 静默跳过并置 `videoSubtitleSubtitlesUnreadable` 状态，不阻塞页面。P3：AI 分句开关关时零请求、失败/超时不阻塞且保留合并 cue、未配 provider 才显式报错；会议站关闭自动开启时零 cue 零翻译；直播无字幕轨才置 `liveUnsupported`，滚动窗口按 id 合并、翻译/失败集随 cue 淘汰；下载零网络请求、失败只写面板状态；快捷键 toggle 不写持久配置；窗口位置写入/渲染都经 clamp。

### 漫画/图片翻译（Image Translation，plan 152 / DUAA-32）

- **单元（纯函数，`src/core/imageTranslation/*`）：** `tests/imageTranslation/{blocks,prompt,render,sites,provider,options}.test.js` — 0–1000 坐标校验/clamp/上限、AI 视觉 prompt 与 JSON 提取/解析/重试判定（含截断、缺块、0 块）、主色/字号拟合/换行（CJK/拉丁/标点/避头尾/RTL）、约 50 站 host 匹配、auto 方式决议与本地语言门槛、blocked-sites 规范化。
- **jsdom 集成：** `tests/imageTranslation/{controller.integration,imageTools,overlays,renderDom,aiVision,localOcr,imageHover}.test.js` — 总开关关零动作、队列并发与缓存、克隆替换/还原/重译、失败态与重试、可见 clone 映射回原图状态（`clone.dualtranOriginalImage`）、悬停按钮延迟与三态、漫画入口状态机、双击 Ctrl 悬停桥、本地 OCR 分批与语言门槛。
- **background：** `tests/background/{imageFetch,imageOcr,offscreenOcr}.test.js` 与 `contextMenuHelpers.test.js`/`menuClickHelpers.test.js` 追加用例 — 抓图校验（GIF/SVG/大小/权限）、offscreen 桥在监听未就绪时有限重试并透传错误、Tesseract 行提取、两个右键菜单的注册/刷新计划/点击分发。
- **E2E：** `tests/browser-e2e/image-translation.mjs`（`needsMock=true`：aimock 对带 image part 的请求回显固定 JSON blocks）— fixture `extra/e2e/image-translation.html`（480×320 真实 PNG `#test-image`，路由到 `https://www.pixiv.net/dualtran-image-translation-fixture`）；步骤：options 默认值/切换持久化/blocked sites/站点表/权限行 → 默认关零 host 零请求 → AI 视觉：悬停（先移到图外再移入才会重新触发 pointerover）→ 快捷按钮 → clone 替换（`id` 移除、原图 `display:none`）→ 显示原图/缓存命中/重译新请求 → 漫画入口整页模式 + 新图续译 → 右键命令（SW 无 tabs 权限拿不到 `tab.url`，遍历 `chrome.tabs.query({})` 逐个 `sendMessage`）→ 本地 OCR（真实 Tesseract + Google mock + 重绘）→ options AI 状态行 → 总开关关移除 host 并还原。同步断言：`options-mobile` 首页 10 行（含 `mangaImage`）。
- **不变量：** 总开关关零 host/零请求/零菜单；clone 去 `id`/`srcset`，原图 `src` 不变；同图同语言同 provider/model 命中缓存（重译绕过）；本地 OCR 仅英文/拉丁，非 Chrome 返回 `ocr_unavailable`；所有注入 UI 根 `.notranslate` + `translate="no"` + `textContent`。

- **P2 增补（DUAA-38）：** `tests/imageTranslation/{autoAdapt,siteRules,canvasArgs,canvasSource,cachePolicy,hash,autoAdaptUi,touchGesture,pageHook,renderDomP2,controllerP2.integration}.test.js` + `tests/background/imageCache.test.js` + `tests/manifest/imageTranslationPageHook.test.js` — 漫画检测命中/文章防误报/规则 90 天过期/坏数据/去重、内置优先与自动适配 selector、canvas record 编解码/URL 限额/背景图解析、canvas 重放重建、LRU/容量/过期（内存 + fake-indexeddb 持久化 + 降级 + handler 校验）、纯 JS SHA-256、提示条/忽略存储、长按手势（移动取消/还原/点按克隆）、MAIN hook（token 校验/inert/ImageBitmap 映射）、非 img 克隆还原、controller 自动适配确认/忽略/过期/重试刷新、持久缓存命中零请求/重译绕过/失败降级、站点 selector 过滤与 refresh 点击重扫、触摸手势集成；E2E `image-translation.mjs` 7b/7c 覆盖持久缓存跨刷新、清缓存重请求、真实 Chromium canvas/背景图重建、自动适配提示→确认→选项删除→忽略不重复提示。

- **P3 增补（DUAA-39）：** `tests/imageTranslation/{exportChapter,aiInpaint,controllerP3.integration}.test.js` + `tests/ai/generateImage.test.js` + `tests/background/imageInpaint.test.js` — 术语表规范化/解析/回填与上限、自定义 prompt 截断、prompt 空配置与 P1 逐字符一致/术语转义/注入顺序（视觉 + inpaint）、provider 图像输出能力（未知不开放）、`generateImageChat` 请求构造（data URL image part）/无图报错、background `imageInpaint` 校验/大小上限/错误码、aiInpaint 请求构造/模型覆盖/超时与错误映射、controller inpainting 路径（缓存 inpaint 维度/开关切换隔离缓存/不支持 toast + overlay 回退/请求失败超时回退）、导出纯函数（文件名/日期/特殊字符/CRC32/store ZIP/顺序/manifest/64MB 截断/空集）、controller 导出（文档顺序/跳过失败图/字节读取失败/下载字节校验/空导出提示/入口按钮禁用→启用）、E2E `image-translation.mjs` 7d/7e 覆盖真实 `/openai/v1/images/edits` 重绘 + 500 overlay 回退 + ZIP 下载可读且零网络。**Chrome i18n 坑：** 含 `$PLACEHOLDER$` 的 message 缺少 `placeholders` 定义时 Chrome 加载扩展会卡死（测试用最小扩展即可复现）——新增占位符键必须同时写 placeholders（见 `tests/static/i18nCompleteness.test.js` 与 e2e 启动前置）。

### 文档翻译（Document Translation，plan 180 / P1–P3）

- **单元（纯函数，`src/core/document/*`）：** `tests/document/core.test.js` — 格式识别/导出种类、PDF 样式归一化与 clamp、segment skip/dedupe/batch/stats/split、Markdown 行内 token 保护与丢失返回 null、PDF 页范围（含 `3--2`）、扫描判定、行/段/多栏排序与归一化框、OCR 行聚段、批队列状态机、指纹稳定、语言比较、上下文、术语表 parse/format/normalize、原位字号收缩/裁切/缩进。
- **格式往返：** `tests/document/formats.test.js` — TXT 段落/空行选项/双语与仅译文导出；Markdown 标题/段落/列表/表格/代码围栏与行内保护恢复；HTML 双语注入与仅译文行内标签保留（`<b>` 保真）；JSON 值/键范围与重命名；字幕 SRT 单/双轨、顺序、纯文本、VTT/ASS/LRC；DOCX 正文+页眉翻译与双语克隆、重新打开 zip 校验；EPUB 双章节解析与导出 zip（mimetype 存留）。
- **管线/缓存/批导出：** `tests/document/pipeline.test.js` — 去重+批处理+失败拆半重试+编辑保护+abort；`<译泽>` prompt（术语表/自定义/上下文不干扰解析、实体解码、仅接受本批 id）；JobStore（jobs/files/history、翻译更新、storedPages、prune）；`tests/document/batchExport.test.js` — 完成/失败跳过、双语/仅译文、重名后缀；`tests/document/handoff.test.js` — handoff 存取即删与过期清理。
- **background/content/popup：** `tests/background/documentHandoffBridge.test.js`（port 分块保存、抓取成功 handoff/失败 notice）、`tests/contentScript/embeddedPdfDetect.test.js`（嵌入 iframe toast、普通页不弹、分块上传+opener 消息）、`tests/popup/popupTranslateDocument.test.js`（点击下载 → saveHandoff → 打开 `document.html?handoff=`；失败兜底；暗色模式）；`tests/background/swPlatformShapes.test.js` 已改为 PDF 菜单打开文档工作区（handoff/notice）。
- **E2E：** `tests/browser-e2e/document-translation.mjs`（needsMock=false；fixture `extra/e2e/document-sample.pdf`）— D1 上传 TXT→编辑→导出双语 TXT 校验内容/文件名；D2 刷新后同文件出现缓存横幅→恢复后 done 且译文回填；D3 PDF 文本层解析 + 原位模式 2 页页对/4 canvas；D4 options#documentTranslation 控件存在。
- **不变量：** 文件只在本地解析，只有文本段落发往所选服务；空/URL/纯数字段跳过；编辑段不被重试/重译覆盖；失败批拆半重试且只接受本批 id；术语表/自定义 prompt/上下文仅 AI 生效；扫描 PDF 显示 OCR/vision 面板而不是静默失败；无新增 manifest 权限；`document/pdf.worker.min.mjs` 必须与 vendor 原文件一致（Terser exclude，重新压缩会破坏私有字段导致 worker 加载失败）。
- **i18n 踩坑：** `i18n:sync` 不会给非 allowlist 新键填英文（blocked），新增键需先写入各 locale 英文值再真实翻译；`i18n-translate run` 只处理 mirror/stale 对，完成后 `seed` 盖 ledger；合法同形词（Original/Format/Status/Sepia/Auto/OK 等）进 allowlist，过期的 pair 条目要同步移除。

### 空译文失败不变量（Blank Translation Result Invariants，#259）

非空源文（trim 后非空）的空/纯空白译文是**引擎失败**，不是成功译文——负向不变量：禁止把空串写入 `.dualtran-google` / 显示空 `<translated>` 块（newLine 的 `<translated>` 必须保持 `display:none` 且探针高度不增加）、禁止清空 replaceOriginal 源文或属性值、禁止写入持久缓存、禁止把空行 outcome 报成 complete。

- **谓词单点：** `isBlankTranslationFailure(sourceText, translatedText)`（`src/core/engines/translationErrors.js`）；空白源文 → false（空源→空译合法，不重试）。
- **引擎有界重试：** `translateRequestGroup`（`src/core/engines/serviceBase.js`）只重发空行（同批已完成行不重发、保持 complete），上限 `EMPTY_RESULT_MAX_RETRIES = 2`（总请求 ≤ 3，禁止自动重锤）；持续空白 → `status: "error"` + `errorCode: "bad_response"` + `translatedText: null`；重试请求失败只把被重试行标错。
- **页面层防御（双层）：** 即使 outcome 声称 complete，`applyGoogleBatchResults`（newLine + replaceOriginal）与 `translateAttributes` 也把空行当失败处理：块 ⚠ 指示器 + 失败 toast + `pageRenderState: "error"`；不得渲染空译文块。
- **测试引用：** `tests/services/googleBatchTransport.test.js`、`tests/services/translationService.test.js`「empty translation results (GitHub #259)」、`tests/core/txCli.test.js`、`tests/contentScript/pageTranslator.googleBatchDispatch.integration.test.js`「blank Google results never render as empty translations (#259)」、`tests/contentScript/pageTranslator.googleFailureAiIndependence.integration.test.js`、E2E `tests/browser-e2e/empty-translation-defense.mjs`（retry 自愈 / 持续空白 × 双模式，已做 pre-fix RED → post-fix GREEN 验证）。

### 测试意图审查

**测试名必须描述期望行为，而非实现细节。**

- ❌ "replaceOriginal 模式：translateResults 应正确调用 applyTranslatedColorToNode"（实现）
- ✅ "replaceOriginal 模式：Google 译文不应应用'谷歌译文颜色'"（行为）

### jsdom 限制 → E2E 映射

`it.todo` 记录 jsdom 限制（如 getComputedStyle 不可靠）必须关联对应的 E2E 测试。禁止 todo 永久化——todo 必须关联 issue 或 E2E 测试文件。

### 呈现测试维度（Presentation Test Dimension）

测试体系显式区分两个维度：

| 维度 | 功能测试 | 呈现测试 |
|---|---|---|
| 问题 | 翻译是否发生 | 翻译是否按规范呈现 |
| 断言 | 文本替换、元素创建 | 颜色、字体、布局、可见性 |
| 位置 | jsdom 单元 + E2E | jsdom inline + E2E computed + 视觉回归（长期） |
| 规则 | 模式对称性 | 模式对称性 + 配置矩阵 + 断言强度 |

**规则：任何翻译行为变更（新增/修改/删除）必须同时评估两个维度。只测功能不测呈现的 PR 不得合并。**

### 生命周期矩阵测试（Lifecycle Matrix Testing）

**任何 UI 组件（floatingBtn/singletonBtnGroup）必须测试跨生命周期重建的状态保持。**

- 测试模式：`loadModule → 驱动到状态 A → hide/show（或 host 移除+重建）→ 断言状态仍为 A`
- 覆盖矩阵：`{original, google, ai} × {translated, original} × {intervention, no-intervention}`
- 背景：SPA 导航（GitHub Turbo）替换 body → floatingBtn host 被移除 → popstate 触发 show() 重建新闭包。闭包状态归零，若初始化硬编码初始值，重建后 UI 状态与页面实际状态不一致（PR #23 bug）。
- 落地：`floatingBtn.behavior.test.js` describe 块 "lifecycle rebuild state retention"（PR #23 已示范 2 个，需扩展至完整矩阵）。

### 状态一致性不变量（State Consistency Invariant）

**任何涉及"页面状态"的测试（翻译/恢复/导航）必须附带"UI 高亮与意图 SSOT 一致"断言。**

- 引擎 `pageLanguageState === "original"` → 按钮高亮 = original
- 引擎 translated → 高亮 = `aiModeActive && aiRenderState !== "idle"` ? ai : google（`deriveIntentUi` 单一规则；**loading/error 均为 ai**——「点击=意图；失败再点=重试」）
- **解耦不变量（正面清单）**：AI 在飞（高亮 ai + 可见 google + spinner）、AI 失败（高亮 ai + ⚠）为**合法状态**——断言分两组写：`高亮 ⇔ 意图`、`可见真相 ⇔ displayMode`；禁止要求「高亮 == 可见」。
- 块级：激活态 ⇔ 块 `intentMode`（≠`displayMode`）；`displayMode` 仅 resolver 判定用。
- E2E 工具：`assertUiStateMatchesEngine(page)`（读 `getFloatingUiState` 意图 SSOT + 派生兜底；无闩锁时分歧硬失败）。
- 背景：UI 依赖事件驱动，但事件只在状态**变化**时触发（`setAiRenderState` 有变化 guard）。SPA 导航后状态没变 → 无事件 → 重建的 UI 永远不知道真实状态。**事件是"变化通知"，不是"状态查询"——UI 必须有查询路径。**

### 到达闸门测试（Arrival Gate Testing，issue #70）

**任何「到达抑制」类判定（Q22/Q23 风格：请求在飞期间用户切走 → 保留或丢弃到达）的测试必须覆盖两类用例，且抑制条件实现为「起点捕获 + 到达比较」（边沿），禁止读到达时刻的页面级水平旗标：**

- **陈旧水平不抑制**：页面级模式在请求**之前**已切换 → 到达必须被应用（newLine 显示切换 / replaceOriginal 清理文本）——驱动真实执行器 + 真实缓存路径，对照组（旗标为 true）同跑。
- **在飞边沿抑制**：请求**期间**切换 → 按 Q22 保留（newLine：文本+状态保留、显示不切换、`displayMode` 停留 `google`、下次点击零请求本地再现）或 Q23 丢弃（replaceOriginal：原文不动、status 重置 idle、下次点击缓存再现）。
- **显示声明所有权**：`displayMode = "ai"` 仅由实际显示切换写入；「到达但未显示」必须停留 `google`（防「用户看 Google 但状态说 ai → 下次点击 noop」）。
- **面板豁免**：无块状态的代理（划词/悬停翻译面板）不被页面级显示切换抑制。
- 参考实现：`hoverBtnBehavior.integration.test.js`「Arrival gate — hover A after page-level Google (issue #70)」套件 + `hoverBtnStreamArrival.integration.test.js`（真实流式解析）+ `aiUiState.split.test.js`（display-state ownership 三格）。

### 意图源完备性（Intent-Source Completeness，plan 30）

**规则：涉及按钮高亮的组件，必须对全部 5 类意图源各至少一格测试（点击 / 外部操作 / 自动翻译 / AI 流启动恢复 / SPA 重建）；新增意图入口必须同步接入并补格。**

- 参考实现：`floatingBtn.behavior.test.js` 意图源完备性 4 格 + `hoverBtnBehavior.integration.test.js` 意图事件套件（E1/E2/E3 + D6 闸门格）。**自动翻译引擎分派（issue #145）：** `pageTranslatorHelpers.test.js` E1–E8（`resolveAutoTranslateEngine` 判决表）+ `pageTranslator.navRestore.integration.test.js` T12–T16（onTabVisible 接线：AI 列表 → ai、Google 列表不启动 AI、无 key 静默）+ E2E `auto-ai-translation.mjs`（零点击 AI 翻译正/负双向 + 自清理）。
- **背离态正面清单**：断言中「高亮 ≠ 可见」的合法形态必须显式声明（AI 在飞 / AI 失败），与新派生规则的单元格成对出现。

### 静默通道完备性（Silent Channel Completeness，#134）

**规则：** 「内部/静默」入口（`restorePage(silent=true)` 类）的抑制必须覆盖**全部通告通道**——测试须用探针遍历每个通道（observer 广播序列 + SW `setPageLanguageState` 消息序列 + 意图事件），断言静默路径零泄漏；同时须有非静默对照组（用户级调用保持广播），防过度静默。

- 参考实现：`pageTranslator.navRestore.integration.test.js` T10（silent 零泄漏：两通道序列均 == `["translated"]`；RED 实证：修复前两通道独立泄漏 `["original","translated"]`）+ T11（非 silent 对照：`restorePage()` → 两通道 == `["original"]`）。
- 背景/症状（#134）：silent 只 gate 了意图事件通道；observer/SW 通道泄漏的 mid-run "original" 让 floatingBtn 执行用户级 restore 语义（清 `aiModeActive` + bump `aiModeEpoch`），E1 错音——SPA 回退/前进后双按钮组错亮 Google（页面实际为 AI 译文）。E2E `ai-nav-restore.mjs` 场景 1 步骤 9/10 锁回退 + 前进双腿（悬浮 + 悬停双组 + `assertUiStateMatchesEngine`）。


### 通道探针纪律（Channel Probe Discipline，plan 40 / #137）

**规则：通告通道探针按 SSOT 遍历，不按手写列表——`tests/shared/announcement-channels.mjs` 是通道枚举 SSOT；探针套件（T10/T11）遍历其 `probeRequired` 通道逐条断言「静默路径零泄漏 + 非静默路径逐通道广播」成对；SSOT 新增 probeRequired 通道而未补序列探针 = 套件直接红（不静默放行）。**

- **SSOT 字段契约：** `id`（小写连字符）/ `kind`（announcement|intent|render|storage）/ `emitter` / `suppress`（抑制机制）/ `consumers` / `consumerRole`（mirror-only|semantic|none）/ `probeRefs` + `probeTokens` / `probeRequired`（true|false 必须显式声明；false 须带书面 `probeExempt` 理由）/ `provenance`（非空——防凭空发明通道）。lint：`scripts/check-announcement-channels.js`（第 15 个 lint，A0–A4）。
- **探针实现基准（本仓先例）：** `pageTranslator.navRestore.integration.test.js`「通告通道完备性（SSOT 遍历版）」——`CHANNEL_SEQUENCE_PINS` 表把每个通道映射到 `silent`/`userRestore` 期望序列；新增通道入 SSOT 后需在 pins 表补两格。RED 实证基线：修复前 observer/SW 两通道序列均为 `["original","translated"]`。
- **探针文件必须命名其通道：** A2 要求 probeRefs 任一文件（去注释后）出现该通道 id 字符串——探针与 SSOT 条目互指，防止「文件存在但探的内容不是这个通道」。
- **导航场景断言完备性（A3）：** 凡含 `goBack(`/`goForward(` 的 E2E 场景必须含 ≥1 高亮读取 + `assertUiStateMatchesEngine(` **调用**（裸 import 不算），或 `// nav-assert-allow: <理由>` 豁免。防「导航场景只测内容恢复不测高亮」的子类复发。
- **mirror-only 区块（A4）：** floatingBtn observer handler 的 `[mirror-only:begin]…[mirror-only:end]` 区块内禁止 `setAiModeActive` / `setHighlight(` / `propagateIntentToBlocks` / `intervention` / `displayMode` / in-flight token（注释除外）——「mirror-only 消费者不得执行用户级语义」的强制面。

### 有效意图读取源一致性（Effective-Intent Source Consistency，#152）

- 背景/症状（#152）：同一个「运行的有效意图」被两个闸门读了两源——E1 发音读 `shouldForceAiForThisRun && aiModeActive`（D6 已修），`translatePage` 的 flag 恢复却照抄旧武装标记（`= shouldForceAiForThisRun`）→ AI 循环保持武装 → 批次 AI 到达过 #70 epoch 闸门抢显示（高亮 google / 页面 AI）。
- 纪律：**凡以「运行的有效意图」为条件的决定（发音/显示/循环/抑制）必须读同一源、同一处收口**；新增任一闸门时必须同步核对其余闸门。与 plan 40「出口唯一化」（发什么）互为镜像——本条收口**认什么**。
- 测试锁定点：`hoverBtnBehavior.integration.test.js` #152 disarm 格 + armed+ai 对照格（`_getForceAiTranslation` getter）；E2E `ai-nav-restore.mjs` Scene 4（跨页流）；E2E `floating-btn-three-state.mjs` Step 8（确定性同页格：显式切走 + 合成 popstate；newLine 走 `expectVisible` 交叉核对，replaceOriginal 用直读 ai-span 锁）。
- 竞态禁令：显式切走后的同页格**不得**依赖「尽早点 G」的竞态时序（多数落 `showGoogleOnly` 分支 = 无 RED 能力）——必须用确定性三输入（marker 硬校验 / `aiModeActive=false` / 合成 `popstate`）。
- **读取点登记（plan 51 / 第 18 lint）：** `src/` 中对意图信号（`aiModeActive` / `shouldForceAiForThisRun` / `shouldForceAiAfterPageTranslation`）的每一处代码引用（注释、字符串、regex 字面量除外）必须落在 `// [intent-gate:<id>]` 标记段内并登记于 SSOT `tests/shared/intent-gates.mjs`——逐段计数哨兵（引用增减即红）；新增读取点/新文件出现引用而未登记 = `check-intent-gates.js` 硬红。派生公式三副本（`currentPageIntentMode` / `deriveIntentUi` / `resolveInitialUiState`）已收敛为单一实现 `derivePageIntent`（`src/contentScript/intentDerivation.js`）。
- **lint 自测纪律：** `tests/scripts/checkIntentGates.test.js`（20 格：I0–I4 每规则负例 + 干净正例 + 掩码回归锁：regex 反引号不级联 / 模板插值计一次 / 注释与字符串永不计）。
- **RED 认证 / 锁活性纪律（plan 51 P2-D）：** 修复的 RED 能力由 cert 复验：`npm run cert -- --case <id>`（案例登记 `tests/shared/cert-cases.mjs`；还原修复 → 构建 → 目标锁必红且签名匹配 → 自动留档；「还原后仍绿 = 死锁」）。锚串由 `certCases.test.js` 轮换守卫（修复行移动/编辑必须同批更新案例）；节奏：季度 / 发版前 `--all`（首轮报告：manage 55 号）。
- **单模式隔离（E2E_ONLY_MODE）：** 需隔离跑某一显示模式（如 Q5「隔离 replaceOriginal 腿」/ cert 认证）时设 `E2E_ONLY_MODE=newLine|replaceOriginal`——仅限 dev / 认证用途，**CI 不设**（双模式遍历是模式对称性契约）。自建模式循环的场景（如浮标三态）经 `getDisplayModesForRun()` 统一消费此旋钮。

### 划词面板不变量（Selection Panel Invariants，plan 31 / #106）

**规则：划词面板底栏 G/A 按钮只表意图——任何状态下 label 恒为「Google」/「AI」、无任何装饰（✓/✕/状态文字/tooltip 变异/按钮染色）；翻译状态（loading spinner / 译文 / 错误文案）只在译文元素 `eSelTextTrans` 内呈现。**

- **颜色**：面板译文色单点 `applyPanelTranslatedColor`（先重置再上色；空配置值 = 不染色，与 #94「重置」语义同源；面板不使用 `whereToDisplayTranslatedText` 双模式语义——无条件按配置应用）。按钮色板 `PANEL_BTN_COLORS` 与 `BTN_COLORS` 逐字一致（跨面 parity 单测锁定）。
- **测试引用**：`translateSelected.test.js`「translateSelected panel translation color」+「panel intent buttons」两套件（色板 parity / 意图切换 / 吸收契约 / label 恒定 / word-path 成功与失败全流程）；E2E `selected-panel.mjs`（closed shadow 经 CDP pierce：按钮色板 computed / label 恒定 / 译文框哨兵色三面断言）。
- **面板生命周期（E2E 必知）**：`mouseup` 会在 +150ms 触发 `onUp` → `init()` 销毁并重建面板（为显示选区图标）——必须走真实用户流（选中 → 等 `#eButtonTransSelText` 可见 → 点击）且**每次读取新鲜解析节点**；缓存的 backendNodeId 读到的是 detached 幽灵节点（特征：computed style 全空 `""`、文本却为旧值）。
- **吸收边界**：装饰面（`btnAiTxtNode`/tooltip/`classList`/`style`）吸收、译文面（`translatedTextNode`）按身份直通——`showOriginal` 用元素恒等匹配注册悬停（包 facade 会断）；`classList.contains("dualtran-ai-selected-btn")` 必须恒 true（`isSelectedPanel` 目标语言路由依赖）。
- **单词路径缓存解耦（plan 33 / #111）**：单词路径（`aiTranslateWord`）不读、不写共享内存缓存 `aiCache`——单词每次点击直发真实请求；词典式结果永不进入共享池（页面/悬停的文本路径按 (原文, 目标语言) 命中的条目池因此只含普通译文）。反向污染（词典长文被当段落译文复用）同源切断。仅单词路径；`aiTranslateText` 的缓存复用**保持不变**。
- **请求计数断言（单词路径判别通道）**：单词路径 / 文本路径在 mock `/request-log` 上以**请求体第二条消息**（assistant 引导语）区分——单词 = `"I understand. Please give me the word."`，文本 = `"…the text."`（`fetchSSE.js` 固定文案）。断言用**真实请求计数**（含"第二次点击必须再发请求"格），不以文本到达推断；缓存命中格用"零请求观察窗"（≥2s）锁定。
- **单词路径源语言闸门（plan 43 / #151）**：词典提示词的角色句只有在 CLD 读数可信（`isReliable === true` 且语言码 ≠ `und`）时才允许写死源语言名，否则走语言中立句（模型自识词语言）；`isSameLanguage` 同闸门（低置信不得驱动同语言分支）。实现 = `fetchSSE.js` `buildWordPromptRole` + `sourceLanguageTrusted`。测试：`fetchSSE.integration.test.js`「word-path source-language gate (#151)」W1–W5；E2E 断言通道 = mock `/request-log` 实捕请求体 `messages[0]` + `readChromeLanguageDetection`（SW 内实测同一引擎读数）+ `assertWordPromptSourceGate`（setup.mjs 导出，前提条件化双支断言，两分支均可失败），`selected-panel.mjs` / `hover-panel.mjs` [E1b] 两处接线。

### 悬停面板不变量（Hover Panel Invariants，plan 37 / #125）

**规则：悬停翻译框与划词面板共享同一套皮肤与状态实现点（`panelShared.js` 五件套）——只有触发与生命周期保持悬停特有。**

- **共享面**：loading（`setPanelTranslationLoadingState`/`clearPanelTranslationLoadingState`）、译文色（`applyPanelTranslatedColor`）、按钮色板（`PANEL_BTN_COLORS`/`applyPanelButtonPalette`）、装饰吸收（`createPanelAiProxy`）、样式常量（`PANEL_LOADING_CSS`/`PANEL_DARK_MODE_CSS_DARK`/`PANEL_DARK_MODE_CSS_LIGHT`）。改任一处必须同步两面板 + 对应测试。
- **悬停特有（禁止共享化）**：1.25s 悬停触发 / 跟随光标定位 / 移开换目标 / 点框外销毁 / Ctrl×2。
- **悬停 AI 零页面级写入**：悬停 AI 成功不得写 `saveAiAppliedFlag`（经 `dualtran-ai-selected-btn` 代理 → `isSelectedPanel` 分支跳过）。
- **E2E 缓存竞态纪律（本轮实测教训）**：28 场景共享同一 profile，IndexedDB `googleCache` / AI 缓存互热——「框先于译文」「点击必发请求」类断言有两类结构假红：① 探测文本被先前场景译过 → 缓存命中秒回（固定延迟窗无效）；② 点击前面板尚未换靶（读到上一目标的陈旧译文）。纪律：探测文本运行期唯一化 + 读取谓词锚定探测文本特征 + 确定性窗口用「SW fetch 上闸/放闸」（请求物理挂起，与读数速度无关），禁用固定延迟窗。

### 悬停显示原文气泡不变量（Hover Original-Text Bubble Invariants，plan 38 / #128）

**规则：气泡只在「用译文替换原文」（replaceOriginal）模式生效——`showOriginal.isEnabled` = 开关 yes ∧ 模式 replaceOriginal；皮肤与悬停框/划词面板单源。**

- **门控单点**：全部注册守卫（newLine 块注册 / replaceOriginal 逐节点注册 / AI 路径）共用 `showOriginal.isEnabled`；新模式组合测试须覆盖 4 组合真值表 + 联动双向（开→建宿主、关→拆宿主 + observers 被通知）。
- **E2E 纪律（涉及 showOriginal 气泡的场景）**：必须**显式写** `whereToDisplayTranslatedText`——E2E 默认 `newLine` 下气泡按新语义不出现；悬停目标为封装 `<font>`（`font[data-dualtran-encapsulated]`），不是 `<translated>`；收尾恢复两键初值（读初值→恢复，防泄漏进后续场景）。
- **E2E 悬停纪律（本轮实测教训）**：气泡跟随光标悬浮在被悬停文字上方——被测功能自身会拦截 Playwright `locator.hover()` 动作前的命中测试（实测报「`<div class="notranslate"></div> intercepts pointer events`」，拦截者即气泡宿主）。涉及气泡的悬停必须用**真实指针移动**（`page.mouse.move`）+ 宿主计数断言（`div.notranslate:not([id])` 增量），禁用 `locator.hover()`；负向格先移动指针落点保证基线干净。同族纪律：模式切换重渲染会使指针下的新节点被 Chrome 自动重发 mouseenter（1.5s 后气泡浮现）——等自动出现或真实指针移动到元素内（非原点，确保真实位移）。

### 跨层交互矩阵（Cross-Level Interaction Matrix，issue #72）

**规则：覆盖必须按「用户操作序列」组织，不能只按组件组织。** #70 逃逸的根因不是断言弱，而是覆盖空间里没有「页面级操作 → 块级操作」的跨层组合：既有场景要么只操作浮动按钮（页面级），要么只 hover 读调色板（#65）。跨层组合是结构性真空。

- **交互对矩阵**（`crossLevelInteraction.matrix.test.js`）：{页面级 G/O/A 态} × {块级 G/O/A 点击} × {到达路径} 数据驱动遍历，每格断言三元一致：**可见真相 ⇔ 块状态 ⇔ 按钮高亮**。
- **L2 可见真相是唯一裁判**（`tests/shared/visible-block-truth.mjs`）：读真实可见性（display/visibility 链），禁止用状态字段代替可见性断言。状态说 "ai" 而用户看到 Google = 红（#70 的 L1 假绿结构）。
- **每个新模式/新显示声明点，都要问：跨层序列下它还成立吗？**
- 参考：`crossLevelInteraction.matrix.test.js`（jsdom 矩阵）+ `cross-level-journey.mjs`（真实浏览器锚定）。

### 到达路径对称性（Arrival-Path Symmetry，issue #72）

**规则：AI 结果的三条到达路径（memory-cache / persistent-cache / stream）必须在 SSOT 中声明，且生产代码打标签、矩阵枚举，三面任一单边变更 → 红。**

- SSOT：`tests/shared/arrival-paths.mjs`（`ARRIVAL_PATH_IDS`）。
- 生产标签：`src/contentScript/pageTranslator.js` 中每个到达点带 `// @arrival-path: <id>`。
- 元测试：`tests/scripts/arrivalPathSymmetry.test.js` 强制三面一致（生产标签 ↔ SSOT ↔ 矩阵枚举）。
- 背景：#70 只活在非流式到达路径上，而旧 harness stub 了流解析器 —— 该路径零覆盖且无机制会发现它掉出测试空间。

### vitest mock 保真度（Vitest Mock Fidelity，issue #72）

**规则：`aiStreamMessage.js` / `fetchSSE.js` 的 `vi.mock()` 必须传 `importOriginal`，或带 `// mock-fidelity-allow: <理由>` 显式豁免。**

- CI lint：`scripts/check-mock-fidelity-vitest.js`（第 12 个 lint；E2E 层有对应的 `check-mock-fidelity.js`）。
- 豁免理由必须非空（≥3 字符）——裸标记是记账不是审计。
- 背景：#70 逃逸部分因为旧 harness 用 `() => ({...vi.fn()})` 静默替换了流解析器，使流路径完全不可观测（"测试替身吃掉信号"）。

### 显示声明完整性（Display-Claim Completeness，issue #73）

**规则：任何声称「AI 正在显示」的动作（`switchToAiDisplay` / `applyShowAiOnlyState` / `applyAiTranslatingState` / 执行器 `showAi` 分支），必须同时承担「让 AI 真正可见」——包括解除 O 恢复对 `<translated>` 容器的 `display:none`。** Google 侧动作（writeGoogleIntoBlock / showBlockGoogleOnly）已自带解除隐藏；AI 侧必须对称。

- 参考实现：`aiUiState.split.test.js`「display-claim completeness」四格 + `cross-level-journey.mjs` Step 4（E2E 锚点，红能力已验证）。

### 指示器生命周期测试（Indicator Lifetime Testing，issue #90）

**规则：任何「显示 loading → 等待 → 清理」的指示器测试，必须断言清理发生在「到达」之后，而不是「派发」之后——等待表达式 resolve 的时刻不构成证据。**

- **顺序断言，不是时长断言**：断言「spinner 的移除必须晚于该块文本到达」这一**顺序**（每个 spinner 的移除事件与该块到达事件的先后），禁止断言「spinner 存活 ≥ N ms」——后者与 mock 速度耦合，会在快 mock 下假绿、慢环境假红。
- **派发后仍在**：测试必须覆盖「派发返回了但流还没到达」的中间态——断言 spinner 仍挂在该块上（旧代码在此格变红：清理被绑在派发返回上）。
- **逐块语义**：一个块到达终态只清理它自己的 spinner；兄弟块的 spinner 必须仍在（数据驱动，至少两块）。
- **静默死亡守卫**：守卫兜底必须有一格（传输层永不回调 → 推进超过守卫常量 → spinner 被清）；守卫常量必须大于传输层不活动超时。
- **双模式**：newLine / replaceOriginal 两模式都测（newLine 锚在 `<translated>` 前、replaceOriginal 锚在块内——**目标块 own direct-child**，禁止 `querySelector` 首匹配：嵌套块会读到后代 span 造成假阳性）。
- **RED 能力验证**：新检查必须证明能抓目标 bug（pre-fix 源码 stash 循环 / pre-fix 构建 E2E 各跑一次必红）。
- **宿主重渲染 / detach（plan 127）**：清理不得以 `target.parentNode` 为前置条件；indicator 必须按 `(target,type,position)` 记账，`done`/guard/`clearLoadingBlockIndicators` 都要能用账本移除 detached sibling。每个翻译 E2E 场景收口必须跑 `assertTranslationQuiescence`（ledger `loading=0`、`detachedTargets=0`、`duplicates=0`）；视觉 checkpoint `after-google-translation` / `after-ai-translation` / `after-mode-switch-ai` 必须声明并调用 `assertNoLoadingIndicators`。参考实现：`indicator-host-rerender.mjs` / `indicator-navigation-switch.mjs`。
- 参考实现：`aiBlockIndicator.integration.test.js`（6 格 + 实现点映射）+ `blockTranslationIndicator.test.js`（position 12 格）+ E2E `ai-block-indicator.mjs`（双模式顺序断言）。

### 事件缺失场景测试（Event-Absence Testing）

**任何订阅引擎事件的 UI 组件，必须提供"查询当前状态"的初始化路径 + 测试。**

- 初始化逻辑必须提取为纯函数（如 `resolveInitialUiState(engineState)`），禁止在 show() 内联硬编码
- 测试必须覆盖"事件不发生时 UI 如何初始化"：
  - 引擎 translated + aiModeActive + aiRenderState=success → {highlight: ai, displayMode: ai}
  - 引擎 translated + aiModeActive + aiRenderState=idle → {highlight: google, displayMode: google}（自动翻译路径，aiModeActive 默认 true 陷阱）
  - 引擎 original → {highlight: original, displayMode: original}
- 背景：PR #23 修复前 pageTranslator 无状态 getter，UI 无法查询、测试无法断言初始化逻辑——"不可测代码"的典型。

### 生产产物控制台静默（Production Console Silence，plan 39 / #131）

**规则：调试日志的代码形态必须经 terser 可识别；改动日志注入点后必须跑产物级守卫。**

- **产物级门禁：** `tests/manifest/buildArtifactGuards.test.js` — N1 对 `dist/chrome/**/*.js` 逐文件 AST 扫描（收集**全部** console 成员引用，含 `console[...]` 计算形态与 `window/globalThis/self.console` 变体，断言逐文件为空）；N2 对 `dist/chrome/**/*.html` 断言每个本地 `<script src>` / `<link href>` 在磁盘存在。**必须 AST 不能正则**——产物内合法包含 8 处 provider URL 字符串（`https://console.anthropic.com/keys` 等），正则无法区分引用与字面量文本（实测纯 grep 47 个 token / 40 个是 URL）。
- **触发条件：** 修改 `sw.js` 的 `log`/`logError` 注入点、`pageTranslator.js` 调试发点、options 的 `$`/`debugLog` → 跑 `npx vitest run tests/manifest/buildArtifactGuards.test.js`（依赖先 `npm run build`；测试对未构建的 dist 自动 skip——CI 的 build 步骤是它生效的前提）。
- **形态禁令：** 禁止把 console 放在「计算属性 / 值位置引用 / 默认参数 / `typeof` 守卫读」四种形态——terser `drop_console` 对它们不可见，会原样发布（2.1.30 实测 6 处）。允许形态：固定形参箭头 + 字面量调用（体可被证明死代码）。
- **dev/prod 语义说明：** 固定 2 形参箭头在 dev（不剥离）下 1 参调用多打一个 `undefined` 尾巴——外观差异，非功能差异；生产下 body 整体删除。
- **E2E 盲区（本规则的由来）：** 现有 E2E 只把 error 级消息当信号（`ErrorCollector` 收 error 级；`printSummary` 的致命集只含 `chrome://extensions` / `page-error:*` / `sw-console`），log 级泄漏与 `page-console:main` 的 404 全部静默放行——产物级守卫补的是这个洞。

### 通用规则

1. **jsdom integration tests** — after calling `addTranslatedContent` or `translateResults`, assert element count invariant (#1).
2. **E2E tests** — call `assertNoDuplicateTranslationElements(page)` after every translation operation (Google, AI, dynamic content). This function is in `setup.mjs`.
3. **AI translation soak test** — after AI translation completes, wait 3 seconds and re-assert no duplicates (#2).
4. **Never use placeholder tests** like `expect(true).toBe(true)` for translation correctness. If the real test requires E2E, mark it with `it.todo("description")` instead.
5. **replaceOriginal mode** — AI text nodes are NOT inside `<translated>` elements. Use `assertReplaceOriginalNoDuplicates()` or `assertNoDuplicateTranslationElements()` (mode-aware) for assertions. The `_isDualTranGeneratedNode` hook verifies observer filter logic.

### 模拟页分支矩阵（Mock Branch Matrix，M2 issue #32 → S3 issue #51）

**规则：** 每个模拟框架行为的 E2E 模拟页（`extra/e2e/*.html` 中含 pushState/popstate/replaceWith/body.innerHTML 脚本的页面）必须携带**强制分支枚举**格式的 `MOCK FIDELITY` 声明（`check-mock-fidelity.js` CI 行级强制）。修改模拟页行为前，先对照声明确认与真实框架一致。

**核心原则（为什么是分支枚举）：** 框架行为是**分支树**，不是单一路径。旧格式（"模拟了 X；未模拟 Y（风险：低）"）的问题不是遗漏——是**没有强制枚举分支**，且风险评估缺少**上游控制流检查**：M2 把"未模拟快照"标为风险低，而快照渲染恰是已模拟的 fetch 行为的**上游控制流**（缓存策略决定走哪个分支）——第 8 次 bug 正是由此逃逸。因此：每个分支要么「✅ 已模拟」，要么「⛔ 未模拟（豁免理由 + **上游影响评估**）」——上游影响回答「该分支是否控制已模拟行为的发生路径」。

**声明语法（多行块注释 + 行级语法）：**

```html
<!-- MOCK FIDELITY
  分支：恢复路径
  - fetch 新文档（no-cache）：✅ 已模拟
  - 快照渲染（no-preview）：✅ 已模拟
  - bfcache（persisted）：⛔ 未模拟（豁免理由：Turbo 不用 bfcache；上游影响：无）
  分支：缓存策略
  - ...
-->
```

**lint 强制规则（`scripts/check-mock-fidelity.js`，硬失败 + 行级报错）：**

| 规则 | 内容 |
|---|---|
| R1 | 声明块 ≥1 个「分支：」章节头（旧单行格式 = 硬失败，无过渡期） |
| R2 | 每个条目行（trim 后 `- ` 开头）必含「✅ 已模拟」或「⛔ 未模拟」 |
| R3 | 每个「⛔ 未模拟」条目**同行**必含「豁免理由」+「上游影响」 |
| R4 | 条目不得出现在任何「分支：」之前（孤儿条目违规） |
| R5 | 全声明 ≥1 个「⛔ 未模拟」条目（全 ✅ = 白洗 = 审计未开展） |
| R6 | 每个「分支：」章节 ≥1 个条目（空章节违规） |

**authoring 维度清单（6 维度模板，新模拟页按此组织；维度知识属框架特定，不硬编进 lint）：**

| # | 维度 | 说明 |
|---|---|---|
| 1 | 恢复路径 | fetch 新文档 / 快照渲染 / bfcache（persisted）…… |
| 2 | 缓存策略 | turbo-cache-control: no-cache / no-preview / 默认…… |
| 3 | DOM 替换语义 | 新 `<body>` 元素 replaceWith / body.innerHTML 赋值（**故意不模拟**——会掩盖 observer 死亡 bug）…… |
| 4 | 快照语义 | cloneNode(true) 不克隆 shadow root / 恢复不发请求 / 预览渲染 / LRU 淘汰…… |
| 5 | 时序（环境属性维度） | 本地即时响应 / 真实网络延迟（豁免时上游影响必写"定时器假绿由 real-site-verify --self-test 覆盖"类结论） |
| 6 | 脚本语义 | 替换的 script 不执行 / CSS 合并 / 进度条动画…… |

**两页对照（spa-source.html / spa-target.html 分支矩阵示范）：**

| 维度 | 分支 | spa-source | spa-target |
|---|---|---|---|
| 恢复路径 | fetch 新文档 | ✅（本页 no-cache） | ⛔（可缓存 → 快照优先） |
| 恢复路径 | 快照渲染 | ⛔（不可缓存） | ✅（对应 /security 实测） |
| 恢复路径 | bfcache persisted | ⛔（Turbo 不用） | ⛔（Turbo 不用） |
| 缓存策略 | no-cache | ✅（对应 /projects） | ⛔（source 页覆盖） |
| 缓存策略 | no-preview | ⛔（target 页覆盖） | ✅ |
| DOM 替换 | body 元素 replaceWith | ✅ | ✅ |
| DOM 替换 | body.innerHTML 赋值 | ⛔（故意） | ⛔（故意） |
| 快照语义 | cloneNode 不克隆 shadow | ✅ | ✅ |
| 快照语义 | 恢复不发请求 | （source 不适用） | ✅ |
| 快照语义 | 预览渲染 / LRU 淘汰 | ⛔ | ⛔ |
| 时序 | 本地即时 / 真实延迟 | ✅ / ⛔ | ✅ / ⛔ |
| 脚本语义 | script 不执行 / CSS / 进度条 | ⛔ | ⛔ |

**忠实度修正史（保留）：** PR #30 前用 `innerHTML` 保留 body 元素，掩盖 observer 死亡 bug（E2E 全绿但真实站点复现）；2026-09-14 前未模拟快照，掩盖 shell 空壳 bug（再次全绿但复现）。**模拟页每补一个维度就暴露下一层 bug——分支枚举是机制驱动，不是等事故补维度。**

**修改模拟页的检查清单：**
- [ ] 模拟的行为是否与真实框架一致？（不确定 → 在真实站点用浏览器验证，如 `document.body !== oldBody`）
- [ ] MOCK FIDELITY 分支矩阵是否更新（每分支 ✅/⛔ + 未模拟的双评估）？
- [ ] 模拟行为变化是否影响依赖它的 E2E 场景（navigation-recovery 等）？
- [ ] 新增分支时是否回答了「上游影响」——该分支是否控制已模拟行为的发生路径？

### 平台形态矩阵（Platform Shape Matrix，P1 issue #88）

**规则：** `src/` 中每一处环境探测（`typeof browser...` / `typeof chrome...` / `typeof browserApi...`）都是形态敏感代码。每个探测点必须在下方矩阵登记其敏感形态 + 测试引用；否则 `scripts/check-platform-probes.js`（第 13 个 lint）硬失败。

**真实平台形态（2026-09-24 实测 Chrome 151 + Firefox MV3）：** Chrome ≤147 无 `browser` 命名空间；**Chrome 148+ 提供 `browser`（`chrome` 别名）但无 `commands.update`、无 `browser.theme`、无 `chrome.pageAction`**；Firefox 全有且 `browser.theme` / `commands.update` 可用。

- **探测点：** `src/lib/config.js` tokens=`browser`, `browser.commands.update`, `chrome.commands` → 测试：`tests/lib/config.test.js`「imports config on Chrome 148+, where the browser namespace has no commands.update (#85)」+「restores defaults on Chrome 148+, where the browser namespace has no commands.update (#85)」+「still pushes every hotkey through browser.commands.update on Firefox (#85)」+「resolves onReady without chrome.commands (degraded shape keeps config loadable) (#88)」+「waits for async readiness before firing onReady callbacks」
- **探测点：** `src/options/options.js` tokens=`chrome`, `browser`, `browser.commands.update`, `chrome.commands.update`, `browserApi.commands.update`, `chrome.commands`, `chrome.storage.onChanged` → 测试：`tests/options/options.test.js`「treats the Chrome 148+ browser alias namespace as Chromium (native manager shown, list hidden)」+「still uses the in-page shortcut editor on Firefox (commands.update available)」+「takes the in-page editor branch when chrome.commands.update exists without a browser namespace」+「pushes a captured in-page shortcut to browser.commands.update on Firefox」+「never calls browser.commands.update on the Chrome 148+ shape (no update capability)」+「subscribes to chrome.storage.onChanged when the platform provides it」+「skips storage.onChanged subscription without crashing when the platform lacks it」+「renders a fallback label for a reserved command with an empty description」+「keeps the legacy MV2 reserved command name covered by the fallback label」
- **探测点：** `src/background/sw.js` tokens=`chrome.contextMenus`, `chrome.action.openPopup`, `chrome.pageAction.openPopup`, `browser`, `chrome.commands` → 测试：`tests/background/swPlatformShapes.test.js`「Chrome 148+ shape: completes onReady wiring, skips the theme branch, registers command listener」+「Chrome shape with action.openPopup: browserAction PDF menu opens the popup」+「Chrome shape without action.openPopup: browserAction PDF menu falls back to the website」+「Chrome shape: pageAction PDF menu path does not throw and falls back to the website (#88)」+「Firefox shape: reads the current theme and subscribes to theme updates」+「Firefox shape: pageAction PDF menu path opens the page-action popup (#88)」+「Degraded shape without chrome.commands: no command listener is registered」+「Degraded shape without chrome.contextMenus: no menus are created」
- **探测点：** `src/lib/i18n.js` tokens=`chrome.tabs` → 测试：`tests/lib/i18n.test.js`「auto-runs translateDocument when chrome.tabs exists」+「does not auto-run translateDocument when chrome.tabs is absent」
- **探测点：** `src/lib/ai/sseClient.js` tokens=`chrome` → 测试：`tests/ai/sseClient.test.js`「delivers status, data, and done through the port」+「reports port errors and cleans up」+「posts abort when external signal fires」+「pre-aborted signal sends abort before start」+「falls back to fetch when chrome exists but has no runtime.connect」+「reads the models.dev cache for apiBase when chrome.storage.local is available」+「streams text chunks from fetch」（fetch 兜底 5 格）
- **探测点：** `src/background/translationService.js` tokens=`chrome` → 测试：`tests/services/translationService.test.js`「marks makeRequest diagnostics as in-service-worker based on chrome.runtime.id (probe shape matrix, #88)」+「reports inServiceWorker false when chrome.runtime.id is unavailable」

**新增/修改探测时的纪律：** 先问「这个探测对哪些形态敏感？」，然后为每个形态登记一格测试（或 `// platform-probe-allow` + 理由）。lint 自测：`tests/scripts/checkPlatformProbes.test.js`（8 格）。

### 推理深度方言映射测试纪律（Reasoning-Depth Dialect Discipline，plan 32）

**规则：推理参数（providerOptions）有两个静默失败面——未知 key 被静默丢弃、值域不符抛错崩掉整个翻译。涉及 providerOptions 注入的测试必须满足以下纪律。**

- **方言对齐断言（漂移守卫）**：npm → 方言判据由 `resolveDialect` 单点持有（与 `createModelClient` 选 SDK 同一判据）；`tests/ai/reasoningDepth.test.js` 用**逐包对齐断言**锁定 `DIALECT_SDK_NPM_PACKAGES` 与 `aiProxy.js` 的 `SDK_MAP`——两处独立维护同一判据会漂移，且漂移只会静默失败（issue #88 教训）。
- **值域裁剪断言**：models.dev 声明值是**全生态并集**（mistral 声明 `max`、xai 声明 `xhigh`、anthropic 声明 `none`），**禁止照搬**；`buildProviderOptions` 对不被方言接受的值返回 `null`（不发送优于发错）。测试逐方言断言「生成集 ⊆ 方言接受集」。
- **线级实锤（wire-level）**：E2E `reasoning-depth.mjs` 读 mock `/request-log`，断言请求体真的出现 `reasoning_effort:"high"`；`Default` 对照组不得出现任何 reasoning 字段。「选项存在 / 落盘」只证明 UI 链，**只有请求体证明到达 wire**。
- **E2E 自清理铁律**：场景改动共享测试页后必须自清理（清 `dualtran:aiApplied:*` sessionStorage + `restorePage` + 重访硬断言纯净态）——`resetScenarioState` 不可靠（best-effort，失败静默吞）。否则污染后续场景基线（`visual-audit` 实测中招）。
- **隔离上下文**：涉及 provider/model 列表的 E2E 步（如 S12）必须跑在 `runWithIsolatedExtensionContext` 里——前序场景遗留的自定义 apiBase 会污染 model 列表。
- **缓存 key 段**：推理深度是 AI 翻译持久缓存 key 的一段（5 段 NUL 分隔）；测试必须断言「不同 depth → 不同 key」与「升级前 4 段条目不命中」——否则改深度会静默返回旧深度的译文。
- **陈旧 dist 陷阱**：E2E 前必须 `npm run build`——Playwright 加载 `dist/chrome/`，陈旧产物会让线级断言在错误的构建上判定。

### 反馈通道（User Feedback Channel，plan 35 / #116）

- **产物即契约：** 反馈产物（issue URL / 诊断块 / mailto）的字段集由 `src/lib/feedbackLink.js` 白名单构造唯一决定——测试须以负向断言锁住「调用方多传的字段不出现」（apiKey / apiBase / 页面内容 / 翻译文本哨兵）；任何新增携带字段先加白名单 + 测试，再接线。
- **E2E 登录墙形态：** 未登录浏览器点击预填链接会落 GitHub `/login?return_to=<预填 URL>`——断言必须经 `return_to` 解码回预填 URL 后再逐参数核对（`tests/browser-e2e/feedback-entry.mjs` `extractPrefillUrl`）；直连形态与登录墙形态都必须通过。**两形态断言是契约，不是妥协。**
- **新增检查点走效度演练：** `options-feedback` 检查点变更遵守视觉检查点规则（双向覆盖 + inject/clean 双相演练）；静态路径不得预填 `service` 参数（猜错误导分诊——负向断言已锁）。

### GitHub 模板守卫（GitHub Template Guard, #121）

- **用户面一律英文：** `.github/ISSUE_TEMPLATE/*` 与 `pull_request_template.md` 是 GitHub 直接渲染的静态文件，**没有 i18n 机制**（扩展的 `_locales/` 路由管不到 GitHub 网站）——任何 CJK 文案即缺陷。守卫 `tests/static/githubTemplates.test.js` 动态枚举 issue template 整目录（新增模板自动纳入）+ PR 模板，含检测器负例自测（CJK 命中 / 英文放行）。
- **form 字段 id 集被冻结：** `bug_report.yml` 的 15 个字段 id 是预填 URL（`buildIssueUrl`）与 E2E（`feedback-entry.mjs`）的契约——重命名字段 = 预填静默失效；守卫以完整有序集合锁死。
- **下拉值逐字节契约：** `feedbackLink.js` 映射出的 service/browser 值必须逐字节存在于对应字段的 options（GitHub 对不匹配的预填值静默丢弃）；改任一侧前先跑守卫。工作流内部注释刻意排除在本守卫外。

### core 边界（Core Boundary，plan 59 / plan 61）
- 规则：`src/core/**` 必须 host-free——不得出现宿主全局（chrome. / window. / document. / indexedDB / location. / alert( / confirm( / prompt(），相对 import 不得逃出 `src/core/`；模板插值内的引用同样扫描。宿主能力一律经注入（`serviceRuntime` / storage 适配器 / 翻译缓存契约）。
- lint：`scripts/check-core-boundary.js`（第 19 个 lint，pre-push-verify 第 19 项）；校准：`tests/manifest/coreBoundary.test.js` 三向（真树 PASS / 违规 RED 逐形状 / 字符串与假阳性放行）。
- 纪律：① 新增/迁移 core 代码 → 跑 `npm run lint:core-boundary`；② 改动注入面必须同步检查全部宿主接线（aiProxy 端口适配器 / translationService 门面 / Node CLI）与其测试；③ shim（`src/lib/ai/*` 等旧路径）只许 re-export，禁止夹带逻辑（`providerModelPreview` 的 chrome.storage 宿主胶水为已登记例外）；④ 失败面纪律：宿主无关入口（如 `translateGoogle`）不得把请求错误塌缩为空串，失败必须抛错且不得毒化会话 memo（plan 61）。

### Google 请求塑形（Request Shaping，plan 126）

- **批量传输契约：** Google 页面翻译默认走 `translate_a/t?client=dict-chrome-ex` 的 repeated-q POST；一块一个请求的旧路径只允许出现在 `googleTransport="legacy"` 回滚分支。传输门禁：`tests/services/googleBatchTransport.test.js` + `tests/contentScript/pageTranslator.googleBatchDispatch.integration.test.js`。
- **批处理边界：** 每个 HTTP 请求最多 4000 字符 / 24 块；批内 `q` 顺序与结果顺序一一对应；空 `q` 保位（`null` 视为空串）。边界格：`googleBatchTransport.test.js` + `translationService.test.js`。
- **限流纪律：** 429 / `automated queries` / 200+HTML 必须进入 `rate_limited` / `bad_response` 错误码 + 冷却；页面不得自动重锤；200+HTML 不得当空译文成功。测试：`tests/services/translationService.test.js` + `tests/background/googleRequestScheduler.test.js` + E2E `google-ban-ai-independence.mjs`。
- **请求数门禁：** 30 个 flex piece 的页面必须 ≤3 个 Google 请求，且至少一个请求携带多个 `q`；E2E `google-batch-request-shape.mjs`。pre-fix 构建的 30 请求必须使该断言红。
- **RED 能力：** 新断言必须先在 pre-fix 构建上验证失败，再在 post-fix 构建上验证通过；不得只对最终产物跑绿。

### 基础设施假设 → 测试映射表（M3 issue #33）

**规则：** CLAUDE.md「基础设施假设清单」的每条假设必须有测试引用（`check-infra-assumptions.js` CI 强制）。恢复机制类假设（observer 挂载点/死亡/重建、popstate 定时器、pageshow）100% 必须有测试；非恢复机制类假设 100% 必须有文档条目。新增基础设施假设时同步更新此表 + CLAUDE.md。

| 假设（CLAUDE.md） | 测试引用 | 三要素覆盖 |
|---|---|---|
| `document.body` 可能被框架整体替换（Turbo Drive `replaceWith`） | `pageTranslator.navRestore.integration.test.js`「T8」+ `floatingBtn.behavior.test.js`「turbo back-nav」2 个 | 死亡条件（body 替换）✅ 重建条件（host 重建/动态翻译恢复）✅ |
| `document.documentElement` 在 SPA 导航中存活 | 同上（T8 + turbo back-nav immediate） | 挂载点 ✅ |
| 挂 documentElement 的 observer 对 `<head>` 变化可见 → 必须过滤 head | `tests/browser-e2e/observer-feedback-loop.mjs`（4 组合 soak 计数稳定） | 过滤条件 ✅ |
| popstate 定时器不是可靠恢复机制（Turbo fetch 异步） | `floatingBtn.behavior.test.js`「turbo back-nav: body element replaced AFTER popstate 200ms check」 | 时序假设 ✅ |
| `pageshow` 只在 bfcache（`e.persisted`）触发 | `pageTranslator.navRestore.integration.test.js`「T5」 | 触发条件 ✅ |
| observer 挂载点必须用 `getObserverRoot()`，禁止 `document.body` | `tests/scripts/checkObserverMount.test.js`（lint 自测 5 个）+ `scripts/check-observer-mount.js`（CI 强制） | 挂载点 ✅ |
| Turbo 快照是 `cloneNode(true)`（不克隆 shadow root）；restore 恢复渲染快照不发请求 → 重建检查必须把"无 shadowRoot host"当作缺失，且必须要求"恰好一个" host 副本（duplicate 收敛，issue #43） | `floatingBtn.behavior.test.js`「turbo snapshot shell」4 个 +「duplicate hosts」2 个 + `singletonBtnGroup.test.js`「快照残留的 shadow-less shell host 在重建时被清除」+「singleton hover recovery — 失败态注入矩阵」3 个 +「duplicate hosts」2 个 + `navigation-recovery.mjs` Scene 6 | 死亡条件（快照渲染产生 shell）✅ 重建条件（三条路径重建 + singleton 清理 + 悬停自愈 + duplicate 收敛）✅ 恢复条件（无重复 host）✅ |
| 模块加载期定时器不可取消，可能在 DOM 上下文拆除后触发（vitest teardown / 页面卸载）→ 回调必须带 `typeof document === "undefined"` teardown 守卫（issue #47）；**且定时器可能在「宿主存活但 API 不完整」时中途触发**（coverage 仪器化 → 测试文件运行 >120ms → 回调在文件执行中途运行，薄 mock 如 `platformInfo: {}` 使回调链抛 TypeError 逃逸）→ **回调链整体必须失败遏制**（try/catch + console.warn，绝不外抛；issue #96） | `pageTranslator.navRestore.integration.test.js`「T9」+ `pageTranslatorHelpers.test.js`「T10」 | 时序假设（拆除后触发）✅ 守卫条件（无 document → no-op）✅ 遏制条件（薄 mock 下不外抛）✅ |
| 快照克隆块带 `data-dualtran-block` 属性但 **WeakMap 块状态不被复制**（`cloneNode(true)` 只克隆 DOM）→ 悬停守卫必须用 **WeakMap 身份判定**（`blockStateMap.get(el)`），禁止属性判定（#65） | `singletonBtnGroup.test.js`「未注册块悬停 — fail-safe 守卫 (#65)」5 格（含真 `cloneNode(true)` 克隆格） | 死亡条件（克隆块带属性无状态）✅ 守卫条件（WeakMap 判定 + 立即隐藏）✅ |
| `browser` 命名空间的存在**不是**「这是 Firefox」的判据——Chrome 148+ 提供 `browser`（`chrome` 别名）但无 `commands.update`；平台判定必须探测**能力**（`typeof browser.commands?.update === "function"`）。同理 `commands.getAll()` 的保留命令（`_execute_action` 等）`description` 为空，UI 必须按 `_execute_` 前缀兜底 i18n label（#85） | `tests/options/options.test.js`「renders a fallback label for a reserved command with an empty description」+「keeps the legacy MV2 reserved command name covered by the fallback label」+「treats the Chrome 148+ browser alias namespace as Chromium (native manager shown, list hidden)」+「still uses the in-page shortcut editor on Firefox (commands.update available)」+ `tests/lib/config.test.js`「imports config on Chrome 148+, where the browser namespace has no commands.update (#85)」+「restores defaults on Chrome 148+, where the browser namespace has no commands.update (#85)」+「still pushes every hotkey through browser.commands.update on Firefox (#85)」+ E2E `settings-advanced.mjs` H2（原生按钮可见，硬失败）+ H8（双形态 label 非空） | 能力条件（Chrome≤147/Chrome148+/Firefox 三分支）✅ 兜底条件（空 description → i18n label）✅ 负向不变量（Chromium 下列表隐藏）✅ |
| models.dev 以**其自身 ID** 为键（`google`/`xai`/`togetherai`…），与内部 ID（`google-gemini`/`grok`/`together`…）不同——以内部 ID 消费 models.dev 数据必须经 `providerRegistry.resolveModelsDevId()` 统一解析；否则 npm 解析失败 → 专用 SDK 永不选中 → 静默落 OpenAI 兼容 fallback（Gemini 原生 API 实测 404）。各模块自带映射副本 = 不对称缺陷（#88） | `tests/ai/createModelClient.test.js`「C5.1: google-gemini resolves the dedicated Google SDK via the models.dev alias (google)」+「C5.2: grok resolves @ai-sdk/xai via the models.dev alias (xai)」+「C5.3: together resolves @ai-sdk/togetherai via the models.dev alias (togetherai)」+ E2E `translation.mjs` multi-provider-ai（gemini 超时硬失败） | 别名条件（内部 ID ≠ models.dev ID 七组）✅ 负向不变量（`createOpenAICompatible` 未被调）✅ |

### 组件状态空间 → 可达性 → 测试引用矩阵（S1 失败状态可达性审计，issue #45）

**规则：** 每个持久 host 组件的每个失败状态（五态）必须引用**真实存在**的测试；失败态不可达 = 测试能力乘法模型中「状态可达性」因子为零（13-plan §2，第 8 次 bug 根因）。`scripts/check-state-reachability.js`（CI 强制）校验：
- **检查 A：** 矩阵每行的测试引用必须指向存在的测试文件（引用伪造/测试删除 = 硬失败）；
- **检查 B：** `src/` 下每个 `attachShadow` 调用点必须**要么**是矩阵组件行、**要么**在下方豁免列表——新 host 组件逃逸审计 = 硬失败（机制驱动枚举，Q2 定案）。

**五态定义：** `absent`（无 host）/ `detached`（host 脱离 DOM，句柄存活）/ `shell`（host 在但无 shadowRoot——Turbo 快照 cloneNode 产物）/ `healthy`（功能完好）/ `duplicate`（多副本，含 healthy-first / shell-first 双 flavor）。

**层次分工（S2, issue #49）：** E2E 证「态可达 + 可愈」（`self-heal-matrix.mjs` 注入 DOM 形状直造，快一个数量级）；**路径级归因只在单元层**（E2E 里 observer 必被注入 mutation 被动触发，无法与显式触发严格分离）。句柄状态（null / 陈旧）无法从页面注入——absent 与 detached 在 DOM 层同形，句柄维度归单元层 jsdom 构造。

| 组件 | 状态 | 可达性（单元 / E2E） | 测试引用 |
|---|---|---|---|
| floatingBtn | absent | 单元 ×3 路径 + E2E ×2 触发 | `floatingBtn.behavior.test.js`「absent host」3 个；`self-heal-matrix.mjs` absent 行 |
| floatingBtn | detached | 单元 ×3 路径 + E2E ×2 触发 | `floatingBtn.behavior.test.js`「detached host」3 个 +「turbo back-nav」2 个；`self-heal-matrix.mjs` detached 行 |
| floatingBtn | shell | 单元 ×3 路径 + E2E ×2 触发 | `floatingBtn.behavior.test.js`「turbo snapshot shell」4 个；`self-heal-matrix.mjs` shell 行 |
| floatingBtn | healthy | 单元（负向对照）+ E2E（同实例标记法） | `floatingBtn.behavior.test.js`「healthy host: observer must NOT rebuild」+「three-state」行为组；`self-heal-matrix.mjs` healthy 对照行 |
| floatingBtn | duplicate | 单元 ×3 路径 + E2E ×2 触发 + 复用 | `floatingBtn.behavior.test.js`「duplicate hosts」4 个（双 flavor × popstate/observer/pageshow）；`self-heal-matrix.mjs` duplicate 行；`navigation-recovery.mjs` Scene 1 Step 5 |
| singletonBtnGroup | absent | 单元 + E2E ×2 触发 | `singletonBtnGroup.test.js`「absent host」+「lazy trigger: absent host + NO interaction」；`self-heal-matrix.mjs` absent 行 |
| singletonBtnGroup | detached | 单元 + E2E ×2 触发 | `singletonBtnGroup.test.js`「detached host」+「createSingletonButtonGroup — detached host recovery」；`self-heal-matrix.mjs` detached 行 |
| singletonBtnGroup | shell | 单元 + E2E ×2 触发 | `singletonBtnGroup.test.js`「快照空壳 shell」+「lazy trigger: shell host + NO interaction」；`self-heal-matrix.mjs` shell 行 |
| singletonBtnGroup | healthy | 单元（负向对照）+ E2E（同实例标记法） | `singletonBtnGroup.test.js`「healthy host + 悬停 → 不重建」；`self-heal-matrix.mjs` healthy 对照行 |
| singletonBtnGroup | duplicate | 单元（双 flavor + 懒触发保持）+ E2E ×2 触发 | `singletonBtnGroup.test.js`「duplicate hosts」3 个（健康优先 / 空壳优先 / NO interaction 保持）；`self-heal-matrix.mjs` duplicate 行 |
| controller | absent | 单元 + E2E | `content.integration.test.js`「does nothing at all when videoSubtitleEnabled is false」+「deactivates cleanly: removes host, native hiding and restores DOM」；`video-subtitle.mjs` 第 1/5 步 |
| controller | healthy | 单元 + E2E | `content.integration.test.js`「activates on enable, mounts the overlay and hides native captions once cues exist」及同文件其余 18 格；`video-subtitle.mjs` 第 2–4/6 步 |
| imageTools | absent | 单元 | `imageTools.test.js`「hides after pointerout (with grace delay) and removes the host on disable」 |
| imageTools | healthy | 单元 | `imageTools.test.js`「shows the translate button after the configured delay and triggers onTranslate」+「renders translated / loading / retranslate button states」 |
| entryButton | absent | 单元 | `overlays.test.js`「renders localized titles per state and toggles on click」 |
| entryButton | healthy | 单元 | `overlays.test.js`「renders localized titles per state and toggles on click」 |
| statusPill | absent | 单元 | `overlays.test.js`「shows status text, hides, and wires the retry button」 |
| statusPill | healthy | 单元 | `overlays.test.js`「shows status text, hides, and wires the retry button」+「destroy removes every pill host」 |
| autoAdaptUi | absent | 单元 + E2E | `autoAdaptUi.test.js`「renders a non-translatable shadow-DOM prompt and wires confirm/dismiss」+「marks and reads normalized hosts per session storage」；`image-translation.mjs` 第 7c 步（dismiss 移除 banner、忽略站点不重复提示） |
| autoAdaptUi | healthy | 单元 + E2E | `autoAdaptUi.test.js`「renders a non-translatable shadow-DOM prompt and wires confirm/dismiss」；`image-translation.mjs` 第 7c 步（检测到漫画页 → 提示条 → 确认生效） |

**注入器（S2, issue #49）：** `injectHostState(page, component, state)` / `readHostState(page, component)` 落 `tests/browser-e2e/setup.mjs`——DOM 形状直造失败态，不复现旅程。复用 2 处：`self-heal-matrix.mjs`（主矩阵）+ `navigation-recovery.mjs`（Scene 1 Step 5）。

**管理器层（C1/M5）：** 上表十格的机制现由 `hostLifecycle.js` 统一承载（`registerHost` 句柄的 `enable`/`disable`/`ensure`/`rebuild` 动词 + `recovery: "eager"|"lazy"` 声明；谓词唯一实现 `hasFunctionalHost(hostId)`）。组件层测试（上表全部引用）继续作为端到端契约（行为零变化）；管理器自身契约由 `hostLifecycle.test.js` 26 个锁定：注册默认 disabled / disable 清全部副本 / ensure 幂等收敛 / rebuild 无条件 / **disabled 拦阻三种 eager 触发**（负向不变量）/ eager 时序逐毫秒保真（popstate 200ms / observer 300ms clear+reschedule debounce / pageshow 即时）/ create() 抛错韧性 / **第三宿主一行注册验收**（M5 标尺）/ 谓词五态语义。RED 反向验证已做：移除 disabled 守卫 → ①/⑤/⑧ 三格精确变红；改 200ms→100ms 与 `count!==1`→`count===0` → 时序格 + duplicate 格精确变红。

**豁免记录（transient 组件，4 条，各含理由 + 上游影响评估）：**
- `showOriginal` — 理由：transient tooltip，`absent` 为设计正常态、无持久 host id、每次 `show()` 重挂天然自愈；上游影响：失败形态为不可见 ghost，无用户可见故障。若 S3 分支枚举发现反例再升级为覆盖。
- `showTranslated` — 理由：同 showOriginal（transient tooltip，无导航监听，重挂自愈）；上游影响：无用户可见故障。
- `translateSelected` — 理由：transient（宿主为按需创建/销毁的选区工具条）；上游影响：无用户可见故障。
- `popupMobile` — 理由：transient（popup 上下文内的一次性 host）；上游影响：无用户可见故障。

### 三态断言库（Tri-state Assertion Library，S4 issue #53）

host 类元素的断言**必须**区分三态，禁止双态存在性布尔（`exists` / `inDOM`）。三件套落 `tests/browser-e2e/setup.mjs`：

| API | 角色 | 签名 |
|---|---|---|
| `readHostState(page, component)` | 纯读取（S2） | → `{count, state: "absent"\|"shell"\|"healthy", hasButtons, hostFound}` |
| `assertHostState(page, component, expected, opts)` | 断言 | `expected ∈ "healthy"\|"shell"\|"absent"\|"any"`；`opts = {count?, label?}` |
| `waitForHostState(page, component, expected="healthy", opts)` | 轮询等待 | `opts = {count?, timeoutMs?, pollMs?, label?}`；超时报最后状态 JSON |

**语义矩阵：**
- `"healthy"` → `state === "healthy" && hasButtons === true`（组件感知就绪：floating = btnOriginal/btnGoogle/btnAi 三键齐备；singleton = `.dualtran-btn-group`）
- `"shell"` → `state === "shell"`（Turbo 快照 cloneNode 产物：host 在、shadowRoot 不在）
- `"absent"` → `state === "absent"`（负向断言：hide() 场景 / singleton 懒触发）
- `"any"` → 跳过 state/hasButtons 检查（`opts.count` 若给仍生效）
- `opts.count` → 精确副本数（如 `count: 1` 收 convergence；duplicate 注入 = `healthy` + `count: 2`）

**H1/H2 lint（第 10 个，`scripts/check-host-state-assertions.js`）：** 扫描 `tests/browser-e2e/*.mjs`（排除 `setup.mjs`）：
- **H1**：同行含 host 选择器字面量且处于布尔上下文（`!!` / `Boolean(` / `!document.` / `.length`）→ 违规；同行含 `shadowRoot` 或 `// host-state-allow` 豁免。
- **H2**：`inDOM` 词元 → 违规（标记豁免）——迁移后该词应绝迹。
- 诚实边界：单独 `exists:` 字段赋值与间接引用（HOST_IDS 映射）不被自动捕获——lint 是护栏不是证明器，靠词汇规范 + review + 断言助手兜底。

**迁移指引：** 等待宿主出现 `waitForFunction(!!host)` → `waitForHostState(page, component, "healthy", {timeoutMs})`（语义升级：shell 出现必须超时失败）；存在性断言 → `assertHostState(page, component, "healthy"[, {count, label}])`；负向（验证未创建 / 保持注入态）→ `assertHostState(..., "absent"|"shell", {count})`。按钮级读取（shadowRoot 内 `getElementById("btnGoogle")` 等）不属于 host 分类，不迁移。

**真实站点工具（S5 升级，issue #57；多站点扩展 plan 34 / #114；客户端路由往返 plan 36 / #123）：** `scripts/real-site-verify.mjs` 已执行器化——三态分类/注入原语抽至 `tests/shared/host-state.mjs`（与 `tests/browser-e2e/setup.mjs` 共享，S4 Q4 残留消解）；场景库 = `scripts/canary-scenarios.mjs`（声明式数据，`source` 字段追溯用户报告/事故编号；**18 个 CI 场景覆盖 10 站**（含 plan 36 客户端路由往返 ×5：nextjs /docs、nuxt /modules、svelte /docs、angular /tutorials、vercel /about）+ `LOCAL_SCENARIOS` 本地层 x.com）；CLI：`--scenario=<name>` 单跑 / `--include-local` / `--list` 列场景 / 无参=CI 全库 / `--url=` ad-hoc 保留 / `--self-test` hermetic（未映射场景 `SKIP-DATA`）。常态化：`.github/workflows/canary.yml`（周一 3:00 UTC + 手动，失败自动开 issue——去重/自动关闭）+ `release.yml` 发布硬门禁。**前提守卫（plan 36）**：往返场景用 `tests/shared/document-identity.mjs`（`performance.timeOrigin` + 每文档随机 token，导航前后对比）断言「同文档客户端路由」前提——整页加载/落点漂移 → `SKIP-DATA`（既不误红也不静默浅测；需人工核对站点渲染模式是否改版）；`CANARY_SIMULATE_FULLLOAD` 为校准钩子（workflows 永不设置）。

**译文真伪门禁（plan 34）：** `tests/shared/translation-quality.mjs`——共享采集器 `collectTranslationQualityInPage`（`page.evaluate` 注入，`<translated>` ∪ `.dualtran-result-container` 用 Set 去重；plan 36 起支持 `{visibleOnly: true}`——跳过 `getClientRects().length === 0` 的元素，供往返场景排除「旧路由隐藏残留」的计数虚增）+ 纯判定 `evaluateQualityGate`（`nonEmpty ≥ max(10, 20%×count)` ∧ `cjk/nonEmpty ≥ 30%`；场景级 `quality` 字段部分覆盖；self-test 用 `SELF_TEST_QUALITY` 放松 floor 至 1——mock 页微型）。单测 `tests/shared/translationQuality.test.js`（14 格；⑤⑥⑧ 两假绿洞复现格 + ⑪⑫⑬ visibleOnly 格先 RED 后 GREEN）+ `tests/shared/documentIdentity.test.js`（7 格，document-identity 原语）。**退出码三态**：0=PASSED / 1=FAILED / 2=SKIPPED-ENV（gtx 限流→预检或失败归因；SKIP 不发不关 issue、不重试、release 放行但 `::warning::`）。**SKIP-DATA（plan 36）**：前提失效（自检未映射 / 同文档前提破）→ `[SKIP-DATA]`，exit 保持 0——绝不静默浅测。**铁律：假绿比没门禁更危险**——新门禁落地必须先对干净产物验阴性（self-test 存档），再对缺陷产物验阳性（`CANARY_SIMULATE_THROTTLE` / `CANARY_SIMULATE_FULLLOAD` 演练存档）。**跨文档身份检测教训**：不能用「新文档里会被重置」的信号（每 realm 计数器会重置、跨文档恒相等）——必须用每文档唯一且可比较的信号（`performance.timeOrigin` + 每文档随机 token）。

## Test Naming Conventions

### Unit Tests vs Integration Tests

| Suffix | Type | Characteristics |
|------|------|------|
| `*.test.js` | Unit test | Imports a **single** source module, tests its function input/output. Pure function tests typically use zero mocks. | |
| `*.integration.test.js` | Integration test | Imports **multiple** source modules, tests their **combined behavior** — whether the seams between modules are correct. | |
| `*.aimock.integration.test.js` | aimock integration test | Integration tests that require a real aimock HTTP server (`beforeAll`/`afterAll` manages lifecycle). | |

### background/ Four-Layer Decomposition Pattern

`tests/background/` uses four-layer naming for each functional domain (actionClick, autoTranslate, command, contextMenu, icon, install, etc.):

| Suffix | Source Module | Test Content | Mock Requirements |
|------|--------|----------|-----------|
| `*Helpers.test.js` | `xxxHelpers.js` | **Pure decision functions**: return message objects, status strings, or null. | None (pure functions) | |
| `*ExecutionHelpers.test.js` | `xxxExecutionHelpers.js` | **Effect builders**: convert decisions into typed effect descriptors `{ type, tabId, ... }`, executed via injected callbacks. | None or `vi.fn()` callbacks only | |
| `*Flow.integration.test.js` | Helpers + ExecutionHelpers | **Data flow verification**: whether Helper output correctly serves as ExecutionHelper input. | None (still data layer) | |
| `*DispatchLoop.integration.test.js` | Helpers + ExecutionHelpers + Executor | **Full dispatch loop**: creates real executor + `vi.fn()` side-effect handlers, verifies end-to-end call chain. | `vi.fn()` injection | |

This embodies the **functional core / imperative shell** architecture: decision logic (Helpers) are pure functions, side-effect execution (ExecutionHelpers) is isolated via dependency injection.

---

## Vitest Environment Configuration

Environment is specified per directory in `vitest.config.js` via `environmentMatchGlobs`:

| Directory | Environment | Reason |
|------|------|------|
| `tests/popup/**` | `jsdom` | Requires DOM API (document, window) |
| `tests/contentScript/**` | `jsdom` | Requires DOM API |
| `tests/options/**` | `jsdom` | Requires DOM API |
| All others | `node` | No DOM needed |

Coverage thresholds: lines 85%, functions 85%, branches 80%, statements 85%.

---

## Chrome API Mock Patterns

### Pattern A: Shared Factory (recommended for tests needing full chrome.*)

```js
import { createMockChrome } from "../fixtures/chrome/mockChrome.js";

beforeEach(() => { globalThis.chrome = createMockChrome(); });
afterEach(() => { delete globalThis.chrome; });
```

`createMockChrome()` provides full `chrome.storage` (local/sync/session areas + onChanged listener), `chrome.runtime` (sendMessage + onMessage._emit), `chrome.tabs`, `chrome.action`, `chrome.contextMenus`, `chrome.i18n`, `chrome.commands`.

Supports `overrides` parameter for deep-merge custom behavior:

```js
globalThis.chrome = createMockChrome({
  runtime: { id: "custom-id" },
  tabs: { query: vi.fn(() => Promise.resolve([])) },
});
```

### Pattern B: vi.stubGlobal (lightweight, stub only needed APIs)

```js
vi.stubGlobal('chrome', { runtime: { connect: vi.fn(() => mockPort) } });
afterEach(() => { vi.unstubAllGlobals(); });
```

Suitable for tests needing only a few Chrome APIs (e.g., sseClient only needs `runtime.connect`).

### Pattern C: vi.hoisted + vi.mock (heavy mocking)

```js
const mockState = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  storageMock: { get: vi.fn(), set: vi.fn() },
}));

vi.mock("../../src/lib/config.js", () => ({
  twpConfig: { get: (...args) => mockState.storageMock.get(...args) },
}));
```

`vi.hoisted` ensures mock state objects are created before `vi.mock` factory execution. Suitable for tests like translation services that need to mock multiple module dependencies.

---

## DOM Testing Pattern

Content script and options page tests use JSDOM to build standalone DOM:

```js
import { JSDOM } from "jsdom";

function createButton() {
  const dom = new JSDOM('<button class="dualtran-hide"><span>AI</span></button>');
  const btn = dom.window.document.querySelector("button");
  btn.btnAiTxtNode = btn.querySelector("span");
  return btn;
}

test("applyAiSuccessState should set success style", () => {
  const btn = createButton();
  applyAiSuccessState(btn);
  expect(btn.classList.contains("dualtran-ai-success")).toBe(true);
});
```

Each test file defines its own DOM factory function, avoiding shared global document state.

---

## Fixtures Directory

```
tests/fixtures/
├── chrome/
│   └── mockChrome.js          # Chrome API mock factory (see above)
├── dom/
│   ├── samplePage.html        # Sample HTML page for translation testing
│   └── translatedPage.html    # Translated HTML page (for comparison)
├── ai/
│   ├── openai-success.sse.txt # OpenAI SSE response sample (data: {choices:[...]} + [DONE])
│   └── gemini-success.json    # Gemini generateContent response sample
└── aimock/
    └── llm.json               # LLMock fixture data (see mock-server/CLAUDE.md §5)
```

### Fixture File Purposes

- **`mockChrome.js`** — Shared infrastructure for all tests needing `chrome.*` APIs. Each call returns a fresh instance, ensuring test isolation.
- **`dom/*.html`** — Used in content script tests to simulate real web page structures.
- **`ai/*.sse.txt / *.json`** — Static input data for AI response parsing tests.
- **`aimock/llm.json`** — Request matching rules and predefined responses for the aimock server (see `mock-server/CLAUDE.md`).

---

## Mock Server (tests/mock-server/)

`tests/mock-server/` contains LLM mock servers that can be programmatically started in tests.

| File | Port | Purpose |
|------|------|------|
| `mock-llm-server-aimock.js` | 8788 | Based on @copilotkit/aimock, supports 7 providers + scenario switching + fixture-driven |
| `mock-anthropic.js` | — | Koa, simulates Anthropic SSE (parses `<译泽>` tags) |
| `mock-gemini.js` | — | Koa, simulates Gemini API (parses `<译泽>` tags) |

Usage in vitest tests:

```js
import { startAimockLlmServer, stopAimockLlmServer } from "../mock-server/mock-llm-server-aimock.js";

let server;
beforeAll(async () => { server = await startAimockLlmServer(8788); });
afterAll(async () => { await stopAimockLlmServer(server); });
```

See `mock-server/CLAUDE.md` for detailed documentation.

---

## Browser E2E Tests

`tests/browser-e2e/` is a modular **Playwright** E2E suite (not vitest) that loads the built extension in real Chromium. Each scenario is an independent `.mjs` file, orchestrated by `run-all.mjs`.

### How to Run

```bash
npm run test:e2e:all                          # run all scenarios
npm run test:e2e:translation                  # translation scenario only
npm run test:e2e:popup                        # popup page scenario only
npm run test:e2e:settings-translation         # language + translation + AI provider settings scenario only
npm run test:e2e:settings-appearance          # appearance settings scenario only
npm run test:e2e:settings-advanced            # advanced settings scenario only
npm run test:e2e:error-edge                   # error recovery scenario only
npm run test:e2e:install                      # first-run scenario only
node tests/browser-e2e/run-all.mjs --scenario=popup-behavior    # popup page behavior verification
node tests/browser-e2e/run-all.mjs --scenario=options-behavior  # options page behavior verification
npm run test:browser-e2e:aimock               # backward compatible (re-exports run-all.mjs)
node tests/browser-e2e/run-all.mjs --scenario=popup   # run a single scenario directly
node tests/browser-e2e/run-all.mjs --scenario=settings --grep=translation  # filter by name
```

### Prerequisites

1. Must run `npm run build` first (Playwright loads `dist/chrome/`)
2. Scenarios needing mock servers (`needsMock: true`) auto-start aimock subprocess; others use `setupBasic()` to skip mock

### Directory Structure

```
tests/browser-e2e/
├── setup.mjs                         # Shared harness: two-layer startup (setupBasic/setupFull) + ErrorCollector + utility functions
├── run-all.mjs                       # Scenario orchestrator: --scenario / --grep filtering, fault-tolerant (setupFull failure still runs basic scenarios)
├── translation.mjs                   # Translation features (13 steps, migrated from browser-e2e.mjs)
├── install-firstrun.mjs              # Installation & first-run verification (4 steps)
├── settings-translation.mjs          # Language + translation + AI provider settings (10 steps)
├── settings-appearance.mjs           # Appearance settings (5 steps)
├── settings-advanced.mjs             # Advanced settings: keyboard shortcuts + storage + other (6 steps)
├── popup-controls.mjs                # Popup page interactive controls (6 steps, 11 controls)
├── popup-behavior.mjs                # Popup page behavior verification (4 steps: translateSelected button, hover translation, language detection, etc.)
├── options-behavior.mjs              # Options page behavior verification (9 steps: translateSelected, hover original text, link translation, pre tags, Ctrl×2 shortcuts, etc.)
└── error-edge.mjs                    # Error recovery & edge cases (6 steps)
```

`launchExtensionBrowser()` injects a monkey patch via `addInitScript` to force all pages' `attachShadow({ mode: "closed" })` to `mode: "open"`, ensuring Playwright's `evaluate()` can penetrate all shadow DOMs for behavior verification.

### Module Contract

Each scenario file exports:

```js
export const name = "settings-appearance";   // scenario name
export const needsMock = false;             // true → setupFull(), false → setupBasic()
export const smoke = true;                  // true → included in --smoke quick regression subset
export async function run(scope) {           // scope contains context/page/extensionId/serviceWorker/testPageUrl/verifyPageUrl/longPageUrl/dynamicContentPageUrl/frPageUrl/linkSourceUrl/linkTargetUrl/collector/mockServerConfig
  // scenario logic
}
```

### Smoke Quick Regression Subset

`--smoke` flag only runs scenarios marked `smoke = true` (no Mock server needed, few steps, pure UI interaction), suitable for CI quick gates:

```bash
npm run test:e2e:smoke   # completes in 3-5 minutes, about 6 scenarios
```

Smoke scenario selection criteria: `needsMock: false` + validates core paths + few steps. Current smoke scenarios:

| Scenario | Steps | Description |
|------|--------|------|
| install-firstrun | 4 | Basic installation flow |
| settings-appearance | 5 | Dark mode + colors + popup styles |
| settings-advanced | 6 | Keyboard shortcuts + storage + other |
| popup-controls | 6 | Popup page 11 controls |
| popup-behavior | 4 | Popup page behavior verification |
| options-behavior | 9 | Options page behavior verification |

### Hover Target Fidelity (合成事件命中测试纪律, #65)

E2E 里用 `dispatchEvent(new MouseEvent("mouseover"))` 派发悬停时，**目标选择必须是真实指针可命中的已注册元素**——合成事件**绕过浏览器命中测试**，能命中 `display:none` / 零尺寸元素，而真实鼠标不能。

- **规则：** 悬停目标优先 `querySelector("[data-dualtran-block]")`（`registerBlock` 两种显示模式下都打桩：newLine 在 `<translated>`、replaceOriginal 在容器），再回退 `translated`。裸 `querySelector("translated")` 在 replaceOriginal 形态下可能选中**空的、`display:none` 的未注册产物**。
- **实证（#65 全量跑回归）：** 前序场景遗留 `whereToDisplayTranslatedText=replaceOriginal` 后，`singleton/absent/hover` 自愈格悬停到隐藏产物 → **#65 守卫正确拒绝**（NQ3：未注册块不显示组）→ host 不再重建 → 格失败；悬停真正的 `[data-dualtran-block]` 容器 → 守卫通过 → 重建 + 定位成功。修复 = 悬停目标选择，非产品代码。
- **连带纪律：** 任何「悬停未注册/隐藏元素期望某种行为」的断言都必须先问「真实指针能命中它吗」——不能，则断言与真实用户语义脱节，属测试保真度缺陷（呼应 M2 模拟忠实度审计）。

### Mock Mode Configuration

`tests/browser-e2e/browser-e2e-config.mjs` always uses aimock server:

| Mode | Port | Expected AI Response Fragment | Mock Server Script |
|------|------|-----------------|----------------|
| `aimock` | 8788 | `"🌐[aimock]"` | `mock-llm-server-aimock.js` |

### ErrorCollector

Shared error collector (`scope.collector`), API:
- `collector.record(source, text, url)` — record error
- `collector.attachPage(page, label)` — attach page console/exception listener
- `collector.attachServiceWorker(sw)` — attach SW console listener
- `collector.collectExtensionErrors(page, extId)` — check chrome://extensions
- `collector.printSummary()` — print actionable/benign/fatal classified summary

---

## MCP E2E Debug Helper (tests/mcp-e2e/)

> ⚠️ **MCP E2E is a development-time debug helper tool, not a CI gate.**
> CI quick regression: `npm run test:e2e:smoke` (3-5 minutes)
> Full regression: `npm run test:e2e:all`

`tests/mcp-e2e/` contains E2E component tests that run directly in Claude Code via Chrome DevTools MCP.

### Why add MCP E2E when Playwright E2E already exists?

Playwright E2E (`browser-e2e/` modular suite) is a complete end-to-end regression test suite, suitable for CI/CD and pre-release verification. But it has two inconveniences in daily development:

1. **Cannot run directly in Claude Code conversation** — Playwright is an independent Node.js script requiring separate terminal execution of `npm run test:browser-e2e:aimock`; Claude Code cannot observe intermediate states or dynamically adjust tests
2. **Running the full 13 steps takes a long time each time** — after changing an AI translation-related function, you just want to quickly verify Mock server response correctness, without running Google translation, dark mode, options page persistence and other irrelevant steps

MCP E2E solves both problems: type `/run-e2e-mcp` in Claude Code, and Claude Code directly controls Chrome via MCP tools (loading extension, navigating pages, executing JS, verifying results). Developers can see each component's test results in real time and can run just one test. Feedback in seconds after code changes, without leaving Claude Code.

**The three are complementary, not replacements**:
- **Playwright E2E (full)**: complete pipeline regression (content script → port → SW → API → DOM), must run before release. Command: `npm run test:e2e:all`
- **Playwright E2E (Smoke)**: quick regression subset (3-5 minutes), suitable for CI gates. Command: `npm run test:e2e:smoke`
- **MCP E2E**: development-time debug helper, component-level quick verification, not included in CI. Type `/run-e2e-mcp` in Claude Code

### Differences from Playwright E2E

| | Playwright (`browser-e2e/`) | MCP (`mcp-e2e/`) |
|---|---|---|
| **Execution** | `npm run test:browser-e2e:aimock` | `/run-e2e-mcp` in Claude Code |
| **Test engine** | Playwright + Node.js scripts | Chrome DevTools MCP tool calls |
| **Browser management** | Playwright auto-starts Chromium | MCP auto-starts system Chrome |
| **Extension loading** | `--load-extension` CLI flag | MCP `install_extension` tool |
| **Test scope** | Full pipeline (Content Script → port → SW → API → DOM) | Component-level independent verification (Google Translate, button UI, SW→Mock, multi-provider, config) |
| **AI translation verification** | Full end-to-end: auto-improvement → per-node `🌐[aimock]` check | SW directly fetches Mock server to verify response |
| **Suitable scenarios** | CI/CD, pre-release full regression | Development-time quick verification, headless environment debugging |
| **Display required** | Yes (`headless: false`, Chrome extension limitation) | Yes (MCP-launched Chrome also needs display) |
| **Known limitations** | None | `chrome.runtime.connect` port messages don't work under CDP control |

### Test Checklist (9 tests)

| Test | Verification |
|------|----------|
| Test A | Google Translate: trigger translation → `<translated>` node appears |
| Test B | Button UI: inline button group + AI button exists and visible |
| Test C | SW→Mock direct: SW fetch Mock server → `🌐[aimock]` response correct |
| Test D | Multi-provider: OpenRouter + Anthropic + Gemini + wildcard routing + 401 error scenarios |
| Test E | Extension config: `chrome.storage.local` read/write + nested objects + recovery |
| Test F | Provider dropdown: `#aiProvider` ≥ 5 options including OpenAI/Anthropic/Gemini |
| Test G | Generic panel fields: switch provider → `#genericApiKeyLabel` and other labels update |
| Test I | Model selection loading state: `#genericModel` from disabled to enabled and populated |
| Test J | Popup page language→storage round-trip: change language → read `chrome.storage.local` |

> **Note**: Test H (API Key password field visibility toggle) has been removed — this feature is not yet implemented (`apiKeyGeneric` is a plain text input, no `type="password"` and no toggle button).

### File Structure

```
tests/mcp-e2e/
└── start-test-servers.js   # Start mock LLM (port 8788) + static test page server (random port)
.claude/skills/
└── run-e2e-mcp.md          # MCP E2E test instructions (9 tests, A-G + I-J)
```

### How to Run

Type `/run-e2e-mcp` in Claude Code to automatically execute 9 component tests:

| Test | Verification |
|------|----------|
| Test A | Google Translate: trigger translation → `<translated>` node appears |
| Test B | Button UI: inline button group + AI button exists and visible |
| Test C | SW→Mock direct: SW fetch Mock server → `🌐[aimock]` response correct |
| Test D | Multi-provider: OpenRouter + Anthropic + Gemini + wildcard routing + 401 error scenarios |
| Test E | Extension config: `chrome.storage.local` read/write + nested objects + recovery |
| Test F | Provider dropdown: `#aiProvider` ≥ 5 options including OpenAI/Anthropic/Gemini |
| Test G | Generic panel fields: switch provider → `#genericApiKeyLabel` and other labels update |
| Test I | Model selection loading state: `#genericModel` from disabled to enabled and populated |
| Test J | Popup page language→storage round-trip: change language → read `chrome.storage.local` |

### MCP Configuration

Configure `chrome-devtools-mcp` in `.mcp.json` (official Google Chrome DevTools MCP v1.3.0) and enable `--category-extensions`. Skill definition is in `.claude/skills/run-e2e-mcp.md`.

---

## Conventions for Writing New Tests

### 1. File Location

Test files are placed in subdirectories corresponding to `src/`:

```
src/contentScript/aiUiState.js   →  tests/contentScript/aiUiState.test.js
src/lib/ai/providerRegistry.js   →  tests/ai/providerRegistry.test.js
src/background/actionClick*.js   →  tests/background/actionClick*.test.js
```

### 2. Pure Functions First

If the module under test is a pure function (no side effects, no Chrome API dependency), directly import and assert return values, **no mocks needed**:

```js
import { resolveDesktopToggleTranslationMessage } from "../../src/background/actionClickHelpers.js";

test("should return translateThisPage when tab is not translated", () => {
  const msg = resolveDesktopToggleTranslationMessage({
    pageIsTranslated: false,
    targetLang: "zh",
  });
  expect(msg).toBe("translateThisPage");
});
```

### 3. Use Shared Factory for Mock Chrome API

Don't hand-write chrome mock. Use `createMockChrome()`:

```js
import { createMockChrome } from "../fixtures/chrome/mockChrome.js";

beforeEach(() => { globalThis.chrome = createMockChrome(); });
afterEach(() => { delete globalThis.chrome; });
```

### 4. Integration Test Naming

Cross-module test filenames must include `.integration.`:

```
goodName.integration.test.js   ✓
goodName.test.js               ✓ (unit test)
goodName.spec.js               ✗ (vitest does not include .spec)
```

### 5. Tests Needing Real HTTP

Use `beforeAll`/`afterAll` to manage server lifecycle, don't start/stop in each test:

```js
let server;
beforeAll(async () => { server = await startAimockLlmServer(0); }); // port 0 = random port
afterAll(async () => { await stopAimockLlmServer(server); });
```

### 6. Local Factory for DOM Tests

Each test file defines its own DOM factory function, don't share global document:

```js
function createDom() {
  return new JSDOM('<div id="genericAiSettings"><input id="genericApiKey"></div>');
}
```

### 7. Vitest Configuration Enabled

- `globals: true` — `describe`/`test`/`expect`/`vi` etc. don't need import
- `restoreMocks: true` — automatically restores all mocks after each test

## i18n 纪律（spec 47 / #157 —— 新增/修改任何用户可见文案前必读）

- 流程：键进 `src/_locales/en/messages.json`（**必须带 `description`**）→ `npm run i18n:sync` → zh_CN/zh_TW 手译 → RED-first 断言（先复现缺失/回退再修）。
- 读法：content-script 写点一律 `getMessageWithFallback`；options 一律 `i18nOrDefault`。**禁止自写环境守卫**（`typeof chrome` 会挂 platform-probe lint 硬失败）。
- 动态前缀（provider 名 / 语言名 / 快捷键）必须走 `$NAME$` 占位符族 + `placeholders.$N` 映射；全枚举守卫在 `tests/static/i18nCompleteness.test.js`（按名对齐、顺序自由、legacy 字面值样式镜像 en）。
- description 冻结：`tests/static/i18nDescriptions.test.js` + `fixtures/i18nDescriptions/legacyNoDescription.json`（shrink-only —— 键补描述后必须从清单摘除）。
- L1 豁免语法 `// i18n-exempt: <category> — <理由>`；**`legacy` 类计数必须保持 0**（新豁免一律不许 legacy；data / platform 需逐条理由）。
- 改动五面（options / popup / 浮动组 / 悬停框 / 划词面板）任一文案渲染 → 先 `npm run build` 再跑 `--scenario=i18n-sentinel`。
- 改动守卫自身（check-i18n-* / 哨兵）→ 跑对应自测 + `node scripts/check-i18n-channels.js` 三方核对 + `npm run i18n:check`。

