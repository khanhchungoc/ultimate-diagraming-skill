#!/usr/bin/env python3
"""Read a BPMN 2.0 XML file (no diagram positions needed) into our "bpmn" JSON model, and check it.

Usage: python3 scripts/bpmn_io.py <file.bpmn>
Prints the model JSON to stdout and [ERROR]/[WARN]/[INFO] lines to stderr. Exit codes: 0 ok, 1 any error.

The input is untrusted: a DOCTYPE (and so every entity definition) is rejected by the XML parser itself, and nothing
here recurses over the element tree. Names stay plain text.
"""

from __future__ import annotations

import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple, Union
from xml.parsers import expat

from audit_bpmn import BpmnAudit

MODEL_NS = "http://www.omg.org/spec/BPMN/20100524/MODEL"
DI_NS = "http://www.omg.org/spec/BPMN/20100524/DI"
MAX_BYTES = 5 * 1024 * 1024

TASKS = {"task": "task", "userTask": "userTask", "serviceTask": "serviceTask", "manualTask": "manualTask"}
PLAIN_TASKS = ("sendTask", "receiveTask", "scriptTask", "businessRuleTask")
SUBPROCESSES = ("subProcess", "transaction", "adHocSubProcess")
EVENTS = {"startEvent": "start", "endEvent": "end", "intermediateCatchEvent": "catch", "intermediateThrowEvent": "throw"}
GATEWAYS = {
    "exclusiveGateway": "exclusive",
    "parallelGateway": "parallel",
    "inclusiveGateway": "inclusive",
    "eventBasedGateway": "eventBased",
    "complexGateway": "exclusive",
}
FLOW_NODES = {*TASKS, *PLAIN_TASKS, *SUBPROCESSES, *EVENTS, *GATEWAYS, "callActivity", "boundaryEvent"}
EVENT_KINDS = {"timerEventDefinition": "timer", "messageEventDefinition": "message", "errorEventDefinition": "error"}
# Process children that draw nothing, or that are read separately
NOT_DRAWN = {
    "laneSet", "sequenceFlow", "textAnnotation", "association", "documentation", "extensionElements",
    "ioSpecification", "ioBinding", "property", "auditing", "monitoring", "correlationSubscription",
    "resourceRole", "performer", "humanPerformer", "potentialOwner", "supports",
}
NEEDS_ID = FLOW_NODES | {"process", "participant", "lane", "sequenceFlow", "messageFlow", "textAnnotation"}


class BpmnError(ValueError):
    """The file cannot be read as BPMN."""


def _parse(text: Union[str, bytes]) -> Tuple[ET.Element, Dict[ET.Element, int]]:
    """Parse untrusted XML; return (root, element -> line number)."""
    try:
        raw = text.encode("utf-8") if isinstance(text, str) else text
    except UnicodeError as exc:
        raise BpmnError(f"The file is not valid text: {exc.reason}.") from None
    if len(raw) > MAX_BYTES:
        raise BpmnError(f"The file is over {MAX_BYTES // (1024 * 1024)} MB.")
    builder = ET.TreeBuilder()
    lines: Dict[ET.Element, int] = {}
    parser = expat.ParserCreate(namespace_separator="}")

    def name(n: str) -> str:
        return "{" + n if "}" in n else n

    def start(tag: str, attrs: Dict[str, str]) -> None:
        elem = builder.start(name(tag), {name(k): v for k, v in attrs.items()})
        lines[elem] = parser.CurrentLineNumber

    def doctype(*_: Any) -> None:
        raise BpmnError("DOCTYPE and ENTITY declarations are not allowed in a .bpmn file.")

    parser.StartDoctypeDeclHandler = doctype
    parser.StartElementHandler = start
    parser.EndElementHandler = lambda tag: builder.end(name(tag))
    parser.CharacterDataHandler = builder.data
    try:
        parser.Parse(text, True)
    except expat.ExpatError as exc:
        raise BpmnError(f"Bad XML on line {exc.lineno}: {expat.ErrorString(exc.code)}.") from None
    except (LookupError, ValueError) as exc:
        if isinstance(exc, BpmnError):
            raise
        raise BpmnError(f"Bad XML: {exc}") from None
    return builder.close(), lines


