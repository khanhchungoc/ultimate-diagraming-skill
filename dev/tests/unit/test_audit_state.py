#!/usr/bin/env python3
"""Unit cases for the state diagram audit rules (scripts/audit_state.py) and disk codec (scripts/disk_format.py).

Usage: python3 dev/tests/unit/test_audit_state.py [-v|--verbose]
Exit codes: 0 all passed, 2 a case failed.
"""

from __future__ import annotations

import argparse
import copy
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))
from audit_state import MAX_STATE_DEPTH, StateAudit  # noqa: E402

BASE = {
    "diagramType": "state",
    "schemaVersion": 1,
    "title": "Order lifecycle",
    "direction": "LR",
    "showDetails": True,
    "showNotes": False,
    "colorKey": {"2": "In progress", "4": "Completed"},
    "states": [
        {"id": "start", "kind": "start", "x": 40, "y": 120, "w": 24, "h": 24},
        {"id": "draft", "kind": "state", "name": "Draft", "descriptions": ["entry / reserve cart"], "x": 120, "y": 90, "w": 140, "h": 80},
        {"id": "active", "kind": "composite", "name": "Processing", "color": "2", "collapsed": False, "x": 320, "y": 40, "w": 380, "h": 180},
        {"id": "active_start", "kind": "start", "parent": "active", "x": 340, "y": 115, "w": 24, "h": 24},
        {"id": "paid", "kind": "state", "name": "Paid", "parent": "active", "x": 400, "y": 95, "w": 110, "h": 64},
        {"id": "shipped", "kind": "state", "name": "Shipped", "parent": "active", "x": 560, "y": 95, "w": 110, "h": 64},
        {"id": "done", "kind": "state", "name": "Completed", "color": "4", "x": 760, "y": 95, "w": 120, "h": 64},
        {"id": "end", "kind": "end", "x": 940, "y": 115, "w": 28, "h": 28},
    ],
    "transitions": [
        {"id": "t1", "from": "start", "to": "draft", "points": [[64, 132], [120, 132]]},
        {
            "id": "t2",
            "from": "draft",
            "to": "active",
            "label": "submit [valid]",
            "points": [[260, 130], [320, 130]],
            "labelBox": {"x": 266, "y": 100, "w": 48, "h": 20},
        },
        {"id": "t3", "from": "active_start", "to": "paid", "points": [[364, 127], [400, 127]]},
        {
            "id": "t4",
            "from": "paid",
            "to": "shipped",
            "label": "dispatch",
            "points": [[510, 127], [560, 127]],
            "labelBox": {"x": 512, "y": 100, "w": 46, "h": 20},
        },
        {"id": "t5", "from": "shipped", "to": "done", "label": "deliver", "points": [[670, 127], [760, 127]]},
        {"id": "t6", "from": "done", "to": "end", "points": [[880, 127], [940, 127]]},
    ],
    "notes": [
        {"id": "n1", "text": "Auto-refund if not dispatched within 48 hours.", "states": ["paid"], "side": "right"},
    ],
    "canvas": {"width": 1020, "height": 260},
}


def run_audit(**changes):
    d = copy.deepcopy(BASE)
    d.update(changes)
    report = StateAudit(d).verify_collisions()
    return report["issues"], report


def edit_state(sid, **changes):
    return [{**s, **changes} if s["id"] == sid else s for s in copy.deepcopy(BASE["states"])]


def edit_trans(tid, **changes):
    return [{**t, **changes} if t["id"] == tid else t for t in copy.deepcopy(BASE["transitions"])]


def with_states(*extra, drop=()):
    return [s for s in copy.deepcopy(BASE["states"]) if s["id"] not in drop] + list(extra)


def with_trans(*extra, drop=()):
    return [t for t in copy.deepcopy(BASE["transitions"]) if t["id"] not in drop] + list(extra)


