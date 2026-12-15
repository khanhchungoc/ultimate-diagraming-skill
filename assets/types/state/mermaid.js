// State diagram <-> Mermaid stateDiagram-v2 (plan: dev/plans/plan-state-diagram.md).
// Plain script, globals only, no DOM, no imports; concatenated after assets/shell/mermaid-flow.js
// (uses mmdStripFence, mmdText, mmdQuote, mmdSafeId). Helpers start with mmdState.
//   fromMermaid(text, opts) -> { data, infos, warnings }   authoring JSON, no positions
//   toMermaid(data, opts)   -> string                      opts.palette: 8 hex colours for c1..c8

const MMD_STATE_STEREOTYPES = new Set(['choice', 'fork', 'join']);
const MMD_STATE_RESERVED = new Set([
  'statediagram', 'statediagram-v2', 'direction', 'state', 'note', 'end',
  'classdef', 'class', 'style', 'linkstyle', 'acctitle', 'accdescr',
]);

function mmdStatePalette(opts) {
  if (opts && Array.isArray(opts.palette) && opts.palette.length) return opts.palette;
  if (typeof MMD_PALETTE !== 'undefined' && Array.isArray(MMD_PALETTE) && MMD_PALETTE.length) return MMD_PALETTE;
  if (typeof TOKENS !== 'undefined' && TOKENS && Array.isArray(TOKENS.palette)) {
    return TOKENS.palette.map((s) => s && s.hex).filter(Boolean);
  }
  return [];
}

function mmdStateNormHex(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return '#' + m[1][0] + m[1][0] + m[1][1] + m[1][1] + m[1][2] + m[1][2];
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(s);
  return m ? '#' + m[1] : null;
}

function mmdStateStripInlineComment(line) {
  let q = false;
  for (let i = 0; i < line.length - 1; i++) {
    if (line[i] === '"') q = !q;
    else if (!q && line[i] === '%' && line[i + 1] === '%') return line.slice(0, i).trim();
  }
  return line;
}

function mmdStateEscLine(s) {
  return String(s == null ? '' : s)
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, '<br>')
    .trim();
}

