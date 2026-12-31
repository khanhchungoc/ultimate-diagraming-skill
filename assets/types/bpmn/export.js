// Write a BPMN 2.0 XML string with BPMNDI positions (shapes + waypoints) from laid-out BPMN `data` + `data.geo`.
// Plain script (browser + Node via new Function): globals only, no DOM, no imports, zero dependencies.
// Exposes: writeBpmn(data) -> string.

const BPMN_EXPORT_MODEL_NS = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const BPMN_EXPORT_DI_NS = 'http://www.omg.org/spec/BPMN/20100524/DI';
const BPMN_EXPORT_DC_NS = 'http://www.omg.org/spec/DD/20100524/DC';
const BPMN_EXPORT_DI_TYPES_NS = 'http://www.omg.org/spec/DD/20100524/DI';

const BPMN_EXPORT_NCNAME_START_RE = /^[A-Za-z_\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]/;
const BPMN_EXPORT_NCNAME_RE = /^[A-Za-z_\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][A-Za-z0-9._\-\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]*$/;
const BPMN_EXPORT_NCNAME_CHAR_RE = /[A-Za-z0-9._\-\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]/;

const BPMN_EXPORT_NODE_TAGS = new Map([
  ['task', 'task'],
  ['userTask', 'userTask'],
  ['serviceTask', 'serviceTask'],
  ['manualTask', 'manualTask'],
  ['sendTask', 'sendTask'],
  ['receiveTask', 'receiveTask'],
  ['scriptTask', 'scriptTask'],
  ['businessRuleTask', 'businessRuleTask'],
  ['subprocess', 'subProcess'],
  ['subProcess', 'subProcess'],
  ['callActivity', 'callActivity'],
  ['start', 'startEvent'],
  ['end', 'endEvent'],
  ['catch', 'intermediateCatchEvent'],
  ['throw', 'intermediateThrowEvent'],
  ['exclusive', 'exclusiveGateway'],
  ['parallel', 'parallelGateway'],
  ['inclusive', 'inclusiveGateway'],
  ['eventBased', 'eventBasedGateway'],
  ['parallelEventBased', 'eventBasedGateway'],
  ['complex', 'complexGateway'],
]);

const BPMN_EXPORT_EVENT_DEFS = new Map([
  ['timer', 'timerEventDefinition'],
  ['message', 'messageEventDefinition'],
  ['error', 'errorEventDefinition'],
  ['terminate', 'terminateEventDefinition'],
  ['signal', 'signalEventDefinition'],
  ['escalation', 'escalationEventDefinition'],
  ['conditional', 'conditionalEventDefinition'],
  ['link', 'linkEventDefinition'],
  ['compensation', 'compensateEventDefinition'],
  ['cancel', 'cancelEventDefinition'],
]);

function bpmnExportCleanStr(value) {
  const s = String(value == null ? '' : value);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xDC00 && next <= 0xDFFF) {
        out += s[i] + s[i + 1];
        i++;
      }
    } else if (c >= 0xDC00 && c <= 0xDFFF) {
      continue;
    } else if (c === 0x9 || c === 0xA || c === 0xD || (c >= 0x20 && c <= 0xFFFD)) {
      if (c !== 0xFFFE && c !== 0xFFFF) out += s[i];
    }
  }
  return out;
}

