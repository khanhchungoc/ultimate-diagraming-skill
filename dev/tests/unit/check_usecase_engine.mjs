#!/usr/bin/env node
// Standalone check of the use case layout engine (assets/types/usecase/engine.js) against dev/tests/fixtures/usecase/*.json.
// For every fixture: runs layoutDiagram, compares with dev/tests/fixtures/usecase/golden/<name>.json, and checks the geometry:
//   no two ellipses or actors overlap, no actor inside a subject box, every use case inside its subject, no line through an
//   unrelated ellipse or actor, no two labelBoxes overlap, and routeDiagram on the output moves nothing.
// Usage: node dev/check_usecase_engine.mjs [--update] [-v|--verbose]      (--update rewrites the goldens: review the diff)
// Exit codes: 0 ok, 1 error, 2 mismatch or failed check.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DIR = join(ROOT, 'dev', 'tests', 'fixtures', 'usecase'), GOLD = join(DIR, 'golden');
const update = process.argv.includes('--update');
const verbose = process.argv.includes('-v') || process.argv.includes('--verbose');

const py = spawnSync('python3', ['-I', '-c',
  'import sys, json; sys.path.insert(0, "scripts"); import tokens; print(json.dumps(tokens.tokens_data(tokens.load_tokens())))'],
{ cwd: ROOT, encoding: 'utf8' });
if (py.status !== 0) { console.error('cannot build tokens:', py.stderr); process.exit(1); }
const tokens = JSON.parse(py.stdout);
const engine = new Function('TOKENS', `${readFileSync(join(ROOT, 'assets/types/usecase/engine.js'), 'utf8')}\nreturn { layoutDiagram, routeDiagram };`)(tokens);

const clone = (o) => JSON.parse(JSON.stringify(o));
const boxOverlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const quad = (p0, c, p1, t) => [0, 1].map((i) => (1 - t) * (1 - t) * p0[i] + 2 * (1 - t) * t * c[i] + t * t * p1[i]);
const sample = (pts) => {
  const out = [];
  const cubic = (t) => [0, 1].map((i) => (1 - t) ** 3 * pts[0][i] + 3 * (1 - t) ** 2 * t * pts[1][i] + 3 * (1 - t) * t * t * pts[2][i] + t ** 3 * pts[3][i]);
  if (pts.length > 4) return pts;   // an orthogonal generalization path
  for (let i = 0; i <= 40; i++) out.push(pts.length === 4 ? cubic(i / 40) : pts.length === 3 ? quad(pts[0], pts[1], pts[2], i / 40) : [pts[0][0] + (pts[1][0] - pts[0][0]) * i / 40, pts[0][1] + (pts[1][1] - pts[0][1]) * i / 40]);
  return out;
};

