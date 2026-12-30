#!/usr/bin/env node
// The final pass over a swimlane flowchart (assets/shell/flow-align.js) and the router's passes for arrows on a
// decision (assets/shell/diamond-ends.js).
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const src = ['assets/shell/curve-path.js', 'assets/shell/diamond-ends.js', 'assets/shell/ortho-router.js', 'assets/shell/flow-align.js', 'assets/shell/lane-layout.js', 'assets/types/flowchart/engine.js']
  .map((p) => readFileSync(join(ROOT, p), 'utf8')).join('\n');
const py = spawnSync('python3', ['-I', '-c',
  'import sys, json; sys.path.insert(0, "scripts"); import tokens; print(json.dumps(tokens.tokens_data(tokens.load_tokens())))'],
{ cwd: ROOT, encoding: 'utf8' });
if (py.status !== 0) { console.error('cannot build tokens:', py.stderr); process.exit(1); }
const api = new Function('TOKENS', `${src}\nreturn { layoutDiagram, finishDiagram, alignLateSteps, alignContext, measureArrows, routeEdgesOrthogonal };`)(JSON.parse(py.stdout));

let failed = 0;
function check(cond, msg) {
  if (!cond) { console.error('[FAIL]', msg); failed += 1; }
}

// --- Hand-placed charts: three lanes, x along the flow ---
const lanes = () => [0, 1, 2].map((i) => ({ id: `l${i}`, name: `L${i}`, height: 226 }));
const step = (id, lane, x, extra = {}) => ({ id, laneId: `l${lane}`, type: 'task', label: id, x, y: 65, ...extra });
const arrow = (from, to, label = '') => ({ id: `${from}>${to}`, from, to, label });
const chart = (nodes, edges) => ({ direction: 'LR', lanes: lanes(), nodes, edges });
const xs = (data) => Object.fromEntries(data.nodes.map((n) => [n.id, n.x]));
const run = (more = [], moreArrows = []) => chart(
  [step('a', 1, 56), step('n1', 1, 256), step('n2', 1, 456), step('t1', 0, 456), step('t2', 2, 656), ...more],
  [arrow('a', 'n1'), arrow('n1', 'n2'), arrow('n1', 't1'), ...moreArrows]);
const bends = (data) => api.measureArrows(api.alignContext(structuredClone(data))).bends;

{ // an empty stretch closes to one column
  const data = chart([step('a', 1, 56), step('b', 1, 656)], [arrow('a', 'b')]);
  api.alignLateSteps(data);
  check(xs(data).b - xs(data).a === 200, `gap should close to one column, got ${xs(data).b - xs(data).a}`);
}

{ // a run of steps ends up in the columns of the steps it points to, and bends drop
  const data = run([], [arrow('n2', 't2')]);
  const before = bends(data);
  api.alignLateSteps(data);
  const x = xs(data);
  check(x.n1 === x.t1 && x.n2 === x.t2, `run should line up with its targets: ${JSON.stringify(x)}`);
  check(x.a < x.n1 && x.n1 < x.n2, 'the order along the flow is kept');
  check(bends(data) <= before - 2, `bends should drop by 2 or more: ${before} -> ${bends(data)}`);
}

{ // one saved bend is not enough to move anything
  const data = run();
  const before = xs(data);
  api.alignLateSteps(data);
  check(JSON.stringify(xs(data)) === JSON.stringify(before), `nothing should move for one bend: ${JSON.stringify(xs(data))}`);
}

{ // a connector circle moves with its step
  const data = run([{ id: 'c', laneId: 'l0', type: 'connector', label: 'A', x: 632, y: 97 }], [arrow('n2', 't2'), arrow('t1', 'c')]);
  const before = xs(data);
  api.alignLateSteps(data);
  const x = xs(data);
  check(x.t1 !== before.t1, 'the connector\'s step should move in this chart');
  check(x.c - x.t1 === before.c - before.t1, `circle should keep its place beside its step: ${x.c - x.t1}`);
}

