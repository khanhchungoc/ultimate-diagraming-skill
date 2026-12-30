#!/usr/bin/env node
// Regression tests for swimlane sub-row placement (assets/types/flowchart/engine.js)
// and backward-edge bend minimization (assets/shell/ortho-router.js).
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
const { layoutDiagram, routeEdgesOrthogonal } = new Function('TOKENS', `${src}\nreturn { layoutDiagram, routeEdgesOrthogonal };`)(JSON.parse(py.stdout));

let failed = 0;
function check(cond, msg) {
  if (!cond) { console.error('[FAIL]', msg); failed += 1; }
}

// 1. Lower-lane-connected middle-lane node stays below the middle spine (never slid to track 0)
{
  const data = {
    diagramType: 'flowchart',
    direction: 'LR',
    laneOrder: 'fixed',
    lanes: [
      { id: 'top', name: 'Customer' },
      { id: 'mid', name: 'Representative' },
      { id: 'bot', name: 'Platform' },
    ],
    nodes: [
      { id: 'provide', laneId: 'top', type: 'task', label: 'Provide Info' },
      { id: 'review', laneId: 'mid', type: 'task', label: 'Review AI' },
      { id: 'elig', laneId: 'mid', type: 'decision', label: 'Eligible?' },
      { id: 'clarify', laneId: 'mid', type: 'task', label: 'Request Clarification' },
      { id: 'update', laneId: 'mid', type: 'task', label: 'Update and Reassess' },
      { id: 'suff', laneId: 'mid', type: 'task', label: 'Review Sufficiency' },
      { id: 'obtain', laneId: 'mid', type: 'task', label: 'Obtain Info' },
      { id: 'send_resp', laneId: 'mid', type: 'task', label: 'Send Response' },
      { id: 'draft', laneId: 'bot', type: 'task', label: 'Draft Decline' },
      { id: 'rec_dec', laneId: 'bot', type: 'task', label: 'Record Decline' },
      { id: 'declined', laneId: 'bot', type: 'end', label: 'Declined' },
      { id: 'model', laneId: 'bot', type: 'task', label: 'Model Loan' },
    ],
    edges: [
      { id: 'e1', from: 'review', to: 'elig', label: '' },
      { id: 'e2', from: 'elig', to: 'clarify', label: 'Clarify' },
      { id: 'e3', from: 'clarify', to: 'provide', label: '' },
      { id: 'e4', from: 'provide', to: 'update', label: '' },
      { id: 'e5', from: 'update', to: 'review', label: 'Reassess', feedback: true },
      { id: 'e6', from: 'elig', to: 'draft', label: 'No' },
      { id: 'e7', from: 'draft', to: 'send_resp', label: '' },
      { id: 'e8', from: 'send_resp', to: 'rec_dec', label: '' },
      { id: 'e9', from: 'rec_dec', to: 'declined', label: '' },
      { id: 'e10', from: 'elig', to: 'suff', label: 'Eligible and Sufficient' },
      { id: 'e11', from: 'suff', to: 'obtain', label: '' },
      { id: 'e12', from: 'obtain', to: 'model', label: '' },
    ],
  };
  layoutDiagram(data);
  const byId = Object.fromEntries(data.nodes.map((n) => [n.id, n]));
  check(byId.clarify.y < byId.suff.y, `expected clarify (${byId.clarify.y}) above suff (${byId.suff.y})`);
  check(byId.send_resp.y > byId.suff.y, `expected send_resp (${byId.send_resp.y}) below suff (${byId.suff.y})`);
  check(Math.abs(byId.send_resp.x - byId.rec_dec.x) < 1,
    `expected send_resp (${byId.send_resp.x}) aligned over rec_dec (${byId.rec_dec.x})`);

  // 3. Blocked cross-row backward edge (update -> review) takes 2 bends (4 points). Its target lies below, so it
  // leaves from the bottom (never from the side facing away from the target) and enters review from the top
  const laneTop = {};
  let off = 0;
  const laneDividers = [];
  data.lanes.forEach((l, i) => {
    laneTop[l.id] = off;
    off += l.height || 192;
    if (i < data.lanes.length - 1) laneDividers.push(off);
  });
  const boxes = {};
  data.nodes.forEach((n) => {
    boxes[n.id] = { x: n.x, y: laneTop[n.laneId] + n.y, w: 144, h: n.type === 'decision' ? 96 : 64 };
  });
  const routes = routeEdgesOrthogonal({
    chartData: { nodes: data.nodes, edges: data.edges },
    tb: false,
    boxes,
    laneDividers,
    loopSide: () => 'far',
    outlineInset: () => 0,
    labelMaxW: 140,
  });
  const loopRoute = routes.e5;
  const pts = loopRoute?.points || [];
  check(pts.length === 4, `expected update->review to have 2 bends (4 points), got ${pts.length} points`);
  check(pts.length === 4 && Math.abs(pts[0][1] - boxes.update.y - boxes.update.h) < 1 && pts[1][1] > pts[0][1],
    `expected update->review to exit bottom and go down first, got ${JSON.stringify(pts)}`);
  check(pts.length === 4 && Math.abs(pts[3][1] - boxes.review.y) < 1,
    `expected update->review to enter top of review, got ${JSON.stringify(pts)}`);
}

