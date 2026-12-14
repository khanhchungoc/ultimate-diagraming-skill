# Plan: Mermaid State Diagram type (`diagramType: "state"`)

**Status:** Complete (implemented on `feat/state-diagram-plan`).

Add a Mermaid state diagram type as the seventh diagram type, alongside `flowchart`, `sequence`, `erd`, `usecase`, `c4`, and `gantt`. It models the lifecycle of one entity (such as an order, payment, ticket, or device) with states, transitions, guards, actions, composite states, notes, and an interactive step-through walkthrough.

Authors write standard Mermaid `stateDiagram-v2`. The tooling lays it out, audits it, and builds one standalone, editable HTML page (or claude.ai Artifact) on the shared shell.

## Confirmed design decisions

1. **Concurrent regions (`--` divider):** Defer to v2. On Mermaid import, warn once and flatten each region into a grouped sub-state so pasted diagrams still render cleanly.
2. **Arrow style:** Smooth cubic Bezier curves matching the ERD style (reusing `assets/shell/curve-path.js`). Opposite transitions bow apart so labels never collide, and self-loops draw as clean rounded arcs.
3. **Step-through walk-through mode:** Include in v1. Stepping onto a state automatically shows any notes attached to that state.
4. **Default direction:** Left-to-right (`LR`). Top-to-bottom (`TB`) is supported via `direction TB` in Mermaid and the Display options menu.

## Goals

- Clean `stateDiagram-v2` (and legacy `stateDiagram`) round-trip import and export, including direct canvas paste.
- Deterministic recursive layered layout with ERD-style smooth curved arrows, bidirectional curve separation, and self-loops.
- Collapsible composite (nested) states that aggregate cross-border transitions onto the collapsed summary box.
- Interactive canvas editing built strictly on shared components (`ui.port`, `ui.chevron`, `ui.actionBar`, `ui.noteCard`, `ui.colorKey`, `ui.confirm`, `item-states.css`, `edge.css`, `frame.css`, `dock.css`).
- Read-only step-through mode in both Edit and Present views that highlights valid transitions and displays notes for each active state.
- Full vertical slice: disk codec, Python audit, fixtures, goldens, playground, examples, reference docs, and light/dark visual verification.

## Non-goals (v1)

- Concurrent regions (`--` split panels inside composite states) — deferred to v2.
- History pseudostates (`H` / `H*`).
- Orthogonal arrow routing toggle (smooth curves only).

## Data model and disk format (`schemaVersion: 1`)

Fixed key order on disk:
`diagramType, schemaVersion, title, direction, showDetails, showNotes, colorKey, states, transitions, notes, layout`

```json
{
  "diagramType": "state",
  "schemaVersion": 1,
  "title": "Order lifecycle",
  "direction": "LR",
  "showDetails": true,
  "showNotes": false,
  "colorKey": { "2": "In progress", "4": "Completed" },
  "states": [
    { "id": "start", "kind": "start" },
    { "id": "draft", "kind": "state", "name": "Draft", "descriptions": ["entry / reserve cart"] },
    { "id": "active", "kind": "composite", "name": "Processing", "color": "2", "collapsed": false },
    { "id": "active_start", "kind": "start", "parent": "active" },
    { "id": "paid", "kind": "state", "name": "Paid", "parent": "active" },
    { "id": "shipped", "kind": "state", "name": "Shipped", "parent": "active" },
    { "id": "done", "kind": "state", "name": "Completed", "color": "4" },
    { "id": "end", "kind": "end" }
  ],
  "transitions": [
    { "id": "t1", "from": "start", "to": "draft" },
    { "id": "t2", "from": "draft", "to": "active", "label": "submit [valid]" },
    { "id": "t3", "from": "active_start", "to": "paid" },
    { "id": "t4", "from": "paid", "to": "shipped", "label": "dispatch / send tracking" },
    { "id": "t5", "from": "shipped", "to": "done", "label": "deliver" },
    { "id": "t6", "from": "done", "to": "end" }
  ],
  "notes": [
    { "id": "n1", "target": "paid", "side": "right", "text": "Auto-refund if not dispatched within 48 hours." }
  ]
}
```

- **State kinds:** `state`, `composite`, `start`, `end`, `choice`, `fork`, `join`.
- **Nesting:** `parent` points to an enclosing composite state id. The model, codec, and layout engine support arbitrary tree depth. The audit enforces `MAX_STATE_DEPTH = 3` in v1.
- **Colors:** Palette slots `"1"` to `"9"` only (matching `setSwatch` and `colorKey`).
- **Disk layout map:** Trailing `layout` object `{ stateId: { x, y } }` in `states` array order. `toDisk` drops all derived fields (`w`, `h`, `curve`, `points`, `labelBox`, `canvas`, and `_`-prefixed keys).
- **Editor IDs:** Temporary session IDs (`s_<ts>`, `t_<ts>`, `n_<ts>`) rename on save to clean slugs (`<name_slug>`, `t<N>`, `n<N>`) with all references and `layout` keys updated.
- **Codec parity:** `scripts/disk_format.py` and `assets/types/state/state.js` (`toDisk`/`fromDisk`) must match byte for byte.

