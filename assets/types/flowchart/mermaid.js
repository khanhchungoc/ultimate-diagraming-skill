// Mermaid reader and writer for the flowchart type (plan: dev/plans/plan-mermaid-input.md).
// Plain script, globals only; it is concatenated after assets/shell/mermaid-flow.js, which holds the tokenizer.
//   fromMermaid(text)      -> { data, infos, warnings }   authoring JSON, no positions
//   toMermaid(data, opts)  -> string                      opts.palette: 8 hex colours for the slots c1..c8 (adds classDef lines);
//                                                         opts.stock: write for stock Mermaid (a lane repeated in a sub_ block gets its own id)

const MMD_FLOW_KNOWN_DIRECTIVES = ['type', 'icon', 'color', 'showNotes', 'laneOrder', 'schemaVersion', 'swimlanes', 'view', 'spec'];
const MMD_FLOW_FLAGS = ['isStart', 'isEnd'];
const MMD_FLOW_LAYOUT_KEYS = ['x', 'y', 'bx', 'by', 'height', 'width', 'w', 'h', 'fw', 'fh'];
const MMD_FLOW_MAX_DEPTH = 4;   // flow levels, 1 is the main flow (mirrors MAX_FLOW_DEPTH in scripts/subprocess_flow.py)
const MMD_FLOW_ENGINE_CONN = /^c_[a-z]+_(?:in|out)(?:_\d+)?$/;

