// Unit tests for BPMN 2.0 XML + BPMNDI export (assets/types/bpmn/export.js via scripts/bpmn_io.mjs).
// Zero dependencies: validates XML well-formedness, BPMN 2.0 + BPMNDI schema rules, and readBpmn round-trips.
// Usage: node dev/tests/unit/test_bpmn_export.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BPMN_MODEL_NS, readBpmn, writeBpmn } from '../../../scripts/bpmn_io.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const FIXTURES = join(ROOT, 'dev', 'fixtures', 'bpmn');
const EXAMPLES = join(ROOT, 'dev', 'examples');
const PYTHON = process.platform === 'win32' ? 'python' : 'python3';

const BPMNDI_NS = 'http://www.omg.org/spec/BPMN/20100524/DI';
const DC_NS = 'http://www.omg.org/spec/DD/20100524/DC';
const DI_NS = 'http://www.omg.org/spec/DD/20100524/DI';
const NCNAME_RE = /^[A-Za-z_\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][A-Za-z0-9._\-\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]*$/;

const tokens = JSON.parse(execFileSync(PYTHON, ['-c',
  `import sys, json\nsys.path.insert(0, ${JSON.stringify(join(ROOT, 'scripts'))})\nfrom tokens import load_tokens, tokens_data\nprint(json.dumps(tokens_data(load_tokens())))`],
{ encoding: 'utf8', maxBuffer: 1 << 28 }));

const engineSrc = ['shell/curve-path.js', 'shell/diamond-ends.js', 'shell/ortho-router.js', 'shell/lane-layout.js', 'types/bpmn/artifacts.js', 'types/bpmn/route.js', 'types/bpmn/engine.js']
  .map((f) => readFileSync(join(ROOT, 'assets', f), 'utf8')).join('\n');
const engine = new Function('TOKENS', `${engineSrc}\nreturn { layoutDiagram, routeDiagram };`)(tokens);

const ioXmlSrc = readFileSync(join(ROOT, 'assets/types/bpmn/xml.js'), 'utf8');
const parseXml = new Function(`${ioXmlSrc}\nreturn bpmnParseXml;`)();

function walkXml(elem, fn) {
  fn(elem);
  for (const child of elem.children) walkXml(child, fn);
}

function kids(elem, ns, local) {
  return elem.children.filter((c) => c.ns === ns && (!local || c.local === local));
}

function stripLayout(data) {
  const copy = structuredClone(data);
  delete copy.geo;
  for (const p of [copy, ...(copy.extraPools || [])]) {
    for (const l of p.lanes || []) delete l.height;
    for (const n of p.nodes || []) { delete n.x; delete n.y; }
  }
  return copy;
}

function layoutCopy(sourceData) {
  const d = structuredClone(sourceData);
  d.direction = 'LR';
  engine.layoutDiagram(d);
  return d;
}