function fromMermaid(text, opts) {
  opts = opts || {};
  const infos = [];
  const warnings = [];
  const seenInfo = new Set();
  const infoOnce = (k, msg) => {
    if (!seenInfo.has(k)) {
      seenInfo.add(k);
      infos.push('[INFO] ' + msg);
    }
  };
  let warnedConcurrent = false;

  const clean = typeof mmdStripFence === 'function' ? mmdStripFence(text) : String(text == null ? '' : text);
  const lines = clean.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  let li = 0;
  let ln = 0;
  let title = null;

  // Optional YAML front-matter
  while (li < lines.length && !lines[li].trim()) li++;
  if (li < lines.length && lines[li].trim() === '---') {
    li++;
    while (li < lines.length && lines[li].trim() !== '---') {
      const fm = /^title\s*:\s*(.*)$/.exec(lines[li]);
      if (fm) {
        let v = fm[1].trim();
        if (v[0] === '"') {
          try { v = JSON.parse(v); } catch (e) { v = v.replace(/^"|"$/g, ''); }
        } else if (v[0] === "'") {
          v = v.replace(/^'|'$/g, '');
        }
        title = mmdText(v);
      }
      li++;
    }
    if (li < lines.length) li++;
  }

  const states = [];
  const byRaw = new Map();
  const byId = new Map();
  const usedIds = new Set();
  const transitions = [];
  const noteDecls = [];
  const classDefs = [];
  const classOps = [];
  const inlineClasses = [];
  const directives = [];

  const rootScope = { id: null, activeParentId: null, state: null, startId: null, endId: null, regionCount: 0 };
  const scopeStack = [rootScope];
  const curScope = () => scopeStack[scopeStack.length - 1];

  const takeId = (base) => {
    let candidate = base;
    let k = 2;
    while (usedIds.has(candidate)) candidate = base + '_' + k++;
    usedIds.add(candidate);
    return candidate;
  };

  const ensureState = (raw, classes, lineNum) => {
    let st = byRaw.get(raw);
    if (!st) {
      const id = mmdSafeId(raw, usedIds);
      st = { id, kind: 'state' };
      const parentId = curScope().activeParentId;
      if (parentId) st.parent = parentId;
      states.push(st);
      byRaw.set(raw, st);
      byId.set(id, st);
    }
    if (classes) {
      inlineClasses.push({ st, classes, line: lineNum });
    }
    return st;
  };

  const ensurePseudo = (role) => {
    const scope = curScope();
    const key = role === 'start' ? 'startId' : 'endId';
    if (scope[key]) return scope[key];
    const base = scope.activeParentId ? scope.activeParentId + '_' + role : role;
    const id = takeId(base);
    const st = { id, kind: role };
    if (scope.activeParentId) st.parent = scope.activeParentId;
    states.push(st);
    byId.set(id, st);
    scope[key] = id;
    return id;
  };

  const splitTokenAndClasses = (tok) => {
    const parts = String(tok).split(':::');
    return { raw: parts[0].trim(), classes: parts.slice(1).join(',') };
  };

  const resolveEnd = (tok, role, lineNum) => {
    const { raw, classes } = splitTokenAndClasses(tok);
    if (raw === '[*]') return ensurePseudo(role);
    return ensureState(raw, classes, lineNum).id;
  };

  const splitConcurrentRegion = (scope) => {
    if (!warnedConcurrent) {
      warnedConcurrent = true;
      warnings.push('[WARN] Concurrent regions (--) are deferred to v2; converted into nested sub-states.');
    }
    if (scope.regionCount === 0) {
      const r1Id = takeId(scope.id + '_r1');
      const r1 = { id: r1Id, kind: 'composite', parent: scope.id };
      const parentIdx = states.indexOf(scope.state);
      states.splice(parentIdx + 1, 0, r1);
      byId.set(r1Id, r1);
      states.forEach((s) => {
        if (s !== r1 && s.parent === scope.id) s.parent = r1Id;
      });
      scope.regionCount = 1;
    }
    scope.regionCount += 1;
    const rId = takeId(scope.id + '_r' + scope.regionCount);
    const r = { id: rId, kind: 'composite', parent: scope.id };
    states.push(r);
    byId.set(rId, r);
    scope.activeParentId = rId;
    scope.startId = null;
    scope.endId = null;
  };

  let headerSeen = false;
  let direction = null;
  let noteBlock = null;
  let inAccDescr = false;
  let pendingComposite = null;

  const parseStatement = (stmt) => {
    let s = stmt.trim();
    if (!s) return;
    if (!/#\w+;$/.test(s)) s = s.replace(/;\s*$/, '').trim();
    if (!s) return;

    if (s === '{') {
      if (pendingComposite) {
        pendingComposite.kind = 'composite';
        scopeStack.push({
          id: pendingComposite.id,
          activeParentId: pendingComposite.id,
          state: pendingComposite,
          startId: null,
          endId: null,
          regionCount: 0,
        });
        pendingComposite = null;
      } else {
        warnings.push('[WARN] line ' + ln + ': unexpected "{" ignored');
      }
      return;
    }
    pendingComposite = null;

    if (s === '}') {
      if (scopeStack.length > 1) scopeStack.pop();
      else warnings.push('[WARN] line ' + ln + ': unexpected "}" ignored');
      return;
    }

    if (s === '--') {
      if (scopeStack.length > 1) splitConcurrentRegion(curScope());
      else warnings.push('[WARN] line ' + ln + ': concurrent divider "--" outside composite state ignored');
      return;
    }

    let m;
    if ((m = /^direction\s+(\w+)$/i.exec(s))) {
      const rawDir = m[1].toUpperCase();
      if (scopeStack.length > 1) {
        infoOnce('inner-dir', 'line ' + ln + ': direction inside composite state is ignored');
        return;
      }
      if (rawDir === 'LR' || rawDir === 'TB') {
        direction = rawDir;
      } else if (rawDir === 'TD') {
        direction = 'TB';
      } else if (rawDir === 'RL' || rawDir === 'BT') {
        const norm = rawDir === 'RL' ? 'LR' : 'TB';
        direction = norm;
        warnings.push('[WARN] line ' + ln + ': direction "' + rawDir + '" normalized to "' + norm + '"');
      } else {
        warnings.push('[WARN] line ' + ln + ': unknown direction "' + rawDir + '" ignored');
      }
      return;
    }

    if ((m = /^classDef\s+(\S+)\s+([\s\S]+)$/i.exec(s))) {
      classDefs.push({ name: m[1], props: m[2].trim(), line: ln });
      return;
    }

    if ((m = /^class\s+(.+?)\s+(\S+)$/i.exec(s))) {
      classOps.push({ ids: m[1], classes: m[2], line: ln });
      return;
    }

    if ((m = /^(style|linkStyle|accTitle|accDescr)\b/i.exec(s))) {
      const kw = m[1];
      if (/^accDescr\s*\{/i.test(s) && !s.includes('}')) inAccDescr = true;
      infoOnce('ign:' + kw.toLowerCase(), 'line ' + ln + ': ' + kw + ' statements are ignored');
      return;
    }

    // Notes
    if ((m = /^note\s+(left|right)\s+of\s+(\S+?)\s*:\s*([\s\S]*)$/i.exec(s))) {
      noteDecls.push({ side: m[1].toLowerCase(), target: m[2], text: mmdText(m[3]), line: ln });
      return;
    }
    if ((m = /^note\s+(left|right)\s+of\s+(\S+)\s*$/i.exec(s))) {
      noteBlock = { side: m[1].toLowerCase(), target: m[2], lines: [], line: ln };
      return;
    }

    // Composite state opener: state "Display" as id { ... } or state id { ... }
    if ((m = /^state\s+"([^"]*)"\s+as\s+([A-Za-z0-9_\u0080-\uFFFF-]+)(?::::([\w-]+(?::::[\w-]+)*))?\s*\{([\s\S]*)$/i.exec(s))) {
      const st = ensureState(m[2], m[3] ? m[3].replace(/:::/g, ',') : '', ln);
      st.kind = 'composite';
      const label = mmdText(m[1]);
      if (label) st.name = label;
      scopeStack.push({ id: st.id, activeParentId: st.id, state: st, startId: null, endId: null, regionCount: 0 });
      if (m[4].trim()) parseStatement(m[4]);
      return;
    }
    if ((m = /^state\s+([A-Za-z0-9_\u0080-\uFFFF-]+)(?::::([\w-]+(?::::[\w-]+)*))?\s*\{([\s\S]*)$/i.exec(s))) {
      const st = ensureState(m[1], m[2] ? m[2].replace(/:::/g, ',') : '', ln);
      st.kind = 'composite';
      scopeStack.push({ id: st.id, activeParentId: st.id, state: st, startId: null, endId: null, regionCount: 0 });
      if (m[3].trim()) parseStatement(m[3]);
      return;
    }

    // Stereotypes: state ["Label" as] id <<choice|fork|join>> or [[choice|fork|join]]
    if ((m = /^state\s+(?:"([^"]*)"\s+as\s+)?([A-Za-z0-9_\u0080-\uFFFF-]+)(?::::([\w-]+(?::::[\w-]+)*))?\s+(?:<<|«|\[\[)\s*(choice|fork|join)\s*(?:>>|»|\]\])$/i.exec(s))) {
      const st = ensureState(m[2], m[3] ? m[3].replace(/:::/g, ',') : '', ln);
      st.kind = m[4].toLowerCase();
      if (m[1] !== undefined) {
        const label = mmdText(m[1]);
        if (label) st.name = label;
      }
      return;
    }

    // Aliased state: state "Display Name" as id
    if ((m = /^state\s+"([^"]*)"\s+as\s+([A-Za-z0-9_\u0080-\uFFFF-]+)(?::::([\w-]+(?::::[\w-]+)*))?$/i.exec(s))) {
      const st = ensureState(m[2], m[3] ? m[3].replace(/:::/g, ',') : '', ln);
      const label = mmdText(m[1]);
      if (label) st.name = label;
      pendingComposite = st;
      return;
    }

    // Plain state declaration: state id
    if ((m = /^state\s+([A-Za-z0-9_\u0080-\uFFFF-]+)(?::::([\w-]+(?::::[\w-]+)*))?$/i.exec(s))) {
      const st = ensureState(m[1], m[2] ? m[2].replace(/:::/g, ',') : '', ln);
      pendingComposite = st;
      return;
    }

    // Transitions: from --> to [: label]
    if ((m = /^(\[\*\]|[A-Za-z0-9_\u0080-\uFFFF-]+(?::::[\w-]+)*)\s*-->\s*(\[\*\]|[A-Za-z0-9_\u0080-\uFFFF-]+(?::::[\w-]+)*)(?:\s*:(?!::)\s*([\s\S]*))?$/.exec(s))) {
      const fromId = resolveEnd(m[1], 'start', ln);
      const toId = resolveEnd(m[2], 'end', ln);
      const tr = { id: 't' + (transitions.length + 1), from: fromId, to: toId };
      if (m[3] !== undefined) {
        const label = mmdText(m[3]);
        if (label) tr.label = label;
      }
      transitions.push(tr);
      return;
    }

    // State description: id : line
    if ((m = /^([A-Za-z0-9_\u0080-\uFFFF-]+)(?::::([\w-]+(?::::[\w-]+)*))?\s*:(?!::)\s*([\s\S]*)$/.exec(s))) {
      if (!MMD_STATE_RESERVED.has(m[1].toLowerCase())) {
        const st = ensureState(m[1], m[2] ? m[2].replace(/:::/g, ',') : '', ln);
        const desc = mmdText(m[3]);
        if (desc) {
          if (!st.descriptions) st.descriptions = [];
          st.descriptions.push(desc);
        }
        return;
      }
    }

    // Bare state id (e.g. `Idle` or `Idle:::c1`)
    if ((m = /^([A-Za-z0-9_\u0080-\uFFFF-]+)(?::::([\w-]+(?::::[\w-]+)*))?$/.exec(s))) {
      if (!MMD_STATE_RESERVED.has(m[1].toLowerCase())) {
        ensureState(m[1], m[2] ? m[2].replace(/:::/g, ',') : '', ln);
        return;
      }
    }

    warnings.push('[WARN] line ' + ln + ': not understood, skipped: ' + s.slice(0, 60));
  };

  for (; li < lines.length; li++) {
    ln = li + 1;
    const raw = lines[li].trim();
    if (inAccDescr) {
      if (raw.includes('}')) inAccDescr = false;
      continue;
    }
    if (noteBlock) {
      if (/^end\s+note$/i.test(raw)) {
        noteDecls.push({
          side: noteBlock.side,
          target: noteBlock.target,
          text: mmdText(noteBlock.lines.join('\n')),
          line: noteBlock.line,
        });
        noteBlock = null;
      } else {
        noteBlock.lines.push(raw);
      }
      continue;
    }
    if (!raw) continue;
    if (raw.startsWith('%%')) {
      const dm = /^%%\s*@(\w+)\s*([\s\S]*)$/.exec(raw);
      if (dm) directives.push({ key: dm[1], args: dm[2].trim(), line: ln });
      continue;
    }
    const lineNoComment = mmdStateStripInlineComment(raw);
    if (!headerSeen) {
      if (!/^stateDiagram(?:-v2)?(?:\s|;|$)/i.test(lineNoComment)) {
        throw new Error('line ' + ln + ': expected "stateDiagram-v2" or "stateDiagram"');
      }
      headerSeen = true;
      const rest = lineNoComment.replace(/^stateDiagram(?:-v2)?\s*/i, '').trim();
      if (rest) parseStatement(rest);
      continue;
    }
    // Check for trailing `}` on a statement line (e.g. `A --> B }`)
    if (lineNoComment.length > 1 && lineNoComment.endsWith('}') && !lineNoComment.includes('{')) {
      parseStatement(lineNoComment.slice(0, -1));
      parseStatement('}');
    } else {
      parseStatement(lineNoComment);
    }
  }

  if (!headerSeen) throw new Error('line 1: expected "stateDiagram-v2" or "stateDiagram"');
  if (noteBlock) {
    warnings.push('[WARN] line ' + noteBlock.line + ': note block is not closed with "end note"');
    noteDecls.push({
      side: noteBlock.side,
      target: noteBlock.target,
      text: mmdText(noteBlock.lines.join('\n')),
      line: noteBlock.line,
    });
  }
  if (scopeStack.length > 1) {
    warnings.push('[WARN] unclosed composite state "' + scopeStack[scopeStack.length - 1].id + '"');
  }

  // Class definitions -> palette slots "1".."8"
  const palette = mmdStatePalette(opts).map(mmdStateNormHex);
  const classSlots = new Map();
  const usedSlots = new Set();
  const nextSlotRef = { i: 0 };
  classDefs.forEach((cd) => {
    let slot = null;
    const fm = /(?:^|[,;\s])fill\s*:\s*([^,;\s]+)/i.exec(cd.props);
    if (fm) {
      const hex = mmdStateNormHex(fm[1]);
      if (hex) {
        const idx = palette.indexOf(hex);
        if (idx >= 0 && idx < 8) slot = String(idx + 1);
      }
    }
    if (!slot && /^c([1-8])$/.test(cd.name)) slot = cd.name.slice(1);
    if (!slot) {
      for (let s = 1; s <= 8; s++) {
        if (!usedSlots.has(String(s))) {
          slot = String(s);
          break;
        }
      }
      if (!slot) slot = String((nextSlotRef.i++ % 8) + 1);
    }
    usedSlots.add(slot);
    classSlots.set(cd.name, slot);
  });

  const lookupState = (tok) => {
    const cleanTok = String(tok || '').trim();
    return byRaw.get(cleanTok) || byId.get(cleanTok) || null;
  };

  const applyClassTokens = (st, classes) => {
    String(classes || '').split(/[\s,]+/).filter(Boolean).forEach((c) => {
      if (classSlots.has(c)) st.color = classSlots.get(c);
      else if (/^c([1-8])$/.test(c)) st.color = c.slice(1);
      else if (c === 'collapsed' && st.kind === 'composite') st.collapsed = true;
      else infoOnce('cls:' + c, 'class "' + c + '" is not used by state diagrams, ignored');
    });
  };

  inlineClasses.forEach(({ st, classes }) => applyClassTokens(st, classes));
  classOps.forEach((op) => {
    op.ids.split(',').map((x) => x.trim()).filter(Boolean).forEach((tok) => {
      const st = lookupState(tok);
      if (st) applyClassTokens(st, op.classes);
      else warnings.push('[WARN] line ' + op.line + ': class names unknown state "' + tok + '"');
    });
  });

  // Notes
  const notes = [];
  noteDecls.forEach((nd) => {
    const st = lookupState(nd.target);
    if (!st) {
      warnings.push('[WARN] line ' + nd.line + ': note names unknown state "' + nd.target + '"');
      return;
    }
    notes.push({
      id: 'n' + (notes.length + 1),
      text: nd.text,
      states: [st.id],
      side: nd.side,
    });
  });

  // Directives (`%% @...`)
  const colorKey = {};
  let showDetails = true;
  let showNotes = false;
  let schemaVersion = 1;
  directives.forEach((d) => {
    const a = d.args;
    let m;
    switch (d.key) {
      case 'schemaVersion': {
        const n = Number(a);
        if (a !== '' && Number.isInteger(n) && n >= 1) schemaVersion = n;
        break;
      }
      case 'showDetails':
        showDetails = !/^false$/i.test(a);
        break;
      case 'showNotes':
        showNotes = !/^false$/i.test(a);
        break;
      case 'colorKey':
        if ((m = /^(\S+)\s+([\s\S]+)$/.exec(a))) colorKey[m[1]] = mmdText(m[2]);
        else warnings.push('[WARN] line ' + d.line + ': @colorKey needs "<slot> <label>"');
        break;
      case 'collapsed': {
        const ids = a.split(/[\s,]+/).filter(Boolean);
        if (!ids.length) {
          warnings.push('[WARN] line ' + d.line + ': @collapsed needs a state id');
          break;
        }
        ids.forEach((tok) => {
          const st = lookupState(tok);
          if (st) st.collapsed = true;
          else warnings.push('[WARN] line ' + d.line + ': @collapsed names unknown state "' + tok + '"');
        });
        break;
      }
      case 'color':
        if ((m = /^(\S+)\s+(\S+)$/.exec(a))) {
          const st = lookupState(m[1]);
          if (st) st.color = m[2];
          else warnings.push('[WARN] line ' + d.line + ': @color names unknown state "' + m[1] + '"');
        }
        break;
      default:
        infoOnce('dir:' + d.key, 'line ' + d.line + ': directive @' + d.key + ' is not used by state diagrams, ignored');
    }
  });

  const data = {
    diagramType: 'state',
    schemaVersion,
  };
  if (title) data.title = title;
  data.direction = direction || 'LR';
  data.showDetails = showDetails;
  data.showNotes = showNotes;
  if (Object.keys(colorKey).length) data.colorKey = colorKey;
  data.states = states;
  data.transitions = transitions;
  if (notes.length) data.notes = notes;

  return { data, infos, warnings };
}

function toMermaid(data, opts) {
  opts = opts || {};
  const d = data || {};
  const states = Array.isArray(d.states) ? d.states : [];
  const transitions = Array.isArray(d.transitions) ? d.transitions : [];
  const notes = Array.isArray(d.notes) ? d.notes : [];

  const byId = new Map(states.map((s) => [s.id, s]));
  const used = new Set();
  const safeIds = new Map();
  states.forEach((s) => {
    if (!s || s.id == null) return;
    const kind = s.kind || 'state';
    if (kind === 'start' || kind === 'end') return;
    if (!safeIds.has(s.id)) safeIds.set(s.id, mmdSafeId(s.id, used));
  });
  const sid = (id) => safeIds.get(id) || mmdSafeId(id);

  // Ancestor chain (nearest first) for LCA placement of transitions
  const ancestorsOf = (id) => {
    const chain = [];
    const seen = new Set();
    let cur = byId.get(id);
    while (cur && cur.parent && byId.has(cur.parent) && !seen.has(cur.parent)) {
      seen.add(cur.parent);
      chain.push(cur.parent);
      cur = byId.get(cur.parent);
    }
    return chain;
  };
  const lcaScope = (fromId, toId) => {
    const a = ancestorsOf(fromId);
    const bSet = new Set(ancestorsOf(toId));
    for (let i = 0; i < a.length; i++) {
      if (bSet.has(a[i])) return a[i];
    }
    return null;
  };

  // Bucket states, transitions, and notes by parent scope
  const childrenByParent = new Map();
  states.forEach((s) => {
    const p = s.parent && byId.has(s.parent) ? s.parent : null;
    if (!childrenByParent.has(p)) childrenByParent.set(p, []);
    childrenByParent.get(p).push(s);
  });

  const transByScope = new Map();
  transitions.forEach((tr) => {
    const f = byId.get(tr.from);
    const t = byId.get(tr.to);
    if (!f || !t) return;
    const scopeId = lcaScope(tr.from, tr.to);
    if (!transByScope.has(scopeId)) transByScope.set(scopeId, []);
    transByScope.get(scopeId).push(tr);
  });

  const notesByScope = new Map();
  notes.forEach((nt) => {
    const targetIds = Array.isArray(nt.states) && nt.states.length ? nt.states : (nt.target ? [nt.target] : []);
    const targetId = targetIds.find((id) => {
      const s = byId.get(id);
      return s && s.kind !== 'start' && s.kind !== 'end';
    });
    if (!targetId) return;
    const targetState = byId.get(targetId);
    const scopeId = targetState.parent && byId.has(targetState.parent) ? targetState.parent : null;
    if (!notesByScope.has(scopeId)) notesByScope.set(scopeId, []);
    notesByScope.get(scopeId).push({ nt, targetId });
  });

  const out = [];
  if (d.title) out.push('---', 'title: ' + JSON.stringify(String(d.title)), '---');
  out.push('stateDiagram-v2');
  out.push('  direction ' + (d.direction === 'TB' ? 'TB' : 'LR'));

  if (d.showDetails === false) out.push('  %% @showDetails false');
  if (d.showNotes === true) out.push('  %% @showNotes true');
  Object.keys(d.colorKey || {}).sort((a, b) => Number(a) - Number(b)).forEach((k) => {
    out.push('  %% @colorKey ' + k + ' ' + String(d.colorKey[k]).replace(/\r?\n/g, ' ').trim());
  });
  states.forEach((s) => {
    if (s.kind === 'composite' && s.collapsed === true) out.push('  %% @collapsed ' + sid(s.id));
  });

  const tokenOf = (id) => {
    const s = byId.get(id);
    if (!s) return sid(id);
    if (s.kind === 'start' || s.kind === 'end') return '[*]';
    return sid(s.id);
  };

  const hasTransition = new Set();
  transitions.forEach((tr) => {
    if (tr.from) hasTransition.add(tr.from);
    if (tr.to) hasTransition.add(tr.to);
  });

  const emitScope = (scopeId, ind) => {
    (childrenByParent.get(scopeId) || []).forEach((s) => {
      const kind = s.kind || 'state';
      if (kind === 'start' || kind === 'end') return;
      const id = sid(s.id);
      if (kind === 'composite') {
        if (s.name != null && String(s.name) !== '' && String(s.name) !== id) {
          out.push(ind + 'state ' + mmdQuote(s.name) + ' as ' + id + ' {');
        } else {
          out.push(ind + 'state ' + id + ' {');
        }
        emitScope(s.id, ind + '  ');
        out.push(ind + '}');
      } else if (kind === 'choice' || kind === 'fork' || kind === 'join') {
        if (s.name != null && String(s.name) !== '' && String(s.name) !== id) {
          out.push(ind + 'state ' + mmdQuote(s.name) + ' as ' + id + ' <<' + kind + '>>');
        } else {
          out.push(ind + 'state ' + id + ' <<' + kind + '>>');
        }
      } else {
        if (s.name != null && String(s.name) !== '' && String(s.name) !== id) {
          out.push(ind + 'state ' + mmdQuote(s.name) + ' as ' + id);
        } else if ((!s.descriptions || !s.descriptions.length) && !hasTransition.has(s.id)) {
          out.push(ind + id);
        }
      }
      (s.descriptions || []).forEach((line) => {
        out.push(ind + id + ' : ' + mmdStateEscLine(line));
      });
    });

    (transByScope.get(scopeId) || []).forEach((tr) => {
      const fromTok = tokenOf(tr.from);
      const toTok = tokenOf(tr.to);
      const lbl = tr.label != null ? mmdStateEscLine(tr.label) : '';
      out.push(ind + fromTok + ' --> ' + toTok + (lbl ? ' : ' + lbl : ''));
    });

    (notesByScope.get(scopeId) || []).forEach(({ nt, targetId }) => {
      const side = nt.side === 'left' ? 'left' : 'right';
      const txt = String(nt.text == null ? '' : nt.text).replace(/\r\n?/g, '\n');
      if (txt.includes('\n')) {
        out.push(ind + 'note ' + side + ' of ' + sid(targetId));
        txt.split('\n').forEach((line) => out.push(ind + '  ' + line));
        out.push(ind + 'end note');
      } else {
        out.push(ind + 'note ' + side + ' of ' + sid(targetId) + ' : ' + txt.trim());
      }
    });
  };

  emitScope(null, '  ');

  // Colors: class / classDef for palette slots 1..8, @color comment for slot 9 or custom hex
  const bySlot = new Map();
  const customColors = [];
  states.forEach((s) => {
    const kind = s.kind || 'state';
    if (kind === 'start' || kind === 'end' || s.color == null || s.color === '') return;
    const c = String(s.color);
    if (/^[1-8]$/.test(c)) {
      if (!bySlot.has(c)) bySlot.set(c, []);
      bySlot.get(c).push(sid(s.id));
    } else {
      customColors.push([sid(s.id), c]);
    }
  });
  const palette = mmdStatePalette(opts);
  const sortedSlots = [...bySlot.keys()].sort((a, b) => Number(a) - Number(b));
  sortedSlots.forEach((slot) => {
    const hex = palette[Number(slot) - 1];
    if (hex) out.push('  classDef c' + slot + ' fill:' + hex);
  });
  sortedSlots.forEach((slot) => {
    out.push('  class ' + bySlot.get(slot).join(',') + ' c' + slot);
  });
  customColors.forEach(([id, c]) => out.push('  %% @color ' + id + ' ' + c));

  return out.join('\n') + '\n';
}
