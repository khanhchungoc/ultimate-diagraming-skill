(() => {
  'use strict';

  // Read-only BPMN page. Everything is drawn from data.geo (engine.js): px positions, no DOM measuring for layout.
  const canvas = document.getElementById('bpmn-canvas');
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
    transaction: 'Transaction',
    adHocSubprocess: 'Ad-hoc subprocess',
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
  const el = bpmnEl;
  const svg = bpmnSvg;
  const place = (n, r) => Object.assign(n.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });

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
  const collapsed = new Set();   // view-only subprocess collapse state, never saved
  function applyViewCollapse(nodes) {
    list(nodes).forEach((n) => {
      if (!n || typeof n !== 'object') return;
      if (n.inner && Array.isArray(n.inner.nodes) && n.inner.nodes.length) {
        n.hasInner = true;
        if (collapsed.has(n.id)) n.expanded = false;
        applyViewCollapse(n.inner.nodes);
      }
    });
  }
  function clearInnerNotes(nodes) {
    list(nodes).forEach((n) => {
      if (n && n.inner) {
        n.inner.notes = [];
        clearInnerNotes(n.inner.nodes);
      }
    });
  }
  function viewData() {
    const d = JSON.parse(JSON.stringify(chartData));
    delete d.geo;
    if (!view.notes) {
      d.notes = [];
      clearInnerNotes(d.nodes);
      list(d.extraPools).forEach((p) => {
        if (!p || typeof p !== 'object') return;
        p.notes = [];
        clearInnerNotes(p.nodes);
      });
    }
    applyViewCollapse(d.nodes);
    list(d.extraPools).forEach((p) => { if (p && typeof p === 'object') applyViewCollapse(p.nodes); });
    if (collapsed.size) layoutDiagram(d);
    else routeDiagram(d);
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
      if (laneIdx < 0 || !laneViews[laneIdx]) return;
      const bg = laneIdx === hoverLaneIdx ? 'var(--lane-hover-bg)' : laneViews[laneIdx].alt ? 'var(--lane-alt-bg)' : 'var(--bg-panel)';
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

  function drawLine(layer, labels, geo, e, kind, from, to, aria, laneIndexAt, showConditional, labelBg) {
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
    if (labelBg) {
      pill.style.setProperty('--label-lane-bg', labelBg);
    } else {
      const laneIdx = laneIndexAt(geo.midX, geo.midY);
      const alt = laneIdx >= 0 && laneViews[laneIdx] ? laneViews[laneIdx].alt : false;
      pill.style.setProperty('--label-lane-bg', laneIdx < 0 ? 'var(--bg-viewport)' : alt ? 'var(--lane-alt-bg)' : 'var(--bg-panel)');
      edgeLabels.push({ pill, laneIdx });
    }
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
      wrap.appendChild(bpmnDataItemSvg(itemData));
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

  function renderScope(scopeData, scopeGeo, ctx, depth) {
    const { edgeLayer, nodeLayer, labelLayer, laneIndexAt, name } = ctx;
    const nodes = list(scopeData.nodes).filter((n) => scopeGeo.nodes[n.id]).sort((a, b) => {
      const p = scopeGeo.nodes[a.id], q = scopeGeo.nodes[b.id];
      return p.x - q.x || p.y - q.y;
    });
    nodes.forEach((n) => name.set(n.id, str(n.label) || KIND_NAMES[n.type] || 'Step'));
    const events = list(scopeData.events).filter((v) => scopeGeo.events[v.id]);
    events.forEach((v) => name.set(v.id, str(v.label) || `${EVENT_NAMES[v.event] || ''} event`.trim()));
    const addLabel = (id, nodeId, skipSearch) => {
      const r = scopeGeo.labels && scopeGeo.labels[id];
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
      const r = scopeGeo.nodes[n.id];
      const task = bpmnKind(n) === 'task';
      const isExpanded = task && !!n.expanded;
      const evCls = !task && !BPMN_GATEWAYS.has(n.type)
        ? ` bpmn-event is-${n.type}${n.interrupting === false ? ' is-non-interrupting' : ''}` : '';
      const taskCls = task ? ` bpmn-task type-${n.type}${isExpanded ? ' is-expanded' : ''}${n.eventSubprocess ? ' is-event-subprocess' : ''}` : '';
      const wrap = el('div', `bpmn-node${taskCls}${evCls}`, nodeLayer);
      wrap.dataset.nodeId = n.id;
      place(wrap, r);
      if (isExpanded && depth > 0) wrap.style.zIndex = String(10 + Math.min(depth, 4));
      wrap.setAttribute('role', 'img');
      const baseKind = n.eventSubprocess ? 'Event subprocess' : (KIND_NAMES[n.type] || 'Step');
      const kind = n.event && EVENT_NAMES[n.event] ? `${EVENT_NAMES[n.event]} ${baseKind.toLowerCase()}` : baseKind;
      const prefix = !task && n.type === 'start' && n.interrupting === false ? `Non-interrupting ${kind.toLowerCase()}` : kind;
      wrap.setAttribute('aria-label', n.label ? `${prefix}: ${n.label}` : prefix);
      if (isExpanded) {
        wrap.dataset.item = '';
        if (n.hasInner) {
          const head = el('div', 'bpmn-sub-head', wrap);
          const chev = ui.chevron({ expanded: true, label: `Collapse ${str(n.label) || 'subprocess'}` });
          chev.dataset.exportSkip = '';
          chev.addEventListener('pointerdown', (e) => e.stopPropagation());
          chev.addEventListener('click', (e) => { e.stopPropagation(); toggleSubprocess(n.id); });
          head.appendChild(chev);
          el('div', 'bpmn-sub-title', head, str(n.label));
        } else {
          el('div', 'bpmn-sub-title', wrap, str(n.label));
        }
        bpmnDrawTaskMarkers(wrap, n, toggleSubprocess);
        item(`node:${n.id}`, n.label, wrap);
      } else if (task) {
        wrap.dataset.item = '';
        if (events.some((v) => v.host === n.id && /left|right/.test(scopeGeo.events[v.id].side))) wrap.classList.add('has-side-event');
        const icon = view.icons && TASK_ICONS[n.type];
        if (icon) { el('span', 'bpmn-task-icon', wrap).appendChild(ui.iconEl(icon, { size: 'lg' })); }
        el('div', 'bpmn-node-title', wrap, str(n.label));
        bpmnDrawTaskMarkers(wrap, n, toggleSubprocess);
        item(`node:${n.id}`, n.label, wrap);
      } else if (BPMN_GATEWAYS.has(n.type)) wrap.appendChild(bpmnGatewaySvg(n.type, r.w));
      else wrap.appendChild(bpmnEventSvg(n.type, n.event, r.w, n.interrupting !== false));
      const own = new Set([n.id, ...events.filter((v) => v.host === n.id).map((v) => v.id)]);
      hoverable(wrap, own);
      if (!task) addLabel(n.id, n.id);

      events.filter((v) => v.host === n.id).forEach((v) => {
        const e = scopeGeo.events[v.id];
        const ev = el('div', 'bpmn-node bpmn-attached', nodeLayer);
        ev.dataset.eventId = v.id;
        place(ev, e);
        ev.setAttribute('role', 'img');
        const what = `${EVENT_NAMES[v.event] ? `${EVENT_NAMES[v.event]} event` : 'Event'}, ${v.interrupting === false ? 'not interrupting' : 'interrupting'}, on ${name.get(n.id)}`;
        ev.setAttribute('aria-label', v.label ? `${what}: ${v.label}` : what);
        ev.title = v.label ? `${what}: ${v.label}` : what;
        ev.appendChild(bpmnEventSvg('attached', v.event, e.w, v.interrupting));
        hoverable(ev, new Set([v.id]));
        addLabel(v.id, v.id);
      });

      if (isExpanded && n.inner && scopeGeo.inners && scopeGeo.inners[n.id]) {
        renderScope(n.inner, scopeGeo.inners[n.id], ctx, depth + 1);
      }
    });

    renderDataItems(scopeData, scopeGeo, nodeLayer, addLabel, name);
    const actIds = new Set(nodes.filter((n) => bpmnKind(n) === 'task').map((n) => n.id));
    const labelBg = depth > 0 ? 'var(--bg-page)' : null;
    list(scopeData.edges).forEach((e) => {
      const g = scopeGeo.edges && scopeGeo.edges[e.id];
      if (!g) return;
      drawLine(edgeLayer, labelLayer, g, e, 'flow', e.from, e.to,
        `Flow from ${name.get(e.from)} to ${name.get(e.to)}${g.label ? `: ${g.label}` : ''}`,
        laneIndexAt, !!e.conditional && actIds.has(e.from), labelBg);
    });
    list(scopeData.dataLinks).forEach((dl) => {
      const g = scopeGeo.dataLinks && scopeGeo.dataLinks[dl.id];
      if (g) drawDataLink(edgeLayer, g, dl, name);
    });
    list(scopeData.notes).forEach((note) => {
      const r = scopeGeo.notes && scopeGeo.notes[note.id];
      if (!r) return;
      const { card } = ui.noteCard({ id: note.id, text: r.text }, {});
      place(card, { x: r.x, y: r.y, w: r.w });   // as tall as its text; the engine reserves a little more
      labelLayer.appendChild(card);
      item(`note:${note.id}`, r.text, card);
      // from the card's middle (hidden under the card) to the target
      if (r.link) svg('line', { x1: r.x + r.w / 2, y1: r.y + card.offsetHeight / 2, x2: r.link[1][0], y2: r.link[1][1], class: 'note-leader show', 'data-note-id': note.id }, edgeLayer);
    });
  }

  function buildPoolEntries(d, geo) {
    const poolDatas = [d, ...list(d.extraPools).filter((p) => p && typeof p === 'object')];
    const hasGeoPools = Array.isArray(geo.pools) && geo.pools.length > 0;
    return poolDatas.map((pData, idx) => {
      const meta = hasGeoPools && geo.pools[idx] ? geo.pools[idx] : null;
      const lanes = list(pData.lanes).length ? pData.lanes : [{ id: 'lane', name: '' }];
      const laneGroups = list(pData.laneGroups);
      const box = (meta && meta.box) || (idx === 0 && geo.pool) || (() => {
        const rects = [...lanes.map((l) => geo.lanes[l.id]).filter(Boolean), ...laneGroups.map((g) => geo.laneGroups && geo.laneGroups[g.id]).filter(Boolean)];
        const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
        return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
      })();
      const header = (meta && meta.header && meta.header.w && meta.header.h) ? meta.header
        : (idx === 0 && geo.pool && geo.pool.header && geo.pool.header.w && geo.pool.header.h ? geo.pool.header : null);
      return { pData, pool: pData.pool || (idx === 0 ? d.pool : null), lanes, laneGroups, box, header, idx };
    });
  }

  function renderPoolSurface(entry, geo, laneColorOffset) {
    const { lanes, box, pool, idx } = entry;
    const surface = el('div', 'bpmn-surface', canvas);
    surface.dataset.poolId = (pool && pool.id) || `pool-${idx}`;
    place(surface, box);
    const inside = (r) => ({ x: r.x - box.x - 1, y: r.y - box.y - 1, w: r.w, h: r.h });
    const laneRows = [];
    lanes.forEach((lane, i) => {
      const r = geo.lanes[lane.id];
      if (!r) return;
      const isFirst = i === 0, isLast = i === lanes.length - 1, alt = !!(i % 2);
      const laneEl = el('div', `bpmn-lane${alt ? ' lane-alt' : ''}${isLast ? ' is-last' : ''}`, surface);
      laneEl.dataset.laneId = lane.id;
      place(laneEl, inside(r));
      const lv = { laneId: lane.id, laneEl, pinEl: null, alt, r };
      laneViews.push(lv);
      const slot = colorSlot(lane.color || SWATCHES[(laneColorOffset + i) % SWATCHES.length].slot), sw = paletteOf(slot);
      const hex = !sw && slot ? slot : '';
      const noLeft = r.x <= box.x + 1;
      const first = noLeft && isFirst, last = noLeft && isLast;
      laneRows.push({ r, name: lane.name, lane, sw: sw ? sw.slot : '', hex, alt, first: isFirst, last: isLast,
        noLeft, id: `lane:${lane.id}`, corners: [first, false, false, last], laneView: lv });
    });
    entry.laneRows = laneRows;
    return laneColorOffset + lanes.length;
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
    const poolEntries = buildPoolEntries(d, geo);
    const hasHeader = poolEntries.some((e) => e.header);
    canvas.className = `dir-lr${hasHeader ? ' has-pool-header' : ''}${view.colors ? '' : ' no-colors'}`;
    canvas.setAttribute('aria-label', `BPMN process diagram: ${str(chartData.title)}`);
    Object.assign(canvas.style, { width: `${geo.w}px`, height: `${geo.h}px` });

    let laneColorOffset = 0;
    poolEntries.forEach((entry) => { laneColorOffset = renderPoolSurface(entry, geo, laneColorOffset); });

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

    const name = new Map();
    list(d.participants).forEach((p) => name.set(p.id, str(p.name)));
    const laneIndexAt = (x, y) => laneViews.findIndex((lv) => lv.r && x >= lv.r.x && x <= lv.r.x + lv.r.w && y >= lv.r.y && y <= lv.r.y + lv.r.h);

    poolEntries.forEach((entry) => {
      const { pData, pool, box, header, laneGroups, laneRows } = entry;
      const groupHeads = laneGroups.filter((g) => geo.laneGroups && geo.laneGroups[g.id]);
      const headers = [];
      if (header || groupHeads.length) {
        const poolClip = el('div', 'bpmn-pool-clip', canvas);
        place(poolClip, { x: box.x + 1, y: box.y + 1, w: box.w - 2, h: box.h - 2 });
        if (header) headers.push(mountVerticalHeader(poolClip, box, header, pool && pool.name, { isPool: true, isLast: true, id: pool && pool.id }));
        groupHeads.forEach((g) => {
          const r = geo.laneGroups[g.id];
          headers.push(mountVerticalHeader(poolClip, box, r, r.name, { isGroup: true, isLast: r.y + r.h >= box.y + box.h - 0.5, id: g.id, laneIds: g.laneIds }));
        });
      }
      if (laneRows.length) namePlates(laneRows, box, headers);
      renderGroups(pData, geo, groupLayer);
      if (pool) name.set(pool.id, str(pool.name));
      renderScope(pData, geo, { edgeLayer, nodeLayer, labelLayer, laneIndexAt, name }, 0);
    });

    list(d.messages).forEach((m) => {
      const g = geo.messages[m.id];
      if (!g) return;
      drawLine(edgeLayer, labelLayer, g, m, 'message', m.from, m.to,
        `Message from ${name.get(m.from)} to ${name.get(m.to)}${g.label ? `: ${g.label}` : ''}`, laneIndexAt);
    });

    fitNodeLabels([...canvas.querySelectorAll('.bpmn-node-title')]);
    renderNotice();
    pin();
  }

  // --- DISPLAY OPTIONS: redraw, morph the boxes from where they were, then fit ---
  const SPECS = [
    { selector: '.bpmn-surface', key: (el) => el.dataset.poolId || 'surface', mode: 'size' },
    { selector: '.bpmn-node[data-node-id]', key: 'nodeId', mode: 'size' },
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
  function toggleSubprocess(id) {
    change(() => {
      if (collapsed.has(id)) collapsed.delete(id);
      else collapsed.add(id);
    });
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
      collapsed.clear();
      const d = { ...disk }, layout = d.layout || {};
      delete d.layout;
      [d, ...list(d.extraPools)].filter((p) => p && typeof p === 'object').forEach((pool) => {
        [...list(pool.lanes), ...list(pool.nodes)].forEach((o) => {
          const pos = Object.prototype.hasOwnProperty.call(layout, o.id) && layout[o.id];
          if (pos) ['x', 'y', 'height'].forEach((k) => { if (Number.isFinite(pos[k])) o[k] = pos[k]; });
        });
      });
      return d;
    },
    toDisk(data) {
      const d = JSON.parse(JSON.stringify(data)), layout = Object.create(null);
      delete d.geo;
      [d, ...list(d.extraPools)].filter((p) => p && typeof p === 'object').forEach((pool) => {
        [[pool.lanes, ['height']], [pool.nodes, ['x', 'y']]].forEach(([all, keys]) => list(all).forEach((o) => {
          keys.forEach((k) => { if (k in o) { (layout[o.id] || (layout[o.id] = {}))[k] = o[k]; delete o[k]; } });
        }));
      });
      if (Object.keys(layout).length) d.layout = layout;
      return d;
    },
    isBackground: (node) => canvas.contains(node) && !(node.closest && node.closest('.chevron, .bpmn-expand-btn')),   // read-only: a drag anywhere else pans
    clearSelection() {},
    cancelInteraction: () => false,
    deleteSelection() {},
    searchItems: () => items,
    onViewChange: pin,
    fitPad: (width) => (width < 700 ? 40 : 144),   // keeps the top closed pool clear of the header pills
  });
})();
