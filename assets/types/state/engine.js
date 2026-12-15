// State diagram layout engine. Pure JS, no DOM, 100% deterministic.
// Defines global layoutDiagram(data) and routeDiagram(data).
// Reads typography widths exclusively from TOKENS.font.metrics.

const ST = {
  GRID: 2,
  MARGIN: 40,
  MIN_W: 112,
  MAX_W: 224,
  MIN_H: 44,
  PAD_X: 16,
  PAD_Y: 10,
  LINE_H: 17,
  DETAIL_LINE_H: 15,
  DETAIL_GAP: 8,
  START_SIZE: 22,
  END_SIZE: 26,
  CHOICE_SIZE: 36,
  BAR_THICK: 10,
  BAR_LEN: 64,
  COMP_HEADER_H: 32,
  COMP_PAD_X: 24,
  COMP_PAD_TOP: 14,
  COMP_PAD_BOTTOM: 20,
  COMP_EMPTY_W: 168,
  COMP_EMPTY_H: 80,
  COMP_COLLAPSED_MIN_W: 140,
  COMP_COLLAPSED_MIN_H: 54,
  COMP_COLLAPSED_PAD_X: 18,
  LAYER_GAP_LR: 66,
  LAYER_GAP_TB: 68,
  BAND_GAP_LR: 82,
  BAND_GAP_TB: 84,
  NODE_GAP: 36,
  DUMMY_GAP: 26,
  SEG: 16,
  PORT_GAP: 16,
  PORT_MARGIN: 10,
  CTRL_MIN: 38,
  CTRL_MAX: 150,
  CTRL_DIV: 2.6,
  BIDI_BOW: 34,
  SELF_LOOP_R: 46,
  SELF_LOOP_STEP: 24,
  LABEL_MAX_W: 144,
  LABEL_PAD_X: 8,
  LABEL_PAD_Y: 4,
  LABEL_LINE_H: 15,
  CLEAR: 12,
  SWEEPS: 6,
  RELAX_PASSES: 4
};

const ST_EXC_RE = /cancel|declin|reject|fail|error|timeout|abort|refund|revoke|expire/i;

const stRound = (v) => Math.round(v);
const stDec = (v) => Math.round(v * 10) / 10;
const stClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const stNum = (v) => typeof v === 'number' && Number.isFinite(v);

function stWrapText(text, charW, maxW) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return { lines: [], maxW: 0 };
  const maxChars = Math.max(4, Math.floor(maxW / charW));
  const words = raw.split(/\s+/);
  const lines = [];
  let cur = '';
  const pushPiece = (word) => {
    if (word.length <= maxChars) {
      if (!cur) cur = word;
      else if ((cur.length + 1 + word.length) * charW <= maxW) cur += ' ' + word;
      else { lines.push(cur); cur = word; }
      return;
    }
    if (cur) { lines.push(cur); cur = ''; }
    for (let i = 0; i < word.length; i += maxChars) {
      const part = word.slice(i, i + maxChars);
      if (part.length === maxChars && i + maxChars < word.length) lines.push(part);
      else cur = part;
    }
  };
  for (let i = 0; i < words.length; i++) pushPiece(words[i]);
  if (cur) lines.push(cur);
  let mw = 0;
  for (let i = 0; i < lines.length; i++) {
    mw = Math.max(mw, Math.ceil(lines[i].length * charW));
  }
  return { lines, maxW: mw };
}

function stMeasureLabel(text) {
  const M = TOKENS.font.metrics;
  const raw = String(text == null ? '' : text).trim();
  if (!raw) return null;
  const singleW = Math.ceil(raw.length * M.edgeLabel);
  const wrapRes = singleW > ST.LABEL_MAX_W
    ? stWrapText(raw, M.edgeWrap, ST.LABEL_MAX_W)
    : { lines: [raw], maxW: singleW };
  let maxLinePx = 0;
  for (let i = 0; i < wrapRes.lines.length; i++) {
    maxLinePx = Math.max(maxLinePx, Math.ceil(wrapRes.lines[i].length * M.edgeLabel));
  }
  const w = stRound(Math.min(ST.LABEL_MAX_W + 2 * ST.LABEL_PAD_X, maxLinePx + 2 * ST.LABEL_PAD_X));
  const h = stRound(wrapRes.lines.length * ST.LABEL_LINE_H + 2 * ST.LABEL_PAD_Y);
  return { w, h, lines: wrapRes.lines };
}

// Build tree model, resolve collapsed ancestry, and measure intrinsic node sizes.
function stBuildModel(data) {
  const M = TOKENS.font.metrics;
  const dir = data && data.direction === 'TB' ? 'TB' : 'LR';
  const showDetails = !data || data.showDetails !== false;
  const states = Array.isArray(data && data.states) ? data.states : [];
  const transitions = Array.isArray(data && data.transitions) ? data.transitions : [];

  const byId = new Map();
  const nodes = [];
  states.forEach((s, idx) => {
    if (!s || !s.id || byId.has(s.id)) return;
    const node = {
      ref: s,
      id: s.id,
      kind: s.kind || 'state',
      idx,
      parentId: null,
      children: [],
      vis: true,
      effCollapsed: false,
      visAncId: s.id,
      w: 0,
      h: 0,
      rx: 0,
      ry: 0,
      compHeaderW: 0
    };
    byId.set(s.id, node);
    nodes.push(node);
  });

  // Resolve valid acyclic parent links.
  nodes.forEach((n) => {
    const pid = n.ref.parent;
    if (!pid || pid === n.id || !byId.has(pid)) return;
    const seen = new Set([n.id]);
    let cur = byId.get(pid);
    let ok = true;
    while (cur) {
      if (seen.has(cur.id)) { ok = false; break; }
      seen.add(cur.id);
      const nextPid = cur.ref.parent;
      cur = nextPid && byId.has(nextPid) ? byId.get(nextPid) : null;
    }
    if (ok) n.parentId = pid;
  });

  const roots = [];
  nodes.forEach((n) => {
    if (n.parentId) byId.get(n.parentId).children.push(n);
    else roots.push(n);
  });

  // Propagate visibility and nearest visible ancestor.
  const markVis = (n, ancCollapsed, topCollapsedId) => {
    n.vis = !ancCollapsed;
    n.visAncId = ancCollapsed ? topCollapsedId : n.id;
    const isCollapsedComp = n.kind === 'composite' && n.ref.collapsed === true;
    n.effCollapsed = ancCollapsed || isCollapsedComp;
    const nextCollapsed = ancCollapsed || isCollapsedComp;
    const nextTop = ancCollapsed ? topCollapsedId : (isCollapsedComp ? n.id : null);
    n.children.forEach((ch) => markVis(ch, nextCollapsed, nextTop));
  };
  roots.forEach((r) => markVis(r, false, null));

  // Count descendants for collapsed composite summaries.
  const countDescendants = (n) => {
    let total = 0;
    let regular = 0;
    const walk = (cur) => {
      cur.children.forEach((ch) => {
        total++;
        if (ch.kind !== 'start' && ch.kind !== 'end') regular++;
        walk(ch);
      });
    };
    walk(n);
    return regular > 0 ? regular : total;
  };

  // Measure and stamp metadata on every state.
  nodes.forEach((n) => {
    const s = n.ref;
    delete s._hidden;
    delete s._lines;
    delete s._detailLines;
    delete s._headerH;
    delete s._children;
    delete s._collapsedSummary;

    if (n.kind === 'composite') {
      s._headerH = ST.COMP_HEADER_H;
      s._children = n.children.map((ch) => ch.id);
      const label = String(s.name != null && s.name !== '' ? s.name : s.id);
      n.compHeaderW = Math.ceil(label.length * M.label) + 2 * ST.COMP_PAD_X + 34;
      n.compTagW = Math.ceil(label.length * M.label) + 42;
    }

    if (!n.vis) {
      s._hidden = true;
      n.w = 0;
      n.h = 0;
      return;
    }

    if (n.kind === 'start') {
      n.w = ST.START_SIZE;
      n.h = ST.START_SIZE;
    } else if (n.kind === 'end') {
      n.w = ST.END_SIZE;
      n.h = ST.END_SIZE;
    } else if (n.kind === 'choice') {
      n.w = ST.CHOICE_SIZE;
      n.h = ST.CHOICE_SIZE;
    } else if (n.kind === 'fork' || n.kind === 'join') {
      n.w = dir === 'TB' ? ST.BAR_LEN : ST.BAR_THICK;
      n.h = dir === 'TB' ? ST.BAR_THICK : ST.BAR_LEN;
    } else if (n.kind === 'composite') {
      if (s.collapsed === true) {
        const cnt = countDescendants(n);
        const summary = cnt + ' state' + (cnt === 1 ? '' : 's');
        s._collapsedSummary = summary;
        const name = String(s.name != null && s.name !== '' ? s.name : s.id);
        const rawW = Math.max(
          Math.ceil(name.length * M.label),
          Math.ceil(summary.length * M.detail)
        ) + 2 * ST.COMP_COLLAPSED_PAD_X + 24;
        const w = stRound(stClamp(rawW, ST.COMP_COLLAPSED_MIN_W, ST.MAX_W + 24));
        const wrapped = stWrapText(name, M.label, w - 2 * ST.COMP_COLLAPSED_PAD_X - 20);
        s._lines = wrapped.lines.length ? wrapped.lines : [name];
        const h = stRound(Math.max(
          ST.COMP_COLLAPSED_MIN_H,
          ST.COMP_HEADER_H + ST.DETAIL_LINE_H + 12 + Math.max(0, s._lines.length - 1) * ST.LINE_H
        ));
        n.w = w;
        n.h = h;
      } else {
        n.w = ST.COMP_EMPTY_W;
        n.h = ST.COMP_EMPTY_H;
      }
    } else {
      // Standard state card
      const name = String(s.name != null && s.name !== '' ? s.name : s.id);
      const rawNameW = Math.ceil(name.length * M.label) + 2 * ST.PAD_X;
      const details = showDetails && Array.isArray(s.descriptions)
        ? s.descriptions.map((d) => String(d == null ? '' : d).trim()).filter(Boolean)
        : [];
      let rawDetailW = 0;
      for (let i = 0; i < details.length; i++) {
        rawDetailW = Math.max(rawDetailW, Math.ceil(details[i].length * M.detail) + 2 * ST.PAD_X);
      }
      const w = stRound(stClamp(Math.max(ST.MIN_W, rawNameW, rawDetailW), ST.MIN_W, ST.MAX_W));
      const avail = Math.max(24, w - 2 * ST.PAD_X);
      const nameWrap = stWrapText(name, M.label, avail);
      s._lines = nameWrap.lines.length ? nameWrap.lines : [name];
      const detailLines = [];
      for (let i = 0; i < details.length; i++) {
        const dw = stWrapText(details[i], M.detail, avail);
        for (let k = 0; k < dw.lines.length; k++) detailLines.push(dw.lines[k]);
      }
      if (detailLines.length) s._detailLines = detailLines;
      const h = stRound(Math.max(
        ST.MIN_H,
        ST.PAD_Y * 2 + s._lines.length * ST.LINE_H + (detailLines.length ? ST.DETAIL_GAP + detailLines.length * ST.DETAIL_LINE_H : 0)
      ));
      n.w = w;
      n.h = h;
    }
  });

  // Resolve transitions onto effective visible endpoints.
  const visTrans = [];
  transitions.forEach((t, ti) => {
    if (!t) return;
    delete t._hidden;
    delete t._effFrom;
    delete t._effTo;
    delete t._agg;
    delete t._aggCount;
    delete t.selfLoop;
    delete t.curve;
    delete t.points;
    delete t.labelBox;

    const fn = byId.get(t.from);
    const tn = byId.get(t.to);
    if (!fn || !tn) {
      t._hidden = true;
      return;
    }
    const effFrom = fn.visAncId;
    const effTo = tn.visAncId;
    t._effFrom = effFrom;
    t._effTo = effTo;

    if (effFrom === effTo) {
      if (fn.vis && tn.vis && t.from === t.to) {
        t.selfLoop = true;
      } else {
        t._hidden = true;
      }
    }
    if (!t._hidden) {
      const lm = stMeasureLabel(t.label);
      visTrans.push({
        ref: t,
        ti,
        fromId: effFrom,
        toId: effTo,
        a: byId.get(effFrom),
        b: byId.get(effTo),
        self: !!t.selfLoop,
        lm
      });
    }
  });

  // Mark aggregated transitions sharing an effective collapsed pair.
  const aggGroups = new Map();
  visTrans.forEach((vt) => {
    if (vt.self) return;
    const key = vt.fromId + '\u0001' + vt.toId;
    if (!aggGroups.has(key)) aggGroups.set(key, []);
    aggGroups.get(key).push(vt);
  });
  aggGroups.forEach((list) => {
    const anyAgg = list.some((vt) => vt.ref._effFrom !== vt.ref.from || vt.ref._effTo !== vt.ref.to);
    if (!anyAgg) return;
    list.forEach((vt) => {
      vt.ref._agg = true;
      vt.ref._aggCount = list.length;
    });
  });

  return { data, dir, nodes, roots, byId, transitions, visTrans };
}

