# Plan: Full BPMN 2.0 Notation Support

**Status:** In progress (approved 2026-12-31). Branch: `feat/bpmn-full-notations`.

Extend the read-only BPMN diagram type in 9 sequential phases, implemented and visually reviewed 1 by 1. Choreography and Conversation diagrams are out of scope.

## Phase Status

| Phase | Scope | Status |
|---|---|---|
| 1 | Swimlane alignment (reuse flowchart states), horizontal-only mode, floating parent pool title | Complete |
| 2 | Remaining task types (`sendTask`, `receiveTask`, `scriptTask`, `businessRuleTask`) and `callActivity` thick border | Complete |
| 3 | Remaining event triggers (`terminate`, `signal`, `escalation`, `conditional`, `link`, `compensation`, `cancel`, `multiple`, `parallelMultiple`) | Complete |
| 4 | Gateways (`complexGateway`, parallel event-based), conditional sequence flow diamond, and activity markers (loop, multi-instance, compensation) | Complete |
| 5 | Data stores, data objects/inputs/outputs (with collection marker), dotted data associations, and dashed groups | Complete |
| 6 | Nested sub-lanes (`childLaneSet`) with nested headers and floating titles | Complete |
| 7 | Expanded subprocesses, event subprocesses (with non-interrupting start events), transactions, and ad-hoc subprocesses | Complete |
| 8 | Multiple open pools with independent lanes, floating pool titles, and cross-pool message arrows | Complete |
| 9 | Saved layout positions (imported BPMNDI) with display switch between saved layout and auto-layout | Deferred (to be implemented) |

## Shared Rules (Every Phase)

- Keep BPMN view-only and single-source-of-truth in `assets/types/bpmn/xml.js` + `io.js` (zero dependencies, runs in Node and browser; update `sync-ultimate-diagram.py` in `ultimate-spec-workspace` to bundle `xml.js` before `io.js` at release sync).
- Keep `.bpmn` XML + BPMNDI export (`assets/types/bpmn/export.js`) updated for every newly supported notation.
- Reuse shared UI components and tokens (`assets/components/lane.css`, `item-states.css`, `note.css`, `assets/tokens/`). Pass `check_components.py`.
- Update `references/types/bpmn.md` when supported notations or limits change.
- Verify each phase with unit tests, `build_examples.py --check`, targeted E2E tests, and light/dark screenshots before starting the next phase.
- After all phases finish, mark this plan complete and move it to `dev/plans/archive/`.