function geometryProblems(d) {
  const bad = [];
  const subjects = d.subjects || d._subjects;
  const cases = d.useCases.filter((c) => !c._hidden);
  const actors = d.actors;
  for (let i = 0; i < cases.length; i++) for (let j = i + 1; j < cases.length; j++) if (boxOverlap(cases[i], cases[j])) bad.push(`ellipses overlap: ${cases[i].id} ${cases[j].id}`);
  for (let i = 0; i < actors.length; i++) for (let j = i + 1; j < actors.length; j++) if (boxOverlap(actors[i], actors[j])) bad.push(`actors overlap: ${actors[i].id} ${actors[j].id}`);
  actors.forEach((a) => {
    cases.forEach((c) => { if (boxOverlap(a, c)) bad.push(`actor ${a.id} overlaps ellipse ${c.id}`); });
    subjects.forEach((s) => { if (boxOverlap(a, s)) bad.push(`actor ${a.id} inside subject ${s.id}`); });
  });
  const sIndex = (c) => { const i = subjects.findIndex((s) => s.id === c.subject); return i < 0 ? 0 : i; };
  cases.forEach((c) => {
    const s = subjects[sIndex(c)];
    if (c.x < s.x || c.y < s.y + s._titleH || c.x + c.w > s.x + s.w || c.y + c.h > s.y + s.h) bad.push(`use case ${c.id} outside subject ${s.id}`);
  });
  for (let i = 0; i < subjects.length; i++) for (let j = i + 1; j < subjects.length; j++) if (boxOverlap(subjects[i], subjects[j])) bad.push(`subjects overlap: ${subjects[i].id} ${subjects[j].id}`);
  if (new Set(subjects.map((s) => s.x)).size > 1) bad.push('subjects do not share one left edge');   // widths are their own
  d.links.forEach((l) => {
    if (!l.points || !l.points.length) return;
    const pts = sample(l.points);
    cases.forEach((c) => {
      if (c.id === l.from || c.id === l.to) return;
      const a = c.w / 2, b = c.h / 2, cx = c.x + a, cy = c.y + b;
      if (pts.some((p) => ((p[0] - cx) / a) ** 2 + ((p[1] - cy) / b) ** 2 < 1)) bad.push(`line ${l.id} passes through ellipse ${c.id}`);
    });
    actors.forEach((a) => {
      if (a.id === l.from || a.id === l.to) return;
      if (pts.some((p) => p[0] > a.x && p[0] < a.x + a.w && p[1] > a.y && p[1] < a.y + a.h)) bad.push(`line ${l.id} passes through actor ${a.id}`);
    });
  });
  const labels = d.links.filter((l) => l.labelBox);
  for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) if (boxOverlap(labels[i].labelBox, labels[j].labelBox)) bad.push(`labels overlap: ${labels[i].id} ${labels[j].id}`);
  labels.forEach((l) => cases.forEach((c) => {
    const e = { cx: c.x + c.w / 2, cy: c.y + c.h / 2, a: c.w / 2, b: c.h / 2 }, r = l.labelBox;
    const nx = Math.max(r.x, Math.min(e.cx, r.x + r.w)), ny = Math.max(r.y, Math.min(e.cy, r.y + r.h));
    if (((nx - e.cx) / e.a) ** 2 + ((ny - e.cy) / e.b) ** 2 < 1) bad.push(`label of ${l.id} covers ellipse ${c.id}`);
  }));
  return bad;
}