// Compute container-local positions for children of `containerNode` (null for top-level root).
function stLayoutContainer(m, containerNode) {
  const dir = m.dir;
  const isTB = dir === 'TB';
  const items = containerNode ? containerNode.children.filter((c) => c.vis) : m.roots.filter((c) => c.vis);

  // Recursively lay out expanded composite children first (bottom-up).
  items.forEach((n) => {
    if (n.kind === 'composite' && n.ref.collapsed !== true) {
      stLayoutContainer(m, n);
    }
  });

  if (!items.length) {
    if (containerNode) {
      containerNode.w = Math.max(ST.COMP_EMPTY_W, containerNode.compHeaderW);
      containerNode.h = ST.COMP_EMPTY_H;
      containerNode.contentOffX = 0;
    }
    return;
  }

  const itemSet = new Set(items.map((n) => n.id));
  const itemIdx = new Map(items.map((n, i) => [n.id, i]));
  // Map any node id inside this container to the direct child of this container that owns it.
  const ownerChild = (id) => {
    let cur = m.byId.get(id);
    while (cur && cur.parentId && !itemSet.has(cur.id)) {
      cur = m.byId.get(cur.parentId);
    }
    return cur && itemSet.has(cur.id) ? cur : null;
  };

  // Build local directed graph and track cross-boundary entry/exit biases + self-loops.
  const n = items.length;
  const out = Array.from({ length: n }, () => []);
  const inEdges = Array.from({ length: n }, () => []);
  const extIn = new Int32Array(n);
  const extOut = new Int32Array(n);
  const selfLoopsOn = new Int32Array(n);
  const edgeList = [];

  m.visTrans.forEach((vt) => {
    const oa = ownerChild(vt.fromId);
    const ob = ownerChild(vt.toId);
    if (vt.self && oa) {
      selfLoopsOn[itemIdx.get(oa.id)]++;
      return;
    }
    if (oa && ob && oa !== ob) {
      const u = itemIdx.get(oa.id);
      const v = itemIdx.get(ob.id);
      if (!out[u].includes(v)) out[u].push(v);
      if (!inEdges[v].includes(u)) inEdges[v].push(u);
      edgeList.push({ u, v, lm: vt.lm, vt });
    } else if (!oa && ob) {
      extIn[itemIdx.get(ob.id)]++;
    } else if (oa && !ob) {
      extOut[itemIdx.get(oa.id)]++;
    }
  });

  const isStart = (i) => items[i].kind === 'start';
  const isEnd = (i) => items[i].kind === 'end';
  const labelOf = (i) => {
    const s = items[i].ref;
    return String(s.name != null && s.name !== '' ? s.name : s.id || '');
  };
  const isException = (i) => !isStart(i) && !isEnd(i) && ST_EXC_RE.test(labelOf(i));

  // 1. Identify Main Happy-Path Spine (longest simple forward path preferring non-exception states).
  const starts = [];
  for (let i = 0; i < n; i++) if (isStart(i)) starts.push(i);
  const zeroInExt = [];
  const zeroIn = [];
  const extSources = [];
  for (let i = 0; i < n; i++) {
    if (isEnd(i)) continue;
    if (inEdges[i].length === 0) {
      if (extIn[i] > 0) zeroInExt.push(i);
      else zeroIn.push(i);
    } else if (extIn[i] > 0) {
      extSources.push(i);
    }
  }
  const sources = starts.length ? starts
    : zeroInExt.length ? zeroInExt
    : zeroIn.length ? zeroIn
    : extSources.length ? extSources
    : [0];

  const ends = [];
  for (let i = 0; i < n; i++) if (isEnd(i)) ends.push(i);
  const nonExcExtLeaves = [];
  const nonExcLeaves = [];
  const anyLeaves = [];
  const extExits = [];
  for (let i = 0; i < n; i++) {
    if (out[i].length === 0) {
      anyLeaves.push(i);
      if (!isException(i)) {
        if (extOut[i] > 0) nonExcExtLeaves.push(i);
        else nonExcLeaves.push(i);
      }
    } else if (extOut[i] > 0 && !isException(i)) {
      extExits.push(i);
    }
  }
  const hasEnds = ends.length > 0;
  const targetArr = hasEnds ? ends
    : nonExcExtLeaves.length ? nonExcExtLeaves
    : nonExcLeaves.length ? nonExcLeaves
    : anyLeaves.length ? anyLeaves
    : extExits;
  const targetSet = new Set(targetArr);

  const descWeight = new Int32Array(n);
  const countNodeWeight = (node) => {
    let w = node.kind === 'composite' ? 2 : 1;
    node.children.forEach((ch) => { if (ch.vis) w += countNodeWeight(ch); });
    return w;
  };
  for (let i = 0; i < n; i++) descWeight[i] = countNodeWeight(items[i]);

  const cmpScore = (a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  };

  let best = null;
  const visDfs = new Uint8Array(n);
  const curPath = [];
  let excCount = 0;
  let compWeight = 0;
  let dfsSteps = 0;
  const MAX_DFS_STEPS = 30000;

  const findSpineDfs = (u) => {
    if (dfsSteps++ > MAX_DFS_STEPS) return;
    visDfs[u] = 1;
    curPath.push(u);
    const isExc = isException(u) ? 1 : 0;
    excCount += isExc;
    compWeight += descWeight[u];

    const reach = targetSet.size === 0 ? 1 : (targetSet.has(u) ? 1 : 0);
    const sc = [reach, excCount === 0 ? 1 : 0, curPath.length - excCount, curPath.length, compWeight];
    if (!best || cmpScore(sc, best.score) > 0) {
      best = { path: curPath.slice(), score: sc };
    }

    if (!(hasEnds && isEnd(u))) {
      const nbrs = out[u];
      for (let k = 0; k < nbrs.length; k++) {
        const v = nbrs[k];
        if (!visDfs[v] && !isStart(v)) {
          findSpineDfs(v);
          if (dfsSteps > MAX_DFS_STEPS) break;
        }
      }
    }

    compWeight -= descWeight[u];
    excCount -= isExc;
    curPath.pop();
    visDfs[u] = 0;
  };

  for (let s = 0; s < sources.length; s++) {
    if (dfsSteps > MAX_DFS_STEPS) break;
    findSpineDfs(sources[s]);
  }

  // Fallback DAG longest-path if DFS hit budget before reaching a target.
  if (!best || (targetSet.size > 0 && best.score[0] === 0)) {
    const seen = new Uint8Array(n);
    const topo = [];
    const fwd = Array.from({ length: n }, () => []);
    const dfsSeed = (u) => {
      seen[u] = 1;
      for (let k = 0; k < out[u].length; k++) {
        const v = out[u][k];
        if (isEnd(u) || isStart(v)) continue;
        if (seen[v] === 0) { fwd[u].push(v); dfsSeed(v); }
        else if (seen[v] === 2) fwd[u].push(v);
      }
      seen[u] = 2;
      topo.push(u);
    };
    for (let i = 0; i < sources.length; i++) if (seen[sources[i]] === 0) dfsSeed(sources[i]);
    topo.reverse();
    const scoreOf = (u, path) => {
      let exc = 0, cw = 0;
      for (let i = 0; i < path.length; i++) {
        if (isException(path[i])) exc++;
        cw += descWeight[path[i]];
      }
      const reach = targetSet.size === 0 ? 1 : (targetSet.has(u) ? 1 : 0);
      return [reach, exc === 0 ? 1 : 0, path.length - exc, path.length, cw];
    };
    const bestAt = new Map();
    sources.forEach((s) => bestAt.set(s, [s]));
    topo.forEach((u) => {
      const p = bestAt.get(u);
      if (!p) return;
      const sc = scoreOf(u, p);
      if (!best || cmpScore(sc, best.score) > 0) { best = { path: p, score: sc }; }
      if (hasEnds && isEnd(u)) return;
      fwd[u].forEach((v) => {
        const cand = p.concat(v);
        const cur = bestAt.get(v);
        if (!cur || cmpScore(scoreOf(v, cand), scoreOf(v, cur)) > 0) {
          bestAt.set(v, cand);
        }
      });
    });
  }

  const spinePath = best.path;
  const spineSet = new Set(spinePath);

  // 2. Check for pure multi-node cycle (wrap second half onto Band +1 right-to-left for clockwise oval/ring).
  let band0List = spinePath.slice();
  const wrapBotPlacements = []; // { idx, targetColFloat }
  if (!hasEnds && spinePath.length >= 3) {
    const last = spinePath[spinePath.length - 1];
    if (extOut[last] === 0) {
      let cIdx = -1;
      for (let k = 0; k <= spinePath.length - 3; k++) {
        if (out[last].includes(spinePath[k]) && (k === 0 || (k === 1 && isStart(spinePath[0])))) {
          cIdx = k;
          break;
        }
      }
      if (cIdx >= 0) {
        const cycleNodes = spinePath.slice(cIdx);
        const topCount = Math.ceil(cycleNodes.length / 2);
        band0List = spinePath.slice(0, cIdx + topCount);
        const botNodes = cycleNodes.slice(topCount);
        // Map return half right-to-left under top half columns.
        if (botNodes.length === 1 && topCount === 2) {
          wrapBotPlacements.push({ idx: botNodes[0], colFloat: cIdx + 0.5 });
        } else {
          for (let b = 0; b < botNodes.length; b++) {
            const targetCol = cIdx + topCount - 1 - b * ((topCount - 1) / Math.max(1, botNodes.length - 1 || 1));
            wrapBotPlacements.push({ idx: botNodes[b], colFloat: botNodes.length === 1 ? cIdx + (topCount - 1) / 2 : targetCol });
          }
        }
      }
    }
  }

  const spineCol = new Map();
  band0List.forEach((idIdx, col) => spineCol.set(idIdx, col));
  const wrapBotSet = new Set(wrapBotPlacements.map((w) => w.idx));

  // 3. Classify non-spine nodes (excluding wrapped-cycle bottom nodes which already belong to the ring).
  const nonSpine = [];
  for (let i = 0; i < n; i++) {
    if (!spineSet.has(i)) nonSpine.push(i);
  }
  const nonSpineSet = new Set(nonSpine);

  // Helper: BFS inside nonSpineSet to discover reaching/reachable spine columns.
  const bfsReachSpine = (startIdx, forward) => {
    const seen = new Set([startIdx]);
    const q = [startIdx];
    const hitCols = [];
    let hitsEnd = false;
    while (q.length) {
      const u = q.shift();
      const nbrs = forward ? out[u] : inEdges[u];
      for (let k = 0; k < nbrs.length; k++) {
        const v = nbrs[k];
        if (spineSet.has(v)) {
          if (isEnd(v)) hitsEnd = true;
          else if (spineCol.has(v)) hitCols.push(spineCol.get(v));
          else if (wrapBotSet.has(v)) hitCols.push(band0List.length - 1);
        } else if (nonSpineSet.has(v) && !seen.has(v)) {
          seen.add(v);
          q.push(v);
        }
      }
    }
    return { cols: hitCols, hitsEnd };
  };

  // Detect directed cycle among non-spine nodes.
  const canSelfLoopNonSpine = (startIdx) => {
    const seen = new Set();
    const q = [];
    out[startIdx].forEach((v) => {
      if (nonSpineSet.has(v)) { seen.add(v); q.push(v); }
    });
    while (q.length) {
      const u = q.shift();
      if (u === startIdx) return true;
      out[u].forEach((v) => {
        if (nonSpineSet.has(v) && !seen.has(v)) { seen.add(v); q.push(v); }
      });
    }
    return false;
  };

  const nodeMeta = new Map();
  nonSpine.forEach((v) => {
    const predInfo = bfsReachSpine(v, false);
    const succInfo = bfsReachSpine(v, true);
    const maxPred = predInfo.cols.length ? Math.max(...predInfo.cols) : -1;
    const minNonEndSucc = succInfo.cols.length ? Math.min(...succInfo.cols) : Infinity;
    const returnsToSpine = predInfo.cols.length > 0 && succInfo.cols.some((c) => c <= maxPred);
    const inCycle = returnsToSpine || canSelfLoopNonSpine(v);
    const distinctPreds = new Set(predInfo.cols).size;
    const isParallel = !inCycle && !isException(v) && predInfo.cols.length > 0 && succInfo.cols.length > 0 && minNonEndSucc > maxPred;
    const isExc = !inCycle && !isParallel && (
      isException(v) ||
      (distinctPreds >= 2 && succInfo.hitsEnd && succInfo.cols.length === 0) ||
      (succInfo.hitsEnd && succInfo.cols.length === 0 && predInfo.cols.some((c) => c < band0List.length - 2)) ||
      (succInfo.cols.length === 0 && !succInfo.hitsEnd && extOut[v] === 0)
    );
    nodeMeta.set(v, {
      predCols: predInfo.cols,
      succCols: succInfo.cols,
      hitsEnd: succInfo.hitsEnd,
      inCycle,
      isParallel,
      isExc
    });
  });

  // Group non-spine nodes into undirected connected components within nonSpineSet.
  const nsComps = [];
  const nsCompSeen = new Set();
  nonSpine.forEach((seed) => {
    if (nsCompSeen.has(seed)) return;
    const comp = [];
    const q = [seed];
    nsCompSeen.add(seed);
    while (q.length) {
      const u = q.shift();
      comp.push(u);
      out[u].concat(inEdges[u]).forEach((v) => {
        if (nonSpineSet.has(v) && !nsCompSeen.has(v)) {
          nsCompSeen.add(v);
          q.push(v);
        }
      });
    }
    nsComps.push(comp);
  });

  // 4. Size descriptors and Band 0 coordinate assignment along flow axis (u).
  const realInfo = items.map((it, i) => ({
    isReal: true,
    idx: i,
    node: it,
    alongSize: isTB ? it.h : it.w,
    acrossSize: isTB ? it.w : it.h,
    u: 0,
    v: 0,
    band: 0
  }));

  const C = band0List.length;
  const colAlong = new Float64Array(C);
  for (let c = 0; c < C; c++) {
    colAlong[c] = realInfo[band0List[c]].alongSize;
  }
  wrapBotPlacements.forEach((wp) => {
    const ci = Math.round(wp.colFloat);
    if (Math.abs(wp.colFloat - ci) < 0.01 && ci >= 0 && ci < C) {
      colAlong[ci] = Math.max(colAlong[ci], realInfo[wp.idx].alongSize);
    }
  });

  // Align 1-node parallel forward branches spanning [c0, c0 + 2] directly with spine column c0 + 1.
  const parallelAlignedCol = new Map();
  nsComps.forEach((comp) => {
    if (comp.length === 1) {
      const v = comp[0];
      const meta = nodeMeta.get(v);
      if (meta.isParallel) {
        const uPred = Array.from(new Set(meta.predCols));
        const uSucc = Array.from(new Set(meta.succCols));
        if (uPred.length === 1 && uSucc.length === 1 && uSucc[0] - uPred[0] === 2) {
          const midC = uPred[0] + 1;
          parallelAlignedCol.set(v, midC);
          colAlong[midC] = Math.max(colAlong[midC], realInfo[v].alongSize);
        }
      }
    }
  });

  // Compute gaps between adjacent Band 0 columns from Band 0 / aligned-parallel adjacent edges only.
  const baseGap = isTB ? ST.LAYER_GAP_TB : ST.LAYER_GAP_LR;
  const gapAfter = new Float64Array(Math.max(0, C - 1));
  for (let c = 0; c < C - 1; c++) gapAfter[c] = baseGap;

  const pairDirSet = new Set();
  edgeList.forEach((e) => pairDirSet.add(e.u + '>' + e.v));
  const colOfInline = (idx) => {
    if (spineCol.has(idx)) return spineCol.get(idx);
    if (parallelAlignedCol.has(idx)) return parallelAlignedCol.get(idx);
    return -1;
  };
  edgeList.forEach((e) => {
    const c0 = colOfInline(e.u), c1 = colOfInline(e.v);
    if (c0 < 0 || c1 < 0 || Math.abs(c1 - c0) !== 1) return;
    const lo = Math.min(c0, c1);
    const bidi = pairDirSet.has(e.v + '>' + e.u);
    let need = baseGap + (bidi ? 12 : 0);
    if (e.lm) {
      need = Math.max(need, (isTB ? e.lm.h : e.lm.w) + (bidi ? 38 : 28));
    }
    if (need > gapAfter[lo]) gapAfter[lo] = need;
  });

  const colU = new Float64Array(C);
  let curU = 0;
  for (let c = 0; c < C; c++) {
    colU[c] = curU;
    curU += colAlong[c] + (c < C - 1 ? gapAfter[c] : 0);
  }
  const colCenterU = (colFloat) => {
    const lo = stClamp(Math.floor(colFloat), 0, C - 1);
    const hi = stClamp(Math.ceil(colFloat), 0, C - 1);
    const frac = colFloat - lo;
    const cLo = colU[lo] + colAlong[lo] / 2;
    const cHi = colU[hi] + colAlong[hi] / 2;
    return cLo + (cHi - cLo) * frac;
  };

  // Place Band 0 nodes centered along cross axis (v = 0).
  let band0MaxV = -Infinity;
  let band0MinV = Infinity;
  let maxNonEndBand0Right = 0;
  band0List.forEach((idx, c) => {
    const e = realInfo[idx];
    e.band = 0;
    e.u = colU[c] + (colAlong[c] - e.alongSize) / 2;
    e.v = -e.acrossSize / 2;
    band0MinV = Math.min(band0MinV, e.v);
    band0MaxV = Math.max(band0MaxV, e.v + e.acrossSize);
    if (!isEnd(idx)) {
      maxNonEndBand0Right = Math.max(maxNonEndBand0Right, e.u + e.alongSize);
    }
  });
  if (!Number.isFinite(band0MaxV)) { band0MaxV = 0; band0MinV = 0; }

  // Helper: exact flow-axis center of any descendant node whose top ancestor in this scope is on Band 0.
  const descRelCenterU = (containerChild, targetId) => {
    let cur = m.byId.get(targetId);
    if (!cur || cur === containerChild) {
      const idx = itemIdx.get(containerChild.id);
      const e = realInfo[idx];
      return e.u + e.alongSize / 2;
    }
    let off = (isTB ? cur.h : cur.w) / 2;
    while (cur && cur !== containerChild) {
      const p = m.byId.get(cur.parentId);
      if (!p) break;
      if (isTB) off += cur.ry + ST.COMP_HEADER_H + ST.COMP_PAD_TOP;
      else off += cur.rx + ST.COMP_PAD_X + (p.contentOffX || 0);
      cur = p;
    }
    const rootIdx = itemIdx.get(containerChild.id);
    return realInfo[rootIdx].u + off;
  };

  // 5. Compute desired flow-axis positions for all Band +1 / Band +2 candidates.
  const lowerCandidates = []; // { idx, desiredU, priority, isExc, isCycle, fixedCol }
  wrapBotPlacements.forEach((wp) => {
    const e = realInfo[wp.idx];
    lowerCandidates.push({
      idx: wp.idx,
      desiredU: colCenterU(wp.colFloat) - e.alongSize / 2,
      priority: 0,
      isExc: false,
      isCycle: true
    });
  });

  nsComps.forEach((comp) => {
    if (comp.length === 1) {
      const v = comp[0];
      const e = realInfo[v];
      const meta = nodeMeta.get(v);
      if (parallelAlignedCol.has(v)) {
        const c = parallelAlignedCol.get(v);
        lowerCandidates.push({
          idx: v,
          desiredU: colU[c] + (colAlong[c] - e.alongSize) / 2,
          priority: 1,
          isExc: false,
          isCycle: false
        });
        return;
      }

      // Compute trigger and return centers from actual transitions in visTrans.
      const trigCenters = [];
      const retCenters = [];
      m.visTrans.forEach((vt) => {
        if (vt.self) return;
        const oa = ownerChild(vt.fromId);
        const ob = ownerChild(vt.toId);
        if (ob === items[v] && oa && oa !== items[v]) {
          const ua = itemIdx.get(oa.id);
          if (spineCol.has(ua)) trigCenters.push(descRelCenterU(oa, vt.fromId));
        }
        if (oa === items[v] && ob && ob !== items[v]) {
          const ub = itemIdx.get(ob.id);
          if (spineCol.has(ub) && !isEnd(ub)) retCenters.push(descRelCenterU(ob, vt.toId));
        }
      });

      let desiredU = 0;
      if (meta.inCycle && trigCenters.length && retCenters.length) {
        const avgT = trigCenters.reduce((a, b) => a + b, 0) / trigCenters.length;
        const avgR = retCenters.reduce((a, b) => a + b, 0) / retCenters.length;
        desiredU = (avgT + avgR) / 2 - e.alongSize / 2;
      } else if (trigCenters.length) {
        const avgT = trigCenters.reduce((a, b) => a + b, 0) / trigCenters.length;
        desiredU = avgT - e.alongSize / 2;
      } else if (retCenters.length) {
        const avgR = retCenters.reduce((a, b) => a + b, 0) / retCenters.length;
        desiredU = avgR - e.alongSize / 2;
      } else {
        desiredU = maxNonEndBand0Right > 0 ? maxNonEndBand0Right - e.alongSize : 0;
      }
      desiredU = Math.max(0, desiredU);
      lowerCandidates.push({
        idx: v,
        desiredU,
        priority: meta.isParallel ? 1 : (meta.inCycle ? 2 : 3),
        isExc: meta.isExc,
        isCycle: meta.inCycle
      });
      return;
    }

    // Multi-node non-spine component: determine if cycle-return chain (right-to-left) or forward chain (left-to-right).
    const compSet = new Set(comp);
    let anyCycle = false;
    let maxPredCol = -Infinity;
    let minRetCol = Infinity;
    let maxSuccCol = -Infinity;
    const trigCenters = [];
    const retCenters = [];
    comp.forEach((v) => {
      const meta = nodeMeta.get(v);
      if (meta.inCycle) anyCycle = true;
      meta.predCols.forEach((c) => { if (c > maxPredCol) maxPredCol = c; });
      meta.succCols.forEach((c) => {
        if (c < minRetCol) minRetCol = c;
        if (c > maxSuccCol) maxSuccCol = c;
      });
      m.visTrans.forEach((vt) => {
        if (vt.self) return;
        const oa = ownerChild(vt.fromId);
        const ob = ownerChild(vt.toId);
        if (ob === items[v] && oa && !compSet.has(itemIdx.get(oa.id))) {
          const ua = itemIdx.get(oa.id);
          if (spineCol.has(ua)) trigCenters.push(descRelCenterU(oa, vt.fromId));
        }
        if (oa === items[v] && ob && !compSet.has(itemIdx.get(ob.id))) {
          const ub = itemIdx.get(ob.id);
          if (spineCol.has(ub) && !isEnd(ub)) retCenters.push(descRelCenterU(ob, vt.toId));
        }
      });
    });

    // Topological order inside component (from spine entry nodes toward spine exit nodes).
    const indegC = new Map(comp.map((v) => [v, 0]));
    comp.forEach((u) => {
      out[u].forEach((v) => {
        if (compSet.has(v)) indegC.set(v, indegC.get(v) + 1);
      });
    });
    const entryNodes = comp.filter((v) => inEdges[v].some((u) => spineCol.has(u)));
    const ordered = [];
    const seenC = new Set();
    const qC = entryNodes.length ? entryNodes.slice() : comp.filter((v) => indegC.get(v) === 0);
    if (!qC.length) qC.push(comp[0]);
    qC.forEach((v) => seenC.add(v));
    while (qC.length) {
      const u = qC.shift();
      ordered.push(u);
      out[u].forEach((v) => {
        if (compSet.has(v) && !seenC.has(v)) {
          seenC.add(v);
          qC.push(v);
        }
      });
    }
    comp.forEach((v) => { if (!seenC.has(v)) ordered.push(v); });

    if (anyCycle && minRetCol <= maxPredCol) {
      // Clockwise return chain: place entry node under trigger spine node, subsequent nodes leftwards toward return target.
      const rightAnchor = trigCenters.length
        ? Math.max(...trigCenters)
        : (maxPredCol >= 0 ? colCenterU(maxPredCol) : maxNonEndBand0Right);
      const leftAnchor = retCenters.length
        ? Math.min(...retCenters)
        : (minRetCol < Infinity ? colCenterU(minRetCol) : 0);
      const span = Math.max(0, rightAnchor - leftAnchor);
      let totalW = 0;
      ordered.forEach((v, k) => { totalW += realInfo[v].alongSize + (k ? ST.NODE_GAP : 0); });
      let curRight = Math.min(maxNonEndBand0Right, rightAnchor + realInfo[ordered[0]].alongSize / 2);
      if (curRight < totalW) curRight = totalW;
      const stepScale = ordered.length > 1 && span > totalW ? (span - totalW) / (ordered.length - 1) : 0;
      ordered.forEach((v, k) => {
        const e = realInfo[v];
        const desiredU = Math.max(0, curRight - e.alongSize);
        lowerCandidates.push({
          idx: v,
          desiredU,
          priority: 2,
          isExc: false,
          isCycle: true
        });
        curRight = desiredU - ST.NODE_GAP - Math.min(260, stepScale * 0.55);
      });
    } else {
      // Forward chain off spine: flow left-to-right starting under trigger center.
      const startAnchor = trigCenters.length
        ? Math.min(...trigCenters) - realInfo[ordered[0]].alongSize / 2
        : (maxPredCol >= 0 ? colU[maxPredCol] : 0);
      let curLeft = Math.max(0, startAnchor);
      ordered.forEach((v) => {
        const e = realInfo[v];
        const meta = nodeMeta.get(v);
        lowerCandidates.push({
          idx: v,
          desiredU: curLeft,
          priority: meta.isParallel ? 1 : 3,
          isExc: meta.isExc,
          isCycle: meta.inCycle
        });
        curLeft += e.alongSize + ST.NODE_GAP;
      });
    }
  });

  // 6. Pack lower-band nodes along u using PAV relaxation; overflow crowded exceptions to Band +2.
  const pairEdgeGap = (aIdx, bIdx) => {
    let g = ST.NODE_GAP;
    edgeList.forEach((e) => {
      if ((e.u === aIdx && e.v === bIdx) || (e.u === bIdx && e.v === aIdx)) {
        if (e.lm) g = Math.max(g, (isTB ? e.lm.h : e.lm.w) + 28);
      }
    });
    return g;
  };

  const packBandAlongU = (list) => {
    if (!list.length) return;
    list.sort((a, b) => a.desiredU - b.desiredU || a.priority - b.priority || a.idx - b.idx);
    const len = list.length;
    const offset = new Float64Array(len);
    let off = 0;
    for (let k = 0; k < len; k++) {
      if (k) off += pairEdgeGap(list[k - 1].idx, list[k].idx) + realInfo[list[k - 1].idx].alongSize;
      offset[k] = off;
    }
    const blocks = [];
    for (let k = 0; k < len; k++) {
      blocks.push({ sum: list[k].desiredU - offset[k], cnt: 1, from: k });
      while (blocks.length > 1) {
        const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
        if (a.sum / a.cnt <= b.sum / b.cnt) break;
        a.sum += b.sum;
        a.cnt += b.cnt;
        blocks.pop();
      }
    }
    blocks.forEach((b) => {
      const base = b.sum / b.cnt;
      for (let k = b.from; k < b.from + b.cnt; k++) {
        list[k].u = base + offset[k];
      }
    });
    // Ensure non-negative left start if needed and preserve gaps.
    if (list[0].u < 0) {
      const shift = -list[0].u;
      for (let k = 0; k < len; k++) list[k].u += shift;
    }
  };

  const band1List = lowerCandidates.slice();
  const band2List = [];
  packBandAlongU(band1List);

  // Overflow exception nodes to Band +2 if Band +1 packing displaced them significantly or past non-end spine width.
  if (band1List.length > 1) {
    const keep1 = [];
    for (let k = 0; k < band1List.length; k++) {
      const item = band1List[k];
      const drift = Math.abs(item.u - item.desiredU);
      const pastEnd = maxNonEndBand0Right > 0 && item.u + realInfo[item.idx].alongSize > maxNonEndBand0Right + 80 && item.desiredU + realInfo[item.idx].alongSize <= maxNonEndBand0Right + 40;
      if (item.isExc && (drift > 160 || pastEnd)) {
        band2List.push(item);
      } else {
        keep1.push(item);
      }
    }
    if (band2List.length > 0) {
      band1List.length = 0;
      keep1.forEach((it) => band1List.push(it));
      packBandAlongU(band1List);
      packBandAlongU(band2List);
    }
  }

  const band0Set = new Set(band0List);
  const band1IdxSet = new Set(band1List.map((it) => it.idx));
  const band2IdxSet = new Set(band2List.map((it) => it.idx));
  const bandOfIdx = (idx) => (band0Set.has(idx) ? 0 : band1IdxSet.has(idx) ? 1 : band2IdxSet.has(idx) ? 2 : 0);
  const predictedLoopSide = (idx) => {
    const b = bandOfIdx(idx);
    if (!isTB) {
      let above = 0, below = 0;
      edgeList.forEach((e) => {
        if (e.u === idx) {
          const ob = bandOfIdx(e.v);
          if (ob < b) above++;
          else if (ob > b) below++;
        } else if (e.v === idx) {
          const oa = bandOfIdx(e.u);
          if (oa < b) above++;
          else if (oa > b) below++;
        }
      });
      return (above > 0 && below === 0) ? 2 : 3;
    }
    let left = 0, right = 0;
    edgeList.forEach((e) => {
      if (e.u === idx) {
        const ob = bandOfIdx(e.v);
        if (ob < b) left++;
        else if (ob > b) right++;
      } else if (e.v === idx) {
        const oa = bandOfIdx(e.u);
        if (oa < b) left++;
        else if (oa > b) right++;
      }
    });
    return (right > 0 && left === 0) ? 1 : 0;
  };

  // Compute dynamic vertical (cross-axis) band spacing so self-loops and inter-band labels fit cleanly.
  const computeBandGap = (upperBandSet, lowerList, baseBandGap) => {
    let g = baseBandGap;
    let maxLbl = 0;
    let hasBidi = false;
    const lowerSet = new Set(lowerList.map((it) => it.idx));
    edgeList.forEach((e) => {
      const cross = (upperBandSet.has(e.u) && lowerSet.has(e.v)) || (lowerSet.has(e.u) && upperBandSet.has(e.v));
      if (!cross) return;
      if (pairDirSet.has(e.v + '>' + e.u)) hasBidi = true;
      if (e.lm) maxLbl = Math.max(maxLbl, isTB ? e.lm.w : e.lm.h);
    });
    if (maxLbl > 0) g = Math.max(g, maxLbl + (hasBidi ? 66 : 48));
    if (hasBidi) g = Math.max(g, baseBandGap + 18);
    if (!isTB) {
      upperBandSet.forEach((idx) => {
        if (selfLoopsOn[idx] > 0 && predictedLoopSide(idx) === 2) {
          g = Math.max(g, ST.SELF_LOOP_R + 46 + (selfLoopsOn[idx] - 1) * ST.SELF_LOOP_STEP);
        }
      });
      lowerList.forEach((it) => {
        if (selfLoopsOn[it.idx] > 0 && predictedLoopSide(it.idx) === 3) {
          g = Math.max(g, ST.SELF_LOOP_R + 46 + (selfLoopsOn[it.idx] - 1) * ST.SELF_LOOP_STEP);
        }
      });
    } else {
      upperBandSet.forEach((idx) => {
        if (selfLoopsOn[idx] > 0 && predictedLoopSide(idx) === 0) {
          g = Math.max(g, ST.SELF_LOOP_R + 48 + (selfLoopsOn[idx] - 1) * ST.SELF_LOOP_STEP);
        }
      });
      lowerList.forEach((it) => {
        if (selfLoopsOn[it.idx] > 0 && predictedLoopSide(it.idx) === 1) {
          g = Math.max(g, ST.SELF_LOOP_R + 48 + (selfLoopsOn[it.idx] - 1) * ST.SELF_LOOP_STEP);
        }
      });
    }
    return g;
  };

  const baseBandGap = isTB ? ST.BAND_GAP_TB : ST.BAND_GAP_LR;
  let band1MaxV = band0MaxV;
  if (band1List.length) {
    const gap01 = computeBandGap(band0Set, band1List, baseBandGap);
    const band1StartV = band0MaxV + gap01;
    band1List.forEach((it) => {
      const e = realInfo[it.idx];
      e.band = 1;
      e.u = it.u;
      e.v = band1StartV;
      band1MaxV = Math.max(band1MaxV, e.v + e.acrossSize);
    });
  }
  if (band2List.length) {
    const band01Set = new Set(band0List.concat(band1List.map((it) => it.idx)));
    const gap12 = computeBandGap(band01Set, band2List, baseBandGap - 6);
    const band2StartV = band1MaxV + gap12;
    band2List.forEach((it) => {
      const e = realInfo[it.idx];
      e.band = 2;
      e.u = it.u;
      e.v = band2StartV;
    });
  }

  // Reserve room for self-loops on their assigned side inside composites or outer bounds.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  realInfo.forEach((e) => {
    const rx = stRound(isTB ? e.v : e.u);
    const ry = stRound(isTB ? e.u : e.v);
    e.node.rx = rx;
    e.node.ry = ry;
    const hasLoop = selfLoopsOn[e.idx] > 0;
    const lSide = hasLoop ? predictedLoopSide(e.idx) : -1;
    const loopTop = lSide === 3 ? (ST.SELF_LOOP_R + 18) : 0;
    const loopBot = lSide === 2 ? (ST.SELF_LOOP_R + 28) : 0;
    const loopRight = lSide === 0 ? (ST.SELF_LOOP_R + 24) : 0;
    const loopLeft = lSide === 1 ? (ST.SELF_LOOP_R + 24) : 0;
    minX = Math.min(minX, rx - loopLeft);
    minY = Math.min(minY, ry - loopTop);
    maxX = Math.max(maxX, rx + e.node.w + loopRight);
    maxY = Math.max(maxY, ry + e.node.h + loopBot);
  });

  // Normalize children relative to (0, 0).
  items.forEach((it) => {
    it.rx = stRound(it.rx - minX);
    it.ry = stRound(it.ry - minY);
  });

  if (containerNode) {
    const contentW = maxX - minX;
    const contentH = maxY - minY;
    const frameW = Math.max(ST.COMP_EMPTY_W, containerNode.compHeaderW, contentW + 2 * ST.COMP_PAD_X);
    containerNode.w = stRound(frameW);
    containerNode.h = stRound(contentH + ST.COMP_HEADER_H + ST.COMP_PAD_TOP + ST.COMP_PAD_BOTTOM);
    containerNode.contentOffX = stRound((frameW - (contentW + 2 * ST.COMP_PAD_X)) / 2);
  }
}

