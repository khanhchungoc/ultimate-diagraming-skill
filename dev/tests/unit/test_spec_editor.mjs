import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const EDITOR_JS_PATH = path.join(ROOT, 'assets', 'types', 'flowchart', 'spec-editor.js');
const EDITOR_CSS_PATH = path.join(ROOT, 'assets', 'types', 'flowchart', 'spec-editor.css');

function loadEditor() {
  const code = fs.readFileSync(EDITOR_JS_PATH, 'utf8');
  const mod = { exports: {} };
  const win = {};
  const ctx = vm.createContext({
    module: mod,
    exports: mod.exports,
    window: win,
    console,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Math
  });
  ctx.globalThis = ctx;
  vm.runInContext(code, ctx, { filename: EDITOR_JS_PATH });
  assert.equal(mod.exports, win.FlowchartSpecEditor);
  return { Editor: mod.exports, ctx };
}

const { Editor, ctx: editorCtx } = loadEditor();

/* --- Lightweight DOM Helper for Node Round-trip & Mount Tests --- */

function createMockNode(tagName, attrs = {}, children = [], text = null) {
  const listeners = new Map();
  const node = {
    nodeType: tagName === '#text' ? 3 : 1,
    tagName: tagName === '#text' ? undefined : tagName.toUpperCase(),
    textContent: text != null ? text : '',
    attributes: { ...attrs },
    childNodes: [],
    parentNode: null,
    parentElement: null,
    dataset: {},
    style: {},
    hidden: false,
    disabled: false,
    checked: Boolean(attrs.checked),
    type: attrs.type || '',
    value: attrs.value || '',
    className: attrs.class || '',
    _innerHTML: '',
    get children() {
      return this.childNodes.filter((c) => c.nodeType === 1);
    },
    get firstElementChild() {
      return this.children[0] || null;
    },
    get lastElementChild() {
      const ch = this.children;
      return ch[ch.length - 1] || null;
    },
    get firstChild() {
      return this.childNodes[0] || null;
    },
    get previousSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
    },
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const ch = this.parentNode.children;
      const idx = ch.indexOf(this);
      return idx > 0 ? ch[idx - 1] : null;
    },
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentNode.childNodes.length ? this.parentNode.childNodes[idx + 1] : null;
    },
    get classList() {
      const getList = () => (node.className ? node.className.trim().split(/\s+/).filter(Boolean) : []);
      return {
        contains: (c) => getList().includes(c),
        add: (...cls) => {
          const s = new Set(getList());
          cls.forEach((c) => s.add(c));
          node.className = Array.from(s).join(' ');
        },
        remove: (...cls) => {
          const s = new Set(getList());
          cls.forEach((c) => s.delete(c));
          node.className = Array.from(s).join(' ');
        },
        toggle: (c, force) => {
          const has = getList().includes(c);
          const next = force !== undefined ? Boolean(force) : !has;
          if (next) node.classList.add(c);
          else node.classList.remove(c);
          return next;
        }
      };
    },
    getAttribute(k) {
      if (k === 'class') return this.className || null;
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    },
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k === 'class') this.className = String(v);
      if (k === 'type') this.type = String(v);
    },
    removeAttribute(k) {
      delete this.attributes[k];
      if (k === 'class') this.className = '';
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attributes, k);
    },
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      child.parentElement = this;
      this.childNodes.push(child);
      return child;
    },
    append(...nodes) {
      nodes.forEach((n) => this.appendChild(n));
    },
    insertBefore(newNode, refNode) {
      if (!refNode) return this.appendChild(newNode);
      if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
      const idx = this.childNodes.indexOf(refNode);
      newNode.parentNode = this;
      newNode.parentElement = this;
      if (idx === -1) this.childNodes.push(newNode);
      else this.childNodes.splice(idx, 0, newNode);
      return newNode;
    },
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
      }
      return child;
    },
    replaceChild(newChild, oldChild) {
      const idx = this.childNodes.indexOf(oldChild);
      if (idx !== -1) {
        if (newChild.parentNode) newChild.parentNode.removeChild(newChild);
        newChild.parentNode = this;
        newChild.parentElement = this;
        this.childNodes[idx] = newChild;
        oldChild.parentNode = null;
        oldChild.parentElement = null;
      }
      return oldChild;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.get(type).delete(fn);
    },
    dispatchEvent(evt) {
      evt.target = evt.target || this;
      const set = listeners.get(evt.type);
      if (set) {
        for (const fn of Array.from(set)) fn(evt);
      }
      if (evt.bubbles !== false && this.parentNode && this.parentNode.dispatchEvent) {
        this.parentNode.dispatchEvent(evt);
      }
    },
    listenerCount(type) {
      return listeners.has(type) ? listeners.get(type).size : 0;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    closest(sel) {
      const selectors = sel.split(',').map((s) => s.trim());
      let cur = this;
      while (cur && cur.nodeType === 1) {
        for (const s of selectors) {
          if (matchesSimpleSelector(cur, s)) return cur;
        }
        cur = cur.parentNode;
      }
      return null;
    },
    querySelectorAll(sel) {
      const selectors = sel.split(',').map((s) => s.trim());
      const out = [];
      function walk(n) {
        for (const c of n.childNodes) {
          if (c.nodeType !== 1) continue;
          if (selectors.some((s) => matchesSimpleSelector(c, s))) out.push(c);
          walk(c);
        }
      }
      walk(this);
      return out;
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    focus() {},
    setCustomValidity() {},
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(val) {
      this._innerHTML = String(val || '');
      this.childNodes = [];
      if (this._innerHTML) {
        parseHtmlIntoNode(this._innerHTML, this);
      }
    }
  };
  for (const ch of children) node.appendChild(ch);
  return node;
}

