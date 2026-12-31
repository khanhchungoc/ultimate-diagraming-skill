      // --- BPMN LAYOUT ENGINE ---
      // Pure JS, no DOM. The lane layout is shared with the flowchart (assets/shell/lane-layout.js), the arrows with
      // assets/shell/ortho-router.js, and attached events and messages are route.js. The page draws only from data.geo.
      //
      // Positions are kept like the flowchart's: node.x / node.y is the corner of the node's grid slot in flow terms
      // (x along the flow, y across the node's lane) and lane.height is the lane's size across the flow.
      // data.geo (screen px; derived, never saved):
      //   { w, h, tb, pool: { x, y, w, h, header } | null, lanes: { id: rect }, participants: { id: rect },
      //     nodes: { id: rect }, events: { id: rect + side }, labels: { id: rect + align + text },
      //     notes: { id: rect + link: [[x, y], [x, y]] | null }, edges / messages: { id: { path, points, midX, midY,
      //     label, lw, lh } } }   (label: the text on the arrow, centred at midX / midY in a box lw x lh)
      // Input ids are only used as Map keys and as keys of prototype-less objects: any string is safe.
      const BPMN = {
        TASK_W: 144, TASK_H: 96, EVENT: 44, GATEWAY: 60,
        DATA_OBJ_W: 36, DATA_OBJ_H: 44, DATA_STORE_W: 50, DATA_STORE_H: 44, GROUP_PAD: 16, GROUP_TOP_PAD: 32,
        LANE_GUTTER: 12, LANE_PILL_PAD: 48, LANE_PILL_MAX: 260, LANE_PILL_H: 32, POOL_HEADER: 36, BAR: 56, BAR_GAP: 72, BAR_STACK: 16,
        LABEL_W: 140, LABEL_LINES: 3, LABEL_LINE_H: 18, ROOM_LR: 80, NOTE_W: 160, NOTE_PAD: 8, TASK_ICON: 18, SUB_MARK: 16, MARGIN: 8, END_PAD: 48,
      };
      const BPMN_EVENTS = new Set(['start', 'end', 'catch', 'throw']);
      const BPMN_GATEWAYS = new Set(['exclusive', 'parallel', 'inclusive', 'eventBased', 'complex', 'parallelEventBased']);
      const bpmnKind = n => (BPMN_GATEWAYS.has(n.type) ? 'gateway' : BPMN_EVENTS.has(n.type) ? 'event' : 'task');
      const bpmnText = v => String(v == null ? '' : v).trim();

      // The diagram with every id replaced by a short one, so ids from a file never meet the shared code's plain objects
      function bpmnModel(data) {
        const list = v => (Array.isArray(v) ? v.filter(o => o && typeof o === 'object') : []);
        const pad = (p, i) => p + String(i).padStart(5, '0');
        const lanes = list(data.lanes).map((l, i) => ({ src: l, id: pad('l', i), height: l.height }));
        if (!lanes.length) lanes.push({ src: { id: 'lane' }, id: pad('l', 0) });
        const laneOf = new Map(lanes.map(l => [l.src.id, l.id]));
        const nodes = list(data.nodes).map((n, i) => ({
          src: n, id: pad('n', i), kind: bpmnKind(n), laneId: laneOf.get(n.laneId) || lanes[0].id,
          type: bpmnKind(n) === 'gateway' ? 'decision' : 'task', label: bpmnText(n.label),
        }));
        const nodeOf = new Map(nodes.map(n => [n.src.id, n.id]));
        const events = list(data.events).filter(e => nodeOf.has(e.host))
          .map((e, i) => ({ src: e, id: pad('v', i), host: nodeOf.get(e.host), label: bpmnText(e.label) }));
        const eventOf = new Map(events.map(e => [e.src.id, e]));
        const edges = [], attached = [];
        list(data.edges).forEach((e, i) => {
          const to = nodeOf.get(e.to), event = eventOf.get(e.from), from = nodeOf.get(e.from);
          if (!to) return;
          const out = { src: e, id: pad('e', i), to, label: bpmnText(e.label) };
          if (event) attached.push({ ...out, event: event.id, from: event.host, label: out.label || event.label });
          else if (from) edges.push({ ...out, from });
        });
        return { lanes, nodes, events, edges, attached };
      }

      // Lanes stack vertically after `left` / `top` in horizontal LR mode.
      function bpmnFrame(lanes, left, top) {
        const start = new Map();
        let across = 0;
        lanes.forEach(l => { start.set(l.id, across); across += l.height; });
        const rect = (x, y, w, h) => ({ x: left + x, y: top + y, w, h });
        return { start, across, rect };
      }

      // Each node's shape, centred in its grid slot (a slot is at least one task, or the expanded subprocess's size)
      function bpmnBoxes(model, frame) {
        return new Map(model.nodes.map(n => {
          const slotW = Math.max(BPMN.TASK_W, n.w), slotH = Math.max(BPMN.TASK_H, n.h);
          const r = frame.rect(n.x, frame.start.get(n.laneId) + n.y, slotW, slotH);
          return [n.id, { x: r.x + (r.w - n.w) / 2, y: r.y + (r.h - n.h) / 2, w: n.w, h: n.h }];
        }));
      }

      // What an event icon must leave free on a task: the type icon's corner, expanded title, and bottom marker band
      function bpmnKeep(model, boxes) {
        return new Map(model.nodes.filter(n => n.kind === 'task').map(n => {
          const b = boxes.get(n.id), list = [];
          if (/^(user|service|manual|send|receive|script|businessRule)Task$/.test(n.src.type)) list.push({ x: b.x + 8, y: b.y + 8, w: BPMN.TASK_ICON, h: BPMN.TASK_ICON });
          if (n.src.expanded && bpmnText(n.label)) {
            list.push({ x: b.x + 8, y: b.y + 6, w: Math.min(b.w - 16, Math.max(80, bpmnText(n.label).length * FONT_M.title + 16)), h: 24 });
          }
          const hasSub = !n.src.expanded && (n.src.type === 'subprocess' || n.src.type === 'transaction' || n.src.type === 'adHocSubprocess' || n.src.type === 'callActivity');
          const hasAdHoc = n.src.type === 'adHocSubprocess';
          const markers = (n.src.loop ? 1 : 0) + (n.src.compensation ? 1 : 0) + (hasSub ? 1 : 0) + (hasAdHoc ? 1 : 0);
          if (markers > 0) {
            const w = markers * BPMN.SUB_MARK + (markers - 1) * 4;
            list.push({ x: b.x + (b.w - w) / 2, y: b.y + b.h - BPMN.SUB_MARK - 4, w, h: BPMN.SUB_MARK });
          }
          return [n.id, list];
        }));
      }

      function bpmnLayoutInner(node) {
        const inner = node.inner;
        const laneId = '__inner__';
        const subData = {
          diagramType: 'bpmn',
          direction: 'LR',
          lanes: [{ id: laneId, name: '' }],
          nodes: (inner.nodes || []).map(c => ({ ...c, laneId })),
          events: (inner.events || []).map(e => ({ ...e })),
          edges: (inner.edges || []).map(e => ({ ...e })),
          messages: [],
          dataItems: (inner.dataItems || []).map(d => ({ ...d })),
          dataLinks: (inner.dataLinks || []).map(d => ({ ...d })),
          groups: [],
          notes: (inner.notes || []).map(nt => ({ ...nt })),
        };
        if (subData.edges.length === 0) {
          const subModel = bpmnModel(subData);
          bpmnDirection();
          bpmnPrepareInners(subModel);
          const maxH = Math.max(BPMN.TASK_H, ...subModel.nodes.map(c => c.h));
          let curX = 0;
          subModel.nodes.forEach(c => {
            c.src.x = curX;
            c.src.y = Math.round((maxH - Math.max(BPMN.TASK_H, c.h)) / 8) * 4;
            curX += Math.max(BPMN.TASK_W, c.w) + 32;
          });
          subData.lanes[0].height = maxH + 48;
          routeDiagram(subData, { inner: true });
        } else {
          layoutDiagram(subData, { inner: true });
        }
        const bounds = bpmnInnerBounds(subData.geo);
        const innerW = Math.max(0, bounds.x1 - bounds.x0);
        const innerH = Math.max(0, bounds.y1 - bounds.y0);
        const titleW = bpmnText(node.label) ? Math.min(360, Math.ceil(bpmnText(node.label).length * FONT_M.title + 32)) : 0;
        const w = Math.max(220, Math.ceil(innerW + 48), titleW);
        const h = Math.max(140, Math.ceil(innerH + 68));
        return { w, h, bounds, geo: subData.geo };
      }

      function bpmnPrepareInners(model) {
        model.nodes.forEach(n => {
          if (n.src.expanded && n.src.inner && Array.isArray(n.src.inner.nodes) && n.src.inner.nodes.length) {
            const res = bpmnLayoutInner(n.src);
            n.w = res.w;
            n.h = res.h;
            n.innerLayout = res;
          } else {
            n.w = n.kind === 'task' ? BPMN.TASK_W : n.kind === 'event' ? BPMN.EVENT : BPMN.GATEWAY;
            n.h = n.kind === 'task' ? BPMN.TASK_H : n.w;
          }
        });
      }

      function bpmnExpandAdjust(model) {
        if (!model.nodes.some(n => n.w > BPMN.TASK_W || n.h > BPMN.TASK_H)) return;
        model.lanes.forEach(l => {
          const inLane = model.nodes.filter(n => n.laneId === l.id).sort((a, b) => a.x - b.x || a.y - b.y);
          for (let i = 0; i < inLane.length; i++) {
            const a = inLane[i], aw = Math.max(BPMN.TASK_W, a.w);
            for (let j = i + 1; j < inLane.length; j++) {
              const b = inLane[j];
              if (Math.abs(a.y - b.y) < 44 && b.x < a.x + aw + 32) {
                const shift = a.x + aw + 48 - b.x, cut = b.x - 1;
                model.nodes.forEach(m => { if (m.x >= cut) m.x += shift; });
              }
            }
          }
          if (!inLane.some(n => n.w > BPMN.TASK_W || n.h > BPMN.TASK_H)) return;
          const byY = [...inLane].sort((a, b) => a.y - b.y || a.x - b.x);
          const rows = [];
          byY.forEach(n => {
            if (!rows.length || n.y - rows[rows.length - 1][0].y >= 44) rows.push([n]);
            else rows[rows.length - 1].push(n);
          });
          const loops = laneLoopRooms(model.nodes, model.edges, model.lanes, l.id, nid => model.nodes.find(x => x.id === nid).x);
          if (rows.length === 1) {
            const rowH = Math.max(...rows[0].map(n => Math.max(BPMN.TASK_H, n.h)));
            const topPad = Math.max(32, loops.near || 0), botPad = Math.max(32, loops.far || 0);
            l.height = Math.max(l.height, rowH + topPad + botPad);
            const base = (loops.near || loops.far)
              ? Math.max(topPad, Math.floor((l.height - botPad - rowH) / 4) * 4)
              : Math.round((l.height - rowH) / 8) * 4;
            rows[0].forEach(n => { n.y = base + Math.round((rowH - Math.max(BPMN.TASK_H, n.h)) / 8) * 4; });
          } else {
            let curY = model.lanes.length > 1 ? 56 : 36;
            rows.forEach(row => {
              const rowH = Math.max(...row.map(n => Math.max(BPMN.TASK_H, n.h)));
              row.forEach(n => { n.y = Math.round((curY + (rowH - Math.max(BPMN.TASK_H, n.h)) / 2) / 4) * 4; });
              curY += rowH + 40;
            });
            l.height = Math.max(l.height, curY - 40 + 36);
          }
        });
      }

      // The attached events' spots, given the main arrows. Message partners aim the icon too: a closed pool lies far
      // above or below the lanes, a step where it is drawn.
      function bpmnAttachedEvents(data, model, boxes, routes, laneDividers, roomy) {
        const nodeAt = new Map(model.nodes.map(n => [n.src.id, boxes.get(n.id)]));
        const bars = new Map(bpmnBarSides(data, model).map(b => [b.p.id, b.after ? 1e5 : -1e5]));
        const aims = v => (data.messages || []).flatMap(m => {
          const other = m && (m.from === v.src.id ? m.to : m.to === v.src.id ? m.from : null);
          const host = boxes.get(v.host);
          if (nodeAt.has(other)) { const b = nodeAt.get(other); return [[b.x + b.w / 2, b.y + b.h / 2]]; }
          if (!bars.has(other)) return [];
          return [[host.x + host.w / 2, bars.get(other)]];
        });
        const main = model.edges.filter(e => e.label && routes.has(e.id)).map(e => {
          const r = routes.get(e.id), size = bpmnLabelSize(e.label, LE.LABEL_MAX_W);
          return { x: r.midX - size.w / 2, y: r.midY - size.h / 2, ...size };
        });
        return placeAttachedEvents({ boxes, routes, mainEdges: model.edges, laneDividers, labelMaxW: LE.LABEL_MAX_W, labels: main, roomy,
          keep: bpmnKeep(model, boxes), round: new Set(model.nodes.filter(n => n.kind !== 'task').map(n => n.id)),
          edges: model.attached.map(e => ({ id: e.id, from: e.event, to: e.to, label: e.label })),
          events: model.events.map(v => ({ id: v.id, hostId: v.host, aims: aims(v), toIds: model.attached.filter(e => e.event === v.id).map(e => e.to) })) });
      }

      // Main arrows: the flowchart's router on the real shape boxes
      function bpmnMainRoutes(model, boxes, laneDividers) {
        const kindOf = new Map(model.nodes.map(n => [n.id, n.kind]));
        return new Map(Object.entries(routeEdgesOrthogonal({
          chartData: { nodes: model.nodes.map(n => ({ id: n.id, laneId: n.laneId, type: n.kind === 'task' ? 'task' : n.kind === 'gateway' ? 'decision' : 'event' })),
            edges: model.edges.map(e => ({ id: e.id, from: e.from, to: e.to, label: e.label })) },
          tb: false, boxes: Object.fromEntries(boxes), laneDividers,
          loopSide: loopSides(model.nodes, model.edges, model.lanes), labelMaxW: LE.LABEL_MAX_W,
          outlineInset: (node, r, side, pos) => bpmnInset(kindOf.get(node.id), r, side, pos),
        })));
      }

      // The width of a floating name pill (icon and name), as the page draws it
      const bpmnPillW = name => Math.min(BPMN.LANE_PILL_MAX, bpmnText(name).length * FONT_M.label * 1.2 + BPMN.LANE_PILL_PAD);

      function bpmnDirection() {
        setLaneDirection(false);
        LE.DEC_H = LE.NODE_H;   // a gateway shares the task's slot, so its centre sits on the row line
      }

      // Sets node x / y and lane height, then data.geo
      function layoutDiagram(data, opts) {
        const model = bpmnModel(data);
        bpmnDirection();
        bpmnPrepareInners(model);
        const room = { after: Object.create(null), before: Object.create(null) };
        model.nodes.forEach(n => {
          if (n.w > BPMN.TASK_W) {
            const hasEv = model.events.some(v => v.host === n.id);
            room.after[n.id] = n.w - BPMN.TASK_W + (hasEv ? 64 : 56);
          }
        });
        const lanes = model.lanes.map(l => ({ id: l.id }));
        const nodes = model.nodes.map(n => ({ id: n.id, laneId: n.laneId, type: n.type, label: n.label }));
        // attached arrows go in as host -> target, listed last, so the main flow stays straight
        const edges = [...model.edges, ...model.attached].map(e => ({ id: e.id, from: e.from, to: e.to, label: e.label }));
        runLayoutEngine(lanes, nodes, edges, Object.keys(room.after).length ? room : undefined);
        model.nodes.forEach((n, i) => { n.x = nodes[i].x; n.y = nodes[i].y; });
        model.lanes.forEach((l, i) => { l.height = lanes[i].height || LE.LANE_MIN; });
        bpmnExpandAdjust(model);
        bpmnMakeRoom(data, model);
        model.nodes.forEach(n => { n.src.x = n.x; n.src.y = n.y; });
        model.lanes.forEach(l => { l.src.height = l.height; });
        routeDiagram(data, opts);
      }

      // An attached event's arrow and its label need space beside the task, on the side the icon sits
      function bpmnMakeRoom(data, model) {
        if (!model.events.length) return;
        const frame = bpmnFrame(model.lanes, 0, 0), boxes = bpmnBoxes(model, frame);
        const dividers = model.lanes.slice(0, -1).map(l => frame.start.get(l.id) + l.height);
        const icons = bpmnAttachedEvents(data, model, boxes, bpmnMainRoutes(model, boxes, dividers), dividers, ['top', 'bottom']);
        const room = BPMN.ROOM_LR;
        model.lanes.forEach(l => {
          const inLane = model.nodes.filter(n => n.laneId === l.id);
          let before = 0, after = 0;
          model.events.forEach(v => {
            const host = inLane.find(n => n.id === v.host), icon = icons.get(v.id);
            if (!host || !icon) return;
            const slot = Math.max(BPMN.TASK_H, host.h);
            // only an icon on a side that faces a neighbour lane needs room there
            if (icon.side === 'top') before = Math.max(before, room - host.y);
            else if (icon.side === 'bottom') after = Math.max(after, room - (l.height - host.y - slot));
          });
          inLane.forEach(n => { n.y += before; });
          l.height += before + after;
        });
      }

      // Words wrapped to at most LABEL_W and LABEL_LINES: the size of a label drawn outside its shape
      function bpmnWrap(text) {
        const cw = flowLabelMetrics().edgeLabel;
        let lines = 1, line = 0, longest = 0;
        labelWords(text).forEach(word => {
          const w = word.length * cw;
          if (line && line + cw + w > BPMN.LABEL_W - 8) { lines++; line = w; } else line += (line ? cw : 0) + w;
          longest = Math.max(longest, line);
        });
        return { w: Math.ceil(Math.min(BPMN.LABEL_W, longest + 8)), h: Math.min(BPMN.LABEL_LINES, lines) * BPMN.LABEL_LINE_H };
      }

      // Area two boxes share
      const bpmnOverlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
        * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
      const bpmnLegs = routes => [...routes].flatMap(r => r.points.slice(1).map((b, i) => {
        const a = r.points[i];
        return { x: Math.min(a[0], b[0]) - 2, y: Math.min(a[1], b[1]) - 2, w: Math.abs(a[0] - b[0]) + 4, h: Math.abs(a[1] - b[1]) + 4 };
      }));

      // A free spot for a label beside its shape: the first of `order` that touches nothing, else the least crowded
      function bpmnLabelSpot(shape, size, order, taken, inside) {
        const { x, y, w, h } = shape, cx = x + w / 2, cy = y + h / 2, G = 4;
        const at = {
          below: [cx - size.w / 2, y + h + G, 'center'], above: [cx - size.w / 2, y - G - size.h, 'center'],
          right: [x + w + G, cy - size.h / 2, 'left'], left: [x - G - size.w, cy - size.h / 2, 'right'],
          topRight: [cx + G, y - size.h, 'left'], bottomRight: [cx + G, y + h, 'left'],
          topLeft: [cx - G - size.w, y - size.h, 'right'], bottomLeft: [cx - G - size.w, y + h, 'right'],
        };
        let best = null, cost = Infinity;
        for (const name of order) {
          const [bx, by, align] = at[name], box = { x: bx, y: by, w: size.w, h: size.h, align };
          let c = taken.reduce((s, t) => s + bpmnOverlap(box, t), 0);
          c += (box.w * box.h - bpmnOverlap(box, inside)) * 2;   // past its lane
          if (c < cost) { best = box; cost = c; }
          if (!c) break;
        }
        return best;
      }

      // Where a closed pool's bar goes: the side of the pool nearest the mean lane of its message partners (tie: before)
      function bpmnBarSides(data, model) {
        const laneNo = new Map(model.lanes.map((l, i) => [l.id, i]));
        const where = new Map(model.nodes.map(n => [n.src.id, laneNo.get(n.laneId)]));
        model.events.forEach(v => where.set(v.src.id, where.get(model.nodes.find(n => n.id === v.host).src.id)));
        return (data.participants || []).map(p => {
          const seen = [];
          (data.messages || []).forEach(m => {
            const other = m.from === p.id ? m.to : m.to === p.id ? m.from : null;
            if (where.has(other)) seen.push(where.get(other));
          });
          const mean = seen.length ? seen.reduce((s, v) => s + v, 0) / seen.length : 0;
          return { p, after: mean > (model.lanes.length - 1) / 2 };
        });
      }

      function bpmnPlaceShapeLabels(model, boxes, icons, routes, laneRect, along) {
        const nodeByid = new Map(model.nodes.map(n => [n.id, n]));
        const mainLabels = model.edges.filter(e => e.label && routes.has(e.id)).map(e => {
          const r = routes.get(e.id), size = bpmnLabelSize(e.label, LE.LABEL_MAX_W);
          return { x: r.midX - size.w / 2, y: r.midY - size.h / 2, ...size };
        });
        const taken = [...boxes.values(), ...icons.values(), ...bpmnLegs(routes.values()), ...mainLabels];
        icons.forEach(b => {
          const [dx, dy] = ATTACHED_DIRS[ATTACHED_SIDES[b.side]];
          taken.push({ x: b.x + dx * 24, y: b.y + dy * 24, w: b.w, h: b.h });
        });
        const labels = new Map();
        const place = (id, shape, text, order, laneId) => {
          if (!text) return;
          const spot = bpmnLabelSpot(shape, bpmnWrap(text), order, taken, laneRect(model.lanes.find(l => l.id === laneId), along));
          spot.text = text;
          labels.set(id, spot);
          taken.push(spot);
        };
        model.nodes.forEach(n => {
          if (n.kind === 'task') return;
          place(n.src.id, boxes.get(n.id), n.label, n.kind === 'gateway'
            ? ['above', 'below', 'topRight', 'bottomRight', 'topLeft', 'bottomLeft', 'right', 'left']
            : ['below', 'above', 'bottomRight', 'topRight', 'bottomLeft', 'topLeft', 'right', 'left'], n.laneId);
        });
        model.events.forEach(v => {
          if (!model.attached.some(e => e.event === v.id) && icons.has(v.id)) {
            place(v.src.id, icons.get(v.id), v.label, ['bottomRight', 'topRight', 'right', 'below', 'left'], nodeByid.get(v.host).laneId);
          }
        });
        return labels;
      }
      function routeDiagram(data, opts) {
        const model = bpmnModel(data);
        if (model.nodes.some(n => !Number.isFinite(n.src.x) || !Number.isFinite(n.src.y))) return layoutDiagram(data, opts);
        bpmnDirection();
        bpmnPrepareInners(model);
        model.nodes.forEach(n => { n.x = n.src.x; n.y = n.src.y; });
        model.lanes.forEach(l => {
          const need = Math.max(0, ...model.nodes.filter(n => n.laneId === l.id).map(n => n.y + Math.max(BPMN.TASK_H, n.h) + 24));
          l.height = Math.max(Number.isFinite(l.height) ? l.height : LE.LANE_MIN, need);
        });

        // The pool and its lanes. A lane's name sits at its start, in a gutter the steps keep clear of.
        const groups = Array.isArray(data.laneGroups) ? data.laneGroups.filter(g => g && typeof g === 'object') : [];
        const maxDepth = groups.length ? Math.max(...groups.map(g => (Number.isFinite(g.depth) ? g.depth : 0) + 1)) : 0;
        const ownDepthOf = new Map();
        groups.forEach(g => {
          const d = (Number.isFinite(g.depth) ? g.depth : 0) + 1;
          (Array.isArray(g.laneIds) ? g.laneIds : []).forEach(id => {
            ownDepthOf.set(id, Math.max(ownDepthOf.get(id) || 0, d));
          });
        });
        const pill = Math.max(...model.lanes.map(l => bpmnPillW(l.src.name)));
        const gutter = Math.max(0, Math.ceil(BPMN.LANE_GUTTER * 2 + pill - (LE.START_X - 24)));
        const poolHeaderW = data.pool && bpmnText(data.pool.name) ? BPMN.POOL_HEADER : 0;   // a nameless pool has none
        const header = poolHeaderW + maxDepth * BPMN.POOL_HEADER;
        let along = Math.max(560, ...model.nodes.map(n => n.x + Math.max(BPMN.TASK_W, n.w) + BPMN.END_PAD)) + gutter;
        const across = model.lanes.reduce((s, l) => s + l.height, 0);

        // Closed pools, stacked outwards from the pool
        const bars = bpmnBarSides(data, model);
        const sizeOf = list => (list.length ? list.length * (BPMN.BAR + BPMN.BAR_STACK) - BPMN.BAR_STACK + BPMN.BAR_GAP : 0);
        const before = bars.filter(b => !b.after), after = bars.filter(b => b.after);
        const left = header, top = sizeOf(before);
        const frame = bpmnFrame(model.lanes, left + gutter, top);
        const boxes = bpmnBoxes(model, frame);
        const laneX = l => poolHeaderW + (ownDepthOf.get(l.src.id) || 0) * BPMN.POOL_HEADER;
        const laneRect = (l, len) => {
          const lx = laneX(l);
          return { x: lx, y: top + frame.start.get(l.id), w: len + (header - lx), h: l.height };
        };
        const laneDividers = model.lanes.slice(0, -1).map(l => top + frame.start.get(l.id) + l.height);
        const nodeByid = new Map(model.nodes.map(n => [n.id, n]));

        const routes = bpmnMainRoutes(model, boxes, laneDividers);

        // Attached event icons, then the labels drawn outside shapes (they know the main arrows)
        const icons = bpmnAttachedEvents(data, model, boxes, routes, laneDividers);
        const labels = bpmnPlaceShapeLabels(model, boxes, icons, routes, laneRect, along);
        const reserved = [...labels.values()];

        const attached = routeAttachedEdges({
          boxes, eventBoxes: icons, routes, mainEdges: model.edges, labelMaxW: LE.LABEL_MAX_W, laneDividers, reserved,
          round: new Set(model.nodes.filter(n => n.kind !== 'task').map(n => n.id)),
          edges: model.attached.map(e => ({ id: e.id, from: e.event, to: e.to, label: e.label })),
        });

        // Closed pools and the pool: as long as the lanes, which reach past every arrow and label
        const far = [...routes.values(), ...attached.out.values()].flatMap(r => r.points.map(p => p[0]))
          .concat(reserved.map(b => b.x + b.w));
        along = Math.max(along, Math.max(0, ...far) + 24 - left);
        const lanesEnd = top + across;
        const pool = data.pool ? { x: 0, y: top, w: header + along, h: across } : null;
        if (pool) pool.header = { x: 0, y: top, w: poolHeaderW, h: across };
        const laneRects0 = new Map(model.lanes.map(l => [l.src.id, laneRect(l, 0)]));
        const laneGroups = new Map();
        groups.forEach(g => {
          const kids = (Array.isArray(g.laneIds) ? g.laneIds : []).map(id => laneRects0.get(id)).filter(Boolean);
          if (!kids.length) return;
          const y0 = Math.min(...kids.map(r => r.y));
          const y1 = Math.max(...kids.map(r => r.y + r.h));
          const depth = Number.isFinite(g.depth) ? g.depth : 0;
          laneGroups.set(g.id, {
            x: poolHeaderW + depth * BPMN.POOL_HEADER,
            y: y0,
            w: BPMN.POOL_HEADER,
            h: y1 - y0,
            depth,
            name: bpmnText(g.name) || g.id,
          });
        });
        const barRect = (at) => ({ x: 0, y: at, w: header + along, h: BPMN.BAR });
        const participants = new Map(), shapes = new Map();
        [[before, false], [after, true]].forEach(([list, isAfter]) => list.forEach((b, i) => {
          const off = BPMN.BAR_GAP + i * (BPMN.BAR + BPMN.BAR_STACK);
          const rect = barRect(isAfter ? lanesEnd + off : top - off - BPMN.BAR);
          participants.set(b.p.id, rect);
          shapes.set(b.p.id, { box: rect, kind: 'bar', side: ATTACHED_SIDES[isAfter ? 'top' : 'bottom'] });
        }));

        // Message arrows: last, around everything drawn so far
        model.nodes.forEach(n => shapes.set(n.src.id, { box: boxes.get(n.id), key: n.id, kind: n.kind === 'task' ? 'task' : n.kind === 'gateway' ? 'diamond' : 'round' }));
        model.events.forEach(v => { if (icons.has(v.id)) shapes.set(v.src.id, { box: icons.get(v.id), key: v.id, kind: 'icon', host: boxes.get(v.host) }); });
        const list = (data.messages || []).filter(m => m && (shapes.has(m.from) || (pool && m.from === data.pool.id))
          && (shapes.has(m.to) || (pool && m.to === data.pool.id)));
        if (pool) {
          // the pool's border facing the other end
          const facing = other => {
            const o = shapes.get(other);
            const first = o && o.box.y < top;
            return { box: pool, kind: 'bar', pool: true, side: ATTACHED_SIDES[first ? 'top' : 'bottom'] };
          };
          list.forEach(m => {
            if (m.from === data.pool.id) shapes.set(m.from, facing(m.to));
            else if (m.to === data.pool.id) shapes.set(m.to, facing(m.from));
          });
        }
        const headers = [...(pool && pool.header.w ? [pool.header] : []), ...laneGroups.values()];
        const messages = routeMessageEdges({
          messages: list.map(m => ({ id: m.id, from: m.from, to: m.to, label: bpmnText(m.label) })),
          shapes, boxes, eventBoxes: icons, ctx: attached.ctx, borders: pool ? bpmnBorders(pool) : [], labelMaxW: LE.LABEL_MAX_W, reserved: reserved.concat(headers), laneDividers,
        });

        // lane name pills at rest: notes keep off them
        const pills = [];
        model.lanes.forEach(l => {
          if (!bpmnText(l.src.name)) return;
          const r = laneRect(l, along);
          pills.push({ x: r.x + 12, y: r.y + 12, w: bpmnPillW(l.src.name), h: BPMN.LANE_PILL_H });
        });

        bpmnGeo(data, model, { inner: !!(opts && opts.inner), nameplates: pills, along, pool, laneGroups, laneRect, laneDividers, participants, boxes, icons, labels, routes, attached: attached.out, messages });
      }

      // Thin boxes on the pool's outline: a message's label does not straddle it
      const bpmnBorders = r => [{ x: r.x, y: r.y - 2, w: r.w, h: 4 }, { x: r.x, y: r.y + r.h - 2, w: r.w, h: 4 },
        { x: r.x - 2, y: r.y, w: 4, h: r.h }, { x: r.x + r.w - 2, y: r.y, w: 4, h: r.h }];

      // How far inside its box a circle's or a diamond's outline is, on screen side `side` at `pos` along it
      function bpmnInset(kind, r, side, pos) {
        if (kind !== 'event' && kind !== 'gateway') return 0;
        const flat = side === 'top' || side === 'bottom';
        const t = Math.min(1, Math.abs(2 * (flat ? (pos - r.x) / r.w : (pos - r.y) / r.h) - 1));
        const half = (flat ? r.h : r.w) / 2;
        return kind === 'gateway' ? half * t : half * (1 - Math.sqrt(1 - t * t));
      }

      // The dashed line from a note's border to its target's, along the line between their centres
      function bpmnLink(note, target) {
        const edge = (a, b) => {
          const ax = a.x + a.w / 2, ay = a.y + a.h / 2, dx = b.x + b.w / 2 - ax, dy = b.y + b.h / 2 - ay;
          const u = Math.abs(dx) / (a.w / 2), v = Math.abs(dy) / (a.h / 2);
          // how far along the line the outline is: a circle, a diamond, else the box's side
          const reach = a.round === 'event' ? Math.hypot(u, v) : a.round === 'gateway' ? u + v : Math.max(u, v);
          const k = reach > 1 ? 1 / reach : 1;
          return [ax + dx * k, ay + dy * k];
        };
        return [edge(note, target), edge(target, note)];
      }

      // The height of the shared note card (components/note.css, 13px text on 1.4 lines) at NOTE_W with NOTE_PAD: its border
      // (3px bracket edge, 1px), then each written line wrapped by words
      function bpmnNoteHeight(text) {
        const cw = flowLabelMetrics().detail, max = BPMN.NOTE_W - 4 - 2 * BPMN.NOTE_PAD;
        const rows = bpmnText(text).split('\n').reduce((sum, row) => {
          let lines = 1, line = 0;
          labelWords(row).forEach(word => {
            const width = word.length * cw;
            if (line && line + cw + width > max) { lines++; line = width; } else line += (line ? cw : 0) + width;
            while (line > max) { lines++; line -= max; }
          });
          return sum + lines;
        }, 0);
        return Math.ceil(rows * 18.2) + 2 * BPMN.NOTE_PAD + 2;
      }

      // Text annotations: near their first target where there is room, else in a strip after the diagram
      function bpmnNotes(data, shapes, taken, bounds) {
        const out = new Map();
        const strip = bounds.y1 + 24;
        const used = [];
        (data.notes || []).forEach(note => {
          if (!note) return;
          const w = BPMN.NOTE_W, h = bpmnNoteHeight(note.text);
          const target = (note.targets || []).map(id => shapes.get(id)).find(Boolean);
          const free = b => !taken.some(t => bpmnOverlap(b, t)) && b.x >= 0 && b.y >= 0 && b.x + w <= bounds.x1 && b.y + h <= bounds.y1;
          let box = null;
          if (target) {
            // the nearest free spot around the target whose link runs through no other box
            const cx = target.x + target.w / 2, cy = target.y + target.h / 2;
            const spots = [];
            for (const gap of [16, 48, 88, 132]) {
              for (const sx of [-1, -0.5, 0, 0.5, 1]) {
                for (const sy of [-1, -0.5, 0, 0.5, 1]) {
                  if (Math.abs(sx) !== 1 && Math.abs(sy) !== 1) continue;
                  spots.push({ x: cx + sx * (target.w / 2 + gap + w / 2) - w / 2, y: cy + sy * (target.h / 2 + gap + h / 2) - h / 2, w, h });
                }
              }
            }
            const far = b => Math.hypot(b.x + w / 2 - cx, b.y + h / 2 - cy);
            const clear = b => {
              const link = bpmnLink(b, target);
              return free(b) && ![...shapes.values()].some(o => o !== target && [0.2, 0.4, 0.6, 0.8].some(t => {
                const x = link[0][0] + (link[1][0] - link[0][0]) * t, y = link[0][1] + (link[1][1] - link[0][1]) * t;
                return x > o.x && x < o.x + o.w && y > o.y && y < o.y + o.h;
              }));
            };
            box = spots.sort((p, q) => far(p) - far(q)).find(clear) || null;
          }
          if (!box) {
            box = { x: Math.max(0, target ? target.x : 0), y: strip, w, h };
            for (let moved = true; moved;) {
              moved = false;
              used.concat(taken).forEach(u => {
                if (bpmnOverlap(box, u)) {
                  const nextX = Math.round(u.x + u.w + 8);
                  if (nextX > box.x) { box.x = nextX; moved = true; }
                }
              });
            }
          }
          box.link = target ? bpmnLink(box, target) : null;
          box.text = bpmnText(note.text);
          used.push(box);
          taken.push(box);
          out.set(note.id, box);
        });
        return out;
      }

      const bpmnDataLabel = item => {
        const name = bpmnText(item.label), st = bpmnText(item.state);
        return name && st ? `${name} [${st}]` : name || (st ? `[${st}]` : '');
      };

      const bpmnSegClear = (p, q, shapes, skipA, skipB) => ![...shapes.values()].some(o => o !== skipA && o !== skipB
        && [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].some(t => {
          const x = p[0] + (q[0] - p[0]) * t, y = p[1] + (q[1] - p[1]) * t;
          return x > o.x && x < o.x + o.w && y > o.y && y < o.y + o.h;
        }));

      function bpmnDataItems(data, shapes, taken, poolBox, bounds, lanes, pool, laneDividers, laneGroups) {
        const out = new Map(), dataLabels = new Map();
        const items = (data.dataItems || []).filter(Boolean);
        if (!items.length) return { dataItems: out, dataLabels };
        const links = (data.dataLinks || []).filter(Boolean);
        const minX = Math.max(
          pool && pool.header ? pool.header.x + pool.header.w + 8 : poolBox.x + 4,
          ...(laneGroups ? [...laneGroups.values()].map(h => h.x + h.w + 8) : []),
        );
        const dividers = laneDividers.map(y => ({ x: poolBox.x, y: y - 2, w: poolBox.w, h: 4 }));
        const strip = bounds.y1 + 28;
        const used = [];
        items.forEach(item => {
          const w = item.kind === 'dataStore' ? BPMN.DATA_STORE_W : BPMN.DATA_OBJ_W;
          const h = item.kind === 'dataStore' ? BPMN.DATA_STORE_H : BPMN.DATA_OBJ_H;
          const text = bpmnDataLabel(item), lSize = text ? bpmnWrap(text) : null;
          const labelOf = b => lSize ? { x: b.x + w / 2 - lSize.w / 2, y: b.y + h + 4, w: lSize.w, h: lSize.h, align: 'center', text } : null;
          const inLinks = links.filter(l => l.from === item.id && shapes.has(l.to));
          const outLinks = links.filter(l => l.to === item.id && shapes.has(l.from));
          const targets = [...inLinks.map(l => shapes.get(l.to)), ...outLinks.map(l => shapes.get(l.from))];
          const target = targets[0] || null;
          const anchorX = targets.length ? targets.reduce((s, t) => s + t.x + t.w / 2, 0) / targets.length : minX;
          const preferIn = item.kind === 'dataInput' || (inLinks.length > 0 && outLinks.length === 0);
          const allTaken = taken.concat(dividers, used);
          const inside = (b, lb) => {
            const boxOk = b.x >= minX && b.y >= poolBox.y + 4 && b.x + w <= poolBox.x + poolBox.w - 4 && b.y + h <= poolBox.y + poolBox.h - 4;
            if (!boxOk || !lb) return boxOk;
            return lb.x >= minX && lb.x + lb.w <= poolBox.x + poolBox.w - 4 && lb.y + lb.h <= poolBox.y + poolBox.h - 4;
          };
          const free = (b, lb) => inside(b, lb) && !allTaken.some(t => bpmnOverlap(b, t) || (lb && bpmnOverlap(lb, t)));
          let box = null;
          if (target) {
            const cx = target.x + target.w / 2, cy = target.y + target.h / 2;
            const tLane = [...lanes.values()].find(l => target.y >= l.y && target.y + target.h <= l.y + l.h) || null;
            const cands = [];
            for (const gap of [20, 44, 72, 108]) {
              for (const [sx, sy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1], [-0.5, -1], [0.5, -1], [-0.5, 1], [0.5, 1]]) {
                const bx = Math.round(cx + sx * (target.w / 2 + gap + w / 2) - w / 2);
                const by = Math.round(cy + sy * (target.h / 2 + gap + h / 2) - h / 2);
                const cand = { x: bx, y: by, w, h }, lb = labelOf(cand);
                if (!free(cand, lb)) continue;
                const link = bpmnLink(cand, target);
                if (!bpmnSegClear(link[0], link[1], shapes, cand, target)) continue;
                const bot = lb ? lb.y + lb.h : cand.y + h;
                const outLane = tLane && (cand.y < tLane.y + 4 || bot > tLane.y + tLane.h - 4) ? 5000 : 0;
                const dirPen = (preferIn && sx > 0) || (!preferIn && sx < 0) ? 40 : 0;
                const dist = Math.hypot(cand.x + w / 2 - cx, cand.y + h / 2 - cy);
                cands.push({ cand, score: outLane + dirPen + dist });
              }
            }
            cands.sort((a, b) => a.score - b.score);
            if (cands.length) box = cands[0].cand;
          }
          if (!box) {
            const overhang = lSize ? Math.ceil(Math.max(0, (lSize.w - w) / 2)) : 0;
            box = { x: Math.max(minX + overhang, Math.round(anchorX - w / 2)), y: strip, w, h };
            for (let moved = true; moved;) {
              moved = false;
              const lb = labelOf(box);
              taken.concat(used).forEach(u => {
                if (bpmnOverlap(box, u) || (lb && bpmnOverlap(lb, u))) {
                  const nextX = Math.round(u.x + u.w + 16 + overhang);
                  if (nextX > box.x) { box.x = nextX; moved = true; }
                }
              });
            }
          }
          const lb = labelOf(box);
          out.set(item.id, box);
          shapes.set(item.id, { ...box, round: 'data' });
          used.push(box);
          taken.push(box);
          if (lb) { dataLabels.set(item.id, lb); used.push(lb); taken.push(lb); }
        });
        return { dataItems: out, dataLabels };
      }

      function bpmnDataLinks(data, shapes, taken, corridorY) {
        const out = new Map();
        const r1 = v => Math.round(v * 10) / 10;
        (data.dataLinks || []).forEach(dl => {
          if (!dl) return;
          const a = shapes.get(dl.from), b = shapes.get(dl.to);
          if (!a || !b) return;
          const [p0, p1] = bpmnLink(a, b);
          let pts = [p0, p1];
          if (!bpmnSegClear(p0, p1, shapes, a, b)) {
            const c1 = [p1[0], p0[1]], c2 = [p0[0], p1[1]];
            if (bpmnSegClear(p0, c1, shapes, a, b) && bpmnSegClear(c1, p1, shapes, a, b)) pts = [p0, c1, p1];
            else if (bpmnSegClear(p0, c2, shapes, a, b) && bpmnSegClear(c2, p1, shapes, a, b)) pts = [p0, c2, p1];
            else if (Number.isFinite(corridorY)) {
              const s0 = [a.x + a.w / 2, corridorY > a.y + a.h / 2 ? a.y + a.h : a.y];
              const e0 = [b.x + b.w / 2, corridorY > b.y + b.h / 2 ? b.y + b.h : b.y];
              const u1 = [s0[0], corridorY], u2 = [e0[0], corridorY];
              if (bpmnSegClear(s0, u1, shapes, a, b) && bpmnSegClear(u1, u2, shapes, a, b) && bpmnSegClear(u2, e0, shapes, a, b)) {
                pts = [s0, u1, u2, e0];
              }
            }
          }
          const path = 'M ' + pts.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(' L ');
          out.set(dl.id, { from: dl.from, to: dl.to, points: pts, path });
          taken.push(...bpmnLegs([{ points: pts }]));
        });
        return out;
      }

      function bpmnGroups(data, shapes, labels) {
        const out = new Map();
        (data.groups || []).forEach(gr => {
          if (!gr) return;
          const rects = [];
          (gr.targets || []).forEach(id => {
            if (shapes.has(id)) rects.push(shapes.get(id));
            if (labels.has(id)) rects.push(labels.get(id));
          });
          if (!rects.length) return;
          const label = bpmnText(gr.label);
          const x0 = Math.min(...rects.map(r => r.x)) - BPMN.GROUP_PAD;
          const y0 = Math.min(...rects.map(r => r.y)) - (label ? BPMN.GROUP_TOP_PAD : BPMN.GROUP_PAD);
          const x1 = Math.max(...rects.map(r => r.x + r.w)) + BPMN.GROUP_PAD;
          const y1 = Math.max(...rects.map(r => r.y + r.h)) + BPMN.GROUP_PAD;
          out.set(gr.id, { x: x0, y: y0, w: x1 - x0, h: y1 - y0, label });
        });
        return out;
      }

      // Collect data.geo, moved so that nothing is left of or above the page's origin
      function bpmnGeo(data, model, g) {
        const { pool, boxes, icons, labels } = g;
        const laneGroups = g.laneGroups || new Map();
        const lanes = new Map(model.lanes.map(l => [l.src.id, g.laneRect(l, g.along)]));
        const nodes = new Map(model.nodes.map(n => [n.src.id, boxes.get(n.id)]));
        const events = new Map(model.events.filter(v => icons.has(v.id)).map(v => [v.src.id, icons.get(v.id)]));
        const line = (r, text) => {
          const size = text ? bpmnLabelSize(text, LE.LABEL_MAX_W) : { w: 0, h: 0 };
          return { path: r.path, points: r.points, midX: r.midX, midY: r.midY, label: text, lw: size.w, lh: size.h };
        };
        const edges = new Map();
        [...model.edges, ...model.attached].forEach(e => {
          const r = g.routes.get(e.id) || g.attached.get(e.id);
          if (r) edges.set(e.src.id, line(r, e.label));
        });
        const messages = new Map();
        (data.messages || []).forEach(m => { const r = m && g.messages.get(m.id); if (r) messages.set(m.id, line(r, bpmnText(m.label))); });
        const lines = [...edges.values(), ...messages.values()];
        const pills = lines.filter(e => e.label).map(e => ({ x: e.midX - e.lw / 2, y: e.midY - e.lh / 2, w: e.lw, h: e.lh }));
        const solid = g.inner
          ? [...nodes.values(), ...events.values(), ...labels.values(), ...pills]
          : [...lanes.values(), ...laneGroups.values(), ...g.participants.values(), ...(pool ? [pool] : []), ...labels.values(), ...pills];
        lines.forEach(e => e.points.forEach(([x, y]) => solid.push({ x, y, w: 0, h: 0 })));
        const extent = list => ({ x0: Math.min(...list.map(r => r.x)), y0: Math.min(...list.map(r => r.y)),
          x1: Math.max(...list.map(r => r.x + r.w)), y1: Math.max(...list.map(r => r.y + r.h)) });
        const round = new Map(model.nodes.map(n => [n.src.id, n.kind]));
        const shapes = new Map([...[...nodes].map(([id, r]) => [id, { ...r, round: round.get(id) }]),
          ...[...events].map(([id, r]) => [id, { ...r, round: 'event' }]), ...g.participants]);
        const taken = [...nodes.values(), ...events.values(), ...labels.values(), ...g.participants.values(), ...g.nameplates,
          ...laneGroups.values(), ...bpmnLegs(lines), ...pills];
        if (pool) taken.push(pool.header);
        const pe = extent(g.inner ? [...nodes.values(), ...events.values(), ...labels.values()] : [...lanes.values(), ...laneGroups.values()]);
        const poolBox = g.inner
          ? { x: pe.x0 - 80, y: pe.y0 - 80, w: pe.x1 - pe.x0 + 160, h: pe.y1 - pe.y0 + 160 }
          : (pool || { x: pe.x0, y: pe.y0, w: pe.x1 - pe.x0, h: pe.y1 - pe.y0 });
        const solidExt = extent(solid);
        const { dataItems, dataLabels } = bpmnDataItems(data, shapes, taken, poolBox, solidExt, lanes, pool, g.laneDividers || [], laneGroups);
        dataLabels.forEach((lb, id) => labels.set(id, lb));
        const dataLinks = bpmnDataLinks(data, shapes, taken, solidExt.y1 + 14);
        const notes = bpmnNotes(data, shapes, taken, extent(solid));
        const groups = bpmnGroups(data, shapes, labels);
        const extraPts = [...dataLinks.values()].flatMap(dl => dl.points.map(([x, y]) => ({ x, y, w: 0, h: 0 })));
        const all = extent(solid.concat([...dataItems.values(), ...dataLabels.values(), ...notes.values(), ...groups.values()], extraPts));

        const dx = g.inner ? 0 : BPMN.MARGIN - Math.min(0, all.x0), dy = g.inner ? 0 : BPMN.MARGIN - Math.min(0, all.y0);
        const move = r => ({ ...r, x: r.x + dx, y: r.y + dy });
        const ofMap = m => { const o = Object.create(null); m.forEach((v, k) => { o[k] = v; }); return o; };
        const moveAll = map => { const out = Object.create(null); map.forEach((r, id) => { out[id] = move(r); }); return out; };
        const shifted = bpmnShiftGeo({
          nodes: ofMap(nodes), events: ofMap(events), dataItems: ofMap(dataItems),
          labels: ofMap(labels), notes: ofMap(notes), edges: ofMap(edges), dataLinks: ofMap(dataLinks),
        }, dx, dy);
        const messagesOut = Object.create(null);
        messages.forEach((e, id) => {
          const points = e.points.map(([x, y]) => [x + dx, y + dy]);
          messagesOut[id] = { ...e, path: bpmnMovePath(e.path, dx, dy), points, midX: e.midX + dx, midY: e.midY + dy };
        });
        const innersOut = Object.create(null);
        model.nodes.forEach(n => {
          if (!n.innerLayout) return;
          const box = shifted.nodes[n.src.id], { bounds, geo } = n.innerLayout;
          innersOut[n.src.id] = bpmnShiftGeo(geo, box.x + 24 - bounds.x0, box.y + 36 - bounds.y0);
        });
        data.geo = {
          w: all.x1 + dx + BPMN.MARGIN, h: all.y1 + dy + BPMN.MARGIN, tb: false,
          pool: pool ? { ...move(pool), header: move(pool.header) } : null,
          lanes: moveAll(lanes), laneGroups: moveAll(laneGroups),
          participants: moveAll(g.participants), ...shifted,
          groups: moveAll(groups), messages: messagesOut,
        };
        if (Object.keys(innersOut).length) data.geo.inners = innersOut;
      }