def _tag(elem: ET.Element) -> str:
    """Local name of a BPMN model element; "" for any other namespace."""
    ns, _, local = elem.tag.rpartition("}")
    return local if ns == "{" + MODEL_NS else ""


def _kids(elem: ET.Element, *tags: str) -> List[ET.Element]:
    return [c for c in elem if _tag(c) and (not tags or _tag(c) in tags)]


def _label(value: Optional[str]) -> str:
    return " ".join((value or "").split())


def _ref(elem: ET.Element) -> str:
    return (elem.text or "").strip()


def _leaf_lanes(process: ET.Element) -> Tuple[List[Tuple[ET.Element, str]], bool]:
    """(leaf lane, "Parent / Child" name) in file order, and whether any lane is nested."""
    nested = False
    out: List[Tuple[ET.Element, str]] = []
    stack = [(lane, "") for s in _kids(process, "laneSet") for lane in _kids(s, "lane")][::-1]
    while stack:
        lane, prefix = stack.pop()
        title = prefix + (_label(lane.get("name")) or lane.get("id", ""))
        children = [c for s in _kids(lane, "childLaneSet") for c in _kids(s, "lane")]
        if children:
            nested = True
            stack.extend((c, title + " / ") for c in reversed(children))
        else:
            out.append((lane, title))
    return out, nested


def _attached(
    boundary: List[ET.Element],
    node_map: Dict[str, Dict[str, Any]],
    event_kind: Callable[[ET.Element, str], Optional[str]],
    errors: List[str],
) -> List[Dict[str, Any]]:
    """Boundary events, each on a task or subprocess of the main process."""
    events: List[Dict[str, Any]] = []
    for elem in boundary:
        eid, host = elem.get("id"), elem.get("attachedToRef")
        if host not in node_map:
            errors.append(f"Attached event '{eid}' is attached to unknown step '{host}'.")
            continue
        if node_map[host]["type"] not in (*TASKS.values(), "subprocess"):
            errors.append(f"Attached event '{eid}' is attached to '{host}', which is not a task or subprocess.")
        event: Dict[str, Any] = {"id": eid, "host": host}
        kind = event_kind(elem, "event")
        if kind:
            event["event"] = kind
        event["interrupting"] = (elem.get("cancelActivity") or "true").strip() not in ("false", "0")
        event["label"] = _label(elem.get("name"))
        events.append(event)
    return events