let total = 0, okCount = 0, failed = 0, mismatched = 0;
if (!existsSync(GOLD)) mkdirSync(GOLD, { recursive: true });
for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()) {
  total++;
  const name = file.replace(/\.json$/, '');
  const input = JSON.parse(readFileSync(join(DIR, file), 'utf8'));
  input.schemaVersion ??= 1;   // as layout_engine.py --layout sets it, so dev/check_golden.py reads the same goldens
  const out = clone(input);
  engine.layoutDiagram(out);
  const again = clone(input);
  engine.layoutDiagram(again);
  const problems = geometryProblems(out);
  if (!isDeepStrictEqual(out, again)) problems.push('layout is not deterministic');
  const routed = clone(out);
  engine.routeDiagram(routed);
  if (!isDeepStrictEqual(routed, out)) problems.push('routeDiagram on the laid-out diagram moves something');
  const goldPath = join(GOLD, file);
  let status = 'ok';
  if (update) writeFileSync(goldPath, JSON.stringify(out, null, 2) + '\n');
  else if (!existsSync(goldPath)) { status = 'NO GOLDEN'; mismatched++; }
  else if (!isDeepStrictEqual(JSON.parse(readFileSync(goldPath, 'utf8')), out)) { status = 'GOLDEN DIFFERS'; mismatched++; }
  if (problems.length) failed++;
  const clean = !problems.length && status === 'ok';
  if (clean) okCount++;
  if (!clean || verbose) {
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${name}: ${out.canvas.width}x${out.canvas.height}, ${out.canvas.crossings} crossings, ${out.canvas.hits} hits${update ? ' (golden written)' : status === 'ok' ? '' : ' [' + status + ']'}`);
    problems.forEach((p) => console.log('     ' + p));
  }
}
const LAYOUT_CEILING_MS = 400, ROUTE_CEILING_MS = 200;
function bestTiming(fn, buildInput, runs = 3) {
  let best = Infinity, lastOut = null;
  for (let i = 0; i < runs; i++) {
    const d = buildInput();
    const t0 = performance.now();
    fn(d);
    const dt = performance.now() - t0;
    if (dt < best) best = dt;
    lastOut = d;
  }
  return { ms: best, out: lastOut };
}
const syn45 = {
  title: 'Scale Benchmark',
  subjects: [{ id: 's1', name: 'Main Platform' }],
  actors: [
    { id: 'a1', name: 'Primary User' },
    { id: 'a2', name: 'Staff' },
    { id: 'a3', name: 'Auditor', side: 'right' }
  ],
  useCases: Array.from({ length: 45 }, (_, i) => ({
    id: `uc${i + 1}`,
    name: `Use Case ${i + 1}`,
    subject: 's1'
  })),
  links: []
};
for (let i = 0; i < 20; i++) syn45.links.push({ id: `l${syn45.links.length}`, type: 'association', from: 'a1', to: `uc${i + 1}` });
for (let i = 20; i < 35; i++) syn45.links.push({ id: `l${syn45.links.length}`, type: 'association', from: 'a2', to: `uc${i + 1}` });
for (let i = 35; i < 45; i++) syn45.links.push({ id: `l${syn45.links.length}`, type: 'association', from: `uc${i + 1}`, to: 'a3' });
for (let i = 0; i < 5; i++) syn45.links.push({ id: `l${syn45.links.length}`, type: 'include', from: `uc${i * 2 + 1}`, to: `uc${i * 2 + 21}` });
for (let i = 0; i < 5; i++) syn45.links.push({ id: `l${syn45.links.length}`, type: 'extend', from: `uc${i * 2 + 31}`, to: `uc${i * 2 + 2}` });

const libRaw = JSON.parse(readFileSync(join(DIR, 'library-platform.json'), 'utf8'));
const libLayout = bestTiming(engine.layoutDiagram, () => clone(libRaw));
const libRoute = bestTiming(engine.routeDiagram, () => clone(libLayout.out));
const libColRaw = clone(libRaw);
libColRaw.subjects[0].collapsed = true;
const libColLayout = bestTiming(engine.layoutDiagram, () => clone(libColRaw));
const synLayout = bestTiming(engine.layoutDiagram, () => clone(syn45));
const synRoute = bestTiming(engine.routeDiagram, () => clone(synLayout.out));

const perfFails = [];
if (libLayout.ms > LAYOUT_CEILING_MS) perfFails.push(`library-platform layoutDiagram ${libLayout.ms.toFixed(1)} ms > ${LAYOUT_CEILING_MS} ms`);
if (libRoute.ms > ROUTE_CEILING_MS) perfFails.push(`library-platform routeDiagram ${libRoute.ms.toFixed(1)} ms > ${ROUTE_CEILING_MS} ms`);
if (libColLayout.ms > LAYOUT_CEILING_MS) perfFails.push(`library-platform collapsed layoutDiagram ${libColLayout.ms.toFixed(1)} ms > ${LAYOUT_CEILING_MS} ms`);
if (synLayout.ms > LAYOUT_CEILING_MS) perfFails.push(`synthetic-45-20fanout layoutDiagram ${synLayout.ms.toFixed(1)} ms > ${LAYOUT_CEILING_MS} ms`);
if (synRoute.ms > ROUTE_CEILING_MS) perfFails.push(`synthetic-45-20fanout routeDiagram ${synRoute.ms.toFixed(1)} ms > ${ROUTE_CEILING_MS} ms`);
if (!isDeepStrictEqual(synLayout.out, synRoute.out)) perfFails.push('synthetic-45-20fanout routeDiagram moved something');

console.log(`perf: library-platform layout ${libLayout.ms.toFixed(1)} ms, route ${libRoute.ms.toFixed(1)} ms; collapsed layout ${libColLayout.ms.toFixed(1)} ms; synthetic-45-20fanout layout ${synLayout.ms.toFixed(1)} ms, route ${synRoute.ms.toFixed(1)} ms`);
perfFails.forEach((p) => console.log('FAIL perf: ' + p));

console.log(update
  ? `${total} usecase fixture(s) updated${failed ? ` (${failed} failed)` : ''}`
  : `${okCount}/${total} usecase fixtures passed${failed || mismatched || perfFails.length ? ` (${failed} failed, ${mismatched} mismatched, ${perfFails.length} perf failed)` : ''}`);
process.exit(failed || mismatched || perfFails.length ? 2 : 0);