function stAssignAbs(node, ax, ay) {
  node.ref.x = stRound(ax);
  node.ref.y = stRound(ay);
  node.ref.w = node.w;
  node.ref.h = node.h;
  if (node.kind === 'composite' && node.ref.collapsed !== true) {
    const ox = node.ref.x + ST.COMP_PAD_X + (node.contentOffX || 0);
    const oy = node.ref.y + ST.COMP_HEADER_H + ST.COMP_PAD_TOP;
    node.children.forEach((ch) => {
      if (ch.vis) stAssignAbs(ch, ox + ch.rx, oy + ch.ry);
    });
  }
}

// Recompute composite frames bottom-up around existing child x/y positions (used by routeDiagram).
function stRefitComposites(m) {
  const composites = m.nodes.filter((n) => n.vis && n.kind === 'composite' && n.ref.collapsed !== true);
  const depthOf = (n) => {
    let d = 0, cur = n;
    while (cur && cur.parentId) { d++; cur = m.byId.get(cur.parentId); }
    return d;
  };
  composites.sort((a, b) => depthOf(b) - depthOf(a) || a.idx - b.idx);

  composites.forEach((c) => {
    const kids = c.children.filter((k) => k.vis);
    if (!kids.length) {
      if (!stNum(c.ref.x)) c.ref.x = ST.MARGIN;
      if (!stNum(c.ref.y)) c.ref.y = ST.MARGIN;
      c.w = Math.max(ST.COMP_EMPTY_W, c.compHeaderW);
      c.h = ST.COMP_EMPTY_H;
      c.ref.w = c.w;
      c.ref.h = c.h;
      return;
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    kids.forEach((k) => {
      const rx = stNum(k.ref.x) ? k.ref.x : 0;
      const ry = stNum(k.ref.y) ? k.ref.y : 0;
      x0 = Math.min(x0, rx);
      y0 = Math.min(y0, ry);
      x1 = Math.max(x1, rx + k.w);
      y1 = Math.max(y1, ry + k.h);
    });
    const contentW = x1 - x0 + 2 * ST.COMP_PAD_X;
    c.w = stRound(Math.max(ST.COMP_EMPTY_W, c.compHeaderW, contentW));
    c.h = stRound(y1 - y0 + ST.COMP_HEADER_H + ST.COMP_PAD_TOP + ST.COMP_PAD_BOTTOM);
    c.ref.x = stRound(x0 - ST.COMP_PAD_X - (c.w - contentW) / 2);
    c.ref.y = stRound(y0 - ST.COMP_HEADER_H - ST.COMP_PAD_TOP);
    c.ref.w = c.w;
    c.ref.h = c.h;
  });
}

// ---------- Curve Routing ----------

function stEvalBezier(c, t) {
  const u = 1 - t;
  const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
  return [
    w0 * c.sx + w1 * c.c1x + w2 * c.c2x + w3 * c.ex,
    w0 * c.sy + w1 * c.c1y + w2 * c.c2y + w3 * c.ey
  ];
}

function stSampleBezier(c) {
  const pts = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let s = 0; s <= ST.SEG; s++) {
    const p = stEvalBezier(c, s / ST.SEG);
    const x = stDec(p[0]), y = stDec(p[1]);
    pts.push([x, y]);
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { pts, bb: [x0, y0, x1, y1] };
}

function stPolyHitsBox(pts, box) {
  const x0 = box.x, y0 = box.y, x1 = box.x + box.w, y1 = box.y + box.h;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1][0], ay = pts[i - 1][1];
    const dx = pts[i][0] - ax, dy = pts[i][1] - ay;
    let t0 = 0, t1 = 1, ok = true;
    for (let e = 0; e < 4 && ok; e++) {
      const pp = e === 0 ? -dx : e === 1 ? dx : e === 2 ? -dy : dy;
      const qq = e === 0 ? ax - x0 : e === 1 ? x1 - ax : e === 2 ? ay - y0 : y1 - ay;
      if (pp === 0) { if (qq <= 0) ok = false; continue; }
      const r = qq / pp;
      if (pp < 0) { if (r > t1) ok = false; else if (r > t0) t0 = r; }
      else { if (r < t0) ok = false; else if (r < t1) t1 = r; }
    }
    if (ok && t1 - t0 > 1e-9) return true;
  }
  return false;
}