def _arrows(
    main: ET.Element,
    collaboration: Optional[ET.Element],
    defaults: Dict[str, str],
    steps: set,
    visible: set,
    resolve: Callable[[Optional[str]], Optional[str]],
    left_out: Callable[[ET.Element], None],
    errors: List[str],
    warnings: List[str],
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Sequence flows of the main process and message flows of the collaboration."""
    def flow(elem: ET.Element, kind: str, allowed: set) -> Optional[Dict[str, Any]]:
        ends = []
        for attr in ("sourceRef", "targetRef"):
            end = resolve(elem.get(attr))
            if end not in allowed:
                errors.append(f"{kind} '{elem.get('id')}' has unknown {attr} '{elem.get(attr)}'.")
            ends.append(end)
        if not all(e in allowed for e in ends):
            return None
        return {"id": elem.get("id"), "from": ends[0], "to": ends[1], "label": _label(elem.get("name"))}

    edges: List[Dict[str, Any]] = []
    used_defaults: set = set()
    for elem in _kids(main, "sequenceFlow"):
        edge = flow(elem, "Sequence flow", steps)
        if edge is None:
            continue
        moved = (edge["from"], edge["to"]) != (elem.get("sourceRef"), elem.get("targetRef"))
        if moved and edge["from"] == edge["to"]:
            continue  # entirely inside a collapsed subprocess
        if defaults.get(edge["from"]) == edge["id"]:
            edge["default"] = True
            used_defaults.add(edge["from"])
        edges.append(edge)
    for nid, fid in defaults.items():
        if nid not in used_defaults:
            warnings.append(f"Default flow '{fid}' of '{nid}' is not one of its outgoing flows.")

    messages: List[Dict[str, Any]] = []
    if collaboration is not None:
        for elem in _kids(collaboration):
            if _tag(elem) == "messageFlow":
                message = flow(elem, "Message flow", visible)
                if message:
                    messages.append(message)
            elif _tag(elem) not in ("participant", "textAnnotation", "association", "documentation", "extensionElements"):
                left_out(elem)
    return edges, messages


def _notes(holders: List[ET.Element], order: Dict[ET.Element, int], resolve: Callable[[Optional[str]], Optional[str]]) -> List[Dict[str, Any]]:
    """Text annotations; an association to anything not drawn (data objects) is dropped."""
    linked: Dict[str, List[str]] = {}  # element id -> the other ends of its associations
    for assoc in (a for h in holders for a in _kids(h, "association")):
        x, y = assoc.get("sourceRef"), assoc.get("targetRef")
        linked.setdefault(x, []).append(y)
        linked.setdefault(y, []).append(x)
    notes: List[Dict[str, Any]] = []
    for elem in sorted((n for h in holders for n in _kids(h, "textAnnotation")), key=order.get):
        nid = elem.get("id")
        targets = list(dict.fromkeys(t for t in map(resolve, linked.get(nid, ())) if t))
        body = " ".join(c.text or "" for c in _kids(elem, "text"))
        notes.append({"id": nid, "text": _label(body), "targets": targets})
    return notes


def _lanes(
    main: ET.Element,
    pool: Optional[ET.Element],
    nodes: List[Dict[str, Any]],
    edges: List[Dict[str, Any]],
    host_of: Dict[str, str],
    infos: List[str],
    warnings: List[str],
) -> List[Dict[str, str]]:
    """The lanes of the main process; sets every node's laneId."""
    node_map = {n["id"]: n for n in nodes}
    leaves, nested = _leaf_lanes(main)
    if nested:
        infos.append('Nested lanes are shown as their innermost lanes, named "Parent / Child".')
    lanes = [{"id": lane.get("id"), "name": title} for lane, title in leaves]
    if not lanes:
        source = pool if pool is not None and pool.get("name") else main
        lanes = [{"id": main.get("id"), "name": _label(source.get("name")) or "Process"}]
        for node in nodes:
            node["laneId"] = main.get("id")
    for lane, _ in leaves:
        for ref in _kids(lane, "flowNodeRef"):
            node = node_map.get(_ref(ref))
            if not node:
                continue
            if not node["laneId"]:
                node["laneId"] = lane.get("id")
            elif node["laneId"] != lane.get("id"):
                warnings.append(f"Step '{node['id']}' is listed in two lanes: the first one is kept.")
    loose = [n for n in nodes if not n["laneId"]]
    if loose:
        near: Dict[str, List[str]] = {}
        for e in edges:
            a, b = host_of.get(e["from"], e["from"]), host_of.get(e["to"], e["to"])
            near.setdefault(a, []).append(b)
            near.setdefault(b, []).append(a)
        queue = [n["id"] for n in nodes if n["laneId"]]
        for nid in queue:  # grows while it is read: breadth first from the steps that have a lane
            for other in near.get(nid, ()):
                if not node_map[other]["laneId"]:
                    node_map[other]["laneId"] = node_map[nid]["laneId"]
                    queue.append(other)
        for node in loose:
            node["laneId"] = node["laneId"] or lanes[0]["id"]
            warnings.append(f"Step '{node['id']}' is in no lane: it is placed in lane '{node['laneId']}'.")
    return lanes


def read_bpmn(text: Union[str, bytes]) -> Tuple[Dict[str, Any], List[str], List[str]]:
    """Return (model, infos, warnings); raise BpmnError with every reading error found."""
    root, lines = _parse(text)
    if root.tag != "{" + MODEL_NS + "}definitions":
        raise BpmnError(f"Not a BPMN 2.0 file: the root must be <definitions> in {MODEL_NS}, found <{root.tag}>.")

    errors: List[str] = []
    infos: List[str] = []
    warnings: List[str] = []
    order = {elem: i for i, elem in enumerate(root.iter())}
    seen: set = set()
    for elem in order:
        tag, eid = _tag(elem), elem.get("id")
        if not tag:
            continue
        if not (eid or "").strip():
            if tag in NEEDS_ID:
                errors.append(f"<{tag}> on line {lines[elem]} has no id.")
        elif eid in seen:
            errors.append(f"Duplicate id '{eid}' on line {lines[elem]}.")
        else:
            seen.add(eid)
    if errors:
        raise BpmnError("\n".join(errors))

    unsupported: List[Tuple[int, Dict[str, str]]] = []

    def unsupport(elem: ET.Element, element: str, drawn_as: str, why: str) -> None:
        eid = elem.get("id", "")
        label = _label(elem.get("name"))
        unsupported.append((order[elem], {"id": eid, "element": element, "label": label, "drawnAs": drawn_as}))
        warnings.append(f"{element} '{label or eid}' is not supported: {why}.")

    def left_out(elem: ET.Element) -> None:
        unsupport(elem, _tag(elem), "", "it is left out")

    processes = _kids(root, "process")
    collaboration = next(iter(_kids(root, "collaboration")), None)
    parts = _kids(collaboration, "participant") if collaboration is not None else []
    counts = [len(_kids(p, *FLOW_NODES)) for p in processes]
    if not any(counts):
        raise BpmnError("The file has no flow nodes (events, tasks or gateways) in any process.")
    main = processes[counts.index(max(counts))]
    pool = next((p for p in parts if p.get("processRef") == main.get("id")), None)

    # redirect: id of something that is not drawn -> id of the closed participant or subprocess that stands for it
    redirect: Dict[str, str] = {}

    def hide(content: ET.Element, stand_in: str) -> None:
        for inner in content.iter():
            if _tag(inner) and inner.get("id"):
                redirect[inner.get("id")] = stand_in

    # Closed pools
    participants: List[Dict[str, str]] = []
    by_id = {p.get("id"): p for p in processes}
    for part in parts:
        if part is pool:
            continue
        participants.append({"id": part.get("id"), "name": _label(part.get("name"))})
        process = by_id.get(part.get("processRef"))
        if process is not None:
            hide(process, part.get("id"))
            if _kids(process, *FLOW_NODES):
                unsupport(part, "participant", "participant", "only one pool is open, so its steps are left out")
    for process, count in zip(processes, counts):
        if process is main or process.get("id") in redirect:
            continue
        if count:
            participants.append({"id": process.get("id"), "name": _label(process.get("name"))})
            hide(process, process.get("id"))
            unsupport(process, "process", "participant", "only one process is drawn, so its steps are left out")

    # Steps and attached events of the main process
    nodes: List[Dict[str, Any]] = []
    boundary: List[ET.Element] = []
    defaults: Dict[str, str] = {}
    referenced_data = {c.get("dataObjectRef") for c in _kids(main, "dataObjectReference")}

    def event_kind(elem: ET.Element, drawn_as: str) -> Optional[str]:
        found = [_tag(c) for c in elem if _tag(c).endswith("EventDefinition") or _tag(c) == "eventDefinitionRef"]
        if len(found) > 1:
            unsupport(elem, "multipleEventDefinitions", drawn_as, "the event is drawn plain")
        elif found:
            if found[0] in EVENT_KINDS:
                return EVENT_KINDS[found[0]]
            unsupport(elem, found[0], drawn_as, "the event is drawn plain")
        return None

    for elem in _kids(main):
        tag, eid = _tag(elem), elem.get("id")
        if tag == "boundaryEvent":
            boundary.append(elem)
            continue
        if tag not in FLOW_NODES:
            if tag not in NOT_DRAWN and not (tag == "dataObject" and eid in referenced_data):
                left_out(elem)
            continue
        node: Dict[str, Any] = {"id": eid, "laneId": "", "type": "", "label": _label(elem.get("name"))}
        if tag in EVENTS:
            node["type"] = EVENTS[tag]
            kind = event_kind(elem, node["type"])
            if kind:
                node["event"] = kind
        elif tag in GATEWAYS:
            node["type"] = GATEWAYS[tag]
            if tag == "complexGateway":
                unsupport(elem, tag, "exclusive", "it is drawn as an exclusive gateway")
        elif tag in PLAIN_TASKS:
            node["type"] = "task"
            unsupport(elem, tag, "task", "it is drawn as a plain task")
        elif tag in SUBPROCESSES:
            node["type"] = "subprocess"
            hide(elem, eid)
            del redirect[eid]
            if _kids(elem, "sequenceFlow", *FLOW_NODES):
                unsupport(elem, tag, "subprocess", "it is drawn collapsed and its content is left out")
            elif tag != "subProcess":
                unsupport(elem, tag, "subprocess", "it is drawn as a plain subprocess")
        else:
            node["type"] = TASKS.get(tag, "subprocess")  # callActivity
        if elem.get("default"):
            defaults[eid] = elem.get("default")
        nodes.append(node)

    node_map = {n["id"]: n for n in nodes}
    events = _attached(boundary, node_map, event_kind, errors)
    host_of = {e["id"]: e["host"] for e in events}

    pool_id = pool.get("id") if pool is not None else None
    visible = set(node_map) | set(host_of) | {p["id"] for p in participants} | ({pool_id} if pool_id else set())

    def resolve(ref: Optional[str]) -> Optional[str]:
        ref = redirect.get(ref or "", ref)
        return ref if ref in visible else None

    steps = set(node_map) | set(host_of)
    edges, messages = _arrows(main, collaboration, defaults, steps, visible, resolve, left_out, errors, warnings)

    holders = [main] + ([collaboration] if collaboration is not None else [])
    notes = _notes(holders, order, resolve)
    lanes = _lanes(main, pool, nodes, edges, host_of, infos, warnings)

    if errors:
        raise BpmnError("\n".join(errors))

    if any(e.tag.startswith("{" + DI_NS + "}") for e in order):
        infos.append("Diagram positions in the file are ignored: the layout is computed.")
    docs = sum(_tag(e) == "documentation" for e in order)
    if docs:
        infos.append(f"{docs} documentation text(s) ignored.")

    title = next(
        (t for t in (_label(e.get("name")) for e in (collaboration, pool, main) if e is not None) if t),
        "Business Process",
    )
    data: Dict[str, Any] = {
        "diagramType": "bpmn", "schemaVersion": 1, "title": title, "direction": "LR",
    }
    if pool is not None:
        data["pool"] = {"id": pool_id, "name": _label(pool.get("name"))}
    data.update(
        participants=participants, lanes=lanes, nodes=nodes, events=events, edges=edges,
        messages=messages, notes=notes, unsupported=[u for _, u in sorted(unsupported, key=lambda u: u[0])],
    )
    return data, infos, warnings


def main(argv: Optional[List[str]] = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1 or args[0] in ("-h", "--help"):
        print("Usage: python3 scripts/bpmn_io.py <file.bpmn>", file=sys.stderr)
        return 1
    try:
        with Path(args[0]).open("rb") as handle:
            data, infos, warnings = read_bpmn(handle.read(MAX_BYTES + 1))
    except (OSError, BpmnError) as exc:
        for line in str(exc).splitlines():
            print(f"[ERROR] {line}", file=sys.stderr)
        return 1
    report = BpmnAudit(data).verify_collisions()
    for level, found in (("ERROR", report["issues"]), ("WARN", warnings + report["budget_warnings"]), ("INFO", infos + report["info"])):
        for line in found:
            print(f"[{level}] {line}", file=sys.stderr)
    if report["issues"]:
        return 1
    print(json.dumps(data, indent=2))  # ASCII output, so any console encoding can print it
    return 0


if __name__ == "__main__":
    sys.exit(main())
