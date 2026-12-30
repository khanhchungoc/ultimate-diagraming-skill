// Interaction test for the sequence plugin: selection, editing (create, rename, retarget, reorder, frames, branches,
// notes, keyboard), reading a long diagram (pinned row, collapse, ?present), the saved data block and, with
// --artifact, Save inside a claude.ai artifact.
// Driven with real mouse and keyboard input over the Chrome DevTools Protocol (see cdp.mjs): a synthetic DOM
// event may only be used where a comment says why.
//   node dev/e2e_sequence.mjs --browser <chrome> --page <checkout.html> --long <payment.html> [--artifact <dir/index.html>]
// --page: dev/tests/fixtures/sequence/checkout-with-fragments.json laid out with `layout_engine.py --layout`.
// --long: dev/tests/fixtures/sequence/payment-phases.json laid out the same way (uses every optional field).
// --artifact: the --page fixture laid out with `--target artifact` (the split directory's index.html).
// Exit codes: 0 all passed, 1 setup error, 2 a check failed.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { argOf, launch, sleep } from './cdp.mjs';

const browser = argOf('browser'), page = argOf('page'), long = argOf('long'), artifact = argOf('artifact');
if (!browser || !page || !long) { console.error('usage: --browser <chrome> --page <html> --long <html> [--artifact <dir/index.html>]'); process.exit(1); }

