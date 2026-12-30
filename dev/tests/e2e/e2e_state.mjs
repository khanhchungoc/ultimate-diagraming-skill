// Interaction test for the State diagram plugin:
//   1. render: simple & complex examples via layout_engine.py, zero errors, visible .st-node/.edge-line/.edge-label, data-node-id/data-edge-id
//   2. codec: Ctrl+S #diagram-data matches Python disk_format.py state_to_disk + format_json (clean & after edits with slug renaming)
//   3. edit: add state via [data-add-kind="state"], direction LR->TB->LR, Details & Notes switches, composite collapse/expand, undo/redo
//   4. mermaid: Copy as Mermaid -> stateDiagram-v2 & Import Mermaid round-trip (states, transitions, composites, notes, zero warnings)
//   5. walkthrough: #btn-walkthrough, #st-wt-bar, .st-wt-active/.st-wt-option, click & '1' key advancing #st-wt-trail, auto-expand composite,
//      per-step .st-wt-note visible when global showNotes is false, #st-wt-back, #st-wt-reset, Escape exit & collapsed restore.
//
// Usage:
//   node dev/tests/e2e/e2e_state.mjs [--browser <chrome>] [--page <page.html>] [--section <s1,s2>] [--noanim]
// Exit codes: 0 all passed, 1 setup error, 2 a check failed.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argOf, findBrowser, launch, sleep } from './cdp.mjs';
import { defaultPalette, loadMermaidIO } from '../../../scripts/mermaid_io.mjs';

