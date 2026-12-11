// Use case layout engine. Pure JS, no DOM. Run by the page (Tidy, edits, saved-page routes) and by
// scripts/run_engine.mjs (--layout), so both use this one implementation. Plan: dev/plans/plan-usecase.md.
//
// Input:  title?, subjects?[{id,name,collapsed?}], actors[{id,name,kind?,side?,parent?}],
//         useCases[{id,name,subject?,color?,level?,extensionPoints?,parent?}],
//         links[{id,type: association|include|extend, from, to, condition?}]
// Output (derived, written in place; units are canvas px, top-left origin):
//         actors[].x,y,w,h,_side,_figW,_figH   the whole actor (round avatar, name and keyword below); _figW/_figH = the avatar
//                                              (a circle at the top centre of the actor, for every kind)
//         useCases[].x,y,w,h,_lines,_compH,_hidden   ellipse box (compartment included), name wrapped to <= 2 lines,
//                                              extension-points compartment height, true inside a collapsed subject (w = h = 0)
//         subjects[].x,y,w,h,_titleH           boundary box (data._subjects for an implicit `_main` subject); subjects[].fw,fh (saved,
//                                              set by dragging the frame's corner) are a minimum width and height
//         links[].points,labelBox,_hidden      2 points straight, 3 points a quadratic curve (middle = control); [] when hidden
//         data._parents[{from,to,kind,points}] one line per `parent` (to = the parent, the triangle sits at the last point)
//         data.canvas {width,height,crossings,hits}
// layoutDiagram(data): full layout. routeDiagram(data): keeps every x/y, recomputes the rest (lays out when one is missing).
// Deterministic: no randomness, stable sorts.

const UC = {
  // text (widths only through TOKENS.font.metrics)
  CHAR_W: TOKENS.font.metrics.label, DETAIL_W: TOKENS.font.metrics.detail, TITLE_W: TOKENS.font.metrics.title,
  LABEL_W: TOKENS.font.metrics.edgeLabel, WRAP_W: TOKENS.font.metrics.edgeWrap,
  TEXT_H: 18, DETAIL_H: 16, LABEL_LINE_H: 16,
  // ellipse
  WRAP: 156, MIN_W: 128, MIN_H: 44, PAD_TXT: 14, GRID: 4,
  LEVEL_K: { summary: 1.14, user: 1, subfunction: 0.86 },
  COMP_PAD: 10,                                  // compartment: 3 * COMP_PAD + one DETAIL_H per extension point
  // actors
  AVATAR: 56, ACTOR_WRAP: 120, NAME_GAP: 8, CAPTION_H: 16, ACTOR_MIN_W: 72,   // every actor: a round avatar, name (and «system» / «time») below
  ACTOR_GAP_Y: 24, ACTOR_CHILD_GAP: 44, ACTOR_GAP: 96,
  // subjects
  TITLE_H: 36, TITLE_PAD_X: 44, EMPTY_W: 240, PAD_X: 28, PAD_Y: 20, SUBJ_GAP: 32, EMPTY_BODY: 56,
  // placement
  ROW_GAP: 10, CHILD_GAP: 22, GAP_MIN: 84, GAP_MAX: 200, GAP_MEET_MAX: 400, GAP_PER_LABEL: 28, MARGIN: 40, BUCKET: 24, SWEEPS: 12, PASSES: 4, SWAP_PASSES: 3,
  // lines and labels
  CLEAR: 4, LABEL_GAP: 12, LABEL_H: 22, LABEL_X: 12, CURVE_OFFS: [0, 28, -28, 56, -56, 90, -90, 130, -130, 180, -180, 240, -240],
  W_CROSS: 100, W_HIT: 250, W_LEN: 0.01
};

const ucGrid = (v) => Math.ceil(v / UC.GRID) * UC.GRID;
const ucTextW = (t, cw) => Math.ceil(String(t == null ? '' : t).length * cw);
const ucR1 = (v) => Math.round(v * 10) / 10;

// The name wrapped to at most two lines: one line when it fits UC.WRAP, else the word split with the narrowest widest line.
function ucWrap(text, cw, limit) {
  const s = String(text == null ? '' : text).trim().replace(/\s+/g, ' ');
  if (ucTextW(s, cw) <= limit) return [s];
  const words = s.split(' ');
  if (words.length < 2) return [s];
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
    const w = Math.max(a.length, b.length);
    if (!best || w < best.w) best = { w, lines: [a, b] };
  }
  return best.lines;
}

// ---------- model ----------

function ucModel(data) {
  const actors = data.actors || [], cases = data.useCases || [], links = data.links || [];
  let subjects = data.subjects && data.subjects.length ? data.subjects : null;
  if (subjects) delete data._subjects;
  else subjects = data._subjects = [{ id: '_main', name: data.title || '' }];
  const m = {
    data, actors, cases, links, subjects,
    actorBy: {}, caseBy: {}, pillBy: {}, nodeBy: {}, aIdx: {}, cIdx: {}, nIdx: {}, sIdx: {}, sz: {},
    pills: [], pillOf: {}, lFrom: new Map(), lTo: new Map(), linkHid: new Set(), visLinks: []
  };
  actors.forEach((a, i) => { m.actorBy[a.id] = a; m.aIdx[a.id] = i; });
  cases.forEach((c, i) => { m.caseBy[c.id] = c; m.nodeBy[c.id] = c; m.cIdx[c.id] = i; m.nIdx[c.id] = i; });
  subjects.forEach((s, i) => { m.sIdx[s.id] = i; });
  m.si = {};                                        // case id -> subject index (unknown or missing: the first)
  cases.forEach((c) => { m.si[c.id] = m.sIdx[c.subject] !== undefined ? m.sIdx[c.subject] : 0; });
  m.subj = subjects.map((s, i) => ({ s, i, collapsed: s.collapsed === true, cases: [], pills: [], nodes: [] }));
  cases.forEach((c) => m.subj[m.si[c.id]].cases.push(c));
  m.hidden = {};
  cases.forEach((c) => { m.hidden[c.id] = m.subj[m.si[c.id]].collapsed; });

  // Clear any transient overrides from a previous group-collapse pass
  links.forEach((l) => { delete l._hidden; delete l._effFrom; delete l._effTo; delete l._from; delete l._to; });
  const rawCollapsed = data._collapsedGroups;
  const collapsedSet = rawCollapsed
    ? (rawCollapsed instanceof Set ? rawCollapsed : new Set(rawCollapsed))
    : null;
  const prevPillPos = {};
  if (Array.isArray(data._groupPills)) {
    data._groupPills.forEach((p) => {
      if (p && p.id && typeof p.x === 'number' && isFinite(p.x) && typeof p.y === 'number' && isFinite(p.y)) {
        prevPillPos[p.id] = { x: p.x, y: p.y };
      }
    });
  }
  if (collapsedSet && collapsedSet.size > 0) {
    m.subj.forEach((sj) => {
      if (sj.collapsed) return;
      const byColor = new Map();
      sj.cases.forEach((c) => {
        if (m.hidden[c.id] || c.color == null) return;
        const key = sj.s.id + '::' + c.color;
        if (!collapsedSet.has(key)) return;
        if (!byColor.has(c.color)) byColor.set(c.color, []);
        byColor.get(c.color).push(c);
      });
      byColor.forEach((members, color) => {
        if (members.length < 2) return;
        members.forEach((u) => { m.hidden[u.id] = true; });
        const ck = data.colorKey && data.colorKey[color];
        const pid = '__grp__' + sj.s.id + '__' + color;
        const pill = {
          id: pid,
          name: (ck || ('Group ' + String(color).slice(1))) + ' (' + members.length + ')',
          subject: sj.s.id,
          color,
          _isGroupPill: true,
          _groupKey: sj.s.id + '::' + color,
          _memberIds: members.map((u) => u.id),
          _count: members.length
        };
        if (prevPillPos[pid]) { pill.x = prevPillPos[pid].x; pill.y = prevPillPos[pid].y; }
        m.pills.push(pill);
        m.pillBy[pid] = pill;
        m.nodeBy[pid] = pill;
        m.nIdx[pid] = cases.length + m.pills.length - 1;
        m.si[pid] = sj.i;
        m.hidden[pid] = false;
        sj.pills.push(pill);
        members.forEach((u) => { m.pillOf[u.id] = pid; });
      });
    });
  }
  m.subj.forEach((sj) => { sj.nodes = sj.cases.concat(sj.pills); });
  m.caseNodes = cases.concat(m.pills);
  if (m.pills.length > 0) {
    delete data._groupPills;
    data._groupPills = m.pills;
  } else {
    delete data._groupPills;
    Object.defineProperty(data, '_groupPills', { value: [], writable: true, configurable: true, enumerable: false });
  }

  m.links = links.filter((l) => (m.actorBy[l.from] || m.caseBy[l.from]) && (m.actorBy[l.to] || m.caseBy[l.to]));
  const seenRedir = new Set();
  m.links.forEach((l) => {
    const ef = m.pillOf[l.from] || l.from;
    const et = m.pillOf[l.to] || l.to;
    m.lFrom.set(l, ef);
    m.lTo.set(l, et);
    const redir = ef !== l.from || et !== l.to;
    if (ef === et) {
      m.linkHid.add(l);
      l._hidden = true;
      l.points = [];
      return;
    }
    if (redir) {
      l._effFrom = ef;
      l._effTo = et;
      const key = `${l.type}\0${ef}\0${et}`;
      if (seenRedir.has(key)) {
        m.linkHid.add(l);
        l._hidden = true;
        l.points = [];
        return;
      }
      seenRedir.add(key);
    }
    m.visLinks.push({ l, lf: ef, lt: et });
  });

  m.colorRank = {};
  cases.forEach((c) => { if (c.color != null && m.colorRank[c.color] === undefined) m.colorRank[c.color] = Object.keys(m.colorRank).length; });
  // neighbours for the barycentre: actor <-> case, case <-> case through include and extend
  m.nbr = {};
  const add = (a, b) => { (m.nbr[a] = m.nbr[a] || []).push(b); (m.nbr[b] = m.nbr[b] || []).push(a); };
  m.links.forEach((l) => {
    if (m.linkHid.has(l)) return;
    const lf = m.lFrom.get(l), lt = m.lTo.get(l);
    if (lf === lt) return;
    const fa = !!m.actorBy[lf], ta = !!m.actorBy[lt];
    if (l.type === 'association' ? fa !== ta : (!fa && !ta)) add(lf, lt);
  });
  // a specialised use case is ordered next to its parent (it sits one column to the right of it)
  cases.forEach((c) => {
    if (!c.parent || c.parent === c.id || !m.caseBy[c.parent]) return;
    const cf = m.pillOf[c.id] || c.id, cp = m.pillOf[c.parent] || c.parent;
    if (cf !== cp && !m.hidden[cf] && !m.hidden[cp]) add(cf, cp);
  });
  ucSides(m);
  return m;
}

