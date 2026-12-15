#!/usr/bin/env python3
"""Unit tests for flowchart specs data contract, legacy note migration, audit validation, and --extract output.

Usage: python3 dev/tests/unit/test_flowchart_specs.py [-v|--verbose]
Exit codes: 0 all passed, 2 a case failed.
"""

from __future__ import annotations

import argparse
import copy
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))

import disk_format as df  # noqa: E402
import layout_engine as le  # noqa: E402


def _base_flowchart():
    return {
        "diagramType": "flowchart",
        "title": "Approval Flow",
        "direction": "LR",
        "lanes": [{"id": "l1", "name": "Ops", "icon": "user"}],
        "nodes": [
            {"id": "step_a", "laneId": "l1", "type": "start", "label": "Submit", "x": 56, "y": 48},
            {"id": "step_b", "laneId": "l1", "type": "decision", "label": "Approve?", "x": 276, "y": 48},
            {"id": "step_c", "laneId": "l1", "type": "end", "label": "Done", "x": 496, "y": 48},
        ],
        "edges": [
            {"id": "e1", "from": "step_a", "to": "step_b", "label": ""},
            {"id": "e2", "from": "step_b", "to": "step_c", "label": "Yes"},
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Unit tests for flowchart specs & legacy note migration.")
    parser.add_argument("-v", "--verbose", action="store_true", help="Print passing cases")
    args = parser.parse_args()

    total = 0
    failed = 0

    def check(name: str, cond: bool, detail: str = "") -> None:
        nonlocal total, failed
        total += 1
        failed += not cond
        if not cond or args.verbose:
            print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f" - {detail}" if detail and not cond else ""))

    # 1. Schema key order constants
    check(
        "FLOWCHART_KEYS replaces showNotes/notes with specs",
        df.FLOWCHART_KEYS == (
            "diagramType", "schemaVersion", "title", "direction", "swimlanes", "view",
            "lanes", "nodes", "edges", "specs", "children", "layout",
        ),
        str(df.FLOWCHART_KEYS),
    )
    check(
        "CHILD_KEYS replaces notes with specs",
        df.CHILD_KEYS == ("name", "laneOrder", "laneHeights", "nodes", "edges", "specs"),
        str(df.CHILD_KEYS),
    )

    # 2. specs round-trip: to_disk -> from_disk -> to_disk byte-identical, canonical key order, empty omission
    model = _base_flowchart()
    model["specs"] = {
        "zebra": "Trailing extra",
        "step_c": "  Final step rule  ",
        "empty_ws": "   \n\t  ",
        "_overview": "\n  Flow SLA: 2 business days.\n",
        "alpha": "Alpha extra",
        "step_a": "### Intake\n\n- Required ID",
    }
    disk1 = df.to_disk("flowchart", model)
    mem = df.from_disk("flowchart", disk1)
    disk2 = df.to_disk("flowchart", mem)
    bytes1 = df.format_json(disk1)
    bytes2 = df.format_json(disk2)
    check("specs round-trip is byte-identical", bytes1 == bytes2, f"{bytes1}\nvs\n{bytes2}")
    check(
        "specs key order is _overview, nodes order, then sorted remaining",
        list(disk1["specs"].keys()) == ["_overview", "step_a", "step_c", "alpha", "zebra"],
        str(list(disk1["specs"].keys())),
    )
    check(
        "specs trims values and omits whitespace-only entries",
        disk1["specs"]["_overview"] == "Flow SLA: 2 business days."
        and disk1["specs"]["step_c"] == "Final step rule"
        and "empty_ws" not in disk1["specs"],
        str(disk1["specs"]),
    )
    check(
        "FLOWCHART_KEYS ordering puts specs after edges and before layout",
        list(disk1.keys()) == ["diagramType", "title", "direction", "lanes", "nodes", "edges", "specs", "layout"],
        str(list(disk1.keys())),
    )

    empty_specs_model = _base_flowchart()
    empty_specs_model["specs"] = {"step_a": "   ", "_overview": ""}
    empty_disk = df.to_disk("flowchart", empty_specs_model)
    check("empty/whitespace-only specs omits specs key from disk output", "specs" not in empty_disk, str(empty_disk))

    # Generated IDs in specs keys get renamed
    gen_model = _base_flowchart()
    gen_model["nodes"][0]["id"] = "n_1700000000001"
    gen_model["edges"][0]["from"] = "n_1700000000001"
    gen_model["specs"] = {"n_1700000000001": "Renamed step rule"}
    gen_disk = df.to_disk("flowchart", gen_model)
    check(
        "generated node id in specs is renamed with node",
        "n_submit" in gen_disk["specs"] and "n_1700000000001" not in gen_disk["specs"],
        str(gen_disk["specs"]),
    )

    # 3. Legacy note migration on from_disk and to_disk
    legacy = _base_flowchart()
    legacy["showNotes"] = True
    legacy["notes"] = [
        {"id": "n_empty", "text": "  <BR />  ", "nodes": ["step_a"]},
        {"id": "n_free1", "text": "  Process SLA: 24h<br>Escalate after 48h  ", "nodes": []},
        {"id": "n_free2", "text": "Owner: Ops Team", "nodes": [], "pos": {"x": 100, "y": 180}},
        {"id": "n_single", "text": "Line 1<br/>Line 2<br />Line 3", "nodes": ["step_a"]},
        {"id": "n_multi", "text": "Shared policy", "nodes": ["step_b", "step_c", "step_a"]},
        {"id": "n_single_2", "text": "Second rule on A", "nodes": ["step_a"]},
    ]
    legacy["children"] = {
        "sub_flow": {
            "name": "Sub Flow",
            "laneOrder": ["l1"],
            "nodes": [
                {"id": "c_start", "laneId": "l1", "type": "start", "label": "Go", "x": 56, "y": 48},
                {"id": "c_task", "laneId": "l1", "type": "task", "label": "Work 1", "x": 276, "y": 48},
                {"id": "c_task2", "laneId": "l1", "type": "task", "label": "Work 2", "x": 496, "y": 48},
                {"id": "c_task3", "laneId": "l1", "type": "task", "label": "Work 3", "x": 716, "y": 48},
                {"id": "c_end", "laneId": "l1", "type": "end", "label": "End", "x": 936, "y": 48},
            ],
            "edges": [
                {"id": "ce1", "from": "c_start", "to": "c_task", "label": ""},
                {"id": "ce2", "from": "c_task", "to": "c_task2", "label": ""},
                {"id": "ce3", "from": "c_task2", "to": "c_task3", "label": ""},
                {"id": "ce4", "from": "c_task3", "to": "c_end", "label": ""},
            ],
            "notes": [
                {"id": "cn1", "text": "Child overview<BR>rule", "nodes": []},
                {"id": "cn2", "text": "Check docs", "nodes": ["c_task", "c_end"]},
            ],
        }
    }
    # Put subprocess node in parent so child_order finds it naturally
    legacy["nodes"].append({"id": "sub_flow", "laneId": "l1", "type": "subprocess", "label": "Sub Flow", "x": 716, "y": 48})

    for label, migrated in (("from_disk", df.from_disk("flowchart", legacy)), ("to_disk", df.to_disk("flowchart", legacy))):
        check(f"{label}: drops root notes and showNotes", "notes" not in migrated and "showNotes" not in migrated, str(migrated.keys()))
        check(
            f"{label}: unlinked free notes migrate to _overview joined by double newline",
            migrated["specs"]["_overview"] == "Process SLA: 24h\nEscalate after 48h\n\nOwner: Ops Team",
            repr(migrated["specs"].get("_overview")),
        )
        check(
            f"{label}: single-linked notes convert <br> variants and append with double newline",
            migrated["specs"]["step_a"] == "Line 1\nLine 2\nLine 3\n\nSecond rule on A",
            repr(migrated["specs"].get("step_a")),
        )
        check(
            f"{label}: multi-linked note goes to nodes[0] with cross-reference",
            migrated["specs"]["step_b"] == "Shared policy\n_Applies also to: step_c, step_a_",
            repr(migrated["specs"].get("step_b")),
        )
        child = migrated["children"]["sub_flow"]
        check(
            f"{label}: child notes migrate to child specs and drop child notes",
            "notes" not in child
            and child["specs"]["_overview"] == "Child overview\nrule"
            and child["specs"]["c_task"] == "Check docs\n_Applies also to: c_end_",
            str(child),
        )

    # Other diagram types keep notes/showNotes untouched
    seq = {
        "diagramType": "sequence",
        "showNotes": True,
        "participants": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}],
        "messages": [{"id": "m1", "from": "a", "to": "b", "label": "Ping"}],
        "notes": [{"id": "n1", "text": "Keep me", "over": "a"}],
    }
    seq_disk = df.to_disk("sequence", seq)
    check("sequence diagram keeps notes untouched", "notes" in seq_disk and "specs" not in seq_disk, str(seq_disk))

    # 4. FlowchartAudit._spec_warnings validation
    matrix_md = (
        "### Approval Matrix\n\n"
        "| Tier | Amount | Approver |\n"
        "| --- | --- | --- |\n"
        "| Standard | <= $5,000 | Team Lead |\n"
        "| Executive | > $5,000 | VP Finance & Risk Committee |\n\n"
        + ("Additional detailed compliance policy notes. " * 6)
    )
    valid_audit_data = _base_flowchart()
    valid_audit_data["specs"] = {"_overview": "Global SLA: 48 hours.", "step_b": matrix_md}
    valid_report = le.FlowchartAudit(valid_audit_data).verify_collisions()
    check(
        "FlowchartAudit passes with zero warnings for _overview and >140-char decision matrix",
        valid_report["passed"] and not valid_report["budget_warnings"],
        str(valid_report["budget_warnings"]),
    )

    bad_audit_data = _base_flowchart()
    bad_audit_data["specs"] = {"_overview": "OK", "ghost_step": "Unknown", "step_a": 42}
    bad_audit_data["children"] = {
        "sub_x": {
            "name": "Sub X",
            "nodes": [{"id": "c1", "laneId": "l1", "type": "task", "label": "C1"}],
            "edges": [],
            "specs": {"bad_child_step": "Oops", "c1": ["not a string"]},
        }
    }
    bad_warns = le.FlowchartAudit(bad_audit_data)._spec_warnings()
    check(
        "FlowchartAudit._spec_warnings catches unknown step ids and non-string values in root and children",
        any("ghost_step" in w for w in bad_warns)
        and any("step_a" in w and "string" in w for w in bad_warns)
        and any("Sub X: " in w and "bad_child_step" in w for w in bad_warns)
        and any("Sub X: " in w and "c1" in w and "string" in w for w in bad_warns),
        str(bad_warns),
    )

    # 5. --extract %% @spec output
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        spec_model = _base_flowchart()
        spec_model["specs"] = {
            "_overview": "Process SLA: 2 days.\n\nEscalates on day 3.",
            "step_b": "### Decision Matrix\n| Amount | Owner |\n| --- | --- |\n| <= $5k | Lead |",
        }
        disk_path = tmp / "spec-flow.json"
        disk_path.write_text(df.format_json(df.to_disk("flowchart", spec_model)), encoding="utf-8")

        ext_proc = subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "layout_engine.py"), "--extract", str(disk_path)],
            capture_output=True, text=True, encoding="utf-8",
        )
        mmd_out = ext_proc.stdout
        expected_block = (
            "%% @spec _overview\n"
            "%% Process SLA: 2 days.\n"
            "%%\n"
            "%% Escalates on day 3.\n\n"
            "%% @spec step_b\n"
            "%% ### Decision Matrix\n"
            "%% | Amount | Owner |\n"
            "%% | --- | --- |\n"
            "%% | <= $5k | Lead |"
        )
        check(
            "--extract emits %% @spec blocks with %% blank lines and single blank line separator",
            ext_proc.returncode == 0 and expected_block in mmd_out and mmd_out.rstrip().endswith(expected_block),
            mmd_out + ext_proc.stderr,
        )

        # Also check --verify, --extract --sub, and --extract --flat on legacy JSON
        legacy_path = tmp / "legacy-flow.json"
        legacy_path.write_text(json.dumps(legacy), encoding="utf-8")
        ver_proc = subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "layout_engine.py"), "--verify", str(legacy_path)],
            capture_output=True, text=True, encoding="utf-8",
        )
        check(
            "--verify on legacy flowchart JSON migrates notes to specs with no warnings",
            ver_proc.returncode == 0 and "[WARN]" not in ver_proc.stdout and "[PASS]" in ver_proc.stdout,
            ver_proc.stdout + ver_proc.stderr,
        )
        sub_ext = subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "layout_engine.py"), "--extract", str(legacy_path), "--sub", "sub_flow"],
            capture_output=True, text=True, encoding="utf-8",
        )
        check(
            "--extract --sub emits only that subprocess child's specs",
            sub_ext.returncode == 0 and "%% @spec _overview\n%% Child overview\n%% rule" in sub_ext.stdout
            and "%% @spec c_task\n%% Check docs" in sub_ext.stdout
            and "Process SLA" not in sub_ext.stdout,
            sub_ext.stdout + sub_ext.stderr,
        )
        flat_ext = subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "layout_engine.py"), "--extract", str(legacy_path), "--flat"],
            capture_output=True, text=True, encoding="utf-8",
        )
        check(
            "--extract --flat keeps root _overview and surviving child step specs",
            flat_ext.returncode == 0 and "%% @spec _overview\n%% Process SLA" in flat_ext.stdout
            and "%% @spec c_task\n%% Check docs" in flat_ext.stdout,
            flat_ext.stdout + flat_ext.stderr,
        )

    multi_model = {
        "diagramType": "flowchart",
        "lanes": [{"id": "l1", "name": "Ops", "color": 1}],
        "nodes": [
            {"id": "n_1700000000001", "type": "task", "label": "Alpha Step", "laneId": "l1"},
            {"id": "n_1700000000002", "type": "task", "label": "Beta Step", "laneId": "l1"},
        ],
        "edges": [{"id": "e1", "from": "n_1700000000001", "to": "n_1700000000002"}],
        "specs": {
            "spec_unlinked": {"nodes": [], "body": "  Shared note  "},
            "spec_1": {"nodes": ["n_1700000000001", "n_1700000000002", "n_1700000000001"], "body": "  Applies to both  "},
            "_overview": "  Flow intro  ",
        },
    }
    multi_disk = df.flowchart_to_disk(multi_model)
    mspecs = multi_disk.get("specs") or {}
    check(
        "flowchart_to_disk preserves multi-node and unlinked spec objects, renames node IDs, and orders keys",
        list(mspecs.keys()) == ["_overview", "spec_1", "spec_unlinked"]
        and mspecs["_overview"] == "Flow intro"
        and mspecs["spec_1"] == {"nodes": ["n_alpha_step", "n_beta_step"], "body": "Applies to both"}
        and mspecs["spec_unlinked"] == {"nodes": [], "body": "Shared note"},
        repr(mspecs),
    )

    print(f"{total - failed}/{total} cases passed")
    return 2 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
