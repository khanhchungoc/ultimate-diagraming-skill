---
name: ultimate-diagram
version: 1.17.1
description: "Create, edit, and read interactive HTML/Artifact diagrams (swimlane flowcharts, BPMN 2.0 .bpmn, sequence, ERD, UML use case, C4, Gantt, state). To read/explain a diagram-data .html, run --extract; never open it whole."
---

# Ultimate Diagram Skill

Turn a process description into one self-contained HTML diagram. You write only the logical model (Mermaid, JSON for `c4`, or XML for `bpmn`); the tooling does layout, styling and the audit.

**Paths and files:**
- `<skill-dir>` is the folder containing this `SKILL.md`. Run scripts by full path (`python "<skill-dir>/scripts/layout_engine.py" ...`; use `python3` where `python` is not on PATH).
- **Workspace**: write only the final HTML there: the user's path, else `<title-slug>.html` in the workspace root. The HTML embeds its data; leave no `.mmd`, `.json`, or `.bpmn` in the workspace unless the user asked for one.
- **Scratch**: the authoring input goes to the host's scratch directory (else the system temp directory). Pass `--rm-input` to `--layout` so it deletes a scratch `.mmd` automatically on `[DONE]`; do not run a separate remove command, check the deletion or probe the workspace afterwards.

---

## Output choice (Claude Code only)

Applies only if your tools include `Artifact`; otherwise write the HTML file as below and do not ask. If `Artifact` is available, read [references/artifacts.md](references/artifacts.md) first to resolve Artifact vs. HTML file.

---

## Pick the diagram type

The first line (or file format) decides the type.

| Format / Header | Use for | Type reference |
|---|---|---|
| `flowchart` | Swimlane process flows with decisions, loops, subprocess tabs, and Spec Mode | [references/types/flowchart.md](references/types/flowchart.md) |
| `bpmn` (XML, `<scratch>.bpmn`) | Read-only BPMN 2.0 processes: typed tasks and events, boundary events, gateways, pools, message flows | [references/types/bpmn.md](references/types/bpmn.md) |
| `sequenceDiagram` | Time-ordered messages between participants (API calls, system flows) | [references/types/sequence.md](references/types/sequence.md) |
| `erDiagram` | Database schema: tables, columns, keys and crow's-foot relationships | [references/types/erd.md](references/types/erd.md) |
| `flowchart` + `%% @type usecase` | UML use cases: actors, system boundaries, include/extend and generalization | [references/types/usecase.md](references/types/usecase.md) |
| `c4` (JSON, `diagramType: "c4"`, `<scratch>.json`) | C4 system landscapes & layered architectures (Levels 1–2, groups, relations, tech logos; see [icon packs](references/icon-packs.md)) | [references/types/c4.md](references/types/c4.md) |
| `gantt` | High-level roadmap timelines: dates, Day–Year zoom, nested subtasks, FS/SS dependencies, milestones, notes, Today & holidays | [references/types/gantt.md](references/types/gantt.md) |
| `stateDiagram-v2` | Entity lifecycles: states, curved transitions, guards, self-loops, composite states, notes, and interactive step-through walk-through | [references/types/state.md](references/types/state.md) |

---

## Procedure: New Diagram

Make exactly these calls. The type reference and the command below are the complete interface: no `--help`, no reading scripts or `dev/`, no test runs on the example, no listing directories, no trying alternative structures.

1. **Read** the type reference. Decide the structure once from it.
   - **Trace the requirements** before writing. Follow the type reference structure. For processes, trace *clause → actor → step, decision, outcome, or detail*, and split clauses joined by "and" (such as `3 quotes AND budget approval`) into two steps. Map `flowchart` rules, thresholds, SLAs, and decision matrices to `%% @spec` blocks per [references/types/flowchart.md](references/types/flowchart.md), and map details for other types to notes per their type reference. When sources disagree on an actor, order, or figure, follow the more detailed source (step text over a summary table) and record the conflict for the report.