function ucRoot(by, id) {                           // top of a `parent` chain (cycle safe)
  let cur = by[id], n = 0;
  while (cur && cur.parent && by[cur.parent] && n++ < 50) cur = by[cur.parent];
  return cur;
}

function ucSides(m) {
  m.side = {};
  m.actors.forEach((a) => {
    const r = ucRoot(m.actorBy, a.id) || a;
    let side = r.side === 'left' || r.side === 'right' ? r.side : null;
    if (!side) {
      let starts = false, ends = false;
      // a root and its descendants decide together
      m.actors.forEach((b) => {
        if ((ucRoot(m.actorBy, b.id) || b) !== r) return;
        m.links.forEach((l) => { if (l.type === 'association') { if (l.from === b.id) starts = true; else if (l.to === b.id) ends = true; } });
      });
      side = !starts && ends ? 'right' : 'left';
    }
    m.side[a.id] = side;
    a._side = side;
  });
}

// ---------- sizes ----------

function ucSizes(m) {
  m.actors.forEach((a) => {
    const kind = a.kind === 'system' || a.kind === 'time' ? a.kind : 'human';
    const lines = ucWrap(a.name, UC.CHAR_W, UC.ACTOR_WRAP);
    a._lines = lines;
    const tw = Math.max(...lines.map((l) => ucTextW(l, UC.CHAR_W)));
    a.w = ucGrid(Math.max(UC.ACTOR_MIN_W, tw + 8));
    a.h = ucGrid(UC.AVATAR + UC.NAME_GAP + lines.length * UC.TEXT_H + (kind === 'human' ? 0 : UC.CAPTION_H));
    a._figW = UC.AVATAR; a._figH = UC.AVATAR;
    m.sz[a.id] = { w: a.w, h: a.h, anchor: UC.AVATAR / 2 };
  });
  m.caseNodes.forEach((c) => {
    if (m.hidden[c.id]) {
      c._lines = ucWrap(c.name, UC.CHAR_W, UC.WRAP); c._compH = 0; c._hidden = true; c.w = 0; c.h = 0;
      m.sz[c.id] = { w: 0, h: 0, anchor: 0 };
      return;
    }
    delete c._hidden;
    const lines = ucWrap(c.name, UC.CHAR_W, UC.WRAP);
    const tw = Math.max(...lines.map((l) => ucTextW(l, UC.CHAR_W)));
    const k = UC.LEVEL_K[c.level] || 1;
    // Every use case has the same corner radius _r, half a one-line height: a one-line use case is a pill, a taller one
    // (two lines, extension points) a rounded rectangle. The text needs the straight part plus a little of each end.
    const R = (UC.MIN_H * k) / 2;
    const h = (lines.length > 1 ? lines.length * UC.TEXT_H + 24 : UC.MIN_H) * k;
    let w = Math.max(UC.MIN_W * k, (tw + 2 * UC.PAD_TXT) * k + R);
    const pts = (c.extensionPoints || []).map(String);
    const compH = pts.length ? 2 * UC.COMP_PAD + pts.length * UC.DETAIL_H : 0;   // CSS pads the compartment COMP_PAD top and bottom
    if (pts.length) w = Math.max(w, Math.max(...pts.map((p) => ucTextW(p, UC.DETAIL_W))) + 2 * UC.PAD_TXT + R);
    c._lines = lines; c._compH = compH;
    c.w = ucGrid(w); c.h = ucGrid(h + compH); c._r = Math.min(R, c.h / 2, c.w / 2);
    m.sz[c.id] = { w: c.w, h: c.h, anchor: c.h / 2, r: c._r };
  });
}

// ---------- ranks and units ----------

function ucRanks(m) {
  m.rank = {};
  m.caseNodes.forEach((c) => { m.rank[c.id] = 0; });
  const same = (a, b) => m.si[a] === m.si[b] && !m.hidden[a] && !m.hidden[b] && m.nodeBy[a] && m.nodeBy[b];
  const cons = [];                                  // [lo, hi, delta]: rank[hi] >= rank[lo] + delta, delta 0 both ways
  m.links.forEach((l) => {
    if (m.linkHid.has(l)) return;
    const lf = m.lFrom.get(l), lt = m.lTo.get(l);
    if (!m.nodeBy[lf] || !m.nodeBy[lt] || !same(lf, lt) || lf === lt) return;
    if (l.type === 'include' && !m.pillBy[lt]) cons.push([lf, lt, 1]);
    else if (l.type === 'extend' && !m.pillBy[lf]) cons.push([lt, lf, 1]);
  });
  // a use case's specialisations sit one column to the right of it, like what it includes, so their lines are short
  // curves into its side rather than hooks around each other
  m.cases.forEach((c) => { if (c.parent && m.caseBy[c.parent] && same(c.id, c.parent)) cons.push([c.parent, c.id, 1]); });
  const n = m.caseNodes.length;
  for (let pass = 0, ch = true; ch && pass < n + 2; pass++) {
    ch = false;
    cons.forEach(([lo, hi, d]) => { if (m.rank[hi] < m.rank[lo] + d) { m.rank[hi] = m.rank[lo] + d; ch = true; } });
  }
  // a case only a right-side actor reaches (and nothing builds on) moves to the right-most column of its subject
  const succ = {}, grouped = {};
  cons.forEach(([lo, , d]) => { if (d === 1) succ[lo] = true; });
  m.cases.forEach((c) => { if (c.parent && m.caseBy[c.parent] && !m.hidden[c.id] && !m.hidden[c.parent]) { grouped[c.id] = true; grouped[c.parent] = true; } });
  m.subj.forEach((sj) => {
    if (sj.collapsed) return;
    const movable = [], rest = [];
    sj.nodes.forEach((c) => {
      if (m.hidden[c.id]) return;
      if (m.pillBy[c.id]) { rest.push(c); return; }
      const act = (m.nbr[c.id] || []).filter((id) => m.actorBy[id]);
      (act.length && act.every((id) => m.side[id] === 'right') && !succ[c.id] && !grouped[c.id] ? movable : rest).push(c);
    });
    if (!movable.length) return;
    const maxR = rest.length ? Math.max(...rest.map((c) => m.rank[c.id])) : -1;
    const target = rest.length ? Math.max(maxR, 1) : 0;
    movable.forEach((c) => { m.rank[c.id] = Math.max(m.rank[c.id], target); });
  });
  if (m.data._compact === true) {
    m.subj.forEach((sj) => {
      if (sj.collapsed) return;
      const r0 = sj.nodes.filter((c) => !m.hidden[c.id] && m.rank[c.id] === 0);
      if (r0.length <= 12) return;
      sj.nodes.forEach((c) => { if (!m.hidden[c.id] && m.rank[c.id] >= 1) m.rank[c.id] += 1; });
      const colored = r0.some((c) => c.color != null);
      const ordered = colored
        ? r0.slice().sort((a, b) => {
            const ca = a.color != null && m.colorRank[a.color] !== undefined ? m.colorRank[a.color] : 99;
            const cb = b.color != null && m.colorRank[b.color] !== undefined ? m.colorRank[b.color] : 99;
            return ca - cb || m.nIdx[a.id] - m.nIdx[b.id];
          })
        : r0;
      const len = ordered.length, mid = len / 2;
      let split = Math.ceil(mid);
      if (colored) {
        let bestB = -1, bestDist = Infinity;
        for (let i = 1; i < len; i++) {
          if (ordered[i - 1].color !== ordered[i].color) {
            const dist = Math.abs(i - mid);
            if (dist < bestDist) { bestDist = dist; bestB = i; }
          }
        }
        if (bestB > 0 && bestB >= Math.floor(len * 0.2) && bestB <= Math.ceil(len * 0.8)) split = bestB;
      }
      for (let i = split; i < len; i++) m.rank[ordered[i].id] = 1;
    });
  }
}

// units: a root and its `parent` descendants stacked below it
function ucUnits(m) {
  m.unit = {};                                      // root id -> {id, members:[{id,off,anch}], H, actor}
  m.unitOf = {};                                    // any id -> root id
  const build = (list, by, childGap, isActor, valid) => {
    const kids = {};
    list.forEach((x) => { if (x.parent && by[x.parent] && valid(x, by[x.parent])) (kids[x.parent] = kids[x.parent] || []).push(x); });
    const seen = {};
    const make = (root) => {
      const members = []; let off = 0;
      const walk = (x) => {
        if (seen[x.id]) return; seen[x.id] = true;
        const z = m.sz[x.id];
        members.push({ id: x.id, off, anch: z.anchor, h: z.h });
        off += z.h + childGap;
        (kids[x.id] || []).forEach(walk);
        m.unitOf[x.id] = root.id;
      };
      walk(root);
      const last = members[members.length - 1];
      m.unit[root.id] = { id: root.id, members, H: last.off + last.h, actor: isActor };
    };
    list.forEach((x) => { if (!(x.parent && by[x.parent] && valid(x, by[x.parent]))) make(x); });
    list.forEach((x) => { if (!seen[x.id]) make(x); });   // parent cycles
  };
  build(m.actors, m.actorBy, UC.ACTOR_CHILD_GAP, true, (x, p) => m.side[x.id] === m.side[p.id]);
  build(m.caseNodes, m.nodeBy, UC.CHILD_GAP, false, (x, p) => m.si[x.id] === m.si[p.id] && !m.hidden[x.id] && !m.hidden[p.id] && m.rank[x.id] === m.rank[p.id]);
}

// ---------- columns (x) ----------

