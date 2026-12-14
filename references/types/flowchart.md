# Swimlane Flowchart (Mermaid `flowchart`)

Use for swimlane, cross-functional, or BPMN-style process flows. The tooling computes layout, routing, label placement, and styling. Author only the logical graph as Mermaid.

## Mermaid

This is a complete diagram with no other file to read. Use standard Mermaid `flowchart` syntax plus the conventions below.

```mermaid
---
title: Customer Loan Application Process
---
flowchart
  subgraph lane_customer["Applicant / Customer"]
    submit(["Submit Application"])
    upload_docs[/"Upload Missing Docs"/]
    cooling_off@{ shape: delay, label: "Wait Cooling-Off Period" }
    sign["Sign Loan Agreement"]
    rejected(["Application Rejected"])
  end
  subgraph lane_officer["Loan Officer"]
    docs_ok{"Docs Complete?"}
    verify["Verify Income & Employment"]
    offer@{ shape: doc, label: "Issue Loan Offer" }
    disburse["Disburse Loan Funds"]
    funded(["Loan Funded"])
  end
  subgraph lane_engine["Automated Underwriting Engine"]
    store[("Store Application Record")]
    credit_check[["Run Credit & Fraud Check"]]
    score_ok{"Credit Score >= 700?"}
  end
  subgraph lane_risk["Risk & Compliance Committee"]
    risk_ok{"Risk Acceptable?"}
    decline_letter@{ shape: doc, label: "Issue Decline Letter" }
  end
  submit --> docs_ok
  docs_ok -->|"No"| upload_docs
  upload_docs ==>|"Resubmit"| docs_ok
  docs_ok -->|"Yes"| verify --> store --> credit_check --> score_ok
  score_ok -->|"Yes"| offer
  score_ok -->|"No"| risk_ok
  risk_ok -->|"Yes"| offer
  risk_ok -->|"No"| decline_letter --> rejected
  offer --> cooling_off --> sign --> disburse --> funded

  %% @spec _overview
  %% Process thresholds follow Lending Policy LP-7 (reviewed quarterly).

  %% @spec submit
  %% - **Channels**: Online portal or branch
  %% - **Required documents**: ID, payslips, and 3 months of bank statements

  %% @spec verify
  %% - Employed applicants: check payslips against the employer
  %% - Self-employed applicants: require 2 years of accounts

  %% @spec credit_check
  %% Experian bureau pull plus internal fraud rules (about 2 minutes).

  %% @spec score_ok
  %% | Credit Score | Routing |
  %% | --- | --- |
  %% | >= 700 | Issue Loan Offer |
  %% | < 700 | Risk & Compliance Committee |

  %% @spec decline_letter
  %% Sent within 30 days, stating the rejection reason.

  %% @spec cooling_off
  %% 14 days. The applicant may withdraw without penalty.
```

Conventions beyond standard Mermaid:

- **Header**: Write a bare `flowchart`. `--layout` picks the direction. Write `flowchart TB` or `flowchart LR` only when "Choosing the structure" specifies it.
- **Lanes**: Write one top-level `subgraph lane_<slug>["Actor name"]` per lane, with its steps inside in any order (`--layout` orders them by the flow). Never nest subgraphs, except a child flow `sub_` block (rule 12), which may sit inside another `sub_` block. A diagram with one actor uses no `subgraph`. Optional lane lines: `class lane_x c3` (palette slot `c1` to `c8` gives related lanes the same colour, never copied from the source), `%% @icon lane_x user` (see Lane icons), and `%% @laneOrder fixed` (keep the written lane order).
- **Steps**: Use short slugs of the label as IDs (`validate_policy`, not `n5`) so every edge reads clearly. Never use `end`, `class`, or `style` as an ID. Quote every label (`["Check (fast)"]`). Shapes follow rule 10.
- **Start and end**: Both use a pill `(["..."])`. A pill with no outgoing edge is an end. Any other pill is a start. Open the flow with an explicit start pill (rule 1).
- **Edges**: `a --> b` and `a -->|"Yes"| b` are standard. Chains and `a & b --> c` are valid. Rule 2 defines when a label is needed.
- **Loop back**: Draw the edge that returns to an earlier step as `==>` (thick). Without `==>`, the engine picks the loop edge by traversal order, which may choose the wrong edge of a cycle.
- **Step specs (Spec Mode)**: Put business rules, decision matrices (Markdown tables), SLAs, thresholds, forms, and policy links in `%% @spec <stepId>` blocks at the bottom of the `.mmd` file. Use `%% @spec _overview` for diagram-wide rules. Prefix each Markdown line in a block with `%% `. Spec Mode opens in a resizable right sidebar (closed by default on load) and supports headings, lists, checklists, links, callouts, and decision matrix tables. Rule 9 defines what belongs in a step spec.
- **Text**: Write `;` as `#59;` and `#` as `#35;` inside step and edge labels.
- Never write positions. The tooling ignores `style`, `classDef`, and `click` lines.

