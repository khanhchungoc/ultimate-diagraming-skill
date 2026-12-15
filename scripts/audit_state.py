"""Audit for state diagrams (diagramType "state"): structure, geometry and quality warnings.

Checks the state diagram JSON (states, transitions, notes, optional layout boxes and transition routes), so it needs
no browser and never computes a layout.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Set, Tuple

from disk_format import color_kind, color_slot, palette_slots, slot_key

MAX_STATE_DEPTH = 3
ERROR_PENALTY = 12
CURVE_STEPS = 20

STATE_KINDS = ("state", "composite", "start", "end", "choice", "fork", "join")
DIRECTIONS = ("LR", "TB")
NOTE_SIDES = ("left", "right")

Box = Dict[str, float]


def _num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _is_box(b: Any) -> bool:
    return isinstance(b, dict) and all(_num(b.get(k)) for k in ("x", "y", "w", "h"))


def _rects_overlap(a: Box, b: Box) -> bool:
    """True when two rectangles overlap (touching edges do not)."""
    return (
        a["x"] < b["x"] + b["w"]
        and b["x"] < a["x"] + a["w"]
        and a["y"] < b["y"] + b["h"]
        and b["y"] < a["y"] + a["h"]
    )


def _contains(outer: Box, inner: Box, tol: float = 0.5) -> bool:
    return (
        inner["x"] >= outer["x"] - tol
        and inner["y"] >= outer["y"] - tol
        and inner["x"] + inner["w"] <= outer["x"] + outer["w"] + tol
        and inner["y"] + inner["h"] <= outer["y"] + outer["h"] + tol
    )


def _segment_hits_rect(p: List[float], q: List[float], box: Box) -> bool:
    """True when segment p-q passes through the interior of `box` (Liang-Barsky clip)."""
    t0, t1 = 0.0, 1.0
    for d, lo, hi, a in (
        (q[0] - p[0], box["x"], box["x"] + box["w"], p[0]),
        (q[1] - p[1], box["y"], box["y"] + box["h"], p[1]),
    ):
        if d == 0:
            if a <= lo or a >= hi:
                return False
            continue
        ta, tb = sorted(((lo - a) / d, (hi - a) / d))
        t0, t1 = max(t0, ta), min(t1, tb)
        if t0 >= t1:
            return False
    return True


def _sample_curve(curve: Dict[str, Any]) -> Optional[List[List[float]]]:
    keys = ("sx", "sy", "c1x", "c1y", "c2x", "c2y", "ex", "ey")
    if not isinstance(curve, dict) or not all(_num(curve.get(k)) for k in keys):
        return None
    sx, sy = float(curve["sx"]), float(curve["sy"])
    c1x, c1y = float(curve["c1x"]), float(curve["c1y"])
    c2x, c2y = float(curve["c2x"]), float(curve["c2y"])
    ex, ey = float(curve["ex"]), float(curve["ey"])
    pts: List[List[float]] = []
    for k in range(CURVE_STEPS + 1):
        t = k / CURVE_STEPS
        s = 1.0 - t
        a, b, c, d = s * s * s, 3.0 * s * s * t, 3.0 * s * t * t, t * t * t
        pts.append([a * sx + b * c1x + c * c2x + d * ex, a * sy + b * c1y + c * c2y + d * ey])
    return pts


class StateAudit:
    title = "State Diagram"

    def __init__(self, data: Dict[str, Any]):
        self.data = data
        self.states: List[Dict[str, Any]] = data.get("states") or []
        self.transitions: List[Dict[str, Any]] = data.get("transitions") or []
        self.notes: List[Dict[str, Any]] = data.get("notes") or []

    def pass_line(self, report: Dict[str, Any]) -> str:
        return "[PASS] Layout clean." + (
            f" (audit score {report['score']}, for the report only; do not try to raise it)"
            if report["score"] < 100
            else ""
        )

    def verify_collisions(self) -> Dict[str, Any]:
        errors: List[str] = []
        budget: List[str] = []
        info: List[str] = []
        ss, ts, ns = self.states, self.transitions, self.notes
        dangling = 0

        # Top-level fields
        direction = self.data.get("direction")
        if direction is not None and direction not in DIRECTIONS:
            errors.append(f"Unknown direction '{direction}' (use LR or TB).")
        for flag in ("showDetails", "showNotes"):
            if flag in self.data and not isinstance(self.data[flag], bool):
                errors.append(f"'{flag}' must be true or false.")
        if "colorKey" in self.data and self.data["colorKey"] is not None and not isinstance(self.data["colorKey"], dict):
            errors.append("'colorKey' must be an object of colour slot -> label.")

        # Unique IDs
        smap: Dict[Any, Dict[str, Any]] = {}
        seen_ids: Set[Any] = set()
        for idx, s in enumerate(ss):
            sid = s.get("id")
            if not isinstance(sid, str) or not sid.strip():
                errors.append(f"State at index {idx} has missing or blank 'id'.")
                continue
            if sid in seen_ids:
                errors.append(f"Duplicate state id '{sid}'.")
            else:
                seen_ids.add(sid)
                smap[sid] = s

        for label, items in (("transition", ts), ("note", ns)):
            seen_sub: Set[Any] = set()
            for idx, item in enumerate(items):
                iid = item.get("id")
                if not isinstance(iid, str) or not iid.strip():
                    errors.append(f"{label.capitalize()} at index {idx} has missing or blank 'id'.")
                    continue
                if iid in seen_sub:
                    errors.append(f"Duplicate {label} id '{iid}'.")
                seen_sub.add(iid)

        # State validation
        for s in ss:
            sid = s.get("id")
            kind = s.get("kind") if s.get("kind") is not None else "state"
            if kind not in STATE_KINDS:
                errors.append(f"State '{sid}' has unknown kind '{kind}' (use {', '.join(STATE_KINDS)}).")
            if s.get("color") is not None and color_kind(s["color"]) == "bad":
                errors.append(
                    f"State '{sid}' has unknown color '{s['color']}' "
                    f"(use a palette slot: {', '.join(palette_slots()[:-1])})."
                )
            if "collapsed" in s and s["collapsed"] is not None and not isinstance(s["collapsed"], bool):
                errors.append(f"State '{sid}': 'collapsed' must be true or false.")
            if "descriptions" in s and s["descriptions"] is not None:
                if not (isinstance(s["descriptions"], list) and all(isinstance(x, str) for x in s["descriptions"])):
                    errors.append(f"State '{sid}': 'descriptions' must be a list of strings.")
            parent = s.get("parent")
            if parent is not None:
                if parent not in smap:
                    dangling += 1
                    errors.append(f"State '{sid}' has unknown parent '{parent}'.")
                else:
                    pkind = smap[parent].get("kind") if smap[parent].get("kind") is not None else "state"
                    if pkind != "composite":
                        errors.append(f"State '{sid}' parent '{parent}' is not a composite state.")

        # Parent cycles and nesting depth
        ancestors: Dict[Any, List[Any]] = {}
        cyclic: Set[Any] = set()
        for sid in smap:
            chain: List[Any] = []
            cur = smap[sid].get("parent")
            while cur in smap and cur not in chain and cur != sid:
                chain.append(cur)
                cur = smap[cur].get("parent")
            if cur == sid or cur in chain:
                cyclic.add(sid)
            else:
                ancestors[sid] = chain

        if cyclic:
            for sid in sorted(cyclic, key=str):
                errors.append(f"State '{sid}' is in a parent cycle: a state cannot contain itself.")

        for sid, chain in ancestors.items():
            if len(chain) > MAX_STATE_DEPTH:
                errors.append(
                    f"State '{sid}' is nested {len(chain)} levels deep (max {MAX_STATE_DEPTH})."
                )

        # Transition validation
        for tr in ts:
            tid = tr.get("id")
            for end in ("from", "to"):
                if tr.get(end) not in smap:
                    dangling += 1
                    errors.append(f"Transition '{tid}' {end} unknown state '{tr.get(end)}'.")

        # Note validation
        for n in ns:
            nid = n.get("id")
            if not str(n.get("text") or "").strip():
                errors.append(f"Note '{nid}' has no text.")
            if n.get("side") is not None and n["side"] not in NOTE_SIDES:
                errors.append(f"Note '{nid}' has unknown side '{n['side']}' (use left or right).")
            linked = n.get("states")
            if linked is not None and not isinstance(linked, list):
                errors.append(f"Note '{nid}': 'states' must be a list of state ids.")
                linked = []
            for sid in linked or []:
                if sid not in smap:
                    dangling += 1
                    errors.append(f"Note '{nid}' is attached to unknown state '{sid}'.")
            if not linked:
                pos = n.get("pos")
                if not (isinstance(pos, dict) and _num(pos.get("x")) and _num(pos.get("y"))):
                    errors.append(
                        f"Note '{nid}' links to no state and has no 'pos': list its states, or give it a position."
                    )

        data_issues = list(errors)

        # Geometry checks (when states have x/y/w/h)
        def is_hidden(s: Dict[str, Any]) -> bool:
            if s.get("_hidden") is True:
                return True
            sid = s.get("id")
            return any(smap.get(anc, {}).get("collapsed") is True for anc in ancestors.get(sid, ()))

        visible_states = [s for s in ss if not is_hidden(s)]
        boxed_states = [s for s in visible_states if _is_box(s)]
        overlaps = overflows = 0

        if boxed_states:
            for s in visible_states:
                if not _is_box(s):
                    errors.append(f"State '{s.get('id')}' is missing layout bounds (x, y, w, h).")

            canvas = self.data.get("canvas") or {}
            width, height = canvas.get("width", math.inf), canvas.get("height", math.inf)
            for s in boxed_states:
                if s["x"] < 0 or s["y"] < 0 or s["x"] + s["w"] > width or s["y"] + s["h"] > height:
                    overflows += 1
                    errors.append(f"State '{s.get('id')}' extends past the diagram edge.")

            # Sibling / unrelated overlaps (excluding parent-child containment)
            for i, a in enumerate(boxed_states):
                aid = a.get("id")
                a_anc = set(ancestors.get(aid, ()))
                for b in boxed_states[i + 1 :]:
                    bid = b.get("id")
                    b_anc = set(ancestors.get(bid, ()))
                    if aid in b_anc or bid in a_anc:
                        continue
                    if _rects_overlap(a, b):
                        overlaps += 1
                        errors.append(f"States '{aid}' and '{bid}' overlap.")

            # Child state sticking outside its expanded composite parent's bounds
            for s in boxed_states:
                pid = s.get("parent")
                if pid in smap:
                    p = smap[pid]
                    if not is_hidden(p) and not p.get("collapsed") and _is_box(p):
                        if not _contains(p, s):
                            errors.append(f"State '{s.get('id')}' extends outside its parent composite '{pid}'.")

            # Transition curve-over-node hits and labelBox overlaps
            visible_transitions = [tr for tr in ts if not tr.get("_hidden")]
            for tr in visible_transitions:
                tid = tr.get("id")
                pts = tr.get("points")
                if pts is not None:
                    if not (
                        isinstance(pts, list)
                        and len(pts) >= 2
                        and all(isinstance(p, (list, tuple)) and len(p) == 2 and _num(p[0]) and _num(p[1]) for p in pts)
                    ):
                        errors.append(f"Transition '{tid}' has a malformed route.")
                        pts = None
                elif tr.get("curve") is not None:
                    pts = _sample_curve(tr["curve"])
                    if pts is None:
                        errors.append(f"Transition '{tid}' has a malformed curve.")

                if pts is not None:
                    ends = {tr.get("from"), tr.get("to"), tr.get("_effFrom"), tr.get("_effTo")} - {None}
                    excluded = set(ends)
                    for eid in ends:
                        excluded.update(ancestors.get(eid, ()))
                    for s in boxed_states:
                        sid = s.get("id")
                        if sid in excluded:
                            continue
                        if any(_segment_hits_rect(p, q, s) for p, q in zip(pts, pts[1:])):
                            errors.append(f"Transition '{tid}' passes through state '{sid}'.")

                lb = tr.get("labelBox")
                if lb is not None and not _is_box(lb):
                    errors.append(f"Transition '{tid}' has a malformed labelBox.")

            labelled = [tr for tr in visible_transitions if _is_box(tr.get("labelBox"))]
            for i, a in enumerate(labelled):
                for b in labelled[i + 1 :]:
                    if _rects_overlap(a["labelBox"], b["labelBox"]):
                        overlaps += 1
                        errors.append(
                            f"Labels of transitions '{a.get('id')}' and '{b.get('id')}' overlap."
                        )

        # Budget / quality warnings (non-fatal)
        adj: Dict[Any, List[Any]] = {}
        out_count: Dict[Any, int] = {}
        for tr in ts:
            u, v = tr.get("from"), tr.get("to")
            if u in smap and v in smap:
                adj.setdefault(u, []).append(v)
                out_count[u] = out_count.get(u, 0) + 1

        children_map: Dict[Any, List[Any]] = {}
        for sid, s in smap.items():
            p = s.get("parent")
            if p in smap:
                children_map.setdefault(p, []).append(sid)

        # Unreachable states (when at least one top-level start exists)
        top_starts = [
            sid
            for sid, s in smap.items()
            if (s.get("kind") or "state") == "start" and s.get("parent") not in smap
        ]
        if top_starts:
            reached: Set[Any] = set()
            queue: List[Any] = list(top_starts)
            while queue:
                cur = queue.pop(0)
                if cur in reached:
                    continue
                reached.add(cur)
                for anc in ancestors.get(cur, ()):
                    reached.add(anc)
                for nxt in adj.get(cur, ()):
                    if nxt not in reached:
                        queue.append(nxt)
                if (smap[cur].get("kind") or "state") == "composite":
                    for ch in children_map.get(cur, ()):
                        if (smap[ch].get("kind") or "state") == "start" and ch not in reached:
                            queue.append(ch)
            for s in ss:
                sid = s.get("id")
                if sid in smap and sid not in reached:
                    budget.append(f"State '{sid}' is unreachable from any start state.")

        # Unintended dead-end states (non-end leaf states with zero outgoing transitions when an end exists)
        has_end = any((s.get("kind") or "state") == "end" for s in ss)
        if has_end:
            for s in ss:
                sid = s.get("id")
                if sid not in smap:
                    continue
                kind = s.get("kind") if s.get("kind") is not None else "state"
                if kind in ("end", "composite") or children_map.get(sid):
                    continue
                if out_count.get(sid, 0) == 0:
                    budget.append(f"State '{sid}' has no outgoing transition (unintended dead end).")

        # Unlabeled outgoing transitions from a choice state
        for tr in ts:
            u = tr.get("from")
            if u in smap and (smap[u].get("kind") or "state") == "choice":
                if not str(tr.get("label") or "").strip():
                    budget.append(
                        f"Transition '{tr.get('id')}' from choice state '{u}' has no guard or label."
                    )

        # Color warnings
        coloured = [s for s in ss if s.get("color") is not None and color_kind(s.get("color")) != "bad"]
        if coloured:
            key = slot_key(self.data.get("colorKey")) if isinstance(self.data.get("colorKey"), dict) else {}
            for c in dict.fromkeys(color_slot(s["color"]) for s in coloured):
                if color_kind(c) == "custom":
                    budget.append(
                        f"Colour {c} is not a palette slot, so its contrast is not checked: "
                        f"use a slot ({', '.join(palette_slots()[:-1])})."
                    )
                if not str(key.get(c) or "").strip():
                    budget.append(
                        f"States use {c} but 'colorKey' does not say what it means: "
                        f"add \"colorKey\": {{\"{c}\": \"Phase\"}}."
                    )

        score = max(0, 100 - ERROR_PENALTY * len(errors))
        grade = "A+" if score >= 98 else "A" if score >= 90 else "B" if score >= 80 else "C" if score >= 60 else "F"
        return {
            "passed": score >= 90 and not errors,
            "score": score,
            "grade": grade,
            "issues": errors,
            "data_issues": data_issues,
            "state_count": len(ss),
            "transition_count": len(ts),
            "note_count": len(ns),
            "overlaps_count": overlaps,
            "overflows_count": overflows,
            "dangling_count": dangling,
            "info": info,
            "budget_warnings": budget,
        }

    def summary_lines(self, report: Dict[str, Any]) -> List[str]:
        lines = [
            f"Structure: {report['state_count']} States | {report['transition_count']} Transitions | "
            f"{report['note_count']} Notes",
            f"Diagram Quality Score: {report['score']}/100  [GRADE: {report['grade']}]",
            "-" * 70,
            f"✓ Spacing and Label Fit:         {report['overlaps_count']} problems",
            f"✓ Diagram Bounds:                {report['overflows_count']} problems",
            f"✓ Reference Integrity:           {report['dangling_count']} dangling references",
        ]
        lines.extend(f"[INFO] {line}" for line in report.get("info", []))
        return lines
