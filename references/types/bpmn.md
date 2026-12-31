# BPMN 2.0 Process (`.bpmn`)

Use BPMN when the user requests BPMN 2.0, supplies a `.bpmn` file, or needs BPMN semantics.
BPMN semantics include typed events, boundary events, inclusive or event-based gateways, typed tasks, and cross-pool message flows.
If the user needs a general swimlane flow, multi-tab subprocesses, an editable page, or `%% @spec` rules, use [references/types/flowchart.md](flowchart.md).

Author only standard BPMN 2.0 XML without diagram coordinates.
The tool checks the XML, computes a horizontal left-to-right layout, and builds a read-only HTML page.

## Canonical BPMN 2.0 XML

Write a complete `.bpmn` file without `<bpmndi:BPMNDiagram>` tags.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="urn:example:order">
  <collaboration id="collab" name="Order Fulfillment">
    <participant id="shop" name="Online Shop" processRef="order_proc"/>
    <participant id="buyer" name="Buyer"/>
    <messageFlow id="m_order" name="Order" sourceRef="buyer" targetRef="start"/>
    <messageFlow id="m_ship" name="Tracking" sourceRef="ship_msg" targetRef="buyer"/>
    <messageFlow id="m_conf" name="Receipt" sourceRef="buyer" targetRef="confirm"/>
  </collaboration>
  <process id="order_proc" isExecutable="false">
    <laneSet id="lanes">
      <lane id="sales" name="Sales">
        <flowNodeRef>start</flowNodeRef>
        <flowNodeRef>review</flowNodeRef>
        <flowNodeRef>valid</flowNodeRef>
        <flowNodeRef>reject</flowNodeRef>
        <flowNodeRef>rejected</flowNodeRef>
        <flowNodeRef>alert</flowNodeRef>
        <flowNodeRef>alerted</flowNodeRef>
        <flowNodeRef>wait_reply</flowNodeRef>
        <flowNodeRef>confirm</flowNodeRef>
        <flowNodeRef>timeout</flowNodeRef>
        <flowNodeRef>done</flowNodeRef>
      </lane>
      <lane id="ops" name="Operations">
        <flowNodeRef>fork</flowNodeRef>
        <flowNodeRef>charge</flowNodeRef>
        <flowNodeRef>invoice</flowNodeRef>
        <flowNodeRef>retry</flowNodeRef>
        <flowNodeRef>failed</flowNodeRef>
        <flowNodeRef>pack_split</flowNodeRef>
        <flowNodeRef>pick</flowNodeRef>
        <flowNodeRef>gift</flowNodeRef>
        <flowNodeRef>pack_join</flowNodeRef>
        <flowNodeRef>join</flowNodeRef>
        <flowNodeRef>ship_msg</flowNodeRef>
      </lane>
    </laneSet>
    <startEvent id="start" name="Order received"><messageEventDefinition id="start_msg"/></startEvent>
    <userTask id="review" name="Review order"/>
    <exclusiveGateway id="valid" name="Valid?" default="f_yes"/>
    <manualTask id="reject" name="Send rejection"/>
    <endEvent id="rejected" name="Order rejected"><errorEventDefinition id="err_end"/></endEvent>
    <parallelGateway id="fork"/>
    <serviceTask id="charge" name="Charge card"/>
    <subProcess id="invoice" name="Issue invoice"/>
    <inclusiveGateway id="pack_split" name="Pack options?" default="f_pick"/>
    <task id="pick" name="Pick items"/>
    <task id="gift" name="Wrap gift"/>
    <inclusiveGateway id="pack_join"/>
    <parallelGateway id="join"/>
    <intermediateThrowEvent id="ship_msg" name="Notice sent"><messageEventDefinition id="ship_def"/></intermediateThrowEvent>
    <eventBasedGateway id="wait_reply" name="Await reply"/>
    <intermediateCatchEvent id="confirm" name="Confirmed"><messageEventDefinition id="conf_def"/></intermediateCatchEvent>
    <intermediateCatchEvent id="timeout" name="After 3 days"><timerEventDefinition id="time_def"/></intermediateCatchEvent>
    <endEvent id="done" name="Order closed"/>
    <task id="retry" name="Collect payment"/>
    <endEvent id="failed" name="Payment failed"/>
    <task id="alert" name="Notify manager"/>
    <endEvent id="alerted" name="Alert sent"/>
    <boundaryEvent id="card_err" name="Card failed" attachedToRef="charge" cancelActivity="true">
      <errorEventDefinition id="card_err_def"/>
    </boundaryEvent>
    <boundaryEvent id="sla_warn" name="After 24h" attachedToRef="review" cancelActivity="false">
      <timerEventDefinition id="sla_def"/>
    </boundaryEvent>
    <sequenceFlow id="f1" sourceRef="start" targetRef="review"/>
    <sequenceFlow id="f2" sourceRef="review" targetRef="valid"/>
    <sequenceFlow id="f_no" name="No" sourceRef="valid" targetRef="reject"/>
    <sequenceFlow id="f_r1" sourceRef="reject" targetRef="rejected"/>
    <sequenceFlow id="f_yes" name="Yes" sourceRef="valid" targetRef="fork"/>
    <sequenceFlow id="f3" sourceRef="fork" targetRef="charge"/>
    <sequenceFlow id="f4" sourceRef="fork" targetRef="pack_split"/>
    <sequenceFlow id="f5" sourceRef="charge" targetRef="invoice"/>
    <sequenceFlow id="f6" sourceRef="invoice" targetRef="join"/>
    <sequenceFlow id="f_pick" name="Items" sourceRef="pack_split" targetRef="pick"/>
    <sequenceFlow id="f_gift" name="Gift" sourceRef="pack_split" targetRef="gift"/>
    <sequenceFlow id="f7" sourceRef="pick" targetRef="pack_join"/>
    <sequenceFlow id="f8" sourceRef="gift" targetRef="pack_join"/>
    <sequenceFlow id="f9" sourceRef="pack_join" targetRef="join"/>
    <sequenceFlow id="f10" sourceRef="join" targetRef="ship_msg"/>
    <sequenceFlow id="f11" sourceRef="ship_msg" targetRef="wait_reply"/>
    <sequenceFlow id="f12" sourceRef="wait_reply" targetRef="confirm"/>
    <sequenceFlow id="f13" sourceRef="wait_reply" targetRef="timeout"/>
    <sequenceFlow id="f14" sourceRef="confirm" targetRef="done"/>
    <sequenceFlow id="f15" sourceRef="timeout" targetRef="done"/>
    <sequenceFlow id="f16" sourceRef="card_err" targetRef="retry"/>
    <sequenceFlow id="f17" sourceRef="retry" targetRef="failed"/>
    <sequenceFlow id="f18" sourceRef="sla_warn" targetRef="alert"/>
    <sequenceFlow id="f19" sourceRef="alert" targetRef="alerted"/>
    <textAnnotation id="note1"><text>Hold stock for 48 hours.</text></textAnnotation>
    <association id="a1" sourceRef="pick" targetRef="note1"/>
  </process>
