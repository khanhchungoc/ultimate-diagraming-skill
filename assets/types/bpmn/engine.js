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
        LANE_GUTTER: 12, LANE_PILL_PAD: 48, LANE_PILL_MAX: 260, LANE_PILL_H: 32, POOL_HEADER: 36, BAR: 56, BAR_TB: 144, BAR_GAP: 72, BAR_STACK: 16,
        LABEL_W: 140, LABEL_LINES: 3, LABEL_LINE_H: 18, ROOM_LR: 80, ROOM_TB: 128, NOTE_W: 160, NOTE_PAD: 8, TASK_ICON: 18, SUB_MARK: 16, MARGIN: 8, END_PAD: 48,
      };
      const BPMN_EVENTS = new Set(['start', 'end', 'catch', 'throw']);
      const BPMN_GATEWAYS = new Set(['exclusive', 'parallel', 'inclusive', 'eventBased']);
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

      // Flow terms -> screen: the one place the two are swapped. Lanes stack across the flow, after `left` / `top`.
      function bpmnFrame(lanes, tb, left, top) {
        const start = new Map();
        let across = 0;
        lanes.forEach(l => { start.set(l.id, across); across += l.height; });
        const rect = (x, y, w, h) => (tb ? { x: left + y, y: top + x, w: h, h: w } : { x: left + x, y: top + y, w, h });
        return { start, across, rect };
      }

      // Each node's shape, centred in its grid slot (a slot is one task, along x across in flow terms)
      function bpmnBoxes(model, frame, tb) {
        const slotW = tb ? LE.NODE_W : BPMN.TASK_W, slotH = tb ? BPMN.TASK_W : BPMN.TASK_H;
        return new Map(model.nodes.map(n => {
          const r = frame.rect(n.x, frame.start.get(n.laneId) + n.y, slotW, slotH);
          const w = n.kind === 'task' ? BPMN.TASK_W : n.kind === 'event' ? BPMN.EVENT : BPMN.GATEWAY;
          const h = n.kind === 'task' ? BPMN.TASK_H : w;
          return [n.id, { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }];
        }));
      }

      // What an event icon must leave free on a task: the type icon's corner and the subprocess mark
      function bpmnKeep(model, boxes) {
        return new Map(model.nodes.filter(n => n.kind === 'task').map(n => {
          const b = boxes.get(n.id), list = [];
          if (/^(user|service|manual)Task$/.test(n.src.type)) list.push({ x: b.x + 8, y: b.y + 8, w: BPMN.TASK_ICON, h: BPMN.TASK_ICON });
          if (n.src.type === 'subprocess') list.push({ x: b.x + (b.w - BPMN.SUB_MARK) / 2, y: b.y + b.h - BPMN.SUB_MARK - 4, w: BPMN.SUB_MARK, h: BPMN.SUB_MARK });
          return [n.id, list];
        }));
      }

      // The attached events' spots, given the main arrows. Message partners aim the icon too: a closed pool lies far
      // before or after the lanes, a step where it is drawn.
      function bpmnAttachedEvents(data, model, boxes, tb, routes, laneDividers, roomy) {
        const nodeAt = new Map(model.nodes.map(n => [n.src.id, boxes.get(n.id)]));
        const bars = new Map(bpmnBarSides(data, model).map(b => [b.p.id, b.after ? 1e5 : -1e5]));
        const aims = v => (data.messages || []).flatMap(m => {
          const other = m && (m.from === v.src.id ? m.to : m.to === v.src.id ? m.from : null);
          const host = boxes.get(v.host);
          if (nodeAt.has(other)) { const b = nodeAt.get(other); return [[b.x + b.w / 2, b.y + b.h / 2]]; }
          if (!bars.has(other)) return [];
          return [tb ? [bars.get(other), host.y + host.h / 2] : [host.x + host.w / 2, bars.get(other)]];
        });
        const main = model.edges.filter(e => e.label && routes.has(e.id)).map(e => {
          const r = routes.get(e.id), size = bpmnLabelSize(e.label, LE.LABEL_MAX_W);
          return { x: r.midX - size.w / 2, y: r.midY - size.h / 2, ...size };
        });
        return placeAttachedEvents({ boxes, tb, routes, mainEdges: model.edges, laneDividers, labelMaxW: LE.LABEL_MAX_W, labels: main, roomy,
          keep: bpmnKeep(model, boxes), round: new Set(model.nodes.filter(n => n.kind !== 'task').map(n => n.id)),
          edges: model.attached.map(e => ({ id: e.id, from: e.event, to: e.to, label: e.label })),
          events: model.events.map(v => ({ id: v.id, hostId: v.host, aims: aims(v), toIds: model.attached.filter(e => e.event === v.id).map(e => e.to) })) });
      }

      // Main arrows: the flowchart's router on the real shape boxes
      function bpmnMainRoutes(model, boxes, tb, laneDividers) {
        const kindOf = new Map(model.nodes.map(n => [n.id, n.kind]));
        return new Map(Object.entries(routeEdgesOrthogonal({
          chartData: { nodes: model.nodes.map(n => ({ id: n.id, laneId: n.laneId, type: n.kind === 'task' ? 'task' : n.kind === 'gateway' ? 'decision' : 'event' })),
            edges: model.edges.map(e => ({ id: e.id, from: e.from, to: e.to, label: e.label })) },
          tb, boxes: Object.fromEntries(boxes), laneDividers,
          loopSide: loopSides(model.nodes, model.edges, model.lanes), labelMaxW: LE.LABEL_MAX_W,
          outlineInset: (node, r, side, pos) => bpmnInset(kindOf.get(node.id), r, side, pos),
        })));
      }

      // The width of a floating name pill (icon and name), as the page draws it
      const bpmnPillW = name => Math.min(BPMN.LANE_PILL_MAX, bpmnText(name).length * FONT_M.label * 1.2 + BPMN.LANE_PILL_PAD);

      function bpmnDirection(tb) {
        setLaneDirection(tb);
        if (!tb) LE.DEC_H = LE.NODE_H;   // a gateway shares the task's slot, so its centre sits on the row line
      }

      // Sets node x / y and lane height, then data.geo
      function layoutDiagram(data) {
        const tb = data.direction === 'TB';
        const model = bpmnModel(data);
        bpmnDirection(tb);
        const lanes = model.lanes.map(l => ({ id: l.id }));
        const nodes = model.nodes.map(n => ({ id: n.id, laneId: n.laneId, type: n.type, label: n.label }));
        // attached arrows go in as host -> target, listed last, so the main flow stays straight
        const edges = [...model.edges, ...model.attached].map(e => ({ id: e.id, from: e.from, to: e.to, label: e.label }));
        runLayoutEngine(lanes, nodes, edges);
        model.nodes.forEach((n, i) => { n.x = nodes[i].x; n.y = nodes[i].y; });
        model.lanes.forEach((l, i) => { l.height = lanes[i].height || LE.LANE_MIN; });
        bpmnMakeRoom(data, model, tb);
        model.nodes.forEach(n => { n.src.x = n.x; n.src.y = n.y; });
        model.lanes.forEach(l => { l.src.height = l.height; });
        routeDiagram(data);
      }

      // An attached event's arrow and its label need space beside the task, on the side the icon sits
      function bpmnMakeRoom(data, model, tb) {
        if (!model.events.length) return;
        const frame = bpmnFrame(model.lanes, tb, 0, 0), boxes = bpmnBoxes(model, frame, tb);
        const dividers = model.lanes.slice(0, -1).map(l => frame.start.get(l.id) + l.height);
        const icons = bpmnAttachedEvents(data, model, boxes, tb, bpmnMainRoutes(model, boxes, tb, dividers), dividers,
          tb ? ['left', 'right'] : ['top', 'bottom']);
        const room = tb ? BPMN.ROOM_TB : BPMN.ROOM_LR;
        const slot = tb ? BPMN.TASK_W : BPMN.TASK_H;
        model.lanes.forEach(l => {
          const inLane = model.nodes.filter(n => n.laneId === l.id);
          let before = 0, after = 0;
          model.events.forEach(v => {
            const host = inLane.find(n => n.id === v.host), icon = icons.get(v.id);
            if (!host || !icon) return;
            // only an icon on a side that faces a neighbour lane needs room there
            if (icon.side === (tb ? 'left' : 'top')) before = Math.max(before, room - host.y);
            else if (icon.side === (tb ? 'right' : 'bottom')) after = Math.max(after, room - (l.height - host.y - slot));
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

      // Recompute data.geo from the saved positions; lays out first when a node has none
      function routeDiagram(data) {
        const tb = data.direction === 'TB';
        const model = bpmnModel(data);
        if (model.nodes.some(n => !Number.isFinite(n.src.x) || !Number.isFinite(n.src.y))) return layoutDiagram(data);
        bpmnDirection(tb);
        model.nodes.forEach(n => { n.x = n.src.x; n.y = n.src.y; });
        model.lanes.forEach(l => {
          const need = Math.max(0, ...model.nodes.filter(n => n.laneId === l.id).map(n => n.y + (tb ? BPMN.TASK_W : BPMN.TASK_H) + 24));
          l.height = Math.max(Number.isFinite(l.height) ? l.height : LE.LANE_MIN, need);
        });

        // The pool and its lanes. A lane's name sits at its start, in a gutter the steps keep clear of.
        const pill = Math.max(...model.lanes.map(l => (tb ? BPMN.LANE_GUTTER * 3
          : bpmnPillW(l.src.name))));
        const gutter = Math.max(0, Math.ceil(BPMN.LANE_GUTTER * 2 + pill - (LE.START_X - 24)));
        const header = data.pool && bpmnText(data.pool.name) ? BPMN.POOL_HEADER : 0;   // a nameless pool has none
        const slotAlong = tb ? LE.NODE_W : BPMN.TASK_W;
        let along = Math.max(tb ? 360 : 560, ...model.nodes.map(n => n.x + slotAlong + BPMN.END_PAD)) + gutter;
        const across = model.lanes.reduce((s, l) => s + l.height, 0);

        // Closed pools, stacked outwards from the pool
        const bars = bpmnBarSides(data, model);
        const bar = tb ? BPMN.BAR_TB : BPMN.BAR;
        const sizeOf = list => (list.length ? list.length * (bar + BPMN.BAR_STACK) - BPMN.BAR_STACK + BPMN.BAR_GAP : 0);
        const before = bars.filter(b => !b.after), after = bars.filter(b => b.after);
        const left = tb ? sizeOf(before) : header, top = tb ? header : sizeOf(before);
        const frame = bpmnFrame(model.lanes, tb, left + (tb ? 0 : gutter), top + (tb ? gutter : 0));
        const boxes = bpmnBoxes(model, frame, tb);
        const laneRect = (l, len) => (tb ? { x: left + frame.start.get(l.id), y: top, w: l.height, h: len }
          : { x: left, y: top + frame.start.get(l.id), w: len, h: l.height });
        const laneDividers = model.lanes.slice(0, -1).map(l => (tb ? left : top) + frame.start.get(l.id) + l.height);
        const nodeByid = new Map(model.nodes.map(n => [n.id, n]));

        const routes = bpmnMainRoutes(model, boxes, tb, laneDividers);

        // Attached event icons, then the labels drawn outside shapes (they know the main arrows)
        const icons = bpmnAttachedEvents(data, model, boxes, tb, routes, laneDividers);
        const mainLabels = model.edges.filter(e => e.label && routes.has(e.id)).map(e => {
          const r = routes.get(e.id), size = bpmnLabelSize(e.label, LE.LABEL_MAX_W);
          return { x: r.midX - size.w / 2, y: r.midY - size.h / 2, ...size };
        });
        const taken = [...boxes.values(), ...icons.values(), ...bpmnLegs(routes.values()), ...mainLabels];
        // the way out of each attached icon stays clear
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
        // an attached event that no arrow leaves keeps its name beside its icon
        model.events.forEach(v => {
          if (!model.attached.some(e => e.event === v.id) && icons.has(v.id)) {
            place(v.src.id, icons.get(v.id), v.label, ['bottomRight', 'topRight', 'right', 'below', 'left'], nodeByid.get(v.host).laneId);
          }
        });
        const reserved = [...labels.values()];

        const attached = routeAttachedEdges({
          boxes, eventBoxes: icons, routes, mainEdges: model.edges, labelMaxW: LE.LABEL_MAX_W, laneDividers, tb, reserved,
          round: new Set(model.nodes.filter(n => n.kind !== 'task').map(n => n.id)),
          edges: model.attached.map(e => ({ id: e.id, from: e.event, to: e.to, label: e.label })),
        });

        // Closed pools and the pool: as long as the lanes, which reach past every arrow and label
        const far = [...routes.values(), ...attached.out.values()].flatMap(r => r.points.map(p => p[tb ? 1 : 0]))
          .concat(reserved.map(b => (tb ? b.y + b.h : b.x + b.w)));
        along = Math.max(along, Math.max(0, ...far) + 24 - (tb ? top : left));
        const lanesEnd = (tb ? left : top) + across;
        const pool = data.pool ? (tb ? { x: left, y: 0, w: across, h: header + along } : { x: 0, y: top, w: header + along, h: across }) : null;
        if (pool) pool.header = tb ? { x: left, y: 0, w: across, h: header } : { x: 0, y: top, w: header, h: across };
        const barRect = (at) => (tb ? { x: at, y: 0, w: bar, h: header + along } : { x: 0, y: at, w: header + along, h: bar });
        const participants = new Map(), shapes = new Map(), pills = [];
        [[before, false], [after, true]].forEach(([list, isAfter]) => list.forEach((b, i) => {
          const off = BPMN.BAR_GAP + i * (bar + BPMN.BAR_STACK);
          const rect = barRect(isAfter ? lanesEnd + off : (tb ? left : top) - off - bar);
          participants.set(b.p.id, rect);
          // its name pill, at rest: message arrows end past it
          const pillW = tb ? Math.min(bpmnPillW(b.p.name), rect.w - 16) : bpmnPillW(b.p.name), pillH = tb ? BPMN.LANE_PILL_H + 20 : BPMN.LANE_PILL_H;
          pills.push({ x: rect.x + (tb ? (rect.w - pillW) / 2 : 12), y: rect.y + 12, w: pillW, h: pillH });
          shapes.set(b.p.id, { box: rect, kind: 'bar', reserve: tb ? pillH + 28 : pillW + 28, side: ATTACHED_SIDES[tb ? (isAfter ? 'left' : 'right') : (isAfter ? 'top' : 'bottom')] });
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
            const first = o && (tb ? o.box.x < left : o.box.y < top);
            return { box: pool, kind: 'bar', pool: true, side: ATTACHED_SIDES[tb ? (first ? 'left' : 'right') : (first ? 'top' : 'bottom')] };
          };
          list.forEach(m => {
            if (m.from === data.pool.id) shapes.set(m.from, facing(m.to));
            else if (m.to === data.pool.id) shapes.set(m.to, facing(m.from));
          });
        }
        const headers = pool ? [pool.header] : [];
        const messages = routeMessageEdges({
          messages: list.map(m => ({ id: m.id, from: m.from, to: m.to, label: bpmnText(m.label) })),
          shapes, boxes, eventBoxes: icons, ctx: attached.ctx, borders: pool ? bpmnBorders(pool) : [], labelMaxW: LE.LABEL_MAX_W, reserved: reserved.concat(headers, pills), laneDividers, tb,
        });

        // lane name pills at rest: notes keep off them
        model.lanes.forEach(l => {
          if (!bpmnText(l.src.name)) return;
          const r = laneRect(l, along), w = tb ? Math.min(bpmnPillW(l.src.name), r.w - 16) : bpmnPillW(l.src.name);
          pills.push({ x: tb ? r.x + (r.w - w) / 2 : r.x + 12, y: r.y + 12, w, h: tb ? BPMN.LANE_PILL_H + 20 : BPMN.LANE_PILL_H });
        });

        bpmnGeo(data, model, { nameplates: pills, tb, along, pool, laneRect, participants, boxes, icons, labels, routes, attached: attached.out, messages });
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
      function bpmnNotes(data, shapes, taken, bounds, tb) {
        const out = new Map();
        const strip = (tb ? bounds.x1 : bounds.y1) + 24;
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
            box = tb ? { x: strip, y: Math.max(0, target ? target.y : 0), w, h } : { x: Math.max(0, target ? target.x : 0), y: strip, w, h };
            for (let moved = true; moved;) {
              moved = false;
              used.forEach(u => {
                if (bpmnOverlap(box, u)) { if (tb) box.y = u.y + u.h + 8; else box.x = u.x + u.w + 8; moved = true; }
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

      // The router's path (M, L, Q: x y pairs; A: only its end is a position) moved by dx, dy
      const bpmnMovePath = (path, dx, dy) => path.replace(/([MLQA])([^MLQA]*)/g, (m, cmd, args) => {
        const v = args.trim().split(/\s+/).map(Number);
        for (let i = cmd === 'A' ? 5 : 0; i < v.length; i += 2) {
          v[i] = Math.round((v[i] + dx) * 10) / 10;
          v[i + 1] = Math.round((v[i + 1] + dy) * 10) / 10;
        }
        return `${cmd} ${v.join(' ')} `;
      }).trim();

      // Collect data.geo, moved so that nothing is left of or above the page's origin
      function bpmnGeo(data, model, g) {
        const { tb, pool, boxes, icons, labels } = g;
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
        const solid = [...lanes.values(), ...g.participants.values(), ...(pool ? [pool] : []), ...labels.values()];
        solid.push(...pills);
        lines.forEach(e => e.points.forEach(([x, y]) => solid.push({ x, y, w: 0, h: 0 })));
        const extent = list => ({ x0: Math.min(...list.map(r => r.x)), y0: Math.min(...list.map(r => r.y)),
          x1: Math.max(...list.map(r => r.x + r.w)), y1: Math.max(...list.map(r => r.y + r.h)) });
        const round = new Map(model.nodes.map(n => [n.src.id, n.kind]));
        const shapes = new Map([...[...nodes].map(([id, r]) => [id, { ...r, round: round.get(id) }]),
          ...[...events].map(([id, r]) => [id, { ...r, round: 'event' }]), ...g.participants]);
        const taken = [...nodes.values(), ...events.values(), ...labels.values(), ...g.participants.values(), ...g.nameplates,
          ...bpmnLegs(lines), ...pills];
        if (pool) taken.push(pool.header);
        const notes = bpmnNotes(data, shapes, taken, extent(solid), tb);
        const all = extent(solid.concat([...notes.values()]));

        const dx = BPMN.MARGIN - Math.min(0, all.x0), dy = BPMN.MARGIN - Math.min(0, all.y0);
        const move = r => ({ ...r, x: r.x + dx, y: r.y + dy });
        const moveAll = map => {
          const out = Object.create(null);
          map.forEach((r, id) => { out[id] = move(r); });
          return out;
        };
        const moveLines = map => {
          const out = Object.create(null);
          map.forEach((e, id) => {
            const points = e.points.map(([x, y]) => [x + dx, y + dy]);
            out[id] = { ...e, path: bpmnMovePath(e.path, dx, dy), points, midX: e.midX + dx, midY: e.midY + dy };
          });
          return out;
        };
        const notesOut = moveAll(notes);
        Object.values(notesOut).forEach(n => { if (n.link) n.link = n.link.map(([x, y]) => [x + dx, y + dy]); });
        data.geo = {
          w: all.x1 + dx + BPMN.MARGIN, h: all.y1 + dy + BPMN.MARGIN, tb,
          pool: pool ? { ...move(pool), header: move(pool.header) } : null,
          lanes: moveAll(lanes), participants: moveAll(g.participants), nodes: moveAll(nodes), events: moveAll(events),
          labels: moveAll(labels), notes: notesOut, edges: moveLines(edges), messages: moveLines(messages),
        };
      }
