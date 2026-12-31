// Runs a diagram type's layout engine (the same assets/types/<type>/engine.js the page uses for Auto-Tidy).
//   Single-shot: node run_engine.mjs <engine.js> [--keep | --draft | --finish] < {"tokens": <TOKENS>, "diagram": <diagram.json>}
//   Worker:      node run_engine.mjs --server  (newline-delimited JSON requests/responses on stdin/stdout)
// `tokens` is what the page defines as TOKENS (scripts/tokens.py tokens_data): the engines read their text widths from it.
// `stage` (flag or request field): "draft" lays out without the engine's final pass, "finish" runs only that pass.
// Zero dependencies; needs Node >= 18.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// The shared curve-path and orthogonal router helpers, loaded ahead of engines in Node
const routerSrc = ['../assets/shell/curve-path.js', '../assets/shell/diamond-ends.js', '../assets/shell/ortho-router.js', '../assets/shell/flow-align.js']
  .map((p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8'))
  .join('\n');
const factories = new Map();
const engines = new Map();

function getEngine(enginePath, tokens, tokensKey) {
  let factory = factories.get(enginePath);
  if (!factory) {
    // a type's own gutter routing (route.js beside engine.js) loads before the engine
    const routePath = enginePath.replace(/engine\.js$/, 'route.js');
    const routeSrc = routePath !== enginePath && existsSync(routePath) ? `${readFileSync(routePath, 'utf8')}\n` : '';
    // the shared lane layout and type-specific engineHelpers from meta.json
    const metaPath = enginePath.replace(/engine\.js$/, 'meta.json');
    const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {};
    const needsLanes = meta.shellHelpers?.includes('lane-layout.js');
    const laneSrc = needsLanes ? `${readFileSync(fileURLToPath(new URL('../assets/shell/lane-layout.js', import.meta.url)), 'utf8')}\n` : '';
    const helperDir = dirname(enginePath);
    const helperSrc = (meta.engineHelpers || [])
      .map((name) => join(helperDir, name))
      .filter((p) => existsSync(p))
      .map((p) => `${readFileSync(p, 'utf8')}\n`)
      .join('');
    factory = new Function(
      'TOKENS',
      `${routerSrc}\n${laneSrc}${helperSrc}${routeSrc}${readFileSync(enginePath, 'utf8')}\nreturn { layoutDiagram, routeDiagram: typeof routeDiagram === 'function' ? routeDiagram : null,\n`
      + `  finishDiagram: typeof finishDiagram === 'function' ? finishDiagram : null };`
    );
    factories.set(enginePath, factory);
  }
  const key = `${enginePath}\0${tokensKey}`;
  let engine = engines.get(key);
  if (!engine) {
    engine = factory(tokens);
    engines.set(key, engine);
  }
  return engine;
}

function runDiagram(engine, diagram, keep, stage) {
  // --keep: redraw lines and labels from the positions already in the diagram instead of laying it out again
  // (routeDiagram lays out by itself when an item has no position; engines without routeDiagram keep saved x/y)
  const hasSavedPositions = diagram.diagramType !== 'sequence' && (diagram.nodes || []).length > 0
    && (diagram.nodes || []).every(n => typeof n.x === 'number' && typeof n.y === 'number')
    && (diagram.extraPools || []).every(p => (p.nodes || []).every(n => typeof n.x === 'number' && typeof n.y === 'number'));
  if (stage === 'finish') {
    if (engine.finishDiagram) engine.finishDiagram(diagram);
  } else if (keep && engine.routeDiagram) {
    engine.routeDiagram(diagram);
  } else if (!keep || !hasSavedPositions) {
    engine.layoutDiagram(diagram, { draft: stage === 'draft' });
  }
  return diagram;
}

async function runServer() {
  let lastTokens = null;
  let lastTokensKey = null;
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const req = JSON.parse(line);
      const enginePath = req.engine;
      const diagram = req.diagram;
      let tokens = req.tokens;
      let tokensKey;
      if (tokens != null) {
        tokensKey = JSON.stringify(tokens);
        lastTokens = tokens;
        lastTokensKey = tokensKey;
      } else {
        tokens = lastTokens;
        tokensKey = lastTokensKey;
      }
      if (!enginePath || !tokens || !diagram) {
        throw new Error('server request must include engine, diagram, and tokens (or reuse prior tokens)');
      }
      const engine = getEngine(enginePath, tokens, tokensKey);
      runDiagram(engine, diagram, Boolean(req.keep), req.stage);
      process.stdout.write(`${JSON.stringify({ ok: true, diagram })}\n`);
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
    }
  }
}

function runSingle() {
  const enginePath = process.argv[2];
  if (!enginePath) {
    console.error('usage: node run_engine.mjs <engine.js> < {"tokens": {...}, "diagram": {...}}');
    process.exit(2);
  }
  const { tokens, diagram } = JSON.parse(readFileSync(0, 'utf8'));
  if (!tokens || !diagram) {
    console.error('run_engine.mjs: stdin must be {"tokens": ..., "diagram": ...}');
    process.exit(2);
  }
  const keep = process.argv.includes('--keep');
  const engine = getEngine(enginePath, tokens, '');
  const stage = ['draft', 'finish'].find((s) => process.argv.includes(`--${s}`));
  runDiagram(engine, diagram, keep, stage);
  process.stdout.write(JSON.stringify(diagram));
}

if (process.argv.includes('--server')) {
  await runServer();
} else {
  runSingle();
}