{ // neither a move nor a gap close may draw two unrelated arrows along one line
  const shared = (data) => api.measureArrows(api.alignContext(structuredClone(data))).shared;
  const placed = (spots, pairs) => chart(spots.map(([lane, x], i) => step(`s${i}`, lane, x)), pairs.map(([f, t]) => arrow(`s${f}`, `s${t}`)));
  const cases = {
    'gap close': placed([[0, 56], [1, 56], [2, 456], [1, 456], [0, 456], [2, 656]], [[0, 1], [0, 2], [1, 3], [3, 4], [4, 5], [1, 4]]),
    'later move': placed([[0, 56], [1, 56], [2, 256], [1, 256], [0, 256], [2, 656]], [[0, 1], [0, 2], [0, 3], [3, 4], [0, 5], [1, 4]]),
  };
  Object.entries(cases).forEach(([name, data]) => {
    const before = shared(data);
    api.alignLateSteps(data);
    check(shared(data) <= before, `${name}: shared lines should not rise: ${before} -> ${shared(data)}`);
  });
}

// --- A main step beside its decision moves on, with everything after it (both directions) ---
// a > u (decision) > v (beside u, lower in the lane) > w in another lane
const beside = (direction, more = [], moreArrows = []) => {
  const [along, low, high] = direction === 'TB' ? [176, 32, 248] : [200, 56, 222];
  const at = (i) => 56 + i * along;
  return { ...chart(
    [step('a', 1, at(0), { y: low }), step('u', 1, at(1), { y: low, type: 'decision' }), step('v', 1, at(1), { y: high }),
      step('w', 2, at(2)), ...more],
    [arrow('a', 'u'), arrow('u', 'v', 'Yes'), arrow('v', 'w'), ...moreArrows]), direction };
};
const spot = (data) => Object.fromEntries(data.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));

for (const direction of ['LR', 'TB']) {
  const data = beside(direction);
  data.lanes[1].height = 424;
  api.alignLateSteps(data);
  const s = spot(data);
  check(s.v.y === s.u.y && s.v.x > s.u.x, `${direction}: the step should move on, in line with its decision: ${JSON.stringify(s)}`);
  check(s.w.x >= s.v.x, `${direction}: what follows moves with it: ${JSON.stringify(s)}`);
  check(data.lanes[1].height < 424, `${direction}: the lane should shrink to one row, got ${data.lanes[1].height}`);
}

{ // a move that would add a crossing is refused
  const data = beside('LR', [step('p', 2, 56), step('q', 0, 656)], [arrow('u', 'p'), arrow('p', 'q')]);
  api.alignLateSteps(data);
  const s = spot(data);
  check(s.v.y !== s.u.y && s.v.x === s.u.x, `the step should stay beside: ${JSON.stringify(s)}`);
}

{ // a side step that loops back stays beside its decision
  const data = beside('LR', [], [arrow('v', 'u')]);
  api.alignLateSteps(data);
  const s = spot(data);
  check(s.v.y !== s.u.y && s.v.x === s.u.x, `a loop-back step should stay beside: ${JSON.stringify(s)}`);
}

// --- An arrow label's mask takes the colour of the lane under its centre (flowchart.js) ---
{
  const js = readFileSync(join(ROOT, 'assets/types/flowchart/flowchart.js'), 'utf8');
  const from = js.indexOf('function syncLabelBackgrounds() {');
  const body = js.slice(from, js.indexOf('\n      }\n', from) + 8);
  const lane = ({ alt = false, lit = false, drop = false } = {}) => ({
    matches: () => lit, classList: { contains: () => alt }, querySelector: () => (drop ? {} : null),
  });
  const label = (top) => ({ style: { top: `${top}px`, setProperty(k, v) { this[k] = v; } } });
  const labels = [label(50), label(150), label(250), label(350)];
  new Function('isBoxes', 'isTB', 'routeGeom', 'lanesRoot', 'edgeLabelsGroup', `${body}\nsyncLabelBackgrounds();`)(
    () => false, () => false, { laneDividers: [100, 200, 300] },
    { children: [lane(), lane({ alt: true }), lane({ alt: true, lit: true }), lane({ drop: true })] },
    { querySelectorAll: () => labels });
  const got = labels.map((l) => l.style['--label-lane-bg']);
  check(got[0] === 'var(--bg-panel)' && got[1] === 'var(--lane-alt-bg)' && got[2] === 'var(--lane-hover-bg)',
    `label masks should follow plain, grey and lit lanes: ${got}`);
  check(got[3].endsWith('var(--bg-panel)') && got[3].includes('--primary-wash'), `a drop lane tints the mask: ${got[3]}`);
}

