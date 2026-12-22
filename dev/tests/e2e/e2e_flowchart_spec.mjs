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
    const cards = [...document.querySelectorAll('#spec-body .spec-card[data-spec-key]')].map((c) => c.dataset.specKey);
    return {
      open: !!sb && !sb.hidden && sb.classList.contains('is-open'),
      pressed: btn.getAttribute('aria-pressed'),
      noTabs: !document.getElementById('spec-tab-step') && !document.getElementById('spec-tab-all'),
      cards,
      hasCallout: !!document.querySelector('#spec-body .spec-md-callout'),
    };
  })()`);
  t.check('clicking #btn-spec opens Spec Mode with overview and all documented steps (no view tabs)',
    openOverview.open && openOverview.pressed === 'true' && openOverview.noTabs
      && openOverview.cards[0] === '_overview' && openOverview.cards.length >= 4 && openOverview.hasCallout,
    JSON.stringify(openOverview));

  await t.clickOn('#btn-spec');
  await sleep(280);
  t.check('clicking #btn-spec again closes Spec Mode and resets aria-pressed',
    await t.ev(`document.getElementById('spec-sidebar').hidden && document.getElementById('btn-spec').getAttribute('aria-pressed') === 'false'`));

  // 3. Opening via clicking a step's .note-badge
  const badgeStep = await t.ev(`document.querySelector('.flow-node:has(.note-badge)')?.dataset.nodeId || ''`);
  t.check('at least one step shows a .note-badge on the canvas', !!badgeStep, badgeStep);
  await t.clickOn(`.flow-node[data-node-id="${badgeStep}"] .note-badge`);
  await sleep(120);
  const badgeOpened = await t.ev(`(() => {
    const sb = document.getElementById('spec-sidebar');
    const card = document.querySelector('#spec-body .spec-card.is-active[data-spec-key]');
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

  // 4. Unified all-steps view shows overview and all documented steps in flow order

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
      hostDisplay: host ? ((host.closest('.spec-card-body') || host).getBoundingClientRect().height < 2 ? 'none' : getComputedStyle(host).display) : null,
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
      hostDisplay: host ? ((host.closest('.spec-card-body') || host).getBoundingClientRect().height < 2 ? 'none' : getComputedStyle(host).display) : null,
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
      hostDisplay: host ? ((host.closest('.spec-card-body') || host).getBoundingClientRect().height < 2 ? 'none' : getComputedStyle(host).display) : null,
    };
  })()`);
  t.check('clicking a collapsed step on the canvas in All steps view auto-expands it and sets aria-expanded="true"',
    !canvasExpandedState.isCollapsed && canvasExpandedState.isActive && canvasExpandedState.expanded === 'true'
      && canvasExpandedState.hostDisplay !== 'none',
    JSON.stringify(canvasExpandedState));



  // 5. Editing Markdown text on an undocumented step + editing a decision matrix table cell and "+ Row"
  const emptyStep = await t.ev(`document.querySelector('.flow-node.type-task:not(:has(.note-badge))')?.dataset.nodeId || ''`);
  t.check('found an undocumented task step to add a spec', !!emptyStep);
  await t.clickOn(`.flow-node[data-node-id="${emptyStep}"]`);
  await sleep(80);
  await t.clickOn('.spec-add-btn');
  await sleep(80);
  await t.type('Verify tax exemption certificate before invoice. See [Policy](https://example.com/policy) and https://example.org/spec ');
  await sleep(80);
  // Blur out of the editor so onCommit persists and updates count/badge cleanly
  await t.ev(`document.getElementById('btn-spec').focus()`);
  await sleep(120);
  const addedSpec = await t.ev(`(() => ({
    hasBadge: !!document.querySelector('.flow-node[data-node-id="${emptyStep}"] .note-badge'),
    count: Number(document.querySelector('#btn-spec .btn-count').textContent || 0),
    text: document.querySelector('.spec-card[data-spec-key="${emptyStep}"] .spec-ed-surface')?.textContent || '',
    links: [...document.querySelectorAll('.spec-card[data-spec-key="${emptyStep}"] .spec-ed-surface a')].map((a) => ({ text: a.textContent, href: a.getAttribute('href') })),
  }))()`);
  t.check('adding and typing Markdown text and hyperlinks in Tier 2 editor saves draft, adds .note-badge, and increments count',
    addedSpec.hasBadge && addedSpec.count === Number(loadState.countText) + 1 && addedSpec.text.includes('Verify tax exemption certificate')
      && addedSpec.links.length === 2 && addedSpec.links[0].href === 'https://example.com/policy' && addedSpec.links[1].href === 'https://example.org/spec',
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
  await t.ev(`document.getElementById('btn-spec').focus()`);
  await sleep(120);
  const tableText = await t.ev(`document.querySelector('#spec-body .spec-md-table')?.textContent || ''`);
  t.check('editing table cells updates the decision matrix table content',
    tableText.includes('Enterprise') && tableText.includes('VP Approval') && tableText.includes('24 hours'),
    tableText);

  // 5b. Parent Diagram overview is not collapsible, and multi-node spec linking highlights all linked nodes
  const ovNotCollapsible = await t.ev(`!!document.querySelector('#spec-body .spec-card.spec-card-overview') && !document.querySelector('#spec-body .spec-card.spec-card-overview .spec-collapse-btn')`);
  t.check('Diagram overview renders as a non-collapsible parent header', ovNotCollapsible);
  await t.clickOn(`.spec-card[data-spec-key="${tableStep}"] .spec-link-btn`);
  await sleep(100);
  const secondInfo = await t.ev(`(() => {
    const n = document.querySelector('.flow-node:not([data-node-id="${tableStep}"]):not(.type-connector)');
    return { id: n?.dataset.nodeId || '', label: (n?.querySelector('.node-label')?.textContent || '').trim() };
  })()`);
  const secondStep = secondInfo.id;
  await t.type(secondInfo.label.slice(0, 6));
  await sleep(80);
  const filteredVisible = await t.ev(`[...document.querySelectorAll('.spec-link-pop .spec-link-opt')].filter(el => !el.hidden).length`);
  t.check('typeahead search in link popover filters matching steps live',
    filteredVisible >= 1 && filteredVisible < await t.ev(`document.querySelectorAll('.spec-link-pop .spec-link-opt').length`),
    `visible=${filteredVisible}`);
  await t.clickOn(`.spec-link-pop input[data-link-node-id="${secondStep}"]`);
  await sleep(120);
  await t.press('Escape');
  await sleep(100);
  const linkedCardSel = `.spec-card[data-spec-nodes*="${tableStep}"][data-spec-nodes*="${secondStep}"]`;
  await t.clickOn(`${linkedCardSel} .spec-ed-surface`);
  await sleep(100);
  const multiLinkState = await t.ev(`(() => ({
    hasCard: !!document.querySelector(${JSON.stringify(linkedCardSel)}),
    chipCount: document.querySelectorAll(${JSON.stringify(linkedCardSel + ' .spec-link-chip')}).length,
    bothSelected: !!document.querySelector('.flow-node[data-node-id="${tableStep}"].selected') && !!document.querySelector('.flow-node[data-node-id="${secondStep}"].selected'),
  }))()`);
  t.check('linking a spec to a second step shows chips and highlights all linked nodes on click',
    multiLinkState.hasCard && multiLinkState.chipCount === 2 && multiLinkState.bothSelected,
    JSON.stringify(multiLinkState));
  // Unlink the second step via chip × so the save round-trip keeps the original single-node state
  await t.clickOn(`${linkedCardSel} .spec-link-chip[data-chip-node-id="${secondStep}"] .spec-link-chip-rm`);
  await sleep(120);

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

    // 7b. Focus dimming, Prev/Next navigation, node-bar suppression, and Present-mode click-to-spec
    const otherStep = await t.ev(`(() => {
      const cards = [...document.querySelectorAll('#spec-body .spec-card[data-spec-key]:not(.spec-card-overview)')];
      const other = cards.find((c) => c.dataset.specKey !== ${JSON.stringify(tableStep)} && (c.dataset.specNodes || '').trim());
      return other ? (other.dataset.specNodes.split(',')[0] || '') : '';
    })()`);
    const presFocus = await t.ev(`(() => ({
      focusActive: document.body.classList.contains('spec-focus-active'),
      focusPressed: document.getElementById('spec-focus-toggle')?.getAttribute('aria-pressed'),
      dimmedNodes: document.querySelectorAll('.flow-node.is-dim').length,
      stepPos: document.getElementById('spec-step-pos')?.textContent.trim() || '',
      selectedPortOpacity: getComputedStyle(document.querySelector('.flow-node.selected .port')).opacity,
    }))()`);
    t.check('Focus mode dims unrelated steps, hides anchor ports, and displays step counter when a documented step is active',
      presFocus.focusActive && presFocus.focusPressed === 'true' && presFocus.dimmedNodes >= 1
        && presFocus.selectedPortOpacity === '0' && /^\d+\s*\/\s*\d+$/.test(presFocus.stepPos),
      JSON.stringify(presFocus));

    if (otherStep) {
      await t.clickOn(`.flow-node[data-node-id="${otherStep}"]`);
      await sleep(120);
      const clickedInPresent = await t.ev(`document.querySelector('#spec-body .spec-card.is-active')?.dataset.specNodes || ''`);
      t.check('in presentation mode with Spec open, clicking a step selects it and activates its spec card',
        clickedInPresent.split(',').includes(otherStep), clickedInPresent);
    }

    await t.clickOn('#spec-next');
    await sleep(120);
    const afterNextPos = await t.ev(`document.getElementById('spec-step-pos')?.textContent.trim() || ''`);
    await t.clickOn('#spec-prev');
    await sleep(120);
    const afterPrevPos = await t.ev(`document.getElementById('spec-step-pos')?.textContent.trim() || ''`);
    t.check('Prev/Next buttons navigate between documented spec cards',
      afterNextPos !== presFocus.stepPos || afterPrevPos !== afterNextPos,
      `${presFocus.stepPos} -> ${afterNextPos} -> ${afterPrevPos}`);

    await t.clickOn('#spec-focus-toggle');
    await sleep(80);
    const focusOff = await t.ev(`({
      focusActive: document.body.classList.contains('spec-focus-active'),
      focusPressed: document.getElementById('spec-focus-toggle')?.getAttribute('aria-pressed'),
      dimmedNodes: document.querySelectorAll('.flow-node.is-dim').length,
    })`);
    t.check('toggling Focus off removes .is-dim from all nodes',
      !focusOff.focusActive && focusOff.focusPressed === 'false' && focusOff.dimmedNodes === 0,
      JSON.stringify(focusOff));

    // Check node-bar is suppressed while Spec is open in Edit mode, and returns on close
    await t.open(savedFile);
    await t.clickOn(`.flow-node[data-node-id="${tableStep}"] .note-badge`);
    await sleep(120);
    const barWhileSpec = await t.ev(`document.querySelectorAll('.node-bar').length`);
    await t.clickOn('#spec-close');
    await sleep(280);
    const barAfterClose = await t.ev(`document.querySelectorAll('.node-bar').length`);
    t.check('floating .node-bar stays hidden while Spec sidebar is open and returns when closed',
      barWhileSpec === 0 && barAfterClose === 1, `open=${barWhileSpec} closed=${barAfterClose}`);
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
        await t.ev(`!document.getElementById('spec-sidebar').hidden && (document.querySelector('#spec-body .spec-card.is-active .spec-ed-surface')?.textContent || '').trim().length > 0`));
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
