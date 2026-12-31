(() => {
  'use strict';

  // Read-only BPMN page. Everything is drawn from data.geo (engine.js): px positions, no DOM measuring for layout.
  const canvas = document.getElementById('bpmn-canvas');
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const view = { icons: true, notes: true, colors: true };   // session only, never saved
  const TASK_ICONS = {
    userTask: 'user',
    serviceTask: 'cog',
    manualTask: 'hand',
    sendTask: 'mail-filled',
    receiveTask: 'mail',
    scriptTask: 'script',
    businessRuleTask: 'table',
  };
  const KIND_NAMES = {
    task: 'Task',
    userTask: 'User task',
    serviceTask: 'Service task',
    manualTask: 'Manual task',
    sendTask: 'Send task',
    receiveTask: 'Receive task',
    scriptTask: 'Script task',
    businessRuleTask: 'Business rule task',
    subprocess: 'Subprocess',
    callActivity: 'Call activity',
    start: 'Start event',
    end: 'End event',
    catch: 'Intermediate catch event',
    throw: 'Intermediate throw event',
    exclusive: 'Exclusive gateway',
    parallel: 'Parallel gateway',
    inclusive: 'Inclusive gateway',
    eventBased: 'Event-based gateway',
    parallelEventBased: 'Parallel event-based gateway',
    complex: 'Complex gateway',
    dataStore: 'Data store',
    dataObject: 'Data object',
    dataInput: 'Data input',
    dataOutput: 'Data output',
  };
  const EVENT_NAMES = {
    timer: 'Timer',
    message: 'Message',
    error: 'Error',
    terminate: 'Terminate',
    signal: 'Signal',
    escalation: 'Escalation',
    conditional: 'Conditional',
    link: 'Link',
    compensation: 'Compensation',
    cancel: 'Cancel',
    multiple: 'Multiple',
    parallelMultiple: 'Parallel multiple',
  };
  const list = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => String(v == null ? '' : v);

  function el(tag, cls, parent, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  }
  function svg(tag, attrs, parent) {
    const n = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  const place = (n, r) => Object.assign(n.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });

  // --- SYMBOLS ---
  function ring(g, c, r, cls, dashed) {
    const circle = svg('circle', { cx: c, cy: c, r, class: cls }, g);
    if (dashed) { circle.setAttribute('pathLength', 32); circle.setAttribute('stroke-dasharray', '1.25 0.75'); }   // 16 even dashes
    return circle;
  }
  // The glyph inside an event: c the centre, r the room inside the inner ring, filled for a throwing event
  function glyph(g, kind, c, r, filled, faceDrawn) {
    const line = (x1, y1, x2, y2, cls) => svg('line', { x1: c + x1, y1: c + y1, x2: c + x2, y2: c + y2, class: cls }, g);
    const pts = (arr, k = r) => arr.map(([x, y]) => `${c + x * k},${c + y * k}`).join(' ');
    const cls = (fill) => (fill ? 'bpmn-glyph is-filled' : 'bpmn-glyph');
    if (kind === 'timer') {
      const R = faceDrawn ? r : r - (r < 13 ? 2.5 : 3);
      if (!faceDrawn) svg('circle', { cx: c, cy: c, r: R, class: 'bpmn-glyph' }, g);
      [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(([x, y]) => line(x * (R - 0.5), y * (R - 0.5), x * (R - 3), y * (R - 3), 'bpmn-glyph'));
      line(0, 0, 0, -(R - 3.5), 'bpmn-hand');
      line(0, 0, (R - 3.5) * 0.7, (R - 3.5) * 0.4, 'bpmn-hand');
    } else if (kind === 'message') {
      const w = r * 0.72, h = r * 0.5;
      svg('rect', { x: c - w, y: c - h, width: 2 * w, height: 2 * h, class: cls(filled) }, g);
      svg('path', { d: `M ${c - w} ${c - h} L ${c} ${c + h * 0.25} L ${c + w} ${c - h}`, class: filled ? 'bpmn-glyph is-cut' : 'bpmn-glyph' }, g);
    } else if (kind === 'error') {
      svg('polygon', { points: pts([[-7, 7], [-3, -7], [1.5, 0], [7, -7], [3, 7], [-1.5, 0]], r / 11), class: cls(filled) }, g);
    } else if (kind === 'terminate') {
      svg('circle', { cx: c, cy: c, r: r * 0.54, class: 'bpmn-glyph is-filled' }, g);
    } else if (kind === 'signal') {
      svg('polygon', { points: pts([[0, -0.686], [0.675, 0.484], [-0.675, 0.484]]), class: cls(filled) }, g);
    } else if (kind === 'escalation') {
      svg('polygon', { points: pts([[0, -0.72], [0.56, 0.60], [0, 0.16], [-0.56, 0.60]]), class: cls(filled) }, g);
    } else if (kind === 'conditional') {
      const w = r * 0.52, h = r * 0.64, lx = w * 0.58;
      svg('rect', { x: c - w, y: c - h, width: 2 * w, height: 2 * h, class: 'bpmn-glyph' }, g);
      [-h * 0.45, 0, h * 0.45].forEach((y) => line(-lx, y, lx, y, 'bpmn-glyph'));
    } else if (kind === 'link') {
      svg('polygon', { points: pts([[-0.68, -0.26], [0.08, -0.26], [0.08, -0.56], [0.68, 0], [0.08, 0.56], [0.08, 0.26], [-0.68, 0.26]]), class: cls(filled) }, g);
    } else if (kind === 'compensation') {
      svg('polygon', { points: pts([[-0.68, 0], [0, -0.46], [0, 0.46]]), class: cls(filled) }, g);
      svg('polygon', { points: pts([[0, 0], [0.68, -0.46], [0.68, 0.46]]), class: cls(filled) }, g);
    } else if (kind === 'cancel') {
      const A = 0.665, B = 0.410, C = 0.255;
      svg('polygon', { points: pts([[-B, -A], [0, -C], [B, -A], [A, -B], [C, 0], [A, B], [B, A], [0, C], [-B, A], [-A, B], [-C, 0], [-A, -B]]), class: cls(filled) }, g);
    } else if (kind === 'multiple') {
      const R = r * 0.72;
      const pent = [0, 1, 2, 3, 4].map((i) => `${c + R * Math.sin(i * 0.4 * Math.PI)},${c - R * Math.cos(i * 0.4 * Math.PI)}`).join(' ');
      svg('polygon', { points: pent, class: cls(filled) }, g);
    } else if (kind === 'parallelMultiple') {
      const L = 0.74, w = 0.20;
      svg('polygon', { points: pts([[-w, -L], [w, -L], [w, -w], [L, -w], [L, w], [w, w], [w, L], [-w, L], [-w, w], [-L, w], [-L, -w], [-w, -w]]), class: 'bpmn-glyph' }, g);
    }
  }
  // An event's picture; size is its box (44 on the flow, 40 on a task border)
  function eventSvg(type, kind, size, interrupting) {
    const c = size / 2, attached = type === 'attached';
    const attrs = { width: size, height: size, viewBox: `0 0 ${size} ${size}`, class: `bpmn-symbol is-${type}`, 'aria-hidden': 'true' };
    if (kind) attrs['data-event'] = kind;
    const root = svg('svg', attrs);
    const dashed = attached && interrupting === false;
    const outer = attached ? c - 0.75 : type === 'end' ? c - 2 : c - 1;
    ring(root, c, outer, 'bpmn-ring item-shape', dashed);
    const double = attached || type === 'catch' || type === 'throw';
    const inner = double ? outer - 3.5 : outer - (type === 'end' ? 3 : 2);
    if (double) ring(root, c, inner, 'bpmn-ring is-inner', dashed);
    if (kind) glyph(root, kind, c, attached ? inner : inner - 4 + (kind === 'timer' ? 0 : 1), type === 'throw' || type === 'end', attached && !dashed);   // a dashed ring is no clock face
    return root;
  }
  function gatewaySvg(type, size) {
    const c = size / 2, root = svg('svg', { width: size, height: size, viewBox: `0 0 ${size} ${size}`, class: 'bpmn-symbol is-gateway', 'aria-hidden': 'true' });
    svg('polygon', { points: `${c},0.75 ${size - 0.75},${c} ${c},${size - 0.75} 0.75,${c}`, class: 'bpmn-diamond item-shape' }, root);
    const a = 9, mark = (d, cls = 'bpmn-mark') => svg('path', { d, class: cls }, root);
    if (type === 'exclusive') mark(`M ${c - a} ${c - a} L ${c + a} ${c + a} M ${c + a} ${c - a} L ${c - a} ${c + a}`);
    else if (type === 'parallel') mark(`M ${c} ${c - 12} V ${c + 12} M ${c - 12} ${c} H ${c + 12}`);
    else if (type === 'inclusive') svg('circle', { cx: c, cy: c, r: 11, class: 'bpmn-mark' }, root);
    else if (type === 'complex') {
      mark(`M ${c} ${c - 12.5} V ${c + 12.5} M ${c - 12.5} ${c} H ${c + 12.5} M ${c - a} ${c - a} L ${c + a} ${c + a} M ${c + a} ${c - a} L ${c - a} ${c + a}`, 'bpmn-mark is-complex');
    } else if (type === 'parallelEventBased') {
      svg('circle', { cx: c, cy: c, r: 14, class: 'bpmn-glyph' }, root);
      const L = 8.5, w = 2.4;
      const pts = [[-w, -L], [w, -L], [w, -w], [L, -w], [L, w], [w, w], [w, L], [-w, L], [-w, w], [-L, w], [-L, -w], [-w, -w]]
        .map(([x, y]) => `${c + x},${c + y}`).join(' ');
      svg('polygon', { points: pts, class: 'bpmn-glyph' }, root);
    } else {
      svg('circle', { cx: c, cy: c, r: 14, class: 'bpmn-glyph' }, root);
      svg('circle', { cx: c, cy: c, r: 11, class: 'bpmn-glyph' }, root);
      const pts = [0, 1, 2, 3, 4].map((i) => `${c + 6.5 * Math.sin(i * 0.4 * Math.PI)},${c - 6.5 * Math.cos(i * 0.4 * Math.PI)}`).join(' ');
      svg('polygon', { points: pts, class: 'bpmn-glyph' }, root);
    }
    return root;
  }

  function drawTaskMarkers(wrap, n) {
    const hasSub = n.type === 'subprocess' || n.type === 'callActivity';
    if (!n.loop && !n.compensation && !hasSub) return;
    const strip = el('div', 'bpmn-markers', wrap);
    const add = (cls, d) => {
      const m = svg('svg', { class: `bpmn-marker ${cls}`, width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, strip);
      svg('path', { d }, m);
    };
    if (n.loop === 'standard') add('bpmn-loop-mark', 'M 5 11.5 A 5 5 0 1 1 11 11.5 M 14 11.5 L 11 11.5 L 11.5 8.5');
    else if (n.loop === 'parallel') add('bpmn-mi-parallel-mark', 'M 4.5 2.5 V 13.5 M 8 2.5 V 13.5 M 11.5 2.5 V 13.5');
    else if (n.loop === 'sequential') add('bpmn-mi-sequential-mark', 'M 2.5 4.5 H 13.5 M 2.5 8 H 13.5 M 2.5 11.5 H 13.5');
    if (n.compensation) add('bpmn-comp-mark', 'M 2 8 L 8 4 V 12 Z M 8 8 L 14 4 V 12 Z');
    if (hasSub) add('bpmn-sub-mark', 'M 1 1 H 15 V 15 H 1 Z M 8 4 V 12 M 4 8 H 12');
  }

  function dataItemSvg(d) {
    if (d.kind === 'dataStore') {
      const root = svg('svg', { width: 50, height: 44, viewBox: '0 0 50 44', class: 'bpmn-symbol is-data-store', 'aria-hidden': 'true' });
      svg('path', { d: 'M 2 9 C 2 4.5, 48 4.5, 48 9 V 36 C 48 40.5, 2 40.5, 2 36 Z', class: 'bpmn-data-shape item-shape' }, root);
      svg('path', { d: 'M 2 9 C 2 13.5, 48 13.5, 48 9 M 2 13.5 C 2 18, 48 18, 48 13.5 M 2 18 C 2 22.5, 48 22.5, 48 18', class: 'bpmn-data-detail' }, root);
      return root;
    }
    const root = svg('svg', { width: 36, height: 44, viewBox: '0 0 36 44', class: `bpmn-symbol is-data-object is-${d.kind}`, 'aria-hidden': 'true' });
    svg('path', { d: 'M 1 1 H 25 L 35 11 V 43 H 1 Z', class: 'bpmn-data-shape item-shape' }, root);
    svg('path', { d: 'M 25 1 V 11 H 35', class: 'bpmn-data-detail' }, root);
    if (d.kind === 'dataInput' || d.kind === 'dataOutput') {
      svg('polygon', {
        points: '5,8.5 11,8.5 11,6 16,10 11,14 11,11.5 5,11.5',
        class: d.kind === 'dataOutput' ? 'bpmn-glyph is-filled' : 'bpmn-glyph',
      }, root);
    }
    if (d.collection) {
      svg('path', { d: 'M 14.5 33 V 40 M 18 33 V 40 M 21.5 33 V 40', class: 'bpmn-data-coll' }, root);
    }
    return root;
  }

  // --- NOTICE: what the reader simplified or left out ---
  const notice = document.getElementById('bpmn-notice');
  const noticeBtn = document.getElementById('btn-bpmn-notice');
  const noticeList = document.getElementById('bpmn-notice-list');
  const words = (name) => {
    const s = str(name).replace(/(EventDefinition(Ref)?)$/, 'Event').replace(/Reference$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const DRAWN_AS = { task: 'a task', subprocess: 'a subprocess', participant: 'a closed pool', exclusive: 'an exclusive gateway' };
  function setNoticeOpen(open) {
    noticeList.hidden = !open;
    noticeBtn.setAttribute('aria-expanded', String(open));
  }
  noticeBtn.addEventListener('click', (e) => { e.stopPropagation(); setNoticeOpen(noticeList.hidden); });
  noticeList.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', () => setNoticeOpen(false));
  notice.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !noticeList.hidden) { e.stopPropagation(); setNoticeOpen(false); noticeBtn.focus(); } });
  function renderNotice() {
    const found = list(chartData.unsupported);
    notice.hidden = !found.length;
    if (!found.length) return;
    noticeBtn.querySelector('.btn-label').textContent = `${found.length} symbol${found.length > 1 ? 's' : ''} simplified or left out`;
    const ul = noticeList.querySelector('ul');
    ul.replaceChildren();
    found.forEach((u) => {
      const name = u.label ? ` '${u.label}'` : '';
      const how = u.drawnAs ? `drawn as ${(u.element === 'subProcess' && 'a closed box, without its inner steps') || DRAWN_AS[u.drawnAs] || `a plain ${words(u.drawnAs).toLowerCase()} event`}` : 'not drawn';
      el('li', '', ul, `${words(u.element)}${name}: ${how}`);
    });
  }

  // --- THE VIEW MODEL: chartData with the display options applied, then the engine. chartData is never changed ---
  function viewData() {
    const d = JSON.parse(JSON.stringify(chartData));
    delete d.geo;
    if (!view.notes) d.notes = [];
    routeDiagram(d);
    return d;
  }

  // --- RENDER ---
  let items = [];        // search: [{ id, text, el }] in reading order
  let lines = [];        // { from, to, path, label }
  let laneViews = [];    // [{ laneEl, pinEl }]
  let edgeLabels = [];   // [{ pill, laneIdx }]
  let hoverLaneIdx = -1;
  const item = (id, text, node) => { if (str(text).trim()) items.push({ id, text: str(text), el: node }); };

  function syncEdgeLabelBgs() {
    edgeLabels.forEach(({ pill, laneIdx }) => {
      if (laneIdx < 0) return;
      const bg = laneIdx === hoverLaneIdx ? 'var(--lane-hover-bg)' : laneIdx % 2 ? 'var(--lane-alt-bg)' : 'var(--bg-panel)';
      pill.style.setProperty('--label-lane-bg', bg);
    });
  }
  function setHoverLane(idx) {
    if (idx === hoverLaneIdx) return;
    if (hoverLaneIdx >= 0 && laneViews[hoverLaneIdx]) {
      laneViews[hoverLaneIdx].laneEl.classList.remove('lane-hover');
      if (laneViews[hoverLaneIdx].pinEl) laneViews[hoverLaneIdx].pinEl.classList.remove('lane-hover');
    }
    hoverLaneIdx = idx;
    if (hoverLaneIdx >= 0 && laneViews[hoverLaneIdx]) {
      laneViews[hoverLaneIdx].laneEl.classList.add('lane-hover');
      if (laneViews[hoverLaneIdx].pinEl) laneViews[hoverLaneIdx].pinEl.classList.add('lane-hover');
    }
    syncEdgeLabelBgs();
  }
  canvas.addEventListener('pointermove', (e) => {
    if (!laneViews.length || e.target.closest('.bpmn-pool-header, .bpmn-participant')) { setHoverLane(-1); return; }
    const idx = laneViews.findIndex((lv) => {
      const r = lv.laneEl.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
    });
    setHoverLane(idx);
  });
  canvas.addEventListener('pointerleave', () => setHoverLane(-1));

  function highlight(ids) {
    lines.forEach((l) => {
      const isIn = !!ids && ids.has(l.to), isOut = !!ids && ids.has(l.from) && !isIn;
      [l.path, l.label].forEach((n) => { if (n) { n.classList.toggle('hl-in', isIn); n.classList.toggle('hl-out', isOut); } });
    });
  }
  function hoverable(node, ids) {
    node.addEventListener('pointerenter', () => highlight(ids));
    node.addEventListener('pointerleave', () => highlight(null));
  }

  function markers(defs) {
    const marker = (id, color, refX, draw) => {
      const m = svg('marker', { id, markerWidth: 10, markerHeight: 10, refX, refY: 5, orient: 'auto', markerUnits: 'userSpaceOnUse' }, defs);
      draw(m).style.stroke = color;
    };
    [['', 'var(--connector)'], ['-in', 'var(--edge-in)'], ['-out', 'var(--edge-out)']].forEach(([suffix, color]) => {
      marker(`arrowhead${suffix}`, color, 8, (m) => {
        const p = svg('polygon', { points: '1 1.5, 9 5, 1 8.5, 2.5 5', class: 'bpmn-head' }, m);
        p.style.fill = color;
        return p;
      });
      marker(`bpmn-msg-end${suffix}`, color, 9, (m) => svg('polygon', { points: '1 1.5, 9 5, 1 8.5', class: 'bpmn-open-head' }, m));
      marker(`bpmn-msg-start${suffix}`, color, 1.5, (m) => svg('circle', { cx: 5, cy: 5, r: 3.5, class: 'bpmn-open-head' }, m));
      marker(`bpmn-data-end${suffix}`, color, 8.5, (m) => svg('polyline', { points: '1.5 1.5, 8.5 5, 1.5 8.5', class: 'bpmn-data-head' }, m));
    });
  }

  // An arrow stops short of its target by a hair, so the line does not show past the head's point
  function trimEnd(d, pts, inset = 1.5) {
    const a = pts[pts.length - 2], b = pts[pts.length - 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len <= 4) return d;
    const at = (i) => +(b[i] - ((b[i] - a[i]) / len) * inset).toFixed(1);
    return d.replace(/ L -?\d+(?:\.\d+)? -?\d+(?:\.\d+)?$/, ` L ${at(0)} ${at(1)}`);
  }

  function drawLine(layer, labels, geo, e, kind, from, to, aria, laneIndexAt, showConditional) {
    const message = kind === 'message';
    const path = svg('path', { d: message ? geo.path : trimEnd(geo.path, geo.points), class: `edge-line${message ? ' is-message' : ''}`,
      'data-edge-id': e.id, role: 'img', 'aria-label': aria }, layer);
    path.setAttribute('marker-end', message ? 'url(#bpmn-msg-end)' : 'url(#arrowhead)');
    if (message) path.setAttribute('marker-start', 'url(#bpmn-msg-start)');
    if (e.default && geo.points.length > 1) {   // default flow: a short slash near the start
      const [a, b] = geo.points, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, at = Math.min(12, len / 2);
      const cx = a[0] + ux * at, cy = a[1] + uy * at, dx = (ux - uy) * 4, dy = (ux + uy) * 4;
      svg('path', { d: `M ${cx - dx} ${cy - dy} L ${cx + dx} ${cy + dy}`, class: 'bpmn-default-mark' }, layer);
    } else if (showConditional && geo.points.length > 1) {   // conditional flow from activity: hollow diamond at start
      const [a, b] = geo.points, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
      const hl = Math.min(6, len / 2 - 0.5), hw = 4, at = Math.min(hl + 0.5, len / 2);
      const cx = a[0] + ux * at, cy = a[1] + uy * at;
      const pts = [[cx - ux * hl, cy - uy * hl], [cx - uy * hw, cy + ux * hw], [cx + ux * hl, cy + uy * hl], [cx + uy * hw, cy - ux * hw]]
        .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
      svg('polygon', { points: pts, class: 'bpmn-cond-mark' }, layer);
    }
    const rec = { from, to, path, label: null };
    lines.push(rec);
    const hit = svg('path', { d: geo.path, class: 'edge-hit' }, layer);
    const enter = () => [path, rec.label].forEach((n) => n && n.classList.add('hl-out'));
    const leave = () => highlight(null);
    hit.addEventListener('pointerenter', enter);
    hit.addEventListener('pointerleave', leave);
    if (!geo.label) return;
    const pill = el('div', 'edge-label has-label', labels);
    pill.dataset.edgeId = e.id;
    pill.title = geo.label;
    Object.assign(pill.style, { left: `${geo.midX}px`, top: `${geo.midY}px` });
    pill.style.setProperty('--edge-label-max-w', `${geo.lw + 12}px`);   // the engine's estimate is for a tighter pill
    const laneIdx = laneIndexAt(geo.midX, geo.midY);
    pill.style.setProperty('--label-lane-bg', laneIdx < 0 ? 'var(--bg-viewport)' : laneIdx % 2 ? 'var(--lane-alt-bg)' : 'var(--bg-panel)');
    edgeLabels.push({ pill, laneIdx });
    el('span', 'bpmn-edge-text', pill, geo.label);
    pill.addEventListener('pointerenter', enter);
    pill.addEventListener('pointerleave', leave);
    rec.label = pill;
    item(`edge:${e.id}`, geo.label, pill);
  }

  // --- NAME PILLS, STRIPES, AND FLOATING POOL / GROUP HEADERS (components/lane.css, pinLanes) ---
  let pinned = [];        // [{ el, left, top, lanes, box, headers }]
  let pinnedParts = [];   // [{ bar, nameEl, r, nw }]

  function mountVerticalHeader(clip, box, r, title, opts) {
    const atLeft = r.x <= box.x + 0.5;
    const head = el('div', `bpmn-pool-header${opts.isGroup ? ' is-group' : ''}${opts.isLast ? ' is-last' : ''}`, clip);
    place(head, { x: atLeft ? -1 : r.x - box.x - 2, y: opts.isPool ? 0 : r.y - box.y - 1, w: atLeft ? r.w : r.w + 1, h: opts.isPool ? box.h - 2 : r.h });
    const nameEl = el('span', 'bpmn-pool-name', head, str(title));
    nameEl.title = str(title);
    if (opts.id) head.dataset[opts.isGroup ? 'laneGroupId' : 'poolId'] = opts.id;
    if (opts.id && str(title)) item(`${opts.isGroup ? 'laneGroup' : 'pool'}:${opts.id}`, title, head);
    if (opts.isGroup) {
      head.setAttribute('role', 'img');
      head.setAttribute('aria-label', `Lane group: ${str(title)}`);
      const targets = new Set(opts.laneIds || []);
      const toggleHover = (on) => {
        head.classList.toggle('lane-hover', on);
        laneViews.forEach((lv) => {
          if (!targets.has(lv.laneId)) return;
          lv.laneEl.classList.toggle('lane-hover', on);
          if (lv.pinEl) lv.pinEl.classList.toggle('lane-hover', on);
        });
      };
      head.addEventListener('pointerenter', () => toggleHover(true));
      head.addEventListener('pointerleave', () => toggleHover(false));
    }
    return { el: head, nameEl, nameH: nameEl.offsetHeight, r, isPool: !!opts.isPool };
  }

  // `rows`: [{ r, name, lane, sw, hex, alt, first, last, noLeft, corners: [tl, tr, br, bl], id, laneView }]
  function namePlates(rows, box, headers) {
    const group = el('div', 'bpmn-layer is-pills', canvas);
    const left = Math.min(...rows.map((o) => o.r.x)), top = Math.min(...rows.map((o) => o.r.y));
    const lanes = rows.map((o) => {
      // inside the surface's 1px border where the two meet, so the stripe follows its curve
      const x = Math.max(o.r.x, box.x + 1), y = Math.max(o.r.y, box.y + 1);
      const r = { x, y, w: Math.min(o.r.x + o.r.w, box.x + box.w - 1) - x, h: Math.min(o.r.y + o.r.h, box.y + box.h - 1) - y };
      const wrap = el('div', `bpmn-pin swatch-scope${o.alt ? ' lane-alt' : ''}${o.first ? ' is-first' : ''}${o.last ? ' is-last' : ''}${o.noLeft ? ' no-left-header' : ''}`, group);
      wrap.dataset.laneId = o.lane.id;
      place(wrap, r);
      if (o.sw) wrap.dataset.sw = o.sw;
      if (o.hex) wrap.style.setProperty('--lane-color', o.hex);
      if (o.laneView) o.laneView.pinEl = wrap;
      const clip = el('div', 'bpmn-clip', wrap);
      clip.style.borderRadius = o.corners.map((on) => (on ? 'calc(var(--radius-4xl) - 1px)' : '0')).join(' ');
      el('div', 'lane-rail', clip).setAttribute('aria-hidden', 'true');
      let pill = null;
      if (str(o.name)) {
        pill = el('div', 'lane-pill swatch-pill', wrap);
        const chip = el('span', 'lane-icon', pill);
        chip.setAttribute('aria-hidden', 'true');
        chip.appendChild(ui.iconEl(laneIconName(o.lane), { size: 18 }));
        el('span', 'lane-title', pill, o.name);
        pill.title = o.name;
        item(o.id, o.name, pill);
      }
      return { laneEl: wrap, offsetLeft: x - left, offsetTop: y - top, w: r.w, h: r.h, pill };
    });
    lanes.forEach((l) => { l.pw = l.pill ? l.pill.offsetWidth : 0; l.ph = l.pill ? l.pill.offsetHeight : 0; });
    pinned.push({ el: group, left, top, lanes, box, headers: headers || [] });
  }

  function pin() {
    const x = canvas.offsetLeft + canvas.clientLeft, y = canvas.offsetTop + canvas.clientTop;
    const vpW = viewport.clientWidth, vpH = viewport.clientHeight;
    const vpLeft = -panX / scale, vpRight = vpLeft + vpW / scale;
    const vpTop = -panY / scale, vpBot = vpTop + vpH / scale;
    const topSafe = ui.chromeTop ? ui.chromeTop() / scale : 0;
    pinned.forEach((g) => {
      pinLanes(g.el, { left: x + (g.headers.length ? g.box.x : g.left), top: y + g.top, vpW, lanes: g.lanes }, false);
      if (g.headers.length) {
        const innerW = g.box.w - 2;
        const visPool = Math.max(0, vpLeft - (x + g.box.x));
        const maxEnd = Math.max(...g.headers.map((hd) => hd.r.x - g.box.x + hd.r.w));
        const headX = Math.min(visPool, Math.max(0, innerW - (maxEnd - 1)));
        g.headers.forEach((hd) => {
          hd.el.style.setProperty('--pool-head-x', `${headX}px`);
          hd.el.classList.toggle('is-pinned', headX > 0);
          if (hd.nameEl) {
            const hy = y + hd.r.y + (hd.isPool ? 1 : 0);
            const hh = hd.isPool ? g.box.h - 2 : hd.r.h;
            const visTop = Math.max(0, vpTop + topSafe - hy);
            const visBot = Math.min(hh, vpBot - hy);
            const pad = 12;
            const lo = Math.min(hh / 2, hd.nameH / 2 + pad);
            const hi = Math.max(hh / 2, hh - hd.nameH / 2 - pad);
            const cy = visBot > visTop ? Math.min(Math.max((visTop + visBot) / 2, lo), hi) : hh / 2;
            hd.nameEl.style.setProperty('--pool-name-y', `${cy - hh / 2}px`);
          }
        });
      }
    });
    pinnedParts.forEach(({ bar, r, nw }) => {
      const a = Math.max(0, vpLeft - (x + r.x));
      const b = Math.min(r.w, vpRight - (x + r.x));
      const pad = 16;
      let shift = 0;
      if (b > a && r.w > nw + 2 * pad) {
        const cx = Math.min(Math.max((a + b) / 2, nw / 2 + pad), r.w - nw / 2 - pad);
        shift = cx - r.w / 2;
      }
      bar.style.setProperty('--part-name-x', `${shift}px`);
    });
  }

  function renderGroups(d, geo, groupLayer) {
    list(d.groups).forEach((g) => {
      const r = geo.groups && geo.groups[g.id];
      if (!r) return;
      const wrap = el('div', 'bpmn-group', groupLayer);
      wrap.dataset.groupId = g.id;
      place(wrap, r);
      wrap.setAttribute('role', 'img');
      wrap.setAttribute('aria-label', g.label ? `Group: ${g.label}` : 'Group');
      const boxSvg = svg('svg', { class: 'bpmn-group-svg', width: r.w, height: r.h, viewBox: `0 0 ${r.w} ${r.h}`, 'aria-hidden': 'true' }, wrap);
      svg('rect', { x: 1, y: 1, width: Math.max(1, r.w - 2), height: Math.max(1, r.h - 2), rx: 8, ry: 8, class: 'bpmn-group-rect' }, boxSvg);
      if (str(r.label)) {
        const lbl = el('span', 'bpmn-group-label', wrap, r.label);
        lbl.title = r.label;
        item(`group:${g.id}`, r.label, wrap);
      }
    });
  }

  function renderDataItems(d, geo, nodeLayer, addLabel, name) {
    list(d.dataItems).forEach((itemData) => {
      const r = geo.dataItems && geo.dataItems[itemData.id];
      if (!r) return;
      const kind = KIND_NAMES[itemData.kind] || 'Data object';
      const label = str(itemData.label);
      const st = str(itemData.state);
      const fullLabel = label && st ? `${label} [${st}]` : label || (st ? `[${st}]` : '');
      name.set(itemData.id, fullLabel || kind);
      const wrap = el('div', `bpmn-data type-${itemData.kind}`, nodeLayer);
      wrap.dataset.dataId = itemData.id;
      place(wrap, r);
      wrap.setAttribute('role', 'img');
      const colSuffix = itemData.collection ? ', collection' : '';
      wrap.setAttribute('aria-label', fullLabel ? `${kind}${colSuffix}: ${fullLabel}` : `${kind}${colSuffix}`);
      if (fullLabel) wrap.title = fullLabel;
      wrap.appendChild(dataItemSvg(itemData));
      hoverable(wrap, new Set([itemData.id]));
      if (fullLabel) item(`data:${itemData.id}`, fullLabel, wrap);
      addLabel(itemData.id, itemData.id, true);
    });
  }

  function drawDataLink(layer, geo, dl, name) {
    const aria = `Data association from ${name.get(dl.from) || dl.from} to ${name.get(dl.to) || dl.to}`;
    const path = svg('path', {
      d: trimEnd(geo.path, geo.points, 1.5),
      class: 'bpmn-data-link',
      'data-data-link-id': dl.id,
      role: 'img',
      'aria-label': aria,
    }, layer);
    path.setAttribute('marker-end', 'url(#bpmn-data-end)');
    const rec = { from: dl.from, to: dl.to, path, label: null };
    lines.push(rec);
    const hit = svg('path', { d: geo.path, class: 'edge-hit' }, layer);
    hit.addEventListener('pointerenter', () => path.classList.add('hl-out'));
    hit.addEventListener('pointerleave', () => highlight(null));
  }

  function render() {
    const d = viewData(), geo = d.geo;
    items = [];
    lines = [];
    laneViews = [];
    edgeLabels = [];
    hoverLaneIdx = -1;
    pinned = [];
    pinnedParts = [];
    canvas.replaceChildren();
    const header = geo.pool && geo.pool.header.w && geo.pool.header.h ? geo.pool.header : null;   // none without a name
    canvas.className = `dir-lr${header ? ' has-pool-header' : ''}${view.colors ? '' : ' no-colors'}`;
    canvas.setAttribute('aria-label', `BPMN process diagram: ${str(chartData.title)}`);
    Object.assign(canvas.style, { width: `${geo.w}px`, height: `${geo.h}px` });

    // The pool (or the lanes alone) is the surface, like the flowchart's swimlane box
    const lanes = list(d.lanes).length ? d.lanes : [{ id: 'lane', name: '' }];
    const rects = lanes.map((l) => geo.lanes[l.id]).filter(Boolean);
    const boxRects = [...rects, ...Object.values(geo.laneGroups || {})];
    const box = geo.pool || (() => {
      const x = Math.min(...boxRects.map((r) => r.x)), y = Math.min(...boxRects.map((r) => r.y));
      return { x, y, w: Math.max(...boxRects.map((r) => r.x + r.w)) - x, h: Math.max(...boxRects.map((r) => r.y + r.h)) - y };
    })();
    const surface = el('div', 'bpmn-surface', canvas);
    place(surface, box);
    const inside = (r) => ({ x: r.x - box.x - 1, y: r.y - box.y - 1, w: r.w, h: r.h });   // 1px: the surface's border
    const laneRows = [];
    lanes.forEach((lane, i) => {
      const r = geo.lanes[lane.id];
      if (!r) return;
      const isFirst = i === 0, isLast = i === lanes.length - 1;
      const laneEl = el('div', `bpmn-lane${i % 2 ? ' lane-alt' : ''}${isLast ? ' is-last' : ''}`, surface);
      laneEl.dataset.laneId = lane.id;
      place(laneEl, inside(r));
      const lv = { laneId: lane.id, laneEl, pinEl: null };
      laneViews.push(lv);
      const slot = colorSlot(lane.color || SWATCHES[i % SWATCHES.length].slot), sw = paletteOf(slot);
      const hex = !sw && slot ? slot : '';
      const noLeft = r.x <= box.x + 1;
      const first = noLeft && isFirst, last = noLeft && isLast;
      laneRows.push({ r, name: lane.name, lane, sw: sw ? sw.slot : '', hex, alt: i % 2, first: isFirst, last: isLast,
        noLeft, id: `lane:${lane.id}`, corners: [first, false, false, last], laneView: lv });
    });

    list(d.participants).forEach((p) => {
      const r = geo.participants[p.id];
      if (!r) return;
      const bar = el('div', 'bpmn-participant', canvas);
      bar.dataset.participantId = p.id;
      place(bar, r);
      const nameEl = el('span', 'bpmn-pool-name', bar, p.name);
      bar.title = str(p.name);
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', `Closed pool: ${str(p.name)}`);
      hoverable(bar, new Set([p.id]));
      item(`participant:${p.id}`, p.name, bar);
      pinnedParts.push({ bar, nameEl, r, nw: nameEl.offsetWidth });
    });

    const groupLayer = el('div', 'bpmn-layer is-groups', canvas);
    const root = svg('svg', { class: 'bpmn-lines', width: geo.w, height: geo.h }, canvas);
    markers(svg('defs', {}, root));
    const edgeLayer = svg('g', {}, root);
    const nodeLayer = el('div', 'bpmn-layer', canvas);
    const labelLayer = el('div', 'bpmn-layer is-labels', canvas);

    const groupHeads = list(d.laneGroups).filter((g) => geo.laneGroups && geo.laneGroups[g.id]);
    const headers = [];
    if (header || groupHeads.length) {
      const poolClip = el('div', 'bpmn-pool-clip', canvas);
      place(poolClip, { x: box.x + 1, y: box.y + 1, w: box.w - 2, h: box.h - 2 });
      if (header) headers.push(mountVerticalHeader(poolClip, box, header, d.pool && d.pool.name, { isPool: true, isLast: true, id: d.pool && d.pool.id }));
      groupHeads.forEach((g) => {
        const r = geo.laneGroups[g.id];
        headers.push(mountVerticalHeader(poolClip, box, r, r.name, { isGroup: true, isLast: r.y + r.h >= box.y + box.h - 0.5, id: g.id, laneIds: g.laneIds }));
      });
    }
    if (laneRows.length) namePlates(laneRows, box, headers);

    renderGroups(d, geo, groupLayer);

    // Nodes in reading order along the horizontal flow, each followed by the events on its border
    const nodes = list(d.nodes).filter((n) => geo.nodes[n.id]).sort((a, b) => {
      const p = geo.nodes[a.id], q = geo.nodes[b.id];
      return p.x - q.x || p.y - q.y;
    });
    const name = new Map(nodes.map((n) => [n.id, str(n.label) || KIND_NAMES[n.type] || 'Step']));
    const events = list(d.events).filter((v) => geo.events[v.id]);
    events.forEach((v) => name.set(v.id, str(v.label) || `${EVENT_NAMES[v.event] || ''} event`.trim()));
    list(d.participants).forEach((p) => name.set(p.id, str(p.name)));
    if (d.pool) name.set(d.pool.id, str(d.pool.name));

    const addLabel = (id, nodeId, skipSearch) => {
      const r = geo.labels[id];
      if (!r) return;
      const label = el('div', 'bpmn-label', labelLayer);
      label.dataset.labelId = id;
      place(label, r);
      label.style.textAlign = r.align;
      el('span', 'bpmn-label-text', label, r.text);
      label.title = r.text;
      label.setAttribute('aria-hidden', 'true');   // the symbol's own name says it
      if (!skipSearch) item(`label:${nodeId}`, r.text, label);
    };

    nodes.forEach((n) => {
      const r = geo.nodes[n.id];
      const task = !!geo.nodes[n.id] && r.w > 60;
      const wrap = el('div', `bpmn-node${task ? ` bpmn-task type-${n.type}` : ''}`, nodeLayer);
      wrap.dataset.nodeId = n.id;
      place(wrap, r);
      wrap.setAttribute('role', 'img');
      const kind = n.event && EVENT_NAMES[n.event] ? `${EVENT_NAMES[n.event]} ${KIND_NAMES[n.type].toLowerCase()}` : KIND_NAMES[n.type] || 'Step';
      wrap.setAttribute('aria-label', n.label ? `${kind}: ${n.label}` : kind);
      if (task) {
        wrap.dataset.item = '';
        if (events.some((v) => v.host === n.id && /left|right/.test(geo.events[v.id].side))) wrap.classList.add('has-side-event');
        const icon = view.icons && TASK_ICONS[n.type];
        if (icon) { el('span', 'bpmn-task-icon', wrap).appendChild(ui.iconEl(icon, { size: 'lg' })); }
        el('div', 'bpmn-node-title', wrap, str(n.label));
        drawTaskMarkers(wrap, n);
        item(`node:${n.id}`, n.label, wrap);
      } else if (BPMN_GATEWAYS.has(n.type)) wrap.appendChild(gatewaySvg(n.type, r.w));
      else wrap.appendChild(eventSvg(n.type, n.event, r.w, true));
      const own = new Set([n.id, ...events.filter((v) => v.host === n.id).map((v) => v.id)]);
      hoverable(wrap, own);
      if (!task) addLabel(n.id, n.id);

      events.filter((v) => v.host === n.id).forEach((v) => {
        const e = geo.events[v.id];
        const ev = el('div', 'bpmn-node bpmn-attached', nodeLayer);
        ev.dataset.eventId = v.id;
        place(ev, e);
        ev.setAttribute('role', 'img');
        const what = `${EVENT_NAMES[v.event] ? `${EVENT_NAMES[v.event]} event` : 'Event'}, ${v.interrupting === false ? 'not interrupting' : 'interrupting'}, on ${name.get(n.id)}`;
        ev.setAttribute('aria-label', v.label ? `${what}: ${v.label}` : what);
        ev.title = v.label ? `${what}: ${v.label}` : what;
        ev.appendChild(eventSvg('attached', v.event, e.w, v.interrupting));
        hoverable(ev, new Set([v.id]));
        addLabel(v.id, v.id);
      });
    });

    renderDataItems(d, geo, nodeLayer, addLabel, name);

    // A label on a line takes the colour of what is behind it
    const laneIndexAt = (x, y) => lanes.findIndex((l) => {
      const r = geo.lanes[l.id];
      return r && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    });
    const actIds = new Set(nodes.filter((n) => bpmnKind(n) === 'task').map((n) => n.id));
    list(d.edges).forEach((e) => {
      const g = geo.edges[e.id];
      if (!g) return;
      drawLine(edgeLayer, labelLayer, g, e, 'flow', e.from, e.to,
        `Flow from ${name.get(e.from)} to ${name.get(e.to)}${g.label ? `: ${g.label}` : ''}`,
        laneIndexAt, !!e.conditional && actIds.has(e.from));
    });
    list(d.messages).forEach((m) => {
      const g = geo.messages[m.id];
      if (!g) return;
      drawLine(edgeLayer, labelLayer, g, m, 'message', m.from, m.to,
        `Message from ${name.get(m.from)} to ${name.get(m.to)}${g.label ? `: ${g.label}` : ''}`, laneIndexAt);
    });
    list(d.dataLinks).forEach((dl) => {
      const g = geo.dataLinks && geo.dataLinks[dl.id];
      if (g) drawDataLink(edgeLayer, g, dl, name);
    });

    list(d.notes).forEach((note) => {
      const r = geo.notes[note.id];
      if (!r) return;
      const { card } = ui.noteCard({ id: note.id, text: r.text }, {});
      place(card, { x: r.x, y: r.y, w: r.w });   // as tall as its text; the engine reserves a little more
      labelLayer.appendChild(card);
      item(`note:${note.id}`, r.text, card);
      // from the card's middle (hidden under the card) to the target
      if (r.link) svg('line', { x1: r.x + r.w / 2, y1: r.y + card.offsetHeight / 2, x2: r.link[1][0], y2: r.link[1][1], class: 'note-leader show', 'data-note-id': note.id }, edgeLayer);
    });

    fitNodeLabels([...canvas.querySelectorAll('.bpmn-node-title')]);
    renderNotice();
    pin();
  }

  // --- DISPLAY OPTIONS: redraw, morph the boxes from where they were, then fit ---
  const SPECS = [
    { selector: '.bpmn-surface', key: () => 'surface', mode: 'size' },
    { selector: '.bpmn-node[data-node-id]', key: 'nodeId', mode: 'pos' },
    { selector: '.bpmn-node[data-event-id]', key: 'eventId', mode: 'pos' },
    { selector: '.bpmn-data[data-data-id]', key: 'dataId', mode: 'pos' },
    { selector: '.bpmn-group[data-group-id]', key: 'groupId', mode: 'size' },
    { selector: '.edge-label[data-edge-id]', key: 'edgeId', mode: 'pos' },
    { selector: '.bpmn-participant', key: 'participantId', mode: 'size' },
    { selector: '.bpmn-label', key: 'labelId', mode: 'pos' },
  ];
  function change(update) {
    const snap = motion.capture(canvas, SPECS);
    update();
    render();
    motion.play(snap, canvas, SPECS, { easing: 'curve-inout' });
    fitView(true);
  }
  function toggle(id, key) {
    const btn = document.getElementById(id);
    btn.addEventListener('click', () => change(() => { view[key] = !view[key]; btn.setAttribute('aria-pressed', String(view[key])); }));
  }
  toggle('btn-task-icons', 'icons');
  toggle('btn-notes', 'notes');
  toggle('btn-lane-colors', 'colors');

  registerDiagramPlugin({
    id: 'bpmn',
    readOnly: true,
    defaultTitle: 'BPMN Diagram',
    contentEl: canvas,
    report: { node: '.bpmn-node', label: '.edge-label', labelText: '.bpmn-edge-text', nodeText: '.bpmn-node-title' },
    render() { render(); },
    toBpmn: () => writeBpmn(viewData()),
    // The disk format keeps positions in "layout" (disk_format.py bpmn_to_disk / bpmn_from_disk); geo is never written
    fromDisk(disk) {
      const d = { ...disk }, layout = d.layout || {};
      delete d.layout;
      [...list(d.lanes), ...list(d.nodes)].forEach((o) => {
        const pos = Object.prototype.hasOwnProperty.call(layout, o.id) && layout[o.id];
        if (pos) ['x', 'y', 'height'].forEach((k) => { if (Number.isFinite(pos[k])) o[k] = pos[k]; });
      });
      return d;
    },
    toDisk(data) {
      const d = JSON.parse(JSON.stringify(data)), layout = Object.create(null);
      delete d.geo;
      [[d.lanes, ['height']], [d.nodes, ['x', 'y']]].forEach(([all, keys]) => list(all).forEach((o) => {
        keys.forEach((k) => { if (k in o) { (layout[o.id] || (layout[o.id] = {}))[k] = o[k]; delete o[k]; } });
      }));
      if (Object.keys(layout).length) d.layout = layout;
      return d;
    },
    isBackground: (node) => canvas.contains(node),   // read-only: a drag anywhere pans
    clearSelection() {},
    cancelInteraction: () => false,
    deleteSelection() {},
    searchItems: () => items,
    onViewChange: pin,
    fitPad: (width) => (width < 700 ? 40 : 144),   // keeps the top closed pool clear of the header pills
  });
})();
