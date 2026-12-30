// BPMN layout engine (assets/types/bpmn/engine.js + route.js): geometry of the drawing on the fixtures and on generated
// processes, in both directions. The geometry rules themselves live in scripts/audit_bpmn.py (check_geometry).
// Usage: node dev/tests/unit/test_bpmn_engine.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const models = Object.fromEntries(files.map(f => [f, py('from bpmn_io import read_bpmn\nprint(json.dumps(read_bpmn(sys.stdin.buffer.read())[0]))',
  readFileSync(join(fixtures, f)))]));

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
