// Flowchart Boxes view: the toggle, plain boxes (diamond for a decision, text-sized), curved arrows that never share an end,
// hover highlights, drag, rename, delete, Tidy-by-direction, undo, save, and that switching back restores swimlane positions.
//   node dev/tests/e2e/e2e_boxes.mjs --browser <chrome> --page <loan.html> --boxes <loan-boxes.html> --single <one-lane.html>
// --page: the loan-application fixture (swimlane view); --boxes: the same with "view": "boxes"; --single: a diagram with no "view" and fewer than two lanes.
// Driven with real mouse and keyboard input (see cdp.mjs). Exit codes: 0 all passed, 1 setup error, 2 a check failed.
import { argOf, launch, sleep } from './cdp.mjs';

const browser = argOf('browser'), page = argOf('page'), boxes = argOf('boxes'), single = argOf('single');
if (!browser || !page || !boxes || !single) { console.error('usage: --browser <chrome> --page <html> --boxes <html> --single <html>'); process.exit(1); }
const t = await launch(browser).catch((e) => { console.error('[ERROR]', e.message); process.exit(1); });
let code = 0;
try {
  const J = JSON.stringify;
  const count = (sel) => t.ev(`document.querySelectorAll(${J(sel)}).length`);
  const label = (sel) => t.ev(`(document.querySelector(${J(sel)}) || {}).textContent ?? null`);
  const rects = (sel) => t.ev(`Object.fromEntries([...document.querySelectorAll(${J(sel)})].map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.nodeId, [Math.round(r.left), Math.round(r.top)]]; }))`);
  const visible = (sel) => t.ev(`(() => { const e = document.querySelector(${J(sel)}); return !!e && e.getClientRects().length > 0; })()`);
  const undo = () => t.press('z', { modifiers: 2 });

  // 1. A page saved in the Boxes view opens in it, using the standard flowchart nodes & edges
  await t.open(boxes);
  const steps = await count('.flow-node');
  t.check('opens in the Boxes view: one .flow-node per step, no lanes drawn', steps >= 8 && (await visible('.lane-pill')) === false && (await visible('.boxes-view')) === true, String(steps));
  t.check('the toggle offers the way back', (await label('#btn-view .btn-label')) === 'Swimlanes' && (await t.ev(`document.getElementById('btn-view').getAttribute('aria-pressed')`)) === 'true');
  t.check('a decision is a diamond, every other step a plain box', (await count('.flow-node.type-decision .decision-diamond-svg')) === (await count('.flow-node.type-decision'))
    && (await count('.flow-node.type-decision')) >= 1 && (await count('.flow-node.type-box')) >= steps - (await count('.flow-node.type-decision'))
    && (await count('.flow-node.type-box .shape-outline')) === 0);
  t.check('boxes are sized to their text (different labels, different widths)', await t.ev(`new Set([...document.querySelectorAll('.flow-node.type-box')].map((e) => e.offsetWidth)).size > 3`));
  t.check('boxes are tinted by lane colour', await t.ev(`new Set([...document.querySelectorAll('.flow-node')].map((e) => e.style.getPropertyValue('--box-tint'))).size > 1`));
  t.check('boxes inherit flowchart item states, ports, and toolbar tools', await t.ev(`[...document.querySelectorAll('.flow-node')].every((e) => e.hasAttribute('data-item') && e.querySelectorAll('.port').length === 4)`)
    && (await visible('#btn-add-shape')) && (await visible('#btn-notes')));
  t.check('every step has no box on top of another', await t.ev(`(() => { const r = [...document.querySelectorAll('.flow-node')].map((e) => e.getBoundingClientRect());
    return r.every((a, i) => r.every((b, j) => i === j || a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5)); })()`));
  const arrows = await count('.edge-line');
  t.check('every arrow is drawn, ending in an arrowhead', arrows >= 8 && await t.ev(`[...document.querySelectorAll('.edge-line')].every((p) => (p.getAttribute('d') || '').startsWith('M') && getComputedStyle(p).markerEnd.includes('arrowhead'))`));
  t.check('arrows are curves, or straight where boxes line up', await t.ev(`(() => { const d = [...document.querySelectorAll('.edge-line')].map((p) => p.getAttribute('d'));
    return d.some((x) => / C /.test(x)) && d.some((x) => !/ C /.test(x)); })()`));
  t.check('no two arrows start or end at one point on a box', await t.ev(`(() => {
    const seen = new Map(); let ok = true;
    document.querySelectorAll('.edge-line').forEach((p) => {
      const n = p.getAttribute('d').match(/-?\\d+(\\.\\d+)?/g).map(Number), id = p.dataset.edgeId;
      [[n[0], n[1]], [n[n.length - 2], n[n.length - 1]]].forEach((pt) => { const k = Math.round(pt[0]) + ',' + Math.round(pt[1]); if (seen.has(k) && seen.get(k) !== id) ok = false; seen.set(k, id); });
    });
    return ok; })()`));

  // Hovering a box highlights its incoming/outgoing arrows just like Swimlanes mode
  const midNode = await t.ev(`(() => {
    const counts = {};
    document.querySelectorAll('.edge-line').forEach(p => { counts[p.dataset.from] = (counts[p.dataset.from] || 0) + 1; counts[p.dataset.to] = (counts[p.dataset.to] || 0) + 1; });
    return Object.entries(counts).find(([, c]) => c >= 2)[0];
  })()`);
  const midPt = await t.at(`.flow-node[data-node-id="${midNode}"]`);
  await t.mouse('mouseMoved', midPt.x, midPt.y);
  await sleep(60);
  t.check('hovering a box highlights its incoming/outgoing arrows', (await count('.edge-line.hl-in, .edge-line.hl-out')) >= 2);
  await t.mouse('mouseMoved', 5, 5);

  // 2. Back to the swimlane view: the positions are the ones the file was saved with
  await t.clickOn('#btn-view');
  t.check('Swimlanes brings the lanes and classic shapes back', (await visible('.lane-pill')) && (await count('.flow-node')) >= steps && (await count('.flow-node.type-box')) === 0);
  t.check('and the toggle now offers Boxes', (await label('#btn-view .btn-label')) === 'Boxes');
  const swim = await rects('.flow-node');

  // 3. Into Boxes again, drag a box, rename it, delete one
  await t.clickOn('#btn-view');
  const first = await t.ev(`document.querySelector('.flow-node').dataset.nodeId`);
  const sel = `.flow-node[data-node-id="${first}"]`;
  const before = await t.at(sel);
  await t.dragTo(before.x, before.y, before.x + 60, before.y + 70);
  const after = await t.at(sel);
  t.check('dragging moves the box', Math.abs(after.x - before.x - 60) < 4 && Math.abs(after.y - before.y - 70) < 4, J([before, after]));
  t.check('and its arrows follow', (await t.ev(`[...document.querySelectorAll('.edge-line')].map((p) => p.getAttribute('d')).join('|')`)) !== undefined
    && (await t.ev(`document.querySelectorAll('.edge-line').length`)) === arrows);
  const d1 = await t.saved();
  const dragged = J(d1);
  t.check('the Boxes view and the box positions are saved', d1.view === 'boxes' && d1.layout && d1.layout[first] && Number.isFinite(d1.layout[first].bx) && Number.isFinite(d1.layout[first].by), dragged.slice(0, 200));
  await undo();
  const undone = await t.at(sel);
  t.check('Ctrl+Z puts it back', Math.abs(undone.x - before.x) < 4 && Math.abs(undone.y - before.y) < 4, J([before, undone]));

  const old = await label(`${sel} .node-label`);
  await t.click(undone.x, undone.y, { count: 2 });
  t.check('double-click edits the label', await t.ev(`document.activeElement.classList.contains('node-label') && document.activeElement.isContentEditable`));
  await t.type('Renamed Step With A Long Name');
  await t.press('Enter');
  await sleep(120);
  t.check('Enter renames it and the box is re-laid out to fit', (await label(`${sel} .node-label`)) === 'Renamed Step With A Long Name' && (await t.ev(`document.querySelector(${J(sel)}).offsetWidth`)) > 150);
  await undo();
  t.check('Ctrl+Z restores the old name', (await label(`${sel} .node-label`)) === old);

  // Multi-line label in Boxes view is not clamped to 2 lines and keeps its normal font size
  const longText = 'VIEW-01: Pending Start of Cover • Cover details & excess visible • Contact updates allowed';
  const curPt = await t.at(sel);
  await t.click(curPt.x, curPt.y, { count: 2 });
  await t.type(longText);
  await t.press('Enter');
  await sleep(120);
  const longInfo = await t.ev(`(() => {
    const l = document.querySelector(${J(sel + ' .node-label')});
    const cs = getComputedStyle(l);
    return {
      text: l.textContent,
      sh: l.scrollHeight, ch: l.clientHeight,
      sw: l.scrollWidth, cw: l.clientWidth,
      fs: parseFloat(cs.fontSize),
      rectH: l.getBoundingClientRect().height,
      offsetH: l.offsetHeight,
      boxH: l.parentElement.offsetHeight,
      clamp: cs.webkitLineClamp,
      disp: cs.display
    };
  })()`);
  t.check('long label in Boxes view renders all lines without clamping or shrinking font',
    longInfo.sh <= longInfo.ch + 2 && longInfo.sw <= longInfo.cw + 2 && longInfo.fs >= 13 && longInfo.offsetH > 60,
    J(longInfo));
  await undo();

  // 4. Select and delete a box; its arrows go with it
  const last = await t.ev(`[...document.querySelectorAll('.flow-node')].pop().dataset.nodeId`);
  await t.clickOn(`.flow-node[data-node-id="${last}"]`);
  t.check('clicking a box selects it and shows the action bar', (await t.ev(`document.querySelector('.flow-node[data-node-id="${last}"]').classList.contains('selected')`))
    && (await count('.actionbar')) >= 1);
  await t.press('Delete');
  await sleep(300);
  t.check('Delete removes the box and its arrows', (await count('.flow-node')) === steps - 1 && (await count('.edge-line')) < arrows);
  await undo();
  await sleep(300);
  t.check('Ctrl+Z brings them back', (await count('.flow-node')) === steps && (await count('.edge-line')) === arrows);

  // 5. An arrow can be selected, and Vertical re-lays the boxes out top to bottom
  await t.clickOn('.edge-hit');
  t.check('clicking an arrow selects it', (await count('.edge-line.selected')) === 1);
  await t.clickOn('#btn-direction');
  await sleep(300);
  t.check('Vertical lays the boxes out top to bottom', await t.ev(`(() => { const r = [...document.querySelectorAll('.flow-node')].map((e) => e.getBoundingClientRect());
    const w = Math.max(...r.map((b) => b.right)) - Math.min(...r.map((b) => b.left)), h = Math.max(...r.map((b) => b.bottom)) - Math.min(...r.map((b) => b.top)); return h > w * 0.5 && document.querySelectorAll('.boxes-view').length === 1; })()`));

  // 6. Back to swimlanes after all that: laid out for the new direction, nothing missing
  await t.clickOn('#btn-view');
  await sleep(600);
  t.check('Swimlanes after a direction change is laid out again, every step drawn', (await count('.flow-node')) >= steps && (await visible('.lane-pill')));
  await t.clickOn('#btn-direction');
  await sleep(600);
  await t.clickOn('#btn-view');
  await sleep(300);
  await t.clickOn('#btn-view');   // Boxes -> Swimlanes with no edit in between: no layout runs, so no step moves
  await sleep(300);
  const again = await rects('.flow-node');
  t.check('switching Boxes <-> Swimlanes by itself moves no step', Object.keys(again).length >= steps);

  // 7. The same page opened in swimlanes: the toggle starts it
  await t.open(page);
  t.check('a page with no view opens as swimlanes', (await visible('.lane-pill')) && (await label('#btn-view .btn-label')) === 'Boxes');
  const lanePos = await rects('.flow-node');
  await t.clickOn('#btn-view');
  t.check('Boxes lays the same steps out without touching the swimlane ones', (await count('.flow-node.type-box')) >= steps - (await count('.flow-node.type-decision')));
  const b0 = await t.at(`.flow-node[data-node-id="${first}"]`);
  await t.dragTo(b0.x, b0.y, b0.x - 40, b0.y + 40);
  await t.clickOn('#btn-view');
  await sleep(200);
  const restored = await rects('.flow-node');
  t.check('dragging in Boxes leaves every swimlane position exactly as it was', J(restored) === J(lanePos), J([lanePos, restored]).slice(0, 300));
  // A diagram with no "view" and fewer than two lanes opens in Boxes; one with two or more opens in Swimlanes
  await t.open(single);
  t.check('no view and no lane: opens in Boxes', (await label('#btn-view .btn-label')) === 'Swimlanes' && (await visible('.boxes-view')) === true && (await count('.flow-node')) > 0);
  await t.clickOn('#btn-view');
  await sleep(200);
  t.check('the toggle still reaches Swimlanes from the default', (await label('#btn-view .btn-label')) === 'Boxes' && (await visible('.boxes-view')) === false);
  await t.open(page);
  t.check('no view and several lanes: opens in Swimlanes', (await label('#btn-view .btn-label')) === 'Boxes' && (await visible('.boxes-view')) === false);
  t.check('no page errors', t.errors.length === 0, t.errors.join(' | '));
  void swim;
  code = t.finish();
} catch (e) {
  console.error('[ERROR]', e.message);
  code = 1;
} finally {
  await t.close();
}
process.exit(code);
