// BPMN layout engine (assets/types/bpmn/engine.js + route.js): geometry of the drawing on the fixtures and on generated
// processes, in both directions. The geometry rules themselves live in scripts/audit_bpmn.py (check_geometry).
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
const src = ['shell/curve-path.js', 'shell/diamond-ends.js', 'shell/ortho-router.js', 'shell/lane-layout.js', 'types/bpmn/route.js', 'types/bpmn/engine.js']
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

const run = (model, direction) => {
  const data = structuredClone(model);
  data.direction = direction;
  engine.layoutDiagram(data);
  return data;
};

function inBounds(data, name) {
  const { geo } = data;
  const fits = (x, y) => x >= 0 && y >= 0 && x <= geo.w + 0.5 && y <= geo.h + 0.5;
  for (const key of ['lanes', 'participants', 'nodes', 'events', 'labels', 'notes']) {
    for (const [id, r] of Object.entries(geo[key])) assert.ok(fits(r.x, r.y) && fits(r.x + r.w, r.y + r.h), `${name}: ${key} ${id} inside the drawing`);
  }
  for (const key of ['edges', 'messages']) {
    for (const [id, e] of Object.entries(geo[key])) {
      assert.ok(e.points.every(([x, y]) => fits(x, y)) && !/NaN|undefined/.test(e.path), `${name}: ${key} ${id} inside the drawing`);
    }
  }
}

const drawn = [];
const cases = [...Object.entries(models), ['stress 20', stress(20)]];
for (const [name, model] of cases) {
  for (const direction of ['LR', 'TB']) {
    const title = `${name} ${direction}`;
    const data = run(model, direction);
    drawn.push([title, data]);
    inBounds(data, title);
    assert.equal(Object.keys(data.geo.edges).length, model.edges.length, `${title}: every flow drawn`);
    assert.equal(Object.keys(data.geo.messages).length, model.messages.length, `${title}: every message drawn`);
    // an attached arrow starts on its icon's border
    for (const event of model.events) {
      const icon = data.geo.events[event.id];
      for (const edge of model.edges.filter(e => e.from === event.id)) {
        const [x, y] = data.geo.edges[edge.id].points[0];
        const gap = Math.hypot(x - icon.x - icon.w / 2, y - icon.y - icon.h / 2);
        assert.ok(Math.abs(gap - icon.w / 2) < 1, `${title}: arrow ${edge.id} starts at its icon`);
      }
    }
    assert.equal(JSON.stringify(run(model, direction)), JSON.stringify(data), `${title}: deterministic`);
    // redrawing from the saved positions gives the same picture
    const again = structuredClone(data);
    delete again.geo;
    engine.routeDiagram(again);
    assert.deepEqual(again.geo, data.geo, `${title}: routeDiagram keeps the drawing`);
  }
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

// the icon takes the side with the fewest bends: towards a target above, and straight down to targets below
const bends = (data, event) => data.edges.filter(e => e.from === event).map(e => data.geo.edges[e.id].points.length - 2);
const up = run(models['attached-up.bpmn'], 'LR');
assert.deepEqual(Object.values(up.geo.events).map(e => e.side), ['top'], 'icon faces a target above');
const claimTb = run(models['claim.bpmn'], 'TB');
assert.deepEqual(claimTb.events.map(v => bends(claimTb, v.id)), [[0], [0], [0]], 'claim TB: straight attached arrows');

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
  for (const direction of ['LR', 'TB']) {
    const data = run(model, direction), { geo } = data;
    for (const m of data.messages || []) {
      const points = geo.messages[m.id].points;
      for (const edge of data.edges) {
        const line = geo.edges[edge.id].points;
        for (const [end, id] of [[points[0], m.from], [points.at(-1), m.to]]) {
          const port = edge.from === id ? line[0] : edge.to === id ? line.at(-1) : null;
          if (port && Math.hypot(end[0] - port[0], end[1] - port[1]) < 10) faults.push(`${name} ${direction}: ${m.id} ends on ${edge.id} at ${id}`);
        }
        if (segments(points).some(p => segments(line).some(q => beside(p, q, 2)))) faults.push(`${name} ${direction}: ${m.id} runs along ${edge.id}`);
      }
      for (const event of data.events.filter(v => v.id === m.from || v.id === m.to)) {
        const b = geo.nodes[event.host];
        const border = [[[b.x, b.y], [b.x + b.w, b.y]], [[b.x, b.y + b.h], [b.x + b.w, b.y + b.h]], [[b.x, b.y], [b.x, b.y + b.h]], [[b.x + b.w, b.y], [b.x + b.w, b.y + b.h]]];
        if (segments(points).some(p => border.some(q => beside(p, q, 6)))) faults.push(`${name} ${direction}: ${m.id} runs along the border of ${event.host}`);
      }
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
for (const direction of ['LR', 'TB']) {
  const data = run(models.complex, direction), { geo } = data;
  const axis = direction === 'TB' ? 'x' : 'y';
  assert.ok(geo.nodes.pick[axis] < geo.nodes.gift[axis], `complex ${direction}: pick before gift`);
  assert.ok(geo.nodes.gift[axis] < geo.nodes.escalate[axis], `complex ${direction}: gift before escalate`);
  assert.ok(geo.nodes.gift[axis] < geo.nodes.esc_end[axis], `complex ${direction}: gift before esc_end`);
  assert.ok(!orthoCross(geo.edges.f9.points, geo.edges.f23.points), `complex ${direction}: f9 does not cross f23`);
  assert.equal(geo.edges.f9.points.length - 2, 1, `complex ${direction}: f9 has 1 bend`);
}
delete models.complex;

const odd = weird();
for (const direction of ['LR', 'TB']) {
  const data = run(odd.data, direction);
  drawn.push([`weird ids ${direction}`, data]);
  const keys = ['lanes', 'nodes', 'events', 'edges', 'messages'].flatMap(k => Object.keys(data.geo[k]));
  assert.ok(odd.names.every(n => keys.includes(n)), `weird ids ${direction}: all drawn`);
}

const t0 = Date.now();
const big = run(stress(60), 'LR');
const ms = Date.now() - t0;
assert.ok(ms < 5000, `60 steps in under 5 s (took ${ms} ms)`);
drawn.push(['stress 60 LR', big]);

// Geometry: no arrow through a box, no overlap, every step in its lane
const audit = `from audit_bpmn import check_geometry
print(json.dumps([[name, *check_geometry(data)] for name, data in json.load(sys.stdin)]))`;
const bad = py(audit, JSON.stringify(drawn)).filter(([name, errors, labels]) => errors.length || (labels.length && !name.startsWith('stress')));
assert.deepEqual(bad, [], 'clean geometry');
// and the check does catch a bad drawing
const broken = structuredClone(drawn.find(([n]) => n === 'claim.bpmn LR')[1]);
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