function stOverlapsRect(a, b, pad) {
  return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
}

function stSegCross(p, q, r, s) {
  const orient = (ax, ay, bx, by, px, py) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  if ((p[0] === r[0] && p[1] === r[1]) || (p[0] === s[0] && p[1] === s[1]) ||
      (q[0] === r[0] && q[1] === r[1]) || (q[0] === s[0] && q[1] === s[1])) return false;
  const d1 = orient(p[0], p[1], q[0], q[1], r[0], r[1]);
  const d2 = orient(p[0], p[1], q[0], q[1], s[0], s[1]);
  if (!((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))) return false;
  const d3 = orient(r[0], r[1], s[0], s[1], p[0], p[1]);
  const d4 = orient(r[0], r[1], s[0], s[1], q[0], q[1]);
  return (d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0);
}

function stPolyCross(ptsA, bbA, ptsB, bbB) {
  if (bbA[2] < bbB[0] || bbB[2] < bbA[0] || bbA[3] < bbB[1] || bbB[3] < bbA[1]) return false;
  for (let i = 1; i < ptsA.length; i++) {
    const p = ptsA[i - 1], q = ptsA[i];
    if (Math.max(p[0], q[0]) < bbB[0] || Math.min(p[0], q[0]) > bbB[2] ||
        Math.max(p[1], q[1]) < bbB[1] || Math.min(p[1], q[1]) > bbB[3]) continue;
    for (let j = 1; j < ptsB.length; j++) {
      if (stSegCross(p, q, ptsB[j - 1], ptsB[j])) return true;
    }
  }
  return false;
}

