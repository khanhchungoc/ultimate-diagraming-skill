// BPMN layout engine (assets/types/bpmn/engine.js + route.js): geometry of the drawing on the fixtures and on generated
// processes (horizontal left-to-right only). The geometry rules themselves live in scripts/audit_bpmn.py (check_geometry).
// Usage: node dev/tests/unit/test_bpmn_engine.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBpmn } from '../../../scripts/bpmn_io.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const fixtures = join(root, 'dev/fixtures/bpmn');
const python = process.platform === 'win32' ? 'python' : 'python3';
const py = (code, input) => JSON.parse(execFileSync(python, ['-c', `import sys, json\nsys.path.insert(0, ${JSON.stringify(join(root, 'scripts'))})\n${code}`],
  { input, encoding: 'utf8', maxBuffer: 1 << 28 }));

const tokens = py('from tokens import load_tokens, tokens_data\nprint(json.dumps(tokens_data(load_tokens())))');
const src = ['shell/curve-path.js', 'shell/diamond-ends.js', 'shell/ortho-router.js', 'shell/lane-layout.js', 'types/bpmn/artifacts.js', 'types/bpmn/route.js', 'types/bpmn/engine.js']
  .map(f => readFileSync(join(root, 'assets', f), 'utf8')).join('\n');
const engine = new Function('TOKENS', `${src}\nreturn { layoutDiagram, routeDiagram };`)(tokens);

const files = readdirSync(fixtures).filter(f => f.endsWith('.bpmn')).sort();
assert.ok(files.length >= 8, 'fixtures found');
const models = Object.fromEntries(files.map(f => [f, readBpmn(readFileSync(join(fixtures, f))).data]));

// A long process with branches, loops, attached events, messages and a note
function stress(steps) {
  const lanes = [0, 1, 2, 3].map(i => ({ id: `L${i}`, name: `Lane ${i}` }));
  const nodes = [], events = [], edges = [], messages = [];
  const node = (id, type, i) => nodes.push({ id, type, laneId: `L${Math.floor(i / 5) % 4}`, label: `Step ${id}` });
  const edge = (from, to, label = '') => edges.push({ id: `f${edges.length}`, from, to, label });
  node('s', 'start', 0);
  let last = 's';
  for (let i = 0; i < steps; i++) {
    const id = `n${i}`;
    node(id, i % 9 === 4 ? 'exclusive' : 'task', i);
    edge(last, id);
    if (i % 9 === 5) edge(`n${i - 1}`, `n${i - 4}`, 'No');
    if (i % 13 === 2) {
      events.push({ id: `b${i}`, host: id, label: '2 days' });
      node(`x${i}`, 'end', i + 5);
      edge(`b${i}`, `x${i}`);
    }
    if (i % 17 === 3) messages.push({ id: `m${i}`, from: id, to: 'them', label: 'Letter' });
    last = id;
  }
  node('e', 'end', steps);
  edge(last, 'e');
  return { diagramType: 'bpmn', pool: { id: 'us', name: 'Us' }, participants: [{ id: 'them', name: 'Them' }], lanes, nodes, events, edges, messages,
    notes: [{ id: 'note', text: 'Checked every week by the team lead.', targets: ['n3'] }] };
}

// Ids that are names of built-in object members
function weird() {
  const data = structuredClone(models['claim.bpmn']);
  const names = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', 'prototype'];
  const map = new Map([data.lanes[0], data.nodes[0], data.nodes[1], data.events[0], data.edges[0], data.messages[0]]
    .map((o, i) => [o.id, names[i]]));
  const swap = v => (map.has(v) ? map.get(v) : v);
  for (const list of ['lanes', 'nodes', 'events', 'edges', 'messages', 'notes']) {
    for (const o of data[list]) for (const k of ['id', 'laneId', 'host', 'from', 'to']) if (k in o) o[k] = swap(o[k]);
  }
  for (const n of data.notes) n.targets = n.targets.map(swap);
  return { data, names };
}