// --- Laid-out charts: the pass never adds crossings or bends, and a draft layout skips it ---
function generated(count) {
  const nodes = [], edges = [];
  for (let i = 0; i < count; i++) nodes.push({ id: `n${i}`, laneId: `l${(i * 7 + (i >> 2)) % 3}`, type: i % 4 === 1 ? 'decision' : 'task', label: `Step ${i}` });
  for (let i = 1; i < count; i++) edges.push(arrow(`n${i > 3 && i % 5 === 0 ? i - 3 : i - 1}`, `n${i}`, i % 4 === 2 ? 'Yes' : ''));
  for (let i = 5; i < count; i += 4) edges.push(arrow(`n${i}`, `n${Math.min(count - 1, i + 6)}`, 'No'));
  return { direction: 'LR', lanes: lanes().map((l) => ({ id: l.id, name: l.name })), nodes, edges };
}
let changed = 0;
for (const count of [8, 12, 16, 20, 24]) {
  const draft = generated(count);
  api.layoutDiagram(draft, { draft: true });
  const finished = structuredClone(draft);
  api.finishDiagram(finished);
  const full = generated(count);
  api.layoutDiagram(full);
  check(JSON.stringify(xs(full)) === JSON.stringify(xs(finished)), `${count} steps: draft + finish should equal a full layout`);
  if (JSON.stringify(xs(draft)) !== JSON.stringify(xs(full))) changed += 1;
  const [a, b] = [draft, finished].map((d) => api.measureArrows(api.alignContext(structuredClone(d))));
  check(b.cross <= a.cross && b.bends <= a.bends, `${count} steps: crossings ${a.cross} -> ${b.cross}, bends ${a.bends} -> ${b.bends}`);
}
check(changed > 0, 'a draft layout should differ from a full one in at least one chart (the draft flag skips the pass)');

// --- Arrows on a decision ---
const route = (boxes, edges) => api.routeEdgesOrthogonal({
  chartData: { nodes: Object.keys(boxes).map((id) => ({ id, type: id.startsWith('d') ? 'decision' : 'task' })), edges },
  tb: false, boxes, laneDividers: [], loopSide: () => 'far', labelMaxW: 140,
});
const box = (x, y, h = 96) => ({ x, y, w: 144, h });
const branches = (x, label) => route(
  { d: box(0, 400, 104), u: box(x, 60), v: box(x, 200), m: box(x, 404) },
  [arrow('d', 'u', label), arrow('d', 'v', `${label}2`), arrow('d', 'm', 'No')]);
const start = (routes, id) => routes[id].points[0].map(Math.round).join();

{
  const roomy = branches(500, 'Yes');
  check(start(roomy, 'd>u') === start(roomy, 'd>v'), 'branches with labels on their own stretch share the start point');
  const tight = branches(220, 'A rather long branch label here');
  check(start(tight, 'd>u') !== start(tight, 'd>v'), 'branches split when a label would lie on the shared stretch');
}

{ // an arrow in and an arrow out never take the same spot of a decision
  const routes = route({ d: box(300, 200, 104), s: box(300, 0), t: box(300, 400), b: box(600, 0) },
    [arrow('s', 'd'), arrow('d', 't', 'No'), arrow('d', 'b', 'Yes'), arrow('t', 'd')]);
  const ins = ['s>d', 't>d'].map((id) => routes[id].points.at(-1));
  const outs = ['d>t', 'd>b'].map((id) => routes[id].points[0]);
  ins.forEach((p) => outs.forEach((q) => check(Math.hypot(p[0] - q[0], p[1] - q[1]) >= 19.5, `in ${p} and out ${q} share a spot`)));
}

if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log('[PASS] flow align and decision arrows');