</definitions>
```

## Supported BPMN 2.0 elements

### Structure and connections

| Concept | XML element | Rule |
|---|---|---|
| Root | `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="...">` | Required root element and namespace |
| Collaboration | `<collaboration id="..." name="...">` | Optional container for pools and message flows |
| Open pool | `<participant id="..." name="..." processRef="..."/>` | At most 1 open pool linked to the main `<process>` |
| Closed pool | `<participant id="..." name="..."/>` | Omit `processRef` to draw a neutral bar above or below |
| Lanes | `<laneSet>`, `<lane id="..." name="...">`, `<childLaneSet>`, `<flowNodeRef>` | Place inside `<process>`. Nest `<childLaneSet>` inside `<lane>` for sub-lanes. Omit `<laneSet>` for one default lane |
| Sequence flow | `<sequenceFlow id="..." name="..." sourceRef="..." targetRef="..."/>` | Solid arrow inside the main `<process>` |
| Conditional flow | `<sequenceFlow ...><conditionExpression>...</conditionExpression></sequenceFlow>` | Hollow diamond at start when leaving an activity; omitted when leaving a gateway |
| Message flow | `<messageFlow id="..." name="..." sourceRef="..." targetRef="..."/>` | Dashed arrow inside `<collaboration>` across pool boundaries |
| Note | `<textAnnotation id="..."><text>...</text></textAnnotation>` and `<association id="..." sourceRef="..." targetRef="..."/>` | Place inside `<process>` or `<collaboration>` |

The tool reads the diagram title from the first non-empty `name` on `<collaboration>`, main `<participant>`, or main `<process>`.

### Activities and gateways

| Kind | XML element | Visual mark |
|---|---|---|
| Plain task | `<task id="..." name="..."/>` | Rounded box with no icon |
| User task | `<userTask id="..." name="..."/>` | User icon in top-left corner |
| Service task | `<serviceTask id="..." name="..."/>` | Cog icon in top-left corner |
| Manual task | `<manualTask id="..." name="..."/>` | Hand icon in top-left corner |
| Send task | `<sendTask id="..." name="..."/>` | Filled envelope icon in top-left corner |
| Receive task | `<receiveTask id="..." name="..."/>` | Outline envelope icon in top-left corner |
| Script task | `<scriptTask id="..." name="..."/>` | Script scroll icon in top-left corner |
| Business rule task | `<businessRuleTask id="..." name="..."/>` | Table icon in top-left corner |
| Subprocess (collapsed or expanded) | `<subProcess id="..." name="...">...</subProcess>` | Collapsed box with `[+]` mark when empty, or expanded container with top-left title and inner flow diagram |
| Event subprocess | `<subProcess id="..." name="..." triggeredByEvent="true">...</subProcess>` | Dashed-border container inside a process or lane; starts without outer incoming or outgoing flows |
| Transaction | `<transaction id="..." name="...">...</transaction>` | Double-bordered container supporting inner steps and Cancel boundary events |
| Ad-hoc subprocess | `<adHocSubProcess id="..." name="...">...</adHocSubProcess>` | Box with `~` marker at bottom center; inner tasks may run in any order without inner sequence flows |
| Call activity | `<callActivity id="..." name="..."/>` | Thick-bordered collapsed box with `[+]` mark |
| Exclusive gateway | `<exclusiveGateway id="..." name="..." default="..."/>` | Diamond with `X`. Optional `default` marks the fallback flow |
| Parallel gateway | `<parallelGateway id="..." name="..."/>` | Diamond with `+` for concurrent split or join |
| Inclusive gateway | `<inclusiveGateway id="..." name="..." default="..."/>` | Diamond with `O`. Optional `default` marks the fallback flow |
| Event-based gateway | `<eventBasedGateway id="..." name="..."/>` | Diamond with double circle and pentagon |
| Parallel event-based gateway | `<eventBasedGateway id="..." name="..." eventGatewayType="Parallel" instantiate="true"/>` | Diamond with single circle and hollow `+` |
| Complex gateway | `<complexGateway id="..." name="..." default="..."/>` | Diamond with `*`. Optional `default` marks the fallback flow |

### Activity markers

Add loop or compensation markers to any task, `<subProcess>`, `<transaction>`, `<adHocSubProcess>`, or `<callActivity>`:

| Marker | XML child element or attribute | Visual mark |
|---|---|---|
| Standard loop | `<standardLoopCharacteristics/>` | Circular loop arrow at bottom |
| Parallel multi-instance | `<multiInstanceLoopCharacteristics/>` | Three vertical bars `\|\|\|` at bottom |
| Sequential multi-instance | `<multiInstanceLoopCharacteristics isSequential="true"/>` | Three horizontal bars `≡` at bottom |
| Compensation | `isForCompensation="true"` | Double rewind triangles at bottom |
| Ad-hoc | `<adHocSubProcess>` | Tilde `~` at bottom (collapsed or expanded) |

### Events

| Kind | XML element | Behavior |
|---|---|---|
| Start | `<startEvent id="..." name="..." isInterrupting="true|false"/>` | Thin green ring (`isInterrupting="false"` draws a dashed green ring inside event subprocesses). No incoming sequence flow |
| End | `<endEvent id="..." name="..."/>` | Thick ring. No outgoing sequence flow |
| Catch | `<intermediateCatchEvent id="..." name="..."/>` | Double ring with outline glyph |
| Throw | `<intermediateThrowEvent id="..." name="..."/>` | Double ring with filled glyph |
| Boundary | `<boundaryEvent id="..." name="..." attachedToRef="taskId" cancelActivity="true|false"/>` | Sits on a task, subprocess, transaction, ad-hoc subprocess, or call activity border |

If you omit `cancelActivity` or set `cancelActivity="true"`, the boundary event draws a solid ring and interrupts the task.
If you set `cancelActivity="false"`, the boundary event draws a dashed ring and does not interrupt the task.

Add child event definitions (or `<eventDefinitionRef>`) inside an event to show a trigger glyph:

| Trigger | XML child element or attribute | Visual glyph |
|---|---|---|
| None | No child event definition | Empty ring |
| Timer | `<timerEventDefinition/>` | Clock face (outline) |
| Message | `<messageEventDefinition/>` | Envelope (outline for catch, filled for throw or end) |
| Error | `<errorEventDefinition/>` | Lightning bolt (outline for catch, filled for throw or end) |
| Terminate | `<terminateEventDefinition/>` | Solid filled circle |
| Signal | `<signalEventDefinition/>` | Triangle (outline for catch, filled for throw or end) |
| Escalation | `<escalationEventDefinition/>` | Upward arrowhead (outline for catch, filled for throw or end) |
| Conditional | `<conditionalEventDefinition/>` | Document page with three lines (outline) |
| Link | `<linkEventDefinition/>` | Right arrow (outline for catch, filled for throw) |
| Compensation | `<compensateEventDefinition/>` | Double rewind triangles (outline for catch, filled for throw or end) |
| Cancel | `<cancelEventDefinition/>` | Cross `X` (outline for boundary, filled for end) |
| Multiple | Two or more `*EventDefinition` children | Pentagon (outline for catch, filled for throw or end) |
| Parallel multiple | Two or more `*EventDefinition` children with `parallelMultiple="true"` | Hollow plus `+` (outline) |

### Data items, data associations, and groups

| Concept | XML element | Visual mark |
|---|---|---|
| Data object | `<dataObjectReference id="..." name="..." dataObjectRef="...">` (plus optional `<dataObject id="..." isCollection="true"/>` and `<dataState name="..."/>`) | Folded-corner page (`36x44`) with label (`name [state]`) below and `\|\|\|` when `isCollection="true"` |
| Data input | `<ioSpecification><dataInput id="..." name="..." isCollection="..."/></ioSpecification>` | Folded-corner page with outline right arrow in top-left corner |
| Data output | `<ioSpecification><dataOutput id="..." name="..." isCollection="..."/></ioSpecification>` | Folded-corner page with filled right arrow in top-left corner |
| Data store | `<dataStoreReference id="..." name="..." dataStoreRef="..."/>` (optional top-level `<dataStore id="..." name="..."/>`) | Database cylinder (`50x44`) with label below |
| Data association | `<dataInputAssociation><sourceRef>...</sourceRef></dataInputAssociation>` or `<dataOutputAssociation><targetRef>...</targetRef></dataOutputAssociation>` inside an activity or event | Dotted line with open V arrowhead |
| Group | `<group id="..." categoryValueRef="..."/>` with `<category><categoryValue id="..." value="..."/></category>` and `<association>` (or `categoryValueRef`) targets | Dash-dot rounded box rendered behind nodes with label at top |

## Unsupported elements and simplifications

| Input element | Tool action | Output tag |
|---|---|---|
| `<bpmndi:*>` diagram positions | Ignored on read because layout is automatic | `[INFO]` |
| `<documentation>` text | Ignored on read | `[INFO]` |
| Multiple open pools or processes | Opens only the largest process and draws others as closed pools | `[WARN]` |

## Hard limits and audit rules

The parser and audit enforce these exact rules:

- **File size and XML safety:** Keep the file at or under `5 MB`. Use UTF-8, UTF-16, US-ASCII, or ISO-8859-1 encoding. Never use `<!DOCTYPE>` or `<!ENTITY>`.
- **Unique IDs:** Give every flow node, `process`, `participant`, `lane`, `sequenceFlow`, `messageFlow`, and `textAnnotation` a unique non-empty `id`.
- **Complexity budget:** Use at most **30** non-start and non-end steps and **6** lanes. If you exceed these limits, the tool emits `[WARN]`.
- **Label length:** Give each activity (`task`, `userTask`, `serviceTask`, `manualTask`, `sendTask`, `receiveTask`, `scriptTask`, `businessRuleTask`, `subProcess`, `transaction`, `adHocSubProcess`, `callActivity`) a `name` of **1 to 7 words**. If an activity name is empty or exceeds 7 words, the tool emits `[WARN]`. Target **3 to 5 words** for tasks and **at most 4 words** (32 characters) for lanes. Keep event, gateway, and arrow labels short.
- **Start and end reachability:** Include at least one `<startEvent>` and one `<endEvent>`. Connect every node from a start event so none are unreachable (`[WARN]`). Event subprocesses (`triggeredByEvent="true"`) and tasks inside an `<adHocSubProcess>` are exempt from outer/inner reachability warnings.
- **Flow endpoints:** Give every non-end step (except event subprocesses and `<adHocSubProcess>` inner tasks) and every `<boundaryEvent>` an outgoing `<sequenceFlow>` (`[WARN]` if missing). Never route a `<sequenceFlow>` into a `<startEvent>` or `<boundaryEvent>`, or out of an `<endEvent>` (`[ERROR]`).
- **Boundary attachments:** Set `attachedToRef` only to a task, `<subProcess>`, `<transaction>`, `<adHocSubProcess>`, or `<callActivity>`, never to an event or gateway (`[ERROR]`). Omit `<boundaryEvent>` IDs from `<flowNodeRef>`.
- **Lane membership:** Assign each top-level step to exactly one `<lane>`. If a step has zero or multiple lanes, the tool emits `[WARN]`.
- **Gateway branches:** On a splitting `exclusiveGateway` or `inclusiveGateway`, name each outgoing `<sequenceFlow>` except one optional `default="flowId"`. If you set `default`, match an outgoing flow of that node (`[WARN]` otherwise).
- **Gateway pairing:** Route every outgoing `<sequenceFlow>` of an `<eventBasedGateway>` only to an `<intermediateCatchEvent>` (`[WARN]` otherwise). Match `parallelGateway` and `inclusiveGateway` splits with joins.
- **Message flows:** Connect `<messageFlow>` only across pool boundaries. If both ends sit in the same pool, the tool emits `[ERROR]`.

## Build and read commands

Run this command to lay out a `.bpmn` file and write the HTML page:

```shell
python3 scripts/layout_engine.py --layout <file.bpmn> --output <file.html>
```

Check the last line of the command output:

- If the last line is `[NEXT]`, fix each `[WARN]` item in the `.bpmn` file and run the command again.
- If the last line is `[DONE]`, stop and report the HTML path.
- Never re-run or rewrite the `.bpmn` file for `[INFO] Layout: ...` lines or an audit score below 100.

Run this command to inspect an existing BPMN HTML page as JSON:

```shell
python3 scripts/layout_engine.py --extract <file.html>
```