const run = (model) => {
  const data = structuredClone(model);
  data.direction = 'LR';
  engine.layoutDiagram(data);
  return data;
};

function inBounds(data, name) {
  const { geo } = data;
  const fits = (x, y) => x >= 0 && y >= 0 && x <= geo.w + 0.5 && y <= geo.h + 0.5;
  for (const key of ['lanes', 'participants', 'nodes', 'events', 'dataItems', 'groups', 'labels', 'notes']) {
    for (const [id, r] of Object.entries(geo[key] || {})) assert.ok(fits(r.x, r.y) && fits(r.x + r.w, r.y + r.h), `${name}: ${key} ${id} inside the drawing`);
  }
  for (const key of ['edges', 'messages', 'dataLinks']) {
    for (const [id, e] of Object.entries(geo[key] || {})) {
      assert.ok(e.points.every(([x, y]) => fits(x, y)) && !/NaN|undefined/.test(e.path), `${name}: ${key} ${id} inside the drawing`);
    }
  }
}

const drawn = [];
const cases = [...Object.entries(models), ['stress 20', stress(20)]];
for (const [name, model] of cases) {
  const data = run(model);
  drawn.push([name, data]);
  assert.equal(data.geo.tb, false, `${name}: geo.tb is false`);
  inBounds(data, name);
  assert.equal(Object.keys(data.geo.edges).length, model.edges.length, `${name}: every flow drawn`);
  assert.equal(Object.keys(data.geo.messages).length, model.messages.length, `${name}: every message drawn`);
  // an attached arrow starts on its icon's border
  for (const event of model.events) {
    const icon = data.geo.events[event.id];
    for (const edge of model.edges.filter(e => e.from === event.id)) {
      const [x, y] = data.geo.edges[edge.id].points[0];
      const gap = Math.hypot(x - icon.x - icon.w / 2, y - icon.y - icon.h / 2);
      assert.ok(Math.abs(gap - icon.w / 2) < 1, `${name}: arrow ${edge.id} starts at its icon`);
    }
  }
  assert.equal(JSON.stringify(run(model)), JSON.stringify(data), `${name}: deterministic`);
  // redrawing from the saved positions gives the same picture
  const again = structuredClone(data);
  delete again.geo;
  engine.routeDiagram(again);
  assert.deepEqual(again.geo, data.geo, `${name}: routeDiagram keeps the drawing`);
}

// an event icon never sits on an arrow of the flow (its ports included)
for (const [title, data] of drawn) {
  const main = data.edges.filter(e => !data.events.some(v => v.id === e.from));
  for (const [id, icon] of Object.entries(data.geo.events)) {
    for (const edge of main) {
      const pts = data.geo.edges[edge.id].points;
      const covered = pts.slice(1).some(([x, y], i) => Math.min(x, pts[i][0]) < icon.x + icon.w - 1 && Math.max(x, pts[i][0]) > icon.x + 1
        && Math.min(y, pts[i][1]) < icon.y + icon.h - 1 && Math.max(y, pts[i][1]) > icon.y + 1);
      assert.ok(!covered, `${title}: icon ${id} is clear of arrow ${edge.id}`);
    }
  }
}

// the icon takes the side with the fewest bends: towards a target above
const up = run(models['attached-up.bpmn']);
assert.deepEqual(Object.values(up.geo.events).map(e => e.side), ['top'], 'icon faces a target above');
// legacy direction: 'TB' in data is ignored (horizontal LR only)
const forcedTb = structuredClone(models['claim.bpmn']);
forcedTb.direction = 'TB';
engine.layoutDiagram(forcedTb);
assert.equal(forcedTb.geo.tb, false, 'legacy direction TB lays out LR');
assert.deepEqual(forcedTb.geo, run(models['claim.bpmn']).geo, 'legacy direction TB matches LR geo');

