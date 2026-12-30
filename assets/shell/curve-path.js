      // Shared SVG polyline rounding and bridge-hop builder (used by flowchart, c4, and gantt).
      function buildCurvedPathWithHops(points, verticalObstacles, r = 8) {
        if (!points || points.length === 0) return '';
        if (points.length === 1) return `M ${points[0][0]} ${points[0][1]}`;

        // Drop repeated and collinear points: a zero-length segment or a straight "corner" would otherwise
        // leave the real bend next to it unrounded
        points = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 0.5);
        points = points.filter((p, i) => {
          if (i === 0 || i === points.length - 1) return true;
          const a = points[i - 1], b = points[i + 1];
          return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 0.5;
        });

        // Insert bridge hop markers along horizontal segments that cross other vertical edges
        const expanded = [points[0]];
        for (let i = 0; i < points.length - 1; i++) {
          const p1 = points[i];
          const p2 = points[i + 1];
          const isHorizontal = Math.abs(p1[1] - p2[1]) < 1;

          if (isHorizontal && verticalObstacles && verticalObstacles.length > 0) {
            const y = p1[1];
            const minX = Math.min(p1[0], p2[0]);
            const maxX = Math.max(p1[0], p2[0]);
            const goingRight = p2[0] > p1[0];
            // Room a hop needs from each end of the segment: past a bend, the corner's radius plus the hop's
            // (8 + 6); at the arrow's source, just the hop plus a little; at its target, room for the arrowhead (10px).
            // (A flat 18px dropped crossings next to a source, e.g. an arrow rising just right of a decision vertex.)
            const endRoom = (k) => (k === 0 ? 8 : k === points.length - 1 ? 10 : 14);
            const lo1 = endRoom(i), lo2 = endRoom(i + 1);
            const minRoom = goingRight ? lo1 : lo2, maxRoom = goingRight ? lo2 : lo1;

            const hops = [];
            verticalObstacles.forEach(obs => {
              const vx = obs.x;
              if (vx > minX + minRoom && vx < maxX - maxRoom && y > obs.yMin + 8 && y < obs.yMax - 8) {
                hops.push(vx);
              }
            });

            hops.sort((a, b) => goingRight ? a - b : b - a);
            hops.forEach(vx => {
              expanded.push({ isHop: true, x: vx, y: y, dir: goingRight ? 1 : -1 });
            });
          }
          expanded.push(p2);
        }

        // Render rounded quarter-arc corners (r=8) and semicircular hops (r=6). Every bend gets the same radius r;
        // it shrinks only when a segment is too short to hold it (a segment shared by two bends gives each half).
        const hopR = 6;
        const hopEdge = (h, side) => [h.x + side * hopR * h.dir, h.y];   // side -1: where the hop starts, +1: ends
        let d = `M ${expanded[0][0]} ${expanded[0][1]}`;
        for (let i = 1; i < expanded.length; i++) {
          const item = expanded[i];
          if (item.isHop) {
            const hx = item.x;
            const hy = item.y;
            const dir = item.dir;
            d += ` L ${(hx - hopR * dir).toFixed(1)} ${hy.toFixed(1)}`;
            d += ` A ${hopR} ${hopR} 0 0 1 ${(hx + hopR * dir).toFixed(1)} ${hy.toFixed(1)}`;
            continue;
          }

          const prev = expanded[i - 1];
          const next = i < expanded.length - 1 ? expanded[i + 1] : null;

          if (next) {
            // A hop next to the bend bounds that segment like an end point does (its arc needs the rest)
            const pPrev = prev.isHop ? hopEdge(prev, 1) : prev;
            const pCurr = item;
            const pNext = next.isHop ? hopEdge(next, -1) : next;

            const vIn = [pCurr[0] - pPrev[0], pCurr[1] - pPrev[1]];
            const vOut = [pNext[0] - pCurr[0], pNext[1] - pCurr[1]];
            const lenIn = Math.hypot(vIn[0], vIn[1]);
            const lenOut = Math.hypot(vOut[0], vOut[1]);

            if (lenIn > 0.5 && lenOut > 0.5) {
              // The first segment and hop-bounded segments belong to this bend alone; others are shared
              const roomIn = (i - 1 === 0 || prev.isHop) ? lenIn : lenIn / 2;
              const roomOut = next.isHop ? lenOut : lenOut / 2;
              const curR = Math.min(r, roomIn, roomOut);
              const startX = pCurr[0] - (vIn[0] / lenIn) * curR;
              const startY = pCurr[1] - (vIn[1] / lenIn) * curR;
              const endX = pCurr[0] + (vOut[0] / lenOut) * curR;
              const endY = pCurr[1] + (vOut[1] / lenOut) * curR;

              d += ` L ${startX.toFixed(1)} ${startY.toFixed(1)}`;
              d += ` Q ${pCurr[0].toFixed(1)} ${pCurr[1].toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`;
              continue;
            }
          }
          d += ` L ${item[0]} ${item[1]}`;
        }
        return d;
      }

      // The last straight leg before an arrowhead: long enough for the corner's curve (8px), a clear stretch and the head (10px)
      const MIN_LAST_LEG = 30, MIN_FIRST_LEG = 12;
      const lastLeg = (pts) => {
        const a = pts[pts.length - 2], b = pts[pts.length - 1];
        return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
      };
      // Gives cramped arrowheads room: slides the channel before a short last leg away from the target. Arrows that share the
      // channel into one contact point move together. `ok(edge, pts)` rejects a move that hits a step or another arrow; then
      // a smaller move is tried. An arrow with a single bend has no channel to slide and stays as it is.
      function lengthenLastLegs(edges, polylines, ok) {
        const done = new Set();
        edges.forEach(e => {
          const pts = polylines[e.id];
          if (done.has(e.id) || !pts || pts.length < 4 || lastLeg(pts) >= MIN_LAST_LEG) return;
          const end = pts[pts.length - 1], turn = pts[pts.length - 2];
          const ax = Math.abs(end[1] - turn[1]) < 1 ? 0 : 1, dir = Math.sign(turn[ax] - end[ax]);
          if (!dir) return;
          const group = edges.filter(o => {
            const q = polylines[o.id];
            return q && o.to === e.to && q.length >= 4 && Math.abs(q[q.length - 1][0] - end[0]) < 1
              && Math.abs(q[q.length - 1][1] - end[1]) < 1 && Math.abs(q[q.length - 2][ax] - turn[ax]) < 1;
          });
          group.forEach(o => done.add(o.id));
          for (let d = Math.ceil(MIN_LAST_LEG - lastLeg(pts)); d >= 2; d -= 2) {
            const moved = group.map(o => {
              const q = polylines[o.id].map(p => [...p]), n = q.length, before = q[n - 3][ax] - q[n - 4][ax];
              q[n - 2][ax] += d * dir;
              q[n - 3][ax] += d * dir;
              const after = q[n - 3][ax] - q[n - 4][ax];
              return Math.sign(after) === Math.sign(before) && Math.abs(after) >= MIN_FIRST_LEG ? q : null;
            });
            if (!moved.every((q, i) => q && ok(group[i], q, group))) continue;
            group.forEach((o, i) => { polylines[o.id] = moved[i]; });
            break;
          }
        });
      }

      // Branches of one decision that share a point: the point stays with the straight branch (else the one that turns
      // last), and the others start beside it on the slanted sides, each toward the side it turns to, so every answer has
      // its own line from the diamond on. A backup only: branches with one label keep sharing, and `ok(edge, pts)` rejects
      // a move that hits a step or another arrow, which then keeps the shared point.
      const FAN_SLOTS = [0.3, 0.64];   // distance from the point, as a share of half the diamond's side
      function fanDecisionBranches(decisions, outEdges, rects, polylines, ok) {
        const text = (e) => (e.label || '').trim().toLowerCase();
        decisions.forEach(id => {
          const r = rects[id], points = {};
          if (!r) return;
          (outEdges[id] || []).forEach(e => {
            const p = polylines[e.id];
            if (p && e.to !== id) (points[`${Math.round(p[0][0])},${Math.round(p[0][1])}`] ||= []).push(e);
          });
          Object.values(points).forEach(group => {
            if (new Set(group.map(text)).size < 2) return;
            const run = (e) => {
              const p = polylines[e.id];
              return p.length < 3 ? Infinity : Math.abs(p[1][0] - p[0][0]) + Math.abs(p[1][1] - p[0][1]);
            };
            const order = [...group].sort((a, b) => run(b) - run(a) || (a.id < b.id ? -1 : 1)), stay = order[0];
            const used = { '-1': [], 1: [] };
            // Nearest slot first for the branch that turns last, so branches to one side never cross each other
            order.slice(1).filter(e => text(e) !== text(stay)).forEach(e => {
              const p = polylines[e.id];
              if (p.length < 3) return;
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
            if ((e.label || '').trim().toLowerCase() === (o.label || '').trim().toLowerCase() || e.to === o.to) return;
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