function mmdFlowParseSpecs(text) {
  const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
  let li = 0;
  while (li < lines.length && !lines[li].trim()) li++;
  if (li < lines.length && lines[li].trim() === '---') {
    li++;
    while (li < lines.length && lines[li].trim() !== '---') li++;
    li++;
  }
  const entries = [];
  let curKey = null, curLines = [], inAcc = false;
  const flush = () => {
    if (curKey === null) return;
    while (curLines.length && !curLines[0].trim()) curLines.shift();
    while (curLines.length && !curLines[curLines.length - 1].trim()) curLines.pop();
    if (curLines.length) entries.push({ key: curKey, text: curLines.join('\n') });
    curKey = null;
    curLines = [];
  };
  for (; li < lines.length; li++) {
    const line = lines[li], trimmed = line.trim();
    if (inAcc) { if (trimmed.includes('}')) inAcc = false; continue; }
    if (/^accDescr\s*\{/.test(trimmed) && !trimmed.includes('}')) { flush(); inAcc = true; continue; }
    const start = /^\s*%%\s*@spec\s+(\S+)\s*$/.exec(line);
    if (start) {
      flush();
      curKey = start[1];
      continue;
    }
    if (curKey !== null) {
      if (/^\s*%%/.test(line)) {
        if (/^\s*%%\s*@\w+/.test(line)) flush();
        else curLines.push(line.replace(/^\s*%%\s?/, ''));
      } else {
        flush();
      }
    }
  }
  flush();
  return entries;
}

function mmdFlowAppendSpec(specs, key, entry) {
  const text = String(entry == null ? '' : entry).trim();
  if (!text) return;
  specs[key] = specs[key] ? `${specs[key]}\n\n${text}` : text;
}

function mmdFlowCleanSpecNodes(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  raw.forEach((item) => {
    const s = item ? String(item).trim() : '';
    if (s && !out.includes(s)) out.push(s);
  });
  return out;
}

function mmdFlowOrderSpecs(specs, nodes) {
  if (!specs || typeof specs !== 'object' || Array.isArray(specs)) return {};
  const clean = {};
  Object.keys(specs).forEach((k) => {
    const v = specs[k];
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (trimmed) clean[k] = trimmed;
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const body = String(v.body == null ? '' : v.body).trim();
      if (body) clean[k] = { nodes: mmdFlowCleanSpecNodes(v.nodes), body };
    }
  });
  const ordered = {};
  if ('_overview' in clean) ordered._overview = clean._overview;
  (nodes || []).forEach((n) => {
    const id = n && n.id;
    if (typeof id !== 'string') return;
    if (id in clean && !(id in ordered)) ordered[id] = clean[id];
    Object.keys(clean)
      .filter((k) => !(k in ordered) && typeof clean[k] === 'object' && clean[k].nodes.length && clean[k].nodes[0] === id)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .forEach((k) => { ordered[k] = clean[k]; });
  });
  Object.keys(clean).filter((k) => !(k in ordered)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .forEach((k) => { ordered[k] = clean[k]; });
  return ordered;
}

function mmdFlowMigrateNotesToSpecs(notes, specs) {
  const out = {};
  if (specs && typeof specs === 'object' && !Array.isArray(specs)) {
    Object.keys(specs).forEach((k) => {
      const v = specs[k];
      if (typeof v === 'string') mmdFlowAppendSpec(out, k, v);
      else if (v && typeof v === 'object' && !Array.isArray(v)) {
        const body = String(v.body == null ? '' : v.body).trim();
        if (body) out[k] = { nodes: mmdFlowCleanSpecNodes(v.nodes), body };
      }
    });
  }
  (notes || []).forEach((n) => {
    if (!n || typeof n !== 'object') return;
    const text = String(n.text == null ? '' : n.text).replace(/<br\s*\/?>/gi, '\n').trim();
    if (!text) return;
    const ids = Array.isArray(n.nodes) ? n.nodes.filter(Boolean).map(String) : [];
    if (!ids.length) mmdFlowAppendSpec(out, '_overview', text);
    else {
      const entry = ids.length > 1 ? `${text}\n_Applies also to: ${ids.slice(1).join(', ')}_` : text;
      mmdFlowAppendSpec(out, ids[0], entry);
    }
  });
  return out;
}

function mmdFlowCollapseConnectors(nodes, edges) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const isEngineConn = (n) => !!n && n.type === 'connector' && MMD_FLOW_ENGINE_CONN.test(String(n.id || ''));
  const letterOf = (n) => String((n && n.label) || '').trim().toUpperCase();
  const ins = new Map(), outs = new Map();
  edges.forEach((e) => {
    if (isEngineConn(byId.get(e.to))) {
      if (!ins.has(e.to)) ins.set(e.to, []);
      ins.get(e.to).push(e);
    }
    if (isEngineConn(byId.get(e.from))) {
      if (!outs.has(e.from)) outs.set(e.from, []);
      outs.get(e.from).push(e);
    }
  });
  const satOf = new Map();
  nodes.forEach((n) => {
    if (!isEngineConn(n)) return;
    const i = ins.get(n.id) || [], o = outs.get(n.id) || [];
    const role = i.length && !o.length ? 'in' : (o.length && !i.length ? 'out' : null);
    const stub = role === 'in' ? i[0] : role === 'out' ? o[0] : null;
    const anchor = stub && byId.get(role === 'in' ? stub.from : stub.to);
    if (!anchor || anchor.type === 'connector') return;
    satOf.set(n.id, { node: n, role, letter: letterOf(n) });
  });
  const inLetters = new Set(), outOf = new Map();
  satOf.forEach((s) => {
    if (s.role === 'in') inLetters.add(s.letter);
    else if (s.role === 'out' && !outOf.has(s.letter)) outOf.set(s.letter, s);
  });
  const active = new Set([...satOf.values()]
    .filter((s) => inLetters.has(s.letter) && outOf.has(s.letter) && (s.role === 'in' || outOf.get(s.letter).node.id === s.node.id))
    .map((s) => s.node.id));
  if (!active.size) return { nodes, edges };
  const flat = [];
  edges.forEach((e) => {
    if (active.has(e.to)) {
      const so = outOf.get(satOf.get(e.to).letter);
      (outs.get(so.node.id) || []).forEach((o, k) => {
        const tgt = byId.get(o.to);
        if (!tgt || tgt.type === 'connector') return;
        const v = { id: k ? `${e.id}~${o.id}` : e.id, from: e.from, to: o.to, label: e.label || o.label || '' };
        if (e.feedback) v.feedback = true;
        flat.push(v);
      });
      return;
    }
    if (active.has(e.from)) return;
    flat.push(e);
  });
  return { nodes: nodes.filter((n) => !active.has(n.id)), edges: flat };
}

function fromMermaid(text) {
  return fromMermaidAst(mmdParseFlow(text), mmdFlowParseSpecs(text));
}