def nested_states(depth):
    """Build a chain of `depth` enclosing composites (c1 -> c2 -> ... -> leaf) with no layout boxes."""
    states = [{"id": "s0", "kind": "start"}]
    prev = None
    for i in range(1, depth + 1):
        cid = f"c{i}"
        st = {"id": cid, "kind": "composite"}
        if prev:
            st["parent"] = prev
        states.append(st)
        prev = cid
    states.append({"id": "leaf", "kind": "state", "parent": prev})
    states.append({"id": "e0", "kind": "end"})
    transitions = [
        {"id": "t1", "from": "s0", "to": "leaf"},
        {"id": "t2", "from": "leaf", "to": "e0"},
    ]
    return {"states": states, "transitions": transitions, "notes": []}


CASES = [
    ("base diagram is valid", {}, None),
    ("logical-only diagram without boxes passes", dict(
        states=[{k: v for k, v in s.items() if k not in ("x", "y", "w", "h")} for s in BASE["states"]],
        transitions=[{k: v for k, v in t.items() if k not in ("points", "labelBox")} for t in BASE["transitions"]],
    ), None),
    ("duplicate state id", dict(states=with_states({"id": "draft", "kind": "state", "x": 40, "y": 20, "w": 80, "h": 40})), "Duplicate state id 'draft'"),
    ("duplicate transition id", dict(transitions=with_trans({**BASE["transitions"][0]})), "Duplicate transition id 't1'"),
    ("duplicate note id", dict(notes=BASE["notes"] + [{**BASE["notes"][0]}]), "Duplicate note id 'n1'"),
    ("dangling transition from", dict(transitions=edit_trans("t1", **{"from": "ghost"})), "from unknown state 'ghost'"),
    ("dangling transition to", dict(transitions=edit_trans("t1", to="ghost")), "to unknown state 'ghost'"),
    ("parent referencing unknown state", dict(states=edit_state("paid", parent="ghost")), "unknown parent 'ghost'"),
    ("parent referencing non-composite state", dict(states=edit_state("paid", parent="draft")), "is not a composite state"),
    ("parent cycle", dict(states=edit_state("active", parent="c_inner") + [{"id": "c_inner", "kind": "composite", "parent": "active", "x": 330, "y": 50, "w": 100, "h": 80}]), "parent cycle"),
    ("nesting depth equal to MAX_STATE_DEPTH passes", nested_states(MAX_STATE_DEPTH), None),
    ("nesting depth > MAX_STATE_DEPTH fails", nested_states(MAX_STATE_DEPTH + 1), f"max {MAX_STATE_DEPTH}"),
    ("invalid state kind", dict(states=edit_state("draft", kind="hexagon")), "unknown kind 'hexagon'"),
    ("invalid color", dict(states=edit_state("draft", color="pink")), "unknown color 'pink'"),
    ("invalid direction", dict(direction="RL"), "Unknown direction 'RL'"),
    ("note with no text", dict(notes=[{"id": "n1", "text": "  ", "states": ["paid"]}]), "has no text"),
    ("note on unknown state", dict(notes=[{"id": "n1", "text": "ok", "states": ["ghost"]}]), "unknown state 'ghost'"),
    ("free note without pos fails", dict(notes=[{"id": "n1", "text": "ok", "states": []}]), "no 'pos'"),
    ("free note with pos passes", dict(notes=[{"id": "n1", "text": "ok", "states": [], "pos": {"x": 10, "y": 10}}]), None),
    # Geometry
    ("sibling state overlap", dict(states=edit_state("shipped", x=460)), "States 'paid' and 'shipped' overlap"),
    ("child sticking outside expanded composite parent", dict(states=edit_state("shipped", x=620)), "extends outside its parent composite 'active'"),
    ("collapsed composite hides inner children", dict(
        states=[
            {"id": "start", "kind": "start", "x": 40, "y": 120, "w": 24, "h": 24},
            {"id": "active", "kind": "composite", "name": "Processing", "color": "2", "collapsed": True, "x": 140, "y": 90, "w": 160, "h": 80},
            {"id": "paid", "kind": "state", "parent": "active", "_hidden": True, "x": 9999, "y": 9999, "w": 100, "h": 50},
            {"id": "end", "kind": "end", "x": 380, "y": 115, "w": 28, "h": 28},
        ],
        transitions=[
            {"id": "t1", "from": "start", "to": "active", "points": [[64, 132], [140, 132]]},
            {"id": "t2", "from": "paid", "to": "end", "_effFrom": "active", "points": [[300, 130], [380, 130]]},
        ],
        notes=[],
    ), None),
    ("curve-over-node hit via points", dict(transitions=edit_trans("t1", points=[[64, 132], [450, 127], [120, 132]])), "Transition 't1' passes through state 'paid'"),
    ("curve-over-node hit via cubic curve", dict(transitions=edit_trans("t1", points=None, curve={"sx": 64, "sy": 132, "c1x": 600, "c1y": 127, "c2x": 600, "c2y": 127, "ex": 120, "ey": 132})), "Transition 't1' passes through state 'paid'"),
    ("label box overlap between transitions", dict(transitions=edit_trans("t4", labelBox={"x": 280, "y": 100, "w": 46, "h": 20})), "Labels of transitions 't2' and 't4' overlap"),
    ("state extends past canvas edge", dict(canvas={"width": 900, "height": 260}), "extends past the diagram edge"),
]

