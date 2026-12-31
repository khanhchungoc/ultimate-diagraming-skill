// Read a BPMN 2.0 XML file (no diagram positions needed) into our "bpmn" JSON model, and check it.
// Plain script (browser + Node via new Function): globals only, no DOM, no imports, zero dependencies.
// Requires xml.js loaded first. Exposes: BPMN_MODEL_NS, BPMN_MAX_BYTES, BpmnError, readBpmn(source, opts) -> { data, infos, warnings }.

const BPMN_MODEL_NS = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const BPMN_DI_NS = 'http://www.omg.org/spec/BPMN/20100524/DI';

const BPMN_TASKS = new Map([
  ['task', 'task'], ['userTask', 'userTask'], ['serviceTask', 'serviceTask'], ['manualTask', 'manualTask'],
  ['sendTask', 'sendTask'], ['receiveTask', 'receiveTask'], ['scriptTask', 'scriptTask'], ['businessRuleTask', 'businessRuleTask'],
]);
const BPMN_SUBPROCESSES = new Map([
  ['subProcess', 'subprocess'],
  ['transaction', 'transaction'],
  ['adHocSubProcess', 'adHocSubprocess'],
]);
const BPMN_EVENTS = new Map([['startEvent', 'start'], ['endEvent', 'end'], ['intermediateCatchEvent', 'catch'], ['intermediateThrowEvent', 'throw']]);
const BPMN_GATEWAYS = new Map([
  ['exclusiveGateway', 'exclusive'], ['parallelGateway', 'parallel'], ['inclusiveGateway', 'inclusive'],
  ['eventBasedGateway', 'eventBased'], ['complexGateway', 'complex'],
]);
const BPMN_FLOW_NODES = new Set([
  ...BPMN_TASKS.keys(), ...BPMN_SUBPROCESSES.keys(),
  ...BPMN_EVENTS.keys(), ...BPMN_GATEWAYS.keys(), 'callActivity', 'boundaryEvent',
]);
const BPMN_EVENT_KINDS = new Map([
  ['timerEventDefinition', 'timer'], ['messageEventDefinition', 'message'], ['errorEventDefinition', 'error'],
  ['terminateEventDefinition', 'terminate'], ['signalEventDefinition', 'signal'], ['escalationEventDefinition', 'escalation'],
  ['conditionalEventDefinition', 'conditional'], ['linkEventDefinition', 'link'],
  ['compensateEventDefinition', 'compensation'], ['cancelEventDefinition', 'cancel'],
]);
const BPMN_NOT_DRAWN = new Set([
  'laneSet', 'sequenceFlow', 'textAnnotation', 'association', 'group', 'category', 'categoryValue',
  'dataStoreReference', 'dataObjectReference', 'dataObject', 'dataInput', 'dataOutput', 'completionCondition',
  'documentation', 'extensionElements', 'ioSpecification', 'ioBinding', 'property', 'auditing',
  'monitoring', 'correlationSubscription', 'resourceRole', 'performer', 'humanPerformer', 'potentialOwner', 'supports',
]);
const BPMN_NEEDS_ID = new Set([...BPMN_FLOW_NODES, 'process', 'participant', 'lane', 'sequenceFlow', 'messageFlow', 'textAnnotation']);

function bpmnTag(elem) {
  return elem.ns === BPMN_MODEL_NS ? elem.local : '';
}

function bpmnKids(elem, ...tags) {
  if (!tags.length) return elem.children.filter((c) => bpmnTag(c));
  const wanted = new Set(tags);
  return elem.children.filter((c) => wanted.has(bpmnTag(c)));
}

function bpmnIterOrder(root) {
  const order = [];
  const stack = [root];
  while (stack.length > 0) {
    const elem = stack.pop();
    elem.order = order.length;
    order.push(elem);
    for (let i = elem.children.length - 1; i >= 0; i--) stack.push(elem.children[i]);
  }
  return order;
}

function bpmnHideSubtree(content, standIn, redirect) {
  const stack = [content];
  while (stack.length > 0) {
    const inner = stack.pop();
    const iid = inner.attrs.get('id');
    if (bpmnTag(inner) && iid) redirect.set(iid, standIn);
    for (let i = inner.children.length - 1; i >= 0; i--) stack.push(inner.children[i]);
  }
}

