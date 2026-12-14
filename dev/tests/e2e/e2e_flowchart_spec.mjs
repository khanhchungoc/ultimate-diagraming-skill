// Interaction test for Flowchart Spec Mode (replaces floating flowchart notes):
//   - closed by default on load (#spec-sidebar hidden, #btn-spec aria-pressed="false" with count badge)
//   - opening via #btn-spec and via clicking a step's .note-badge
//   - switching between "This step" (#spec-tab-step) and "All steps" (#spec-tab-all)
//   - editing Markdown text and editing a decision matrix table cell + "+ Row" in Tier 2 editor
//   - save round-trip (toDisk preserves edited specs cleanly with zero console errors)
//   - presentation mode renders Spec Mode read-only
//   - legacy note-migrated flowchart (optional --legacy) opens cleanly with specs
//
//   node dev/tests/e2e/e2e_flowchart_spec.mjs --browser <chrome> --page <playground.html> [--legacy <example.html>]
// Exit codes: 0 all passed, 1 setup error, 2 a check failed.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argOf, launch, sleep } from './cdp.mjs';

const browser = argOf('browser');
const page = argOf('page');
const legacyPage = argOf('legacy');
if (!browser || !page) {
  console.error('usage: --browser <chrome> --page <flowchart.html> [--legacy <example-flowchart.html>]');
  process.exit(1);
}

const t = await launch(browser).catch((e) => { console.error('[ERROR]', e.message); process.exit(1); });
const dlDir = mkdtempSync(join(tmpdir(), 'e2e_fc_spec_'));
let code = 0;

