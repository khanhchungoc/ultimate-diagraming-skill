// Read a BPMN 2.0 XML file (no diagram positions needed) into our "bpmn" JSON model, and check it.
// Plain script (browser + Node via new Function): globals only, no DOM, no imports, zero dependencies.
// Exposes: BPMN_MODEL_NS, BPMN_MAX_BYTES, BpmnError, readBpmn(source, opts) -> { data, infos, warnings }.

const BPMN_MODEL_NS = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const BPMN_DI_NS = 'http://www.omg.org/spec/BPMN/20100524/DI';
const BPMN_MAX_BYTES = 5 * 1024 * 1024;

const BPMN_TASKS = new Map([
  ['task', 'task'], ['userTask', 'userTask'], ['serviceTask', 'serviceTask'], ['manualTask', 'manualTask'],
  ['sendTask', 'sendTask'], ['receiveTask', 'receiveTask'], ['scriptTask', 'scriptTask'], ['businessRuleTask', 'businessRuleTask'],
]);
const BPMN_SUBPROCESSES = new Set(['subProcess', 'transaction', 'adHocSubProcess']);
const BPMN_EVENTS = new Map([['startEvent', 'start'], ['endEvent', 'end'], ['intermediateCatchEvent', 'catch'], ['intermediateThrowEvent', 'throw']]);
const BPMN_GATEWAYS = new Map([
  ['exclusiveGateway', 'exclusive'], ['parallelGateway', 'parallel'], ['inclusiveGateway', 'inclusive'],
  ['eventBasedGateway', 'eventBased'], ['complexGateway', 'exclusive'],
]);
const BPMN_FLOW_NODES = new Set([
  ...BPMN_TASKS.keys(), ...BPMN_SUBPROCESSES,
  ...BPMN_EVENTS.keys(), ...BPMN_GATEWAYS.keys(), 'callActivity', 'boundaryEvent',
]);
const BPMN_EVENT_KINDS = new Map([
  ['timerEventDefinition', 'timer'], ['messageEventDefinition', 'message'], ['errorEventDefinition', 'error'],
  ['terminateEventDefinition', 'terminate'], ['signalEventDefinition', 'signal'], ['escalationEventDefinition', 'escalation'],
  ['conditionalEventDefinition', 'conditional'], ['linkEventDefinition', 'link'],
  ['compensateEventDefinition', 'compensation'], ['cancelEventDefinition', 'cancel'],
]);
const BPMN_NOT_DRAWN = new Set([
  'laneSet', 'sequenceFlow', 'textAnnotation', 'association', 'documentation', 'extensionElements',
  'ioSpecification', 'ioBinding', 'property', 'auditing', 'monitoring', 'correlationSubscription',
  'resourceRole', 'performer', 'humanPerformer', 'potentialOwner', 'supports',
]);
const BPMN_NEEDS_ID = new Set([...BPMN_FLOW_NODES, 'process', 'participant', 'lane', 'sequenceFlow', 'messageFlow', 'textAnnotation']);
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

function bpmnTag(elem) {
  return elem.ns === BPMN_MODEL_NS ? elem.local : '';
}

function bpmnKids(elem, ...tags) {
  if (!tags.length) return elem.children.filter((c) => bpmnTag(c));
  const wanted = new Set(tags);
  return elem.children.filter((c) => wanted.has(bpmnTag(c)));
}

function bpmnLabel(value) {
  return String(value || '').trim().split(/\s+/).filter(Boolean).join(' ');
}

function bpmnIterOrder(root) {
  const order = [];
  const stack = [root];
  while (stack.length > 0) {
    const elem = stack.pop();
    elem.order = order.length;
    order.push(elem);
    for (let i = elem.children.length - 1; i >= 0; i--) stack.push(elem.children[i]);
  }
  return order;
}

function bpmnHideSubtree(content, standIn, redirect) {
  const stack = [content];
  while (stack.length > 0) {
    const inner = stack.pop();
    const iid = inner.attrs.get('id');
    if (bpmnTag(inner) && iid) redirect.set(iid, standIn);
    for (let i = inner.children.length - 1; i >= 0; i--) stack.push(inner.children[i]);
  }
}