WARNINGS = [
    ("base diagram has no warnings", {}, None),
    ("unreachable state warning", dict(
        states=with_states({"id": "orphan", "kind": "state", "x": 40, "y": 200, "w": 80, "h": 40}),
        transitions=with_trans({"id": "t7", "from": "orphan", "to": "end", "points": [[120, 220], [940, 140]]}),
    ), "State 'orphan' is unreachable"),
    ("no unreachable warning when no top-level start exists", dict(
        states=[s for s in copy.deepcopy(BASE["states"]) if s["id"] != "start"],
        transitions=[t for t in copy.deepcopy(BASE["transitions"]) if t["id"] != "t1"],
    ), None),
    ("dead-end leaf state warning", dict(
        states=with_states({"id": "stuck", "kind": "state", "x": 120, "y": 200, "w": 100, "h": 40}),
        transitions=with_trans({"id": "t7", "from": "draft", "to": "stuck", "points": [[190, 170], [170, 200]]}),
    ), "State 'stuck' has no outgoing transition"),
    ("no dead-end warning when no end state exists", dict(
        states=[s for s in copy.deepcopy(BASE["states"]) if s["id"] != "end"],
        transitions=[t for t in copy.deepcopy(BASE["transitions"]) if t["id"] != "t6"],
    ), None),
    ("unlabeled choice outgoing transition warning", dict(
        states=with_states({"id": "decide", "kind": "choice", "x": 700, "y": 200, "w": 32, "h": 32}),
        transitions=with_trans(
            {"id": "t7", "from": "draft", "to": "decide", "points": [[190, 170], [700, 216]]},
            {"id": "t8", "from": "decide", "to": "done", "points": [[732, 216], [760, 159]]},
        ),
    ), "choice state 'decide' has no guard or label"),
    ("labeled choice outgoing transitions have no warning", dict(
        states=with_states({"id": "decide", "kind": "choice", "x": 700, "y": 200, "w": 32, "h": 32}),
        transitions=with_trans(
            {"id": "t7", "from": "draft", "to": "decide", "points": [[190, 170], [700, 216]]},
            {"id": "t8", "from": "decide", "to": "done", "label": "[ok]", "points": [[732, 216], [760, 159]]},
        ),
    ), None),
    ("custom hex color warning", dict(
        states=edit_state("draft", color="#123456"),
        colorKey={"#123456": "Custom", "2": "In progress", "4": "Completed"},
    ), "contrast is not checked"),
]