## Mermaid import and export (`assets/types/state/mermaid.js`)

Remove `statediagram(?:-v2)?` from `MMD_UNSUPPORTED_STRICT` in `assets/shell/mermaid-flow.js` and register state diagram detection.

| Model | Mermaid `stateDiagram-v2` | Round-trip |
|---|---|---|
| Header | `stateDiagram-v2` (accepts `stateDiagram` on import) | clean |
| `direction` | `direction LR` / `direction TB` | clean |
| `start` / `end` | `[*] --> A` / `B --> [*]` | clean |
| `state` + `name` | `state "Display Name" as id` or plain `id` | clean |
| `descriptions` | `id : line` | clean |
| `choice` / `fork` / `join` | `state id <<choice>>` / `<<fork>>` / `<<join>>` | clean |
| `composite` | `state "Name" as id { ... }` | clean |
| `transitions` | `from --> to : label` (supports self-loops and bidirectional pairs) | clean |
| `notes` | `note right of id` / `note left of id` (single and multi-line) | clean |
| `color` | `classDef` / `class` mapped to palette slots | clean |
| `colorKey`, `collapsed` | `%% @colorKey`, `%% @collapsed` comments | clean |
| Concurrent `--` (import only) | Warn once and convert each region into a nested composite sub-state | graceful fallback |

## Layout engine (`assets/types/state/engine.js`)

Pure JavaScript with zero DOM dependencies. Measures text exclusively through `TOKENS.font.metrics`.

1. **Bottom-up composite sizing:** Lay out each expanded composite state's inner subgraph first, add frame padding and header clearance, and treat the resulting box as one node in the parent graph.
2. **Collapsed composite aggregation:** A collapsed composite state renders as a single summary box. Transitions crossing its boundary re-target the nearest visible ancestor.
3. **Layered LR/TB ranking:** Break cycles deterministically for back-edges, assign topological layers, and run barycenter crossing reduction. Compute in `LR` flow coordinates; transpose axes for `TB`.
4. **ERD-style smooth curves:**
   - Route transitions with cubic Bezier curves (`assets/shell/curve-path.js`) leaving facing ports at right angles.
   - Spread multiple transitions on the same side ordered by the opposite node's position.
   - Offset control points in opposite directions for bidirectional pairs (`A -> B` and `B -> A`) so both curves and label pills stay separate.
   - Draw self-loops (`A -> A`) as a smooth rounded arc on the clearest side of the state box.
   - Place label pills along each curve at the clearest non-overlapping point.
5. **Preserve manual layout:** Provide `routeDiagram(data)` to recompute curves without moving states when Auto-Tidy is off or when loading saved positions.

## Visual styling and shared components

