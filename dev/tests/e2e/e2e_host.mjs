// Host Contract v1 (references/host-contract.md): the page inside a sandboxed srcdoc iframe talks to its parent by postMessage.
//   node dev/tests/e2e/e2e_host.mjs --browser <chrome> --page <laid-out flowchart.html> [--embed <page.html,page.html>]
// A parent page embeds the generated page as <iframe sandbox="allow-scripts" srcdoc>; the test plays the host.
// The sandboxed frame is opaque to the parent (and to DevTools, which isolates it in its own process), so the parent
// injects a tiny eval shim into the live page, as a real host injects its helper script. The shim is never part of `source`.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { argOf, launch, sleep } from './cdp.mjs';

const browser = argOf('browser'), page = argOf('page');
if (!browser || !page) { console.error('usage: --browser <chrome> --page <html>'); process.exit(1); }
const source = readFileSync(page, 'utf8');
const shim = `<script data-sb-host-script>addEventListener('message', (e) => { const m = e.data; if (m && m.__eval && e.source === parent) Promise.resolve().then(() => (0, eval)(m.__eval)).then((v) => parent.postMessage({ __result: m.__id, v }, '*'), (err) => parent.postMessage({ __result: m.__id, err: String(err) }, '*')); });<\/script>`;
const withShim = (html) => html.replace('<head>', () => '<head>' + shim);
const live = withShim(source);
if (live === source) throw new Error('no <head> in page');
const dir = mkdtempSync(join(tmpdir(), 'e2e_host_'));
const parentFile = join(dir, 'parent.html');
writeFileSync(parentFile, `<!doctype html><meta charset="utf-8"><body style="margin:0">
<iframe id="f" sandbox="allow-scripts" style="width:1280px;height:800px;border:0"></iframe>
<script>
  window.__log = [];
  const waiting = new Map();
  addEventListener('message', (e) => {
    if (e.source !== f.contentWindow) return;
    const m = e.data;
    if (m && m.__result) { const w = waiting.get(m.__result); waiting.delete(m.__result); m.err ? w.reject(new Error(m.err)) : w.resolve(m.v); } else __log.push(m);
  });
  let n = 0;
  window.evalIn = (code) => new Promise((resolve, reject) => {
    const id = ++n;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('evalIn timeout')); }, 2000);
    waiting.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    f.contentWindow.postMessage({ __eval: code, __id: id }, '*');
  });
  window.send = (m) => f.contentWindow.postMessage(m, '*');
  window.__ready = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc = ${JSON.stringify(live).replace(/</g, '\\u003c')};
</script>`);