// message ends and legs: clear of the flow's arrows, and of the border of an attached icon's host
models.complex = readBpmn(readFileSync(join(root, 'dev/examples/example-bpmn-complex.bpmn'))).data;
const segments = pts => pts.slice(1).map((b, i) => [pts[i], b]);
// length two right-angle segments run side by side within `gap`
const beside = ([a, b], [c, d], gap) => [0, 1].some(run => {
  const fix = 1 - run;
  return Math.abs(a[fix] - b[fix]) < 1 && Math.abs(c[fix] - d[fix]) < 1 && Math.abs(a[fix] - c[fix]) < gap
    && Math.min(Math.max(a[run], b[run]), Math.max(c[run], d[run])) - Math.max(Math.min(a[run], b[run]), Math.min(c[run], d[run])) > 1;
});
const faults = [];
for (const [name, model] of Object.entries(models)) {
  const data = run(model), { geo } = data;
  for (const m of data.messages || []) {
    const points = geo.messages[m.id].points;
    for (const edge of data.edges) {
      const line = geo.edges[edge.id].points;
      for (const [end, id] of [[points[0], m.from], [points.at(-1), m.to]]) {
        const port = edge.from === id ? line[0] : edge.to === id ? line.at(-1) : null;
        if (port && Math.hypot(end[0] - port[0], end[1] - port[1]) < 10) faults.push(`${name}: ${m.id} ends on ${edge.id} at ${id}`);
      }
      if (segments(points).some(p => segments(line).some(q => beside(p, q, 2)))) faults.push(`${name}: ${m.id} runs along ${edge.id}`);
    }
    for (const event of data.events.filter(v => v.id === m.from || v.id === m.to)) {
      const b = geo.nodes[event.host];
      const border = [[[b.x, b.y], [b.x + b.w, b.y]], [[b.x, b.y + b.h], [b.x + b.w, b.y + b.h]], [[b.x, b.y], [b.x, b.y + b.h]], [[b.x + b.w, b.y], [b.x + b.w, b.y + b.h]]];
      if (segments(points).some(p => border.some(q => beside(p, q, 6)))) faults.push(`${name}: ${m.id} runs along the border of ${event.host}`);
    }
  }
}
assert.deepEqual(faults, [], 'message arrows are clear');

// nested same-lane branch ordering in example-bpmn-complex: gift sits between pick and escalate/esc_end, so f9 and f23 do not cross
const orthoCross = (pa, pb) => segments(pa).some(([a, b]) => segments(pb).some(([c, d]) => {
  const va = Math.abs(a[0] - b[0]) < 1, vb = Math.abs(c[0] - d[0]) < 1;
  if (va === vb) return false;
  const [[vx], [vy1, vy2]] = va ? [[a[0]], [a[1], b[1]].sort((u, v) => u - v)] : [[c[0]], [c[1], d[1]].sort((u, v) => u - v)];
  const [[hy], [hx1, hx2]] = va ? [[c[1]], [c[0], d[0]].sort((u, v) => u - v)] : [[a[1]], [a[0], b[0]].sort((u, v) => u - v)];
  return hx1 + 1 < vx && vx < hx2 - 1 && vy1 + 1 < hy && hy < vy2 - 1;
}));
{
  const data = run(models.complex), { geo } = data;
  assert.ok(geo.nodes.pick.y < geo.nodes.gift.y, 'complex: pick before gift');
  assert.ok(geo.nodes.gift.y < geo.nodes.escalate.y, 'complex: gift before escalate');
  assert.ok(geo.nodes.gift.y < geo.nodes.esc_end.y, 'complex: gift before esc_end');
  assert.ok(!orthoCross(geo.edges.f9.points, geo.edges.f23.points), 'complex: f9 does not cross f23');
  assert.equal(geo.edges.f9.points.length - 2, 1, 'complex: f9 has 1 bend');
}
delete models.complex;

const odd = weird();
{
  const data = run(odd.data);
  drawn.push(['weird ids', data]);
  const keys = ['lanes', 'nodes', 'events', 'edges', 'messages'].flatMap(k => Object.keys(data.geo[k]));
  assert.ok(odd.names.every(n => keys.includes(n)), 'weird ids: all drawn');
}