function validateBpmnDi(xml, data, label) {
  const root = parseXml(xml);
  assert.equal(root.ns, BPMN_MODEL_NS, `${label}: definitions namespace`);
  assert.equal(root.local, 'definitions', `${label}: root is definitions`);
  assert.ok(root.attrs.get('targetNamespace'), `${label}: definitions has targetNamespace`);

  const allIds = new Set();
  const byId = new Map();
  walkXml(root, (el) => {
    const id = el.attrs.get('id');
    if (id !== undefined) {
      assert.match(id, NCNAME_RE, `${label}: id '${id}' is valid NCName`);
      assert.ok(!allIds.has(id), `${label}: duplicate id '${id}'`);
      allIds.add(id);
      byId.set(id, el);
    }
  });

  const collabs = kids(root, BPMN_MODEL_NS, 'collaboration');
  const procs = kids(root, BPMN_MODEL_NS, 'process');
  const diagrams = kids(root, BPMNDI_NS, 'BPMNDiagram');
  const poolList = [data, ...(data.extraPools || [])];
  assert.equal(procs.length, poolList.length, `${label}: expected ${poolList.length} process(es)`);
  assert.equal(diagrams.length, 1, `${label}: one BPMNDiagram`);
  for (const pr of procs) assert.equal(pr.attrs.get('isExecutable'), 'false', `${label}: process isExecutable="false"`);

  const expectCollab = Boolean(data.pool) || (data.participants || []).length > 0 || poolList.length > 1;
  assert.equal(collabs.length, expectCollab ? 1 : 0, `${label}: collaboration presence`);

  const planes = kids(diagrams[0], BPMNDI_NS, 'BPMNPlane');
  assert.equal(planes.length, 1, `${label}: one BPMNPlane`);
  const plane = planes[0];
  const expectedPlaneEl = expectCollab ? collabs[0].attrs.get('id') : procs[0].attrs.get('id');
  assert.equal(plane.attrs.get('bpmnElement'), expectedPlaneEl, `${label}: BPMNPlane bpmnElement`);

  const shapes = kids(plane, BPMNDI_NS, 'BPMNShape');
  const edges = kids(plane, BPMNDI_NS, 'BPMNEdge');
  const shapeByEl = new Map();
  for (const s of shapes) {
    const ref = s.attrs.get('bpmnElement');
    assert.ok(ref && byId.has(ref), `${label}: shape bpmnElement '${ref}' exists`);
    assert.ok(!shapeByEl.has(ref), `${label}: duplicate shape for '${ref}'`);
    shapeByEl.set(ref, s);
    const bounds = kids(s, DC_NS, 'Bounds');
    assert.equal(bounds.length, 1, `${label}: shape '${ref}' has one dc:Bounds`);
    const nums = ['x', 'y', 'width', 'height'].map((k) => Number(bounds[0].attrs.get(k)));
    assert.ok(nums.every((n) => Number.isFinite(n)) && nums[2] > 0 && nums[3] > 0, `${label}: shape '${ref}' positive finite bounds`);
  }

  const edgeByEl = new Map();
  for (const e of edges) {
    const ref = e.attrs.get('bpmnElement');
    assert.ok(ref && byId.has(ref), `${label}: edge bpmnElement '${ref}' exists`);
    assert.ok(!edgeByEl.has(ref), `${label}: duplicate edge for '${ref}'`);
    edgeByEl.set(ref, e);
    const wps = kids(e, DI_NS, 'waypoint');
    assert.ok(wps.length >= 2, `${label}: edge '${ref}' has >= 2 waypoints`);
    for (const wp of wps) {
      const x = Number(wp.attrs.get('x')), y = Number(wp.attrs.get('y'));
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `${label}: edge '${ref}' finite waypoint`);
    }
  }

  const expectedHoriz = 'true';
  for (const p of data.participants || []) {
    assert.ok(shapeByEl.has(p.id), `${label}: participant shape '${p.id}'`);
    assert.equal(shapeByEl.get(p.id).attrs.get('isHorizontal'), expectedHoriz, `${label}: participant isHorizontal`);
  }
  for (const poolData of poolList) {
    if (poolData.pool) {
      assert.ok(shapeByEl.has(poolData.pool.id), `${label}: pool shape '${poolData.pool.id}'`);
      assert.equal(shapeByEl.get(poolData.pool.id).attrs.get('isHorizontal'), expectedHoriz, `${label}: pool isHorizontal`);
    }
    for (const g of poolData.laneGroups || []) {
      assert.ok(shapeByEl.has(g.id), `${label}: laneGroup shape '${g.id}'`);
      assert.equal(shapeByEl.get(g.id).attrs.get('isHorizontal'), expectedHoriz, `${label}: laneGroup isHorizontal`);
    }
    for (const l of poolData.lanes || []) {
      assert.ok(shapeByEl.has(l.id), `${label}: lane shape '${l.id}'`);
      assert.equal(shapeByEl.get(l.id).attrs.get('isHorizontal'), expectedHoriz, `${label}: lane isHorizontal`);
    }
    for (const n of poolData.nodes || []) assert.ok(shapeByEl.has(n.id), `${label}: node shape '${n.id}'`);
    for (const v of poolData.events || []) assert.ok(shapeByEl.has(v.id), `${label}: event shape '${v.id}'`);
    for (const d of poolData.dataItems || []) assert.ok(shapeByEl.has(d.id), `${label}: dataItem shape '${d.id}'`);
    for (const g of poolData.groups || []) {
      if ((g.targets || []).length) assert.ok(shapeByEl.has(g.id), `${label}: group shape '${g.id}'`);
    }
    for (const n of poolData.notes || []) assert.ok(shapeByEl.has(n.id), `${label}: note shape '${n.id}'`);
    for (const e of poolData.edges || []) assert.ok(edgeByEl.has(e.id), `${label}: sequenceFlow edge '${e.id}'`);
    for (const dl of poolData.dataLinks || []) assert.ok(edgeByEl.has(dl.id), `${label}: dataLink edge '${dl.id}'`);
  }

  for (const m of data.messages || []) assert.ok(edgeByEl.has(m.id), `${label}: messageFlow edge '${m.id}'`);
  const assocEls = [];
  walkXml(root, (el) => { if (el.ns === BPMN_MODEL_NS && el.local === 'association') assocEls.push(el); });
  const expectedAssocs = poolList.reduce(
    (sum, p) => sum
      + (p.notes || []).reduce((n, note) => n + (note.targets || []).length, 0)
      + (p.groups || []).reduce((n, g) => n + (g.targets || []).length, 0),
    0,
  );
  assert.equal(assocEls.length, expectedAssocs, `${label}: association count`);
  for (const a of assocEls) assert.ok(edgeByEl.has(a.attrs.get('id')), `${label}: association edge '${a.attrs.get('id')}'`);
}

// 1. Round-trip + BPMNDI checks on claim.bpmn and example-bpmn-complex.bpmn (LR only)
const mainFiles = [
  ['claim.bpmn', join(FIXTURES, 'claim.bpmn')],
  ['example-bpmn-complex.bpmn', join(EXAMPLES, 'example-bpmn-complex.bpmn')],
];