function fromMermaidAst(ast, specEntries) {
  const infos = [], warnings = [];
  const seen = new Set();
  const infoOnce = (kind, msg) => { if (!seen.has(kind)) { seen.add(kind); infos.push(msg); } };

  // Directives: known keys first, then item extras (`%% @key id[,id] value` where an id is a node or lane)
  const dir = { laneOrder: null, schemaVersion: null, swimlanes: null, view: null, icons: {}, colors: {}, extras: [] };
  const sgById = new Map(ast.subgraphs.map((s) => [s.id, s]));
  const nodeIds = new Set(ast.nodes.filter((n) => !sgById.has(n.id)).map((n) => n.id));
  ast.directives.forEach((d) => {
    const sp = d.args.search(/\s/);
    const first = sp < 0 ? d.args : d.args.slice(0, sp), rest = sp < 0 ? '' : d.args.slice(sp).trim();
    if (d.key === 'showNotes' || d.key === 'spec') { /* legacy showNotes ignored; @spec blocks parsed separately */ }
    else if (d.key === 'laneOrder') dir.laneOrder = d.args;
    else if (d.key === 'schemaVersion') dir.schemaVersion = Number(d.args);
    else if (d.key === 'swimlanes') dir.swimlanes = d.args !== 'false';
    else if (d.key === 'view') dir.view = ['boxes', 'swimlanes'].includes(d.args.trim()) ? d.args.trim() : null;   // `%% @view boxes|swimlanes`: open in that view
    else if (d.key === 'color') first.split(',').forEach((id) => { dir.colors[id] = rest; });   // a lane colour that is not a palette slot
    else if (d.key === 'type') { /* the use case switch; nothing to do here */ } else if (d.key === 'icon') first.split(',').forEach((id) => { dir.icons[id] = rest; });
    else if (first && first.split(',').every((id) => nodeIds.has(id) || sgById.has(id))) dir.extras.push({ key: d.key, ids: first.split(','), value: rest });
    else infoOnce('dir:' + d.key, `[INFO] line ${d.line}: directive @${d.key} is not used by flowcharts, ignored`);
  });
  if (ast.dirRaw === 'RL' || ast.dirRaw === 'BT') infos.push(`[INFO] direction ${ast.dirRaw} mapped to ${ast.dir}`);
  const kinds = {};
  ast.ignored.forEach((g) => { const k = g.text.split(/\s/)[0]; (kinds[k] = kinds[k] || []).push(g); });
  Object.keys(kinds).forEach((k) => {
    const onlySlots = k === 'classDef' && kinds[k].every((g) => /^classDef\s+c[1-8]\s/.test(g.text));
    if (!onlySlots) infos.push(`[INFO] line ${kinds[k][0].line}: ${k} statements are ignored (${kinds[k].length})`);
  });

  // Lanes: top-level subgraphs, and the lanes written inside a `sub_<slug>` block (a child flow; a block may hold another one, up to
  // level MMD_FLOW_MAX_DEPTH); the same lane id in several places is one lane (the first occurrence names it). Deeper subgraphs
  // flatten into their lane.
  const upOf = (s) => (s.parent ? sgById.get(s.parent) : null);
  const levelOf = (s) => {   // the flow level a `sub_` block opens, 0 when it is none (not in a flow block, or deeper than the limit)
    if (!/^sub_/.test(s.id)) return 0;
    const p = upOf(s);
    if (!p) return 2;
    const pl = levelOf(p);
    return pl && pl < MMD_FLOW_MAX_DEPTH ? pl + 1 : 0;
  };
  const isSub = (s) => levelOf(s) > 0;
  const flowOf = (s) => { while (s && !isSub(s)) s = upOf(s); return s ? s.id : null; };   // the nearest flow block, itself included
  const isLane = (s) => !isSub(s) && !/^sub_/.test(s.id) && (s.parent || null) === flowOf(s);
  const laneOf = (sg) => { while (sg && !isLane(sg) && !isSub(sg)) sg = upOf(sg); return sg && isLane(sg) ? sg : null; };
  const nested = ast.subgraphs.filter((s) => !isSub(s) && !isLane(s));
  if (nested.length) infos.push(`[INFO] nested subgraphs flattened into their top-level lane: ${nested.map((s) => s.id).join(', ')}`);
  const laneIdOf = (id) => (/^[\w-]+$/.test(id) ? id : mmdSafeId(id));
  // Stock Mermaid merges a lane id repeated in another block, so "Copy as Mermaid" writes it as `lane_x__<slug>` inside a `sub_<slug>`
  const baseId = (s) => { const f = flowOf(s); return f && s.id.endsWith('__' + f.slice(4)) ? s.id.slice(0, -(f.length - 2)) : s.id; };
  const laneSgs = ast.subgraphs.filter(isLane);
  // No subgraph: no lanes at all (the engine creates its own lane-main). `%% @swimlanes false` keeps written lanes hidden.
  const swimlanes = laneSgs.length > 0 && dir.swimlanes !== false;
  const lanes = [], laneNamed = new Map();
  laneSgs.forEach((s) => {
    const id = laneIdOf(baseId(s)), first = laneNamed.get(id);
    if (first) {
      if (s.title !== s.id && s.title !== first) warnings.push(`[WARN] line ${s.line}: lane ${id} is named "${s.title}" here and "${first}" first; the first name wins`);
      return;
    }
    laneNamed.set(id, s.title);
    const l = { id, name: s.title };
    const b = baseId(s), same = laneSgs.filter((t) => laneIdOf(baseId(t)) === id);
    if (dir.icons[b]) l.icon = dir.icons[b];
    const c = same.flatMap((t) => t.classes).map((x) => /^c([1-8])$/.exec(x)).find(Boolean);
    if (c) l.color = c[1];
    else if (dir.colors[b]) l.color = dir.colors[b];
    lanes.push(l);
  });
  const laneOfNode = new Map(), tabOfNode = new Map(), firstLane = new Map();
  laneSgs.forEach((s) => { if (!firstLane.has(flowOf(s))) firstLane.set(flowOf(s), laneIdOf(baseId(s))); });
  ast.subgraphs.forEach((s) => s.nodes.forEach((id) => {
    tabOfNode.set(id, flowOf(s));
    const lane = isSub(s) ? null : laneOf(s);
    if (lane) laneOfNode.set(id, laneIdOf(baseId(lane)));
  }));
  const tabOf = (id) => tabOfNode.get(id) || null;

  // Legacy notes: flag-shaped nodes whose every edge is dotted (migrated into specs)
  const flowNodes = ast.nodes.filter((n) => !sgById.has(n.id));
  const incident = (id) => ast.edges.filter((e) => e.from === id || e.to === id);
  const noteSet = new Set(flowNodes.filter((n) => (n.shape === 'odd' || n.shape === 'flag')
    && incident(n.id).every((e) => e.stroke === 'dotted')).map((n) => n.id));
  const real = flowNodes.filter((n) => !noteSet.has(n.id));
  const realIds = new Set(real.map((n) => n.id));

  const notes = [...noteSet].map((id) => {
    const n = ast.nodes.find((x) => x.id === id);
    const links = [];
    incident(id).forEach((e) => { const o = e.from === id ? e.to : e.from; if (realIds.has(o) && !links.includes(o)) links.push(o); });
    return { id, text: n.label, nodes: links };
  });

  // Flow edges
  const dropped = new Set();
  const flow = ast.edges.filter((e) => {
    if (noteSet.has(e.from) || noteSet.has(e.to)) return false;
    if (sgById.has(e.from) || sgById.has(e.to)) { dropped.add('sub'); return false; }
    if (e.stroke === 'invisible') { dropped.add('invisible'); return false; }
    return true;
  });
  if (dropped.has('sub')) infos.push('[INFO] edges to or from a subgraph are dropped');
  if (dropped.has('invisible')) infos.push('[INFO] invisible links (~~~) are layout hints and are dropped');
  if (flow.some((e) => e.head === 'none' && e.stroke !== 'thick')) infoOnce('headless', '[INFO] links without an arrow head are drawn as arrows');
  if (flow.some((e) => e.stroke === 'dotted')) infoOnce('dotted', '[INFO] dotted links between steps are drawn as arrows');
  if (flow.some((e) => e.head === 'circle' || e.head === 'cross' || e.both)) infoOnce('heads', '[INFO] circle, cross and two-way link ends are drawn as plain arrows');
  const hasOut = new Set(flow.map((e) => e.from));

  const SHAPE_TYPE = { rect: 'task', diamond: 'decision', subroutine: 'subprocess', subproc: 'subprocess', 'lean-r': 'io',
    cylinder: 'database', cyl: 'database', doc: 'document', delay: 'delay', 'sm-circ': 'start', 'fr-circ': 'end', 'f-circ': 'end', 'dbl-circ': 'end' };
  const lenient = {};
  let classIgnored = false;
  const nodes = real.map((n) => {
    let type = SHAPE_TYPE[n.shape];
    if (n.shape === 'stadium') type = n.classes.includes('isStart') ? 'start' : n.classes.includes('isEnd') ? 'end' : hasOut.has(n.id) ? 'start' : 'end';
    else if (n.shape === 'circle' && /^[A-Z]{1,2}$/.test(n.label)) type = 'connector';
    else if (!type) { type = 'task'; (lenient[n.shape] = lenient[n.shape] || []).push(n.id); }
    if (n.classes.some((c) => !MMD_FLOW_FLAGS.includes(c))) classIgnored = true;
    let laneId = laneOfNode.get(n.id);
    if (!laneId && firstLane.has(tabOf(n.id))) {
      laneId = firstLane.get(tabOf(n.id));
      warnings.push(`[WARN] line ${n.line}: step ${n.id} is outside every lane; put into lane ${laneId}`);
    }
    return laneId ? { id: n.id, laneId, type, label: n.label } : { id: n.id, type, label: n.label };
  });
  Object.keys(lenient).forEach((s) => infos.push(`[INFO] shape ${s} has no flowchart equivalent: ${lenient[s].join(', ')} read as task`));
  if (classIgnored) infos.push('[INFO] classes on steps are ignored (flowchart steps have no colour)');

  dir.extras.forEach((x) => x.ids.forEach((id) => {
    const target = nodes.find((n) => n.id === id) || lanes.find((l) => l.id === laneIdOf(id));
    if (target && !(x.key in target)) target[x.key] = x.value;
  }));

  const edges = flow.map((e, i) => {
    const o = { id: 'e' + (i + 1), from: e.from, to: e.to, label: e.label };
    if (e.stroke === 'thick') o.feedback = true;
    return o;
  });

  // Child flows: each `sub_<slug>` block holds its own steps, arrows and specs; nothing crosses its boundary
  const children = {};
  ast.subgraphs.filter(isSub).forEach((s) => {
    children[s.id.slice(4)] = { name: s.title, laneOrder: [...new Set(laneSgs.filter((l) => flowOf(l) === s.id).map((l) => laneIdOf(baseId(l))))], nodes: [], edges: [], specs: {} };
  });
  const parentTab = { nodes: [], edges: [], specs: {} };
  const into = (t) => (t ? children[t.slice(4)] : parentTab);
  nodes.forEach((n) => into(tabOf(n.id)).nodes.push(n));
  edges.forEach((e) => {
    if (tabOf(e.from) === tabOf(e.to)) into(tabOf(e.from)).edges.push(e);
    else warnings.push(`[WARN] edge ${e.from} --> ${e.to} crosses a sub_ boundary and is dropped (a child links to its parent by the slug only)`);
  });
  let multiSpecSeq = 1;
  (specEntries || []).forEach(({ key, text }) => {
    if (key === '_overview') mmdFlowAppendSpec(parentTab.specs, '_overview', text);
    else if (key.startsWith('sub_') && Object.prototype.hasOwnProperty.call(children, key.slice(4)) && !realIds.has(key)) {
      mmdFlowAppendSpec(children[key.slice(4)].specs, '_overview', text);
    } else if (key.startsWith('_unlinked:')) {
      const k = key.slice(10).trim() || `spec_${multiSpecSeq++}`;
      const body = String(text || '').trim();
      if (body) parentTab.specs[k] = { nodes: [], body };
    } else if (key.includes(',')) {
      const ids = [...new Set(key.split(',').map((s) => s.trim()).filter(Boolean))];
      const body = String(text || '').trim();
      if (!body || !ids.length) return;
      const target = into(tabOf(ids[0]));
      let sk = `spec_${multiSpecSeq++}`;
      while (sk in target.specs) sk = `spec_${multiSpecSeq++}`;
      target.specs[sk] = { nodes: ids, body };
    } else mmdFlowAppendSpec(into(tabOf(key)).specs, key, text);
  });
  notes.forEach((n) => {
    const t = n.nodes.length ? tabOf(n.nodes[0]) : tabOf(n.id), other = n.nodes.find((x) => tabOf(x) !== t);
    if (other) warnings.push(`[WARN] note ${n.id} is linked to steps in two flows; its link to ${other} is dropped`);
    const linked = n.nodes.filter((x) => tabOf(x) === t);
    const target = into(t);
    const text = String(n.text == null ? '' : n.text).replace(/<br\s*\/?>/gi, '\n').trim();
    if (!text) return;
    if (!linked.length) mmdFlowAppendSpec(target.specs, '_overview', text);
    else {
      const entry = linked.length > 1 ? `${text}\n_Applies also to: ${linked.slice(1).join(', ')}_` : text;
      mmdFlowAppendSpec(target.specs, linked[0], entry);
    }
  });

  const data = { diagramType: 'flowchart' };
  if (dir.schemaVersion != null && !isNaN(dir.schemaVersion)) data.schemaVersion = dir.schemaVersion;
  if (ast.title) data.title = ast.title;
  if (ast.dir) data.direction = ast.dir;
  if (!swimlanes) data.swimlanes = false;
  if (dir.view) data.view = dir.view;
  if (dir.laneOrder) data.laneOrder = dir.laneOrder;
  data.lanes = lanes;
  data.nodes = parentTab.nodes;
  data.edges = parentTab.edges;
  const rootSpecs = mmdFlowOrderSpecs(parentTab.specs, parentTab.nodes);
  if (Object.keys(rootSpecs).length) data.specs = rootSpecs;
  if (Object.keys(children).length) {
    Object.values(children).forEach((c) => {
      const cSpecs = mmdFlowOrderSpecs(c.specs, c.nodes);
      if (Object.keys(cSpecs).length) c.specs = cSpecs;
      else delete c.specs;
    });
    data.children = children;
  }
  return { data, infos, warnings };
}