function bpmnLeafLanes(main) {
  let nested = false;
  const out = [];
  const stack = [];
  const topLanes = [];
  for (const s of bpmnKids(main, 'laneSet')) {
    for (const lane of bpmnKids(s, 'lane')) topLanes.push(lane);
  }
  for (let i = topLanes.length - 1; i >= 0; i--) stack.push([topLanes[i], '']);
  while (stack.length > 0) {
    const [lane, prefix] = stack.pop();
    const title = prefix + (bpmnLabel(lane.attrs.get('name')) || lane.attrs.get('id') || '');
    const children = [];
    for (const s of bpmnKids(lane, 'childLaneSet')) {
      for (const c of bpmnKids(s, 'lane')) children.push(c);
    }
    if (children.length > 0) {
      nested = true;
      for (let i = children.length - 1; i >= 0; i--) stack.push([children[i], title + ' / ']);
    } else {
      out.push([lane, title]);
    }
  }
  return { leaves: out, nested };
}

function bpmnAttached(boundary, nodeMap, eventKind, errors) {
  const events = [];
  const hostTypes = new Set([...BPMN_TASKS.values(), 'subprocess', 'callActivity']);
  for (const elem of boundary) {
    const eid = elem.attrs.get('id');
    const host = elem.attrs.get('attachedToRef');
    if (!nodeMap.has(host)) {
      errors.push(`Attached event '${eid}' is attached to unknown step '${host}'.`);
      continue;
    }
    if (!hostTypes.has(nodeMap.get(host).type)) {
      errors.push(`Attached event '${eid}' is attached to '${host}', which is not a task or subprocess.`);
    }
    const event = { id: eid, host };
    eventKind(elem, 'event', event);
    const cancel = (elem.attrs.get('cancelActivity') || 'true').trim();
    event.interrupting = cancel !== 'false' && cancel !== '0';
    event.label = bpmnLabel(elem.attrs.get('name'));
    events.push(event);
  }
  return events;
}

function bpmnArrows(main, collaboration, defaults, steps, visible, resolve, leftOut, errors, warnings) {
  const flow = (elem, kind, allowed) => {
    const ends = [];
    for (const attr of ['sourceRef', 'targetRef']) {
      const raw = elem.attrs.get(attr);
      const end = resolve(raw);
      if (!allowed.has(end)) {
        errors.push(`${kind} '${elem.attrs.get('id')}' has unknown ${attr} '${raw}'.`);
      }
      ends.push(end);
    }
    if (!ends.every((e) => allowed.has(e))) return null;
    return { id: elem.attrs.get('id'), from: ends[0], to: ends[1], label: bpmnLabel(elem.attrs.get('name')) };
  };

  const edges = [];
  const usedDefaults = new Set();
  for (const elem of bpmnKids(main, 'sequenceFlow')) {
    const edge = flow(elem, 'Sequence flow', steps);
    if (!edge) continue;
    const moved = edge.from !== elem.attrs.get('sourceRef') || edge.to !== elem.attrs.get('targetRef');
    if (moved && edge.from === edge.to) continue;
    if (defaults.get(edge.from) === edge.id) {
      edge.default = true;
      usedDefaults.add(edge.from);
    }
    edges.push(edge);
  }
  for (const [nid, fid] of defaults) {
    if (!usedDefaults.has(nid)) {
      warnings.push(`Default flow '${fid}' of '${nid}' is not one of its outgoing flows.`);
    }
  }

  const messages = [];
  const collabIgnore = new Set(['participant', 'textAnnotation', 'association', 'documentation', 'extensionElements']);
  if (collaboration !== null) {
    for (const elem of bpmnKids(collaboration)) {
      const t = bpmnTag(elem);
      if (t === 'messageFlow') {
        const message = flow(elem, 'Message flow', visible);
        if (message) messages.push(message);
      } else if (!collabIgnore.has(t)) {
        leftOut(elem);
      }
    }
  }
  return { edges, messages };
}

