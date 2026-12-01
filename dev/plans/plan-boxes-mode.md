# Plan: "Boxes" view for Flowchart (draft)

Status: Shipped: separate lightweight Boxes layout (bx/by), lazy swimlane relayout via _swimStale, corridor routing, notes hidden in Boxes view.

## Goal
A toggle on the flowchart that shows the same diagram as plain boxes joined by curved arrows. No lanes, no special shapes. Boxes size to their text. Layout is light.

## What the code looks like today
- `assets/types/flowchart/engine.js`: `runLayoutEngine(lanes, nodes, edges, room)` is about 1000 lines and lane-centric (rank, order and loop rooms are all computed per lane).
- `assets/shell/ortho-router.js` (~1860 lines) does the orthogonal arrow routing. `curve-path.js` only rounds corners and adds hops.
- `flowchart.js` is ~4800 lines. Every node needs a `laneId`. `normalizeSwimlanes` enforces this.
- ERD already draws each relationship as one cubic Bezier that leaves a box at a right angle (`erd.js`). That is the curve style to copy.

## Finding
The toggle can't be a pure paint switch. Lanes and the router shape the positions, so hiding them leaves big gaps and long detours. Boxes mode needs **its own light layout and its own edge routing**, sharing the data model with the flowchart.

## Design

### Data
- Same flowchart spec. No new fields are required to draw it.
- Optional `"view": "boxes" | "swimlane"` sets the default. If absent, the default is `swimlane`, unless the spec has no lanes and no non-task shapes, in which case it is `boxes`.
- Positions are stored per view: `layout` (swimlane, unchanged) and `layoutBoxes`. Toggling back restores the swimlane positions exactly. A user's drags in one view never disturb the other.

### Rendering in boxes mode
- Every node is a rounded box, sized by text (reuse the flowchart text measuring).
- Start/end/doc/db/delay and the other shapes render as plain boxes. **Decisions keep their diamond** (decided).
- Boxes are tinted by their lane's colour, so the owner stays visible (decided).
- Edge labels (`Yes`/`No`) stay, so branching still reads.
- Lane bands are hidden (colour tint only). Notes still work.
- Arrows: one cubic Bezier per edge, leaving and entering at box sides. Loop-backs arc over the top, bowing away from the forward flow (decided: our call). Straight when boxes align. Multiple edges on one side fan out along it (no shared endpoints). No bridge hops, no obstacle routing.

### Light layout (new file, e.g. `boxes-layout.js`, target under ~250 lines)
1. Break cycles (reuse the existing `feedback` marks).
2. Longest-path ranks, along the `direction` (`LR`/`TB`).
3. One or two barycenter sweeps to order nodes within a rank.
4. Grid placement using real box sizes, with fixed gaps, rank centres aligned.
5. No iterative force pass and no search. Cost should be O(nodes + edges), so it can run on every drag-release and on toggle.

Tidy in this mode just reruns steps 1-4.

### Toggle
- Toolbar toggle beside the existing layout controls. Use the existing `toggle.css` component.
- Toggling runs the light layout the first time (if `layoutBoxes` is empty), then uses the stored positions.
- Mermaid export is unaffected. The view is not part of the Mermaid text, so it can ride in a `%% @view boxes` comment if we want it to survive round trips.

## Phases
1. Prototype the layout and the Bezier on the ERD curve code in a playground file. Judge on 5-6 sample flows from `dev/samples`.
2. Add `layoutBoxes` and the render path. Hide lanes and shapes behind the view flag.
3. Toolbar toggle, `%% @view`, and the default rule.
4. Agent docs: one short rule in `references/types/flowchart.md` saying when to default to boxes. Add unit tests for the layout (pure function) and E2E for the toggle.

## Decisions
1. Boxes are tinted by lane colour.
2. Decisions keep the diamond.
3. Loop-backs arc over the top (our call).

4. No size warning in boxes mode.
5. Edges are straight when the two boxes line up, curved otherwise. Edges sharing a box side get spread attachment points, so arrows never start or end at the same point.
6. The toggle also ships in `dev/playground`.

## Open questions
None. Next step: phase 1 prototype.
