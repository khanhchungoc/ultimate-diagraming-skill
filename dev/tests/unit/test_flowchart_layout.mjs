#!/usr/bin/env node
// Regression tests for swimlane sub-row placement (assets/types/flowchart/engine.js)
// and backward-edge bend minimization (assets/shell/ortho-router.js).
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const src = ['assets/shell/curve-path.js', 'assets/shell/ortho-router.js', 'assets/types/flowchart/engine.js']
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

  // 3. Blocked cross-row backward edge (update -> review) routes top->top in 2 bends (4 points)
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
  check(pts.length === 4 && Math.abs(pts[0][1] - boxes.update.y) < 1 && pts[1][1] < pts[0][1],
    `expected update->review to exit top and go up first, got ${JSON.stringify(pts)}`);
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

if (failed) process.exit(2);
console.log('[PASS] test_flowchart_layout (7 checks)');
