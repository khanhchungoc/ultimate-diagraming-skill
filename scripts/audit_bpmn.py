"""Audit for BPMN diagrams (diagramType "bpmn"): flow rules and quality warnings.

Checks the model that scripts/bpmn_io.py builds. It has no positions yet, so there are no geometry checks.
"""

from __future__ import annotations

from typing import Any, Dict, List

from subprocess_flow import LANE_LIMIT, STEP_LIMIT

ERROR_PENALTY = 12
MAX_TASK_WORDS = 7

ACTIVITIES = ("task", "userTask", "serviceTask", "manualTask", "subprocess")


class BpmnAudit:
    title = "BPMN Diagram"

    def __init__(self, data: Dict[str, Any]):
        self.data = data

    def pass_line(self, report: Dict[str, Any]) -> str:
        return "[PASS] Layout clean." + (
            f" (audit score {report['score']}, for the report only; do not try to raise it)"
            if report["score"] < 100
            else ""
        )

    def verify_collisions(self) -> Dict[str, Any]:
        errors: List[str] = []
        budget: List[str] = []
        lanes = self.data.get("lanes") or []
        nodes = self.data.get("nodes") or []
        events = self.data.get("events") or []
        edges = self.data.get("edges") or []
        messages = self.data.get("messages") or []
        nmap = {n["id"]: n for n in nodes}
        host_of = {e["id"]: e["host"] for e in events}
        lane_ids = {lane["id"] for lane in lanes}
        pool_id = (self.data.get("pool") or {}).get("id")
        main_pool = set(nmap) | set(host_of) | ({pool_id} if pool_id else set())
        closed = {p["id"] for p in self.data.get("participants") or []}

        outgoing: Dict[str, List[Dict[str, Any]]] = {}
        dangling = 0
        for e in edges:
            missing = [e[end] for end in ("from", "to") if e[end] not in nmap and e[end] not in host_of]
            dangling += len(missing)
            errors.extend(f"Flow '{e['id']}' references unknown step '{m}'." for m in missing)
            outgoing.setdefault(e["from"], []).append(e)
            if e["to"] in host_of:
                errors.append(f"Attached event '{e['to']}' cannot have an incoming flow ('{e['id']}').")
            elif nmap.get(e["to"], {}).get("type") == "start":
                errors.append(f"Start event '{e['to']}' cannot have an incoming flow ('{e['id']}').")
            if nmap.get(e["from"], {}).get("type") == "end":
                errors.append(f"End event '{e['from']}' cannot have an outgoing flow ('{e['id']}').")

        for m in messages:
            missing = [m[end] for end in ("from", "to") if m[end] not in main_pool and m[end] not in closed]
            dangling += len(missing)
            errors.extend(f"Message '{m['id']}' references unknown element '{x}'." for x in missing)
            a, b = ("" if m[end] in main_pool else m[end] for end in ("from", "to"))
            if not missing and a == b:
                errors.append(f"Message '{m['id']}' stays inside one pool: use a sequence flow.")

        for n in nodes:
            if n["laneId"] not in lane_ids:
                errors.append(f"Step '{n['id']}' references unknown lane '{n['laneId']}'.")

        kinds = {n["type"] for n in nodes}
        for kind in ("start", "end"):
            if kind not in kinds:
                budget.append(f"The process has no {kind} event.")

        if "start" in kinds:
            attached: Dict[str, List[str]] = {}
            for eid, host in host_of.items():
                attached.setdefault(host, []).append(eid)
            queue = [n["id"] for n in nodes if n["type"] == "start"]
            reached = set(queue)
            for cur in queue:  # grows while it is read
                for nxt in [e["to"] for e in outgoing.get(cur, ())] + attached.get(cur, []):
                    if nxt not in reached:
                        reached.add(nxt)
                        queue.append(nxt)
            budget.extend(f"Step '{i}' cannot be reached from a start event." for i in nmap if i not in reached)

        for n in nodes:
            nid, kind, out = n["id"], n["type"], outgoing.get(n["id"], [])
            if not out and kind != "end":
                budget.append(f"Step '{nid}' has no outgoing flow and is not an end event.")
            if kind in ACTIVITIES:
                if not n["label"]:
                    budget.append(f"Task '{nid}' has no label.")
                elif len(n["label"].split()) > MAX_TASK_WORDS:
                    budget.append(f"Task '{nid}' label is over {MAX_TASK_WORDS} words: shorten it.")
            if kind in ("exclusive", "inclusive") and len(out) > 1:
                budget.extend(
                    f"Branch '{e['id']}' from '{nid}' has no label and is not the default."
                    for e in out
                    if not e["label"] and not e.get("default")
                )
            if kind == "eventBased":
                budget.extend(
                    f"Event-based gateway '{nid}' must lead to catch events, not '{e['to']}'."
                    for e in out
                    if nmap.get(e["to"], {}).get("type") != "catch"
                )
        budget.extend(f"Attached event '{i}' has no outgoing flow." for i in host_of if i not in outgoing)

        steps = sum(n["type"] not in ("start", "end") for n in nodes)
        if steps > STEP_LIMIT:
            budget.append(f"{steps} steps is over {STEP_LIMIT}: split the process.")
        if len(lanes) > LANE_LIMIT:
            budget.append(f"{len(lanes)} lanes is over {LANE_LIMIT}: merge lanes or split the process.")

        score = max(0, 100 - ERROR_PENALTY * len(errors))
        grade = "A+" if score >= 98 else "A" if score >= 90 else "B" if score >= 80 else "C" if score >= 60 else "F"
        return {
            "passed": not errors,
            "score": score,
            "grade": grade,
            "issues": errors,
            "data_issues": list(errors),
            "lane_count": len(lanes),
            "node_count": len(nodes),
            "edge_count": len(edges),
            "message_count": len(messages),
            "dangling_count": dangling,
            "info": [],
            "budget_warnings": budget,
        }

    def summary_lines(self, report: Dict[str, Any]) -> List[str]:
        return [
            f"Structure: {report['lane_count']} Lanes | {report['node_count']} Nodes | "
            f"{report['edge_count']} Flows | {report['message_count']} Messages",
            f"Diagram Quality Score: {report['score']}/100  [GRADE: {report['grade']}]",
            "-" * 70,
            f"✓ Reference Integrity:           {report['dangling_count']} dangling references",
        ]