for (const [name, filePath] of mainFiles) {
  const base = readBpmn(readFileSync(filePath)).data;
  const expected = stripLayout(base);
  const laid = layoutCopy(base);
  const xml = writeBpmn(laid);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'), `${name}: XML declaration`);
  validateBpmnDi(xml, laid, name);
  const back = readBpmn(xml);
  assert.deepEqual(back.warnings, [], `${name}: round-trip zero warnings`);
  assert.ok(back.infos.some((i) => i.includes('positions')), `${name}: round-trip sees BPMNDI`);
  assert.deepEqual(back.data, expected, `${name}: round-trip model matches`);
}

// 2. Single-process diagram without pool/collaboration (foreign.bpmn)
{
  const base = readBpmn(readFileSync(join(FIXTURES, 'foreign.bpmn'))).data;
  const laid = layoutCopy(base);
  const xml = writeBpmn(laid);
  validateBpmnDi(xml, laid, 'foreign.bpmn');
  const back = readBpmn(xml);
  assert.equal(back.data.title, base.title, 'foreign.bpmn: title preserved');
  assert.deepEqual(back.data.lanes, base.lanes, 'foreign.bpmn: lanes preserved');
  assert.deepEqual(back.data.nodes, base.nodes, 'foreign.bpmn: nodes preserved');
  assert.deepEqual(back.data.edges, base.edges, 'foreign.bpmn: edges preserved');
  assert.deepEqual(back.data.dataItems, base.dataItems, 'foreign.bpmn: dataItems preserved');
  assert.deepEqual(back.data.dataLinks, base.dataLinks, 'foreign.bpmn: dataLinks preserved');
  assert.deepEqual(back.data.notes, base.notes, 'foreign.bpmn: notes preserved');
}

// 3. XML escaping and special / prototype-key / invalid NCName IDs
{
  const claim = readBpmn(readFileSync(join(FIXTURES, 'claim.bpmn'))).data;
  const special = structuredClone(claim);
  special.title = 'Claims & "Quotes" <Test> \'One\'';
  special.pool.name = 'Insurer & Co <HQ>';
  special.nodes[1].label = 'Check "A" & <B>';
  special.edges[2].label = 'X < Y & "Z"';
  special.notes[0].text = 'Keep <A & B> "quoted"';
  const laidSpecial = layoutCopy(special);
  const xmlSpecial = writeBpmn(laidSpecial);
  validateBpmnDi(xmlSpecial, laidSpecial, 'xml escaping');
  const backSpecial = readBpmn(xmlSpecial);
  assert.deepEqual(backSpecial.warnings, [], 'xml escaping: zero warnings');
  assert.deepEqual(backSpecial.data, stripLayout(special), 'xml escaping: round-trips exactly');

  // Prototype-key IDs remain safe and valid NCNames; invalid NCName IDs get sanitized cleanly
  const weird = structuredClone(claim);
  const swap = new Map([
    [weird.lanes[0].id, '__proto__'],
    [weird.nodes[0].id, 'constructor'],
    [weird.nodes[1].id, 'toString'],
    [weird.events[0].id, 'hasOwnProperty'],
    [weird.edges[0].id, 'valueOf'],
    [weird.messages[0].id, 'prototype'],
  ]);
  const mapId = (id) => swap.get(id) ?? id;
  for (const list of ['lanes', 'nodes', 'events', 'edges', 'messages', 'notes']) {
    for (const o of weird[list]) {
      for (const k of ['id', 'laneId', 'host', 'from', 'to']) if (k in o) o[k] = mapId(o[k]);
    }
  }
  for (const n of weird.notes) n.targets = n.targets.map(mapId);
  const laidWeird = layoutCopy(weird);
  const xmlWeird = writeBpmn(laidWeird);
  validateBpmnDi(xmlWeird, laidWeird, 'prototype-key ids');
  const backWeird = readBpmn(xmlWeird);
  assert.deepEqual(backWeird.data, stripLayout(weird), 'prototype-key ids: round-trip intact');

  const dirty = structuredClone(claim);
  dirty.nodes[0].id = '1 bad:id';
  dirty.edges[0].from = '1 bad:id';
  dirty.messages[0].to = '1 bad:id';
  const laidDirty = layoutCopy(dirty);
  const xmlDirty = writeBpmn(laidDirty);
  const rootDirty = parseXml(xmlDirty);
  walkXml(rootDirty, (el) => {
    const id = el.attrs.get('id');
    if (id !== undefined) assert.match(id, NCNAME_RE, `sanitized NCName '${id}'`);
  });
  const backDirty = readBpmn(xmlDirty);
  assert.equal(backDirty.data.nodes.length, dirty.nodes.length, 'dirty id: nodes round-trip');
  assert.equal(backDirty.data.edges.length, dirty.edges.length, 'dirty id: edges round-trip');
  assert.equal(backDirty.data.messages.length, dirty.messages.length, 'dirty id: messages round-trip');
}