Follow [architecture.md](file:///home/antigravity/khanhchungoc/ultimate-diagraming-skill/dev/docs/architecture.md) and [ui-elements.md](file:///home/antigravity/khanhchungoc/ultimate-diagraming-skill/dev/docs/ui-elements.md):

- **Tokens only:** Zero literal colors, font sizes, radii, or shadows in `state.css` or `state.js`. Add any new contrast pairs to `assets/tokens/default.json`.
- **Header icon:** Add `type-state` (and any missing dock icons) to `assets/icons/default.json` and update `assets/icons/LICENSE`.
- **Node visuals:**
  - `state`: Rounded card with `data-item`, title in `.t-label`, optional divider and detail lines in `.t-detail`.
  - `composite`: Shared `.frame-tag`, `ui.chevron`, and collapsed `.frame-summary` from `assets/components/frame.css`.
  - `start`: Solid circle. `end`: Ringed bullseye circle.
  - `choice`: Small diamond (`item-shape`). `fork` / `join`: Thick rounded bar (vertical in `LR`, horizontal in `TB`).
- **Motion:** Invoke the `motion` skill before coding interactions. Use `morphRect` for composite expand/collapse and `ghostMorph` for aggregated arrows (never cross-fade). Respect reduced motion.
- **Toolbar and Display options:**
  - Dock add tools: State, Composite State, Start, End, Choice, Fork/Join, Note.
  - Walk-through toggle button (`#btn-walkthrough`).
  - Display options (`data-display-option`): Direction (`LR` / `TB`), State details, Notes, Auto-Tidy.
  - Selection action bar (`ui.actionBar`): Color swatch picker, toggle composite/simple, add detail line, add note, delete (hide `#btn-delete-selection` when action bar owns Delete).

## Step-through walk-through mode (v1)

A read-only interactive mode available in both Edit and Present views.

- **Activation:** Click **Walk through** in the toolbar. Editing handles, ports, and dragging disable while active.
- **Starting point:** Begin at the top-level `[*]` start node and step into its target state. If no `[*]` exists, prompt the user to click any state to start.
- **Composite state entry:** Stepping into a composite state automatically expands it (temporarily if collapsed) and enters its inner `[*]` start state.
- **Visual focus:**
  - Highlight the active state with a strong primary focus ring.
  - Highlight valid outgoing transitions as clickable pills with numbered badges (`1`, `2`, `3`).
  - Dim all other states and transitions with `.is-dim`.
- **Per-step notes:**
  - Whenever a state becomes active, automatically show every note attached to that state beside it, even when the global **Notes** display option is off.
  - When stepping away, hide notes that were auto-opened for the previous state (keep them visible if global **Notes** is on).
  - Smoothly pan the viewport if the active state or its revealed note sits outside the visible frame.
- **Controls and keyboard:**
  - Click a lit transition label, click a reachable target state, or press keys `1`–`9` to advance.
  - A compact bottom walk-through bar (styled with `dock.css`) displays the path trail (for example, `Draft -> Paid -> Shipped`), plus **Back** (`Backspace` / `ArrowLeft`), **Reset** (`R`), and **Exit** (`Escape`).
  - At a `<<choice>>` node, light up all guarded outgoing branches so the reviewer picks the branch. At a `<<fork>>` node, let the reviewer choose which outgoing branch to trace.

## Quality audit (`scripts/audit_state.py`)

Register `StateAudit` in `AUDITS` and `"state"` in `SUPPORTED_TYPES` in `scripts/layout_engine.py`.

- **Structure checks:**
  - Warn on states unreachable from `[*]` (when a `[*]` exists).
  - Warn on non-end states with zero outgoing transitions (unintended dead ends).
  - Warn on `<<choice>>` outgoing transitions missing a guard or label.
  - Reject nesting deeper than `MAX_STATE_DEPTH` (3).
- **Geometry checks:**
  - State overlaps and composite boundary containment.
  - Curve-over-node intersections and label pill overlaps.
  - Clipped or truncated text labels.
  - Invalid palette slots or unverified custom hex colors.

## Implementation phases

### Phase 1: Data model, codec, Mermaid I/O, and audit
- Add `state` codec (`state_to_disk`, `state_from_disk`) to `scripts/disk_format.py`.
- Create `assets/types/state/mermaid.js` (`fromMermaid`, `toMermaid`) and update `assets/shell/mermaid-flow.js` to detect `stateDiagram` / `stateDiagram-v2`.
- Create `scripts/audit_state.py` and register `"state"` in `scripts/layout_engine.py`.
- Add unit tests: `dev/tests/unit/test_audit_state.py` and update `dev/tests/unit/test_mermaid_detect.mjs`.

### Phase 2: Layout engine and smooth curve routing
- Implement `assets/types/state/engine.js` (`layoutDiagram`, `routeDiagram`) reusing `assets/shell/curve-path.js`.
- Add fixtures in `dev/fixtures/state/` (simple lifecycle, composite nested states, self-loops and bidirectional transitions, choice/fork/join, `TB` direction, large 25+ state graph).
- Freeze goldens with `python3 dev/tests/unit/check_golden.py --update`.

### Phase 3: Renderer, editor, and shared UI wiring
- Add `type-state` icon to `assets/icons/default.json` and `assets/icons/LICENSE`.
- Create `assets/types/state/` files: `meta.json`, `blank.json`, `default.json`, `toolbar.html`, `stage.html`, `chrome.html`, `help.html`, `state.css`, `state.js`.
- Wire canvas rendering, port connections, inline editing, drag-and-drop, composite collapse/expand morphing, color key, notes, search (`searchItems()`), and undo/redo.

### Phase 4: Step-through walk-through mode
- Implement walk-through state machine in `assets/types/state/state.js` (or a small helper module if cleaner).
- Build the bottom trail bar, numbered transition triggers, keyboard navigation (`1`–`9`, `Backspace`, `R`, `Escape`), composite auto-entry, and automatic per-step note reveal.

### Phase 5: Docs, playground, examples, and full verification
- Write `references/types/state.md` and update `references/reading.md` and `SKILL.md` (frontmatter description, type table, remove the unsupported notice).
- Add `dev/playground/state.json`, `dev/examples/example-state.json`, `dev/examples/example-state-complex.json`, and update `dev/tests/e2e/e2e_playground.mjs` `menuIds`.
- Add `dev/tests/e2e/e2e_state.mjs` covering render, edit, Mermaid round-trip, composite collapse, disk codec parity, and step-through mode with per-step notes.
- Run verification checks:
  - `npm run test:fast:changed`
  - `python3 dev/tests/unit/check_tokens.py --phase 4`
  - `python3 dev/tests/unit/check_contrast.py --strict`
  - `python3 dev/tests/unit/check_components.py`
  - `python3 dev/tests/unit/check_themes.py`
  - `node dev/tests/run_e2e.mjs --type state`
  - Light and dark visual check with `node dev/tools/capture_review.mjs --page <html-file> --themes light,dark`.