## Boxes view

A toggle on the flowchart toolbar (**Boxes** / **Swimlanes**) shows the same flow as plain boxes joined by arrows, with no lane bands. Boxes size to their text and take their lane tint. Decisions stay diamonds. Arrows are straight when boxes line up and curved otherwise, and loop-backs arc over the top.

- A diagram with no lanes or one lane opens in Boxes view by default (no who-does-what to show). Two or more lanes open in Swimlanes. Write `%% @view boxes` or `%% @view swimlanes` to choose the other view. Keep swimlanes when who-does-what matters.
- Boxes positions save separately (`bx`/`by` on each node), so switching back restores the swimlane layout. The top-level `view` (`"boxes"` or `"swimlanes"`) saves only when it differs from what the lane count implies.
- Boxes view changes only layout and shape. It inherits hover highlights, Vertical and Horizontal directions, Spec Mode, ports, action bars, and theme styling.

## Writing rules

1. **Labels name the step, and step specs explain it.** The label carries only the step so a reader can scan the flow. Put all explanatory detail in a step spec (rule 9).
   - **Tasks**: Use an imperative verb plus the business object in Title Case (`"Validate Order"`, `"Approve Loan"`). Target **3 to 5 words** (6 to 7 words max). Never write a full sentence (`"The order needs to be validated"`).
   - **Specific verbs**: Avoid `"Process"`, `"Handle"`, `"Manage"`, and `"Do"`. Name the exact action (`"Handle Claim"` becomes `"Assess Claim"`).
   - **Leave out** articles, pronouns, the actor (the lane shows who acts, except in phase lanes under rule 7), element type prefixes (`"Decision:"`, `"Task:"`), step numbers, and long details that rule 9 puts in a step spec. Keep the condition and any short policy threshold inside the decision question (`"Credit Score >= 700?"`, `"Role > Grade 7?"`, `"Offer Within Band?"`), rather than hiding short thresholds in a step spec.
   - **Start and end**: Open with an explicit start pill `(["..."])`. When a trigger or event precedes the first task, emit that trigger as the start pill (`(["Hiring Need Identified"]) --> ["Raise Hiring Request"]`). Use the first action as the start pill only when no separate trigger precedes it (`(["Submit Application"])`). **End** pills name the resulting state (`"Loan Approved"`, `"Claim Settled"`), one per outcome (rule 6).
   - **Distinct names**: Give every step a unique label. If the same work happens twice, loop back to it with an edge instead of repeating the node.
   - **A check is its decision**: A check, review, validation, verification, inspection, or assessment whose only result is the answer to the next decision *is* that decision (`"Laptop in Stock?"`, never `"Check Stock"` -> `"Laptop in Stock?"`). Place it in the checker lane, and route any return loop to that decision. Keep a separate step only when it produces an artifact (such as a record, report, or configured device) or is a subprocess.
2. **Decisions end in `?`** (`"Docs Complete?"`), and every outgoing branch carries a label. A two-way decision is a yes/no question with `Yes`/`No` branches (`"Justification Approved?"`, not Approve/Reject), whatever words the source uses. Use named outcomes only for three or more branches, one edge per outcome (`"Purchase Value Band?"` -> `"<= $1,500"`, `"$1,501–$5,000"`, `"> $5,000"`). Never mix the two styles on one decision, and never chain Yes/No diamonds to split one question. Keep sequential guard checks separate only when each failure routes to a different owner or end state. When several criteria combine into one outcome (such as a scoring matrix or tiered policy), evaluate them in one task and put the decision matrix (Markdown table) in its step spec. Numeric branches keep exact source boundaries and never overlap. Only decision branches get `Yes`/`No` labels. An edge leaving a non-decision step has no label.
   - **Parallel work (`AND`) vs decisions (`XOR`)**: A decision takes one outgoing branch. For steps that run concurrently, draw unlabelled edges out of the preceding task (never a decision or an invented fork/join shape) and merge them into one join task. Add a step spec stating that all parallel branches must complete before continuing.
