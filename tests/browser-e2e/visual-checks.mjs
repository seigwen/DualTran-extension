/**
 * Visual checkpoint declarations (V1, issue #67).
 *
 * Each checkpoint is one screenshot capture point in the visual-audit
 * scenario, paired with a human-readable expectation list (`expect[]`).
 * The AI visual review (Hermes native vision, VQ3 ①a) consumes these:
 * for every captured screenshot it walks the checkpoint's `expect[]`
 * items and records pass/fail per item plus an open "additional
 * findings" column (VQ3 ②c).
 *
 * Rules (enforced by scripts/check-visual-checks.js):
 *   - `id` matches [a-z0-9-]+ and is unique (stable id = issue dedup key)
 *   - `expect[]` carries at least one entry
 *   - every checkpoint here has exactly one screenshotCheckpoint() call
 *     site in visual-audit.mjs, and vice versa (bidirectional)
 *
 * `programmatic` (issue #75 — V2): mechanically checkable expectations are
 * ALSO asserted in the capture scenario, so the E2E run itself hard-fails
 * instead of relying on the AI review (which cannot fail a build). Each name
 * must have a matching call site in the file that captures the checkpoint.
 * The fidelity-critical checkpoints (the direct victims of #75) MUST declare
 * at least one entry — enforced by rule 6b of the lint.
 *
 * `mustDifferFrom` (issue #75 — V2): checkpoints this one claims to capture a
 * GENUINELY DIFFERENT state from. Enforced by scripts/check-visual-fidelity.mjs
 * (pixel-diff ratio below 0.1% ⇒ hard failure). Only declare pairs that are
 * semantically required to differ — `after-ai-translation` and
 * `floating-three-state` legitimately converge to the same rendering and are
 * deliberately NOT paired here.
 *
 * `capture` documents the intent of the shot (page + moment) for review
 * context — it is not machine-enforced.
 */