function bpmnNotes(holders, resolve) {
  const linked = new Map();
  const addLink = (k, v) => {
    let list = linked.get(k);
    if (!list) { list = []; linked.set(k, list); }
    list.push(v);
  };
  const annots = [];
  for (const h of holders) {
    for (const a of bpmnKids(h, 'association')) {
      addLink(a.attrs.get('sourceRef'), a.attrs.get('targetRef'));
      addLink(a.attrs.get('targetRef'), a.attrs.get('sourceRef'));
    }
    for (const n of bpmnKids(h, 'textAnnotation')) annots.push(n);
  }
  annots.sort((a, b) => a.order - b.order);
  const notes = [];
  for (const elem of annots) {
    const nid = elem.attrs.get('id');
    const seenTargets = new Set();
    const targets = [];
    for (const raw of linked.get(nid) || []) {
      const t = resolve(raw);
      if (t && !seenTargets.has(t)) {
        seenTargets.add(t);
        targets.push(t);
      }
    }
    const body = bpmnKids(elem, 'text').map((c) => c.text || '').join(' ');
    notes.push({ id: nid, text: bpmnLabel(body), targets });
  }
  return notes;
}

function bpmnLanes(main, pool, nodes, edges, hostOf, infos, warnings) {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const { leaves, nested } = bpmnLeafLanes(main);
  if (nested) infos.push('Nested lanes are shown as their innermost lanes, named "Parent / Child".');
  let lanes = leaves.map(([lane, title]) => ({ id: lane.attrs.get('id'), name: title }));
  if (!lanes.length) {
    const source = pool !== null && pool.attrs.get('name') ? pool : main;
    lanes = [{ id: main.attrs.get('id'), name: bpmnLabel(source.attrs.get('name')) || 'Process' }];
    for (const node of nodes) node.laneId = main.attrs.get('id');
  }
  for (const [lane] of leaves) {
    const lid = lane.attrs.get('id');
    for (const ref of bpmnKids(lane, 'flowNodeRef')) {
      const node = nodeMap.get((ref.text || '').trim());
      if (!node) continue;
      if (!node.laneId) node.laneId = lid;
      else if (node.laneId !== lid) warnings.push(`Step '${node.id}' is listed in two lanes: the first one is kept.`);
    }
  }
  const loose = nodes.filter((n) => !n.laneId);
  if (loose.length) {
    const near = new Map();
    const addNear = (a, b) => {
      let list = near.get(a);
      if (!list) { list = []; near.set(a, list); }
      list.push(b);
    };
    for (const e of edges) {
      const a = hostOf.get(e.from) ?? e.from;
      const b = hostOf.get(e.to) ?? e.to;
      addNear(a, b);
      addNear(b, a);
    }
    const queue = nodes.filter((n) => n.laneId).map((n) => n.id);
    for (let i = 0; i < queue.length; i++) {
      const nid = queue[i];
      for (const other of near.get(nid) || []) {
        const otherNode = nodeMap.get(other);
        if (!otherNode.laneId) {
          otherNode.laneId = nodeMap.get(nid).laneId;
          queue.push(other);
        }
      }
    }
    for (const node of loose) {
      node.laneId = node.laneId || lanes[0].id;
      warnings.push(`Step '${node.id}' is in no lane: it is placed in lane '${node.laneId}'.`);
    }
  }
  return lanes;
}

function bpmnValidateIds(order) {
  const errors = [];
  const seen = new Set();
  for (const elem of order) {
    const tag = bpmnTag(elem);
    const eid = elem.attrs.get('id');
    if (!tag) continue;
    if (!(eid || '').trim()) {
      if (BPMN_NEEDS_ID.has(tag)) errors.push(`<${tag}> on line ${elem.line} has no id.`);
    } else if (seen.has(eid)) {
      errors.push(`Duplicate id '${eid}' on line ${elem.line}.`);
    } else {
      seen.add(eid);
    }
  }
  if (errors.length) throw new BpmnError(errors.join('\n'));
}