// The lanes of the parent flow: those with a parent step, or that no child flow uses (an empty lane stays where it was added)
function mmdFlowParentLanes(data) {
  const kids = Object.values(data.children || {});
  const used = (nodes) => new Set((nodes || []).map((n) => n.laneId));
  const inParent = used(data.nodes), inKids = new Set();
  kids.forEach((c) => used(c.nodes).forEach((id) => inKids.add(id)) || (c.laneOrder || []).forEach((id) => inKids.add(id)));
  return (data.lanes || []).filter((l) => inParent.has(l.id) || !inKids.has(l.id));
}

function toMermaid(data, opts) {
  opts = opts || {};
  const used = new Set(), ids = new Map();
  const sid = (kind, raw) => { const k = kind + '\0' + raw; if (!ids.has(k)) ids.set(k, mmdSafeId(raw, used)); return ids.get(k); };
  const lanes = data.lanes || [];
  const kids = data.children || {};
  // The parent flow, then each child flow depth first, in the order its parent reaches the subprocess step; a flow whose step is
  // missing goes under the main flow. `depth` is 0 for the main flow; a child's block is written inside its parent's block.
  const main = { slug: null, depth: 0, kids: [], nodes: data.nodes || [], edges: data.edges || [], specs: mmdFlowMigrateNotesToSpecs(data.notes, data.specs), lanes: mmdFlowParentLanes(data) };
  const tabs = [main];
  const seen = new Set();
  const addKids = (up, nodes) => (nodes || []).forEach((n) => {
    if (!kids[n.id] || seen.has(n.id)) return;
    seen.add(n.id);
    const c = kids[n.id], byId = new Map(lanes.map((l) => [l.id, l]));
    const order = (c.laneOrder || []).concat((c.nodes || []).map((x) => x.laneId)).filter((id, i, a) => byId.has(id) && a.indexOf(id) === i);
    const t = { slug: n.id, depth: up.depth + 1, kids: [], name: c.name, nodes: c.nodes || [], edges: c.edges || [], specs: mmdFlowMigrateNotesToSpecs(c.notes, c.specs), lanes: order.map((id) => byId.get(id)) };
    up.kids.push(t);
    tabs.push(t);
    if (t.depth < MMD_FLOW_MAX_DEPTH - 1) addKids(t, c.nodes);
  });
  addKids(main, data.nodes);
  Object.keys(kids).forEach((k) => { if (!seen.has(k)) addKids(main, [{ id: k }]); });
  tabs.forEach((t) => {
    const collapsed = mmdFlowCollapseConnectors(t.nodes, t.edges);
    t.nodes = collapsed.nodes;
    const ids = new Set(t.nodes.map((n) => n.id));
    t.edges = collapsed.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  });
  lanes.forEach((l) => sid('l', l.id));
  tabs.forEach((t) => t.nodes.forEach((n) => sid('n', n.id)));
  const hasOut = new Set(tabs.flatMap((t) => t.edges.map((e) => e.from)));
  const nodes = tabs.flatMap((t) => t.nodes);
  const q = mmdQuote;
  const out = [];
  const flags = [];

  if (data.title) out.push('---', 'title: ' + JSON.stringify(String(data.title)), '---');
  out.push('flowchart' + (data.direction === 'LR' || data.direction === 'TB' ? ' ' + data.direction : ''));

  const dirs = [];
  if (data.laneOrder) dirs.push('%% @laneOrder ' + data.laneOrder);
  if (data.swimlanes === false && lanes.length) dirs.push('%% @swimlanes false');
  if (data.view) dirs.push('%% @view ' + data.view);
  lanes.forEach((l) => { if (l.color != null && !/^[1-8]$/.test(String(l.color))) dirs.push(`%% @color ${sid('l', l.id)} ${l.color}`); });
  lanes.forEach((l) => { if (l.icon) dirs.push(`%% @icon ${sid('l', l.id)} ${l.icon}`); });
  const extras = (o, id) => Object.keys(o).forEach((k) => {
    if (['id', 'laneId', 'type', 'label', 'name', 'icon', 'color', 'colorKey'].includes(k) || MMD_FLOW_KNOWN_DIRECTIVES.includes(k)
      || MMD_FLOW_LAYOUT_KEYS.includes(k) || !/^\w+$/.test(k)) return;
    if (typeof o[k] === 'string' && o[k] && !/[\r\n]/.test(o[k])) dirs.push(`%% @${k} ${id} ${o[k]}`);
  });
  lanes.forEach((l) => extras(l, sid('l', l.id)));
  nodes.forEach((n) => extras(n, sid('n', n.id)));
  dirs.forEach((d) => out.push('  ' + d));

  const decl = (n) => {
    const id = sid('n', n.id), L = String(n.label == null ? '' : n.label).trim();
    switch (n.type) {
      case 'start':
        if (L && !hasOut.has(n.id)) flags.push(`class ${id} isStart`);
        return L ? `${id}([${q(L)}])` : `${id}@{ shape: sm-circ }`;
      case 'end':
        if (L && hasOut.has(n.id)) flags.push(`class ${id} isEnd`);
        return L ? `${id}([${q(L)}])` : `${id}@{ shape: fr-circ }`;
      case 'decision': return `${id}{${q(L)}}`;
      case 'subprocess': return `${id}[[${q(L)}]]`;
      case 'io': return `${id}[/${q(L)}/]`;
      case 'database': return `${id}[(${q(L)})]`;
      case 'document': return `${id}@{ shape: doc, label: ${q(L)} }`;
      case 'delay': return `${id}@{ shape: delay, label: ${q(L)} }`;
      case 'connector': return `${id}((${q(L)}))`;
      default: return `${id}[${q(L)}]`;
    }
  };

  // Edges: consecutive edges sharing target and link group as `a & b --> target`; otherwise consecutive hops chain
  const link = (e) => (e.feedback ? '==>' : '-->') + (e.label ? `|${q(e.label)}|` : '');
  const emitEdges = (edges) => {
    const isJoinAt = (idx) => {
      if (idx + 1 >= edges.length) return false;
      const e0 = edges[idx], e1 = edges[idx + 1];
      return e0.from !== e0.to && e1.from !== e1.to && e1.from !== e0.from && e1.to === e0.to && link(e1) === link(e0);
    };
    for (let i = 0; i < edges.length;) {
      if (isJoinAt(i)) {
        const tgt = edges[i].to, lk = link(edges[i]), srcs = [edges[i].from], seenSrc = new Set(srcs);
        let k = 1;
        while (i + k < edges.length && edges[i + k].to === tgt && link(edges[i + k]) === lk
               && edges[i + k].from !== tgt && !seenSrc.has(edges[i + k].from)) {
          srcs.push(edges[i + k].from);
          seenSrc.add(edges[i + k].from);
          k++;
        }
        out.push(`  ${srcs.map((s) => sid('n', s)).join(' & ')} ${lk} ${sid('n', tgt)}`);
        i += k;
        continue;
      }
      let line = `  ${sid('n', edges[i].from)} ${link(edges[i])} ${sid('n', edges[i].to)}`, k = 1;
      while (i + k < edges.length && k < 6 && edges[i + k].from === edges[i + k - 1].to && !isJoinAt(i + k)) {
        line += ` ${link(edges[i + k])} ${sid('n', edges[i + k].to)}`;
        k++;
      }
      out.push(line);
      i += k;
    }
  };

  const stockIds = {};
  // A flow's block holds its lanes and loose steps, then the blocks of its own children; its arrows follow the
  // top-level block, depth first. The main flow has no block of its own, its children's blocks follow its arrows.
  const block = (t) => {
    const pad = '  '.repeat(t.depth);
    const placed = new Set();
    if (t.slug !== null) out.push('', `${pad}subgraph sub_${sid('n', t.slug)}[${q(t.name || t.slug)}]`);
    t.lanes.forEach((l) => {
      const lid = sid('l', l.id) + (opts.stock && t.slug !== null ? '__' + sid('n', t.slug) : '');
      if (lid !== sid('l', l.id)) (stockIds[l.id] = stockIds[l.id] || []).push(lid);
      out.push(`${pad}  subgraph ${lid}[${q(l.name)}]`);
      t.nodes.filter((n) => n.laneId === l.id).forEach((n) => { out.push(`${pad}    ` + decl(n)); placed.add(n.id); });
      out.push(`${pad}  end`);
    });
    t.nodes.filter((n) => !placed.has(n.id)).forEach((n) => out.push(`${pad}  ` + decl(n)));
    if (t.slug !== null) {
      t.kids.forEach(block);
      out.push(`${pad}end`);
    }
  };
  const tail = (t) => {
    emitEdges(t.edges);
    if (t.slug !== null) t.kids.forEach(tail);
  };
  block(main);
  tail(main);
  main.kids.forEach((k) => { block(k); tail(k); });

  const slots = new Set();
  lanes.forEach((l) => {
    if (!/^[1-8]$/.test(String(l.color))) return;
    [sid('l', l.id), ...(stockIds[l.id] || [])].forEach((id) => out.push(`  class ${id} c${l.color}`));
    slots.add(+l.color);
  });
  flags.forEach((f) => out.push('  ' + f));
  if (opts.palette) [...slots].sort().forEach((s) => { if (opts.palette[s - 1]) out.push(`  classDef c${s} fill:${opts.palette[s - 1]}`); });

  const specBlocks = [];
  tabs.forEach((t) => {
    const ordered = mmdFlowOrderSpecs(t.specs, t.nodes);
    Object.keys(ordered).forEach((key) => {
      const entry = ordered[key];
      let specKey, md;
      if (typeof entry === 'string') {
        md = entry;
        specKey = t.slug !== null && key === '_overview'
          ? 'sub_' + sid('n', t.slug)
          : (key === '_overview' ? '_overview' : (ids.has('n\0' + key) ? sid('n', key) : key));
      } else if (entry && typeof entry === 'object') {
        md = String(entry.body || '');
        const nids = Array.isArray(entry.nodes) ? entry.nodes : [];
        specKey = nids.length
          ? nids.map((nid) => (ids.has('n\0' + nid) ? sid('n', nid) : nid)).join(',')
          : `_unlinked:${key}`;
      } else return;
      const lines = [`%% @spec ${specKey}`];
      md.replace(/\r\n?/g, '\n').split('\n').forEach((ln) => {
        lines.push(ln.trim() ? `%% ${ln}` : '%%');
      });
      specBlocks.push(lines.join('\n'));
    });
  });
  if (specBlocks.length) out.push('', specBlocks.join('\n\n'));

  return out.join('\n') + '\n';
}