try {
  await t.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir });

  const saveDownload = async () => {
    readdirSync(dlDir).forEach((f) => rmSync(join(dlDir, f), { force: true }));
    await t.press('s', { modifiers: 2 });
    for (let i = 0; i < 30; i++) {
      if (await t.ev(`(() => { const b = document.querySelector('#save-modal[open] button[value="continue"]'); if (!b) return false; b.click(); return true; })()`)) break;
      await sleep(80);
    }
    for (let i = 0; i < 60; i++) {
      const f = readdirSync(dlDir).find((n) => n.endsWith('.html'));
      if (f) {
        await sleep(150);
        return join(dlDir, f);
      }
      await sleep(80);
    }
    return null;
  };

  // 1. Closed by default on load, no floating notes, count badge reflects documented sections
  await t.open(page);
  const loadState = await t.ev(`(() => {
    const sb = document.getElementById('spec-sidebar');
    const btn = document.getElementById('btn-spec');
    const cnt = btn && btn.querySelector('.btn-count');
    return {
      sidebarHidden: !!sb && sb.hidden && !sb.classList.contains('is-open'),
      pressed: btn ? btn.getAttribute('aria-pressed') : null,
      countVisible: !!cnt && !cnt.hidden,
      countText: cnt ? cnt.textContent.trim() : '',
      noFloatingNotes: !document.getElementById('btn-notes') && !document.getElementById('btn-add-note') && document.querySelectorAll('.note').length === 0,
    };
  })()`);
  t.check('closed by default on load with #btn-spec aria-pressed="false", count badge, and no floating notes',
    loadState.sidebarHidden && loadState.pressed === 'false' && loadState.countVisible && Number(loadState.countText) >= 3 && loadState.noFloatingNotes,
    JSON.stringify(loadState));

  // 2. Opening and closing via #btn-spec
  await t.clickOn('#btn-spec');
  await sleep(120);
  const openOverview = await t.ev(`(() => {
    const sb = document.getElementById('spec-sidebar');
    const btn = document.getElementById('btn-spec');
    const tabStep = document.getElementById('spec-tab-step');
    const tabAll = document.getElementById('spec-tab-all');
    const ov = document.querySelector('#spec-body .spec-card[data-spec-key="_overview"]');
    const jumps = document.querySelectorAll('#spec-body .spec-jump-item').length;
    return {
      open: !!sb && !sb.hidden && sb.classList.contains('is-open'),
      pressed: btn.getAttribute('aria-pressed'),
      stepSelected: tabStep.getAttribute('aria-selected'),
      allSelected: tabAll.getAttribute('aria-selected'),
      hasOverview: !!ov,
      jumps,
    };
  })()`);
  t.check('clicking #btn-spec opens Spec Mode on "This step" with diagram overview and documented steps list',
    openOverview.open && openOverview.pressed === 'true' && openOverview.stepSelected === 'true' && openOverview.allSelected === 'false'
      && openOverview.hasOverview && openOverview.jumps >= 2,
    JSON.stringify(openOverview));

  await t.clickOn('#spec-close');
  await sleep(280);
  t.check('clicking #spec-close closes Spec Mode and resets aria-pressed',
    await t.ev(`document.getElementById('spec-sidebar').hidden && document.getElementById('btn-spec').getAttribute('aria-pressed') === 'false'`));

  // 3. Opening via clicking a step's .note-badge
  const badgeStep = await t.ev(`document.querySelector('.flow-node:has(.note-badge)')?.dataset.nodeId || ''`);
  t.check('at least one step shows a .note-badge on the canvas', !!badgeStep, badgeStep);
  await t.clickOn(`.flow-node[data-node-id="${badgeStep}"] .note-badge`);
  await sleep(120);
  const badgeOpened = await t.ev(`(() => {
    const sb = document.getElementById('spec-sidebar');
    const card = document.querySelector('#spec-body .spec-card[data-spec-key]');
    const node = document.querySelector('.flow-node[data-node-id="${badgeStep}"]');
    return {
      open: !!sb && !sb.hidden && sb.classList.contains('is-open'),
      selected: !!node && node.classList.contains('selected'),
      cardKey: card ? card.dataset.specKey : null,
      hasTable: !!document.querySelector('#spec-body .spec-md-table'),
    };
  })()`);
  t.check('clicking a step .note-badge opens Spec Mode focused on that step',
    badgeOpened.open && badgeOpened.selected && badgeOpened.cardKey === badgeStep,
    JSON.stringify(badgeOpened));

  // 4. Switching between "This step" (#spec-tab-step) and "All steps" (#spec-tab-all)
  await t.clickOn('#spec-tab-all');
  await sleep(100);
  const allView = await t.ev(`(() => {
    const cards = [...document.querySelectorAll('#spec-body .spec-card[data-spec-key]')].map((c) => c.dataset.specKey);
    return {
      stepSelected: document.getElementById('spec-tab-step').getAttribute('aria-selected'),
      allSelected: document.getElementById('spec-tab-all').getAttribute('aria-selected'),
      cards,
      hasCallout: !!document.querySelector('#spec-body .spec-md-callout'),
    };
  })()`);
  t.check('switching to #spec-tab-all shows overview and all documented steps in flow order',
    allView.stepSelected === 'false' && allView.allSelected === 'true' && allView.cards[0] === '_overview' && allView.cards.length >= 4 && allView.hasCallout,
    JSON.stringify(allView));

  const collapseKey = await t.ev(`(() => {
    const sb = document.getElementById('spec-sidebar').getBoundingClientRect();
    const cards = [...document.querySelectorAll('#spec-body .spec-card[data-spec-key]')];
    const pick = cards.find((c) => {
      const k = c.dataset.specKey;
      if (k === '_overview' || k === ${JSON.stringify(badgeStep)}) return false;
      const node = document.querySelector('.flow-node[data-node-id="' + k + '"]');
      if (!node) return false;
      const r = node.getBoundingClientRect();
      return r.right < sb.left && r.left > 0 && r.top > 0 && r.bottom < window.innerHeight;
    });
    return (pick || cards.find((c) => c.dataset.specKey !== '_overview'))?.dataset.specKey || '';
  })()`);
  const collapseSel = `#spec-body .spec-card[data-spec-key="${collapseKey}"]`;
  await t.clickOn(`${collapseSel} .spec-collapse-btn`);
  await sleep(80);
  const collapsedState = await t.ev(`(() => {
    const card = document.querySelector(${JSON.stringify(collapseSel)});
    const btn = card?.querySelector('.spec-collapse-btn');
    const host = card?.querySelector('.spec-editor-host');
    return {
      isCollapsed: !!card?.classList.contains('is-collapsed'),
      expanded: btn?.getAttribute('aria-expanded'),
      hostDisplay: host ? getComputedStyle(host).display : null,
      selectedStep: document.querySelector('.flow-node.selected')?.dataset.nodeId || null,
    };
  })()`);
  t.check('clicking collapse chevron in All steps view hides .spec-editor-host and sets aria-expanded="false"',
    collapsedState.isCollapsed && collapsedState.expanded === 'false' && collapsedState.hostDisplay === 'none'
      && collapsedState.selectedStep === badgeStep,
    JSON.stringify(collapsedState));

  await t.clickOn(`${collapseSel} .spec-collapse-btn`);
  await sleep(80);
  const reexpandedState = await t.ev(`(() => {
    const card = document.querySelector(${JSON.stringify(collapseSel)});
    const btn = card?.querySelector('.spec-collapse-btn');
    const host = card?.querySelector('.spec-editor-host');
    return {
      isCollapsed: !!card?.classList.contains('is-collapsed'),
      expanded: btn?.getAttribute('aria-expanded'),
      hostDisplay: host ? getComputedStyle(host).display : null,
    };
  })()`);
  t.check('clicking collapse chevron again re-expands section and sets aria-expanded="true"',
    !reexpandedState.isCollapsed && reexpandedState.expanded === 'true' && reexpandedState.hostDisplay !== 'none',
    JSON.stringify(reexpandedState));

  await t.clickOn(`${collapseSel} .spec-collapse-btn`);
  await sleep(80);
  await t.clickOn(`.flow-node[data-node-id="${collapseKey}"]`);
  await sleep(120);
  const canvasExpandedState = await t.ev(`(() => {
    const card = document.querySelector(${JSON.stringify(collapseSel)});
    const btn = card?.querySelector('.spec-collapse-btn');
    const host = card?.querySelector('.spec-editor-host');
    return {
      isCollapsed: !!card?.classList.contains('is-collapsed'),
      isActive: !!card?.classList.contains('is-active'),
      expanded: btn?.getAttribute('aria-expanded'),
      hostDisplay: host ? getComputedStyle(host).display : null,
    };
  })()`);
  t.check('clicking a collapsed step on the canvas in All steps view auto-expands it and sets aria-expanded="true"',
    !canvasExpandedState.isCollapsed && canvasExpandedState.isActive && canvasExpandedState.expanded === 'true'
      && canvasExpandedState.hostDisplay !== 'none',
    JSON.stringify(canvasExpandedState));

  await t.clickOn('#spec-tab-step');
  await sleep(100);
  t.check('switching back to #spec-tab-step restores the single-step view',
    await t.ev(`document.getElementById('spec-tab-step').getAttribute('aria-selected') === 'true' && document.querySelectorAll('#spec-body .spec-card[data-spec-key]').length === 1`));

  // 5. Editing Markdown text on an undocumented step + editing a decision matrix table cell and "+ Row"
  const emptyStep = await t.ev(`document.querySelector('.flow-node.type-task:not(:has(.note-badge))')?.dataset.nodeId || ''`);
  t.check('found an undocumented task step to add a spec', !!emptyStep);
  await t.clickOn(`.flow-node[data-node-id="${emptyStep}"]`);
  await sleep(80);
  await t.clickOn('.spec-add-btn');
  await sleep(80);
  await t.type('Verify tax exemption certificate before invoice.');
  await sleep(80);
  // Blur out of the editor so onCommit persists and updates count/badge cleanly
  await t.ev(`document.getElementById('spec-tab-step').focus()`);
  await sleep(120);
  const addedSpec = await t.ev(`(() => ({
    hasBadge: !!document.querySelector('.flow-node[data-node-id="${emptyStep}"] .note-badge'),
    count: Number(document.querySelector('#btn-spec .btn-count').textContent || 0),
    text: document.querySelector('#spec-body .spec-ed-surface')?.textContent || '',
  }))()`);
  t.check('adding and typing Markdown text in Tier 2 editor saves draft, adds .note-badge, and increments count',
    addedSpec.hasBadge && addedSpec.count === Number(loadState.countText) + 1 && addedSpec.text.includes('Verify tax exemption certificate'),
    JSON.stringify(addedSpec));

  // Switch to a step that contains a decision matrix table (n2 in playground)
  const tableStep = await t.ev(`(() => {
    const step = document.querySelector('.flow-node[data-node-id="n2"]') || document.querySelector('.flow-node:has(.note-badge)');
    return step ? step.dataset.nodeId : '';
  })()`);
  await t.clickOn(`.flow-node[data-node-id="${tableStep}"] .note-badge`);
  await sleep(120);
  const rowsBefore = await t.ev(`document.querySelectorAll('#spec-body .spec-md-table tbody tr').length`);
  const lastCell = '#spec-body .spec-md-table tbody tr:last-child td';
  await t.clickOn(lastCell);
  await sleep(120);
  await t.clickOn('#spec-body .spec-tbl-row-grip');
  await sleep(80);
  await t.clickOn('#spec-body [data-tbl-menu-act="row-insert-below"]');
  await sleep(80);
  const rowsAfter = await t.ev(`document.querySelectorAll('#spec-body .spec-md-table tbody tr').length`);
  t.check('row menu "Insert below" in Tier 2 table editor appends a new body row and focuses its first cell',
    rowsBefore >= 1 && rowsAfter === rowsBefore + 1 && await t.ev(`document.activeElement?.tagName === 'TD'`),
    `rows ${rowsBefore} -> ${rowsAfter}`);

  // Edit cells in the new row using Tab navigation
  await t.type('Enterprise');
  await t.press('Tab');
  await t.type('VP Approval');
  await t.press('Tab');
  await t.type('24 hours');
  await t.ev(`document.getElementById('spec-tab-step').focus()`);
  await sleep(120);
  const tableText = await t.ev(`document.querySelector('#spec-body .spec-md-table')?.textContent || ''`);
  t.check('editing table cells updates the decision matrix table content',
    tableText.includes('Enterprise') && tableText.includes('VP Approval') && tableText.includes('24 hours'),
    tableText);

  // 6. Save round-trip (toDisk preserves edited specs cleanly)
  const savedFile = await saveDownload();
  t.check('Ctrl+S downloads a standalone HTML file', !!savedFile);
  if (savedFile) {
    const savedHtml = readFileSync(savedFile, 'utf8');
    const match = savedHtml.match(/<script id="diagram-data" type="application\/json">([\s\S]*?)<\/script>/);
    const savedData = match ? JSON.parse(match[1]) : null;
    t.check('saved JSON removes legacy notes/showNotes and preserves edited Markdown + table row in specs',
      !!savedData && !savedData.notes && !('showNotes' in savedData)
        && typeof savedData.specs?._overview === 'string'
        && (savedData.specs?.[emptyStep] || '').includes('Verify tax exemption certificate')
        && /\|\s*Enterprise\s*\|\s*VP Approval\s*\|\s*24 hours\s*\|/.test(savedData.specs?.[tableStep] || ''),
      JSON.stringify(savedData?.specs));

    await t.open(savedFile);
    const reopenState = await t.ev(`(() => ({
      closed: document.getElementById('spec-sidebar').hidden,
      count: Number(document.querySelector('#btn-spec .btn-count')?.textContent || 0),
      hasNewBadge: !!document.querySelector('.flow-node[data-node-id="${emptyStep}"] .note-badge'),
    }))()`);
    t.check('reopened saved file starts closed and keeps the updated spec count and badge',
      reopenState.closed && reopenState.count === Number(loadState.countText) + 1 && reopenState.hasNewBadge,
      JSON.stringify(reopenState));

    await t.clickOn(`.flow-node[data-node-id="${tableStep}"] .note-badge`);
    await sleep(100);
    const reopenedTable = await t.ev(`document.querySelector('#spec-body .spec-md-table')?.textContent || ''`);
    t.check('reopened saved file renders the added decision matrix row',
      reopenedTable.includes('Enterprise') && reopenedTable.includes('VP Approval'),
      reopenedTable);

    // 7. Presentation mode renders Spec Mode read-only
    await t.open(savedFile, '?present');
    await t.clickOn(`.flow-node[data-node-id="${tableStep}"] .note-badge`);
    await sleep(120);
    const presSpec = await t.ev(`(() => {
      const ed = document.querySelector('#spec-body .spec-ed');
      const tb = document.querySelector('#spec-body .spec-ed-toolbar');
      const surface = document.querySelector('#spec-body .spec-ed-surface');
      const tblCtl = [...document.querySelectorAll('#spec-body .spec-tbl-row-grip, #spec-body .spec-tbl-col-grip, #spec-body .spec-tbl-insert-btn, #spec-body .spec-tbl-menu')];
      const cellsEditable = [...document.querySelectorAll('#spec-body .spec-md-table th, #spec-body .spec-md-table td')]
        .some((c) => c.contentEditable === 'true');
      return {
        isPresenting: document.body.classList.contains('presentation'),
        sidebarOpen: !document.getElementById('spec-sidebar').hidden && document.getElementById('spec-sidebar').classList.contains('is-open'),
        readonlyAttr: ed ? ed.dataset.readonly : null,
        toolbarHidden: !!tb && tb.hidden,
        surfaceEditable: surface ? surface.contentEditable : null,
        tableBarHidden: tblCtl.every((el) => el.hidden),
        cellsEditable,
        hasAddBtn: !!document.querySelector('#spec-body .spec-add-btn'),
      };
    })()`);
    t.check('presentation mode keeps Spec Mode openable and renders editor + table strictly read-only',
      presSpec.isPresenting && presSpec.sidebarOpen && presSpec.readonlyAttr === 'true'
        && presSpec.toolbarHidden && presSpec.surfaceEditable === 'false'
        && presSpec.tableBarHidden && !presSpec.cellsEditable && !presSpec.hasAddBtn,
      JSON.stringify(presSpec));
  }

  // 8. Optional legacy-migrated fixture check (example-flowchart.json)
  if (legacyPage) {
    await t.open(legacyPage);
    const legClosed = await t.ev(`document.getElementById('spec-sidebar').hidden && Number(document.querySelector('#btn-spec .btn-count')?.textContent || 0) > 0 && document.querySelectorAll('.note').length === 0`);
    const legNode = await t.ev(`document.querySelector('.flow-node:has(.note-badge)')?.dataset.nodeId || ''`);
    t.check('legacy flowchart loads closed with migrated specs count and no floating .note elements', legClosed && !!legNode);
    if (legNode) {
      await t.clickOn(`.flow-node[data-node-id="${legNode}"] .note-badge`);
      await sleep(100);
      t.check('clicking a migrated .note-badge opens its migrated spec in Spec Mode',
        await t.ev(`!document.getElementById('spec-sidebar').hidden && (document.querySelector('#spec-body .spec-ed-surface')?.textContent || '').trim().length > 0`));
    }
  }

  t.check('no page errors', t.errors.length === 0, t.errors.join(' | '));
  code = t.finish();
} catch (err) {
  console.error('[ERROR]', err.stack || err.message);
  code = 1;
} finally {
  await t.close();
  try { rmSync(dlDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(code);