const t = await launch(browser).catch((e) => { console.error('[ERROR]', e.message); process.exit(1); });
let code = 0;
try {
  const names = `JSON.stringify([...document.querySelectorAll('.seq-participant-name')].map(e => e.textContent))`;
  const labels = `JSON.stringify([...document.querySelectorAll('.seq-msg-label-text')].map(e => e.textContent))`;
  const count = (sel) => t.ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const model = () => t.ev(`JSON.parse(JSON.stringify(chartData))`).catch(() => null);
  // chartData lives in the page script's closure: read the model the way an agent would, from a save
  const block = (html) => (html.replace(/\r\n/g, '\n').match(/<script id="diagram-data" type="application\/json">([\s\S]*?)<\/script>/) || [])[1];
  const saved = () => t.saved();
  const disabled = (id) => t.ev(`document.getElementById(${JSON.stringify(id)}).disabled`);
  const editing = () => t.ev(`(document.activeElement && document.activeElement.isContentEditable) ? document.activeElement.textContent : null`);
  const onScreen = (sel) => t.ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`);
  const lifelineAt = (pid, y) => t.ev(`(() => { const l = document.querySelector('.seq-lifeline[data-node-id="${pid}"]').getBoundingClientRect();
    return { x: l.left + l.width / 2, y: ${y} }; })()`);
  // Screen y of the gap between two messages (mid-way between their arrows)
  const gapY = (a, b) => t.ev(`(() => { const y = (id) => { const r = document.querySelector('.seq-line[data-edge-id="' + id + '"]').getBoundingClientRect(); return r.top + r.height / 2; };
    return ${b ? `(y('${a}') + y('${b}')) / 2` : `y('${a}') + 30`}; })()`);
  void model;
  const order = JSON.parse(block(readFileSync(page, 'utf8'))).participants.map((p) => ({ id: p.id, name: p.name }));
  const openFit = async (url, query = '') => { await t.open(url, query); await t.clickOn('#btn-zoom-reset'); };
  const stageScale = () => t.ev(`+(document.getElementById('stage').style.transform.match(/scale\\(([\\d.]+)\\)/) || [0, 0])[1]`);
  const summaries = () => count('.frame-summary');
  const frameEdge = (fid, edge) => t.ev(`(() => { const r = document.querySelector('.seq-frag-box[data-frag-id="${fid}"]').getBoundingClientRect(); return ${edge === 'top' ? 'r.top' : 'r.bottom'}; })()`);
  const drawAt = async (fromPid, y, toPid) => {
    const a = await lifelineAt(fromPid, y), b = await lifelineAt(toPid, y);
    await t.mouse('mouseMoved', a.x + 80, y);
    await t.mouse('mouseMoved', a.x, y);
    await sleep(80);
    const plus = await t.at('.seq-plus');
    await t.dragTo(plus.x, plus.y, b.x + 4, plus.y + 4);
    await t.press('Enter');
    return saved();
  };
  const openAdd = async () => {
    const p = await t.at('#btn-add');
    await t.mouse('mouseMoved', p.x, p.y);
    await t.waitFor(`(() => { const pop = document.querySelector('#btn-add')?.closest('[data-dock-pop]')?.querySelector('.dock-pop'); return pop && pop.closest('.open') && getComputedStyle(pop).opacity === '1'; })()`);
  };
  const addTile = async (sel) => { await openAdd(); await t.clickOn(sel); };
  let d, f1Bottom;

  await t.section('repair', async () => {
  await t.open(page);
  const p0 = JSON.parse(await t.ev(names)), m0 = JSON.parse(await t.ev(labels));
  t.check('renders participants, messages, frames without errors',
    p0.length === 4 && m0.length === 7 && (await count('.frame-tag')) === 2 && t.errors.length === 0, `p=${p0.length} m=${m0.length} ${t.errors.join(' | ')}`);

  // Every click, double-click, drag and key below is real input (Input.dispatchMouseEvent / dispatchKeyEvent):
  // the browser does the hit-testing and makes the click and dblclick events itself.

  // --- Repair (step 0) ---
  t.check('with nothing selected Message, Frame and Note stay enabled inside Add and say what to select',
    !(await disabled('btn-add-message')) && !(await disabled('btn-frame')) && !(await disabled('btn-add-note'))
      && /click a message/.test(await t.ev(`document.getElementById('btn-frame').title`)) && !(await t.ev(`!!document.getElementById('btn-toggle-kind')`)));
  await addTile('#btn-add-note');
  t.check('Note with nothing selected shows a toast that says what to select, and adds nothing',
    /click a message/.test(await t.ev(`(document.querySelector('.toast') || {}).textContent || ''`)) && (await count('.note')) === 0);
  await t.clickOn(`.seq-msg-label[data-edge-id="m6"]`);
  const selected = await t.ev(`!!document.querySelector('.seq-msg-label.selected')`);
  t.check('selecting a message keeps Message, Frame and Note enabled, and shows its action bar',
    !(await disabled('btn-add-message')) && !(await disabled('btn-frame')) && !(await disabled('btn-add-note')) && (await count('.seq-actionbar .seq-ab-btn[data-act="type"]')) === 0
      && (await count('.seq-actionbar .seq-ab-btn[data-act="async"]')) === 1);
  await t.press('Delete');
  const m1 = JSON.parse(await t.ev(labels));
  t.check('click selects a message and Delete removes it', selected && m1.length === 6 && !m1.includes('Release stock'), JSON.stringify(m1));
  t.check('frame survives its last message being deleted (alt now ends earlier)', (await count('.frame-tag')) === 2 && t.errors.length === 0, t.errors.join(' | '));

  await t.open(page);
  await t.clickOn(`.seq-msg-label[data-edge-id="m2"]`);
  await t.press('Escape');
  t.check('Escape clears the selection', (await count('.seq-msg-label.selected')) === 0);
  await t.clickOn(`.seq-msg-label[data-edge-id="m2"]`);
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="async"]');
  const typed = await t.ev(`document.querySelector('.seq-line[data-edge-id="m2"]').getAttribute('marker-end')`);
  const pressedOn = await t.ev(`document.querySelector('.seq-ab-btn[data-act="async"]').getAttribute('aria-pressed')`);
  await t.press('z', { modifiers: 2 });
  const afterUndo = await t.ev(`document.querySelector('.seq-msg-label.selected')?.dataset.edgeId`);
  await t.press('y', { modifiers: 2 });
  const afterRedo = await t.ev(`document.querySelector('.seq-msg-label.selected')?.dataset.edgeId`);
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="async"]');
  const typedBack = await t.ev(`document.querySelector('.seq-line[data-edge-id="m2"]').getAttribute('marker-end')`);
  t.check('"No reply expected" toggles a call to async and back (pressed while on)', /open/.test(typed) && pressedOn === 'true' && /solid/.test(typedBack), `${typed} ${pressedOn} ${typedBack}`);
  await t.clickOn('.seq-msg-label[data-edge-id="m3"]');
  t.check('a reply has no "No reply expected" toggle', (await count('.seq-actionbar .seq-ab-btn[data-act="async"]')) === 0);
  t.check('undo and redo keep the selection', afterUndo === 'm2' && afterRedo === 'm2', `${afterUndo} ${afterRedo}`);

  await t.open(page);
  const b1 = await t.at(`.seq-participant[data-node-id="${order[1].id}"]`), b2 = await t.at(`.seq-participant[data-node-id="${order[2].id}"]`);
  await t.dragTo(b1.x, b1.y, b2.x + 30, b1.y);
  const reordered = JSON.parse(await t.ev(names));
  t.check('dragging a participant sideways reorders the lifelines', reordered.join() === [order[0].name, order[2].name, order[1].name, order[3].name].join(), reordered.join());

  await t.open(page);
  const before = JSON.parse(await t.ev(labels));
  const l3 = await t.at('.seq-msg-label[data-edge-id="m3"]'), l2 = await t.at('.seq-msg-label[data-edge-id="m2"]');
  await t.dragTo(l3.x, l3.y, l3.x, l2.y - 20);
  const after = JSON.parse(await t.ev(labels));
  t.check('dragging a message vertically changes its time order', before.indexOf('Stock reserved') > after.indexOf('Stock reserved'), `${before.join('|')} -> ${after.join('|')}`);

  await t.open(page);
  for (const [what, sel, read] of [
    ['a message', '.seq-msg-label[data-edge-id="m1"]', labels],
    ['a participant', '.seq-participant[data-node-id="p2"]', names],
    ['a frame', '.frame-tag[data-frag-id="f2"] .seq-frag-text', `JSON.stringify([...document.querySelectorAll('.seq-frag-text')].map(e => e.textContent))`],
  ]) {
    await t.clickOn(sel, { count: 2 });
    const inEdit = await editing();
    await t.type(`Renamed ${what}`);
    await t.press('Enter');
    t.check(`double-click renames ${what}`, inEdit !== null && JSON.parse(await t.ev(read)).includes(`Renamed ${what}`) && t.errors.length === 0, `inEdit=${inEdit} ${await t.ev(read)} ${t.errors.join(' | ')}`);
  }
  await t.clickOn('.seq-msg-label[data-edge-id="m3"]', { count: 2 });
  await t.type('Thrown away');
  await t.press('Escape');
  t.check('Escape in an edit keeps the old text', JSON.parse(await t.ev(labels)).includes('Stock reserved') && (await editing()) === null);

  await t.open(page);
  await addTile('#btn-add-participant');
  const newP = await editing();
  await t.type('Ledger');
  await t.press('Enter');
  t.check('a new participant opens in edit, on screen, and takes the typed name',
    /^Participant/.test(newP || '') && JSON.parse(await t.ev(names))[4] === 'Ledger' && (await onScreen('.seq-participant.selected')), `${newP} ${await t.ev(names)}`);
  await t.clickOn('.seq-msg-label[data-edge-id="m7"]');
  await addTile('#btn-add-message');
  const newM = await editing();
  await t.type('Post entry');
  await t.press('Enter');
  t.check('Message inserts after the selected message, in edit and on screen',
    newM === 'Message' && JSON.parse(await t.ev(labels)).at(-1) === 'Post entry' && (await onScreen('.seq-msg-label.selected')), `${newM} ${await t.ev(labels)}`);
  await addTile('#btn-frame');
  const newF = await editing();
  await t.type('ledger enabled');
  await t.press('Enter');
  t.check('Frame wraps the selected message and opens its condition in edit',
    newF === 'condition' && (await count('.frame-tag')) === 3 && (await t.ev(`document.querySelector('.frame-tag.selected .seq-frag-text').textContent`)) === 'ledger enabled' && t.errors.length === 0, `${newF} ${t.errors.join(' | ')}`);

  // The dock's Message button infers the kind like drawing does: a call, or the reply of an open call
  await t.open(page);
  await t.clickOn('.seq-msg-label[data-edge-id="m1"]');
  await addTile('#btn-add-message');
  await t.press('Enter');
  await t.clickOn('.seq-ab-btn[data-act="reverse"]');
  let dk = await saved();
  const x1 = dk.messages[1];
  await addTile('#btn-add-message');
  await t.press('Enter');
  dk = await saved();
  t.check('Message after a message adds a call; after a call that reopens the other way, the reply of the open call',
    x1.kind === 'sync' && x1.from === 'p2' && x1.to === 'p1' && dk.messages[2].kind === 'reply' && dk.messages[2].label === 'Reply' && dk.messages[2].from === 'p2' && dk.messages[2].to === 'p1',
    JSON.stringify(dk.messages.slice(0, 4)));
  await t.open(page);
  await t.clickOn('.seq-participant[data-node-id="p2"]');
  await addTile('#btn-add-message');
  await t.press('Enter');
  dk = await saved();
  t.check('Message from a selected participant adds a call at the first row', dk.messages[0].kind === 'sync' && dk.messages[0].from === 'p2', JSON.stringify(dk.messages[0]));

  });

  // --- Messages and participants (step 4) ---
  await t.section('messages-participants', async () => {
  // Drag from the + on a lifeline to another lifeline: a call at the dropped row, label in edit
  await t.open(page);
  const yGap = await gapY('m1', 'm2');
  // From Payment to Shop (Shop's lifeline is under the opt frame's tag at this row)
  const shopA = await lifelineAt('p2', yGap), payA = await lifelineAt('p3', yGap);
  await t.mouse('mouseMoved', payA.x, yGap);
  await sleep(80);
  const plusShown = await t.ev(`getComputedStyle(document.querySelector('.seq-plus')).display === 'flex'`);
  const plus = await t.at('.seq-plus');
  await t.dragTo(plus.x, plus.y, shopA.x + 20, yGap + 4);
  const drawn = await editing();
  await t.type('Check fraud');
  await t.press('Enter');
  d = await saved();
  t.check('dragging from a lifeline + to another lifeline draws a call at that row, in edit',
    plusShown && drawn === 'Message' && d.messages[1].label === 'Check fraud' && d.messages[1].from === 'p3' && d.messages[1].to === 'p2' && d.messages[1].kind === 'sync',
    `plus=${plusShown} edit=${drawn} ${JSON.stringify(d.messages[1])}`);
  // Released on the same lifeline: a self-message (pick a gap clear of f1's frame tag)
  await t.press('Escape');   // dismiss the new message's action bar so it does not cover the lifeline below
  const yGap2 = await gapY('m2', 'm3');
  const shopB = await lifelineAt('p2', yGap2);
  await t.mouse('mouseMoved', shopB.x, yGap2);
  await sleep(80);
  const plus2 = await t.at('.seq-plus');
  // Out to the side and back onto the same lifeline (a self-message needs the pointer to go 60px out)
  await t.mouse('mousePressed', plus2.x, plus2.y, { button: 'left', buttons: 1, clickCount: 1 });
  for (const [x, y] of [[plus2.x + 40, plus2.y + 10], [plus2.x + 80, plus2.y + 20], [shopB.x + 6, yGap2 + 30]]) {
    await t.mouse('mouseMoved', x, y, { button: 'left', buttons: 1 });
    await sleep(15);
  }
  await t.mouse('mouseReleased', shopB.x + 6, yGap2 + 30, { button: 'left', buttons: 0, clickCount: 1 });
  await sleep(80);
  await t.press('Enter');
  d = await saved();
  const selfMsg = d.messages.find((m) => m.from === 'p2' && m.to === 'p2');
  t.check('dragging from a lifeline + out to the side and back onto the same lifeline makes a self-message', !!selfMsg, JSON.stringify(d.messages.map((m) => m.from + m.to)));
  t.check('ids made in the page are saved as readable ids, references intact',
    d.messages.every((m) => /^m\d+$/.test(m.id)) && new Set(d.messages.map((m) => m.id)).size === d.messages.length
      && d.fragments.every((f) => d.messages.some((m) => m.id === f.from) && d.messages.some((m) => m.id === f.to)), JSON.stringify(d.messages.map((m) => m.id)));

  // Retarget: drag the "to" handle of a selected message to another lifeline
  await t.open(page);
  await t.clickOn('.seq-msg-label[data-edge-id="m1"]');
  const toHandle = await t.at('[data-handle][data-role="to"]');
  const ware = await lifelineAt('p4', toHandle.y);
  await t.dragTo(toHandle.x, toHandle.y, ware.x, toHandle.y);
  d = await saved();
  t.check('dragging an end handle retargets that end', d.messages[0].to === 'p4' && d.messages[0].from === 'p1', JSON.stringify(d.messages[0]));

  // Reverse and Reply from the action bar
  await t.open(page);
  await t.clickOn('.seq-msg-label[data-edge-id="m4"]');
  await t.clickOn('.seq-ab-btn[data-act="reverse"]');
  d = await saved();
  t.check('Reverse swaps the two ends', d.messages[3].from === 'p3' && d.messages[3].to === 'p2', JSON.stringify(d.messages[3]));
  await t.open(page);
  await t.clickOn('.seq-msg-label[data-edge-id="m1"]');
  await t.clickOn('.seq-ab-btn[data-act="reply"]');
  const replyEdit = await editing();
  await t.press('Enter');
  d = await saved();
  const reply = d.messages.find((m) => m.label === 'Reply');
  t.check('Reply adds the reverse dashed message under the last message of the bar, in edit',
    replyEdit === 'Reply' && reply && reply.from === 'p2' && reply.to === 'p1' && reply.kind === 'reply', JSON.stringify(reply));

  // Insert a participant between two boxes
  await t.open(page);
  const r1 = await t.at(`.seq-participant[data-node-id="${order[1].id}"]`), r2 = await t.at(`.seq-participant[data-node-id="${order[2].id}"]`);
  await t.mouse('mouseMoved', (r1.x + r2.x) / 2, r1.y);
  await sleep(80);
  await t.clickOn('.seq-insert[data-index="2"]');
  await t.type('Fraud');
  await t.press('Enter');
  t.check('the + between two participant boxes inserts one there, name in edit',
    JSON.parse(await t.ev(names)).join() === [order[0].name, order[1].name, 'Fraud', order[2].name, order[3].name].join(), await t.ev(names));
  // The participant icon from the action bar (shared icon picker)
  await t.clickOn('.seq-participant[data-node-id="p3"]');
  await t.clickOn('.seq-ab-btn[data-act="icon"]');
  await t.type('database');
  await t.clickOn('#seq-icons button[data-icon="database"]');
  t.check('the action bar sets the participant icon (icon in the box)', (await count('.seq-participant[data-node-id="p3"] .seq-kind-icon')) === 1);

  // Delete a participant with messages: asks first
  await t.open(page);
  await t.clickOn('.seq-participant[data-node-id="p2"]');
  await t.press('Delete');
  const ask = await t.ev(`document.querySelector('.confirm-msg')?.textContent`);
  await t.clickOn('.confirm-cancel');
  const kept = JSON.parse(await t.ev(names)).length;
  await t.clickOn('.seq-participant[data-node-id="p2"]');
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="delete"]');
  await t.clickOn('.confirm-ok');
  t.check('deleting a participant with messages asks first ("Delete Shop and its N messages?")',
    /^Delete Shop and its \d+ messages\?$/.test(ask || '') && kept === 4 && JSON.parse(await t.ev(names)).length === 3, `${ask} kept=${kept}`);

  // Moving a message across frame edges: f2 (opt) covers m2..m3, f1 (alt) m4..m6 with else at m6
  await t.open(page);
  let la = await t.at('.seq-msg-label[data-edge-id="m1"]');
  await t.dragTo(la.x, la.y, la.x, (await gapY('m2', 'm3')) - 26 + 10);
  d = await saved();
  const f2a = d.fragments.find((f) => f.id === 'f2');
  t.check('a message dropped between two messages of a frame joins it', d.messages.map((m) => m.id).join() === 'm2,m1,m3,m4,m5,m6,m7' && f2a.from === 'm2' && f2a.to === 'm3', `${d.messages.map((m) => m.id)} ${JSON.stringify(f2a)}`);
  await t.open(page);
  la = await t.at('.seq-msg-label[data-edge-id="m2"]');
  await t.dragTo(la.x, la.y, la.x, (await t.at('.seq-msg-label[data-edge-id="m1"]')).y - 40);
  d = await saved();
  const f2b = d.fragments.find((f) => f.id === 'f2');
  t.check("moving a frame's first message out leaves the frame's edge on the neighbour", d.messages[0].id === 'm2' && f2b.from === 'm3' && f2b.to === 'm3', JSON.stringify(f2b));
  await t.open(page);
  la = await t.at('.seq-msg-label[data-edge-id="m6"]');
  await t.dragTo(la.x, la.y, la.x, (await gapY('m7')) + 10);
  d = await saved();
  const f1a = d.fragments.find((f) => f.id === 'f1');
  t.check('a branch whose message leaves goes when it would be empty; the frame edge follows', f1a.to === 'm5' && f1a.elseAt === undefined && !f1a.branches, JSON.stringify(f1a));

  });

  // --- Frames and notes (step 5) ---
  await t.section('frames-notes', async () => {
  // Shift+click a range, then Frame
  await t.open(page);
  await t.clickOn('.seq-msg-label[data-edge-id="m1"]');
  await t.clickOn('.seq-msg-label[data-edge-id="m3"]', { modifiers: 8 });
  const rangeSel = await count('.seq-msg-label.selected');
  await addTile('#btn-frame');
  await t.type('signed in');
  await t.press('Enter');
  d = await saved();
  const nf = d.fragments.find((f) => f.label === 'signed in');
  t.check('Shift+click selects a range and Frame wraps it', rangeSel === 3 && nf && nf.from === 'm1' && nf.to === 'm3' && /^f\d+$/.test(nf.id), `${rangeSel} ${JSON.stringify(nf)}`);
  // A range that cuts a frame cannot be framed
  await t.clickOn('.seq-msg-label[data-edge-id="m3"]');
  await t.clickOn('.seq-msg-label[data-edge-id="m5"]', { modifiers: 8 });
  const framesBefore = await count('.frame-tag');
  await addTile('#btn-frame');
  t.check('Frame says why, and adds nothing, when a frame edge cuts through the range',
    /cuts through/.test(await t.ev(`document.getElementById('btn-frame').title`)) && (await count('.frame-tag')) === framesBefore
      && /cuts through/.test(await t.ev(`[...document.querySelectorAll('.toast')].map((e) => e.textContent).join(' ')`)));

  // Drag a frame's bottom edge down one row
  await t.open(page);
  await t.clickOn('.frame-tag[data-frag-id="f2"] .seq-frag-kind');
  const bottom = await t.at('[data-handle][data-role="bottom"]');
  await t.dragTo(bottom.x, bottom.y, bottom.x, await gapY('m4', 'm5'), { steps: 8 });
  d = await saved();
  t.check("a frame edge cannot be dragged to where the frame would cross another (f2 into f1)", d.fragments.find((f) => f.id === 'f2').to === 'm3', JSON.stringify(d.fragments));
  await t.clickOn('.frame-tag[data-frag-id="f1"] .seq-frag-kind');
  const bottom1 = await t.at('[data-handle][data-role="bottom"]');
  await t.dragTo(bottom1.x, bottom1.y, bottom1.x, await gapY('m7'), { steps: 8 });
  d = await saved();
  t.check("dragging a frame's bottom handle down takes in the next message", d.fragments.find((f) => f.id === 'f1').to === 'm7', JSON.stringify(d.fragments));
  await t.open(page);
  await t.clickOn('.frame-tag[data-frag-id="f1"] .seq-frag-kind');
  const top = await t.at('[data-handle][data-role="top"]');
  await t.dragTo(top.x, top.y, top.x, await gapY('m4', 'm5'), { steps: 8 });
  d = await saved();
  const f1b = d.fragments.find((f) => f.id === 'f1');
  t.check("dragging a frame's top handle down drops the first message (the frame never crosses another)",
    f1b.from === 'm5' && d.fragments.find((f) => f.id === 'f2').to === 'm3', JSON.stringify(d.fragments));

  // Kind, colour, + branch, rename, drag and delete a branch
  await t.open(page);
  await t.clickOn('.frame-tag[data-frag-id="f2"] .seq-frag-kind');
  await t.clickOn('.seq-ab-btn[data-act="fkind"][data-value="alt"]');
  await t.clickOn('.seq-actionbar .swatch-trigger');
  await t.clickOn('.seq-actionbar .swatch-btn[data-act="color"][data-value="5"]');
  await t.clickOn('.seq-add-branch');
  const brEdit = await editing();
  await t.type('stock low');
  await t.press('Enter');
  d = await saved();
  let f2c = d.fragments.find((f) => f.id === 'f2');
  t.check('the kind and colour come from the action bar; + branch adds a divider above the last message, condition in edit',
    f2c.kind === 'alt' && f2c.color === '5' && brEdit === 'condition' && JSON.stringify(f2c.branches) === '[{"at":"m3","label":"stock low"}]', `${brEdit} ${JSON.stringify(f2c)}`);
  await t.clickOn('.seq-frag-branch-label[data-frag-id="f2"]', { count: 2 });
  await t.type('stock very low');
  await t.press('Enter');
  d = await saved();
  t.check('double-click renames a branch', d.fragments.find((f) => f.id === 'f2').branches[0].label === 'stock very low');
  // f1 (alt m4..m6, else at m6): drag the else divider up one row, then delete it
  const div = await t.at('.seq-div-hit[data-frag-id="f1"]');
  await t.dragTo(div.x + 120, div.y, div.x + 120, await gapY('m4', 'm5'), { steps: 8 });
  d = await saved();
  const f1c = d.fragments.find((f) => f.id === 'f1');
  await t.press('Delete');
  d = await saved();
  t.check('a divider drags between rows, and Delete removes it (the branches merge)', f1c.elseAt === 'm5' && d.fragments.find((f) => f.id === 'f1').elseAt === undefined, JSON.stringify(f1c));
  await t.clickOn('.frame-tag[data-frag-id="f2"] .seq-frag-kind');
  await t.clickOn('.seq-ab-btn[data-act="fkind"][data-value="loop"]');
  d = await saved();
  f2c = d.fragments.find((f) => f.id === 'f2');
  t.check('changing a frame away from alt removes its branches', f2c.kind === 'loop' && !f2c.branches && f2c.elseAt === undefined, JSON.stringify(f2c));

  // Notes: add, edit (Shift+Enter breaks a line), move, stretch
  await t.open(page);
  await t.clickOn('.seq-msg-label[data-edge-id="m2"]');
  await addTile('#btn-add-note');
  const noteEdit = await editing();
  await t.type('Held for 15 min');
  await t.press('Enter', { modifiers: 8 });
  await t.type('then released');
  await t.press('Enter');
  d = await saved();
  const n1 = d.notes && d.notes[0];
  t.check('Note adds a note under the selected message over its sender, text in edit (Shift+Enter breaks a line)',
    noteEdit === 'Note' && n1 && n1.over === 'p2' && n1.after === 'm2' && n1.text === 'Held for 15 min\nthen released' && n1.id === 'n1', JSON.stringify(d.notes));
  const nb = await t.at('.note');
  const target = await lifelineAt('p3', 0);
  await t.dragTo(nb.x, nb.y, nb.x + (target.x - (await lifelineAt('p2', 0)).x), (await gapY('m4', 'm5')), { steps: 8 });
  d = await saved();
  t.check('dragging a note moves it to another row gap and lifeline', d.notes[0].over === 'p3' && d.notes[0].before === 'm5' && d.notes[0].after === undefined, JSON.stringify(d.notes[0]));
  await t.clickOn('.note');
  const st = await t.at('[data-handle][data-role="stretch"]');
  const wh = await lifelineAt('p4', st.y);
  await t.dragTo(st.x, st.y, wh.x, st.y);
  d = await saved();
  t.check("the note's stretch handle spans it over a second lifeline", JSON.stringify(d.notes[0].over) === '["p3","p4"]', JSON.stringify(d.notes[0]));
  // A long single-lifeline note expands into open space toward the next lifeline, and wraps inside its box in edit mode
  await t.clickOn('.seq-msg-label[data-edge-id="m2"]');
  await addTile('#btn-add-note');
  const longNoteText = 'Start with benefits[].levelCode and resolve overrides before keeping one OPEX per Benefit';
  await t.type(longNoteText);
  await t.press('Enter');
  const noteGeom = await t.ev(`(() => {
    const cards = [...document.querySelectorAll('.note')];
    const card = cards[cards.length - 1];
    const r = card.getBoundingClientRect();
    const p3 = document.querySelector('.seq-lifeline[data-node-id="p3"]').getBoundingClientRect();
    return { w: r.width, right: r.right, nextX: p3.left + p3.width / 2, id: card.dataset.noteId };
  })()`);
  t.check('a long single-lifeline note expands toward the next lifeline without crossing it',
    noteGeom.w > 184 && noteGeom.right < noteGeom.nextX, JSON.stringify(noteGeom));
  const lnPos = await t.at(`.note[data-note-id="${noteGeom.id}"]`);
  await t.click(lnPos.x, lnPos.y, { count: 2 });
  const editWrap = await t.ev(`(() => {
    const card = document.querySelector('.note[data-note-id="${noteGeom.id}"]');
    const nt = card && card.querySelector('.note-text');
    if (!nt) return null;
    const cs = getComputedStyle(nt);
    const cr = card.getBoundingClientRect(), tr = nt.getBoundingClientRect();
    return { editable: nt.isContentEditable, ws: cs.whiteSpace, sw: nt.scrollWidth, cw: nt.clientWidth, ch: cr.height, th: tr.height };
  })()`);
  await t.press('Escape');
  t.check('editing a sequence note wraps text inside the text box without clipping',
    editWrap && editWrap.editable && editWrap.ws === 'pre-wrap' && editWrap.sw <= editWrap.cw + 2 && editWrap.ch >= editWrap.th,
    JSON.stringify(editWrap));

  // --- Frame-aware drop slots (review fixes S1): the end (and start) of a frame, inside it or just outside it ---
  // On the checkout page f1 (alt) spans m4..m6, m7 follows it, and f2 (opt) spans m2..m3.
  await t.open(page);
  f1Bottom = await frameEdge('f1', 'bottom');
  // The drawn message is the one id the page did not start with
  const fresh = (dk) => dk.messages.findIndex((m) => !/^m[1-7]$/.test(m.id));
  d = await drawAt('p2', f1Bottom - 10, 'p1');
  let at = fresh(d);
  t.check('a message drawn just inside the end of a frame becomes its last message', at === 6 && d.fragments.find((f) => f.id === 'f1').to === d.messages[at].id, JSON.stringify(d.fragments));
  await t.open(page);
  f1Bottom = await frameEdge('f1', 'bottom');
  d = await drawAt('p2', f1Bottom + 12, 'p1');
  at = fresh(d);
  t.check('a message drawn just below the same frame stays outside it', at === 6 && d.fragments.find((f) => f.id === 'f1').to === 'm6', JSON.stringify(d.fragments));
  await t.open(page);
  d = await drawAt('p1', (await frameEdge('f2', 'top')) + 28, 'p2');
  at = fresh(d);
  t.check('a message drawn just inside the start of a frame becomes its first message', at === 1 && d.fragments.find((f) => f.id === 'f2').from === d.messages[at].id, JSON.stringify(d.fragments));

  // A branch divider has a slot on each side: the end of the branch above and the start of the branch below
  const divY = () => t.ev(`(() => document.querySelector('.seq-div-hit[data-frag-id="f1"]').getBoundingClientRect().top)()`);
  const branchAt = (dk) => { const f = dk.fragments.find((x) => x.id === 'f1'); return f.branches ? f.branches[0].at : f.elseAt; };
  await t.open(page);
  d = await drawAt('p2', (await divY()) + 20, 'p3');
  at = fresh(d);
  t.check('a message drawn just below a branch divider starts that branch', at === 5 && branchAt(d) === d.messages[at].id, JSON.stringify(d.fragments));
  await t.open(page);
  d = await drawAt('p2', (await divY()) - 12, 'p3');
  at = fresh(d);
  t.check('a message drawn just above a branch divider ends the branch above', at === 5 && branchAt(d) === 'm6', JSON.stringify(d.fragments));

  });

  // --- Drag Frame and Note from the dock ---
  await t.section('drag-draw-save', async () => {
  // On the checkout page order[1] and order[2] are neighbours; halfway between their lifelines is away from both
  const m2Line = () => t.at('.seq-line[data-edge-id="m2"]');
  // A new note is the one whose id was not there before the drag
  const noteIds = async () => new Set(((await saved()).notes || []).map((n) => n.id));
  await t.open(page);
  let had = await noteIds();
  await openAdd();
  let dockBtn = await t.at('#btn-add-note'), dockRow = await m2Line();
  let a2 = await lifelineAt(order[1].id, dockRow.y - 20), a3 = await lifelineAt(order[2].id, dockRow.y - 20);
  await t.dragTo(dockBtn.x, dockBtn.y, (a2.x + a3.x) / 2, dockRow.y - 20, { steps: 10 });
  await t.press('Enter');
  d = await saved();
  let nn = (d.notes || []).find((n) => !had.has(n.id));
  t.check('a Note dragged from the dock to a spot away from the lifelines stays there (place, no over)',
    !!nn && nn.over === undefined && nn.place > 1 && nn.place < 2 && (nn.before || nn.after), JSON.stringify(d.notes));
  await t.open(page);
  had = await noteIds();
  await openAdd();
  dockBtn = await t.at('#btn-add-note'); dockRow = await m2Line();
  a3 = await lifelineAt(order[2].id, dockRow.y - 20);
  await t.dragTo(dockBtn.x, dockBtn.y, a3.x + 10, dockRow.y - 20, { steps: 10 });
  await t.press('Enter');
  d = await saved();
  nn = (d.notes || []).find((n) => !had.has(n.id));
  t.check('a Note dragged from the dock onto a lifeline sits over it', !!nn && nn.over === order[2].id && nn.place === undefined, JSON.stringify(d.notes));
  // Drag that note away from every lifeline: it becomes a free note
  // The checkout page has no notes of its own, so the new one is the only card (its live id is not the saved n1)
  const noteEl = await t.at('.note');
  a2 = await lifelineAt(order[1].id, noteEl.y);
  a3 = await lifelineAt(order[2].id, noteEl.y);
  await t.dragTo(noteEl.x, noteEl.y, noteEl.x - (a3.x - a2.x) / 2, noteEl.y, { steps: 10 });
  d = await saved();
  const moved = d.notes.find((n) => n.id === nn.id);
  t.check('a note dragged away from every lifeline becomes a free note', moved.over === undefined && moved.place > 1 && moved.place < 2, JSON.stringify(moved));
  await t.open(page);
  await openAdd();
  dockBtn = await t.at('#btn-frame');
  const m7r = await t.at('.seq-line[data-edge-id="m7"]');
  await t.dragTo(dockBtn.x, dockBtn.y, m7r.x, m7r.y - 25, { steps: 10 });
  await t.press('Enter');
  d = await saved();
  const nf2 = d.fragments.find((f) => !['f1', 'f2'].includes(f.id));
  t.check('a Frame dragged from the dock onto an arrow wraps that arrow', !!nf2 && nf2.from === 'm7' && nf2.to === 'm7', JSON.stringify(d.fragments));
  // Onto the bottom part of another frame: the arrow there (m6, f1's last), not the next one
  await t.open(page);
  await openAdd();
  dockBtn = await t.at('#btn-frame');
  const m6r = await t.at('.seq-line[data-edge-id="m6"]');
  await t.mouse('mouseMoved', dockBtn.x, dockBtn.y);
  await t.mouse('mousePressed', dockBtn.x, dockBtn.y, { button: 'left', buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 8; i++) await t.mouse('mouseMoved', dockBtn.x + (m6r.x - dockBtn.x) * i / 8, dockBtn.y + (m6r.y + 12 - dockBtn.y) * i / 8, { buttons: 1 });
  const ghostShown = await t.ev(`(() => { const g = document.querySelector('.seq-frame-ghost'); return !!g && getComputedStyle(g).display === 'block'; })()`);
  await t.mouse('mouseReleased', m6r.x, m6r.y + 12, { button: 'left', buttons: 0, clickCount: 1 });
  await t.press('Enter');
  d = await saved();
  const nf3 = d.fragments.find((f) => !['f1', 'f2'].includes(f.id));
  t.check('dragging Frame shows the frame outline, and dropping it low in another frame wraps the arrow there',
    ghostShown && !!nf3 && nf3.from === 'm6' && nf3.to === 'm6', `${ghostShown} ${JSON.stringify(d.fragments)}`);
  // Every selection's action bar has an icon-only delete; the dock has none
  await t.clickOn('.seq-msg-label[data-edge-id="m2"]');
  const delMsg = await t.ev(`(() => { const b = document.querySelector('.seq-actionbar .seq-ab-btn[data-act="delete"]'); return b ? [b.textContent.trim(), b.title] : null; })()`);
  const dockDel = await t.ev(`getComputedStyle(document.getElementById('btn-delete-selection')).display`);
  t.check('a message\'s action bar has an icon-only delete with a tooltip, and the dock shows no Delete', !!delMsg && delMsg[0] === '' && /Delete/.test(delMsg[1]) && dockDel === 'none', JSON.stringify([delMsg, dockDel]));
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="delete"]');
  d = await saved();
  t.check('that delete removes the message', !d.messages.some((m) => m.id === 'm2'), JSON.stringify(d.messages.map((m) => m.id)));
  // A frame's bin asks: frame only (messages stay) or frame with its messages
  await t.open(page);
  await t.clickOn('.frame-tag[data-frag-id="f2"] .seq-frag-text');
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="delete-frame"]');
  const choices = await t.ev(`JSON.stringify([...document.querySelectorAll('.confirm .confirm-actions button')].map((b) => b.textContent))`);
  await t.clickOn('.confirm-alt');
  d = await saved();
  t.check('a frame\'s bin offers Frame only, which removes the frame and keeps its messages',
    choices === JSON.stringify(['Cancel', 'Frame only', 'Frame and 2 messages']) && !d.fragments.some((f) => f.id === 'f2') && d.messages.some((m) => m.id === 'm2'), choices);
  await t.clickOn('.frame-tag[data-frag-id="f1"] .seq-frag-text');
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="delete-frame"]');
  await t.clickOn('.confirm-ok');
  d = await saved();
  t.check('and Frame and its messages removes both', !d.fragments.some((f) => f.id === 'f1') && !d.messages.some((m) => ['m4', 'm5', 'm6'].includes(m.id)), JSON.stringify(d.messages.map((m) => m.id)));

  // A person who starts the flow gets no bar (the rest of the rules: dev/e2e_activations.mjs)
  await t.open(page);
  const callerBar = await t.ev(`[...document.querySelectorAll('.seq-activation[data-node-id="p1"]')].length`);
  t.check('a person who starts the flow gets no activation bar', callerBar === 0, String(callerBar));

  // Move a message across the frame's end, both ways
  await t.open(page);
  f1Bottom = await frameEdge('f1', 'bottom');
  const m7 = await t.at('.seq-msg-label[data-edge-id="m7"]');
  const m7Line = await t.at('.seq-line[data-edge-id="m7"]');
  await t.dragTo(m7.x, m7.y, m7.x, m7.y + (f1Bottom - 10 - m7Line.y), { steps: 8 });
  d = await saved();
  t.check('a message moved up to just inside the end of a frame joins it', d.messages[6].id === 'm7' && d.fragments.find((f) => f.id === 'f1').to === 'm7', JSON.stringify(d.fragments));
  await t.open(page);
  const m6 = await t.at('.seq-msg-label[data-edge-id="m6"]');
  const m6Line = await t.at('.seq-line[data-edge-id="m6"]');
  await t.dragTo(m6.x, m6.y, m6.x, m6.y + (f1Bottom + 12 - m6Line.y), { steps: 8 });
  d = await saved();
  t.check('the last message of a frame moved to just below it leaves the frame', d.messages[5].id === 'm6' && d.fragments.find((f) => f.id === 'f1').to === 'm5', JSON.stringify(d.fragments));

  // A note at the end of a frame: inside it (after the last message) or just outside (before the next message)
  await t.open(page);
  await t.clickOn('.seq-msg-label[data-edge-id="m2"]');
  await addTile('#btn-add-note');
  await t.press('Enter');
  f1Bottom = await frameEdge('f1', 'bottom');
  let nb2 = await t.at('.note', 0.5, 0);   // a note's drop slot follows its top edge
  await t.dragTo(nb2.x, nb2.y, nb2.x, f1Bottom - 10, { steps: 8 });
  d = await saved();
  const inBox = await t.ev(`(() => { const n = document.querySelector('.note').getBoundingClientRect(), f = document.querySelector('.seq-frag-box[data-frag-id="f1"]').getBoundingClientRect(); return n.top >= f.top && n.bottom <= f.bottom; })()`);
  t.check('a note dropped just inside the end of a frame is saved after its last message and drawn inside it', d.notes[0].after === 'm6' && d.notes[0].before === undefined && inBox, JSON.stringify(d.notes[0]));
  nb2 = await t.at('.note', 0.5, 0);
  await t.dragTo(nb2.x, nb2.y, nb2.x, (await frameEdge('f1', 'bottom')) + 12, { steps: 8 });
  d = await saved();
  t.check('a note dropped just below the same frame is saved before the next message', d.notes[0].before === 'm7' && d.notes[0].after === undefined, JSON.stringify(d.notes[0]));

  // --- The + below the last message (S2) ---
  await t.open(page);
  const lastY = (await t.at('.seq-line[data-edge-id="m7"]')).y;
  let plusBelow = true;
  for (const pid of ['p1', 'p2', 'p3', 'p4']) {
    const a = await lifelineAt(pid, lastY + 34);
    await t.mouse('mouseMoved', a.x + 80, lastY + 34);
    await t.mouse('mouseMoved', a.x, lastY + 34);
    await sleep(80);
    plusBelow = plusBelow && (await t.ev(`getComputedStyle(document.querySelector('.seq-plus')).display === 'flex'`));
  }
  t.check('the + shows 34px below the last message on every lifeline', plusBelow);
  d = await drawAt('p2', lastY + 34, 'p3');
  t.check('drawn from that + the message is appended', d.messages.length === 8 && d.messages[7].label === 'Message' && d.messages[7].from === 'p2' && d.messages[7].to === 'p3', JSON.stringify(d.messages[7]));

  // --- Drawing a message needs a deliberate drag (S3) ---
  await t.open(page);
  const yG = await gapY('m1', 'm2'), msgCount = () => count('.seq-msg-label');
  const near = await lifelineAt('p3', yG), other = await lifelineAt('p4', yG), mid = (near.x + other.x) / 2;
  const tryDraw = async (path) => {
    await t.mouse('mouseMoved', near.x + 80, yG);
    await t.mouse('mouseMoved', near.x, yG);
    await sleep(80);
    const plus = await t.at('.seq-plus');
    await t.mouse('mousePressed', plus.x, plus.y, { button: 'left', buttons: 1, clickCount: 1 });
    for (const [x, y] of path(plus)) { await t.mouse('mouseMoved', x, y, { button: 'left', buttons: 1 }); await sleep(15); }
    const [x, y] = path(plus).pop();
    await t.mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
    await sleep(80);
  };
  await tryDraw((p) => [[p.x + 6, p.y + 8], [p.x + 20, p.y + 10]]);
  t.check('a 20px drag and release creates nothing', (await msgCount()) === 7, String(await msgCount()));
  await tryDraw((p) => [[p.x + 40, p.y + 8], [mid, p.y + 8]]);
  t.check('a release midway between two lifelines creates nothing', (await msgCount()) === 7, String(await msgCount()));
  await tryDraw((p) => [[p.x + 30, p.y + 8], [p.x + 70, p.y + 8]]);
  t.check('a release out to the side of its own lifeline creates nothing', (await msgCount()) === 7, String(await msgCount()));
  await tryDraw((p) => [[p.x + 70, p.y + 8], [p.x + 90, p.y + 8], [other.x, p.y + 8]]);
  t.check('a release on another lifeline creates a message', (await msgCount()) === 8, String(await msgCount()));
  await t.press('Enter');
  await t.open(page);
  await tryDraw((p) => [[p.x + 30, p.y + 8], [p.x + 70, p.y + 8], [p.x + 8, p.y + 20]]);
  await t.press('Enter');
  t.check('out 70px and back onto its own lifeline creates a self-message', (await msgCount()) === 8 && (await saved()).messages.some((m) => m.from === 'p3' && m.to === 'p3'), String(await msgCount()));

  // Draw from a lifeline or an activation bar: a drag to another lifeline adds a message from that row gap. Drawn back
  // to a caller whose call is still open, it is the call's reply; otherwise a call. A click selects the participant.
  await t.open(page);
  const barAt = (pid, y) => t.ev(`(() => { const r = [...document.querySelectorAll('.seq-activation[data-node-id="${pid}"]')]
    .map((b) => b.getBoundingClientRect()).find((b) => b.top <= ${y} && ${y} <= b.bottom); return r ? { x: r.left + r.width / 2, y: ${y} } : null; })()`);
  const gy = await gapY('m2', 'm3');
  const bar = await barAt('p4', gy);
  const shop = await lifelineAt('p2', gy);
  await t.dragTo(bar.x, bar.y, shop.x, gy, { steps: 10 });
  await t.press('Enter');   // leave the label editor the new message opens in
  d = await saved();
  const fromBar = d.messages[2];
  t.check('a drag from an activation bar back to the caller adds the reply of the open call, in that row gap',
    !!bar && fromBar.from === 'p4' && fromBar.to === 'p2' && fromBar.kind === 'reply' && d.messages[3].id === 'm3', JSON.stringify(fromBar));
  const gy2 = await gapY('m1', 'm2');
  const cust = await lifelineAt('p1', gy2), pay = await lifelineAt('p3', gy2);
  await t.dragTo(cust.x, gy2, pay.x, gy2, { steps: 10 });
  await t.press('Enter');
  d = await saved();
  t.check('a drag from a lifeline with no bar adds a call', d.messages[1].from === 'p1' && d.messages[1].to === 'p3' && d.messages[1].kind === 'sync', JSON.stringify(d.messages[1]));
  const msgsBefore = d.messages.length;
  const c1 = await lifelineAt('p1', await gapY('m4', 'm5'));
  await t.dragTo(c1.x, c1.y, c1.x + 6, c1.y + 14, { steps: 4 });
  const msgsAfter = (await saved()).messages.length;
  t.check('a wobble along a lifeline draws nothing', msgsAfter === msgsBefore, `${msgsBefore} -> ${msgsAfter}`);
  const barClick = await barAt('p4', await gapY('m2', 'm3'));
  await t.click(barClick.x, barClick.y);
  t.check('a click on an activation bar (or a lifeline) selects nothing: the bar belongs to the pill',
    await t.ev(`document.querySelector('.seq-participant.selected')?.dataset.nodeId ?? null`) === null && (await count('.seq-actionbar')) === 0);

  // Keyboard: arrows walk, Enter edits, Tab moves to the detail, Alt+Down moves, Shift+Down grows a range
  await t.open(page);
  await t.click(5, 300);   // focus the page (a blank spot of the viewport)
  await t.press('ArrowDown');
  await t.press('ArrowDown');
  const k1 = await t.ev(`document.querySelector('.seq-msg-label.selected')?.dataset.edgeId`);
  await t.press('Enter');
  await t.type('Reserve items');
  await t.press('Tab');
  const inDetail = await t.ev(`document.activeElement?.classList.contains('seq-msg-detail-text')`);
  await t.type('sku, quantity');
  await t.press('Enter');
  d = await saved();
  t.check('arrow keys walk the messages; Enter edits; Tab moves on to the detail', k1 === 'm2' && inDetail && d.messages[1].label === 'Reserve items' && d.messages[1].detail === 'sku, quantity', `${k1} ${inDetail} ${JSON.stringify(d.messages[1])}`);
  await t.press('ArrowDown', { modifiers: 1 });
  d = await saved();
  t.check('Alt+Down moves the selected message one row (into the frame rule)', d.messages[2].id === 'm2', d.messages.map((m) => m.id).join());
  await t.press('ArrowDown', { modifiers: 8 });
  await t.press('ArrowDown', { modifiers: 8 });
  t.check('Shift+Down grows the range', (await count('.seq-msg-label.selected')) === 3);
  await t.press('ArrowRight');
  t.check('Left/Right walk the participants', (await count('.seq-participant.selected')) === 1);

  // Auto-Tidy and save path
  await t.clickOn('#btn-auto-tidy');
  await t.press('s', { modifiers: 2 });
  t.check('Auto-Tidy and Ctrl+S run without errors', t.errors.length === 0, t.errors.join(' | '));

  // Round-trip parity: a generated page saved without edits writes its data block byte-identical (the page's
  // toDisk + formatJson agree with scripts/disk_format.py), and no positions are saved
  for (const [what, file] of [['the checkout page', page], ['a page using every new field', long]]) {
    await t.open(file);
    const gen = block(readFileSync(file, 'utf8'));
    await t.press('s', { modifiers: 2 });
    await sleep(300);
    const savedBlock = await t.ev(`document.getElementById('diagram-data').textContent`);
    t.check(`Save without edits writes the data block byte-identical (${what}), with no positions`,
      savedBlock === gen && !/"(x|y|w|h|elseY|dividers|hidden|layout)":/.test(savedBlock), JSON.stringify(savedBlock.slice(0, 200)));
  }

  });

  // --- Reading a long diagram (steps 2 and 3) ---
  await t.section('long-rails-lifespans', async () => {
  await t.open(long);
  const initView = await t.ev(`(() => {
    const c = document.getElementById('seq-canvas').getBoundingClientRect();
    const v = document.getElementById('viewport').getBoundingClientRect();
    return { cTop: c.top, vTop: v.top, vBottom: v.bottom };
  })()`);
  const initScale = await stageScale();
  t.check('long sequence opens at readable zoom (>= 0.85) with top of canvas visible at top of viewport',
    initScale >= 0.85 && initView.cTop >= initView.vTop && initView.cTop < initView.vTop + 80, `${initScale} ${JSON.stringify(initView)}`);
  await t.clickOn('#btn-zoom-reset');
  await sleep(500);   // the camera glides (dur-camera); read the settled scale
  const fitScale = await stageScale();
  t.check('Fit (#btn-zoom-reset) zooms a long diagram out to show the whole diagram (< 0.5)', fitScale > 0 && fitScale < 0.5, String(fitScale));
  t.check('the long page renders every message, frame and note without errors',
    (await count('.seq-msg-label')) === 42 && (await count('.frame-tag')) === 7 && (await count('.note')) === 4 && t.errors.length === 0, t.errors.join(' | '));
  // Collapse a phase: its messages hide, the numbers stay
  const num = (id) => t.ev(`document.querySelector('.seq-msg-label[data-edge-id="${id}"] .seq-msg-num')?.textContent`);
  await t.clickOn('.frame-tag[data-frag-id="f1"] .chevron');
  const sum = await t.ev(`document.querySelector('.frame-summary')?.textContent`);
  t.check('collapsing a frame hides its messages behind one summary row and keeps every step number',
    sum === '9 messages hidden (steps 2–10)' && (await count('.seq-msg-label')) === 33 && (await num('m11')) === '11' && (await num('m1')) === '1', `${sum} ${await count('.seq-msg-label')}`);
  await t.press('Escape');   // the bar is not zoomed: at this zoom it would cover the row
  await t.clickOn('.frame-summary');
  t.check('clicking the summary row expands the frame again', (await count('.seq-msg-label')) === 42 && (await count('.frame-summary')) === 0);
  // Focus
  await t.press('Escape');   // the expanded frame is selected: its bar sits above it, over the participants
  await t.clickOn('.seq-participant[data-node-id="spm"]');
  const dim = await count('.seq-msg-label.is-dim');
  await t.clickOn('.seq-msg-label[data-edge-id="m6"]');
  t.check('a selected participant dims the messages that do not touch it; a selected message lights its two boxes',
    dim > 20 && dim < 42 && (await count('.seq-participant.linked')) === 2);
  // Pan down: the participant row is pinned at the top of the viewport; an SVG export has it at the top
  await t.press('Escape');
  await t.ev(t.key('=', { ctrlKey: true }));
  await t.settle();
  // Scroll incrementally across the navbar boundary: participant pills must never dip above safeTop and jump back down
  const smoothSeqPin = await t.ev(`(() => {
    const vp = document.getElementById('viewport'), safeTop = Math.max(vp.getBoundingClientRect().top, ...[...document.querySelectorAll('header .toolbar-left, header .toolbar-right')].map((el) => el.getBoundingClientRect().bottom));
    let minTop = Infinity;
    for (let i = 0; i < 20; i++) {
      vp.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 20, deltaMode: 0, clientX: 600, clientY: 400 }));
      minTop = Math.min(minTop, document.querySelector('.seq-participant').getBoundingClientRect().top);
    }
    return { minTop: Math.round(minTop), safeTop: Math.round(safeTop) };
  })()`);
  t.check('scrolling participant pills past the navbar never lets them dip above safeTop and jump down',
    smoothSeqPin.minTop >= smoothSeqPin.safeTop - 1, JSON.stringify(smoothSeqPin));
  // A wheel over the viewport scrolls the canvas (synthetic: the CDP mouseWheel event would also work, but the
  // shell's own test drives the wheel this way)
  await t.ev(`document.getElementById('viewport').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 1500, deltaMode: 0, clientX: 600, clientY: 400 }))`);
  await sleep(100);
  const pinned = await t.ev(`(() => { const c = document.getElementById('seq-canvas'); const b = document.querySelector('.seq-participant').getBoundingClientRect();
    const v = document.getElementById('viewport').getBoundingClientRect();
    const safeTop = Math.max(v.top, ...[...document.querySelectorAll('header .toolbar-left, header .toolbar-right')].map((el) => el.getBoundingClientRect().bottom));
    return c.classList.contains('seq-pinned') && b.top >= safeTop - 1 && b.top < safeTop + 40; })()`);
  t.check('panned down, the participant row is pinned at the top of the viewport', pinned);
  // Every pill stays on screen, in its own column (the row only moves down), wearing a halo and a swatch fill
  const pills = await t.ev(`(() => { const v = document.getElementById('viewport').getBoundingClientRect(), c = document.getElementById('seq-canvas');
    return [...document.querySelectorAll('.seq-participant')].map((e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
      const life = document.querySelector('.seq-lifeline[data-node-id="' + e.dataset.nodeId + '"]').getBoundingClientRect();
      return { vis: r.top >= v.top - 1 && r.bottom <= v.bottom, col: Math.abs((r.left + r.right) / 2 - (life.left + life.right) / 2) < 2, halo: /\\d+px/.test(cs.boxShadow) && cs.boxShadow !== 'none', round: parseFloat(cs.borderTopLeftRadius) > 10 }; }); })()`);
  t.check('panned down, every participant pill is visible, over its lifeline, with a halo and round ends', pills.length > 0 && pills.every((q) => q.vis && q.col && q.halo && q.round), JSON.stringify(pills));
  const svgText = await t.ev(`new Promise(res => {
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { URL.createObjectURL = orig; b.text().then(res); return 'blob:x'; };
    document.querySelector('[data-export="svg"]').click();
  })`);
  t.check('an SVG export shows the row unpinned (no band, no offset)', !/seq-pin-band|translate: 0px \d/.test(svgText) && !/translate:\s*0px\s+[1-9]/.test(svgText) && svgText.length > 1000);

  // --- Rails and Focus (step 2) ---
  // The long diagram has phases for most of its messages: wrap the three loose ones (steps 17-19) in a frame too, so that
  // every participant outside the SPM phase has something to fold. Then Focus on SPM.
  await openFit(long);
  const canvasW = () => t.ev(`document.getElementById('seq-canvas').offsetWidth`);
  const rails = () => t.ev(`JSON.stringify([...document.querySelectorAll('.seq-participant.is-rail')].map((e) => e.dataset.nodeId))`);
  await t.clickOn('.seq-msg-label[data-edge-id="m17"]');
  await t.clickOn('.seq-msg-label[data-edge-id="m19"]', { modifiers: 8 });
  await addTile('#btn-frame');
  await t.type('Status update');
  await t.press('Enter');
  await t.press('Escape');
  const wideW = await canvasW();
  t.check('with every frame expanded there are no rails, and the Show all button is not offered',
    (await count('.seq-participant.is-rail')) === 0 && (await t.ev(`document.getElementById('btn-show-all').hidden`)), `${await rails()}`);
  await t.clickOn('.frame-tag[data-frag-id="f3"] .seq-frag-focus');
  const narrowW = await canvasW();
  const railList = JSON.parse(await rails());
  const railBox = await t.ev(`(() => { const e = document.querySelector('.seq-participant.is-rail'); return e ? e.getBoundingClientRect().width / (document.getElementById('seq-canvas').getBoundingClientRect().width / document.getElementById('seq-canvas').offsetWidth) : 0; })()`);
  t.check('Focus on a phase collapses every other top-level frame and expands that one',
    (await summaries()) === 4 && (await t.ev(`!document.querySelector('.frame-tag[data-frag-id="f3"]').classList.contains('is-collapsed')`)), `${await summaries()}`);
  t.check('the participants the other phases leave become rails, RAIL_W wide', railList.sort().join() === 'bus,db,job,pol' && Math.round(railBox) === 36, `${railList} ${railBox}`);
  t.check('Focus on SPM makes the canvas at least 35% narrower', narrowW <= wideW * 0.65, `${wideW} -> ${narrowW} (${(100 - 100 * narrowW / wideW).toFixed(1)}%)`);
  t.check('the Show all button appears while a frame is collapsed', !(await t.ev(`document.getElementById('btn-show-all').hidden`)));
  await t.press('z', { modifiers: 2 });
  t.check('Focus is one undo step', (await summaries()) === 0 && (await count('.seq-participant.is-rail')) === 0 && (await canvasW()) === wideW, `${await summaries()} ${await rails()}`);
  await t.press('y', { modifiers: 2 });
  t.check('and one redo step', (await summaries()) === 4 && (await count('.seq-participant.is-rail')) === 4);
  // A rail: select it, hover shows the name, and Show opens the frames that hide it
  await t.clickOn('.seq-participant.is-rail[data-node-id="spm"], .seq-participant.is-rail[data-node-id="bus"]');
  const tip = await t.ev(`(() => { const e = document.querySelector('.seq-participant.is-rail.selected .seq-rail-tip'); return e ? [e.textContent, getComputedStyle(e).display] : null; })()`);
  t.check('clicking a rail selects its participant and names it in full', !!tip && tip[0] === 'Service Bus' && tip[1] === 'block', JSON.stringify(tip));
  t.check('its frames stay collapsed, and its action bar offers Show', (await summaries()) === 4 && (await count('.seq-actionbar .seq-ab-btn[data-act="show"]')) === 1);
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="show"]');
  t.check('Show expands the frames that hide the participant, so it is no longer a rail',
    !JSON.parse(await rails()).includes('bus') && (await summaries()) < 4 && (await count('.seq-participant.is-rail')) < 4, `${await rails()} ${await summaries()}`);
  await t.clickOn('#btn-show-all');
  t.check('Show all expands every frame again (and then hides itself)', (await summaries()) === 0 && (await count('.seq-participant.is-rail')) === 0 && (await t.ev(`document.getElementById('btn-show-all').hidden`)));
  // Focus is a toggle in the frame's tag; the frame's action bar has no Focus, a single row with colour picker, and one bin
  await t.clickOn('.frame-tag[data-frag-id="f3"] .seq-frag-kind, .frame-tag[data-frag-id="f3"] .seq-frag-text');
  const fbar = await t.ev(`JSON.stringify([...document.querySelectorAll('.seq-actionbar .seq-ab-btn')].filter((b) => /delete/.test(b.dataset.act)).map((b) => [b.dataset.act, b.textContent.trim(), !!b.title]))`);
  const hasPicker = (await count('.seq-actionbar .swatch-trigger')) === 1;
  t.check('a frame\'s action bar has no Focus, a colour picker trigger, and one bin icon with a tooltip',
    (await count('.seq-actionbar .seq-ab-btn[data-act="focus"]')) === 0 && fbar === JSON.stringify([['delete-frame', '', true]]) && hasPicker, `${fbar} picker=${hasPicker}`);
  await t.clickOn('.frame-tag[data-frag-id="f3"] .seq-frag-focus');
  const viaBar = await summaries();
  await t.clickOn('.frame-tag[data-frag-id="f3"] .seq-frag-focus');
  t.check('pressing Focus again on the focused frame shows everything', viaBar === 4 && (await summaries()) === 0, `${viaBar} ${await summaries()}`);
  // Drawing a message to a rail opens the frames that hide it first
  await t.clickOn('.frame-tag[data-frag-id="f3"] .seq-frag-focus');
  await t.press('Escape');   // dismiss f3's action bar so it does not cover m14's row
  const railX = await t.ev(`(() => { const r = document.querySelector('.seq-life-hit[data-pid="pol"]').getBoundingClientRect(); return r.left + r.width / 2; })()`);
  const fromX = await t.ev(`(() => { const r = document.querySelector('.seq-life-hit[data-pid="spm"]').getBoundingClientRect(); return r.left + r.width / 2; })()`);
  const rowY = (await t.at('.seq-msg-label[data-edge-id="m14"]')).y + 14;
  await t.dragTo(fromX, rowY, railX, rowY, { steps: 10 });
  await t.press('Enter');
  t.check('drawing a message to a rail expands the frames that hide it, so it is never drawn into a collapsed frame',
    (await count('.seq-participant.is-rail[data-node-id="pol"]')) === 0 && t.errors.length === 0, `${await rails()} ${t.errors.join(' | ')}`);

  // --- Lifespans (step 3) ---
  await openFit(long);
  const boxTop = (pid) => t.ev(`parseFloat(document.querySelector('.seq-participant[data-node-id="${pid}"]').style.top)`);
  const lifeLen = (pid) => t.ev(`(() => { const l = document.querySelector('.seq-lifeline[data-node-id="${pid}"]'); return +l.getAttribute('y2') - +l.getAttribute('y1'); })()`);
  const fullH = await t.ev(`document.getElementById('seq-canvas').offsetHeight`);
  const tallLife = await lifeLen('spm');
  await t.clickOn('#btn-lifespans');
  await t.settle();
  const trimmed = { spm: await boxTop('spm'), cust: await boxTop('cust'), job: await boxTop('job'), len: await lifeLen('spm') };
  t.check('Trim lifelines draws each box at the top of its lifeline, which ends in a short cap',
    trimmed.cust === 24 && trimmed.spm > 400 && trimmed.job > trimmed.spm && trimmed.len < tallLife / 2 && (await count('.seq-cap')) === 8, JSON.stringify(trimmed));
  t.check('the participants that start in the top rows stay in the top row; a header slot makes the diagram taller, not wider',
    (await t.ev(`document.getElementById('seq-canvas').offsetHeight`)) > fullH && (await t.ev(`document.getElementById('btn-lifespans').getAttribute('aria-checked')`)) === 'true');
  await t.press('z', { modifiers: 2 });
  await t.settle();
  t.check('the toggle is one undo step', (await count('.seq-cap')) === 0 && (await boxTop('spm')) === 24 && (await lifeLen('spm')) === tallLife);
  await t.press('y', { modifiers: 2 });
  // The pinned row names only the lifelines alive under it, at two scroll positions
  const scrollTo = async (sel, y) => {
    for (let i = 0; i < 6; i++) {
      const cur = await t.ev(`document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect().top`);
      if (Math.abs(cur - y) < 12) return;
      await t.ev(`document.getElementById('viewport').dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: ${cur - y}, deltaMode: 0, clientX: 600, clientY: 400 }))`);
      await sleep(80);
    }
  };
  const pinnedNow = () => t.ev(`(() => { const vp = document.getElementById('viewport').getBoundingClientRect();
    return JSON.stringify([...document.querySelectorAll('.seq-participant')].filter((e) => e.getBoundingClientRect().top < vp.top + 90 && e.getBoundingClientRect().bottom > vp.top && !e.classList.contains('is-gone')).map((e) => e.dataset.nodeId).sort()); })()`);
  await t.press('Escape');
  for (let i = 0; i < 4; i++) await t.ev(t.key('=', { ctrlKey: true }));   // about 100%: the viewport shows a few rows, as on a screen
  await t.settle();
  await scrollTo('.seq-line[data-edge-id="m14"]', 300);
  const posA = JSON.parse(await pinnedNow());
  await scrollTo('.seq-line[data-edge-id="m33"]', 300);
  const posB = JSON.parse(await pinnedNow());
  t.check('the pinned row shows only the lifelines alive at the rows under it (SPM phase: no Background Job, no bus yet)',
    posA.includes('spm') && posA.includes('cust') && !posA.includes('job') && !posA.includes('bus'), posA.join());
  t.check('further down it has dropped SPM and named Background Job and the bus, which have begun',
    !posB.includes('spm') && posB.includes('job') && posB.includes('bus'), posB.join());
  const exported = await t.ev(`new Promise(res => {
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { URL.createObjectURL = orig; b.text().then(res); return 'blob:x'; };
    document.querySelector('[data-export="svg"]').click();
  })`);
  t.check('an SVG export of a trimmed diagram has every box at the start of its lifeline (nothing pinned, nothing faded)',
    !/translate:\s*0px\s+[1-9]/.test(exported) && !/opacity:\s*0;/.test(exported.replace(/[^;]*seq-pin[^;]*;/g, '')) && exported.length > 1000);
  t.check('and no page errors so far', t.errors.length === 0, t.errors.join(' | '));

  // --- Shared columns and start / end handles (step 4) ---
  await openFit(long);
  await t.clickOn('#btn-lifespans');
  const gapAt = (a, b) => gapY(a, b);
  // Start handle: drag the Service Bus's start box up to before step 16 (its own first message is step 19)
  await t.clickOn('.seq-participant[data-node-id="bus"]');
  const hs = await t.at('[data-handle][data-role="pstart"]');
  await t.dragTo(hs.x, hs.y, hs.x, await gapAt('m15', 'm16'), { steps: 8 });
  d = await saved();
  t.check('a start handle drags a lifeline earlier: only outward, onto a message id', d.participants.find((q) => q.id === 'bus').start === 'm16', JSON.stringify(d.participants.find((q) => q.id === 'bus')));
  // Deleting the message a start override names must not leave a dangling id behind
  await t.clickOn('.seq-msg-label[data-edge-id="m16"]');
  await t.press('Delete');
  d = await saved();
  t.check('deleting the message a start names drops the override', !d.messages.some((m) => m.id === 'm16') && d.participants.every((q) => q.start === undefined || d.messages.some((m) => m.id === q.start)), JSON.stringify(d.participants.find((q) => q.id === 'bus')));
  await t.press('z', { modifiers: 2 });
  await t.clickOn('.seq-participant[data-node-id="bus"]');
  const hs2 = await t.at('[data-handle][data-role="pstart"]');
  await t.dragTo(hs2.x, hs2.y, hs2.x, await gapAt('m22', 'm23'), { steps: 8 });
  d = await saved();
  t.check('dragged back inside its own span, the override goes', d.participants.find((q) => q.id === 'bus').start === undefined);
  // End handle: the SPM lifeline (steps 7-16) ends later, at step 23
  await t.clickOn('.seq-participant[data-node-id="spm"]');
  const he = await t.at('[data-handle][data-role="pend"]');
  await t.dragTo(he.x, he.y, he.x, await gapAt('m23', 'm24'), { steps: 8 });
  d = await saved();
  t.check('an end handle drags the cap down onto a later message', d.participants.find((q) => q.id === 'spm').end === 'm23', JSON.stringify(d.participants.find((q) => q.id === 'spm')));
  // Share a column: drop Background Job's box (steps 27-36) on SPM's lifeline
  const jobBox = await t.at('.seq-participant[data-node-id="job"]');
  const spmLine = await lifelineAt('spm', jobBox.y);
  const widthBefore = await canvasW();
  await t.dragTo(jobBox.x, jobBox.y, spmLine.x, jobBox.y, { steps: 10 });
  d = await saved();
  const sameCol = await t.ev(`(() => { const l = (id) => document.querySelector('.seq-participant[data-node-id="' + id + '"]').style.left; return l('spm') === l('job'); })()`);
  t.check('dropping a box on another lifeline puts them in one column when their lifespans do not overlap',
    d.participants.find((q) => q.id === 'job').column === 'spm' && sameCol && (await canvasW()) < widthBefore, `${JSON.stringify(d.participants.find((q) => q.id === 'job'))} ${widthBefore} -> ${await canvasW()}`);
  // The end handle may not reach into the other participant's span
  await t.clickOn('.seq-participant[data-node-id="spm"]');
  const he2 = await t.at('[data-handle][data-role="pend"]');
  await t.dragTo(he2.x, he2.y, he2.x, await gapAt('m29', 'm30'), { steps: 8 });
  d = await saved();
  const hint1 = await t.ev(`document.querySelector('.hint')?.textContent`);
  t.check('a handle that would make the two lifespans overlap is refused, with the reason',
    d.participants.find((q) => q.id === 'spm').end === 'm23' && /^SPM and Background Job are both active at step 27$/.test(hint1 || ''), `${hint1} ${d.participants.find((q) => q.id === 'spm').end}`);
  // A box dropped on a lifeline it overlaps is refused with the reason
  const dbBox = await t.at('.seq-participant[data-node-id="db"]');
  const polLine = await lifelineAt('pol', dbBox.y);
  await t.dragTo(dbBox.x, dbBox.y, polLine.x, dbBox.y, { steps: 10 });
  const hint2 = await t.ev(`document.querySelector('.hint')?.textContent`);
  d = await saved();
  t.check('dropping a box where the lifespans overlap is refused, and the reason names both and the step',
    d.participants.find((q) => q.id === 'db').column === undefined && /^Policy Svc and Policy DB are both active at step 3$/.test(hint2 || '') && !(await t.ev(`document.querySelector('.seq-participant.is-dragging')`)), `${hint2}`);
  await t.clickOn('.seq-participant[data-node-id="job"]');
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="own"]');
  d = await saved();
  t.check('"Own column" in the action bar undoes the share', d.participants.find((q) => q.id === 'job').column === undefined);
  await t.press('z', { modifiers: 2 });
  t.check('and it is one undo step', (await t.ev(`(() => { const l = (id) => document.querySelector('.seq-participant[data-node-id="' + id + '"]').style.left; return l('spm') === l('job'); })()`)));
  await t.clickOn('#btn-lifespans');
  d = await saved();
  t.check('turning Trim lifelines off drops the shared columns (they need lifespans)', d.lifespans === undefined && d.participants.every((q) => q.column === undefined));
  t.check('no page errors in the column steps', t.errors.length === 0, t.errors.join(' | '));

  });

  // --- Participant colours (step 5) ---
  await t.section('colors-artifact', async () => {
  await t.open(page);
  const SKY = '1', AMBER = '2';   // palette slots: sky, amber
  const boxStyle = (pid) => t.ev(`(() => { const b = document.querySelector('.seq-participant[data-node-id="${pid}"]'); const c = getComputedStyle(b);
    return { top: c.borderTopWidth, topColor: c.borderTopColor, bg: c.backgroundColor, scoped: b.classList.contains('swatch-scope') }; })()`);
  const plain = await boxStyle('p2');
  await t.clickOn('.seq-participant[data-node-id="p2"]');
  await t.clickOn('.seq-actionbar .swatch-trigger');
  t.check('a participant\'s action bar has a "none" swatch and the nine palette swatches', (await count('.seq-actionbar .swatch-btn')) === 10);
  await t.clickOn(`.seq-actionbar .swatch-btn[data-value="${SKY}"]`);
  const coloured = await boxStyle('p2');
  const lifeStroke = await t.ev(`getComputedStyle(document.querySelector('.seq-lifeline[data-node-id="p2"]')).stroke`);
  const plainLife = await t.ev(`getComputedStyle(document.querySelector('.seq-lifeline[data-node-id="p3"]')).stroke`);
  const barFill = await t.ev(`(() => { const b = document.querySelector('.seq-activation[data-node-id="p2"]'); return b ? [b.classList.contains('swatch-scope'), getComputedStyle(b).stroke, getComputedStyle(b).fill] : null; })()`);
  t.check('a chosen swatch recolours the pill (over the position colour every participant gets), the lifeline and the activation bars',
    plain.scoped && coloured.scoped && coloured.bg !== plain.bg && lifeStroke !== plainLife
      && !!barFill && barFill[0] && barFill[1] !== 'rgb(100, 116, 139)', `${JSON.stringify([plain, coloured, lifeStroke, plainLife, barFill])}`);
  const keyItems = await t.ev(`[...document.querySelectorAll('.color-key-item')].map((e) => [e.querySelector('.color-key-label').textContent, e.querySelector('.color-key-label').dataset.hint])`);
  t.check('the first use of a colour adds a key entry with no label, prompting "What does sky mean?"', JSON.stringify(keyItems) === JSON.stringify([['', 'What does sky mean?']]), JSON.stringify(keyItems));
  await t.press('z', { modifiers: 2 });
  t.check('one undo takes the colour and the key entry away together (the pill returns to its position colour)', (await boxStyle('p2')).bg === plain.bg && (await count('.seq-key')) === 0);
  await t.press('y', { modifiers: 2 });
  await t.clickOn('.color-key-label', { count: 2 });
  await t.type('Our services');
  await t.press('Enter');
  d = await saved();
  t.check('the key label edits by double-click and is saved in colorKey, the participant colour as its slot',
    d.colorKey && d.colorKey[SKY] === 'Our services' && d.participants[1].color === SKY && Object.keys(d)[Object.keys(d).indexOf('participants') - 1] === 'colorKey', JSON.stringify([d.colorKey, d.participants[1]]));
  await t.clickOn('.seq-participant[data-node-id="p3"]');
  await t.clickOn('.seq-actionbar .swatch-trigger');
  await t.clickOn(`.seq-actionbar .swatch-btn[data-value="${AMBER}"]`);
  t.check('a second colour adds a second key entry', (await count('.color-key-item')) === 2);
  // Export: the SVG carries the colours and the key
  const topColor = (await boxStyle('p2')).topColor;
  const svgOut = await t.ev(`new Promise(res => {
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { URL.createObjectURL = orig; b.text().then(res); return 'blob:x'; };
    document.querySelector('[data-export="svg"]').click();
  })`);
  // the lifeline of the sky participant draws its slot's fixed line colour (--sw-1-line), inlined as computed rgb()
  const skyLineRgb = await t.ev(`(() => { const p = document.createElement('div'); p.style.color = 'var(--sw-1-line)'; document.body.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c; })()`);
  const hasSkyStroke = svgOut.includes(`stroke:${skyLineRgb}`);
  t.check('an SVG export carries the participant colours and the key, including its label', svgOut.includes('Our services') && hasSkyStroke
    && !/What does/.test(svgOut), `${svgOut.includes('Our services')} ${hasSkyStroke} (${skyLineRgb}) ${(svgOut.match(/.{30}What does.{30}/) || [''])[0]}`);
  // Clearing: "none" removes the colour, and an unused key entry is dropped on save
  await t.clickOn('.seq-participant[data-node-id="p2"]');
  await t.clickOn('.seq-actionbar .swatch-trigger');
  await t.clickOn('.seq-actionbar .swatch-btn[data-value="#ffffff"]');
  d = await saved();
  t.check('the first swatch is a real white (not the colour by position); a key entry no participant uses is dropped on save',
    d.participants[1].color === '#ffffff' && d.colorKey && !(SKY in d.colorKey) && AMBER in d.colorKey, JSON.stringify(d.colorKey));
  await t.clickOn('.seq-participant[data-node-id="p3"]');
  await t.clickOn('.seq-actionbar .swatch-trigger');
  await t.clickOn('.seq-actionbar .swatch-btn[data-value="#ffffff"]');
  d = await saved();
  t.check('with no colour left, the key goes too', d.colorKey === undefined && (await count('.seq-key')) === 0, JSON.stringify(d.colorKey));
  // Contrast: every swatch's line colour on the panel and on a frame's wash (one or two layers), both themes
  const contrast = () => t.ev(`(() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
    const rgb = (css) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = css; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2]]; };
    const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const over = (top, a, base) => top.map((v, i) => v * a + base[i] * (1 - a));
    const probe = document.createElement('div'); document.body.appendChild(probe);
    probe.style.color = 'var(--bg-panel)'; const panel = rgb(getComputedStyle(probe).color);
    const tints = ['1', '3', '2', '4', '5', '9'].map((n) => { probe.dataset.sw = n; return rgb(getComputedStyle(probe).getPropertyValue('--sw-line').trim()); });
    let min = 99;
    ['#e0f2fe', '#fef3c7', '#dcfce7', '#fee2e2', '#f3e8ff', '#ffedd5', '#ccfbf1', '#e0e7ff'].forEach((hex) => {
      const el = document.createElement('div'); el.className = 'swatch-scope'; el.style.setProperty('--swatch-color', hex); document.body.appendChild(el);
      el.style.color = 'var(--sw-line)'; const line = rgb(getComputedStyle(el).color);
      min = Math.min(min, ratio(line, panel));
      tints.forEach((c) => [0.07, 0.14].forEach((a) => { min = Math.min(min, ratio(line, over(c, a, panel))); }));
      el.remove();
    });
    probe.remove();
    return min;
  })()`);
  const lightMin = await contrast();
  await t.ev(`document.getElementById('btn-theme').click()`);
  const darkMin = await contrast();
  await t.ev(`document.getElementById('btn-theme').click()`);
  t.check('every swatch\'s line colour reaches 3:1 on the panel and on a frame\'s wash, in both themes', lightMin >= 3 && darkMin >= 3, `light ${lightMin.toFixed(2)} dark ${darkMin.toFixed(2)}`);
  t.check('no page errors in the colour steps', t.errors.length === 0, t.errors.join(' | '));

  // ?present: read-only, but frames still collapse and expand
  // The Present button toggles in place: the search is closed and cleared, folds are view only
  await openFit(long);
  await t.press('/'); await t.type('a');
  const dimmed = await count('.search-dim');
  await t.clickOn('#btn-present');
  t.check('sequence: entering Present closes and clears the search', dimmed > 0 && (await count('.search-dim')) === 0 && (await t.ev(`document.getElementById('search-bar').hidden`)));
  await t.clickOn('.frame-tag[data-frag-id="f5"] .chevron');
  await t.press('Escape');
  t.check('sequence: Esc exits in one press, a fold made while presenting leaves no unsaved badge, undo step or collapsed item',
    !(await t.ev(`document.body.classList.contains('presentation')`)) && !(await t.ev(`/unsaved/i.test(document.getElementById('save-status').textContent)`))
    && (await t.ev(`document.getElementById('btn-undo').disabled`)) && (await count('.frame-summary')) === 0 && t.errors.length === 0, t.errors.join(' | '));

  await openFit(long, '?present');

  { // present mode: a drag, a double-click, Delete and Ctrl+Z change nothing, and no editor opens
    const sel = '.seq-participant', n0 = await t.ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`), p = await t.at(sel);
    await t.click(p.x, p.y, { count: 2 }); await t.dragTo(p.x, p.y, p.x + 40, p.y + 30);
    await t.ev(t.key('Delete')); await t.ev(t.key('z', { ctrlKey: true }));
    t.check('sequence ?present: double-click, drag, Delete and Ctrl+Z change nothing',
      (await t.ev(`document.querySelectorAll(${JSON.stringify(sel)}).length`)) === n0 && !(await t.ev(`!!document.querySelector('[contenteditable="true"]')`))
      && !/unsaved/i.test(await t.ev(`document.getElementById('save-status').textContent`)) && t.errors.length === 0, t.errors.join(' | '));
  }
  t.check('?present makes the diagram read-only', await t.ev(`getComputedStyle(document.querySelector('.seq-participant')).pointerEvents === 'none'`));
  await t.clickOn('.frame-tag[data-frag-id="f5"] .chevron');
  const presentCollapsed = await count('.frame-summary');
  const badge = await t.ev(`document.getElementById('save-status').textContent`);
  await t.clickOn('.frame-summary');
  const unsavedBefore = /unsaved/i.test(await t.ev(`document.getElementById('save-status').textContent`));
  await t.clickOn('.frame-tag[data-frag-id="f3"] .seq-frag-focus');
  const focusedPresent = await summaries();
  t.check('Focus works in ?present and changes the view only (no unsaved badge)',
    focusedPresent >= 3 && (await count('.seq-participant.is-rail')) >= 1 && !unsavedBefore && !/unsaved/i.test(await t.ev(`document.getElementById('save-status').textContent`)), `${focusedPresent}`);
  await t.clickOn('.frame-tag[data-frag-id="f3"] .seq-frag-focus');
  t.check('and pressing Focus again there shows every frame', (await summaries()) === 0);
  t.check('collapse and expand work in ?present, and change the view only', presentCollapsed === 1 && (await count('.frame-summary')) === 0 && !/unsaved/i.test(badge) && t.errors.length === 0, `${presentCollapsed} ${badge}`);

  // claude.ai Artifact (only with --artifact): Save publishes files-form diagram.json through a stubbed window.claude;
  // the sequence page saves no positions, so the published JSON must stay byte-identical to sibling diagram.json.
  if (artifact) {
    const genData = readFileSync(join(dirname(artifact), 'diagram.json'), 'utf8').replace(/\r\n/g, '\n');
    const { identifier } = await t.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__pub = [];
      window.claude = { use: async (n) => n === 'artifact' ? { publish: async (files) => { window.__pub.push(files); } } : null };` });
    await t.open(artifact);
    await t.ev(`document.getElementById('btn-save').click()`);
    await sleep(400);
    const pub = JSON.parse(await t.ev(`JSON.stringify(window.__pub)`));
    const json = (pub[0] && pub[0]['diagram.json']) || '';
    t.check('artifact: Save publishes once with diagram.json byte-identical to generated and no positions',
      pub.length === 1 && Object.keys(pub[0]).length === 1 && json === genData
      && !/"(x|y|w|h|elseY|layout)":/.test(json) && t.errors.length === 0, `${pub.length} ${t.errors.join(' | ')}`);
    await t.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
  });

  // Render path: every item element is kept across renders (identity for the morphs), the layers listen once each
  // (events reach kept elements), and a drag leaves nothing behind on the element it moved.
  await t.section('render-reuse', async () => {
  const KEPT = '.seq-participant[data-node-id], .seq-msg-label[data-edge-id], .seq-line[data-edge-id], .seq-lifeline[data-node-id], .frame-tag[data-frag-id], .seq-frag-box[data-frag-id], .note[data-note-id], .seq-activation';
  const mark = () => t.ev(`(() => { let n = 0; document.querySelectorAll('${KEPT}').forEach((el, i) => { el.__mark = i; n++; }); return n; })()`);
  const kept = () => t.ev(`(() => { const els = [...document.querySelectorAll('${KEPT}')]; return { n: els.length, ok: els.filter((el) => el.__mark === undefined).length }; })()`);
  // Undo / Redo restore a snapshot and render it; one cheap edit (the title) gives them something to restore
  const rerender = async () => {
    await t.ev(`(() => { const h = document.getElementById('chart-title'); h.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      h.textContent = 'Reuse check'; h.blur(); if (h.isContentEditable) h.dispatchEvent(new FocusEvent('blur')); return true; })()`);
    await t.ev(`document.getElementById('btn-undo').click(); document.getElementById('btn-redo').click(); true`);
    await t.settle();
  };
  await t.open(long);
  const n0 = await mark();
  await rerender();
  let k = await kept();
  t.check('a render keeps every participant, lifeline, arrow, label, frame, bar and note element (identity for the morphs)', n0 > 40 && k.n === n0 && k.ok === 0, `${n0} ${JSON.stringify(k)}`);

  // Hover, click and double-click still reach a kept element through the layer listeners
  const lab = await t.ev(`(() => { const el = document.querySelector('.seq-msg-label[data-edge-id]'); return { id: el.dataset.edgeId }; })()`);
  await t.clickOn(`.seq-msg-label[data-edge-id="${lab.id}"]`);
  const sel = await t.ev(`document.querySelector('.seq-msg-label[data-edge-id="${lab.id}"]').classList.contains('selected') && document.querySelector('.seq-line[data-edge-id="${lab.id}"]').classList.contains('selected')`);
  await t.press('Escape');
  await t.clickOn(`.seq-msg-label[data-edge-id="${lab.id}"]`, { count: 2 });
  await sleep(60);
  const typing = await editing();
  await t.press('Escape');
  await t.ev(`document.activeElement && document.activeElement.blur(); true`);
  t.check('after a render a click selects a kept arrow and its label, a double-click edits the label', sel && typing !== null, `sel=${sel} editing=${typing}`);
  await rerender();
  await t.clickOn('#btn-zoom-reset');
  await t.settle();
  const noteId = await t.ev(`(document.querySelector('.note[data-note-id]') || {dataset: {}}).dataset.noteId || ''`);
  await t.clickOn(`.note[data-note-id="${noteId}"]`, { count: 2 });
  await sleep(60);
  const noteTyping = await editing();
  await t.press('Escape');
  await t.ev(`document.activeElement && document.activeElement.blur(); true`);
  t.check('a double-click on a kept note edits it', noteId && noteTyping !== null, `${noteId} ${noteTyping}`);

  // A rename changes the text of the one element and keeps all the others
  await t.open(page);
  const n1 = await mark();
  await t.clickOn('.seq-msg-label[data-edge-id="m1"]');
  await t.press('Enter');
  await t.ev(`(() => { const e = document.activeElement; if (e && e.isContentEditable) { e.textContent = 'Renamed once'; e.blur(); } return true; })()`);
  await t.settle();
  k = await kept();
  const text1 = await t.ev(`document.querySelector('.seq-msg-label[data-edge-id="m1"] .seq-msg-label-text').textContent`);
  t.check('renaming a message rewrites its own label and keeps every element', k.n === n1 && k.ok === 0 && text1 === 'Renamed once', `${n1} ${JSON.stringify(k)} ${text1}`);

  // A delete removes that arrow's elements only
  await t.clickOn('.seq-msg-label[data-edge-id="m2"]');
  await t.press('Delete');
  await t.settle();
  k = await kept();
  const gone = (await count('.seq-msg-label[data-edge-id="m2"]')) + (await count('.seq-line[data-edge-id="m2"]'));
  t.check('deleting a message removes its elements and keeps the others', gone === 0 && k.ok === 0 && k.n < n1, `${gone} ${JSON.stringify(k)} ${n1}`);

  // A drag that ends where it began renders again: the label is back as drawn (no drag class, no inline transform)
  await t.open(page);
  await mark();
  const at = await t.at('.seq-msg-label[data-edge-id="m3"]');
  await t.dragTo(at.x, at.y, at.x, at.y + 6, { steps: 4 });
  await t.settle();
  const left = await t.ev(`(() => { const el = document.querySelector('.seq-msg-label[data-edge-id="m3"]'); return { kept: el.__mark !== undefined, cls: el.classList.contains('is-dragging'), tr: el.style.transform }; })()`);
  t.check('a drag dropped back in place leaves the label as drawn: same element, no .is-dragging, no transform', left.kept && !left.cls && left.tr === '', JSON.stringify(left));
  const pbox = await t.at('.seq-participant');
  await t.dragTo(pbox.x, pbox.y, pbox.x + 6, pbox.y, { steps: 4 });
  await t.settle();
  const pleft = await t.ev(`(() => { const el = document.querySelector('.seq-participant'); return { kept: el.__mark !== undefined, cls: el.classList.contains('is-dragging'), tr: el.style.transform }; })()`);
  t.check('a participant dropped back in place is as drawn too', pleft.kept && !pleft.cls && pleft.tr === '', JSON.stringify(pleft));

  // The drop rows are worked out once per render, not per pointer move: a long drag over the long page stays cheap
  await t.open(long);
  const m = await t.at('.seq-msg-label[data-edge-id]');
  const t0 = Date.now();
  await t.dragTo(m.x, m.y, m.x, m.y + 120, { steps: 40 });
  const drag = Date.now() - t0;
  await t.press('Escape');
  t.check('a 40-move message drag over the long page runs without page errors', t.errors.length === 0 && drag < 8000, `${drag}ms ${t.errors.join(' | ')}`);
  });

  // --- Shared C4-style icon picker & note-next-to-delete order ---
  await t.section('icon-picker-and-note', async () => {
  await t.mockDevicon('local');
  await t.open(page);
  await t.clickOn('.seq-participant[data-node-id="p2"]');
  const pActs = await t.ev(`[...document.querySelectorAll('.seq-actionbar .seq-ab-btn[data-act]')].map((b) => b.dataset.act)`);
  t.check('participant bar uses the shared Icon button (not inline pkind buttons) and places note right before delete',
    pActs.includes('icon') && !pActs.includes('pkind') && pActs[pActs.length - 2] === 'note' && pActs[pActs.length - 1] === 'delete', JSON.stringify(pActs));
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="icon"]');
  await t.waitFor(`!!document.querySelector('#seq-icons button[data-icon="logo:devicon/postgresql"]')`, 4000);
  const pickerOpen = await t.ev(`(() => { const p = document.getElementById('seq-icons'); return !!(p && p.querySelector('#seq-icon-search') && p.querySelectorAll('button[data-icon]').length > 20); })()`);
  t.check('clicking Icon opens the shared #seq-icons picker with search and grouped icons', pickerOpen);
  await t.type('postgresql');
  await t.check('searching postgresql shows logo:devicon/postgresql in sequence picker',
    await t.ev(`!!document.querySelector('#seq-icons button[data-icon="logo:devicon/postgresql"]')`));
  await t.clickOn('#seq-icons button[data-icon="logo:devicon/postgresql"]');
  const hasLogo = await t.ev(`!!document.querySelector('.seq-participant[data-node-id="p2"] .seq-kind-icon.is-logo svg')`);
  d = await saved();
  t.check('picking a tech logo renders it on the participant pill and saves p.icon',
    hasLogo && d.participants[1].icon === 'logo:devicon/postgresql', JSON.stringify([hasLogo, d.participants[1]]));
  // Picking Default clears p.icon
  await t.clickOn('.seq-actionbar .seq-ab-btn[data-act="icon"]');
  await t.clickOn('#seq-icons button[data-icon=""]');
  d = await saved();
  t.check('picking Default clears p.icon', d.participants[1].icon === undefined, JSON.stringify(d.participants[1]));
  // Message bar also puts note right before delete
  await t.clickOn('.seq-msg-label[data-edge-id="m1"]');
  const mActs = await t.ev(`[...document.querySelectorAll('.seq-actionbar .seq-ab-btn[data-act]')].map((b) => b.dataset.act)`);
  t.check('message bar places note right before delete',
    mActs[mActs.length - 2] === 'note' && mActs[mActs.length - 1] === 'delete', JSON.stringify(mActs));
  });
} catch (err) {
  console.error('[ERROR]', err.message);
  code = 1;
} finally {
  await t.close();
}
process.exit(code || t.finish());
