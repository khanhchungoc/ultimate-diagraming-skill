      // --- LAYOUT ENGINE ---
      // JavaScript port of scripts/layout_engine.py (ranking, ordering, compact-step search, scoring).
      // Keep both copies in sync: scripts/check_tidy_parity.py compares their output node by node.
      // The engine always works in flow terms: x runs along the flow (rank by rank) and y runs across the lanes.
      // In a left-to-right diagram that is the screen's x and y. In a top-to-bottom one ("direction": "TB") the
      // renderer draws x downwards and y rightwards, so the same engine lays out a vertical diagram; only the
      // sizes differ, because nodes are wide and short: along the flow a node takes its screen height, across
      // the lane its screen width. NODE_W/NODE_H/DEC_H are a node's extent along/across the flow.
      const LE_PROFILES = {
        LR: {
          COL_WIDTH: 200, TIGHT_STEP: 174, START_X: 56, ROW_HEIGHT: 166,
          NODE_W: 144, MIN_GAP: 32, LABEL_MAX_W: 140, LABEL_STUB: 16, NODE_H: 96, DEC_H: 104, LANE_MIN: 226, TOP_PAD: 36, BOTTOM_PAD: 36, NEAR_MIN: 24, LOOP_ROOM: 72, LOOP_STEP: 16,
          LABEL_ACROSS: false
        },
        TB: {
          COL_WIDTH: 176, TIGHT_STEP: 144, START_X: 56, ROW_HEIGHT: 216,
          NODE_W: 104, MIN_GAP: 32, LABEL_MAX_W: 140, LABEL_STUB: 16, NODE_H: 144, DEC_H: 144, LANE_MIN: 240, TOP_PAD: 32, BOTTOM_PAD: 32, NEAR_MIN: 24, LOOP_ROOM: 72, LOOP_STEP: 16,
          LABEL_ACROSS: true   // an arrow label sits across a vertical arrow, so it needs its height, not its width, of room
        }
      };
      const LE = Object.assign({}, LE_PROFILES.LR);
      const FONT_M = flowLabelMetrics();   // average character widths (TOKENS is defined by the page or by scripts/run_engine.mjs)

      // Which side of its lane a same-lane loop-back runs on (a loop-back: an arrow between two nodes of one lane
      // that runs back against the flow). Normally the far side: below the nodes, right of them top-to-bottom.
      // It runs on the near side instead when its source or target already sends an arrow into a farther lane and
      // neither sends one into a nearer lane: that arrow (e.g. a decision's "Yes" down into the next lane) takes
      // the node's far vertex, and a loop leaving there would run along it. The layout (room reserved per side),
      // the renderer's lane sizing and its router all use this one rule, so the room is where the loop is drawn.
      // Returns side(edge) -> 'far' | 'near'.
      function loopSides(nodes, edges, lanes) {
        const li = {}, laneOf = {}, far = {}, near = {};
        lanes.forEach((l, i) => { li[l.id] = i; });
        nodes.forEach(n => { laneOf[n.id] = li[n.laneId]; });
        edges.forEach(e => {
          const a = laneOf[e.from], b = laneOf[e.to];
          if (a === undefined || b === undefined) return;
          if (b > a) far[e.from] = true;
          if (b < a) near[e.from] = true;
        });
        return (e) => ((far[e.from] || far[e.to]) && !(near[e.from] || near[e.to]) ? 'near' : 'far');
      }

      // Room a lane keeps clear on each side for its loop-backs ({ far, near }, 0 where it has none). Loops on one
      // side nest one channel further out per overlapping loop. Shared by the engine and the renderer's lane sizing;
      // xOf gives a node's position along the flow.
      function laneLoopRooms(nodes, edges, lanes, laneId, xOf) {
        const lane = {};
        nodes.forEach(n => { if (n.laneId === laneId) lane[n.id] = true; });
        const side = loopSides(nodes, edges, lanes);
        const spans = { far: [], near: [] };
        edges.forEach(e => {
          if (!lane[e.from] || !lane[e.to] || e.from === e.to) return;
          const a = xOf(e.from), b = xOf(e.to);
          if (b < a - 1) spans[side(e)].push([b, a]);
        });
        const room = (list) => {
          const depth = list.reduce((d, [p0]) => Math.max(d, list.filter(([p, q]) => p <= p0 && p0 <= q).length), 0);
          return depth ? LE.LOOP_ROOM + (depth - 1) * LE.LOOP_STEP : 0;
        };
        return { far: room(spans.far), near: room(spans.near) };
      }
      // Room a labelled arrow needs: its width (capped, then wrapped) and the gap it asks for along the flow
      function labelWidth(t) {
        const words = labelWords(t);
        const longest = Math.max(...words.map(w => w.length));
        const singleW = t.length * FONT_M.detail + 16;
        // Edge labels render at 14px (widths: flowLabelMetrics) and wrap at LABEL_MAX_W; multi-word labels wrap onto 2 lines
        // narrower than the full cap when they just cross LABEL_MAX_W, while single long words cannot wrap.
        const wrappedW = (words.length > 1 && singleW > LE.LABEL_MAX_W)
          ? Math.min(singleW * 0.65, LE.LABEL_MAX_W)
          : Math.min(singleW, LE.LABEL_MAX_W);
        return Math.max(longest * FONT_M.detail + 18, wrappedW);
      }
      function labelGapOf(t) {
        // Top-to-bottom: the label wraps at LABEL_MAX_W and sits on the vertical arrow, so it needs its height
        const lines = Math.ceil((t.length * FONT_M.detail + 16) / LE.LABEL_MAX_W);
        return LE.LABEL_ACROSS ? 8 + 18 * Math.min(lines, 3) + 2 * LE.LABEL_STUB : labelWidth(t) + LE.LABEL_STUB + 8;
      }

      // Switch LE to the profile for `data.direction` (Boxes defaults to TB; Swimlanes defaults to LR)
      function useDirection(data) {
        Object.assign(LE, LE_PROFILES[flowDir(data) === 'TB' ? 'TB' : 'LR']);
      }
      // Python-style rounding (half to even) so scores tie-break identically in both engines
      const pyRound = (x) => {
        const f = Math.floor(x), d = x - f;
        if (d < 0.5) return f;
        if (d > 0.5) return f + 1;
        return f % 2 === 0 ? f : f + 1;
      };

      // `room` (optional, from placeConnectors' fallback): { after: {id: px}, before: {id: px} }, the gap a step needs
      // after / before itself along the flow, so a connector fits there. It widens that one column step only.
      function runLayoutEngine(lanes, nodes, edges, room) {
        if (!nodes.length) return;
        const KEY = (a, b) => a + '\u0001' + b;
        const laneIdx = {};
        lanes.forEach((l, i) => { laneIdx[l.id] = i; });
        const nodeMap = {};
        nodes.forEach(n => { nodeMap[n.id] = n; });
        const nodeH = (n) => (n.type === 'decision' ? LE.DEC_H : LE.NODE_H);

        // 1. Back edges: feedback-flagged edges plus DFS-detected loops
        const forced = new Set(edges.filter(e => e.feedback).map(e => KEY(e.from, e.to)));
        const searchAdj = {};
        nodes.forEach(n => { searchAdj[n.id] = []; });
        edges.forEach(e => { if (!forced.has(KEY(e.from, e.to)) && searchAdj[e.from]) searchAdj[e.from].push(e.to); });
        const back = new Set(forced);
        const color = {};
        nodes.forEach(n => { color[n.id] = 0; });
        const dfs = (u) => {
          color[u] = 1;
          (searchAdj[u] || []).forEach(v => {
            if (!(v in color)) return;
            if (color[v] === 1) back.add(KEY(u, v));
            else if (color[v] === 0) dfs(v);
          });
          color[u] = 2;
        };
        nodes.forEach(n => { if (color[n.id] === 0) dfs(n.id); });
        let forwardEdges = edges.filter(e => !back.has(KEY(e.from, e.to)) && nodeMap[e.from] && nodeMap[e.to]);

        const revAdj = {};
        edges.forEach(e => { (revAdj[e.to] = revAdj[e.to] || []).push(e.from); });

        // Longest-path ranks; edges in `zero` span 0 columns
        const ranksWithZero = (zero) => {
          const adj = {}, indeg = {}, ranks = {};
          nodes.forEach(n => { adj[n.id] = []; indeg[n.id] = 0; ranks[n.id] = 0; });
          forwardEdges.forEach(e => { adj[e.from].push(e.to); indeg[e.to] = (indeg[e.to] || 0) + 1; });
          const queue = nodes.filter(n => indeg[n.id] === 0).map(n => n.id);
          if (!queue.length) queue.push(nodes[0].id);
          const seen = new Set();
          while (queue.length) {
            const cur = queue.shift();
            seen.add(cur);
            (adj[cur] || []).forEach(nxt => {
              const step = zero.has(KEY(cur, nxt)) ? 0 : 1;
              ranks[nxt] = Math.max(ranks[nxt], ranks[cur] + step);
              indeg[nxt] -= 1;
              if (indeg[nxt] <= 0 && !seen.has(nxt)) queue.push(nxt);
            });
          }
          nodes.forEach(n => { if (!seen.has(n.id)) ranks[n.id] = 0; });
          return ranks;
        };

        // Loop-closing arrows: if u -> v only pushes v (and everything after it) further right, and v
        // already loops back to u through a back edge, then u -> v is the arrow that closes the loop.
        // Treat it as a back edge too, so adding it does not rearrange the whole diagram.
        {
          const ranks0 = ranksWithZero(new Set());
          const backOut = {};
          back.forEach(k => { const [a, b] = k.split('\x01'); (backOut[a] = backOut[a] || []).push(b); });
          const reaches = (from, to, fwd) => {
            const adj = {};
            fwd.forEach(x => { (adj[x.from] = adj[x.from] || []).push(x.to); });
            const seenR = new Set([from]), stack = [from];
            while (stack.length) {
              const c = stack.pop();
              if (c === to) return true;
              (adj[c] || []).forEach(n => { if (!seenR.has(n)) { seenR.add(n); stack.push(n); } });
            }
            return false;
          };
          forwardEdges.slice().forEach(e => {
            const bo = backOut[e.to];
            if (!bo) return;
            const others = forwardEdges.filter(x => x !== e && x.to === e.to);
            if (!others.length) return;
            const without = Math.max(...others.map(x => ranks0[x.from] + 1));
            if (ranks0[e.from] + 1 <= without) return;
            const rest = forwardEdges.filter(x => x !== e);
            if (!bo.some(w => w === e.from || (reaches(w, e.from, rest) && !others.some(o => w === o.from || reaches(w, o.from, rest))))) return;
            back.add(KEY(e.from, e.to));
            forwardEdges = rest;
          });
        }

        // Horizontal room each labelled edge needs: label width (capped, then wrapped) plus arrow stubs
        const labelGap = {}, labelW = {};
        edges.forEach(e => {
          const t = String(e.label || '').trim();
          if (!t) return;
          labelW[KEY(e.from, e.to)] = labelWidth(t);
          labelGap[KEY(e.from, e.to)] = labelGapOf(t);
        });

        // Horizontal step an arrow needs: normal = column width, zero = 0, tight = node width; a labelled
        // arrow also needs room for its label between the two nodes (vertical arrows, step 0, do not; in TB a
        // cross-lane arrow's label sits on the horizontal across-lane leg in ortho-router.js)
        const stepOf = (k, zero, tight) => {
          let step = zero.has(k) ? 0 : (tight.has(k) ? LE.TIGHT_STEP : LE.COL_WIDTH);
          const [sa, sb] = k.split('\u0001');
          const crossLane = nodeMap[sa] && nodeMap[sb] && nodeMap[sa].laneId !== nodeMap[sb].laneId;
          if (step > 0 && labelGap[k] && !(LE.LABEL_ACROSS && crossLane)) {
            step = Math.max(step, LE.NODE_W + labelGap[k]);
          }
          if (step > 0 && room) {
            step = Math.max(step, LE.NODE_W + (room.after[sa] || 0), LE.NODE_W + (room.before[sb] || 0));
          }
          return step;
        };

        // Longest-path x offsets (optionally no less than a per-node floor)
        const xPositions = (zero, tight, floor = {}) => {
          const adj = {}, indeg = {}, xs = {};
          nodes.forEach(n => { adj[n.id] = []; indeg[n.id] = 0; xs[n.id] = floor[n.id] || 0; });
          forwardEdges.forEach(e => { adj[e.from].push(e.to); indeg[e.to] = (indeg[e.to] || 0) + 1; });
          const queue = nodes.filter(n => indeg[n.id] === 0).map(n => n.id);
          const seen = new Set();
          while (queue.length) {
            const cur = queue.shift();
            seen.add(cur);
            (adj[cur] || []).forEach(nxt => {
              xs[nxt] = Math.max(xs[nxt], xs[cur] + stepOf(KEY(cur, nxt), zero, tight));
              indeg[nxt] -= 1;
              if (indeg[nxt] <= 0 && !seen.has(nxt)) queue.push(nxt);
            });
          }
          return xs;
        };

        const barycenter = (id, ranks, sub) => {
          const preds = revAdj[id] || [];
          if (!preds.length) return 0;
          let sum = 0, cnt = 0;
          preds.forEach(p => {
            if (!nodeMap[p]) return;
            sum += (laneIdx[nodeMap[p].laneId] || 0) * 100 + (ranks[p] || 0) + ((sub && sub[p]) || 0) * 0.01;
            cnt += 1;
          });
          return sum / preds.length;
        };

        // Mean lane index the node's arrows (forward and loop-backs) lead to; its own lane when it has none
        const outLanes = {};
        edges.forEach(e => {
          if (nodeMap[e.from] && nodeMap[e.to] && e.from !== e.to) (outLanes[e.from] = outLanes[e.from] || []).push(laneIdx[nodeMap[e.to].laneId] || 0);
        });
        const successorPull = (id, laneId) => {
          const myL = laneIdx[laneId] || 0;
          const ls = outLanes[id];
          if (ls && ls.some(l => l !== myL)) return ls.reduce((s, l) => s + l, 0) / ls.length;
          const seen = new Set([id]), q = [id], ext = [];
          while (q.length) {
            const cur = q.shift();
            (outLanes[cur] || []).forEach(l => { if (l !== myL) ext.push(l); });
            forwardEdges.forEach(e => {
              if (e.from === cur && !seen.has(e.to) && nodeMap[e.to] && nodeMap[e.to].laneId === laneId) {
                seen.add(e.to); q.push(e.to);
              }
            });
          }
          if (ext.length) return myL + (ext.reduce((s, l) => s + l, 0) / ext.length - myL) * 0.5;
          return myL;
        };

        // Predecessor track barycenter (lane + sub-row, excluding rank) so a terminal node merged from an
        // earlier guard never steals track 0 from the continuing main flow on the same track. If a predecessor
        // sits in the same rank (sub[p] not yet assigned), inherit its track + 0.01 so the zero-step leaf sits
        // right beside its parent rather than jumping ahead to track 0.
        const trackBarycenter = (id, sub, seen = new Set()) => {
          const preds = revAdj[id] || [];
          if (!preds.length || seen.has(id)) return 0;
          seen.add(id);
          let sum = 0, cnt = 0;
          preds.forEach(p => {
            if (!nodeMap[p]) return;
            const s = (sub && sub[p] !== undefined)
              ? (laneIdx[nodeMap[p].laneId] || 0) * 100 + sub[p]
              : trackBarycenter(p, sub, seen) + 0.01;
            sum += s;
            cnt += 1;
          });
          seen.delete(id);
          return cnt ? sum / cnt : 0;
        };

        // Steps 3-6: order inside lanes, lane heights, x/y, nudge-to-align
        let seatApart = false;
        const placeNodes = (ranks, xs, zero, tight) => {
          const groups = new Map();
          nodes.forEach(n => {
            const r = ranks[n.id] || 0;
            const k = KEY(n.laneId, r);
            if (!groups.has(k)) groups.set(k, { laneId: n.laneId, r, list: [] });
            groups.get(k).list.push(n);
          });
          const hasOut = new Set(edges.filter(e => nodeMap[e.from] && nodeMap[e.to] && e.from !== e.to).map(e => e.from));
          const isTerminal = (n) => !hasOut.has(n.id);
          const fwdOut = {}, fwdIn = {};
          forwardEdges.forEach(e => {
            (fwdOut[e.from] = fwdOut[e.from] || []).push(e.to);
            (fwdIn[e.to] = fwdIn[e.to] || []).push(e.from);
          });
          const maxSubInLane = {};
          groups.forEach(g => {
            maxSubInLane[g.laneId] = Math.max(maxSubInLane[g.laneId] || 0, g.list.length - 1);
          });
          const sub = {};
          const keptTrack = new Set();
          [...groups.values()].sort((a, b) => a.r - b.r).forEach(g => {
            if (g.list.length > 1) {
              const tbc = new Map(g.list.map(n => [n.id, trackBarycenter(n.id, sub)]));
              const bc = new Map(g.list.map(n => [n.id, barycenter(n.id, ranks, sub)]));
              // Keep predecessor track order first (avoids crossings). On ties (branches from the same track),
              // pull toward target lanes, then keep continuing steps ahead of terminal ends so ends peel off
              // as leaves instead of pushing the main flow off the spine.
              const pl = new Map(g.list.map(n => [n.id, successorPull(n.id, g.laneId)]));
              const myL = laneIdx[g.laneId] || 0;
              // When two stacked branches pull toward the same adjacent lane, place a pure loop-back closer to
              // that lane edge so its return arrow drops straight out instead of crossing the sibling's forward arrow.
              const backOuterBias = (n) => {
                if ((fwdOut[n.id] || []).length || !hasOut.has(n.id)) return 0;
                const p = pl.get(n.id);
                return p > myL ? 1 : p < myL ? -1 : 0;
              };
              g.list.sort((a, b) => (Math.abs(tbc.get(a.id) - tbc.get(b.id)) > 1e-9
                ? tbc.get(a.id) - tbc.get(b.id)
                : Math.abs(pl.get(a.id) - pl.get(b.id)) > 1e-9
                  ? pl.get(a.id) - pl.get(b.id)
                  : (backOuterBias(a) - backOuterBias(b))
                  || (isTerminal(a) ? 1 : 0) - (isTerminal(b) ? 1 : 0)
                  || (Math.abs(bc.get(a.id) - bc.get(b.id)) > 1e-9 ? bc.get(a.id) - bc.get(b.id) : 0)));
            }
            const maxSub = maxSubInLane[g.laneId] || 0;
            const prefOf = (n) => {
              const preds = fwdIn[n.id] || [];
              if (!preds.length || !preds.every(p => p === preds[0])) return null;
              const p = preds[0];
              if (!nodeMap[p] || nodeMap[p].laneId !== g.laneId) return null;
              const ps = sub[p];
              return (ps !== undefined && ps <= maxSub) ? ps : null;
            };
            const used = new Set();
            const prefs = new Map();
            g.list.forEach(n => {
              const ps = prefOf(n);
              prefs.set(n.id, ps);
              if (ps !== null && !used.has(ps)) {
                sub[n.id] = ps;
                used.add(ps);
                keptTrack.add(n.id);
              }
            });
            let prevSub = -1;
            g.list.forEach((n, idx) => {
              if (sub[n.id] !== undefined) { prevSub = sub[n.id]; return; }
              const ps = prefs.get(n.id);
              let nextSub = maxSub + 1;
              for (let j = idx + 1; j < g.list.length; j++) {
                if (sub[g.list[j].id] !== undefined) { nextSub = sub[g.list[j].id]; break; }
              }
              const start = Math.max(ps !== null ? ps : 0, prevSub + 1);
              let s = start;
              while (s < nextSub && used.has(s)) s += 1;
              if (s >= nextSub) {
                s = 0;
                while (used.has(s)) s += 1;
              }
              sub[n.id] = s;
              used.add(s);
              prevSub = s;
            });
          });
          // Center single-node hubs that fan out to 3+ same-lane tracks (and their linear entry prefix)
          lanes.forEach(l => {
            const laneNodes = nodes.filter(n => n.laneId === l.id);
            const byRank = {};
            laneNodes.forEach(n => { (byRank[ranks[n.id] || 0] = byRank[ranks[n.id] || 0] || []).push(n); });
            const rankKeys = Object.keys(byRank).map(Number).sort((a, b) => a - b);
            const fanRank = rankKeys.find(r => byRank[r].length >= 4 || byRank[r].filter(n => !isTerminal(n)).length >= 3);
            if (fanRank !== undefined && rankKeys[0] < fanRank) {
              const prefix = rankKeys.filter(r => r < fanRank);
              if (prefix.every(r => byRank[r].length === 1)) {
                const fanSubs = byRank[fanRank].map(n => sub[n.id]).sort((a, b) => a - b);
                const midSub = fanSubs[Math.floor((fanSubs.length - 1) / 2)];
                prefix.forEach(r => { sub[byRank[r][0].id] = midSub; });
              }
            }
          });

          const X = {};
          nodes.forEach(n => { X[n.id] = LE.START_X + (xs ? xs[n.id] : (ranks[n.id] || 0) * LE.COL_WIDTH); });

          // One row per lane unless the lane holds a branch. Nodes sharing a column are stacked only when they are
          // branches of the same parent (a fork reads as one); any other node moves right into a free row-0 slot,
          // within its slack only (before its successors' required x), so nothing downstream moves. It may move at
          // most 1.5 columns (an end node, with nothing downstream, never slides: it stacks beside its predecessor's column instead, so its arrow does not wrap past the nodes in between) and never onto a straight same-lane arrow or a vertical arrow crossing the lane.
          const siblings = (a, b) => (fwdIn[a.id] || []).some(p => (fwdIn[b.id] || []).includes(p));
          const clear = (xa, xb) => Math.abs(xa - xb) >= LE.NODE_W + LE.MIN_GAP;
          const lastX = Math.max(...nodes.map(n => X[n.id]));
          const slid = new Set();
          groups.forEach(g => {
            if (g.list.length < 2) return;
            const usedAtRank = new Set(g.list.map(m => sub[m.id]));
            g.list.slice(1).forEach(n => {
              if (sub[n.id] === 0 || keptTrack.has(n.id)) return;
              const myL = laneIdx[n.laneId] || 0;
              const nbrLanes = [
                ...(revAdj[n.id] || []).filter(p => nodeMap[p]).map(p => laneIdx[nodeMap[p].laneId] || 0),
                ...(outLanes[n.id] || []),
              ];
              if (nbrLanes.length && nbrLanes.every(l => l > myL)) return;
              const hasSameLanePredSub = (fwdIn[n.id] || []).some(p => nodeMap[p] && nodeMap[p].laneId === n.laneId && (sub[p] || 0) > 0);
              if (isTerminal(n) && hasSameLanePredSub) return;
              if (!g.list.some(m => m !== n && siblings(m, n))) {
                const succ = fwdOut[n.id] || [];
                const maxX = succ.length
                  ? Math.min(...succ.map(v => X[v] - stepOf(KEY(n.id, v), zero, tight)))
                  : lastX;
                const row0 = nodes.filter(m => m !== n && m.laneId === n.laneId && sub[m.id] === 0);
                const slots = [X[n.id], ...row0.map(m => X[m.id] + LE.COL_WIDTH)]
                  .filter(x => x >= X[n.id] && x <= maxX).sort((a, b) => a - b);
                const li = laneIdx[n.laneId];
                const blocked = (x) => forwardEdges.some(e => {
                  const u = nodeMap[e.from], v = nodeMap[e.to];
                  if (!u || !v || u === n || v === n) return false;
                  if (u.laneId === n.laneId && v.laneId === n.laneId && sub[u.id] === 0 && sub[v.id] === 0) {
                    return x + LE.NODE_W > X[u.id] + LE.NODE_W && x < X[v.id];   // sits on a same-lane arrow
                  }
                  const lu = laneIdx[u.laneId], lv = laneIdx[v.laneId];
                  const cx = X[u.id] + LE.NODE_W / 2;
                  return Math.abs(X[u.id] - X[v.id]) < 1 && Math.min(lu, lv) < li && li < Math.max(lu, lv)
                    && x - 12 < cx && cx < x + LE.NODE_W + 12;                         // sits on a vertical pass-through
                });
                const hasSameLanePred = (fwdIn[n.id] || []).some(p => nodeMap[p] && nodeMap[p].laneId === n.laneId);
                const maxSlide = (!succ.length && hasSameLanePred) ? 0 : 1.5 * LE.COL_WIDTH;
                const slot = slots.find(x => x - X[n.id] <= maxSlide
                  && row0.every(m => clear(x, X[m.id])) && !blocked(x));
                if (slot !== undefined) {
                  usedAtRank.delete(sub[n.id]);
                  X[n.id] = slot;
                  sub[n.id] = 0;
                  slid.add(n.id);
                  return;
                }
              }
              if (sub[n.id] > 0) {
                let s = 1;
                while (s < sub[n.id] && usedAtRank.has(s)) s += 1;
                if (s < sub[n.id]) {
                  usedAtRank.delete(sub[n.id]);
                  sub[n.id] = s;
                  usedAtRank.add(s);
                }
              }
            });
          });
          // Wrap terminal-node fan-outs that exceed the lane's track cap: up to 2 sub-tracks for <= 3 stacked
          // branches, or up to 3 sub-tracks when > 3 branches fan out at the same (laneId, rank). Overflow terminal
          // nodes wrap onto subsequent flow columns instead of bloating the lane's width/height.
          const nonEndSubrows = {};
          lanes.forEach(l => { nonEndSubrows[l.id] = 1; });
          nodes.forEach(n => {
            if (!isTerminal(n)) nonEndSubrows[n.laneId] = Math.max(nonEndSubrows[n.laneId] || 1, sub[n.id] + 1);
          });
          const narrowLanes = lanes.length < 3;
          [...groups.values()].sort((a, b) => a.r - b.r).forEach(g => {
            const stacked = g.list.filter(n => !slid.has(n.id));
            const branchCap = narrowLanes ? Math.min(4, Math.max(2, stacked.length)) : (stacked.length > 3 ? 3 : 2);
            const cap = Math.max(branchCap, nonEndSubrows[g.laneId] || 1);
            const terms = stacked.filter(n => isTerminal(n) && !keptTrack.has(n.id));
            const maxSub = terms.reduce((m, n) => Math.max(m, sub[n.id]), 0);
            if (!terms.length || maxSub < cap) return;
            const termSet = new Set(terms.map(n => n.id));
            const laneNodes = nodes.filter(m => m.laneId === g.laneId && !termSet.has(m.id));
            const placed = [];
            terms.forEach((n, idx) => {
              const baseX = X[n.id];
              let row = Math.floor(idx / cap), col = idx % cap;
              while (true) {
                const candX = baseX + row * LE.COL_WIDTH;
                const clash = laneNodes.some(m => sub[m.id] === col && !clear(candX, X[m.id]))
                  || placed.some(p => p.sub === col && !clear(candX, p.x));
                if (!clash) {
                  X[n.id] = candX;
                  sub[n.id] = col;
                  placed.push({ x: candX, sub: col });
                  break;
                }
                col += 1;
                if (col >= cap) { col = 0; row += 1; }
              }
            });
          });
          // Tracks above are handed out per rank, but two ranks can share an x (a zero-length or snapped column): a step
          // that would land on top of another in its lane takes the next free track, so no step is ever hidden. Only switched on
          // for a finished layout that has such an overlap, so it never steers the search.
          if (seatApart) lanes.forEach(l => {
            const seated = [];
            nodes.filter(n => n.laneId === l.id).sort((a, b) => sub[a.id] - sub[b.id] || X[a.id] - X[b.id]).forEach(n => {
              while (seated.some(m => sub[m.id] === sub[n.id] && Math.abs(X[m.id] - X[n.id]) < LE.NODE_W)) sub[n.id] += 1;
              seated.push(n);
            });
          });
          const subrows = {};
          lanes.forEach(l => { subrows[l.id] = 1; });
          nodes.forEach(n => { subrows[n.laneId] = Math.max(subrows[n.laneId] || 1, sub[n.id] + 1); });

          // Every lane is the same size (LANE_MIN) unless it stacks branches across it, with its nodes centred. LANE_MIN
          // leaves room on both sides of a node for the loop-backs and corridor routes that run around the nodes,
          // including on the diagram's outer edge, where there is no neighbouring lane to borrow room from.
          // Same-lane loop-backs run around the nodes on one side of the lane (see loopSides: normally the far side,
          // below them; right of them top-to-bottom), nested one channel further out per overlapping loop, with their
          // labels on the channel. A single-row lane with loops keeps that room (LOOP_ROOM, + LOOP_STEP per extra
          // nesting level) clear on each side that has loops and moves its nodes toward the other side instead of
          // centring them, growing only if that is not enough.
          const loopRooms = id => laneLoopRooms(nodes, edges, lanes, id, nid => X[nid]);

          const lanePos = {};
          let curY = 0;
          lanes.forEach(l => {
            let maxH = LE.NODE_H;
            const inLane = nodes.filter(n => n.laneId === l.id);
            if (inLane.length) maxH = Math.max(...inLane.map(nodeH));
            const rows = subrows[l.id] || 1;
            // In LR mode with visible swimlanes, the pinned .lane-pill sits at y=12..54px; reserve 56px top pad on multi-row lanes so row-0 nodes never collide with the pill when panned
            const rooms = loopRooms(l.id);
            // A stacked lane keeps the room its loop-backs need on both sides of the node block, so the nodes and
            // the arrows around them sit centred in the lane (the renderer sizes the lane's far side with the same rule)
            const loopSpace = Math.max(rooms.far, rooms.near);
            const topPad = Math.max((rows > 1 && !LE.LABEL_ACROSS && lanes.length > 1) ? 56 : LE.TOP_PAD, rows > 1 ? loopSpace : 0);
            const extraRowGap = (!LE.LABEL_ACROSS && rows >= 3 && loopSpace) ? 28 : 0;
            const req = rows === 1 && (rooms.far || rooms.near)
              ? (rooms.near || LE.NEAR_MIN) + maxH + (rooms.far || LE.NEAR_MIN)
              : topPad + (rows - 1) * (LE.ROW_HEIGHT + extraRowGap) + maxH + Math.max(LE.BOTTOM_PAD, rows > 1 ? loopSpace : 0);
            const inner = Math.max(LE.LANE_MIN, req);
            l.height = inner;
            lanePos[l.id] = { top: curY, h: l.height, inner, maxH, topPad, rooms, extraRowGap };
            curY += l.height;
          });

          nodes.forEach(n => {
            const lp = lanePos[n.laneId] || { top: 0, h: LE.LANE_MIN, topPad: LE.TOP_PAD, extraRowGap: 0 };
            n.x = X[n.id];
            if ((subrows[n.laneId] || 1) === 1) {
              const inner = lp.inner || lp.h;
              const { far, near } = lp.rooms || { far: 0, near: 0 };
              // Centred, or pushed away from each side with loops just enough to leave them their room
              const centre = Math.floor((inner - nodeH(n)) / 8) * 4;
              if (!far && !near) n.y = centre;
              else {
                let blockTop = Math.floor((inner - lp.maxH) / 8) * 4;
                if (far) blockTop = Math.min(blockTop, Math.floor((inner - far - lp.maxH) / 4) * 4);
                if (near) blockTop = Math.max(blockTop, Math.ceil(near / 4) * 4);
                n.y = Math.max(LE.NEAR_MIN, blockTop + Math.floor((lp.maxH - nodeH(n)) / 8) * 4);
              }
            } else {
              n.y = (lp.topPad || LE.TOP_PAD) + sub[n.id] * (LE.ROW_HEIGHT + (lp.extraRowGap || 0));
            }
          });

          // Nudge (<= 35px) so same-lane forward neighbours form a straight horizontal line
          edges.forEach(e => {
            const u = nodeMap[e.from], v = nodeMap[e.to];
            if (!u || !v || u.laneId !== v.laneId || v.x <= u.x) return;
            const lp = lanePos[u.laneId] || { top: 0, h: LE.LANE_MIN, topPad: LE.TOP_PAD };
            const minTop = (lp.topPad || LE.TOP_PAD) > 36 ? 48 : 20;
            const uh = nodeH(u), vh = nodeH(v);
            const uCy = u.y + uh / 2, vCy = v.y + vh / 2;
            const delta = uCy - vCy;
            if (Math.abs(delta) > 0 && Math.abs(delta) <= 35) {
              const targetY = Math.trunc(pyRound((uCy - vh / 2) / 4) * 4);
              if (targetY >= minTop && targetY + vh <= lp.h - 20) {
                const sibs = nodes.filter(s => s !== v && s.laneId === v.laneId && !clear(s.x, v.x));
                const collides = sibs.some(s => Math.max(targetY, s.y) < Math.min(targetY + vh, s.y + nodeH(s)) + 12);
                if (!collides) v.y = targetY;
              }
            }
          });
        };

        // --- Scoring (mirrors verify_collisions + _route_all_edges) ---
        const routeAll = (rects) => {
          const outEdges = new Map();
          edges.forEach(e => {
            if (rects[e.from] && rects[e.to]) {
              if (!outEdges.has(e.from)) outEdges.set(e.from, []);
              outEdges.get(e.from).push(e);
            }
          });
          const R = (id) => { const r = rects[id]; return { x: r[0], y: r[1], w: r[2], h: r[3] }; };
          const hasLeftLoop = new Set();
          edges.forEach(e => {
            if (!rects[e.from] || !rects[e.to]) return;
            const f = R(e.from), t = R(e.to);
            if (t.x + t.w / 2 < f.x + f.w / 2 - 30 && Math.abs((t.y + t.h / 2) - (f.y + f.h / 2)) > 30) hasLeftLoop.add(e.from);
          });

          const ports = {};
          const vertEntry = new Set();
          const loopSide = loopSides(nodes, edges, lanes);
          outEdges.forEach((uOuts, uId) => {
            const f = R(uId);
            const fcx = f.x + f.w / 2, fcy = f.y + f.h / 2;
            const uNode = nodeMap[uId];
            const fwdOuts = [];
            uOuts.forEach(e => {
              const t = R(e.to);
              const tcx = t.x + t.w / 2, tcy = t.y + t.h / 2;
              if (tcx < fcx - 30) {
                if (tcy > fcy + 30) ports[e.id] = ['left', 'top'];
                else if (tcy < fcy - 30) ports[e.id] = ['left', 'bottom'];
                else ports[e.id] = loopSide(e) === 'near' ? ['top', 'top'] : ['bottom', 'bottom'];   // U-turn on the loop's side
              } else {
                fwdOuts.push(e);
              }
            });
            let topTaken = false, bottomTaken = false;
            const cyOf = (e) => { const t = R(e.to); return t.y + t.h / 2; };
            const cxOf = (e) => { const t = R(e.to); return t.x + t.w / 2; };
            const upC = fwdOuts.filter(e => cyOf(e) < fcy - 30);
            const downC = fwdOuts.filter(e => cyOf(e) > fcy + 30);
            upC.sort((a, b) => R(a.to).y - R(b.to).y);
            downC.sort((a, b) => R(b.to).y - R(a.to).y);
            const al = (e) => (Math.abs(cxOf(e) - fcx) < 30 ? 0 : 1);
            upC.sort((a, b) => al(a) - al(b));
            downC.sort((a, b) => al(a) - al(b));
            const multi = uNode.type === 'decision' || fwdOuts.length > 1;
            let topId = (multi && upC.length) ? upC[0].id : null;
            let botId = (multi && downC.length) ? downC[0].id : null;
            if (!topId && upC.length && Math.abs(cxOf(upC[0]) - fcx) < 30) topId = upC[0].id;
            if (!botId && downC.length && Math.abs(cxOf(downC[0]) - fcx) < 30) botId = downC[0].id;
            fwdOuts.forEach(e => {
              const t = R(e.to);
              const tcx = t.x + t.w / 2, tcy = t.y + t.h / 2;
              let fromPort = 'right';
              if (e.id === topId && !topTaken) { fromPort = 'top'; topTaken = true; }
              else if (e.id === botId && !bottomTaken) { fromPort = 'bottom'; bottomTaken = true; }
              let toPort = 'left';
              if (hasLeftLoop.has(e.to)) {
                toPort = tcy < fcy ? 'bottom' : 'top';
              } else if (fromPort === 'right' && fwdOuts.length === 1 && uNode.type !== 'decision'
                  && Math.abs(tcy - fcy) > 30 && (Math.abs(tcx - fcx) < 30 || t.x > fcx + 40)) {
                fromPort = tcy > fcy ? 'bottom' : 'top';
              }
              const vk = e.to + '\u0001' + (tcy > fcy);
              if ((fromPort === 'top' || fromPort === 'bottom') && Math.abs((t.x + t.w / 2) - fcx) < 30) {
                toPort = tcy > fcy ? 'top' : 'bottom';
              } else if (fromPort === 'right' && toPort === 'left' && Math.abs(tcy - fcy) > 30
                  && t.x + t.w / 2 > f.x + f.w + 24 && !vertEntry.has(vk)) {
                const miny = Math.min(fcy, tcy), maxy = Math.max(fcy, tcy);
                let blocked = false;
                for (let k = 0; k < nodes.length; k++) {
                  const o = nodes[k];
                  if (o.id === e.from || o.id === e.to || !rects[o.id]) continue;
                  const or = R(o.id);
                  if (or.x - 3 <= tcx && tcx <= or.x + or.w + 3 && or.y < maxy && or.y + or.h > miny) {
                    blocked = true;
                    break;
                  }
                }
                if (!blocked) {
                  toPort = tcy > fcy ? 'top' : 'bottom';
                  vertEntry.add(vk);
                }
              }
              ports[e.id] = [fromPort, toPort];
            });
          });

          const result = {};
          edges.forEach(e => {
            const p = ports[e.id];
            if (!p) return;
            const [fp, tp] = p;
            const f = R(e.from), t = R(e.to);
            const fcx = f.x + f.w / 2, fcy = f.y + f.h / 2;
            const tcx = t.x + t.w / 2, tcy = t.y + t.h / 2;
            const vert = (x) => x === 'top' || x === 'bottom';
            if (fp === 'left' && vert(tp)) {
              const ey = tp === 'top' ? t.y : t.y + t.h;
              const xExit = f.x - 24;
              let by = tp === 'top' ? Math.min(f.y - 20, t.y - 20) : Math.max(f.y + f.h + 20, t.y + t.h + 20);
              by = Math.max(20, by);
              result[e.id] = [[f.x, fcy], [xExit, fcy], [xExit, by], [tcx, by], [tcx, ey]];
            } else if (vert(fp) && vert(tp)) {
              const sy = fp === 'top' ? f.y : f.y + f.h;
              const ey = tp === 'top' ? t.y : t.y + t.h;
              if (tcx < fcx - 30) {
                const gy = fp === 'top' ? Math.min(f.y - 20, t.y - 20) : Math.max(f.y + f.h + 20, t.y + t.h + 20);
                result[e.id] = [[fcx, sy], [fcx, gy], [tcx, gy], [tcx, ey]];
              } else if (Math.abs(fcx - tcx) < 1) {
                result[e.id] = [[fcx, sy], [tcx, ey]];
              } else {
                const my = (sy + ey) / 2;
                result[e.id] = [[fcx, sy], [fcx, my], [tcx, my], [tcx, ey]];
              }
            } else if (fp === 'right' && vert(tp)) {
              const ey = tp === 'top' ? t.y : t.y + t.h;
              result[e.id] = [[f.x + f.w, fcy], [tcx, fcy], [tcx, ey]];
            } else if (vert(fp) && tp === 'left') {
              const sy = fp === 'top' ? f.y : f.y + f.h;
              result[e.id] = [[fcx, sy], [fcx, tcy], [t.x, tcy]];
            } else {
              const sx = f.x + f.w, sy = fcy, ex = t.x, ey = tcy;
              if (Math.abs(sy - ey) < 2) result[e.id] = [[sx, sy], [ex, sy]];
              else {
                const mx = sx + (ex - sx) / 2;
                result[e.id] = [[sx, sy], [mx, sy], [mx, ey], [ex, ey]];
              }
            }
          });
          return result;
        };

        const segCross = (p1, p2, p3, p4) => {
          const v1 = Math.abs(p1[0] - p2[0]) < 1, v2 = Math.abs(p3[0] - p4[0]) < 1;
          const h1 = Math.abs(p1[1] - p2[1]) < 1, h2 = Math.abs(p3[1] - p4[1]) < 1;
          if ((v1 && h2) || (h1 && v2)) {
            let vx, vy1, vy2, hy, hx1, hx2;
            if (v1) {
              vx = p1[0]; vy1 = Math.min(p1[1], p2[1]); vy2 = Math.max(p1[1], p2[1]);
              hy = p3[1]; hx1 = Math.min(p3[0], p4[0]); hx2 = Math.max(p3[0], p4[0]);
            } else {
              vx = p3[0]; vy1 = Math.min(p3[1], p4[1]); vy2 = Math.max(p3[1], p4[1]);
              hy = p1[1]; hx1 = Math.min(p1[0], p2[0]); hx2 = Math.max(p1[0], p2[0]);
            }
            return hx1 + 1 < vx && vx < hx2 - 1 && vy1 + 1 < hy && hy < vy2 - 1;
          }
          const x1 = Math.min(p1[0], p2[0]), y1 = Math.min(p1[1], p2[1]);
          const x2 = Math.max(p1[0], p2[0]), y2 = Math.max(p1[1], p2[1]);
          const x3 = Math.min(p3[0], p4[0]), y3 = Math.min(p3[1], p4[1]);
          const x4 = Math.max(p3[0], p4[0]), y4 = Math.max(p3[1], p4[1]);
          if (v1 && v2) return Math.abs(x1 - x3) < 1 && Math.min(y2, y4) - Math.max(y1, y3) > 1;
          if (h1 && h2) return Math.abs(y1 - y3) < 1 && Math.min(x2, x4) - Math.max(x1, x3) > 1;
          return false;
        };
        const polyBox = (pts) => {
          let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
          for (let i = 0; i < pts.length; i++) {
            const x = pts[i][0], y = pts[i][1];
            if (x < x1) x1 = x;
            if (x > x2) x2 = x;
            if (y < y1) y1 = y;
            if (y > y2) y2 = y;
          }
          return [x1, y1, x2, y2];
        };
        const polyCross = (a, b, ba, bb) => {
          if (ba && bb && (ba[2] < bb[0] - 1 || bb[2] < ba[0] - 1 || ba[3] < bb[1] - 1 || bb[3] < ba[1] - 1)) return false;
          for (let i = 0; i < a.length - 1; i++) for (let j = 0; j < b.length - 1; j++) {
            if (segCross(a[i], a[i + 1], b[j], b[j + 1])) return true;
          }
          return false;
        };

        const score = () => {
          // lane tops / heights (as in verify_collisions)
          const laneTop = {}, laneH = {};
          let cy = 0;
          lanes.forEach(l => {
            laneTop[l.id] = cy;
            const ys = nodes.filter(n => n.laneId === l.id).map(n => n.y || 0);
            const maxY = ys.length ? Math.max(...ys) : 48;
            laneH[l.id] = Math.max(l.height || LE.LANE_MIN, maxY + LE.DEC_H + 30);
            cy += laneH[l.id];
          });
          let overflows = 0, overlaps = 0, penetrations = 0;
          nodes.forEach(n => {
            if (!(n.laneId in laneIdx)) return;
            const h = nodeH(n);
            if (n.y < 10 || n.y + h > laneH[n.laneId]) overflows += 1;
          });
          for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i], b = nodes[j];
            if (a.laneId !== b.laneId) continue;
            // Two nodes in one lane must keep MIN_GAP clear between them, not merely avoid overlapping: the compact
            // 'tight'/'zero' steps otherwise let a node land flush against a neighbour in the same row.
            const ox = Math.max(0, Math.min(a.x + LE.NODE_W + LE.MIN_GAP, b.x + LE.NODE_W + LE.MIN_GAP) - Math.max(a.x, b.x));
            const oy = Math.max(0, Math.min(a.y + nodeH(a), b.y + nodeH(b)) - Math.max(a.y, b.y));
            if (ox > 0 && oy > 0) overlaps += 1;
          }
          const rects = {};
          nodes.forEach(n => { rects[n.id] = [n.x, (laneTop[n.laneId] || 0) + n.y, LE.NODE_W, nodeH(n)]; });
          const poly = routeAll(rects);
          const pBoxes = {};
          Object.keys(poly).forEach(id => { pBoxes[id] = polyBox(poly[id]); });

          edges.forEach(e => {
            const pts = poly[e.id];
            if (!pts) return;
            // A long arrow (3+ columns) is detoured around nodes by the renderer's route search, so the
            // simplified route modelled here crossing a node must not veto an otherwise good alignment.
            const eu = nodeMap[e.from], ev = nodeMap[e.to];
            if (eu && ev && Math.abs(eu.x - ev.x) >= 3 * LE.COL_WIDTH) return;
            // Nodes a route passes through. The renderer re-routes an arrow that its standard route would
            // send through a node, so only count a penetration when no simple alternative route is clear.
            const through = (rt) => {
              let n = 0;
              nodes.forEach(o => {
                if (o.id === e.from || o.id === e.to) return;
                const [ox, oy, ow, oh] = rects[o.id];
                const bx1 = ox + 3, by1 = oy + 3, bx2 = ox + ow - 3, by2 = oy + oh - 3;
                if (bx2 <= bx1 || by2 <= by1) return;
                for (let k = 0; k < rt.length - 1; k++) {
                  const p1 = rt[k], p2 = rt[k + 1];
                  const sx1 = Math.min(p1[0], p2[0]), sx2 = Math.max(p1[0], p2[0]);
                  const sy1 = Math.min(p1[1], p2[1]), sy2 = Math.max(p1[1], p2[1]);
                  if (sx1 < bx2 && sx2 > bx1 && sy1 < by2 && sy2 > by1) {
                    if (Math.abs(p1[0] - p2[0]) < 1) {
                      if (bx1 <= p1[0] && p1[0] <= bx2 && !(sy2 <= by1 || sy1 >= by2)) { n += 1; break; }
                    } else if (Math.abs(p1[1] - p2[1]) < 1) {
                      if (by1 <= p1[1] && p1[1] <= by2 && !(sx2 <= bx1 || sx1 >= bx2)) { n += 1; break; }
                    }
                  }
                }
              });
              return n;
            };
            // Crossings of a route against the other arrows' current routes
            const crossesOf = (rt, rb) => {
              let n = 0;
              edges.forEach(o => {
                const op = poly[o.id];
                if (!op || o === e || o.from === e.from || o.from === e.to || o.to === e.from || o.to === e.to) return;
                if (polyCross(rt, op, rb, pBoxes[o.id])) n += 1;
              });
              return n;
            };
            let pen = through(pts);
            const cross0 = crossesOf(pts, pBoxes[e.id]);
            if (pen > 0 || cross0 > 0) {
              const f = rects[e.from], t = rects[e.to];
              const fcx = f[0] + f[2] / 2, fcy = f[1] + f[3] / 2, tcx = t[0] + t[2] / 2, tcy = t[1] + t[3] / 2;
              const alts = [];
              if (Math.abs(tcy - fcy) < 2 && t[0] > f[0] + f[2]) {
                const by1 = Math.min(f[1], t[1]) - 20, by2 = Math.max(f[1] + f[3], t[1] + t[3]) + 20;
                alts.push([[fcx, f[1]], [fcx, by1], [tcx, by1], [tcx, t[1]]]);
                alts.push([[fcx, f[1] + f[3]], [fcx, by2], [tcx, by2], [tcx, t[1] + t[3]]]);
              }
              if (t[0] > f[0] + f[2] + 24) {
                const ey = tcy > fcy ? t[1] : t[1] + t[3];
                alts.push([[f[0] + f[2], fcy], [tcx, fcy], [tcx, ey]]);                 // right, then up/down into top/bottom
                alts.push([[f[0] + f[2], fcy], [t[0] - 20, fcy], [t[0] - 20, tcy], [t[0], tcy]]);   // right, drop in the gap before the target
                alts.push([[fcx, tcy > fcy ? f[1] + f[3] : f[1]], [fcx, tcy], [t[0], tcy]]);        // up/down first, then across
              }
              if (tcx < fcx - 30) {
                // backward arrow: across then into the target's bottom/top, or vertical first into its right side
                const ey = tcy < fcy ? t[1] + t[3] : t[1];
                alts.push([[f[0], fcy], [tcx, fcy], [tcx, ey]]);
                alts.push([[fcx, tcy < fcy ? f[1] : f[1] + f[3]], [fcx, tcy], [t[0] + t[2], tcy]]);
              }
              // Keep whichever route has the fewest penetrations, then crossings (the standard route wins ties)
              let bestRt = pts, bestBox = pBoxes[e.id], bestKey = [pen, cross0];
              alts.forEach(rt => {
                const rb = polyBox(rt);
                const k = [through(rt), crossesOf(rt, rb)];
                if (k[0] < bestKey[0] || (k[0] === bestKey[0] && k[1] < bestKey[1])) { bestRt = rt; bestBox = rb; bestKey = k; }
              });
              pen = bestKey[0];
              poly[e.id] = bestRt;
              pBoxes[e.id] = bestBox;
            }
            penetrations += pen;
          });

          const listed = edges.filter(e => poly[e.id]);
          let crossings = 0;
          for (let i = 0; i < listed.length; i++) for (let j = i + 1; j < listed.length; j++) {
            const a = listed[i], b = listed[j];
            if (a.from === b.from || a.from === b.to || a.to === b.from || a.to === b.to) continue;
            if (polyCross(poly[a.id], poly[b.id], pBoxes[a.id], pBoxes[b.id])) crossings += 1;
          }
          let bends = 0, extraBends = 0, length = 0;
          Object.keys(poly).forEach(id => {
            const pts = poly[id];
            const eb = Math.max(0, pts.length - 2);
            bends += eb;
            if (eb > 1) extraBends += eb - 1;
            for (let i = 0; i < pts.length - 1; i++) {
              length += Math.abs(pts[i + 1][0] - pts[i][0]) + Math.abs(pts[i + 1][1] - pts[i][1]);
            }
          });
          const maxX = Math.max(...nodes.map(n => n.x));
          const defects = overlaps + penetrations + overflows;
          const columns = pyRound((maxX - LE.START_X) / LE.COL_WIDTH) + 1;
          // Never trade worse crossings or extra bends for a shorter diagram; use width and total bends after them.
          return {
            key: [defects, crossings, extraBends, bends, pyRound(maxX - LE.START_X), pyRound(length)],
            defects,
            crossings,
            bends,
            columns,
            maxX
          };
        };
        const keyLess = (a, b) => {
          for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) return a[i] < b[i]; }
          return false;
        };

        // --- Choose compact steps for cross-lane arrows ---
        const cands = [];
        forwardEdges.forEach(e => {
          const s = nodeMap[e.from], d = nodeMap[e.to];
          if (!s || !d) return;
          const sl = laneIdx[s.laneId], dl = laneIdx[d.laneId];
          if (sl === undefined || dl === undefined) return;
          // Same lane: a decision's side branch that loops back, immediately hands off to another lane, or (on a
          // 3+ way same-lane split) ends with no outgoing edges may sit beside the decision when its label fits the
          // row gap. In LR, only stack when the decision has >= 2 forward branches in the same lane; a sole
          // same-lane step goes to the right instead of cramming beneath the diamond.
          if (sl === dl) {
            const sameLaneOuts = forwardEdges.filter(x => x.from === e.from && nodeMap[x.to] && laneIdx[nodeMap[x.to].laneId] === sl).length;
            const isLeaf = !edges.some(x => x.from === e.to) && (revAdj[e.to] || []).length === 1;
            const sideBranch = (s.type === 'decision'
              && !forwardEdges.some(x => x.from === e.to && nodeMap[x.to] && laneIdx[nodeMap[x.to].laneId] === dl)
              && (edges.some(x => x.from === e.to && back.has(KEY(x.from, x.to)))
                || forwardEdges.some(x => x.from === e.to && nodeMap[x.to] && laneIdx[nodeMap[x.to].laneId] !== dl)
                || (sameLaneOuts >= 3 && !edges.some(x => x.from === e.to)))
              && (LE.LABEL_ACROSS
                ? (labelW[KEY(e.from, e.to)] || 0) <= LE.ROW_HEIGHT - LE.NODE_H + LE.LABEL_STUB
                : sameLaneOuts >= 2))
              || (s.type !== 'decision' && sameLaneOuts >= 2 && isLeaf && !(e.label && e.label.trim()));
            if (!sideBranch) return;
          }
          if (cands.some(c => c.k === KEY(e.from, e.to))) return;
          cands.push({ k: KEY(e.from, e.to), from: e.from, to: e.to, side: dl < sl ? 'up' : 'down' });
        });

        // Stacking v straight under (or over) u leaves a loop-back that arrives from u's side no way into v's
        // near side (u is in the way), so it would have to wrap around u. Such an arrow keeps its own column.
        const loopBlocked = (c) => [...back].some(k => {
          const [a, b] = k.split('\x01');
          if (b !== c.to || !nodeMap[a]) return false;
          const la = laneIdx[nodeMap[a].laneId], lu = laneIdx[nodeMap[c.from].laneId];
          return c.side === 'down' ? la <= lu : la >= lu;
        });
        // Stacking a decision v straight under (or over) u makes the incoming arrow take v's near vertex. When one
        // branch of v stays in v's lane (it takes the right vertex) and another heads back toward u's side, that
        // branch has no free vertex facing its target and leaves beside the incoming arrow. Unstacked, the
        // incoming arrow enters v's side vertex and frees the near one for that branch.
        const exitBlocked = (c) => {
          const v = nodeMap[c.to];
          if (!v || v.type !== 'decision') return false;
          const lv = laneIdx[v.laneId];
          const outs = forwardEdges.filter(e => e.from === c.to && nodeMap[e.to]);
          const sameLaneCount = outs.filter(e => laneIdx[nodeMap[e.to].laneId] === lv).length;
          if (sameLaneCount >= 2) return true;
          const towardU = outs.some(e => e.to !== c.from
            && (c.side === 'down' ? laneIdx[nodeMap[e.to].laneId] < lv : laneIdx[nodeMap[e.to].laneId] > lv));
          return sameLaneCount > 0 && towardU;
        };
        // Stacking a non-decision fork branch v straight under (or over) u blocks parallel branches from u to
        // farther lanes when v also continues forward; unstack v so the fork fans out cleanly.
        const forkBlocked = (c) => {
          const u = nodeMap[c.from], v = nodeMap[c.to];
          if (!u || !v || u.type === 'decision') return false;
          if (!forwardEdges.some(e => e.from === c.to && nodeMap[e.to])) return false;
          const lu = laneIdx[u.laneId], lv = laneIdx[v.laneId];
          return forwardEdges.some(e => {
            if (e.from !== c.from) return false;
            const w = nodeMap[e.to];
            const lw = w && laneIdx[w.laneId];
            return c.side === 'down' ? lw > lv && lv > lu : lw < lv && lv < lu;
          });
        };
        // A tight or stacked join branch u -> v leaves no vertical corridor for parallel branches from lanes
        // beyond u on u's side of v to turn into v; give u -> v a full column gap.
        const joinBlocked = (c) => {
          const u = nodeMap[c.from], v = nodeMap[c.to];
          if (!u || !v) return false;
          const lu = laneIdx[u.laneId], lv = laneIdx[v.laneId];
          return forwardEdges.some(e => {
            if (e.to !== c.to) return false;
            const w = nodeMap[e.from];
            const lw = w && laneIdx[w.laneId];
            return c.side === 'up' ? lw > lu && lu > lv : lw < lu && lu < lv;
          });
        };
        const valid = (cfg) => {
          const used = new Set();
          for (const c of cands) {
            if (cfg.get(c.k) === 'zero') {
              const sk = c.from + '\u0001' + c.side;
              if (used.has(sk)) return false;
              used.add(sk);
            }
          }
          return true;
        };
        const cache = new Map();
        let evals = 0;
        const evaluate = (cfg) => {
          const ck = cands.map(c => cfg.get(c.k) || '-').join(',');
          if (cache.has(ck)) return cache.get(ck);
          evals += 1;
          const zero = new Set(), tight = new Set();
          cfg.forEach((m, k) => { (m === 'zero' ? zero : tight).add(k); });
          const ranks = ranksWithZero(zero);
          // Always pixel-based, so labelled arrows get room for their labels even without cross-lane candidates
          const xs = xPositions(zero, tight);
          placeNodes(ranks, xs, zero, tight);
          const s = score();
          const res = { ...s, ranks, xs, zero, tight };
          cache.set(ck, res);
          return res;
        };

        let bestCfg = new Map();
        let best = evaluate(bestCfg);
        const modes = [null, 'zero', 'tight'];
        if (cands.length && cands.length <= 6) {
          const rec = (i, cfg) => {
            if (i === cands.length) {
              if (valid(cfg)) {
                const res = evaluate(cfg);
                if (keyLess(res.key, best.key)) { best = res; bestCfg = new Map(cfg); }
              }
              return;
            }
            for (const m of modes) {
              if (m) cfg.set(cands[i].k, m);
              rec(i + 1, cfg);
              cfg.delete(cands[i].k);
            }
          };
          rec(0, new Map());
        } else if (cands.length) {
          // Deterministic seeds in cands/edges order: normal, all-tight, clean-zero (guard-free), single-arrow hand-offs zero.
          const cleanZero = new Map();
          {
            const usedSide = new Set();
            cands.forEach(c => {
              const sk = c.from + '\u0001' + c.side;
              if (!usedSide.has(sk) && !loopBlocked(c) && !exitBlocked(c) && !forkBlocked(c) && !joinBlocked(c)) {
                cleanZero.set(c.k, 'zero');
                usedSide.add(sk);
              } else if (!joinBlocked(c)) {
                cleanZero.set(c.k, 'tight');
              }
            });
          }
          const singleHandoffZero = new Map();
          {
            const outDeg = {}, inDeg = {};
            forwardEdges.forEach(e => {
              outDeg[e.from] = (outDeg[e.from] || 0) + 1;
              inDeg[e.to] = (inDeg[e.to] || 0) + 1;
            });
            cands.forEach(c => {
              const crossLane = laneIdx[nodeMap[c.from].laneId] !== laneIdx[nodeMap[c.to].laneId];
              if (crossLane && outDeg[c.from] === 1 && inDeg[c.to] === 1
                && !loopBlocked(c) && !exitBlocked(c) && !forkBlocked(c) && !joinBlocked(c)) {
                singleHandoffZero.set(c.k, 'zero');
              } else if (!joinBlocked(c)) {
                singleHandoffZero.set(c.k, 'tight');
              }
            });
          }
          const seeds = [new Map(), new Map(cands.map(c => [c.k, 'tight'])), cleanZero, singleHandoffZero];
          const SEED_EVAL_CAP = 200;
          const MAX_PASSES = 4;
          seeds.forEach(seed => {
            let cfg = new Map(seed);
            if (!valid(cfg)) return;
            const startEvals = evals;
            let cur = evaluate(cfg);
            let improved = true;
            let pass = 0;
            while (improved && pass < MAX_PASSES && evals - startEvals < SEED_EVAL_CAP) {
              improved = false;
              pass += 1;
              for (let ci = 0; ci < cands.length && evals - startEvals < SEED_EVAL_CAP; ci++) {
                const c = cands[ci];
                for (let mi = 0; mi < modes.length && evals - startEvals < SEED_EVAL_CAP; mi++) {
                  const m = modes[mi];
                  if ((cfg.get(c.k) || null) === m) continue;
                  const trial = new Map(cfg);
                  if (m) trial.set(c.k, m); else trial.delete(c.k);
                  if (!valid(trial)) continue;
                  const res = evaluate(trial);
                  if (keyLess(res.key, cur.key)) { cfg = trial; cur = res; improved = true; }
                }
              }
            }
            if (keyLess(cur.key, best.key)) { best = cur; bestCfg = new Map(cfg); }
          });
          // Bounded pair pass on the winning layout: unlock tied parallel branches (both -> zero) or swap a zero.
          const PAIR_EVAL_CAP = 60;
          const pairStart = evals;
          for (let i = 0; i < cands.length && evals - pairStart < PAIR_EVAL_CAP; i++) {
            for (let j = i + 1; j < cands.length && evals - pairStart < PAIR_EVAL_CAP; j++) {
              const ci = cands[i], cj = cands[j];
              const mi = bestCfg.get(ci.k) || null, mj = bestCfg.get(cj.k) || null;
              let nextI = null, nextJ = null;
              if (mi !== 'zero' && mj !== 'zero') {
                nextI = 'zero'; nextJ = 'zero';
              } else if (mi === 'zero' && mj !== 'zero') {
                nextI = 'tight'; nextJ = 'zero';
              } else if (mi !== 'zero' && mj === 'zero') {
                nextI = 'zero'; nextJ = 'tight';
              } else {
                continue;
              }
              const trial = new Map(bestCfg);
              trial.set(ci.k, nextI);
              trial.set(cj.k, nextJ);
              if (!valid(trial)) continue;
              const res = evaluate(trial);
              if (keyLess(res.key, best.key)) { best = res; bestCfg = trial; }
            }
          }
        }
        // Undo loop-blocked stacking on the winning layout only (filtering it inside the search would steer the
        // greedy search to a different layout elsewhere). Kept only when it adds no overlap or crossing.
        {
          // The unstacked node goes edge to edge with its source (tight); a full column only if tight is not clean.
          const blocked = cands.filter(c => bestCfg.get(c.k) === 'zero' && (loopBlocked(c) || exitBlocked(c) || forkBlocked(c)));
          if (blocked.length) {
            let unstackedAll = false;
            for (const mode of ['tight', null]) {
              const trial = new Map(bestCfg);
              blocked.forEach(c => { if (mode) trial.set(c.k, mode); else trial.delete(c.k); });
              const res = evaluate(trial);
              if (res.defects <= best.defects && res.crossings <= best.crossings) {
                best = res; bestCfg = trial; unstackedAll = true; break;
              }
            }
            if (!unstackedAll && blocked.length > 1) {
              blocked.forEach(c => {
                for (const mode of ['tight', null]) {
                  const trial = new Map(bestCfg);
                  if (mode) trial.set(c.k, mode); else trial.delete(c.k);
                  const res = evaluate(trial);
                  if (res.defects <= best.defects && res.crossings <= best.crossings) {
                    best = res; bestCfg = trial; break;
                  }
                }
              });
            }
          }
          // Un-tighten / unstack join branches that share a side with farther incoming branches so they have a turn corridor.
          const joinTight = cands.filter(c => (bestCfg.get(c.k) === 'zero' || bestCfg.get(c.k) === 'tight') && joinBlocked(c));
          if (joinTight.length) {
            const trial = new Map(bestCfg);
            joinTight.forEach(c => trial.delete(c.k));
            const res = evaluate(trial);
            if (res.defects <= best.defects && res.crossings <= best.crossings) { best = res; bestCfg = trial; }
          }
        }
        // Phase 2 (merges): pull short-branch steps later toward their merge when that shortens routed arrow
        // length without adding defects, crossings, or overall length. Order is canonical (independent of nodes[]).
        let finalXs = Object.assign({}, best.xs);
        const floor = {};
        {
          const fwdOut = {}, fwdIn = {};
          forwardEdges.forEach(e => {
            (fwdOut[e.from] = fwdOut[e.from] || []).push(e.to);
            (fwdIn[e.to] = fwdIn[e.to] || []).push(e.from);
          });
          let curBest = best;
          const order = nodes.map(n => n.id).sort((a, b) => (
            (finalXs[b] - finalXs[a]) || ((laneIdx[nodeMap[a].laneId] || 0) - (laneIdx[nodeMap[b].laneId] || 0)) || (a < b ? -1 : a > b ? 1 : 0)
          ));
          const MIN_SPAN = LE.NODE_W + LE.MIN_GAP;
          order.forEach(id => {
            const succ = fwdOut[id] || [], preds = fwdIn[id] || [];
            if (!succ.length || !preds.length) return;
            const n = nodeMap[id];
            const maxAllowed = Math.min(...succ.map(v => finalXs[v] - stepOf(KEY(id, v), best.zero, best.tight)));
            if (maxAllowed - finalXs[id] < LE.COL_WIDTH * 0.75) return;
            const maxPred = Math.max(...preds.map(p => finalXs[p]));
            // Do not trade a long outgoing arrow for an equally long incoming arrow (> 4 columns)
            const target = Math.min(maxAllowed, maxPred + 4 * LE.COL_WIDTH);
            if (target - finalXs[id] < LE.COL_WIDTH * 0.5) return;
            const laneClear = nodes.every(m => m.id === id || m.laneId !== n.laneId || Math.abs(target - finalXs[m.id]) >= MIN_SPAN);
            if (!laneClear) return;
            const trialXs = Object.assign({}, finalXs, { [id]: target });
            placeNodes(best.ranks, trialXs, best.zero, best.tight);
            const s = score();
            if (s.defects <= curBest.defects && s.crossings <= curBest.crossings && s.maxX <= curBest.maxX && s.key[5] < curBest.key[5]) {
              finalXs = trialXs;
              floor[id] = target;
              curBest = s;
            }
          });
          // Cross-lane bend reduction (a): align a single-successor cross-lane step directly over/under its
          // successor when that turns an L-turn into a straight vertical arrow without hurting crossings or width.
          placeNodes(best.ranks, finalXs, best.zero, best.tight);
          order.forEach(id => {
            const n = nodeMap[id];
            const succ = fwdOut[id] || [], preds = fwdIn[id] || [];
            if (succ.length === 1 && preds.length) {
              const v = nodeMap[succ[0]];
              if (v && v.laneId !== n.laneId && finalXs[v.id] > finalXs[id] + 1) {
                const cand = { from: id, to: v.id, side: (laneIdx[v.laneId] || 0) < (laneIdx[n.laneId] || 0) ? 'up' : 'down' };
                if (exitBlocked(cand) || loopBlocked(cand)) return;
                const target = finalXs[v.id];
                const sameRowClear = nodes.every(m => m.id === id || m.laneId !== n.laneId
                  || Math.abs(m.y - n.y) >= LE.NODE_H + 8 || Math.abs(target - finalXs[m.id]) >= MIN_SPAN);
                if (sameRowClear) {
                  const ek = KEY(id, v.id);
                  const trialZero = new Set(best.zero);
                  trialZero.add(ek);
                  const trialXs = Object.assign({}, finalXs, { [id]: target });
                  placeNodes(best.ranks, trialXs, trialZero, best.tight);
                  const s = score();
                  if (s.defects <= curBest.defects && s.crossings <= curBest.crossings && s.maxX <= curBest.maxX && s.bends < curBest.bends) {
                    finalXs = trialXs;
                    best.zero = trialZero;
                    floor[id] = target;
                    curBest = s;
                  } else {
                    placeNodes(best.ranks, finalXs, best.zero, best.tight);
                  }
                }
              }
            }
          });
          // Corridor unblocking: if a node sits in the same lane/sub-row strictly between the endpoints
          // of a same-lane edge u -> v, shift it (and its downstream chain) past v when that lowers score.
          let curRanks = Object.assign({}, best.ranks);
          placeNodes(curRanks, finalXs, best.zero, best.tight);
          const adjFwd = {};
          nodes.forEach(n => { adjFwd[n.id] = []; });
          forwardEdges.forEach(e => { if (adjFwd[e.from]) adjFwd[e.from].push(e.to); });
          const ranksFromFloor = (rFloor) => {
            const indeg = {}, rk = {};
            nodes.forEach(n => { indeg[n.id] = 0; rk[n.id] = rFloor[n.id] || 0; });
            forwardEdges.forEach(e => { indeg[e.to] = (indeg[e.to] || 0) + 1; });
            const q = nodes.filter(n => indeg[n.id] === 0).map(n => n.id);
            const seen = new Set();
            while (q.length) {
              const cur = q.shift();
              seen.add(cur);
              (adjFwd[cur] || []).forEach(nxt => {
                const step = best.zero.has(KEY(cur, nxt)) ? 0 : 1;
                rk[nxt] = Math.max(rk[nxt], rk[cur] + step);
                indeg[nxt] -= 1;
                if (indeg[nxt] <= 0 && !seen.has(nxt)) q.push(nxt);
              });
            }
            return rk;
          };
          const rankFloor = {};
          forwardEdges.forEach(e => {
            const u = nodeMap[e.from], v = nodeMap[e.to];
            if (!u || !v || u.laneId !== v.laneId || finalXs[v.id] <= finalXs[u.id] + MIN_SPAN) return;
            const blockers = nodes.filter(b => b.id !== u.id && b.id !== v.id && b.laneId === u.laneId
              && Math.abs(b.y - u.y) < 10 && finalXs[b.id] > finalXs[u.id] + 1 && finalXs[b.id] < finalXs[v.id] - 1);
            blockers.forEach(b => {
              const nextCols = nodes.map(m => finalXs[m.id]).filter(x => x > finalXs[v.id] + LE.MIN_GAP);
              const targetX = nextCols.length ? Math.min(...nextCols) : (finalXs[v.id] + LE.COL_WIDTH);
              const trialFloor = Object.assign({}, floor, { [b.id]: Math.max(floor[b.id] || 0, targetX) });
              const trialRankFloor = Object.assign({}, rankFloor, { [b.id]: Math.max(rankFloor[b.id] || 0, curRanks[v.id] + 1) });
              const trialRanks = ranksFromFloor(trialRankFloor);
              const trialXs = xPositions(best.zero, best.tight, trialFloor);
              placeNodes(trialRanks, trialXs, best.zero, best.tight);
              const s = score();
              if (s.defects <= curBest.defects && s.crossings <= curBest.crossings && s.key[1] < curBest.key[1]) {
                finalXs = trialXs;
                curRanks = trialRanks;
                Object.assign(floor, trialFloor);
                Object.assign(rankFloor, trialRankFloor);
                curBest = s;
              }
            });
          });
          best.ranks = curRanks;
        }
        // Column alignment: nodes in different lanes that land less than half a node apart (labels of different
        // widths push siblings to slightly different x) snap to the right-most of them, so they share one centre
        // line. Only ever moves nodes right, then re-propagates, so every arrow keeps at least its required room.
        {
          const SNAP = LE.NODE_W / 2;
          for (let iter = 0; iter < 8; iter++) {
            const sorted = nodes.map(n => n.id).sort((a, b) => finalXs[a] - finalXs[b]);
            let changed = false;
            let i = 0;
            while (i < sorted.length) {
              let j = i + 1;
              while (j < sorted.length && finalXs[sorted[j]] - finalXs[sorted[i]] < SNAP) j++;
              const group = sorted.slice(i, j);
              const lanesIn = new Set(group.map(id => nodeMap[id].laneId));
              // Same-lane nodes this close can only be stacked sub-rows (a row would overlap), so they align too
              if (group.length > 1 && (lanesIn.size > 1 || group.some(id => finalXs[id] !== finalXs[group[0]]))) {
                const target = Math.max(...group.map(id => finalXs[id]));
                group.forEach(id => { if (finalXs[id] < target - 0.01) { floor[id] = target; changed = true; } });
              }
              i = j;
            }
            if (!changed) break;
            finalXs = xPositions(best.zero, best.tight, floor);
          }
        }
        placeNodes(best.ranks, finalXs, best.zero, best.tight);
        if (nodes.some((n, i) => nodes.slice(i + 1).some(m => m.laneId === n.laneId && Math.abs(m.x - n.x) < LE.NODE_W
          && n.y < m.y + nodeH(m) && m.y < n.y + nodeH(n)))) {
          seatApart = true;
          placeNodes(best.ranks, finalXs, best.zero, best.tight);
        }
        // Cross-lane bend reduction (b): shift a leaf/loop-back branch blocked by a stacked sibling above/below it
        // into open left slack so its cross-lane incoming arrow drops straight in instead of jogging around the sibling.
        {
          const fwdOut = {}, fwdIn = {};
          forwardEdges.forEach(e => {
            (fwdOut[e.from] = fwdOut[e.from] || []).push(e.to);
            (fwdIn[e.to] = fwdIn[e.to] || []).push(e.from);
          });
          const MIN_SPAN = LE.NODE_W + LE.MIN_GAP;
          let curBest = score();
          const order = nodes.map(n => n.id).sort((a, b) => (
            (finalXs[a] - finalXs[b]) || ((laneIdx[nodeMap[a].laneId] || 0) - (laneIdx[nodeMap[b].laneId] || 0)) || (a < b ? -1 : a > b ? 1 : 0)
          ));
          order.forEach(id => {
            const n = nodeMap[id];
            const succ = fwdOut[id] || [], preds = fwdIn[id] || [];
            if (succ.length || preds.length !== 1) return;
            const p = nodeMap[preds[0]];
            if (!p || p.laneId === n.laneId || finalXs[id] <= finalXs[p.id] + LE.TIGHT_STEP + 1) return;
            const pAbove = (laneIdx[p.laneId] || 0) < (laneIdx[n.laneId] || 0);
            const blockedBySibling = nodes.some(m => m.id !== id && m.laneId === n.laneId
              && Math.abs(finalXs[m.id] - finalXs[id]) < LE.NODE_W
              && (pAbove ? m.y < n.y : m.y > n.y));
            if (!blockedBySibling) return;
            const target = finalXs[p.id] + LE.TIGHT_STEP;
            const sameRowClear = nodes.every(m => m.id === id || m.laneId !== n.laneId
              || Math.abs(m.y - n.y) >= LE.NODE_H + 8 || Math.abs(target - finalXs[m.id]) >= MIN_SPAN);
            const li = laneIdx[n.laneId] || 0;
            const passClear = !forwardEdges.some(e => {
              const u = nodeMap[e.from], v = nodeMap[e.to];
              if (!u || !v || u.id === id || v.id === id) return false;
              const lu = laneIdx[u.laneId] || 0, lv = laneIdx[v.laneId] || 0;
              const cx = finalXs[u.id] + LE.NODE_W / 2;
              return Math.abs(finalXs[u.id] - finalXs[v.id]) < 1 && Math.min(lu, lv) < li && li < Math.max(lu, lv)
                && target - 12 < cx && cx < target + LE.NODE_W + 12;
            });
            if (!sameRowClear || !passClear) return;
            const trialXs = Object.assign({}, finalXs, { [id]: target });
            placeNodes(best.ranks, trialXs, best.zero, best.tight);
            const s = score();
            if (s.defects <= curBest.defects && s.crossings <= curBest.crossings && s.maxX <= curBest.maxX && s.bends <= curBest.bends) {
              finalXs = trialXs;
              curBest = s;
            } else {
              placeNodes(best.ranks, finalXs, best.zero, best.tight);
            }
          });
        }

        // An end node whose predecessor is two or more lanes away cannot be entered from below/above when
        // another node sits in its column in a lane between them: the arrow would have to wrap around to the
        // node's far side. Nothing is downstream of an end node, so move it just right of the blocker: its left
        // edge lines up with the blocker's right edge (no gap), which still clears its centre column for the arrow.
        // Runs once on the final layout (not inside the search) so it never changes which layout wins.
        {
          const hasOut = new Set(edges.map(e => e.from));   // loop-backs count: only true end nodes move
          const preds = {};
          forwardEdges.forEach(e => { (preds[e.to] = preds[e.to] || []).push(e.from); });
          const SPAN = LE.NODE_W + LE.MIN_GAP;
          nodes.forEach(n => {
            if (hasOut.has(n.id)) return;
            const ln = laneIdx[n.laneId];
            const lps = (preds[n.id] || []).filter(p => nodeMap[p]).map(p => laneIdx[nodeMap[p].laneId]);
            let newX = n.x;
            nodes.forEach(m => {
              if (m === n || Math.abs(m.x - n.x) >= SPAN) return;
              const lm = laneIdx[m.laneId];
              if (lps.some(lp => Math.min(ln, lp) < lm && lm < Math.max(ln, lp))) newX = Math.max(newX, m.x + LE.NODE_W);
            });
            if (newX === n.x) return;
            if (nodes.every(m => m === n || m.laneId !== n.laneId || Math.abs(newX - m.x) >= SPAN)) n.x = newX;
          });
        }
      }

      // The view a flowchart opens in: its own "view" when it has one, else plain Boxes for a diagram with no lanes or one
      // lane (there is no who-does-what to show), else Swimlanes. Only a view that differs from this default is stored.
      const flowView = (data) => data.view || ((data.lanes || []).length < 2 ? 'boxes' : 'swimlanes');
      const flowDir = (data) => (data && data.direction) || (flowView(data || {}) === 'boxes' ? 'TB' : 'LR');

      // Entry point shared by every diagram type: lay out `data` in place (no DOM access).
      // Called by the page's Auto-Tidy button and by scripts/run_engine.mjs.
      // `opts.draft`: a trial layout the CLI only compares with others, without the final pass (finishDiagram)
      function layoutDiagram(data, opts) {
        if (flowView(data) === 'boxes') {
          // The Boxes view has its own light layout (milliseconds, where the swimlane one takes seconds on a big flow). A diagram
          // that has never had swimlane positions also gets them, so the Boxes toggle can switch back; the page lays those out
          // when the toggle is used, for a diagram that already has them.
          layoutBoxes(data);
          if ((data.nodes || []).every(n => Number.isFinite(n.x) && Number.isFinite(n.y))) return;
        }
        useDirection(data);
        if (data.swimlanes === false) normalizeSwimlanes(data);
        const lanes = data.lanes || [], nodes = data.nodes || [], edges = data.edges || [];
        const c = collapseConnectors(nodes, edges);
        runLayoutEngine(lanes, c.steps, c.edges);
        centreLooseConnectors(c.inConns);
        if (c.sats.length || c.loose.length) settleConnectors(lanes, c);
        if (!(opts && opts.draft)) finishDiagram(data);
      }

      // The final pass over a laid-out swimlane flowchart (flow-align.js); the Boxes view has none
      function finishDiagram(data) {
        if (flowView(data) !== 'boxes') alignLateSteps(data);
      }

      function settleConnectors(lanes, c) {
        // A connector that fits nowhere widens the column next to its step (the only case where one moves a step),
        // then every connector is placed again on the new layout
        const room = placeConnectors(lanes, c);
        if (room) {
          runLayoutEngine(lanes, c.steps, c.edges, room);
          centreLooseConnectors(c.inConns);
          placeConnectors(lanes, c, true);
        }
        centreLooseConnectors(c.loose);
      }

      // --- ON-PAGE CONNECTORS ---
      // A connector ("type": "connector") is a small lettered circle standing for one end of a long arrow: the flow
      // runs into circle A next to its source and continues out of circle A next to its target. Same letter = one
      // pair: one out-connector (arrows out, none in) and one or more in-connectors (arrows in, none out).
      // In-connectors stay in the layout grid as real leaf nodes (so their incoming arrows get proper grid slots,
      // label clearance, and crossing minimization), while out-connectors are removed from the grid (so they never
      // float to rank 0) and placed afterwards as satellites beside their target. Connector x/y are the circle's own
      // top-left (CONN.SIZE square), in flow terms like a step's, not a slot corner.
      // GAP: stub length without a label; LABEL_PAD: clear room on each side of a stub's label
      const CONN = { SIZE: 32, GAP: 32, GAP_ACROSS: 20, LABEL_PAD: 16, CLEAR: 16, EDGE: 4, OFF_LINE: 8, CORNER_GAP: 12, CORNER_LEG: 56,
        GAP_TIGHT: 24, LABEL_PAD_TIGHT: 6, CORNER_LEG_TIGHT: 48, ARROW: 14 };
      const isConnector = (n) => !!n && n.type === 'connector';
      const connectorLetter = (n) => String((n && n.label) || '').trim().toUpperCase();
      // A, B, ... Z without I and O (read as 1 and 0), then AA, AB, ...
      const CONNECTOR_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
      const isConnectorLetter = (s) => new RegExp(`^[${CONNECTOR_LETTERS}]+$`).test(String(s || ''));
      function nextConnectorLetter(nodes) {
        const used = new Set((nodes || []).filter(isConnector).map(connectorLetter));
        for (let i = 0; ; i++) {
          let s = '', k = i;
          if (k < CONNECTOR_LETTERS.length) s = CONNECTOR_LETTERS[k];
          else { k -= CONNECTOR_LETTERS.length; s = CONNECTOR_LETTERS[Math.floor(k / CONNECTOR_LETTERS.length) % CONNECTOR_LETTERS.length] + CONNECTOR_LETTERS[k % CONNECTOR_LETTERS.length]; }
          if (!used.has(s)) return s;
        }
      }

      // Split the diagram into what the layout sees and the connectors placed around it afterwards.
      //   steps: every node except satellite connectors (by default, in-connectors remain in steps as leaf nodes)
      //   edges: real edges between steps plus virtual ordering edges (src -> tgt) for connector-only targets
      //   sats: { node, anchor, role, stub, other } for each satellite connector placed beside its anchor afterwards
      //   inConns: in-connectors kept in steps (to be centred inside their allocated slot after runLayoutEngine)
      //   loose: connectors with arrows both in and out, or none: laid out as ordinary steps (the audit warns)
      function collapseConnectors(nodes, edges) {
        const byId = {};
        nodes.forEach(n => { byId[n.id] = n; });
        const ins = {}, outs = {};
        edges.forEach(e => {
          if (isConnector(byId[e.to])) (ins[e.to] = ins[e.to] || []).push(e);
          if (isConnector(byId[e.from])) (outs[e.from] = outs[e.from] || []).push(e);
        });
        const sats = [], satOf = {}, loose = [];
        nodes.forEach(n => {
          if (!isConnector(n)) return;
          const i = ins[n.id] || [], o = outs[n.id] || [];
          const role = i.length && !o.length ? 'in' : (o.length && !i.length ? 'out' : null);
          const stub = role === 'in' ? i[0] : role === 'out' ? o[0] : null;
          const anchor = stub && byId[role === 'in' ? stub.from : stub.to];
          if (!anchor || isConnector(anchor)) { loose.push(n); return; }
          satOf[n.id] = { node: n, anchor, role, stub, other: null, ids: new Set() };
          sats.push(satOf[n.id]);
        });
        const outOf = {};   // letter -> its out-connector (the first one, if a letter has two: the audit warns)
        sats.forEach(s => { if (s.role === 'out' && !outOf[connectorLetter(s.node)]) outOf[connectorLetter(s.node)] = s; });
        const flat = [];
        const virtual = new Set();
        edges.forEach(e => {
          const si = satOf[e.to];
          if (si) {
            const so = outOf[connectorLetter(si.node)];
            if (!so) return;
            outs[so.node.id].forEach((o, k) => {
              if (!byId[o.to] || isConnector(byId[o.to])) return;
              const v = { id: k ? `${e.id}~${o.id}` : e.id, from: e.from, to: o.to, label: e.label || '' };
              if (e.feedback) v.feedback = true;
              flat.push(v);
              si.ids.add(v.id); so.ids.add(v.id);
              virtual.add(v.id);
              if (!si.other) si.other = o.to;
              if (!so.other) so.other = e.from;
            });
            return;
          }
          if (satOf[e.from]) return;
          flat.push(e);
        });
        return { steps: nodes.filter(n => !satOf[n.id]), edges: flat, sats, inConns: [], loose, virtual };
      }

      // Auto layout off: steps stay where they are; only the connectors are placed beside them (lane heights as drawn)
      function placeConnectorsInPlace(data) {
        useDirection(data);
        const c = collapseConnectors(data.nodes || [], data.edges || []);
        if (c.sats.length) placeConnectors(data.lanes || [], c, true);
      }

      // A loose or grid-placed connector was laid out in a step's slot: centre its circle there
      function centreLooseConnectors(loose) {
        loose.forEach(n => {
          n.x = (n.x || 0) + Math.round((LE.NODE_W - CONN.SIZE) / 2);
          n.y = (n.y || 0) + Math.round((LE.NODE_H - CONN.SIZE) / 2);
        });
      }

      // Place each satellite beside its step, in that step's lane. Sides, in flow terms: 'after' / 'before' along the
      // flow, 'far' / 'near' across it (toward later / earlier lanes). Tried in order of preference:
      //   - an out-connector: 'before' when free and clear, then across toward the source's lane, then the other
      //     across side; never 'after' on an 'end' node
      //   - an in-connector (in-place mode): 'after' (or across first on a loop-back), then across, then 'before'
      // then the same along-the-flow sides moved just off the step's centre line (beside an arrow leaving straight).
      // A side already used by one of the step's own arrows is taken only when no free side fits. A spot fits when it
      // stays inside the lane, keeps CLEAR from every step and connector and does not sit on a straight arrow. When
      // none fits: with `final`, the first candidate is taken anyway; otherwise the column next to the step is widened
      // (returned as `room` for runLayoutEngine) and the caller places every connector again.
      function placeConnectors(lanes, c, final) {
        const S = CONN.SIZE;
        const laneIdx = {}, laneTop = {}, laneH = {};
        let top = 0;
        lanes.forEach((l, i) => { laneIdx[l.id] = i; laneTop[l.id] = top; laneH[l.id] = l.height || LE.LANE_MIN; top += laneH[l.id]; });
        const nodeH = n => (n.type === 'decision' ? LE.DEC_H : LE.NODE_H);
        const box = n => isConnector(n)
          ? { x: n.x || 0, y: (laneTop[n.laneId] || 0) + (n.y || 0), w: S, h: S }
          : { x: n.x || 0, y: (laneTop[n.laneId] || 0) + (n.y || 0), w: LE.NODE_W, h: nodeH(n) };
        const byId = {};
        c.steps.forEach(n => { byId[n.id] = n; });
        const real = c.edges.filter(e => !c.virtual.has(e.id) && byId[e.from] && byId[e.to]);

        // The side of step `id` an arrow to or from step `o` uses (roughly where the router takes it)
        const sideFor = (id, o, out) => {
          const n = byId[id], m = byId[o];
          const ln = laneIdx[n.laneId], lm = laneIdx[m.laneId];
          const across = lm > ln ? 'far' : 'near';
          if (ln === lm) {
            if (Math.abs(m.x - n.x) < 30) return m.y > n.y ? 'far' : 'near';
            return (m.x > n.x + 1) === out ? (out ? 'after' : 'before') : 'far';
          }
          if (Math.abs(m.x - n.x) < 30) return across;
          // An arrow arriving from a step in another lane whose end is well past that step's edge runs along the
          // source row and enters across, facing the source's lane (the router's one-bend entry)
          if (!out && n.x > m.x + LE.NODE_W + 24) return across;
          return out ? (m.x > n.x ? 'after' : across) : (m.x < n.x ? 'before' : across);
        };

        // Straight arrows (and final 'before' entry segments) between steps (including in-connectors):
        // a satellite connector must not sit on one
        const segs = [];
        real.forEach(e => {
          const a = box(byId[e.from]), b = box(byId[e.to]);
          const acx = a.x + a.w / 2, acy = a.y + a.h / 2, bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
          if (Math.abs(acy - bcy) < 2) {
            const [l, r] = acx < bcx ? [a, b] : [b, a];
            segs.push({ x: l.x + l.w, y: acy - 1, w: r.x - l.x - l.w, h: 2 });
          } else if (Math.abs(acx - bcx) < 2) {
            const [t, d] = acy < bcy ? [a, b] : [b, a];
            segs.push({ x: acx - 1, y: t.y + t.h, w: 2, h: d.y - t.y - t.h });
          } else if (b.x > a.x + a.w && sideFor(e.to, e.from, false) === 'before') {
            const mx = a.x + a.w + (b.x - a.x - a.w) / 2;
            segs.push({ x: mx, y: bcy - 1, w: b.x - mx, h: 2 });
          }
        });

        const used = {};
        const use = (id, side) => { (used[id] = used[id] || new Set()).add(side); };
        const branchSides = {};   // decision id -> sides its outgoing branches take
        real.forEach(e => {
          if (e.from === e.to) return;
          let out = sideFor(e.from, e.to, true);
          // A decision gives each branch its own side: a second branch toward a side already taken by a branch
          // leaves across, toward its target's lane (as the router draws it)
          if (byId[e.from].type === 'decision') {
            const taken = branchSides[e.from] = branchSides[e.from] || new Set();
            if (taken.has(out) && (out === 'after' || out === 'before')) {
              const ln = laneIdx[byId[e.from].laneId], lm = laneIdx[byId[e.to].laneId];
              if (lm !== ln) out = lm > ln ? 'far' : 'near';
            }
            taken.add(out);
          }
          use(e.from, out);
          use(e.to, sideFor(e.to, e.from, false));
        });

        // Gap between the step and the circle: room for the stub's label when it has one. The label sits on the
        // stub: along a screen-vertical stub it needs its height, along a horizontal one its width. `compact`: the
        // tight spacing tried only where the comfortable one fits nowhere (before any column is widened).
        const gapFor = (s, alongFlow, compact) => {
          const t = String(s.stub.label || '').trim();
          if (!t) return alongFlow ? (compact ? CONN.GAP_TIGHT : CONN.GAP) : CONN.GAP_ACROSS;
          const w = Math.min(Math.max(40, t.length * FONT_M.edgeWrap + 18), LE.LABEL_MAX_W);
          const lines = Math.ceil((t.length * FONT_M.edgeWrap + 18) / LE.LABEL_MAX_W);
          const vertical = alongFlow ? LE.LABEL_ACROSS : !LE.LABEL_ACROSS;
          return (vertical ? 24 + 18 * (Math.min(lines, 3) - 1) : w) + 2 * (compact ? CONN.LABEL_PAD_TIGHT : CONN.LABEL_PAD) + CONN.ARROW;
        };
        // Across-the-flow distance between a step's edge and a corner circle: the label sits centred on the stub's
        // leg, so its half extent across the flow (its width in TB, its height in LR) must clear the step
        const cornerGap = (s) => {
          const t = String(s.stub.label || '').trim();
          if (!t || !LE.LABEL_ACROSS) return CONN.CORNER_GAP;
          const w = Math.min(Math.max(40, t.length * FONT_M.edgeWrap + 18), LE.LABEL_MAX_W);
          return Math.max(CONN.CORNER_GAP, Math.ceil(w / 2 - S / 2) + 4);
        };
        // Top-left of the circle on `side` of box a, `gap` away. `off` ('far' / 'near') moves an along-the-flow spot just
        // off the step's centre line, so it clears an arrow leaving that side straight.
        const spot = (a, side, gap, off, offLine = CONN.OFF_LINE) => {
          const cx = a.x + a.w / 2 - S / 2, mid = a.y + a.h / 2;
          const y = off === 'far' ? mid + offLine : off === 'near' ? mid - offLine - S : mid - S / 2;
          if (side === 'after') return { x: a.x + a.w + gap, y };
          if (side === 'before') return { x: a.x - gap - S, y };
          if (side === 'far') return { x: cx, y: a.y + a.h + gap };
          return { x: cx, y: a.y - gap - S };
        };

        const placed = [];
        const hitBox = (p, b, pad) => p.x < b.x + b.w + pad && p.x + S + pad > b.x && p.y < b.y + b.h + pad && p.y + S + pad > b.y;
        // `ownPad`: clearance from the connector's own step (a corner spot sits closer to it than to anything else)
        const fits = (s, p, ownPad = CONN.CLEAR) => {
          const lt = laneTop[s.anchor.laneId] || 0, lh = laneH[s.anchor.laneId] || LE.LANE_MIN;
          if (p.y < lt + CONN.EDGE || p.y + S > lt + lh - CONN.EDGE || p.x < 8) return false;
          return !c.steps.some(n => hitBox(p, box(n), n === s.anchor ? ownPad : CONN.CLEAR)) && !placed.some(b => hitBox(p, b, CONN.CLEAR)) && !segs.some(g => hitBox(p, g, 4));
        };
        const noOverlap = (s, p, pad = 0, inLane = true) => {
          const lt = laneTop[s.anchor.laneId] || 0, lh = laneH[s.anchor.laneId] || LE.LANE_MIN;
          if (p.x < 8) return false;
          if (inLane && (p.y < lt + CONN.EDGE || p.y + S > lt + lh - CONN.EDGE)) return false;
          return !c.steps.some(n => hitBox(p, box(n), pad)) && !placed.some(b => hitBox(p, b, pad));
        };

        let room = null;
        c.sats.forEach(s => {
          const a = box(s.anchor), id = s.anchor.id;
          const other = s.other && byId[s.other];
          const back = other && (s.role === 'in' ? other.x <= s.anchor.x : other.x >= s.anchor.x);
          const lo = other ? laneIdx[other.laneId] : undefined, la = laneIdx[s.anchor.laneId];
          const toward = lo === undefined || lo === la ? ['far', 'near'] : (lo > la ? ['far', 'near'] : ['near', 'far']);
          const facing = s.role === 'in' ? 'after' : 'before', away = s.role === 'in' ? 'before' : 'after';
          const noAway = (s.role === 'out' && s.anchor.type === 'end') || (s.role === 'in' && !back);
          const alongSides = noAway ? [facing] : [facing, away];
          const sides = back
            ? (noAway ? [...toward, facing] : [...toward, facing, away])
            : (noAway ? [facing, ...toward] : [facing, ...toward, away]);
          const cands = sides.map(side => ({ side, off: null }));
          // Corner spots: just across the step's edge, moved along the flow toward the other end. The stub leaves
          // the step's top/bottom and turns along the flow into the circle (its label on that leg), all inside the
          // step's own column, so it needs no wider column. Tried before the spots off the centre line.
          toward.forEach(side => cands.push({ side, corner: facing }));
          alongSides.forEach(side => toward.forEach(off => cands.push({ side, off })));
          const at = (k) => {
            if (k.corner) {
              const cg = cornerGap(s);
              const hasLabel = !!String(s.stub.label || '').trim();
              // Long enough for the stub's label + arrowhead on that leg, and strictly longer than the across-flow leg
              // (cg + S/2) so the router puts the label on the along-flow leg instead of the short across-flow stub
              const leg = Math.max(k.compact ? CONN.CORNER_LEG_TIGHT : CONN.CORNER_LEG, hasLabel ? Math.max(gapFor(s, true, k.compact), cg + S / 2 + 8) : 0);
              const x = k.corner === 'after' ? a.x + a.w / 2 + leg : a.x + a.w / 2 - leg - S;
              const y = k.side === 'far' ? a.y + a.h + cg : a.y - cg - S;
              return { x: Math.round(x), y: Math.round(y) };
            }
            const along = k.side === 'after' || k.side === 'before';
            const offLine = (LE.LABEL_ACROSS && k.off && String(s.stub.label || '').trim()) ? 28 : CONN.OFF_LINE;
            const p = spot(a, k.side, gapFor(s, along, k.compact), k.off, offLine);
            return { x: Math.round(p.x), y: Math.round(p.y) };
          };
          const ok = (k) => fits(s, at(k), k.corner ? cornerGap(s) - 2 : CONN.CLEAR);
          const free = (k) => !(used[id] && used[id].has(k.side));
          // Comfortable spacing first (a free side, then any side), then the same spots with tight spacing
          const tight = cands.map(k => ({ ...k, compact: true }));
          let pick = cands.find(k => free(k) && ok(k)) || tight.find(k => free(k) && ok(k));
          // No free side: a stub that leaves through a side another arrow uses shares that arrow's first stretch, so
          // a labelled stub's label and the other arrow's label compete for one gap. Widen the column (below) so both
          // fit, as when the connector fits nowhere. An unlabelled stub just takes the used side.
          const crowded = !pick && !!String(s.stub.label || '').trim();
          pick = pick || cands.find(ok) || tight.find(ok);
          let p;
          if (!pick || crowded) {
            if (!final) {
              // Widen the column on the preferred side along the flow
              const side = sides.find(x => x === 'after' || x === 'before');
              room = room || { after: {}, before: {} };
              room[side][id] = Math.max(room[side][id] || 0, gapFor(s, true, true) + S + CONN.CLEAR);
            }
            if (pick) {
              p = at(pick);
            } else {
              // Search additional offsets (beside existing connectors, opposite corners, stepped further out) so a
              // fallback never collides with already-placed connectors or steps
              const hasLabel = !!String(s.stub.label || '').trim();
              const step = S + CONN.CLEAR;
              const lateralStep = (LE.LABEL_ACROSS && hasLabel) ? Math.max(step, S + 48) : step;
              const mid = a.y + a.h / 2;
              const extras = [];
              [false, true].forEach(compact => {
                alongSides.forEach(side => {
                  const base = spot(a, side, gapFor(s, true, compact), null);
                  const dirX = side === 'after' ? 1 : -1;
                  for (let m = 1; m <= 3; m++) {
                    toward.forEach(dir => {
                      const y = dir === 'far'
                        ? mid + S / 2 + (lateralStep - S) + (m - 1) * lateralStep
                        : mid - S / 2 - (lateralStep - S) - S - (m - 1) * lateralStep;
                      extras.push({ side, p: { x: Math.round(base.x), y: Math.round(y) } });
                    });
                  }
                  if (LE.LABEL_ACROSS && hasLabel) {
                    for (let m = 1; m <= 3; m++) {
                      const sx = Math.round(base.x + dirX * m * (S + 36));
                      extras.push({ side, p: { x: sx, y: Math.round(mid - S / 2) } });
                      toward.forEach(dir => {
                        const y = dir === 'far' ? mid + S / 2 + CONN.CLEAR : mid - S / 2 - CONN.CLEAR - S;
                        extras.push({ side, p: { x: sx, y: Math.round(y) } });
                      });
                    }
                  }
                });
                if (!noAway) {
                  toward.forEach(side => extras.push({ side, p: at({ side, corner: away, compact }) }));
                }
                sides.forEach(side => {
                  const along = side === 'after' || side === 'before';
                  const g0 = gapFor(s, along, compact);
                  for (let m = 1; m <= 4; m++) {
                    const q = spot(a, side, g0 + m * step, null);
                    extras.push({ side, p: { x: Math.round(q.x), y: Math.round(q.y) } });
                  }
                });
              });
              const all = [...cands, ...tight].map(k => ({ side: k.side, p: at(k) })).concat(extras);
              const fb = extras.find(e => fits(s, e.p, CONN.CLEAR))
                || all.find(e => noOverlap(s, e.p, 4, true))
                || all.find(e => noOverlap(s, e.p, 0, true))
                || all.find(e => noOverlap(s, e.p, 0, false))
                || { side: tight[0].side, p: at(tight[0]) };
              pick = { side: fb.side };
              p = fb.p;
            }
          } else {
            p = at(pick);
          }
          use(id, pick.side);
          placed.push({ x: p.x, y: p.y, w: S, h: S });
          s.node.laneId = s.anchor.laneId;
          s.node.x = p.x;
          s.node.y = p.y - (laneTop[s.anchor.laneId] || 0);
        });
        return room;
      }

      // No-swimlane mode ("swimlanes": false): the diagram still holds exactly one (hidden) lane, so ranking,
      // routing and dragging work unchanged. Creates it when missing and moves stray nodes onto it.
      function normalizeSwimlanes(data) {
        if (!Array.isArray(data.lanes) || !data.lanes.length) {
          data.lanes = [{ id: 'lane-main', name: 'Process', color: '1', icon: 'users' }];
        }
        const ids = new Set(data.lanes.map(l => l.id));
        (data.nodes || []).forEach(n => { if (!ids.has(n.laneId)) n.laneId = data.lanes[0].id; });
      }

      // --- BOXES VIEW ---
      // The same flowchart drawn as plain boxes joined by curved arrows ("view": "boxes"; the Boxes toggle). No lanes, no
      // classic shapes (a decision keeps its diamond), no connectors. It has its own light layout and router, both pure
      // (no DOM) and both working in flow terms: `a` runs along the flow, `c` across it (LR: a = x, c = y; TB: a = y, c = x).
      //   layoutBoxes(data)  ranks the steps (longest path, loop-backs ignored), orders each rank (barycentre sweeps), and
      //                      writes each step's top-left to n.bx / n.by. Arrows that skip ranks reserve a lane (a dummy).
      //   routeBoxes(data)   reads n.bx / n.by (so it also routes after a drag): { boxes, routes, bounds }.
      //   boxSize(n)         the size a step is drawn at, estimated from its text (the page draws exactly this).
      const BX = { CHAR_W: 7.6, LINE_H: 20, WRAP: 24, WRAP_DEC: 14, PAD_X: 20, PAD_Y: 12, MIN_W: 72, MIN_H: 40, DOT: 24,
        GAP_A: 72, GAP_C: 32, GAP_D: 10, DUMMY: 16, LABEL_CHAR: 6.8, LABEL_PAD: 16, CLEAR: 10,
        ARC_BASE: 24, ARC_STEP: 14, MARGIN: 40, STRAIGHT_EDGE: 10 };
      const boxDot = (n) => (n.type === 'start' || n.type === 'end') && !String(n.label || '').trim();
      const up4 = (v) => Math.ceil(v / 4) * 4;
      // The lines a step's label is drawn in (a diamond holds less text per line)
      function boxLines(n) {
        const wrap = n.type === 'decision' ? BX.WRAP_DEC : BX.WRAP, lines = [];
        let cur = '';
        String(n.label || '').trim().split(/\s+/).filter(Boolean).forEach(w => {
          if (cur && (cur + ' ' + w).length > wrap) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
        });
        if (cur) lines.push(cur);
        return lines.length ? lines : [''];
      }
      function boxSize(n) {
        if (boxDot(n)) return { w: BX.DOT, h: BX.DOT };
        const lines = boxLines(n), tw = Math.max(...lines.map(l => l.length)) * BX.CHAR_W;
        if (n.type === 'decision') return { w: up4(Math.max(120, tw * 1.7 + 36)), h: up4(Math.max(76, lines.length * BX.LINE_H * 1.7 + 34)) };
        return { w: up4(Math.max(BX.MIN_W, tw + 2 * BX.PAD_X)), h: up4(Math.max(BX.MIN_H, lines.length * BX.LINE_H + 2 * BX.PAD_Y)) };
      }
      // The steps and arrows the view draws: connector circles are folded into plain arrows
      function boxSteps(data) {
        const c = collapseConnectors(data.nodes || [], data.edges || []);
        const steps = c.steps.filter(n => !isConnector(n));
        const ids = new Set(steps.map(n => n.id));
        return { steps, edges: c.edges.filter(e => ids.has(e.from) && ids.has(e.to)) };
      }
      // Longest-path ranks; an arrow that closes a cycle (or is marked "feedback") is a loop-back and takes no part
      function boxRanks(steps, edges) {
        const out = {}, rank = {}, indeg = {}, state = {}, back = new Set();
        steps.forEach(n => { out[n.id] = []; rank[n.id] = 0; indeg[n.id] = 0; });
        edges.forEach(e => { if (e.from !== e.to) { out[e.from].push(e); indeg[e.to]++; } });
        const visit = (id) => {
          state[id] = 1;
          out[id].forEach(e => {
            if (e.feedback) { back.add(e.id); return; }
            if (state[e.to] === 1) back.add(e.id); else if (!state[e.to]) visit(e.to);
          });
          state[id] = 2;
        };
        steps.filter(n => !indeg[n.id]).concat(steps).forEach(n => { if (!state[n.id]) visit(n.id); });
        const fwd = edges.filter(e => e.from !== e.to && !back.has(e.id));
        const ind = {}, outF = {};
        steps.forEach(n => { ind[n.id] = 0; outF[n.id] = []; });
        fwd.forEach(e => { ind[e.to]++; outF[e.from].push(e); });
        const queue = steps.filter(n => !ind[n.id]).map(n => n.id);
        for (let k = 0; k < queue.length; k++) {
          outF[queue[k]].forEach(e => {
            rank[e.to] = Math.max(rank[e.to], rank[queue[k]] + 1);
            if (!--ind[e.to]) queue.push(e.to);
          });
        }
        return { rank, back, fwd };
      }

      function layoutBoxes(data) {
        const { steps, edges } = boxSteps(data);
        if (!steps.length) return;
        const tb = flowDir(data) === 'TB';
        const { rank, back, fwd } = boxRanks(steps, edges);
        const items = {}, layers = [], up = {}, down = {};
        const put = (it) => { items[it.id] = it; (layers[it.r] = layers[it.r] || []).push(it); up[it.id] = []; down[it.id] = []; };
        steps.forEach(n => { const s = boxSize(n); put({ id: n.id, r: rank[n.id], la: tb ? s.h : s.w, lc: tb ? s.w : s.h }); });
        const link = (u, l) => { down[u].push(l); up[l].push(u); };
        fwd.forEach(e => {
          let prev = e.from;
          for (let r = rank[e.from] + 1; r < rank[e.to]; r++) {
            const id = `~${e.id}~${r}`;
            put({ id, r, la: 0, lc: BX.DUMMY, dummy: true });
            link(prev, id);
            prev = id;
          }
          link(prev, e.to);
        });
        // Order each rank: a few barycentre sweeps
        const pos = {};
        const reindex = (L) => L.forEach((it, i) => { pos[it.id] = i; });
        layers.forEach(reindex);
        const sweep = (downward) => {
          const rs = layers.map((_, i) => i);
          (downward ? rs.slice(1) : rs.slice(0, -1).reverse()).forEach(r => {
            const L = layers[r], nb = downward ? up : down;
            const bary = {};
            L.forEach(it => { const ns = nb[it.id]; bary[it.id] = ns.length ? ns.reduce((s, id) => s + pos[id], 0) / ns.length : pos[it.id]; });
            L.sort((x, y) => (bary[x.id] - bary[y.id]) || (pos[x.id] - pos[y.id]));
            reindex(L);
          });
        };
        for (let k = 0; k < 2; k++) { sweep(true); sweep(false); }
        // Across: stack each rank centred on 0, then pull every box towards its neighbours without overlap
        const cc = {};
        const sep = (x, y) => (x.lc + y.lc) / 2 + (x.dummy || y.dummy ? BX.GAP_D : BX.GAP_C);
        layers.forEach(L => {
          let c = 0;
          L.forEach((it, i) => { if (i) c += sep(L[i - 1], it); cc[it.id] = c; });
          L.forEach(it => { cc[it.id] -= c / 2; });
        });
        const settle = (downward) => {
          const rs = layers.map((_, i) => i);
          (downward ? rs.slice(1) : rs.slice(0, -1).reverse()).forEach(r => {
            const L = layers[r], nb = downward ? up : down;
            const want = L.map(it => { const ns = nb[it.id]; return ns.length ? ns.reduce((s, id) => s + cc[id], 0) / ns.length : cc[it.id]; });
            const f = [], b = [];
            L.forEach((it, i) => { f[i] = i ? Math.max(want[i], f[i - 1] + sep(L[i - 1], it)) : want[i]; });
            for (let i = L.length - 1; i >= 0; i--) b[i] = i < L.length - 1 ? Math.min(want[i], b[i + 1] - sep(L[i], L[i + 1])) : want[i];
            L.forEach((it, i) => { cc[it.id] = (f[i] + b[i]) / 2; });
          });
        };
        for (let k = 0; k < 3; k++) { settle(true); settle(false); }
        // Along: each rank as deep as its biggest box, with room after it for the labels of the arrows that leave it
        const labelAlong = (e) => (tb ? 22 : String(e.label || '').length * BX.LABEL_CHAR + BX.LABEL_PAD);
        const maxLa = layers.map(L => Math.max(0, ...L.map(it => it.la)));
        const gap = layers.map((L, r) => Math.max(BX.GAP_A, ...fwd.filter(e => rank[e.from] === r && e.label).map(e => labelAlong(e) + 36)));
        const aAt = [];
        let a = 0;
        layers.forEach((L, r) => { aAt[r] = a; a += maxLa[r] + gap[r]; });
        const minC = Math.min(...steps.map(n => cc[n.id] - items[n.id].lc / 2));
        steps.forEach(n => {
          const it = items[n.id];
          const a0 = aAt[it.r] + (maxLa[it.r] - it.la) / 2 + BX.MARGIN, c0 = cc[n.id] - it.lc / 2 - minC + BX.MARGIN;
          n.bx = Math.round(tb ? c0 : a0);
          n.by = Math.round(tb ? a0 : c0);
        });
      }

      // Arrows: ERD-style single cubic Beziers leaving each box side at right angles (straight when aligned; a loop-back
      // arcs over the top / left in TB). When a direct curve hits an intermediate box, try clean single-cubic detours
      // across the four box sides (C-arc, L-curve, or shifted S-curve) before falling back to a merged corridor.
      function routeBoxes(data) {
        const { steps, edges } = boxSteps(data);
        const tb = flowDir(data) === 'TB';
        const box = {}, boxes = {};
        steps.forEach(n => {
          const s = boxSize(n), x = typeof n.bx === 'number' ? n.bx : 0, y = typeof n.by === 'number' ? n.by : 0;
          const o = tb ? { aS: y, la: s.h, cS: x, lc: s.w } : { aS: x, la: s.w, cS: y, lc: s.h };
          o.aE = o.aS + o.la; o.cE = o.cS + o.lc; o.ca = o.aS + o.la / 2; o.cc = o.cS + o.lc / 2; o.dec = n.type === 'decision'; o.id = n.id;
          box[n.id] = o;
          boxes[n.id] = { x, y, w: s.w, h: s.h };
        });
        const rec = {};
        const live = edges.filter(e => box[e.from] && box[e.to]);
        live.forEach(e => {
          const A = box[e.from], B = box[e.to];
          let kind, sa, sb;
          if (A === B) { kind = 'back'; sa = sb = 'lo'; }
          else if (B.aS - A.aE >= 8) { kind = 'fwd'; sa = 'after'; sb = 'before'; }
          else if (A.aS - B.aE >= 8) { kind = 'back'; sa = sb = 'lo'; }
          else { kind = 'cross'; if (B.cc >= A.cc) { sa = 'hi'; sb = 'lo'; } else { sa = 'lo'; sb = 'hi'; } }
          rec[e.id] = { e, A, B, kind, sa, sb, wps: [] };
        });
        const lim = (o) => (o.dec ? 0.5 : 0.8);
        // A diamond's side is its slanted edge: an arrow offset from the middle meets it nearer the centre
        const portAt = (o, side, t) => {
          t *= lim(o);
          const ac = Math.abs(t);
          if (side === 'after') return [o.aE - (o.dec ? (o.la / 2) * ac : 0), o.cc + t * o.lc / 2];
          if (side === 'before') return [o.aS + (o.dec ? (o.la / 2) * ac : 0), o.cc + t * o.lc / 2];
          if (side === 'lo') return [o.ca + t * o.la / 2, o.cS + (o.dec ? (o.lc / 2) * ac : 0)];
          return [o.ca + t * o.la / 2, o.cE - (o.dec ? (o.lc / 2) * ac : 0)];
        };
        const portAtC = (o, side, c) => {   // after / before side at an absolute cross position
          const tt = Math.min(1, Math.abs(c - o.cc) / (o.lc / 2));
          const inset = o.dec ? (o.la / 2) * tt : 0;
          return [side === 'after' ? o.aE - inset : o.aS + inset, c];
        };
        const assignPorts = () => {
          const ports = {};
          live.forEach(e => {
            const r = rec[e.id];
            (ports[`${r.A.id}|${r.sa}`] = ports[`${r.A.id}|${r.sa}`] || []).push({ id: e.id, end: 'from', other: r.B });
            (ports[`${r.B.id}|${r.sb}`] = ports[`${r.B.id}|${r.sb}`] || []).push({ id: e.id, end: 'to', other: r.A });
          });
          Object.keys(ports).forEach(k => {
            const side = k.split('|')[1], list = ports[k];
            if (side === 'after' || side === 'before') list.sort((p, q) => p.other.cc - q.other.cc || String(p.id).localeCompare(String(q.id)));
            else list.sort((p, q) => p.other.ca - q.other.ca || String(p.id).localeCompare(String(q.id)));
            list.forEach((p, i) => {
              rec[p.id][p.end === 'from' ? 'ta' : 'tb'] = list.length === 1 ? 0 : ((i + 1) / (list.length + 1)) * 2 - 1;
              rec[p.id][p.end === 'from' ? 'na' : 'nb'] = list.length;
            });
          });
          live.forEach(e => {
            const r = rec[e.id];
            if (r.straight) return;
            r.p0 = portAt(r.A, r.sa, r.ta);
            r.p1 = portAt(r.B, r.sb, r.tb);
          });
        };
        assignPorts();

        const NORM = { after: [1, 0], before: [-1, 0], lo: [0, -1], hi: [0, 1] };
        const erdK = (p0, p1) => Math.min(160, Math.max(40, Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 2.5));
        const erdCurve = (p0, sa, k1, p1, sb, k2) => {
          const na = NORM[sa], nb = NORM[sb];
          return [p0, [p0[0] + na[0] * k1, p0[1] + na[1] * k1], [p1[0] + nb[0] * k2, p1[1] + nb[1] * k2], p1];
        };
        const cubic = (p0, c1, c2, p1, t) => {
          const u = 1 - t;
          return [0, 1].map(i => u * u * u * p0[i] + 3 * u * u * t * c1[i] + 3 * u * t * t * c2[i] + t * t * t * p1[i]);
        };
        const sCurve = (p, q) => { const m = (p[0] + q[0]) / 2; return [p, [m, p[1]], [m, q[1]], q]; };
        const sampleSeg = (s, n = 24) => {
          const pts = [];
          for (let k = 0; k <= n; k++) pts.push(cubic(s[0], s[1], s[2], s[3], k / n));
          return pts;
        };
        const sample = (knots, n = 24) => {
          const pts = [];
          for (let i = 0; i + 1 < knots.length; i++) { const s = sCurve(knots[i], knots[i + 1]); for (let k = 0; k <= n; k++) pts.push(cubic(s[0], s[1], s[2], s[3], k / n)); }
          return pts;
        };
        const hitBox = (pts, o, pad = BX.CLEAR) => pts.some(p => p[0] > o.aS - pad && p[0] < o.aE + pad && p[1] > o.cS - pad && p[1] < o.cE + pad);
        const hitsAny = (pts, r, pad = BX.CLEAR) => all.some(o => o !== r.A && o !== r.B && hitBox(pts, o, pad));
        const all = Object.values(box);

        // ERD-style single-cubic search across box sides (after/before/lo/hi) and handle lengths (k1, k2)
        const findClearErd = (r, lockSides) => {
          const crossPref = r.B.cc >= r.A.cc ? 'hi' : 'lo';
          const crossOpp = crossPref === 'hi' ? 'lo' : 'hi';
          const pairs = lockSides
            ? [{ sa: r.sa, sb: r.sb, pen: 0 }]
            : [
                { sa: 'after', sb: 'before', pen: 0 },
                { sa: 'after', sb: crossOpp, pen: 1 },
                { sa: crossPref, sb: 'before', pen: 1 },
                { sa: 'lo', sb: 'lo', pen: 1.5 },
                { sa: 'hi', sb: 'hi', pen: 1.5 },
                { sa: 'after', sb: crossPref, pen: 2 },
                { sa: crossOpp, sb: 'before', pen: 2 },
                { sa: crossPref, sb: crossOpp, pen: 2.5 },
              ];
          let best = null;
          for (let pi = 0; pi < pairs.length; pi++) {
            const { sa, sb, pen } = pairs[pi];
            if (best && pen > best.pen + 1.5) continue;
            const p0 = (lockSides || sa === r.sa) ? r.p0 : portAt(r.A, sa, 0);
            const p1 = (lockSides || sb === r.sb) ? r.p1 : portAt(r.B, sb, 0);
            const kDef = erdK(p0, p1);
            const da = Math.abs(p1[0] - p0[0]), dc = Math.abs(p1[1] - p0[1]);
            const ks = [];
            if (sa === sb) {
              const dir = sa === 'hi' ? 1 : -1;
              const base = sa === 'hi' ? Math.max(p0[1], p1[1]) : Math.min(p0[1], p1[1]);
              [48, 84, 128, 180, 240, 320, 420].forEach(d => {
                const out = base + dir * d;
                ks.push([Math.abs(out - p0[1]), Math.abs(out - p1[1])]);
              });
            } else if ((sa === 'after' || sa === 'before') !== (sb === 'after' || sb === 'before')) {
              const b1 = (sa === 'after' || sa === 'before') ? da : dc;
              const b2 = (sb === 'after' || sb === 'before') ? da : dc;
              [[0.55, 0.55], [0.75, 0.45], [0.45, 0.75], [0.95, 0.3], [0.3, 0.95], [1.1, 1.1]].forEach(([f1, f2]) => {
                ks.push([Math.min(520, Math.max(36, b1 * f1)), Math.min(520, Math.max(36, b2 * f2))]);
              });
            } else {
              const big = Math.min(560, Math.max(200, da * 0.85));
              [[kDef, kDef], [da * 0.65, da * 0.35], [da * 0.35, da * 0.65], [da * 0.8, da * 0.2], [da * 0.2, da * 0.8], [40, big], [big, 40]]
                .forEach(pair => ks.push(pair));
            }
            for (let ki = 0; ki < ks.length; ki++) {
              const k1 = ks[ki][0], k2 = ks[ki][1];
              const c = erdCurve(p0, sa, k1, p1, sb, k2);
              const pts = sampleSeg(c, 32);
              if (hitsAny(pts, r, BX.CLEAR)) continue;
              const len = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) + Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]) + Math.hypot(c[3][0] - c[2][0], c[3][1] - c[2][1]);
              if (!best || pen < best.pen - 0.1 || (Math.abs(pen - best.pen) <= 0.1 && len < best.len)) {
                best = { sa, sb, k1, k2, pen, len, c };
              }
            }
          }
          return best;
        };

        let sidesChanged = false;
        const needCorridor = [];
        live.forEach(e => {
          const r = rec[e.id];
          if (r.kind !== 'fwd') return;
          const between = all.filter(o => o !== r.A && o !== r.B && o.ca > r.p0[0] && o.ca < r.p1[0]);
          // Both ends alone on their side and the boxes overlap across the flow: one straight line
          if (r.na === 1 && r.nb === 1) {
            const span = (o) => (o.dec ? [o.cc - 3, o.cc + 3] : [o.cS + BX.STRAIGHT_EDGE, o.cE - BX.STRAIGHT_EDGE]);
            const lo = Math.max(span(r.A)[0], span(r.B)[0]), hi = Math.min(span(r.A)[1], span(r.B)[1]);
            if (lo <= hi) {
              const c = Math.min(hi, Math.max(lo, (r.A.cc + r.B.cc) / 2));
              const line = [[r.A.aE, c], [r.B.aS, c]];
              const lp = []; for (let k = 0; k <= 30; k++) lp.push([line[0][0] + (line[1][0] - line[0][0]) * k / 30, c]);
              if (!between.some(o => hitBox(lp, o))) { r.p0 = portAtC(r.A, 'after', c); r.p1 = portAtC(r.B, 'before', c); r.straight = true; return; }
            }
          }
          const kDef = erdK(r.p0, r.p1);
          const defCurve = erdCurve(r.p0, r.sa, kDef, r.p1, r.sb, kDef);
          if (!hitsAny(sampleSeg(defCurve, 28), r)) {
            r.k1 = kDef; r.k2 = kDef;
            return;
          }
          const pick = findClearErd(r, false);
          if (pick) {
            if (pick.sa !== r.sa || pick.sb !== r.sb) sidesChanged = true;
            r.sa = pick.sa; r.sb = pick.sb; r.k1 = pick.k1; r.k2 = pick.k2; r.alt = true;
            return;
          }
          needCorridor.push(r);
        });

        if (sidesChanged) {
          assignPorts();
          live.forEach(e => {
            const r = rec[e.id];
            if (r.kind !== 'fwd' || r.straight || needCorridor.includes(r)) return;
            const k1 = r.k1 != null ? r.k1 : erdK(r.p0, r.p1);
            const k2 = r.k2 != null ? r.k2 : erdK(r.p0, r.p1);
            const c = erdCurve(r.p0, r.sa, k1, r.p1, r.sb, k2);
            if (!hitsAny(sampleSeg(c, 28), r, BX.CLEAR - 2)) {
              r.k1 = k1; r.k2 = k2;
              return;
            }
            const refined = findClearErd(r, true);
            if (refined) { r.k1 = refined.k1; r.k2 = refined.k2; return; }
            r.sa = 'after'; r.sb = 'before'; r.alt = false;
            needCorridor.push(r);
          });
          if (needCorridor.some(r => r.alt === false)) assignPorts();
        }

        // Corridor fallback only when no single ERD cubic clears every intermediate box
        const reqs = [];
        needCorridor.forEach(r => {
          const between = all.filter(o => o !== r.A && o !== r.B && o.ca > r.p0[0] && o.ca < r.p1[0]);
          const pts = sample([r.p0, r.p1]);
          const hits = between.filter(o => hitBox(pts, o));
          if (!hits.length) return;
          const allBuckets = {};
          between.forEach(o => { (allBuckets[Math.round(o.ca / 8)] = allBuckets[Math.round(o.ca / 8)] || []).push(o); });
          const buildRuns = (bucketKeys) => {
            const rankReqs = [...bucketKeys].map(bk => {
              const rep = allBuckets[bk][0];
              const layer = all.filter(o => Math.abs(o.ca - rep.ca) <= 8).sort((p, q) => p.cS - q.cS);
              const aIn = Math.min(...layer.map(o => o.aS)) - 6, aOut = Math.max(...layer.map(o => o.aE)) + 6, aMid = (aIn + aOut) / 2;
              const ref = r.p0[1] + (r.p1[1] - r.p0[1]) * ((aMid - r.p0[0]) / ((r.p1[0] - r.p0[0]) || 1));
              const gaps = [{ lo: -Infinity, hi: layer[0].cS }];
              for (let i = 0; i + 1 < layer.length; i++) if (layer[i + 1].cS - layer[i].cE >= 2 * BX.CLEAR + 4) gaps.push({ lo: layer[i].cE, hi: layer[i + 1].cS });
              gaps.push({ lo: layer[layer.length - 1].cE, hi: Infinity });
              let best = null, bestD = Infinity;
              gaps.forEach((g) => {
                const d = ref < g.lo ? g.lo - ref : ref > g.hi ? ref - g.hi : 0;
                const dd = d * 1000 + Math.abs(ref - (isFinite(g.lo + g.hi) ? (g.lo + g.hi) / 2 : isFinite(g.lo) ? g.lo : g.hi));
                if (dd < bestD) { bestD = dd; best = g; }
              });
              return { lo: best.lo, hi: best.hi, aIn, aOut, aMid, ref };
            }).sort((p, q) => p.aMid - q.aMid);
            const merged = [];
            rankReqs.forEach(q => {
              const prev = merged[merged.length - 1];
              if (prev) {
                const ilo = Math.max(prev.lo, q.lo), ihi = Math.min(prev.hi, q.hi);
                if (ihi - ilo >= 2 * BX.CLEAR + 4) {
                  prev.lo = ilo; prev.hi = ihi; prev.aOut = Math.max(prev.aOut, q.aOut);
                  prev.refSum += q.ref; prev.count++;
                  return;
                }
              }
              merged.push({ lo: q.lo, hi: q.hi, aIn: q.aIn, aOut: q.aOut, refSum: q.ref, count: 1 });
            });
            return merged.map(run => {
              const aIn = Math.max(run.aIn, r.p0[0] + 8), aOut = Math.min(run.aOut, r.p1[0] - 8);
              if (aIn >= aOut) return null;
              const ref = run.refSum / run.count;
              let cPref;
              if (!isFinite(run.lo)) cPref = run.hi - 24;
              else if (!isFinite(run.hi)) cPref = run.lo + 24;
              else {
                const pad = Math.min(24, (run.hi - run.lo) / 2);
                cPref = Math.max(run.lo + pad, Math.min(run.hi - pad, ref));
              }
              return { r, lo: run.lo, hi: run.hi, aIn, aOut, ref, cPref };
            }).filter(Boolean);
          };
          const activeBuckets = new Set(hits.map(o => String(Math.round(o.ca / 8))));
          let runs = [];
          for (let iter = 0; iter <= Object.keys(allBuckets).length; iter++) {
            runs = buildRuns(activeBuckets);
            const testKnots = [r.p0];
            runs.forEach(q => { testKnots.push([q.aIn, q.cPref], [q.aOut, q.cPref]); });
            testKnots.push(r.p1);
            const testPts = sample(testKnots, 24);
            let added = false;
            between.forEach(o => {
              const bk = String(Math.round(o.ca / 8));
              if (!activeBuckets.has(bk) && hitBox(testPts, o)) { activeBuckets.add(bk); added = true; }
            });
            if (!added) break;
          }
          runs.forEach(run => reqs.push(run));
        });
        const seen = new Set();
        reqs.forEach((seed, si) => {
          if (seen.has(si)) return;
          const cluster = [], queue = [si];
          seen.add(si);
          for (let k = 0; k < queue.length; k++) {
            const u = reqs[queue[k]];
            cluster.push(u);
            reqs.forEach((v, vi) => {
              if (seen.has(vi)) return;
              if (u.aIn < v.aOut && v.aIn < u.aOut && Math.max(u.lo, v.lo) < Math.min(u.hi, v.hi) && Math.abs(u.cPref - v.cPref) < 14) {
                seen.add(vi); queue.push(vi);
              }
            });
          }
          cluster.sort((p, q) => p.ref - q.ref || p.r.p0[1] - q.r.p0[1] || String(p.r.e.id).localeCompare(String(q.r.e.id)));
          const cLo = Math.max(...cluster.map(x => x.lo)), cHi = Math.min(...cluster.map(x => x.hi)), m = cluster.length;
          if (m === 1) {
            cluster[0].c = cluster[0].cPref;
          } else if (!isFinite(cLo)) {
            cluster.forEach((x, i) => { x.c = cHi - 24 - 14 * (m - 1 - i); });
          } else if (!isFinite(cHi)) {
            cluster.forEach((x, i) => { x.c = cLo + 24 + 14 * i; });
          } else if (cHi - cLo >= 14 * (m + 1)) {
            const avg = cluster.reduce((s, x) => s + x.cPref, 0) / m;
            const halfSpan = 14 * (m - 1) / 2;
            const center = Math.max(cLo + 14 + halfSpan, Math.min(cHi - 14 - halfSpan, avg));
            cluster.forEach((x, i) => { x.c = center - halfSpan + 14 * i; });
          } else {
            cluster.forEach((x, i) => { x.c = cLo + ((i + 1) / (m + 1)) * (cHi - cLo); });
          }
          cluster.forEach(q => {
            q.r.wps.push([q.aIn, q.c], [q.aOut, q.c]);
          });
        });

        // Loop-backs: arcs over the top, wider ones higher
        const backs = live.filter(e => rec[e.id].kind === 'back')
          .sort((p, q) => (Math.abs(rec[q.id].A.ca - rec[q.id].B.ca) - Math.abs(rec[p.id].A.ca - rec[p.id].B.ca)) * -1);
        backs.forEach((e, idx) => {
          const r = rec[e.id];
          r.p0 = portAt(r.A, 'lo', r.ta); r.p1 = portAt(r.B, 'lo', r.tb);
          const a0 = Math.min(r.A.aS, r.B.aS), a1 = Math.max(r.A.aE, r.B.aE);
          const top = Math.min(...all.filter(o => o.aE > a0 && o.aS < a1).map(o => o.cS));
          const L = top - BX.ARC_BASE - BX.ARC_STEP * idx;
          r.k = Math.max(30, ((r.p0[1] + r.p1[1]) / 2 - L) / 0.75);
        });

        // Paths + ERD-style label placement (slide along curve until clear of boxes and placed labels)
        const S = tb ? (p) => [p[1], p[0]] : (p) => p;
        const f1 = (v) => Math.round(v * 10) / 10;
        const fmt = (p) => { const s = S(p); return `${f1(s[0])} ${f1(s[1])}`; };
        const routes = {};
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        const grow = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
        const screenBoxes = Object.values(boxes);
        screenBoxes.forEach(b => { grow(b.x, b.y); grow(b.x + b.w, b.y + b.h); });
        const placedLabels = [];
        const overlapsRect = (a, b, pad = 0) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
        const evalPath = (segs, u) => {
          const idx = Math.min(segs.length - 1, Math.floor(u * segs.length));
          const localU = Math.min(1, Math.max(0, u * segs.length - idx));
          const s = segs[idx];
          return cubic(s[0], s[1], s[2], s[3], localU);
        };
        live.forEach(e => {
          const r = rec[e.id];
          let segs;   // cubic segments, in flow terms
          if (r.kind === 'back') segs = [[r.p0, [r.p0[0], r.p0[1] - r.k], [r.p1[0], r.p1[1] - r.k], r.p1]];
          else if (r.kind === 'cross') {
            const k = erdK(r.p0, r.p1);
            segs = [erdCurve(r.p0, r.sa, k, r.p1, r.sb, k)];
          } else if (r.wps.length) {
            const knots = [r.p0, ...r.wps.sort((p, q) => p[0] - q[0]), r.p1];
            segs = []; for (let i = 0; i + 1 < knots.length; i++) segs.push(sCurve(knots[i], knots[i + 1]));
          } else {
            const k1 = r.k1 != null ? r.k1 : erdK(r.p0, r.p1);
            const k2 = r.k2 != null ? r.k2 : erdK(r.p0, r.p1);
            segs = [erdCurve(r.p0, r.sa, k1, r.p1, r.sb, k2)];
          }
          let d = `M ${fmt(segs[0][0])}`;
          segs.forEach(s => {
            if (r.straight || (s[0][1] === s[3][1] && s[1][1] === s[0][1] && s[2][1] === s[0][1])) d += ` L ${fmt(s[3])}`;
            else d += ` C ${fmt(s[1])} ${fmt(s[2])} ${fmt(s[3])}`;
          });
          let lp = S(evalPath(segs, 0.5));
          if (e.label) {
            const lw = Math.min(140, Math.ceil(String(e.label).length * BX.LABEL_CHAR) + BX.LABEL_PAD);
            const lh = 22;
            let best = null;
            const us = r.kind === 'fwd' ? [0.5, 0.35, 0.65, 0.24, 0.76, 0.16, 0.84] : [0.5, 0.38, 0.62, 0.26, 0.74];
            for (let ui = 0; ui < us.length; ui++) {
              const u = us[ui];
              const pt = S(evalPath(segs, u));
              const pA = S(evalPath(segs, Math.max(0, u - 0.02))), pB = S(evalPath(segs, Math.min(1, u + 0.02)));
              const tx = pB[0] - pA[0], ty = pB[1] - pA[1], tl = Math.hypot(tx, ty) || 1;
              const nrm = [-ty / tl, tx / tl];
              for (const o of [0, 14, -14, 28, -28]) {
                const cx = pt[0] + nrm[0] * o, cy = pt[1] + nrm[1] * o;
                const rect = { x: cx - lw / 2, y: cy - lh / 2, w: lw, h: lh };
                let score = Math.abs(o) * 0.05 + Math.abs(u - 0.5) * 15;
                if (screenBoxes.some(b => overlapsRect(rect, b, 2))) score += 1000;
                if (placedLabels.some(pl => overlapsRect(rect, pl, 4))) score += 500;
                if (!best || score < best.score) best = { pt: [cx, cy], rect, score };
                if (score === 0) break;
              }
              if (best && best.score === 0) break;
            }
            if (best) {
              lp = best.pt;
              placedLabels.push(best.rect);
              grow(best.rect.x, best.rect.y);
              grow(best.rect.x + best.rect.w, best.rect.y + best.rect.h);
            }
          }
          segs.forEach(s => { for (let k = 0; k <= 16; k++) { const p = S(cubic(s[0], s[1], s[2], s[3], k / 16)); grow(p[0], p[1]); } });
          routes[e.id] = { d, lx: f1(lp[0]), ly: f1(lp[1]), kind: r.kind };
        });
        if (x0 === Infinity) { x0 = y0 = 0; x1 = y1 = 0; }
        return { boxes, routes, bounds: { x0, y0, x1, y1 } };
      }
