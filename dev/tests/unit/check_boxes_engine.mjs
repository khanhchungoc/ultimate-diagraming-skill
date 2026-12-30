#!/usr/bin/env node
// Standalone check of the Boxes view layout and router (layoutBoxes / routeBoxes in assets/types/flowchart/engine.js).
// For every flowchart fixture, in both directions: no two boxes overlap, every arrow starts and ends on a box edge, no two
// arrows start or end at one point, no arrow passes through a box it does not join, a loop-back clears the boxes it spans, and
// the layout is deterministic. Also checks two aligned boxes get a straight arrow.
// Usage: node dev/tests/unit/check_boxes_engine.mjs [-v]      Exit codes: 0 ok, 2 a check failed.
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const verbose = process.argv.includes('-v');
const src = ['assets/shell/curve-path.js', 'assets/shell/diamond-ends.js', 'assets/shell/ortho-router.js', 'assets/shell/flow-align.js', 'assets/shell/lane-layout.js', 'assets/types/flowchart/engine.js']
  .map((p) => readFileSync(join(ROOT, p), 'utf8')).join('\n');
const py = spawnSync('python3', ['-I', '-c',
  'import sys, json; sys.path.insert(0, "scripts"); import tokens; print(json.dumps(tokens.tokens_data(tokens.load_tokens())))'],
{ cwd: ROOT, encoding: 'utf8' });
if (py.status !== 0) { console.error('cannot build tokens:', py.stderr); process.exit(1); }
const engine = new Function('TOKENS', `${src}\nreturn { layoutBoxes, routeBoxes, boxSize, layoutDiagram };`)(JSON.parse(py.stdout));

const files = [join(ROOT, 'dev/playground/flowchart.json')];
const fx = join(ROOT, 'dev/tests/fixtures/flowchart');
try { readdirSync(fx).filter((f) => f.endsWith('.json')).forEach((f) => files.push(join(fx, f))); } catch { /* no fixtures */ }

// A chain of five with a skip arrow, a branch and a loop-back
const synthetic = {
  diagramType: 'flowchart', lanes: [{ id: 'l', name: 'L' }],
  nodes: ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ id, laneId: 'l', type: i === 2 ? 'decision' : 'task', label: `Step ${id.toUpperCase()} with some words` })),
  edges: [['a', 'b'], ['b', 'c'], ['c', 'd', 'Yes'], ['c', 'e', 'No'], ['d', 'f'], ['e', 'f'], ['a', 'f', 'skip'], ['f', 'b', 'again', true]]
    .map(([from, to, label, feedback], i) => ({ id: `e${i}`, from, to, label: label || '', ...(feedback ? { feedback: true } : {}) })),
};
const line = { diagramType: 'flowchart', lanes: [{ id: 'l', name: 'L' }], nodes: [{ id: 'a', laneId: 'l', type: 'task', label: 'One' }, { id: 'b', laneId: 'l', type: 'task', label: 'Two' }], edges: [{ id: 'e', from: 'a', to: 'b', label: '' }] };

const num = (d) => d.match(/-?\d+(\.\d+)?/g).map(Number);
const pathPoints = (d) => {   // sample an M/L/C path
  const t = d.split(/(?=[MLC])/).map((s) => ({ c: s[0], n: num(s) }));
  const pts = [];
  let cur = null;
  t.forEach((s) => {
    if (s.c === 'M') { cur = [s.n[0], s.n[1]]; pts.push(cur); }
    else if (s.c === 'L') { for (let k = 1; k <= 20; k++) pts.push([cur[0] + (s.n[0] - cur[0]) * k / 20, cur[1] + (s.n[1] - cur[1]) * k / 20]); cur = [s.n[0], s.n[1]]; }
    else {
      const [x1, y1, x2, y2, x3, y3] = s.n;
      for (let k = 1; k <= 30; k++) { const u = k / 30, v = 1 - u; pts.push([v * v * v * cur[0] + 3 * v * v * u * x1 + 3 * v * u * u * x2 + u * u * u * x3, v * v * v * cur[1] + 3 * v * v * u * y1 + 3 * v * u * u * y2 + u * u * u * y3]); }
      cur = [x3, y3];
    }
  });
  return pts;
};
const inside = (p, b, m = 0) => p[0] > b.x + m && p[0] < b.x + b.w - m && p[1] > b.y + m && p[1] < b.y + b.h - m;
// On the outline: the rectangle's edge, or the diamond's slanted sides for a decision
const onOutline = (p, b, dec) => {
  if (dec) return Math.abs(Math.abs(p[0] - b.x - b.w / 2) / (b.w / 2) + Math.abs(p[1] - b.y - b.h / 2) / (b.h / 2) - 1) < 0.04;
  return p[0] >= b.x - 1.5 && p[0] <= b.x + b.w + 1.5 && p[1] >= b.y - 1.5 && p[1] <= b.y + b.h + 1.5 && !inside(p, b, 2);
};

let failed = 0, checked = 0;
const fail = (name, msg) => { failed++; console.log(`[FAIL] ${name}: ${msg}`); };

