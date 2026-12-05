# Node Specs and Mermaid Export Plan

## Goal

Add structured node specifications to Ultimate Diagram and preserve them in the existing **Copy as Mermaid** export/import path.

Clicking a diagram node should expose a readable Node Specs inspector. Specs remain separate from the canvas label and persist in the diagram data.

## Scope

### Included

- `node.spec` structured data for supported node-like items.
- Inspector opened by selecting/clicking a node.
- Readable hierarchy for summary, status, owner, decision matrix, business rules, preconditions, postconditions, dependencies, assumptions, RAID items, open questions, and flags.
- Canvas indicators for non-empty specs and unresolved flags.
- Present mode read-only behavior.
- Save/load persistence through the disk format.
- Mermaid export metadata using ignored `%% @node-spec <id>` comment blocks.
- Mermaid import restoring node specs.
- Tests for round-trip persistence, Mermaid round trips, and inspector behavior.
- Documentation describing the metadata convention and limitations in external Mermaid renderers.

### Excluded from first implementation

- Rich-text editing.
- External issue/project-management integrations.
- Cross-diagram references.
- Collaborative comments.
- Automatic conflict resolution for decision rules.
- AI-generated specifications.

## Mermaid contract

After normal Mermaid statements, emit one metadata block per node with specs:

```text
%% @node-spec <stable-node-id>
%% {"summary":"...","status":"...","businessRules":[...]}
```

The JSON is comment-prefixed so standard Mermaid renderers ignore it. Importers recognize the block and merge it into the matching node by stable ID. Unknown metadata is ignored safely. Export must remain valid Mermaid when no specs exist.

## Data contract

Use one optional `spec` object on each node. Keep fields additive and omit empty collections. Initial fields:

- `summary`, `status`, `owner`, `priority`, `confidence`
- `decisionMatrix`
- `businessRules`
- `preconditions`, `postconditions`
- `dependencies`
- `assumptions`
- `raid`: `risks`, `assumptions`, `issues`, `dependencies`
- `questions`
- `flags`

IDs inside structured records must be stable when authored and deterministic when generated.

## Work phases

1. **Contract and persistence**
   - Define normalization/serialization helpers.
   - Preserve specs in disk format without leaking layout-only fields.
   - Add Mermaid metadata parsing and writing.

2. **Inspector UI**
   - Add a shared inspector panel and semantic styles using existing tokens/components.
   - Wire node selection to open/close and switch the selected node.
   - Render sections with counts, status badges, tables, and validation flags.
   - Keep Present mode read-only and keyboard accessible.

3. **Editing and indicators**
   - Add minimal edit controls for structured fields.
   - Add canvas badges/counts without expanding node labels.
   - Integrate undo/redo and save status.

4. **Verification and documentation**
   - Add unit tests for schema and Mermaid round trips.
   - Add one targeted E2E test for open/switch/close and Present mode.
   - Update Mermaid/reference docs and examples.
   - Run changed unit tests and targeted E2E only during staging iteration.

## Acceptance criteria

- Clicking a node opens its specs without obscuring the diagram.
- Selecting another node updates the same inspector.
- `Esc` closes the inspector; keyboard focus remains usable.
- Empty sections are hidden; non-empty sections show counts.
- Decision matrices render as readable tables.
- RAID categories and open questions are distinguishable from generic notes.
- Specs survive Save/load.
- `Copy as Mermaid` includes specs as ignored metadata comments.
- Pasting/importing that Mermaid restores specs.
- Mermaid without metadata still imports unchanged.
- External Mermaid renderers can render the diagram while ignoring metadata.
- Present mode never mutates specs.
- Existing diagrams and existing Mermaid exports remain compatible.

## Risks and mitigations

- **Mermaid metadata is non-standard:** keep it comment-based and document that only Ultimate Diagram restores it.
- **Large specs can make export noisy:** omit empty fields and keep one compact JSON line per node.
- **Shared shell changes affect all diagram types:** add focused tests and use a small plugin contract.
- **Different types use different node models:** start with flowchart nodes, then extend through explicit type adapters rather than guessing fields.

## Implementation ownership

- Worker A: disk/normalization contract and flowchart Mermaid metadata round trip.
- Worker B: shared Node Specs inspector and flowchart interaction wiring.
- Main agent: integrate shared shell wiring, review worker changes, add missing tests/docs, and run verification.
