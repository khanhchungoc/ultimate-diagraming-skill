// TEMPORARY trial page builder for BPMN attached events: delete when the bpmn diagram type renders these.
// Usage: node dev/tools/bpmn_trial.mjs --out <dir>
// Lays each dev/fixtures/bpmn/attached-*.json out with the real flowchart pipeline, then injects attached-route.js.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { values } = parseArgs({ options: { out: { type: 'string' } } });
if (!values.out) throw new Error('--out <dir> is required');
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
const router = readFileSync(join(root, 'assets/types/bpmn/attached-route.js'), 'utf8');

// Page side: wraps the flowchart's route pass and draws the event icons over the steps
function install(events, attached) {
  const style = document.createElement('style');
  style.textContent = `
    #attached-icons { position: absolute; top: 0; left: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; z-index: 22; }
    #attached-icons .ring { fill: var(--flow-node-bg); stroke: var(--flow-node-border); stroke-width: 1.5px; }
    #attached-icons .ring.inner { fill: none; }
    #attached-icons .ring.loose { stroke-dasharray: 4 3; }
    #attached-icons .glyph { fill: none; stroke: var(--flow-text-main); stroke-width: 2px; stroke-linecap: round; stroke-linejoin: round; }`;
  document.head.appendChild(style);
  const glyphs = {
    timer: '<path d="M12 6v6l4 3"/>',
    message: '<path d="M4 7h16v10H4z"/><path d="M4 7l8 6l8 -6"/>',
    error: '<path d="M13 3L5 14h6l-1 7l8 -11h-6z"/>',
  };
  const kinds = { timer: 'Timer', message: 'Message', error: 'Error' };
  const routeMain = computeAllEdgeRoutes;
  computeAllEdgeRoutes = function (geom, edges) {
    if (!geom) geom = routeGeom = measureRouteGeom();
    const all = edges || chartData.edges;
    const normal = all.filter(e => !attached[e.id]);
    const routes = routeMain(geom, normal);
    const eventBoxes = placeAttachedEvents({ boxes: geom.boxes, tb: isTB(), events: events.map(ev => ({
      ...ev, toIds: chartData.edges.filter(e => attached[e.id] === ev.id).map(e => e.to) })) });
    Object.assign(routes, routeAttachedEdges({
      boxes: geom.boxes, eventBoxes, routes, mainEdges: normal, labelMaxW: LE.LABEL_MAX_W, laneDividers: geom.laneDividers, tb: isTB(),
      diamonds: new Set(chartData.nodes.filter(n => n.type === 'decision').map(n => n.id)),
      edges: all.filter(e => attached[e.id]).map(e => ({ id: e.id, from: attached[e.id], to: e.to, label: e.label })),
    }));
    let svg = document.getElementById('attached-icons');
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.id = 'attached-icons';
      swimlanesContainer.appendChild(svg);
    }
    svg.innerHTML = events.map(ev => {
      const b = eventBoxes[ev.id];
      if (!b) return '';
      const loose = ev.interrupting === false ? ' loose' : '';
      return `<g role="img" aria-label="${kinds[ev.kind]} event" transform="translate(${b.x + 16} ${b.y + 16})">`
        + `<circle class="ring${loose}" r="15.25"/><circle class="ring inner${loose}" r="11.75"/>`
        + `<g class="glyph" transform="scale(0.68) translate(-12 -12)">${glyphs[ev.kind]}</g></g>`;
    }).join('');
    return routes;
  };
}

const cases = readdirSync(join(root, 'dev/fixtures/bpmn')).filter(f => /^attached-.*\.json$/.test(f)).sort();
const titles = [];
for (const file of cases) {
  const name = file.replace(/\.json$/, '');
  const { events, ...model } = JSON.parse(readFileSync(join(root, 'dev/fixtures/bpmn', file), 'utf8'));
  const attached = Object.fromEntries(model.edges.filter(e => e.event).map(e => [e.id, e.event]));
  // Attached arrows stay as host -> target arrows for layout (listed last, so the main flow stays straight)
  model.edges = [...model.edges.filter(e => !e.event), ...model.edges.filter(e => e.event)].map(({ event, ...e }) => e);
  const input = join(out, `${name}.layout.json`), page = join(out, `${name}.html`);
  writeFileSync(input, JSON.stringify(model, null, 2));
  const log = execFileSync('python3', [join(root, 'scripts/layout_engine.py'), '--layout', input, '--output', page, '--no-save-helper'],
    { cwd: out, encoding: 'utf8' });
  console.log(`== ${name}\n` + log.split('\n').filter(l => /WARN|ERROR|connector|Direction|Lane order/i.test(l)).join('\n'));
  const hostEvents = events.map(({ host, ...ev }) => ({ ...ev, hostId: host }));
  // The page keeps its code inside one function, so the hook goes in that scope: just before the plugin registers
  const hook = `${router}\n(${install.toString()})(${JSON.stringify(hostEvents)}, ${JSON.stringify(attached)});\n`;
  const html = readFileSync(page, 'utf8'), at = html.search(/^[ \t]*registerDiagramPlugin\(\{/m);
  if (at < 0) throw new Error(`${name}: plugin registration not found`);
  writeFileSync(page, html.slice(0, at) + hook + html.slice(at));
  titles.push([name, model.title]);
}

writeFileSync(join(out, 'index.html'), `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>BPMN attached events trial</title>
<style>:root { color-scheme: light dark; } body { font: 16px/1.5 system-ui, sans-serif; margin: 2rem; }</style>
</head><body><h1>BPMN attached events trial</h1>
<ul>
${titles.map(([n, t]) => `<li><a href="${n}.html?present">${t}</a></li>`).join('\n')}
</ul>
</body></html>
`);