2. **Write the diagram once** to `<scratch>.mmd` (`<scratch>.json` for `c4`, `<scratch>.bpmn` for `bpmn`) with your file-write tool. Keep every label within the type reference word limit. Longer text truncates with `...` and shows on hover. Do not add pixel coordinates, `PYTHONIOENCODING`, `python -c`, or helper `.py` scripts. Include every step in the user scope.
3. **Run one command** (3 tool calls total: Read type reference, Write `<scratch.mmd>`, `<scratch.json>`, or `<scratch.bpmn>`, Run this command), writing the HTML straight to the target path (needs Node.js, else Chrome, Chromium, or Edge, with `--browser <path>` to select a browser):
   ```shell
   python "<skill-dir>/scripts/layout_engine.py" --layout <scratch.mmd> -o <target.html> --rm-input
   ```
   (Pass `<scratch.json>` for `c4`, or `<scratch.bpmn>` for `bpmn`.)
4. **Read the last line of the output.** You fix data only: layout and rendering are the engine's job. Do not open or screenshot the HTML to check it.

   | Last line | Action |
   |---|---|
   | `[NEXT]` | Fix each `[WARN]` line with a targeted edit to the item it names (it says how), re-run step 3. Never rewrite or redesign the Mermaid. |
   | `[DONE]` | Final, even with `[INFO]` lines: never re-word, re-run or re-render for them. `--rm-input` already deleted `<scratch.mmd>` (keep the scratch artifact folder when publishing an artifact, see Artifact output), then report (see Final Report). |
   | `[ERROR] Layout needs Node.js ... or Chrome` | Retry once with `--browser <chrome path>`. Otherwise stop and report it; never hand-place coordinates. |

**Local HTML file**: create, read and update follow the three procedures here. Never change the diagram with `Edit` or `Write` on the HTML: it is generated output, and almost all of it is editor code. Delete the file only when the user asks; confirm first, and delete any scratch files you made.

---

## Procedure: Read an Existing Diagram

Use to summarize, explain or answer questions about a diagram page: an `.html` file, or a claude.ai artifact link.

0. **Artifact link**: follow *Read* in [references/artifacts.md](references/artifacts.md), then pass the saved `<diagram.json>` or `<page.html>` below.

1. **Do not open the `.html` with a file-read tool**: almost all of it is editor code. Your first call prints the diagram's meaning as Mermaid (no positions, no editor code; works on `.html` or `diagram.json`):
   ```shell
   python "<skill-dir>/scripts/layout_engine.py" --extract <page.html or diagram.json>
   ```
   For a `c4` page `--extract` prints Mermaid C4 for one level (no notes, no async, nothing inside a collapsed group): add `--json` for the whole model, or read only the lines the page's line 2 names (the `"diagram-data"` JSON block). For a `bpmn` page `--extract` prints the JSON model.
   A flowchart with subprocess flows prints an outline, the parent, then the children; add `--sub <slug>` for one child or `--flat` for the whole flow expanded in place.
2. Answer from that Mermaid alone. [references/reading.md](references/reading.md) lists the conventions that are not plain Mermaid.

## Procedure: Update an Existing Diagram

Use when the user saved edits in the browser, or asks to change a diagram that already exists. For a claude.ai Artifact, follow *Update in place* in [references/artifacts.md](references/artifacts.md) to update the same artifact URL without touching editor code. For a local HTML file:

1. **Extract** the current state to scratch (`--extract` accepts `<target.html>` or `<diagram.json>`):
   ```shell
   python "<skill-dir>/scripts/layout_engine.py" --extract <target.html> -o <scratch.mmd>
   ```
   (For `c4`, pass `--json -o <scratch.json>`. For `bpmn`, edit the `.bpmn` file and run `--layout`, or extract and edit `<scratch.json>`.)
   If the task is only to read the diagram, use *Procedure: Read an Existing Diagram* instead; do not re-layout.
2. **Edit `<scratch>.mmd`** (or `<scratch>.json` for `c4`) with your file-edit tool. Never use shell text rewrites because they can corrupt UTF-8 characters such as `«»`. Then run:
   ```shell
   python "<skill-dir>/scripts/layout_engine.py" --layout <scratch.mmd> -o <target.html> --keep-from <target.html> --rm-input
   ```
   (Pass `<scratch.json>` instead of `<scratch.mmd>` for `c4`.)
   Positions the user dragged by hand are kept while the item ids are unchanged. When ids were added, removed or renamed, everything is laid out again and the output says `[INFO] Positions reset: ...`: tell the user, and write to a new file name instead if they might want the old arrangement. Then read the last line as in step 4 of *Procedure: New Diagram*.

---

## Artifact output

