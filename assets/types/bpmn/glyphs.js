// Pure SVG symbol, event glyph, gateway, data item, and activity marker builders for the BPMN viewer.
// Plain script loaded before bpmn.js via meta.json extraJs.

const BPMN_SVG_NS = 'http://www.w3.org/2000/svg';

function bpmnEl(tag, cls, parent, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  if (parent) parent.appendChild(n);
  return n;
}

function bpmnSvg(tag, attrs, parent) {
  const n = document.createElementNS(BPMN_SVG_NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
}

function bpmnRing(g, c, r, cls, dashed) {
  const circle = bpmnSvg('circle', { cx: c, cy: c, r, class: cls }, g);
  if (dashed) { circle.setAttribute('pathLength', 32); circle.setAttribute('stroke-dasharray', '1.25 0.75'); }   // 16 even dashes
  return circle;
}

// The glyph inside an event: c the centre, r the room inside the inner ring, filled for a throwing event
function bpmnGlyph(g, kind, c, r, filled, faceDrawn) {
  const line = (x1, y1, x2, y2, cls) => bpmnSvg('line', { x1: c + x1, y1: c + y1, x2: c + x2, y2: c + y2, class: cls }, g);
  const pts = (arr, k = r) => arr.map(([x, y]) => `${c + x * k},${c + y * k}`).join(' ');
  const cls = (fill) => (fill ? 'bpmn-glyph is-filled' : 'bpmn-glyph');
  if (kind === 'timer') {
    const R = faceDrawn ? r : r - (r < 13 ? 2.5 : 3);
    if (!faceDrawn) bpmnSvg('circle', { cx: c, cy: c, r: R, class: 'bpmn-glyph' }, g);
    [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(([x, y]) => line(x * (R - 0.5), y * (R - 0.5), x * (R - 3), y * (R - 3), 'bpmn-glyph'));
    line(0, 0, 0, -(R - 3.5), 'bpmn-hand');
    line(0, 0, (R - 3.5) * 0.7, (R - 3.5) * 0.4, 'bpmn-hand');
  } else if (kind === 'message') {
    const w = r * 0.72, h = r * 0.5;
    bpmnSvg('rect', { x: c - w, y: c - h, width: 2 * w, height: 2 * h, class: cls(filled) }, g);
    bpmnSvg('path', { d: `M ${c - w} ${c - h} L ${c} ${c + h * 0.25} L ${c + w} ${c - h}`, class: filled ? 'bpmn-glyph is-cut' : 'bpmn-glyph' }, g);
  } else if (kind === 'error') {
    bpmnSvg('polygon', { points: pts([[-7, 7], [-3, -7], [1.5, 0], [7, -7], [3, 7], [-1.5, 0]], r / 11), class: cls(filled) }, g);
  } else if (kind === 'terminate') {
    bpmnSvg('circle', { cx: c, cy: c, r: r * 0.54, class: 'bpmn-glyph is-filled' }, g);
  } else if (kind === 'signal') {
    bpmnSvg('polygon', { points: pts([[0, -0.686], [0.675, 0.484], [-0.675, 0.484]]), class: cls(filled) }, g);
  } else if (kind === 'escalation') {
    bpmnSvg('polygon', { points: pts([[0, -0.72], [0.56, 0.60], [0, 0.16], [-0.56, 0.60]]), class: cls(filled) }, g);
  } else if (kind === 'conditional') {
    const w = r * 0.52, h = r * 0.64, lx = w * 0.58;
    bpmnSvg('rect', { x: c - w, y: c - h, width: 2 * w, height: 2 * h, class: 'bpmn-glyph' }, g);
    [-h * 0.45, 0, h * 0.45].forEach((y) => line(-lx, y, lx, y, 'bpmn-glyph'));
  } else if (kind === 'link') {
    bpmnSvg('polygon', { points: pts([[-0.68, -0.26], [0.08, -0.26], [0.08, -0.56], [0.68, 0], [0.08, 0.56], [0.08, 0.26], [-0.68, 0.26]]), class: cls(filled) }, g);
  } else if (kind === 'compensation') {
    bpmnSvg('polygon', { points: pts([[-0.68, 0], [0, -0.46], [0, 0.46]]), class: cls(filled) }, g);
    bpmnSvg('polygon', { points: pts([[0, 0], [0.68, -0.46], [0.68, 0.46]]), class: cls(filled) }, g);
  } else if (kind === 'cancel') {
    const A = 0.665, B = 0.410, C = 0.255;
    bpmnSvg('polygon', { points: pts([[-B, -A], [0, -C], [B, -A], [A, -B], [C, 0], [A, B], [B, A], [0, C], [-B, A], [-A, B], [-C, 0], [-A, -B]]), class: cls(filled) }, g);
  } else if (kind === 'multiple') {
    const R = r * 0.72;
    const pent = [0, 1, 2, 3, 4].map((i) => `${c + R * Math.sin(i * 0.4 * Math.PI)},${c - R * Math.cos(i * 0.4 * Math.PI)}`).join(' ');
    bpmnSvg('polygon', { points: pent, class: cls(filled) }, g);
  } else if (kind === 'parallelMultiple') {
    const L = 0.74, w = 0.20;
    bpmnSvg('polygon', { points: pts([[-w, -L], [w, -L], [w, -w], [L, -w], [L, w], [w, w], [w, L], [-w, L], [-w, w], [-L, w], [-L, -w], [-w, -w]]), class: 'bpmn-glyph' }, g);
  }
}

// An event's picture; size is its box (44 on the flow, 40 on a task border)
function bpmnEventSvg(type, kind, size, interrupting) {
  const c = size / 2, attached = type === 'attached';
  const attrs = { width: size, height: size, viewBox: `0 0 ${size} ${size}`, class: `bpmn-symbol is-${type}`, 'aria-hidden': 'true' };
  if (kind) attrs['data-event'] = kind;
  const root = bpmnSvg('svg', attrs);
  const dashed = (attached || type === 'start') && interrupting === false;
  const outer = attached ? c - 0.75 : type === 'end' ? c - 2 : c - 1;
  bpmnRing(root, c, outer, 'bpmn-ring item-shape', dashed);
  const double = attached || type === 'catch' || type === 'throw';
  const inner = double ? outer - 3.5 : outer - (type === 'end' ? 3 : 2);
  if (double) bpmnRing(root, c, inner, 'bpmn-ring is-inner', dashed);
  if (kind) bpmnGlyph(root, kind, c, attached ? inner : inner - 4 + (kind === 'timer' ? 0 : 1), type === 'throw' || type === 'end', attached && !dashed);   // a dashed ring is no clock face
  return root;
}

function bpmnGatewaySvg(type, size) {
  const c = size / 2, root = bpmnSvg('svg', { width: size, height: size, viewBox: `0 0 ${size} ${size}`, class: 'bpmn-symbol is-gateway', 'aria-hidden': 'true' });
  bpmnSvg('polygon', { points: `${c},0.75 ${size - 0.75},${c} ${c},${size - 0.75} 0.75,${c}`, class: 'bpmn-diamond item-shape' }, root);
  const a = 9, mark = (d, cls = 'bpmn-mark') => bpmnSvg('path', { d, class: cls }, root);
  if (type === 'exclusive') mark(`M ${c - a} ${c - a} L ${c + a} ${c + a} M ${c + a} ${c - a} L ${c - a} ${c + a}`);
  else if (type === 'parallel') mark(`M ${c} ${c - 12} V ${c + 12} M ${c - 12} ${c} H ${c + 12}`);
  else if (type === 'inclusive') bpmnSvg('circle', { cx: c, cy: c, r: 11, class: 'bpmn-mark' }, root);
  else if (type === 'complex') {
    mark(`M ${c} ${c - 12.5} V ${c + 12.5} M ${c - 12.5} ${c} H ${c + 12.5} M ${c - a} ${c - a} L ${c + a} ${c + a} M ${c + a} ${c - a} L ${c - a} ${c + a}`, 'bpmn-mark is-complex');
  } else if (type === 'parallelEventBased') {
    bpmnSvg('circle', { cx: c, cy: c, r: 14, class: 'bpmn-glyph' }, root);
    const L = 8.5, w = 2.4;
    const pts = [[-w, -L], [w, -L], [w, -w], [L, -w], [L, w], [w, w], [w, L], [-w, L], [-w, w], [-L, w], [-L, -w], [-w, -w]]
      .map(([x, y]) => `${c + x},${c + y}`).join(' ');
    bpmnSvg('polygon', { points: pts, class: 'bpmn-glyph' }, root);
  } else {
    bpmnSvg('circle', { cx: c, cy: c, r: 14, class: 'bpmn-glyph' }, root);
    bpmnSvg('circle', { cx: c, cy: c, r: 11, class: 'bpmn-glyph' }, root);
    const pts = [0, 1, 2, 3, 4].map((i) => `${c + 6.5 * Math.sin(i * 0.4 * Math.PI)},${c - 6.5 * Math.cos(i * 0.4 * Math.PI)}`).join(' ');
    bpmnSvg('polygon', { points: pts, class: 'bpmn-glyph' }, root);
  }
  return root;
}

function bpmnDrawTaskMarkers(wrap, n, onExpand) {
  const hasSub = !n.expanded && (n.type === 'subprocess' || n.type === 'transaction' || n.type === 'adHocSubprocess' || n.type === 'callActivity');
  const hasAdHoc = n.type === 'adHocSubprocess';
  if (!n.loop && !n.compensation && !hasSub && !hasAdHoc) return;
  const strip = bpmnEl('div', 'bpmn-markers', wrap);
  const add = (cls, d, parent = strip) => {
    const m = bpmnSvg('svg', { class: `bpmn-marker ${cls}`, width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, parent);
    bpmnSvg('path', { d }, m);
  };
  if (n.loop === 'standard') add('bpmn-loop-mark', 'M 5 11.5 A 5 5 0 1 1 11 11.5 M 14 11.5 L 11 11.5 L 11.5 8.5');
  else if (n.loop === 'parallel') add('bpmn-mi-parallel-mark', 'M 4.5 2.5 V 13.5 M 8 2.5 V 13.5 M 11.5 2.5 V 13.5');
  else if (n.loop === 'sequential') add('bpmn-mi-sequential-mark', 'M 2.5 4.5 H 13.5 M 2.5 8 H 13.5 M 2.5 11.5 H 13.5');
  if (n.compensation) add('bpmn-comp-mark', 'M 2 8 L 8 4 V 12 Z M 8 8 L 14 4 V 12 Z');
  if (hasSub) {
    const subPath = 'M 1 1 H 15 V 15 H 1 Z M 8 4 V 12 M 4 8 H 12';
    if (n.hasInner && typeof onExpand === 'function') {
      const label = `Expand ${String(n.label || '').trim() || 'subprocess'}`;
      const btn = bpmnEl('button', 'bpmn-expand-btn', strip);
      btn.type = 'button';
      btn.title = label;
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-label', label);
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => { e.stopPropagation(); onExpand(n.id); });
      add('bpmn-sub-mark', subPath, btn);
    } else {
      add('bpmn-sub-mark', subPath);
    }
  }
  if (hasAdHoc) add('bpmn-adhoc-mark', 'M 2 9.5 C 4 5, 6 5, 8 8 C 10 11, 12 11, 14 6.5');
}

function bpmnDataItemSvg(d) {
  if (d.kind === 'dataStore') {
    const root = bpmnSvg('svg', { width: 50, height: 44, viewBox: '0 0 50 44', class: 'bpmn-symbol is-data-store', 'aria-hidden': 'true' });
    bpmnSvg('path', { d: 'M 2 9 C 2 4.5, 48 4.5, 48 9 V 36 C 48 40.5, 2 40.5, 2 36 Z', class: 'bpmn-data-shape item-shape' }, root);
    bpmnSvg('path', { d: 'M 2 9 C 2 13.5, 48 13.5, 48 9 M 2 13.5 C 2 18, 48 18, 48 13.5 M 2 18 C 2 22.5, 48 22.5, 48 18', class: 'bpmn-data-detail' }, root);
    return root;
  }
  const root = bpmnSvg('svg', { width: 36, height: 44, viewBox: '0 0 36 44', class: `bpmn-symbol is-data-object is-${d.kind}`, 'aria-hidden': 'true' });
  bpmnSvg('path', { d: 'M 1 1 H 25 L 35 11 V 43 H 1 Z', class: 'bpmn-data-shape item-shape' }, root);
  bpmnSvg('path', { d: 'M 25 1 V 11 H 35', class: 'bpmn-data-detail' }, root);
  if (d.kind === 'dataInput' || d.kind === 'dataOutput') {
    bpmnSvg('polygon', {
      points: '5,8.5 11,8.5 11,6 16,10 11,14 11,11.5 5,11.5',
      class: d.kind === 'dataOutput' ? 'bpmn-glyph is-filled' : 'bpmn-glyph',
    }, root);
  }
  if (d.collection) {
    bpmnSvg('path', { d: 'M 14.5 33 V 40 M 18 33 V 40 M 21.5 33 V 40', class: 'bpmn-data-coll' }, root);
  }
  return root;
}