function matchesSimpleSelector(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  const tag = (el.tagName || '').toLowerCase();
  // Support basic selectors used by spec-editor.js: tag, .class, [attr="val"], tag[attr], thead tr, tbody tr
  const parts = sel.trim().split(/\s+/);
  if (parts.length > 1) {
    if (!matchesSimpleSelector(el, parts[parts.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && cur.nodeType === 1 && !matchesSimpleSelector(cur, parts[i])) {
        cur = cur.parentNode;
      }
      if (!cur || cur.nodeType !== 1) return false;
      cur = cur.parentNode;
    }
    return true;
  }
  const attrMatch = sel.match(/^([a-z0-9*]*)(\.[a-zA-Z0-9_-]+)?(?:\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\])?$/);
  if (!attrMatch) return false;
  const [, reqTag, reqCls, reqAttr, reqVal] = attrMatch;
  if (reqTag && reqTag !== '*' && tag !== reqTag.toLowerCase()) return false;
  if (reqCls && !el.classList.contains(reqCls.slice(1))) return false;
  if (reqAttr) {
    const actual = el.getAttribute(reqAttr);
    if (actual === null) return false;
    if (reqVal !== undefined && actual !== reqVal) return false;
  }
  return true;
}

function parseAttrString(attrStr) {
  const attrs = {};
  const re = /([a-zA-Z0-9_-]+)(?:="([^"]*)"|='([^']*)')?/g;
  let m;
  while ((m = re.exec(attrStr))) {
    attrs[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : '');
  }
  return attrs;
}

