"""Audit for BPMN diagrams (diagramType "bpmn"): flow rules and quality warnings.

Checks the model that scripts/bpmn_io.py builds and, once the engine has laid it out, the drawing in data["geo"].
"""

from __future__ import annotations

from typing import Any, Dict, List, Tuple

from subprocess_flow import LANE_LIMIT, STEP_LIMIT

ERROR_PENALTY = 12
MAX_TASK_WORDS = 7

ACTIVITIES = (
    "task", "userTask", "serviceTask", "manualTask",
    "sendTask", "receiveTask", "scriptTask", "businessRuleTask",
    "subprocess", "transaction", "adHocSubprocess", "callActivity",
)


def _overlap(a: Dict[str, float], b: Dict[str, float], slack: float = 1) -> bool:
    return (a["x"] + slack < b["x"] + b["w"] and b["x"] + slack < a["x"] + a["w"]
            and a["y"] + slack < b["y"] + b["h"] and b["y"] + slack < a["y"] + a["h"])


def _through(points: List[List[float]], box: Dict[str, float]) -> bool:
    """True when a leg of the polyline runs through the inside of the box (1px of its border is free)."""
    for (ax, ay), (bx, by) in zip(points, points[1:]):
        leg = {"x": min(ax, bx), "y": min(ay, by), "w": abs(ax - bx), "h": abs(ay - by)}
        if (leg["x"] < box["x"] + box["w"] - 1 and leg["x"] + leg["w"] > box["x"] + 1
                and leg["y"] < box["y"] + box["h"] - 1 and leg["y"] + leg["h"] > box["y"] + 1):
            return True
    return False


def _inside_box(inner: Dict[str, float], outer: Dict[str, float]) -> bool:
    return (outer["x"] - 1 <= inner["x"] and inner["x"] + inner["w"] <= outer["x"] + outer["w"] + 1
            and outer["y"] - 1 <= inner["y"] and inner["y"] + inner["h"] <= outer["y"] + outer["h"] + 1)


def _check_scope_geometry(
    scope_data: Dict[str, Any],
    scope_geo: Dict[str, Any],
    parent_box: Optional[Dict[str, float]],
    errors: List[str],
    warnings: List[str],
) -> None:
    host_of = {e["id"]: e["host"] for e in scope_data.get("events") or []}
    shapes = {**(scope_geo.get("nodes") or {}), **(scope_geo.get("events") or {}), **(scope_geo.get("dataItems") or {})}
    keys = list(shapes)
    for i, a in enumerate(keys):
        for b in keys[i + 1:]:
            if host_of.get(a) != b and host_of.get(b) != a and _overlap(shapes[a], shapes[b]):
                errors.append(f"'{a}' and '{b}' overlap.")
    if parent_box:
        for k, box in shapes.items():
            if not _inside_box(box, parent_box):
                errors.append(f"Step '{k}' lies outside its subprocess.")
    else:
        for node in scope_data.get("nodes") or []:
            box, lane = scope_geo["nodes"].get(node["id"]), scope_geo["lanes"].get(node["laneId"])
            if box and lane and not _inside_box(box, lane):
                errors.append(f"Step '{node['id']}' lies outside its lane.")
    pills: List[Tuple[str, Dict[str, float]]] = []
    list_keys = ("edges",) if parent_box else ("edges", "messages")
    participants = {} if parent_box else (scope_geo.get("participants") or {})
    for list_key in list_keys:
        for item in scope_data.get(list_key) or []:
            line = (scope_geo.get(list_key) or {}).get(item["id"])
            if not line:
                continue
            ends = (item["from"], item["to"])
            errors.extend(f"Arrow '{item['id']}' crosses '{k}'."
                          for k, box in {**shapes, **participants}.items()
                          if k not in ends and _through(line["points"], box))
            if line["label"]:
                pills.append((f"label of '{item['id']}'", {"x": line["midX"] - line["lw"] / 2, "y": line["midY"] - line["lh"] / 2,
                                                          "w": line["lw"], "h": line["lh"]}))
    pills.extend((f"label of '{k}'", box) for k, box in (scope_geo.get("labels") or {}).items())
    for i, (name, box) in enumerate(pills):
        hit = next((f"'{k}'" for k, shape in shapes.items() if _overlap(box, shape, 2)), None) \
            or next((other for other, b in pills[i + 1:] if _overlap(box, b, 2)), None)
        if hit:
            warnings.append(f"Label overlap: {name} and {hit}.")
    inners = scope_geo.get("inners") or {}
    for node in scope_data.get("nodes") or []:
        if node.get("expanded") and node.get("inner") and node["id"] in inners:
            _check_scope_geometry(node["inner"], inners[node["id"]], scope_geo["nodes"].get(node["id"]), errors, warnings)