function bpmnCollectLanes(main, nodeMap, usedIds) {
  const leaves = [];
  const laneGroups = [];
  const taken = new Set(usedIds);
  const allocDirectId = (base) => {
    let cand = `${base}_direct`;
    for (let k = 2; taken.has(cand); k++) cand = `${base}_direct_${k}`;
    taken.add(cand);
    return cand;
  };
  const walk = (lane, depth, parentId) => {
    const id = lane.attrs.get('id');
    const name = bpmnLabel(lane.attrs.get('name')) || id || '';
    const children = [];
    for (const s of bpmnKids(lane, 'childLaneSet')) {
      for (const c of bpmnKids(s, 'lane')) children.push(c);
    }
    const refs = bpmnKids(lane, 'flowNodeRef');
    if (children.length > 0) {
      const group = { id, name, depth };
      if (parentId !== null) group.parentId = parentId;
      group.laneIds = [];
      laneGroups.push(group);
      if (refs.some((r) => nodeMap.has((r.text || '').trim()))) {
        const sid = allocDirectId(id);
        leaves.push({ id: sid, name: '', refs });
        group.laneIds.push(sid);
      }
      for (const c of children) {
        for (const lid of walk(c, depth + 1, id)) group.laneIds.push(lid);
      }
      return group.laneIds;
    }
    leaves.push({ id, name, refs });
    return [id];
  };
  for (const s of bpmnKids(main, 'laneSet')) {
    for (const lane of bpmnKids(s, 'lane')) walk(lane, 0, null);
  }
  return { leaves, laneGroups };
}

function bpmnAttached(boundary, nodeMap, eventKind, errors) {
  const events = [];
  const hostTypes = new Set([...BPMN_TASKS.values(), ...BPMN_SUBPROCESSES.values(), 'callActivity']);
  for (const elem of boundary) {
    const eid = elem.attrs.get('id');
    const host = elem.attrs.get('attachedToRef');
    if (!nodeMap.has(host)) {
      errors.push(`Attached event '${eid}' is attached to unknown step '${host}'.`);
      continue;
    }
    if (!hostTypes.has(nodeMap.get(host).type)) {
      errors.push(`Attached event '${eid}' is attached to '${host}', which is not a task or subprocess.`);
    }
    const event = { id: eid, host };
    eventKind(elem, 'event', event);
    const cancel = (elem.attrs.get('cancelActivity') || 'true').trim();
    event.interrupting = cancel !== 'false' && cancel !== '0';
    event.label = bpmnLabel(elem.attrs.get('name'));
    events.push(event);
  }
  return events;
}

function bpmnFlowEndpoints(elem, kind, allowed, res, errors) {
  const ends = [];
  for (const attr of ['sourceRef', 'targetRef']) {
    const raw = elem.attrs.get(attr);
    const end = res(raw);
    if (!allowed.has(end)) {
      errors.push(`${kind} '${elem.attrs.get('id')}' has unknown ${attr} '${raw}'.`);
    }
    ends.push(end);
  }
  if (!ends.every((e) => allowed.has(e))) return null;
  return { id: elem.attrs.get('id'), from: ends[0], to: ends[1], label: bpmnLabel(elem.attrs.get('name')) };
}

function bpmnSequenceFlows(main, defaults, steps, resolveFlow, errors, warnings) {
  const edges = [];
  const usedDefaults = new Set();
  for (const elem of bpmnKids(main, 'sequenceFlow')) {
    const edge = bpmnFlowEndpoints(elem, 'Sequence flow', steps, resolveFlow, errors);
    if (!edge) continue;
    const moved = edge.from !== elem.attrs.get('sourceRef') || edge.to !== elem.attrs.get('targetRef');
    if (moved && edge.from === edge.to) continue;
    if (defaults.get(edge.from) === edge.id) {
      edge.default = true;
      usedDefaults.add(edge.from);
    }
    if (bpmnKids(elem, 'conditionExpression').length > 0) {
      edge.conditional = true;
    }
    edges.push(edge);
  }
  for (const [nid, fid] of defaults) {
    if (!usedDefaults.has(nid)) {
      warnings.push(`Default flow '${fid}' of '${nid}' is not one of its outgoing flows.`);
    }
  }
  return edges;
}

function bpmnMessageFlows(collaboration, visible, resolveMsg, leftOut, errors) {
  const messages = [];
  const collabIgnore = new Set(['participant', 'textAnnotation', 'association', 'group', 'category', 'documentation', 'extensionElements']);
  if (collaboration !== null) {
    for (const elem of bpmnKids(collaboration)) {
      const t = bpmnTag(elem);
      if (t === 'messageFlow') {
        const message = bpmnFlowEndpoints(elem, 'Message flow', visible, resolveMsg, errors);
        if (message) messages.push(message);
      } else if (!collabIgnore.has(t)) {
        leftOut(elem);
      }
    }
  }
  return messages;
}