3. **One owner per node**: Place each node in the lane of the actor who performs it.
4. **Keep labels short, counted in words**: Use at most **6 to 7 words** for any task or decision label (target **3 to 5 words**, rule 1). Longer labels truncate with `...` and show on hover, but exported or printed diagrams have no hover.
   - **Lane names**: Use at most 4 words (about 32 characters) so the floating pill never truncates.
   - **Fidelity**: Keep the user wording when it fits within 6 to 7 words and follows rule 1. Otherwise shorten the label to its verb plus object. If shortening removes real detail (rule 9), put only that detail in the step spec, never the whole original sentence. Never abbreviate words (`"Auth"`) to save space.
5. **Overview requests**: If the user asks for a summary, high-level overview, or one-slide flow, aim for about 7 columns and 12 nodes so it fits a 1080p screen without panning. Otherwise include every step the source has, because the page pans and zooms. Each flow (the parent and every child under rule 12) holds at most **30 steps** (starts and ends do not count) and **6 lanes**. `--layout` prints a `[WARN]` for more. Fix too many lanes in this order: (a) turn a system that only stores or reads data into a database shape `[("...")]` in the acting actor lane instead of its own lane, (b) merge actors with the same role into one lane (rule 7), and (c) move the multi-lane block into a subprocess (rule 12).
6. **Exceptions end in their own end state.** A path that finishes unresolved (manual intervention, escalation, unhandled fallback) ends in a separate end node named for that outcome (`"Manual Payment Required"`), never merged into the success end (`"Claim Settled"`). Creating a task for someone else is not completion. If a failure path must undo earlier work (such as releasing reserved stock or reversing a charge), include the compensating step before that failure end node.
   - **Approvals are decisions.** Model every approval, sign-off, or authorisation as a decision node (`"Budget Approved?"`) with both outcomes, even when the source names only the approval. Keep a plain review or check with no stated failure outcome as a task. An unstated rejection ends in its own state (`"Request Rejected"`). Report that end state as an assumption, not the decision itself.
   - **Timeouts, escalations, retries, and repeat limits**: Model any SLA timeout, retry limit, or repeat limit (such as repeating a probation review once) as an explicit decision node (`"Approved in 48h?"`, `"Retries < 3?"`, `"First Probation Extension?"`) with both branches (`Yes` looping back, `No` ending or escalating), rather than hiding the limit inside a step spec or edge label. Use a delay shape only for an unconditional wait along a path.
7. **One lane per actor.** A lane shows who does the work: a role, team, organisation, or system that performs steps.
   - Name lanes as actor nouns (`"Loan Officer"`, `"Customer"`, `"Payment Gateway"`), never an activity (`"Review"`), a status (`"Pending"`), or a category (`"Manual Tasks"`). Prefer roles to personal names.
   - **One name per actor**: When sources name one actor differently (`"IT Support"`, `"IT Department"`), use the name that appears most often (on a tie, the shortest) and report the choice as an assumption.
   - Add a system as a lane only when it acts (`"Core Banking"` validating data). Do not add a lane for a system that is only mentioned.
   - If the source omits actors, infer them from who performs each verb. If you cannot infer them, or if the whole process has one actor, write no `subgraph`. Never use a generic lane such as `"Process"`, `"Steps"`, or `"Other"`.
   - **Exception, phase lanes**: If the source groups steps into sequential containers (step, phase, stage, milestone, sprint, gate, quarter) and every step in one group happens after every step in the previous one, use one lane per container in order (`flowchart TB`, `subgraph lane_step1["Step 1: Request"]`). Otherwise use actor lanes. If the source shows both, follow whichever it groups by visually. Phase lanes drop ownership, so keep the actor in a label where it matters (`"Officer Reviews Docs"`). A jump back to an earlier phase is a loop-back edge.