function bpmnExportText(value) {
  return bpmnExportCleanStr(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function bpmnExportAttr(value) {
  return bpmnExportText(value).replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function bpmnExportLabel(value) {
  return bpmnExportCleanStr(value).trim().split(/\s+/).filter(Boolean).join(' ');
}

function bpmnExportNum(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  const r = Math.round(n * 10) / 10;
  return String(r === 0 ? 0 : r);
}

function bpmnExportTag(indent, name, attrs, body) {
  const attrStr = attrs.filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` ${k}="${bpmnExportAttr(v)}"`).join('');
  if (body === undefined || body === null) return `${indent}<${name}${attrStr}/>`;
  if (typeof body === 'string') return `${indent}<${name}${attrStr}>${body}</${name}>`;
  if (!body.length) return `${indent}<${name}${attrStr}/>`;
  return `${indent}<${name}${attrStr}>\n${body.join('\n')}\n${indent}</${name}>`;
}

function bpmnExportIdMaker() {
  const used = new Set();
  return function alloc(preferred, prefix) {
    const raw = bpmnExportCleanStr(preferred).trim();
    if (raw && BPMN_EXPORT_NCNAME_RE.test(raw) && !used.has(raw)) {
      used.add(raw);
      return raw;
    }
    let clean = '';
    for (let i = 0; i < raw.length; i++) {
      clean += BPMN_EXPORT_NCNAME_CHAR_RE.test(raw[i]) ? raw[i] : '_';
    }
    let base = clean;
    if (!base || !BPMN_EXPORT_NCNAME_START_RE.test(base)) base = `${prefix || 'id'}_${base || '1'}`;
    let cand = base;
    let n = 2;
    while (used.has(cand)) {
      cand = `${base}_${n}`;
      n++;
    }
    used.add(cand);
    return cand;
  };
}

function bpmnExportBounds(rect) {
  if (!rect || typeof rect !== 'object') return null;
  const x = Number(rect.x), y = Number(rect.y), w = Number(rect.w), h = Number(rect.h);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return null;
  }
  return { x, y, w, h };
}

function bpmnExportCenter(rect) {
  const b = bpmnExportBounds(rect);
  return b ? [b.x + b.w / 2, b.y + b.h / 2] : null;
}

function bpmnExportAllocateIds(data, alloc) {
  const list = (v) => (Array.isArray(v) ? v.filter((o) => o && typeof o === 'object') : []);
  const ids = {
    pool: null,
    parts: new Map(),
    lanes: new Map(),
    nodes: new Map(),
    events: new Map(),
    edges: new Map(),
    messages: new Map(),
    notes: new Map(),
    defs: null,
    collab: null,
    process: null,
    laneSet: null,
    diagram: null,
    plane: null,
  };
  if (data.pool && typeof data.pool === 'object') ids.pool = alloc(data.pool.id, 'Participant');
  for (const p of list(data.participants)) ids.parts.set(p.id, alloc(p.id, 'Participant'));
  for (const l of list(data.lanes)) ids.lanes.set(l.id, alloc(l.id, 'Lane'));
  for (const n of list(data.nodes)) ids.nodes.set(n.id, alloc(n.id, 'FlowNode'));
  for (const v of list(data.events)) ids.events.set(v.id, alloc(v.id, 'BoundaryEvent'));
  for (const e of list(data.edges)) ids.edges.set(e.id, alloc(e.id, 'Flow'));
  for (const m of list(data.messages)) ids.messages.set(m.id, alloc(m.id, 'MessageFlow'));
  for (const n of list(data.notes)) ids.notes.set(n.id, alloc(n.id, 'TextAnnotation'));
  ids.defs = alloc('Definitions_1', 'Definitions');
  if (ids.pool || ids.parts.size > 0) ids.collab = alloc('Collaboration_1', 'Collaboration');
  ids.process = alloc('Process_1', 'Process');
  ids.laneSet = alloc('LaneSet_1', 'LaneSet');
  ids.diagram = alloc('BPMNDiagram_1', 'BPMNDiagram');
  ids.plane = alloc('BPMNPlane_1', 'BPMNPlane');
  return ids;
}

function bpmnExportBuildNotes(data, ids, alloc) {
  const notes = Array.isArray(data.notes) ? data.notes.filter((n) => n && typeof n === 'object') : [];
  const resolveEnd = (rawId) => {
    if (ids.nodes.has(rawId)) return { xmlId: ids.nodes.get(rawId), inCollab: false };
    if (ids.events.has(rawId)) return { xmlId: ids.events.get(rawId), inCollab: false };
    if (ids.parts.has(rawId)) return { xmlId: ids.parts.get(rawId), inCollab: true };
    if (data.pool && rawId === data.pool.id && ids.pool) return { xmlId: ids.pool, inCollab: true };
    return null;
  };
  const procLines = [];
  const collabLines = [];
  const assocs = [];
  for (const note of notes) {
    const noteXmlId = ids.notes.get(note.id);
    if (!noteXmlId) continue;
    const seen = new Set();
    const resolved = [];
    for (const tid of Array.isArray(note.targets) ? note.targets : []) {
      const target = resolveEnd(tid);
      if (target && !seen.has(target.xmlId)) {
        seen.add(target.xmlId);
        resolved.push({ rawId: tid, ...target });
      }
    }
    const inCollab = Boolean(ids.collab && resolved.some((t) => t.inCollab));
    const bucket = inCollab ? collabLines : procLines;
    bucket.push(bpmnExportTag('    ', 'textAnnotation', [['id', noteXmlId]], [
      `      <text>${bpmnExportText(note.text || '')}</text>`,
    ]));
    resolved.forEach((t, idx) => {
      const assocXmlId = alloc(`${noteXmlId}_assoc`, 'Association');
      bucket.push(bpmnExportTag('    ', 'association', [
        ['id', assocXmlId],
        ['sourceRef', t.xmlId],
        ['targetRef', noteXmlId],
      ]));
      assocs.push({ assocXmlId, noteId: note.id, targetId: t.rawId, isPrimary: idx === 0 });
    });
  }
  return { procLines, collabLines, assocs };
}

function bpmnExportBuildCollab(data, ids, collabNotes) {
  if (!ids.collab) return '';
  const resolveMsgEnd = (rawId) => {
    if (ids.nodes.has(rawId)) return ids.nodes.get(rawId);
    if (ids.events.has(rawId)) return ids.events.get(rawId);
    if (ids.parts.has(rawId)) return ids.parts.get(rawId);
    if (data.pool && rawId === data.pool.id && ids.pool) return ids.pool;
    return null;
  };
  const body = [];
  if (data.pool && ids.pool) {
    const poolName = bpmnExportLabel(data.pool.name);
    body.push(bpmnExportTag('    ', 'participant', [
      ['id', ids.pool],
      ['name', poolName || undefined],
      ['processRef', ids.process],
    ]));
  }
  for (const p of Array.isArray(data.participants) ? data.participants : []) {
    if (!p || typeof p !== 'object') continue;
    const pid = ids.parts.get(p.id);
    if (!pid) continue;
    const name = bpmnExportLabel(p.name);
    body.push(bpmnExportTag('    ', 'participant', [['id', pid], ['name', name || undefined]]));
  }
  for (const m of Array.isArray(data.messages) ? data.messages : []) {
    if (!m || typeof m !== 'object') continue;
    const mid = ids.messages.get(m.id);
    const src = resolveMsgEnd(m.from);
    const tgt = resolveMsgEnd(m.to);
    if (!mid || !src || !tgt) continue;
    const name = bpmnExportLabel(m.label);
    body.push(bpmnExportTag('    ', 'messageFlow', [
      ['id', mid],
      ['name', name || undefined],
      ['sourceRef', src],
      ['targetRef', tgt],
    ]));
  }
  body.push(...collabNotes);
  const title = bpmnExportLabel(data.title);
  return bpmnExportTag('  ', 'collaboration', [['id', ids.collab], ['name', title || undefined]], body);
}

function bpmnExportEventChildren(item, xmlId, alloc) {
  let defTags = [];
  if (item.event === 'multiple' || item.event === 'parallelMultiple') {
    const raw = Array.isArray(item.triggers) ? item.triggers : [];
    defTags = raw.map((t) => BPMN_EXPORT_EVENT_DEFS.get(t)).filter(Boolean);
    if (defTags.length < 2) defTags = ['messageEventDefinition', 'timerEventDefinition'];
  } else {
    const single = BPMN_EXPORT_EVENT_DEFS.get(item.event);
    if (single) defTags = [single];
  }
  if (!defTags.length) return undefined;
  return defTags.map((defTag) => bpmnExportTag('      ', defTag, [['id', alloc(`${xmlId}_def`, 'EventDef')]]));
}

function bpmnExportActivityChildren(item) {
  if (item.loop === 'standard') return [bpmnExportTag('      ', 'standardLoopCharacteristics', [])];
  if (item.loop === 'parallel') return [bpmnExportTag('      ', 'multiInstanceLoopCharacteristics', [])];
  if (item.loop === 'sequential') return [bpmnExportTag('      ', 'multiInstanceLoopCharacteristics', [['isSequential', 'true']])];
  return undefined;
}

function bpmnExportBuildProcess(data, ids, alloc, procNotes) {
  const lanes = Array.isArray(data.lanes) ? data.lanes.filter((l) => l && typeof l === 'object') : [];
  const nodes = Array.isArray(data.nodes) ? data.nodes.filter((n) => n && typeof n === 'object') : [];
  const events = Array.isArray(data.events) ? data.events.filter((v) => v && typeof v === 'object') : [];
  const edges = Array.isArray(data.edges) ? data.edges.filter((e) => e && typeof e === 'object') : [];
  const body = [];

  if (lanes.length > 0) {
    const byLane = new Map(lanes.map((l) => [l.id, []]));
    for (const n of nodes) {
      const targetLane = byLane.has(n.laneId) ? n.laneId : lanes[0].id;
      const nid = ids.nodes.get(n.id);
      if (nid) byLane.get(targetLane).push(nid);
    }
    const laneLines = lanes.map((l) => {
      const lid = ids.lanes.get(l.id);
      const name = bpmnExportLabel(l.name);
      const refs = (byLane.get(l.id) || []).map((nid) => `        <flowNodeRef>${bpmnExportText(nid)}</flowNodeRef>`);
      return bpmnExportTag('      ', 'lane', [['id', lid], ['name', name || undefined]], refs);
    });
    body.push(bpmnExportTag('    ', 'laneSet', [['id', ids.laneSet]], laneLines));
  }

  const defaultOf = new Map();
  for (const e of edges) {
    if (e.default === true && ids.edges.has(e.id) && !defaultOf.has(e.from)) {
      defaultOf.set(e.from, ids.edges.get(e.id));
    }
  }

  for (const n of nodes) {
    const nid = ids.nodes.get(n.id);
    if (!nid) continue;
    const tag = BPMN_EXPORT_NODE_TAGS.get(n.type) || 'task';
    const name = bpmnExportLabel(n.label);
    const isEvent = tag.endsWith('Event');
    const isActivity = !isEvent && !tag.endsWith('Gateway');
    const canDefault = !isEvent && n.type !== 'parallel' && n.type !== 'eventBased' && n.type !== 'parallelEventBased';
    const defFlow = canDefault && defaultOf.has(n.id) ? defaultOf.get(n.id) : undefined;
    const attrs = [['id', nid], ['name', name || undefined], ['default', defFlow]];
    if (isEvent && n.event === 'parallelMultiple') attrs.push(['parallelMultiple', 'true']);
    if (n.type === 'parallelEventBased') attrs.push(['eventGatewayType', 'Parallel'], ['instantiate', 'true']);
    if (isActivity && n.compensation === true) attrs.push(['isForCompensation', 'true']);
    const children = isEvent ? bpmnExportEventChildren(n, nid, alloc) : isActivity ? bpmnExportActivityChildren(n) : undefined;
    body.push(bpmnExportTag('    ', tag, attrs, children));
  }

  for (const v of events) {
    const vid = ids.events.get(v.id);
    const hostXmlId = ids.nodes.get(v.host);
    if (!vid || !hostXmlId) continue;
    const name = bpmnExportLabel(v.label);
    const parallelAttr = v.event === 'parallelMultiple' ? 'true' : undefined;
    const children = bpmnExportEventChildren(v, vid, alloc);
    body.push(bpmnExportTag('    ', 'boundaryEvent', [
      ['id', vid],
      ['name', name || undefined],
      ['attachedToRef', hostXmlId],
      ['cancelActivity', v.interrupting === false ? 'false' : 'true'],
      ['parallelMultiple', parallelAttr],
    ], children));
  }

  const stepRef = (id) => (ids.nodes.has(id) ? ids.nodes.get(id) : ids.events.has(id) ? ids.events.get(id) : null);
  for (const e of edges) {
    const eid = ids.edges.get(e.id);
    const src = stepRef(e.from);
    const tgt = stepRef(e.to);
    if (!eid || !src || !tgt) continue;
    const name = bpmnExportLabel(e.label);
    const children = e.conditional === true
      ? [bpmnExportTag('      ', 'conditionExpression', [['xsi:type', 'tFormalExpression']])]
      : undefined;
    body.push(bpmnExportTag('    ', 'sequenceFlow', [
      ['id', eid],
      ['name', name || undefined],
      ['sourceRef', src],
      ['targetRef', tgt],
    ], children));
  }

  body.push(...procNotes);
  const procName = ids.collab ? undefined : (bpmnExportLabel(data.title) || undefined);
  return bpmnExportTag('  ', 'process', [['id', ids.process], ['name', procName], ['isExecutable', 'false']], body);
}

const bpmnExportOwn = (obj, key) => (obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null);

function bpmnExportShapeTag(id, bpmnElement, rect, extraAttrs, labelRect) {
  const b = bpmnExportBounds(rect);
  if (!b) return null;
  const children = [
    bpmnExportTag('        ', 'dc:Bounds', [
      ['x', bpmnExportNum(b.x)],
      ['y', bpmnExportNum(b.y)],
      ['width', bpmnExportNum(b.w)],
      ['height', bpmnExportNum(b.h)],
    ]),
  ];
  const lb = bpmnExportBounds(labelRect);
  if (lb) {
    children.push(bpmnExportTag('        ', 'bpmndi:BPMNLabel', [], [
      bpmnExportTag('          ', 'dc:Bounds', [
        ['x', bpmnExportNum(lb.x)],
        ['y', bpmnExportNum(lb.y)],
        ['width', bpmnExportNum(lb.w)],
        ['height', bpmnExportNum(lb.h)],
      ]),
    ]));
  }
  return bpmnExportTag('      ', 'bpmndi:BPMNShape', [['id', id], ['bpmnElement', bpmnElement], ...(extraAttrs || [])], children);
}

function bpmnExportEdgeTag(id, bpmnElement, points, labelGeo) {
  const validPts = (Array.isArray(points) ? points : []).filter((p) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])));
  if (validPts.length < 2) return null;
  const children = validPts.map(([x, y]) => bpmnExportTag('        ', 'di:waypoint', [
    ['x', bpmnExportNum(x)],
    ['y', bpmnExportNum(y)],
  ]));
  if (labelGeo && labelGeo.label && Number.isFinite(Number(labelGeo.midX)) && Number.isFinite(Number(labelGeo.midY))
      && Number(labelGeo.lw) > 0 && Number(labelGeo.lh) > 0) {
    children.push(bpmnExportTag('        ', 'bpmndi:BPMNLabel', [], [
      bpmnExportTag('          ', 'dc:Bounds', [
        ['x', bpmnExportNum(Number(labelGeo.midX) - Number(labelGeo.lw) / 2)],
        ['y', bpmnExportNum(Number(labelGeo.midY) - Number(labelGeo.lh) / 2)],
        ['width', bpmnExportNum(labelGeo.lw)],
        ['height', bpmnExportNum(labelGeo.lh)],
      ]),
    ]));
  }
  return bpmnExportTag('      ', 'bpmndi:BPMNEdge', [['id', id], ['bpmnElement', bpmnElement]], children);
}