function bpmnCollectAssocs(holders) {
  const linked = new Map();
  for (const h of holders) {
    for (const a of bpmnKids(h, 'association')) {
      addLinkToMap(linked, a.attrs.get('sourceRef'), a.attrs.get('targetRef'));
      addLinkToMap(linked, a.attrs.get('targetRef'), a.attrs.get('sourceRef'));
    }
  }
  return linked;
}

function bpmnNotes(holders, resolve, extraHolders) {
  const linked = bpmnCollectAssocs(extraHolders || holders);
  const annots = [];
  for (const h of holders) {
    for (const n of bpmnKids(h, 'textAnnotation')) annots.push(n);
  }
  annots.sort((a, b) => a.order - b.order);
  const notes = [];
  for (const elem of annots) {
    const nid = elem.attrs.get('id');
    const seenTargets = new Set();
    const targets = [];
    for (const raw of linked.get(nid) || []) {
      const t = resolve(raw);
      if (t && !seenTargets.has(t)) {
        seenTargets.add(t);
        targets.push(t);
      }
    }
    const body = bpmnKids(elem, 'text').map((c) => c.text || '').join(' ');
    notes.push({ order: elem.order, note: { id: nid, text: bpmnLabel(body), targets } });
  }
  return notes;
}

function bpmnLanes(main, pool, nodes, edges, hostOf, usedIds, warnings) {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const { leaves, laneGroups } = bpmnCollectLanes(main, nodeMap, usedIds);
  let lanes = leaves.map(({ id, name }) => ({ id, name }));
  if (!lanes.length) {
    const source = pool !== null && pool.attrs.get('name') ? pool : main;
    lanes = [{ id: main.attrs.get('id'), name: bpmnLabel(source.attrs.get('name')) || 'Process' }];
    for (const node of nodes) node.laneId = main.attrs.get('id');
  }
  for (const leaf of leaves) {
    const lid = leaf.id;
    for (const ref of leaf.refs) {
      const node = nodeMap.get((ref.text || '').trim());
      if (!node) continue;
      if (!node.laneId) node.laneId = lid;
      else if (node.laneId !== lid) warnings.push(`Step '${node.id}' is listed in two lanes: the first one is kept.`);
    }
  }
  const loose = nodes.filter((n) => !n.laneId);
  if (loose.length) {
    const near = new Map();
    const addNear = (a, b) => {
      let list = near.get(a);
      if (!list) { list = []; near.set(a, list); }
      list.push(b);
    };
    for (const e of edges) {
      const a = hostOf.get(e.from) ?? e.from;
      const b = hostOf.get(e.to) ?? e.to;
      addNear(a, b);
      addNear(b, a);
    }
    const queue = nodes.filter((n) => n.laneId).map((n) => n.id);
    for (let i = 0; i < queue.length; i++) {
      const nid = queue[i];
      for (const other of near.get(nid) || []) {
        const otherNode = nodeMap.get(other);
        if (!otherNode.laneId) {
          otherNode.laneId = nodeMap.get(nid).laneId;
          queue.push(other);
        }
      }
    }
    for (const node of loose) {
      node.laneId = node.laneId || lanes[0].id;
      warnings.push(`Step '${node.id}' is in no lane: it is placed in lane '${node.laneId}'.`);
    }
  }
  return { lanes, laneGroups };
}

function bpmnValidateIds(order) {
  const errors = [];
  const seen = new Set();
  for (const elem of order) {
    const tag = bpmnTag(elem);
    const eid = elem.attrs.get('id');
    if (!tag) continue;
    if (!(eid || '').trim()) {
      if (BPMN_NEEDS_ID.has(tag)) errors.push(`<${tag}> on line ${elem.line} has no id.`);
    } else if (seen.has(eid)) {
      errors.push(`Duplicate id '${eid}' on line ${elem.line}.`);
    } else {
      seen.add(eid);
    }
  }
  if (errors.length) throw new BpmnError(errors.join('\n'));
  return seen;
}