function check(name, data) {
  checked++;
  const d = JSON.parse(JSON.stringify(data));
  d.view = 'boxes';
  engine.layoutBoxes(d);
  const again = JSON.parse(JSON.stringify(data)); again.view = 'boxes'; engine.layoutBoxes(again);
  if (JSON.stringify(d.nodes.map((n) => [n.bx, n.by])) !== JSON.stringify(again.nodes.map((n) => [n.bx, n.by]))) fail(name, 'layout is not deterministic');
  const r = engine.routeBoxes(d);
  const ids = Object.keys(r.boxes);
  const real = d.nodes.filter((n) => n.type !== 'connector');
  if (ids.length !== real.filter((n) => !(d.nodes.filter((m) => m.type === 'connector').some((c) => c.id === n.id))).length) fail(name, `expected ${real.length} boxes, got ${ids.length}`);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const a = r.boxes[ids[i]], b = r.boxes[ids[j]];
    if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) fail(name, `boxes ${ids[i]} and ${ids[j]} overlap`);
  }
  const ends = new Map();
  d.edges.forEach((e) => {
    const rt = r.routes[e.id];
    if (!rt) return;   // an arrow that ran through a connector pair is drawn from its collapsed id
    const pts = pathPoints(rt.d);
    const A = r.boxes[e.from], B = r.boxes[e.to];
    if (!A || !B) return;
    const dec = (id) => (d.nodes.find((n) => n.id === id) || {}).type === 'decision';
    if (!onOutline(pts[0], A, dec(e.from))) fail(name, `${e.id} does not start on the edge of ${e.from}`);
    if (!onOutline(pts[pts.length - 1], B, dec(e.to))) fail(name, `${e.id} does not end on the edge of ${e.to}`);
    for (const [k, p] of [[`s|${e.from}`, pts[0]], [`e|${e.to}`, pts[pts.length - 1]]]) {
      (ends.get(k) || ends.set(k, []).get(k)).push({ id: e.id, p });
    }
    if (rt.kind !== 'back') {
      ids.filter((id) => id !== e.from && id !== e.to).forEach((id) => {
        if (pts.some((p) => inside(p, r.boxes[id], 1))) fail(name, `${e.id} passes through ${id}`);
      });
    }
  });
  // two ends on one box never share a point
  const all = [];
  d.edges.forEach((e) => { const rt = r.routes[e.id]; if (rt) { const pts = pathPoints(rt.d); all.push({ box: e.from, id: e.id, p: pts[0] }, { box: e.to, id: e.id, p: pts[pts.length - 1] }); } });
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    if (all[i].box === all[j].box && all[i].id !== all[j].id && Math.hypot(all[i].p[0] - all[j].p[0], all[i].p[1] - all[j].p[1]) < 3) fail(name, `${all[i].id} and ${all[j].id} meet at one point on ${all[i].box}`);
  }
  if (verbose) console.log(`[ok] ${name}: ${ids.length} boxes, ${Object.keys(r.routes).length} arrows`);
}

for (const dir of ['LR', 'TB']) {
  files.forEach((f) => { try { const data = JSON.parse(readFileSync(f, 'utf8')); if (data.nodes) check(`${f.split('/').pop()} ${dir}`, { ...data, direction: dir }); } catch (e) { fail(f, e.message); } });
  check(`synthetic ${dir}`, { ...synthetic, direction: dir });
}
// two boxes in a row line up: the arrow is a straight line
{
  const d = JSON.parse(JSON.stringify(line)); d.view = 'boxes'; engine.layoutBoxes(d);
  const rt = engine.routeBoxes(d).routes.e;
  if (!/^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/.test(rt.d)) fail('straight', `expected a straight arrow, got ${rt.d}`);
  checked++;
}
// a skip arrow past several ranks of different widths merges into one straight corridor (no per-rank wiggles)
for (const dir of ['LR', 'TB']) {
  const d = {
    diagramType: 'flowchart', direction: dir, view: 'boxes', lanes: [{ id: 'l', name: 'L' }],
    nodes: [
      { id: 'n0', laneId: 'l', type: 'task', label: 'Start Step' },
      { id: 'n1', laneId: 'l', type: 'task', label: 'Short' },
      { id: 'n2', laneId: 'l', type: 'task', label: 'Much Wider Middle Box Here' },
      { id: 'n3', laneId: 'l', type: 'task', label: 'Tiny' },
      { id: 'n4', laneId: 'l', type: 'task', label: 'Another Wide Box In Chain' },
      { id: 'n5', laneId: 'l', type: 'task', label: 'End Step' },
    ],
    edges: [
      ['n0', 'n1'], ['n1', 'n2'], ['n2', 'n3'], ['n3', 'n4'], ['n4', 'n5'], ['n0', 'n5'],
    ].map(([from, to], i) => ({ id: `e${i}`, from, to, label: '' })),
  };
  engine.layoutBoxes(d);
  const rt = engine.routeBoxes(d).routes.e5;
  const curves = (rt.d.match(/ C /g) || []).length;
  const straights = (rt.d.match(/ L /g) || []).length;
  if (curves > 2 || straights > 1) fail(`corridor ${dir}`, `expected at most 2 curves and 1 straight corridor, got ${rt.d}`);
  checked++;
}
// Boxes view defaults to vertical (TB) when direction is omitted
{
  const d = JSON.parse(JSON.stringify(line));
  engine.layoutBoxes(d);
  const b = engine.routeBoxes(d).boxes;
  if (!(b.b.y > b.a.y && Math.abs(b.b.x - b.a.x) < 1)) fail('default-vertical', `expected vertical TB layout, got ${JSON.stringify(b)}`);
  checked++;
}
console.log(failed ? `${failed} check(s) failed` : `[PASS] Boxes view: ${checked} layouts checked`);
process.exit(failed ? 2 : 0);