function bpmnExportFallbackPoints(fromRect, toRect) {
  const a = bpmnExportCenter(fromRect);
  const b = bpmnExportCenter(toRect);
  return a && b ? [a, b] : null;
}

function bpmnExportRectOf(rawId, data, geo) {
  if (!geo) return null;
  return bpmnExportOwn(geo.nodes, rawId)
    || bpmnExportOwn(geo.events, rawId)
    || bpmnExportOwn(geo.participants, rawId)
    || (data.pool && rawId === data.pool.id ? geo.pool : null)
    || bpmnExportOwn(geo.notes, rawId);
}

function bpmnExportBuildDiagram(data, ids, alloc, assocs) {
  const geo = data.geo;
  if (!geo || typeof geo !== 'object') return '';
  const horiz = 'true';
  const planeItems = [];
  const pushShape = (xmlId, rect, extra, labelRect) => {
    const tag = bpmnExportShapeTag(alloc(`${xmlId}_di`, 'Shape'), xmlId, rect, extra, labelRect);
    if (tag) planeItems.push(tag);
  };

  if (data.pool && ids.pool && geo.pool) pushShape(ids.pool, geo.pool, [['isHorizontal', horiz]]);
  for (const l of Array.isArray(data.lanes) ? data.lanes : []) {
    const r = l && ids.lanes.has(l.id) ? bpmnExportOwn(geo.lanes, l.id) : null;
    if (r) pushShape(ids.lanes.get(l.id), r, [['isHorizontal', horiz]]);
  }
  for (const p of Array.isArray(data.participants) ? data.participants : []) {
    const r = p && ids.parts.has(p.id) ? bpmnExportOwn(geo.participants, p.id) : null;
    if (r) pushShape(ids.parts.get(p.id), r, [['isHorizontal', horiz]]);
  }
  for (const n of Array.isArray(data.nodes) ? data.nodes : []) {
    const r = n && ids.nodes.has(n.id) ? bpmnExportOwn(geo.nodes, n.id) : null;
    if (!r) continue;
    const extra = [];
    if (n.type === 'exclusive') extra.push(['isMarkerVisible', 'true']);
    if (n.type === 'subprocess' || n.type === 'subProcess') extra.push(['isExpanded', 'false']);
    pushShape(ids.nodes.get(n.id), r, extra, bpmnExportOwn(geo.labels, n.id));
  }
  for (const v of Array.isArray(data.events) ? data.events : []) {
    const r = v && ids.events.has(v.id) ? bpmnExportOwn(geo.events, v.id) : null;
    if (r) pushShape(ids.events.get(v.id), r, [], bpmnExportOwn(geo.labels, v.id));
  }
  for (const n of Array.isArray(data.notes) ? data.notes : []) {
    const r = n && ids.notes.has(n.id) ? bpmnExportOwn(geo.notes, n.id) : null;
    if (r) pushShape(ids.notes.get(n.id), r);
  }

  const pushEdge = (xmlId, points, labelGeo) => {
    const tag = bpmnExportEdgeTag(alloc(`${xmlId}_di`, 'Edge'), xmlId, points, labelGeo);
    if (tag) planeItems.push(tag);
  };
  for (const e of Array.isArray(data.edges) ? data.edges : []) {
    if (!e || !ids.edges.has(e.id)) continue;
    const g = bpmnExportOwn(geo.edges, e.id);
    const pts = g && Array.isArray(g.points) && g.points.length >= 2
      ? g.points
      : bpmnExportFallbackPoints(bpmnExportRectOf(e.from, data, geo), bpmnExportRectOf(e.to, data, geo));
    pushEdge(ids.edges.get(e.id), pts, g);
  }
  for (const m of Array.isArray(data.messages) ? data.messages : []) {
    if (!m || !ids.messages.has(m.id)) continue;
    const g = bpmnExportOwn(geo.messages, m.id);
    const pts = g && Array.isArray(g.points) && g.points.length >= 2
      ? g.points
      : bpmnExportFallbackPoints(bpmnExportRectOf(m.from, data, geo), bpmnExportRectOf(m.to, data, geo));
    pushEdge(ids.messages.get(m.id), pts, g);
  }
  for (const a of assocs) {
    const noteGeo = bpmnExportOwn(geo.notes, a.noteId);
    const pts = a.isPrimary && noteGeo && Array.isArray(noteGeo.link) && noteGeo.link.length >= 2
      ? [noteGeo.link[1], noteGeo.link[0]]
      : bpmnExportFallbackPoints(bpmnExportRectOf(a.targetId, data, geo), noteGeo);
    pushEdge(a.assocXmlId, pts);
  }

  const plane = bpmnExportTag('    ', 'bpmndi:BPMNPlane', [
    ['id', ids.plane],
    ['bpmnElement', ids.collab || ids.process],
  ], planeItems);
  return bpmnExportTag('  ', 'bpmndi:BPMNDiagram', [['id', ids.diagram]], [plane]);
}

