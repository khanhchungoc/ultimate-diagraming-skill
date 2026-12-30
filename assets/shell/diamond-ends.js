      // --- ARROWS ON DECISIONS (flowchart) ---
      // Passes of routeEdgesOrthogonal (ortho-router.js, step 5d) for the arrows that start or end on a decision's diamond.
      // Plain script (globals only), joined after curve-path.js (MIN_LAST_LEG, MIN_FIRST_LEG, lastLeg) and ahead of
      // ortho-router.js. Everything runs in flow coordinates (x along the flow, y across) on the step's box edges: a contact
      // off the middle of a diamond's side is slid onto the slanted outline later (step 5f).

      // The side of a box a point lies on ('' when it is on none)
      const sideOf = (r, p) => Math.abs(p[0] - r.x) < 1.5 ? 'left' : Math.abs(p[0] - r.x - r.w) < 1.5 ? 'right'
        : Math.abs(p[1] - r.y) < 1.5 ? 'top' : Math.abs(p[1] - r.y - r.h) < 1.5 ? 'bottom' : '';
      const OUTWARD = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
      const labelOf = (e) => (e.label || '').trim().toLowerCase();
      const samePoint = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 2;
      // Without repeated and straight-through points, so that length - 2 is the number of bends
      const tidyPoints = (pts) => {
        const out = [];
        for (const p of pts) {
          const b = out[out.length - 1], a = out[out.length - 2];
          if (b && Math.abs(p[0] - b[0]) < 0.5 && Math.abs(p[1] - b[1]) < 0.5) continue;
          if (a && ((Math.abs(a[0] - b[0]) < 0.5 && Math.abs(b[0] - p[0]) < 0.5) || (Math.abs(a[1] - b[1]) < 0.5 && Math.abs(b[1] - p[1]) < 0.5))) out.pop();
          out.push(p);
        }
        return out;
      };
      const pathLength = (p) => p.reduce((s, q, i) => i ? s + Math.abs(q[0] - p[i - 1][0]) + Math.abs(q[1] - p[i - 1][1]) : 0, 0);

      // Where an end on the box edge of a diamond really lands: slid inward onto its slanted outline (as step 5f does)
      const onOutline = (r, p) => {
        const side = sideOf(r, p), hw = r.w / 2, hh = r.h / 2, cx = r.x + hw, cy = r.y + hh;
        if (side === 'left' || side === 'right') return [cx + (side === 'left' ? -1 : 1) * hw * Math.max(0, 1 - Math.abs(p[1] - cy) / hh), p[1]];
        return side ? [p[0], cy + (side === 'top' ? -1 : 1) * hh * Math.max(0, 1 - Math.abs(p[0] - cx) / hw)] : p;
      };
      const distToLeg = (q, a, b) => Math.hypot(q[0] - Math.max(Math.min(a[0], b[0]), Math.min(Math.max(a[0], b[0]), q[0])),
        q[1] - Math.max(Math.min(a[1], b[1]), Math.min(Math.max(a[1], b[1]), q[1])));

      // May arrows e (drawn as p) and o (as q) attach like this to the steps they share? On a diamond the real outline
      // points count, whatever box side they are on: two arrows take one spot or stand well apart.
      function contactsOk(nodeMap, rects, e, p, o, q) {
        for (const nid of [e.from, e.to]) {
          if (o.from !== nid && o.to !== nid) continue;
          const r = rects[nid], diamond = nodeMap[nid] && nodeMap[nid].type === 'decision';
          for (const [eOut, i, j] of [[true, 0, 1], [false, p.length - 1, p.length - 2]]) {
            if ((eOut ? e.from : e.to) !== nid) continue;
            for (const [oOut, k, l] of [[true, 0, 1], [false, q.length - 1, q.length - 2]]) {
              if ((oOut ? o.from : o.to) !== nid) continue;
              const sameSide = sideOf(r, p[i]) === sideOf(r, q[k]);
              if (!diamond && !sameSide) continue;
              const a = diamond ? onOutline(r, p[i]) : p[i], b = diamond ? onOutline(r, q[k]) : q[k];
              const d = Math.hypot(a[0] - b[0], a[1] - b[1]), one = d < 1 && sameSide;
              if (eOut !== oOut) { if (d < 19.5) return false; }        // one in, one out: two points, 20px apart
              else if (!one && d < (diamond || !eOut ? 19.5 : Infinity)) return false; // arrows out of a box: one point
              // neither end leg runs over the other arrow's spot
              if (diamond && !one && (distToLeg(b, a, p[j]) < 8 || distToLeg(a, b, q[l]) < 8)) return false;
            }
          }
        }
        return true;
      }

      // True when some leg of pts has a stretch that none of the `others` run along or across and that is long enough for a label:
      // need = [length along x, length along y]. The arrowhead's end of the last leg does not count.
      function hasLabelRoom(pts, others, need) {
        for (let i = 0; i < pts.length - 1; i++) {
          const p = pts[i], q = pts[i + 1], k = Math.abs(p[0] - q[0]) < 1 ? 0 : 1, m = 1 - k;   // k: fixed axis, m: running
          let lo = Math.min(p[m], q[m]), hi = Math.max(p[m], q[m]);
          if (i === pts.length - 2) { if (q[m] > p[m]) hi -= 12; else lo += 12; }
          if (hi - lo < need[m]) continue;
          const AFTER_SPLIT = 12;   // more room where the label's stretch begins at a split: the corner stays in sight
          const taken = [];
          for (const o of others) {
            for (let j = 0; j < o.length - 1; j++) {
              if (Math.abs(o[j][k] - o[j + 1][k]) < 1 && Math.abs(o[j][k] - p[k]) < 2) {
                const a = Math.min(o[j][m], o[j + 1][m]), b = Math.max(o[j][m], o[j + 1][m]);
                if (b > lo && a < hi) taken.push([a, b]);
              } else if (Math.abs(o[j][m] - o[j + 1][m]) < 1 && o[j][m] > lo && o[j][m] < hi
                && Math.min(o[j][k], o[j + 1][k]) < p[k] - 1 && Math.max(o[j][k], o[j + 1][k]) > p[k] + 1) {
                taken.push([o[j][m], o[j][m]]);
              }
            }
          }
          let from = lo, split = 0;
          for (const [a, b] of taken.sort((x, y) => x[0] - y[0])) {
            if (a - from >= need[m] + split + AFTER_SPLIT) return true;
            if (b > from) { from = b; split = AFTER_SPLIT; }
          }
          if (hi - from >= need[m] + split) return true;
        }
        return false;
      }
      // Does arrow e, drawn as pts, keep room for its label among the arrows with other labels? `drawn(o)`: their points
      const labelFits = (e, pts, edges, drawn, need) => !labelOf(e)
        || hasLabelRoom(pts, edges.filter(o => o !== e && labelOf(o) !== labelOf(e)).map(drawn).filter(Boolean), need(e));

      // Branches of one decision leave from one point, also with different labels, as long as each label has a stretch of
      // its own line to sit on. A branch without one (and, if the straight branch has none, those lying on it) starts beside
      // the point on the slanted side toward the side it turns to; the straight branch (else the one that turns last) keeps
      // the point. `ok(edge, pts)` rejects a move that hits a step or another arrow, which then keeps the shared point.
      const FAN_SLOTS = [0.3, 0.64];   // distance from the point, as a share of half the diamond's side
      function fanDecisionBranches(decisions, outEdges, rects, polylines, ok, fits) {
        decisions.forEach(id => {
          const r = rects[id], points = {};
          if (!r) return;
          (outEdges[id] || []).forEach(e => {
            const p = polylines[e.id];
            if (p && e.to !== id) (points[`${Math.round(p[0][0])},${Math.round(p[0][1])}`] ||= []).push(e);
          });
          Object.values(points).forEach(group => {
            if (new Set(group.map(labelOf)).size < 2) return;
            const run = (e) => {
              const p = polylines[e.id];
              return p.length < 3 ? Infinity : Math.abs(p[1][0] - p[0][0]) + Math.abs(p[1][1] - p[0][1]);
            };
            const order = [...group].sort((a, b) => run(b) - run(a) || (a.id < b.id ? -1 : 1)), stay = order[0];
            const used = { '-1': [], 1: [] };
            // Nearest slot first for the branch that turns last, so branches to one side never cross each other
            order.slice(1).filter(e => labelOf(e) !== labelOf(stay)).forEach(e => {
              const p = polylines[e.id];
              if (p.length < 3 || (fits(e, p) && fits(stay, polylines[stay.id], [p]))) return;
              const ax = Math.abs(p[1][1] - p[0][1]) < 1 ? 1 : 0;   // the coordinate that slides along the side
              const dir = Math.sign(p[2][ax] - p[1][ax]), half = (ax ? r.h : r.w) / 2;
              if (!dir) return;
              const slot = FAN_SLOTS.find(f => !used[dir].includes(f));
              if (!slot) return;
              const d = Math.round(half * slot), q = p.map(v => [...v]);
              if (Math.abs(p[2][ax] - p[1][ax]) < d + (p.length === 3 ? MIN_LAST_LEG : MIN_FIRST_LEG)) return;
              q[0][ax] += d * dir;
              q[1][ax] += d * dir;
              if (!ok(e, q)) return;
              used[dir].push(slot);
              polylines[e.id] = q;
            });
          });
        });
      }

      // Two differently labelled branches of one decision that still run (almost) on one line further on: slides a middle leg
      // of one of them aside, to the spot with the lowest `cost(edge, pts)` (Infinity: not allowed), when that beats staying.
      function partParallelBranches(decisions, outEdges, polylines, cost) {
        const legs = (p) => p.slice(0, -1).map((a, i) => ({ i, a, b: p[i + 1], ax: Math.abs(a[0] - p[i + 1][0]) < 1 ? 0 : 1 }));
        const shared = (A, B) => A.ax === B.ax && Math.abs(A.a[A.ax] - B.a[B.ax]) < 10
          && Math.min(Math.max(A.a[1 - A.ax], A.b[1 - A.ax]), Math.max(B.a[1 - A.ax], B.b[1 - A.ax]))
           - Math.max(Math.min(A.a[1 - A.ax], A.b[1 - A.ax]), Math.min(B.a[1 - A.ax], B.b[1 - A.ax])) > 20;
        decisions.forEach(id => {
          const out = (outEdges[id] || []).filter(e => polylines[e.id] && e.to !== id);
          out.forEach((e, k) => out.slice(k + 1).forEach(o => {
            if (labelOf(e) === labelOf(o) || e.to === o.to) return;
            const a = polylines[e.id][0], b = polylines[o.id][0];
            if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 2) return;   // from one point: shared on purpose, the labels have their own legs
            let best = null;
            legs(polylines[e.id]).forEach(A => legs(polylines[o.id]).forEach(B => {
              if (!shared(A, B)) return;
              [[e, A], [o, B]].forEach(([m, leg]) => {
                const p = polylines[m.id], ax = leg.ax, i = leg.i;
                if (i < 1 || i > p.length - 3) return;   // the first and last legs belong to the two steps
                [-24, -18, -14, 14, 18, 24].forEach(d => {
                  const q = p.map(v => [...v]);
                  q[i][ax] += d;
                  q[i + 1][ax] += d;
                  const keeps = (a, b, min) => Math.sign(q[b][ax] - q[a][ax]) === Math.sign(p[b][ax] - p[a][ax]) && Math.abs(q[b][ax] - q[a][ax]) >= min;
                  if (!keeps(i - 1, i, MIN_FIRST_LEG) || !keeps(i + 1, i + 2, i + 2 === p.length - 1 ? MIN_FIRST_LEG + 10 : MIN_FIRST_LEG)) return;
                  const c = cost(m, q);
                  if (c < cost(m, p) && (!best || c < best.c)) best = { c, id: m.id, q };
                });
              });
            }));
            if (best) polylines[best.id] = best.q;
          }));
        });
      }

      // Labelled branches of one decision into steps that stand in one column, on one side of it, share one stub and one
      // trunk, each turning off into its own step. The trunk starts on the point, along with the straight branch, when every
      // label still has a stretch of its own; else beside it on the slanted side. Returns the ids of the arrows drawn so.
      //   ctx  { nodeMap, rects, edges, outEdges, polylines, ports, relate, clear(edge, pts), need(edge) }
      function shareDecisionTrunks(decisions, ctx) {
        const { nodeMap, rects, edges, outEdges, polylines, ports, relate, clear, need, underBadge } = ctx;
        const shared = new Set();
        decisions.forEach(id => {
          const r = rects[id];
          if (!r) return;
          const columns = [];   // { side, x, list }
          (outEdges[id] || []).forEach(e => {
            const p = polylines[e.id], t = rects[e.to];
            if (!p || e.to === id || !labelOf(e)) return;
            const a = p[p.length - 2], b = p[p.length - 1];
            const side = Math.sign(Math.round(b[1] - r.cy));
            if (!side || t.x < r.x + r.w + MIN_FIRST_LEG + MIN_LAST_LEG || Math.abs(b[0] - t.x) > 1.5 || a[0] >= b[0] - 1 || Math.abs(a[1] - b[1]) > 0.5) return;
            const col = columns.find(c => c.side === side && Math.abs(c.x - t.x) <= 10);
            if (col) col.list.push(e); else columns.push({ side, x: t.x, list: [e] });
          });
          columns.forEach(({ side, list }) => {
            if (list.length < 2) return;
            // Every group of two or more, the largest first
            const groups = [];
            for (let mask = 1; mask < 1 << Math.min(list.length, 8); mask++) {
              const g = list.filter((e, i) => mask & (1 << i));
              if (g.length > 1) groups.push(g);
            }
            groups.sort((a, b) => b.length - a.length);
            for (const group of groups) {
              const members = new Set(group);
              const others = edges.filter(o => !members.has(o) && polylines[o.id]).map(o => ({ o, p: polylines[o.id].slice() }));
              const ends = group.map(e => polylines[e.id][polylines[e.id].length - 1]);
              // A spot on the right side is free when the trunk's start there keeps clear of the other arrows' ends
              const free = (y) => group.every((e, i) => others.every(({ o, p }) => contactsOk(nodeMap, rects, e,
                [[r.x + r.w, y], [r.x + r.w + MIN_FIRST_LEG, y], ends[i]], o, p)));
              const spots = [0, ...FAN_SLOTS].map(f => r.cy + side * Math.round(f * r.h / 2))
                .filter(y => !underBadge(r, [r.x + r.w, y]) && free(y) && ends.every(b => side * (b[1] - y) >= MIN_FIRST_LEG));
              if (!spots.length) continue;
              // Crossings, plus lines that run on or beside another arrow that does not meet there on purpose
              const measure = (e, pts) => others.reduce((s, { o, p }) => {
                const v = relate(pts, p, false, false);
                const meant = (o.to === e.to && samePoint(p[p.length - 1], pts[pts.length - 1])) || (o.from === e.from && samePoint(p[0], pts[0]));
                return { cross: s.cross + v.cross, bad: s.bad + (meant ? 0 : (v.overlap > 0 ? 1 : 0) + v.near) };
              }, { cross: 0, bad: 0 });
              const now = group.reduce((s, e) => {
                const p = polylines[e.id].slice(), m = measure(e, p);
                return { score: s.score + tidyPoints(p).length - 2 + m.cross, bad: s.bad + m.bad };
              }, { score: 0, bad: 0 });
              const lo = r.x + r.w + MIN_FIRST_LEG, hi = Math.min(...ends.map(b => b[0])) - MIN_LAST_LEG;
              if (lo > hi) continue;
              const branches = (outEdges[id] || []).filter(e => polylines[e.id]);
              // turn early enough for each label to sit on the leg after the turn
              const before = branches.filter(e => labelOf(e)).map(e => polylines[e.id][polylines[e.id].length - 1][0] - need(e)[0] - 16);
              const roomy = Math.max(lo, Math.min(hi, ...before));
              const xs = [];
              edges.forEach(o => {
                const p = polylines[o.id];
                if (p) for (let i = 1; i < p.length; i++) if (Math.abs(p[i][0] - p[i - 1][0]) < 0.5 && p[i][0] >= lo && p[i][0] <= roomy) xs.push(p[i][0]);
              });
              xs.push(Math.max(lo, Math.min(roomy, Math.round((lo + hi) / 2))), roomy, Math.round((lo + hi) / 2), lo, hi);
              const fitted = branches.filter(e => labelFits(e, polylines[e.id], edges, o => polylines[o.id], need));
              let best = null;
              // the point first; on a slanted contact, a group may also go without a free stretch for every label
              for (const strict of [true, false]) {
                for (const y0 of spots) {
                  if (best || (!strict && y0 === r.cy)) continue;
                  xs.forEach(x => {
                    const routes = group.map((e, i) => [[r.x + r.w, y0], [x, y0], [x, ends[i][1]], ends[i]]);
                    if (!routes.every((p, i) => clear(group[i], p))) return;
                    const drawn = (o) => members.has(o) ? routes[group.indexOf(o)] : polylines[o.id];
                    const fits = (e) => labelFits(e, drawn(e), edges, drawn, need);
                    if (!branches.every(e => (members.has(e) ? !strict : !fitted.includes(e)) || fits(e))) return;
                    const m = routes.reduce((s, p, i) => {
                      const v = measure(group[i], p);
                      return { score: s.score + 2 + v.cross, bad: s.bad + v.bad };
                    }, { score: 0, bad: 0 });
                    if (m.score > now.score || m.bad > now.bad) return;
                    if (!best || m.score < best.score || (m.score === best.score && m.bad < best.bad)) best = { ...m, routes };
                  });
                }
              }
              if (!best) continue;
              group.forEach((e, i) => {
                polylines[e.id] = best.routes[i];
                ports[e.id] = { ...ports[e.id], fromPort: 'right', toPort: 'left' };
                shared.add(e.id);
              });
              break;
            }
          });
        });
        return shared;
      }

      // Every other way an arrow of a decision could run: it may start and end on any side of the diamond, on the point or
      // beside it on the slanted edge, straight or with one or two bends. A route replaces the drawn one when it has fewer
      // bends plus crossings (or as many, from nearer the point) and breaks no rule. Two branches of one decision are also
      // tried together, since each may hold the spot the other needs.
      //   ctx  as above, plus { laneDividers, facesAway, keep: ids not to move }
      function straightenDecisionEnds(ctx) {
        const { nodeMap, rects, edges, polylines, ports, relate, clear, need, underBadge, laneDividers, facesAway, keep } = ctx;
        const isDecision = (id) => nodeMap[id] && nodeMap[id].type === 'decision';
        const boxes = Object.keys(rects).map(id => [id, rects[id]]);
        const snap = {};   // copies: relate remembers a box per array, and earlier passes moved points in place
        edges.forEach(o => { if (polylines[o.id]) snap[o.id] = polylines[o.id].slice(); });
        const drawn = (o) => snap[o.id];
        const movable = edges.filter(e => snap[e.id] && e.from !== e.to && !keep.has(e.id) && (isDecision(e.from) || isDecision(e.to)));

        const contact = (r, side, v) => side === 'left' ? [r.x, v] : side === 'right' ? [r.x + r.w, v]
          : side === 'top' ? [v, r.y] : [v, r.y + r.h];
        // How far a contact on a diamond is from the middle of its side (0 on the point, 1 at the corner)
        const offPoint = (nid, p) => {
          const r = rects[nid], side = sideOf(r, p);
          if (!side || !isDecision(nid)) return 0;
          return side === 'left' || side === 'right' ? Math.abs(p[1] - r.cy) / (r.h / 2) : Math.abs(p[0] - r.cx) / (r.w / 2);
        };
        // Spots on a node where this arrow could attach: { side, p, off }
        const spots = (nid, current) => {
          const r = rects[nid], out = [];
          for (const side of ['right', 'bottom', 'top', 'left']) {
            const across = side === 'left' || side === 'right' ? 1 : 0;
            const mid = across ? r.cy : r.cx, half = (across ? r.h : r.w) / 2;
            const offs = isDecision(nid) ? [0, ...FAN_SLOTS.flatMap(f => [f, -f])] : [0];
            offs.forEach(f => {
              const p = contact(r, side, mid + Math.round(f * half));
              if (!isDecision(nid) || !underBadge(r, p)) out.push({ side, p, off: Math.abs(f) });
            });
          }
          const side = sideOf(r, current);
          if (!isDecision(nid) && side) out.push({ side, p: current, off: 0 });
          return out;
        };
        // The spot on `side` level with the far end, so that the arrow can run straight
        const aligned = (nid, side, far) => {
          const r = rects[nid], across = side === 'left' || side === 'right' ? 1 : 0;
          const lo = across ? r.y : r.x, len = across ? r.h : r.w, v = far[across], off = Math.abs(v - lo - len / 2) / (len / 2);
          if (isDecision(nid) ? off > 0.7 || underBadge(r, contact(r, side, v)) : v < lo + 14 || v > lo + len - 14) return null;
          return { side, p: contact(r, side, v), off: isDecision(nid) ? off : 0 };
        };

        // Segments keep this far from steps they do not belong to, and their middle legs from their own two
        const roomy = (e, pts) => {
          for (let i = 0; i < pts.length - 1; i++) {
            const x1 = Math.min(pts[i][0], pts[i + 1][0]) - 11, x2 = Math.max(pts[i][0], pts[i + 1][0]) + 11;
            const y1 = Math.min(pts[i][1], pts[i + 1][1]) - 11, y2 = Math.max(pts[i][1], pts[i + 1][1]) + 11;
            for (const [id, r] of boxes) {
              if ((id === e.from && i === 0) || (id === e.to && i === pts.length - 2)) continue;
              if (r.x < x2 && r.x + r.w > x1 && r.y < y2 && r.y + r.h > y1) return false;
            }
          }
          return true;
        };
        const onDivider = (pts) => pts.some((q, i) => i && Math.abs(q[1] - pts[i - 1][1]) < 1 && Math.abs(q[0] - pts[i - 1][0]) > 30
          && laneDividers.some(y => Math.abs(q[1] - y) < 8));

        const attach = (e, p, o, q) => contactsOk(nodeMap, rects, e, p, o, q);
        // As drawn: ends on a diamond reach in to its outline, so crossings beside a point count too
        const drawnEnds = new WeakMap();
        const real = (e, p) => {
          let q = drawnEnds.get(p);
          if (!q) {
            q = p.slice();
            if (isDecision(e.from)) q[0] = onOutline(rects[e.from], p[0]);
            if (isDecision(e.to)) q[q.length - 1] = onOutline(rects[e.to], p[p.length - 1]);
            drawnEnds.set(p, q);
          }
          return q;
        };
        // { cross, bad } of one arrow against another. Running together from one start or into one end is meant.
        const against = (e, p0, o, q0) => {
          const p = real(e, p0), q = real(o, q0), v = relate(p, q, false, false);
          // a crossing through the label of a short straight arrow, which has no other place for it, counts twice
          if (v.cross && q.length === 2 && labelOf(o)) {
            const [w, h] = need(o), x = (q[0][0] + q[1][0]) / 2, y = (q[0][1] + q[1][1]) / 2, k = Math.abs(q[0][0] - q[1][0]) < 1 ? 1 : 0;
            if (p.some((b, i) => i && Math.abs(b[k] - p[i - 1][k]) < 1 && Math.abs(b[k] - (k ? y : x)) < (k ? h : w) / 2
              && Math.min(b[1 - k], p[i - 1][1 - k]) < q[0][1 - k] && Math.max(b[1 - k], p[i - 1][1 - k]) > q[0][1 - k])) v.cross++;
          }
          if (!v.overlap && !v.near) return v.cross ? { cross: v.cross, bad: 0 } : null;
          const meant = (e.to === o.to && samePoint(p[p.length - 1], q[q.length - 1])) || (e.from === o.from && samePoint(p[0], q[0]));
          return { cross: v.cross, bad: meant ? 0 : (v.overlap > 0 ? 1 : 0) + v.near };
        };
        // `list`: the arrows that can matter (a big diagram passes only those around the arrow being moved)
        const measure = (e, pts, skip, list = edges) => {
          let cross = 0, bad = onDivider(pts) ? 1 : 0;
          for (const o of list) {
            if (o === e || o === skip || !snap[o.id]) continue;
            const v = against(e, pts, o, snap[o.id]);
            if (v) { cross += v.cross; bad += v.bad; }
          }
          return { cross, bad };
        };
        // No label loses its own stretch when arrows a (and b) are redrawn as given
        const labelsKept = (a, pa, b, pb) => {
          const next = (o) => o === a ? pa : o === b ? pb : snap[o.id];
          return edges.every(o => {
            if (!snap[o.id] || !labelOf(o)) return true;
            const met = (x, p) => { const v = relate(real(x, p), real(o, snap[o.id]), false, false); return v.overlap || v.cross; };
            if (o !== a && o !== b && !met(a, pa) && !(pb && met(b, pb))) return true;
            if (labelFits(o, next(o), edges, next, need)) return true;
            // a label short of room already may stay so, but not be run over further
            const over = (p, q) => relate(p, q, false, false).overlap;
            return !labelFits(o, snap[o.id], edges, drawn, need) && (o === a || o === b || (over(pa, snap[o.id]) <= over(snap[a.id], snap[o.id])
              && (!pb || over(pb, snap[o.id]) <= over(snap[b.id], snap[o.id]))));
          });
        };

        // Routes that could replace arrow e, each { pts, from, to, score, bad, off, len }; only those scoring below `limit`.
        // `skip`: the other arrow of a pair, judged by the caller.
        const candidates = (e, limit, badLimit, skip) => {
          const cur = snap[e.id], f = rects[e.from], t = rects[e.to], out = [], seen = new Set();
          const curFrom = sideOf(f, cur[0]), curLen = pathLength(cur);
          const curAway = curFrom && facesAway(f, t, curFrom), minLast = Math.min(MIN_LAST_LEG, lastLeg(cur));
          // the space the route may use: around its two steps and where it runs today
          const hull = [Math.min(f.x, t.x) - 56, Math.min(f.y, t.y) - 56, Math.max(f.x + f.w, t.x + t.w) + 56, Math.max(f.y + f.h, t.y + t.h) + 56];
          cur.forEach(([x, y]) => { hull[0] = Math.min(hull[0], x); hull[1] = Math.min(hull[1], y); hull[2] = Math.max(hull[2], x); hull[3] = Math.max(hull[3], y); });
          const local = edges.filter(o => o !== e && o !== skip && snap[o.id] && [0, 1].every(ax =>
            snap[o.id].some(p => p[ax] >= hull[ax] - 18) && snap[o.id].some(p => p[ax] <= hull[ax + 2] + 18)));
          const channels = [0, 1].map(ax => {
            const list = [];
            [f, t].forEach(r => { const lo = ax ? r.y : r.x, hi = lo + (ax ? r.h : r.w); list.push(lo - 24, hi + 24, lo - 32, hi + 32, lo - 52, hi + 52); });
            for (const o of local.concat(skip && snap[skip.id] ? [skip] : [])) {
              const p = snap[o.id];
              for (let i = 1; i < p.length - 2; i++) {
                if (Math.abs(p[i][ax] - p[i + 1][ax]) < 0.5 && p[i][ax] > hull[ax] && p[i][ax] < hull[ax + 2]) list.push(p[i][ax]);
              }
            }
            return [...new Set(list)];
          });
          const consider = (a, b, raw) => {
            const pts = tidyPoints(raw), n = pts.length;
            if (n < 2 || n - 2 >= limit) return;
            const da = OUTWARD[a.side], db = OUTWARD[b.side];
            const first = (pts[1][0] - pts[0][0]) * da[0] + (pts[1][1] - pts[0][1]) * da[1];
            const last = (pts[n - 2][0] - pts[n - 1][0]) * db[0] + (pts[n - 2][1] - pts[n - 1][1]) * db[1];
            if (first < MIN_FIRST_LEG || last < minLast) return;
            // square legs only, inside the hull
            for (let i = 1; i < n; i++) if (Math.abs(pts[i][0] - pts[i - 1][0]) > 0.5 && Math.abs(pts[i][1] - pts[i - 1][1]) > 0.5) return;
            if (pts.some(([x, y]) => x < hull[0] || x > hull[2] || y < hull[1] || y > hull[3])) return;
            const key = pts.join(';');
            if (seen.has(key)) return;
            seen.add(key);
            if (facesAway(f, t, a.side) && !curAway) return;
            const len = pathLength(pts);
            if (len > curLen * 1.25 + 80) return;
            for (const o of local) if (!attach(e, pts, o, snap[o.id])) return;
            if (!clear(e, pts) || !roomy(e, pts)) return;
            const m = measure(e, pts, skip, local), score = n - 2 + m.cross;
            if (score >= limit || m.bad > badLimit) return;
            if (!skip && !labelsKept(e, pts)) return;
            out.push({ pts, from: a.side, to: b.side, score, bad: m.bad, off: a.off + b.off, len });
          };
          const shapes = (a, b) => {
            const P = a.p, Q = b.p, ha = a.side === 'left' || a.side === 'right', hb = b.side === 'left' || b.side === 'right';
            if (ha !== hb) { consider(a, b, ha ? [P, [Q[0], P[1]], Q] : [P, [P[0], Q[1]], Q]); return; }
            const ax = ha ? 0 : 1;
            if (Math.abs(P[1 - ax] - Q[1 - ax]) < 0.5) consider(a, b, [P, Q]);
            [Math.round((P[ax] + Q[ax]) / 2), ...channels[ax]].forEach(c => {
              consider(a, b, ax ? [P, [P[0], c], [Q[0], c], Q] : [P, [c, P[1]], [c, Q[1]], Q]);
            });
          };
          const A = spots(e.from, cur[0]), B = spots(e.to, cur[cur.length - 1]);
          A.forEach(a => B.forEach(b => shapes(a, b)));
          // straight runs that need a spot level with the other end
          const OPP = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
          A.forEach(a => { const b = aligned(e.to, OPP[a.side], a.p); if (b) shapes(a, b); });
          B.forEach(b => { const a = aligned(e.from, OPP[b.side], b.p); if (a) shapes(a, b); });
          return out.sort((x, y) => x.score - y.score || x.bad - y.bad || x.off - y.off || x.len - y.len);
        };
        const current = (e, skip) => {
          const p = snap[e.id], m = measure(e, p, skip);
          return { score: tidyPoints(p).length - 2 + m.cross, bad: m.bad, off: offPoint(e.from, p[0]) + offPoint(e.to, p[p.length - 1]) };
        };
        const apply = (e, c) => {
          snap[e.id] = c.pts;
          polylines[e.id] = c.pts.map(p => [...p]);
          ports[e.id] = { ...ports[e.id], fromPort: c.from, toPort: c.to };
        };

        // Does arrow e, drawn as pts, take the only stretch another arrow's label could sit on?
        const starves = (e, pts) => edges.some(o => {
          if (o === e || !snap[o.id] || !labelOf(o) || labelOf(o) === labelOf(e) || !relate(pts, snap[o.id], false, false).overlap) return false;
          return !labelFits(o, snap[o.id], edges, q => q === e ? pts : snap[q.id], need) && labelFits(o, snap[o.id], edges, q => q === e ? null : snap[q.id], need);
        });
        const single = () => movable.reduce((moved, e) => {
          const now = current(e), nearer = now.off > 0.1;
          // an arrow attached against the rules, or lying where another label must go, moves even at the price of a bend
          const hides = starves(e, snap[e.id]);
          const wrong = hides || edges.some(o => o !== e && snap[o.id] && !attach(e, snap[e.id], o, snap[o.id]));
          if (!now.score && !nearer && !wrong) return moved;
          const best = wrong ? candidates(e, now.score + 3, now.bad).find(c => !hides || !starves(e, c.pts))
            : candidates(e, now.score + (nearer ? 1 : 0), now.bad).find(c => c.score < now.score || c.off < now.off - 0.1);
          if (best) apply(e, best);
          return moved || Boolean(best);
        }, false);
        const paired = () => {
          let moved = false;
          movable.forEach((e, i) => movable.slice(i + 1).forEach(o => {
            if (![e.from, e.to].some(id => isDecision(id) && (o.from === id || o.to === id))) return;   // both on one diamond
            const a = current(e, o), b = current(o, e), between = against(e, snap[e.id], o, snap[o.id]) || { cross: 0, bad: 0 };
            const total = a.score + b.score + between.cross, bad = a.bad + b.bad + between.bad;
            // two branches of one decision, else two arrows that get in each other's way
            if (total < 2 || (!(e.from === o.from && isDecision(e.from)) && !between.cross && !between.bad)) return;
            const A = candidates(e, total, bad, o).slice(0, 60);
            if (!A.length) return;
            const B = candidates(o, total, bad, e).slice(0, 60);
            let best = null;
            for (const x of A) {
              for (const y of B) {
                const score = x.score + y.score;
                if (score >= total || (best && score > best.score)) continue;
                if (!attach(e, x.pts, o, y.pts)) continue;
                const v = against(e, x.pts, o, y.pts) || { cross: 0, bad: 0 };
                const c = { x, y, score: score + v.cross, bad: x.bad + y.bad + v.bad, off: x.off + y.off, len: x.len + y.len };
                if (c.score >= total || c.bad > bad) continue;
                if (best && (c.score - best.score || c.bad - best.bad || c.off - best.off || c.len - best.len) >= 0) continue;
                if (labelsKept(e, x.pts, o, y.pts)) best = c;
              }
            }
            if (best) { apply(e, best.x); apply(o, best.y); moved = true; }
          }));
          return moved;
        };
        // Every move lowers bends plus crossings, or keeps them and moves toward a point; the cap bounds big diagrams
        for (let pass = 0; pass < 3; pass++) {
          const a = single(), b = paired();
          if (!a && !b) break;
        }
      }
