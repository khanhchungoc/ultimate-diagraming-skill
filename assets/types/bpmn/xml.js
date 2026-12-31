// Pure zero-dependency XML 1.0 + Namespaces parser for BPMN 2.0 files.
// Plain script (browser + Node via new Function): globals only, no DOM, no imports.
// Loaded before io.js. Exposes: BPMN_MAX_BYTES, BpmnError, bpmnLabel, bpmnParseXml.

const BPMN_MAX_BYTES = 5 * 1024 * 1024;
const BPMN_ALLOWED_ENCODINGS = new Set(['utf-8', 'utf8', 'utf-16', 'utf16', 'utf-16le', 'utf-16be', 'us-ascii', 'ascii', 'iso-8859-1', 'latin1', 'latin-1']);
const BPMN_ENTITIES = new Map([['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"]]);
const BPMN_XML_NAME_RE = /^[A-Za-z_:\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u02FF\u0370-\u037D\u037F-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD][A-Za-z0-9._:\-\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD]*$/;

class BpmnError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BpmnError';
  }
}

function bpmnOverSizeMsg(maxBytes) {
  return `The file is over ${Math.floor(maxBytes / (1024 * 1024))} MB.`;
}

function bpmnHasLoneSurrogate(str) {
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF) {
      const next = str.charCodeAt(i + 1);
      if (!(next >= 0xDC00 && next <= 0xDFFF)) return true;
      i++;
    } else if (c >= 0xDC00 && c <= 0xDFFF) {
      return true;
    }
  }
  return false;
}

function bpmnDecodeBytes(bytes) {
  let enc = 'utf-8';
  let slice = bytes;
  if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
    slice = bytes.subarray(3);
  } else if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
    enc = 'utf-16be';
    slice = bytes.subarray(2);
  } else if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
    enc = 'utf-16le';
    slice = bytes.subarray(2);
  } else if (bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0x3C && bytes[2] === 0 && bytes[3] === 0x3F) {
    enc = 'utf-16be';
  } else if (bytes.length >= 4 && bytes[0] === 0x3C && bytes[1] === 0 && bytes[2] === 0x3F && bytes[3] === 0) {
    enc = 'utf-16le';
  }
  if (enc === 'utf-8') {
    let head = '';
    for (let i = 0; i < Math.min(bytes.length, 256); i++) head += String.fromCharCode(bytes[i]);
    const decl = /^<\?xml\s+([^?>]*?)\?>/.exec(head);
    const m = decl && /\bencoding\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(decl[1]);
    if (m) {
      const declared = (m[1] ?? m[2]).trim().toLowerCase();
      if (!BPMN_ALLOWED_ENCODINGS.has(declared)) {
        throw new BpmnError(`Bad XML on line 1: unknown encoding: ${m[1] ?? m[2]}.`);
      }
      if (declared === 'iso-8859-1' || declared === 'latin1' || declared === 'latin-1') enc = 'iso-8859-1';
    }
  }
  try {
    return new TextDecoder(enc, { fatal: true }).decode(slice);
  } catch (_) {
    throw new BpmnError('The file is not valid text: invalid byte sequence.');
  }
}

function bpmnDecodeSource(source, maxBytes) {
  let text;
  if (typeof source === 'string') {
    if (bpmnHasLoneSurrogate(source)) throw new BpmnError('The file is not valid text: lone surrogate.');
    if (source.length > maxBytes) throw new BpmnError(bpmnOverSizeMsg(maxBytes));
    if (source.length * 3 > maxBytes && new TextEncoder().encode(source).byteLength > maxBytes) {
      throw new BpmnError(bpmnOverSizeMsg(maxBytes));
    }
    text = source.charCodeAt(0) === 0xFEFF ? source.slice(1) : source;
  } else if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    const bytes = source instanceof ArrayBuffer
      ? new Uint8Array(source)
      : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    if (bytes.byteLength > maxBytes) throw new BpmnError(bpmnOverSizeMsg(maxBytes));
    text = bpmnDecodeBytes(bytes);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  } else {
    throw new BpmnError('The file is not valid text.');
  }
  return text.replace(/\r\n?/g, '\n');
}

function bpmnIsValidXmlChar(cp) {
  return cp === 0x9 || cp === 0xA || cp === 0xD
    || (cp >= 0x20 && cp <= 0xD7FF)
    || (cp >= 0xE000 && cp <= 0xFFFD)
    || (cp >= 0x10000 && cp <= 0x10FFFF);
}

