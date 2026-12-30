# Plan: read-only BPMN diagram type (`diagramType: "bpmn"`)

**Status:** In progress. Approved 2026-12-30. Steps 1 to 3 are complete. Step 1 was approved on 2026-12-30.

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