function decodeBasicEntities(s) {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseHtmlIntoNode(html, root) {
  const voidTags = new Set(['br', 'hr', 'input']);
  const stack = [root];
  const tokenRe = /<(\/?)([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
  let m;
  while ((m = tokenRe.exec(html))) {
    if (m[4] !== undefined) {
      const txt = decodeBasicEntities(m[4]);
      if (txt) stack[stack.length - 1].appendChild(createMockNode('#text', {}, [], txt));
      continue;
    }
    const isClose = Boolean(m[1]);
    const tag = m[2].toLowerCase();
    const attrStr = m[3] || '';
    if (isClose) {
      for (let i = stack.length - 1; i > 0; i--) {
        if ((stack[i].tagName || '').toLowerCase() === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const attrs = parseAttrString(attrStr);
    const el = createMockNode(tag, attrs);
    stack[stack.length - 1].appendChild(el);
    if (!voidTags.has(tag) && !/\/\s*$/.test(attrStr)) {
      stack.push(el);
    }
  }
  // Compute textContent dynamically on nodes created by parseHtmlIntoNode
  function syncTextContent(n) {
    if (n.nodeType === 3) return n.textContent;
    const combined = n.childNodes.map(syncTextContent).join('');
    Object.defineProperty(n, 'textContent', {
      configurable: true,
      get() {
        return this.childNodes.map((c) => (c.nodeType === 3 ? c.textContent : c.textContent)).join('');
      },
      set(v) {
        this.childNodes = v ? [createMockNode('#text', {}, [], String(v))] : [];
      }
    });
    return combined;
  }
  syncTextContent(root);
}

function parseHtmlRoot(html) {
  const root = createMockNode('div');
  parseHtmlIntoNode(html, root);
  return root;
}

/* --- 1. Markdown Rendering Tests --- */

test('renderMarkdown maps # to h2 and preserves h2-h4', () => {
  assert.equal(Editor.renderMarkdown('# Top Heading'), '<h2>Top Heading</h2>');
  assert.equal(Editor.renderMarkdown('## Section'), '<h2>Section</h2>');
  assert.equal(Editor.renderMarkdown('### Subsection'), '<h3>Subsection</h3>');
  assert.equal(Editor.renderMarkdown('#### Detail'), '<h4>Detail</h4>');
  assert.equal(Editor.renderMarkdown('##### Deep'), '<h4>Deep</h4>');
});

test('renderMarkdown handles inline formatting and protects code spans and URLs', () => {
  const md = 'Text with **bold**, *italic*, ~~strike~~, `code *not italic*`, and <br> break.';
  const html = Editor.renderMarkdown(md);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<del>strike<\/del>/);
  assert.match(html, /<code>code \*not italic\*<\/code>/);
  assert.match(html, /<br>/);

  // Underscores in URLs must not turn into <em>
  const urlHtml = Editor.renderMarkdown('[Spec](https://example.com/a_b_c/doc)');
  assert.equal(
    urlHtml,
    '<p><a href="https://example.com/a_b_c/doc" target="_blank" rel="noopener noreferrer">Spec</a></p>'
  );
});

test('renderMarkdown validates link schemes and adds external attributes safely', () => {
  const okHttps = Editor.renderMarkdown('[Docs](https://example.com)');
  assert.equal(okHttps, '<p><a href="https://example.com" target="_blank" rel="noopener noreferrer">Docs</a></p>');

  const okHttp = Editor.renderMarkdown('[Local](http://localhost:3000/spec)');
  assert.equal(okHttp, '<p><a href="http://localhost:3000/spec" target="_blank" rel="noopener noreferrer">Local</a></p>');

  const okMail = Editor.renderMarkdown('[Email](mailto:team@example.com)');
  assert.equal(okMail, '<p><a href="mailto:team@example.com">Email</a></p>');

  const okHash = Editor.renderMarkdown('[Jump](#rules)');
  assert.equal(okHash, '<p><a href="#rules">Jump</a></p>');

  const okParens = Editor.renderMarkdown('[Wiki](https://en.wikipedia.org/wiki/Loan_(finance))');
  assert.equal(okParens, '<p><a href="https://en.wikipedia.org/wiki/Loan_(finance)" target="_blank" rel="noopener noreferrer">Wiki</a></p>');

  const okAuto = Editor.renderMarkdown('See <https://example.com/guide> or <mailto:team@example.com>');
  assert.equal(
    okAuto,
    '<p>See <a href="https://example.com/guide" target="_blank" rel="noopener noreferrer">https://example.com/guide</a> or <a href="mailto:team@example.com">mailto:team@example.com</a></p>'
  );

  const okBare = Editor.renderMarkdown('Check https://example.com/a_b?x=1. Also (see www.example.org/docs). Keep `https://code.example` literal.');
  assert.equal(
    okBare,
    '<p>Check <a href="https://example.com/a_b?x=1" target="_blank" rel="noopener noreferrer">https://example.com/a_b?x=1</a>. Also (see <a href="https://www.example.org/docs" target="_blank" rel="noopener noreferrer">www.example.org/docs</a>). Keep <code>https://code.example</code> literal.</p>'
  );

  // Unsafe schemes must be blocked
  for (const bad of [
    '[xss](javascript:alert(1))',
    '[xss](vbscript:msgbox(1))',
    '[xss](data:text/html,<script>alert(1)</script>)',
    '[xss](//evil.example/steal)'
  ]) {
    const out = Editor.renderMarkdown(bad);
    assert.equal(out.includes('javascript:'), false, bad);
    assert.equal(out.includes('vbscript:'), false, bad);
    assert.equal(out.includes('data:'), false, bad);
    assert.equal(out.includes('href='), false, bad);
  }
});

test('renderMarkdown renders nested lists, ordered lists, and task checklists', () => {
  const md = [
    '- First bullet',
    '  - Nested bullet',
    '  1. Nested ordered',
    '1. Top ordered',
    '2. Second ordered',
    '',
    '- [ ] Open task',
    '- [x] Done task'
  ].join('\n');
  const html = Editor.renderMarkdown(md);
  assert.match(html, /<ul><li>First bullet<ul><li>Nested bullet<\/li><\/ul><ol><li>Nested ordered<\/li><\/ol><\/li><\/ul>/);
  assert.match(html, /<ol><li>Top ordered<\/li><li>Second ordered<\/li><\/ol>/);
  assert.match(html, /<li class="spec-md-task"><input type="checkbox" class="spec-md-check" data-task-idx="0" aria-label="Toggle task"><span>Open task<\/span><\/li>/);
  assert.match(html, /<li class="spec-md-task is-done"><input type="checkbox" class="spec-md-check" data-task-idx="1" aria-label="Toggle task" checked><span>Done task<\/span><\/li>/);
});

test('renderMarkdown renders blockquotes, GitHub callouts, and horizontal rules', () => {
  assert.equal(Editor.renderMarkdown('> Line 1\n> Line 2'), '<blockquote>Line 1<br>Line 2</blockquote>');
  assert.equal(Editor.renderMarkdown('---'), '<hr>');

  for (const kind of ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']) {
    const html = Editor.renderMarkdown(`> [!${kind}]\n> Alert body`);
    assert.match(html, new RegExp(`data-callout="${kind}"`));
    assert.match(html, new RegExp(`spec-md-callout-${kind.toLowerCase()}`));
    assert.match(html, /Alert body/);
  }
});

/* --- 2. Sanitizer Tests --- */

test('sanitizeHtml strips dangerous tags, event handlers, and unsafe URL schemes', () => {
  const xssInputs = [
    '<script>alert(1)</script><p>Safe</p>',
    '<scr<script>alert(1)</script>ipt><p>Safe</p>',
    '<iframe src="https://evil.example"></iframe><p>Safe</p>',
    '<object data="evil.swf">bad</object><p>Safe</p>',
    '<style>body{display:none}</style><p>Safe</p>',
    '<img src="x" onerror="alert(1)"><p>Safe</p>',
    '<svg onload="alert(1)"><circle/></svg><p>Safe</p>',
    '<p onclick="alert(1)" onmouseover=evil() style="color:red">Safe</p>'
  ];

  for (const input of xssInputs) {
    const clean = Editor.sanitizeHtml(input);
    assert.equal(clean.includes('<script'), false, input);
    assert.equal(clean.includes('<iframe'), false, input);
    assert.equal(clean.includes('<object'), false, input);
    assert.equal(clean.includes('<style'), false, input);
    assert.equal(clean.includes('<img'), false, input);
    assert.equal(clean.includes('<svg'), false, input);
    assert.equal(/\bon[a-z]+\s*=/i.test(clean), false, input);
    assert.equal(/\bstyle\s*=/i.test(clean), false, input);
    assert.match(clean, /<p>Safe<\/p>/, input);
  }

  const badLinks = [
    '<a href="javascript:alert(1)">click</a>',
    '<a href="  JaVaScRiPt:alert(1)">click</a>',
    '<a href="&#106;avascript:alert(1)">click</a>',
    '<a href="java&#x09;script:alert(1)">click</a>',
    '<a href="vbscript:msgbox(1)">click</a>',
    '<a href="data:text/html,boom">click</a>'
  ];
  for (const html of badLinks) {
    const clean = Editor.sanitizeHtml(html);
    assert.equal(clean.includes('href='), false, html);
    assert.equal(clean.includes('javascript'), false, html);
    assert.equal(clean.includes('vbscript'), false, html);
    assert.equal(clean.includes('data:'), false, html);
    assert.match(clean, /<a>click<\/a>/);
  }

  // Only checkbox inputs are allowed
  assert.equal(Editor.sanitizeHtml('<input type="text" value="x">'), '');
  assert.match(Editor.sanitizeHtml('<input type="checkbox" checked>'), /^<input type="checkbox" checked>$/);
});

/* --- 3. Decision Matrix Tables: Parsing, Rendering, Serialization --- */

test('renderMarkdown & htmlToMarkdown handle decision matrix tables with escaped pipes and empty cells', () => {
  const md = [
    '| Tier | Condition | Approver | Notes |',
    '| :--- | :---: | ---: | --- |',
    '| Standard | `amt <= 5000` | Manager | ok \\| fast |',
    '| Escalated | `amt > 5000` |  | Needs **VP** sign-off<br>and `a | b` check |'
  ].join('\n');

  const html = Editor.renderMarkdown(md);
  assert.match(html, /<table class="spec-md-table">/);
  assert.match(html, /<th data-align="left" align="left">Tier<\/th>/);
  assert.match(html, /<th data-align="center" align="center">Condition<\/th>/);
  assert.match(html, /<th data-align="right" align="right">Approver<\/th>/);
  assert.match(html, /<td>ok \| fast<\/td>/);
  assert.match(html, /<td data-align="right" align="right"><\/td>/);
  assert.match(html, /<strong>VP<\/strong> sign-off<br>and <code>a \| b<\/code> check/);

  const root = parseHtmlRoot(html);
  const roundTripped = Editor.htmlToMarkdown(root);
  const expected = [
    '| Tier | Condition | Approver | Notes |',
    '| :--- | :---: | ---: | --- |',
    '| Standard | `amt <= 5000` | Manager | ok \\| fast |',
    '| Escalated | `amt > 5000` |  | Needs **VP** sign-off<br>and `a \\| b` check |'
  ].join('\n');
  assert.equal(roundTripped, expected);
});

test('htmlToMarkdown round-trips rich document blocks and strips table edit chrome', () => {
  const md = [
    '## Approval Rules',
    '',
    'Paragraph with **bold**, *italic*, ~~old~~, `code`, and [Link](https://example.com).',
    '',
    '- Item A',
    '  - Nested A1',
    '- [ ] Unchecked item',
    '- [x] Checked item',
    '',
    '> [!WARNING]',
    '> SLA is 24h',
    '',
    '| Tier | Owner |',
    '| --- | --- |',
    '| L1 | Team Lead |'
  ].join('\n');

  const html = Editor.renderMarkdown(md);
  const root = parseHtmlRoot(html);
  // Inject table wrapper + new table chrome as mount() does
  const tableEl = root.querySelector('table');
  const wrap = createMockNode('div', { class: 'spec-ed-table-wrap' });
  const scroll = createMockNode('div', { class: 'spec-ed-table-scroll' });
  const insertLine = createMockNode('div', { class: 'spec-tbl-insert-line', 'data-ed-chrome': '1' });
  const insertBtn = createMockNode('button', { class: 'spec-tbl-insert-btn', 'data-ed-chrome': '1' }, [], '+');
  const rowHandle = createMockNode('button', { class: 'spec-tbl-row-grip', 'data-ed-chrome': '1' }, [], '...');
  const colHandle = createMockNode('button', { class: 'spec-tbl-col-grip', 'data-ed-chrome': '1' }, [], '...');
  const menu = createMockNode('div', { class: 'spec-tbl-menu', 'data-ed-chrome': '1' }, [
    createMockNode('button', { class: 'spec-tbl-menu-item' }, [], 'Insert row above')
  ]);
  root.replaceChild(wrap, tableEl);
  scroll.appendChild(tableEl);
  wrap.append(scroll, insertLine, insertBtn, rowHandle, colHandle, menu);

  const out = Editor.htmlToMarkdown(root);
  assert.equal(out, md);
});

/* --- 4. Interactive mount() Lifecycle, Checklists, and Table Controls --- */

function createMockDocument() {
  const docListeners = new Map();
  const doc = {
    activeElement: null,
    createElement(tag) {
      const el = createMockNode(tag);
      el.focus = () => {
        doc.activeElement = el;
      };
      return el;
    },
    addEventListener(type, fn, capture) {
      const key = `${type}:${Boolean(capture)}`;
      if (!docListeners.has(key)) docListeners.set(key, new Set());
      docListeners.get(key).add(fn);
    },
    removeEventListener(type, fn, capture) {
      const key = `${type}:${Boolean(capture)}`;
      if (docListeners.has(key)) docListeners.get(key).delete(fn);
    },
    dispatchEvent(evt, capture = false) {
      const key = `${evt.type}:${Boolean(capture)}`;
      const set = docListeners.get(key);
      if (set) {
        for (const fn of Array.from(set)) fn(evt);
      }
    },
    listenerCount(type, capture = false) {
      const key = `${type}:${Boolean(capture)}`;
      return docListeners.has(key) ? docListeners.get(key).size : 0;
    }
  };
  return doc;
}

test('mount() lifecycle, Spec Browser table CRUD, hover rail, menus, and readOnly/checkbox behavior', () => {
  const prevDoc = editorCtx.document;
  const prevWin = editorCtx.window;

  const mockDoc = createMockDocument();
  editorCtx.document = mockDoc;
  editorCtx.window = {
    ...prevWin,
    innerHeight: 800,
    getSelection() {
      return null;
    }
  };

  try {
    const container = createMockNode('div');
    const changes = [];
    const commits = [];
    const md = '| Criteria | Option A |\n| --- | --- |\n| Cost | Low |';
    const inst = Editor.mount(container, {
      markdown: md,
      readOnly: false,
      onChange: (v) => changes.push(v),
      onCommit: (v) => commits.push(v)
    });

    assert.equal(inst.getMarkdown(), md);
    assert.equal(container.querySelector('.spec-ed-table-bar'), null, 'old bottom table bar must be removed');

    const rootEd = container.querySelector('.spec-ed');
    const surface = container.querySelector('.spec-ed-surface');
    const wrap = container.querySelector('.spec-ed-table-wrap');
    const scroll = wrap.querySelector('.spec-ed-table-scroll');
    const insertBtn = wrap.querySelector('.spec-tbl-insert-btn');
    const insertLine = wrap.querySelector('.spec-tbl-insert-line');
    const rowHandle = wrap.querySelector('.spec-tbl-row-grip');
    const colHandle = wrap.querySelector('.spec-tbl-col-grip');
    const tblMenu = wrap.querySelector('.spec-tbl-menu');

    assert.ok(insertBtn && insertLine && rowHandle && colHandle && tblMenu);
    assert.equal(insertBtn.hidden, true);
    assert.equal(insertLine.hidden, true);
    assert.equal(rowHandle.hidden, true);
    assert.equal(colHandle.hidden, true);
    assert.equal(tblMenu.hidden, true);
    assert.equal(rowHandle.getAttribute('aria-label'), 'Row actions');
    assert.equal(colHandle.getAttribute('aria-label'), 'Column actions');

    // Mock bounding rects on table elements to test hover insert rail & handles
    const setRect = (el, r) => {
      el.getBoundingClientRect = () => ({ ...r, width: r.right - r.left, height: r.bottom - r.top });
    };
    const wireTableRects = () => {
      const tableEl = wrap.querySelector('table');
      const ths = tableEl.querySelectorAll('thead th');
      const trs = tableEl.querySelectorAll('tbody tr');
      const headTr = tableEl.querySelector('thead tr');
      const bodyBottom = 60 + trs.length * 30;
      setRect(wrap, { left: 0, top: 0, right: 320, bottom: bodyBottom + 10 });
      setRect(scroll, { left: 24, top: 16, right: 300, bottom: bodyBottom });
      setRect(tableEl, { left: 24, top: 16, right: 300, bottom: bodyBottom });
      setRect(headTr, { left: 24, top: 16, right: 300, bottom: 48 });
      const colW = (300 - 24) / Math.max(1, ths.length);
      ths.forEach((th, idx) => setRect(th, { left: 24 + idx * colW, top: 16, right: 24 + (idx + 1) * colW, bottom: 48 }));
      trs.forEach((tr, idx) => setRect(tr, { left: 24, top: 48 + idx * 30, right: 300, bottom: 48 + (idx + 1) * 30 }));
    };
    wireTableRects();

    // Hover near bottom boundary on left edge -> shows row insert + at index 1
    wrap.dispatchEvent({ type: 'mousemove', bubbles: true, target: wrap, clientX: 20, clientY: 78 });
    assert.equal(insertBtn.hidden, false);
    assert.equal(insertLine.hidden, false);
    assert.equal(insertBtn.getAttribute('data-tbl-insert'), 'row');
    assert.equal(insertBtn.getAttribute('data-tbl-index'), '1');
    assert.equal(insertLine.getAttribute('data-axis'), 'row');

    // Click + to insert row at index 1 and focus its first cell
    insertBtn.dispatchEvent({ type: 'click', bubbles: true, target: insertBtn, preventDefault() {} });
    assert.equal(surface.querySelectorAll('tbody tr').length, 2);
    assert.equal(mockDoc.activeElement?.tagName, 'TD');
    assert.equal(commits.length, 1);

    // Hover near column boundary 1 along top edge -> shows col insert + and vertical guide line
    wireTableRects();
    wrap.dispatchEvent({ type: 'mousemove', bubbles: true, target: wrap, clientX: 162, clientY: 16 });
    assert.equal(insertBtn.hidden, false);
    assert.equal(insertBtn.getAttribute('data-tbl-insert'), 'col');
    assert.equal(insertBtn.getAttribute('data-tbl-index'), '1');
    assert.equal(insertLine.getAttribute('data-axis'), 'col');

    // Click + to insert column at index 1 and focus its header cell
    insertBtn.dispatchEvent({ type: 'click', bubbles: true, target: insertBtn, preventDefault() {} });
    assert.equal(surface.querySelectorAll('thead th').length, 3);
    assert.equal(surface.querySelectorAll('thead th')[1].textContent, 'Column 3');
    assert.equal(mockDoc.activeElement?.tagName, 'TH');
    assert.equal(commits.length, 2);

    // Focusing a body cell shows the row handle; clicking it opens row menu and hides + insert rail
    const firstTd = surface.querySelector('tbody td');
    firstTd.dispatchEvent({ type: 'focusin', bubbles: true, target: firstTd });
    assert.equal(rowHandle.hidden, false);
    insertBtn.hidden = false;
    insertLine.hidden = false;
    rowHandle.dispatchEvent({ type: 'click', bubbles: true, target: rowHandle, preventDefault() {} });
    assert.equal(tblMenu.hidden, false);
    assert.equal(insertBtn.hidden, true, 'insert + must hide while menu is open');
    assert.equal(insertLine.hidden, true, 'insert guide must hide while menu is open');
    assert.equal(rowHandle.getAttribute('aria-expanded'), 'true');
    const rowMenuActs = tblMenu.querySelectorAll('.spec-tbl-menu-item').map((b) => b.getAttribute('data-tbl-menu-act'));
    assert.deepEqual(rowMenuActs, ['row-insert-above', 'row-insert-below', 'row-dup', 'row-del']);

    // Escape closes menu and restores focus to row handle
    let escStopped = false;
    mockDoc.dispatchEvent({
      type: 'keydown',
      key: 'Escape',
      preventDefault() {},
      stopPropagation() { escStopped = true; }
    }, true);
    assert.equal(escStopped, true);
    assert.equal(tblMenu.hidden, true);
    assert.equal(mockDoc.activeElement, rowHandle);

    // Reopen row menu and execute Duplicate row, Insert row above, Insert row below, Delete row
    rowHandle.dispatchEvent({ type: 'click', bubbles: true, target: rowHandle, preventDefault() {} });
    const dupRowBtn = tblMenu.querySelector('[data-tbl-menu-act="row-dup"]');
    dupRowBtn.dispatchEvent({ type: 'click', bubbles: true, target: dupRowBtn, preventDefault() {} });
    assert.equal(surface.querySelectorAll('tbody tr').length, 3);
    assert.equal(tblMenu.hidden, true);

    rowHandle.dispatchEvent({ type: 'click', bubbles: true, target: rowHandle, preventDefault() {} });
    const insAboveBtn = tblMenu.querySelector('[data-tbl-menu-act="row-insert-above"]');
    insAboveBtn.dispatchEvent({ type: 'click', bubbles: true, target: insAboveBtn, preventDefault() {} });
    assert.equal(surface.querySelectorAll('tbody tr').length, 4);

    rowHandle.dispatchEvent({ type: 'click', bubbles: true, target: rowHandle, preventDefault() {} });
    const insBelowBtn = tblMenu.querySelector('[data-tbl-menu-act="row-insert-below"]');
    insBelowBtn.dispatchEvent({ type: 'click', bubbles: true, target: insBelowBtn, preventDefault() {} });
    assert.equal(surface.querySelectorAll('tbody tr').length, 5);

    // Delete rows down to 1, then verify Delete row is disabled on the last remaining body row
    while (surface.querySelectorAll('tbody tr').length > 1) {
      const td = surface.querySelector('tbody td');
      td.dispatchEvent({ type: 'focusin', bubbles: true, target: td });
      rowHandle.dispatchEvent({ type: 'click', bubbles: true, target: rowHandle, preventDefault() {} });
      const delRowItem = tblMenu.querySelector('[data-tbl-menu-act="row-del"]');
      assert.equal(delRowItem.disabled, false);
      delRowItem.dispatchEvent({ type: 'click', bubbles: true, target: delRowItem, preventDefault() {} });
    }
    const lastTd = surface.querySelector('tbody td');
    lastTd.dispatchEvent({ type: 'focusin', bubbles: true, target: lastTd });
    rowHandle.dispatchEvent({ type: 'click', bubbles: true, target: rowHandle, preventDefault() {} });
    assert.equal(tblMenu.querySelector('[data-tbl-menu-act="row-del"]').disabled, true);

    // Outside click closes menu
    mockDoc.dispatchEvent({ type: 'mousedown', target: surface }, false);
    assert.equal(tblMenu.hidden, true);

    // Focusing a <th> shows column handle; clicking it opens column menu
    const firstTh = surface.querySelector('thead th');
    firstTh.dispatchEvent({ type: 'focusin', bubbles: true, target: firstTh });
    assert.equal(colHandle.hidden, false);
    colHandle.dispatchEvent({ type: 'click', bubbles: true, target: colHandle, preventDefault() {} });
    assert.equal(tblMenu.hidden, false);
    const colMenuActs = tblMenu.querySelectorAll('.spec-tbl-menu-item').map((b) => b.getAttribute('data-tbl-menu-act'));
    assert.deepEqual(colMenuActs, ['col-insert-left', 'col-insert-right', 'col-dup', 'col-del', 'table-del']);

    // Insert column left, insert column right, duplicate column, delete columns down to 1
    tblMenu.querySelector('[data-tbl-menu-act="col-insert-left"]').dispatchEvent({
      type: 'click', bubbles: true, target: tblMenu.querySelector('[data-tbl-menu-act="col-insert-left"]'), preventDefault() {}
    });
    assert.equal(surface.querySelectorAll('thead th').length, 4);

    colHandle.dispatchEvent({ type: 'click', bubbles: true, target: colHandle, preventDefault() {} });
    tblMenu.querySelector('[data-tbl-menu-act="col-insert-right"]').dispatchEvent({
      type: 'click', bubbles: true, target: tblMenu.querySelector('[data-tbl-menu-act="col-insert-right"]'), preventDefault() {}
    });
    assert.equal(surface.querySelectorAll('thead th').length, 5);

    colHandle.dispatchEvent({ type: 'click', bubbles: true, target: colHandle, preventDefault() {} });
    tblMenu.querySelector('[data-tbl-menu-act="col-dup"]').dispatchEvent({
      type: 'click', bubbles: true, target: tblMenu.querySelector('[data-tbl-menu-act="col-dup"]'), preventDefault() {}
    });
    assert.equal(surface.querySelectorAll('thead th').length, 6);

    while (surface.querySelectorAll('thead th').length > 1) {
      const th = surface.querySelector('thead th');
      th.dispatchEvent({ type: 'focusin', bubbles: true, target: th });
      colHandle.dispatchEvent({ type: 'click', bubbles: true, target: colHandle, preventDefault() {} });
      const delColItem = tblMenu.querySelector('[data-tbl-menu-act="col-del"]');
      assert.equal(delColItem.disabled, false);
      delColItem.dispatchEvent({ type: 'click', bubbles: true, target: delColItem, preventDefault() {} });
    }
    const lastTh = surface.querySelector('thead th');
    lastTh.dispatchEvent({ type: 'focusin', bubbles: true, target: lastTh });
    colHandle.dispatchEvent({ type: 'click', bubbles: true, target: colHandle, preventDefault() {} });
    assert.equal(tblMenu.querySelector('[data-tbl-menu-act="col-del"]').disabled, true);

    // Delete table removes the table wrapper and updates markdown
    const delTblItem = tblMenu.querySelector('[data-tbl-menu-act="table-del"]');
    delTblItem.dispatchEvent({ type: 'click', bubbles: true, target: delTblItem, preventDefault() {} });
    assert.equal(surface.querySelectorAll('table').length, 0);
    assert.equal(inst.getMarkdown(), '');

    // Checklist click in edit mode calls onChange/onCommit
    inst.setMarkdown('- [ ] Verify threshold');
    const commitsBeforeCheck = commits.length;
    const cb = container.querySelector('input.spec-md-check');
    cb.checked = true;
    cb.dispatchEvent({ type: 'change', bubbles: true, target: cb });
    assert.equal(commits.length, commitsBeforeCheck + 1);
    assert.equal(inst.getMarkdown(), '- [x] Verify threshold');

    // Toolbar focus-only behavior & mousedown preventDefault
    const toolbar = container.querySelector('.spec-ed-toolbar');
    assert.equal(toolbar.hidden, false);
    const tbButtons = toolbar.querySelectorAll('.spec-ed-tb-btn');
    assert.equal(tbButtons.length, 10);
    for (const btn of tbButtons) {
      assert.ok(btn.querySelector('svg'), 'toolbar button must render an SVG icon');
      assert.ok(btn.getAttribute('aria-label'), 'toolbar button must have aria-label');
      assert.ok(btn.getAttribute('title'), 'toolbar button must have title');
    }
    let tbMouseDownPrevented = false;
    tbButtons[0].dispatchEvent({
      type: 'mousedown',
      bubbles: true,
      target: tbButtons[0],
      preventDefault() { tbMouseDownPrevented = true; }
    });
    assert.equal(tbMouseDownPrevented, true);

    surface.dispatchEvent({ type: 'focusin', bubbles: true, target: surface });
    assert.equal(rootEd.classList.contains('is-focused'), true);
    rootEd.dispatchEvent({ type: 'focusout', bubbles: false, target: rootEd, relatedTarget: null });
    assert.equal(rootEd.classList.contains('is-focused'), false);

    // Clicking a hyperlink in edit mode opens safe external URLs via window.open
    const opened = [];
    editorCtx.window.open = (url, target, rel) => {
      opened.push({ url, target, rel });
      return { opener: {} };
    };
    inst.setMarkdown('Visit [Policy](https://example.com/policy) or https://example.org/spec');
    const links = surface.querySelectorAll('a');
    assert.equal(links.length, 2);
    let linkClickPrevented = false;
    links[0].dispatchEvent({
      type: 'click',
      bubbles: true,
      target: links[0],
      preventDefault() { linkClickPrevented = true; }
    });
    assert.equal(linkClickPrevented, true);
    assert.deepEqual(opened, [{ url: 'https://example.com/policy', target: '_blank', rel: 'noopener,noreferrer' }]);

    // readOnly mode hides toolbar/table controls and suppresses onChange/onCommit on checkbox toggle
    inst.setMarkdown(md);
    inst.setReadOnly(true);
    assert.equal(toolbar.hidden, true);
    const roWrap = container.querySelector('.spec-ed-table-wrap');
    assert.equal(roWrap.querySelector('.spec-tbl-insert-btn').hidden, true);
    assert.equal(roWrap.querySelector('.spec-tbl-row-grip').hidden, true);
    assert.equal(roWrap.querySelector('.spec-tbl-col-grip').hidden, true);
    assert.equal(roWrap.querySelector('.spec-tbl-menu').hidden, true);

    inst.setMarkdown('- [ ] Verify threshold');
    const commitsBeforeRo = commits.length;
    const roCb = container.querySelector('input.spec-md-check');
    roCb.checked = false;
    roCb.dispatchEvent({ type: 'change', bubbles: true, target: roCb });
    assert.equal(commits.length, commitsBeforeRo);
    assert.equal(roCb.closest('li').classList.contains('is-done'), false);

    // destroy clears DOM and detaches all listeners including document listeners
    inst.destroy();
    assert.equal(container.childNodes.length, 0);
    assert.equal(surface.listenerCount('click'), 0);
    assert.equal(surface.listenerCount('keydown'), 0);
    assert.equal(mockDoc.listenerCount('mousedown', false), 0);
    assert.equal(mockDoc.listenerCount('keydown', true), 0);
  } finally {
    editorCtx.document = prevDoc;
    editorCtx.window = prevWin;
  }
});

/* --- 5. Artifact Shape, Token & CSS UX Invariants --- */

test('spec-editor.js and spec-editor.css obey artifact shape and UX constraints', () => {
  const jsText = fs.readFileSync(EDITOR_JS_PATH, 'utf8');
  const cssText = fs.readFileSync(EDITOR_CSS_PATH, 'utf8');
  for (const [name, text] of [['spec-editor.js', jsText], ['spec-editor.css', cssText]]) {
    assert.equal(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text), false, `${name} must not have raw control bytes`);
    assert.equal(/(?:title|aria-label|placeholder|alt)="[^"]*\bdata:/i.test(text), false, `${name} must not have data: in tooltip/label attrs`);
  }

  // Old bottom table bar removed
  assert.equal(cssText.includes('.spec-ed-table-bar'), false, 'old .spec-ed-table-bar CSS must be removed');
  assert.equal(jsText.includes('spec-ed-table-bar'), false, 'old .spec-ed-table-bar JS must be removed');

  // Focus-only toolbar (no hover reveal)
  assert.equal(cssText.includes('.spec-card:hover .spec-ed-toolbar'), false, 'toolbar must not reveal on card hover');
  assert.equal(cssText.includes('.spec-ed:hover .spec-ed-toolbar'), false, 'toolbar must not reveal on editor hover');
  assert.match(cssText, /\.spec-ed\.is-focused\s+\.spec-ed-toolbar/);
  assert.match(cssText, /\.spec-ed:focus-within\s+\.spec-ed-toolbar/);
  assert.match(cssText, /\.spec-ed\.is-raw\s+\.spec-ed-toolbar/);

  // Toolbar icons (28x28 button, 16x16 svg, allows 2-row wrap at narrow sidebar width)
  assert.match(cssText, /\.spec-ed-tb-btn\s*\{[\s\S]*?width:\s*28px;[\s\S]*?height:\s*28px;/);
  assert.match(cssText, /\.spec-ed-tb-btn\s+svg\s*\{[\s\S]*?width:\s*16px;[\s\S]*?height:\s*16px;/);
  assert.match(cssText, /max-height:\s*80px;\s*\n\s*min-height:\s*34px;/);

  // Compact spec typography sizes (rem tokens) & table gutter padding
  assert.match(cssText, /\.spec-md\s*\{[\s\S]*?font-size:\s*var\(--text-rem-sm\);/);
  assert.match(cssText, /\.spec-md\s+h2\s*\{[\s\S]*?font-size:\s*var\(--text-rem-xl\);/);
  assert.match(cssText, /\.spec-md\s+h3\s*\{[\s\S]*?font-size:\s*var\(--text-rem-lg\);/);
  assert.match(cssText, /\.spec-md\s+h4\s*\{[\s\S]*?font-size:\s*var\(--text-rem-md\);/);
  assert.match(cssText, /\.spec-ed-table-wrap\s*\{[\s\S]*?padding:\s*0;/);

  // Sidebar minimum width consistency (240px across HTML ARIA, CSS, and JS)
  const fcCss = fs.readFileSync(path.join(ROOT, 'assets', 'types', 'flowchart', 'flowchart.css'), 'utf8');
  const fcJs = fs.readFileSync(path.join(ROOT, 'assets', 'types', 'flowchart', 'flowchart.js'), 'utf8');
  const fcHtml = fs.readFileSync(path.join(ROOT, 'assets', 'types', 'flowchart', 'chrome.html'), 'utf8');
  assert.match(fcCss, /\.spec-sidebar\s*\{[\s\S]*?min-width:\s*240px;/);
  assert.match(fcCss, /body:not\(\.presentation\):has\(#search-bar:not\(\[hidden\]\),\s*#flow-tabs:not\(\[hidden\]\)\)\s*\.spec-sidebar\s*\{[\s\S]*?top:\s*calc\(106px\s*\+/);
  assert.doesNotMatch(fcCss, /@media\s*\(max-width:\s*1080px\)\s*\{\s*\.spec-sidebar\s*\{/);
  assert.match(fcCss, /@media\s*\(min-width:\s*721px\)\s*and\s*\(max-width:\s*1300px\)\s*\{[\s\S]*?\.toolbar-center\s*\{\s*justify-self:\s*center;/);
  assert.match(fcCss, /body:has\(#spec-sidebar\.is-open\)\s*\.dock-area\s*\{[\s\S]*?right:\s*calc\(var\(--spec-sidebar-w,\s*400px\)/);
  assert.match(fcJs, /const\s+SPEC_MIN_W\s*=\s*240;/);
  assert.match(fcHtml, /id="spec-splitter"[^>]*aria-valuemin="240"/);
});

