      // --- FINAL PASS OVER A SWIMLANE FLOWCHART ---
      // Runs once, after the layout engine has placed every step and connector (engine.js finishDiagram). Lanes keep their
      // order. It first moves a main step beside its decision on, in line with it; then, along the flow only, it closes empty stretches between step columns, then moves steps later
      // into free columns where that straightens arrows. Every move is judged on the arrows as the router draws them.
      // Plain script (globals only); it needs lane-layout.js (LE, loopSides), engine.js (CONN, useDirection) and ortho-router.js at call time.

      // Screen sizes of the small shapes: a labelled start/end is a slim pill, an unlabelled one a circle
      const DOT_SIZE = 40;
      const TERMINAL_HEIGHT = 56;

      // Which steps a spec entry belongs to (the page's spec badges; `isNode` says whether a step id exists)
      const specBodyOf = (entry) => (typeof entry === 'string' ? entry
        : (entry && typeof entry === 'object' && !Array.isArray(entry) ? String(entry.body || '') : ''));
      function specNodesOf(key, entry, isNode) {
        if (key === '_overview') return [];
        if (typeof entry === 'string') return isNode(key) ? [key] : [];
        if (entry && typeof entry === 'object' && !Array.isArray(entry) && Array.isArray(entry.nodes)) {
          return [...new Set(entry.nodes.filter(id => id && isNode(id)).map(String))];
        }
        return [];
      }

      // shortcut: past these arrow counts the passes are skipped to keep a layout under about 5 s; raise them when the
      // router gets faster
      const ALIGN_MAX_EDGES = 48;
      const CLOSE_MAX_EDGES = 70;
      const ALIGN = {
        MAX_PASSES: 6, MAX_TRIED: 12,   // moves made at most, and candidate moves routed per move
        REACH: 4,                       // columns a step may move later
        WIDE_GAP: 1.4,                  // a gap over this many columns is an empty stretch
        CLOSE_STEP: 24,                 // widths tried when a stretch is closed
        LONGER_COST: 2500, FIX_COST: 1000, LENGTH_COST: 0.2, MIN_SCORE: -600,
      };

      // What the passes need to know about one laid-out diagram
      function alignContext(data) {
        const lanes = data.lanes || [];
        // A fixed order, whatever order the input lists them in (a saved page sorts them): ties must break the same way
        const laneOf = new Map(lanes.map((l, i) => [l.id, i]));
        const nodes = [...(data.nodes || [])].sort((a, b) => a.x - b.x || laneOf.get(a.laneId) - laneOf.get(b.laneId) || a.y - b.y
          || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        const edges = (data.edges || []).filter(e => e.from !== e.to);
        const byId = {}; nodes.forEach(n => { byId[n.id] = n; });
        const steps = nodes.filter(n => !isConnector(n));
        const top = {}, laneDividers = [];
        let y = 0;
        lanes.forEach(l => { top[l.id] = y; y += l.height || LE.LANE_MIN; laneDividers.push(y); });
        laneDividers.pop();
        // each connector circle belongs to the step on its other end and moves with it
        const host = {};
        nodes.filter(isConnector).forEach(c => {
          const e = edges.find(x => x.from === c.id || x.to === c.id);
          const other = e && byId[e.from === c.id ? e.to : e.from];
          if (other && !isConnector(other)) host[c.id] = other.id;
        });
        const forward = edges.filter(e => byId[e.from] && byId[e.to] && !isConnector(byId[e.from]) && !isConnector(byId[e.to])
          && byId[e.to].x > byId[e.from].x - 1);
        const specs = data.specs && typeof data.specs === 'object' && !Array.isArray(data.specs) ? data.specs : {};
        const badged = new Set(Object.keys(specs).filter(k => specBodyOf(specs[k]).trim())
          .flatMap(k => specNodesOf(k, specs[k], id => !!byId[id])));
        const ctx = { lanes, nodes, edges, byId, steps, host, forward, top, laneDividers, badged, tb: LE.LABEL_ACROSS, routes: new Map() };
        ctx.clashLimit = countClashes(ctx);
        return ctx;
      }

      const slotAlong = (n) => (isConnector(n) ? CONN.SIZE : LE.NODE_W);
      const slotAcross = (n) => (isConnector(n) ? CONN.SIZE : n.type === 'decision' ? LE.DEC_H : LE.NODE_H);
      const positionKey = (ctx) => ctx.nodes.map(n => Math.round(n.x)).join();
      const xsOf = (ctx) => ctx.nodes.map(n => n.x);
      const setXs = (ctx, xs) => ctx.nodes.forEach((n, i) => { n.x = xs[i]; });

      // The box the page draws for a node, in screen coordinates: a shape smaller than its slot sits in the middle of it
      function screenBox(ctx, n) {
        const lr = LE_PROFILES.LR, terminal = n.type === 'start' || n.type === 'end';
        const [w, h] = isConnector(n) ? [CONN.SIZE, CONN.SIZE]
          : terminal ? ((n.label || '').trim() ? [lr.NODE_W, TERMINAL_HEIGHT] : [DOT_SIZE, DOT_SIZE])
            : [lr.NODE_W, n.type === 'decision' ? lr.DEC_H : lr.NODE_H];
        const along = ctx.tb ? h : w, across = ctx.tb ? w : h;
        const x = n.x + (slotAlong(n) - along) / 2, y = ctx.top[n.laneId] + n.y + (slotAcross(n) - across) / 2;
        return ctx.tb ? { x: y, y: x, w: across, h: along } : { x, y, w: along, h: across };
      }

      // Bends, length, crossings, shared runs and arrows running through a step, for the positions as they are now
      function measureArrows(ctx) {
        const key = positionKey(ctx);
        let m = ctx.routes.get(key);
        if (!m) ctx.routes.set(key, m = routeAndCount(ctx));
        return m;
      }
      function routeAndCount(ctx) {
        const boxes = {};
        ctx.nodes.forEach(n => { boxes[n.id] = screenBox(ctx, n); });
        const routes = routeEdgesOrthogonal({
          chartData: { nodes: ctx.nodes, edges: ctx.edges }, tb: ctx.tb, boxes, laneDividers: ctx.laneDividers,
          loopSide: loopSides(ctx.nodes, ctx.edges, ctx.lanes), outlineInset: null, labelMaxW: LE.LABEL_MAX_W,
          hasBadge: id => ctx.badged.has(id),
        });
        const legs = [], trouble = {};
        let bends = 0, len = 0, hit = 0;
        ctx.edges.forEach(e => {
          if (!routes[e.id] || !routes[e.id].points) return;
          const pts = tidyPoints(routes[e.id].points);
          bends += pts.length - 2;
          trouble[e.id] = pts.length - 2;
          for (let k = 1; k < pts.length; k++) {
            const a = pts[k - 1], b = pts[k];
            const leg = { id: e.id, from: e.from, to: e.to, flat: Math.abs(a[1] - b[1]) < 1,
              x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
            legs.push(leg);
            len += leg.x1 - leg.x0 + leg.y1 - leg.y0;
            for (const id in boxes) {
              const r = boxes[id];
              if (id !== e.from && id !== e.to && leg.x0 < r.x + r.w - 2 && leg.x1 > r.x + 2 && leg.y0 < r.y + r.h - 2 && leg.y1 > r.y + 2) hit++;
            }
          }
        });
        return { bends, cross: countCrossings(legs, trouble), shared: countShared(legs), hit, len, trouble };
      }
      // Crossings between legs of different arrows; each one is added to both arrows' `trouble`
      function countCrossings(legs, trouble) {
        let cross = 0;
        for (let i = 0; i < legs.length; i++) {
          for (let j = i + 1; j < legs.length; j++) {
            const a = legs[i], b = legs[j];
            if (a.id === b.id || a.flat === b.flat) continue;
            const h = a.flat ? a : b, v = a.flat ? b : a;
            if (v.x0 > h.x0 + 2 && v.x0 < h.x1 - 2 && h.y0 > v.y0 + 2 && h.y0 < v.y1 - 2) {
              cross++; trouble[a.id]++; trouble[b.id]++;
            }
          }
        }
        return cross;
      }

      // Legs of unrelated arrows drawn along the same line, where a reader follows the wrong one. Arrows with a common
      // source or target run together on purpose.
      function countShared(legs) {
        let shared = 0;
        for (let i = 0; i < legs.length; i++) {
          for (let j = i + 1; j < legs.length; j++) {
            const a = legs[i], b = legs[j];
            if (a.id === b.id || a.flat !== b.flat || a.from === b.from || a.to === b.to) continue;
            const apart = a.flat ? Math.abs(a.y0 - b.y0) : Math.abs(a.x0 - b.x0);
            const run = a.flat ? Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) : Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
            if (apart < 4 && run > 8) shared++;
          }
        }
        return shared;
      }

      // Pairs of nodes in one lane that sit on top of or too close to each other
      function countClashes(ctx) {
        const near = (a, b) => a.laneId === b.laneId
          && a.x < b.x + slotAlong(b) + 16 && b.x < a.x + slotAlong(a) + 16
          && a.y < b.y + slotAcross(b) + 8 && b.y < a.y + slotAcross(a) + 8;
        return ctx.nodes.reduce((sum, a, i) => sum + ctx.nodes.slice(i + 1).filter(b => near(a, b)).length, 0);
      }

      // --- Empty stretches: everything after one moves back together, as far as arrows, labels and circles allow ---
      // The least distance along the flow between the two ends of a forward arrow (room for its label)
      function arrowRoom(ctx, e) {
        const u = ctx.byId[e.from], v = ctx.byId[e.to];
        const t = String(e.label || '').trim();
        if (!t || (ctx.tb && u.laneId !== v.laneId)) return LE.TIGHT_STEP;
        return Math.max(LE.TIGHT_STEP, LE.NODE_W + labelGapOf(t));
      }
      // Moves the nodes `ids` back so the gap before them is `want` wide; keeps the move only if nothing gets worse
      function tryClose(ctx, ids, shift, now) {
        const old = xsOf(ctx);
        ctx.nodes.forEach(n => { if (ids.has(n.id)) n.x -= shift; });
        const roomy = ctx.forward.every(e => ids.has(e.from) === ids.has(e.to)
          || ctx.byId[e.to].x - ctx.byId[e.from].x >= arrowRoom(ctx, e) - 1);
        if (roomy && countClashes(ctx) <= ctx.clashLimit) {
          const m = measureArrows(ctx);
          if (m.cross <= now.cross && m.shared <= now.shared && m.hit <= now.hit && m.bends <= now.bends) return m;
        }
        setXs(ctx, old);
        return null;
      }
      function closeGaps(ctx, now) {
        const cols = [...new Set(ctx.steps.map(n => n.x))].sort((a, b) => a - b);
        for (let i = 1; i < cols.length; i++) {
          const gap = cols[i] - cols[i - 1];
          if (gap < LE.COL_WIDTH * ALIGN.WIDE_GAP) continue;
          const ids = new Set(ctx.steps.filter(n => n.x >= cols[i] - 0.5).map(n => n.id));
          Object.keys(ctx.host).forEach(c => { if (ids.has(ctx.host[c])) ids.add(c); });
          for (let want = LE.COL_WIDTH; want < gap - 20; want += ALIGN.CLOSE_STEP) {
            const m = tryClose(ctx, ids, gap - want, now);
            if (!m) continue;
            now = m;
            for (let k = i; k < cols.length; k++) cols[k] -= gap - want;
            break;
          }
        }
        return now;
      }

      // --- A step beside its decision moves on ---
      // A main step drawn beside its decision (same lane, same place along the flow) that hands off to another lane reads
      // as a parallel branch. It moves down one place, in line with the decision, and everything after it moves with it.
      // A step with a loop back is a side step and stays where it is.
      function besideArrows(ctx) {
        return ctx.edges.filter(e => {
          const u = ctx.byId[e.from], v = ctx.byId[e.to];
          if (!u || !v || u.type !== 'decision' || isConnector(v) || u.laneId !== v.laneId) return false;
          if (Math.abs(u.x - v.x) > 20 || Math.abs(u.y - v.y) < 1) return false;
          const outs = ctx.edges.filter(o => o.from === v.id);
          return !outs.some(o => o.to === u.id || o.feedback || (ctx.byId[o.to] && ctx.byId[o.to].x < v.x - 20))
            && outs.some(o => ctx.byId[o.to] && ctx.byId[o.to].laneId !== v.laneId);
        });
      }
      // Moves the step `e` points to in line with its decision, with all that follows, one place along the flow
      function moveBlock(ctx, e) {
        const u = ctx.byId[e.from], v = ctx.byId[e.to], x0 = u.x;
        const block = new Set([v.id]);
        for (const id of block) {
          ctx.forward.forEach(f => { if (f.from === id && f.to !== u.id && ctx.byId[f.to].x >= x0 - 20) block.add(f.to); });
        }
        ctx.nodes.forEach(n => { if (n.x > x0 + 20) block.add(n.id); });
        Object.keys(ctx.host).forEach(c => { if (block.has(ctx.host[c])) block.add(c); });
        const lane = ctx.nodes.filter(n => n.laneId === v.laneId);
        const firstRow = () => Math.min(...lane.filter(n => !isConnector(n)).map(n => n.y));
        const top = firstRow(), dy = u.y - v.y, step = Math.max(LE.COL_WIDTH, arrowRoom(ctx, e));
        ctx.nodes.forEach(n => { if (block.has(n.id)) n.x += step; });
        lane.forEach(n => { if (n === v || ctx.host[n.id] === v.id) n.y += dy; });
        const lift = firstRow() - top;
        lane.forEach(n => { n.y -= lift; });
      }
      // A lane's size across the flow once its rows changed (the same rule the page's renderer sizes lanes with)
      function laneSize(data, lane) {
        const xById = {}; data.nodes.forEach(n => { xById[n.id] = n.x; });
        const inLane = data.nodes.filter(n => n.laneId === lane.id);
        const bottom = Math.max(0, ...inLane.filter(n => !isConnector(n)).map(n => n.y + slotAcross(n)));
        const circles = Math.max(0, ...inLane.filter(isConnector).map(n => n.y + CONN.SIZE + CONN.EDGE));
        const loopRoom = laneLoopRooms(data.nodes, data.edges || [], data.lanes, lane.id, id => xById[id] || 0).far;
        return Math.max(LE.LANE_MIN, bottom + Math.max(LE.BOTTOM_PAD, loopRoom), circles);
      }
      // Applies the rule wherever it draws nothing worse: no new crossing, clash, shared line or arrow through a step
      function moveBesideSteps(data) {
        const refused = new Set();
        for (;;) {
          const ctx = alignContext(data);
          const e = besideArrows(ctx).find(x => !refused.has(x.id));
          if (!e) return;
          const now = measureArrows(ctx);
          const nodes = ctx.nodes.map(n => ({ n, x: n.x, y: n.y }));
          const lane = ctx.lanes.find(l => l.id === ctx.byId[e.to].laneId), height = lane.height;
          moveBlock(ctx, e);
          lane.height = Math.min(height || LE.LANE_MIN, laneSize(data, lane));
          const next = alignContext(data);
          const m = measureArrows(next);
          if (m.cross <= now.cross && m.shared <= now.shared && m.hit <= now.hit && countClashes(next) <= ctx.clashLimit) continue;
          nodes.forEach(o => { o.n.x = o.x; o.n.y = o.y; });
          lane.height = height;
          refused.add(e.id);
        }
      }

      // --- Moving steps later ---
      // A quick guess of an arrow's bends without routing: straight, one turn, or more, with steps in the way
      function guessBends(ctx, e) {
        const a = ctx.byId[e.from], b = ctx.byId[e.to];
        const ax = a.x + slotAlong(a) / 2, bx = b.x + slotAlong(b) / 2;
        const ay = ctx.top[a.laneId] + a.y + slotAcross(a) / 2, by = ctx.top[b.laneId] + b.y + slotAcross(b) / 2;
        const free = (x1, y1, x2, y2) => ctx.nodes.every(n => {
          if (n === a || n === b) return true;
          const y = ctx.top[n.laneId] + n.y;
          return Math.max(x1, x2) < n.x - 6 || Math.min(x1, x2) > n.x + slotAlong(n) + 6
            || Math.max(y1, y2) < y - 6 || Math.min(y1, y2) > y + slotAcross(n) + 6;
        });
        if (Math.abs(ax - bx) < slotAlong(a) * 0.3 || Math.abs(ay - by) < 28) return free(ax, ay, bx, by) ? 0 : 3;
        return (free(ax, ay, bx, ay) && free(bx, ay, bx, by)) || (free(ax, ay, ax, by) && free(ax, by, bx, by)) ? 1 : 2;
      }
      const guessTotal = (ctx) => ctx.edges.reduce((sum, e) => sum + guessBends(ctx, e), 0);

      // The distance a moved step keeps to the next one: what it has now, never more than a column (or a tight step)
      const keptDistance = (ctx, u, v, d) => Math.min(d,
        ctx.edges.some(e => e.from === u.id && e.to === v.id && e.label) ? LE.COL_WIDTH : LE.TIGHT_STEP);

      // Moves the steps after a moved one along so the order along the flow holds. `keep` 'all' keeps every distance;
      // otherwise only same-lane and same-column pairs keep theirs. False when a step has no column left to go to.
      function pushSuccessors(ctx, old, cols, keep) {
        for (let round = 0; round <= 15; round++) {
          let again = false;
          for (const e of ctx.forward) {
            const u = ctx.byId[e.from], v = ctx.byId[e.to], d = old.get(v.id) - old.get(u.id);
            const need = keep === 'all' ? d : u.laneId === v.laneId || d < 1 ? keptDistance(ctx, u, v, d) : 0;
            if (v.x - u.x >= need - 1) continue;
            const x = keep === 'all' ? u.x + need : cols.find(c => c >= u.x + need - 1);
            if (x === undefined) return false;
            v.x = x;
            again = true;
          }
          if (!again) return true;
        }
        return false;
      }
      // Neighbours in another lane and in the same column as a moved step move with it, unless that breaks an order
      function pullPartners(ctx, old) {
        const tooClose = (f) => {
          const u = ctx.byId[f.from], v = ctx.byId[f.to];
          const need = u.laneId === v.laneId ? keptDistance(ctx, u, v, old.get(v.id) - old.get(u.id)) : 0;
          return v.x - u.x < need - 1;
        };
        ctx.steps.forEach(m => {
          if (m.x === old.get(m.id)) return;
          ctx.edges.forEach(e => {
            const w = ctx.byId[e.from === m.id ? e.to : e.to === m.id ? e.from : m.id];
            if (w === m || isConnector(w) || w.laneId === m.laneId || w.x !== old.get(w.id) || Math.abs(w.x - m.x) > 60) return;
            const kept = w.x;
            w.x = m.x;
            if (ctx.forward.some(f => (f.from === w.id || f.to === w.id) && tooClose(f))) w.x = kept;
          });
        });
      }

      // Every way to move one step (and what must follow) that the quick guess says can help, best first
      function alignCandidates(ctx, maxX) {
        const old = new Map(ctx.nodes.map(n => [n.id, n.x]));
        const before = xsOf(ctx);
        const cols = [...new Set(ctx.steps.map(n => Math.round(n.x)))].sort((a, b) => a - b);
        if (cols[cols.length - 1] <= maxX + 1) cols.push(cols[cols.length - 1] + LE.COL_WIDTH);
        const guess = guessTotal(ctx), seen = new Set(), found = [];
        const lastX = Math.max(...ctx.steps.map(n => old.get(n.id)));
        const tryMove = (n, x, mode) => {
          n.x = x;
          const ok = pushSuccessors(ctx, old, cols, mode);
          if (ok && mode === 'partners') pullPartners(ctx, old);
          Object.keys(ctx.host).forEach(c => { ctx.byId[c].x = old.get(c) + ctx.byId[ctx.host[c]].x - old.get(ctx.host[c]); });
          const key = positionKey(ctx), far = Math.max(...ctx.steps.map(m => m.x));
          if (ok && !seen.has(key) && far <= maxX + LE.COL_WIDTH + 1 && countClashes(ctx) <= ctx.clashLimit) {
            seen.add(key);
            const grow = Math.max(0, far - lastX) / LE.COL_WIDTH;
            const score = guessTotal(ctx) - guess + grow * 2;
            if (score < 1) found.push({ score, grow, xs: xsOf(ctx) });
          }
          setXs(ctx, before);
        };
        for (const n of ctx.steps) {
          if (!ctx.forward.some(e => e.to === n.id)) continue;
          const outs = ctx.forward.filter(e => e.from === n.id)
            .map(e => keptDistance(ctx, n, ctx.byId[e.to], ctx.byId[e.to].x - n.x)).filter(d => d > 0);
          const targets = new Set([...cols, ...outs.flatMap(d => cols.map(c => c - d))]);
          for (const x of targets) {
            if (x <= n.x + 1 || x > n.x + LE.COL_WIDTH * ALIGN.REACH) continue;
            for (const mode of ['same-lane', 'all', 'partners']) tryMove(n, x, mode);
          }
        }
        return found.sort((a, b) => a.score - b.score);
      }

      // The routed candidate that straightens the most for the least: bends must drop; crossings, shared runs and hits
      // must not rise
      function bestMove(ctx, candidates, now) {
        const before = xsOf(ctx);
        let best = null;
        // a move pays off only where the arrows of the moved steps have something to lose
        const worthIt = (c) => {
          const moved = new Set(ctx.nodes.filter((n, i) => c.xs[i] !== before[i]).map(n => n.id));
          return ctx.edges.reduce((sum, e) => sum + (moved.has(e.from) || moved.has(e.to) ? now.trouble[e.id] || 0 : 0), 0) >= 2;
        };
        for (const c of candidates.filter(worthIt).slice(0, ALIGN.MAX_TRIED)) {
          setXs(ctx, c.xs);
          const m = measureArrows(ctx);
          const bends = m.bends - now.bends, cross = m.cross - now.cross;
          if (cross > 0 || m.shared > now.shared || m.hit > now.hit || bends >= 0 || -(bends + cross) < 2) continue;
          const score = c.grow * ALIGN.LONGER_COST + (bends + cross) * ALIGN.FIX_COST + (m.len - now.len) * ALIGN.LENGTH_COST;
          if (score < ALIGN.MIN_SCORE && (!best || score < best.score)) best = { score, m, xs: c.xs };
        }
        setXs(ctx, before);
        return best;
      }
      function moveLaterSteps(ctx, now) {
        const maxX = Math.max(...ctx.steps.map(n => n.x));
        for (let pass = 0; pass < ALIGN.MAX_PASSES; pass++) {
          const win = bestMove(ctx, alignCandidates(ctx, maxX), now);
          if (!win) break;
          setXs(ctx, win.xs);
          now = win.m;
        }
        return now;
      }

      // The pass itself: changes the positions of a laid-out swimlane flowchart in place
      function alignLateSteps(data) {
        useDirection(data);
        let ctx = alignContext(data);
        if (!ctx.steps.length || ctx.edges.length > CLOSE_MAX_EDGES) return;
        moveBesideSteps(data);
        ctx = alignContext(data);
        let now = closeGaps(ctx, measureArrows(ctx));
        if (ctx.edges.length > ALIGN_MAX_EDGES) return;
        now = moveLaterSteps(ctx, now);
        closeGaps(ctx, now);
      }
