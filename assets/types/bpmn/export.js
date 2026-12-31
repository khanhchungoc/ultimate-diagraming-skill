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
  ['transaction', 'transaction'],
  ['adHocSubprocess', 'adHocSubProcess'],
  ['adHocSubProcess', 'adHocSubProcess'],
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

function bpmnExportAllocateScopeIds(data, alloc, allStores) {
  const list = (v) => (Array.isArray(v) ? v.filter((o) => o && typeof o === 'object') : []);
  const ids = {
    nodes: new Map(), events: new Map(), edges: new Map(),
    dataItems: new Map(), dataStores: new Map(), dataObjects: new Map(), dataLinks: new Map(),
    notes: new Map(), inners: new Map(), ioSpec: null,
  };
  for (const n of list(data.nodes)) ids.nodes.set(n.id, alloc(n.id, 'FlowNode'));
  for (const v of list(data.events)) ids.events.set(v.id, alloc(v.id, 'BoundaryEvent'));
  for (const e of list(data.edges)) ids.edges.set(e.id, alloc(e.id, 'Flow'));
  const dItems = list(data.dataItems);
  for (const d of dItems) ids.dataItems.set(d.id, alloc(d.id, d.kind === 'dataStore' ? 'DataStoreRef' : 'DataItem'));
  for (const d of dItems) {
    if (d.kind === 'dataStore') {
      const storeId = alloc(`${ids.dataItems.get(d.id)}_store`, 'DataStore');
      ids.dataStores.set(d.id, storeId);
      allStores.push({ d, storeId });
    } else if (d.kind === 'dataObject') {
      ids.dataObjects.set(d.id, alloc(`${ids.dataItems.get(d.id)}_obj`, 'DataObject'));
    }
  }
  for (const dl of list(data.dataLinks)) ids.dataLinks.set(dl.id, alloc(dl.id, 'DataAssoc'));
  for (const n of list(data.notes)) ids.notes.set(n.id, alloc(n.id, 'TextAnnotation'));
  if (dItems.some((d) => d.kind === 'dataInput' || d.kind === 'dataOutput')) {
    ids.ioSpec = alloc('IoSpecification_1', 'IoSpecification');
  }
  for (const n of list(data.nodes)) {
    if (n.expanded && n.inner && Array.isArray(n.inner.nodes)) {
      ids.inners.set(n.id, bpmnExportAllocateScopeIds(n.inner, alloc, allStores));
    }
  }
  return ids;
}

function bpmnExportAllocatePoolIds(poolData, alloc, allStores, idx, rootMaps) {
  const list = (v) => (Array.isArray(v) ? v.filter((o) => o && typeof o === 'object') : []);
  const scope = bpmnExportAllocateScopeIds(poolData, alloc, allStores);
  const pid = poolData.pool && typeof poolData.pool === 'object' ? alloc(poolData.pool.id, 'Participant') : null;
  const ids = {
    ...scope,
    pool: pid,
    lanes: new Map(), laneGroups: new Map(),
    groups: new Map(), categoryValues: new Map(),
    process: null, laneSet: null,
  };
  for (const l of list(poolData.lanes)) ids.lanes.set(l.id, alloc(l.id, 'Lane'));
  for (const g of list(poolData.laneGroups)) ids.laneGroups.set(g.id, alloc(g.id, 'Lane'));
  for (const g of list(poolData.groups)) ids.groups.set(g.id, alloc(g.id, 'Group'));
  for (const g of list(poolData.groups)) ids.categoryValues.set(g.id, alloc(`${ids.groups.get(g.id)}_cv`, 'CategoryValue'));
  const procPref = (poolData.pool && poolData.pool.processId) || `Process_${idx + 1}`;
  ids.process = alloc(procPref, 'Process');
  ids.laneSet = alloc(`LaneSet_${idx + 1}`, 'LaneSet');
  for (const [rawId, xmlId] of ids.nodes) { rootMaps.msgEnds.set(rawId, xmlId); rootMaps.noteEnds.set(rawId, { xmlId, inCollab: false, poolIds: ids }); }
  for (const [rawId, xmlId] of ids.events) { rootMaps.msgEnds.set(rawId, xmlId); rootMaps.noteEnds.set(rawId, { xmlId, inCollab: false, poolIds: ids }); }
  for (const [rawId, xmlId] of ids.dataItems) rootMaps.noteEnds.set(rawId, { xmlId, inCollab: false, poolIds: ids });
  for (const [rawId, xmlId] of ids.groups) rootMaps.noteEnds.set(rawId, { xmlId, inCollab: false, poolIds: ids });
  if (poolData.pool && pid) {
    rootMaps.msgEnds.set(poolData.pool.id, pid);
    rootMaps.noteEnds.set(poolData.pool.id, { xmlId: pid, inCollab: true, poolIds: ids });
  }
  return ids;
}

