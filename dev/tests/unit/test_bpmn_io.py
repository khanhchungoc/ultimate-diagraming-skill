#!/usr/bin/env python3
"""Unit cases for the BPMN reader (scripts/bpmn_io.py) and audit (scripts/audit_bpmn.py).

Usage: python3 dev/tests/unit/test_bpmn_io.py [-v|--verbose]
Exit codes: 0 all passed, 2 a case failed.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))
from audit_bpmn import BpmnAudit  # noqa: E402
from bpmn_io import MAX_BYTES, MODEL_NS, BpmnError, read_bpmn  # noqa: E402

FIXTURES = ROOT / "dev" / "fixtures" / "bpmn"

OK = '<startEvent id="s"/><task id="t" name="Do"/><endEvent id="e"/>' \
     '<sequenceFlow id="f1" sourceRef="s" targetRef="t"/><sequenceFlow id="f2" sourceRef="t" targetRef="e"/>'


def doc(process: str = OK, extra: str = "") -> str:
    return f'<definitions xmlns="{MODEL_NS}"><process id="p">{process}</process>{extra}</definitions>'


def pooled(messages: str) -> str:
    collab = '<collaboration id="c"><participant id="main" name="Us" processRef="p"/>' \
             f'<participant id="other" name="Them"/>{messages}</collaboration>'
    return doc(OK, collab)


def flow(fid: str, a: str, b: str, extra: str = "") -> str:
    return f'<sequenceFlow id="{fid}" sourceRef="{a}" targetRef="{b}" {extra}/>'


def outcome(text):
    """(model, warnings from reader and audit, errors from reader or audit)."""
    try:
        data, _, warnings = read_bpmn(text)
    except BpmnError as exc:
        return None, [], str(exc).splitlines()
    report = BpmnAudit(data).verify_collisions()
    return data, warnings + report["budget_warnings"], report["issues"]


BOMB = '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]><d>&b;</d>'

ERRORS = [
    ("doctype utf-8", BOMB.encode("utf-8"), "DOCTYPE"),
    ("doctype utf-16", BOMB.encode("utf-16"), "DOCTYPE"),
    ("doctype utf-16 big endian", ("\ufeff" + BOMB).encode("utf-16-be"), "DOCTYPE"),
    ("doctype as str", BOMB, "DOCTYPE"),
    ("too large", b" " * (MAX_BYTES + 1), "over 5 MB"),
    ("bad xml with line", "<definitions>\n<process>\n</definitions>", "line 3"),
    ("unknown encoding", b'<?xml version="1.0" encoding="nope"?><a/>', "Bad XML"),
    ("wrong root", "<svg/>", "Not a BPMN 2.0 file"),
    ("wrong namespace", '<definitions xmlns="urn:x"/>', "Not a BPMN 2.0 file"),
    ("deep nesting", doc("<subProcess id='x'>" * 20000 + "</subProcess>" * 20000), "Duplicate id 'x'"),
    ("no flow nodes", doc(""), "no flow nodes"),
    ("missing id", doc(OK + '<task name="x"/>'), "<task> on line 1 has no id"),
    ("duplicate id", doc(OK + '<task id="t"/>'), "Duplicate id 't'"),
    ("unknown sequence ref", doc(OK + flow("x", "t", "ghost")), "unknown targetRef 'ghost'"),
    ("unknown message ref", pooled('<messageFlow id="m" sourceRef="ghost" targetRef="t"/>'), "unknown sourceRef 'ghost'"),
    ("unknown host", doc(OK + '<boundaryEvent id="b" attachedToRef="ghost"/>'), "unknown step 'ghost'"),
    ("host not a task", doc(OK + '<boundaryEvent id="b" attachedToRef="s"/>'), "not a task or subprocess"),
    ("attached event with incoming", doc(OK + '<boundaryEvent id="b" attachedToRef="t"/>' + flow("x", "t", "b")), "cannot have an incoming"),
    ("start with incoming", doc(OK + flow("x", "t", "s")), "Start event 's'"),
    ("end with outgoing", doc(OK + flow("x", "e", "t")), "End event 'e'"),
    ("message within main pool", pooled('<messageFlow id="m" sourceRef="t" targetRef="main"/>'), "inside one pool"),
    ("message within closed pool", pooled('<messageFlow id="m" sourceRef="other" targetRef="other"/>'), "inside one pool"),
    ("all errors are collected", doc(OK + flow("x", "t", "g1") + flow("y", "g2", "t")), "g2"),
]

GATE = '<exclusiveGateway id="g" default="d"/><endEvent id="e2"/>'
WARNINGS = [
    ("clean", doc(), None),
    ("no start", doc('<task id="t" name="Do"/><endEvent id="e"/>' + flow("f", "t", "e")), "no start event"),
    ("no end", doc('<startEvent id="s"/><task id="t" name="Do"/>' + flow("f", "s", "t")), "no end event"),
    ("unreachable and dead end", doc(OK + '<task id="u" name="Lost"/>'), "'u' cannot be reached"),
    ("dead end", doc(OK + '<task id="u" name="Lost"/>'), "'u' has no outgoing"),
    ("attached event without flow", doc(OK + '<boundaryEvent id="b" attachedToRef="t"/>'), "'b' has no outgoing"),
    ("unlabelled branch", doc(OK + GATE + flow("a", "t", "g") + flow("d", "g", "e") + flow("n", "g", "e2")), "Branch 'n'"),
    ("default flow not outgoing", doc(OK + GATE), "Default flow 'd'"),
    ("blank task label", doc(OK.replace('name="Do"', "")), "'t' has no label"),
    ("long task label", doc(OK.replace('name="Do"', 'name="a b c d e f g h"')), "over 7 words"),
    ("event gateway to task", doc(OK + '<eventBasedGateway id="g"/>' + flow("x", "g", "t")), "must lead to catch events"),
    ("too many steps", doc(OK + "".join(f'<task id="n{i}" name="N"/>' for i in range(31))), "over 30"),
    ("too many lanes", doc("<laneSet>" + "".join(f'<lane id="l{i}"/>' for i in range(7)) + "</laneSet>" + OK), "over 6"),
    ("node in two lanes", doc('<laneSet><lane id="a"><flowNodeRef>t</flowNodeRef></lane><lane id="b"><flowNodeRef>t</flowNodeRef></lane></laneSet>' + OK), "two lanes"),
    ("node in no lane", doc('<laneSet><lane id="a"/></laneSet>' + OK), "is in no lane"),
]


def main() -> int:
    parser = argparse.ArgumentParser(description="Unit cases for the BPMN reader and audit.")
    parser.add_argument("-v", "--verbose", action="store_true", help="Print passing cases")
    args = parser.parse_args()
    failed = 0
    total = 0

    def check(name: str, ok: bool, detail: object = "") -> None:
        nonlocal failed, total
        total += 1
        failed += not ok
        if not ok or args.verbose:
            tail = "" if ok or detail == "" else f" - {str(detail)[:600]}"
            print(f"[{'PASS' if ok else 'FAIL'}] {name}{tail}")

    for name, text, expect in ERRORS:
        _, _, errors = outcome(text)
        check(f"error: {name}", any(expect in e for e in errors), errors)
    for name, text, expect in WARNINGS:
        _, warnings, errors = outcome(text)
        ok = not warnings if expect is None else any(expect in w for w in warnings)
        check(f"warning: {name}", ok and not errors, (warnings, errors))

    # claim.bpmn: the full model
    raw = (FIXTURES / "claim.bpmn").read_bytes()
    data, warnings, errors = outcome(raw)
    check("claim: no errors or warnings", not errors and not warnings, (errors, warnings))
    nodes = {n["id"]: n for n in data["nodes"]}
    events = {e["id"]: e for e in data["events"]}
    edges = {e["id"]: e for e in data["edges"]}
    check("claim: header", (data["title"], data["direction"], data["pool"]) == ("Insurance Claim Handling", "LR", {"id": "insurer", "name": "Insurer"}))
    check("claim: participants and lanes", data["participants"] == [{"id": "customer", "name": "Customer"}]
          and [l["name"] for l in data["lanes"]] == ["Claim Handler", "Assessor", "Finance"], data["lanes"])
    check("claim: node types", [nodes[i]["type"] for i in ("received", "register", "complete", "split", "fraud", "reject", "pay", "escalate")]
          == ["start", "userTask", "exclusive", "parallel", "serviceTask", "manualTask", "subprocess", "task"])
    check("claim: node lanes and event", (nodes["fraud"]["laneId"], nodes["received"]["event"]) == ("finance", "message"))
    check("claim: attached events", events["overdue"] == {"id": "overdue", "host": "assess", "event": "timer", "interrupting": True, "label": "3 days"}
          and events["reminder"]["interrupting"] is False, events)
    check("claim: edges", edges["f_missing"].get("default") is True and "default" not in edges["f_complete"]
          and edges["f14"]["from"] == "overdue", edges["f_missing"])
    check("claim: messages both ways", [(m["from"], m["to"]) for m in data["messages"]]
          == [("customer", "received"), ("ask_docs", "customer"), ("customer", "withdrawn"), ("notify", "customer")])
    check("claim: note", data["notes"] == [{"id": "sla", "text": "Target: decision within 10 working days.", "targets": ["decide"]}], data["notes"])
    check("claim: nothing unsupported, file order", data["unsupported"] == [] and list(nodes)[:3] == ["received", "register", "complete"])
    check("claim: deterministic", json.dumps(data) == json.dumps(read_bpmn(raw)[0]))
    prefixed = raw.decode().replace('xmlns="', 'xmlns:x="').replace("</", "\0").replace("<", "<x:").replace("\0", "</x:").replace("<x:?xml", "<?xml")
    check("prefix independence", read_bpmn(prefixed)[0] == data)
    check("utf-16 input", read_bpmn(raw.decode().replace("UTF-8", "UTF-16").encode("utf-16"))[0] == data)

    # foreign.bpmn: mapping of what we do not draw
    data, infos, warnings = read_bpmn((FIXTURES / "foreign.bpmn").read_bytes())
    report = BpmnAudit(data).verify_collisions()
    check("foreign: no errors, only mapping warnings", not report["issues"] and not report["budget_warnings"] and len(warnings) == 4, (report, warnings))
    check("foreign: unsupported list", [(u["element"], u["drawnAs"]) for u in data["unsupported"]]
          == [("signalEventDefinition", "start"), ("scriptTask", "task"), ("dataObjectReference", ""), ("subProcess", "subprocess")], data["unsupported"])
    check("foreign: title, label, single lane", data["title"] == "Order fulfilment" and "pool" not in data
          and data["lanes"] == [{"id": "Process_1", "name": "Order fulfilment"}]
          and data["nodes"][1]["label"] == "Compute totals" and "event" not in data["nodes"][0], data)
    check("foreign: subprocess content left out", [n["id"] for n in data["nodes"]] == ["Start_1", "Script_1", "Sub_1", "End_1"] and len(data["edges"]) == 3)
    check("foreign: infos", any("positions" in i for i in infos) and any("2 documentation" in i for i in infos), infos)

    # Other mappings
    two = doc(OK, '<process id="q" name="Partner"><task id="qt"/></process>'
                  '<collaboration id="c"><participant id="a" processRef="p"/><participant id="b" name="Partner" processRef="q"/>'
                  '<messageFlow id="m" sourceRef="t" targetRef="qt"/></collaboration>')
    data, _, _ = read_bpmn(two)
    check("second process becomes a closed pool", data["participants"] == [{"id": "b", "name": "Partner"}]
          and data["messages"][0]["to"] == "b" and data["unsupported"][0]["element"] == "participant", data)
    data, _, _ = read_bpmn(doc(OK, '<process id="q"><task id="qt"/></process>'))
    check("second process without collaboration", data["participants"] == [{"id": "q", "name": ""}], data)
    inner = OK.replace('<task id="t" name="Do"/>', '<transaction id="t" name="Do"><task id="in"/></transaction>')
    data, _, _ = read_bpmn(doc(inner, '<collaboration id="c"><participant id="a" processRef="p"/><participant id="b"/>'
                                      '<messageFlow id="m" sourceRef="b" targetRef="in"/></collaboration>'))
    check("message into left-out content goes to the subprocess", data["messages"][0]["to"] == "t", data["messages"])
    data, infos, _ = read_bpmn(doc('<laneSet><lane id="a" name="Ops"><childLaneSet><lane id="a1" name="Night">'
                                   '<flowNodeRef>s</flowNodeRef></lane></childLaneSet></lane></laneSet>' + OK))
    check("nested lanes", data["lanes"] == [{"id": "a1", "name": "Ops / Night"}] and any("Nested" in i for i in infos), data["lanes"])
    data, _, warnings = read_bpmn(doc(OK + '<complexGateway id="g"/><callActivity id="k"/><task id="u"/>'))
    check("complex gateway and call activity", [n["type"] for n in data["nodes"][-3:]] == ["exclusive", "subprocess", "task"] and len(warnings) == 1, warnings)

    # CLI
    script = str(ROOT / "scripts" / "bpmn_io.py")
    run = subprocess.run([sys.executable, script, str(FIXTURES / "claim.bpmn")], capture_output=True, text=True)
    check("cli: prints model", run.returncode == 0 and json.loads(run.stdout)["diagramType"] == "bpmn", run.stderr)
    run = subprocess.run([sys.executable, script, str(FIXTURES / "missing.bpmn")], capture_output=True, text=True)
    check("cli: error exits 1", run.returncode == 1 and run.stderr.startswith("[ERROR]") and not run.stdout, run.stderr)

    print(f"{total - failed}/{total} cases passed")
    return 2 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