8. **Lane icons are automatic**: `--layout` picks a different icon for each lane from its name and prints one `[INFO] Lane icons: ...` line. To choose one, write `%% @icon lane_x <name>` (valid names appear under Lane icons, and an unknown name produces a `[WARN]`). For phase lanes, choose icons that suit each stage (such as `clipboard`, `check`, `shield`, and `flag`).
9. **Step specs hold what the label leaves out (Spec Mode).** Add a step spec only when the source provides details from the list below that the label omits. Drop sentences that only repeat the label.
   - **In a step spec**: Business rules, decision matrices (Markdown tables), SLAs, durations, schedules, thresholds, amounts, methods, criteria, systems or tools used, forms, documents, policy or regulation links, ticket references, and examples. Keep exact figures, names, and IDs from the source. Keep short policy thresholds (such as `> Grade 7`) inside decision labels.
   - **Never in a step spec**: Flow. Any step, branch, loop, retry or repeat limit, hand-off, or outcome that changes what happens next must be a node or an edge, so a reader who never opens Spec Mode sees the full process. Never repeat the label. Test: if deleting the step spec changes what happens next, it is flow.
   - **Format**: Write `%% @spec <stepId>` blocks at the bottom of the `.mmd` file, with `%% @spec _overview` for diagram-wide rules. Prefix every Markdown line in each block with `%% `.
   - **Supported Markdown and UI**: Spec Mode opens in a resizable right sidebar (closed by default on load) and supports headings, lists, checklists, links, callouts, and decision matrix tables.
   - **Shared rules across steps**: Put diagram-wide rules in `%% @spec _overview`. If one rule explains two or three steps, write it on the primary step (or in `_overview`) and add a short cross-reference on the related steps.
10. **Classic symbols by the step's object**: use the shape whose row matches the step. Anything else is a plain task `["..."]`, including every step where the actor decides, writes content or does physical work, and every step you are unsure about. Each is a step in the sequence (arrows in and out), never a side box off the flow, with a task's size and colours. Labels stay verb + object (rule 1).

| Write as | Use when the step |
|---|---|
| `id[["..."]]` subprocess | is a process documented elsewhere (`"Run Onboarding Process"`) |
| `id[/"..."/]` io | only transfers a form, file or data between parties: upload, submit, send, receive (`"Upload Missing Docs"`) |
| `id@{ shape: doc, label: "..." }` document | produces a named document for someone else: letter, purchase order, invoice, contract, report (`"Issue Decline Letter"`) |
| `id[("...")]` database | reads or writes a named system of record: ERP, CRM, asset register (`"Store Claim Record"`) |
| `id@{ shape: delay, label: "..." }` delay | is a wait: cooling-off, SLA timer, batch window (`"Wait for Payment Run"`) |

Other Mermaid shapes (such as hexagon or trapezoid) are read as a task with an `[INFO]`.

11. **Plain arrows only. Never write a connector** (`id(("A"))`). `--layout` splits a long, tangled arrow into a lettered connector pair itself and prints `[INFO] Added connector pair A: <from> -> <to>`, or `[INFO] Layout: Long arrow ...` for one it leaves. Report those lines, and do not edit the Mermaid for them. If the source draws connectors, write the arrow they stand for.

