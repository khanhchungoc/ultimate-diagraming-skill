# State Diagram (Mermaid `stateDiagram-v2`)

Use a state diagram to model the lifecycle of one entity (an order, payment, ticket, or device). Show its states, transitions, guards, actions, composite states, and notes. Do not use it for actor-based process steps (use `flowchart`), message traces over time (use `sequence`), or data tables (use `erd`). The tooling computes positions, box sizes, and arrow curves. Author only the logical model in Mermaid `stateDiagram-v2`.

## Mermaid

Write standard Mermaid `stateDiagram-v2` syntax with the skill conventions below.

```mermaid
---
title: Order Lifecycle
---
stateDiagram-v2
  direction LR
  %% @colorKey 1 Preparation
  %% @colorKey 2 Fulfillment
  %% @colorKey 4 Closed

  state "Draft" as draft
  draft : entry / create cart
  draft : do / update items
  state "Pending Payment" as pending
  pending : entry / hold inventory

  state "Fulfillment" as fulfillment {
    [*] --> paid
    state "Paid" as paid
    paid : entry / issue receipt
    state "Packed" as packed
    state "Shipped" as shipped
    shipped : entry / send tracking
    paid --> packed : allocate stock
    packed --> shipped : dispatch
  }

  state "Delivered" as delivered
  state "Cancelled" as cancelled
  cancelled : entry / release inventory

  [*] --> draft
  draft --> draft : modify cart
  draft --> pending : checkout
  pending --> fulfillment : authorize [paid]
  pending --> cancelled : timeout [15m]
  paid --> cancelled : cancel [before dispatch]
  shipped --> delivered : deliver
  delivered --> [*]
  cancelled --> [*]

  note right of pending
    Inventory reservation expires after 15 minutes.
  end note

  classDef c1 fill:#e0f2fe
  classDef c2 fill:#fef3c7
  classDef c4 fill:#dcfce7
  class draft,pending c1
  class fulfillment,paid,packed,shipped c2
  class delivered,cancelled c4
```

### Supported syntax and shapes

| Concept | Mermaid `stateDiagram-v2` syntax | Notes |
|---|---|---|
| Header | `stateDiagram-v2` | Accepts legacy `stateDiagram` on import |
| Direction | `direction LR` or `direction TB` | Default is `LR` |
| Start / End | `[*] --> id` and `id --> [*]` | Top-level or inside a composite state |
| Simple state | `state "Display Name" as id` or `id` | Displays rounded card with title |
| State details | `id : entry / action` | Up to 4 lines per state (`entry`, `do`, `exit`) |
| Choice | `state id <<choice>>` | Diamond for guarded branches |
| Fork / Join | `state id <<fork>>` / `state id <<join>>` | Bar for parallel split or merge |
| Composite state | `state "Name" as id { ... }` | Nest up to 3 levels deep |
| Transition | `from --> to : event [guard] / action` | Supports self-loops and bidirectional pairs |
| Note | `note right of id : text` or `note ... end note` | Supports `left of` and `right of` |
| Color | `classDef c1 ...` and `class id c1` or `id:::c1` | Maps to palette slots `c1` through `c9` |
| Directives | `%% @colorKey 1 Name`, `%% @collapsed id` | Names legend slots and sets collapsed frames |

### Conventions and v1 limits

- **Ids:** Use short lowercase slugs (`draft`, `pending_payment`) that are unique across all states. Never use `end`, `class`, or `style` as an id.
- **Composite states:** Put inner start nodes (`[*] --> first`), inner states, and inner transitions inside the `{ ... }` block. Add `%% @collapsed id` to open a composite state in collapsed summary form.
- **Notes:** Keep each note at 120 characters or less. Write `#59;` for `;` and `#35;` for `#` inside labels and notes.
- **Display directives:** Add `%% @showDetails false` to hide state action lines on load. Add `%% @showNotes` to show all notes on load.
- **Deferred in v1:** Concurrent regions (`--` divider inside a composite state) are not supported as split panels. On import, the parser warns once and converts each region into a nested composite sub-state. History pseudostates (`H` and `H*`) are not supported in v1.

## Writing rules

1. **Name states as conditions or stages, not actions.** Use nouns or participles (`Draft`, `Pending Payment`, `Shipped`), and keep each state name to 1 to 4 words.
2. **Write transitions as events, guards, and actions.** Use `event [guard] / action` format, and keep each transition label to 6 words or less.
3. **Guard every branch from a `<<choice>>` node.** Every outgoing transition from a `<<choice>>` pseudostate must carry a `[guard]` condition.
4. **Keep the graph connected.** Connect every state from `[*]`, and give every non-end state at least one outgoing transition unless it represents a deliberate sink.
5. **Respect the nesting limit.** Keep composite nesting to at most 3 levels deep (`MAX_STATE_DEPTH = 3`).
6. **Keep action lines concise.** Write at most 4 short detail lines (`entry / ...`, `do / ...`, `exit / ...`) per state.
7. **Use notes for rules and SLAs.** Put timeouts, retry rules, and business policies in `note left of` or `note right of` blocks instead of long transition labels.

## Colour

Colour groups states by lifecycle phase or outcome.

1. Choose one slot from `c1` to `c9` for each phase (for example, Preparation, Fulfillment, Closed, Error).
2. Assign matching states and composite frames with `class a,b c1`.
3. Name every used slot with `%% @colorKey 1 Phase Name` so the legend appears on the diagram.
4. Leave neutral utility states uncoloured if no phase grouping applies.