function bpmnSplitPools(processes, counts, parts, redirect, unsupport) {
  const byId = new Map(processes.map((p) => [p.attrs.get('id'), p]));
  const hasSteps = (proc) => proc && bpmnKids(proc, ...BPMN_FLOW_NODES).length > 0;
  const openPools = [];
  const openPartSet = new Set();
  const openProcSet = new Set();
  for (const part of parts) {
    const proc = byId.get(part.attrs.get('processRef'));
    if (hasSteps(proc) && !openProcSet.has(proc)) {
      openPools.push({ part, proc });
      openPartSet.add(part);
      openProcSet.add(proc);
    }
  }
  if (!openPools.length) {
    const main = processes[counts.indexOf(Math.max(...counts))];
    const pool = parts.find((p) => p.attrs.get('processRef') === main.attrs.get('id')) || null;
    openPools.push({ part: pool, proc: main });
    if (pool) openPartSet.add(pool);
    openProcSet.add(main);
  }
  const participants = [];
  for (const part of parts) {
    if (openPartSet.has(part)) continue;
    const pid = part.attrs.get('id');
    participants.push({ id: pid, name: bpmnLabel(part.attrs.get('name')) });
    const proc = byId.get(part.attrs.get('processRef'));
    if (proc) {
      bpmnHideSubtree(proc, pid, redirect);
      if (hasSteps(proc) && !openProcSet.has(proc)) {
        unsupport(part, 'participant', 'participant', 'only one pool is open, so its steps are left out');
      }
    }
  }
  for (let i = 0; i < processes.length; i++) {
    const proc = processes[i];
    const pid = proc.attrs.get('id');
    if (openProcSet.has(proc) || redirect.has(pid)) continue;
    if (counts[i] > 0) {
      participants.push({ id: pid, name: bpmnLabel(proc.attrs.get('name')) });
      bpmnHideSubtree(proc, pid, redirect);
      unsupport(proc, 'process', 'participant', 'only one process is drawn, so its steps are left out');
    }
  }
  return { openPools, participants };
}

function bpmnReadActivityMarkers(elem, node) {
  const mi = bpmnKids(elem, 'multiInstanceLoopCharacteristics');
  if (mi.length > 0) {
    const seq = (mi[0].attrs.get('isSequential') || '').trim().toLowerCase();
    node.loop = seq === 'true' || seq === '1' ? 'sequential' : 'parallel';
  } else if (bpmnKids(elem, 'standardLoopCharacteristics').length > 0) {
    node.loop = 'standard';
  }
  const comp = (elem.attrs.get('isForCompensation') || '').trim().toLowerCase();
  if (comp === 'true' || comp === '1') node.compensation = true;
}

function bpmnReadMainSteps(main, redirect, leftOut, eventKind, readInner) {
  const nodes = [];
  const boundary = [];
  const defaults = new Map();
  const referencedData = new Set(bpmnKids(main, 'dataObjectReference').map((c) => c.attrs.get('dataObjectRef')));

  for (const elem of bpmnKids(main)) {
    const tag = bpmnTag(elem);
    const eid = elem.attrs.get('id');
    if (tag === 'boundaryEvent') {
      boundary.push(elem);
      continue;
    }
    if (!BPMN_FLOW_NODES.has(tag)) {
      if (!BPMN_NOT_DRAWN.has(tag) && !(tag === 'dataObject' && referencedData.has(eid))) leftOut(elem);
      continue;
    }
    const node = { id: eid, laneId: '', type: '', label: bpmnLabel(elem.attrs.get('name')) };
    if (BPMN_EVENTS.has(tag)) {
      node.type = BPMN_EVENTS.get(tag);
      if (tag === 'startEvent') {
        const intr = (elem.attrs.get('isInterrupting') || 'true').trim().toLowerCase();
        if (intr === 'false' || intr === '0') node.interrupting = false;
      }
      eventKind(elem, node.type, node);
    } else if (BPMN_GATEWAYS.has(tag)) {
      const gwType = tag === 'eventBasedGateway'
        && (elem.attrs.get('eventGatewayType') || '').trim().toLowerCase() === 'parallel'
        ? 'parallelEventBased' : BPMN_GATEWAYS.get(tag);
      node.type = gwType;
    } else if (BPMN_SUBPROCESSES.has(tag)) {
      node.type = BPMN_SUBPROCESSES.get(tag);
      if (tag === 'subProcess') {
        const trig = (elem.attrs.get('triggeredByEvent') || '').trim().toLowerCase();
        if (trig === 'true' || trig === '1') node.eventSubprocess = true;
      }
      bpmnHideSubtree(elem, eid, redirect);
      redirect.delete(eid);
      if (bpmnKids(elem, ...BPMN_FLOW_NODES).length > 0) {
        node.expanded = true;
        node.inner = readInner(elem);
      }
      bpmnReadActivityMarkers(elem, node);
    } else {
      node.type = BPMN_TASKS.get(tag) || (tag === 'callActivity' ? 'callActivity' : 'subprocess');
      bpmnReadActivityMarkers(elem, node);
    }
    const defFlow = elem.attrs.get('default');
    if (defFlow) defaults.set(eid, defFlow);
    nodes.push(node);
  }
  return { nodes, boundary, defaults };
}

