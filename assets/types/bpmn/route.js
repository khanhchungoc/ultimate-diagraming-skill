      // BPMN routing on top of the shared router: where attached (boundary) events sit on a task's border, the arrows that
      // start at them, and the message arrows. Runs AFTER the shared router: its routes are fixed lines the new arrows
      // work around. Attached arrows first, messages last. Pure and deterministic
      // (no DOM); all boxes are in screen px. Needs curve-path.js and ortho-router.js (buildCurvedPathWithHops,
      // pickClearLabelPosition, flowLabelMetrics).
      const ATTACHED_SIZE = 32, ATTACHED_GAP = 8, ATTACHED_STUB = 20, ATTACHED_APPROACH = 24, ATTACHED_SLOT = 22;
      const ATTACHED_BEND = 80, ATTACHED_CROSS = 150, ATTACHED_NEAR = 14;
      const ATTACHED_DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];   // right, down, left, up (opposite = +2)
      const ATTACHED_SIDES = { right: 0, bottom: 1, left: 2, top: 3 };

      // events: [{ id, hostId, toIds }]; boxes: Map -> Map eventId -> { x, y, w, h, side }
      function placeAttachedEvents({ boxes, events, tb }) {
        const groups = new Map();
        events.forEach((ev, i) => {
          const host = boxes.get(ev.hostId), to = boxes.get((ev.toIds || [])[0]);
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
        const out = new Map();
        groups.forEach(list => {
          // The farthest downstream target takes the slot nearest the downstream corner, so the arrows do not cross
          list.sort((a, b) => b.far - a.far || a.i - b.i);
          list.forEach(({ ev, host, side }, k) => {
            const back = ATTACHED_SIZE / 2 + ATTACHED_GAP + k * (ATTACHED_SIZE + ATTACHED_GAP);
            const cx = side === 'left' ? host.x : side === 'right' ? host.x + host.w : host.x + host.w - back;
            const cy = side === 'top' ? host.y : side === 'bottom' ? host.y + host.h : host.y + host.h - back;
            out.set(ev.id, { x: cx - ATTACHED_SIZE / 2, y: cy - ATTACHED_SIZE / 2, w: ATTACHED_SIZE, h: ATTACHED_SIZE, side });
          });
        });
        return out;
      }

      const attachedSegments = (points, edgeId, to) => points.slice(1).map((b, i) => (
        { a: points[i], b, edgeId, to, last: i === points.length - 2 }));

      const bpmnOverlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

      // The box a label pill takes (the page wraps it to the same width)
      function bpmnLabelSize(text, maxW) {
        const m = flowLabelMetrics();
        const w = Math.min(maxW, Math.max(48, text.length * m.edgeLabel + 20));
        const h = Math.max(28, Math.ceil(text.length * m.edgeWrap / w) * 18 + 8);
        return { w, h };
      }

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

      // Cheapest way from any of `starts` ({ p, dir, cost }) into any of `goals` ({ side, p, cost }) on the grid.
      // A* with the straight distance to the nearest goal (never more than the real cost, as a step costs its length).
      function attachedSearch(starts, goals, xs, ys, stepCost) {
        const nx = xs.length, total = nx * ys.length * 4;
        const dist = new Float64Array(total).fill(Infinity), prev = new Int32Array(total).fill(-1);
        const cache = new Map(), heap = [], startOf = new Map();
        const est = state => {
          const n = state >> 2, x = xs[n % nx], y = ys[Math.floor(n / nx)];
          let h = Infinity;
          for (const g of goals) { const d = Math.abs(g.p[0] - x) + Math.abs(g.p[1] - y) + g.cost; if (d < h) h = d; }
          return h;
        };
        const push = (cost, state, goal) => {
          heap.push([cost + (goal ? 0 : est(state)), state, goal, cost]);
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
        const at = p => ys.indexOf(p[1]) * nx + xs.indexOf(p[0]);
        goals.forEach(g => {
          const k = at(g.p);
          if (!goalAt.has(k)) goalAt.set(k, []);
          goalAt.get(k).push(g);
        });
        starts.forEach(st => {
          const state = at(st.p) * 4 + st.dir;
          if (st.cost < dist[state]) { dist[state] = st.cost; startOf.set(state, st); push(st.cost, state, null); }
        });
        while (heap.length) {
          const [, state, goal, cost] = pop();
          if (goal) {
            const points = [];
            let s = state;
            for (;; s = prev[s]) {
              points.unshift([xs[(s >> 2) % nx], ys[Math.floor((s >> 2) / nx)]]);
              if (prev[s] < 0) break;
            }
            return { points, goal, start: startOf.get(s) };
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

      // Grid lines around boxes, through the middles of the gaps between them, beside lines and lane borders
      function attachedGrid(boxes, segs, laneDividers, tb, wx, wy) {
        const ex = [], ey = [];
        const axis = (list, lo, size) => list.push(lo - 20, lo + size + 20, lo + size / 2);
        boxes.forEach(b => { axis(ex, b.x, b.w); axis(ey, b.y, b.h); });
        [['x', 'w', ex], ['y', 'h', ey]].forEach(([k, s, list]) => {   // middles of the gaps between boxes
          let reach = -Infinity;
          [...boxes].sort((a, b) => a[k] - b[k]).forEach(b => {
            if (b[k] > reach && reach > -Infinity) list.push((reach + b[k]) / 2);
            reach = Math.max(reach, b[k] + b[s]);
          });
          list.push(Math.min(...boxes.map(b => b[k])) - 36, reach + 36);
        });
        laneDividers.forEach(v => (tb ? ex : ey).push(v - 16, v + 16));
        segs.forEach(s => {
          if (Math.abs(s.a[0] - s.b[0]) < 1) ex.push(s.a[0] - 16, s.a[0] + 16);
          else ey.push(s.a[1] - 16, s.a[1] + 16);
        });
        return [attachedLines(wx, ex), attachedLines(wy, ey)];
      }

      // No repeated points and none in the middle of a straight run
      function attachedTidy(points) {
        const p = points.filter((q, i) => i === 0 || Math.hypot(q[0] - points[i - 1][0], q[1] - points[i - 1][1]) > 0.5);
        return p.filter((q, i) => {
          const a = p[i - 1], b = p[i + 1];
          return !a || !b || Math.abs((q[0] - a[0]) * (b[1] - q[1]) - (q[1] - a[1]) * (b[0] - q[0])) > 0.5;
        });
      }

      const attachedGrow = (b, c) => ({ x: b.x - c, y: b.y - c, w: b.w + 2 * c, h: b.h + 2 * c });
      const attachedVerticals = segs => segs.filter(s => Math.abs(s.a[0] - s.b[0]) < 1)
        .map(s => ({ x: s.a[0], yMin: Math.min(s.a[1], s.b[1]), yMax: Math.max(s.a[1], s.b[1]) }));

      // Place the label of every routed arrow once all arrows are in place, and round its corners (with hops)
      // `spots` (optional): (route) -> points tried first; the first that covers nothing takes the label
      function attachedFinish(routed, segs, nodeBoxes, labels, labelMaxW, spots = () => []) {
        const out = new Map();
        routed.forEach(route => {
          const { e, icon, target, points, port } = route;
          const others = segs.filter(s => s.edgeId !== e.id);
          const near = others.map((s, i) => [i, s.a, s.b]);
          const pill = (e.label || '').trim() ? bpmnLabelSize(e.label.trim(), labelMaxW) : null;
          const free = ([x, y]) => {
            const b = { x: x - pill.w / 2, y: y - pill.h / 2, w: pill.w, h: pill.h };
            return !nodeBoxes.concat(labels).some(o => bpmnOverlaps(b, o))
              && !others.some(s => bpmnOverlaps(b, { x: Math.min(s.a[0], s.b[0]), y: Math.min(s.a[1], s.b[1]), w: Math.abs(s.a[0] - s.b[0]), h: Math.abs(s.a[1] - s.b[1]) }));
          };
          const first = pill && spots(route).find(free);
          const spot = first ? { x: first[0], y: first[1] }
            : pickClearLabelPosition(points, port, e.label || '', () => nodeBoxes, labels, () => near, labelMaxW);
          const size = (e.label || '').trim() ? bpmnLabelSize(e.label.trim(), labelMaxW) : { w: 0, h: 0 };
          if (size.w) labels.push({ x: spot.x - size.w / 2, y: spot.y - size.h / 2, ...size });
          out.set(e.id, { path: buildCurvedPathWithHops(points, attachedVerticals(others), 8), points,
            midX: spot.x, midY: spot.y, lw: size.w, lh: size.h, fromRect: icon, toRect: target });
        });
        return out;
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

      // Common state of the routing passes: the arrows already drawn and the label boxes they took
      function attachedContext({ routes, mainEdges, labelMaxW }) {
        const segs = [], labels = [], leaving = new Map(), entering = new Map();
        const note = (map, id, p) => { if (!map.has(id)) map.set(id, []); map.get(id).push(p); };
        mainEdges.forEach(e => {
          const r = routes.get(e.id);
          if (!r || !r.points) return;
          segs.push(...attachedSegments(r.points, e.id, e.to));
          note(leaving, e.from, r.points[0]);
          note(entering, e.to, r.points[r.points.length - 1]);
          if ((e.label || '').trim()) {
            const size = bpmnLabelSize(e.label.trim(), labelMaxW);
            labels.push({ x: r.midX - size.w / 2, y: r.midY - size.h / 2, ...size });
          }
        });
        return { segs, labels, leaving, entering, note };
      }

      // edges: [{ id, from: eventId, to: nodeId, label }]; boxes, eventBoxes, routes: Maps (routes: the main router's
      // result); mainEdges: the arrows of `routes`; `round`: ids of circle and diamond targets (vertex ends only);
      // reserved: label boxes no arrow may cross; laneDividers: screen offsets across the lanes.
      // Returns { out: Map edgeId -> route, ctx } (ctx carries on into routeMessageEdges).
      function routeAttachedEdges({ boxes, eventBoxes, edges, routes, labelMaxW, mainEdges = [], round = new Set(), reserved = [], laneDividers = [], tb = false }) {
        const ctx = attachedContext({ routes, mainEdges, labelMaxW });
        const { segs, labels } = ctx;
        const nodeBoxes = [...boxes.values()], icons = [...eventBoxes.values()];
        // Lane borders: an arrow may cross one but not run along it, where it would not show
        const laneLines = laneDividers.map(v => ({ a: tb ? [v, -1e6] : [-1e6, v], b: tb ? [v, 1e6] : [1e6, v], lane: true }));
        // The way out of each icon: other arrows keep off it
        const exits = icons.map(b => {
          const [dx, dy] = ATTACHED_DIRS[ATTACHED_SIDES[b.side]], len = ATTACHED_STUB + 8;
          return { x: b.x + Math.min(0, dx) * len, y: b.y + Math.min(0, dy) * len, w: b.w + Math.abs(dx) * len, h: b.h + Math.abs(dy) * len };
        });
        const routed = [];
        edges.forEach(e => {
          const icon = eventBoxes.get(e.from), target = boxes.get(e.to);
          if (!icon || !target) return;
          const side = ATTACHED_SIDES[icon.side], [ox, oy] = ATTACHED_DIRS[side];
          const from = [icon.x + icon.w / 2 + ox * icon.w / 2, icon.y + icon.h / 2 + oy * icon.h / 2];
          const stub = [from[0] + ox * ATTACHED_STUB, from[1] + oy * ATTACHED_STUB];
          let found = null;
          // Full clearance first; tighter when nothing fits; at last no obstacles, so a route always comes back
          for (const clear of [16, 10, 8, 2, null]) {
            const obstacles = clear === null ? [] : [
              ...nodeBoxes.map(b => attachedGrow(b, clear)),
              ...icons.map((b, i) => (b === icon ? attachedGrow(b, Math.min(clear, 4)) : attachedGrow(exits[i], Math.min(clear, 8)))),
              ...reserved.map(b => attachedGrow(b, Math.min(clear, 2)))];
            const lines = segs.concat(laneLines);
            const stepCost = (p, q) => attachedStepCost(p, q, obstacles, lines, labels, e.to);
            const others = obstacles.filter((o, i) => nodeBoxes[i] !== target);
            const goals = attachedGoals(target, round.has(e.to), ctx.leaving.get(e.to) || [], stub,
              (end, p) => attachedStepCost(end, p, others, [], [], e.to) < Infinity,
              (p, end) => attachedStepCost(p, end, [], segs, labels, e.to));
            if (!goals.length) continue;
            const [xs, ys] = attachedGrid(nodeBoxes.concat(icons, reserved), segs, laneDividers, tb,
              [stub[0], ...goals.map(g => g.p[0])], [stub[1], ...goals.map(g => g.p[1])]);
            found = attachedSearch([{ p: stub, dir: side, cost: 0 }], goals, xs, ys, stepCost);
            if (found) break;
          }
          const points = attachedTidy(found ? [from, ...found.points, found.goal.end]
            : [from, stub, [target.x + target.w / 2, target.y]]);
          routed.push({ e, icon, target, points, port: icon.side });
          segs.push(...attachedSegments(points, e.id, e.to));
        });
        return { out: attachedFinish(routed, segs, nodeBoxes.concat(icons, reserved), labels, labelMaxW), ctx };
      }

      // --- MESSAGE ARROWS ---
      const MESSAGE_GAP = 24, MESSAGE_LABEL_AT = 36;

      // Places a message may start or end on one end: { side, end, p, cost }.
      // `shape`: { box, kind: 'task' | 'round' | 'icon' | 'bar', side } ; `aim`: the other end's centre
      function messageSpots(shape, aim, used, clear) {
        const { box: b, kind } = shape, spots = [];
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
        const add = (side, end, cost) => {
          if (used.some(u => Math.hypot(u[0] - end[0], u[1] - end[1]) < MESSAGE_GAP - 1)) return;
          const [dx, dy] = ATTACHED_DIRS[side];
          const p = [end[0] + dx * ATTACHED_APPROACH, end[1] + dy * ATTACHED_APPROACH];
          if (clear(end, p)) spots.push({ side, end, p, cost });
        };
        if (kind === 'bar') {
          // the long side that faces the pool: positions in line with the other end, and beside it
          const side = shape.side, horiz = side === 1 || side === 3;
          const fix = side === 0 ? b.x + b.w : side === 2 ? b.x : side === 1 ? b.y + b.h : b.y;
          const lo = (horiz ? b.x : b.y) + 16, hi = (horiz ? b.x + b.w : b.y + b.h) - 16;
          const want = horiz ? aim[0] : aim[1];
          for (let k = -8; k <= 8; k++) {
            const at = Math.min(hi, Math.max(lo, want + k * MESSAGE_GAP));
            add(side, horiz ? [at, fix] : [fix, at], Math.abs(at - want) * 0.5);
          }
          return spots;
        }
        Object.values(ATTACHED_SIDES).forEach(side => {
          if (kind === 'icon' && side === (ATTACHED_SIDES[b.side] + 2) % 4) return;   // the side inside the host
          const [dx, dy] = ATTACHED_DIRS[side];
          // the side facing the other end costs nothing, the opposite one most
          const to = [aim[0] - cx, aim[1] - cy], len = Math.hypot(to[0], to[1]) || 1;
          const turn = (1 - (dx * to[0] + dy * to[1]) / len) * 30;
          (kind === 'task' ? [0, -MESSAGE_GAP, MESSAGE_GAP, -2 * MESSAGE_GAP, 2 * MESSAGE_GAP] : [0]).forEach(off => {
            if (Math.abs(off) > (dx ? b.h : b.w) / 2 - 8) return;
            add(side, [dx ? cx + dx * b.w / 2 : cx + off, dy ? cy + dy * b.h / 2 : cy + off], turn + Math.abs(off) * 0.5);
          });
        });
        return spots;
      }

      // messages: [{ id, from, to, label }]; shapes: Map id -> { box, kind, side } (side: a bar's side facing the pool)
      // ctx: from routeAttachedEdges. Obstacles: every step, icon and label; bars only when they are an end.
      function routeMessageEdges({ messages, shapes, boxes, eventBoxes, ctx, labelMaxW, reserved = [], borders = [], laneDividers = [], tb = false }) {
        const { segs, labels } = ctx;
        const nodeBoxes = [...boxes.values()], icons = [...eventBoxes.values()];
        const laneLines = laneDividers.map(v => ({ a: tb ? [v, -1e6] : [-1e6, v], b: tb ? [v, 1e6] : [1e6, v], lane: true }));
        const used = new Map(), routed = [];
        messages.forEach(e => {
          const a = shapes.get(e.from), z = shapes.get(e.to);
          if (!a || !z) return;
          const centre = s => [s.box.x + s.box.w / 2, s.box.y + s.box.h / 2];
          // two bars or a bar and the pool: aim at the middle of the shorter one
          const aimA = centre(z), aimZ = centre(a);
          const taken = id => [...(used.get(id) || []), ...(ctx.leaving.get(id) || []), ...(ctx.entering.get(id) || [])];
          let found = null, startSpots = [], goals = [];
          for (const clear of [16, 8, 2, null]) {
            const bars = [a, z].filter(s => s.kind === 'bar' && !s.pool).map(s => s.box);
            const obstacles = clear === null ? [] : [
              ...nodeBoxes.map(b => attachedGrow(b, clear)), ...icons.map(b => attachedGrow(b, Math.min(clear, 6))),
              ...bars.map(b => attachedGrow(b, Math.min(clear, 8))),
              ...reserved.map(b => attachedGrow(b, Math.min(clear, 4))), ...labels.map(b => attachedGrow(b, Math.min(clear, 2)))];
            const open = (end, p, shape) => attachedStepCost(end, p,
              obstacles.filter(o => !(o.x <= end[0] && end[0] <= o.x + o.w && o.y <= end[1] && end[1] <= o.y + o.h)), [], [], e.id) < Infinity;
            const spots = (shape, aim, id) => messageSpots(shape, aim, taken(id), (end, p) => open(end, p, shape));
            startSpots = spots(a, aimA, e.from);
            goals = spots(z, aimZ, e.to);
            if (!startSpots.length || !goals.length) continue;
            const lines = segs.concat(laneLines);
            const stepCost = (p, q) => attachedStepCost(p, q, obstacles, lines, labels, e.id);
            const all = nodeBoxes.concat(icons, reserved, [a.box, z.box]);
            const [xs, ys] = attachedGrid(all, segs, laneDividers, tb,
              [...startSpots, ...goals].map(g => g.p[0]), [...startSpots, ...goals].map(g => g.p[1]));
            found = attachedSearch(startSpots.map(s => ({ ...s, dir: s.side })), goals, xs, ys, stepCost);
            if (found) break;
          }
          let points;
          if (found) points = attachedTidy([found.start.end, ...found.points, found.goal.end]);
          else points = attachedTidy([centre(a), [centre(z)[0], centre(a)[1]], centre(z)]);
          ctx.note(used, e.from, points[0]);
          ctx.note(used, e.to, points[points.length - 1]);
          const port = found ? ['right', 'bottom', 'left', 'top'][found.start.side] : 'right';
          routed.push({ e, icon: a.box, target: z.box, points, port, a, z });
          segs.push(...attachedSegments(points, e.id, e.to));
        });
        const solid = nodeBoxes.concat(icons, reserved, [...shapes.values()].filter(s => s.kind === 'bar' && !s.pool).map(s => s.box));
        // A message's label goes in the gap beside a closed pool, when its arrow is long enough there
        const gapSpots = ({ points, a, z }) => [[a, points[0], points[1]], [z, points[points.length - 1], points[points.length - 2]]]
          .filter(([shape, end, next]) => shape.kind === 'bar' && !shape.pool && Math.hypot(next[0] - end[0], next[1] - end[1]) > MESSAGE_LABEL_AT)
          .map(([, end, next]) => {
            const k = MESSAGE_LABEL_AT / Math.hypot(next[0] - end[0], next[1] - end[1]);
            return [end[0] + (next[0] - end[0]) * k, end[1] + (next[1] - end[1]) * k];
          });
        return attachedFinish(routed, segs, solid, labels.concat(borders), labelMaxW, gapSpots);
      }