function bpmnDecodeEntities(str, line) {
  if (!str.includes('&')) return str;
  let out = '';
  let last = 0;
  for (let i = str.indexOf('&'); i !== -1; i = str.indexOf('&', last)) {
    out += str.slice(last, i);
    const semi = str.indexOf(';', i + 1);
    if (semi === -1) throw new BpmnError(`Bad XML on line ${line}: unescaped '&'.`);
    const ref = str.slice(i + 1, semi);
    if (ref.startsWith('#')) {
      const hex = ref[1] === 'x' || ref[1] === 'X';
      const digits = hex ? ref.slice(2) : ref.slice(1);
      if (!digits || !(hex ? /^[0-9a-fA-F]+$/ : /^[0-9]+$/).test(digits)) {
        throw new BpmnError(`Bad XML on line ${line}: invalid character reference '&#${ref.slice(1)};'.`);
      }
      const cp = parseInt(digits, hex ? 16 : 10);
      if (!bpmnIsValidXmlChar(cp)) {
        throw new BpmnError(`Bad XML on line ${line}: invalid XML character reference.`);
      }
      out += String.fromCodePoint(cp);
    } else {
      const val = BPMN_ENTITIES.get(ref);
      if (val === undefined) throw new BpmnError(`Bad XML on line ${line}: undefined entity '&${ref};'.`);
      out += val;
    }
    last = semi + 1;
  }
  return out + str.slice(last);
}

function bpmnSplitQName(qname, line) {
  if (!BPMN_XML_NAME_RE.test(qname)) throw new BpmnError(`Bad XML on line ${line}: invalid name '${qname}'.`);
  const colon = qname.indexOf(':');
  if (colon === -1) return { prefix: '', local: qname };
  const prefix = qname.slice(0, colon);
  const local = qname.slice(colon + 1);
  if (!prefix || !local || local.includes(':')) {
    throw new BpmnError(`Bad XML on line ${line}: invalid qualified name '${qname}'.`);
  }
  return { prefix, local };
}

