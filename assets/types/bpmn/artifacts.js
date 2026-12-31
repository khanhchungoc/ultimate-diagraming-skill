// BPMN artifact layout helpers (text wrapping, shape labels, notes, data items/links, groups, borders).
// Pure JS, no DOM. Loaded before route.js and engine.js via meta.json engineHelpers.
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

// Thin boxes on a pool's outline: a message's label does not straddle it
const bpmnBorders = r => [{ x: r.x, y: r.y - 2, w: r.w, h: 4 }, { x: r.x, y: r.y + r.h - 2, w: r.w, h: 4 },
  { x: r.x - 2, y: r.y, w: 4, h: r.h }, { x: r.x + r.w - 2, y: r.y, w: 4, h: r.h }];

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
    if (inside) c += (box.w * box.h - bpmnOverlap(box, inside)) * 2;   // past its lane
    if (c < cost) { best = box; cost = c; }
    if (!c) break;
  }
  return best;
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

// The height of the shared note card (components/note.css, 13px text on 1.4 lines) at NOTE_W with NOTE_PAD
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
    const free = b => !taken.some(t => bpmnOverlap(b, t)) && b.x >= bounds.x0 && b.y >= bounds.y0 && b.x + w <= bounds.x1 && b.y + h <= bounds.y1;
    let box = null;
    if (target) {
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

function bpmnMultiBarSides(data, pools) {
  const where = new Map();
  let laneOff = 0;
  pools.forEach(p => {
    const lanes = Array.isArray(p.lanes) && p.lanes.length ? p.lanes : [{ id: 'lane' }];
    const laneNo = new Map(lanes.map((l, i) => [l.id, laneOff + i]));
    const mid = laneOff + (lanes.length - 1) / 2;
    if (p.pool && p.pool.id) where.set(p.pool.id, mid);
    const nodeLane = new Map();
    (p.nodes || []).forEach(n => {
      const idx = laneNo.has(n.laneId) ? laneNo.get(n.laneId) : laneOff;
      where.set(n.id, idx);
      nodeLane.set(n.id, idx);
    });
    (p.events || []).forEach(v => { if (nodeLane.has(v.host)) where.set(v.id, nodeLane.get(v.host)); });
    laneOff += lanes.length;
  });
  const midAll = (Math.max(1, laneOff) - 1) / 2;
  return (data.participants || []).map(p => {
    const seen = [];
    (data.messages || []).forEach(m => {
      const other = m.from === p.id ? m.to : m.to === p.id ? m.from : null;
      if (where.has(other)) seen.push(where.get(other));
    });
    const mean = seen.length ? seen.reduce((s, v) => s + v, 0) / seen.length : 0;
    return { p, after: mean > midAll };
  });
}

function bpmnMultiPoolHints(data, pools) {
  const bars = bpmnMultiBarSides(data, pools);
  const closedSide = new Map(bars.map(b => [b.p.id, b.after ? 1e5 : -1e5]));
  return pools.map((_, idx) => {
    const barMap = new Map(closedSide);
    pools.forEach((other, j) => {
      if (j === idx) return;
      const side = j < idx ? -1e5 : 1e5;
      if (other.pool && other.pool.id) barMap.set(other.pool.id, side);
      (other.nodes || []).forEach(n => barMap.set(n.id, side));
      (other.events || []).forEach(v => barMap.set(v.id, side));
    });
    return { barMap, bars };
  });
}

// How far inside its box a circle's or a diamond's outline is, on screen side `side` at `pos` along it
function bpmnInset(kind, r, side, pos) {
  if (kind !== 'event' && kind !== 'gateway') return 0;
  const flat = side === 'top' || side === 'bottom';
  const t = Math.min(1, Math.abs(2 * (flat ? (pos - r.x) / r.w : (pos - r.y) / r.h) - 1));
  const half = (flat ? r.h : r.w) / 2;
  return kind === 'gateway' ? half * t : half * (1 - Math.sqrt(1 - t * t));
}