function bpmnExportAllocateIds(data, alloc) {
  const list = (v) => (Array.isArray(v) ? v.filter((o) => o && typeof o === 'object') : []);
  const allStores = [];
  const rootMaps = { msgEnds: new Map(), noteEnds: new Map() };
  const poolDatas = [data, ...list(data.extraPools)];
  const pools = poolDatas.map((pd, i) => bpmnExportAllocatePoolIds(pd, alloc, allStores, i, rootMaps));
  const ids = {
    ...pools[0], allStores, pools, poolDatas,
    parts: new Map(), messages: new Map(),
    msgEnds: rootMaps.msgEnds, noteEnds: rootMaps.noteEnds,
    defs: null, collab: null, category: null, diagram: null, plane: null,
  };
  for (const p of list(data.participants)) {
    const pid = alloc(p.id, 'Participant');
    ids.parts.set(p.id, pid);
    ids.msgEnds.set(p.id, pid);
    ids.noteEnds.set(p.id, { xmlId: pid, inCollab: true, poolIds: null });
  }
  for (const m of list(data.messages)) ids.messages.set(m.id, alloc(m.id, 'MessageFlow'));
  ids.defs = alloc('Definitions_1', 'Definitions');
  if (ids.pool || ids.parts.size > 0 || pools.length > 1) ids.collab = alloc('Collaboration_1', 'Collaboration');
  if (pools.some((p) => p.groups.size > 0)) ids.category = alloc('Category_1', 'Category');
  ids.diagram = alloc('BPMNDiagram_1', 'BPMNDiagram');
  ids.plane = alloc('BPMNPlane_1', 'BPMNPlane');
  return ids;
}