function ucColumns(m) {
  // label widths between adjacent ranks widen the gap
  const lab = (l) => ucLabelLines(l).w;
  m.colX = []; m.cols = [];                         // colX[s][rank] = {x, w}
  let maxContent = 0, leftW = 0, rightW = 0;
  m.actors.forEach((a) => { if (m.side[a.id] === 'left') leftW = Math.max(leftW, a.w); else rightW = Math.max(rightW, a.w); });
  m.leftW = leftW; m.rightW = rightW;
  m.subj.forEach((sj) => {
    const ranks = {};
    sj.nodes.forEach((c) => { if (!m.hidden[c.id]) (ranks[m.rank[c.id]] = ranks[m.rank[c.id]] || []).push(c); });
    sj.ranks = Object.keys(ranks).map(Number).sort((a, b) => a - b);
    sj.rankCases = ranks;
    sj.colW = sj.ranks.map((r) => Math.max(...ranks[r].map((c) => c.w)));
    sj.gap = sj.ranks.map((r, k) => {
      if (k === sj.ranks.length - 1) return 0;
      let lw = 0, nl = 0;
      const meet = {};   // labels whose lines meet at one use case on either side of the gap need room one after another
      m.links.forEach((l) => {
        if (m.linkHid.has(l)) return;
        const lf = m.lFrom.get(l), lt = m.lTo.get(l);
        if ((l.type !== 'include' && l.type !== 'extend') || !m.nodeBy[lf] || !m.nodeBy[lt]) return;
        const rf = m.rank[lf], rt = m.rank[lt];
        if (m.si[lf] !== sj.i || m.si[lt] !== sj.i) return;
        if (Math.min(rf, rt) === r && Math.max(rf, rt) === sj.ranks[k + 1]) {
          lw = Math.max(lw, lab(l)); nl++;
          [lf, lt].forEach((id) => { (meet[id] = meet[id] || []).push(lab(l)); });
        }
      });
      const along = Math.max(0, ...Object.values(meet).filter((ws) => ws.length > 1).map((ws) => ws.reduce((a, b) => a + b, 0) + UC.LABEL_GAP * (ws.length + 1)));
      return Math.max(Math.min(UC.GAP_MAX, Math.max(UC.GAP_MIN, lw ? lw + 16 + UC.GAP_PER_LABEL * (nl - 1) : 0)), Math.min(UC.GAP_MEET_MAX, along));
    });
    // long or two-line labels of lines between use cases of one column pair need vertical room: a wider row gap
    let labH = 0;
    m.links.forEach((l) => {
      if (m.linkHid.has(l)) return;
      const lf = m.lFrom.get(l), lt = m.lTo.get(l);
      if ((l.type !== 'include' && l.type !== 'extend') || !m.nodeBy[lf] || !m.nodeBy[lt] || m.si[lf] !== sj.i || m.si[lt] !== sj.i) return;
      const t = ucLabelLines(l);
      if (t.h > UC.LABEL_H || t.w > UC.WRAP) labH = Math.max(labH, t.h);
    });
    sj.rowGap = labH ? UC.ROW_GAP + labH - UC.LABEL_H + UC.LABEL_GAP : UC.ROW_GAP;
    sj.content = sj.colW.reduce((s, w) => s + w, 0) + sj.gap.reduce((s, w) => s + w, 0);
    maxContent = Math.max(maxContent, sj.content);
  });
  const titleMin = Math.max(0, ...m.subj.map((sj) => ucTextW(sj.s.name, UC.TITLE_W) + UC.TITLE_PAD_X));
  const left = (leftW ? UC.MARGIN + leftW + UC.ACTOR_GAP : UC.MARGIN);
  const hasVis = m.subj.some((sj) => sj.ranks.length);
  m.W = Math.max(hasVis ? maxContent + 2 * UC.PAD_X : 0, titleMin);
  m.L = left;
  m.subj.forEach((sj) => {
    const out = [];
    // each subject keeps its own width: its columns are not stretched to the widest subject (left edges stay aligned)
    let x = m.L + UC.PAD_X;
    sj.ranks.forEach((r, k) => {
      out[r] = { x, w: sj.colW[k] };
      x += sj.colW[k] + sj.gap[k];
    });
    m.colX[sj.i] = out;
  });
  m.R = m.L + m.W;
  m.actors.forEach((a) => {
    a.x = m.side[a.id] === 'left' ? UC.MARGIN + Math.floor((leftW - a.w) / 2) : m.R + UC.ACTOR_GAP + Math.floor((rightW - a.w) / 2);
  });
  m.caseNodes.forEach((c) => {
    if (m.hidden[c.id]) { c.x = m.L; return; }
    const col = m.colX[m.si[c.id]][m.rank[c.id]];
    c.x = col.x + Math.floor((col.w - c.w) / 2);
  });
}

// ---------- link text ----------

function ucLabelLines(l) {
  if (l.type !== 'include' && l.type !== 'extend') return { lines: [], w: 0, h: 0 };
  const lines = ['«' + l.type + '»'];
  let w = ucTextW(lines[0], UC.LABEL_W);
  if (l.condition) {
    const cond = ucWrap('[' + l.condition + ']', UC.WRAP_W, 150);
    cond.forEach((s) => { lines.push(s); w = Math.max(w, ucTextW(s, UC.WRAP_W)); });
  }
  return { lines, w: w + 2 * UC.LABEL_X, h: lines.length > 1 ? UC.LABEL_H + (lines.length - 1) * UC.LABEL_LINE_H : UC.LABEL_H };
}

// ---------- geometry helpers ----------

// the item's box and anchor for a line: ellipse, actor (figure) or the title bar of a collapsed subject
function ucItem(m, id) {
  const a = m.actorBy[id];
  if (a) {
    const human = a.kind !== 'system' && a.kind !== 'time';
    const fw = a._figW, fh = a._figH;
    return { kind: 'actor', id, cx: a.x + a.w / 2, cy: a.y + m.sz[id].anchor, box: { x: a.x + (a.w - fw) / 2, y: a.y, w: fw, h: fh }, whole: { x: a.x, y: a.y, w: a.w, h: a.h }, human };
  }
  const c = m.nodeBy[id];
  if (!c) return null;
  if (m.hidden[id]) {
    const b = m.bars[m.si[id]];
    return { kind: 'bar', id, cx: b.x + b.w / 2, cy: b.y + b.h / 2, box: b, whole: b };
  }
  return { kind: 'case', id, cx: c.x + c.w / 2, cy: c.y + c.h / 2, a: c.w / 2, b: c.h / 2, r: c._r };
}

function ucClip(it, tx, ty, whole) {                // the point where the ray from the item's anchor toward (tx, ty) leaves it
  const dx = tx - it.cx, dy = ty - it.cy;
  if (!dx && !dy) return [it.cx, it.cy];
  if (it.kind === 'case') {                        // where the ray leaves the use case: bisect on the distance to its core
    const r = Math.min(it.r || Math.min(it.a, it.b), it.a, it.b), hx = it.a - r, hy = it.b - r;
    const cx0 = it.cx - hx, cy0 = it.cy - hy, cx1 = it.cx + hx, cy1 = it.cy + hy, r2 = r * r;
    const L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
    let lo = 0, hi = it.a + it.b;
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) * 0.5;
      const px = it.cx + ux * mid, py = it.cy + uy * mid;
      const ddx = px < cx0 ? cx0 - px : (px > cx1 ? px - cx1 : 0);
      const ddy = py < cy0 ? cy0 - py : (py > cy1 ? py - cy1 : 0);
      if (ddx * ddx + ddy * ddy < r2) lo = mid; else hi = mid;
    }
    return [it.cx + ux * lo, it.cy + uy * lo];
  }
  if (it.kind === 'actor' && !whole) {               // the avatar is a circle: end the line just off its rim
    const t = (it.box.w / 2 + 3) / Math.hypot(dx, dy);
    return [it.cx + dx * t, it.cy + dy * t];
  }
  const r = whole ? it.whole : it.box;
  let t = Infinity;
  if (dx > 0) t = Math.min(t, (r.x + r.w - it.cx) / dx); else if (dx < 0) t = Math.min(t, (r.x - it.cx) / dx);
  if (dy > 0) t = Math.min(t, (r.y + r.h - it.cy) / dy); else if (dy < 0) t = Math.min(t, (r.y - it.cy) / dy);
  if (!(t >= 0) || t === Infinity) t = 0;
  return [it.cx + dx * t, it.cy + dy * t];
}

// A use case is a rounded rectangle with corner radius r (a pill when r is half its height): every point within r of
// its core, the rectangle inset by r. e = {cx, cy, a, b, r} (half width, half height, radius). The ...Ellipse names
// are kept from the first version, when use cases were ellipses.
function ucCore(e) {
  if (e._core) return e._core;
  const r = Math.min(e.r || Math.min(e.a, e.b), e.a, e.b), hx = e.a - r, hy = e.b - r;
  return (e._core = { r, x0: e.cx - hx, y0: e.cy - hy, x1: e.cx + hx, y1: e.cy + hy, ex0: e.cx - e.a, ey0: e.cy - e.b, ex1: e.cx + e.a, ey1: e.cy + e.b });
}
function ucPtSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d2 = dx * dx + dy * dy;
  const t = d2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / d2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
function ucSegSeg(p, q, a, b) {                    // distance between two segments (0 when they cross)
  if (ucSegCross(p, q, a, b)) return 0;
  return Math.min(ucPtSeg(p, a, b), ucPtSeg(q, a, b), ucPtSeg(a, p, q), ucPtSeg(b, p, q));
}
function ucPtCore(p, c) {                          // distance from a point to the core rectangle
  const dx = Math.max(c.x0 - p[0], 0, p[0] - c.x1), dy = Math.max(c.y0 - p[1], 0, p[1] - c.y1);
  return Math.hypot(dx, dy);
}
function ucSegCoreHitXY(px, py, qx, qy, c, inflate) {
  const sx0 = px < qx ? px : qx, sx1 = px > qx ? px : qx;
  if (sx1 <= c.ex0 - inflate || sx0 >= c.ex1 + inflate) return false;
  const sy0 = py < qy ? py : qy, sy1 = py > qy ? py : qy;
  if (sy1 <= c.ey0 - inflate || sy0 >= c.ey1 + inflate) return false;
  const cx0 = c.x0, cy0 = c.y0, cx1 = c.x1, cy1 = c.y1;
  const thresh = c.r + inflate, thresh2 = thresh * thresh;
  if ((px >= cx0 && px <= cx1 && py >= cy0 && py <= cy1) ||
      (qx >= cx0 && qx <= cx1 && qy >= cy0 && qy <= cy1)) return 0 < thresh;
  const dx = qx - px, dy = qy - py;
  let t0 = 0, t1 = 1, hit = true;
  if (dx === 0) { if (px < cx0 || px > cx1) hit = false; }
  else {
    const inv = 1 / dx;
    let a = (cx0 - px) * inv, b = (cx1 - px) * inv;
    if (a > b) { const tmp = a; a = b; b = tmp; }
    if (a > t0) t0 = a; if (b < t1) t1 = b;
    if (t0 > t1) hit = false;
  }
  if (hit) {
    if (dy === 0) { if (py < cy0 || py > cy1) hit = false; }
    else {
      const inv = 1 / dy;
      let a = (cy0 - py) * inv, b = (cy1 - py) * inv;
      if (a > b) { const tmp = a; a = b; b = tmp; }
      if (a > t0) t0 = a; if (b < t1) t1 = b;
      if (t0 > t1) hit = false;
    }
    if (hit) return 0 < thresh;
  }
  let ex = px < cx0 ? cx0 - px : (px > cx1 ? px - cx1 : 0);
  let ey = py < cy0 ? cy0 - py : (py > cy1 ? py - cy1 : 0);
  if (ex * ex + ey * ey < thresh2 && Math.hypot(ex, ey) < thresh) return true;
  ex = qx < cx0 ? cx0 - qx : (qx > cx1 ? qx - cx1 : 0);
  ey = qy < cy0 ? cy0 - qy : (qy > cy1 ? qy - cy1 : 0);
  if (ex * ex + ey * ey < thresh2 && Math.hypot(ex, ey) < thresh) return true;
  const d2 = dx * dx + dy * dy;
  const checkCorner = (ax, ay) => {
    let t = d2 ? ((ax - px) * dx + (ay - py) * dy) / d2 : 0;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    const u = ax - px - t * dx, v = ay - py - t * dy;
    return u * u + v * v < thresh2 && Math.hypot(u, v) < thresh;
  };
  return checkCorner(cx0, cy0) || checkCorner(cx1, cy0) || checkCorner(cx1, cy1) || checkCorner(cx0, cy1);
}
function ucSegEllipse(p, q, e, inflate) {          // does segment p-q enter the use case (inflated)?
  return ucSegCoreHitXY(p[0], p[1], q[0], q[1], ucCore(e), inflate);
}

