      // --- BPMN LAYOUT ENGINE ---
      // Pure JS, no DOM. Artifacts helpers live in artifacts.js, lane layout in assets/shell/lane-layout.js,
      // arrows in assets/shell/ortho-router.js, attached events and messages in route.js. The page draws only from data.geo.
      //
      // Positions are kept like the flowchart's: node.x / node.y is the corner of the node's grid slot in flow terms
      // (x along the flow, y across the node's lane) and lane.height is the lane's size across the flow.
      // data.geo (screen px; derived, never saved):
      //   { w, h, tb, pool: { x, y, w, h, header } | null, pools?: [{ id, name, box, header, lanes, laneGroups }],
      //     lanes: { id: rect }, participants: { id: rect }, nodes: { id: rect }, events: { id: rect + side },
      //     labels: { id: rect + align + text }, notes: { id: rect + link: [[x, y], [x, y]] | null },
      //     edges / messages: { id: { path, points, midX, midY, label, lw, lh } } }
      // Input ids are only used as Map keys and as keys of prototype-less objects: any string is safe.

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

      // The attached events' spots, given the main arrows. Message partners aim the icon too: a closed or other pool lies
      // far above or below the lanes, a step inside this pool where it is drawn.
      function bpmnAttachedEvents(data, model, boxes, routes, laneDividers, roomy, barMap) {
        const nodeAt = new Map(model.nodes.map(n => [n.src.id, boxes.get(n.id)]));
        const bars = barMap || new Map(bpmnBarSides(data, model).map(b => [b.p.id, b.after ? 1e5 : -1e5]));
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

      function bpmnPoolEntries(data) {
        const extra = Array.isArray(data.extraPools) ? data.extraPools.filter(p => p && typeof p === 'object') : [];
        if (!extra.length) return null;
        return [{
          pool: data.pool, lanes: data.lanes, laneGroups: data.laneGroups,
          nodes: data.nodes, events: data.events, edges: data.edges,
          dataItems: data.dataItems, dataLinks: data.dataLinks, groups: data.groups, notes: data.notes,
        }, ...extra];
      }

      function bpmnLayoutCore(pData, barMap, messages) {
        const model = bpmnModel(pData);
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
        bpmnMakeRoom({ ...pData, messages }, model, barMap);
        model.nodes.forEach(n => { n.src.x = n.x; n.src.y = n.y; });
        model.lanes.forEach(l => { l.src.height = l.height; });
      }

      // Sets node x / y and lane height, then data.geo
      function layoutDiagram(data, opts) {
        const pools = bpmnPoolEntries(data);
        if (pools) {
          const hints = bpmnMultiPoolHints(data, pools);
          pools.forEach((p, idx) => bpmnLayoutCore(p, hints[idx].barMap, data.messages));
          routeDiagram(data, opts);
          return;
        }
        bpmnLayoutCore(data, null, data.messages);
        routeDiagram(data, opts);
      }

      // An attached event's arrow and its label need space beside the task, on the side the icon sits
      function bpmnMakeRoom(data, model, barMap) {
        if (!model.events.length) return;
        const frame = bpmnFrame(model.lanes, 0, 0), boxes = bpmnBoxes(model, frame);
        const dividers = model.lanes.slice(0, -1).map(l => frame.start.get(l.id) + l.height);
        const icons = bpmnAttachedEvents(data, model, boxes, bpmnMainRoutes(model, boxes, dividers), dividers, ['top', 'bottom'], barMap);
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

      function bpmnComputeHeaders(data, model) {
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
        const poolHeaderW = data.pool && bpmnText(data.pool.name) ? BPMN.POOL_HEADER : 0;
        const header = poolHeaderW + maxDepth * BPMN.POOL_HEADER;
        return { groups, ownDepthOf, gutter, poolHeaderW, header };
      }

      function bpmnBuildLaneGroups(groups, model, laneRect, poolHeaderW) {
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
        return laneGroups;
      }

      function routeDiagram(data, opts) {
        const pools = bpmnPoolEntries(data);
        if (pools) {
          if (pools.some(p => (p.nodes || []).some(n => !Number.isFinite(n.x) || !Number.isFinite(n.y)))) {
            return layoutDiagram(data, opts);
          }
          bpmnRouteMultiPool(data, pools);
          return;
        }
        const model = bpmnModel(data);
        if (model.nodes.some(n => !Number.isFinite(n.src.x) || !Number.isFinite(n.src.y))) return layoutDiagram(data, opts);
        bpmnDirection();
        bpmnPrepareInners(model);
        model.nodes.forEach(n => { n.x = n.src.x; n.y = n.src.y; });
        model.lanes.forEach(l => {
          const need = Math.max(0, ...model.nodes.filter(n => n.laneId === l.id).map(n => n.y + Math.max(BPMN.TASK_H, n.h) + 24));
          l.height = Math.max(Number.isFinite(l.height) ? l.height : LE.LANE_MIN, need);
        });

        const { groups, ownDepthOf, gutter, poolHeaderW, header } = bpmnComputeHeaders(data, model);
        let along = Math.max(560, ...model.nodes.map(n => n.x + Math.max(BPMN.TASK_W, n.w) + BPMN.END_PAD)) + gutter;
        const across = model.lanes.reduce((s, l) => s + l.height, 0);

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
        const routes = bpmnMainRoutes(model, boxes, laneDividers);
        const icons = bpmnAttachedEvents(data, model, boxes, routes, laneDividers);
        const labels = bpmnPlaceShapeLabels(model, boxes, icons, routes, laneRect, along);
        const reserved = [...labels.values()];
        const attached = routeAttachedEdges({
          boxes, eventBoxes: icons, routes, mainEdges: model.edges, labelMaxW: LE.LABEL_MAX_W, laneDividers, reserved,
          round: new Set(model.nodes.filter(n => n.kind !== 'task').map(n => n.id)),
          edges: model.attached.map(e => ({ id: e.id, from: e.event, to: e.to, label: e.label })),
        });

        const far = [...routes.values(), ...attached.out.values()].flatMap(r => r.points.map(p => p[0]))
          .concat(reserved.map(b => b.x + b.w));
        along = Math.max(along, Math.max(0, ...far) + 24 - left);
        const lanesEnd = top + across;
        const pool = data.pool ? { x: 0, y: top, w: header + along, h: across } : null;
        if (pool) pool.header = { x: 0, y: top, w: poolHeaderW, h: across };
        const laneGroups = bpmnBuildLaneGroups(groups, model, laneRect, poolHeaderW);
        const barRect = at => ({ x: 0, y: at, w: header + along, h: BPMN.BAR });
        const participants = new Map(), shapes = new Map();
        [[before, false], [after, true]].forEach(([list, isAfter]) => list.forEach((b, i) => {
          const off = BPMN.BAR_GAP + i * (BPMN.BAR + BPMN.BAR_STACK);
          const rect = barRect(isAfter ? lanesEnd + off : top - off - BPMN.BAR);
          participants.set(b.p.id, rect);
          shapes.set(b.p.id, { box: rect, kind: 'bar', side: ATTACHED_SIDES[isAfter ? 'top' : 'bottom'] });
        }));

        model.nodes.forEach(n => shapes.set(n.src.id, { box: boxes.get(n.id), key: n.id, kind: n.kind === 'task' ? 'task' : n.kind === 'gateway' ? 'diamond' : 'round' }));
        model.events.forEach(v => { if (icons.has(v.id)) shapes.set(v.src.id, { box: icons.get(v.id), key: v.id, kind: 'icon', host: boxes.get(v.host) }); });
        const list = (data.messages || []).filter(m => m && (shapes.has(m.from) || (pool && m.from === data.pool.id))
          && (shapes.has(m.to) || (pool && m.to === data.pool.id)));
        if (pool) {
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

        const pills = [];
        model.lanes.forEach(l => {
          if (!bpmnText(l.src.name)) return;
          const r = laneRect(l, along);
          pills.push({ x: r.x + 12, y: r.y + 12, w: bpmnPillW(l.src.name), h: BPMN.LANE_PILL_H });
        });

        bpmnGeo(data, model, { inner: !!(opts && opts.inner), nameplates: pills, along, pool, laneGroups, laneRect, laneDividers, participants, boxes, icons, labels, routes, attached: attached.out, messages });
      }

      function bpmnRoutePoolLocal(pData, barMap, messages) {
        const model = bpmnModel(pData);
        bpmnPrepareInners(model);
        model.nodes.forEach(n => { n.x = n.src.x; n.y = n.src.y; });
        model.lanes.forEach(l => {
          const need = Math.max(0, ...model.nodes.filter(n => n.laneId === l.id).map(n => n.y + Math.max(BPMN.TASK_H, n.h) + 24));
          l.height = Math.max(Number.isFinite(l.height) ? l.height : LE.LANE_MIN, need);
        });
        const { groups, ownDepthOf, gutter, poolHeaderW, header } = bpmnComputeHeaders(pData, model);
        let along = Math.max(560, ...model.nodes.map(n => n.x + Math.max(BPMN.TASK_W, n.w) + BPMN.END_PAD)) + gutter;
        const across = model.lanes.reduce((s, l) => s + l.height, 0);
        const frame = bpmnFrame(model.lanes, header + gutter, 0);
        const boxes = bpmnBoxes(model, frame);
        const laneX = l => poolHeaderW + (ownDepthOf.get(l.src.id) || 0) * BPMN.POOL_HEADER;
        const laneRect = (l, len) => ({ x: laneX(l), y: frame.start.get(l.id), w: len + (header - laneX(l)), h: l.height });
        const laneDividers = model.lanes.slice(0, -1).map(l => frame.start.get(l.id) + l.height);
        const routes = bpmnMainRoutes(model, boxes, laneDividers);
        const icons = bpmnAttachedEvents({ ...pData, messages }, model, boxes, routes, laneDividers, undefined, barMap);
        const labels = bpmnPlaceShapeLabels(model, boxes, icons, routes, laneRect, along);
        const reserved = [...labels.values()];
        const attached = routeAttachedEdges({
          boxes, eventBoxes: icons, routes, mainEdges: model.edges, labelMaxW: LE.LABEL_MAX_W, laneDividers, reserved,
          round: new Set(model.nodes.filter(n => n.kind !== 'task').map(n => n.id)),
          edges: model.attached.map(e => ({ id: e.id, from: e.event, to: e.to, label: e.label })),
        });
        const far = [...routes.values(), ...attached.out.values()].flatMap(r => r.points.map(p => p[0])).concat(reserved.map(b => b.x + b.w));
        along = Math.max(along, Math.max(0, ...far) + 24 - header);
        const pool = { x: 0, y: 0, w: header + along, h: across, header: { x: 0, y: 0, w: poolHeaderW, h: across } };
        const laneGroups = bpmnBuildLaneGroups(groups, model, laneRect, poolHeaderW);
        const lanes = new Map(model.lanes.map(l => [l.src.id, laneRect(l, along)]));
        const nodes = new Map(model.nodes.map(n => [n.src.id, boxes.get(n.id)]));
        const events = new Map(model.events.filter(v => icons.has(v.id)).map(v => [v.src.id, icons.get(v.id)]));
        const edges = new Map();
        [...model.edges, ...model.attached].forEach(e => {
          const r = routes.get(e.id) || attached.out.get(e.id);
          if (r) {
            const sz = e.label ? bpmnLabelSize(e.label, LE.LABEL_MAX_W) : { w: 0, h: 0 };
            edges.set(e.src.id, { path: r.path, points: r.points, midX: r.midX, midY: r.midY, label: e.label, lw: sz.w, lh: sz.h });
          }
        });
        const pills = [];
        model.lanes.forEach(l => {
          if (bpmnText(l.src.name)) pills.push({ x: lanes.get(l.src.id).x + 12, y: lanes.get(l.src.id).y + 12, w: bpmnPillW(l.src.name), h: BPMN.LANE_PILL_H });
        });
        const round = new Map(model.nodes.map(n => [n.src.id, n.kind]));
        const shapes = new Map([
          ...[...nodes].map(([id, r]) => [id, { ...r, round: round.get(id) }]),
          ...[...events].map(([id, r]) => [id, { ...r, round: 'event' }]),
          ...(pData.pool && pData.pool.id ? [[pData.pool.id, pool]] : []),
        ]);
        const edgeList = [...edges.values()];
        const edgePills = edgeList.filter(e => e.label).map(e => ({ x: e.midX - e.lw / 2, y: e.midY - e.lh / 2, w: e.lw, h: e.lh }));
        const taken = [...nodes.values(), ...events.values(), ...labels.values(), ...pills, ...laneGroups.values(), ...bpmnLegs(edgeList), ...edgePills, pool.header];
        const solid = [pool, ...lanes.values(), ...laneGroups.values(), ...labels.values(), ...edgePills];
        edgeList.forEach(e => e.points.forEach(([x, y]) => solid.push({ x, y, w: 0, h: 0 })));
        const extent = list => ({ x0: Math.min(...list.map(r => r.x)), y0: Math.min(...list.map(r => r.y)),
          x1: Math.max(...list.map(r => r.x + r.w)), y1: Math.max(...list.map(r => r.y + r.h)) });
        const { dataItems, dataLabels } = bpmnDataItems(pData, shapes, taken, pool, extent(solid), lanes, pool, laneDividers, laneGroups);
        dataLabels.forEach((lb, id) => labels.set(id, lb));
        const dataLinks = bpmnDataLinks(pData, shapes, taken, extent(solid).y1 + 14);
        const localNotesList = [], deferredNotes = [];
        (pData.notes || []).forEach(nt => {
          if (!nt) return;
          const ts = nt.targets || [];
          if (!ts.length || ts.some(id => shapes.has(id))) localNotesList.push(nt);
          else deferredNotes.push(nt);
        });
        const notes = bpmnNotes({ notes: localNotesList }, shapes, taken, extent(solid));
        const groupsOut = bpmnGroups(pData, shapes, labels);
        const extraPts = [...dataLinks.values()].flatMap(dl => dl.points.map(([x, y]) => ({ x, y, w: 0, h: 0 })));
        const ext = extent(solid.concat([...dataItems.values(), ...dataLabels.values(), ...notes.values(), ...groupsOut.values()], extraPts));
        return { pData, model, along, headerW: header, pool, lanes, laneGroups, laneDividers, boxes, icons, labels, routes, attached, pills, nodes, events, edges, dataItems, dataLinks, notes, groups: groupsOut, ext, deferredNotes };
      }

      function bpmnRouteMultiPool(data, pools) {
        bpmnDirection();
        const hints = bpmnMultiPoolHints(data, pools);
        const results = pools.map((p, idx) => bpmnRoutePoolLocal(p, hints[idx].barMap, data.messages));
        const maxPoolW = Math.max(...results.map(r => Math.max(r.pool.w, r.ext.x1)));
        results.forEach(r => {
          r.pool.w = maxPoolW;
          r.lanes.forEach(lr => { lr.w = maxPoolW - (lr.x - r.pool.x); });
        });

        const bars = hints[0].bars;
        const before = bars.filter(b => !b.after), after = bars.filter(b => b.after);
        let curY = before.length ? before.length * (BPMN.BAR + BPMN.BAR_STACK) - BPMN.BAR_STACK + BPMN.BAR_GAP : 0;
        const participants = new Map(), msgShapes = new Map();
        before.forEach((b, i) => {
          const rect = { x: 0, y: i * (BPMN.BAR + BPMN.BAR_STACK), w: maxPoolW, h: BPMN.BAR };
          participants.set(b.p.id, rect);
          msgShapes.set(b.p.id, { box: rect, kind: 'bar', side: ATTACHED_SIDES.bottom });
        });
        results.forEach((r, idx) => {
          const topPad = Math.max(0, -r.ext.y0), botPad = Math.max(0, r.ext.y1 - r.pool.h);
          r.yOffset = (idx === 0 ? curY : curY + BPMN.BAR_GAP) + topPad;
          curY = r.yOffset + r.pool.h + botPad;
        });
        after.forEach((b, i) => {
          const rect = { x: 0, y: curY + BPMN.BAR_GAP + i * (BPMN.BAR + BPMN.BAR_STACK), w: maxPoolW, h: BPMN.BAR };
          participants.set(b.p.id, rect);
          msgShapes.set(b.p.id, { box: rect, kind: 'bar', side: ATTACHED_SIDES.top });
        });

        const mvRect = (r, dy) => ({ ...r, y: r.y + dy });
        const allBoxes = new Map(), allIcons = new Map(), allReserved = [], allBorders = [], allDividers = [];
        const ctx = { segs: [], labels: [], leaving: new Map(), entering: new Map(),
          note: (m, id, p) => { if (!m.has(id)) m.set(id, []); m.get(id).push(p); } };
        const mvPt = ([x, y], dy) => [x, y + dy];
        results.forEach((r, idx) => {
          const dy = r.yOffset, pBox = mvRect(r.pool, dy), pHead = mvRect(r.pool.header, dy);
          r.shiftedPool = { ...pBox, header: pHead };
          allBorders.push(...bpmnBorders(pBox));
          allDividers.push(pBox.y, pBox.y + pBox.h, ...r.laneDividers.map(v => v + dy));
          if (r.pData.pool && r.pData.pool.id) msgShapes.set(r.pData.pool.id, { box: pBox, kind: 'bar', pool: true, reserve: r.headerW });
          r.model.nodes.forEach(n => {
            const b = mvRect(r.boxes.get(n.id), dy);
            allBoxes.set(n.src.id, b);
            msgShapes.set(n.src.id, { box: b, key: n.src.id, kind: n.kind === 'task' ? 'task' : n.kind === 'gateway' ? 'diamond' : 'round' });
          });
          r.model.events.forEach(v => {
            if (!r.icons.has(v.id)) return;
            const b = mvRect(r.icons.get(v.id), dy);
            allIcons.set(v.src.id, b);
            const hostId = r.model.nodes.find(n => n.id === v.host).src.id;
            msgShapes.set(v.src.id, { box: b, key: v.src.id, kind: 'icon', host: allBoxes.get(hostId) });
          });
          const nodeSrc = new Map(r.model.nodes.map(n => [n.id, n.src.id]));
          const evSrc = new Map(r.model.events.map(v => [v.id, v.src.id]));
          const srcOf = id => nodeSrc.get(id) || evSrc.get(id) || id;
          r.attached.ctx.segs.forEach(s => ctx.segs.push({ ...s, edgeId: `${idx}:${s.edgeId}`, a: mvPt(s.a, dy), b: mvPt(s.b, dy) }));
          r.attached.ctx.labels.forEach(l => ctx.labels.push(mvRect(l, dy)));
          r.attached.ctx.leaving.forEach((pts, id) => pts.forEach(pt => ctx.note(ctx.leaving, srcOf(id), mvPt(pt, dy))));
          r.attached.ctx.entering.forEach((pts, id) => pts.forEach(pt => ctx.note(ctx.entering, srcOf(id), mvPt(pt, dy))));
          if (pHead.w) allReserved.push(pHead);
          r.laneGroups.forEach(lg => allReserved.push(mvRect(lg, dy)));
          r.labels.forEach(lb => allReserved.push(mvRect(lb, dy)));
          r.pills.forEach(pl => allReserved.push(mvRect(pl, dy)));
          r.dataItems.forEach(di => allReserved.push(mvRect(di, dy)));
          r.notes.forEach(nt => allReserved.push(mvRect(nt, dy)));
        });

        const msgList = (data.messages || []).filter(m => m && msgShapes.has(m.from) && msgShapes.has(m.to));
        const routedMsgs = routeMessageEdges({
          messages: msgList.map(m => ({ id: m.id, from: m.from, to: m.to, label: bpmnText(m.label) })),
          shapes: msgShapes, boxes: allBoxes, eventBoxes: allIcons, ctx, borders: allBorders,
          labelMaxW: LE.LABEL_MAX_W, reserved: allReserved, laneDividers: allDividers,
        });
        bpmnAssembleMultiGeo(data, results, participants, routedMsgs, allReserved);
      }

      function bpmnAssembleMultiGeo(data, results, participants, routedMsgs, allReserved) {
        const mvBox = (r, dy) => ({ ...r, y: r.y + dy });
        const messages = new Map();
        (data.messages || []).forEach(m => {
          const r = m && routedMsgs.get(m.id);
          if (!r) return;
          const text = bpmnText(m.label), sz = text ? bpmnLabelSize(text, LE.LABEL_MAX_W) : { w: 0, h: 0 };
          messages.set(m.id, { path: r.path, points: r.points, midX: r.midX, midY: r.midY, label: text, lw: sz.w, lh: sz.h });
        });
        const deferred = [];
        results.forEach(r => r.deferredNotes.forEach(nt => deferred.push(nt)));
        const solid = [...results.map(r => r.shiftedPool), ...participants.values(), ...allReserved];
        messages.forEach(m => {
          m.points.forEach(([x, y]) => solid.push({ x, y, w: 0, h: 0 }));
          if (m.label) solid.push({ x: m.midX - m.lw / 2, y: m.midY - m.lh / 2, w: m.lw, h: m.lh });
        });
        const ext = list => ({ x0: Math.min(...list.map(r => r.x)), y0: Math.min(...list.map(r => r.y)),
          x1: Math.max(...list.map(r => r.x + r.w)), y1: Math.max(...list.map(r => r.y + r.h)) });
        const noteTaken = [...allReserved, ...results.map(r => r.shiftedPool), ...participants.values()];
        const defNotes = deferred.length ? bpmnNotes({ notes: deferred }, new Map([...participants].map(([k, r]) => [k, r])), noteTaken, ext(solid)) : new Map();
        const fullExt = ext(solid.concat([...defNotes.values()]));
        const dx = BPMN.MARGIN - Math.min(0, fullExt.x0), dy = BPMN.MARGIN - Math.min(0, fullExt.y0);
        const shiftRect = r => ({ ...r, x: r.x + dx, y: r.y + dy });
        const lanes = Object.create(null), laneGroups = Object.create(null), nodes = Object.create(null), events = Object.create(null);
        const dataItems = Object.create(null), labels = Object.create(null), notes = Object.create(null);
        const edges = Object.create(null), dataLinks = Object.create(null), groups = Object.create(null), inners = Object.create(null);
        const poolsOut = [];
        results.forEach(r => {
          const pdy = dy + r.yOffset;
          const poolBox = { ...r.shiftedPool, x: r.shiftedPool.x + dx, y: r.shiftedPool.y + dy,
            header: { ...r.shiftedPool.header, x: r.shiftedPool.header.x + dx, y: r.shiftedPool.header.y + dy } };
          r.lanes.forEach((v, k) => { lanes[k] = { ...mvBox(v, r.yOffset), x: v.x + dx, y: v.y + pdy }; });
          r.laneGroups.forEach((v, k) => { laneGroups[k] = { ...v, x: v.x + dx, y: v.y + pdy }; });
          r.nodes.forEach((v, k) => { nodes[k] = { ...v, x: v.x + dx, y: v.y + pdy }; });
          r.events.forEach((v, k) => { events[k] = { ...v, x: v.x + dx, y: v.y + pdy }; });
          r.dataItems.forEach((v, k) => { dataItems[k] = { ...v, x: v.x + dx, y: v.y + pdy }; });
          r.labels.forEach((v, k) => { labels[k] = { ...v, x: v.x + dx, y: v.y + pdy }; });
          r.groups.forEach((v, k) => { groups[k] = { ...v, x: v.x + dx, y: v.y + pdy }; });
          r.notes.forEach((v, k) => {
            notes[k] = { ...v, x: v.x + dx, y: v.y + pdy, link: v.link ? v.link.map(([x, y]) => [x + dx, y + pdy]) : null };
          });
          r.edges.forEach((e, k) => {
            edges[k] = { ...e, path: bpmnMovePath(e.path, dx, pdy), points: e.points.map(([x, y]) => [x + dx, y + pdy]), midX: e.midX + dx, midY: e.midY + pdy };
          });
          r.dataLinks.forEach((dl, k) => {
            dataLinks[k] = { ...dl, path: bpmnMovePath(dl.path, dx, pdy), points: dl.points.map(([x, y]) => [x + dx, y + pdy]) };
          });
          r.model.nodes.forEach(n => {
            if (!n.innerLayout) return;
            const box = nodes[n.src.id], { bounds, geo } = n.innerLayout;
            inners[n.src.id] = bpmnShiftGeo(geo, box.x + 24 - bounds.x0, box.y + 36 - bounds.y0);
          });
          poolsOut.push({
            id: r.pData.pool ? r.pData.pool.id : '',
            name: r.pData.pool ? bpmnText(r.pData.pool.name) : '',
            box: poolBox, header: poolBox.header,
            lanes: r.model.lanes.map(l => l.src.id),
            laneGroups: (r.pData.laneGroups || []).map(g => g.id).filter(id => laneGroups[id]),
          });
        });
        defNotes.forEach((v, k) => {
          notes[k] = { ...v, x: v.x + dx, y: v.y + dy, link: v.link ? v.link.map(([x, y]) => [x + dx, y + dy]) : null };
        });
        const partsOut = Object.create(null);
        participants.forEach((v, k) => { partsOut[k] = shiftRect(v); });
        const messagesOut = Object.create(null);
        messages.forEach((e, k) => {
          messagesOut[k] = { ...e, path: bpmnMovePath(e.path, dx, dy), points: e.points.map(([x, y]) => [x + dx, y + dy]), midX: e.midX + dx, midY: e.midY + dy };
        });
        data.geo = {
          w: fullExt.x1 + dx + BPMN.MARGIN, h: fullExt.y1 + dy + BPMN.MARGIN, tb: false,
          pool: poolsOut[0].box, pools: poolsOut, lanes, laneGroups, participants: partsOut,
          nodes, events, dataItems, labels, notes, edges, dataLinks, groups, messages: messagesOut,
        };
        if (Object.keys(inners).length) data.geo.inners = inners;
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
        const poolOut = pool ? { ...move(pool), header: move(pool.header) } : null;
        data.geo = {
          w: all.x1 + dx + BPMN.MARGIN, h: all.y1 + dy + BPMN.MARGIN, tb: false,
          pool: poolOut,
          lanes: moveAll(lanes), laneGroups: moveAll(laneGroups),
          participants: moveAll(g.participants), ...shifted,
          groups: moveAll(groups), messages: messagesOut,
        };
        if (!g.inner && poolOut) {
          const lgIds = Array.isArray(data.laneGroups) ? data.laneGroups.map(x => x.id).filter(id => data.geo.laneGroups[id]) : [];
          data.geo.pools = [{ id: data.pool.id, name: bpmnText(data.pool.name), box: poolOut, header: poolOut.header, lanes: model.lanes.map(l => l.src.id), laneGroups: lgIds }];
        }
        if (Object.keys(innersOut).length) data.geo.inners = innersOut;
      }