const browser = findBrowser(argOf('browser'));
if (!browser) {
  console.error('[ERROR] Chrome/Chromium not found. Pass --browser <path> or set CHROME.');
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const work = mkdtempSync(join(tmpdir(), 'e2e_state_'));

function buildPage(srcRel, outName) {
  const outPath = join(work, outName);
  const r = spawnSync(
    'python3',
    [join(root, 'scripts', 'layout_engine.py'), '--layout', join(root, srcRel), '-o', outPath],
    { encoding: 'utf8' }
  );
  if (r.status !== 0) {
    console.error(`[ERROR] layout_engine.py failed for ${srcRel}:`, r.stdout, r.stderr);
    rmSync(work, { recursive: true, force: true });
    process.exit(1);
  }
  return outPath;
}

const simplePage = argOf('page') ? resolve(argOf('page')) : buildPage('dev/examples/example-state.json', 'state-simple.html');
const complexPage = buildPage('dev/examples/example-state-complex.json', 'state-complex.html');

const t = await launch(browser).catch((e) => {
  console.error('[ERROR]', e.message);
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
});

let code = 0;
try {
  const J = JSON.stringify;
  const count = (sel) => t.ev(`document.querySelectorAll(${J(sel)}).length`);
  const present = (sel) => t.ev(`!!document.querySelector(${J(sel)})`);
  const text = (sel) => t.ev(`(document.querySelector(${J(sel)}) || {}).textContent ?? null`);
  const block = (html) => (html.replace(/\r\n/g, '\n').match(/<script id="diagram-data" type="application\/json">([\s\S]*?)<\/script>/) || [])[1];
  const saved = () => t.saved();
  const rawSaved = () => t.saved({ raw: true });
  const undo = async () => { await t.press('z', { modifiers: 2 }); await t.settle(); };
  const redo = async () => { await t.press('y', { modifiers: 2 }); await t.settle(); };
  const unsaved = () => t.ev(`/unsaved/i.test(document.getElementById('save-status').textContent)`);
  const undoDisabled = () => t.ev(`document.getElementById('btn-undo').disabled`);
  const redoDisabled = () => t.ev(`document.getElementById('btn-redo').disabled`);
  const nodeSel = (id) => `.st-node[data-node-id="${id}"]`;
  const stateById = (doc, id) => (doc.states || []).find((s) => s.id === id);

  const openAddMenu = async () => {
    const p = await t.at('#btn-add-state-menu');
    await t.mouse('mouseMoved', p.x, p.y);
    await t.waitFor(`(() => {
      const pop = document.getElementById('state-pop');
      return pop && pop.closest('.open') && getComputedStyle(pop).opacity === '1';
    })()`);
  };
  const closeAddMenu = async () => {
    await t.mouse('mouseMoved', 20, 20);
    await sleep(220);
  };

  const checkNoErrors = (sec) => {
    t.check(`${sec}: zero console/page errors`, t.errors.length === 0, t.errors.join(' | '));
  };

  // ---------------------------------------------------------------------------
  // 1. render
  // ---------------------------------------------------------------------------
  await t.section('render', async () => {
    await t.open(simplePage);
    const s = await t.ev(`(() => {
      const vis = (el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      };
      const nodes = [...document.querySelectorAll('.st-node')];
      const edges = [...document.querySelectorAll('.st-edge')];
      const lines = edges.map((g) => g.querySelector('.edge-line')).filter(Boolean);
      const labels = [...document.querySelectorAll('.edge-label')];
      return {
        nodeCount: nodes.length,
        allNodesVis: nodes.length > 0 && nodes.every(vis),
        allNodesHaveId: nodes.every((el) => Boolean(el.dataset.nodeId)),
        edgeCount: edges.length,
        allEdgesHaveId: edges.every((el) => Boolean(el.dataset.edgeId)),
        lineCount: lines.length,
        allLinesVis: lines.length > 0 && lines.every((p) => {
          const cs = getComputedStyle(p);
          return cs.display !== 'none' && cs.visibility !== 'hidden' && p.getTotalLength() > 0;
        }),
        labelCount: labels.length,
        allLabelsVis: labels.length > 0 && labels.every(vis),
        allLabelsHaveId: labels.every((el) => Boolean(el.dataset.edgeId)),
        hasStart: !!document.querySelector('.st-start[data-node-id="start"]'),
        hasEnd: !!document.querySelector('.st-end[data-node-id="end"]'),
        hasComp: !!document.querySelector('.st-composite[data-node-id="fulfillment"]'),
        detailsCount: document.querySelectorAll('.st-node-details').length,
        notesCount: document.querySelectorAll('#st-notes .note').length,
        colorKeyCount: document.querySelectorAll('.st-key .color-key-item').length,
      };
    })()`);

    t.check(
      'render (simple): 11 visible .st-node elements with data-node-id',
      s.nodeCount === 11 && s.allNodesVis && s.allNodesHaveId && s.hasStart && s.hasEnd && s.hasComp,
      J(s)
    );
    t.check(
      'render (simple): 12 visible .edge-line elements with data-edge-id and 8 visible .edge-label pills',
      s.edgeCount === 12 && s.lineCount === 12 && s.allEdgesHaveId && s.allLinesVis && s.labelCount === 8 && s.allLabelsVis && s.allLabelsHaveId,
      J(s)
    );
    t.check(
      'render (simple): details shown, notes hidden by default, 3 colorKey items',
      s.detailsCount >= 5 && s.notesCount === 0 && s.colorKeyCount === 3,
      J(s)
    );
    checkNoErrors('render-simple');

    await t.open(complexPage);
    const c = await t.ev(`(() => {
      const vis = (el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      };
      const nodes = [...document.querySelectorAll('.st-node')];
      const edges = [...document.querySelectorAll('.st-edge')];
      const lines = edges.map((g) => g.querySelector('.edge-line')).filter(Boolean);
      const labels = [...document.querySelectorAll('.edge-label')];
      return {
        nodeCount: nodes.length,
        allNodesVis: nodes.length > 0 && nodes.every(vis),
        allNodesHaveId: nodes.every((el) => Boolean(el.dataset.nodeId)),
        edgeCount: edges.length,
        lineCount: lines.length,
        allEdgesHaveId: edges.every((el) => Boolean(el.dataset.edgeId)),
        allLinesVis: lines.length > 0 && lines.every((p) => {
          const cs = getComputedStyle(p);
          return cs.display !== 'none' && cs.visibility !== 'hidden' && p.getTotalLength() > 0;
        }),
        labelCount: labels.length,
        allLabelsVis: labels.length > 0 && labels.every(vis),
        allLabelsHaveId: labels.every((el) => Boolean(el.dataset.edgeId)),
        choices: document.querySelectorAll('.st-choice').length,
        bars: document.querySelectorAll('.st-bar').length,
        composites: document.querySelectorAll('.st-composite').length,
      };
    })()`);

    t.check(
      'render (complex): 20 visible .st-node elements including choice, fork/join bars, and nested composites',
      c.nodeCount === 20 && c.allNodesVis && c.allNodesHaveId && c.choices === 1 && c.bars === 2 && c.composites === 3,
      J(c)
    );
    t.check(
      'render (complex): 25 visible .edge-line elements and visible .edge-label pills with data-edge-id',
      c.edgeCount === 25 && c.lineCount === 25 && c.allEdgesHaveId && c.allLinesVis && c.labelCount >= 15 && c.allLabelsVis && c.allLabelsHaveId,
      J(c)
    );
    checkNoErrors('render-complex');
  });

  // ---------------------------------------------------------------------------
  // 2. codec
  // ---------------------------------------------------------------------------
  await t.section('codec', async () => {
    const checkPythonParity = (rawText, label) => {
      const py = `import sys, json
sys.path.insert(0, ${J(join(root, 'scripts'))})
from disk_format import from_disk, to_disk, with_readme, format_json
raw = sys.stdin.read()
d = json.loads(raw)
readme = d.pop('_readme', None)
out = to_disk('state', from_disk('state', d))
body_parity = format_json(out) == format_json({k: v for k, v in json.loads(raw).items() if k != '_readme'})
if readme is not None:
    out = with_readme(out, readme)
full_parity = format_json(out).strip() == raw.strip()
print('SAME' if (body_parity and full_parity) else f'DIFF body={body_parity} full={full_parity}\\n{format_json(out)[:500]}')`;
      const r = spawnSync('python3', ['-I', '-c', py], { input: rawText, encoding: 'utf8' });
      t.check(label, r.status === 0 && r.stdout.trim() === 'SAME', r.stderr || r.stdout);
    };

    await t.open(simplePage);
    const initialRaw = block(readFileSync(simplePage, 'utf8'));
    const savedRaw = await rawSaved();

    t.check(
      'codec: saving without edits writes byte-identical #diagram-data block',
      savedRaw.trim() === initialRaw.trim(),
      `len saved=${savedRaw.trim().length} init=${initialRaw.trim().length}`
    );
    checkPythonParity(savedRaw, 'codec: plugin.toDisk + formatJson matches Python state_to_disk + format_json (clean)');

    // Edit by adding a state so a generated s_<timestamp> id is renamed to a slug on save
    await openAddMenu();
    await t.clickOn('[data-add-kind="state"]');
    await t.settle();
    await closeAddMenu();

    const editedRaw = await rawSaved();
    const editedDoc = JSON.parse(editedRaw);
    const leaked = Object.keys(editedDoc).filter((k) => k.startsWith('_') && k !== '_readme');
    for (const listKey of ['states', 'transitions', 'notes']) {
      for (const obj of editedDoc[listKey] || []) {
        for (const k of Object.keys(obj || {})) {
          if (k.startsWith('_')) leaked.push(`${listKey}.${k}`);
        }
      }
    }
    const derivedLeaked = (editedDoc.states || []).some((s) => 'w' in s || 'h' in s || 'x' in s || 'y' in s)
      || (editedDoc.transitions || []).some((tr) => 'curve' in tr || 'points' in tr || 'labelBox' in tr || 'selfLoop' in tr);

    t.check(
      'codec: generated id renamed to new_state, layout has {x,y}, no runtime or derived keys leaked',
      leaked.length === 0 && !derivedLeaked && !!stateById(editedDoc, 'new_state') && !!editedDoc.layout?.new_state,
      `leaked=${leaked.join(',')} derived=${derivedLeaked}`
    );
    checkPythonParity(editedRaw, 'codec: edited #diagram-data matches Python state_to_disk + format_json');

    // Reload saved HTML and verify parity holds across reload
    const reloadHtml = join(work, 'state-reload.html');
    writeFileSync(
      reloadHtml,
      readFileSync(simplePage, 'utf8').replace(/(<script id="diagram-data" type="application\/json">)[\s\S]*?(<\/script>)/, (_, a, b) => a + editedRaw + b)
    );
    await t.open(reloadHtml);
    const reloadedRaw = await rawSaved();
    t.check('codec: reloading saved page reproduces identical #diagram-data block', reloadedRaw.trim() === editedRaw.trim());
    checkNoErrors('codec');
  });

  // ---------------------------------------------------------------------------
  // 3. edit
  // ---------------------------------------------------------------------------
  await t.section('edit', async () => {
    await t.open(simplePage);

    // 1. Add a new state via [data-add-kind="state"]
    const nodes0 = await count('.st-node');
    await openAddMenu();
    await t.clickOn('[data-add-kind="state"]');
    await t.settle();
    await closeAddMenu();
    const nodes1 = await count('.st-node');
    const addedSelText = await text('.st-node.selected .st-node-title');
    t.check(
      'edit: [data-add-kind="state"] adds and selects New State',
      nodes1 === nodes0 + 1 && addedSelText === 'New State' && (await unsaved()),
      `nodes ${nodes0}->${nodes1} sel=${addedSelText}`
    );
    await t.press('Escape');
    await t.settle();

    // 2. Toggle direction LR -> TB -> LR
    const dir0 = await t.ev(`({
      lr: document.querySelector('#opt-dir-group [data-dir="LR"]')?.getAttribute('aria-checked'),
      tb: document.querySelector('#opt-dir-group [data-dir="TB"]')?.getAttribute('aria-checked'),
      w: document.getElementById('st-canvas').offsetWidth,
      h: document.getElementById('st-canvas').offsetHeight
    })`);
    await t.clickOn('#opt-dir-group [data-dir="TB"]');
    await t.leaveDisplay();
    await t.settle();
    const dirTB = await t.ev(`({
      lr: document.querySelector('#opt-dir-group [data-dir="LR"]')?.getAttribute('aria-checked'),
      tb: document.querySelector('#opt-dir-group [data-dir="TB"]')?.getAttribute('aria-checked'),
      w: document.getElementById('st-canvas').offsetWidth,
      h: document.getElementById('st-canvas').offsetHeight
    })`);
    const savedTB = await saved();
    t.check(
      'edit: switching direction LR -> TB updates radio state, model, and canvas layout',
      dir0.lr === 'true' && dirTB.tb === 'true' && dirTB.lr === 'false' && savedTB.direction === 'TB' && (dirTB.w !== dir0.w || dirTB.h !== dir0.h),
      `${J(dir0)} -> ${J(dirTB)}`
    );

    await t.clickOn('#opt-dir-group [data-dir="LR"]');
    await t.leaveDisplay();
    await t.settle();
    const dirLR = await t.ev(`({
      lr: document.querySelector('#opt-dir-group [data-dir="LR"]')?.getAttribute('aria-checked'),
      tb: document.querySelector('#opt-dir-group [data-dir="TB"]')?.getAttribute('aria-checked')
    })`);
    const savedLR = await saved();
    t.check(
      'edit: switching direction TB -> LR restores LR',
      dirLR.lr === 'true' && dirLR.tb === 'false' && savedLR.direction === 'LR',
      J(dirLR)
    );

    // 3. Toggle Details switch
    const det0 = await count('.st-node-details');
    const detPressed0 = await t.ev(`document.getElementById('opt-show-details')?.getAttribute('aria-pressed')`);
    await t.clickOn('#opt-show-details');
    await t.leaveDisplay();
    await t.settle();
    const det1 = await count('.st-node-details');
    const detPressed1 = await t.ev(`document.getElementById('opt-show-details')?.getAttribute('aria-pressed')`);
    t.check(
      'edit: toggling Details off hides .st-node-details and updates aria-pressed',
      det0 >= 5 && detPressed0 === 'true' && det1 === 0 && detPressed1 === 'false' && (await saved()).showDetails === false,
      `det ${det0}->${det1} pressed ${detPressed0}->${detPressed1}`
    );

    await t.clickOn('#opt-show-details');
    await t.leaveDisplay();
    await t.settle();
    const det2 = await count('.st-node-details');
    const detPressed2 = await t.ev(`document.getElementById('opt-show-details')?.getAttribute('aria-pressed')`);
    t.check(
      'edit: toggling Details back on restores .st-node-details',
      det2 === det0 && detPressed2 === 'true' && (await saved()).showDetails === true,
      `det=${det2} pressed=${detPressed2}`
    );

    // 4. Toggle Notes switch
    const notes0 = await count('#st-notes .note');
    const notesPressed0 = await t.ev(`document.getElementById('opt-show-notes')?.getAttribute('aria-pressed')`);
    await t.clickOn('#opt-show-notes');
    await t.leaveDisplay();
    await t.settle();
    const notes1 = await count('#st-notes .note');
    const notesPressed1 = await t.ev(`document.getElementById('opt-show-notes')?.getAttribute('aria-pressed')`);
    t.check(
      'edit: toggling Notes on shows all note cards and sets aria-pressed="true"',
      notes0 === 0 && notesPressed0 === 'false' && notes1 === 2 && notesPressed1 === 'true' && (await saved()).showNotes === true,
      `notes ${notes0}->${notes1} pressed ${notesPressed0}->${notesPressed1}`
    );

    await t.clickOn('#opt-show-notes');
    await t.leaveDisplay();
    await t.settle();
    const notes2 = await count('#st-notes .note');
    t.check(
      'edit: toggling Notes off hides note cards again',
      notes2 === 0 && (await saved()).showNotes === false,
      `notes=${notes2}`
    );

    // 5. Collapse and expand composite state via .chevron
    const chevSel = `${nodeSel('fulfillment')} .chevron`;
    await t.clickOn(chevSel);
    await t.settle();
    const collapsedState = await t.ev(`({
      hasCls: document.querySelector('.st-node[data-node-id="fulfillment"]')?.classList.contains('is-collapsed'),
      expanded: document.querySelector('.st-node[data-node-id="fulfillment"] .chevron')?.getAttribute('aria-expanded'),
      paidShown: !!document.querySelector('.st-node[data-node-id="paid"]'),
      summary: (document.querySelector('.st-node[data-node-id="fulfillment"] .frame-summary')?.textContent || '').trim()
    })`);
    t.check(
      'edit: clicking composite .chevron collapses it and hides inner states',
      collapsedState.hasCls && collapsedState.expanded === 'false' && !collapsedState.paidShown && collapsedState.summary.length > 0 && stateById(await saved(), 'fulfillment').collapsed === true,
      J(collapsedState)
    );

    await t.clickOn(chevSel);
    await t.settle();
    const expandedState = await t.ev(`({
      hasCls: document.querySelector('.st-node[data-node-id="fulfillment"]')?.classList.contains('is-collapsed'),
      expanded: document.querySelector('.st-node[data-node-id="fulfillment"] .chevron')?.getAttribute('aria-expanded'),
      paidShown: !!document.querySelector('.st-node[data-node-id="paid"]')
    })`);
    t.check(
      'edit: clicking composite .chevron again expands it and restores inner states',
      !expandedState.hasCls && expandedState.expanded === 'true' && expandedState.paidShown && stateById(await saved(), 'fulfillment').collapsed === false,
      J(expandedState)
    );

    // 6. Undo / Redo across all edits back to clean initial state
    // Edits so far (9 total):
    // 1: add state, 2: dir TB, 3: dir LR, 4: details off, 5: details on, 6: notes on, 7: notes off, 8: collapse, 9: expand
    await undo();
    t.check('edit: undo 1 re-collapses composite state', stateById(await saved(), 'fulfillment').collapsed === true && !(await present(nodeSel('paid'))));
    await undo();
    t.check('edit: undo 2 expands composite state back', stateById(await saved(), 'fulfillment').collapsed === false && (await present(nodeSel('paid'))));

    await undo(); // notes off -> notes on
    t.check('edit: undo 3 restores Notes on', (await count('#st-notes .note')) === 2);
    await undo(); // notes on -> notes off
    await undo(); // details on -> details off
    t.check('edit: undo 5 restores Details off', (await count('.st-node-details')) === 0);
    await undo(); // details off -> details on
    await undo(); // dir LR -> dir TB
    t.check('edit: undo 7 restores TB direction', (await saved()).direction === 'TB');
    await undo(); // dir TB -> dir LR
    await undo(); // add state -> removed
    t.check(
      'edit: undo all the way restores initial 11 states, LR direction, and disables Undo',
      (await count('.st-node')) === nodes0 && (await saved()).direction === 'LR' && (await undoDisabled()) && !(await redoDisabled()),
      `nodes=${await count('.st-node')} undoDis=${await undoDisabled()}`
    );

    // Redo all 9 steps and verify final state matches
    for (let i = 0; i < 9; i++) await redo();
    t.check(
      'edit: redo all restores New State, LR direction, details on, notes off, expanded composite, and disables Redo',
      (await count('.st-node')) === nodes0 + 1 && (await count('.st-node-details')) === det0 && (await count('#st-notes .note')) === 0 && (await present(nodeSel('paid'))) && (await redoDisabled()),
      `nodes=${await count('.st-node')} redoDis=${await redoDisabled()}`
    );

    checkNoErrors('edit');

    // 7. Palette drag-to-add (state onto canvas, state into expanded composite, note onto state, free note, Escape cancel)
    await t.open(simplePage);

    const nodesDrag0 = await count('.st-node');
    const dropSpot = await t.ev(`(() => {
      const vp = document.getElementById('viewport').getBoundingClientRect();
      return { x: Math.round(vp.left + vp.width * 0.78), y: Math.round(vp.top + vp.height * 0.25) };
    })()`);
    await openAddMenu();
    const stateTile = await t.at('[data-add-kind="state"]');
    await t.mouse('mouseMoved', stateTile.x, stateTile.y);
    await t.mouse('mousePressed', stateTile.x, stateTile.y, { button: 'left', buttons: 1, clickCount: 1 });
    await t.mouse('mouseMoved', stateTile.x + 20, stateTile.y - 30, { button: 'left', buttons: 1 });
    await t.mouse('mouseMoved', dropSpot.x, dropSpot.y, { button: 'left', buttons: 1 });
    const midStateDrag = await t.ev(`({
      popOpen: !!document.querySelector('#state-pop')?.closest('.open'),
      bodyDragging: document.body.classList.contains('palette-dragging'),
      ghostVis: !!document.querySelector('.st-ghost:not(.off-target)')
    })`);
    await t.mouse('mouseReleased', dropSpot.x, dropSpot.y, { button: 'left', buttons: 0, clickCount: 1 });
    await t.settle();

    const afterStateDrop = await t.ev(`(() => {
      const selEl = document.querySelector('.st-node.selected');
      const r = selEl ? selEl.getBoundingClientRect() : null;
      return {
        nodes: document.querySelectorAll('.st-node').length,
        title: selEl?.querySelector('.st-node-title')?.textContent || '',
        cx: r ? Math.round(r.left + r.width / 2) : null,
        cy: r ? Math.round(r.top + r.height / 2) : null,
        ghostLeft: !!document.querySelector('.st-ghost'),
        bodyDragging: document.body.classList.contains('palette-dragging'),
        dropTargetLeft: !!document.querySelector('.st-drop-target')
      };
    })()`);
    t.check(
      'edit: dragging [data-add-kind="state"] closes popover, shows ghost, and drops one New State at exact pointer spot',
      !midStateDrag.popOpen && midStateDrag.bodyDragging && midStateDrag.ghostVis
        && afterStateDrop.nodes === nodesDrag0 + 1
        && afterStateDrop.title === 'New State'
        && Math.abs(afterStateDrop.cx - dropSpot.x) <= 4
        && Math.abs(afterStateDrop.cy - dropSpot.y) <= 4
        && !afterStateDrop.ghostLeft && !afterStateDrop.bodyDragging && !afterStateDrop.dropTargetLeft
        && (await unsaved()),
      `${J(midStateDrag)} -> ${J(afterStateDrop)}`
    );

    // Drag a choice pseudostate into expanded composite `fulfillment`
    const compPoint = await t.ev(`(() => {
      const r = document.querySelector('.st-node[data-node-id="fulfillment"]').getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.5), y: Math.round(r.top + r.height - 16) };
    })()`);
    await openAddMenu();
    const choiceTile = await t.at('[data-add-kind="choice"]');
    await t.mouse('mouseMoved', choiceTile.x, choiceTile.y);
    await t.mouse('mousePressed', choiceTile.x, choiceTile.y, { button: 'left', buttons: 1, clickCount: 1 });
    await t.mouse('mouseMoved', choiceTile.x + 20, choiceTile.y - 30, { button: 'left', buttons: 1 });
    await t.mouse('mouseMoved', compPoint.x, compPoint.y, { button: 'left', buttons: 1 });
    const compLit = await t.ev(`document.querySelector('.st-node[data-node-id="fulfillment"]')?.classList.contains('st-drop-target')`);
    await t.mouse('mouseReleased', compPoint.x, compPoint.y, { button: 'left', buttons: 0, clickCount: 1 });
    await t.settle();
    const afterCompDrop = await saved();
    const addedChoice = (afterCompDrop.states || []).find((s) => s.kind === 'choice');
    t.check(
      'edit: dragging [data-add-kind="choice"] over expanded composite highlights .st-drop-target and drops child inside composite',
      compLit === true && !!addedChoice && addedChoice.parent === 'fulfillment' && (await count('.st-node')) === nodesDrag0 + 2,
      J({ compLit, addedChoice })
    );

    // Drag [data-add-kind="note"] onto state `draft` -> creates a linked note
    const draftPt = await t.at(nodeSel('draft'));
    await openAddMenu();
    const noteTile = await t.at('[data-add-kind="note"]');
    await t.mouse('mouseMoved', noteTile.x, noteTile.y);
    await t.mouse('mousePressed', noteTile.x, noteTile.y, { button: 'left', buttons: 1, clickCount: 1 });
    await t.mouse('mouseMoved', noteTile.x + 20, noteTile.y - 30, { button: 'left', buttons: 1 });
    await t.mouse('mouseMoved', draftPt.x, draftPt.y, { button: 'left', buttons: 1 });
    const noteTargetLit = await t.ev(`!!document.querySelector('.st-ghost') && document.querySelector('.st-node[data-node-id="draft"]')?.classList.contains('st-drop-target')`);
    await t.mouse('mouseReleased', draftPt.x, draftPt.y, { button: 'left', buttons: 0, clickCount: 1 });
    await t.settle();
    await t.press('Escape');
    await t.settle();

    const afterNoteDrop = await saved();
    const draftNotes = (afterNoteDrop.notes || []).filter((n) => Array.isArray(n.states) && n.states.includes('draft'));
    t.check(
      'edit: dragging [data-add-kind="note"] onto a state highlights it and creates a linked note',
      noteTargetLit === true && draftNotes.length === 1 && (await count('#st-notes .note')) === 3 && !(await present('.st-drop-target')),
      J({ noteTargetLit, draftNotes, domNotes: await count('#st-notes .note') })
    );

    // Drag [data-add-kind="note"] onto blank canvas -> creates a free note with states: [] and pos: { x, y }
    const freeSpot = { x: dropSpot.x, y: dropSpot.y + 120 };
    await openAddMenu();
    const noteTile2 = await t.at('[data-add-kind="note"]');
    await t.mouse('mouseMoved', noteTile2.x, noteTile2.y);
    await t.mouse('mousePressed', noteTile2.x, noteTile2.y, { button: 'left', buttons: 1, clickCount: 1 });
    await t.mouse('mouseMoved', noteTile2.x + 20, noteTile2.y - 30, { button: 'left', buttons: 1 });
    await t.mouse('mouseMoved', freeSpot.x, freeSpot.y, { button: 'left', buttons: 1 });
    await t.mouse('mouseReleased', freeSpot.x, freeSpot.y, { button: 'left', buttons: 0, clickCount: 1 });
    await t.settle();
    await t.press('Escape');
    await t.settle();

    const afterFreeNote = await saved();
    const freeNotes = (afterFreeNote.notes || []).filter((n) => Array.isArray(n.states) && n.states.length === 0 && Number.isFinite(n.pos?.x) && Number.isFinite(n.pos?.y));
    t.check(
      'edit: dragging [data-add-kind="note"] onto blank canvas creates a free note with pos {x, y}',
      freeNotes.length === 1 && (await count('#st-notes .note')) === 4,
      J({ freeNotes, allNotes: afterFreeNote.notes, freeSpot })
    );

    // Pressing Escape cancels an active palette drag without adding a state
    const nodesBeforeEsc = await count('.st-node');
    await openAddMenu();
    const stateTile2 = await t.at('[data-add-kind="state"]');
    await t.mouse('mouseMoved', stateTile2.x, stateTile2.y);
    await t.mouse('mousePressed', stateTile2.x, stateTile2.y, { button: 'left', buttons: 1, clickCount: 1 });
    await t.mouse('mouseMoved', dropSpot.x, dropSpot.y, { button: 'left', buttons: 1 });
    const hasGhostBeforeEsc = await present('.st-ghost');
    await t.press('Escape');
    await t.mouse('mouseReleased', dropSpot.x, dropSpot.y, { button: 'left', buttons: 0, clickCount: 1 });
    await t.settle();
    t.check(
      'edit: Escape cancels active palette drag cleanly without adding an item',
      hasGhostBeforeEsc && !(await present('.st-ghost')) && !(await t.ev(`document.body.classList.contains('palette-dragging')`)) && (await count('.st-node')) === nodesBeforeEsc
    );

    checkNoErrors('edit-drag');
  });

  // ---------------------------------------------------------------------------
  // 4. mermaid
  // ---------------------------------------------------------------------------
  await t.section('mermaid', async () => {
    // Stub clipboard before opening page so Copy as Mermaid works in headless Chrome
    const { identifier: clipId } = await t.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__clip = [];
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: { writeText: (s) => { window.__clip.push(s); return Promise.resolve(); } }
        });`
    });
    try {
      await t.open(simplePage);

      const copyMermaid = async () => {
        await t.ev(`window.__clip = []; document.getElementById('btn-more').click()`);
        await t.clickOn('#more-menu [data-copy="mermaid"]');
        await sleep(150);
        return t.ev(`window.__clip[0] || ''`);
      };

      const mmd1 = await copyMermaid();
      t.check(
        'mermaid: plugin.toMermaid produces stateDiagram-v2 with composite block, transitions, and notes',
        /^stateDiagram-v2$/m.test(mmd1)
          && /state\s+"Fulfillment"\s+as\s+fulfillment\s*\{/.test(mmd1)
          && /draft\s+-->\s+pending_payment\s*:\s*checkout/.test(mmd1)
          && /note\s+right\s+of\s+pending_payment/.test(mmd1),
        mmd1.slice(0, 400)
      );

      // Direct module parity check for fromMermaid warnings === 0
      const io = loadMermaidIO('state');
      const parsed = io.fromMermaid(mmd1);
      t.check(
        'mermaid: plugin.fromMermaid round-trips states, transitions, composite blocks, and notes with zero warnings',
        parsed.warnings.length === 0
          && (parsed.data.states || []).length === 11
          && (parsed.data.transitions || []).length === 12
          && (parsed.data.states || []).some((s) => s.id === 'fulfillment' && s.kind === 'composite')
          && (parsed.data.states || []).some((s) => s.id === 'paid' && s.parent === 'fulfillment')
          && (parsed.data.notes || []).length === 2,
        J({ warnings: parsed.warnings, infos: parsed.infos, counts: [parsed.data.states?.length, parsed.data.transitions?.length, parsed.data.notes?.length] })
      );

      // UI round-trip via #btn-import-mermaid
      await t.clickOn('#btn-more'); await t.clickOn('#more-menu [data-more="import"]');
      await sleep(100);
      await t.ev(`document.querySelector('.confirm-field').focus()`);
      await t.type(mmd1);
      await t.clickOn('.confirm-ok');
      await t.settle();

      const importPopupState = await t.ev(`({
        hasConfirm: !!document.querySelector('.confirm'),
        err: document.querySelector('.confirm-error')?.hidden === false ? document.querySelector('.confirm-error').textContent : '',
        notes: [...document.querySelectorAll('.confirm-list li')].map((li) => li.textContent)
      })`);
      t.check(
        'mermaid: UI Import Mermaid succeeds with zero warnings/errors and closes modal',
        !importPopupState.hasConfirm && !importPopupState.err && importPopupState.notes.length === 0,
        J(importPopupState)
      );

      const mmd2 = await copyMermaid();
      t.check('mermaid: Copy as Mermaid after import matches original Mermaid text', mmd2 === mmd1, `${mmd1.length} vs ${mmd2.length}`);

      const docAfterImport = await saved();
      t.check(
        'mermaid: round-tripped model preserves all 11 states, 12 transitions, composite nesting, and 2 notes',
        docAfterImport.states.length === 11
          && docAfterImport.transitions.length === 12
          && stateById(docAfterImport, 'fulfillment')?.kind === 'composite'
          && stateById(docAfterImport, 'paid')?.parent === 'fulfillment'
          && docAfterImport.notes.length === 2,
        J({ s: docAfterImport.states.length, t: docAfterImport.transitions.length, n: docAfterImport.notes.length })
      );

      // Also verify complex diagram toMermaid / fromMermaid round-trip via mermaid_io (choices, fork, join, nested composites)
      const complexDoc = JSON.parse(readFileSync(join(root, 'dev/examples/example-state-complex.json'), 'utf8'));
      const mmdComplex = io.toMermaid(complexDoc, { palette: defaultPalette() });
      const parsedComplex = io.fromMermaid(mmdComplex);
      t.check(
        'mermaid (complex): round-trips choice, fork, join, nested composites, and 4 notes with zero warnings',
        /^stateDiagram-v2$/m.test(mmdComplex)
          && parsedComplex.warnings.length === 0
          && parsedComplex.data.states.length === 20
          && parsedComplex.data.transitions.length === 25
          && parsedComplex.data.notes.length === 4,
        J({ warnings: parsedComplex.warnings, s: parsedComplex.data.states.length, t: parsedComplex.data.transitions.length, n: parsedComplex.data.notes.length })
      );
      checkNoErrors('mermaid');
    } finally {
      await t.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: clipId });
    }
  });

  // ---------------------------------------------------------------------------
  // 5. walkthrough
  // ---------------------------------------------------------------------------
  await t.section('walkthrough', async () => {
    await t.open(simplePage);

    // Collapse `fulfillment` composite before entering walk-through so we can test auto-expand + restore
    await t.clickOn(`${nodeSel('fulfillment')} .chevron`);
    await t.settle();
    t.check(
      'walkthrough setup: fulfillment composite collapsed and global showNotes is false',
      (await present(`${nodeSel('fulfillment')}.is-collapsed`)) && !(await present(nodeSel('paid')))
        && (await t.ev(`document.getElementById('opt-show-notes').getAttribute('aria-pressed')`)) === 'false'
        && (await count('#st-notes .note')) === 0
    );

    // Click #btn-walkthrough
    await t.clickOn('#btn-walkthrough');
    await t.settle();

    const wtStart = await t.ev(`(() => {
      const bar = document.getElementById('st-wt-bar');
      const hint = document.getElementById('st-hint');
      const r = bar.getBoundingClientRect();
      return {
        bodyCls: document.body.classList.contains('st-walkthrough'),
        pressed: document.getElementById('btn-walkthrough')?.getAttribute('aria-pressed'),
        barVisible: !bar.hidden && getComputedStyle(bar).display !== 'none' && r.width > 0 && r.height > 0,
        hintHidden: !!hint && hint.hidden && getComputedStyle(hint).display === 'none',
        stepText: (document.querySelector('#st-wt-trail .st-wt-step')?.textContent || '').trim(),
        chipCount: document.querySelectorAll('#st-wt-trail .st-wt-chip').length,
        titles: [
          document.getElementById('st-wt-back')?.getAttribute('title'),
          document.getElementById('st-wt-reset')?.getAttribute('title'),
          document.getElementById('st-wt-exit')?.getAttribute('title'),
        ],
        activeIds: [...document.querySelectorAll('.st-node.st-wt-active')].map((e) => e.dataset.nodeId),
        visitedNodeIds: [...document.querySelectorAll('.st-node.st-wt-visited')].map((e) => e.dataset.nodeId).sort(),
        visitedEdgeIds: [...document.querySelectorAll('.st-edge.st-wt-visited')].map((e) => e.dataset.edgeId).sort(),
        optEdgeIds: [...document.querySelectorAll('.st-edge.st-wt-option')].map((e) => e.dataset.edgeId).sort(),
        optPillIds: [...document.querySelectorAll('.st-edge-label.st-wt-option')].map((e) => e.dataset.edgeId).sort(),
        backDisabled: document.getElementById('st-wt-back')?.disabled
      };
    })()`);

    t.check(
      'walkthrough: #btn-walkthrough opens compact #st-wt-bar with Step 1, hides #st-hint, lights .st-wt-active, .st-wt-visited, and .st-wt-option',
      wtStart.bodyCls && wtStart.pressed === 'true' && wtStart.barVisible && wtStart.hintHidden
        && wtStart.stepText === 'Step 1' && wtStart.chipCount === 0
        && J(wtStart.titles) === J(['Back (Backspace)', 'Reset (R)', 'Exit (Esc)'])
        && J(wtStart.activeIds) === J(['draft'])
        && J(wtStart.visitedNodeIds) === J(['start'])
        && J(wtStart.visitedEdgeIds) === J(['t1'])
        && J(wtStart.optEdgeIds) === J(['t2', 't3'])
        && J(wtStart.optPillIds) === J(['t2', 't3'])
        && wtStart.backDisabled === true,
      J(wtStart)
    );

    // Step via '1' key (t2: draft -> draft self-loop) advances step counter and marks t2 visited
    await t.press('1');
    await t.settle();
    const afterKey1 = await t.ev(`({
      hintHidden: !!document.getElementById('st-hint')?.hidden,
      stepText: (document.querySelector('#st-wt-trail .st-wt-step')?.textContent || '').trim(),
      visitedEdgeIds: [...document.querySelectorAll('.st-edge.st-wt-visited')].map((e) => e.dataset.edgeId).sort(),
      visitedPillIds: [...document.querySelectorAll('.st-edge-label.st-wt-visited')].map((e) => e.dataset.edgeId).sort(),
      backDisabled: document.getElementById('st-wt-back')?.disabled
    })`);
    t.check(
      'walkthrough: pressing "1" steps transition, advances step count to Step 2, keeps #st-hint hidden, and marks t2 visited',
      afterKey1.hintHidden && afterKey1.stepText === 'Step 2'
        && J(afterKey1.visitedEdgeIds) === J(['t1', 't2'])
        && J(afterKey1.visitedPillIds) === J(['t2'])
        && afterKey1.backDisabled === false,
      J(afterKey1)
    );

    // Step via click (clicking .st-edge-label[data-edge-id="t3"] -> pending_payment)
    await t.clickOn('.st-edge-label[data-edge-id="t3"]');
    await t.settle();
    const atPending = await t.ev(`(() => {
      const note = document.querySelector('#st-notes .note.st-wt-note[data-note-id="n1"]');
      const nr = note ? note.getBoundingClientRect() : null;
      const ncs = note ? getComputedStyle(note) : null;
      return {
        hintHidden: !!document.getElementById('st-hint')?.hidden,
        stepText: (document.querySelector('#st-wt-trail .st-wt-step')?.textContent || '').trim(),
        activeIds: [...document.querySelectorAll('.st-node.st-wt-active')].map((e) => e.dataset.nodeId),
        visitedNodeIds: [...document.querySelectorAll('.st-node.st-wt-visited')].map((e) => e.dataset.nodeId).sort(),
        visitedEdgeIds: [...document.querySelectorAll('.st-edge.st-wt-visited')].map((e) => e.dataset.edgeId).sort(),
        visitedPillIds: [...document.querySelectorAll('.st-edge-label.st-wt-visited')].map((e) => e.dataset.edgeId).sort(),
        optEdgeIds: [...document.querySelectorAll('.st-edge.st-wt-option')].map((e) => e.dataset.edgeId).sort(),
        showNotesPressed: document.getElementById('opt-show-notes')?.getAttribute('aria-pressed'),
        wtNoteCount: document.querySelectorAll('#st-notes .note.st-wt-note').length,
        n1Visible: !!note && ncs.display !== 'none' && ncs.visibility !== 'hidden' && nr.width > 0 && nr.height > 0,
        n1Text: note ? (note.querySelector('.note-text')?.textContent || '').trim() : ''
      };
    })()`);
    t.check(
      'walkthrough: clicking transition advances to pending_payment (Step 3), marks visited path, keeps #st-hint hidden, and shows per-step .st-wt-note',
      atPending.hintHidden && atPending.stepText === 'Step 3'
        && J(atPending.activeIds) === J(['pending_payment'])
        && J(atPending.visitedNodeIds) === J(['draft', 'start'])
        && J(atPending.visitedEdgeIds) === J(['t1', 't2', 't3'])
        && J(atPending.visitedPillIds) === J(['t2', 't3'])
        && J(atPending.optEdgeIds) === J(['t4', 't5'])
        && atPending.showNotesPressed === 'false'
        && atPending.wtNoteCount === 1
        && atPending.n1Visible
        && atPending.n1Text.includes('15 minutes'),
      J(atPending)
    );

    // Enter collapsed composite state (t4 -> fulfillment -> auto-expands & lands on inner state `paid`)
    await t.press('1');
    await t.settle();
    const inComposite = await t.ev(`(() => {
      const comp = document.querySelector('.st-node[data-node-id="fulfillment"]');
      const n2 = document.querySelector('#st-notes .note.st-wt-note[data-note-id="n2"]');
      const n2cs = n2 ? getComputedStyle(n2) : null;
      const n2r = n2 ? n2.getBoundingClientRect() : null;
      return {
        hintHidden: !!document.getElementById('st-hint')?.hidden,
        stepText: (document.querySelector('#st-wt-trail .st-wt-step')?.textContent || '').trim(),
        compCollapsed: comp ? comp.classList.contains('is-collapsed') : null,
        activeIds: [...document.querySelectorAll('.st-node.st-wt-active')].map((e) => e.dataset.nodeId),
        visitedNodeIds: [...document.querySelectorAll('.st-node.st-wt-visited')].map((e) => e.dataset.nodeId).sort(),
        visitedEdgeIds: [...document.querySelectorAll('.st-edge.st-wt-visited')].map((e) => e.dataset.edgeId).sort(),
        n1Present: !!document.querySelector('#st-notes .note[data-note-id="n1"]'),
        n2Visible: !!n2 && n2cs.display !== 'none' && n2r.width > 0 && n2r.height > 0,
        optEdgeIds: [...document.querySelectorAll('.st-edge.st-wt-option')].map((e) => e.dataset.edgeId).sort()
      };
    })()`);
    t.check(
      'walkthrough: entering collapsed composite auto-expands it, lands on paid (Step 4), marks visited nodes/edges, and reveals paid note n2',
      inComposite.hintHidden && inComposite.stepText === 'Step 4'
        && inComposite.compCollapsed === false
        && J(inComposite.activeIds) === J(['paid'])
        && J(inComposite.visitedNodeIds) === J(['draft', 'ful_start', 'fulfillment', 'pending_payment', 'start'])
        && J(inComposite.visitedEdgeIds) === J(['t1', 't2', 't3', 't4', 't6'])
        && !inComposite.n1Present
        && inComposite.n2Visible
        && J(inComposite.optEdgeIds) === J(['t10', 't7']),
      J(inComposite)
    );

    // #st-wt-back steps back to pending_payment and clears composite visited classes
    await t.clickOn('#st-wt-back');
    await t.settle();
    const afterBack = await t.ev(`({
      hintHidden: !!document.getElementById('st-hint')?.hidden,
      stepText: (document.querySelector('#st-wt-trail .st-wt-step')?.textContent || '').trim(),
      activeIds: [...document.querySelectorAll('.st-node.st-wt-active')].map((e) => e.dataset.nodeId),
      visitedNodeIds: [...document.querySelectorAll('.st-node.st-wt-visited')].map((e) => e.dataset.nodeId).sort(),
      visitedEdgeIds: [...document.querySelectorAll('.st-edge.st-wt-visited')].map((e) => e.dataset.edgeId).sort(),
      n1Visible: !!document.querySelector('#st-notes .note.st-wt-note[data-note-id="n1"]')
    })`);
    t.check(
      'walkthrough: #st-wt-back returns to pending_payment (Step 3), clears composite visited state, and restores note n1',
      afterBack.hintHidden && afterBack.stepText === 'Step 3'
        && J(afterBack.activeIds) === J(['pending_payment'])
        && J(afterBack.visitedNodeIds) === J(['draft', 'start'])
        && J(afterBack.visitedEdgeIds) === J(['t1', 't2', 't3'])
        && afterBack.n1Visible,
      J(afterBack)
    );

    // Step back into composite then test #st-wt-reset
    await t.press('1');
    await t.settle();
    await t.clickOn('#st-wt-reset');
    await t.settle();
    const afterReset = await t.ev(`({
      hintHidden: !!document.getElementById('st-hint')?.hidden,
      stepText: (document.querySelector('#st-wt-trail .st-wt-step')?.textContent || '').trim(),
      activeIds: [...document.querySelectorAll('.st-node.st-wt-active')].map((e) => e.dataset.nodeId),
      visitedNodeIds: [...document.querySelectorAll('.st-node.st-wt-visited')].map((e) => e.dataset.nodeId).sort(),
      visitedEdgeIds: [...document.querySelectorAll('.st-edge.st-wt-visited')].map((e) => e.dataset.edgeId).sort(),
      compCollapsed: document.querySelector('.st-node[data-node-id="fulfillment"]')?.classList.contains('is-collapsed'),
      backDisabled: document.getElementById('st-wt-back')?.disabled
    })`);
    t.check(
      'walkthrough: #st-wt-reset resets to Step 1 (draft), clears later visited highlights, and re-collapses temp-expanded composite',
      afterReset.hintHidden && afterReset.stepText === 'Step 1'
        && J(afterReset.activeIds) === J(['draft'])
        && J(afterReset.visitedNodeIds) === J(['start'])
        && J(afterReset.visitedEdgeIds) === J(['t1'])
        && afterReset.compCollapsed === true
        && afterReset.backDisabled === true,
      J(afterReset)
    );

    // Step into composite again, then press Escape to exit cleanly and restore collapsed state
    await t.press('2');
    await t.settle();
    await t.press('1');
    await t.settle();
    t.check(
      'walkthrough: composite is expanded before Escape exit',
      !(await present(`${nodeSel('fulfillment')}.is-collapsed`)) && (await present(`${nodeSel('paid')}.st-wt-active`))
    );

    await t.press('Escape');
    await t.settle();
    const afterEsc = await t.ev(`({
      bodyCls: document.body.classList.contains('st-walkthrough'),
      pressed: document.getElementById('btn-walkthrough')?.getAttribute('aria-pressed'),
      barHidden: document.getElementById('st-wt-bar')?.hidden,
      hintHidden: !!document.getElementById('st-hint')?.hidden,
      wtActiveCount: document.querySelectorAll('.st-wt-active').length,
      wtOptionCount: document.querySelectorAll('.st-wt-option').length,
      wtVisitedCount: document.querySelectorAll('.st-wt-visited').length,
      wtNoteCount: document.querySelectorAll('.st-wt-note').length,
      compCollapsed: document.querySelector('.st-node[data-node-id="fulfillment"]')?.classList.contains('is-collapsed'),
      paidPresent: !!document.querySelector('.st-node[data-node-id="paid"]')
    })`);
    t.check(
      'walkthrough: Escape exits cleanly, hides #st-wt-bar and #st-hint, clears all walkthrough classes including .st-wt-visited, and restores collapsed state',
      !afterEsc.bodyCls
        && afterEsc.pressed === 'false'
        && afterEsc.barHidden === true
        && afterEsc.hintHidden === true
        && afterEsc.wtActiveCount === 0
        && afterEsc.wtOptionCount === 0
        && afterEsc.wtVisitedCount === 0
        && afterEsc.wtNoteCount === 0
        && afterEsc.compCollapsed === true
        && !afterEsc.paidPresent,
      J(afterEsc)
    );

    checkNoErrors('walkthrough');
  });

  t.check('no errors in the whole run', t.errors.length === 0, t.errors.join(' | '));
} catch (err) {
  console.error('[ERROR]', err.stack || err.message);
  code = 1;
} finally {
  await t.close();
  try { rmSync(work, { recursive: true, force: true }); } catch { /* temp dir */ }
}
process.exit(code || t.finish());