function ucSegRectXY(px, py, qx, qy, rx0, ry0, rx1, ry1) { // exact open-rectangle slab intersection
  if ((px <= rx0 && qx <= rx0) || (px >= rx1 && qx >= rx1) || (py <= ry0 && qy <= ry0) || (py >= ry1 && qy >= ry1)) return false;
  let t0 = 0, t1 = 1;
  const dx = qx - px, dy = qy - py;
  if (dx === 0) { if (px <= rx0 || px >= rx1) return false; }
  else {
    const inv = 1 / dx;
    let tx0 = (rx0 - px) * inv, tx1 = (rx1 - px) * inv;
    if (tx0 > tx1) { const tmp = tx0; tx0 = tx1; tx1 = tmp; }
    if (tx0 > t0) t0 = tx0;
    if (tx1 < t1) t1 = tx1;
    if (t0 >= t1) return false;
  }
  if (dy === 0) { if (py <= ry0 || py >= ry1) return false; }
  else {
    const inv = 1 / dy;
    let ty0 = (ry0 - py) * inv, ty1 = (ry1 - py) * inv;
    if (ty0 > ty1) { const tmp = ty0; ty0 = ty1; ty1 = tmp; }
    if (ty0 > t0) t0 = ty0;
    if (ty1 < t1) t1 = ty1;
    if (t0 >= t1) return false;
  }
  return true;
}
function ucSegRect(p, q, r) {
  return ucSegRectXY(p[0], p[1], q[0], q[1], r.x, r.y, r.x + r.w, r.y + r.h);
}

const ucQuad = (p0, c, p1, t) => [(1 - t) * (1 - t) * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p1[0], (1 - t) * (1 - t) * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p1[1]];

const ucCubic = (p0, c1, c2, p1, t) => {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * p0[0] + b * c1[0] + c * c2[0] + d * p1[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p1[1]];
};
// A point at t (0..1) along a line: 2 points straight, 3 a quadratic curve, 4 a cubic curve (two control points)
function ucAt(pts, t) {
  if (pts.length === 4) return ucCubic(pts[0], pts[1], pts[2], pts[3], t);
  if (pts.length === 3) return ucQuad(pts[0], pts[1], pts[2], t);
  return [pts[0][0] + (pts[1][0] - pts[0][0]) * t, pts[0][1] + (pts[1][1] - pts[0][1]) * t];
}
function ucPolyline(pts) {
  if (pts.length === 3 || pts.length === 4) { const out = []; for (let i = 0; i <= 20; i++) out.push(ucAt(pts, i / 20)); return out; }   // 5+: an orthogonal path
  return pts;
}

function ucSegCrossXY(ax, ay, bx, by, cx, cy, dx, dy) {
  const abx = bx - ax, aby = by - ay;
  const d1 = abx * (cy - ay) - aby * (cx - ax);
  const d2 = abx * (dy - ay) - aby * (dx - ax);
  if (!((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0))) return false;
  const cdx = dx - cx, cdy = dy - cy;
  const d3 = cdx * (ay - cy) - cdy * (ax - cx);
  const d4 = cdx * (by - cy) - cdy * (bx - cx);
  return (d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0);
}
function ucSegCross(a, b, c, d) {
  return ucSegCrossXY(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]);
}

// ---------- cost of an arrangement (straight lines) ----------

function ucCost(m, pos) {
  const ellList = [];
  const nodes = {};
  m.caseNodes.forEach((c) => {
    const z = m.sz[c.id];
    if (m.hidden[c.id]) { nodes[c.id] = { kind: 'bar', cx: pos.barX, cy: pos.y[c.id] }; return; }
    const nd = { id: c.id, kind: 'case', cx: pos.x[c.id] + z.w / 2, cy: pos.y[c.id] + z.h / 2, a: z.w / 2, b: z.h / 2, r: z.r };
    nd._core = ucCore(nd);
    nodes[c.id] = nd;
    ellList.push(nd);
  });
  m.actors.forEach((a) => { nodes[a.id] = { kind: 'actor', cx: a.x + a.w / 2, cy: pos.y[a.id] + m.sz[a.id].anchor }; });
  const segs = [];
  for (let i = 0; i < m.visLinks.length; i++) {
    const vl = m.visLinks[i], l = vl.l, lf = vl.lf, lt = vl.lt;
    const A = nodes[lf], B = nodes[lt];
    if (!A || !B || lf === lt) continue;
    const p = A.kind === 'case' ? ucClip(A, B.cx, B.cy) : [A.cx, A.cy];
    const q = B.kind === 'case' ? ucClip(B, A.cx, A.cy) : [B.cx, B.cy];
    const px = p[0], py = p[1], qx = q[0], qy = q[1];
    segs.push({
      px, py, qx, qy, l, lf, lt,
      sx0: px < qx ? px : qx, sx1: px > qx ? px : qx,
      sy0: py < qy ? py : qy, sy1: py > qy ? py : qy
    });
  }
  let cross = 0, hits = 0, len = 0;
  const boxes = m.actors.map((a) => ({ id: a.id, x: a.x, y: pos.y[a.id], w: a.w, h: a.h, x1: a.x + a.w, y1: pos.y[a.id] + a.h }));
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const px = s.px, py = s.py, qx = s.qx, qy = s.qy, sx0 = s.sx0, sx1 = s.sx1, sy0 = s.sy0, sy1 = s.sy1;
    const from = s.lf, to = s.lt;
    len += Math.hypot(qx - px, qy - py);
    for (let k = 0; k < ellList.length; k++) {
      const e = ellList[k];
      if (e.id !== from && e.id !== to && ucSegCoreHitXY(px, py, qx, qy, e._core, UC.CLEAR)) hits++;
    }
    for (let k = 0; k < boxes.length; k++) {
      const b = boxes[k];
      if (b.id === from || b.id === to) continue;
      if (sx1 <= b.x || sx0 >= b.x1 || sy1 <= b.y || sy0 >= b.y1) continue;
      // Preserve 13-point sampling inside ucCost after AABB early-out so ucArrange keeps exact golden parity
      const dx = qx - px, dy = qy - py;
      for (let t = 0; t <= 12; t++) {
        const u = t / 12, x = px + dx * u, y = py + dy * u;
        if (x > b.x && x < b.x1 && y > b.y && y < b.y1) { hits++; break; }
      }
    }
  }
  for (let i = 0; i < segs.length; i++) {
    const si = segs[i];
    for (let j = i + 1; j < segs.length; j++) {
      const sj = segs[j];
      if (si.lf === sj.lf || si.lf === sj.lt || si.lt === sj.lf || si.lt === sj.lt) continue;
      if (si.sx1 <= sj.sx0 || sj.sx1 <= si.sx0 || si.sy1 <= sj.sy0 || sj.sy1 <= si.sy0) continue;
      if (ucSegCrossXY(si.px, si.py, si.qx, si.qy, sj.px, sj.py, sj.qx, sj.qy)) cross++;
    }
  }
  return { crossings: cross, hits, length: len, cost: cross * UC.W_CROSS + hits * UC.W_HIT + len * UC.W_LEN };
}

// ---------- 1-D placement (isotonic regression with separation) ----------

// items in order: {H, d (desired top), w (weight)}; returns tops. lo/hi bound the whole stack.
function ucPlace1(items, gap, lo, hi) {
  const n = items.length, off = [];
  let o = 0;
  items.forEach((it, i) => { off[i] = o; o += it.H + gap; });
  const total = o - gap;
  const blocks = [];
  items.forEach((it, i) => {
    blocks.push({ s: i, e: i, sw: it.w, swq: it.w * (it.d - off[i]) });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
      if (a.swq / a.sw <= b.swq / b.sw) break;
      a.e = b.e; a.sw += b.sw; a.swq += b.swq; blocks.pop();
    }
  });
  const tops = new Array(n);
  blocks.forEach((b) => {
    let q = Math.round(b.swq / b.sw);
    if (lo !== undefined) q = Math.max(q, lo);
    if (hi !== undefined) q = Math.min(q, hi - total);
    if (lo !== undefined && q < lo) q = lo;
    for (let i = b.s; i <= b.e; i++) tops[i] = q + off[i];
  });
  return tops;
}

// ---------- arrangement ----------

// where the unit wants to be: desired top and weight from its neighbours' current centres
// An actor sits in the middle (median) of the use cases it reaches, ignoring outliers: those in another subject than most.
function ucWant(m, u, cy) {
  let sw = 0, sd = 0;
  const ds = [], subj = [];
  u.members.forEach((mem) => {
    (m.nbr[mem.id] || []).forEach((nid) => {
      const y = cy(nid);
      if (y === undefined) return;
      const d = y - mem.off - mem.anch;
      sd += d; sw++;
      ds.push(d); subj.push(m.si[nid]);
    });
  });
  if (!sw) return null;
  if (!u.actor) return { d: sd / sw, w: sw };
  const cnt = {};
  subj.forEach((k) => { if (k !== undefined) cnt[k] = (cnt[k] || 0) + 1; });
  const top = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || a - b)[0];
  const keep = (top === undefined ? ds : ds.filter((_, i) => String(subj[i]) === top)).sort((a, b) => a - b);
  const h = keep.length >> 1;
  return { d: keep.length % 2 ? keep[h] : (keep[h - 1] + keep[h]) / 2, w: keep.length };
}