function bpmnDataState(elem, fallback) {
  const ds = bpmnKids(elem, 'dataState')[0] || (fallback ? bpmnKids(fallback, 'dataState')[0] : null);
  return ds ? bpmnLabel(ds.attrs.get('name')) : '';
}

function bpmnIsCollection(elem, fallback) {
  const raw = (elem && elem.attrs.get('isCollection')) || (fallback && fallback.attrs.get('isCollection')) || '';
  return /^(true|1)$/i.test(raw.trim());
}

function bpmnReadData(root, main, boundary) {
  const stores = new Map();
  for (const s of [...bpmnKids(root, 'dataStore'), ...bpmnKids(main, 'dataStore')]) {
    const sid = s.attrs.get('id');
    if (sid) stores.set(sid, s);
  }
  const objs = new Map();
  for (const o of bpmnKids(main, 'dataObject')) {
    const oid = o.attrs.get('id');
    if (oid) objs.set(oid, o);
  }
  const entries = [];
  const itemIds = new Set();
  const refObjIds = new Set();
  const pushItem = (order, id, kind, label, collection, state) => {
    if (!id || itemIds.has(id)) return;
    itemIds.add(id);
    const item = { id, kind, label };
    if (collection) item.collection = true;
    if (state) item.state = state;
    entries.push([order, item]);
  };
  for (const elem of bpmnKids(main, 'dataStoreReference')) {
    const store = stores.get(elem.attrs.get('dataStoreRef'));
    const label = bpmnLabel(elem.attrs.get('name')) || (store ? bpmnLabel(store.attrs.get('name')) : '');
    pushItem(elem.order, elem.attrs.get('id'), 'dataStore', label, false, bpmnDataState(elem, store));
  }
  for (const elem of bpmnKids(main, 'dataObjectReference')) {
    const refId = elem.attrs.get('dataObjectRef');
    if (refId) refObjIds.add(refId);
    const obj = objs.get(refId);
    const label = bpmnLabel(elem.attrs.get('name')) || (obj ? bpmnLabel(obj.attrs.get('name')) : '');
    pushItem(elem.order, elem.attrs.get('id'), 'dataObject', label, bpmnIsCollection(obj, elem), bpmnDataState(elem, obj));
  }
  for (const spec of bpmnKids(main, 'ioSpecification')) {
    for (const elem of bpmnKids(spec, 'dataInput', 'dataOutput')) {
      pushItem(elem.order, elem.attrs.get('id'), bpmnTag(elem), bpmnLabel(elem.attrs.get('name')),
        bpmnIsCollection(elem, null), bpmnDataState(elem, null));
    }
  }
  const rawAssocs = [];
  const steps = [...bpmnKids(main).filter((e) => BPMN_FLOW_NODES.has(bpmnTag(e)) && bpmnTag(e) !== 'boundaryEvent'), ...boundary];
  for (const step of steps) {
    const stepId = step.attrs.get('id');
    if (!stepId) continue;
    for (const da of bpmnKids(step, 'dataInputAssociation')) {
      for (const sr of bpmnKids(da, 'sourceRef')) {
        rawAssocs.push({ da, dir: 'in', stepId, ref: (sr.text || '').trim() });
      }
    }
    for (const da of bpmnKids(step, 'dataOutputAssociation')) {
      for (const tr of bpmnKids(da, 'targetRef')) {
        rawAssocs.push({ da, dir: 'out', stepId, ref: (tr.text || '').trim() });
      }
    }
  }
  for (const { ref } of rawAssocs) {
    if (!itemIds.has(ref) && !refObjIds.has(ref) && objs.has(ref)) {
      const obj = objs.get(ref);
      pushItem(obj.order, ref, 'dataObject', bpmnLabel(obj.attrs.get('name')), bpmnIsCollection(obj, null), bpmnDataState(obj, null));
    }
  }
  const dataItems = entries.sort((a, b) => a[0] - b[0]).map(([, item]) => item);
  const usedLinkIds = new Set();
  const dataLinks = [];
  for (const { da, dir, stepId, ref } of rawAssocs) {
    if (!itemIds.has(ref)) continue;
    const base = (da.attrs.get('id') || '').trim() || `da_${dataLinks.length + 1}`;
    let lid = base;
    for (let k = 2; usedLinkIds.has(lid); k++) lid = `${base}_${k}`;
    usedLinkIds.add(lid);
    dataLinks.push({ id: lid, from: dir === 'in' ? ref : stepId, to: dir === 'in' ? stepId : ref });
  }
  return { dataItems, dataLinks, itemIds };
}