// 4. Built HTML page includes writeBpmn, toBpmn, and export menu item, and parses cleanly
{
  const out = mkdtempSync(join(tmpdir(), 'bpmn-export-'));
  try {
    const page = join(out, 'claim.html');
    execFileSync(PYTHON, [join(ROOT, 'scripts/layout_engine.py'), '--layout', join(FIXTURES, 'claim.bpmn'), '-o', page, '--no-save-helper'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const html = readFileSync(page, 'utf8');
    assert.ok(html.includes('data-export="bpmn"'), 'built page includes bpmn export button');
    assert.ok(html.includes('writeBpmn') && html.includes('toBpmn'), 'built page includes writeBpmn and toBpmn');
    const scripts = [...html.matchAll(/<script(?![^>]*type=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
    execFileSync(process.execPath, ['--check', '-'], { input: scripts, encoding: 'utf8' });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

// 5. Phase 2 task types (sendTask, receiveTask, scriptTask, businessRuleTask, callActivity) round-trip cleanly
{
  const phase2Xml = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="${BPMN_MODEL_NS}" id="defs">
  <process id="p" name="All Tasks" isExecutable="false">
    <startEvent id="s"/>
    <sendTask id="t_send" name="Send Notice"/>
    <receiveTask id="t_recv" name="Receive Reply"/>
    <scriptTask id="t_script" name="Run Script"/>
    <businessRuleTask id="t_rule" name="Evaluate Rules"/>
    <callActivity id="t_call" name="Invoke Billing"/>
    <endEvent id="e"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="t_send"/>
    <sequenceFlow id="f2" sourceRef="t_send" targetRef="t_recv"/>
    <sequenceFlow id="f3" sourceRef="t_recv" targetRef="t_script"/>
    <sequenceFlow id="f4" sourceRef="t_script" targetRef="t_rule"/>
    <sequenceFlow id="f5" sourceRef="t_rule" targetRef="t_call"/>
    <sequenceFlow id="f6" sourceRef="t_call" targetRef="e"/>
  </process>
</definitions>`;
  const base = readBpmn(phase2Xml).data;
  const laid = layoutCopy(base);
  const xml = writeBpmn(laid);
  for (const tag of ['<sendTask', '<receiveTask', '<scriptTask', '<businessRuleTask', '<callActivity']) {
    assert.ok(xml.includes(tag), `phase2 export includes ${tag}`);
  }
  validateBpmnDi(xml, laid, 'phase2 tasks');
  const back = readBpmn(xml);
  assert.deepEqual(back.warnings, [], 'phase2 export: round-trip zero warnings');
  assert.deepEqual(back.data, stripLayout(base), 'phase2 export: round-trip model matches');
}

// 6. Phase 3 event triggers (all 9 new triggers + multiple + parallelMultiple) round-trip cleanly
{
  const phase3Xml = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="${BPMN_MODEL_NS}" id="defs">
  <process id="p" name="All Events" isExecutable="false">
    <startEvent id="s_sig" name="Signal"><signalEventDefinition id="d1"/></startEvent>
    <startEvent id="s_cond" name="Cond"><conditionalEventDefinition id="d2"/></startEvent>
    <startEvent id="s_pmult" name="Parallel" parallelMultiple="true"><messageEventDefinition id="d3"/><timerEventDefinition id="d4"/></startEvent>
    <task id="t1" name="Process Work"/>
    <intermediateCatchEvent id="c_link" name="Link In"><linkEventDefinition id="d5"/></intermediateCatchEvent>
    <intermediateThrowEvent id="th_esc" name="Escalate"><escalationEventDefinition id="d6"/></intermediateThrowEvent>
    <intermediateThrowEvent id="th_comp" name="Compensate"><compensateEventDefinition id="d7"/></intermediateThrowEvent>
    <intermediateThrowEvent id="th_mult" name="Multi Throw"><signalEventDefinition id="d8"/><escalationEventDefinition id="d9"/></intermediateThrowEvent>
    <boundaryEvent id="b_cancel" name="Cancel" attachedToRef="t1"><cancelEventDefinition id="d10"/></boundaryEvent>
    <boundaryEvent id="b_pmult" name="Multi Boundary" attachedToRef="t1" cancelActivity="false" parallelMultiple="true"><signalEventDefinition id="d11"/><conditionalEventDefinition id="d12"/></boundaryEvent>
    <endEvent id="e_term" name="Terminate"><terminateEventDefinition id="d13"/></endEvent>
    <endEvent id="e_cancel" name="Cancelled"><cancelEventDefinition id="d14"/></endEvent>
    <endEvent id="e_mult" name="Multi End"><errorEventDefinition id="d15"/><signalEventDefinition id="d16"/></endEvent>
    <sequenceFlow id="f1" sourceRef="s_sig" targetRef="t1"/>
    <sequenceFlow id="f2" sourceRef="s_cond" targetRef="t1"/>
    <sequenceFlow id="f3" sourceRef="s_pmult" targetRef="t1"/>
    <sequenceFlow id="f4" sourceRef="t1" targetRef="c_link"/>
    <sequenceFlow id="f5" sourceRef="c_link" targetRef="th_esc"/>
    <sequenceFlow id="f6" sourceRef="th_esc" targetRef="th_comp"/>
    <sequenceFlow id="f7" sourceRef="th_comp" targetRef="th_mult"/>
    <sequenceFlow id="f8" sourceRef="th_mult" targetRef="e_term"/>
    <sequenceFlow id="f9" sourceRef="b_cancel" targetRef="e_cancel"/>
    <sequenceFlow id="f10" sourceRef="b_pmult" targetRef="e_mult"/>
  </process>
</definitions>`;
  const base = readBpmn(phase3Xml).data;
  const laid = layoutCopy(base);
  const xml = writeBpmn(laid);
  for (const tag of [
    '<signalEventDefinition', '<conditionalEventDefinition', '<linkEventDefinition',
    '<escalationEventDefinition', '<compensateEventDefinition', '<cancelEventDefinition',
    '<terminateEventDefinition', 'parallelMultiple="true"',
  ]) {
    assert.ok(xml.includes(tag), `phase3 export includes ${tag}`);
  }
  validateBpmnDi(xml, laid, 'phase3 events');
  const back = readBpmn(xml);
  assert.deepEqual(back.warnings, [], 'phase3 export: round-trip zero warnings');
  assert.deepEqual(back.data.unsupported, [], 'phase3 export: zero unsupported');
  assert.deepEqual(back.data, stripLayout(base), 'phase3 export: round-trip model matches');
}

// 7. Phase 4 gateways (complex, parallelEventBased), conditional flows, and activity markers round-trip cleanly
{
  const phase4Xml = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="${BPMN_MODEL_NS}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="defs">
  <process id="p" name="Phase 4 Markers" isExecutable="false">
    <startEvent id="s" name="Start"/>
    <task id="t_loop" name="Loop Step" default="f_def"><standardLoopCharacteristics/></task>
    <userTask id="t_par" name="Parallel Step"><multiInstanceLoopCharacteristics/></userTask>
    <serviceTask id="t_seq" name="Sequential Step"><multiInstanceLoopCharacteristics isSequential="true"/></serviceTask>
    <task id="t_comp" name="Compensate Step" isForCompensation="true"/>
    <subProcess id="sub_comb" name="Batch Subprocess" isForCompensation="true"><multiInstanceLoopCharacteristics/></subProcess>
    <callActivity id="call_seq" name="Call Batch"><multiInstanceLoopCharacteristics isSequential="true"/></callActivity>
    <complexGateway id="gw_cx" name="Complex Split" default="f_cx_def"/>
    <eventBasedGateway id="gw_peb" name="Wait Both" eventGatewayType="Parallel" instantiate="true"/>
    <intermediateCatchEvent id="c_msg" name="Msg"><messageEventDefinition id="d1"/></intermediateCatchEvent>
    <intermediateCatchEvent id="c_tim" name="Timer"><timerEventDefinition id="d2"/></intermediateCatchEvent>
    <endEvent id="e" name="Done"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="t_loop"/>
    <sequenceFlow id="f_cond" name="Retry" sourceRef="t_loop" targetRef="t_par"><conditionExpression xsi:type="tFormalExpression">retry</conditionExpression></sequenceFlow>
    <sequenceFlow id="f_def" sourceRef="t_loop" targetRef="t_seq"/>
    <sequenceFlow id="f2" sourceRef="t_par" targetRef="gw_cx"/>
    <sequenceFlow id="f3" sourceRef="t_seq" targetRef="gw_cx"/>
    <sequenceFlow id="f_cx_cond" name="Special" sourceRef="gw_cx" targetRef="sub_comb"><conditionExpression>special</conditionExpression></sequenceFlow>
    <sequenceFlow id="f_cx_def" sourceRef="gw_cx" targetRef="call_seq"/>
    <sequenceFlow id="f4" sourceRef="sub_comb" targetRef="t_comp"/>
    <sequenceFlow id="f5" sourceRef="t_comp" targetRef="gw_peb"/>
    <sequenceFlow id="f6" sourceRef="call_seq" targetRef="gw_peb"/>
    <sequenceFlow id="f7" sourceRef="gw_peb" targetRef="c_msg"/>
    <sequenceFlow id="f8" sourceRef="gw_peb" targetRef="c_tim"/>
    <sequenceFlow id="f9" sourceRef="c_msg" targetRef="e"/>
    <sequenceFlow id="f10" sourceRef="c_tim" targetRef="e"/>
  </process>
</definitions>`;
  const base = readBpmn(phase4Xml).data;
  const laid = layoutCopy(base);
  const xml = writeBpmn(laid);
  for (const snippet of [
    '<complexGateway', 'eventGatewayType="Parallel"', 'instantiate="true"',
    '<conditionExpression xsi:type="tFormalExpression"/>',
    '<standardLoopCharacteristics/>', '<multiInstanceLoopCharacteristics/>',
    'isSequential="true"', 'isForCompensation="true"',
  ]) {
    assert.ok(xml.includes(snippet), `phase4 export includes ${snippet}`);
  }
  validateBpmnDi(xml, laid, 'phase4 notations');
  const back = readBpmn(xml);
  assert.deepEqual(back.warnings, [], 'phase4 export: round-trip zero warnings');
  assert.deepEqual(back.data.unsupported, [], 'phase4 export: zero unsupported');
  assert.deepEqual(back.data, stripLayout(base), 'phase4 export: round-trip model matches');
}

// 8. Phase 5 data stores, data objects/inputs/outputs, data associations, and groups round-trip cleanly
{
  const phase5Xml = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="${BPMN_MODEL_NS}" id="defs">
  <dataStore id="ds_1" name="SharePoint"/>
  <category id="cat_1"><categoryValue id="cv_1" value="Approval Phase"/></category>
  <process id="p" name="Phase 5 Data &amp; Groups" isExecutable="false">
    <ioSpecification id="io_1">
      <dataInput id="din_1" name="Order Request"/>
      <dataOutput id="dout_1" name="Invoice PDF" isCollection="true"/>
      <inputSet id="is_1"><dataInputRefs>din_1</dataInputRefs></inputSet>
      <outputSet id="os_1"><dataOutputRefs>dout_1</dataOutputRefs></outputSet>
    </ioSpecification>
    <startEvent id="s" name="Start"/>
    <userTask id="t1" name="Review Contract">
      <dataInputAssociation id="da_1"><sourceRef>din_1</sourceRef></dataInputAssociation>
      <dataOutputAssociation id="da_2"><targetRef>dor_1</targetRef></dataOutputAssociation>
    </userTask>
    <serviceTask id="t2" name="Archive &amp; Sync">
      <dataInputAssociation id="da_3"><sourceRef>dor_2</sourceRef></dataInputAssociation>
      <dataOutputAssociation id="da_4"><targetRef>dsr_1</targetRef></dataOutputAssociation>
      <dataOutputAssociation id="da_5"><targetRef>dout_1</targetRef></dataOutputAssociation>
    </serviceTask>
    <endEvent id="e" name="Done"/>
    <dataStoreReference id="dsr_1" name="ERP Database" dataStoreRef="ds_1"/>
    <dataObject id="do_1"/>
    <dataObjectReference id="dor_1" name="Contract" dataObjectRef="do_1"><dataState id="st_1" name="Signed"/></dataObjectReference>
    <dataObject id="do_2" isCollection="true"/>
    <dataObjectReference id="dor_2" name="Line Items" dataObjectRef="do_2"/>
    <group id="grp_1" categoryValueRef="cv_1"/>
    <association id="ga_1" sourceRef="grp_1" targetRef="t1"/>
    <association id="ga_2" sourceRef="grp_1" targetRef="t2"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="t1"/>
    <sequenceFlow id="f2" sourceRef="t1" targetRef="t2"/>
    <sequenceFlow id="f3" sourceRef="t2" targetRef="e"/>
  </process>
</definitions>`;
  const base = readBpmn(phase5Xml).data;
  const laid = layoutCopy(base);
  const xml = writeBpmn(laid);
  for (const snippet of [
    '<dataStore ', '<dataStoreReference ', '<dataObject ', '<dataObjectReference ',
    'isCollection="true"', '<dataState ', '<ioSpecification ', '<dataInput ', '<dataOutput ',
    '<dataInputAssociation ', '<dataOutputAssociation ', '<category ', '<categoryValue ',
    '<group ', '<association ',
  ]) {
    assert.ok(xml.includes(snippet), `phase5 export includes ${snippet}`);
  }
  validateBpmnDi(xml, laid, 'phase5 data and groups');
  const back = readBpmn(xml);
  assert.deepEqual(back.warnings, [], 'phase5 export: round-trip zero warnings');
  assert.deepEqual(back.data.unsupported, [], 'phase5 export: zero unsupported');
  assert.deepEqual(back.data, stripLayout(base), 'phase5 export: round-trip model matches');
}

// 9. Phase 6 nested sub-lanes (childLaneSet) round-trip cleanly with BPMNDI shapes for parent + leaf lanes
{
  const phase6Xml = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="${BPMN_MODEL_NS}" id="defs">
  <collaboration id="collab_1" name="Enterprise Operations">
    <participant id="pool_ops" name="Enterprise Ops" processRef="proc_1"/>
  </collaboration>
  <process id="proc_1" isExecutable="false">
    <laneSet id="ls_1">
      <lane id="lg_ops" name="Operations">
        <childLaneSet id="cls_ops">
          <lane id="l_in" name="Intake"><flowNodeRef>s</flowNodeRef></lane>
          <lane id="lg_ful" name="Fulfillment">
            <childLaneSet id="cls_ful">
              <lane id="l_pick" name="Pick"><flowNodeRef>t1</flowNodeRef></lane>
              <lane id="l_pack" name="Pack"><flowNodeRef>t2</flowNodeRef></lane>
            </childLaneSet>
          </lane>
        </childLaneSet>
      </lane>
      <lane id="l_audit" name="Audit"><flowNodeRef>e</flowNodeRef></lane>
    </laneSet>
    <startEvent id="s" name="Start"/>
    <userTask id="t1" name="Pick Order"/>
    <serviceTask id="t2" name="Pack Box"/>
    <endEvent id="e" name="Done"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="t1"/>
    <sequenceFlow id="f2" sourceRef="t1" targetRef="t2"/>
    <sequenceFlow id="f3" sourceRef="t2" targetRef="e"/>
  </process>
</definitions>`;
  const base = readBpmn(phase6Xml).data;
  const laid = layoutCopy(base);
  const xml = writeBpmn(laid);
  assert.ok(xml.includes('<childLaneSet '), 'phase6 export includes childLaneSet');
  validateBpmnDi(xml, laid, 'phase6 sub-lanes');
  const root = parseXml(xml);
  const plane = kids(kids(root, BPMNDI_NS, 'BPMNDiagram')[0], BPMNDI_NS, 'BPMNPlane')[0];
  const shapes = Object.fromEntries(kids(plane, BPMNDI_NS, 'BPMNShape').map((s) => [s.attrs.get('bpmnElement'), kids(s, DC_NS, 'Bounds')[0]]));
  assert.ok(Number(shapes.lg_ops.attrs.get('width')) > Number(shapes.l_pick.attrs.get('width')),
    'phase6 export: parent lane BPMNShape spans header + child lanes');
  const back = readBpmn(xml);
  assert.deepEqual(back.warnings, [], 'phase6 export: round-trip zero warnings');
  assert.deepEqual(back.infos.filter((i) => !i.includes('positions')), [], 'phase6 export: no flattened info notice');
  assert.deepEqual(back.data, stripLayout(base), 'phase6 export: round-trip preserves exact laneGroups and lanes');
}

// 10. Phase 7 expanded subprocesses, event subprocesses, transactions, and ad-hoc subprocesses round-trip cleanly
{
  const phase7Xml = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="${BPMN_MODEL_NS}" id="defs">
  <process id="proc_1" name="Phase 7 Subprocesses" isExecutable="false">
    <startEvent id="s0" name="Start"/>
    <subProcess id="sub_exp" name="Fulfill Order">
      <startEvent id="ss1" name="Begin"/>
      <userTask id="st1" name="Pick Items"/>
      <endEvent id="se1" name="Packed"/>
      <sequenceFlow id="sf1" sourceRef="ss1" targetRef="st1"/>
      <sequenceFlow id="sf2" sourceRef="st1" targetRef="se1"/>
    </subProcess>
    <subProcess id="sub_col" name="Collapsed Sub"/>
    <transaction id="tx_1" name="Process Payment">
      <startEvent id="ts1" name="Start"/>
      <serviceTask id="tt1" name="Charge Card"/>
      <endEvent id="te1" name="Charged"/>
      <sequenceFlow id="tf1" sourceRef="ts1" targetRef="tt1"/>
      <sequenceFlow id="tf2" sourceRef="tt1" targetRef="te1"/>
    </transaction>
    <boundaryEvent id="bc_1" name="Cancelled" attachedToRef="tx_1">
      <cancelEventDefinition id="bc_1_def"/>
    </boundaryEvent>
    <adHocSubProcess id="ah_1" name="Handle Exceptions">
      <userTask id="at1" name="Call Customer"/>
      <serviceTask id="at2" name="Retry API"/>
    </adHocSubProcess>
    <subProcess id="ev_1" name="Urgent Escalation" triggeredByEvent="true">
      <startEvent id="es1" name="Alert" isInterrupting="false">
        <messageEventDefinition id="es1_def"/>
      </startEvent>
      <userTask id="et1" name="Notify Manager"/>
      <endEvent id="ee1" name="Notified"/>
      <sequenceFlow id="ef1" sourceRef="es1" targetRef="et1"/>
      <sequenceFlow id="ef2" sourceRef="et1" targetRef="ee1"/>
    </subProcess>
    <endEvent id="e0" name="Done"/>
    <endEvent id="e_cancel" name="Aborted"/>
    <sequenceFlow id="f1" sourceRef="s0" targetRef="sub_exp"/>
    <sequenceFlow id="f2" sourceRef="sub_exp" targetRef="sub_col"/>
    <sequenceFlow id="f3" sourceRef="sub_col" targetRef="tx_1"/>
    <sequenceFlow id="f4" sourceRef="tx_1" targetRef="ah_1"/>
    <sequenceFlow id="f5" sourceRef="ah_1" targetRef="e0"/>
    <sequenceFlow id="f_cancel" sourceRef="bc_1" targetRef="e_cancel"/>
  </process>
</definitions>`;
  const base = readBpmn(phase7Xml).data;
  const laid = layoutCopy(base);
  const xml = writeBpmn(laid);
  for (const snippet of [
    '<subProcess id="sub_exp"',
    '<subProcess id="sub_col"',
    'triggeredByEvent="true"',
    'isInterrupting="false"',
    '<transaction id="tx_1"',
    '<adHocSubProcess id="ah_1"',
    'isExpanded="true"',
    'isExpanded="false"',
  ]) {
    assert.ok(xml.includes(snippet), `phase7 export includes ${snippet}`);
  }
  const root = parseXml(xml);
  const plane = kids(kids(root, BPMNDI_NS, 'BPMNDiagram')[0], BPMNDI_NS, 'BPMNPlane')[0];
  const shapeIds = new Set(kids(plane, BPMNDI_NS, 'BPMNShape').map((s) => s.attrs.get('bpmnElement')));
  const edgeIds = new Set(kids(plane, BPMNDI_NS, 'BPMNEdge').map((e) => e.attrs.get('bpmnElement')));
  for (const sid of ['sub_exp', 'ss1', 'st1', 'tx_1', 'tt1', 'ah_1', 'at1', 'at2', 'ev_1', 'es1', 'et1']) {
    assert.ok(shapeIds.has(sid), `phase7 BPMNDI has shape ${sid}`);
  }
  for (const eid of ['sf1', 'tf1', 'ef1', 'f_cancel']) {
    assert.ok(edgeIds.has(eid), `phase7 BPMNDI has edge ${eid}`);
  }
  const back = readBpmn(xml);
  assert.deepEqual(back.warnings, [], 'phase7 export: round-trip zero warnings');
  assert.deepEqual(back.data.unsupported, [], 'phase7 export: zero unsupported');
  assert.deepEqual(back.data, stripLayout(base), 'phase7 export: round-trip preserves expanded subprocesses');
}

// 11. Phase 8 multiple open pools + closed pool + cross-pool message flows round-trip cleanly
{
  const phase8Xml = `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="${BPMN_MODEL_NS}" id="defs">
  <collaboration id="c" name="Supply Chain">
    <participant id="pool_buyer" name="Buyer Organization" processRef="proc_buyer"/>
    <participant id="pool_sup" name="Supplier Organization" processRef="proc_sup"/>
    <participant id="part_carrier" name="Carrier"/>
    <messageFlow id="m_po" name="Purchase Order" sourceRef="b_send" targetRef="s_start"/>
    <messageFlow id="m_ack" name="Order Ack" sourceRef="s_ack" targetRef="b_wait"/>
    <messageFlow id="m_ship" name="Dispatch" sourceRef="s_ship" targetRef="part_carrier"/>
    <messageFlow id="m_track" name="Tracking" sourceRef="part_carrier" targetRef="b_recv"/>
  </collaboration>
  <process id="proc_buyer" isExecutable="false">
    <laneSet id="ls_b">
      <lane id="lb_proc" name="Procurement"><flowNodeRef>b_start</flowNodeRef><flowNodeRef>b_send</flowNodeRef><flowNodeRef>b_wait</flowNodeRef><flowNodeRef>b_recv</flowNodeRef></lane>
      <lane id="lb_ap" name="Accounts Payable"><flowNodeRef>b_pay</flowNodeRef><flowNodeRef>b_end</flowNodeRef></lane>
    </laneSet>
    <startEvent id="b_start" name="Start"/>
    <sendTask id="b_send" name="Send PO"/>
    <intermediateCatchEvent id="b_wait" name="Await Ack"><messageEventDefinition id="bw_def"/></intermediateCatchEvent>
    <receiveTask id="b_recv" name="Receive Parcel"/>
    <userTask id="b_pay" name="Pay Invoice"/>
    <endEvent id="b_end" name="Done"/>
    <sequenceFlow id="bf1" sourceRef="b_start" targetRef="b_send"/>
    <sequenceFlow id="bf2" sourceRef="b_send" targetRef="b_wait"/>
    <sequenceFlow id="bf3" sourceRef="b_wait" targetRef="b_recv"/>
    <sequenceFlow id="bf4" sourceRef="b_recv" targetRef="b_pay"/>
    <sequenceFlow id="bf5" sourceRef="b_pay" targetRef="b_end"/>
  </process>
  <process id="proc_sup" isExecutable="false">
    <laneSet id="ls_s">
      <lane id="ls_desk" name="Order Desk"><flowNodeRef>s_start</flowNodeRef><flowNodeRef>s_ack</flowNodeRef></lane>
      <lane id="ls_wh" name="Warehouse"><flowNodeRef>s_ship</flowNodeRef><flowNodeRef>s_end</flowNodeRef></lane>
    </laneSet>
    <startEvent id="s_start" name="Order In"><messageEventDefinition id="ss_def"/></startEvent>
    <sendTask id="s_ack" name="Send Ack"/>
    <manualTask id="s_ship" name="Ship Parcel"/>
    <endEvent id="s_end" name="Shipped"/>
    <sequenceFlow id="sf1" sourceRef="s_start" targetRef="s_ack"/>
    <sequenceFlow id="sf2" sourceRef="s_ack" targetRef="s_ship"/>
    <sequenceFlow id="sf3" sourceRef="s_ship" targetRef="s_end"/>
  </process>
</definitions>`;
  const base = readBpmn(phase8Xml).data;
  const laid = layoutCopy(base);
  const xml = writeBpmn(laid);
  validateBpmnDi(xml, laid, 'phase8 multi-pool');
  const back = readBpmn(xml);
  assert.deepEqual(back.warnings, [], 'phase8 export: round-trip zero warnings');
  assert.deepEqual(back.data.unsupported, [], 'phase8 export: zero unsupported');
  assert.deepEqual(back.data, stripLayout(base), 'phase8 export: round-trip preserves all open pools, lanes, nodes, edges, and cross-pool messages');
}

console.log('[PASS] bpmn export: all checks passed');
