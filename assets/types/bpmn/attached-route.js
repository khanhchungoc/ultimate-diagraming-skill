      // BPMN attached (boundary) events: where the icons sit on a task's border, and the arrows that start at them.
      // Runs AFTER the shared router: its routes are fixed lines the attached arrows work around. Pure and deterministic
      // (no DOM); all boxes are in screen px. Needs curve-path.js and ortho-router.js (buildCurvedPathWithHops,
      // pickClearLabelPosition, flowLabelMetrics).
      const ATTACHED_SIZE = 32, ATTACHED_GAP = 8, ATTACHED_STUB = 20, ATTACHED_APPROACH = 24, ATTACHED_SLOT = 22;
      const ATTACHED_BEND = 80, ATTACHED_CROSS = 150, ATTACHED_NEAR = 14;
      const ATTACHED_DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];   // right, down, left, up (opposite = +2)
      const ATTACHED_SIDES = { right: 0, bottom: 1, left: 2, top: 3 };

      // events: [{ id, hostId, toIds }] -> { eventId: { x, y, w, h, side } }
      function placeAttachedEvents({ boxes, events, tb }) {
        const groups = new Map();
        events.forEach((ev, i) => {
          const host = boxes[ev.hostId], to = boxes[(ev.toIds || [])[0]];
          if (!host) return;
          let side = tb ? 'right' : 'bottom', far = 0;
          if (to) {
            const cx = to.x + to.w / 2, cy = to.y + to.h / 2;
            if (!tb && cy < host.y - 8) side = 'top';
            if (tb && cx < host.x - 8) side = 'left';
            far = tb ? cy : cx;
          }
          const key = `${ev.hostId}|${side}`;
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push({ ev, i, far, host, side });
        });
        const out = {};
        groups.forEach(list => {
          // The farthest downstream target takes the slot nearest the downstream corner, so the arrows do not cross
          list.sort((a, b) => b.far - a.far || a.i - b.i);
          list.forEach(({ ev, host, side }, k) => {
            const back = ATTACHED_SIZE / 2 + ATTACHED_GAP + k * (ATTACHED_SIZE + ATTACHED_GAP);
            const cx = side === 'left' ? host.x : side === 'right' ? host.x + host.w : host.x + host.w - back;
            const cy = side === 'top' ? host.y : side === 'bottom' ? host.y + host.h : host.y + host.h - back;
            out[ev.id] = { x: cx - ATTACHED_SIZE / 2, y: cy - ATTACHED_SIZE / 2, w: ATTACHED_SIZE, h: ATTACHED_SIZE, side };
          });
        });
        return out;
      }

      const attachedSegments = (points, edgeId, to) => points.slice(1).map((b, i) => (
        { a: points[i], b, edgeId, to, last: i === points.length - 2 }));

      // Cost of one straight grid step over the existing lines and labels; Infinity when it enters an obstacle
      function attachedStepCost(p, q, obstacles, segs, labels, to) {
        const x1 = Math.min(p[0], q[0]), x2 = Math.max(p[0], q[0]), y1 = Math.min(p[1], q[1]), y2 = Math.max(p[1], q[1]);
        for (const o of obstacles) if (x2 > o.x && x1 < o.x + o.w && y2 > o.y && y1 < o.y + o.h) return Infinity;
        const horiz = y1 === y2, run = horiz ? 0 : 1, fix = 1 - run;
        const lo = horiz ? x1 : y1, hi = horiz ? x2 : y2, at = p[fix];
        let cost = hi - lo;
        for (const s of segs) {
          const sHoriz = Math.abs(s.a[1] - s.b[1]) < 1;
          if (sHoriz === horiz) {
            const gap = Math.abs(s.a[fix] - at);
            if (gap >= ATTACHED_NEAR) continue;
            const len = Math.min(hi, Math.max(s.a[run], s.b[run])) - Math.max(lo, Math.min(s.a[run], s.b[run]));
            // Running into the same step along another arrow's last leg is a merge, not an overlap
            if (len > 0 && !(gap < 1 && s.last && s.to === to)) cost += len * 4 + 60;
          } else if (!s.lane) {
            const x = s.a[run], a = Math.min(s.a[fix], s.b[fix]), b = Math.max(s.a[fix], s.b[fix]);
            const forward = q[run] > p[run];   // half-open, so a crossing on a grid line counts once
            if (at > a && at < b && (forward ? x > p[run] && x <= q[run] : x < p[run] && x >= q[run])) cost += ATTACHED_CROSS;
          }
        }
        for (const l of labels) if (x2 > l.x && x1 < l.x + l.w && y2 > l.y && y1 < l.y + l.h) cost += 120;
        return cost;
      }

      // Sorted grid lines: the wanted ones stay exact, optional ones closer than 4px to a kept line are dropped
      function attachedLines(wanted, optional) {
        const kept = [...new Set(wanted)];
        [...optional].sort((a, b) => a - b).forEach(v => { if (kept.every(k => Math.abs(k - v) >= 4)) kept.push(v); });
        return kept.sort((a, b) => a - b);
      }

      function attachedSearch(start, dir, goals, xs, ys, stepCost) {
        const nx = xs.length, total = nx * ys.length * 4;
        const dist = new Float64Array(total).fill(Infinity), prev = new Int32Array(total).fill(-1);
        const cache = new Map(), heap = [];
        const push = (cost, state, goal) => {
          heap.push([cost, state, goal]);
          for (let i = heap.length - 1; i > 0;) {
            const up = (i - 1) >> 1;
            if (heap[up][0] <= heap[i][0]) break;
            [heap[up], heap[i]] = [heap[i], heap[up]]; i = up;
          }
        };
        const pop = () => {
          const top = heap[0], last = heap.pop();
          if (heap.length) {
            heap[0] = last;
            for (let i = 0;;) {
              let m = i;
              for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
              if (m === i) break;
              [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
            }
          }
          return top;
        };
        const goalAt = new Map();
        goals.forEach(g => {
          const k = ys.indexOf(g.p[1]) * nx + xs.indexOf(g.p[0]);
          if (!goalAt.has(k)) goalAt.set(k, []);
          goalAt.get(k).push(g);
        });
        const first = (ys.indexOf(start[1]) * nx + xs.indexOf(start[0])) * 4 + dir;
        dist[first] = 0; push(0, first, null);
        while (heap.length) {
          const [cost, state, goal] = pop();
          if (goal) {
            const points = [];
            for (let s = state; s >= 0; s = prev[s]) points.unshift([xs[(s >> 2) % nx], ys[Math.floor((s >> 2) / nx)]]);
            return { points, goal };
          }
          if (cost > dist[state]) continue;
          const node = state >> 2, d = state & 3, ix = node % nx, iy = Math.floor(node / nx);
          (goalAt.get(node) || []).forEach(g => {
            const into = (g.side + 2) % 4;
            if (d !== g.side) push(cost + g.cost + (d === into ? 0 : ATTACHED_BEND), state, g);
          });
          for (let nd = 0; nd < 4; nd++) {
            if (nd === (d + 2) % 4) continue;
            const jx = ix + ATTACHED_DIRS[nd][0], jy = iy + ATTACHED_DIRS[nd][1];
            if (jx < 0 || jy < 0 || jx >= nx || jy >= ys.length) continue;
            const next = jy * nx + jx, key = node * 4 + nd;
            let step = cache.get(key);
            if (step === undefined) { step = stepCost([xs[ix], ys[iy]], [xs[jx], ys[jy]]); cache.set(key, step); }
            const c = cost + step + (nd === d ? 0 : ATTACHED_BEND), ns = next * 4 + nd;
            if (c < dist[ns]) { dist[ns] = c; prev[ns] = state; push(c, ns, null); }
          }
        }
        return null;
      }

      // Ways into the target: side middles (and offset slots beside them; a diamond has its four vertices only).
      // A spot another main arrow leaves from is not offered. `stub` adds the spot in line with the icon, for a straight arrow.
      function attachedGoals(box, diamond, leaving, stub, clear, lineCost) {
        const goals = [], cx = box.x + box.w / 2, cy = box.y + box.h / 2;
        Object.values(ATTACHED_SIDES).forEach(side => {
          const [dx, dy] = ATTACHED_DIRS[side];
          const inLine = dx ? stub[1] - cy : stub[0] - cx;
          (diamond ? [0] : [0, -ATTACHED_SLOT, ATTACHED_SLOT, inLine]).forEach(off => {
            const end = [dx ? cx + dx * box.w / 2 : cx + off, dy ? cy + dy * box.h / 2 : cy + off];
            if (!diamond && Math.abs(off) > (dx ? box.h : box.w) / 2 - 10) return;
            if (leaving.some(l => Math.abs(l[0] - end[0]) < 16 && Math.abs(l[1] - end[1]) < 16)) return;
            const p = [end[0] + dx * ATTACHED_APPROACH, end[1] + dy * ATTACHED_APPROACH];
            if (clear(end, p)) goals.push({ side, end, p, cost: lineCost(p, end) + (off === inLine ? 10 : off ? 40 : 0) });
          });
        });
        return goals;
      }

      // edges: [{ id, from: eventId, to: nodeId, label }]; routes: the main router's result; mainEdges: the arrows of
      // `routes` (for their ends and label text); laneDividers as measured. Returns the same shape as routeEdgesOrthogonal.
      function routeAttachedEdges({ boxes, eventBoxes, edges, routes, labelMaxW, mainEdges = [], diamonds = new Set(), laneDividers = [], tb = false }) {
        const FONT_M = flowLabelMetrics();
        const labelBox = (x, y, text) => {
          const w = Math.min(labelMaxW, Math.max(48, text.length * FONT_M.edgeLabel + 20));
          const h = Math.max(28, Math.ceil(text.length * FONT_M.edgeWrap / w) * 18 + 8);
          return { x: x - w / 2, y: y - h / 2, w, h };
        };
        const segs = [], labels = [], leaving = {};
        mainEdges.forEach(e => {
          const r = routes[e.id];
          if (!r || !r.points) return;
          segs.push(...attachedSegments(r.points, e.id, e.to));
          (leaving[e.from] = leaving[e.from] || []).push(r.points[0]);
          if ((e.label || '').trim()) labels.push(labelBox(r.midX, r.midY, e.label.trim()));
        });
        const nodeBoxes = Object.values(boxes), icons = Object.values(eventBoxes);
        // Lane borders: an arrow may cross one but not run along it, where it would not show
        const laneLines = laneDividers.map(v => ({ a: tb ? [v, -1e6] : [-1e6, v], b: tb ? [v, 1e6] : [1e6, v], lane: true }));
        // The way out of each icon: other arrows keep off it
        const exits = icons.map(b => {
          const [dx, dy] = ATTACHED_DIRS[ATTACHED_SIDES[b.side]], len = ATTACHED_STUB + 8;
          return { x: b.x + Math.min(0, dx) * len, y: b.y + Math.min(0, dy) * len, w: b.w + Math.abs(dx) * len, h: b.h + Math.abs(dy) * len };
        });
        const out = {}, routed = [];
        edges.forEach(e => {
          const icon = eventBoxes[e.from], target = boxes[e.to];
          if (!icon || !target) return;
          const side = ATTACHED_SIDES[icon.side], [ox, oy] = ATTACHED_DIRS[side];
          const from = [icon.x + icon.w / 2 + ox * icon.w / 2, icon.y + icon.h / 2 + oy * icon.h / 2];
          const stub = [from[0] + ox * ATTACHED_STUB, from[1] + oy * ATTACHED_STUB];
          let found = null;
          // Full clearance first; tighter when nothing fits; at last no obstacles, so a route always comes back
          for (const clear of [16, 10, 8, 2, null]) {
            const grow = (b, c) => ({ x: b.x - c, y: b.y - c, w: b.w + 2 * c, h: b.h + 2 * c });
            const obstacles = clear === null ? [] : [
              ...nodeBoxes.map(b => grow(b, clear)),
              ...icons.map((b, i) => (b === icon ? grow(b, Math.min(clear, 4)) : grow(exits[i], Math.min(clear, 8))))];
            const lines = segs.concat(laneLines);
            const stepCost = (p, q) => attachedStepCost(p, q, obstacles, lines, labels, e.to);
            const others = obstacles.filter((o, i) => nodeBoxes[i] !== target);
            const goals = attachedGoals(target, diamonds.has(e.to), leaving[e.to] || [], stub,
              (end, p) => attachedStepCost(end, p, others, [], [], e.to) < Infinity,
              (p, end) => attachedStepCost(p, end, [], segs, labels, e.to));
            const wx = [stub[0], ...goals.map(g => g.p[0])], wy = [stub[1], ...goals.map(g => g.p[1])];
            const ex = [], ey = [];
            const axis = (list, lo, size) => list.push(lo - 20, lo + size + 20, lo + size / 2);
            nodeBoxes.concat(icons).forEach(b => { axis(ex, b.x, b.w); axis(ey, b.y, b.h); });
            [['x', 'w', ex], ['y', 'h', ey]].forEach(([k, s, list]) => {   // middles of the gaps between steps
              let reach = -Infinity;
              [...nodeBoxes].sort((a, b) => a[k] - b[k]).forEach(b => {
                if (b[k] > reach && reach > -Infinity) list.push((reach + b[k]) / 2);
                reach = Math.max(reach, b[k] + b[s]);
              });
              list.push(Math.min(...nodeBoxes.map(b => b[k])) - 36, reach + 36);
            });
            laneDividers.forEach(v => (tb ? ex : ey).push(v - 16, v + 16));
            segs.forEach(s => {
              if (Math.abs(s.a[0] - s.b[0]) < 1) ex.push(s.a[0] - 16, s.a[0] + 16);
              else ey.push(s.a[1] - 16, s.a[1] + 16);
            });
            found = attachedSearch(stub, side, goals, attachedLines(wx, ex), attachedLines(wy, ey), stepCost);
            if (found) break;
          }
          let points = found ? [from, ...found.points, found.goal.end] : [from, stub, [target.x + target.w / 2, target.y]];
          points = points.filter((p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 0.5);
          points = points.filter((p, i) => {
            const a = points[i - 1], b = points[i + 1];
            return !a || !b || Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 0.5;
          });
          routed.push({ e, icon, target, points });
          segs.push(...attachedSegments(points, e.id, e.to));
        });
        // Labels and hops once every arrow is in place, so a label also keeps clear of the arrows routed after its own
        routed.forEach(({ e, icon, target, points }) => {
          const others = segs.filter(s => s.edgeId !== e.id);
          const verticals = others.filter(s => Math.abs(s.a[0] - s.b[0]) < 1)
            .map(s => ({ x: s.a[0], yMin: Math.min(s.a[1], s.b[1]), yMax: Math.max(s.a[1], s.b[1]) }));
          const near = others.map((s, i) => [i, s.a, s.b]);
          const spot = pickClearLabelPosition(points, icon.side, e.label || '', () => nodeBoxes.concat(icons), labels,
            () => near, labelMaxW);
          if ((e.label || '').trim()) labels.push(labelBox(spot.x, spot.y, e.label.trim()));
          out[e.id] = { path: buildCurvedPathWithHops(points, verticals, 8), points, midX: spot.x, midY: spot.y,
            fromRect: icon, toRect: target };
        });
        return out;
      }