function bpmnReadGroups(root, holders, stepHolders, resolveTarget, extraAssocHolders) {
  const catVals = new Map();
  for (const h of [root, ...(extraAssocHolders || holders)]) {
    for (const cat of bpmnKids(h, 'category')) {
      for (const cv of bpmnKids(cat, 'categoryValue')) {
        const cid = cv.attrs.get('id');
        if (cid) catVals.set(cid, bpmnLabel(cv.attrs.get('value') || cv.attrs.get('name')));
      }
    }
  }
  const linked = bpmnCollectAssocs(extraAssocHolders || holders);
  const byCatVal = new Map();
  for (const h of stepHolders) {
    for (const elem of bpmnKids(h)) {
      const eid = elem.attrs.get('id');
      if (!eid || !BPMN_FLOW_NODES.has(bpmnTag(elem))) continue;
      const refs = [elem.attrs.get('categoryValueRef'), ...bpmnKids(elem, 'categoryValueRef').map((c) => (c.text || '').trim())].filter(Boolean);
      for (const r of refs) addLinkToMap(byCatVal, r, eid);
    }
  }
  const rawGroups = [];
  for (const h of holders) {
    for (const g of bpmnKids(h, 'group')) rawGroups.push(g);
  }
  rawGroups.sort((a, b) => a.order - b.order);
  const groups = [];
  for (const g of rawGroups) {
    const gid = (g.attrs.get('id') || '').trim();
    if (!gid) continue;
    const cvRef = g.attrs.get('categoryValueRef');
    const label = (cvRef && catVals.get(cvRef)) || bpmnLabel(g.attrs.get('name')) || '';
    const seen = new Set();
    const targets = [];
    for (const raw of [...(linked.get(gid) || []), ...(cvRef ? byCatVal.get(cvRef) || [] : [])]) {
      const t = resolveTarget(raw);
      if (t && !seen.has(t)) { seen.add(t); targets.push(t); }
    }
    groups.push({ order: g.order, group: { id: gid, label, targets } });
  }
  return groups;
}

function addLinkToMap(map, key, val) {
  let list = map.get(key);
  if (!list) { list = []; map.set(key, list); }
  list.push(val);
}

function bpmnStripInner(nodeList) {
  for (const n of nodeList) {
    if (n.inner) {
      const { nodes: inN, edges: inE, events: inV, notes: inNt, dataItems: inDi, dataLinks: inDl } = n.inner;
      n.inner = { nodes: inN, edges: inE, events: inV, notes: inNt, dataItems: inDi, dataLinks: inDl };
      bpmnStripInner(inN);
    }
  }
}