const t0 = Date.now();
const big = run(stress(60));
const ms = Date.now() - t0;
assert.ok(ms < 5000, `60 steps in under 5 s (took ${ms} ms)`);
drawn.push(['stress 60', big]);

{
  const p4Model = readBpmn(`<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <process id="p">
    <startEvent id="s"/>
    <subProcess id="sub" name="Sub Batch" isForCompensation="true"><multiInstanceLoopCharacteristics/></subProcess>
    <boundaryEvent id="b_err" attachedToRef="sub"><errorEventDefinition id="d1"/></boundaryEvent>
    <complexGateway id="gw_cx" name="Complex"/>
    <eventBasedGateway id="gw_peb" name="Parallel Event" eventGatewayType="Parallel" instantiate="true"/>
    <intermediateCatchEvent id="c1"><messageEventDefinition id="d2"/></intermediateCatchEvent>
    <intermediateCatchEvent id="c2"><timerEventDefinition id="d3"/></intermediateCatchEvent>
    <endEvent id="e"/>
    <endEvent id="e_err"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="sub"/>
    <sequenceFlow id="f2" sourceRef="sub" targetRef="gw_cx"/>
    <sequenceFlow id="f3" sourceRef="gw_cx" targetRef="gw_peb"/>
    <sequenceFlow id="f4" sourceRef="gw_peb" targetRef="c1"/>
    <sequenceFlow id="f5" sourceRef="gw_peb" targetRef="c2"/>
    <sequenceFlow id="f6" sourceRef="c1" targetRef="e"/>
    <sequenceFlow id="f7" sourceRef="c2" targetRef="e"/>
    <sequenceFlow id="f8" sourceRef="b_err" targetRef="e_err"/>
  </process>
</definitions>`).data;
  const p4 = run(p4Model);
  inBounds(p4, 'phase4');
  const host = p4.geo.nodes.sub, ev = p4.geo.events.b_err;
  const keepBand = { x: host.x + (host.w - 56) / 2, y: host.y + host.h - 20, w: 56, h: 16 };
  const overlapsKeep = ev.x < keepBand.x + keepBand.w && ev.x + ev.w > keepBand.x && ev.y < keepBand.y + keepBand.h && ev.y + ev.h > keepBand.y;
  assert.ok(!overlapsKeep, 'phase4: boundary event avoids bottom-center 3-marker band');
  drawn.push(['phase4', p4]);
}

