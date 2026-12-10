#!/usr/bin/env bash
# pre-push verify (L3): 一键本地校验，push 前必须运行。
#
# 覆盖：
#   1. 20 个 lint 脚本（断言强度 / 模式对称 / 规则对称 / i18n / i18n 写点 / UI 状态初始化 / observer 挂载 / mock 忠实度（E2E）/ vitest mock 保真度 / 基础设施假设 / 状态可达性 / 宿主三态断言 / 视觉检查点 / 平台形态矩阵 / 内容更新通道一致性 / 通告通道一致性 / i18n 通道一致性 / i18n 真翻译（plan 65）/ 意图读取点登记 / core 边界（plan 59））
#   2. 全量 vitest
#   3. 构建（webpack：chrome + firefox 双目标）+ web-ext lint 门禁（firefox 警告白名单）
#
# 用法：npm run verify
# 任意一步失败 → 非零退出，阻止 push 前的遗漏。
#
# 说明：项目是 solo dev + agent 协作流，CI 已强制「全绿才可合并」，
# 本脚本补的是「推之前本地验证」——避免 CI 反复红浪费 25 分钟/轮。

set -euo pipefail
cd "$(dirname "$0")/.."

echo "── 1/3 lint 检查 ──"
node scripts/check-assertion-strength.js
node scripts/check-mode-symmetry.mjs
node scripts/check-rule-symmetry.js
node scripts/check-no-chinese.js
node scripts/check-i18n-writes.js
node scripts/check-ui-state-init.js
node scripts/check-observer-mount.js
node scripts/check-mock-fidelity.js
node scripts/check-mock-fidelity-vitest.js
node scripts/check-infra-assumptions.js
node scripts/check-state-reachability.js
node scripts/check-host-state-assertions.js
node scripts/check-visual-checks.js
node scripts/check-platform-probes.js
node scripts/check-content-update-channels.js
node scripts/check-announcement-channels.js
node scripts/check-i18n-channels.js
node scripts/check-i18n-translations.js
node scripts/check-intent-gates.js
node scripts/check-core-boundary.js
npm run i18n:check

echo ""
echo "── 2/3 全量单元测试 ──"
npm test

echo ""
echo "── feedback channel gate (FEEDBACK SPEC 1.0.0) ──"
node scripts/feedback/check.mjs

echo ""
echo "── 3/3 构建（chrome + firefox + web-ext lint）──"
npm run build
npm run build:firefox
npm run lint:firefox

echo ""
echo "✅ verify 全部通过——可以 push"