12. **Split a large flow into subprocesses by business meaning.** Over 30 steps or 6 lanes in one flow, move a block into a child flow. The parent keeps a `[["..."]]` step (rule 10) with the child ID, and the child is a top-level `subgraph sub_<slug>["Name"]` block (below). The step count tells you *when* to split, never *where*. Cut where the block is a unit of business meaning, using these signals (strongest first):
    1. **One business outcome**: The block ends in a named result (`"Credit Decided"`, `"Funds Disbursed"`).
    2. **Named in the source**: A section heading, an SOP or procedure name, a `Phase N` box, or a standard process name.
    3. **State change of the business object** at its boundary (Application, Approved, Funded).
    4. **One owning team**, even when it touches other lanes. A lane alone is not a subprocess (a lane says who, a subprocess says what).
    5. **Reused**: The same work is invoked from more than one place.
    6. **A cohesive exception path** (`"Handle Fraud Alert"`).
    7. **A compliance or SLA unit**: Audited, measured, or timed as a whole.

    Test: Can you name the block as verb plus business object (rule 1), and does it end in a business outcome? If not, do not cut there. Avoid cutting at step 30 just because it is step 30, creating a subprocess of fewer than 3 steps (`--layout` prints a `[WARN]`), hiding a decision the parent needs to route on, or making one subprocess per lane. A `[["..."]]` step without a `sub_` block stays a label for a process documented elsewhere. A child may have children of its own, up to **4 levels** in all (the main flow is level 1). A `sub_` on level 5 is read as a plain label and `--layout` prints an `[INFO]`.

    Hard constraints: allow one way in and one way out (every arrow into the block reaches its start, and its outcomes leave through the parent step). Never let a loop-back arrow cross a `sub_` boundary (the link is the slug only).
    - **Convention**: `sub_<slug>` belongs to the parent step with the ID `<slug>`. The child holds its own `lane_` subgraphs, written after the parent arrows, and its arrows follow its block. A grandchild is a `sub_<slug>` block written inside its parent `sub_` block, next to the `lane_` subgraphs, and belongs to the step with that ID in that flow. Its arrows follow the top-level block, parent first. Put all `%% @spec` blocks at the bottom of the file. Step IDs must be unique across the whole file.
    - **One actor, one lane ID**: The same actor in several flows reuses the same `lane_<slug>` in each `sub_` block. The first `subgraph lane_x["Name"]` (and its `class` or `%% @icon` line) sets name, icon, and colour. A repeat may write the same name or none. A repeat with another name causes a `[WARN]`, and the first name wins. A child shows only the lanes its steps use.
    - **Parent-child contract**: The child opens with one start pill named like the parent step (or the trigger it receives). Its end pills are its outcomes. When the parent step is followed by a decision, the ends map to its branches by name: two ends map to `Yes`/`No` of a yes/no question (`"Income Verified"` / `"Income Not Verified"` to `Income Verified?`), three or more map one-to-one to named branches, and one end means the parent continues directly. `--layout` warns for a `sub_` without its `[["..."]]` step, a child without exactly one start, a flow deeper than level 4, a `sub_` whose parent step is missing at any level, and a child whose number of ends differs from the branches of the decision after the step.
    - **Candidates**: When a flow has more than 30 steps, `--layout` also prints its single-entry, single-exit blocks, largest first (`[INFO] Subprocess candidate: verify_docs..income_ok (8 steps, 3 lanes)`). They are valid candidate cuts. Name and choose them using the signals above.

```mermaid
flowchart
  subgraph lane_officer["Loan Officer"]
    submit(["Application Received"])
    verify_income[["Verify Income"]]
    income_ok{"Income Verified?"}
    funded(["Loan Funded"])
    declined(["Application Declined"])
  end
  submit --> verify_income --> income_ok
  income_ok -->|"Yes"| funded
  income_ok -->|"No"| declined

  subgraph sub_verify_income["Verify Income"]
    subgraph lane_officer["Loan Officer"]
      vi_start(["Verify Income"])
      check_payslips["Check Payslips"]
      vi_ok(["Income Verified"])
      vi_fail(["Income Not Verified"])
    end
    subgraph lane_employer["Employer"]
      confirm_salary["Confirm Salary"]
      salary_matches{"Salary Matches?"}
    end
  end
  vi_start --> check_payslips --> confirm_salary --> salary_matches
  salary_matches -->|"Yes"| vi_ok
  salary_matches -->|"No"| vi_fail
```

## Choosing the structure

Decide from the source once, first match first (rule 7 has the details). Do not trial alternatives.

- Sequential boxes titled `Step N` / `Phase N` / `Stage N`: Use one lane per container, in order, and `flowchart TB` if they stack downwards.
- Several actors or systems handing work over: Use one lane per actor. If there is one actor and one sequence, write no `subgraph`.
- Write a direction only for phase lanes as above, or when the user names one ("vertical" is `TB`, "left to right" is `LR`). Otherwise write a bare `flowchart`.
- A flow over 30 steps or 6 lanes: Split it into subprocesses by business meaning (rule 12). The parent stays within the limits too.
- Write lanes in any order. `--layout` orders them by the flow (except phase lanes), prints `[INFO] Lane order: ...`, and you report it.

**Updating an existing flowchart**: A re-layout resets lane heights and keeps lane order, lane membership, loop-back edges, and step specs. With Auto layout on (the default), the page re-lays out after every step edit, so manual positions exist only when the user turns Auto layout off.

## Lane icons

Optional (rule 8). Names: `user`, `users`, `briefcase`, `building`, `headset`, `monitor`, `code`, `server`, `database`, `cloud`, `cpu`, `cog`, `shield`, `scale`, `banknote`, `credit-card`, `mail`, `package`, `truck`, `cart`, `clipboard`, `check`, `layers`, `globe`, `flag`.