def codec_tests(check) -> None:
    import disk_format

    if not hasattr(disk_format, "state_to_disk") or not hasattr(disk_format, "state_from_disk"):
        print("[SKIP] codec tests: state_to_disk/state_from_disk not yet wired in disk_format.py")
        return

    from disk_format import format_json, state_from_disk, state_to_disk

    laid = copy.deepcopy(BASE)
    laid["states"][1]["color"] = "#e0f2fe"
    laid["states"][1]["_lines"] = ["Draft"]
    laid["states"][2]["_children"] = ["active_start", "paid", "shipped"]
    laid["states"][2]["_headerH"] = 30
    laid["states"][4]["_depth"] = 1
    laid["transitions"][1]["curve"] = {"sx": 260, "sy": 130, "c1x": 280, "c1y": 130, "c2x": 300, "c2y": 130, "ex": 320, "ey": 130}
    laid["transitions"][1]["selfLoop"] = False
    laid["transitions"][1]["_agg"] = False
    laid["transitions"][1]["_effFrom"] = "draft"
    laid["transitions"][1]["_effTo"] = "active"
    laid["notes"][0]["_x"] = 450

    disk = state_to_disk(laid)
    expected_keys = [
        "diagramType", "schemaVersion", "title", "direction", "showDetails", "showNotes",
        "colorKey", "states", "transitions", "notes", "layout",
    ]
    check("codec: key order and schemaVersion", list(disk) == expected_keys and disk["schemaVersion"] == 1, list(disk))
    check(
        "codec: derived fields dropped",
        "canvas" not in disk
        and all(k not in s for s in disk["states"] for k in ("x", "y", "w", "h", "_hidden", "_depth", "_lines", "_children", "_headerH"))
        and all(k not in t for t in disk["transitions"] for k in ("curve", "points", "labelBox", "selfLoop", "_agg", "_aggCount", "_effFrom", "_effTo", "_hidden"))
        and "_x" not in disk["notes"][0],
        disk,
    )
    check(
        "codec: layout holds state positions in array order",
        list(disk["layout"]) == [s["id"] for s in BASE["states"]]
        and disk["layout"]["paid"] == {"x": 400, "y": 95},
        disk["layout"],
    )
    check("codec: hex colors normalized to slots", disk["states"][1]["color"] == "1")

    back = state_from_disk(disk)
    check(
        "codec: round trip restores positions and stays byte-stable",
        "layout" not in back
        and (back["states"][4]["x"], back["states"][4]["y"]) == (400, 95)
        and state_to_disk(back) == disk
        and format_json(state_to_disk(back)) == format_json(disk),
    )
    check(
        "codec: different schemaVersion drops layout",
        "x" not in state_from_disk({**disk, "schemaVersion": 2})["states"][0],
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Unit cases for the state diagram audit rules.")
    parser.add_argument("-v", "--verbose", action="store_true", help="Print passing cases")
    args = parser.parse_args()
    failed = 0
    total = 0

    def check(name: str, ok: bool, detail: object = "") -> None:
        nonlocal failed, total
        total += 1
        failed += not ok
        if not ok or args.verbose:
            tail = "" if ok or detail == "" else f" - {detail}"
            print(f"[{'PASS' if ok else 'FAIL'}] {name}{tail}")

    for name, changes, expect in CASES:
        issues, _ = run_audit(**changes)
        ok = not issues if expect is None else any(expect in i for i in issues)
        check(name, ok, f"issues: {issues}")

    for name, changes, expect in WARNINGS:
        issues, report = run_audit(**changes)
        warnings = report["budget_warnings"]
        ok = (not warnings) if expect is None else any(expect in w for w in warnings)
        ok = ok and report["score"] == 100 - 12 * len(issues)
        check(f"warning: {name}", ok, f"warnings: {warnings} issues: {issues}")

    audit_obj = StateAudit(copy.deepcopy(BASE))
    report = audit_obj.verify_collisions()
    ok = (
        {"passed", "score", "grade", "issues", "data_issues", "budget_warnings", "info"} <= set(report)
        and report["passed"]
        and report["score"] >= 90
        and report["score"] == 100
        and report["grade"] == "A+"
        and audit_obj.pass_line(report).startswith("[PASS] Layout clean.")
        and StateAudit.title == "State Diagram"
        and audit_obj.summary_lines(report)[0].startswith("Structure: 8 States | 6 Transitions | 1 Notes")
    )
    check("report shape, pass line and summary", ok, str(report))

    _, err_report = run_audit(transitions=edit_trans("t1", **{"from": "ghost"}))
    check(
        "score is 100 minus 12 per error and fails under 90",
        err_report["score"] == 88 and not err_report["passed"],
        str(err_report["score"]),
    )

    codec_tests(check)
    print(f"{total - failed}/{total} cases passed")
    return 2 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