function bpmnResolveCollaboration(root, collaboration, poolResults, participants, redirect, leftOut, errors) {
  const allSteps = new Set();
  const noteTargetPool = new Map();
  const groupTargetPool = new Map();
  poolResults.forEach((r, idx) => {
    if (r.poolId) { allSteps.add(r.poolId); noteTargetPool.set(r.poolId, idx); }
    for (const s of r.steps) { allSteps.add(s); noteTargetPool.set(s, idx); groupTargetPool.set(s, idx); }
    for (const d of r.itemIds) { noteTargetPool.set(d, idx); groupTargetPool.set(d, idx); }
  });
  for (const p of participants) { allSteps.add(p.id); noteTargetPool.set(p.id, 0); }

  const mapRedirect = (ref) => {
    const key = ref || '';
    return redirect.has(key) ? redirect.get(key) : ref;
  };
  const resolveMsg = (ref) => {
    const m = mapRedirect(ref);
    return allSteps.has(m) ? m : null;
  };
  const messages = bpmnMessageFlows(collaboration, allSteps, resolveMsg, leftOut, errors);

  const procs = poolResults.map((r) => r.proc);
  const allAssocs = collaboration !== null ? [...procs, collaboration] : procs;
  poolResults.forEach((r, idx) => {
    const resGroup = (ref) => {
      const m = mapRedirect(ref);
      return (r.steps.has(m) || r.itemIds.has(m)) ? m : null;
    };
    r.groupEntries = bpmnReadGroups(root, [r.proc], [r.proc], resGroup, allAssocs);
    r.groupEntries.forEach(({ group }) => noteTargetPool.set(group.id, idx));
  });
  if (collaboration !== null) {
    const collabGroups = bpmnReadGroups(root, [collaboration], procs, (ref) => {
      const m = mapRedirect(ref);
      return groupTargetPool.has(m) ? m : null;
    }, allAssocs);
    for (const g of collabGroups) {
      const targetPool = g.group.targets.map((t) => groupTargetPool.get(t)).find((i) => i !== undefined) ?? 0;
      poolResults[targetPool].groupEntries.push(g);
    }
  }
  poolResults.forEach((r) => {
    r.groups = r.groupEntries.sort((a, b) => a.order - b.order).map((e) => e.group);
    const gids = new Set(r.groups.map((g) => g.id));
    const resNote = (ref) => {
      const m = mapRedirect(ref);
      if (r.steps.has(m) || r.itemIds.has(m) || gids.has(m) || m === r.poolId) return m;
      if (r === poolResults[0] && participants.some((p) => p.id === m)) return m;
      return null;
    };
    r.noteEntries = bpmnNotes([r.proc], resNote, allAssocs);
  });
  if (collaboration !== null) {
    const collabNotes = bpmnNotes([collaboration], (ref) => {
      const m = mapRedirect(ref);
      return noteTargetPool.has(m) ? m : null;
    }, allAssocs);
    for (const n of collabNotes) {
      const targetPool = n.note.targets.map((t) => noteTargetPool.get(t)).find((i) => i !== undefined) ?? 0;
      poolResults[targetPool].noteEntries.push(n);
    }
  }
  poolResults.forEach((r) => { r.notes = r.noteEntries.sort((a, b) => a.order - b.order).map((e) => e.note); });
  return messages;
}