const t = await launch(browser);
let code = 0;
try {
  await t.open(parentFile);
  await t.ev('__ready');
  const inFrame = (expression) => t.ev(`evalIn(${JSON.stringify(expression)})`);
  const send = (m) => t.ev(`send(${JSON.stringify(m)})`);
  const log = () => t.ev(`__log`);
  const waitLog = async (pred, ms = 3000) => {
    for (let t0 = Date.now(); Date.now() - t0 < ms; await sleep(30)) { const m = (await log()).find(pred); if (m) return m; }
    return null;
  };
  const editTitle = (title) => inFrame(`(() => { const h = document.getElementById('chart-title'); h.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); h.textContent = ${JSON.stringify(title)}; h.dispatchEvent(new FocusEvent('blur')); })()`);
  const dirtyCount = async (v) => (await log()).filter((m) => m.type === 'diagram-dirty' && m.dirty === v).length;
  const strip = (h) => h
    .replace(/<script id="diagram-data" type="application\/json">[\s\S]*?<\/script>/, '')
    .replace(/<title>[\s\S]*?<\/title>/, '').replace(/<h1 id="chart-title"[^>]*>[\s\S]*?<\/h1>/, '')
    .replace(/<!-- For agents[\s\S]*?-->/, '');

  // Not hosted until a hello: a stray message does nothing.
  t.check('page names host actions capability', /<meta name="diagram-host-actions" content="done cancel">/.test(source));
  t.check('host buttons hidden before hello and Save is primary', await inFrame(`(() => {
    const tr = document.querySelector('.toolbar-right');
    const c = document.getElementById('btn-host-cancel');
    const s = document.getElementById('btn-save');
    const d = document.getElementById('btn-host-done');
    return c.hidden && d.hidden && !tr.classList.contains('has-host-done') && s.classList.contains('btn-primary');
  })()`));
  await send({ type: 'diagram-set-actions', actions: { done: true, cancel: true } });
  await send({ type: 'diagram-save-request' });
  await sleep(150);
  t.check('no message before hello', (await log()).length === 0);
  t.check('set-actions ignored before hello', await inFrame(`document.getElementById('btn-host-cancel').hidden && document.getElementById('btn-host-done').hidden`));

  // hello -> ready, then dirty false
  await send({ type: 'diagram-host-hello', version: 1, mode: 'html', source });
  const ready = await waitLog((m) => m.type === 'diagram-host-ready');
  t.check('hello -> diagram-host-ready', !!ready && ready.version === 1 && ready.mode === 'html', JSON.stringify(ready));
  t.check('dirty false sent after ready', (await dirtyCount(false)) === 1);

  // Host actions: set-actions, order, styling, busy, boundary validation, dark mode, narrow width
  await send({ type: 'diagram-set-actions', actions: { done: true, cancel: true } });
  await sleep(60);
  t.check('done+cancel shows Cancel | Save | Done with Done primary and Save secondary', await inFrame(`(() => {
    const tr = document.querySelector('.toolbar-right');
    const c = document.getElementById('btn-host-cancel');
    const s = document.getElementById('btn-save');
    const d = document.getElementById('btn-host-done');
    const kids = [...tr.children];
    const orderOk = kids.indexOf(c) >= 0 && kids.indexOf(s) === kids.indexOf(c) + 1 && kids.indexOf(d) === kids.indexOf(s) + 1;
    const cr = c.getBoundingClientRect(), sr = s.getBoundingClientRect(), dr = d.getBoundingClientRect();
    return !c.hidden && !d.hidden && !c.disabled && !d.disabled && !d.hasAttribute('aria-busy')
      && tr.classList.contains('has-host-done')
      && d.classList.contains('btn-primary') && !s.classList.contains('btn-primary') && !c.classList.contains('btn-primary')
      && orderOk && cr.right <= sr.left + 1 && sr.right <= dr.left + 1;
  })()`));
  await inFrame(`document.getElementById('btn-host-done').click()`);
  t.check('clicking Done posts diagram-host-action done', !!(await waitLog((m) => m.type === 'diagram-host-action' && m.action === 'done')));
  await inFrame(`document.getElementById('btn-host-cancel').click()`);
  t.check('clicking Cancel posts diagram-host-action cancel', !!(await waitLog((m) => m.type === 'diagram-host-action' && m.action === 'cancel')));

  // busy disables both and sets aria-busy="true" on Done
  await send({ type: 'diagram-set-actions', actions: { done: true, cancel: true, busy: true } });
  await sleep(60);
  const beforeBusyCount = (await log()).filter((m) => m.type === 'diagram-host-action').length;
  t.check('busy disables Cancel and Done and sets aria-busy on Done', await inFrame(`(() => {
    const c = document.getElementById('btn-host-cancel');
    const d = document.getElementById('btn-host-done');
    return c.disabled && d.disabled && d.getAttribute('aria-busy') === 'true';
  })()`));
  await inFrame(`document.getElementById('btn-host-done').click(); document.getElementById('btn-host-cancel').click();`);
  await sleep(100);
  t.check('clicks while busy post no action', (await log()).filter((m) => m.type === 'diagram-host-action').length === beforeBusyCount);

  // non-object actions ignored; non-true fields coerced to false
  await send({ type: 'diagram-set-actions', actions: null });
  await send({ type: 'diagram-set-actions', actions: ['done'] });
  await send({ type: 'diagram-set-actions', actions: 'bad' });
  await sleep(60);
  t.check('non-object actions ignored', await inFrame(`!document.getElementById('btn-host-done').hidden && document.getElementById('btn-host-done').disabled`));
  await send({ type: 'diagram-set-actions', actions: { done: true, cancel: 'yes', busy: 1 } });
  await sleep(60);
  t.check('non-true fields coerced with === true', await inFrame(`(() => {
    const c = document.getElementById('btn-host-cancel');
    const d = document.getElementById('btn-host-done');
    return c.hidden && !d.hidden && !d.disabled && !d.hasAttribute('aria-busy');
  })()`));

  // dark mode & narrow viewport check
  await send({ type: 'diagram-set-actions', actions: { done: true, cancel: true } });
  await send({ type: 'set-theme', theme: 'dark' });
  await t.ev(`(f.style.width = '480px', f.style.height = '800px', true)`);
  await sleep(120);
  t.check('narrow width keeps Cancel, Save (icon), and Done inside viewport', await inFrame(`(() => {
    const c = document.getElementById('btn-host-cancel').getBoundingClientRect();
    const s = document.getElementById('btn-save').getBoundingClientRect();
    const d = document.getElementById('btn-host-done').getBoundingClientRect();
    const tr = document.querySelector('.toolbar-right').getBoundingClientRect();
    return c.width > 0 && s.width > 0 && d.width > 0 && d.right <= window.innerWidth && tr.right <= window.innerWidth && c.right <= s.left + 1 && s.right <= d.left + 1;
  })()`));
  await send({ type: 'set-theme', theme: 'light' });
  await t.ev(`(f.style.width = '1280px', f.style.height = '800px', true)`);
  await sleep(80);

  // done: false hides both and restores Save as primary
  await send({ type: 'diagram-set-actions', actions: { done: false, cancel: true } });
  await sleep(60);
  t.check('done !== true hides Cancel and Done and restores Save as primary', await inFrame(`(() => {
    const tr = document.querySelector('.toolbar-right');
    const c = document.getElementById('btn-host-cancel');
    const s = document.getElementById('btn-save');
    const d = document.getElementById('btn-host-done');
    return c.hidden && d.hidden && !tr.classList.contains('has-host-done') && s.classList.contains('btn-primary');
  })()`));

  // edit -> dirty true
  await editTitle('Edited by host test');
  t.check('edit -> diagram-dirty true', !!(await waitLog((m) => m.type === 'diagram-dirty' && m.dirty === true)));

  // Host helpers injected into the live page must never be saved.
  await inFrame(`document.head.insertAdjacentHTML('beforeend', '<style data-sb-host-style>.x{}</style>'); document.body.insertAdjacentHTML('beforeend', '<script data-sb-host-script>0</script>'); true`);
  await send({ type: 'diagram-save-request' });
  const saved = await waitLog((m) => m.type === 'save-html-diagram');
  t.check('save -> save-html-diagram', !!saved && typeof saved.html === 'string');
  if (saved) {
    t.check('saved html equals source except data block, title and guide', strip(saved.html) === strip(source));
    t.check('saved html has the new data and title', saved.html.includes('Edited by host test') && !strip(saved.html).includes('data-sb-host'));
    t.check('saved html has no host helpers', !saved.html.includes('data-sb-host-script') && !saved.html.includes('data-sb-host-style'));
  }
  t.check('still dirty until the host confirms', (await dirtyCount(false)) === 1);

  // save-failed keeps dirty and toasts
  await send({ type: 'save-failed', message: 'disk full' });
  await sleep(150);
  t.check('save-failed shows the message', await inFrame(`[...document.querySelectorAll('.toast')].some((e) => e.textContent === 'disk full')`));
  t.check('save-failed stays dirty', (await dirtyCount(false)) === 1);

  // second save, then confirmed -> clean; a third save builds on the confirmed html
  await send({ type: 'diagram-save-request' });
  await sleep(150);
  await send({ type: 'save-confirmed' });
  await sleep(150);
  t.check('save-confirmed -> dirty false', (await dirtyCount(false)) === 2);
  t.check('badge shows Saved', await inFrame(`document.getElementById('save-status').textContent.trim() === 'Saved'`));
  await editTitle('Second edit');
  await send({ type: 'diagram-save-request' });
  await sleep(150);
  const saves = (await log()).filter((m) => m.type === 'save-html-diagram');
  t.check('later save builds on the confirmed html', saves.length === 3 && strip(saves[2].html) === strip(source) && saves[2].html.includes('Second edit'));
  await send({ type: 'save-failed' });

  // pick-at: centre of a node returns its label
  const node = await inFrame(`(() => { const el = document.querySelector('.flow-node'); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, label: el.querySelector('.node-label').textContent.replace(/\\s+/g, ' ').trim(), id: el.dataset.nodeId }; })()`);
  await send({ type: 'diagram-pick-at', id: 'p1', x: node.x, y: node.y });
  const picked = await waitLog((m) => m.type === 'diagram-item-picked' && m.id === 'p1');
  t.check('pick-at a node returns kind, itemId and label', !!picked && picked.item && picked.item.kind === 'node' && picked.item.itemId === node.id && picked.item.label === node.label, JSON.stringify(picked));
  await send({ type: 'diagram-pick-at', id: 'p2', x: 1, y: 1 });
  const none = await waitLog((m) => m.type === 'diagram-item-picked' && m.id === 'p2');
  t.check('pick-at empty space returns item null', !!none && none.item === null, JSON.stringify(none));

  // messages from another source are ignored
  const before = (await log()).length;
  await inFrame(`window.dispatchEvent(new MessageEvent('message', { data: { type: 'diagram-save-request' }, source: window }))`);
  await sleep(150);
  t.check('message not from the parent is ignored', (await log()).length === before);

  // mermaid mode
  await send({ type: 'diagram-host-hello', version: 1, mode: 'mermaid', actions: { done: true, cancel: false } });
  t.check('mermaid hello -> ready', !!(await waitLog((m) => m.type === 'diagram-host-ready' && m.mode === 'mermaid')));
  t.check('mermaid hello applies actions', await inFrame(`document.getElementById('btn-host-cancel').hidden && !document.getElementById('btn-host-done').hidden`));
  // clicking secondary Save while Done is visible still saves
  await inFrame(`document.getElementById('btn-save').click()`);
  const mm = await waitLog((m) => m.type === 'save-mermaid-diagram');
  t.check('mermaid save -> save-mermaid-diagram with text', !!mm && typeof mm.mermaid === 'string' && /flowchart|graph/.test(mm.mermaid), JSON.stringify(mm).slice(0, 120));
  await send({ type: 'save-confirmed' });
  await sleep(150);
  t.check('mermaid save-confirmed -> clean', await inFrame(`document.getElementById('save-status').textContent.trim() === 'Saved'`));
  await send({ type: 'set-theme', theme: 'dark' });
  await sleep(100);
  t.check('set-theme dark', await inFrame(`document.documentElement.getAttribute('data-theme') === 'dark'`));

  // Embed view, once per diagram type: the drawing alone, centred, in a frame sized from `diagram-size`.
  const until = async (expr, ms = 3000) => {
    for (let t0 = Date.now(); Date.now() - t0 < ms; await sleep(30)) if (await inFrame(expr).catch(() => false)) return true;
    return false;
  };
  const CONTENT = '#swimlanes-container, #seq-canvas, #erd-canvas, #uc-canvas, #c4-canvas, #st-canvas, #gantt-root';
  const gaps = () => inFrame(`(() => { const r = document.querySelector('${CONTENT}').getBoundingClientRect(), v = document.getElementById('viewport').getBoundingClientRect();
    return { left: r.left - v.left, right: v.right - r.right, top: r.top - v.top, bottom: v.bottom - r.bottom,
      scale: Number((/scale\\(([\\d.]+)/.exec(document.getElementById('stage').style.transform) || [])[1]) || 1, custom: !!document.getElementById('gantt-root') }; })()`);
  const resizeFrame = (w, h) => t.ev(`(f.style.width = '${w}px', f.style.height = '${h}px', true)`);
  for (const file of (argOf('embed') || '').split(',').filter(Boolean)) {
    const name = basename(file, '.html');
    const html = readFileSync(file, 'utf8');
    t.check(`${name}: the page names its host views`, /<meta name="diagram-host-views" content="full embed">/.test(html));
    t.check(`${name}: the page names its host actions`, /<meta name="diagram-host-actions" content="done cancel">/.test(html));
    await resizeFrame(1280, 800);
    await t.ev(`new Promise((r) => { f.addEventListener('load', r, { once: true }); __log.length = 0; f.srcdoc = ${JSON.stringify(withShim(html))}; })`);
    await until(`document.documentElement.dataset.diagramSettled === '1'`, 8000);
    const full = await gaps();
    if (!full.custom) t.check(`${name}: Fit centres the drawing`, Math.abs(full.left - full.right) <= 2, JSON.stringify(full));

    await send({ type: 'diagram-host-hello', version: 1, mode: 'html', source: html, view: 'embed', actions: { done: true, cancel: true }, look: { background: 'rgb(250, 240, 230)', accent: 'rgb(200, 0, 100)', onAccent: '#fff' } });
    const size = await waitLog((m) => m.type === 'diagram-size');
    t.check(`${name}: embed -> diagram-size`, !!size && size.height > 0 && (full.custom ? size.width === null : size.width > 0), JSON.stringify(size));
    t.check(`${name}: embed hides the shell's controls`, await inFrame(`[...document.querySelectorAll('header, .dock-area, .toast')].every((e) => !e.getClientRects().length)`));
    t.check(`${name}: embed takes the host's canvas colour`, await inFrame(`getComputedStyle(document.getElementById('viewport')).backgroundColor === 'rgb(250, 240, 230)'`));
    t.check(`${name}: embed takes the host's accent`, await inFrame(`getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() === 'rgb(200, 0, 100)'`));
    await send({ type: 'diagram-set-look', look: { accent: 'rgb(0, 90, 160)', onAccent: '#fff', background: 'url(x)' } });
    t.check(`${name}: a later look replaces the accent, and a wrong colour is ignored`, await until(`getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() === 'rgb(0, 90, 160)' && getComputedStyle(document.getElementById('viewport')).backgroundColor === 'rgb(250, 240, 230)'`));
    if (!size) continue;
    const w = 700, k = size.width ? Math.min(1, (w - size.padX) / size.width) : 1;
    await resizeFrame(w, Math.ceil(size.height * k + size.padY));
    await sleep(200);
    const g = await gaps();
    if (g.custom) {
      t.check(`${name}: the frame shows every row`, await inFrame(`(() => { const e = document.getElementById('gantt-timeline'); return e.scrollHeight <= e.clientHeight + 1; })()`));
    } else {
      const reach = size.height * k - (Math.ceil(size.height * k + size.padY) - g.top - g.bottom);   // a colour key or a note past the drawing's own edge
      t.check(`${name}: a frame of that size holds the drawing with even margins`, Math.abs(g.left - g.right) <= 2 && g.left >= 6 && g.top >= 6 && g.bottom >= 6 && g.top + g.bottom <= size.padY + reach + 3, JSON.stringify(g));
      // The user's own zoom survives a new frame size; diagram-fit takes it back
      await inFrame(`document.getElementById('viewport').dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ctrlKey: true, clientX: 100, clientY: 60, bubbles: true, cancelable: true }))`);
      const zoomed = (await gaps()).scale;
      await resizeFrame(w, Math.ceil(size.height * k + size.padY) + 60);
      await sleep(120);
      t.check(`${name}: embed still zooms, and a resize keeps the zoom`, zoomed > g.scale && (await gaps()).scale === zoomed);
      await send({ type: 'diagram-fit' });
      await sleep(60);
      const back = await gaps();
      t.check(`${name}: diagram-fit frames the drawing again`, Math.abs(back.left - back.right) <= 2, JSON.stringify(back));
    }
    await inFrame(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    t.check(`${name}: Esc goes to the host and stays read-only`, !!(await waitLog((m) => m.type === 'diagram-escape')) && await inFrame(`document.body.matches('.presentation.embed')`));
    await send({ type: 'diagram-set-view', view: 'full' });
    t.check(`${name}: full view brings the editor back with actions preserved`, await until(`!document.body.matches('.presentation, .embed') && document.querySelector('header').getClientRects().length > 0 && !document.getElementById('btn-host-cancel').hidden && !document.getElementById('btn-host-done').hidden`));
    await t.ev(`(__log = __log.filter((m) => m.type !== 'diagram-size'), true)`);
    await send({ type: 'diagram-set-view', view: 'embed', actions: { done: false } });
    await until(`document.body.matches('.presentation.embed')`);
    t.check(`${name}: diagram-set-view accepts optional actions`, await inFrame(`document.getElementById('btn-host-cancel').hidden && document.getElementById('btn-host-done').hidden`));
    const again = await waitLog((m) => m.type === 'diagram-size');
    t.check(`${name}: back in the embed view the drawing has its first size`, !!again && again.height === size.height && again.width === size.width, `${JSON.stringify(size)} ${JSON.stringify(again)}`);
    t.check(`${name}: reading and switching views is no edit`, !(await t.ev(`__log.some((m) => m.type === 'diagram-dirty' && m.dirty)`)));
  }
} catch (err) {
  console.error('[ERROR]', err && err.stack || err);
  code = 2;
} finally {
  await t.close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(code || t.finish());