// Place everything for the given case column orders. Returns positions and the cost.
function ucArrangeOnce(m, orders, actorOrderIn, fixedActors) {
  const y = {}, xs = {};
  m.caseNodes.forEach((c) => { xs[c.id] = c.x; });
  // subject bands
  let top = UC.MARGIN;
  const bands = m.subj.map((sj) => {
    const band = { top };
    if (sj.collapsed) { band.bodyTop = top + UC.TITLE_H / 2; band.bodyH = 0; top += UC.TITLE_H + UC.SUBJ_GAP; }
    else {
      let bodyH = 0;
      sj.ranks.forEach((r) => {
        const col = orders[sj.i][r];
        const h = col.reduce((s, id) => s + m.unit[id].H, 0) + Math.max(0, col.length - 1) * sj.rowGap;
        bodyH = Math.max(bodyH, h);
      });
      if (!sj.ranks.length) bodyH = UC.EMPTY_BODY;
      if (sj.s.fh) bodyH = Math.max(bodyH, sj.s.fh - UC.TITLE_H - 2 * UC.PAD_Y);
      band.bodyTop = top + UC.TITLE_H + UC.PAD_Y; band.bodyH = bodyH;
      top = band.bodyTop + bodyH + UC.PAD_Y + UC.SUBJ_GAP;
    }
    return band;
  });
  const barX = m.L + m.W / 2;
  // initial: columns centred in the body, hidden cases at the bar centre
  const unitTop = {};
  m.subj.forEach((sj) => {
    if (sj.collapsed) { m.barTop[sj.i] = bands[sj.i].top; sj.cases.forEach((c) => { y[c.id] = bands[sj.i].top + UC.TITLE_H / 2; }); return; }
    sj.ranks.forEach((r) => {
      const col = orders[sj.i][r];
      const h = col.reduce((s, id) => s + m.unit[id].H, 0) + Math.max(0, col.length - 1) * sj.rowGap;
      let t = bands[sj.i].bodyTop + Math.round((bands[sj.i].bodyH - h) / 2);
      col.forEach((id) => { unitTop[id] = t; t += m.unit[id].H + sj.rowGap; });
    });
  });
  const setUnit = (id, t) => { unitTop[id] = t; m.unit[id].members.forEach((mem) => { y[mem.id] = t + mem.off; }); };
  Object.keys(unitTop).forEach((id) => setUnit(id, unitTop[id]));
  const cy = (id) => {
    if (y[id] === undefined) return undefined;
    return y[id] + m.sz[id].anchor;
  };
  // actor stacks: initial order authored, then by desired
  const actorOrder = { left: [], right: [] };
  let aprev = actorOrderIn || null;
  const placeActors = (resort) => {
    ['left', 'right'].forEach((side) => {
      let ids = aprev ? aprev[side].slice() : m.actors.filter((a) => m.unit[a.id] && m.unit[a.id].actor && m.unitOf[a.id] === a.id && m.side[a.id] === side).map((a) => a.id);
      const want = {};
      ids.forEach((id) => { want[id] = ucWant(m, m.unit[id], cy); });
      if (resort && !fixedActors) {
        const key = (id) => (want[id] ? want[id].d + m.unit[id].H / 2 : (y[id] !== undefined ? y[id] + m.unit[id].H / 2 : 1e9));
        ids = ids.map((id, i) => ({ id, k: key(id), i })).sort((p, q) => p.k - q.k || p.i - q.i).map((p) => p.id);
      }
      let fall = UC.MARGIN;
      const items = ids.map((id) => {
        const wnt = want[id];
        const d = wnt ? wnt.d : (y[id] !== undefined ? y[id] : fall);
        fall += m.unit[id].H + UC.ACTOR_GAP_Y;
        return { H: m.unit[id].H, d, w: wnt ? wnt.w : 0.01 };
      });
      const tops = ucPlace1(items, UC.ACTOR_GAP_Y, UC.MARGIN);
      ids.forEach((id, i) => setUnit(id, tops[i]));
      actorOrder[side] = ids;
    });
    aprev = actorOrder;
  };
  placeActors(true);
  for (let pass = 0; pass < UC.PASSES; pass++) {
    m.subj.forEach((sj) => {
      if (sj.collapsed) return;
      const ranks = pass % 2 ? sj.ranks.slice().reverse() : sj.ranks;
      ranks.forEach((r) => {
        const col = orders[sj.i][r];
        const items = col.map((id) => {
          const u = m.unit[id], wnt = ucWant(m, u, cy);
          return { H: u.H, d: wnt ? wnt.d : unitTop[id], w: wnt ? wnt.w : 0.01 };
        });
        const lo = bands[sj.i].bodyTop, hi = lo + bands[sj.i].bodyH;
        const tops = ucPlace1(items, sj.rowGap, lo, hi);
        col.forEach((id, i) => setUnit(id, tops[i]));
      });
    });
    placeActors(true);
  }
  const res = { y, x: xs, bands, barX, orders, actorOrder };
  Object.assign(res, ucCost(m, res));
  return res;
}

const ucCloneOrders = (o) => o.map((s) => { const r = {}; Object.keys(s).forEach((k) => { r[k] = s[k].slice(); }); return r; });

// barycentre reorder of every column from the neighbours' centres in `res`, ties by colour then authored order
function ucReorder(m, res) {
  const cy = (id) => (res.y[id] === undefined ? undefined : res.y[id] + m.sz[id].anchor);
  const out = ucCloneOrders(res.orders);
  m.subj.forEach((sj) => {
    if (sj.collapsed) return;
    sj.ranks.forEach((r) => {
      const col = out[sj.i][r];
      const key = (id) => {
        const u = m.unit[id], w = ucWant(m, u, cy);
        return w ? w.d + u.H / 2 : res.y[id] + u.H / 2;
      };
      const colr = (id) => { const c = m.nodeBy[id]; return c.color != null && m.colorRank[c.color] !== undefined ? m.colorRank[c.color] : 99; };
      out[sj.i][r] = col.map((id, i) => ({ id, k: Math.round(key(id) / UC.BUCKET), c: colr(id), a: m.nIdx[id], i }))
        .sort((p, q) => p.k - q.k || p.c - q.c || p.a - q.a).map((p) => p.id);
    });
  });
  return out;
}

function ucArrange(m) {
  ucUnits(m);
  const orders = m.subj.map((sj) => {
    const o = {};
    sj.ranks.forEach((r) => { o[r] = sj.rankCases[r].filter((c) => m.unitOf[c.id] === c.id).map((c) => c.id); });
    return o;
  });
  let cur = ucArrangeOnce(m, orders, null), best = cur;
  for (let i = 0; i < UC.SWEEPS; i++) {
    cur = ucArrangeOnce(m, ucReorder(m, cur), cur.actorOrder);
    if (cur.cost < best.cost - 1e-9) best = cur;
  }
  // adjacent swaps while the cost drops
  for (let pass = 0; pass < UC.SWAP_PASSES; pass++) {
    let improved = false;
    m.subj.forEach((sj) => sj.collapsed || sj.ranks.forEach((r) => {
      for (let i = 0; i + 1 < best.orders[sj.i][r].length; i++) {
        const o = ucCloneOrders(best.orders), col = o[sj.i][r];
        [col[i], col[i + 1]] = [col[i + 1], col[i]];
        const t = ucArrangeOnce(m, o, best.actorOrder, true);
        if (t.cost < best.cost - 1e-9) { best = t; improved = true; }
      }
    }));
    ['left', 'right'].forEach((side) => {
      for (let i = 0; i + 1 < best.actorOrder[side].length; i++) {
        const ao = { left: best.actorOrder.left.slice(), right: best.actorOrder.right.slice() }, col = ao[side];
        [col[i], col[i + 1]] = [col[i + 1], col[i]];
        const t = ucArrangeOnce(m, best.orders, ao, true);
        if (t.cost < best.cost - 1e-9) { best = t; improved = true; }
      }
    });
    if (!improved) break;
  }
  m.final = best;
  m.actors.forEach((a) => { a.y = best.y[a.id]; });
  m.caseNodes.forEach((c) => { if (best.y[c.id] !== undefined) c.y = best.y[c.id]; });
  m.cases.forEach((c) => {
    const pid = m.pillOf[c.id];
    if (pid && m.pillBy[pid]) {
      const p = m.pillBy[pid];
      c.x = p.x;
      c.y = p.y;
    }
  });
}

// ---------- subject boxes, lines, labels, canvas ----------

function ucSubjects(m) {
  const vis = m.subj.filter((sj) => !sj.collapsed && sj.nodes.some((c) => !m.hidden[c.id]));
  const hid = m.cases.filter((c) => m.hidden[c.id]);
  const titleMin = Math.max(0, ...m.subj.map((sj) => ucTextW(sj.s.name, UC.TITLE_W) + UC.TITLE_PAD_X));
  let L, R;
  if (vis.length) {
    const cs = [].concat(...vis.map((sj) => sj.nodes.filter((c) => !m.hidden[c.id])));
    L = Math.min(...cs.map((c) => c.x)) - UC.PAD_X; R = Math.max(...cs.map((c) => c.x + c.w)) + UC.PAD_X;
    if (R - L < titleMin) { const g = (titleMin - (R - L)) / 2; L -= g; R += g; }
  } else if (hid.length) { L = Math.min(...hid.map((c) => c.x)); R = L + titleMin; }
  else {
    let lw = 0;
    m.actors.forEach((a) => { if (m.side[a.id] === 'left') lw = Math.max(lw, a.w); });
    L = lw ? UC.MARGIN + lw + UC.ACTOR_GAP : UC.MARGIN; R = L + titleMin;
  }
  L = Math.round(L * 10) / 10; R = Math.round(R * 10) / 10;
  let prev = null;
  m.bars = [];
  m.subj.forEach((sj) => {
    const s = sj.s, ys = sj.cases.map((c) => c.y), top0 = prev === null ? UC.MARGIN : prev + UC.SUBJ_GAP;
    const own = sj.nodes.filter((c) => !m.hidden[c.id]);
    // one left edge for every subject; each ends where its own use cases (or its title) end
    const ownTitle = ucTextW(s.name, UC.TITLE_W) + UC.TITLE_PAD_X;
    const ownR = own.length ? Math.max(...own.map((c) => c.x + c.w)) + UC.PAD_X : L + Math.max(ownTitle, UC.EMPTY_W);
    s.x = L; s.w = Math.round(Math.max(ownR - L, ownTitle, sj.collapsed ? 0 : s.fw || 0) * 10) / 10; s._titleH = UC.TITLE_H;
    if (sj.collapsed) {
      // layoutDiagram knows the bar's band; routeDiagram puts the bar where the expanded subject's top was (its use cases keep x/y)
      const bt = m.barTop[sj.i];
      s.y = typeof bt === 'number' ? bt : ys.length ? Math.round((Math.min(...ys) - UC.PAD_Y - UC.TITLE_H) * 10) / 10 : top0; s.h = UC.TITLE_H;
    } else if (own.length) {
      const t = Math.min(...own.map((c) => c.y)), b = Math.max(...own.map((c) => c.y + c.h));
      s.y = t - UC.PAD_Y - UC.TITLE_H; s.h = Math.max(b - t + 2 * UC.PAD_Y + UC.TITLE_H, s.fh || 0);
    } else { s.y = top0; s.h = Math.max(UC.TITLE_H + 2 * UC.PAD_Y + UC.EMPTY_BODY, s.fh || 0); }
    m.bars[sj.i] = { x: s.x, y: s.y, w: s.w, h: UC.TITLE_H };
    prev = s.y + s.h;
  });
}