function bpmnExportBuildNotes(data, ids, alloc, indent = '    ', rootIds = ids, poolIds = ids) {
  const notes = Array.isArray(data.notes) ? data.notes.filter((n) => n && typeof n === 'object') : [];
  const resolveEnd = (rawId) => {
    if (ids.nodes.has(rawId)) return { xmlId: ids.nodes.get(rawId), inCollab: false };
    if (ids.events.has(rawId)) return { xmlId: ids.events.get(rawId), inCollab: false };
    if (ids.dataItems.has(rawId)) return { xmlId: ids.dataItems.get(rawId), inCollab: false };
    if (ids === poolIds && poolIds.groups && poolIds.groups.has(rawId)) return { xmlId: poolIds.groups.get(rawId), inCollab: false };
    if (ids === poolIds && rootIds.noteEnds && rootIds.noteEnds.has(rawId)) {
      const hit = rootIds.noteEnds.get(rawId);
      return { xmlId: hit.xmlId, inCollab: hit.inCollab || (hit.poolIds !== null && hit.poolIds !== poolIds) };
    }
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
    const inCollab = Boolean(rootIds.collab && resolved.some((t) => t.inCollab));
    const bucket = inCollab ? collabLines : procLines;
    const useIndent = inCollab ? '    ' : indent;
    bucket.push(bpmnExportTag(useIndent, 'textAnnotation', [['id', noteXmlId]], [
      `${useIndent}  <text>${bpmnExportText(note.text || '')}</text>`,
    ]));
    resolved.forEach((t, idx) => {
      const assocXmlId = alloc(`${noteXmlId}_assoc`, 'Association');
      bucket.push(bpmnExportTag(useIndent, 'association', [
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
  const resolveMsgEnd = (rawId) => (ids.msgEnds.has(rawId) ? ids.msgEnds.get(rawId) : null);
  const body = [];
  ids.pools.forEach((pIds, idx) => {
    const pData = ids.poolDatas[idx];
    if (pData.pool && pIds.pool) {
      const poolName = bpmnExportLabel(pData.pool.name);
      body.push(bpmnExportTag('    ', 'participant', [
        ['id', pIds.pool],
        ['name', poolName || undefined],
        ['processRef', pIds.process],
      ]));
    }
  });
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

function bpmnExportRootExtras(data, ids) {
  const out = [];
  for (const { d, storeId } of ids.allStores) {
    const name = bpmnExportLabel(d.label);
    out.push(bpmnExportTag('  ', 'dataStore', [['id', storeId], ['name', name || undefined]]));
  }
  if (ids.category) {
    const cvs = [];
    ids.pools.forEach((pIds, idx) => {
      const pData = ids.poolDatas[idx];
      for (const g of Array.isArray(pData.groups) ? pData.groups : []) {
        if (!g || !pIds.categoryValues.has(g.id)) continue;
        const val = bpmnExportLabel(g.label);
        cvs.push(bpmnExportTag('    ', 'categoryValue', [['id', pIds.categoryValues.get(g.id)], ['value', val || undefined]]));
      }
    });
    if (cvs.length) out.push(bpmnExportTag('  ', 'category', [['id', ids.category]], cvs));
  }
  return out;
}

function bpmnExportBuildDataAndGroups(data, ids, alloc, indent = '    ', poolIds = ids) {
  const ind2 = `${indent}  `, ind3 = `${indent}    `;
  const dItems = Array.isArray(data.dataItems) ? data.dataItems.filter((d) => d && typeof d === 'object') : [];
  const dLinks = Array.isArray(data.dataLinks) ? data.dataLinks.filter((dl) => dl && typeof dl === 'object') : [];
  const groups = ids === poolIds && Array.isArray(data.groups) ? data.groups.filter((g) => g && typeof g === 'object') : [];
  const ioLines = [], dataLines = [], groupLines = [], groupAssocs = [];
  const stateTag = (d, did) => {
    const st = bpmnExportLabel(d.state);
    return st ? [bpmnExportTag(ind2, 'dataState', [['id', alloc(`${did}_state`, 'DataState')], ['name', st]])] : undefined;
  };
  if (ids.ioSpec) {
    const ioBody = [], inIds = [], outIds = [];
    for (const d of dItems) {
      if (d.kind !== 'dataInput' && d.kind !== 'dataOutput') continue;
      const did = ids.dataItems.get(d.id);
      if (!did) continue;
      const name = bpmnExportLabel(d.label);
      ioBody.push(bpmnExportTag(ind2, d.kind, [['id', did], ['name', name || undefined], ['isCollection', d.collection ? 'true' : undefined]], stateTag(d, did)));
      if (d.kind === 'dataInput') inIds.push(did);
      else outIds.push(did);
    }
    ioBody.push(bpmnExportTag(ind2, 'inputSet', [['id', alloc('InputSet_1', 'InputSet')]],
      inIds.map((id) => `${ind3}<dataInputRefs>${bpmnExportText(id)}</dataInputRefs>`)));
    ioBody.push(bpmnExportTag(ind2, 'outputSet', [['id', alloc('OutputSet_1', 'OutputSet')]],
      outIds.map((id) => `${ind3}<dataOutputRefs>${bpmnExportText(id)}</dataOutputRefs>`)));
    ioLines.push(bpmnExportTag(indent, 'ioSpecification', [['id', ids.ioSpec]], ioBody));
  }
  for (const d of dItems) {
    const did = ids.dataItems.get(d.id);
    if (!did) continue;
    const name = bpmnExportLabel(d.label);
    if (d.kind === 'dataStore') {
      dataLines.push(bpmnExportTag(indent, 'dataStoreReference', [
        ['id', did], ['name', name || undefined], ['dataStoreRef', ids.dataStores.get(d.id)],
      ], stateTag(d, did)));
    } else if (d.kind === 'dataObject') {
      const objId = ids.dataObjects.get(d.id);
      dataLines.push(bpmnExportTag(indent, 'dataObject', [['id', objId], ['isCollection', d.collection ? 'true' : undefined]]));
      dataLines.push(bpmnExportTag(indent, 'dataObjectReference', [
        ['id', did], ['name', name || undefined], ['dataObjectRef', objId],
      ], stateTag(d, did)));
    }
  }
  const stepDataLinks = new Map();
  const pushStepLink = (stepId, key, line) => {
    let entry = stepDataLinks.get(stepId);
    if (!entry) { entry = { inLines: [], outLines: [] }; stepDataLinks.set(stepId, entry); }
    entry[key].push(line);
  };
  for (const dl of dLinks) {
    const lid = ids.dataLinks.get(dl.id);
    if (!lid) continue;
    if (ids.dataItems.has(dl.from) && (ids.nodes.has(dl.to) || ids.events.has(dl.to))) {
      pushStepLink(dl.to, 'inLines', bpmnExportTag(ind2, 'dataInputAssociation', [['id', lid]], [
        `${ind3}<sourceRef>${bpmnExportText(ids.dataItems.get(dl.from))}</sourceRef>`,
      ]));
    } else if ((ids.nodes.has(dl.from) || ids.events.has(dl.from)) && ids.dataItems.has(dl.to)) {
      pushStepLink(dl.from, 'outLines', bpmnExportTag(ind2, 'dataOutputAssociation', [['id', lid]], [
        `${ind3}<targetRef>${bpmnExportText(ids.dataItems.get(dl.to))}</targetRef>`,
      ]));
    }
  }
  const targetXmlOf = (tid) => (ids.nodes.has(tid) ? ids.nodes.get(tid) : ids.events.has(tid) ? ids.events.get(tid) : ids.dataItems.has(tid) ? ids.dataItems.get(tid) : null);
  for (const g of groups) {
    const gid = poolIds.groups.get(g.id);
    if (!gid) continue;
    groupLines.push(bpmnExportTag(indent, 'group', [['id', gid], ['categoryValueRef', poolIds.categoryValues.get(g.id)]]));
    const seen = new Set();
    for (const tid of Array.isArray(g.targets) ? g.targets : []) {
      const targetXml = targetXmlOf(tid);
      if (!targetXml || seen.has(targetXml)) continue;
      seen.add(targetXml);
      const assocXmlId = alloc(`${gid}_assoc`, 'Association');
      groupLines.push(bpmnExportTag(indent, 'association', [['id', assocXmlId], ['sourceRef', gid], ['targetRef', targetXml]]));
      groupAssocs.push({ assocXmlId, groupId: g.id, targetId: tid });
    }
  }
  return { ioLines, dataLines, groupLines, stepDataLinks, groupAssocs };
}

function bpmnExportBuildLaneSet(lanes, laneGroups, byLane, ids, alloc) {
  const leafTag = (l, indent) => {
    const lid = ids.lanes.get(l.id);
    const name = bpmnExportLabel(l.name);
    const refs = (byLane.get(l.id) || []).map((nid) => `${indent}  <flowNodeRef>${bpmnExportText(nid)}</flowNodeRef>`);
    return bpmnExportTag(indent, 'lane', [['id', lid], ['name', name || undefined]], refs);
  };
  if (!laneGroups.length) {
    return bpmnExportTag('    ', 'laneSet', [['id', ids.laneSet]], lanes.map((l) => leafTag(l, '      ')));
  }
  const laneOrder = new Map(lanes.map((l, i) => [l.id, i]));
  const leafParent = new Map();
  const leafDepth = new Map();
  for (const g of laneGroups) {
    const d = Number.isFinite(g.depth) ? g.depth : 0;
    for (const lid of Array.isArray(g.laneIds) ? g.laneIds : []) {
      if (d >= (leafDepth.get(lid) ?? -1)) {
        leafDepth.set(lid, d);
        leafParent.set(lid, g.id);
      }
    }
  }
  const groupOrder = new Map();
  laneGroups.forEach((g, idx) => {
    const orders = (Array.isArray(g.laneIds) ? g.laneIds : []).map((id) => laneOrder.get(id)).filter((v) => v !== undefined);
    groupOrder.set(g.id, orders.length ? Math.min(...orders) : lanes.length + idx);
  });
  const childrenOf = (parentId) => {
    const items = [];
    for (const g of laneGroups) {
      if ((g.parentId ?? null) === parentId) items.push({ order: groupOrder.get(g.id), group: g });
    }
    for (const l of lanes) {
      if ((leafParent.get(l.id) ?? null) === parentId) items.push({ order: laneOrder.get(l.id), lane: l });
    }
    items.sort((a, b) => a.order - b.order);
    return items;
  };
  const renderNode = (item, indent) => {
    if (item.lane) return leafTag(item.lane, indent);
    const gid = ids.laneGroups.get(item.group.id);
    const name = bpmnExportLabel(item.group.name);
    const kids = childrenOf(item.group.id).map((c) => renderNode(c, `${indent}    `));
    const cls = bpmnExportTag(`${indent}  `, 'childLaneSet', [['id', alloc(`${gid}_lanes`, 'LaneSet')]], kids);
    return bpmnExportTag(indent, 'lane', [['id', gid], ['name', name || undefined]], [cls]);
  };
  return bpmnExportTag('    ', 'laneSet', [['id', ids.laneSet]], childrenOf(null).map((c) => renderNode(c, '      ')));
}

function bpmnExportBuildScopeBody(data, ids, alloc, indent, procNotes, built, rootIds, poolIds) {
  const ind2 = `${indent}  `;
  const nodes = Array.isArray(data.nodes) ? data.nodes.filter((n) => n && typeof n === 'object') : [];
  const events = Array.isArray(data.events) ? data.events.filter((v) => v && typeof v === 'object') : [];
  const edges = Array.isArray(data.edges) ? data.edges.filter((e) => e && typeof e === 'object') : [];
  const body = [...built.ioLines];

  const defaultOf = new Map();
  for (const e of edges) {
    if (e.default === true && ids.edges.has(e.id) && !defaultOf.has(e.from)) defaultOf.set(e.from, ids.edges.get(e.id));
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
    if (tag === 'startEvent' && n.interrupting === false) attrs.push(['isInterrupting', 'false']);
    if (tag === 'subProcess' && n.eventSubprocess === true) attrs.push(['triggeredByEvent', 'true']);
    if (isEvent && n.event === 'parallelMultiple') attrs.push(['parallelMultiple', 'true']);
    if (n.type === 'parallelEventBased') attrs.push(['eventGatewayType', 'Parallel'], ['instantiate', 'true']);
    if (isActivity && n.compensation === true) attrs.push(['isForCompensation', 'true']);
    const baseKids = (isEvent ? bpmnExportEventChildren(n, nid, alloc) : isActivity ? bpmnExportActivityChildren(n) : undefined) || [];
    const dlKids = built.stepDataLinks.get(n.id);
    const allKids = dlKids ? [...baseKids, ...dlKids.inLines, ...dlKids.outLines] : [...baseKids];
    if (n.expanded && n.inner && ids.inners.has(n.id)) {
      const innerIds = ids.inners.get(n.id);
      const innerNotes = bpmnExportBuildNotes(n.inner, innerIds, alloc, ind2, rootIds, poolIds);
      innerIds.assocs = innerNotes.assocs;
      const innerBuilt = bpmnExportBuildDataAndGroups(n.inner, innerIds, alloc, ind2, poolIds);
      allKids.push(...bpmnExportBuildScopeBody(n.inner, innerIds, alloc, ind2, innerNotes.procLines, innerBuilt, rootIds, poolIds));
    }
    body.push(bpmnExportTag(indent, tag, attrs, allKids.length ? allKids : undefined));
  }
  for (const v of events) {
    const vid = ids.events.get(v.id), hostXmlId = ids.nodes.get(v.host);
    if (!vid || !hostXmlId) continue;
    const baseKids = bpmnExportEventChildren(v, vid, alloc) || [];
    const dlKids = built.stepDataLinks.get(v.id);
    const allKids = dlKids ? [...baseKids, ...dlKids.inLines, ...dlKids.outLines] : baseKids;
    body.push(bpmnExportTag(indent, 'boundaryEvent', [
      ['id', vid], ['name', bpmnExportLabel(v.label) || undefined], ['attachedToRef', hostXmlId],
      ['cancelActivity', v.interrupting === false ? 'false' : 'true'],
      ['parallelMultiple', v.event === 'parallelMultiple' ? 'true' : undefined],
    ], allKids.length ? allKids : undefined));
  }
  body.push(...built.dataLines);
  const stepRef = (id) => (ids.nodes.has(id) ? ids.nodes.get(id) : ids.events.has(id) ? ids.events.get(id) : null);
  for (const e of edges) {
    const eid = ids.edges.get(e.id), src = stepRef(e.from), tgt = stepRef(e.to);
    if (!eid || !src || !tgt) continue;
    const children = e.conditional === true ? [bpmnExportTag(ind2, 'conditionExpression', [['xsi:type', 'tFormalExpression']])] : undefined;
    body.push(bpmnExportTag(indent, 'sequenceFlow', [
      ['id', eid], ['name', bpmnExportLabel(e.label) || undefined], ['sourceRef', src], ['targetRef', tgt],
    ], children));
  }
  body.push(...procNotes, ...built.groupLines);
  return body;
}

function bpmnExportBuildProcess(data, poolIds, alloc, procNotes, built, rootIds) {
  const lanes = Array.isArray(data.lanes) ? data.lanes.filter((l) => l && typeof l === 'object') : [];
  const laneGroups = Array.isArray(data.laneGroups) ? data.laneGroups.filter((g) => g && typeof g === 'object') : [];
  const nodes = Array.isArray(data.nodes) ? data.nodes.filter((n) => n && typeof n === 'object') : [];
  const body = [];
  if (lanes.length > 0) {
    const byLane = new Map(lanes.map((l) => [l.id, []]));
    for (const n of nodes) {
      const targetLane = byLane.has(n.laneId) ? n.laneId : lanes[0].id;
      const nid = poolIds.nodes.get(n.id);
      if (nid) byLane.get(targetLane).push(nid);
    }
    body.push(bpmnExportBuildLaneSet(lanes, laneGroups, byLane, poolIds, alloc));
  }
  body.push(...bpmnExportBuildScopeBody(data, poolIds, alloc, '    ', procNotes, built, rootIds, poolIds));
  const procName = rootIds.collab ? undefined : (bpmnExportLabel(data.title) || undefined);
  return bpmnExportTag('  ', 'process', [['id', poolIds.process], ['name', procName], ['isExecutable', 'false']], body);
}

const bpmnExportOwn = (obj, key) => (obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null);

function bpmnExportShapeTag(id, bpmnElement, rect, extraAttrs, labelRect) {
  const b = bpmnExportBounds(rect);
  if (!b) return null;
  const children = [
    bpmnExportTag('        ', 'dc:Bounds', [
      ['x', bpmnExportNum(b.x)], ['y', bpmnExportNum(b.y)],
      ['width', bpmnExportNum(b.w)], ['height', bpmnExportNum(b.h)],
    ]),
  ];
  const lb = bpmnExportBounds(labelRect);
  if (lb) {
    children.push(bpmnExportTag('        ', 'bpmndi:BPMNLabel', [], [
      bpmnExportTag('          ', 'dc:Bounds', [
        ['x', bpmnExportNum(lb.x)], ['y', bpmnExportNum(lb.y)],
        ['width', bpmnExportNum(lb.w)], ['height', bpmnExportNum(lb.h)],
      ]),
    ]));
  }
  return bpmnExportTag('      ', 'bpmndi:BPMNShape', [['id', id], ['bpmnElement', bpmnElement], ...(extraAttrs || [])], children);
}

function bpmnExportEdgeTag(id, bpmnElement, points, labelGeo) {
  const validPts = (Array.isArray(points) ? points : []).filter((p) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])));
  if (validPts.length < 2) return null;
  const children = validPts.map(([x, y]) => bpmnExportTag('        ', 'di:waypoint', [
    ['x', bpmnExportNum(x)], ['y', bpmnExportNum(y)],
  ]));
  if (labelGeo && labelGeo.label && Number.isFinite(Number(labelGeo.midX)) && Number.isFinite(Number(labelGeo.midY))
      && Number(labelGeo.lw) > 0 && Number(labelGeo.lh) > 0) {
    children.push(bpmnExportTag('        ', 'bpmndi:BPMNLabel', [], [
      bpmnExportTag('          ', 'dc:Bounds', [
        ['x', bpmnExportNum(Number(labelGeo.midX) - Number(labelGeo.lw) / 2)],
        ['y', bpmnExportNum(Number(labelGeo.midY) - Number(labelGeo.lh) / 2)],
        ['width', bpmnExportNum(labelGeo.lw)], ['height', bpmnExportNum(labelGeo.lh)],
      ]),
    ]));
  }
  return bpmnExportTag('      ', 'bpmndi:BPMNEdge', [['id', id], ['bpmnElement', bpmnElement]], children);
}

function bpmnExportFallbackPoints(fromRect, toRect) {
  const a = bpmnExportCenter(fromRect), b = bpmnExportCenter(toRect);
  return a && b ? [a, b] : null;
}

function bpmnExportRectOf(rawId, data, geo) {
  if (!geo) return null;
  const poolHit = Array.isArray(geo.pools) ? geo.pools.find((p) => p && p.id === rawId) : null;
  return bpmnExportOwn(geo.nodes, rawId) || bpmnExportOwn(geo.events, rawId)
    || bpmnExportOwn(geo.dataItems, rawId) || bpmnExportOwn(geo.groups, rawId)
    || bpmnExportOwn(geo.participants, rawId) || (poolHit ? poolHit.box : null)
    || (data.pool && rawId === data.pool.id ? geo.pool : null)
    || bpmnExportOwn(geo.notes, rawId);
}

function bpmnExportBuildDiagram(data, ids, alloc, poolAssocsList, allGroupAssocs) {
  const geo = data.geo;
  if (!geo || typeof geo !== 'object') return '';
  const horiz = 'true';
  const planeItems = [];
  const pushShape = (xmlId, rect, extra, labelRect) => {
    const tag = bpmnExportShapeTag(alloc(`${xmlId}_di`, 'Shape'), xmlId, rect, extra, labelRect);
    if (tag) planeItems.push(tag);
  };
  const pushEdge = (xmlId, points, labelGeo) => {
    const tag = bpmnExportEdgeTag(alloc(`${xmlId}_di`, 'Edge'), xmlId, points, labelGeo);
    if (tag) planeItems.push(tag);
  };
  const isSubType = (t) => t === 'subprocess' || t === 'subProcess' || t === 'transaction' || t === 'adHocSubprocess' || t === 'adHocSubProcess';

  const emitScopeDi = (scopeData, scopeIds, scopeGeo, scopeAssocs) => {
    for (const n of Array.isArray(scopeData.nodes) ? scopeData.nodes : []) {
      const r = n && scopeIds.nodes.has(n.id) ? bpmnExportOwn(scopeGeo.nodes, n.id) : null;
      if (!r) continue;
      const extra = [];
      if (n.type === 'exclusive') extra.push(['isMarkerVisible', 'true']);
      if (isSubType(n.type)) extra.push(['isExpanded', n.expanded ? 'true' : 'false']);
      pushShape(scopeIds.nodes.get(n.id), r, extra, bpmnExportOwn(scopeGeo.labels, n.id));
      if (n.expanded && n.inner && scopeIds.inners.has(n.id) && scopeGeo.inners && bpmnExportOwn(scopeGeo.inners, n.id)) {
        const innerIds = scopeIds.inners.get(n.id);
        emitScopeDi(n.inner, innerIds, bpmnExportOwn(scopeGeo.inners, n.id), innerIds.assocs || []);
      }
    }
    for (const v of Array.isArray(scopeData.events) ? scopeData.events : []) {
      const r = v && scopeIds.events.has(v.id) ? bpmnExportOwn(scopeGeo.events, v.id) : null;
      if (r) pushShape(scopeIds.events.get(v.id), r, [], bpmnExportOwn(scopeGeo.labels, v.id));
    }
    for (const d of Array.isArray(scopeData.dataItems) ? scopeData.dataItems : []) {
      const r = d && scopeIds.dataItems.has(d.id) ? bpmnExportOwn(scopeGeo.dataItems, d.id) : null;
      if (r) pushShape(scopeIds.dataItems.get(d.id), r, [], bpmnExportOwn(scopeGeo.labels, d.id));
    }
    for (const n of Array.isArray(scopeData.notes) ? scopeData.notes : []) {
      const r = n && scopeIds.notes.has(n.id) ? bpmnExportOwn(scopeGeo.notes, n.id) : null;
      if (r) pushShape(scopeIds.notes.get(n.id), r);
    }
    for (const e of Array.isArray(scopeData.edges) ? scopeData.edges : []) {
      if (!e || !scopeIds.edges.has(e.id)) continue;
      const g = bpmnExportOwn(scopeGeo.edges, e.id);
      const pts = g && Array.isArray(g.points) && g.points.length >= 2
        ? g.points : bpmnExportFallbackPoints(bpmnExportRectOf(e.from, scopeData, scopeGeo), bpmnExportRectOf(e.to, scopeData, scopeGeo));
      pushEdge(scopeIds.edges.get(e.id), pts, g);
    }
    for (const dl of Array.isArray(scopeData.dataLinks) ? scopeData.dataLinks : []) {
      if (!dl || !scopeIds.dataLinks.has(dl.id)) continue;
      const g = bpmnExportOwn(scopeGeo.dataLinks, dl.id);
      const pts = g && Array.isArray(g.points) && g.points.length >= 2
        ? g.points : bpmnExportFallbackPoints(bpmnExportRectOf(dl.from, scopeData, scopeGeo), bpmnExportRectOf(dl.to, scopeData, scopeGeo));
      pushEdge(scopeIds.dataLinks.get(dl.id), pts);
    }
    for (const a of scopeAssocs) {
      const noteGeo = bpmnExportOwn(scopeGeo.notes, a.noteId);
      const tgtRect = scopeGeo === geo ? bpmnExportRectOf(a.targetId, data, geo) : bpmnExportRectOf(a.targetId, scopeData, scopeGeo);
      const pts = a.isPrimary && noteGeo && Array.isArray(noteGeo.link) && noteGeo.link.length >= 2
        ? [noteGeo.link[1], noteGeo.link[0]] : bpmnExportFallbackPoints(tgtRect, noteGeo);
      pushEdge(a.assocXmlId, pts);
    }
  };

  ids.pools.forEach((pIds, idx) => {
    const pData = ids.poolDatas[idx];
    const poolRect = (Array.isArray(geo.pools) && geo.pools[idx] && geo.pools[idx].box) || (idx === 0 ? geo.pool : null);
    if (pData.pool && pIds.pool && poolRect) pushShape(pIds.pool, poolRect, [['isHorizontal', horiz]]);
    for (const g of Array.isArray(pData.laneGroups) ? pData.laneGroups : []) {
      const hg = g && pIds.laneGroups.has(g.id) ? bpmnExportOwn(geo.laneGroups, g.id) : null;
      if (!hg) continue;
      const kidRects = (Array.isArray(g.laneIds) ? g.laneIds : []).map((lid) => bpmnExportOwn(geo.lanes, lid)).filter(Boolean);
      const right = kidRects.length ? Math.max(...kidRects.map((r) => r.x + r.w)) : (poolRect ? poolRect.x + poolRect.w : hg.x + hg.w);
      pushShape(pIds.laneGroups.get(g.id), { x: hg.x, y: hg.y, w: Math.max(hg.w, right - hg.x), h: hg.h }, [['isHorizontal', horiz]]);
    }
    for (const l of Array.isArray(pData.lanes) ? pData.lanes : []) {
      const r = l && pIds.lanes.has(l.id) ? bpmnExportOwn(geo.lanes, l.id) : null;
      if (r) pushShape(pIds.lanes.get(l.id), r, [['isHorizontal', horiz]]);
    }
    for (const g of Array.isArray(pData.groups) ? pData.groups : []) {
      const r = g && pIds.groups.has(g.id) ? bpmnExportOwn(geo.groups, g.id) : null;
      if (r) pushShape(pIds.groups.get(g.id), r);
    }
  });
  for (const p of Array.isArray(data.participants) ? data.participants : []) {
    const r = p && ids.parts.has(p.id) ? bpmnExportOwn(geo.participants, p.id) : null;
    if (r) pushShape(ids.parts.get(p.id), r, [['isHorizontal', horiz]]);
  }
  ids.pools.forEach((pIds, idx) => emitScopeDi(ids.poolDatas[idx], pIds, geo, poolAssocsList[idx] || []));
  for (const m of Array.isArray(data.messages) ? data.messages : []) {
    if (!m || !ids.messages.has(m.id)) continue;
    const g = bpmnExportOwn(geo.messages, m.id);
    const pts = g && Array.isArray(g.points) && g.points.length >= 2
      ? g.points : bpmnExportFallbackPoints(bpmnExportRectOf(m.from, data, geo), bpmnExportRectOf(m.to, data, geo));
    pushEdge(ids.messages.get(m.id), pts, g);
  }
  for (const ga of allGroupAssocs) {
    const pts = bpmnExportFallbackPoints(bpmnExportOwn(geo.groups, ga.groupId), bpmnExportRectOf(ga.targetId, data, geo));
    pushEdge(ga.assocXmlId, pts);
  }

  const plane = bpmnExportTag('    ', 'bpmndi:BPMNPlane', [['id', ids.plane], ['bpmnElement', ids.collab || ids.process]], planeItems);
  return bpmnExportTag('  ', 'bpmndi:BPMNDiagram', [['id', ids.diagram]], [plane]);
}

function writeBpmn(data) {
  if (!data || typeof data !== 'object') throw new Error('BPMN export requires a diagram data object.');
  const alloc = bpmnExportIdMaker();
  const ids = bpmnExportAllocateIds(data, alloc);
  const collabLines = [];
  const poolAssocsList = [];
  const allGroupAssocs = [];
  const procEntries = ids.pools.map((pIds, idx) => {
    const pData = ids.poolDatas[idx];
    const notes = bpmnExportBuildNotes(pData, pIds, alloc, '    ', ids, pIds);
    collabLines.push(...notes.collabLines);
    poolAssocsList.push(notes.assocs);
    const built = bpmnExportBuildDataAndGroups(pData, pIds, alloc, '    ', pIds);
    allGroupAssocs.push(...built.groupAssocs);
    return { pData, pIds, procLines: notes.procLines, built };
  });
  const sections = bpmnExportRootExtras(data, ids);
  const collab = bpmnExportBuildCollab(data, ids, collabLines);
  if (collab) sections.push(collab);
  for (const { pData, pIds, procLines, built } of procEntries) {
    sections.push(bpmnExportBuildProcess(pData, pIds, alloc, procLines, built, ids));
  }
  const diagram = bpmnExportBuildDiagram(data, ids, alloc, poolAssocsList, allGroupAssocs);
  if (diagram) sections.push(diagram);

  const root = bpmnExportTag('', 'definitions', [
    ['xmlns', BPMN_EXPORT_MODEL_NS], ['xmlns:bpmndi', BPMN_EXPORT_DI_NS],
    ['xmlns:dc', BPMN_EXPORT_DC_NS], ['xmlns:di', BPMN_EXPORT_DI_TYPES_NS],
    ['xmlns:xsi', 'http://www.w3.org/2001/XMLSchema-instance'],
    ['id', ids.defs], ['targetNamespace', 'http://bpmn.io/schema/bpmn'],
  ], sections);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${root}\n`;
}