function bpmnCollectParticipants(processes, counts, parts, main, pool, redirect, unsupport) {
  const participants = [];
  const byId = new Map(processes.map((p) => [p.attrs.get('id'), p]));
  for (const part of parts) {
    if (part === pool) continue;
    const pid = part.attrs.get('id');
    participants.push({ id: pid, name: bpmnLabel(part.attrs.get('name')) });
    const proc = byId.get(part.attrs.get('processRef'));
    if (proc) {
      bpmnHideSubtree(proc, pid, redirect);
      if (bpmnKids(proc, ...BPMN_FLOW_NODES).length > 0) {
        unsupport(part, 'participant', 'participant', 'only one pool is open, so its steps are left out');
      }
    }
  }
  for (let i = 0; i < processes.length; i++) {
    const proc = processes[i];
    const pid = proc.attrs.get('id');
    if (proc === main || redirect.has(pid)) continue;
    if (counts[i] > 0) {
      participants.push({ id: pid, name: bpmnLabel(proc.attrs.get('name')) });
      bpmnHideSubtree(proc, pid, redirect);
      unsupport(proc, 'process', 'participant', 'only one process is drawn, so its steps are left out');
    }
  }
  return participants;
}

function bpmnReadMainSteps(main, redirect, unsupport, leftOut, eventKind) {
  const nodes = [];
  const boundary = [];
  const defaults = new Map();
  const referencedData = new Set(bpmnKids(main, 'dataObjectReference').map((c) => c.attrs.get('dataObjectRef')));

  for (const elem of bpmnKids(main)) {
    const tag = bpmnTag(elem);
    const eid = elem.attrs.get('id');
    if (tag === 'boundaryEvent') {
      boundary.push(elem);
      continue;
    }
    if (!BPMN_FLOW_NODES.has(tag)) {
      if (!BPMN_NOT_DRAWN.has(tag) && !(tag === 'dataObject' && referencedData.has(eid))) leftOut(elem);
      continue;
    }
    const node = { id: eid, laneId: '', type: '', label: bpmnLabel(elem.attrs.get('name')) };
    if (BPMN_EVENTS.has(tag)) {
      node.type = BPMN_EVENTS.get(tag);
      eventKind(elem, node.type, node);
    } else if (BPMN_GATEWAYS.has(tag)) {
      node.type = BPMN_GATEWAYS.get(tag);
      if (tag === 'complexGateway') unsupport(elem, tag, 'exclusive', 'it is drawn as an exclusive gateway');
    } else if (BPMN_SUBPROCESSES.has(tag)) {
      node.type = 'subprocess';
      bpmnHideSubtree(elem, eid, redirect);
      redirect.delete(eid);
      if (bpmnKids(elem, 'sequenceFlow', ...BPMN_FLOW_NODES).length > 0) {
        unsupport(elem, tag, 'subprocess', 'it is drawn collapsed and its content is left out');
      } else if (tag !== 'subProcess') {
        unsupport(elem, tag, 'subprocess', 'it is drawn as a plain subprocess');
      }
    } else {
      node.type = BPMN_TASKS.get(tag) || (tag === 'callActivity' ? 'callActivity' : 'subprocess');
    }
    const defFlow = elem.attrs.get('default');
    if (defFlow) defaults.set(eid, defFlow);
    nodes.push(node);
  }
  return { nodes, boundary, defaults };
}