function writeBpmn(data) {
  if (!data || typeof data !== 'object') throw new Error('BPMN export requires a diagram data object.');
  const alloc = bpmnExportIdMaker();
  const ids = bpmnExportAllocateIds(data, alloc);
  const { procLines, collabLines, assocs } = bpmnExportBuildNotes(data, ids, alloc);
  const sections = [];
  const collab = bpmnExportBuildCollab(data, ids, collabLines);
  if (collab) sections.push(collab);
  sections.push(bpmnExportBuildProcess(data, ids, alloc, procLines));
  const diagram = bpmnExportBuildDiagram(data, ids, alloc, assocs);
  if (diagram) sections.push(diagram);

  const root = bpmnExportTag('', 'definitions', [
    ['xmlns', BPMN_EXPORT_MODEL_NS],
    ['xmlns:bpmndi', BPMN_EXPORT_DI_NS],
    ['xmlns:dc', BPMN_EXPORT_DC_NS],
    ['xmlns:di', BPMN_EXPORT_DI_TYPES_NS],
    ['xmlns:xsi', 'http://www.w3.org/2001/XMLSchema-instance'],
    ['id', ids.defs],
    ['targetNamespace', 'http://bpmn.io/schema/bpmn'],
  ], sections);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${root}\n`;
}