// 2. Direct bottom-lane loop-back sorts below in-lane continuation and shifts left out from under it
{
  const data = {
    diagramType: 'flowchart',
    direction: 'LR',
    laneOrder: 'fixed',
    lanes: [
      { id: 'top', name: 'Customer' },
      { id: 'mid', name: 'Representative' },
      { id: 'bot', name: 'Platform' },
    ],
    nodes: [
      { id: 'proceed', laneId: 'top', type: 'decision', label: 'Proceed?' },
      { id: 'clarify', laneId: 'mid', type: 'task', label: 'Clarify Amendments' },
      { id: 'hot_req', laneId: 'mid', type: 'decision', label: 'Formal Terms?' },
      { id: 'confirm', laneId: 'mid', type: 'task', label: 'Confirm Fee' },
      { id: 'summary', laneId: 'bot', type: 'task', label: 'Generate Summary' },
      { id: 'gen_hot', laneId: 'bot', type: 'task', label: 'Generate Formal' },
      { id: 'done', laneId: 'bot', type: 'end', label: 'Done' },
    ],
    edges: [
      { id: 'e1', from: 'summary', to: 'proceed', label: '' },
      { id: 'e2', from: 'proceed', to: 'clarify', label: 'Changes Requested' },
      { id: 'e3', from: 'clarify', to: 'summary', label: 'Regenerate', feedback: true },
      { id: 'e4', from: 'proceed', to: 'hot_req', label: 'Proceed' },
      { id: 'e5', from: 'hot_req', to: 'confirm', label: 'Yes' },
      { id: 'e6', from: 'confirm', to: 'gen_hot', label: '' },
      { id: 'e7', from: 'hot_req', to: 'done', label: 'No' },
      { id: 'e8', from: 'gen_hot', to: 'done', label: '' },
    ],
  };
  layoutDiagram(data);
  const byId = Object.fromEntries(data.nodes.map((n) => [n.id, n]));
  check(byId.clarify.y > byId.hot_req.y, `expected clarify (${byId.clarify.y}) below hot_req (${byId.hot_req.y})`);
  check(byId.clarify.x < byId.hot_req.x, `expected clarify (${byId.clarify.x}) left of hot_req (${byId.hot_req.x})`);
}