{
  const p5Model = readBpmn(`<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <dataStore id="ds_sp" name="SharePoint"/>
  <category id="cat_1"><categoryValue id="cv_1" value="Approval Phase"/></category>
  <process id="p">
    <ioSpecification id="io_1">
      <dataInput id="din_1" name="Order Request"/>
      <dataOutput id="dout_1" name="Invoice PDF"/>
      <inputSet id="is_1"><dataInputRefs>din_1</dataInputRefs></inputSet>
      <outputSet id="os_1"><dataOutputRefs>dout_1</dataOutputRefs></outputSet>
    </ioSpecification>
    <startEvent id="s"/>
    <userTask id="t1" name="Review Contract">
      <dataInputAssociation id="da_1"><sourceRef>din_1</sourceRef></dataInputAssociation>
      <dataOutputAssociation id="da_2"><targetRef>dor_1</targetRef></dataOutputAssociation>
    </userTask>
    <serviceTask id="t2" name="Post Invoice">
      <dataInputAssociation id="da_3"><sourceRef>dor_2</sourceRef></dataInputAssociation>
      <dataOutputAssociation id="da_4"><targetRef>dsr_1</targetRef></dataOutputAssociation>
      <dataOutputAssociation id="da_5"><targetRef>dout_1</targetRef></dataOutputAssociation>
    </serviceTask>
    <endEvent id="e"/>
    <dataStoreReference id="dsr_1" name="ERP Database" dataStoreRef="ds_sp"/>
    <dataObject id="do_1"/>
    <dataObjectReference id="dor_1" name="Contract" dataObjectRef="do_1"><dataState name="Signed"/></dataObjectReference>
    <dataObject id="do_2" isCollection="true"/>
    <dataObjectReference id="dor_2" name="Line Items" dataObjectRef="do_2"/>
    <group id="grp_1" categoryValueRef="cv_1"/>
    <group id="grp_empty" name="Empty"/>
    <association id="ga_1" sourceRef="grp_1" targetRef="t1"/>
    <association id="ga_2" sourceRef="grp_1" targetRef="t2"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="t1"/>
    <sequenceFlow id="f2" sourceRef="t1" targetRef="t2"/>
    <sequenceFlow id="f3" sourceRef="t2" targetRef="e"/>
  </process>
</definitions>`).data;
  const p5 = run(p5Model);
  inBounds(p5, 'phase5');
  assert.equal(Object.keys(p5.geo.dataItems).length, 5, 'phase5: all 5 data items placed');
  assert.equal(Object.keys(p5.geo.dataLinks).length, 5, 'phase5: all 5 data links routed');
  assert.ok(p5.geo.groups.grp_1 && !p5.geo.groups.grp_empty, 'phase5: group with targets placed, empty group skipped');
  assert.ok(p5.geo.groups.grp_1.x < p5.geo.nodes.t1.x && p5.geo.groups.grp_1.x + p5.geo.groups.grp_1.w > p5.geo.nodes.t2.x + p5.geo.nodes.t2.w,
    'phase5: group wraps t1 and t2');
  assert.equal(p5.geo.dataItems.dsr_1.w, 50, 'phase5: dataStore width 50');
  assert.equal(p5.geo.dataItems.dor_1.w, 36, 'phase5: dataObject width 36');
  assert.equal(p5.geo.labels.dor_1.text, 'Contract [Signed]', 'phase5: dataObject state label');
  drawn.push(['phase5', p5]);
}

{
  const p6Model = readBpmn(`<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <collaboration id="c"><participant id="pool_1" name="Enterprise Ops" processRef="p"/></collaboration>
  <process id="p">
    <laneSet id="ls">
      <lane id="lg_ops" name="Operations">
        <childLaneSet id="cls1">
          <lane id="l_in" name="Intake"><flowNodeRef>s</flowNodeRef></lane>
          <lane id="lg_ful" name="Fulfillment">
            <childLaneSet id="cls2">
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
</definitions>`).data;
  const p6 = run(p6Model);
  inBounds(p6, 'phase6');
  const g = p6.geo;
  assert.equal(g.pool.header.w, 36, 'phase6: pool header width 36');
  assert.equal(g.laneGroups.lg_ops.x, g.pool.x + 36, 'phase6: depth 0 group header right of pool header');
  assert.equal(g.laneGroups.lg_ful.x, g.pool.x + 72, 'phase6: depth 1 group header right of depth 0');
  assert.equal(g.laneGroups.lg_ops.h, g.lanes.l_in.h + g.lanes.l_pick.h + g.lanes.l_pack.h, 'phase6: outer group spans all 3 descendants');
  assert.equal(g.laneGroups.lg_ful.h, g.lanes.l_pick.h + g.lanes.l_pack.h, 'phase6: inner group spans 2 descendants');
  assert.equal(g.lanes.l_pick.x, g.pool.x + 108, 'phase6: depth 2 leaf starts right of pool + 2 headers');
  assert.equal(g.lanes.l_in.x, g.pool.x + 72, 'phase6: depth 1 leaf extends left to pool + 1 header');
  assert.equal(g.lanes.l_audit.x, g.pool.x + 36, 'phase6: depth 0 sibling extends left to pool header');
  assert.equal(g.lanes.l_audit.x + g.lanes.l_audit.w, g.lanes.l_pick.x + g.lanes.l_pick.w, 'phase6: all leaf lanes align on right edge');
  assert.ok(g.nodes.s.x >= g.pool.x + 108, 'phase6: steps shifted right of deepest nested header');
  drawn.push(['phase6', p6]);
}