export const CHECKPOINTS = [
  {
    id: "image-translation-options",
    scenario: "image-translation",
    capture: {
      page: "options.html#mangaImage (desktop)",
      when: "after enabling the master switch with a blocked site stored",
    },
    programmatic: ["assertImageTranslationOptionsVisible"],
    expect: [
      "Sidebar entry 'Manga / images' is highlighted; section title and description are visible",
      "Entry points group shows the enabled master switch with permission row, manga entry toggle, hover-button toggle, blocked-site list with example.com, and the shortcut hover toggle",
      "No controls are clipped or overlapping; the 'Image translation method' group starts below",
    ],
  },
  {
    id: "image-translation-options-support",
    scenario: "image-translation",
    capture: {
      page: "options.html#mangaImage (desktop, scrolled to the supported sites table)",
      when: "after enabling the master switch with a blocked site stored",
    },
    programmatic: ["assertImageTranslationOptionsVisible"],
    expect: [
      "Supported manga sites table rows show site names, manga type (Manga / Manhua) and region in three aligned columns",
      "No horizontal clipping or overlapping text in the table; sidebar keeps 'Manga / images' highlighted",
    ],
  },
  {
    id: "image-translation-translated",
    scenario: "image-translation",
    capture: {
      page: "extra/e2e/image-translation.html (pixiv fixture)",
      when: "after AI vision translation swapped in the clone",
    },
    programmatic: ["assertTranslatedImageVisible"],
    expect: [
      "The translated image is visible in place of the original with redrawn text blocks (no blank box, no broken-image icon)",
      "No status pill or error overlay remains over the image",
    ],
  },

  {
    id: "baseline-untranslated",
    scenario: "visual-audit",
    capture: {
      page: "mock test-page.html",
      when: "loaded, before any translation",
    },
    programmatic: ["assertBaselinePristine"],
    mustDifferFrom: [
      "after-google-translation",
      "after-ai-translation",
      "replace-original-mode",
      "hover-group-visible",
      "hover-group-original-mode",
      "floating-three-state",
    ],
    expect: [
      "Page text is the ORIGINAL language (English) — no translated blocks, no stray colored text",
      // ⚠️ 2026-09-20 校准：浮动按钮组在 baseline 是**预期可见**的（showFloatingBtn="yes"，
      // 默认 Original 高亮）——原判据「no extension UI visible yet」与事实不符，会造成
      // 每日 AI 审查假阳性（已由 V2 效度验证发现）。真值：浮动组在、O 高亮、无译文；
      // 悬停组**不应**出现（未悬停）。
      "Floating button group is visible at the right edge with Original highlighted (default state)",
      "No hover button group — nothing is hovered yet",
    ],
  },
  {
    id: "after-google-translation",
    scenario: "visual-audit",
    capture: {
      page: "mock test-page.html",
      when: "after Google translation completes",
    },
    programmatic: ["assertGoogleNotAi", "assertNoLoadingIndicators"],
    mustDifferFrom: ["after-ai-translation"],
    expect: [
      "Translated text is rendered on the page (French), original text still readable",
      "Translation blocks do NOT overlap each other or the original paragraphs",
      "No layout breakage: no horizontal scrollbar, no clipped/truncated text blocks",
      "Floating button group is present at the right edge and does not cover page content",
      "Floating group shows exactly one highlighted button (Google)",
    ],
  },
  {
    id: "after-ai-translation",
    scenario: "visual-audit",
    capture: {
      page: "mock test-page.html",
      when: "after AI translation completes (mock provider)",
    },
    programmatic: ["assertNoLoadingIndicators"],
    expect: [
      "AI translation text is visible with the configured AI color treatment",
      "No duplicate/stacked translation blocks at any paragraph",
      "Text remains legible — no contrast failure (dark-on-dark / light-on-light)",
      "Floating group shows exactly one highlighted button (AI)",
      "No loading spinner remains on any block after AI translation settles",
    ],
  },
  {
    id: "after-mode-switch-ai",
    scenario: "visual-audit",
    capture: {
      page: "mock test-page.html",
      when: "after switching Google → AI with the page already translated",
    },
    programmatic: ["assertNoLoadingIndicators"],
    expect: [
      "AI translation text is visible after the mode switch",
      "No Google loading spinner remains from the superseded backlog",
      "No block shows a spinner after the switch settles",
      "Floating group shows exactly one highlighted button (AI)",
    ],
  },
  {
    id: "hover-group-visible",
    scenario: "visual-audit",
    capture: {
      page: "mock test-page.html",
      when: "hovering a translated block after translation",
    },
    programmatic: ["assertHoverAiButtonHasNoSuccessGlyph"],
    expect: [
      "Three-button group (Original / Google / AI) is visible next to the hovered block",
      "Buttons carry full-word labels, legible at default zoom",
      "Buttons do not overlap the hovered text or each other",
      "Exactly one button appears in its active (filled) state",
      "The AI button label is a plain \"AI\" — no ✓ success glyph next to the label (#83)",
    ],
  },
  {
    id: "hover-group-original-mode",
    scenario: "visual-audit",
    capture: {
      page: "mock test-page.html",
      when: "after clicking Original on the hover group, group still hovered",
    },
    expect: [
      "Original button is the active one (grey filled state)",
      "Google/AI buttons show their inactive outline styles",
      "Page text is back to the original language",
    ],
  },
  {
    id: "floating-three-state",
    scenario: "visual-audit",
    capture: {
      page: "mock test-page.html",
      when: "floating button cycle: original → google → ai",
    },
    expect: [
      "Floating group stays anchored to the right edge through the cycle",
      "Exactly one button highlighted per state, no two buttons highlighted simultaneously",
      "No visual flicker artifacts visible in the final state (e.g. stale translated text)",
    ],
  },
  {
    id: "replace-original-mode",
    scenario: "visual-audit",
    capture: {
      page: "mock test-page.html",
      when: "replaceOriginal display mode after translation",
    },
    programmatic: ["assertReplaceOriginalDiffersFromBaseline"],
    expect: [
      "Translated text replaces the original inline — no duplicated paragraphs",
      "No leftover empty wrappers or residual original text fragments visible",
      "No layout shift artifacts (collapsed containers, double spacing)",
    ],
  },
  {
    id: "popup-default",
    scenario: "visual-audit",
    capture: {
      page: "popup.html",
      when: "opened fresh with default settings",
    },
    expect: [
      "Popup renders fully — no clipped sections, no overflowing text",
      "All controls (selects, checkboxes, labels) aligned on a consistent grid",
      "Interactive controls show standard affordances (no invisible/blank rows)",
    ],
  },
  {
    id: "options-languages",
    scenario: "visual-audit",
    capture: {
      page: "options.html#languages",
      when: "loaded",
    },
    expect: [
      "Sidebar navigation visible with all section entries",
      "Language selects and favorite-language rows aligned; no placeholder text leaking",
      "No overlapping elements between sidebar and content area",
    ],
  },
  {
    id: "options-ai",
    scenario: "visual-audit",
    capture: {
      page: "options.html#ai",
      when: "loaded",
    },
    programmatic: ["assertReasoningDepthSelectShape"],
    expect: [
      "AI provider section renders with provider select and key field visible",
      "No unstyled native controls breaking the dark/light theme",
      "Long labels wrap instead of overflowing their containers",
      "Reasoning depth select renders below the model select, with a non-empty label on EVERY option row (a row with blank text would be indistinguishable from a rendering fault)",
    ],
  },
  {
    id: "options-hotkeys",
    scenario: "visual-audit",
    capture: {
      page: "options.html#hotkeys",
      when: "loaded",
    },
    programmatic: ["assertHotkeysShapeAndRowLabels"],
    expect: [
      "Either the native shortcut manager button is shown (Chromium shape), or the in-page keyboard-shortcut list renders — and if the list renders, EVERY row carries a non-empty label (issue #85: the reserved _execute_action row rendered blank on Chrome 148+)",
      "Shortcut rows (if rendered) show key binding and label on one line — no overlapping or clipped text",
      "The 'Ctrl twice' checkbox section renders with legible labels — no blank or misaligned rows",
      "No unstyled/overflowing elements breaking the section layout",
    ],
  },
  {
    id: "options-sites",
    scenario: "visual-audit",
    capture: {
      page: "options.html#sites",
      when: "loaded",
    },
    programmatic: ["assertSitesTabListsHaveLabels"],
    expect: [
      "Site list sections render with their add-controls (select + add button) — no blank or invisible rows",
      "Existing site rows (if any) show non-empty hostnames — no empty list items",
      "No overlapping elements between list rows and their delete controls",
    ],
  },
  {
    id: "options-style",
    scenario: "visual-audit",
    capture: {
      page: "options.html#style",
      when: "loaded",
    },
    programmatic: ["assertStyleTabControlsComplete"],
    expect: [
      "Color pickers for translated/AI text render with their current swatch visible (not blank boxes)",
      "Dark mode select shows exactly the three documented choices (auto/yes/no), no blank option",
      "Reset buttons aligned next to their pickers, no clipped text",
    ],
  },
  // ── options mobile (plan 120) ─────────────────────────────
  // Captured by the options-mobile scenario at phone/tablet/desktop widths.
  // These are visual backstops for layout defects that the DOM assertions
  // above cannot name (overlap, clipping, unexpected scroll, broken chrome).
  {
    id: "options-mobile-home",
    scenario: "options-mobile",
    capture: {
      page: "options.html (360×900, Android UA)",
      when: "fresh load: section home",
    },
    expect: [
      "Black DualTran app bar with a 56dp class title; Settings heading visible; no back arrow",
      "Exactly 10 full-width rows (including Manga / images), each with a right chevron; labels legible and not clipped",
      "No horizontal scrollbar, no zoomed-out/desktop-width content, no blank or duplicated rows",
    ],
  },
  {
    id: "options-mobile-ai",
    scenario: "options-mobile",
    capture: {
      page: "options.html#ai (360×900, Android UA)",
      when: "AI section opened from the phone home list",
    },
    expect: [
      "In-page back arrow and AI title are visible; the section form fills the viewport width",
      "Provider select, API key and API base fields are fully visible with no horizontal clipping",
      "Provider add (+) is a visible 44×44 button with a border/background and a legible plus glyph; labels wrap without overlap",
    ],
  },
  {
    id: "options-mobile-translations",
    scenario: "options-mobile",
    capture: {
      page: "options.html#translations (360×900, Android UA)",
      when: "Translations section opened from the phone home list",
    },
    expect: [
      "Checkbox sits left of its label with a consistent gap; long labels wrap and are never clipped",
      "Selects and the TTS slider span the content width with visible chevrons/thumbs",
      "No overlap between labels, controls or the fixed back/title bar",
    ],
  },
  {
    id: "options-mobile-tablet-drawer",
    scenario: "options-mobile",
    capture: {
      page: "options.html#languages (800×900, tablet width)",
      when: "hamburger drawer opened",
    },
    expect: [
      "Sidebar drawer is open over the content with a visible backdrop; all nav entries remain legible",
      "Drawer does not squeeze or clip the form underneath; no stray double scrollbar",
      "Back button is not shown at tablet width; hamburger and drawer are the navigation affordance",
    ],
  },
  {
    id: "options-mobile-desktop",
    scenario: "options-mobile",
    capture: {
      page: "options.html#languages (1280×900, desktop UA)",
      when: "desktop regression checkpoint",
    },
    expect: [
      "Desktop layout remains the 1080px canvas with the fixed sidebar — no mobile home list or phone app bar",
      "Language selects and favorite rows keep their desktop density; no 44px touch inflation",
      "No horizontal overflow or clipped content at 1280px",
    ],
  },
  {
    id: "options-mobile-dark",
    scenario: "options-mobile",
    capture: {
      page: "options.html (360×900, Android UA, darkMode=yes)",
      when: "fresh load in dark mode: section home",
    },
    expect: [
      "All 8 home rows remain readable against the dark background; no light-on-light or dark-on-dark text",
      "Dividers and chevrons stay visible; no unthemed white panels or clipped rows",
      "No horizontal overflow introduced by the dark-mode stylesheet",
    ],
  },
  // ── cross-level journey (#70/#73 escape-analysis regression anchor) ──
  // These four checkpoints back the L2 assertions in cross-level-journey.mjs:
  // the scenario asserts visible truth programmatically; these declarations
  // give the AI visual review the same moments to cross-check for artifacts
  // the programmatic read could miss (overlap, clipping, stale text ghosts).
  {
    id: "cross-level-newline-after-hover-ai",
    scenario: "cross-level-journey",
    capture: {
      page: "mock test-page.html",
      when: "newLine: after hovering block 0 and clicking AI in the block group (page was previously Google-translated)",
    },
    programmatic: ["assertAiButtonStaysPlainIntentOnly"],
    expect: [
      "Block 0 shows the AI translation text — NOT the Google translation (#70 assertion: the block-level AI click must win over the page-level Google state)",
      "The AI text uses the configured AI color treatment, not the Google one",
      "No duplicated/stacked translation at block 0; other blocks still show Google text",
      "The block-group AI button label is a plain \"AI\" — no ✓ success glyph (#83)",
    ],
  },
  {
    id: "cross-level-replace-original-after-hover-ai",
    scenario: "cross-level-journey",
    capture: {
      page: "mock test-page.html",
      when: "replaceOriginal: after hovering block 0 and clicking AI in the block group",
    },
    programmatic: ["assertAiButtonStaysPlainIntentOnly"],
    expect: [
      "Block 0's visible text is the AI translation (not the original source text, not the Google translation)",
      "No leftover empty wrappers or residual original fragments inside block 0",
      "No layout collapse at block 0 (double spacing / collapsed container)",
      "The block-group AI button label is a plain \"AI\" — no ✓ success glyph (#83)",
    ],
  },
  {
    id: "cross-level-newline-final",
    scenario: "cross-level-journey",
    capture: {
      page: "mock test-page.html",
      when: "newLine: after the O→A round trip and a page-level AI switch (all blocks should show AI)",
    },
    programmatic: ["assertHoverGroupHidesAfterPointerOut"],
    expect: [
      "Every translated block shows AI text — none shows the original language (#73 assertion: the O restore must be undone by the next AI display)",
      "No block appears empty or partially hidden",
      "Exactly one floating button (AI) highlighted; hover group not stuck on screen",
    ],
  },
  {
    id: "cross-level-replace-original-final",
    scenario: "cross-level-journey",
    capture: {
      page: "mock test-page.html",
      when: "replaceOriginal: after the O→A round trip and a page-level AI switch",
    },
    programmatic: ["assertHoverGroupHidesAfterPointerOut"],
    expect: [
      "Block 0 and its neighbours show AI translation text after the round trip (#73)",
      "No block left showing raw untranslated source text",
      "No overlapping text or clipped containers introduced by the round trip",
    ],
  },
  // ── 内容更新通道一致性（#98 复发复盘 —— 视觉层检查点对）──
  // 这一对是「站点在翻译后更新内容」在视觉通道的锚点：#98 两次逃逸都表现
  // 为「展开后的整段仍是英文」，而 17 个既有检查点没有一个拍到展开动作。
  // 两图必须真实不同（mustDifferFrom，复用 #75 保真度门禁）：展开前后若
  // 逐像素相同，说明展开动作没有落到视觉产物上（检查点撒谎）。
  {
    id: "content-update-before-expand",
    scenario: "content-update-conformance",
    capture: {
      page: "mock test-page.html",
      when: "initial translation complete, before any content-update channel is triggered",
    },
    mustDifferFrom: ["content-update-after-expand"],
    expect: [
      "Collapsed preview blocks show translated (French) text above the source lines",
      "The show-more buttons are still in their collapsed label state (\"Show more\")",
      "No expanded long paragraph is visible yet — the update channels have not run",
    ],
  },
  {
    id: "content-update-after-expand",
    scenario: "content-update-conformance",
    capture: {
      page: "mock test-page.html",
      when: "after every content-update channel has been triggered (append / replace / in-place / textContent / attributes / CSS reveal)",
    },
    programmatic: ["assertExpandedBlockShowsTranslation"],
    expect: [
      // ⚠️ 2026-09-27 校准（#75 教训）：newLine 模式是**双行**形态——原文保留 +
      // 译文新行。首版判据写成「不得有英文残留」会把正确的双行形态判成缺陷（假阳性）。
      // 真值以干净产物为准：源文行是英文，其下方必须有覆盖到尾句的法语译文行；
      // 「未翻译」的症状 = 展开段**缺少**对应译文行 / 译文行只覆盖了旧截断预览。
      "Each expanded show-more block shows a FULL-WIDTH French translation line BELOW the English source line — the translation must cover the whole expanded paragraph, not only the old truncated preview",
      "The revealed tail sentences (\"...trailing sentence for the ... channel\") have their French counterparts in the translation line — if the last sentence of the expansion has no translation below it, that is the #98 symptom",
      "Expand buttons switched to their expanded label state (\"Show less\" / \"Afficher moins\")",
      "The attribute-channel inputs show translated placeholder/title text (French), and the injected field's placeholder is translated too",
      "No duplicate/stacked translation lines and no empty or collapsed containers",
    ],
  },
  {
    id: "options-feedback",
    scenario: "visual-audit",
    capture: {
      page: "chrome-extension://<id>/options/options.html#feedback",
      when: "the new feedback section is opened (plan 35 entry set)",
    },
    programmatic: ["assertFeedbackSectionShape"],
    expect: [
      "The feedback section headline is the localized \"Report a problem\" (via lblReport), not a raw i18n key",
      "Both buttons carry full-word labels (\"Open GitHub issue form\" / \"Copy diagnostic info\") — no blank or key-string labels",
      "The fallback line shows the email link (seigwen@gmail.com) and the Chrome Web Store support link side by side",
      "The nav sidebar shows the feedback entry highlighted and no other tab's content is visible",
      "No layout breakage: content is not clipped or overlapping the sidebar",
    ],
  },
];
