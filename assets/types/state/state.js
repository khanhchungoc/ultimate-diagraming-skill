(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const canvas = document.getElementById('st-canvas');
  const svg = document.getElementById('st-svg');
  const defsEl = svg ? svg.querySelector('defs') : null;
  const edgesG = document.getElementById('st-edges');
  const overlayG = document.getElementById('st-overlay');
  const htmlEl = document.getElementById('st-html');
  const labelsEl = document.getElementById('st-labels');
  const notesEl = document.getElementById('st-notes');
  const colorkeyEl = document.getElementById('st-colorkey');

  const wtBarEl = document.getElementById('st-wt-bar');
  const wtTrailEl = document.getElementById('st-wt-trail');
  const wtBackBtn = document.getElementById('st-wt-back');
  const wtNextBtn = document.getElementById('st-wt-next');
  const wtResetBtn = document.getElementById('st-wt-reset');
  const wtExitBtn = document.getElementById('st-wt-exit');
  const wtBtn = document.getElementById('btn-walkthrough');
  const hintEl = document.getElementById('st-hint');

  const dirGroupEl = document.getElementById('opt-dir-group');
  const showDetailsBtn = document.getElementById('opt-show-details');
  const showNotesBtn = document.getElementById('opt-show-notes');
  const addPopEl = document.getElementById('state-pop');

  const leadersG = document.createElementNS(SVG_NS, 'g');
  leadersG.id = 'st-note-leaders';
  if (svg && edgesG) svg.insertBefore(leadersG, edgesG);

  const rubberPath = document.createElementNS(SVG_NS, 'path');
  rubberPath.id = 'st-rubber';
  rubberPath.setAttribute('class', 'st-rubber');
  if (overlayG) overlayG.appendChild(rubberPath);

  (function initMarkers() {
    const base = document.getElementById('st-mk');
    if (base && defsEl) {
      const variants = [
        ['st-mk-in', 'var(--edge-in)'],
        ['st-mk-out', 'var(--edge-out)'],
        ['st-mk-sel', 'var(--primary)'],
        ['st-mk-vis', 'color-mix(in srgb, var(--primary) 65%, var(--connector))']
      ];
      for (const [id, color] of variants) {
        if (!document.getElementById(id)) {
          const clone = base.cloneNode(true);
          clone.id = id;
          clone.style.setProperty('--mk', color);
          defsEl.appendChild(clone);
        }
      }
    }
    if (svg) {
      svg.style.setProperty('--mk-e', 'url(#st-mk)');
      svg.style.setProperty('--mk-e-in', 'url(#st-mk-in)');
      svg.style.setProperty('--mk-e-out', 'url(#st-mk-out)');
      svg.style.setProperty('--mk-e-sel', 'url(#st-mk-sel)');
      svg.style.setProperty('--mk-e-vis', 'url(#st-mk-vis)');
    }
  })();

  const KIND_LABEL = {
    state: 'State',
    composite: 'Composite',
    start: 'Start',
    end: 'End',
    choice: 'Choice',
    fork: 'Fork',
    join: 'Join'
  };

  let uidSeq = 0;
  function nextUid(prefix) {
    uidSeq += 1;
    return `${prefix}_${Date.now()}_${uidSeq}`;
  }

  let sel = new Set();
  let selEdgeId = null;
  let hoveredNodeId = null;
  let hoveredEdgeId = null;
  let activeEdit = null;
  let dragState = null;
  let linkingNoteId = null;
  let hintTimer = null;

  const wt = {
    active: false,
    currentId: null,
    history: [],
    tempExpanded: new Map(),
    initialStartId: null
  };

  function states() {
    return (chartData && Array.isArray(chartData.states)) ? chartData.states : [];
  }

  function transitions() {
    return (chartData && Array.isArray(chartData.transitions)) ? chartData.transitions : [];
  }

  function notesList() {
    return (chartData && Array.isArray(chartData.notes)) ? chartData.notes : [];
  }

  function stateById(id) {
    return states().find(s => s.id === id) || null;
  }

  function transById(id) {
    return transitions().find(t => t.id === id) || null;
  }

  function ensureData(d) {
    if (!d || typeof d !== 'object') return;
    if (!Array.isArray(d.states)) d.states = [];
    if (!Array.isArray(d.transitions)) d.transitions = [];
    if (!Array.isArray(d.notes)) d.notes = [];
    if (d.direction !== 'LR' && d.direction !== 'TB') d.direction = 'LR';
    if (d.showDetails === undefined) d.showDetails = true;
    if (d.showNotes === undefined) d.showNotes = true;
  }

  function depthOf(s) {
    let depth = 0;
    let cur = s;
    const seen = new Set();
    while (cur && cur.parent && !seen.has(cur.parent)) {
      seen.add(cur.parent);
      cur = stateById(cur.parent);
      if (cur) depth += 1;
    }
    return depth;
  }

  function ancestorsOf(id) {
    const out = new Set();
    let cur = stateById(id);
    while (cur && cur.parent && !out.has(cur.parent)) {
      out.add(cur.parent);
      cur = stateById(cur.parent);
    }
    return out;
  }

  function descendantsOf(id) {
    const out = new Set();
    const queue = [id];
    while (queue.length > 0) {
      const pid = queue.shift();
      for (const s of states()) {
        if (s.parent === pid && !out.has(s.id)) {
          out.add(s.id);
          queue.push(s.id);
        }
      }
    }
    return out;
  }

  function visibleTargetFor(id) {
    let cur = stateById(id);
    if (!cur) return null;
    if (!cur._hidden) return cur;
    const seen = new Set([id]);
    while (cur && cur.parent && !seen.has(cur.parent)) {
      seen.add(cur.parent);
      cur = stateById(cur.parent);
      if (cur && !cur._hidden) return cur;
    }
    return null;
  }

  function isPresentation() {
    return document.body.classList.contains('presentation');
  }

  function isReadOnly() {
    return isPresentation() || wt.active;
  }

  function displayLabel(s) {
    if (!s) return '';
    if (s.name && String(s.name).trim()) return String(s.name).trim();
    return KIND_LABEL[s.kind] || s.kind || 'State';
  }

  function svgEl(tag, attrs, parent) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) el.setAttribute(k, String(v));
      }
    }
    if (parent) parent.appendChild(el);
    return el;
  }

  function clientToCanvas(cx, cy) {
    return {
      x: (cx - (typeof panX === 'number' ? panX : 0)) / (typeof scale === 'number' && scale ? scale : 1),
      y: (cy - (typeof panY === 'number' ? panY : 0)) / (typeof scale === 'number' && scale ? scale : 1)
    };
  }

  function showHint(text, autoMs = 0) {
    if (!hintEl) return;
    if (hintTimer) {
      clearTimeout(hintTimer);
      hintTimer = null;
    }
    if (!text) {
      hintEl.hidden = true;
      hintEl.textContent = '';
      return;
    }
    hintEl.textContent = text;
    hintEl.hidden = false;
    if (autoMs > 0) {
      hintTimer = setTimeout(() => {
        hintTimer = null;
        if (wt.active) return;
        if (typeof motion !== 'undefined' && motion.hideHint) {
          motion.hideHint(hintEl);
        } else {
          hintEl.hidden = true;
        }
      }, autoMs);
    }
  }

  /* --- Disk codec (matches scripts/disk_format.py state_to_disk / state_from_disk) --- */

  const STATE_KEYS = [
    'diagramType',
    'schemaVersion',
    'title',
    'direction',
    'showDetails',
    'showNotes',
    'colorKey',
    'states',
    'transitions',
    'notes',
    'layout'
  ];
  const STATE_SCHEMA_VERSION = 1;
  const STATE_DERIVED = {
    states: new Set(['w', 'h']),
    transitions: new Set(['curve', 'points', 'labelBox', 'selfLoop'])
  };
  const TS_ID_RE = /^(s|t|n)_\d{12,}(_\d+)?$/;

  function pyStrip(str, chars) {
    const set = new Set(chars);
    let a = 0;
    let b = str.length;
    while (a < b && set.has(str[a])) a++;
    while (b > a && set.has(str[b - 1])) b--;
    return str.slice(a, b);
  }

  function pyRstrip(str, chars) {
    const set = new Set(chars);
    let b = str.length;
    while (b > 0 && set.has(str[b - 1])) b--;
    return str.slice(0, b);
  }

  function slug(text, sep = '_') {
    let s = String(text || '').toLowerCase().replace(/đ/g, 'd');
    s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    s = s.replace(/[^a-z0-9]+/g, sep);
    s = pyStrip(s, sep);
    s = pyRstrip(s.slice(0, 30), sep);
    return s;
  }

  function stripRuntime(v) {
    if (Array.isArray(v)) return v.map(stripRuntime);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) {
        if (k.startsWith('_')) continue;
        out[k] = stripRuntime(val);
      }
      return out;
    }
    return v;
  }

  function renameStateIds(d) {
    const stList = Array.isArray(d.states) ? d.states : [];
    const trList = Array.isArray(d.transitions) ? d.transitions : [];
    const ntList = Array.isArray(d.notes) ? d.notes : [];

    const usedStates = new Set(stList.map(s => s.id).filter(id => id && !TS_ID_RE.test(id)));
    const stateMap = new Map();
    for (const s of stList) {
      const oldId = s.id || '';
      if (!TS_ID_RE.test(oldId)) {
        stateMap.set(oldId, oldId);
        continue;
      }
      const base = slug(s.name || s.kind || 'state', '_') || 'state';
      let cand = base;
      let n = 2;
      while (usedStates.has(cand)) {
        cand = `${base}_${n}`;
        n += 1;
      }
      usedStates.add(cand);
      stateMap.set(oldId, cand);
    }

    const usedTrans = new Set(trList.map(t => t.id).filter(id => id && !TS_ID_RE.test(id)));
    const transMap = new Map();
    let tn = 1;
    for (const t of trList) {
      const oldId = t.id || '';
      if (!TS_ID_RE.test(oldId)) {
        transMap.set(oldId, oldId);
        continue;
      }
      while (usedTrans.has(`t${tn}`)) tn += 1;
      const cand = `t${tn}`;
      usedTrans.add(cand);
      transMap.set(oldId, cand);
      tn += 1;
    }

    const usedNotes = new Set(ntList.map(n => n.id).filter(id => id && !TS_ID_RE.test(id)));
    const noteMap = new Map();
    let nn = 1;
    for (const n of ntList) {
      const oldId = n.id || '';
      if (!TS_ID_RE.test(oldId)) {
        noteMap.set(oldId, oldId);
        continue;
      }
      while (usedNotes.has(`n${nn}`)) nn += 1;
      const cand = `n${nn}`;
      usedNotes.add(cand);
      noteMap.set(oldId, cand);
      nn += 1;
    }

    for (const s of stList) {
      if (stateMap.has(s.id)) s.id = stateMap.get(s.id);
      if (s.parent && stateMap.has(s.parent)) s.parent = stateMap.get(s.parent);
    }
    for (const t of trList) {
      if (transMap.has(t.id)) t.id = transMap.get(t.id);
      if (stateMap.has(t.from)) t.from = stateMap.get(t.from);
      if (stateMap.has(t.to)) t.to = stateMap.get(t.to);
    }
    for (const n of ntList) {
      if (noteMap.has(n.id)) n.id = noteMap.get(n.id);
      if (Array.isArray(n.states)) {
        n.states = n.states.map(sid => stateMap.has(sid) ? stateMap.get(sid) : sid);
      }
    }
  }

  function toDisk(data) {
    const d = stripRuntime(data || {});
    delete d.canvas;
    delete d.layout;
    for (const [listKey, fields] of Object.entries(STATE_DERIVED)) {
      if (!Array.isArray(d[listKey])) continue;
      for (const item of d[listKey]) {
        if (!item || typeof item !== 'object') continue;
        for (const f of fields) delete item[f];
      }
    }
    d.diagramType = 'state';
    d.schemaVersion = STATE_SCHEMA_VERSION;
    if (d.direction !== 'LR' && d.direction !== 'TB') d.direction = 'LR';

    renameStateIds(d);

    const usedColors = new Set();
    for (const s of (Array.isArray(d.states) ? d.states : [])) {
      if (s && s.color) usedColors.add(s.color);
    }
    if (d.colorKey && typeof d.colorKey === 'object') {
      const pruned = {};
      for (const [k, v] of Object.entries(d.colorKey)) {
        if (usedColors.has(k)) pruned[k] = v;
      }
      if (Object.keys(pruned).length > 0) d.colorKey = pruned;
      else delete d.colorKey;
    }

    const layout = {};
    for (const s of (Array.isArray(d.states) ? d.states : [])) {
      if (!s || typeof s !== 'object') continue;
      const x = s.x;
      const y = s.y;
      delete s.x;
      delete s.y;
      if (typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y) && s.id) {
        layout[s.id] = { x, y };
      }
    }
    if (Object.keys(layout).length > 0) d.layout = layout;
    else delete d.layout;

    const ordered = {};
    for (const k of STATE_KEYS) {
      if (Object.prototype.hasOwnProperty.call(d, k)) ordered[k] = d[k];
    }
    for (const [k, v] of Object.entries(d)) {
      if (!Object.prototype.hasOwnProperty.call(ordered, k)) ordered[k] = v;
    }
    return ordered;
  }

  function fromDisk(data) {
    const d = stripRuntime(data || {});
    ensureData(d);
    const layout = (d.layout && typeof d.layout === 'object' && !Array.isArray(d.layout)) ? d.layout : null;
    delete d.layout;
    if (d.schemaVersion === STATE_SCHEMA_VERSION && layout) {
      for (const s of d.states) {
        const pos = s && s.id ? layout[s.id] : null;
        if (pos && typeof pos.x === 'number' && Number.isFinite(pos.x) && typeof pos.y === 'number' && Number.isFinite(pos.y)) {
          s.x = pos.x;
          s.y = pos.y;
        }
      }
    }
    if (typeof slotColors === 'function') {
      slotColors(d, 'states');
    }
    return d;
  }

  /* --- Toolbar display sync --- */

  function syncDisplayButtons() {
    if (!chartData) return;
    const dir = chartData.direction === 'TB' ? 'TB' : 'LR';
    if (dirGroupEl) {
      for (const btn of dirGroupEl.querySelectorAll('[data-dir]')) {
        btn.setAttribute('aria-checked', btn.dataset.dir === dir ? 'true' : 'false');
      }
    }
    if (showDetailsBtn) {
      showDetailsBtn.setAttribute('aria-pressed', chartData.showDetails !== false ? 'true' : 'false');
    }
    if (showNotesBtn) {
      const cnt = notesList().length;
      showNotesBtn.setAttribute('aria-pressed', chartData.showNotes !== false ? 'true' : 'false');
      const badge = showNotesBtn.querySelector('.btn-count');
      if (badge) {
        badge.textContent = String(cnt);
        badge.hidden = cnt === 0;
      }
    }
  }

  /* --- Geometry helpers --- */

  function bezierMid(c) {
    return {
      x: 0.125 * c.sx + 0.375 * c.c1x + 0.375 * c.c2x + 0.125 * c.ex,
      y: 0.125 * c.sy + 0.375 * c.c1y + 0.375 * c.c2y + 0.125 * c.ey
    };
  }

  function curvePathD(c) {
    return `M ${c.sx} ${c.sy} C ${c.c1x} ${c.c1y}, ${c.c2x} ${c.c2y}, ${c.ex} ${c.ey}`;
  }

  function portCenter(s, side) {
    if (!s) return { x: 0, y: 0 };
    if (side === 'top') return { x: s.x + s.w / 2, y: s.y };
    if (side === 'right') return { x: s.x + s.w, y: s.y + s.h / 2 };
    if (side === 'bottom') return { x: s.x + s.w / 2, y: s.y + s.h };
    return { x: s.x, y: s.y + s.h / 2 };
  }

  function connectLeaderPoints(a, b) {
    const acx = a.x + a.w / 2;
    const acy = a.y + a.h / 2;
    const bcx = b.x + b.w / 2;
    const bcy = b.y + b.h / 2;
    const dx = bcx - acx;
    const dy = bcy - acy;
    let p1;
    let p2;
    if (Math.abs(dx) * a.h >= Math.abs(dy) * a.w) {
      p1 = { x: dx >= 0 ? a.x + a.w : a.x, y: acy };
      p2 = { x: dx >= 0 ? b.x : b.x + b.w, y: bcy };
    } else {
      p1 = { x: acx, y: dy >= 0 ? a.y + a.h : a.y };
      p2 = { x: bcx, y: dy >= 0 ? b.y : b.y + b.h };
    }
    return { p1, p2 };
  }

  /* --- Walk-through mode helpers --- */

  function wtOptions() {
    if (!wt.active || !wt.currentId) return [];
    const curId = wt.currentId;
    const anc = ancestorsOf(curId);
    const ancDesc = new Map();
    for (const aid of anc) ancDesc.set(aid, descendantsOf(aid));

    const direct = [];
    const boundary = [];
    const seenIds = new Set();

    for (const t of transitions()) {
      if (t._hidden || !t.curve) continue;
      if (t.from === curId) {
        if (!seenIds.has(t.id)) {
          seenIds.add(t.id);
          direct.push({ trans: t, targetId: t.to, effTargetId: t._effTo || t.to });
        }
      } else if (anc.has(t.from)) {
        const desc = ancDesc.get(t.from);
        if (t.to !== curId && !(desc && desc.has(t.to)) && !seenIds.has(t.id)) {
          seenIds.add(t.id);
          boundary.push({ trans: t, targetId: t.to, effTargetId: t._effTo || t.to });
        }
      }
    }
    return [...direct, ...boundary];
  }

  function wtAutoNoteIds() {
    const out = new Set();
    if (!wt.active || !wt.currentId) return out;
    const scope = new Set([wt.currentId, ...ancestorsOf(wt.currentId)]);
    for (const n of notesList()) {
      const linked = Array.isArray(n.states) ? n.states : [];
      if (linked.some(id => scope.has(id))) out.add(n.id);
    }
    return out;
  }

  function panToState(id) {
    const s = stateById(id);
    if (!s || !viewport) return;
    const vw = viewport.clientWidth || 800;
    const vh = viewport.clientHeight || 600;
    const curScale = (typeof scale === 'number' && scale > 0) ? scale : 1;
    const cx = s.x + s.w / 2;
    const cy = s.y + s.h / 2;
    const sx = cx * curScale + (typeof panX === 'number' ? panX : 0);
    const sy = cy * curScale + (typeof panY === 'number' ? panY : 0);
    const padX = 110;
    const padTop = 90;
    const padBottom = 140;
    if (sx >= padX && sx <= vw - padX && sy >= padTop && sy <= vh - padBottom) return;
    const targetPanX = vw / 2 - cx * curScale;
    const targetPanY = (vh - 60) / 2 - cy * curScale;
    if (typeof animateViewport === 'function') {
      animateViewport(targetPanX, targetPanY, curScale, { duration: 280 });
    }
  }

  function wtStepCount() {
    let count = 0;
    for (let i = 0; i < wt.history.length; i++) {
      const cur = stateById(wt.history[i].id);
      const hasNext = i + 1 < wt.history.length;
      if (hasNext && cur && cur.kind === 'start') continue;
      if (hasNext && cur && cur.kind === 'composite') {
        const next = stateById(wt.history[i + 1].id);
        if (next && next.parent === cur.id) continue;
      }
      count += 1;
    }
    return count;
  }

  function renderWalkthroughTrail() {
    if (!wtTrailEl || !wtBackBtn) return;
    wtTrailEl.textContent = '';
    const stepEl = document.createElement('span');
    stepEl.className = 'st-wt-step t-caption';
    stepEl.textContent = `Step ${wtStepCount()}`;
    wtTrailEl.appendChild(stepEl);
    const nextOpts = wt.currentId ? wtOptions() : [];
    const tip = document.createElement('span');
    tip.className = 'st-wt-tip t-caption';
    tip.textContent = nextOpts.length > 1 ? `Pick a path: click a highlighted label or press 1-${Math.min(nextOpts.length, 9)}`
      : nextOpts.length === 1 ? 'One way forward' : 'End of this path';
    wtTrailEl.appendChild(tip);
    if (wtNextBtn) wtNextBtn.disabled = nextOpts.length !== 1;
    const minSteps = wt.initialStartId && wt.history.length >= 2 && wt.history[0].id === wt.initialStartId ? 2 : 1;
    wtBackBtn.disabled = wt.history.length <= minSteps;
  }

  function syncWalkthroughUI() {
    document.body.classList.toggle('st-walkthrough', wt.active);
    if (wtBtn) wtBtn.setAttribute('aria-pressed', wt.active ? 'true' : 'false');
    if (wtBarEl) wtBarEl.hidden = !wt.active;
    if (wt.active) renderWalkthroughTrail();
  }

  function restoreTempExpanded() {
    let changed = false;
    for (const [compId, origCollapsed] of wt.tempExpanded.entries()) {
      const comp = stateById(compId);
      if (comp && comp.collapsed !== origCollapsed) {
        comp.collapsed = origCollapsed;
        changed = true;
      }
    }
    wt.tempExpanded.clear();
    return changed;
  }

  function updateWalkthroughHint() {
    if (!wt.active) return;
    if (!wt.currentId) {
      showHint('Click a state to start');
    } else {
      showHint('');
    }
  }

  function stepTo(targetId, viaEdgeId = null, depth = 0) {
    if (!wt.active || depth > 12) return;
    const target = stateById(targetId);
    if (!target) return;

    let needLayout = false;
    for (const aid of ancestorsOf(targetId)) {
      const anc = stateById(aid);
      if (anc && anc.collapsed) {
        if (!wt.tempExpanded.has(anc.id)) wt.tempExpanded.set(anc.id, true);
        anc.collapsed = false;
        needLayout = true;
      }
    }

    if (target.kind === 'composite') {
      if (target.collapsed) {
        if (!wt.tempExpanded.has(target.id)) wt.tempExpanded.set(target.id, true);
        target.collapsed = false;
        needLayout = true;
      }
      wt.history.push({ id: target.id, viaEdgeId });
      const innerStart = states().find(c => c.parent === target.id && c.kind === 'start');
      if (innerStart) {
        const innerOuts = transitions().filter(t => t.from === innerStart.id);
        if (innerOuts.length === 1) {
          wt.history.push({ id: innerStart.id, viaEdgeId: null });
          if (needLayout && typeof layoutDiagram === 'function') layoutDiagram(chartData);
          stepTo(innerOuts[0].to, innerOuts[0].id, depth + 1);
          return;
        }
        wt.currentId = innerStart.id;
        wt.history.push({ id: innerStart.id, viaEdgeId: null });
      } else {
        wt.currentId = target.id;
      }
    } else {
      wt.history.push({ id: target.id, viaEdgeId });
      wt.currentId = target.id;
    }

    if (needLayout && typeof layoutDiagram === 'function') {
      layoutDiagram(chartData);
    }
    updateWalkthroughHint();
    render();
    panToState(wt.currentId);
  }

  function startWalkthroughRun() {
    wt.history = [];
    wt.currentId = null;
    wt.initialStartId = null;

    const topStart = states().find(s => !s.parent && s.kind === 'start');
    if (topStart) {
      const outs = transitions().filter(t => t.from === topStart.id);
      if (outs.length === 1) {
        wt.initialStartId = topStart.id;
        wt.history.push({ id: topStart.id, viaEdgeId: null });
        stepTo(outs[0].to, outs[0].id, 0);
        return;
      }
      wt.currentId = topStart.id;
      wt.history.push({ id: topStart.id, viaEdgeId: null });
      updateWalkthroughHint();
      render();
      panToState(wt.currentId);
      return;
    }
    updateWalkthroughHint();
    render();
  }

  function enterWalkthrough() {
    if (wt.active) return;
    cancelInteraction();
    clearSelection();
    wt.active = true;
    wt.tempExpanded.clear();
    startWalkthroughRun();
  }

  function exitWalkthrough() {
    if (!wt.active) return;
    const restored = restoreTempExpanded();
    wt.active = false;
    wt.currentId = null;
    wt.history = [];
    wt.initialStartId = null;
    showHint('');
    if (restored && typeof layoutDiagram === 'function') {
      layoutDiagram(chartData);
    }
    render();
  }

  function stepBack() {
    if (!wt.active) return;
    const minSteps = wt.initialStartId && wt.history.length >= 2 && wt.history[0].id === wt.initialStartId ? 2 : 1;
    if (wt.history.length <= minSteps) return;
    wt.history.pop();
    while (wt.history.length > minSteps) {
      const top = stateById(wt.history[wt.history.length - 1].id);
      if (top && (top.kind === 'start' || top.kind === 'composite')) {
        const prev = wt.history.length >= 2 ? stateById(wt.history[wt.history.length - 2].id) : null;
        if (top.kind === 'start' || (prev && prev.id !== top.id && wtOptionsForId(top.id).length === 0)) {
          wt.history.pop();
          continue;
        }
      }
      break;
    }
    wt.currentId = wt.history[wt.history.length - 1].id;
    updateWalkthroughHint();
    render();
    panToState(wt.currentId);
  }

  function wtOptionsForId(id) {
    return transitions().filter(t => t.from === id);
  }

  function resetWalkthrough() {
    if (!wt.active) return;
    const restored = restoreTempExpanded();
    if (restored && typeof layoutDiagram === 'function') {
      layoutDiagram(chartData);
    }
    startWalkthroughRun();
  }

  /* --- Highlights (normal + walk-through) --- */

  function applyHighlights() {
    const nodeEls = htmlEl ? htmlEl.querySelectorAll('.st-node[data-node-id]') : [];
    const edgeEls = edgesG ? edgesG.querySelectorAll('.st-edge[data-edge-id]') : [];
    const pillEls = labelsEl ? labelsEl.querySelectorAll('.st-edge-label[data-edge-id]') : [];

    if (wt.active) {
      const opts = wtOptions();
      const targetIds = new Set();
      const optionEdgeIds = new Set();
      for (const o of opts) {
        targetIds.add(o.targetId);
        if (o.effTargetId) targetIds.add(o.effTargetId);
        optionEdgeIds.add(o.trans.id);
      }
      const visitedNodeIds = new Set();
      const visitedEdgeIds = new Set();
      for (const entry of wt.history) {
        if (entry.id && entry.id !== wt.currentId) visitedNodeIds.add(entry.id);
        if (entry.viaEdgeId) visitedEdgeIds.add(entry.viaEdgeId);
      }
      const litNodes = new Set();
      if (wt.currentId) {
        litNodes.add(wt.currentId);
        for (const a of ancestorsOf(wt.currentId)) litNodes.add(a);
      }
      for (const tid of targetIds) {
        litNodes.add(tid);
        for (const a of ancestorsOf(tid)) litNodes.add(a);
      }
      for (const vid of visitedNodeIds) {
        litNodes.add(vid);
        for (const a of ancestorsOf(vid)) litNodes.add(a);
      }

      for (const el of nodeEls) {
        const id = el.dataset.nodeId;
        el.classList.remove('selected', 'hl-in', 'hl-out', 'is-hover');
        el.classList.toggle('st-wt-active', id === wt.currentId);
        el.classList.toggle('st-wt-target', id !== wt.currentId && targetIds.has(id));
        el.classList.toggle('st-wt-visited', id !== wt.currentId && visitedNodeIds.has(id));
        el.classList.toggle('is-dim', wt.currentId !== null && !litNodes.has(id));
      }
      for (const g of edgeEls) {
        const eid = g.dataset.edgeId;
        const isOpt = optionEdgeIds.has(eid);
        const isVis = visitedEdgeIds.has(eid);
        g.classList.remove('selected', 'is-hover');
        g.classList.toggle('st-wt-option', isOpt);
        g.classList.toggle('st-wt-visited', isVis);
        g.classList.toggle('is-dim', wt.currentId !== null && !isOpt && !isVis);
        const line = g.querySelector('.edge-line');
        if (line) line.classList.remove('hl-in', 'hl-out', 'selected');
      }
      for (const p of pillEls) {
        const eid = p.dataset.edgeId;
        const isOpt = optionEdgeIds.has(eid);
        const isVis = visitedEdgeIds.has(eid);
        p.classList.remove('selected', 'is-hover');
        p.classList.toggle('st-wt-option', isOpt);
        p.classList.toggle('st-wt-visited', isVis);
        p.classList.toggle('is-dim', wt.currentId !== null && !isOpt && !isVis);
      }
      return;
    }

    const focusNodes = sel.size > 0 ? new Set(sel) : (hoveredNodeId ? new Set([hoveredNodeId]) : new Set());
    const inEdges = new Set();
    const outEdges = new Set();
    const inNodes = new Set();
    const outNodes = new Set();
    const undimmedNodes = new Set(focusNodes);
    const undimmedEdges = new Set();

    if (focusNodes.size > 0) {
      for (const t of transitions()) {
        if (t._hidden) continue;
        const f = t._effFrom || t.from;
        const to = t._effTo || t.to;
        if (focusNodes.has(to) || focusNodes.has(t.to)) {
          inEdges.add(t.id);
          undimmedEdges.add(t.id);
          inNodes.add(f);
          undimmedNodes.add(f);
        }
        if (focusNodes.has(f) || focusNodes.has(t.from)) {
          outEdges.add(t.id);
          undimmedEdges.add(t.id);
          outNodes.add(to);
          undimmedNodes.add(to);
        }
      }
    } else if (selEdgeId || hoveredEdgeId) {
      const eid = selEdgeId || hoveredEdgeId;
      const t = transById(eid);
      if (t && !t._hidden) {
        undimmedEdges.add(eid);
        const f = t._effFrom || t.from;
        const to = t._effTo || t.to;
        if (f) undimmedNodes.add(f);
        if (to) undimmedNodes.add(to);
        if (f && to) {
          inNodes.add(f);
          outNodes.add(to);
        }
      }
    }

    for (const id of Array.from(undimmedNodes)) {
      for (const a of ancestorsOf(id)) undimmedNodes.add(a);
    }

    const hasFocus = undimmedNodes.size > 0 || undimmedEdges.size > 0;

    for (const el of nodeEls) {
      const id = el.dataset.nodeId;
      const isSel = sel.has(id);
      const isHov = id === hoveredNodeId;
      el.classList.remove('st-wt-active', 'st-wt-target', 'st-wt-visited');
      el.classList.toggle('selected', isSel);
      el.classList.toggle('is-hover', isHov);
      el.classList.toggle('hl-in', !isSel && inNodes.has(id));
      el.classList.toggle('hl-out', !isSel && outNodes.has(id));
      el.classList.toggle('is-dim', hasFocus && !undimmedNodes.has(id));
    }

    for (const g of edgeEls) {
      const eid = g.dataset.edgeId;
      const isSel = eid === selEdgeId;
      const isHov = eid === hoveredEdgeId;
      g.classList.remove('st-wt-option', 'st-wt-visited');
      g.classList.toggle('selected', isSel);
      g.classList.toggle('is-hover', isHov);
      g.classList.toggle('is-dim', hasFocus && !undimmedEdges.has(eid));
      const line = g.querySelector('.edge-line');
      if (line) {
        line.classList.toggle('selected', isSel);
        line.classList.toggle('hl-in', !isSel && !isHov && inEdges.has(eid));
        line.classList.toggle('hl-out', !isSel && !isHov && outEdges.has(eid));
      }
    }

    for (const p of pillEls) {
      const eid = p.dataset.edgeId;
      const isSel = eid === selEdgeId;
      const isHov = eid === hoveredEdgeId;
      p.classList.remove('st-wt-option', 'st-wt-visited');
      p.classList.toggle('selected', isSel);
      p.classList.toggle('is-hover', isHov);
      p.classList.toggle('is-dim', hasFocus && !undimmedEdges.has(eid));
    }
  }

  /* --- Inline editing --- */

  function finishEdit(commit) {
    if (!activeEdit) return;
    const { el, cleanup, apply, restore } = activeEdit;
    activeEdit = null;
    cleanup();
    el.contentEditable = 'false';
    el.classList.remove('is-editing');
    const pill = el.closest('.st-edge-label');
    if (pill) pill.classList.remove('is-editing');
    if (commit) {
      apply();
    } else {
      restore();
    }
  }

  function startInlineEdit(el, opts) {
    if (isReadOnly() || !el) return;
    if (activeEdit) finishEdit(true);

    const origText = opts.initialText;
    el.textContent = origText;
    el.setAttribute('data-edit-ph', opts.placeholder || 'Name');
    el.contentEditable = 'true';
    el.classList.add('is-editing');
    const pill = el.closest('.st-edge-label');
    if (pill) pill.classList.add('is-editing');

    let composing = false;
    const onCompStart = () => { composing = true; };
    const onCompEnd = () => { composing = false; };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finishEdit(false);
        return;
      }
      if (e.key === 'Enter' && !composing && !e.isComposing) {
        if (opts.multiline && !e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        e.stopPropagation();
        finishEdit(true);
      }
    };
    const onBlur = () => finishEdit(true);
    const onPointerDown = (e) => e.stopPropagation();

    el.addEventListener('compositionstart', onCompStart);
    el.addEventListener('compositionend', onCompEnd);
    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('blur', onBlur);
    el.addEventListener('pointerdown', onPointerDown);

    activeEdit = {
      el,
      cleanup: () => {
        el.removeEventListener('compositionstart', onCompStart);
        el.removeEventListener('compositionend', onCompEnd);
        el.removeEventListener('keydown', onKeyDown);
        el.removeEventListener('blur', onBlur);
        el.removeEventListener('pointerdown', onPointerDown);
      },
      apply: () => {
        const nextVal = el.innerText.replace(/\r\n/g, '\n');
        opts.onCommit(nextVal);
      },
      restore: () => {
        el.textContent = origText;
        if (opts.onCancel) opts.onCancel();
      }
    };

    el.focus();
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (_) {
      // selection fallback
    }
  }

  function editStateTitle(id) {
    const s = stateById(id);
    if (!s || isReadOnly()) return;
    if (s.kind !== 'state' && s.kind !== 'composite') return;
    const el = htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(id)}"] .st-node-title`);
    if (!el) return;
    startInlineEdit(el, {
      initialText: s.name || '',
      placeholder: s.kind === 'composite' ? 'Composite name' : 'State name',
      multiline: false,
      onCommit: (val) => {
        const trimmed = val.trim();
        if (!trimmed || trimmed === s.name) {
          render();
          return;
        }
        s.name = trimmed;
        if (typeof layoutDiagram === 'function') layoutDiagram(chartData);
        render();
        showSelectionBar();
        updateStatus(true);
      }
    });
  }

  function editStateDetails(id) {
    const s = stateById(id);
    if (!s || isReadOnly() || s.kind !== 'state') return;
    if (chartData.showDetails === false) {
      chartData.showDetails = true;
      syncDisplayButtons();
    }
    if (!Array.isArray(s.descriptions)) s.descriptions = [];
    let el = htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(id)}"] .st-node-details`);
    if (!el) {
      if (s.descriptions.length === 0) s.descriptions = ['entry / action'];
      if (typeof layoutDiagram === 'function') layoutDiagram(chartData);
      render();
      el = htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(id)}"] .st-node-details`);
      if (!el) return;
    }
    startInlineEdit(el, {
      initialText: s.descriptions.join('\n'),
      placeholder: 'entry / action',
      multiline: true,
      onCommit: (val) => {
        const lines = val.split('\n').map(l => l.trim()).filter(Boolean);
        s.descriptions = lines;
        if (typeof layoutDiagram === 'function') layoutDiagram(chartData);
        render();
        showSelectionBar();
        updateStatus(true);
      }
    });
  }

  function editEdgeLabel(eid) {
    const t = transById(eid);
    if (!t || isReadOnly()) return;
    sel.clear();
    selEdgeId = eid;
    render();
    const el = labelsEl.querySelector(`.st-edge-label[data-edge-id="${CSS.escape(eid)}"] .edge-label-text`);
    if (!el) return;
    startInlineEdit(el, {
      initialText: t.label || '',
      placeholder: 'event [guard] / action',
      multiline: false,
      onCommit: (val) => {
        t.label = val.trim();
        if (typeof routeDiagram === 'function') routeDiagram(chartData);
        render();
        showSelectionBar();
        updateStatus(true);
      },
      onCancel: () => render()
    });
  }

  /* --- Floating Action Bar --- */

  function showSelectionBar() {
    if (typeof ui === 'undefined' || !ui.clearBars) return;
    ui.clearBars();
    if (isReadOnly()) return;

    if (sel.size > 0) {
      const selectedStates = Array.from(sel).map(stateById).filter(Boolean);
      if (selectedStates.length === 0) return;
      const primary = selectedStates[0];
      const anchor = () => htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(primary.id)}"]`);
      if (!anchor()) return;

      const bar = ui.actionBar('actionbar st-ab', 'State actions');
      if (selectedStates.length === 1) {
        const tag = document.createElement('span');
        tag.className = 'st-ab-tag t-caption';
        tag.textContent = KIND_LABEL[primary.kind] || primary.kind;
        bar.appendChild(tag);

        if (primary.kind === 'state' || primary.kind === 'composite') {
          bar.appendChild(ui.abButton('ab-btn', 'rename', ui.icon('rename', { size: 15 }), 'Rename state'));
        }
        if (primary.kind === 'state') {
          bar.appendChild(ui.abButton('ab-btn', 'details', ui.icon('note-lines', { size: 15 }), 'Edit actions / details'));
        }
        if (primary.kind === 'composite') {
          bar.appendChild(ui.abButton(
            'ab-btn',
            'toggle-collapse',
            ui.icon(primary.collapsed ? 'chevron-down' : 'chevron-up', { size: 15 }),
            primary.collapsed ? 'Expand composite' : 'Collapse composite'
          ));
        }
        bar.appendChild(ui.abButton('ab-btn', 'add-note', ui.icon('note', { size: 15 }), 'Add note'));
        bar.appendChild(ui.abSep('ab-sep'));
      }

      if (typeof swatchPicker === 'function') {
        const curColor = selectedStates.every(s => s.color === primary.color) ? (primary.color || '') : '';
        const picker = swatchPicker(curColor, (slot) => {
          for (const s of selectedStates) {
            if (slot) s.color = slot;
            else delete s.color;
          }
          render();
          showSelectionBar();
          updateStatus(true);
        }, { triggerClass: 'ab-btn' });
        if (picker) {
          bar.appendChild(picker);
          bar.appendChild(ui.abSep('ab-sep'));
        }
      }

      const delBtn = ui.abButton('ab-btn danger', 'delete', ui.icon('trash', { size: 15 }), 'Delete selected');
      bar.appendChild(delBtn);

      bar.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'rename') editStateTitle(primary.id);
        else if (act === 'details') editStateDetails(primary.id);
        else if (act === 'toggle-collapse') toggleCollapse(primary.id);
        else if (act === 'add-note') addNoteForState(primary.id);
        else if (act === 'delete') deleteSelection(btn);
      });

      ui.pinBar(bar, anchor);
      return;
    }

    if (selEdgeId) {
      const t = transById(selEdgeId);
      if (!t || t._hidden) return;
      const anchor = () => labelsEl.querySelector(`.st-edge-label[data-edge-id="${CSS.escape(t.id)}"]`) || edgesG.querySelector(`.st-edge[data-edge-id="${CSS.escape(t.id)}"]`);
      if (!anchor()) return;

      const bar = ui.actionBar('actionbar st-ab', 'Transition actions');
      bar.appendChild(ui.abButton('ab-btn', 'edit-label', ui.icon('label', { size: 15 }), 'Edit transition label'));
      bar.appendChild(ui.abButton('ab-btn', 'reverse', ui.icon('arrow-right', { size: 15 }), 'Reverse direction'));
      bar.appendChild(ui.abSep('ab-sep'));
      bar.appendChild(ui.abButton('ab-btn danger', 'delete', ui.icon('trash', { size: 15 }), 'Delete transition'));

      bar.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-act]');
        if (!btn) return;
        const act = btn.dataset.act;
        if (act === 'edit-label') editEdgeLabel(t.id);
        else if (act === 'reverse') {
          const prevFrom = t.from;
          t.from = t.to;
          t.to = prevFrom;
          if (typeof routeDiagram === 'function') routeDiagram(chartData);
          render();
          showSelectionBar();
          updateStatus(true);
        } else if (act === 'delete') {
          deleteSelection(btn);
        }
      });

      ui.pinBar(bar, anchor);
    }
  }

  /* --- Composite Collapse / Expand with Morph --- */

  function toggleCollapse(compId) {
    const s = stateById(compId);
    if (!s || s.kind !== 'composite') return;
    const oldEl = htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(compId)}"]`);
    const fromRect = oldEl ? oldEl.getBoundingClientRect() : null;

    s.collapsed = !s.collapsed;
    if (typeof layoutDiagram === 'function') layoutDiagram(chartData);
    render();

    const newEl = htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(compId)}"]`);
    if (fromRect && newEl && typeof motion !== 'undefined' && motion.morphRect) {
      motion.morphRect(fromRect, newEl);
    }
    showSelectionBar();
    if (!wt.active) updateStatus(true);
  }

  /* --- Notes Management --- */

  function noteAnchorEl(n) {
    const linked = Array.isArray(n.states) ? n.states : [];
    for (const sid of linked) {
      const target = visibleTargetFor(sid);
      if (target) {
        const el = htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(target.id)}"]`);
        if (el) return el;
      }
    }
    return null;
  }

  function noteAnchorBox(n) {
    const linked = Array.isArray(n.states) ? n.states : [];
    for (const sid of linked) {
      const target = visibleTargetFor(sid);
      if (target && typeof target.x === 'number' && typeof target.y === 'number') {
        return { x: target.x, y: target.y, w: target.w || 80, h: target.h || 40 };
      }
    }
    return { x: 40, y: 40, w: 120, h: 48 };
  }

  const notesMgr = typeof createNotes === 'function'
    ? createNotes({
      data: () => chartData,
      cardOf: (id) => notesEl ? notesEl.querySelector(`.note[data-note-id="${CSS.escape(id)}"]`) : null,
      anchorEl: noteAnchorEl,
      canEdit: () => !isReadOnly(),
      openCard: (note) => {
        const card = notesEl ? notesEl.querySelector(`.note[data-note-id="${CSS.escape(note.id)}"]`) : null;
        if (card) card.classList.add('open');
        return card;
      },
      beforeEdit: () => clearSelection(),
      selectAll: true,
      beforeRemove: () => {
        linkingNoteId = null;
      },
      clearSelection: () => clearSelection(),
      render: () => render(),
      onChange: () => updateStatus(true),
      restoreSwitch: () => {
        if (chartData && chartData.showNotes === false) {
          chartData.showNotes = true;
          syncDisplayButtons();
        }
      }
    })
    : null;

  function addNoteForState(stateId) {
    if (isReadOnly()) return;
    ensureData(chartData);
    const id = nextUid('n');
    const targetId = stateId || (states()[0] ? states()[0].id : null);
    const note = targetId
      ? { id, side: 'right', text: 'Note', states: [targetId] }
      : { id, text: 'Note', states: [], pos: { x: 40, y: 40 } };
    if (notesMgr) notesMgr.begin(note, true);
    chartData.notes.push(note);
    chartData.showNotes = true;
    syncDisplayButtons();
    render();
    updateStatus(true);
    if (notesMgr) notesMgr.edit(id);
  }

  function addFreeNoteAt(pt) {
    if (isReadOnly()) return;
    ensureData(chartData);
    const id = nextUid('n');
    const note = {
      id,
      text: 'Note',
      states: [],
      pos: { x: Math.round(pt.x), y: Math.round(pt.y) }
    };
    if (notesMgr) notesMgr.begin(note, true);
    chartData.notes.push(note);
    chartData.showNotes = true;
    syncDisplayButtons();
    render();
    updateStatus(true);
    if (notesMgr) notesMgr.edit(id);
  }

  function renderNotes(canvasW, canvasH) {
    if (!notesEl || !leadersG) return;
    notesEl.textContent = '';
    leadersG.textContent = '';

    const wtAuto = wtAutoNoteIds();
    const obstacles = [];
    for (const s of states()) {
      if (!s._hidden && typeof s.x === 'number') {
        obstacles.push({ x: s.x, y: s.y, w: s.w, h: s.h });
      }
    }

    for (const n of notesList()) {
      const isWtNote = wtAuto.has(n.id);
      const visible = chartData.showNotes !== false || isWtNote;
      if (!visible) continue;

      const linkedIds = Array.isArray(n.states) ? n.states : [];
      const hasAnchor = linkedIds.some((sid) => {
        const target = visibleTargetFor(sid);
        return !!(target && typeof target.x === 'number' && typeof target.y === 'number');
      });
      const anchorBox = noteAnchorBox(n);
      const textStr = String(n.text || '');
      const lineCount = Math.max(1, textStr.split('\n').length);
      const estW = Math.min(220, Math.max(132, textStr.length * 6.5 + 32));
      const estH = Math.max(44, lineCount * 18 + 20);

      const hasPos = !!(n.pos && typeof n.pos.x === 'number' && Number.isFinite(n.pos.x) && typeof n.pos.y === 'number' && Number.isFinite(n.pos.y));
      const hadXY = typeof n.x === 'number' && Number.isFinite(n.x) && typeof n.y === 'number' && Number.isFinite(n.y);
      let box;
      if (hasPos) {
        box = { x: n.pos.x, y: n.pos.y, w: estW, h: estH };
      } else if (hadXY) {
        box = { x: n.x, y: n.y, w: estW, h: estH };
      } else if (typeof fitNoteBox === 'function') {
        box = fitNoteBox(anchorBox, { w: estW, h: estH }, obstacles, {
          side: n.side || 'right',
          bounds: { w: canvasW, h: canvasH }
        });
      } else {
        box = { x: anchorBox.x + anchorBox.w + 24, y: anchorBox.y, w: estW, h: estH };
      }
      obstacles.push(box);

      const { card, text } = ui.noteCard(n, {
        onDelete: () => {
          if (notesMgr) {
            notesMgr.remove(n.id);
          } else {
            chartData.notes = notesList().filter(x => x.id !== n.id);
            render();
            updateStatus(true);
          }
        },
        onLink: () => {
          linkingNoteId = linkingNoteId === n.id ? null : n.id;
          showHint(linkingNoteId ? 'Click a state to link or unlink this note.' : '');
        },
        linkTitle: 'Link note to state',
        onCommit: (textEl) => {
          if (notesMgr) {
            notesMgr.commit(n, textEl);
          } else {
            n.text = (textEl && textEl.innerText ? textEl.innerText : '').trim();
            render();
            updateStatus(true);
          }
        }
      });

      text.addEventListener('dblclick', (e) => {
        if (isReadOnly() || !notesMgr) return;
        e.stopPropagation();
        notesMgr.edit(n.id);
      });
      text.addEventListener('blur', () => {
        if (notesMgr && notesMgr.isEditing(n.id)) {
          notesMgr.commit(n, text);
        }
      });

      card.style.left = `${box.x}px`;
      card.style.top = `${box.y}px`;
      if (chartData.showNotes !== false) card.classList.add('show');
      if (isWtNote) card.classList.add('st-wt-note', 'open');

      let leader = null;
      if (hasAnchor) {
        const pts = connectLeaderPoints(anchorBox, box);
        leader = svgEl('line', {
          class: 'note-leader' + (chartData.showNotes !== false ? ' show' : '') + (isWtNote ? ' st-wt-note' : ''),
          'data-note-id': n.id,
          x1: pts.p1.x,
          y1: pts.p1.y,
          x2: pts.p2.x,
          y2: pts.p2.y
        }, leadersG);
      }

      const isFree = linkedIds.length === 0;
      card.addEventListener('pointerdown', (e) => {
        if (isReadOnly()) return;
        if (e.target.closest('button, textarea, [contenteditable="true"]')) return;
        e.stopPropagation();
        const startPt = clientToCanvas(e.clientX, e.clientY);
        dragState = {
          type: 'note',
          note: n,
          isFree,
          hadXY,
          origPos: hasPos ? { x: n.pos.x, y: n.pos.y } : null,
          card,
          leader,
          anchorBox,
          boxW: box.w,
          boxH: box.h,
          origX: box.x,
          origY: box.y,
          startX: startPt.x,
          startY: startPt.y,
          moved: false
        };
      });

      notesEl.appendChild(card);
    }
  }

  /* --- Render --- */

  function render() {
    if (!chartData || !canvas || !svg || !htmlEl || !labelsEl || !edgesG) return;
    ensureData(chartData);
    syncDisplayButtons();

    const needsLayout = !chartData.canvas || states().some(s => !s._hidden && (typeof s.x !== 'number' || typeof s.y !== 'number'));
    if (needsLayout && typeof layoutDiagram === 'function') {
      layoutDiagram(chartData);
    } else if (typeof routeDiagram === 'function') {
      routeDiagram(chartData);
    }

    const cw = Math.max(320, Math.ceil((chartData.canvas && chartData.canvas.width) || 640));
    const ch = Math.max(240, Math.ceil((chartData.canvas && chartData.canvas.height) || 420));
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
    svg.setAttribute('width', String(cw));
    svg.setAttribute('height', String(ch));
    svg.setAttribute('viewBox', `0 0 ${cw} ${ch}`);

    htmlEl.textContent = '';
    edgesG.textContent = '';
    labelsEl.textContent = '';

    const sortedStates = states()
      .map((s, idx) => ({ s, idx, depth: depthOf(s) }))
      .sort((a, b) => (a.depth - b.depth) || (a.idx - b.idx));

    for (const { s } of sortedStates) {
      if (s._hidden) continue;
      const el = document.createElement('div');
      el.dataset.nodeId = s.id;
      el.setAttribute('data-item', '');
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.style.left = `${s.x}px`;
      el.style.top = `${s.y}px`;
      el.style.width = `${s.w}px`;
      el.style.height = `${s.h}px`;

      if (s.color && typeof setSwatch === 'function') {
        setSwatch(el, s.color);
      }

      if (s.kind === 'composite') {
        el.className = 'st-node st-composite' + (s.collapsed ? ' is-collapsed' : '');
        const tag = document.createElement('div');
        tag.className = 'frame-tag';
        if (typeof ui !== 'undefined' && ui.chevron) {
          const chev = ui.chevron({
            expanded: !s.collapsed,
            label: `${s.collapsed ? 'Expand' : 'Collapse'} ${s.name || 'Composite'}`
          });
          chev.addEventListener('pointerdown', (e) => e.stopPropagation());
          chev.addEventListener('click', (e) => {
            e.stopPropagation();
            if (wt.active) return;
            toggleCollapse(s.id);
          });
          tag.appendChild(chev);
        }
        const titleEl = document.createElement('span');
        titleEl.className = 'st-node-title t-label';
        titleEl.textContent = s.name || 'Composite';
        tag.appendChild(titleEl);
        el.appendChild(tag);

        if (s.collapsed && s._collapsedSummary) {
          const sumEl = document.createElement('div');
          sumEl.className = 'frame-summary t-caption';
          sumEl.textContent = s._collapsedSummary;
          el.appendChild(sumEl);
        }
      } else if (s.kind === 'start') {
        el.className = 'st-node st-start';
        el.setAttribute('aria-label', s.name || 'Start');
      } else if (s.kind === 'end') {
        el.className = 'st-node st-end';
        el.setAttribute('aria-label', s.name || 'End');
        const core = document.createElement('span');
        core.className = 'st-end-core';
        el.appendChild(core);
      } else if (s.kind === 'choice') {
        el.className = 'st-node st-choice';
        el.setAttribute('aria-label', s.name || 'Choice');
        const chSvg = svgEl('svg', {
          class: 'st-choice-svg',
          width: s.w,
          height: s.h,
          viewBox: `0 0 ${s.w} ${s.h}`,
          'aria-hidden': 'true'
        }, el);
        const hw = s.w / 2;
        const hh = s.h / 2;
        const pad = 2;
        svgEl('polygon', {
          class: 'item-shape st-choice-poly',
          points: `${hw},${pad} ${s.w - pad},${hh} ${hw},${s.h - pad} ${pad},${hh}`
        }, chSvg);
      } else if (s.kind === 'fork' || s.kind === 'join') {
        el.className = 'st-node st-bar';
        el.setAttribute('aria-label', s.name || KIND_LABEL[s.kind]);
      } else {
        const details = chartData.showDetails !== false && Array.isArray(s.descriptions)
          ? s.descriptions.filter(Boolean)
          : [];
        el.className = 'st-node st-state' + (details.length > 0 ? ' has-details' : '');
        const titleEl = document.createElement('div');
        titleEl.className = 'st-node-title t-label';
        titleEl.textContent = s.name || 'State';
        el.appendChild(titleEl);
        if (details.length > 0) {
          const divEl = document.createElement('div');
          divEl.className = 'st-node-divider';
          el.appendChild(divEl);
          const detEl = document.createElement('div');
          detEl.className = 'st-node-details t-detail';
          detEl.textContent = details.join('\n');
          el.appendChild(detEl);
        }
      }

      if (!isReadOnly() && typeof ui !== 'undefined' && ui.port) {
        for (const side of ['top', 'right', 'bottom', 'left']) {
          const port = ui.port(side);
          port.addEventListener('pointerdown', (e) => {
            if (isReadOnly()) return;
            e.stopPropagation();
            e.preventDefault();
            const origin = portCenter(s, side);
            rubberPath.style.display = 'block';
            rubberPath.setAttribute('d', `M ${origin.x} ${origin.y} L ${origin.x} ${origin.y}`);
            dragState = {
              type: 'port',
              fromId: s.id,
              side,
              sx: origin.x,
              sy: origin.y,
              targetId: null
            };
          });
          el.appendChild(port);
        }
      }

      htmlEl.appendChild(el);
    }

    const wtOpts = wt.active ? wtOptions() : [];
    const wtOptIndex = new Map();
    wtOpts.forEach((o, i) => wtOptIndex.set(o.trans.id, i + 1));

    for (const t of transitions()) {
      if (t._hidden || !t.curve) continue;
      const d = curvePathD(t.curve);
      const g = svgEl('g', { class: 'st-edge', 'data-edge-id': t.id }, edgesG);
      svgEl('path', { class: 'edge-hit', d, fill: 'none' }, g);
      svgEl('path', { class: 'edge-line', d, fill: 'none' }, g);

      const rawLabel = t.label ? String(t.label).trim() : '';
      const labelText = (t._agg && t._aggCount > 1)
        ? (rawLabel ? `${rawLabel} (×${t._aggCount})` : `×${t._aggCount}`)
        : rawLabel;
      const optNum = wtOptIndex.get(t.id);
      const shouldShowPill = Boolean(labelText) || t.id === selEdgeId || Boolean(optNum);
      if (shouldShowPill) {
        const pill = document.createElement('div');
        pill.className = 'edge-label st-edge-label';
        pill.dataset.edgeId = t.id;
        let lx;
        let ly;
        if (t.labelBox) {
          lx = t.labelBox.x + t.labelBox.w / 2;
          ly = t.labelBox.y + t.labelBox.h / 2;
        } else {
          const mid = bezierMid(t.curve);
          lx = mid.x;
          ly = mid.y;
        }
        pill.style.left = `${lx}px`;
        pill.style.top = `${ly}px`;

        if (optNum) {
          const badge = document.createElement('span');
          badge.className = 'st-wt-badge t-caption';
          badge.textContent = String(optNum);
          pill.appendChild(badge);
        }
        const span = document.createElement('span');
        span.className = 'edge-label-text t-caption';
        span.textContent = labelText;
        pill.appendChild(span);

        labelsEl.appendChild(pill);
      }
    }

    if (colorkeyEl) {
      colorkeyEl.textContent = '';
      if (typeof ui !== 'undefined' && ui.colorKey) {
        const usedSet = new Set();
        for (const s of states()) {
          if (s && s.color) usedSet.add(s.color);
        }
        const keyNode = ui.colorKey(Array.from(usedSet), chartData.colorKey, { prompts: !isReadOnly() });
        if (keyNode) {
          colorkeyEl.className = 'st-key';
          for (const lbl of keyNode.querySelectorAll('.color-key-label')) {
            lbl.addEventListener('pointerdown', (e) => e.stopPropagation());
            lbl.addEventListener('click', (e) => {
              if (isReadOnly()) return;
              e.stopPropagation();
              const slot = lbl.dataset.color;
              const cur = (chartData.colorKey && chartData.colorKey[slot]) || '';
              startInlineEdit(lbl, {
                initialText: cur,
                placeholder: lbl.dataset.hint || 'Label',
                multiline: false,
                onCommit: (val) => {
                  const trimmed = val.trim();
                  if (!chartData.colorKey) chartData.colorKey = {};
                  if (trimmed) chartData.colorKey[slot] = trimmed;
                  else delete chartData.colorKey[slot];
                  if (Object.keys(chartData.colorKey).length === 0) delete chartData.colorKey;
                  render();
                  updateStatus(true);
                },
                onCancel: () => render()
              });
            });
          }
          colorkeyEl.appendChild(keyNode);
        }
      }
    }

    renderNotes(cw, ch);
    syncWalkthroughUI();
    applyHighlights();
  }

  /* --- Live Edge & Label Patch during Drag --- */

  function patchLiveGeometry() {
    if (typeof routeDiagram === 'function') routeDiagram(chartData);
    for (const t of transitions()) {
      if (t._hidden || !t.curve) continue;
      const g = edgesG.querySelector(`.st-edge[data-edge-id="${CSS.escape(t.id)}"]`);
      if (g) {
        const d = curvePathD(t.curve);
        for (const p of g.querySelectorAll('path')) p.setAttribute('d', d);
      }
      const pill = labelsEl.querySelector(`.st-edge-label[data-edge-id="${CSS.escape(t.id)}"]`);
      if (pill) {
        const lx = t.labelBox ? t.labelBox.x + t.labelBox.w / 2 : bezierMid(t.curve).x;
        const ly = t.labelBox ? t.labelBox.y + t.labelBox.h / 2 : bezierMid(t.curve).y;
        pill.style.left = `${lx}px`;
        pill.style.top = `${ly}px`;
      }
    }
    for (const n of notesList()) {
      const card = notesEl ? notesEl.querySelector(`.note[data-note-id="${CSS.escape(n.id)}"]`) : null;
      const leader = leadersG ? leadersG.querySelector(`.note-leader[data-note-id="${CSS.escape(n.id)}"]`) : null;
      if (!card || !leader) continue;
      const aBox = noteAnchorBox(n);
      const bBox = {
        x: parseFloat(card.style.left) || 0,
        y: parseFloat(card.style.top) || 0,
        w: card.offsetWidth || 140,
        h: card.offsetHeight || 48
      };
      const pts = connectLeaderPoints(aBox, bBox);
      leader.setAttribute('x1', String(pts.p1.x));
      leader.setAttribute('y1', String(pts.p1.y));
      leader.setAttribute('x2', String(pts.p2.x));
      leader.setAttribute('y2', String(pts.p2.y));
    }
  }

  /* --- Interaction Handlers --- */

  function handleNodeClick(id, e) {
    if (linkingNoteId) {
      const n = notesList().find(x => x.id === linkingNoteId);
      if (n) {
        if (!Array.isArray(n.states)) n.states = [];
        const idx = n.states.indexOf(id);
        if (idx >= 0) n.states.splice(idx, 1);
        else n.states.push(id);
        if (n.states.length > 0 && n.pos) {
          n.x = n.pos.x;
          n.y = n.pos.y;
          delete n.pos;
        } else if (n.states.length === 0 && !n.pos && typeof n.x === 'number' && typeof n.y === 'number') {
          n.pos = { x: n.x, y: n.y };
          delete n.x;
          delete n.y;
        }
        linkingNoteId = null;
        showHint('');
        render();
        updateStatus(true);
      }
      return;
    }

    if (wt.active) {
      if (!wt.currentId) {
        stepTo(id, null);
        return;
      }
      const opts = wtOptions();
      const match = opts.find(o => o.targetId === id || o.effTargetId === id);
      if (match) {
        stepTo(match.targetId, match.trans.id);
      }
      return;
    }

    if (isPresentation()) {
      if (sel.has(id)) {
        sel.clear();
      } else {
        sel.clear();
        sel.add(id);
        selEdgeId = null;
      }
      applyHighlights();
      return;
    }

    const multi = e && (e.shiftKey || e.metaKey || e.ctrlKey);
    selEdgeId = null;
    if (multi) {
      if (sel.has(id)) sel.delete(id);
      else sel.add(id);
    } else {
      sel.clear();
      sel.add(id);
    }
    applyHighlights();
    showSelectionBar();
  }

  function handleEdgeClick(eid) {
    if (wt.active) {
      const opts = wtOptions();
      const match = opts.find(o => o.trans.id === eid);
      if (match) stepTo(match.targetId, match.trans.id);
      return;
    }
    sel.clear();
    selEdgeId = eid;
    applyHighlights();
    if (!isReadOnly()) showSelectionBar();
  }

  if (htmlEl) {
    htmlEl.addEventListener('pointerdown', (e) => {
      if (activeEdit && activeEdit.el.contains(e.target)) return;
      const nodeEl = e.target.closest('.st-node[data-node-id]');
      if (!nodeEl) return;
      if (e.target.closest('.chevron, .port')) return;
      const id = nodeEl.dataset.nodeId;
      const s = stateById(id);
      if (!s) return;

      e.stopPropagation();
      if (isReadOnly() || linkingNoteId) {
        handleNodeClick(id, e);
        return;
      }

      if (!sel.has(id) && !(e.shiftKey || e.metaKey || e.ctrlKey)) {
        sel.clear();
        sel.add(id);
        selEdgeId = null;
        applyHighlights();
      } else if (e.shiftKey || e.metaKey || e.ctrlKey) {
        if (sel.has(id)) sel.delete(id);
        else sel.add(id);
        selEdgeId = null;
        applyHighlights();
      }

      const moveIds = new Set(sel.has(id) ? sel : [id]);
      for (const mid of Array.from(moveIds)) {
        const ms = stateById(mid);
        if (ms && ms.kind === 'composite' && !ms.collapsed) {
          for (const did of descendantsOf(mid)) moveIds.add(did);
        }
      }

      const startPt = clientToCanvas(e.clientX, e.clientY);
      const items = [];
      for (const mid of moveIds) {
        const ms = stateById(mid);
        const mel = htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(mid)}"]`);
        if (ms && typeof ms.x === 'number' && typeof ms.y === 'number') {
          items.push({ s: ms, el: mel, origX: ms.x, origY: ms.y });
        }
      }

      dragState = {
        type: 'move',
        clickedId: id,
        eventRef: e,
        startX: startPt.x,
        startY: startPt.y,
        items,
        moved: false
      };
    });

    htmlEl.addEventListener('dblclick', (e) => {
      if (isReadOnly()) return;
      const detEl = e.target.closest('.st-node-details');
      if (detEl) {
        const nodeEl = detEl.closest('.st-node[data-node-id]');
        if (nodeEl) {
          e.stopPropagation();
          editStateDetails(nodeEl.dataset.nodeId);
        }
        return;
      }
      const nodeEl = e.target.closest('.st-node[data-node-id]');
      if (nodeEl && !e.target.closest('.chevron, .port')) {
        e.stopPropagation();
        editStateTitle(nodeEl.dataset.nodeId);
      }
    });

    htmlEl.addEventListener('pointerover', (e) => {
      if (dragState) return;
      const nodeEl = e.target.closest('.st-node[data-node-id]');
      const nextId = nodeEl ? nodeEl.dataset.nodeId : null;
      if (nextId !== hoveredNodeId) {
        hoveredNodeId = nextId;
        if (hoveredNodeId) hoveredEdgeId = null;
        applyHighlights();
      }
    });

    htmlEl.addEventListener('pointerout', (e) => {
      if (dragState) return;
      const nextTarget = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.st-node[data-node-id]') : null;
      if (!nextTarget && hoveredNodeId !== null) {
        hoveredNodeId = null;
        applyHighlights();
      }
    });
  }

  if (edgesG) {
    edgesG.addEventListener('pointerdown', (e) => {
      const g = e.target.closest('.st-edge[data-edge-id]');
      if (!g) return;
      e.stopPropagation();
      handleEdgeClick(g.dataset.edgeId);
    });

    edgesG.addEventListener('dblclick', (e) => {
      if (isReadOnly()) return;
      const g = e.target.closest('.st-edge[data-edge-id]');
      if (!g) return;
      e.stopPropagation();
      editEdgeLabel(g.dataset.edgeId);
    });

    edgesG.addEventListener('pointerover', (e) => {
      if (dragState) return;
      const g = e.target.closest('.st-edge[data-edge-id]');
      const eid = g ? g.dataset.edgeId : null;
      if (eid !== hoveredEdgeId) {
        hoveredEdgeId = eid;
        if (hoveredEdgeId) hoveredNodeId = null;
        applyHighlights();
      }
    });

    edgesG.addEventListener('pointerout', (e) => {
      if (dragState) return;
      const next = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('.st-edge[data-edge-id]') : null;
      if (!next && hoveredEdgeId !== null) {
        hoveredEdgeId = null;
        applyHighlights();
      }
    });
  }

  if (labelsEl) {
    labelsEl.addEventListener('pointerdown', (e) => {
      if (activeEdit && activeEdit.el.contains(e.target)) return;
      const pill = e.target.closest('.st-edge-label[data-edge-id]');
      if (!pill) return;
      e.stopPropagation();
      handleEdgeClick(pill.dataset.edgeId);
    });

    labelsEl.addEventListener('dblclick', (e) => {
      if (isReadOnly()) return;
      const pill = e.target.closest('.st-edge-label[data-edge-id]');
      if (!pill) return;
      e.stopPropagation();
      editEdgeLabel(pill.dataset.edgeId);
    });
  }

  window.addEventListener('pointermove', (e) => {
    if (!dragState) return;
    const pt = clientToCanvas(e.clientX, e.clientY);

    if (dragState.type === 'move') {
      const dx = pt.x - dragState.startX;
      const dy = pt.y - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
      if (!dragState.moved) {
        dragState.moved = true;
        if (typeof ui !== 'undefined' && ui.clearBars) ui.clearBars();
        for (const item of dragState.items) {
          if (item.el) item.el.classList.add('is-dragging');
        }
      }
      for (const item of dragState.items) {
        item.s.x = Math.round(item.origX + dx);
        item.s.y = Math.round(item.origY + dy);
        if (item.el) {
          item.el.style.left = `${item.s.x}px`;
          item.el.style.top = `${item.s.y}px`;
        }
      }
      patchLiveGeometry();
      return;
    }

    if (dragState.type === 'port') {
      const { sx, sy } = dragState;
      const mx = (sx + pt.x) / 2;
      rubberPath.setAttribute('d', `M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${pt.y}, ${pt.x} ${pt.y}`);

      const hit = document.elementsFromPoint(e.clientX, e.clientY)
        .map(el => el.closest ? el.closest('.st-node[data-node-id]') : null)
        .find(el => el && el.dataset.nodeId !== dragState.fromId);
      const nextTarget = hit ? hit.dataset.nodeId : null;
      if (nextTarget !== dragState.targetId) {
        for (const el of htmlEl.querySelectorAll('.st-node.st-target')) {
          el.classList.remove('st-target');
        }
        dragState.targetId = nextTarget;
        if (nextTarget) {
          const tEl = htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(nextTarget)}"]`);
          if (tEl) tEl.classList.add('st-target');
        }
      }
      return;
    }

    if (dragState.type === 'note') {
      const dx = pt.x - dragState.startX;
      const dy = pt.y - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
      dragState.moved = true;
      const nx = Math.round(dragState.origX + dx);
      const ny = Math.round(dragState.origY + dy);
      if (dragState.isFree) {
        dragState.note.pos = { x: nx, y: ny };
      } else {
        dragState.note.x = nx;
        dragState.note.y = ny;
      }
      dragState.card.style.left = `${nx}px`;
      dragState.card.style.top = `${ny}px`;
      if (dragState.leader) {
        const pts = connectLeaderPoints(dragState.anchorBox, {
          x: nx,
          y: ny,
          w: dragState.boxW,
          h: dragState.boxH
        });
        dragState.leader.setAttribute('x1', String(pts.p1.x));
        dragState.leader.setAttribute('y1', String(pts.p1.y));
        dragState.leader.setAttribute('x2', String(pts.p2.x));
        dragState.leader.setAttribute('y2', String(pts.p2.y));
      }
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (!dragState) return;
    const ds = dragState;
    dragState = null;

    if (ds.type === 'move') {
      for (const item of ds.items) {
        if (item.el) item.el.classList.remove('is-dragging');
      }
      if (ds.moved) {
        render();
        showSelectionBar();
        updateStatus(true);
      } else {
        showSelectionBar();
      }
      return;
    }

    if (ds.type === 'port') {
      rubberPath.style.display = 'none';
      for (const el of htmlEl.querySelectorAll('.st-node.st-target')) {
        el.classList.remove('st-target');
      }
      const pt = clientToCanvas(e.clientX, e.clientY);
      const dist = Math.hypot(pt.x - ds.sx, pt.y - ds.sy);
      const targetId = ds.targetId || (dist > 28 ? null : null);
      if (targetId && targetId !== ds.fromId) {
        const tr = {
          id: nextUid('t'),
          from: ds.fromId,
          to: targetId,
          label: ''
        };
        chartData.transitions.push(tr);
        sel.clear();
        selEdgeId = tr.id;
        if (typeof routeDiagram === 'function') routeDiagram(chartData);
        render();
        editEdgeLabel(tr.id);
        updateStatus(true);
      }
      return;
    }

    if (ds.type === 'note' && ds.moved) {
      updateStatus(true);
    }
  });

  /* --- Toolbar Add Menu & Display Controls --- */

  function createStateObject(kind, x, y, parentId) {
    const id = nextUid('s');
    const st = { id, kind, x, y };
    if (parentId) st.parent = parentId;
    if (kind === 'state') {
      st.name = 'New State';
    } else if (kind === 'composite') {
      st.name = 'Composite State';
      st.collapsed = false;
    }
    return st;
  }

  function compositeAtPoint(x, y) {
    let bestId = '';
    let bestDepth = -1;
    for (const s of states()) {
      if (s.kind !== 'composite' || s.collapsed || s._hidden) continue;
      if (typeof s.x !== 'number' || typeof s.y !== 'number' || typeof s.w !== 'number' || typeof s.h !== 'number') continue;
      if (x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) {
        const d = depthOf(s);
        if (d > bestDepth) {
          bestDepth = d;
          bestId = s.id;
        }
      }
    }
    return bestId;
  }

  function ghostSize(kind) {
    if (kind === 'composite') {
      const charW = (typeof TOKENS !== 'undefined' && TOKENS.font && TOKENS.font.metrics && TOKENS.font.metrics.label) || 7.4;
      const compHeaderW = Math.ceil('Composite State'.length * charW) + 48 + 34;
      return { w: Math.max(168, compHeaderW), h: 80 };
    }
    if (kind === 'start') return { w: 22, h: 22 };
    if (kind === 'end') return { w: 26, h: 26 };
    if (kind === 'choice') return { w: 36, h: 36 };
    if (kind === 'fork' || kind === 'join') {
      const isTB = chartData && chartData.direction === 'TB';
      return isTB ? { w: 64, h: 10 } : { w: 10, h: 64 };
    }
    if (kind === 'note') return { w: 160, h: 56 };
    return { w: 112, h: 44 };
  }

  function addStateByKind(kind) {
    if (wt.active || isPresentation()) return;
    ensureData(chartData);
    if (kind === 'note') {
      const firstSel = sel.size > 0 ? Array.from(sel)[0] : null;
      addNoteForState(firstSel);
      return;
    }
    const vw = viewport ? viewport.clientWidth : 800;
    const vh = viewport ? viewport.clientHeight : 600;
    const center = clientToCanvas(vw / 2, vh / 2);
    const parentId = compositeAtPoint(center.x, center.y) || null;
    const st = createStateObject(kind, Math.round(center.x - 60), Math.round(center.y - 24), parentId);

    chartData.states.push(st);
    sel.clear();
    sel.add(st.id);
    selEdgeId = null;
    if (typeof layoutDiagram === 'function') layoutDiagram(chartData);
    render();
    showSelectionBar();
    updateStatus(true);
  }

  function dropStateAt(kind, pt, hostId) {
    if (isReadOnly()) return;
    ensureData(chartData);
    const { w, h } = ghostSize(kind);
    const x = Math.round(pt.x - w / 2);
    const y = Math.round(pt.y - h / 2);
    const st = createStateObject(kind, x, y, hostId || null);

    chartData.states.push(st);
    sel.clear();
    sel.add(st.id);
    selEdgeId = null;
    if (typeof routeDiagram === 'function') routeDiagram(chartData);
    render();
    showSelectionBar();
    updateStatus(true);
  }

  let paletteDrag = null; // { kind, btn, startX, startY, pointerId, ghost, w, h, curScale, canvasLeft, canvasTop, onCanvas, hostId, noteTargetId, dropEl }

  function closeDockPop(btn) {
    const wrap = btn && btn.closest('.dock-pop-wrap');
    if (!wrap) return;
    wrap.classList.remove('open');
    const trig = wrap.querySelector('.dock-pop-trigger');
    if (trig) trig.setAttribute('aria-expanded', 'false');
  }

  function canvasPointFromClient(cx, cy) {
    const curScale = (typeof scale === 'number' && scale > 0) ? scale : 1;
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      return { x: (cx - r.left) / curScale, y: (cy - r.top) / curScale };
    }
    return clientToCanvas(cx, cy);
  }

  function buildPaletteGhost(kind) {
    const { w, h } = ghostSize(kind);
    const el = document.createElement('div');
    if (kind === 'note') {
      el.className = 'note st-ghost';
      const textEl = document.createElement('div');
      textEl.className = 'note-text';
      textEl.textContent = 'Note';
      el.appendChild(textEl);
    } else if (kind === 'composite') {
      el.className = 'st-node st-composite st-ghost';
      const tag = document.createElement('div');
      tag.className = 'frame-tag';
      const titleEl = document.createElement('span');
      titleEl.className = 'st-node-title t-label';
      titleEl.textContent = 'Composite State';
      tag.appendChild(titleEl);
      el.appendChild(tag);
    } else if (kind === 'start') {
      el.className = 'st-node st-start st-ghost';
    } else if (kind === 'end') {
      el.className = 'st-node st-end st-ghost';
      const core = document.createElement('span');
      core.className = 'st-end-core';
      el.appendChild(core);
    } else if (kind === 'choice') {
      el.className = 'st-node st-choice st-ghost';
      const chSvg = svgEl('svg', {
        class: 'st-choice-svg',
        width: w,
        height: h,
        viewBox: `0 0 ${w} ${h}`,
        'aria-hidden': 'true'
      }, el);
      const hw = w / 2;
      const hh = h / 2;
      const pad = 2;
      svgEl('polygon', {
        class: 'item-shape st-choice-poly',
        points: `${hw},${pad} ${w - pad},${hh} ${hw},${h - pad} ${pad},${hh}`
      }, chSvg);
    } else if (kind === 'fork' || kind === 'join') {
      el.className = 'st-node st-bar st-ghost';
    } else {
      el.className = 'st-node st-state st-ghost';
      const titleEl = document.createElement('div');
      titleEl.className = 'st-node-title t-label';
      titleEl.textContent = 'New State';
      el.appendChild(titleEl);
    }
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    document.body.appendChild(el);
    return { el, w, h };
  }

  function setPaletteDropEl(pd, nextEl) {
    if (pd.dropEl && pd.dropEl !== nextEl) {
      pd.dropEl.classList.remove('st-drop-target');
    }
    if (nextEl && pd.dropEl !== nextEl) {
      nextEl.classList.add('st-drop-target');
    }
    pd.dropEl = nextEl || null;
  }

  function startPaletteDrag(e, kind, btn) {
    delete btn.dataset.dragged;
    if (e.button !== 0 || e.isPrimary === false || btn.disabled || isReadOnly() || paletteDrag) return;
    paletteDrag = {
      kind,
      btn,
      startX: e.clientX,
      startY: e.clientY,
      pointerId: e.pointerId,
      ghost: null,
      w: 0,
      h: 0,
      curScale: 1,
      canvasLeft: 0,
      canvasTop: 0,
      onCanvas: false,
      hostId: '',
      noteTargetId: '',
      dropEl: null
    };
    window.addEventListener('pointermove', onPaletteMove);
    window.addEventListener('pointerup', onPaletteUp);
    window.addEventListener('pointercancel', cancelPaletteDrag);
  }

  function onPaletteMove(e) {
    const pd = paletteDrag;
    if (!pd || e.pointerId !== pd.pointerId) return;
    if (!pd.ghost) {
      if (Math.hypot(e.clientX - pd.startX, e.clientY - pd.startY) <= 5) return;
      closeDockPop(pd.btn);
      document.body.classList.add('palette-dragging');
      const built = buildPaletteGhost(pd.kind);
      pd.ghost = built.el;
      pd.w = built.w;
      pd.h = built.h;
      pd.curScale = (typeof scale === 'number' && scale > 0) ? scale : 1;
      const cr = canvas ? canvas.getBoundingClientRect() : null;
      pd.canvasLeft = cr ? cr.left : (typeof panX === 'number' ? panX : 0);
      pd.canvasTop = cr ? cr.top : (typeof panY === 'number' ? panY : 0);
    }

    const under = document.elementFromPoint(e.clientX, e.clientY);
    const vpEl = typeof viewport !== 'undefined' && viewport ? viewport : document.getElementById('viewport');
    pd.onCanvas = !!under && (!vpEl || vpEl.contains(under)) && !(under.closest && under.closest('.dock-area'));
    pd.ghost.classList.toggle('off-target', !pd.onCanvas);

    const tx = e.clientX - (pd.w * pd.curScale) / 2;
    const ty = e.clientY - (pd.h * pd.curScale) / 2;
    pd.ghost.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${pd.curScale})`;

    if (!pd.onCanvas) {
      pd.hostId = '';
      pd.noteTargetId = '';
      setPaletteDropEl(pd, null);
      return;
    }

    if (pd.kind === 'note') {
      const hitEl = under && under.closest ? under.closest('.st-node[data-node-id]:not(.st-ghost)') : null;
      pd.hostId = '';
      pd.noteTargetId = hitEl ? hitEl.dataset.nodeId : '';
      setPaletteDropEl(pd, hitEl);
    } else {
      const cx = (e.clientX - pd.canvasLeft) / pd.curScale;
      const cy = (e.clientY - pd.canvasTop) / pd.curScale;
      const hostId = compositeAtPoint(cx, cy);
      const hostEl = hostId && htmlEl ? htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(hostId)}"]`) : null;
      pd.hostId = hostId;
      pd.noteTargetId = '';
      setPaletteDropEl(pd, hostEl);
    }
  }

  function endPaletteDrag() {
    window.removeEventListener('pointermove', onPaletteMove);
    window.removeEventListener('pointerup', onPaletteUp);
    window.removeEventListener('pointercancel', cancelPaletteDrag);
    const pd = paletteDrag;
    paletteDrag = null;
    if (pd) {
      if (pd.dropEl) pd.dropEl.classList.remove('st-drop-target');
      if (pd.ghost) pd.ghost.remove();
    }
    document.body.classList.remove('palette-dragging');
    return pd;
  }

  function onPaletteUp(e) {
    if (!paletteDrag || e.pointerId !== paletteDrag.pointerId) return;
    const pd = endPaletteDrag();
    const dragged = !!(pd && pd.ghost);
    if (dragged && pd.btn) {
      const btn = pd.btn;
      btn.dataset.dragged = '1';
      setTimeout(() => { delete btn.dataset.dragged; }, 150);
    }
    if (!dragged || !pd.onCanvas) return;
    const pt = canvasPointFromClient(e.clientX, e.clientY);
    if (pd.kind === 'note') {
      if (pd.noteTargetId) {
        addNoteForState(pd.noteTargetId);
      } else {
        addFreeNoteAt({
          x: Math.round(pt.x - pd.w / 2),
          y: Math.round(pt.y - pd.h / 2)
        });
      }
    } else {
      dropStateAt(pd.kind, pt, pd.hostId);
    }
  }

  function cancelPaletteDrag() {
    const pd = endPaletteDrag();
    if (pd && !pd.ghost && pd.btn) delete pd.btn.dataset.dragged;
    return !!(pd && pd.ghost);
  }

  if (addPopEl) {
    addPopEl.addEventListener('click', (e) => {
      const item = e.target.closest('[data-add-kind]');
      if (!item) return;
      if (item.dataset.dragged) {
        delete item.dataset.dragged;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.stopPropagation();
      const popWrap = addPopEl.closest('.tb-pop');
      if (popWrap) popWrap.classList.remove('open');
      addStateByKind(item.dataset.addKind);
    });
    addPopEl.addEventListener('pointerdown', (e) => {
      const item = e.target.closest('[data-add-kind]');
      if (!item) return;
      startPaletteDrag(e, item.dataset.addKind, item);
    });
  }

  if (dirGroupEl) {
    dirGroupEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-dir]');
      if (!btn || !chartData) return;
      const nextDir = btn.dataset.dir === 'TB' ? 'TB' : 'LR';
      if (chartData.direction === nextDir) return;
      chartData.direction = nextDir;
      syncDisplayButtons();
      if (typeof layoutDiagram === 'function') layoutDiagram(chartData);
      render();
      showSelectionBar();
      updateStatus(true);
    });
  }

  if (showDetailsBtn) {
    showDetailsBtn.addEventListener('click', () => {
      if (!chartData) return;
      chartData.showDetails = chartData.showDetails === false;
      syncDisplayButtons();
      if (typeof layoutDiagram === 'function') layoutDiagram(chartData);
      render();
      showSelectionBar();
      updateStatus(true);
    });
  }

  if (showNotesBtn) {
    showNotesBtn.addEventListener('click', () => {
      if (!chartData) return;
      chartData.showNotes = chartData.showNotes === false;
      syncDisplayButtons();
      render();
      updateStatus(true);
    });
  }

  if (wtBtn) {
    wtBtn.addEventListener('click', () => {
      if (wt.active) exitWalkthrough();
      else enterWalkthrough();
    });
  }
  if (wtBackBtn) wtBackBtn.addEventListener('click', stepBack);
  function stepNext() {
    const opts = wt.active ? wtOptions() : [];
    if (opts.length === 1) stepTo(opts[0].targetId, opts[0].trans.id);
  }
  if (wtNextBtn) wtNextBtn.addEventListener('click', stepNext);
  if (wtResetBtn) wtResetBtn.addEventListener('click', resetWalkthrough);
  if (wtExitBtn) wtExitBtn.addEventListener('click', exitWalkthrough);

  window.addEventListener('keydown', (e) => {
    if (!wt.active) return;
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable)) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      exitWalkthrough();
      return;
    }
    if (e.key === 'Backspace' || e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      stepBack();
      return;
    }
    if ((e.key === 'ArrowRight' || (e.key === 'Enter' && tag !== 'button')) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      stepNext();
      return;
    }
    if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      resetWalkthrough();
      return;
    }
    if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const idx = parseInt(e.key, 10) - 1;
      const opts = wtOptions();
      if (opts[idx]) {
        e.preventDefault();
        e.stopPropagation();
        stepTo(opts[idx].targetId, opts[idx].trans.id);
      }
    }
  }, true);

  /* --- Plugin Contract Methods --- */

  function isBackground(el) {
    return el === viewport || el === stage || el === canvas || el === svg || el === htmlEl || el === labelsEl;
  }

  function clearSelection() {
    sel.clear();
    selEdgeId = null;
    linkingNoteId = null;
    if (typeof ui !== 'undefined') {
      if (ui.clearBars) ui.clearBars();
      if (ui.closeConfirm) ui.closeConfirm();
    }
    applyHighlights();
  }

  function cancelInteraction() {
    let did = false;
    if (activeEdit) { finishEdit(false); did = true; }
    if (cancelPaletteDrag()) did = true;
    if (dragState) {
      if (dragState.type === 'move') {
        for (const item of dragState.items) {
          item.s.x = item.origX;
          item.s.y = item.origY;
          if (item.el) {
            item.el.classList.remove('is-dragging');
            item.el.style.left = `${item.origX}px`;
            item.el.style.top = `${item.origY}px`;
          }
        }
        patchLiveGeometry();
      } else if (dragState.type === 'port') {
        rubberPath.style.display = 'none';
        for (const el of htmlEl.querySelectorAll('.st-node.st-target')) {
          el.classList.remove('st-target');
        }
      } else if (dragState.type === 'note') {
        if (dragState.isFree) {
          if (dragState.origPos) dragState.note.pos = { x: dragState.origPos.x, y: dragState.origPos.y };
        } else if (dragState.hadXY) {
          dragState.note.x = dragState.origX;
          dragState.note.y = dragState.origY;
        } else {
          delete dragState.note.x;
          delete dragState.note.y;
        }
        render();
      }
      dragState = null;
      did = true;
    }
    if (linkingNoteId) {
      linkingNoteId = null;
      showHint('');
      did = true;
    }
    if (!did) clearSelection();
    return did;
  }

  function hasSelection() {
    return !wt.active && (sel.size > 0 || selEdgeId !== null);
  }

  function performDeleteSelection() {
    if (selEdgeId) {
      chartData.transitions = transitions().filter(t => t.id !== selEdgeId);
      selEdgeId = null;
      if (typeof routeDiagram === 'function') routeDiagram(chartData);
      render();
      updateStatus(true);
      if (typeof queueDeleteRefresh === 'function') queueDeleteRefresh();
      return;
    }
    if (sel.size > 0) {
      const toRemove = new Set(sel);
      for (const sid of Array.from(toRemove)) {
        for (const did of descendantsOf(sid)) toRemove.add(did);
      }
      chartData.states = states().filter(s => !toRemove.has(s.id));
      chartData.transitions = transitions().filter(t => !toRemove.has(t.from) && !toRemove.has(t.to));
      for (const n of notesList()) {
        if (Array.isArray(n.states)) {
          n.states = n.states.filter(sid => !toRemove.has(sid));
        }
      }
      sel.clear();
      if (typeof ui !== 'undefined' && ui.clearBars) ui.clearBars();
      if (typeof routeDiagram === 'function') routeDiagram(chartData);
      render();
      updateStatus(true);
      if (typeof queueDeleteRefresh === 'function') queueDeleteRefresh();
    }
  }

  function deleteSelection(anchorEl) {
    if (isReadOnly() || !hasSelection()) return;
    let descCount = 0;
    for (const sid of sel) {
      const s = stateById(sid);
      if (s && s.kind === 'composite') descCount += descendantsOf(sid).size;
    }
    if (descCount > 0 && anchorEl && typeof ui !== 'undefined' && ui.confirm) {
      ui.confirm(anchorEl, {
        title: `Delete composite and ${descCount} inner state${descCount === 1 ? '' : 's'}?`,
        confirmText: 'Delete'
      }, performDeleteSelection);
      return;
    }
    performDeleteSelection();
  }

  function selectInRect(rect) {
    if (wt.active || !htmlEl) return;
    sel.clear();
    selEdgeId = null;
    for (const el of htmlEl.querySelectorAll('.st-node[data-node-id]')) {
      const s = stateById(el.dataset.nodeId);
      if (!s) continue;
      if (s.kind === 'composite' && !s.collapsed) continue;
      const r = el.getBoundingClientRect();
      if (r.right >= rect.left && r.left <= rect.right && r.bottom >= rect.top && r.top <= rect.bottom) {
        sel.add(s.id);
      }
    }
    applyHighlights();
    showSelectionBar();
  }

  function selectAll() {
    if (wt.active) return;
    sel.clear();
    selEdgeId = null;
    for (const s of states()) {
      if (!s._hidden) sel.add(s.id);
    }
    applyHighlights();
    showSelectionBar();
  }

  function searchItems() {
    const items = [];
    for (const s of states()) {
      const el = htmlEl ? htmlEl.querySelector(`.st-node[data-node-id="${CSS.escape(s.id)}"]`) : null;
      items.push({
        id: s.id,
        label: displayLabel(s),
        type: KIND_LABEL[s.kind] || s.kind,
        el
      });
    }
    for (const t of transitions()) {
      if (!t.label) continue;
      const el = labelsEl ? labelsEl.querySelector(`.st-edge-label[data-edge-id="${CSS.escape(t.id)}"]`) : null;
      items.push({
        id: t.id,
        label: t.label,
        type: 'Transition',
        el
      });
    }
    return items;
  }

  function contentOverflow() {
    const cw = (chartData && chartData.canvas && chartData.canvas.width) || 0;
    const ch = (chartData && chartData.canvas && chartData.canvas.height) || 0;
    const pad = { left: 0, top: 0, right: 0, bottom: 0 };

    if (notesEl) {
      for (const card of notesEl.querySelectorAll('.note')) {
        const x = parseFloat(card.style.left) || 0;
        const y = parseFloat(card.style.top) || 0;
        const w = card.offsetWidth || 160;
        const h = card.offsetHeight || 56;
        if (x < 0) pad.left = Math.max(pad.left, -x);
        if (y < 0) pad.top = Math.max(pad.top, -y);
        if (x + w > cw) pad.right = Math.max(pad.right, x + w - cw);
        if (y + h > ch) pad.bottom = Math.max(pad.bottom, y + h - ch);
      }
    }
    if (colorkeyEl && colorkeyEl.children.length > 0) {
      pad.top = Math.max(pad.top, 40);
    }
    return pad;
  }

  function tidy() {
    if (!chartData || typeof layoutDiagram !== 'function') return;
    layoutDiagram(chartData);
    render();
    showSelectionBar();
  }

  registerDiagramPlugin({
    id: 'state',
    defaultTitle: 'State Diagram',
    toDisk,
    fromDisk,
    toMermaid: typeof toMermaid === 'function' ? toMermaid : undefined,
    fromMermaid: typeof fromMermaid === 'function' ? fromMermaid : undefined,
    contentEl: canvas,
    report: {
      node: '.st-node',
      label: '.edge-label',
      labelText: '.edge-label-text',
      nodeText: '.st-node-title'
    },
    render,
    tidy,
    tidyResult: () => {
      if (typeof layoutDiagram === 'function') layoutDiagram(chartData);
      return chartData;
    },
    placeImported: () => {
      if (typeof layoutDiagram === 'function') layoutDiagram(chartData);
    },
    isBackground,
    clearSelection,
    cancelInteraction,
    deleteSelection,
    hasSelection,
    selectInRect,
    selectAll,
    searchItems,
    contentOverflow
  });
})();