function readBpmn(source, opts) {
  const maxBytes = opts && typeof opts.maxBytes === 'number' ? opts.maxBytes : BPMN_MAX_BYTES;
  const text = bpmnDecodeSource(source, maxBytes);
  const root = bpmnParseXml(text);
  if (root.tag !== `{${BPMN_MODEL_NS}}definitions`) {
    throw new BpmnError(`Not a BPMN 2.0 file: the root must be <definitions> in ${BPMN_MODEL_NS}, found <${root.tag}>.`);
  }

  const order = bpmnIterOrder(root);
  const usedIds = bpmnValidateIds(order);

  const errors = [];
  const infos = [];
  const warnings = [];
  const unsupported = [];
  const unsupport = (elem, element, drawnAs, why) => {
    const eid = elem.attrs.get('id') || '';
    const label = bpmnLabel(elem.attrs.get('name'));
    unsupported.push([elem.order, { id: eid, element, label, drawnAs }]);
    warnings.push(`${element} '${label || eid}' is not supported: ${why}.`);
  };
  const leftOut = (elem) => unsupport(elem, bpmnTag(elem), '', 'it is left out');
  const rootEventDefs = new Map(
    bpmnKids(root).filter((c) => bpmnTag(c).endsWith('EventDefinition') && c.attrs.get('id')).map((c) => [c.attrs.get('id'), bpmnTag(c)]),
  );
  const eventKind = (elem, drawnAs, target) => {
    const found = elem.children.map((c) => {
      const t = bpmnTag(c);
      if (t === 'eventDefinitionRef') return rootEventDefs.get((c.text || '').trim()) || t;
      return t && t.endsWith('EventDefinition') ? t : '';
    }).filter(Boolean);
    if (found.length > 1) {
      const pm = (elem.attrs.get('parallelMultiple') || '').trim().toLowerCase();
      target.event = pm === 'true' || pm === '1' ? 'parallelMultiple' : 'multiple';
      const triggers = found.map((t) => BPMN_EVENT_KINDS.get(t)).filter(Boolean);
      if (triggers.length >= 2) target.triggers = triggers;
    } else if (found.length === 1) {
      if (BPMN_EVENT_KINDS.has(found[0])) target.event = BPMN_EVENT_KINDS.get(found[0]);
      else unsupport(elem, found[0], drawnAs, 'the event is drawn plain');
    }
  };

  const processes = bpmnKids(root, 'process');
  const collaboration = bpmnKids(root, 'collaboration')[0] || null;
  const parts = collaboration ? bpmnKids(collaboration, 'participant') : [];
  const counts = processes.map((p) => bpmnKids(p, ...BPMN_FLOW_NODES).length);
  if (!counts.some((c) => c > 0)) {
    throw new BpmnError('The file has no flow nodes (events, tasks or gateways) in any process.');
  }

  const redirect = new Map();
  const { openPools, participants } = bpmnSplitPools(processes, counts, parts, redirect, unsupport);

  const readScope = (scopeElem, scopeRedirect, isInner) => {
    const { nodes, boundary, defaults } = bpmnReadMainSteps(
      scopeElem, scopeRedirect, leftOut, eventKind, (subElem) => readScope(subElem, new Map(), true),
    );
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const events = bpmnAttached(boundary, nodeMap, eventKind, errors);
    const hostOf = new Map(events.map((e) => [e.id, e.host]));
    const steps = new Set([...nodeMap.keys(), ...hostOf.keys()]);
    const edges = bpmnSequenceFlows(scopeElem, defaults, steps, (ref) => (steps.has(ref) ? ref : null), errors, warnings);
    const { dataItems, dataLinks, itemIds } = bpmnReadData(root, scopeElem, boundary);
    const notes = isInner ? bpmnNotes([scopeElem], (ref) => {
      const key = ref || '';
      const mapped = scopeRedirect.has(key) ? scopeRedirect.get(key) : ref;
      return (steps.has(mapped) || itemIds.has(mapped)) ? mapped : null;
    }).map((e) => e.note) : [];
    return { nodes, events, edges, dataItems, dataLinks, notes, steps, itemIds, hostOf };
  };

  const poolResults = openPools.map(({ part, proc }) => {
    const scope = readScope(proc, redirect, false);
    const { lanes, laneGroups } = bpmnLanes(proc, part, scope.nodes, scope.edges, scope.hostOf, usedIds, warnings);
    bpmnStripInner(scope.nodes);
    return { ...scope, proc, procId: proc.attrs.get('id'), poolPart: part, poolId: part !== null ? part.attrs.get('id') : null, lanes, laneGroups };
  });

  const messages = bpmnResolveCollaboration(root, collaboration, poolResults, participants, redirect, leftOut, errors);

  if (errors.length) throw new BpmnError(errors.join('\n'));
  if (order.some((e) => e.ns === BPMN_DI_NS)) infos.push('Diagram positions in the file are ignored: the layout is computed.');
  const docs = order.filter((e) => bpmnTag(e) === 'documentation').length;
  if (docs) infos.push(`${docs} documentation text(s) ignored.`);

  const primary = poolResults[0];
  const title = [collaboration, primary.poolPart, primary.proc]
    .filter(Boolean).map((e) => bpmnLabel(e.attrs.get('name'))).find(Boolean) || 'Business Process';
  const data = { diagramType: 'bpmn', schemaVersion: 1, title, direction: 'LR' };
  if (primary.poolPart !== null) data.pool = { id: primary.poolId, name: bpmnLabel(primary.poolPart.attrs.get('name')) };
  data.participants = participants;
  data.lanes = primary.lanes;
  if (primary.laneGroups.length) data.laneGroups = primary.laneGroups;
  data.nodes = primary.nodes;
  data.events = primary.events;
  data.edges = primary.edges;
  data.messages = messages;
  data.dataItems = primary.dataItems;
  data.dataLinks = primary.dataLinks;
  data.groups = primary.groups;
  data.notes = primary.notes;
  if (poolResults.length > 1) {
    data.extraPools = poolResults.slice(1).map((r) => {
      const entry = { pool: { id: r.poolId, name: bpmnLabel(r.poolPart.attrs.get('name')), processId: r.procId }, lanes: r.lanes };
      if (r.laneGroups.length) entry.laneGroups = r.laneGroups;
      Object.assign(entry, { nodes: r.nodes, events: r.events, edges: r.edges, dataItems: r.dataItems, dataLinks: r.dataLinks, groups: r.groups, notes: r.notes });
      return entry;
    });
  }
  data.unsupported = unsupported.sort((a, b) => a[0] - b[0]).map(([, u]) => u);
  return { data, infos, warnings };
}