function stIsAncestor(m, ancId, nodeId) {
  let cur = m.byId.get(nodeId);
  while (cur && cur.parentId) {
    if (cur.parentId === ancId) return true;
    cur = m.byId.get(cur.parentId);
  }
  return false;
}

function stRouteAll(m) {
  const dir = m.dir;
  const isTB = dir === 'TB';
  const visNodes = m.nodes.filter((n) => n.vis);
  const boxOf = (n) => ({ id: n.id, x: n.ref.x, y: n.ref.y, w: n.w, h: n.h, cx: n.ref.x + n.w / 2, cy: n.ref.y + n.h / 2, kind: n.kind });
  const boxes = new Map(visNodes.map((n) => [n.id, boxOf(n)]));

  // Build obstacle exclusion sets: for any node `u`, `u` itself, its ancestors, and its descendants are not obstacles for edges touching `u`.
  const relBoxesFor = (aId, bId) => {
    const obs = [];
    visNodes.forEach((n) => {
      if (n.id === aId || n.id === bId) return;
      if (stIsAncestor(m, n.id, aId) || stIsAncestor(m, n.id, bId)) return;
      if (stIsAncestor(m, aId, n.id) || stIsAncestor(m, bId, n.id)) return;
      const b = boxes.get(n.id);
      obs.push(b);
    });
    return obs;
  };

  const nodeMap = new Map(visNodes.map((n) => [n.id, n]));
  const NX = [1, -1, 0, 0];
  const NY = [0, 0, 1, -1];
  const sidePt = (b, side, off = 0) => {
    if (side === 0) return [b.x + b.w, b.cy + off];
    if (side === 1) return [b.x, b.cy + off];
    if (side === 2) return [b.cx + off, b.y + b.h];
    return [b.cx + off, b.y];
  };

  // Expanded composite edge projection range and natural anchor point toward opposite node center.
  const compAnchorRange = (b, side) => {
    const node = nodeMap.get(b.id);
    if (!node || node.kind !== 'composite' || node.ref.collapsed === true) return null;
    if (side >= 2) {
      let lo = b.x + 28;
      const hi = b.x + b.w - 28;
      if (side === 3) {
        const tagW = node.compTagW || Math.max(44, (node.compHeaderW || 80) - 38);
        lo = Math.max(lo, b.x + tagW + 18);
      }
      return lo > hi ? [b.cx, b.cx] : [lo, hi];
    }
    const lo = b.y + 28;
    const hi = b.y + b.h - 28;
    return lo > hi ? [b.cy, b.cy] : [lo, hi];
  };
  const compAnchorPt = (b, side, other) => {
    const rng = compAnchorRange(b, side);
    if (!rng || !other) return sidePt(b, side, 0);
    const coord = stClamp(side < 2 ? other.cy : other.cx, rng[0], rng[1]);
    if (side === 0) return [b.x + b.w, coord];
    if (side === 1) return [b.x, coord];
    if (side === 2) return [coord, b.y + b.h];
    return [coord, b.y];
  };

  // Group unordered pairs for bidirectional / parallel bow offsets.
  const pairBuckets = new Map();
  const selfBuckets = new Map();
  const regularEdges = [];
  m.visTrans.forEach((vt) => {
    if (vt.self) {
      if (!selfBuckets.has(vt.fromId)) selfBuckets.set(vt.fromId, []);
      selfBuckets.get(vt.fromId).push(vt);
      return;
    }
    regularEdges.push(vt);
    const lo = vt.fromId < vt.toId ? vt.fromId : vt.toId;
    const hi = vt.fromId < vt.toId ? vt.toId : vt.fromId;
    const key = lo + '\u0001' + hi;
    if (!pairBuckets.has(key)) pairBuckets.set(key, []);
    pairBuckets.get(key).push(vt);
  });

  // Choose the clearest free side for each node's self-loop(s) before port selection.
  const selfSideMap = new Map();
  selfBuckets.forEach((_, nodeId) => {
    const b = boxes.get(nodeId);
    if (!isTB) {
      let above = 0, below = 0;
      regularEdges.forEach((vt) => {
        const otherId = vt.fromId === nodeId ? vt.toId : (vt.toId === nodeId ? vt.fromId : null);
        if (!otherId) return;
        const ob = boxes.get(otherId);
        if (ob.cy < b.cy - b.h * 0.45) above++;
        else if (ob.cy > b.cy + b.h * 0.45) below++;
      });
      selfSideMap.set(nodeId, (above > 0 && below === 0) ? 2 : 3);
    } else {
      let left = 0, right = 0;
      regularEdges.forEach((vt) => {
        const otherId = vt.fromId === nodeId ? vt.toId : (vt.toId === nodeId ? vt.fromId : null);
        if (!otherId) return;
        const ob = boxes.get(otherId);
        if (ob.cx < b.cx - b.w * 0.45) left++;
        else if (ob.cx > b.cx + b.w * 0.45) right++;
      });
      selfSideMap.set(nodeId, (right > 0 && left === 0) ? 1 : 0);
    }
  });
  const selfSideOf = (id) => (selfSideMap.has(id) ? selfSideMap.get(id) : -1);

  // Assign bow index & canonical perpendicular normal to each non-self transition.
  pairBuckets.forEach((list) => {
    if (list.length === 1) {
      list[0].bowOffset = 0;
      return;
    }
    // Separate forward vs reverse directions cleanly if bidirectional, else spread symmetrically.
    const lo = list[0].fromId < list[0].toId ? list[0].fromId : list[0].toId;
    const hi = list[0].fromId < list[0].toId ? list[0].toId : list[0].fromId;
    const A0 = boxes.get(lo), B0 = boxes.get(hi);
    const dx = B0.cx - A0.cx, dy = B0.cy - A0.cy;
    const len = Math.hypot(dx, dy) || 1;
    // Canonical unit normal pointing "up/left" relative to canonical lo -> hi vector
    const nx = -dy / len, ny = dx / len;
    const fwd = list.filter((vt) => vt.fromId === lo);
    const rev = list.filter((vt) => vt.fromId === hi);
    const stackedVertPair = !isTB && Math.abs(dx) <= Math.max(A0.w, B0.w) * 0.45 && Math.abs(dy) > Math.max(A0.h, B0.h) * 0.55;
    const stackedHorizPair = isTB && Math.abs(dy) <= Math.max(A0.h, B0.h) * 0.45 && Math.abs(dx) > Math.max(A0.w, B0.w) * 0.55;
    // A stacked pair keeps its two ports well apart on each node, so the curves need only a slight bow.
    const bidiBow = (stackedVertPair || stackedHorizPair) ? 8 : ST.BIDI_BOW;
    if (fwd.length && rev.length) {
      fwd.forEach((vt, k) => {
        vt.bowDir = [nx, ny];
        vt.bowOffset = -(bidiBow + k * 24);
      });
      rev.forEach((vt, k) => {
        vt.bowDir = [nx, ny];
        vt.bowOffset = bidiBow + k * 24;
      });
    } else {
      list.forEach((vt, k) => {
        const s = k - (list.length - 1) / 2;
        vt.bowDir = [nx, ny];
        vt.bowOffset = s * (ST.BIDI_BOW * 1.3);
      });
    }
  });

  // Smart port selection for 2-tier, clockwise loops, exceptions, and parallel fork/join bars.
  const choosePorts = (A, B) => {
    const dx = B.cx - A.cx, dy = B.cy - A.cy;
    if (!isTB) {
      if (B.x > A.x + A.w + 16 && Math.abs(dy) <= Math.max(A.h, B.h) * 1.1 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        return [0, 1];
      }
      if (A.x > B.x + B.w + 16 && Math.abs(dy) <= Math.max(A.h, B.h) * 1.1 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        return [1, 0];
      }
      const vertSep = Math.max(A.h, B.h) * 0.55;
      const horizOverlap = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
      const stackedVert = horizOverlap >= Math.min(A.w, B.w) * 0.45 || Math.abs(dx) <= Math.max(A.w, B.w) * 0.35;
      if (dy > vertSep) {
        // Upper -> Lower (drop-down)
        const sa = (A.kind === 'fork' && B.cx > A.x + A.w + 10) ? 0 : 2;
        let sb = 3;
        if (B.kind === 'join') sb = 1;
        else if (selfSideOf(B.id) === 3) sb = dx <= 20 ? 0 : 1;
        else if (!stackedVert && B.x > A.x + A.w + 24) sb = 1;
        else if (!stackedVert && B.x + B.w < A.x - 24 && dx < -260) sb = 0;
        // Far down-left: leave the left side, not the bottom, so the line does not drop through nodes below.
        const farLeft = sb === 0 && A.kind !== 'fork';
        return [farLeft ? 1 : sa, sb];
      }
      if (dy < -vertSep) {
        // Lower -> Upper (clockwise return or sweep to end)
        let sa = 3;
        if (A.kind === 'fork') sa = 0;
        else if (selfSideOf(A.id) === 3) sa = dx <= 20 ? 1 : 0;
        else if (!stackedVert && dx < -Math.max(A.w, B.w) * 0.25) sa = 1;
        else if (!stackedVert && dx > Math.max(A.w, B.w) * 0.25) sa = 0;
        let sb = 2;
        if (B.kind === 'join') sb = 1;
        else if (B.kind === 'end' && dx > 20) sb = 2;
        else if (!stackedVert && B.x > A.x + A.w + 24) sb = 1;
        return [sa, sb];
      }
      return dx >= 0 ? [0, 1] : [1, 0];
    }
    // TB orientation
    if (B.y > A.y + A.h + 16 && Math.abs(dx) <= Math.max(A.w, B.w) * 1.1 && Math.abs(dy) > Math.abs(dx) * 1.6) {
      return [2, 3];
    }
    if (A.y > B.y + B.h + 16 && Math.abs(dx) <= Math.max(A.w, B.w) * 1.1 && Math.abs(dy) > Math.abs(dx) * 1.6) {
      return [3, 2];
    }
    const horizSep = Math.max(A.w, B.w) * 0.55;
    const vertOverlap = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
    const stackedHoriz = vertOverlap >= Math.min(A.h, B.h) * 0.45 || Math.abs(dy) <= Math.max(A.h, B.h) * 0.35;
    if (dx > horizSep) {
      const sa = (A.kind === 'fork' && B.cy > A.y + A.h + 10) ? 2 : 0;
      let sb = 1;
      if (B.kind === 'join') sb = 3;
      else if (selfSideOf(B.id) === 1) sb = dy <= 20 ? 2 : 3;
      else if (!stackedHoriz && B.y > A.y + A.h + 24) sb = 3;
      else if (!stackedHoriz && B.y + B.h < A.y - 24 && dy < -260) sb = 2;
      return [sa, sb];
    }
    if (dx < -horizSep) {
      let sa = 1;
      if (A.kind === 'fork') sa = 2;
      else if (selfSideOf(A.id) === 1) sa = dy <= 20 ? 3 : 2;
      else if (!stackedHoriz && dy < -Math.max(A.h, B.h) * 0.25) sa = 3;
      else if (!stackedHoriz && dy > Math.max(A.h, B.h) * 0.25) sa = 2;
      const sb = B.kind === 'join' ? 3 : 0;
      return [sa, sb];
    }
    return dy >= 0 ? [2, 3] : [3, 2];
  };

  // Initial side choices and port spreading.
  regularEdges.forEach((vt) => {
    const A = boxes.get(vt.fromId), B = boxes.get(vt.toId);
    const [sa, sb] = choosePorts(A, B);
    vt.sa = sa;
    vt.sb = sb;
    vt.obs = relBoxesFor(vt.fromId, vt.toId);
    // Check if back-edge against main flow direction
    vt.isBack = isTB ? (B.cy < A.cy - 12) : (B.cx < A.cx - 12);
    vt.sameBand = isTB
      ? (Math.abs(A.cx - B.cx) <= Math.max(A.w, B.w) * 0.55 || (Math.abs(A.cx - B.cx) <= Math.max(A.w, B.w) * 1.1 && Math.abs(B.cy - A.cy) > Math.abs(B.cx - A.cx) * 1.6))
      : (Math.abs(A.cy - B.cy) <= Math.max(A.h, B.h) * 0.55 || (Math.abs(A.cy - B.cy) <= Math.max(A.h, B.h) * 1.1 && Math.abs(B.cx - A.cx) > Math.abs(B.cy - A.cy) * 1.6));
  });

  const isStackedBidi = (vt) => {
    if (!vt.bowOffset) return false;
    return (!isTB && ((vt.sa === 2 && vt.sb === 3) || (vt.sa === 3 && vt.sb === 2))) ||
           (isTB && ((vt.sa === 0 && vt.sb === 1) || (vt.sa === 1 && vt.sb === 0)));
  };

  const assignSlots = () => {
    const slots = new Map();
    regularEdges.forEach((vt, idx) => {
      const ka = vt.fromId + ':' + vt.sa;
      const kb = vt.toId + ':' + vt.sb;
      if (!slots.has(ka)) slots.set(ka, []);
      if (!slots.has(kb)) slots.set(kb, []);
      slots.get(ka).push({ vt, isStart: true, other: boxes.get(vt.toId), idx });
      slots.get(kb).push({ vt, isStart: false, other: boxes.get(vt.fromId), idx });
    });
    slots.forEach((list, key) => {
      const side = Number(key.split(':').pop());
      const nodeId = key.slice(0, key.lastIndexOf(':'));
      const b = boxes.get(nodeId);
      const horiz = side < 2;
      const compRng = compAnchorRange(b, side);

      if (compRng) {
        // Expanded composite container: project each anchor toward its opposite node center,
        // sort along the edge, and minimally push apart any anchors closer than 32px.
        list.forEach((item) => {
          item.desired = stClamp(horiz ? item.other.cy : item.other.cx, compRng[0], compRng[1]);
        });
        list.sort((p, q) => {
          const dDiff = p.desired - q.desired;
          if (Math.abs(dDiff) > 0.5) return dDiff;
          const pTan = (p.vt.bowDir && p.vt.bowOffset) ? (horiz ? p.vt.bowDir[1] * p.vt.bowOffset : p.vt.bowDir[0] * p.vt.bowOffset) : 0;
          const qTan = (q.vt.bowDir && q.vt.bowOffset) ? (horiz ? q.vt.bowDir[1] * q.vt.bowOffset : q.vt.bowDir[0] * q.vt.bowOffset) : 0;
          return pTan - qTan || p.idx - q.idx;
        });
        const sz = list.length;
        const minGap = sz > 1 ? Math.min(32, Math.max(0, (compRng[1] - compRng[0]) / (sz - 1))) : 0;
        const pos = new Float64Array(sz);
        const blocks = [];
        for (let k = 0; k < sz; k++) {
          blocks.push({ sum: list[k].desired - k * minGap, cnt: 1, from: k });
          while (blocks.length > 1) {
            const blkB = blocks[blocks.length - 1], blkA = blocks[blocks.length - 2];
            if (blkA.sum / blkA.cnt <= blkB.sum / blkB.cnt) break;
            blkA.sum += blkB.sum;
            blkA.cnt += blkB.cnt;
            blocks.pop();
          }
        }
        blocks.forEach((blk) => {
          const base = blk.sum / blk.cnt;
          for (let k = blk.from; k < blk.from + blk.cnt; k++) pos[k] = base + k * minGap;
        });
        if (pos[0] < compRng[0]) {
          pos[0] = compRng[0];
          for (let k = 1; k < sz; k++) pos[k] = Math.max(pos[k], pos[k - 1] + minGap);
        }
        if (pos[sz - 1] > compRng[1]) {
          pos[sz - 1] = compRng[1];
          for (let k = sz - 2; k >= 0; k--) pos[k] = Math.min(pos[k], pos[k + 1] - minGap);
        }
        list.forEach((item, q) => {
          const coord = stDec(pos[q]);
          const pt = side === 0 ? [b.x + b.w, coord]
            : side === 1 ? [b.x, coord]
            : side === 2 ? [coord, b.y + b.h]
            : [coord, b.y];
          if (item.isStart) item.vt.p0 = pt;
          else item.vt.p3 = pt;
        });
        return;
      }

      // Single-point icons/diamonds don't spread ports wide on tips
      const canSpread = b.kind !== 'start' && b.kind !== 'end' && b.kind !== 'choice';
      const sortCoord = (item) => {
        if (!horiz) {
          // Nest same-side vertical arches (top/bottom) so outer longer arches exit/enter outside inner curves.
          const sameArchSide = (side === 2 || side === 3) && item.vt.sa === side && item.vt.sb === side;
          if (sameArchSide) {
            const dxOther = item.other.cx - b.cx;
            // Further left targets get rightmost slot (+1000..), further right targets get leftmost slot (-1000..)
            return dxOther < 0 ? (b.cx + 2000 - dxOther) : (b.cx - 2000 - dxOther);
          }
          if (!item.isStart && item.vt.sa === 2 && item.vt.sb === 2 && item.other.cx < b.cx) {
            return b.cx + 1000;
          }
        } else {
          const sameArchSide = (side === 0 || side === 1) && item.vt.sa === side && item.vt.sb === side;
          if (sameArchSide) {
            const dyOther = item.other.cy - b.cy;
            return dyOther < 0 ? (b.cy + 2000 - dyOther) : (b.cy - 2000 - dyOther);
          }
          if (!item.isStart && item.vt.sa === 0 && item.vt.sb === 0 && item.other.cy < b.cy) {
            return b.cy + 1000;
          }
        }
        return horiz ? item.other.cy : item.other.cx;
      };
      list.sort((p, q) => {
        const cDiff = sortCoord(p) - sortCoord(q);
        if (Math.abs(cDiff) > 1) return cDiff;
        const pTan = (p.vt.bowDir && p.vt.bowOffset) ? (horiz ? p.vt.bowDir[1] * p.vt.bowOffset : p.vt.bowDir[0] * p.vt.bowOffset) : 0;
        const qTan = (q.vt.bowDir && q.vt.bowOffset) ? (horiz ? q.vt.bowDir[1] * q.vt.bowOffset : q.vt.bowDir[0] * q.vt.bowOffset) : 0;
        return pTan - qTan || p.idx - q.idx;
      });
      const sz = list.length;
      const span = horiz ? b.h : b.w;
      const wideGap = list.some((it) => isStackedBidi(it.vt)) ? 2.5 * ST.PORT_GAP : ST.PORT_GAP;
      const spacing = canSpread && sz > 1 ? Math.min(wideGap, Math.max(4, (span - 2 * ST.PORT_MARGIN) / (sz - 1))) : (sz > 1 ? 4 : 0);
      list.forEach((item, q) => {
        const off = (q - (sz - 1) / 2) * spacing;
        const pt = sidePt(b, side, off);
        if (item.isStart) item.vt.p0 = pt;
        else item.vt.p3 = pt;
      });
    });
  };

  assignSlots();

  const makeCurve = (p0, sa, k1, p3, sb, k2, bowDir, bowOffset) => {
    let c1x = p0[0] + NX[sa] * k1;
    let c1y = p0[1] + NY[sa] * k1;
    let c2x = p3[0] + NX[sb] * k2;
    let c2y = p3[1] + NY[sb] * k2;
    if (bowOffset && bowDir) {
      c1x += bowDir[0] * bowOffset;
      c1y += bowDir[1] * bowOffset;
      c2x += bowDir[0] * bowOffset;
      c2y += bowDir[1] * bowOffset;
    }
    return {
      sx: stDec(p0[0]),
      sy: stDec(p0[1]),
      c1x: stDec(c1x),
      c1y: stDec(c1y),
      c2x: stDec(c2x),
      c2y: stDec(c2y),
      ex: stDec(p3[0]),
      ey: stDec(p3[1])
    };
  };

  const countHits = (pts, obs) => {
    let hits = 0;
    for (let i = 0; i < obs.length; i++) {
      const b = obs[i];
      const grown = { x: b.x - ST.CLEAR / 2, y: b.y - ST.CLEAR / 2, w: b.w + ST.CLEAR, h: b.h + ST.CLEAR };
      if (stPolyHitsBox(pts, grown)) hits++;
    }
    return hits;
  };

  const countRawHits = (pts, obs) => {
    let hits = 0;
    for (let i = 0; i < obs.length; i++) {
      if (stPolyHitsBox(pts, obs[i])) hits++;
    }
    return hits;
  };

  const defaultK = (vt) => {
    const dist = Math.hypot(vt.p3[0] - vt.p0[0], vt.p3[1] - vt.p0[1]);
    const minK = Math.min(48, dist * 0.38);
    if (isStackedBidi(vt)) {
      const kBidi = Math.max(36, dist * 0.42);
      return [kBidi, kBidi];
    }
    if ((vt.sa < 2) !== (vt.sb < 2)) {
      const hx = Math.abs(vt.p3[0] - vt.p0[0]), vy = Math.abs(vt.p3[1] - vt.p0[1]);
      const b1 = vt.sa < 2 ? hx : vy, b2 = vt.sb < 2 ? hx : vy;
      if (dist > 280) {
        const arch = Math.min(165, Math.max(36, dist * 0.14));
        const kOrtho = (b) => (b > dist * 0.55
          ? stClamp(Math.max(b * 0.45, dist * 0.38), minK, Math.max(240, dist * 0.45))
          : stClamp(Math.max(b * 0.45, Math.min(b * 0.85, arch)), minK, Math.max(240, b * 0.85)));
        return [kOrtho(b1), kOrtho(b2)];
      }
      return [stClamp(b1 * 0.65, minK, 240), stClamp(b2 * 0.65, minK, 240)];
    }
    if (vt.sa === vt.sb) {
      const arch = Math.min(165, Math.max(36, dist * 0.14));
      const kArch = Math.max(minK, arch);
      return [kArch, kArch];
    }
    // A steep S-curve between facing sides keeps short handles, so it turns down at once and stays off nearby lines.
    if ((vt.sa < 2) === (vt.sb < 2) && vt.sa !== vt.sb && (vt.sa < 2) &&
        Math.abs(vt.p3[1] - vt.p0[1]) > 2.5 * Math.abs(vt.p3[0] - vt.p0[0])) {
      return [minK, minK];
    }
    if (dist > 280) {
      const kLong = stClamp(dist * 0.40, minK, Math.max(ST.CTRL_MAX, dist * 0.45));
      return [kLong, kLong];
    }
    const kDef = stClamp(dist * 0.40, minK, ST.CTRL_MAX);
    return [kDef, kDef];
  };

  // Build initial curves and route around obstacles / back-edges cleanly.
  regularEdges.forEach((vt) => {
    const [k1, k2] = defaultK(vt);
    vt.curve = makeCurve(vt.p0, vt.sa, k1, vt.p3, vt.sb, k2, vt.bowDir, vt.bowOffset);
    const s = stSampleBezier(vt.curve);
    vt.points = s.pts;
    vt.bb = s.bb;
  });

  // Search clean detour routes for curves that hit an obstacle or back-edges spanning intermediate nodes.
  const placedBackSides = new Map(); // track back-edge side channels to avoid stacking
  const resolveDetour = (vt, vi, useExactPorts, onlyIfHits, forCrossing) => {
    const A = boxes.get(vt.fromId), B = boxes.get(vt.toId);
    const hits0 = countHits(vt.points, vt.obs);
    let cross0 = 0;
    if (forCrossing) {
      for (let oj = 0; oj < regularEdges.length; oj++) {
        if (oj === vi) continue;
        if (stPolyCross(vt.points, vt.bb, regularEdges[oj].points, regularEdges[oj].bb)) cross0++;
      }
      if (cross0 === 0) return false;
    }
    const hasBetween = !onlyIfHits && !forCrossing && vt.isBack && vt.sameBand && vt.obs.some((b) => (
      isTB ? (b.cy > Math.min(A.cy, B.cy) && b.cy < Math.max(A.cy, B.cy) && Math.abs(b.cx - (A.cx + B.cx) / 2) <= Math.max(A.w, B.w, b.w))
           : (b.cx > Math.min(A.cx, B.cx) && b.cx < Math.max(A.cx, B.cx) && Math.abs(b.cy - (A.cy + B.cy) / 2) <= Math.max(A.h, B.h, b.h))
    ));
    if (!forCrossing && hits0 === 0 && !hasBetween) return false;

    const sidePairs = [];
    if (vt.sameBand && !forCrossing) {
      const archSides = vt.isBack ? (isTB ? [0, 1] : [2, 3]) : (isTB ? [1, 0] : [3, 2]);
      archSides.forEach((s) => sidePairs.push([s, s, 0]));
    }
    for (let sa = 0; sa < 4; sa++) {
      for (let sb = 0; sb < 4; sb++) {
        if (sidePairs.some((p) => p[0] === sa && p[1] === sb)) continue;
        const pen = (sa === vt.sa ? 0 : 1) + (sb === vt.sb ? 0 : 1);
        sidePairs.push([sa, sb, pen + ((vt.isBack && vt.sameBand) ? 2 : 0)]);
      }
    }

    let envMinY = Math.min(A.y, B.y), envMaxY = Math.max(A.y + A.h, B.y + B.h);
    let envMinX = Math.min(A.x, B.x), envMaxX = Math.max(A.x + A.w, B.x + B.w);
    vt.obs.forEach((b) => {
      if (b.x + b.w >= envMinX - 24 && b.x <= envMaxX + 24 && b.y + b.h >= envMinY - 24 && b.y <= envMaxY + 24) {
        envMinX = Math.min(envMinX, b.x);
        envMaxX = Math.max(envMaxX, b.x + b.w);
        envMinY = Math.min(envMinY, b.y);
        envMaxY = Math.max(envMaxY, b.y + b.h);
      }
    });

    const dx0 = B.cx - A.cx, dy0 = B.cy - A.cy, len0 = Math.hypot(dx0, dy0) || 1;
    const defBowDir = vt.bowDir || [-dy0 / len0, dx0 / len0];

    let best = null;
    for (let sp = 0; sp < sidePairs.length; sp++) {
      const [sa, sb, pen] = sidePairs[sp];
      const p0 = (useExactPorts && sa === vt.sa) ? vt.p0 : compAnchorPt(A, sa, B);
      const p3 = (useExactPorts && sb === vt.sb) ? vt.p3 : compAnchorPt(B, sb, A);
      const dist = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]);
      const minK = Math.min(48, dist * 0.38);
      const kDef = dist > 280
        ? stClamp(dist * 0.40, minK, Math.max(ST.CTRL_MAX, dist * 0.45))
        : stClamp(dist * 0.40, minK, ST.CTRL_MAX);
      const kPairs = [];

      if (sa === sb) {
        const horiz = sa < 2;
        const dirSign = (sa === 0 || sa === 2) ? 1 : -1;
        const envEdge = sa === 0 ? envMaxX : sa === 1 ? envMinX : sa === 2 ? envMaxY : envMinY;
        const backChannelCount = placedBackSides.get(sa) || 0;
        const chanOff = vt.isBack ? backChannelCount * 28 : 0;
        const arch = Math.min(165, Math.max(36, dist * 0.14));
        const baseD = dist > 280 ? Math.max(44, Math.round(arch)) : 44;
        const dList = [];
        [baseD, 76, 112, 156, 220, 300].forEach((d) => {
          const val = (d < baseD ? baseD : d) + chanOff;
          if (!dList.includes(val)) dList.push(val);
        });
        dList.forEach((d) => {
          const target = envEdge + dirSign * d;
          const k1 = Math.max(minK, 36, Math.abs(target - (horiz ? p0[0] : p0[1])));
          const k2 = Math.max(minK, 36, Math.abs(target - (horiz ? p3[0] : p3[1])));
          kPairs.push([k1, k2, 0]);
        });
      } else if ((sa < 2) !== (sb < 2)) {
        const hx = Math.abs(p3[0] - p0[0]), vy = Math.abs(p3[1] - p0[1]);
        const b1 = sa < 2 ? hx : vy, b2 = sb < 2 ? hx : vy;
        const kFloor = Math.max(minK, 36);
        const kCeil = Math.max(420, dist * 0.45);
        if (dist > 280) {
          const arch = Math.min(165, Math.max(36, dist * 0.14));
          const kLong1 = stClamp(Math.max(b1 * 0.45, Math.min(b1 * 0.85, Math.max(dist * 0.38, arch))), kFloor, kCeil);
          const kLong2 = stClamp(Math.max(b2 * 0.45, Math.min(b2 * 0.85, Math.max(dist * 0.38, arch))), kFloor, kCeil);
          kPairs.push([kLong1, kLong2, 0]);
        }
        [[0.65, 0.65], [0.45, 0.45], [0.95, 0.45], [0.45, 0.95], [1.2, 1.2], [0.65, 0.36], [0.36, 0.65], [0.45, 0.28], [0.28, 0.45]].forEach(([f1, f2]) => {
          kPairs.push([stClamp(b1 * f1, kFloor, kCeil), stClamp(b2 * f2, kFloor, kCeil), 0]);
        });
        [60, -60, 110, -110].forEach((bw) => {
          kPairs.push([stClamp(b1 * 0.65, kFloor, kCeil), stClamp(b2 * 0.65, kFloor, kCeil), bw]);
        });
      } else {
        const baseBow = (sa === vt.sa && sb === vt.sb) ? (vt.bowOffset || 0) : 0;
        const bows = baseBow ? [baseBow, baseBow * 1.6, baseBow * 2.4, -baseBow * 1.6] : [0, 56, -56, 92, -92, 140, -140];
        bows.forEach((bw) => {
          kPairs.push([kDef, kDef, bw]);
        });
        kPairs.push([Math.max(minK, kDef * 1.4), Math.max(minK, kDef * 1.4), baseBow]);
      }

      for (let kp = 0; kp < kPairs.length; kp++) {
        const [k1, k2, useBow] = kPairs[kp];
        const bowDir = useBow ? defBowDir : null;
        const c = makeCurve(p0, sa, k1, p3, sb, k2, bowDir, useBow);
        const s = stSampleBezier(c);
        const h = countHits(s.pts, vt.obs);
        if (best && h > best.h) continue;
        let cross = 0;
        for (let oj = 0; oj < regularEdges.length; oj++) {
          if (oj === vi) continue;
          if (stPolyCross(s.pts, s.bb, regularEdges[oj].points, regularEdges[oj].bb)) cross++;
        }
        const len = Math.hypot(c.c1x - c.sx, c.c1y - c.sy) + Math.hypot(c.c2x - c.c1x, c.c2y - c.c1y) + Math.hypot(c.ex - c.c2x, c.ey - c.c2y);
        const better = !best || h < best.h || (h === best.h && (
          cross < best.cross || (cross === best.cross && (pen < best.pen || (pen === best.pen && len < best.len)))
        ));
        if (better) {
          best = { sa, sb, k1, k2, useBow, bowDir, c, s, h, cross, pen, len };
          if (h === 0 && cross === 0 && pen === 0 && kp === 0) break;
        }
      }
      if (best && best.h === 0 && best.cross === 0 && best.pen === 0) break;
    }

    const accept = forCrossing
      ? (best && best.h <= hits0 && best.cross < cross0)
      : (best && (best.h < hits0 || (hits0 === 0 && hasBetween && best.h === 0)));

    if (accept) {
      const chg = best.sa !== vt.sa || best.sb !== vt.sb;
      vt.sa = best.sa;
      vt.sb = best.sb;
      vt.customK = [best.k1, best.k2];
      vt.customBow = best.useBow;
      if (best.bowDir) vt.bowDir = best.bowDir;
      vt.curve = best.c;
      vt.points = best.s.pts;
      vt.bb = best.s.bb;
      if (vt.isBack && best.sa === best.sb) {
        placedBackSides.set(best.sa, (placedBackSides.get(best.sa) || 0) + 1);
      }
      return chg;
    }
    return false;
  };

  let sidesChanged = false;
  regularEdges.forEach((vt, vi) => {
    if (resolveDetour(vt, vi, false, false, false)) sidesChanged = true;
  });

  if (sidesChanged) {
    assignSlots();
    regularEdges.forEach((vt) => {
      const [defK1, defK2] = defaultK(vt);
      const dist = Math.hypot(vt.p3[0] - vt.p0[0], vt.p3[1] - vt.p0[1]);
      const minK = Math.min(48, dist * 0.38);
      const k1 = vt.customK ? Math.max(minK, vt.customK[0]) : defK1;
      const k2 = vt.customK ? Math.max(minK, vt.customK[1]) : defK2;
      const bow = vt.customBow !== undefined ? vt.customBow : vt.bowOffset;
      vt.curve = makeCurve(vt.p0, vt.sa, k1, vt.p3, vt.sb, k2, vt.bowDir, bow);
      const s = stSampleBezier(vt.curve);
      vt.points = s.pts;
      vt.bb = s.bb;
    });
    // Refine any curve whose slot shift created a grazing hit.
    regularEdges.forEach((vt, vi) => {
      if (countHits(vt.points, vt.obs) > 0) {
        resolveDetour(vt, vi, true, true, false);
      }
    });
  }

  // Polish any remaining curve that crosses another curve without introducing node hits.
  let polishChanged = false;
  regularEdges.forEach((vt, vi) => {
    if (resolveDetour(vt, vi, true, true, true)) polishChanged = true;
  });
  if (polishChanged) {
    assignSlots();
    regularEdges.forEach((vt) => {
      const [defK1, defK2] = defaultK(vt);
      const dist = Math.hypot(vt.p3[0] - vt.p0[0], vt.p3[1] - vt.p0[1]);
      const minK = Math.min(48, dist * 0.38);
      const k1 = vt.customK ? Math.max(minK, vt.customK[0]) : defK1;
      const k2 = vt.customK ? Math.max(minK, vt.customK[1]) : defK2;
      const bow = vt.customBow !== undefined ? vt.customBow : vt.bowOffset;
      vt.curve = makeCurve(vt.p0, vt.sa, k1, vt.p3, vt.sb, k2, vt.bowDir, bow);
      const s = stSampleBezier(vt.curve);
      vt.points = s.pts;
      vt.bb = s.bb;
    });
  }

  // Self-loops: placed on the clearest free side (top or bottom in LR, right or left in TB).
  selfBuckets.forEach((list, nodeId) => {
    const b = boxes.get(nodeId);
    const sSide = selfSideOf(nodeId);
    list.forEach((vt, k) => {
      const loopDist = ST.SELF_LOOP_R + k * ST.SELF_LOOP_STEP;
      vt.selfSide = sSide;
      if (sSide === 0 || sSide === 1) {
        const sign = sSide === 0 ? 1 : -1;
        const span = Math.min(18, b.h * 0.28);
        const sy = b.cy - span;
        const ey = b.cy + span;
        const sx = sSide === 0 ? (b.x + b.w) : b.x;
        const ex = sx;
        vt.curve = {
          sx: stDec(sx),
          sy: stDec(sy),
          c1x: stDec(sx + sign * loopDist),
          c1y: stDec(sy - 16 - k * 8),
          c2x: stDec(ex + sign * loopDist),
          c2y: stDec(ey + 16 + k * 8),
          ex: stDec(ex),
          ey: stDec(ey)
        };
      } else {
        const sign = sSide === 2 ? 1 : -1;
        const span = Math.min(20, b.w * 0.25);
        const sx = b.cx - span;
        const ex = b.cx + span;
        const sy = sSide === 2 ? (b.y + b.h) : b.y;
        const ey = sy;
        vt.curve = {
          sx: stDec(sx),
          sy: stDec(sy),
          c1x: stDec(sx - 16 - k * 8),
          c1y: stDec(sy + sign * loopDist),
          c2x: stDec(ex + 16 + k * 8),
          c2y: stDec(ey + sign * loopDist),
          ex: stDec(ex),
          ey: stDec(ey)
        };
      }
      const s = stSampleBezier(vt.curve);
      vt.points = s.pts;
      vt.bb = s.bb;
    });
  });

  // Write curve and points back to transition objects.
  m.visTrans.forEach((vt) => {
    vt.ref.curve = vt.curve;
    vt.ref.points = vt.points;
  });

  // Build obstacle list for label placement: all leaf/collapsed boxes + header strips of expanded composites.
  const labelObstacles = [];
  visNodes.forEach((n) => {
    if (n.kind === 'composite' && n.ref.collapsed !== true) {
      labelObstacles.push({ x: n.ref.x, y: n.ref.y, w: n.w, h: ST.COMP_HEADER_H });
    } else {
      labelObstacles.push({ x: n.ref.x, y: n.ref.y, w: n.w, h: n.h });
    }
  });

  const placedLabels = [];
  const placeLabel = (vt, skipEntry) => {
    const lm = vt.lm;
    if (!lm) return 0;
    const c = vt.curve;
    let best = null;

    if (vt.self) {
      const peak = stEvalBezier(c, 0.5);
      const sSide = vt.selfSide != null ? vt.selfSide : (isTB ? 0 : 3);
      const candOffsets = sSide === 0
        ? [[lm.w / 2 + 8, 0], [lm.w / 2 + 12, -22], [lm.w / 2 + 12, 22], [lm.w / 2 + 24, 0], [0, -(lm.h + 20)], [0, lm.h + 20]]
        : sSide === 1
        ? [[-(lm.w / 2 + 8), 0], [-(lm.w / 2 + 12), -22], [-(lm.w / 2 + 12), 22], [-(lm.w / 2 + 24), 0], [0, -(lm.h + 20)], [0, lm.h + 20]]
        : sSide === 2
        ? [[0, lm.h / 2 + 6], [-24, lm.h / 2 + 8], [24, lm.h / 2 + 8], [0, lm.h / 2 + 22], [-48, 0], [48, 0], [0, -(lm.h + 18)]]
        : [[0, -(lm.h / 2 + 6)], [-24, -(lm.h / 2 + 8)], [24, -(lm.h / 2 + 8)], [0, -(lm.h / 2 + 22)], [-48, 0], [48, 0], [0, lm.h + 18]];
      for (let i = 0; i < candOffsets.length; i++) {
        const [ox, oy] = candOffsets[i];
        const box = {
          x: stRound(peak[0] + ox - lm.w / 2),
          y: stRound(peak[1] + oy - lm.h / 2),
          w: lm.w,
          h: lm.h,
          lines: lm.lines
        };
        let s = i * 4;
        if (labelObstacles.some((ob) => stOverlapsRect(box, ob, 4))) s += 2000;
        if (placedLabels.some((pl) => pl !== skipEntry && stOverlapsRect(box, pl.box, 4))) s += 1000;
        if (!best || s < best.s) best = { box, s };
        if (s === 0) break;
      }
      vt.ref.labelBox = best.box;
      return best.s;
    }

    const uList = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74];
    // For bowed edges, prefer placing label slightly outside the curve apex first.
    const bowRaw = vt.bowOffset ? Math.sign(vt.bowOffset) : 0;

    for (let ui = 0; ui < uList.length; ui++) {
      const u = uList[ui];
      const mid = stEvalBezier(c, u);
      const p0 = stEvalBezier(c, Math.max(0, u - 0.02));
      const p1 = stEvalBezier(c, Math.min(1, u + 0.02));
      const tx = p1[0] - p0[0], ty = p1[1] - p0[1];
      const tl = Math.hypot(tx, ty) || 1;
      const nrm = [-ty / tl, tx / tl];
      // The bow side is fixed in space, so the outward sign flips with the travel direction.
      const bowSign = bowRaw !== 0 ? (Math.sign(vt.bowDir[0] * nrm[0] + vt.bowDir[1] * nrm[1]) || 1) * bowRaw : 0;
      const clear = bowSign * (Math.abs(nrm[0]) * lm.w / 2 + Math.abs(nrm[1]) * lm.h / 2 + 6);
      const oList = bowSign !== 0
        ? [clear, 0, bowSign * 14, bowSign * 26, -bowSign * 14, bowSign * 38, -bowSign * 26, 50, -50]
        : [0, -14, 14, -26, 26, -38, 38, -52, 52];

      for (let oi = 0; oi < oList.length; oi++) {
        const o = oList[oi];
        const box = {
          x: stRound(mid[0] + nrm[0] * o - lm.w / 2),
          y: stRound(mid[1] + nrm[1] * o - lm.h / 2),
          w: lm.w,
          h: lm.h,
          lines: lm.lines
        };
        // A bowed edge tries its candidates in list order (outward first), so the offset itself costs nothing.
        let s = (bowSign !== 0 ? 0 : Math.abs(o) * 0.1) + Math.abs(u - 0.5) * 20;
        if (labelObstacles.some((ob) => stOverlapsRect(box, ob, 4))) s += 2000;
        if (placedLabels.some((pl) => pl !== skipEntry && stOverlapsRect(box, pl.box, 4))) s += 1000;
        if (!best || s < best.s) best = { box, s };
        if (s === 0) {
          vt.ref.labelBox = box;
          return 0;
        }
      }
    }
    vt.ref.labelBox = best.box;
    return best.s;
  };

  m.visTrans.forEach((vt) => {
    if (!vt.lm) return;
    const s = placeLabel(vt, null);
    placedLabels.push({ vt, box: vt.ref.labelBox, s });
  });
  placedLabels.forEach((entry) => {
    if (entry.s >= 1000) {
      entry.s = placeLabel(entry.vt, entry);
      entry.box = entry.vt.ref.labelBox;
    }
  });

  // Compute crossings and hits metrics.
  let crossings = 0;
  for (let i = 0; i < regularEdges.length; i++) {
    for (let j = i + 1; j < regularEdges.length; j++) {
      if (stPolyCross(regularEdges[i].points, regularEdges[i].bb, regularEdges[j].points, regularEdges[j].bb)) {
        crossings++;
      }
    }
  }
  let hits = 0;
  regularEdges.forEach((vt) => {
    hits += countRawHits(vt.points, vt.obs);
  });

  // Compute overall bounds.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (x, y) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  visNodes.forEach((n) => {
    grow(n.ref.x, n.ref.y);
    grow(n.ref.x + n.w, n.ref.y + n.h);
  });
  m.visTrans.forEach((vt) => {
    grow(vt.bb[0], vt.bb[1]);
    grow(vt.bb[2], vt.bb[3]);
    if (vt.ref.labelBox) {
      grow(vt.ref.labelBox.x, vt.ref.labelBox.y);
      grow(vt.ref.labelBox.x + vt.ref.labelBox.w, vt.ref.labelBox.y + vt.ref.labelBox.h);
    }
  });

  return { crossings, hits, minX, minY, maxX, maxY };
}

