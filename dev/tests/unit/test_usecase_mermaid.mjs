// Zero-dependency unit tests for assets/types/usecase/mermaid.js.
// Run: node dev/tests/unit/test_usecase_mermaid.mjs
import assert from 'node:assert/strict';
import { loadMermaidIO } from '../../../scripts/mermaid_io.mjs';

const { fromMermaid } = loadMermaidIO('usecase');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failed++;
    console.error(`[FAIL] ${name}`);
    console.error('      ', err.stack || err.message);
  }
}

test('note link (-.-) to boundary ID warns without phantom actor or duplicate subject id', () => {
  const mmd = [
    'flowchart LR',
    '  %% @type usecase',
    '  customer["Customer"]',
    '  subgraph portal["Customer Portal"]',
    '    login(["Log in"])',
    '  end',
    '  customer --- login',
    '  n1>"Portal note"] -.- portal',
  ].join('\n');

  const { data, warnings } = fromMermaid(mmd);
  assert.equal(data.subjects.length, 1);
  assert.equal(data.subjects[0].id, 'portal');
  assert.deepEqual(data.actors.map((a) => a.id), ['customer']);
  assert.equal(data.notes, undefined);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /^\[WARN\] line 8: notes attach to actors or use cases, not to the boundary "portal"$/);
});

test('note link (-.-) to hyphenated subgraph raw or sanitized ID warns cleanly', () => {
  const mmd = [
    'flowchart LR',
    '  %% @type usecase',
    '  customer["Customer"]',
    '  subgraph my-portal["My Portal"]',
    '    login(["Log in"])',
    '  end',
    '  customer --- login',
    '  n1>"Raw"] -.- my-portal',
    '  n2>"Sanitized"] -.- my_portal',
  ].join('\n');

  const { data, warnings } = fromMermaid(mmd);
  assert.deepEqual(data.subjects.map((s) => s.id), ['my_portal']);
  assert.deepEqual(data.actors.map((a) => a.id), ['customer']);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /line 8: notes attach to actors or use cases, not to the boundary "my-portal"/);
  assert.match(warnings[1], /line 9: notes attach to actors or use cases, not to the boundary "my_portal"/);
});

test('note link to both a use case and a boundary keeps the use case and warns on the boundary', () => {
  const mmd = [
    'flowchart LR',
    '  %% @type usecase',
    '  customer["Customer"]',
    '  subgraph portal["Customer Portal"]',
    '    login(["Log in"])',
    '  end',
    '  customer --- login',
    '  n1>"Shared"] -.- login & portal',
  ].join('\n');

  const { data, warnings } = fromMermaid(mmd);
  assert.deepEqual(data.actors.map((a) => a.id), ['customer']);
  assert.deepEqual(data.notes, [{ id: 'n1', text: 'Shared', useCases: ['login'] }]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /line 8: notes attach to actors or use cases, not to the boundary "portal"/);
});

test('%% @note targeting a boundary ID warns cleanly instead of unknown id', () => {
  const mmd = [
    'flowchart LR',
    '  %% @type usecase',
    '  customer["Customer"]',
    '  subgraph my-portal["My Portal"]',
    '    login(["Log in"])',
    '  end',
    '  customer --- login',
    '  %% @note my-portal: Raw boundary note',
    '  %% @note my_portal: Sanitized boundary note',
  ].join('\n');

  const { data, warnings } = fromMermaid(mmd);
  assert.equal(data.notes, undefined);
  assert.deepEqual(data.actors.map((a) => a.id), ['customer']);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /line 8: notes attach to actors or use cases, not to the boundary "my-portal"/);
  assert.match(warnings[1], /line 9: notes attach to actors or use cases, not to the boundary "my_portal"/);
  assert.ok(warnings.every((w) => !w.includes('unknown id')));
});

test('corrupted UTF-8 guillemets around include and extend emit targeted warnings', () => {
  const mmd = [
    'flowchart LR',
    '  %% @type usecase',
    '  customer["Customer"]',
    '  subgraph shop["Storefront"]',
    '    checkout(["Check out"])',
    '    pay(["Take payment"])',
    '    voucher(["Apply voucher"])',
    '    auth(["Authenticate"])',
    '    receipt(["Print receipt"])',
    '  end',
    '  customer --- checkout',
    '  checkout -.->|Â«includeÂ»| pay',
    '  voucher -.->|"Â«extendÂ» (Payment): customer has a code"| checkout',
    '  checkout -.->|\uFFFDinclude\uFFFD| auth',
    '  receipt -.->|"«extendÂ»: requested"| checkout',
  ].join('\n');

  const { data, warnings } = fromMermaid(mmd);
  assert.deepEqual(data.links.map((l) => l.type), ['association']);
  assert.equal(warnings.length, 4);
  assert.match(warnings[0], /line 12:.*corrupted «include» marker/);
  assert.match(warnings[1], /line 13:.*corrupted «extend» marker/);
  assert.match(warnings[2], /line 14:.*corrupted «include» marker/);
  assert.match(warnings[3], /line 15:.*corrupted «extend» marker/);
});

test('valid guillemet and plain include/extend markers remain warning-free', () => {
  const mmd = [
    'flowchart LR',
    '  %% @type usecase',
    '  customer["Customer"]',
    '  subgraph shop["Storefront"]',
    '    checkout(["Check out"])',
    '    pay(["Take payment"])',
    '    voucher(["Apply voucher"])',
    '  end',
    '  customer --- checkout',
    '  checkout -.->|«include»| pay',
    '  voucher -.->|"«extend» (Payment): customer has a code"| checkout',
  ].join('\n');

  const { data, warnings } = fromMermaid(mmd);
  assert.deepEqual(warnings, []);
  assert.deepEqual(data.links.map((l) => l.type), ['association', 'include', 'extend']);
});

if (failed) {
  console.log(`${passed}/${passed + failed} checks passed (${failed} failed)`);
  process.exit(1);
}
console.log(`[PASS] test_usecase_mermaid (${passed} checks)`);