// Phase 7: expanded subprocess, transaction, ad-hoc subprocess, event subprocess layout & inner geometry
{
  const p7Model = readBpmn(`<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs">
  <process id="p7" name="Order Processing">
    <startEvent id="s0" name="Start"/>
    <subProcess id="sub_exp" name="Fulfill Order">
      <startEvent id="ss1" name="Begin"/>
      <userTask id="st1" name="Pick Items"/>
      <exclusiveGateway id="sg1" name="In Stock?"/>
      <serviceTask id="st2" name="Ship Box"/>
      <endEvent id="se1" name="Shipped"/>
      <sequenceFlow id="sf1" sourceRef="ss1" targetRef="st1"/>
      <sequenceFlow id="sf2" sourceRef="st1" targetRef="sg1"/>
      <sequenceFlow id="sf3" name="Yes" sourceRef="sg1" targetRef="st2"/>
      <sequenceFlow id="sf4" sourceRef="st2" targetRef="se1"/>
    </subProcess>
    <transaction id="tx_1" name="Process Payment">
      <startEvent id="ts1" name="Pay"/>
      <serviceTask id="tt1" name="Charge Card"/>
      <endEvent id="te1" name="Paid"/>
      <sequenceFlow id="tf1" sourceRef="ts1" targetRef="tt1"/>
      <sequenceFlow id="tf2" sourceRef="tt1" targetRef="te1"/>
    </transaction>
    <boundaryEvent id="bc_1" name="Cancelled" attachedToRef="tx_1">
      <cancelEventDefinition/>
    </boundaryEvent>
    <adHocSubProcess id="ah_1" name="Handle Exceptions">
      <userTask id="at1" name="Call Customer"/>
      <serviceTask id="at2" name="Retry Payment"/>
    </adHocSubProcess>
    <subProcess id="ev_1" name="Urgent Escalation" triggeredByEvent="true">
      <startEvent id="es1" name="Alert" isInterrupting="false"><messageEventDefinition/></startEvent>
      <userTask id="et1" name="Notify Lead"/>
      <endEvent id="ee1" name="Done"/>
      <sequenceFlow id="ef1" sourceRef="es1" targetRef="et1"/>
      <sequenceFlow id="ef2" sourceRef="et1" targetRef="ee1"/>
    </subProcess>
    <endEvent id="e0" name="Done"/>
    <endEvent id="e_cancel" name="Aborted"/>
    <sequenceFlow id="f1" sourceRef="s0" targetRef="sub_exp"/>
    <sequenceFlow id="f2" sourceRef="sub_exp" targetRef="tx_1"/>
    <sequenceFlow id="f3" sourceRef="tx_1" targetRef="ah_1"/>
    <sequenceFlow id="f4" sourceRef="ah_1" targetRef="e0"/>
    <sequenceFlow id="fc" sourceRef="bc_1" targetRef="e_cancel"/>
  </process>
</definitions>`).data;
  const p7 = run(p7Model);
  inBounds(p7, 'phase7');
  const g = p7.geo;
  for (const id of ['sub_exp', 'tx_1', 'ah_1', 'ev_1']) {
    const box = g.nodes[id];
    const inner = g.inners?.[id];
    assert.ok(box && box.w >= 220 && box.h >= 140, `phase7: ${id} expanded size >= 220x140`);
    assert.ok(inner && Object.keys(inner.nodes).length >= 2, `phase7: ${id} inner geometry populated`);
    for (const [nid, nbox] of Object.entries(inner.nodes)) {
      assert.ok(nbox.x >= box.x + 23 && nbox.x + nbox.w <= box.x + box.w - 23, `phase7: ${id}.${nid} horizontal padding >= 24`);
      assert.ok(nbox.y >= box.y + 35 && nbox.y + nbox.h <= box.y + box.h - 31, `phase7: ${id}.${nid} vertical padding >= 36 top / 32 bottom`);
    }
  }
  assert.equal(g.inners.ah_1.nodes.at1.y, g.inners.ah_1.nodes.at2.y, 'phase7: adHoc tasks aligned horizontally');
  assert.ok(g.inners.ah_1.nodes.at2.x >= g.inners.ah_1.nodes.at1.x + g.inners.ah_1.nodes.at1.w + 24, 'phase7: adHoc tasks spaced cleanly');
  drawn.push(['phase7', p7]);
}