`--target artifact` builds a folder of split files (`index.html`, `diagram.json`, `app.css`, `app.js`) in scratch so diagram data stays separate from editor code. Updating a split artifact updates **in place** on the same artifact URL without reading or re-uploading `app.css` or `app.js`. Read [references/artifacts.md](references/artifacts.md) before creating, reading, updating, upgrading, or deleting an artifact (including the fallback for legacy single-file artifacts).

---

## Embed in another page or Markdown

Only when creating or updating a diagram linked with or alongside another HTML page, claude.ai Artifact, or `.md` file:
- **HTML page or Artifact** (present mode by default): read [references/embedding.md](references/embedding.md).
- **Host app (sandboxed iframe, Save through the parent)**: [references/host-contract.md](references/host-contract.md).
- **Markdown (`.md`) file**: after creating or updating the diagram, ask once whether to embed it as a **static PNG image** or a **Mermaid block**:
  - **Static PNG** (recommended for `usecase`, `c4`, `bpmn`, or to preserve exact layout, swimlanes, icons, and styling): run `python "<skill-dir>/scripts/render_screenshot.py" --input <target.html> --output <target.png> --no-report` and insert `![<title>](<relative-path-to-png>)` into the `.md` file. Works in VS Code, Kiro, Cursor, Antigravity, and GitHub.
  - **Mermaid block** (standard `flowchart`, `sequenceDiagram`, `erDiagram`, `gantt` only — not `usecase`, `c4`, or `bpmn`): run `python "<skill-dir>/scripts/layout_engine.py" --extract <target.html>` and insert a ` ```mermaid ` fenced block into the `.md` file.

---

## Use your brand

Only when the user wants to set, edit, or reset a brand theme (from a website URL, brand guide, or direct instructions): read [references/theme.md](references/theme.md) and follow its workflow.

---

## Writing Style (ASD-STE100)

Use ASD-STE100 as a general writing guideline for all text across every diagram type: diagram labels, flowchart specs (`%% @spec`), notes, and final reports. Treat this as a loose style guide for clear, plain technical writing rather than a rigid checklist, and do not enforce the official 900-word dictionary.

Key principles (not exhaustive):

- **Short, direct sentences:** Prefer short sentences (roughly 20 words for procedures and 25 words for descriptions) with one idea per sentence. Use vertical lists for sequences or multi-part rules.
- **Active voice and simple verbs:** Prefer active voice, simple tenses, and plain verbs (`validate` instead of `perform validation`). Omit filler words (`just`, `really`, `basically`, `actually`, `simply`).
- **Conditions before commands:** State the condition before the action (`If the order exceeds $5,000, require manager approval`).
- **Clear grammar and consistent terms:** Avoid semicolons, Latin abbreviations (`e.g.`, `i.e.`, `etc.`), and long noun clusters. Use the same term for the same concept throughout.
- **Safety and risk callouts:** Start risk notes with `WARNING:` or `CAUTION:`, state the condition first, then state the risk.
- **Preserve exact identifiers:** Never alter code, commands, file paths, API names, numbers, units, negations (`not`, `never`, `no`, `only`, `except`), or the user's language.

---

## Final Report

About 5 lines: the file, and anything that needs the user's action. Not a log of your checks.

- the output path (for an artifact: its link, and that it is private until the user shares it from claude.ai) and a concise description (type, and main actors, participants or tables);
- assumptions: anything you added or reordered that the source did not state, and each conflict between sources with the version you followed;
- actionable issues only — translate each into plain English with a clear next step the user can take (omit anything the user cannot act on or that fails the "So What?" test, and omit routine auto-defaults such as `Lane icons`, `Direction`, `Subprocess flows`, `Loaded N holidays`, and `Lane order` unless the user explicitly requested a specific lane order):
  - remaining `[WARN]`, shortened labels, or a split diagram → name what changed or failed and ask if they want it adjusted;
  - `Layout:` issues (overlaps or small text) → tell the user where it is cramped and offer to split, shorten labels, or re-render;
  - `Positions reset` → tell the user manual positions were reset because items changed, and offer a separate file if they want the old layout kept;
  - dropped/changed Mermaid items → name what was dropped or changed so the user can confirm or restore it;
  - `Subprocess candidate` → name the dense section and offer to move it into a subprocess tab;
  - `Update available` → tell the user a newer version is out and ask before running the update command (or link `https://github.com/khanhchungoc/ultimate-diagraming-skill/releases/latest` for zip installs); never check for updates yourself.
