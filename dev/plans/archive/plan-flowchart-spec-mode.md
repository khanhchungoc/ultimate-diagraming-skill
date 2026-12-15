# Plan: Spec Mode Sidebar for Flowchart

Status: Complete

## Goal

Replace floating note cards in flowcharts with a collapsible, resizable Spec Mode sidebar that displays and edits rich Markdown business rules and decision matrices for each step. Relax the flowchart step label limit to 6 to 7 words so steps read clearly without clipping.

## Locked Decisions

1. **Both sidebar views:** Support a **This step / All steps** toggle at the top of the sidebar.
2. **Tier 2 editor:** Support lightweight inline WYSIWYG Markdown editing plus simple click-to-edit tables (decision matrices) with add and remove row or column controls. Add zero external dependencies.
3. **Closed by default:** Keep Spec Mode closed on load until the user toggles it on (or clicks a step's spec badge).
4. **6 to 7 word step cap:** Increase Swimlane step box size slightly and allow 3 lines of wrapped text on regular steps.
5. **Flowchart-only note removal:** Remove floating note cards, dashed leader lines, and Note toolbar buttons from flowcharts. Keep shared `assets/shell/notes.js` and `assets/components/note.css` intact for Sequence, ERD, Use Case, C4, and Gantt.

## Current State

- **Notes in flowchart:** `assets/types/flowchart/flowchart.js` renders floating `.note` cards (`max-width: 200px`, 140-character audit budget in `scripts/layout_engine.py`) via `createNotes` (`assets/shell/notes.js`). Mermaid input uses `n1>"text"] -.- step_a`.
- **Step labels:** `references/types/flowchart.md` caps steps at 5 words. Swimlane view (`assets/types/flowchart/engine.js`) uses fixed `144x64 px` step boxes (`144x96 px` decisions), and `assets/types/flowchart/flowchart.css` clamps regular step text to 2 lines.
- **Sidebar precedent:** Gantt (`assets/types/gantt/`) provides a drag-resizable split pane (`#gantt-sidebar` + `#gantt-splitter`). Use Case (`assets/types/usecase/`) provides a collapsible drawer with viewport-inset centering (`centerViewportOn`) and `data-export-skip`.
- **Reusable editor primitives:** `ultimate-spec-workspace` (`packages/ui-core/src/markdown/`) uses framework-free TypeScript helpers (`richSerializer.ts`, `richEditHelpers.ts`, `tableCells.ts`, and `renderInlineMarkdown` in `renderer.ts`) that port cleanly to plain JavaScript without CodeMirror or AST bundlers.

## Design

### Data Format and Migration

- Add an optional `specs` object to the flowchart root and to each subprocess tab in `children[slug]`:
  ```json
  "specs": {
    "_overview": "Markdown overview for this flow",
    "step_id": "### Rules\n- Threshold: $5,000\n\n| Tier | Approver |\n| --- | --- |\n| Standard | Manager |"
  }
  ```
- Keep key order and serialization byte-identical between `scripts/disk_format.py` and `toDisk` / `fromDisk` in `assets/types/flowchart/flowchart.js`.
- Remove `notes` and `showNotes` from newly written flowchart JSON.
- **Backward compatibility:** When loading a legacy flowchart that contains `notes`, migrate each linked note into `specs[nodes[0]]` (appending a short cross-reference if the note linked multiple steps) and migrate unlinked free notes into `specs._overview`. Replace `<br>` with Markdown newlines during migration.

### Mermaid Authoring Format

- Support multi-line Markdown specs at the bottom of `.mmd` files using structured comment blocks so the graph stays valid Mermaid:
  ```mermaid
  %% @spec _overview
  %% Process-wide SLA: 2 business days.

  %% @spec review_order
  %% ### Approval Matrix
  %% | Amount | Approver |
  %% | --- | --- |
  %% | <= $5,000 | Team Lead |
  %% | > $5,000 | Director |
  ```
- Parse legacy `n1>"text"] -.- step_a` notes on import and convert them to `specs` automatically.
- Update `toMermaid` (`assets/types/flowchart/mermaid.js`) and `--extract` (`scripts/layout_engine.py`) to emit `%% @spec` blocks.

### Spec Mode Sidebar UI

- **Placement and sizing:** Collapsible right-side panel (`#spec-sidebar`, `340px` to `560px`, default `400px`) with a drag handle (`#spec-splitter`). Uses design tokens from `assets/tokens/default.json` and `dock.css` spacing. Marked `data-export-skip` so SVG and PNG exports omit it.
- **Entry points:**
  - `#btn-spec` display-option button in `assets/types/flowchart/toolbar.html` showing a count badge of documented steps.
  - Clicking a step's small spec indicator badge on the canvas opens Spec Mode and focuses that step.
- **Header controls:**
  - Segmented toggle: **This step** and **All steps**.
  - **Copy Markdown** button to copy the visible spec (current step or full flow) to the clipboard.
  - Close button (`Esc` also closes when not editing text).
- **This step view:** Shows the selected step's title, lane badge, and Markdown spec. If the step has no spec, displays an **Add spec** button. If no step is selected, shows the Diagram Overview plus a clickable index of documented steps.
- **All steps view:** Shows Diagram Overview followed by each documented step in flow order. Clicking a step on the canvas scrolls the sidebar to that step's section and highlights it. Clicking a section header pans and centers the canvas on that step (accounting for the sidebar width).
- **Subprocess tabs:** Follows the active subprocess tab (`children[slug].specs`).
- **Presentation mode:** Stays openable as read-only for walkthroughs (hides edit controls and **Add spec** buttons).
- **Search (`Ctrl+F`):** `searchItems()` indexes `specs` text so searching a rule or threshold jumps to the matching step and opens Spec Mode.
- **Motion:** Follow the global `motion` skill. Use geometry and morph transitions for opening or closing the sidebar and switching views. Never use cross-fade.

### Tier 2 Markdown and Matrix Editor

- Keep the editor flowchart-scoped (`assets/types/flowchart/spec-editor.js` and `assets/types/flowchart/spec-editor.css`, target 30 to 40 KB before minification) until a second diagram type adopts it.
- Port pure-JS logic from `ultimate-spec-workspace`:
  - Safe HTML renderer with strict tag and attribute allowlist (no external sanitizer dependency, no `data:` URLs in attributes).
  - Block `contentEditable` editing with HTML-to-Markdown serialization: headings (`H2` to `H4`), bold, italic, strikethrough, inline code, links, bullet lists, numbered lists, clickable task checklists (`- [ ]` / `- [x]`), blockquotes, and callouts.
  - Live typing triggers (`# `, `## `, `- `, `1. `, `- [ ] `, `> `) and shortcuts (`Ctrl/Cmd+B/I/K`, `Tab` and `Shift+Tab` list indent).
  - Simple decision matrix table editor: renders GFM tables cleanly, allows click-to-edit inside cells, supports `Tab` between cells, and provides compact `+ Row`, `+ Column`, and delete row or column controls.
- Push committed edits onto the flowchart undo stack so `Ctrl/Cmd+Z` and `Ctrl/Cmd+Shift+Z` work consistently.
- Persist edits inside `#diagram-data` JSON so standalone HTML export, local save helper (`scripts/save_helper.py`), and Spec Browser iframe host saving (`postMessage` v1) work with zero host changes.

### Step Word Limit and Swimlane Sizing

- Update `references/types/flowchart.md` and `SKILL.md`: raise the step label cap from 5 words to **6 to 7 words max** (target 3 to 5 words). Replace flowchart note guidance with Spec Mode and `%% @spec` authoring rules.
- Update Swimlane box constants in `assets/types/flowchart/engine.js`: increase regular step dimensions from `144x64 px` to `164x74 px` (and decision from `144x96 px` to `164x104 px`, with matching `TB` profile values).
- Update `.node-label` in `assets/types/flowchart/flowchart.css`: change regular step `-webkit-line-clamp` from `2` to `3` so 6 to 7 word labels fit cleanly without hitting the `11 px` shrink floor.

## Phases

### Phase 1: Data Contract, Migration, and Mermaid Authoring
- Add `specs` to `FLOWCHART_KEYS` and `CHILD_KEYS` in `scripts/disk_format.py`, plus legacy `notes` migration on read.
- Mirror `toDisk` / `fromDisk` and migration logic in `assets/types/flowchart/flowchart.js`.
- Add `%% @spec` parsing and writing in `assets/types/flowchart/mermaid.js` and `scripts/layout_engine.py` (`--extract`).
- Update `FlowchartAudit` in `scripts/layout_engine.py` to validate `specs` and drop the 140-character note budget.
- Add unit tests and update `dev/tests/unit/check_golden.py` for legacy note migration and byte-identical disk round-trips.

### Phase 2: Step Word Limit and Swimlane Box Sizing
- Update `LE_PROFILES` in `assets/types/flowchart/engine.js` and `.node-label` clamp in `assets/types/flowchart/flowchart.css`.
- Update `references/types/flowchart.md` and `SKILL.md` with the 6 to 7 word rule and Spec Mode authoring guidelines.
- Run flowchart layout unit tests and check existing sample flowcharts for clean wrapping and routing.

### Phase 3: Tier 2 Markdown and Decision Matrix Editor
- Build `assets/types/flowchart/spec-editor.js` and `assets/types/flowchart/spec-editor.css` (ported pure-JS primitives from `ultimate-spec-workspace`), and include them in flowchart bundle assembly in `scripts/layout_engine.py`.
- Add pure Node.js unit tests covering Markdown rendering, HTML-to-Markdown round-trips, table cell edits, row and column mutations, and HTML sanitization.

### Phase 4: Spec Mode Sidebar and Flowchart Note Removal
- Add `#spec-sidebar`, `#spec-splitter`, and `#btn-spec` to flowchart HTML and CSS templates (`toolbar.html`, `chrome.html` or `stage.html`, `flowchart.css`).
- Implement Spec Mode controller (This step / All steps toggle, canvas selection sync, viewport-inset centering, Copy Markdown, subprocess tabs, Presentation mode, undo/redo, and `searchItems()`).
- Remove floating note rendering, `#btn-notes`, and `#btn-add-note` from flowchart, replacing `.note-badge` behavior with the clickable spec badge.
- Apply `motion` skill transitions to sidebar and view switches.

### Phase 5: Playground, Samples, Tests, and Visual Review
- Update `dev/playground/flowchart.json` and flowchart examples with realistic business rules and a decision matrix.
- Update flowchart E2E tests (remove legacy floating-note assertions, add Spec Mode toggle, dual views, Tier 2 editing, table editing, legacy migration, and save round-trip checks).
- Run `npm run test:fast:changed`, targeted flowchart E2E, `dev/tests/unit/check_artifact_shape.py` (single-file and 4-file split artifact), and `node dev/tools/capture_review.mjs` in light and dark themes.

## Open Questions

None. Ready for Phase 1 implementation.