function stShiftAll(m, dx, dy) {
  if (!dx && !dy) return;
  m.nodes.forEach((n) => {
    if (n.vis && stNum(n.ref.x) && stNum(n.ref.y)) {
      n.ref.x = stRound(n.ref.x + dx);
      n.ref.y = stRound(n.ref.y + dy);
    }
  });
  m.visTrans.forEach((vt) => {
    const c = vt.ref.curve;
    if (c) {
      c.sx = stDec(c.sx + dx);
      c.sy = stDec(c.sy + dy);
      c.c1x = stDec(c.c1x + dx);
      c.c1y = stDec(c.c1y + dy);
      c.c2x = stDec(c.c2x + dx);
      c.c2y = stDec(c.c2y + dy);
      c.ex = stDec(c.ex + dx);
      c.ey = stDec(c.ey + dy);
    }
    if (vt.ref.points) {
      vt.ref.points = vt.ref.points.map((p) => [stDec(p[0] + dx), stDec(p[1] + dy)]);
    }
    if (vt.ref.labelBox) {
      vt.ref.labelBox.x = stRound(vt.ref.labelBox.x + dx);
      vt.ref.labelBox.y = stRound(vt.ref.labelBox.y + dy);
    }
  });
}

function layoutDiagram(data) {
  const m = stBuildModel(data);
  if (!m.nodes.length) {
    data.canvas = { width: 0, height: 0, crossings: 0, hits: 0 };
    return data;
  }
  stLayoutContainer(m, null);
  m.roots.forEach((r) => {
    if (r.vis) stAssignAbs(r, ST.MARGIN + r.rx, ST.MARGIN + r.ry);
  });
  const res = stRouteAll(m);
  if (Number.isFinite(res.minX) && (res.minX < ST.MARGIN || res.minY < ST.MARGIN)) {
    const dx = res.minX < ST.MARGIN ? stRound(ST.MARGIN - res.minX) : 0;
    const dy = res.minY < ST.MARGIN ? stRound(ST.MARGIN - res.minY) : 0;
    stShiftAll(m, dx, dy);
    res.maxX += dx;
    res.maxY += dy;
  }
  data.canvas = {
    width: Number.isFinite(res.maxX) ? stRound(res.maxX + ST.MARGIN) : 0,
    height: Number.isFinite(res.maxY) ? stRound(res.maxY + ST.MARGIN) : 0,
    crossings: res.crossings,
    hits: res.hits
  };
  return data;
}