// Phase 8: multiple open pools stacked vertically at BAR_GAP, matched width, cross-pool messages
{
  const p8Model = readBpmn(`<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs">
  <collaboration id="c" name="Multi-Pool Order">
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
    <intermediateCatchEvent id="b_wait" name="Await Ack"><messageEventDefinition/></intermediateCatchEvent>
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
    <startEvent id="s_start" name="Order In"><messageEventDefinition/></startEvent>
    <sendTask id="s_ack" name="Send Ack"/>
    <manualTask id="s_ship" name="Ship Parcel"/>
    <endEvent id="s_end" name="Shipped"/>
    <sequenceFlow id="sf1" sourceRef="s_start" targetRef="s_ack"/>
    <sequenceFlow id="sf2" sourceRef="s_ack" targetRef="s_ship"/>
    <sequenceFlow id="sf3" sourceRef="s_ship" targetRef="s_end"/>
  </process>
</definitions>`).data;
  const p8 = run(p8Model);
  inBounds(p8, 'phase8');
  const g = p8.geo;
  assert.equal(g.pools.length, 2, 'phase8: 2 open pools in geo.pools');
  assert.equal(g.pools[0].box.w, g.pools[1].box.w, 'phase8: open pools share maxPoolW');
  assert.equal(g.pools[0].box.w, g.participants.part_carrier.w, 'phase8: closed bar matches maxPoolW');
  assert.equal(g.pools[1].box.y - (g.pools[0].box.y + g.pools[0].box.h), 72, 'phase8: open pools stacked with BAR_GAP 72');
  assert.equal(Object.keys(g.messages).length, 4, 'phase8: all 4 cross-pool messages routed');
  const again = structuredClone(p8);
  delete again.geo;
  engine.routeDiagram(again);
  assert.deepEqual(again.geo, g, 'phase8: routeDiagram keeps multi-pool drawing');
  drawn.push(['phase8', p8]);
}

// Geometry: no arrow through a box, no overlap, every step in its lane
const audit = `from audit_bpmn import check_geometry
print(json.dumps([[name, *check_geometry(data)] for name, data in json.load(sys.stdin)]))`;
const bad = py(audit, JSON.stringify(drawn)).filter(([name, errors, labels]) => errors.length || (labels.length && !name.startsWith('stress')));
assert.deepEqual(bad, [], 'clean geometry');
// and the check does catch a bad drawing
const broken = structuredClone(drawn.find(([n]) => n === 'claim.bpmn')[1]);
broken.geo.nodes.register = { ...broken.geo.nodes.complete };
assert.ok(py(audit, JSON.stringify([['broken', broken]]))[0][1].length > 0, 'overlap is reported');

// CLI: .bpmn -> page; the page verifies and saves no drawing
const out = mkdtempSync(join(tmpdir(), 'bpmn-'));
try {
  const cli = (...args) => execFileSync(python, [join(root, 'scripts/layout_engine.py'), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const page = join(out, 'claim.html');
  assert.match(cli('--layout', join(fixtures, 'claim.bpmn'), '-o', page, '--no-save-helper'), /\[DONE\]/);
  const block = JSON.parse(readFileSync(page, 'utf8').match(/<script id="diagram-data" type="application\/json">\s*([\s\S]*?)\s*<\/script>/)[1]);
  assert.ok(!block.geo && block.layout.register && block.layout.handler.height, 'positions in layout, no geo');
  assert.match(cli('--verify', page), /\[PASS\]/);
  assert.match(cli('--verify', join(fixtures, 'claim.bpmn')), /\[PASS\]/);
  assert.equal(JSON.parse(cli('--extract', page)).diagramType, 'bpmn');
} finally {
  rmSync(out, { recursive: true, force: true });
}
console.log(`[PASS] bpmn engine: ${drawn.length} drawings clean, 60 steps in ${ms} ms`);