function ucOverlapRect(a, b, pad) { return a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad; }
function ucRectEllipse(r, e, pad) {               // does the rectangle cover part of the use case (inflated)?
  const c = ucCore(e);
  if (r.x + r.w <= c.ex0 - pad || r.x >= c.ex1 + pad || r.y + r.h <= c.ey0 - pad || r.y >= c.ey1 + pad) return false;
  const gx = Math.max(c.x0 - (r.x + r.w), 0, r.x - c.x1), gy = Math.max(c.y0 - (r.y + r.h), 0, r.y - c.y1);
  return Math.hypot(gx, gy) < c.r + pad;
}

function ucLines(m) {
  const items = {};
  m.actors.concat(m.caseNodes).forEach((x) => { items[x.id] = ucItem(m, x.id); });
  const ellipses = m.caseNodes.filter((c) => !m.hidden[c.id]).map((c) => items[c.id]);
  for (let i = 0; i < ellipses.length; i++) ucCore(ellipses[i]);
  const actorRects = m.actors.map((x) => ({ id: x.id, x: x.x, y: x.y, w: x.w, h: x.h, x1: x.x + x.w, y1: x.y + x.h }));
  const obstacles = (a, b) => ({
    ell: ellipses.filter((e) => e.id !== a && e.id !== b),
    rects: actorRects.filter((r) => r.id !== a && r.id !== b)
  });

  let polyCap = 32;
  let polyX = new Float64Array(polyCap), polyY = new Float64Array(polyCap);
  const fillPoly = (pts) => {
    const len = pts.length;
    const n = (len === 3 || len === 4) ? 21 : len;
    if (n > polyCap) { polyCap = n; polyX = new Float64Array(polyCap); polyY = new Float64Array(polyCap); }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    if (len === 4) {
      const p0x = pts[0][0], p0y = pts[0][1], c1x = pts[1][0], c1y = pts[1][1];
      const c2x = pts[2][0], c2y = pts[2][1], p1x = pts[3][0], p1y = pts[3][1];
      for (let i = 0; i <= 20; i++) {
        const t = i / 20, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        const x = a * p0x + b * c1x + c * c2x + d * p1x;
        const y = a * p0y + b * c1y + c * c2y + d * p1y;
        polyX[i] = x; polyY[i] = y;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    } else if (len === 3) {
      const p0x = pts[0][0], p0y = pts[0][1], cx = pts[1][0], cy = pts[1][1], p1x = pts[2][0], p1y = pts[2][1];
      for (let i = 0; i <= 20; i++) {
        const t = i / 20, u = 1 - t, a = u * u, b = 2 * u * t, c = t * t;
        const x = a * p0x + b * cx + c * p1x;
        const y = a * p0y + b * cy + c * p1y;
        polyX[i] = x; polyY[i] = y;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    } else {
      for (let i = 0; i < len; i++) {
        const x = pts[i][0], y = pts[i][1];
        polyX[i] = x; polyY[i] = y;
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    return { n, x0, y0, x1, y1 };
  };

  const nearEll = [], nearRect = [], nearRect3 = [];
  const evalHits = (pts, ob, maxH, needPad) => {
    const bb = fillPoly(pts);
    nearEll.length = 0; nearRect.length = 0; nearRect3.length = 0;
    const ell = ob.ell, rects = ob.rects;
    const bx0 = bb.x0, by0 = bb.y0, bx1 = bb.x1, by1 = bb.y1;
    for (let i = 0; i < ell.length; i++) {
      const c = ell[i]._core;
      if (bx1 > c.ex0 - UC.CLEAR && bx0 < c.ex1 + UC.CLEAR && by1 > c.ey0 - UC.CLEAR && by0 < c.ey1 + UC.CLEAR) nearEll.push(c);
    }
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      if (bx1 > r.x && bx0 < r.x1 && by1 > r.y && by0 < r.y1) nearRect.push(r);
      if (needPad && bx1 > r.x - 3 && bx0 < r.x1 + 3 && by1 > r.y - 3 && by0 < r.y1 + 3) nearRect3.push(r);
    }
    let ellH = 0, rectH = 0;
    const nSeg = bb.n - 1, nEll = nearEll.length, nRect = nearRect.length;
    if (nEll || nRect) {
      for (let i = 0; i < nSeg; i++) {
        const px = polyX[i], py = polyY[i], qx = polyX[i + 1], qy = polyY[i + 1];
        for (let j = 0; j < nEll; j++) {
          if (ucSegCoreHitXY(px, py, qx, qy, nearEll[j], UC.CLEAR)) {
            ellH++;
            if (ellH > maxH) return { h: ellH, padH: ellH };
          }
        }
        for (let j = 0; j < nRect; j++) {
          const r = nearRect[j];
          if (ucSegRectXY(px, py, qx, qy, r.x, r.y, r.x1, r.y1)) {
            rectH++;
            if (ellH + rectH > maxH) return { h: ellH + rectH, padH: ellH + rectH };
          }
        }
      }
    }
    const h = ellH + rectH;
    if (!needPad) return { h, padH: h };
    let rectH3 = 0;
    const nRect3 = nearRect3.length;
    if (nRect3) {
      for (let i = 0; i < nSeg; i++) {
        const px = polyX[i], py = polyY[i], qx = polyX[i + 1], qy = polyY[i + 1];
        for (let j = 0; j < nRect3; j++) {
          const r = nearRect3[j];
          if (ucSegRectXY(px, py, qx, qy, r.x - 3, r.y - 3, r.x1 + 3, r.y1 + 3)) rectH3++;
        }
      }
    }
    return { h, padH: ellH + rectH3 };
  };

  // Precompute clear vertical and horizontal corridor coordinates from actual item boxes (works in both layoutDiagram and routeDiagram)
  const leftActors = m.actors.filter((a) => m.side[a.id] === 'left');
  const rightActors = m.actors.filter((a) => m.side[a.id] === 'right');
  const subjL = m.subj.length ? Math.min(...m.subj.map((sj) => sj.s.x)) : UC.MARGIN;
  const subjR = m.subj.length ? Math.max(...m.subj.map((sj) => sj.s.x + sj.s.w)) : UC.MARGIN + UC.EMPTY_W;
  const corridorX = [];
  if (leftActors.length) {
    const maxLA = Math.max(...leftActors.map((a) => a.x + a.w));
    if (subjL - maxLA > 16) corridorX.push((maxLA + subjL) / 2);
    corridorX.push(Math.max(12, Math.min(...leftActors.map((a) => a.x)) - 24));
  } else corridorX.push(Math.max(12, subjL - 24));
  if (rightActors.length) {
    const minRA = Math.min(...rightActors.map((a) => a.x));
    if (minRA - subjR > 16) corridorX.push((subjR + minRA) / 2);
    corridorX.push(Math.max(...rightActors.map((a) => a.x + a.w)) + 24);
  } else corridorX.push(subjR + 24);
  m.subj.forEach((sj) => {
    if (sj.collapsed) return;
    const ivs = sj.nodes.filter((c) => !m.hidden[c.id]).map((c) => [c.x, c.x + c.w]).sort((a, b) => a[0] - b[0]);
    let cur = null;
    ivs.forEach(([x0, x1]) => {
      if (!cur) { cur = [x0, x1]; return; }
      if (x0 - cur[1] >= 24) {
        const gx = (cur[1] + x0) / 2;
        if (!corridorX.some((v) => Math.abs(v - gx) < 8)) corridorX.push(gx);
        cur = [x0, x1];
      } else cur[1] = Math.max(cur[1], x1);
    });
  });
  const corridorY = [UC.MARGIN / 2];
  for (let k = 0; k + 1 < m.subj.length; k++) {
    corridorY.push((m.subj[k].s.y + m.subj[k].s.h + m.subj[k + 1].s.y) / 2);
  }
  if (m.subj.length) {
    const last = m.subj[m.subj.length - 1].s;
    corridorY.push(last.y + last.h + 24);
  }
  const polyLen = (pts) => {
    let s = 0;
    for (let i = 0; i + 1 < pts.length; i++) s += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    return s;
  };
  // straight, else the gentlest curve that clears every other ellipse and actor
  const route = (A, B, parent, bWhole = false) => {   // parent / bWhole: end on the whole actor (a generalization parent sits below its name)
    // A soft curve (cubic): it leaves A heading for B, so lines from one item fan out, and bends gently to enter B
    // along the main axis (sideways, or from above or below when B is mostly above or below A). When the plain curve
    // would cross an item, its bend moves sideways by `off`.
    const dx = B.cx - A.cx, dy = B.cy - A.cy, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    const flat = Math.abs(dx) >= Math.abs(dy) * 0.6, sx = Math.sign(dx) || 1, sy = Math.sign(dy) || 1;
    const kIn = Math.max(24, (flat ? Math.abs(dx) : Math.abs(dy)) * 0.5);
    const t2 = flat ? [B.cx - sx * kIn, B.cy] : [B.cx, B.cy - sy * kIn];
    const ob = obstacles(A.id, B.id);
    let best = null;
    for (const off of UC.CURVE_OFFS) {
      const p1 = ucClip(B, t2[0] + nx * off, t2[1] + ny * off, bWhole);
      const aim = [(A.cx + p1[0]) / 2 + nx * off, (A.cy + p1[1]) / 2 + ny * off];
      const p0 = ucClip(A, aim[0], aim[1], parent);
      const q1 = [p0[0] + (aim[0] - p0[0]) * 0.6, p0[1] + (aim[1] - p0[1]) * 0.6];
      const kk = Math.max(16, (flat ? Math.abs(p1[0] - p0[0]) : Math.abs(p1[1] - p0[1])) * 0.5);
      const q2 = flat ? [p1[0] - sx * kk, p1[1]] : [p1[0], p1[1] - sy * kk];
      const pts = [p0, q1, q2, p1];
      const h = evalHits(pts, ob, best ? best.h : Infinity, false).h;
      if (!best || h < best.h) best = { pts, h };
      if (!h) break;
    }
    if (!best.h) return best;
    // Fallback for dense/tall columns: try opposite approach orientation, corridor S-curves, U-loops, and L-curves
    const cands = [];
    const addCand = (pts) => { cands.push({ pts, len: polyLen(pts), idx: cands.length }); };
    const altFlat = !flat, ak = Math.max(24, (altFlat ? Math.abs(dx) : Math.abs(dy)) * 0.5);
    const at2 = altFlat ? [B.cx - sx * ak, B.cy] : [B.cx, B.cy - sy * ak];
    for (const off of [...UC.CURVE_OFFS, 320, -320, 440, -440]) {
      const p1 = ucClip(B, at2[0] + nx * off, at2[1] + ny * off, bWhole);
      const aim = [(A.cx + p1[0]) / 2 + nx * off, (A.cy + p1[1]) / 2 + ny * off];
      const p0 = ucClip(A, aim[0], aim[1], parent);
      const q1 = [p0[0] + (aim[0] - p0[0]) * 0.6, p0[1] + (aim[1] - p0[1]) * 0.6];
      const kk = Math.max(16, (altFlat ? Math.abs(p1[0] - p0[0]) : Math.abs(p1[1] - p0[1])) * 0.5);
      const q2 = altFlat ? [p1[0] - sx * kk, p1[1]] : [p1[0], p1[1] - sy * kk];
      addCand([p0, q1, q2, p1]);
    }
    const aR = ucClip(A, A.cx + 1e4, A.cy, parent), aL = ucClip(A, A.cx - 1e4, A.cy, parent);
    const aD = ucClip(A, A.cx, A.cy + 1e4, parent), aU = ucClip(A, A.cx, A.cy - 1e4, parent);
    const bR = ucClip(B, B.cx + 1e4, B.cy, bWhole), bL = ucClip(B, B.cx - 1e4, B.cy, bWhole);
    const bD = ucClip(B, B.cx, B.cy + 1e4, bWhole), bU = ucClip(B, B.cx, B.cy - 1e4, bWhole);
    if (Math.abs(dx) > 16) {
      const p0 = sx > 0 ? aR : aL, p1 = sx > 0 ? bL : bR;
      const lo = Math.min(p0[0], p1[0]), hi = Math.max(p0[0], p1[0]);
      const xs = [0.5, 0.35, 0.65, 0.22, 0.78].map((f) => p0[0] + (p1[0] - p0[0]) * f)
        .concat(corridorX.filter((x) => x > lo + 8 && x < hi - 8));
      xs.forEach((xm) => addCand([p0, [xm, p0[1]], [xm, p1[1]], p1]));
    }
    if (Math.abs(dy) > 16) {
      const p0 = sy > 0 ? aD : aU, p1 = sy > 0 ? bU : bD;
      const lo = Math.min(p0[1], p1[1]), hi = Math.max(p0[1], p1[1]);
      const ys = [0.5, 0.35, 0.65, 0.22, 0.78].map((f) => p0[1] + (p1[1] - p0[1]) * f)
        .concat(corridorY.filter((y) => y > lo + 8 && y < hi - 8));
      ys.forEach((ym) => addCand([p0, [p0[0], ym], [p1[0], ym], p1]));
    }
    [-1, 1].forEach((side) => {
      const p0 = side > 0 ? aR : aL, p1 = side > 0 ? bR : bL;
      const base = side < 0 ? Math.min(p0[0], p1[0]) : Math.max(p0[0], p1[0]);
      const xs = [60, 100, 150, 220, 320, 450, 620].map((d) => base + side * d)
        .concat(corridorX.filter((x) => (side < 0 ? x < base - 12 : x > base + 12)));
      xs.forEach((xo) => addCand([p0, [xo, p0[1]], [xo, p1[1]], p1]));
    });
    [-1, 1].forEach((side) => {
      const p0 = side > 0 ? aD : aU, p1 = side > 0 ? bD : bU;
      const base = side < 0 ? Math.min(p0[1], p1[1]) : Math.max(p0[1], p1[1]);
      const ys = [60, 110, 180, 280, 420, 600, 850, 1150].map((d) => base + side * d)
        .concat(corridorY.filter((y) => (side < 0 ? y < base - 12 : y > base + 12)));
      ys.forEach((yo) => addCand([p0, [p0[0], yo], [p1[0], yo], p1]));
    });
    // Evaluate shortest candidates first so a clean (h=0, padH=0) route stops immediately
    cands.sort((a, b) => a.len - b.len || a.idx - b.idx);
    const bEval = evalHits(best.pts, ob, Infinity, true);
    let pick = { pts: best.pts, h: best.h, padH: bEval.padH, len: polyLen(best.pts) };
    const evalCands = (list) => {
      for (let i = 0; i < list.length; i++) {
        if (pick.h === 0 && pick.padH === 0) break;
        const c = list[i];
        if (pick.h === 0 && pick.padH === 0 && c.len >= pick.len) break;
        const res = evalHits(c.pts, ob, pick.h, true);
        if (res.h > pick.h) continue;
        if (res.h < pick.h || res.padH < pick.padH || (res.padH === pick.padH && c.len < pick.len)) {
          pick = { pts: c.pts, h: res.h, padH: res.padH, len: c.len };
        }
      }
    };
    evalCands(cands);
    // L-curves: prune any corridor combo already longer than a clean pick
    const cleanZero = pick.h === 0 && pick.padH === 0;
    const lCands = [];
    for (let xi = 0; xi < corridorX.length; xi++) {
      const xm = corridorX[xi];
      const p0x = xm >= A.cx ? aR : aL, p1x = xm >= B.cx ? bR : bL;
      for (let yi = 0; yi < corridorY.length; yi++) {
        const ym = corridorY[yi];
        const p1y = ym >= B.cy ? bD : bU, p0y = ym >= A.cy ? aD : aU;
        const pts1 = [p0x, [xm, ym], [B.cx, ym], p1y];
        const len1 = polyLen(pts1);
        if (!cleanZero || len1 < pick.len) lCands.push({ pts: pts1, len: len1, idx: lCands.length });
        const pts2 = [p0y, [A.cx, ym], [xm, ym], p1x];
        const len2 = polyLen(pts2);
        if (!cleanZero || len2 < pick.len) lCands.push({ pts: pts2, len: len2, idx: lCands.length });
      }
    }
    if (lCands.length) {
      lCands.sort((a, b) => a.len - b.len || a.idx - b.idx);
      evalCands(lCands);
    }
    return { pts: pick.pts, h: pick.h };
  };
  let hits = 0;
  m.links.forEach((l) => {
    const lf = m.lFrom.get(l), lt = m.lTo.get(l);
    const A = items[lf], B = items[lt];
    delete l.labelBox; delete l._hidden;
    if (m.linkHid.has(l) || !A || !B || (A.kind === 'bar' && B.kind === 'bar' && m.si[lf] === m.si[lt]) || lf === lt) {
      l.points = []; l._hidden = true; return;
    }
    const r = route(A, B, false);
    hits += r.h;
    l.points = r.pts.map((p) => [ucR1(p[0]), ucR1(p[1])]);
  });
  // labels: on the line at the middle, slid along it and then off it until nothing is covered. Labels keep LABEL_GAP
  // between each other, and a label sitting on another line costs a little, so labels of converging lines spread out.
  const fixed = m.actors.map((a) => ({ x: a.x, y: a.y, w: a.w, h: a.h }));
  const lines = m.links.filter((l) => l.points && l.points.length >= 2).map((l) => {
    const poly = ucPolyline(l.points);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < poly.length; i++) {
      const px = poly[i][0], py = poly[i][1];
      if (px < x0) x0 = px; if (px > x1) x1 = px;
      if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
    return { id: l.id, poly, x0, y0, x1, y1 };
  });
  const onLines = (box, own, lineList) => {
    let n = 0;
    const bx0 = box.x, by0 = box.y, bx1 = bx0 + box.w, by1 = by0 + box.h;
    for (let j = 0; j < lineList.length; j++) {
      const ln = lineList[j];
      if (ln.id === own || bx1 <= ln.x0 || bx0 >= ln.x1 || by1 <= ln.y0 || by0 >= ln.y1) continue;
      const poly = ln.poly;
      for (let i = 0; i + 1 < poly.length; i++) {
        if (ucSegRectXY(poly[i][0], poly[i][1], poly[i + 1][0], poly[i + 1][1], bx0, by0, bx1, by1)) { n++; break; }
      }
    }
    return n;
  };
  const labelled = m.links.filter((l) => (l.type === 'include' || l.type === 'extend') && l.points.length);
  const tryBase = [];
  [0.38, 0.33, 0.43, 0.28, 0.48, 0.23, 0.53, 0.18, 0.58, 0.63, 0.13, 0.68, 0.73, 0.78, 0.83].forEach((u) => tryBase.push([u, 0, 0]));
  [0.3, 0.55, 0.8, 1.2, 1.8, 2.5].forEach((k) => [1, -1].forEach((sg) => [0.38, 0.28, 0.48, 0.2, 0.58, 0.68].forEach((u) => tryBase.push([u, sg, k]))));
  const labelInfo = new Map();
  labelled.forEach((l) => {
    const t = ucLabelLines(l), pts = l.points;
    const at = (u) => ucAt(pts, u);
    const items87 = [];
    let sx0 = Infinity, sy0 = Infinity, sx1 = -Infinity, sy1 = -Infinity;
    for (let i = 0; i < tryBase.length; i++) {
      const u = tryBase[i][0], sg = tryBase[i][1], k = tryBase[i][2];
      const off = sg * t.h * k;
      const p = at(u);
      const d = at(Math.min(1, u + 0.02)), e = at(Math.max(0, u - 0.02));
      const tx = d[0] - e[0], ty = d[1] - e[1], tl = Math.hypot(tx, ty) || 1;
      const box = { x: Math.round(p[0] - t.w / 2 - (ty / tl) * off), y: Math.round(p[1] - t.h / 2 + (tx / tl) * off), w: t.w, h: t.h };
      if (box.x < sx0) sx0 = box.x; if (box.x + box.w > sx1) sx1 = box.x + box.w;
      if (box.y < sy0) sy0 = box.y; if (box.y + box.h > sy1) sy1 = box.y + box.h;
      items87.push({ box, off, u, staticInt: 0, baseFloat: Math.abs(off) * 0.06 + Math.abs(u - 0.38) * 0.8 });
    }
    const nearE = ellipses.filter((el) => sx1 > el._core.ex0 - 2 && sx0 < el._core.ex1 + 2 && sy1 > el._core.ey0 - 2 && sy0 < el._core.ey1 + 2);
    const nearF = fixed.filter((f) => sx1 > f.x && sx0 < f.x + f.w && sy1 > f.y && sy0 < f.y + f.h);
    const nearL = lines.filter((ln) => ln.id !== l.id && sx1 > ln.x0 && sx0 < ln.x1 && sy1 > ln.y0 && sy0 < ln.y1);
    for (let i = 0; i < items87.length; i++) {
      const it = items87[i], box = it.box;
      let si = 0;
      for (let j = 0; j < nearE.length; j++) if (ucRectEllipse(box, nearE[j], 2)) si += 4;
      for (let j = 0; j < nearF.length; j++) if (ucOverlapRect(box, nearF[j], 0)) si += 4;
      si += onLines(box, l.id, nearL);
      it.staticInt = si;
    }
    labelInfo.set(l, { items: items87, sx0, sy0, sx1, sy1 });
  });
  const candidates = (l, placed) => {
    const info = labelInfo.get(l), items87 = info.items;
    const nearP = [];
    for (let j = 0; j < placed.length; j++) {
      const o = placed[j];
      if (o && o.x < info.sx1 + UC.LABEL_GAP && info.sx0 < o.x + o.w + UC.LABEL_GAP && o.y < info.sy1 + UC.LABEL_GAP && info.sy0 < o.y + o.h + UC.LABEL_GAP) nearP.push(o);
    }
    const out = new Array(items87.length);
    for (let i = 0; i < items87.length; i++) {
      const it = items87[i], box = it.box;
      let ps = 0;
      for (let j = 0; j < nearP.length; j++) {
        const o = nearP[j];
        if (ucOverlapRect(box, o, 2)) ps += 40;
        else if (ucOverlapRect(box, o, UC.LABEL_GAP)) ps += 3;
      }
      out[i] = { box, s: (it.staticInt + ps) + it.baseFloat };
    }
    return out.sort((a, b) => a.s - b.s);   // stable: ties keep the try order
  };
  const placeLabel = (l, placed) => { const b = candidates(l, placed)[0]; l.labelBox = b.box; return b.s; };
  const othersOf = (l, skip) => labelled.filter((x) => x !== l && x !== skip).map((x) => x.labelBox);
  // first pass in link order; then twice more, each label placed again against where all the others ended up, so an
  // early label can move along its own line to make room for a later one (deterministic: fixed order, no randomness)
  labelled.forEach((l, i) => { placeLabel(l, labelled.slice(0, i).map((x) => x.labelBox)); });
  for (let pass = 0; pass < 2; pass++) labelled.forEach((l) => { placeLabel(l, othersOf(l)); });
  // a label still stuck (on another label, or pushed off its line): move one neighbour to another of its good places if
  // that lowers the two labels' total cost
  labelled.forEach((l) => {
    const now = candidates(l, othersOf(l))[0];
    if (now.s < 3) return;
    const il = labelInfo.get(l);
    let best = null;
    labelled.forEach((o) => {
      if (o === l) return;
      const io = labelInfo.get(o);
      if (io.sx1 + UC.LABEL_GAP <= il.sx0 || il.sx1 + UC.LABEL_GAP <= io.sx0 || io.sy1 + UC.LABEL_GAP <= il.sy0 || il.sy1 + UC.LABEL_GAP <= io.sy0) return;
      const keep = o.labelBox, base = candidates(o, othersOf(o))[0].s + now.s;
      candidates(o, othersOf(o, l)).slice(0, 12).forEach((co) => {
        o.labelBox = co.box;
        const cl = candidates(l, othersOf(l))[0];
        const total = co.s + cl.s + (ucOverlapRect(co.box, cl.box, 2) ? 40 : 0);
        if (total < base - 1 && (!best || total < best.total)) best = { total, o, ob: co.box, lb: cl.box };
      });
      o.labelBox = keep;
    });
    if (best) { best.o.labelBox = best.ob; l.labelBox = best.lb; }
  });
  // generalization lines: the same soft curve as every other line, ending in the generalization triangle at the parent
  const parents = [];
  m.actors.forEach((a) => {
    if (!a.parent || !items[a.parent] || a.parent === a.id) return;
    const r = route(items[a.id], items[a.parent], false, true);
    hits += r.h;
    parents.push({ from: a.id, to: a.parent, kind: 'actor', points: r.pts.map((q) => [ucR1(q[0]), ucR1(q[1])]) });
  });
  const seenParent = new Set();
  m.cases.forEach((c) => {
    if (!c.parent || !m.caseBy[c.parent] || c.parent === c.id) return;
    const cf = m.pillOf[c.id] || c.id, cp = m.pillOf[c.parent] || c.parent;
    if (cf === cp) return;
    const a = items[cf], p = items[cp];
    if (!a || !p) return;
    if (a.kind === 'bar' && p.kind === 'bar' && m.si[cf] === m.si[cp]) return;
    const pk = `${cf}\0${cp}`;
    if (seenParent.has(pk)) return;
    seenParent.add(pk);
    const r = route(a, p, true, true);
    hits += r.h;
    parents.push({ from: cf, to: cp, kind: 'useCase', points: r.pts.map((q) => [ucR1(q[0]), ucR1(q[1])]) });
  });
  m.data._parents = parents;
  m.hits = hits;
}

function ucCanvas(m) {
  let w = 0, h = 0;
  const grow = (x, y) => { w = Math.max(w, x); h = Math.max(h, y); };
  m.actors.forEach((a) => grow(a.x + a.w, a.y + a.h));
  m.caseNodes.forEach((c) => { if (!m.hidden[c.id]) grow(c.x + c.w, c.y + c.h); });
  m.subj.forEach((sj) => grow(sj.s.x + sj.s.w, sj.s.y + sj.s.h));
  m.links.forEach((l) => { if (l.labelBox) grow(l.labelBox.x + l.labelBox.w, l.labelBox.y + l.labelBox.h); });
  // crossings of the drawn lines
  const polys = m.links.filter((l) => l.points && l.points.length).map((l) => {
    const p = ucPolyline(l.points);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < p.length; i++) {
      const px = p[i][0], py = p[i][1];
      if (px < x0) x0 = px; if (px > x1) x1 = px;
      if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
    return { lf: m.lFrom.get(l), lt: m.lTo.get(l), p, x0, y0, x1, y1 };
  });
  let cross = 0;
  for (let i = 0; i < polys.length; i++) {
    const pi = polys[i];
    for (let j = i + 1; j < polys.length; j++) {
      const pj = polys[j];
      if (pi.lf === pj.lf || pi.lf === pj.lt || pi.lt === pj.lf || pi.lt === pj.lt) continue;
      if (pi.x1 <= pj.x0 || pj.x1 <= pi.x0 || pi.y1 <= pj.y0 || pj.y1 <= pi.y0) continue;
      let hit = false;
      const pa = pi.p, pb = pj.p;
      for (let s = 0; s + 1 < pa.length && !hit; s++) {
        const ax = pa[s][0], ay = pa[s][1], bx = pa[s + 1][0], by = pa[s + 1][1];
        const ax0 = ax < bx ? ax : bx, ax1 = ax > bx ? ax : bx, ay0 = ay < by ? ay : by, ay1 = ay > by ? ay : by;
        for (let t = 0; t + 1 < pb.length && !hit; t++) {
          const cx = pb[t][0], cy = pb[t][1], dx = pb[t + 1][0], dy = pb[t + 1][1];
          const cx0 = cx < dx ? cx : dx, cx1 = cx > dx ? cx : dx, cy0 = cy < dy ? cy : dy, cy1 = cy > dy ? cy : dy;
          if (ax1 <= cx0 || cx1 <= ax0 || ay1 <= cy0 || cy1 <= ay0) continue;
          hit = ucSegCrossXY(ax, ay, bx, by, cx, cy, dx, dy);
        }
      }
      if (hit) cross++;
    }
  }
  m.data.canvas = { width: Math.ceil(w + UC.MARGIN), height: Math.ceil(h + UC.MARGIN), crossings: cross, hits: m.hits };
}

function ucFinish(m) {
  ucSubjects(m);
  ucLines(m);
  ucCanvas(m);
}

function ucPrepare(data) {
  const m = ucModel(data);
  m.barTop = {};
  ucSizes(m);
  ucRanks(m);
  return m;
}

function ucLayoutPositions(data) {
  const m = ucPrepare(data);
  ucColumns(m);
  ucArrange(m);
  ucSubjects(m);
  return m;
}

function layoutDiagram(data) {
  // A collapsed subject keeps its use cases where they would sit expanded (relative to the subject's top-left), so
  // expanding it brings them back instead of stacking them on the bar: lay out a copy with every subject open first.
  const subjects = data.subjects || [];
  let open = null;
  if (subjects.some((s) => s && s.collapsed === true)) {
    const copy = JSON.parse(JSON.stringify(data));
    if (data._collapsedGroups instanceof Set) copy._collapsedGroups = Array.from(data._collapsedGroups);
    copy.subjects.forEach((s) => { delete s.collapsed; });
    ucLayoutPositions(copy);
    open = { subj: {}, cases: {} };
    copy.subjects.forEach((s) => { open.subj[s.id] = s; });
    (copy.useCases || []).forEach((c) => { open.cases[c.id] = c; });
  }
  const m = ucPrepare(data);
  ucColumns(m);
  ucArrange(m);
  ucFinish(m);
  if (open) {
    m.cases.forEach((c) => {
      const sj = m.subj[m.si[c.id]];
      if (!m.hidden[c.id] || !sj.collapsed) return;
      const s = sj.s, os = open.subj[s.id], oc = open.cases[c.id];
      if (!os || !oc) return;
      c.x = Math.round((s.x + oc.x - os.x) * 10) / 10;
      c.y = Math.round((s.y + oc.y - os.y) * 10) / 10;
    });
  }
  return data;
}

function routeDiagram(data) {
  const m = ucPrepare(data);
  const num = (v) => typeof v === 'number' && isFinite(v);
  if (m.actors.concat(m.cases, m.pills).some((x) => !num(x.x) || !num(x.y))) return layoutDiagram(data);
  m.final = null;
  // Subjects never overlap: when one grows into the next (a subject expanded, a use case dragged down), the
  // subjects below it move down with their use cases, keeping the gap. Nothing moves when they already clear.
  ucSubjects(m);
  let bottom = null, moved = false;
  m.subj.slice().sort((a, b) => a.s.y - b.s.y || a.i - b.i).forEach((sj) => {
    if (bottom !== null && sj.s.y < bottom + UC.SUBJ_GAP) {
      const dy = Math.round((bottom + UC.SUBJ_GAP - sj.s.y) * 10) / 10;
      sj.nodes.forEach((c) => { if (num(c.y)) c.y = Math.round((c.y + dy) * 10) / 10; });
      sj.s.y += dy;
      moved = true;
    }
    bottom = sj.s.y + sj.s.h;
  });
  if (moved) ucSubjects(m);
  ucLines(m);
  ucCanvas(m);
  return data;
}