def check_geometry(data: Dict[str, Any]) -> Tuple[List[str], List[str]]:
    """(errors, label warnings) of the drawing: arrows through shapes, shapes on each other or outside their lane."""
    geo = data.get("geo")
    errors: List[str] = []
    warnings: List[str] = []
    if not geo:
        return errors, warnings
    extra = [p for p in (data.get("extraPools") or []) if isinstance(p, dict)]
    if extra:
        pools = [data, *extra]
        merged = {
            **data,
            "nodes": [n for p in pools for n in (p.get("nodes") or [])],
            "events": [v for p in pools for v in (p.get("events") or [])],
            "edges": [e for p in pools for e in (p.get("edges") or [])],
            "dataItems": [d for p in pools for d in (p.get("dataItems") or [])],
            "dataLinks": [dl for p in pools for dl in (p.get("dataLinks") or [])],
        }
        _check_scope_geometry(merged, geo, None, errors, warnings)
        pool_geos = [p for p in (geo.get("pools") or []) if isinstance(p, dict) and p.get("box")]
        for i, a in enumerate(pool_geos):
            for b in pool_geos[i + 1:]:
                if _overlap(a["box"], b["box"]):
                    errors.append(f"Pools '{a.get('id')}' and '{b.get('id')}' overlap.")
    else:
        _check_scope_geometry(data, geo, None, errors, warnings)
    return errors, warnings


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

    def _audit_scope(
        self,
        scope: Dict[str, Any],
        errors: List[str],
        budget: List[str],
        lane_ids: Optional[set] = None,
        skip_connectivity: bool = False,
    ) -> int:
        nodes = scope.get("nodes") or []
        events = scope.get("events") or []
        edges = scope.get("edges") or []
        data_items = scope.get("dataItems") or []
        data_links = scope.get("dataLinks") or []
        nmap = {n["id"]: n for n in nodes}
        host_of = {e["id"]: e["host"] for e in events}
        data_ids = {d["id"] for d in data_items}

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

        valid_data_ends = set(nmap) | set(host_of) | data_ids
        for dl in data_links:
            missing = [dl[end] for end in ("from", "to") if dl[end] not in valid_data_ends]
            dangling += len(missing)
            errors.extend(f"Data association '{dl['id']}' references unknown element '{x}'." for x in missing)

        if lane_ids is not None:
            for n in nodes:
                if n["laneId"] not in lane_ids:
                    errors.append(f"Step '{n['id']}' references unknown lane '{n['laneId']}'.")

        kinds = {n["type"] for n in nodes}
        if not skip_connectivity:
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
                budget.extend(
                    f"Step '{i}' cannot be reached from a start event."
                    for i, n in nmap.items() if i not in reached and not n.get("eventSubprocess")
                )

        for n in nodes:
            nid, kind, out = n["id"], n["type"], outgoing.get(n["id"], [])
            if not skip_connectivity and not out and kind != "end" and not n.get("eventSubprocess"):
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
            if kind in ("eventBased", "parallelEventBased"):
                budget.extend(
                    f"Event-based gateway '{nid}' must lead to catch events, not '{e['to']}'."
                    for e in out
                    if nmap.get(e["to"], {}).get("type") != "catch"
                )
            if n.get("expanded") and n.get("inner"):
                dangling += self._audit_scope(
                    n["inner"], errors, budget,
                    skip_connectivity=(kind == "adHocSubprocess"),
                )
        budget.extend(f"Attached event '{i}' has no outgoing flow." for i in host_of if i not in outgoing)
        return dangling

    def verify_collisions(self) -> Dict[str, Any]:
        errors: List[str] = []
        budget: List[str] = []
        pools = [self.data, *(p for p in (self.data.get("extraPools") or []) if isinstance(p, dict))]
        messages = self.data.get("messages") or []
        pool_of: Dict[str, str] = {}
        all_lanes: List[Dict[str, Any]] = []
        all_nodes: List[Dict[str, Any]] = []
        all_edges: List[Dict[str, Any]] = []
        dangling = 0

        for idx, pool in enumerate(pools):
            tag = f"open:{idx}"
            lanes = pool.get("lanes") or []
            nodes = pool.get("nodes") or []
            events = pool.get("events") or []
            edges = pool.get("edges") or []
            all_lanes.extend(lanes)
            all_nodes.extend(nodes)
            all_edges.extend(edges)
            lane_ids = {lane["id"] for lane in lanes}
            pool_id = (pool.get("pool") or {}).get("id")
            if pool_id:
                pool_of[pool_id] = tag
            for n in nodes:
                pool_of[n["id"]] = tag
            for ev in events:
                pool_of[ev["id"]] = tag
            dangling += self._audit_scope(pool, errors, budget, lane_ids=lane_ids)

        for p in self.data.get("participants") or []:
            pool_of[p["id"]] = f"closed:{p['id']}"

        for m in messages:
            missing = [m[end] for end in ("from", "to") if m[end] not in pool_of]
            dangling += len(missing)
            errors.extend(f"Message '{m['id']}' references unknown element '{x}'." for x in missing)
            if not missing and pool_of[m["from"]] == pool_of[m["to"]]:
                errors.append(f"Message '{m['id']}' stays inside one pool: use a sequence flow.")

        steps = sum(n["type"] not in ("start", "end") for n in all_nodes)
        if steps > STEP_LIMIT:
            budget.append(f"{steps} steps is over {STEP_LIMIT}: split the process.")
        if len(all_lanes) > LANE_LIMIT:
            budget.append(f"{len(all_lanes)} lanes is over {LANE_LIMIT}: merge lanes or split the process.")

        data_issues = list(errors)
        drawn, overlaps = check_geometry(self.data)
        errors += drawn
        budget += overlaps

        score = max(0, 100 - ERROR_PENALTY * len(errors))
        grade = "A+" if score >= 98 else "A" if score >= 90 else "B" if score >= 80 else "C" if score >= 60 else "F"
        return {
            "passed": not errors,
            "score": score,
            "grade": grade,
            "issues": errors,
            "data_issues": data_issues,
            "lane_count": len(all_lanes),
            "node_count": len(all_nodes),
            "edge_count": len(all_edges),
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
