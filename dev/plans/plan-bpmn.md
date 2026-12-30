# Plan: read-only BPMN diagram type (`diagramType: "bpmn"`)

**Status:** In progress. Approved 2026-12-30. Steps 1 to 5 are built and verified in `ultimate-diagraming-skill`; `.bpmn` preview in `ultimate-spec-workspace` is on its own branch (`feat/bpmn-preview`). See [Handoff](#handoff-2026-12-30).

The agent writes a `.bpmn` file without positions. The tool checks it, lays it out, and builds one read-only page with the look of the flowchart.

## Decisions

1. **Source:** Standard BPMN 2.0 XML. Mermaid 13.0.0 has no BPMN type, and it draws its undocumented `bpmn-*` flowchart shapes as plain boxes.
2. **Own type, shared layout:** BPMN is a separate type. It shares the lane layout with the flowchart, and the flowchart file gets no BPMN rules.
3. **Attached events have their own router:** `assets/types/bpmn/route.js` (attached events and messages) runs after `ortho-router.js` and treats the finished arrows as fixed. The shared router does not change, so flowchart arrows stay identical.
4. **Saved positions:** The MVP ignores positions in the input. The `.bpmn` export writes positions, because many BPMN viewers cannot open a file without them.
5. **No new dependency.** The bpmn.io viewer is only a test tool for the export.

## MVP scope

- **Events:** start, end, timer, message, and error, also attached to a task border.
- **Gateways:** exclusive, parallel, inclusive, and event-based.
- **Steps:** general, user, service, and manual tasks, plus collapsed subprocesses.
- **Structure:** one main pool with lanes, closed pools above or below it, and dashed message arrows.
- **Display options:** direction, task icons, notes, and lane colours. Message arrows and closed pools are always shown.
- **Names and notes:** lanes and closed pools carry the flowchart's floating name pill and stripe; a note is the shared note card.

Not in the MVP: editing, several open pools, expanded subprocesses, and data objects. The tool and the page name each unsupported symbol in a warning.

## Rules for attached events

- **Position:** The icon sits on any side of the task, at an end or the middle of the side, never on a corner. The tool picks the spot with the fewest bends. It never covers an arrow, the task icon, or the subprocess mark.
- **Arrow:** The arrow starts at the icon and leaves at a right angle to the border. It never crosses a step.
- **Several icons:** They sit side by side, and each has its own arrow.
- **Line style:** Solid circles interrupt the task. Dashed circles do not.

## Steps

1. **Trial of attached-event arrows** (`dev/fixtures/bpmn/`; the temporary trial tool is gone, the engine replaces it). Stop for approval.
2. **Reader and checks:** read `.bpmn`, reject unsafe XML, and report broken links and missing steps.
3. **Layout and symbols:** move the lane layout to `assets/shell`, then add small events with labels below, pools, and message arrows.
4. **Read-only page and display options.** The page draws only from `data.geo` (header of `assets/types/bpmn/engine.js`). Stop for approval.
5. **Finish:** export, writing rules, examples, playground, documents, and tests.
   - Load the `craft-agent-skill` skill before you change `SKILL.md` or write `references/types/bpmn.md` (user request, 2026-12-30).
   - First review `references/types/flowchart.md` and its history. Reuse the rules that apply to BPMN by reference, and note what made the flowchart instructions work or fail.

## Checks

- On `main` (00cec1a), `check_golden.py` passes 40 of 61 cases and `check_router_equiv.mjs` differs in 125 of 128. Compare each change with the `main` output, not with the saved references.
- Flowchart layouts and routes stay identical (`check_golden.py`, `check_router_equiv.mjs`).
- Each stop has light and dark screenshots.
- The browser tests for changed items run on all device types before a merge.

## Handoff (2026-12-30)

Branch: `claude/gracious-mayer-krtuly` in `khanhchungoc/ultimate-diagraming-skill`. It contains all work, is up to date with `origin/main`, and has no pull request.

### Complete

| Part | Where |
|---|---|
| `.bpmn` reader in Python, with limits and safety checks | `scripts/bpmn_io.py`, `dev/tests/unit/test_bpmn_io.py` (63 checks) |
| Flow rules and geometry checks | `scripts/audit_bpmn.py` |
| Shared lane layout, moved out of the flowchart | `assets/shell/lane-layout.js` |
| BPMN layout and arrows | `assets/types/bpmn/engine.js`, `route.js`, `dev/tests/unit/test_bpmn_engine.mjs` |
| View-only page and display options | `assets/types/bpmn/bpmn.js`, `bpmn.css`, `toolbar.html` |
| Shared `readOnly` plugin option, lane name pill, and `pinLanes()` | `assets/shell/shell.js`, `assets/components/lane.css` |
| Test files | `dev/fixtures/bpmn/*.bpmn`, `dev/examples/example-bpmn-complex.bpmn` |

Review changes of the user, all built: text stays centred with or without the icon, 40 px event icons at the spot with the fewest bends (total bends 113 to 86), floating lane pills, shared note card without a note icon, no Messages option, and closed pools that look like a lane with a neutral stripe.

Last check: `node dev/tests/run_unit.mjs --changed` passes 28 of 28, and `dev/samples` is up to date. The browser tests have not run.

To see the page:

```bash
python3 scripts/layout_engine.py --layout dev/fixtures/bpmn/claim.bpmn --output /tmp/claim.html --no-save-helper
```

### Waiting for the user

1. Approval of the updated BPMN page (step 4).
2. Approval of the spec browser plan below.
3. A decision on the image export fault in "Known problems". The recommendation is a separate fix for all types.

### Remaining: step 5

- **Reader in JavaScript:** if the user approves the spec browser plan, replace `scripts/bpmn_io.py` with one JavaScript reader that runs in Node and in the browser. Follow the pattern of `scripts/mermaid_io.mjs`. Keep one reader, add no dependency, and pass the same 63 checks, which include the unsafe files.
- **`.bpmn` export with positions.** Check the result in the bpmn.io viewer, as a test tool only.
- **Agent guide:** `references/types/bpmn.md` and `SKILL.md`, as step 5 above describes.
- **README, example pages, and playground:** `dev/tools/build_examples.py` reads only `*.json` examples, so it does not build the `.bpmn` example yet. `build_playground.py` skips BPMN until `dev/playground/bpmn.json` exists.
- **Tests:** browser tests for the page, then all changed items on all device types before a merge.

### Remaining: `.bpmn` preview in the spec browser (not approved yet)

Repository: `khanhchungoc/ultimate-spec-workspace`. Nothing has changed there. The session had read access only.

- **Goal:** a `.bpmn` file opens as the same view-only diagram, and a `.bpmn` file embedded in a Markdown page shows the diagram too.
- **Now:** `packages/ui-core/src/diagrams/classifyDiagram.ts` knows the `bpmn` type, but no renderer draws it. `packages/shared/src/fileTypes.ts` does not list `.bpmn` as a file that the app opens.
- **Renderer:** `packages/ui-core/scripts/sync-ultimate-diagram.py` copies our types from the published `ultimate-diagram` package. Add `bpmn` to its `KINDS`, and to `ultimateDiagram/renderer.ts`. That renderer expects Mermaid text, so BPMN needs its own input path.
- **Behaviour:** view only. A damaged file shows a clear message and its text.
- **Order:** build and test with `--source <path to this repository>`. Ship it after the diagram tool has a release with BPMN.

### Known problems

- PNG and SVG exports cut some text ("Yes" becomes "Ye"). Flowchart exports have the same fault. The likely cause is that the exported image uses a wider fallback font.
- In the vertical flowchart, a lane pill covers a small part of the lane stripe. BPMN has the fix, and the flowchart is unchanged.
- In `example-bpmn-complex.bpmn`, the "Rejection notice" arrow has four bends, and "Parcel handover" crosses the "Buyer" bar.
- On a phone, a horizontal process does not fit on the screen.
- Display options reset when the page reloads.