// 4. Three same-target, same-direction TB loop-backs merge onto one shared trunk
//    and keep labels on unmerged sections (never on the shared trunk).
{
  const nodes = [
    { id: 'monitor', laneId: 'L0', type: 'task', label: 'Monitor Facility Compliance' },
    { id: 'event', laneId: 'L0', type: 'decision', label: 'Servicing Event Type?' },
    { id: 'assess', laneId: 'L0', type: 'task', label: 'Assess Further Advance' },
    { id: 'outcome', laneId: 'L0', type: 'decision', label: 'Advance Approval Outcome?' },
    { id: 'pay', laneId: 'L0', type: 'task', label: 'Instruct and Confirm Payment' },
    { id: 'inlife', laneId: 'L0', type: 'decision', label: 'Already in In-Life Servicing?' },
  ];
  const edges = [
    { id: 'f1', from: 'monitor', to: 'event', label: '' },
    { id: 'f2', from: 'event', to: 'assess', label: 'PD report' },
    { id: 'f3', from: 'assess', to: 'outcome', label: '' },
    { id: 'f4', from: 'outcome', to: 'pay', label: 'Approved for payment' },
    { id: 'f5', from: 'pay', to: 'inlife', label: '' },
    { id: 'b1', from: 'outcome', to: 'monitor', label: 'No payment required', feedback: true },
    { id: 'b2', from: 'pay', to: 'monitor', label: '', feedback: true },
    { id: 'b3', from: 'inlife', to: 'monitor', label: 'Yes', feedback: true },
  ];
  const boxes = {
    monitor: { x: 260, y: 20, w: 144, h: 64 },
    event: { x: 260, y: 140, w: 144, h: 96 },
    assess: { x: 100, y: 290, w: 144, h: 64 },
    outcome: { x: 100, y: 410, w: 144, h: 96 },
    pay: { x: 100, y: 560, w: 144, h: 64 },
    inlife: { x: 100, y: 680, w: 144, h: 96 },
  };
  const routes = routeEdgesOrthogonal({
    chartData: { nodes, edges },
    tb: true,
    boxes,
    laneDividers: [],
    loopSide: () => 'near',
    outlineInset: () => 0,
    labelMaxW: 140,
  });
  const xs = ['b1', 'b2', 'b3'].map((id) => {
    const pts = routes[id]?.points || [];
    const vSeg = pts.findIndex((p, i) => i < pts.length - 1 && Math.abs(p[0] - pts[i + 1][0]) < 1 && Math.abs(p[1] - pts[i + 1][1]) > 40);
    return vSeg >= 0 ? pts[vSeg][0] : NaN;
  });
  check(xs.every(Number.isFinite), `expected vertical return legs for b1/b2/b3, got ${JSON.stringify(xs)}`);
  check(Math.abs(xs[0] - xs[1]) < 1 && Math.abs(xs[1] - xs[2]) < 1,
    `expected same-target loop-backs to merge onto one trunk X, got ${JSON.stringify(xs)}`);
  // b1's entire vertical leg is shared with b2/b3, so its label must sit on its unmerged horizontal stub
  const b1 = routes.b1;
  const outcomeCy = boxes.outcome.y + boxes.outcome.h / 2;
  check(Math.abs(b1.midY - outcomeCy) < 2,
    `expected b1 label on unmerged exit stub (y~${outcomeCy}), got (${b1.midX.toFixed(1)}, ${b1.midY.toFixed(1)})`);
  // b3's lower vertical stretch (below pay) is unmerged, so its label must stay below pay's join point
  const b3 = routes.b3;
  const payCy = boxes.pay.y + boxes.pay.h / 2;
  check(b3.midY > payCy - 2,
    `expected b3 label on unmerged section below pay (y>${payCy}), got (${b3.midX.toFixed(1)}, ${b3.midY.toFixed(1)})`);
}

// 5. Parallel same-direction loop-backs to DIFFERENT targets must NOT merge
{
  const nodes = [
    { id: 't1', laneId: 'L0', type: 'task', label: 'Target 1' },
    { id: 't2', laneId: 'L0', type: 'task', label: 'Target 2' },
    { id: 's1', laneId: 'L0', type: 'task', label: 'Source 1' },
    { id: 's2', laneId: 'L0', type: 'task', label: 'Source 2' },
  ];
  const edges = [
    { id: 'f1', from: 't1', to: 't2', label: '' },
    { id: 'f2', from: 't2', to: 's1', label: '' },
    { id: 'f3', from: 's1', to: 's2', label: '' },
    { id: 'd1', from: 's1', to: 't1', label: '', feedback: true },
    { id: 'd2', from: 's2', to: 't2', label: '', feedback: true },
  ];
  const boxes = {
    t1: { x: 140, y: 20, w: 144, h: 64 },
    t2: { x: 140, y: 140, w: 144, h: 64 },
    s1: { x: 140, y: 260, w: 144, h: 64 },
    s2: { x: 140, y: 380, w: 144, h: 64 },
  };
  const routes = routeEdgesOrthogonal({
    chartData: { nodes, edges },
    tb: true,
    boxes,
    laneDividers: [],
    loopSide: () => 'near',
    outlineInset: () => 0,
    labelMaxW: 140,
  });
  const xOf = (id) => {
    const pts = routes[id]?.points || [];
    const vSeg = pts.findIndex((p, i) => i < pts.length - 1 && Math.abs(p[0] - pts[i + 1][0]) < 1 && Math.abs(p[1] - pts[i + 1][1]) > 40);
    return vSeg >= 0 ? pts[vSeg][0] : NaN;
  };
  const x1 = xOf('d1'), x2 = xOf('d2');
  check(Number.isFinite(x1) && Number.isFinite(x2) && Math.abs(x1 - x2) >= 7.5,
    `expected different-target loop-backs to stay separate, got x1=${x1}, x2=${x2}`);
}

if (failed) process.exit(2);
console.log('[PASS] test_flowchart_layout (12 checks)');
