      // --- FLOWCHART LAYOUT ---
      // The swimlane layout itself is assets/shell/lane-layout.js (runLayoutEngine, LE, loopSides).

      // The view a flowchart opens in: its own "view" when it has one, else plain Boxes for a diagram with no lanes or one
      // lane (there is no who-does-what to show), else Swimlanes. Only a view that differs from this default is stored.
      const flowView = (data) => data.view || ((data.lanes || []).length < 2 ? 'boxes' : 'swimlanes');
      const flowDir = (data) => (data && data.direction) || (flowView(data || {}) === 'boxes' ? 'TB' : 'LR');

      // Switch LE to the profile for `data.direction` (Boxes defaults to TB; Swimlanes defaults to LR)
      const useDirection = (data) => setLaneDirection(flowDir(data) === 'TB');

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