function routeDiagram(data) {
  const m = stBuildModel(data);
  if (!m.nodes.length) {
    data.canvas = { width: 0, height: 0, crossings: 0, hits: 0 };
    return data;
  }
  const leaves = m.nodes.filter((n) => n.vis && (n.kind !== 'composite' || n.ref.collapsed === true));
  const anyPlaced = leaves.some((n) => stNum(n.ref.x) && stNum(n.ref.y));
  if (!anyPlaced) return layoutDiagram(data);

  // Fill any unpositioned visible leaf/collapsed node beside existing ones.
  let maxRight = ST.MARGIN;
  let baseY = ST.MARGIN;
  leaves.forEach((n) => {
    if (stNum(n.ref.x) && stNum(n.ref.y)) {
      maxRight = Math.max(maxRight, n.ref.x + n.w + ST.NODE_GAP);
      baseY = Math.min(baseY === ST.MARGIN ? n.ref.y : baseY, n.ref.y);
    }
  });
  leaves.forEach((n) => {
    if (!stNum(n.ref.x) || !stNum(n.ref.y)) {
      n.ref.x = stRound(maxRight);
      n.ref.y = stRound(baseY);
      maxRight += n.w + ST.NODE_GAP;
    }
    n.ref.w = n.w;
    n.ref.h = n.h;
  });

  stRefitComposites(m);
  const res = stRouteAll(m);
  data.canvas = {
    width: Number.isFinite(res.maxX) ? stRound(Math.max(0, res.maxX) + ST.MARGIN) : 0,
    height: Number.isFinite(res.maxY) ? stRound(Math.max(0, res.maxY) + ST.MARGIN) : 0,
    crossings: res.crossings,
    hits: res.hits
  };
  return data;
}