function bpmnParseXmlDecl(text, pos) {
  const end = text.indexOf('?>', pos);
  if (end === -1) throw new BpmnError('Bad XML on line 1: unclosed XML declaration.');
  const body = text.slice(pos + 5, end).trim();
  const re = /([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let lastIdx = 0;
  let m;
  const seen = new Set();
  while ((m = re.exec(body)) !== null) {
    if (body.slice(lastIdx, m.index).trim() !== '') {
      throw new BpmnError('Bad XML on line 1: malformed XML declaration.');
    }
    lastIdx = re.lastIndex;
    const key = m[1];
    const val = m[2] ?? m[3];
    if (seen.has(key)) throw new BpmnError(`Bad XML on line 1: duplicate attribute '${key}'.`);
    seen.add(key);
    if (key === 'encoding') {
      if (!BPMN_ALLOWED_ENCODINGS.has(val.trim().toLowerCase())) {
        throw new BpmnError(`Bad XML on line 1: unknown encoding: ${val}.`);
      }
    } else if (key === 'version') {
      if (!/^1\.[0-9]+$/.test(val)) throw new BpmnError(`Bad XML on line 1: invalid XML version '${val}'.`);
    } else if (key === 'standalone') {
      if (val !== 'yes' && val !== 'no') throw new BpmnError(`Bad XML on line 1: invalid standalone '${val}'.`);
    } else {
      throw new BpmnError(`Bad XML on line 1: unexpected XML declaration attribute '${key}'.`);
    }
  }
  if (body.slice(lastIdx).trim() !== '' || !seen.has('version')) {
    throw new BpmnError('Bad XML on line 1: malformed XML declaration.');
  }
  return end + 2;
}

function bpmnReadAttributes(text, pos, line) {
  const len = text.length;
  const rawAttrs = [];
  const rawNames = new Set();
  let curLine = line;
  const isWs = (ch) => ch === ' ' || ch === '\t' || ch === '\n';
  while (pos < len) {
    let sawWs = false;
    while (pos < len && isWs(text[pos])) {
      if (text[pos] === '\n') curLine++;
      pos++;
      sawWs = true;
    }
    if (text[pos] === '>' || (text[pos] === '/' && text[pos + 1] === '>')) {
      const selfClose = text[pos] === '/';
      return { rawAttrs, selfClose, nextPos: pos + (selfClose ? 2 : 1), nextLine: curLine };
    }
    if (rawAttrs.length > 0 && !sawWs) {
      throw new BpmnError(`Bad XML on line ${curLine}: missing whitespace between attributes.`);
    }
    const nameStart = pos;
    while (pos < len && !isWs(text[pos]) && text[pos] !== '=' && text[pos] !== '>' && text[pos] !== '/') pos++;
    const name = text.slice(nameStart, pos);
    if (!name) throw new BpmnError(`Bad XML on line ${curLine}: expected attribute name.`);
    if (rawNames.has(name)) throw new BpmnError(`Bad XML on line ${curLine}: duplicate attribute '${name}'.`);
    rawNames.add(name);
    while (pos < len && isWs(text[pos])) { if (text[pos] === '\n') curLine++; pos++; }
    if (text[pos] !== '=') throw new BpmnError(`Bad XML on line ${curLine}: expected '=' after attribute '${name}'.`);
    pos++;
    while (pos < len && isWs(text[pos])) { if (text[pos] === '\n') curLine++; pos++; }
    const quote = text[pos];
    if (quote !== '"' && quote !== "'") {
      throw new BpmnError(`Bad XML on line ${curLine}: expected quoted attribute value.`);
    }
    pos++;
    const valLine = curLine;
    const valStart = pos;
    while (pos < len && text[pos] !== quote) {
      if (text[pos] === '<') throw new BpmnError(`Bad XML on line ${curLine}: '<' not allowed in attribute value.`);
      if (text[pos] === '\n') curLine++;
      pos++;
    }
    if (pos >= len) throw new BpmnError(`Bad XML on line ${valLine}: unclosed attribute value.`);
    const rawVal = text.slice(valStart, pos);
    pos++;
    rawAttrs.push({ name, value: bpmnDecodeEntities(rawVal, valLine), line: valLine });
  }
  throw new BpmnError(`Bad XML on line ${curLine}: unclosed start tag.`);
}

function bpmnBuildElement(qname, rawAttrs, parentScope, line) {
  const scope = new Map(parentScope);
  for (const { name, value, line: attrLine } of rawAttrs) {
    if (name === 'xmlns') {
      scope.set('', value);
    } else if (name.startsWith('xmlns:')) {
      const pfx = name.slice(6);
      if (!pfx || pfx === 'xmlns' || !BPMN_XML_NAME_RE.test(pfx) || pfx.includes(':')) {
        throw new BpmnError(`Bad XML on line ${attrLine}: invalid namespace prefix '${pfx}'.`);
      }
      if (!value) throw new BpmnError(`Bad XML on line ${attrLine}: empty namespace URI for '${pfx}'.`);
      scope.set(pfx, value);
    }
  }
  const { prefix, local } = bpmnSplitQName(qname, line);
  const ns = scope.get(prefix);
  if (prefix && ns === undefined) throw new BpmnError(`Bad XML on line ${line}: unbound prefix '${prefix}'.`);
  const tag = ns ? `{${ns}}${local}` : local;
  const attrs = new Map();
  const expanded = new Set();
  for (const { name, value, line: attrLine } of rawAttrs) {
    if (name === 'xmlns' || name.startsWith('xmlns:')) continue;
    const ap = bpmnSplitQName(name, attrLine);
    const ans = ap.prefix ? scope.get(ap.prefix) : '';
    if (ap.prefix && ans === undefined) {
      throw new BpmnError(`Bad XML on line ${attrLine}: unbound prefix '${ap.prefix}'.`);
    }
    const key = ans ? `{${ans}}${ap.local}` : ap.local;
    if (expanded.has(key)) throw new BpmnError(`Bad XML on line ${attrLine}: duplicate attribute '${ap.local}'.`);
    expanded.add(key);
    attrs.set(key, value);
  }
  return { tag, ns: ns || '', local, qname, attrs, text: '', hasChild: false, children: [], line, scope };
}

function bpmnCountLines(str) {
  let n = 0;
  for (let i = str.indexOf('\n'); i !== -1; i = str.indexOf('\n', i + 1)) n++;
  return n;
}

function bpmnParseXml(text) {
  const len = text.length;
  let pos = 0;
  let line = 1;
  if (text.startsWith('<?xml') && (len === 5 || /[\s?]/.test(text[5]))) pos = bpmnParseXmlDecl(text, 0);
  const rootScope = new Map([
    ['', ''],
    ['xml', 'http://www.w3.org/XML/1998/namespace'],
    ['xmlns', 'http://www.w3.org/2000/xmlns/'],
  ]);
  const stack = [];
  let root = null;
  while (pos < len) {
    const lt = text.indexOf('<', pos);
    const chunk = lt === -1 ? text.slice(pos) : text.slice(pos, lt);
    if (chunk) {
      if (chunk.includes(']]>')) throw new BpmnError(`Bad XML on line ${line}: ']]>' not allowed in text.`);
      if (stack.length > 0) {
        const cur = stack[stack.length - 1];
        const decoded = bpmnDecodeEntities(chunk, line);
        if (!cur.hasChild) cur.text += decoded;
      } else if (chunk.trim() !== '') {
        throw new BpmnError(`Bad XML on line ${line}: ${root ? 'junk after document element' : 'syntax error'}.`);
      }
      line += bpmnCountLines(chunk);
    }
    if (lt === -1) break;
    pos = lt;
    if (text.startsWith('<!--', pos)) {
      const end = text.indexOf('-->', pos + 4);
      if (end === -1) throw new BpmnError(`Bad XML on line ${line}: unclosed comment.`);
      const inner = text.slice(pos + 4, end);
      if (inner.includes('--')) throw new BpmnError(`Bad XML on line ${line}: '--' inside comment.`);
      line += bpmnCountLines(inner);
      pos = end + 3;
    } else if (text.startsWith('<![CDATA[', pos)) {
      if (stack.length === 0) throw new BpmnError(`Bad XML on line ${line}: CDATA outside element.`);
      const end = text.indexOf(']]>', pos + 9);
      if (end === -1) throw new BpmnError(`Bad XML on line ${line}: unclosed CDATA section.`);
      const inner = text.slice(pos + 9, end);
      const cur = stack[stack.length - 1];
      if (!cur.hasChild) cur.text += inner;
      line += bpmnCountLines(inner);
      pos = end + 3;
    } else if (text.startsWith('<?', pos)) {
      const end = text.indexOf('?>', pos + 2);
      if (end === -1) throw new BpmnError(`Bad XML on line ${line}: unclosed processing instruction.`);
      const inner = text.slice(pos + 2, end);
      const target = inner.split(/\s/, 1)[0];
      if (!target || target.toLowerCase() === 'xml' || !BPMN_XML_NAME_RE.test(target)) {
        throw new BpmnError(`Bad XML on line ${line}: invalid processing instruction.`);
      }
      line += bpmnCountLines(inner);
      pos = end + 2;
    } else if (text.startsWith('<!', pos)) {
      if (/^<!(?:DOCTYPE|ENTITY)\b/i.test(text.slice(pos, pos + 16))) {
        throw new BpmnError('DOCTYPE and ENTITY declarations are not allowed in a .bpmn file.');
      }
      throw new BpmnError(`Bad XML on line ${line}: markup declaration not allowed.`);
    } else if (text[pos + 1] === '/') {
      const gt = text.indexOf('>', pos + 2);
      if (gt === -1) throw new BpmnError(`Bad XML on line ${line}: unclosed end tag.`);
      const qname = text.slice(pos + 2, gt).trim();
      if (stack.length === 0 || stack[stack.length - 1].qname !== qname) {
        throw new BpmnError(`Bad XML on line ${line}: mismatched tag.`);
      }
      stack.pop();
      pos = gt + 1;
    } else {
      if (stack.length === 0 && root !== null) {
        throw new BpmnError(`Bad XML on line ${line}: junk after document element.`);
      }
      let endName = pos + 1;
      while (endName < len && !' \t\n>/'.includes(text[endName])) endName++;
      const qname = text.slice(pos + 1, endName);
      if (!qname) throw new BpmnError(`Bad XML on line ${line}: empty tag name.`);
      const parentScope = stack.length > 0 ? stack[stack.length - 1].scope : rootScope;
      const { rawAttrs, selfClose, nextPos, nextLine } = bpmnReadAttributes(text, endName, line);
      const elem = bpmnBuildElement(qname, rawAttrs, parentScope, line);
      if (stack.length > 0) {
        const parent = stack[stack.length - 1];
        parent.hasChild = true;
        parent.children.push(elem);
      } else {
        root = elem;
      }
      if (!selfClose) stack.push(elem);
      pos = nextPos;
      line = nextLine;
    }
  }
  if (stack.length > 0) {
    throw new BpmnError(`Bad XML on line ${line}: unclosed tag '${stack[stack.length - 1].qname}'.`);
  }
  if (!root) throw new BpmnError('Bad XML on line 1: no element found.');
  return root;
}

function bpmnLabel(value) {
  return String(value || '').trim().split(/\s+/).filter(Boolean).join(' ');
}