function readBpmn(source, opts) {
  const maxBytes = opts && typeof opts.maxBytes === 'number' ? opts.maxBytes : BPMN_MAX_BYTES;
  const text = bpmnDecodeSource(source, maxBytes);
  const root = bpmnParseXml(text);
  if (root.tag !== `{${BPMN_MODEL_NS}}definitions`) {
    throw new BpmnError(`Not a BPMN 2.0 file: the root must be <definitions> in ${BPMN_MODEL_NS}, found <${root.tag}>.`);
  }

  const order = bpmnIterOrder(root);
  bpmnValidateIds(order);

  const errors = [];
  const infos = [];
  const warnings = [];
  const unsupported = [];
  const unsupport = (elem, element, drawnAs, why) => {
    const eid = elem.attrs.get('id') || '';
    const label = bpmnLabel(elem.attrs.get('name'));
    unsupported.push([elem.order, { id: eid, element, label, drawnAs }]);
    warnings.push(`${element} '${label || eid}' is not supported: ${why}.`);
  };
  const leftOut = (elem) => unsupport(elem, bpmnTag(elem), '', 'it is left out');
  const rootEventDefs = new Map(
    bpmnKids(root).filter((c) => bpmnTag(c).endsWith('EventDefinition') && c.attrs.get('id')).map((c) => [c.attrs.get('id'), bpmnTag(c)]),
  );
  const eventKind = (elem, drawnAs, target) => {
    const found = elem.children.map((c) => {
      const t = bpmnTag(c);
      if (t === 'eventDefinitionRef') return rootEventDefs.get((c.text || '').trim()) || t;
      return t && t.endsWith('EventDefinition') ? t : '';
    }).filter(Boolean);
    if (found.length > 1) {
      const pm = (elem.attrs.get('parallelMultiple') || '').trim().toLowerCase();
      target.event = pm === 'true' || pm === '1' ? 'parallelMultiple' : 'multiple';
      const triggers = found.map((t) => BPMN_EVENT_KINDS.get(t)).filter(Boolean);
      if (triggers.length >= 2) target.triggers = triggers;
    } else if (found.length === 1) {
      if (BPMN_EVENT_KINDS.has(found[0])) target.event = BPMN_EVENT_KINDS.get(found[0]);
      else unsupport(elem, found[0], drawnAs, 'the event is drawn plain');
    }
  };

  const processes = bpmnKids(root, 'process');
  const collaboration = bpmnKids(root, 'collaboration')[0] || null;
  const parts = collaboration ? bpmnKids(collaboration, 'participant') : [];
  const counts = processes.map((p) => bpmnKids(p, ...BPMN_FLOW_NODES).length);
  if (!counts.some((c) => c > 0)) {
    throw new BpmnError('The file has no flow nodes (events, tasks or gateways) in any process.');
  }
  const main = processes[counts.indexOf(Math.max(...counts))];
  const pool = parts.find((p) => p.attrs.get('processRef') === main.attrs.get('id')) || null;

  const redirect = new Map();
  const participants = bpmnCollectParticipants(processes, counts, parts, main, pool, redirect, unsupport);
  const { nodes, boundary, defaults } = bpmnReadMainSteps(main, redirect, unsupport, leftOut, eventKind);

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const events = bpmnAttached(boundary, nodeMap, eventKind, errors);
  const hostOf = new Map(events.map((e) => [e.id, e.host]));
  const poolId = pool !== null ? pool.attrs.get('id') : null;
  const visible = new Set([
    ...nodeMap.keys(), ...hostOf.keys(), ...participants.map((p) => p.id), ...(poolId ? [poolId] : []),
  ]);
  const resolve = (ref) => {
    const key = ref || '';
    const mapped = redirect.has(key) ? redirect.get(key) : ref;
    return visible.has(mapped) ? mapped : null;
  };
  const steps = new Set([...nodeMap.keys(), ...hostOf.keys()]);
  const { edges, messages } = bpmnArrows(main, collaboration, defaults, steps, visible, resolve, leftOut, errors, warnings);
  const notes = bpmnNotes(collaboration !== null ? [main, collaboration] : [main], resolve);
  const lanes = bpmnLanes(main, pool, nodes, edges, hostOf, infos, warnings);

  if (errors.length) throw new BpmnError(errors.join('\n'));
  if (order.some((e) => e.ns === BPMN_DI_NS)) {
    infos.push('Diagram positions in the file are ignored: the layout is computed.');
  }
  const docs = order.filter((e) => bpmnTag(e) === 'documentation').length;
  if (docs) infos.push(`${docs} documentation text(s) ignored.`);

  const title = [collaboration, pool, main]
    .filter(Boolean)
    .map((e) => bpmnLabel(e.attrs.get('name')))
    .find(Boolean) || 'Business Process';
  const data = { diagramType: 'bpmn', schemaVersion: 1, title, direction: 'LR' };
  if (pool !== null) data.pool = { id: poolId, name: bpmnLabel(pool.attrs.get('name')) };
  data.participants = participants;
  data.lanes = lanes;
  data.nodes = nodes;
  data.events = events;
  data.edges = edges;
  data.messages = messages;
  data.notes = notes;
  data.unsupported = unsupported.sort((a, b) => a[0] - b[0]).map(([, u]) => u);
  return { data, infos, warnings };
}
