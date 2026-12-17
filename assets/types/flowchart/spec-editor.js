/* Tier 2 Markdown & Decision Matrix Editor for Flowchart Spec Mode.
   Zero external dependencies, offline-safe, plain browser script + CommonJS export. */
const FlowchartSpecEditor = (function () {
  'use strict';

  var ALLOWED_ELEMENTS = [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'p', 'br', 'hr',
    'strong', 'b', 'em', 'i', 'del', 's', 'strike', 'u',
    'code', 'pre',
    'a',
    'ul', 'ol', 'li', 'input',
    'blockquote', 'div', 'span',
    'table', 'thead', 'tbody', 'tr', 'th', 'td'
  ];
  var ALLOWED_ELEMENT_SET = new Set(ALLOWED_ELEMENTS);

  var ALLOWED_ATTRIBUTES = [
    'class', 'href', 'target', 'rel',
    'type', 'checked', 'disabled',
    'start', 'align', 'colspan', 'rowspan',
    'aria-label', 'data-callout', 'data-task-idx', 'data-align', 'data-bullet'
  ];
  var ALLOWED_ATTR_SET = new Set(ALLOWED_ATTRIBUTES);

  var FORBIDDEN_CONTAINER_RE =
    /<(script|style|iframe|object|embed|applet|svg|math|textarea|title|noembed|xmp|noscript|template|form|meta|link|base)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

  var CALLOUT_KINDS = ['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'];
  var CALLOUT_SET = new Set(CALLOUT_KINDS);

  var SANITIZER_CONFIG = {
    elements: ALLOWED_ELEMENTS.slice(),
    attributes: ALLOWED_ATTRIBUTES.slice()
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function decodeHtmlEntities(str) {
    return String(str || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, function (m, body) {
      var lower = body.toLowerCase();
      if (lower === 'amp') return '&';
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'quot') return '"';
      if (lower === 'apos') return "'";
      if (lower === 'colon') return ':';
      if (lower === 'tab') return '\t';
      if (lower === 'newline') return '\n';
      if (lower.indexOf('#x') === 0) {
        var hexCp = parseInt(lower.slice(2), 16);
        return Number.isFinite(hexCp) && hexCp > 0 && hexCp <= 0x10ffff ? String.fromCodePoint(hexCp) : '';
      }
      if (lower.charAt(0) === '#') {
        var decCp = parseInt(lower.slice(1), 10);
        return Number.isFinite(decCp) && decCp > 0 && decCp <= 0x10ffff ? String.fromCodePoint(decCp) : '';
      }
      return m;
    });
  }

  function stripControls(str) {
    return String(str == null ? '' : str).replace(/[\u0000-\u001F\u007F]+/g, '');
  }

  /**
   * Allows ONLY http:, https:, mailto:, # fragment, and www. web URLs.
   * Rejects javascript:, vbscript:, data:, file:, protocol-relative //, etc. with ''.
   */
  function sanitizeLinkHref(url) {
    var trimmed = stripControls(url).trim();
    if (!trimmed) return '';
    if (trimmed.charAt(0) === '#') return trimmed;
    var compact = trimmed.replace(/[\s\u0000-\u0020\u007F]+/g, '');
    if (/^[/\\]{2}/.test(compact)) return '';
    if (/^www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/:?#][^\s]*)?$/i.test(trimmed)) {
      return 'https://' + trimmed;
    }
    var colonIdx = compact.indexOf(':');
    if (colonIdx === -1) return '';
    var scheme = compact.slice(0, colonIdx).toLowerCase();
    if (scheme === 'http' || scheme === 'https') {
      if (!/^https?:\/\//i.test(trimmed)) return '';
      return trimmed;
    }
    if (scheme === 'mailto') {
      return /^mailto:/i.test(trimmed) ? trimmed : '';
    }
    return '';
  }

  function isExternalHttpUrl(url) {
    return /^https?:\/\//i.test(url);
  }

  function sanitizeAttributes(tag, attrSlice) {
    var attrs = {};
    var i = 0;
    var n = attrSlice.length;
    while (i < n) {
      while (i < n && /[\s/]/.test(attrSlice.charAt(i))) i++;
      if (i >= n) break;
      var nameStart = i;
      while (i < n && !/[\s=/>]/.test(attrSlice.charAt(i))) i++;
      var name = attrSlice.slice(nameStart, i).toLowerCase();
      while (i < n && /\s/.test(attrSlice.charAt(i))) i++;
      var hasValue = false;
      var rawVal = '';
      if (i < n && attrSlice.charAt(i) === '=') {
        hasValue = true;
        i++;
        while (i < n && /\s/.test(attrSlice.charAt(i))) i++;
        if (i < n && (attrSlice.charAt(i) === '"' || attrSlice.charAt(i) === "'")) {
          var q = attrSlice.charAt(i++);
          var valStart = i;
          while (i < n && attrSlice.charAt(i) !== q) i++;
          rawVal = attrSlice.slice(valStart, i);
          if (i < n && attrSlice.charAt(i) === q) i++;
        } else {
          var uStart = i;
          while (i < n && !/[\s>]/.test(attrSlice.charAt(i))) i++;
          rawVal = attrSlice.slice(uStart, i);
        }
      }
      if (!name || /^on/i.test(name) || !ALLOWED_ATTR_SET.has(name)) {
        continue;
      }
      var decoded = decodeHtmlEntities(rawVal);
      if (name === 'href') {
        if (tag !== 'a') continue;
        var safeHref = sanitizeLinkHref(decoded);
        if (safeHref) attrs.href = safeHref;
      } else if (name === 'type') {
        if (tag !== 'input' || decoded.toLowerCase() !== 'checkbox') return null;
        attrs.type = 'checkbox';
      } else if (name === 'checked' || name === 'disabled') {
        if (tag !== 'input') continue;
        attrs[name] = true;
      } else if (name === 'target' || name === 'rel') {
        if (tag !== 'a') continue;
        attrs[name] = decoded;
      } else if (name === 'start' || name === 'colspan' || name === 'rowspan') {
        var num = parseInt(decoded, 10);
        if (Number.isFinite(num) && num >= 0) attrs[name] = String(num);
      } else if (name === 'align' || name === 'data-align') {
        var al = decoded.toLowerCase();
        if (al === 'left' || al === 'center' || al === 'right') attrs[name] = al;
      } else if (name === 'data-callout') {
        var ck = decoded.toUpperCase();
        if (CALLOUT_SET.has(ck)) attrs[name] = ck;
      } else if (name === 'data-bullet') {
        if (decoded === '-' || decoded === '*' || decoded === '+') attrs[name] = decoded;
      } else if (name === 'data-task-idx') {
        if (/^\d+$/.test(decoded)) attrs[name] = decoded;
      } else if (name === 'class') {
        var safeClasses = decoded
          .split(/\s+/)
          .filter(function (c) { return /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(c); });
        if (safeClasses.length) attrs['class'] = safeClasses.join(' ');
      } else if (name === 'aria-label') {
        // Never allow data: inside aria-label
        if (!/\bdata:/i.test(decoded)) attrs['aria-label'] = decoded;
      } else if (!hasValue) {
        attrs[name] = true;
      }
    }

    if (tag === 'input' && attrs.type !== 'checkbox') {
      return null;
    }
    if (tag === 'a') {
      if (!attrs.href) {
        delete attrs.target;
        delete attrs.rel;
      } else if (isExternalHttpUrl(attrs.href)) {
        attrs.target = '_blank';
        attrs.rel = 'noopener noreferrer';
      } else {
        delete attrs.target;
        delete attrs.rel;
      }
    }

    var out = [];
    Object.keys(attrs).forEach(function (k) {
      if (attrs[k] === true) out.push(k);
      else out.push(k + '="' + escapeHtml(attrs[k]) + '"');
    });
    return out.length ? ' ' + out.join(' ') : '';
  }

  /**
   * Pure-JS strict allowlist HTML sanitizer.
   * Strips script, iframe, object, style, on* handlers, and unsafe URL schemes.
   */
  function sanitizeHtml(rawHtml) {
    if (!rawHtml) return '';
    var clean = String(rawHtml).replace(/<!--[\s\S]*?-->/g, '');
    var prev = '';
    for (var pass = 0; pass < 6 && clean !== prev; pass++) {
      prev = clean;
      clean = clean.replace(FORBIDDEN_CONTAINER_RE, '');
    }
    clean = clean.replace(
      /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g,
      function (_m, slash, rawTag, attrs) {
        var tag = rawTag.toLowerCase();
        if (!ALLOWED_ELEMENT_SET.has(tag)) return '';
        if (slash) return '</' + tag + '>';
        var selfClose = /\/\s*$/.test(attrs);
        var attrBody = selfClose ? attrs.replace(/\/\s*$/, '') : attrs;
        var safeAttrs = sanitizeAttributes(tag, attrBody);
        if (safeAttrs === null) return '';
        return '<' + tag + safeAttrs + '>';
      }
    );
    // Strip any dangling unclosed tag at the end
    clean = clean.replace(/<[a-zA-Z][^>]*$/g, '');
    return clean;
  }

  function setSafeHtml(el, rawHtml) {
    var clean = sanitizeHtml(rawHtml);
    if (typeof Element !== 'undefined' && 'setHTML' in Element.prototype && typeof el.setHTML === 'function') {
      try {
        el.setHTML(clean, { sanitizer: SANITIZER_CONFIG });
        return;
      } catch (_err) {
        // Fallback if browser implements an older Sanitizer API signature
      }
    }
    el.innerHTML = clean;
  }

  function splitUrlTrailing(rawUrl) {
    var url = String(rawUrl || '');
    var trail = '';
    while (url.length > 0) {
      var last = url.charAt(url.length - 1);
      if (/[.,;:!?'"]/.test(last) || last === ']') {
        trail = last + trail;
        url = url.slice(0, -1);
      } else if (last === ')') {
        var opens = (url.match(/\(/g) || []).length;
        var closes = (url.match(/\)/g) || []).length;
        if (closes > opens) {
          trail = last + trail;
          url = url.slice(0, -1);
        } else {
          break;
        }
      } else {
        break;
      }
    }
    return { url: url, trail: trail };
  }

  function renderInline(text, options) {
    var opts = options || {};
    var str = String(text == null ? '' : text);
    var tokens = [];
    function hold(html) {
      var id = tokens.push(html) - 1;
      return '\u0001T' + id + '\u0001';
    }

    // 1. Extract code spans first so *, _, ~, [, <br> inside backticks stay literal
    var out = '';
    var i = 0;
    while (i < str.length) {
      if (str.charAt(i) === '`') {
        var run = 1;
        while (i + run < str.length && str.charAt(i + run) === '`') run++;
        var fence = str.slice(i, i + run);
        var close = str.indexOf(fence, i + run);
        while (close !== -1 && (str.charAt(close + run) === '`' || str.charAt(close - 1) === '`')) {
          close = str.indexOf(fence, close + 1);
        }
        if (close !== -1) {
          var codeInner = str.slice(i + run, close);
          if (codeInner.length >= 2 && codeInner.charAt(0) === ' ' && codeInner.charAt(codeInner.length - 1) === ' ' && codeInner.trim()) {
            codeInner = codeInner.slice(1, -1);
          }
          out += hold('<code>' + escapeHtml(codeInner) + '</code>');
          i = close + run;
          continue;
        }
        out += escapeHtml(fence);
        i += run;
        continue;
      }
      out += str.charAt(i);
      i++;
    }

    // 2. Preserve <br> tags before escaping HTML
    out = out.replace(/<br\s*\/?>/gi, function () { return hold('<br>'); });

    // 3. Extract Markdown links [label](url), <url> autolinks, and bare weblinks before escaping/italic so URLs with _ or * are never mangled
    out = out.replace(/\[([^\]]+)\]\(((?:[^()\r\n]|\([^()\r\n]*\))+)\)/g, function (_m, label, rawHref) {
      var safeHref = sanitizeLinkHref(rawHref);
      var innerHtml = formatInlineEmphasis(escapeHtml(label));
      if (!safeHref) {
        return hold(innerHtml);
      }
      var targetAttrs = isExternalHttpUrl(safeHref) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return hold('<a href="' + escapeHtml(safeHref) + '"' + targetAttrs + '>' + innerHtml + '</a>');
    });
    out = out.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, function (_m, rawHref) {
      var safeHref = sanitizeLinkHref(rawHref);
      if (!safeHref) return escapeHtml(_m);
      var targetAttrs = isExternalHttpUrl(safeHref) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return hold('<a href="' + escapeHtml(safeHref) + '"' + targetAttrs + '>' + escapeHtml(rawHref) + '</a>');
    });
    out = out.replace(/(^|[\s(>\[])((?:https?:\/\/|www\.)[^\s<>\r\n"']+)/gi, function (_m, lead, rawUrl) {
      var parts = splitUrlTrailing(rawUrl);
      var safeHref = sanitizeLinkHref(parts.url);
      if (!safeHref) return lead + rawUrl;
      var targetAttrs = isExternalHttpUrl(safeHref) ? ' target="_blank" rel="noopener noreferrer"' : '';
      return lead + hold('<a href="' + escapeHtml(safeHref) + '"' + targetAttrs + '>' + escapeHtml(parts.url) + '</a>') + parts.trail;
    });

    // 4. Escape remaining raw HTML and apply bold/italic/strikethrough
    out = escapeHtml(out);
    out = formatInlineEmphasis(out);

    // 5. Restore placeholders
    out = out.replace(/\u0001T(\d+)\u0001/g, function (_m, idx) {
      return tokens[Number(idx)] || '';
    });

    if (opts.allowLineBreaks) {
      out = out.replace(/\r?\n/g, '<br>');
    }
    return out;
  }

  function formatInlineEmphasis(escaped) {
    var out = escaped;
    out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/__([^_\n]+?)__/g, '<strong>$1</strong>');
    out = out.replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
    out = out.replace(/\*([^*\n]+?)\*/g, '<em>$1</em>');
    out = out.replace(/(^|[^a-zA-Z0-9])_([^_\n]+?)_(?![a-zA-Z0-9])/g, '$1<em>$2</em>');
    return out;
  }

  function splitTableCells(line) {
    var s = String(line || '').trim();
    if (s.charAt(0) === '|') s = s.slice(1);
    if (s.charAt(s.length - 1) === '|' && !/(^|[^\\])(\\\\)*\\\|$/.test(s)) {
      s = s.slice(0, -1);
    }
    var cells = [];
    var cur = '';
    var inCode = false;
    var fenceLen = 0;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (ch === '\\' && i + 1 < s.length) {
        cur += ch + s.charAt(i + 1);
        i++;
        continue;
      }
      if (ch === '`') {
        var run = 1;
        while (i + run < s.length && s.charAt(i + run) === '`') run++;
        if (!inCode) {
          inCode = true;
          fenceLen = run;
        } else if (run === fenceLen) {
          inCode = false;
          fenceLen = 0;
        }
        cur += s.slice(i, i + run);
        i += run - 1;
        continue;
      }
      if (ch === '|' && !inCode) {
        cells.push(cur.trim().replace(/\\\|/g, '|'));
        cur = '';
        continue;
      }
      cur += ch;
    }
    cells.push(cur.trim().replace(/\\\|/g, '|'));
    return cells;
  }

  function parseTableAlignments(sepLine, colCount) {
    var raw = splitTableCells(sepLine);
    if (raw.length === 0) return null;
    for (var i = 0; i < raw.length; i++) {
      if (!/^:?-{1,}:?$/.test(raw[i].trim())) return null;
    }
    var aligns = [];
    for (var j = 0; j < colCount; j++) {
      var cell = (raw[j] || '---').trim();
      var left = cell.charAt(0) === ':';
      var right = cell.charAt(cell.length - 1) === ':';
      if (left && right) aligns.push('center');
      else if (right) aligns.push('right');
      else if (left) aligns.push('left');
      else aligns.push(null);
    }
    return aligns;
  }

  function isTableStart(lines, idx) {
    if (idx + 1 >= lines.length) return false;
    var headerLine = lines[idx];
    var sepLine = lines[idx + 1];
    if (headerLine.indexOf('|') === -1 || sepLine.indexOf('|') === -1) return false;
    var headers = splitTableCells(headerLine);
    if (headers.length === 0) return false;
    var aligns = parseTableAlignments(sepLine, headers.length);
    return Boolean(aligns);
  }

  function parseTableBlock(lines, startIdx) {
    var headers = splitTableCells(lines[startIdx]);
    var alignments = parseTableAlignments(lines[startIdx + 1], headers.length) || [];
    var rows = [];
    var i = startIdx + 2;
    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim() || line.indexOf('|') === -1) break;
      if (/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+|```|---+\s*$)/.test(line)) break;
      var rawCells = splitTableCells(line);
      var row = [];
      for (var c = 0; c < headers.length; c++) {
        row.push(rawCells[c] != null ? rawCells[c] : '');
      }
      rows.push(row);
      i++;
    }
    return {
      block: { type: 'table', headers: headers, alignments: alignments, rows: rows },
      nextIdx: i
    };
  }

  function measureIndent(ws) {
    var n = 0;
    for (var i = 0; i < ws.length; i++) {
      n += ws.charAt(i) === '\t' ? 4 : 1;
    }
    return n;
  }

  var LIST_LINE_RE = /^([ \t]*)(?:([-*+])|(\d+)([.)]))[ \t]+(.*)$/;
  var TASK_PREFIX_RE = /^\[([ xX])\](?:[ \t]+(.*)|$)/;

  function parseListBlock(lines, startIdx) {
    var items = [];
    var i = startIdx;
    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim()) {
        if (i + 1 < lines.length && LIST_LINE_RE.test(lines[i + 1])) {
          i++;
          continue;
        }
        break;
      }
      var m = line.match(LIST_LINE_RE);
      if (!m) break;
      var indent = measureIndent(m[1]);
      var ordered = Boolean(m[3]);
      var bullet = m[2] || '-';
      var startNum = m[3] ? parseInt(m[3], 10) : 1;
      var text = m[5];
      var isTask = false;
      var checked = false;
      var tm = text.match(TASK_PREFIX_RE);
      if (!ordered && tm) {
        isTask = true;
        checked = tm[1].toLowerCase() === 'x';
        text = tm[2] || '';
      }
      items.push({
        indent: indent,
        ordered: ordered,
        bullet: bullet,
        startNum: startNum,
        isTask: isTask,
        checked: checked,
        text: text,
        children: []
      });
      i++;
    }

    var rootLists = [];
    var stack = [];
    items.forEach(function (item) {
      while (stack.length > 0 && item.indent < stack[stack.length - 1].indent) {
        stack.pop();
      }
      if (stack.length > 0) {
        var top = stack[stack.length - 1];
        if (item.indent > top.indent && top.items.length > 0) {
          var childList = {
            ordered: item.ordered,
            bullet: item.bullet,
            startNum: item.startNum,
            indent: item.indent,
            items: []
          };
          top.items[top.items.length - 1].children.push(childList);
          stack.push(childList);
        } else if (item.indent === top.indent && item.ordered !== top.ordered) {
          stack.pop();
          var parent = stack[stack.length - 1];
          if (parent && parent.items.length > 0) {
            var siblingList = {
              ordered: item.ordered,
              bullet: item.bullet,
              startNum: item.startNum,
              indent: item.indent,
              items: []
            };
            parent.items[parent.items.length - 1].children.push(siblingList);
            stack.push(siblingList);
          }
        }
      }
      if (stack.length === 0) {
        var rootList = {
          ordered: item.ordered,
          bullet: item.bullet,
          startNum: item.startNum,
          indent: item.indent,
          items: []
        };
        rootLists.push(rootList);
        stack.push(rootList);
      }
      stack[stack.length - 1].items.push(item);
    });

    return {
      block: { type: 'list', lists: rootLists },
      nextIdx: i
    };
  }

  function parseMarkdownBlocks(md) {
    var normalized = String(md == null ? '' : md).replace(/\r\n?/g, '\n');
    if (!normalized.trim()) return [];
    var lines = normalized.split('\n');
    var blocks = [];
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }

      // Fenced code block
      var fenceMatch = line.match(/^[ \t]*(`{3,}|~{3,})([^\n]*)$/);
      if (fenceMatch) {
        var marker = fenceMatch[1];
        var lang = fenceMatch[2].trim();
        var codeLines = [];
        i++;
        while (i < lines.length) {
          var closeRe = new RegExp('^[ \\t]*' + marker.charAt(0) + '{' + marker.length + ',}[ \\t]*$');
          if (closeRe.test(lines[i])) {
            i++;
            break;
          }
          codeLines.push(lines[i]);
          i++;
        }
        blocks.push({ type: 'code', lang: lang, text: codeLines.join('\n') });
        continue;
      }

      // ATX Heading (# mapped to h2, ## -> h2, ### -> h3, ####+ -> h4)
      var headMatch = line.match(/^[ \t]*(#{1,6})[ \t]+(.+?)[ \t]*#*$/);
      if (headMatch) {
        var rawDepth = headMatch[1].length;
        var depth = rawDepth <= 2 ? 2 : Math.min(4, rawDepth);
        blocks.push({ type: 'heading', depth: depth, text: headMatch[2].trim() });
        i++;
        continue;
      }

      // Horizontal rule
      if (/^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/.test(line) && !isTableStart(lines, i)) {
        blocks.push({ type: 'hr' });
        i++;
        continue;
      }

      // GFM Table
      if (isTableStart(lines, i)) {
        var tbl = parseTableBlock(lines, i);
        blocks.push(tbl.block);
        i = tbl.nextIdx;
        continue;
      }

      // Blockquote / Callout
      if (/^[ \t]*>/.test(line)) {
        var qLines = [];
        while (i < lines.length && /^[ \t]*>/.test(lines[i])) {
          qLines.push(lines[i].replace(/^[ \t]*>[ \t]?/, ''));
          i++;
        }
        var first = qLines[0] || '';
        var calloutMatch = first.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*(?:<br\s*\/?>)?[ \t]*(.*))?$/i);
        if (calloutMatch) {
          var kind = calloutMatch[1].toUpperCase();
          var restFirst = (calloutMatch[2] || '').trim();
          var bodyLines = restFirst ? [restFirst].concat(qLines.slice(1)) : qLines.slice(1);
          blocks.push({ type: 'callout', kind: kind, lines: bodyLines });
        } else {
          blocks.push({ type: 'blockquote', lines: qLines });
        }
        continue;
      }

      // List (bullet, ordered, task)
      if (LIST_LINE_RE.test(line)) {
        var lst = parseListBlock(lines, i);
        blocks.push(lst.block);
        i = lst.nextIdx;
        continue;
      }

      // Paragraph
      var pLines = [];
      while (i < lines.length) {
        var pl = lines[i];
        if (!pl.trim()) break;
        if (
          /^[ \t]*(?:`{3,}|~{3,})/.test(pl) ||
          /^[ \t]*#{1,6}[ \t]+/.test(pl) ||
          /^[ \t]*(?:---+|\*\*\*+|___+)[ \t]*$/.test(pl) ||
          /^[ \t]*>/.test(pl) ||
          LIST_LINE_RE.test(pl) ||
          isTableStart(lines, i)
        ) {
          break;
        }
        pLines.push(pl);
        i++;
      }
      blocks.push({ type: 'paragraph', lines: pLines });
    }

    return blocks;
  }

  function renderListHtml(listNode, taskCounter) {
    var tag = listNode.ordered ? 'ol' : 'ul';
    var startAttr = listNode.ordered && listNode.startNum > 1 ? ' start="' + listNode.startNum + '"' : '';
    var bulletAttr = !listNode.ordered && (listNode.bullet === '*' || listNode.bullet === '+')
      ? ' data-bullet="' + listNode.bullet + '"'
      : '';
    var itemsHtml = listNode.items.map(function (item) {
      var childrenHtml = item.children.map(function (ch) {
        return renderListHtml(ch, taskCounter);
      }).join('');
      if (item.isTask) {
        var idx = taskCounter.count++;
        var checkedAttr = item.checked ? ' checked' : '';
        var doneClass = item.checked ? ' is-done' : '';
        return (
          '<li class="spec-md-task' + doneClass + '">' +
          '<input type="checkbox" class="spec-md-check" data-task-idx="' + idx + '" aria-label="Toggle task"' + checkedAttr + '>' +
          '<span>' + renderInline(item.text) + '</span>' +
          childrenHtml +
          '</li>'
        );
      }
      var itemBulletAttr = !listNode.ordered && item.bullet !== listNode.bullet
        ? ' data-bullet="' + item.bullet + '"'
        : '';
      return '<li' + itemBulletAttr + '>' + renderInline(item.text) + childrenHtml + '</li>';
    }).join('');
    return '<' + tag + startAttr + bulletAttr + '>' + itemsHtml + '</' + tag + '>';
  }

  function renderTableHtml(tableBlock) {
    var ths = tableBlock.headers.map(function (h, cIdx) {
      var align = tableBlock.alignments[cIdx];
      var alignAttr = align ? ' data-align="' + align + '" align="' + align + '"' : '';
      return '<th' + alignAttr + '>' + renderInline(h) + '</th>';
    }).join('');
    var trs = tableBlock.rows.map(function (row) {
      var tds = tableBlock.headers.map(function (_h, cIdx) {
        var align = tableBlock.alignments[cIdx];
        var alignAttr = align ? ' data-align="' + align + '" align="' + align + '"' : '';
        return '<td' + alignAttr + '>' + renderInline(row[cIdx] != null ? row[cIdx] : '') + '</td>';
      }).join('');
      return '<tr>' + tds + '</tr>';
    }).join('');
    return '<table class="spec-md-table"><thead><tr>' + ths + '</tr></thead><tbody>' + trs + '</tbody></table>';
  }

  function renderMarkdown(md) {
    var blocks = parseMarkdownBlocks(md);
    if (!blocks.length) return '';
    var taskCounter = { count: 0 };
    var html = blocks.map(function (block) {
      switch (block.type) {
        case 'heading':
          return '<h' + block.depth + '>' + renderInline(block.text) + '</h' + block.depth + '>';
        case 'hr':
          return '<hr>';
        case 'code': {
          var cls = block.lang ? ' class="lang-' + escapeHtml(block.lang.replace(/[^a-zA-Z0-9_-]/g, '')) + '"' : '';
          return '<pre><code' + cls + '>' + escapeHtml(block.text) + '</code></pre>';
        }
        case 'blockquote':
          return '<blockquote>' + block.lines.map(function (l) { return renderInline(l); }).join('<br>') + '</blockquote>';
        case 'callout': {
          var kindLower = block.kind.toLowerCase();
          var label = block.kind.charAt(0) + kindLower.slice(1);
          var body = block.lines.map(function (l) { return renderInline(l); }).join('<br>');
          return (
            '<div class="spec-md-callout spec-md-callout-' + kindLower + '" data-callout="' + block.kind + '">' +
            '<div class="spec-md-callout-title">' + label + '</div>' +
            '<div class="spec-md-callout-body">' + body + '</div>' +
            '</div>'
          );
        }
        case 'list':
          return block.lists.map(function (l) { return renderListHtml(l, taskCounter); }).join('');
        case 'table':
          return renderTableHtml(block);
        case 'paragraph':
          return '<p>' + block.lines.map(function (l) { return renderInline(l); }).join('<br>') + '</p>';
        default:
          return '';
      }
    }).join('');
    return sanitizeHtml(html);
  }

  /* --- HTML-to-Markdown Serializer --- */

  function hasClass(el, cls) {
    if (!el) return false;
    if (el.classList && typeof el.classList.contains === 'function') {
      return el.classList.contains(cls);
    }
    var raw = el.getAttribute ? (el.getAttribute('class') || '') : '';
    return (' ' + raw + ' ').indexOf(' ' + cls + ' ') !== -1;
  }

  function isIgnoredChrome(el) {
    return (
      hasClass(el, 'spec-ed-link-bar') ||
      hasClass(el, 'spec-tbl-insert-btn') ||
      hasClass(el, 'spec-tbl-insert-line') ||
      hasClass(el, 'spec-tbl-row-grip') ||
      hasClass(el, 'spec-tbl-col-grip') ||
      hasClass(el, 'spec-tbl-menu') ||
      (el.getAttribute && el.getAttribute('data-ed-chrome') === '1')
    );
  }

  function childNodesArray(node) {
    return Array.prototype.slice.call(node && node.childNodes ? node.childNodes : []);
  }

  function formatInlineCodeMd(raw) {
    var s = String(raw || '').replace(/\u200B/g, '');
    if (!s) return '';
    var maxRun = 0;
    var matches = s.match(/`+/g);
    if (matches) {
      for (var i = 0; i < matches.length; i++) {
        if (matches[i].length > maxRun) maxRun = matches[i].length;
      }
    }
    var fence = '';
    for (var j = 0; j < maxRun + 1; j++) fence += '`';
    var pad = s.charAt(0) === '`' || s.charAt(s.length - 1) === '`' ? ' ' : '';
    return fence + pad + s + pad + fence;
  }

  function inlineNodeToMarkdown(node, inTable, inCode) {
    if (!node) return '';
    if (node.nodeType === 3) {
      return String(node.textContent || '').replace(/\u200B/g, '');
    }
    if (node.nodeType !== 1) return '';
    if (isIgnoredChrome(node)) return '';

    var tag = String(node.tagName || '').toLowerCase();
    if (tag === 'br') return inTable ? '<br>' : '\n';
    if (tag === 'input') return '';

    var nextInCode = inCode || tag === 'code';
    var inner = childNodesArray(node).map(function (c) {
      return inlineNodeToMarkdown(c, inTable, nextInCode);
    }).join('');

    switch (tag) {
      case 'strong':
      case 'b':
        return inner ? '**' + inner + '**' : '';
      case 'em':
      case 'i':
        return inner ? '*' + inner + '*' : '';
      case 'del':
      case 's':
      case 'strike':
        return inner ? '~~' + inner + '~~' : '';
      case 'u':
        return inner ? '<u>' + inner + '</u>' : '';
      case 'code':
        return inCode ? inner : formatInlineCodeMd(inner);
      case 'a': {
        var href = node.getAttribute ? (node.getAttribute('href') || '') : '';
        var safe = sanitizeLinkHref(href);
        if (!safe) return inner;
        return '[' + (inner || safe) + '](' + safe + ')';
      }
      case 'p':
      case 'div':
        return inner && node.previousSibling ? (inTable ? '<br>' : '\n') + inner : inner;
      default:
        return inner;
    }
  }

  function findCheckbox(liEl) {
    var children = childNodesArray(liEl);
    for (var i = 0; i < children.length; i++) {
      var c = children[i];
      if (c.nodeType !== 1) continue;
      var tag = String(c.tagName || '').toLowerCase();
      if (tag === 'ul' || tag === 'ol') continue;
      if (tag === 'input' && String(c.type || (c.getAttribute && c.getAttribute('type')) || '').toLowerCase() === 'checkbox') {
        return c;
      }
      var nested = findCheckbox(c);
      if (nested) return nested;
    }
    return null;
  }

  function serializeListEl(listEl, ordered, indent) {
    var levelIndent = indent || '';
    var listBullet = (listEl.getAttribute && listEl.getAttribute('data-bullet')) || '-';
    if (listBullet !== '*' && listBullet !== '+') listBullet = '-';
    var startRaw = ordered && listEl.getAttribute ? Number(listEl.getAttribute('start')) : NaN;
    var startNum = Number.isInteger(startRaw) && startRaw > 0 ? startRaw : 1;
    var lines = [];
    var idx = 0;
    var lastPrefixLen = ordered ? 3 : 2;

    childNodesArray(listEl).forEach(function (child) {
      if (child.nodeType !== 1) return;
      var cTag = String(child.tagName || '').toLowerCase();
      if (cTag === 'ul' || cTag === 'ol') {
        var subIndent = levelIndent + new Array(lastPrefixLen + 1).join(' ');
        lines.push(serializeListEl(child, cTag === 'ol', subIndent));
        return;
      }
      if (cTag !== 'li') return;

      var cb = findCheckbox(child);
      var inlineParts = [];
      var nestedLists = [];
      childNodesArray(child).forEach(function (liChild) {
        if (liChild.nodeType === 1) {
          var lTag = String(liChild.tagName || '').toLowerCase();
          if (lTag === 'ul' || lTag === 'ol') {
            nestedLists.push({ el: liChild, ordered: lTag === 'ol' });
            return;
          }
        }
        inlineParts.push(inlineNodeToMarkdown(liChild, false, false));
      });

      var itemText = inlineParts.join('').replace(/\n+$/g, '').trim();
      var itemBullet = (child.getAttribute && child.getAttribute('data-bullet')) || listBullet;
      if (itemBullet !== '-' && itemBullet !== '*' && itemBullet !== '+') itemBullet = listBullet;

      var prefix;
      if (cb) {
        var isChecked = Boolean(cb.checked || (cb.hasAttribute && cb.hasAttribute('checked')));
        prefix = itemBullet + ' [' + (isChecked ? 'x' : ' ') + '] ';
      } else if (ordered) {
        prefix = (startNum + idx) + '. ';
      } else {
        prefix = itemBullet + ' ';
      }
      lastPrefixLen = ordered ? String(startNum + idx).length + 2 : 2;
      idx++;
      lines.push((levelIndent + prefix + itemText).replace(/\s+$/, ''));

      var childIndent = levelIndent + new Array(lastPrefixLen + 1).join(' ');
      nestedLists.forEach(function (nl) {
        lines.push(serializeListEl(nl.el, nl.ordered, childIndent));
      });
    });

    return lines.filter(Boolean).join('\n');
  }

  function serializeTableCellEl(cellEl) {
    var parts = [];
    var children = childNodesArray(cellEl);
    for (var i = 0; i < children.length; i++) {
      parts.push(inlineNodeToMarkdown(children[i], true, false));
    }
    var joined = parts.join('').replace(/(?:<br>)+$/i, '').trim();
    return joined.replace(/\r?\n/g, '<br>');
  }

  function serializeTableMarkdown(headers, alignments, rows) {
    var esc = function (cell) {
      return String(cell == null ? '' : cell)
        .replace(/\|/g, '\\|')
        .replace(/\r?\n/g, '<br>');
    };
    var headerLine = '| ' + headers.map(esc).join(' | ') + ' |';
    var sepLine = '| ' + headers.map(function (_h, i) {
      var a = alignments && alignments[i];
      if (a === 'center') return ':---:';
      if (a === 'right') return '---:';
      if (a === 'left') return ':---';
      return '---';
    }).join(' | ') + ' |';
    var rowLines = (rows || []).map(function (row) {
      return '| ' + headers.map(function (_h, i) { return esc(row[i] != null ? row[i] : ''); }).join(' | ') + ' |';
    });
    return [headerLine, sepLine].concat(rowLines).join('\n');
  }

  function serializeTableEl(tableEl) {
    var allTrs = [];
    function collectRows(el) {
      childNodesArray(el).forEach(function (c) {
        if (c.nodeType !== 1) return;
        var t = String(c.tagName || '').toLowerCase();
        if (t === 'tr') allTrs.push(c);
        else if (t === 'thead' || t === 'tbody' || t === 'tfoot') collectRows(c);
      });
    }
    collectRows(tableEl);
    if (!allTrs.length) return '';

    var headerCells = childNodesArray(allTrs[0]).filter(function (c) {
      return c.nodeType === 1 && /^(th|td)$/i.test(c.tagName || '');
    });
    if (!headerCells.length) return '';

    var headers = headerCells.map(serializeTableCellEl);
    var alignments = headerCells.map(function (cell) {
      var a = cell.getAttribute ? (cell.getAttribute('data-align') || cell.getAttribute('align') || '') : '';
      a = a.toLowerCase();
      return a === 'left' || a === 'center' || a === 'right' ? a : null;
    });
    var rows = allTrs.slice(1).map(function (tr) {
      var cells = childNodesArray(tr).filter(function (c) {
        return c.nodeType === 1 && /^(th|td)$/i.test(c.tagName || '');
      });
      return headers.map(function (_h, idx) {
        return cells[idx] ? serializeTableCellEl(cells[idx]) : '';
      });
    });

    return serializeTableMarkdown(headers, alignments, rows);
  }

  function findFirstTable(el) {
    var children = childNodesArray(el);
    for (var i = 0; i < children.length; i++) {
      var c = children[i];
      if (c.nodeType !== 1) continue;
      if (String(c.tagName || '').toLowerCase() === 'table') return c;
      var found = findFirstTable(c);
      if (found) return found;
    }
    return null;
  }

  function htmlToMarkdown(rootEl) {
    if (!rootEl) return '';
    var blocks = [];

    function processNode(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        var txt = String(node.textContent || '').replace(/\u200B/g, '').trim();
        if (txt) blocks.push(txt);
        return;
      }
      if (node.nodeType !== 1) return;
      if (isIgnoredChrome(node)) return;

      var tag = String(node.tagName || '').toLowerCase();

      if (hasClass(node, 'spec-ed-table-wrap')) {
        var wrappedTable = findFirstTable(node);
        if (wrappedTable) {
          var tMd = serializeTableEl(wrappedTable);
          if (tMd) blocks.push(tMd);
        }
        return;
      }

      if (tag === 'table') {
        var tableMd = serializeTableEl(node);
        if (tableMd) blocks.push(tableMd);
        return;
      }

      if (/^h([1-6])$/.test(tag)) {
        var depth = Number(tag.charAt(1));
        var hText = childNodesArray(node).map(function (c) {
          return inlineNodeToMarkdown(c, false, false);
        }).join('').replace(/\n+/g, ' ').trim();
        var hashes = new Array(depth + 1).join('#');
        blocks.push(hashes + ' ' + hText);
        return;
      }

      if (tag === 'hr') {
        blocks.push('---');
        return;
      }

      if (tag === 'pre') {
        var codeEl = null;
        childNodesArray(node).forEach(function (c) {
          if (c.nodeType === 1 && String(c.tagName || '').toLowerCase() === 'code') codeEl = c;
        });
        var lang = '';
        if (codeEl && codeEl.getAttribute) {
          var cls = codeEl.getAttribute('class') || '';
          var lm = cls.match(/lang-([a-zA-Z0-9_-]+)/);
          if (lm) lang = lm[1];
        }
        var rawCode = String((codeEl || node).textContent || '').replace(/\u200B/g, '').replace(/\n$/, '');
        blocks.push('```' + lang + '\n' + rawCode + '\n```');
        return;
      }

      if (hasClass(node, 'spec-md-callout')) {
        var kind = (node.getAttribute && node.getAttribute('data-callout')) || 'NOTE';
        kind = String(kind).trim().toUpperCase();
        var bodyParts = [];
        childNodesArray(node).forEach(function (c) {
          if (c.nodeType === 1 && hasClass(c, 'spec-md-callout-title')) return;
          bodyParts.push(inlineNodeToMarkdown(c, false, false));
        });
        var bodyText = bodyParts.join('').replace(/\n+$/, '').trim();
        var bodyLines = bodyText ? bodyText.split(/\r?\n/) : [''];
        blocks.push(['> [!' + kind + ']'].concat(bodyLines.map(function (l) { return '> ' + l; })).join('\n'));
        return;
      }

      if (tag === 'blockquote') {
        var qRaw = childNodesArray(node).map(function (c) {
          return inlineNodeToMarkdown(c, false, false);
        }).join('').replace(/\n+$/, '').trim();
        var qLines = qRaw ? qRaw.split(/\r?\n/) : [''];
        blocks.push(qLines.map(function (l) { return '> ' + l; }).join('\n'));
        return;
      }

      if (tag === 'ul' || tag === 'ol') {
        var listMd = serializeListEl(node, tag === 'ol', '');
        if (listMd) blocks.push(listMd);
        return;
      }

      if (tag === 'p' || tag === 'div') {
        var hasNestedBlock = childNodesArray(node).some(function (c) {
          if (c.nodeType !== 1) return false;
          var ct = String(c.tagName || '').toLowerCase();
          return ct === 'table' || ct === 'ul' || ct === 'ol' || ct === 'blockquote' || ct === 'pre' || ct === 'hr' || /^h[1-6]$/.test(ct) || hasClass(c, 'spec-ed-table-wrap') || hasClass(c, 'spec-md-callout');
        });
        if (hasNestedBlock) {
          childNodesArray(node).forEach(processNode);
          return;
        }
        var pText = childNodesArray(node).map(function (c) {
          return inlineNodeToMarkdown(c, false, false);
        }).join('').replace(/\n+$/g, '').trim();
        if (pText) blocks.push(pText);
        return;
      }

      var fallback = inlineNodeToMarkdown(node, false, false).trim();
      if (fallback) blocks.push(fallback);
    }

    childNodesArray(rootEl).forEach(processNode);
    return blocks.join('\n\n').trim();
  }

  /* --- Interactive Tier 2 Editor (mount) --- */

  function renderIcon(name, fallbackBody, size) {
    var sz = size || 16;
    if (typeof window !== 'undefined' && window.ui && typeof window.ui.icon === 'function') {
      try {
        var svg = window.ui.icon(name, { size: sz, fine: true });
        if (svg) return svg;
      } catch (_e) {
        // fallback below
      }
    }
    return '<svg width="' + sz + '" height="' + sz + '" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + fallbackBody + '</svg>';
  }

  function createBlankTableHtml(cols, rows) {
    var safeCols = Math.max(1, cols || 3);
    var safeRows = Math.max(1, rows || 2);
    var ths = [];
    for (var c = 0; c < safeCols; c++) {
      ths.push('<th>Column ' + (c + 1) + '</th>');
    }
    var trs = [];
    for (var r = 0; r < safeRows; r++) {
      var tds = [];
      for (var c2 = 0; c2 < safeCols; c2++) {
        tds.push('<td></td>');
      }
      trs.push('<tr>' + tds.join('') + '</tr>');
    }
    return '<table class="spec-md-table"><thead><tr>' + ths.join('') + '</tr></thead><tbody>' + trs.join('') + '</tbody></table>';
  }

  function placeCaretAtStart(el) {
    if (!el || typeof window === 'undefined' || typeof document === 'undefined' || typeof document.createRange !== 'function') return;
    var range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(true);
    var sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function placeCaretAtEnd(el) {
    if (!el || typeof window === 'undefined' || typeof document === 'undefined' || typeof document.createRange !== 'function') return;
    var range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    var sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function mount(container, options) {
    if (!container) throw new Error('FlowchartSpecEditor.mount: container is required');
    var opts = options || {};
    var readOnly = Boolean(opts.readOnly);
    var placeholder = String(opts.placeholder || 'Write specification details...');
    var onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
    var onCommit = typeof opts.onCommit === 'function' ? opts.onCommit : null;
    var currentMd = String(opts.markdown || '').replace(/\r\n?/g, '\n');
    var lastCommittedMd = currentMd;
    var isRaw = false;
    var destroyed = false;
    var savedRange = null;
    var editingAnchor = null;
    var activeTableMenu = null;
    var cleanups = [];

    function listen(target, type, fn, capture) {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, Boolean(capture));
      cleanups.push(function () {
        if (typeof target.removeEventListener === 'function') {
          target.removeEventListener(type, fn, Boolean(capture));
        }
      });
    }

    var rootEl = document.createElement('div');
    rootEl.className = 'spec-ed';
    rootEl.dataset.readonly = String(readOnly);

    var toolbarEl = document.createElement('div');
    toolbarEl.className = 'spec-ed-toolbar';
    toolbarEl.setAttribute('role', 'toolbar');
    toolbarEl.setAttribute('aria-label', 'Markdown formatting');
    toolbarEl.hidden = readOnly;

    var buttons = [
      { cmd: 'heading', label: 'Heading style', title: 'Cycle heading (H2 / H3 / H4 / Text)', html: renderIcon('heading', '<path d="M4 3.5v9M12 3.5v9M4 8h8"/>', 16) },
      { sep: true },
      { cmd: 'bold', label: 'Bold', title: 'Bold (Ctrl+B)', html: renderIcon('bold', '<path d="M4.5 3.5h4a2.5 2.5 0 0 1 0 5h-4z"/><path d="M4.5 8.5h4.5a2.5 2.5 0 0 1 0 5h-4.5z"/>', 16) },
      { cmd: 'italic', label: 'Italic', title: 'Italic (Ctrl+I)', html: renderIcon('italic', '<path d="M7.5 3.5h4M4.5 12.5h4M9.5 3.5l-3 9"/>', 16) },
      { cmd: 'code', label: 'Inline code', title: 'Inline code (Ctrl+E)', html: renderIcon('code', '<path d="M5 5l-3 3l3 3M11 5l3 3l-3 3M9 3l-2 10"/>', 16) },
      { cmd: 'link', label: 'Insert link', title: 'Insert link (Ctrl+K)', html: renderIcon('link', '<path d="M6.5 9.5l3-3M7 4.5a3 3 0 0 1 4.2 4.2l-.7.7M9 11.5l-.7.7a3 3 0 0 1-4.2-4.2l.7-.7"/>', 16) },
      { sep: true },
      { cmd: 'ul', label: 'Bullet list', title: 'Bullet list', html: renderIcon('list', '<path d="M6.5 4.5h7M6.5 8h7M6.5 11.5h7M3 4.5h.01M3 8h.01M3 11.5h.01"/>', 16) },
      { cmd: 'ol', label: 'Numbered list', title: 'Numbered list', html: renderIcon('numbers', '<path d="M7 4.5h6.5M7 8h6.5M7 11.5h6.5M3 4.5h1v3M3 7.5h2M3 11.5h2"/>', 16) },
      { cmd: 'task', label: 'Checklist', title: 'Checklist', html: renderIcon('checklist', '<path d="M2.5 4.5l1 1l2-2M2.5 8.5l1 1l2-2M2.5 12.5l1 1l2-2M7.5 4.5h6M7.5 8.5h6M7.5 12.5h6"/>', 16) },
      { cmd: 'table', label: 'Insert table', title: 'Insert decision matrix table', html: renderIcon('table', '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6.5h12M6.5 6.5v6.5"/>', 16) },
      { spacer: true },
      { cmd: 'raw', label: 'Raw Markdown', title: 'Toggle raw Markdown', html: renderIcon('markdown', '<rect x="2" y="3.5" width="12" height="9" rx="1.5"/><path d="M4.5 10V6l1.5 1.5L7.5 6v4M10 8.5l1.5 1.5l1.5-1.5m-1.5 1.5V6"/>', 16), extraClass: 'spec-ed-tb-raw' }
    ];

    buttons.forEach(function (cfg) {
      if (cfg.sep) {
        var sep = document.createElement('span');
        sep.className = 'spec-ed-tb-sep';
        sep.setAttribute('role', 'separator');
        sep.setAttribute('aria-orientation', 'vertical');
        toolbarEl.appendChild(sep);
        return;
      }
      if (cfg.spacer) {
        var sp = document.createElement('span');
        sp.className = 'spec-ed-tb-spacer';
        toolbarEl.appendChild(sp);
        return;
      }
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'spec-ed-tb-btn' + (cfg.extraClass ? ' ' + cfg.extraClass : '');
      btn.dataset.cmd = cfg.cmd;
      btn.setAttribute('aria-label', cfg.label);
      btn.setAttribute('title', cfg.title);
      if (cfg.cmd === 'raw') btn.setAttribute('aria-pressed', 'false');
      btn.innerHTML = cfg.html;
      toolbarEl.appendChild(btn);
    });

    // Link popover
    var linkBarEl = document.createElement('div');
    linkBarEl.className = 'spec-ed-link-bar';
    linkBarEl.hidden = true;
    var linkTextInput = document.createElement('input');
    linkTextInput.type = 'text';
    linkTextInput.className = 'spec-ed-link-input spec-ed-link-text';
    linkTextInput.placeholder = 'Link label';
    linkTextInput.setAttribute('aria-label', 'Link label');
    var linkUrlInput = document.createElement('input');
    linkUrlInput.type = 'text';
    linkUrlInput.inputMode = 'url';
    linkUrlInput.className = 'spec-ed-link-input spec-ed-link-url';
    linkUrlInput.placeholder = 'https://example.com';
    linkUrlInput.setAttribute('aria-label', 'Link URL');
    var linkApplyBtn = document.createElement('button');
    linkApplyBtn.type = 'button';
    linkApplyBtn.className = 'spec-ed-btn spec-ed-btn-primary';
    linkApplyBtn.textContent = 'Apply';
    var linkCancelBtn = document.createElement('button');
    linkCancelBtn.type = 'button';
    linkCancelBtn.className = 'spec-ed-btn';
    linkCancelBtn.textContent = 'Cancel';
    linkBarEl.append(linkTextInput, linkUrlInput, linkApplyBtn, linkCancelBtn);

    // Rich editing surface
    var surfaceEl = document.createElement('div');
    surfaceEl.className = 'spec-ed-surface spec-md';
    surfaceEl.contentEditable = readOnly ? 'false' : 'true';
    surfaceEl.spellcheck = true;
    surfaceEl.setAttribute('data-placeholder', placeholder);

    // Raw fallback textarea
    var rawEl = document.createElement('textarea');
    rawEl.className = 'spec-ed-raw';
    rawEl.hidden = true;
    rawEl.spellcheck = false;
    rawEl.placeholder = placeholder;
    rawEl.setAttribute('aria-label', 'Raw Markdown');

    rootEl.append(toolbarEl, linkBarEl, surfaceEl, rawEl);
    container.innerHTML = '';
    container.appendChild(rootEl);

    function emitChange() {
      var next = isRaw ? rawEl.value.replace(/\r\n?/g, '\n') : htmlToMarkdown(surfaceEl);
      currentMd = next;
      if (onChange) onChange(next);
      return next;
    }

    function emitCommit(force) {
      var next = emitChange();
      if (force || next !== lastCommittedMd) {
        lastCommittedMd = next;
        if (onCommit) onCommit(next);
      }
      return next;
    }

    function getCellIndexInfo(cell) {
      var tr = cell.closest('tr');
      var table = cell.closest('table');
      if (!tr || !table) return null;
      var colIdx = Array.prototype.indexOf.call(tr.children, cell);
      var allRows = Array.prototype.slice.call(table.querySelectorAll('tr'));
      var rowIdx = allRows.indexOf(tr);
      var inHead = Boolean(cell.closest('thead'));
      return { table: table, tr: tr, rowIdx: rowIdx, colIdx: colIdx, inHead: inHead, allRows: allRows };
    }

    function safeRect(el) {
      if (!el || typeof el.getBoundingClientRect !== 'function') return null;
      var r = el.getBoundingClientRect();
      if (!r || (!r.width && !r.height)) return null;
      return r;
    }

    function clearTableMenuHighlight(wrap) {
      if (!wrap) return;
      Array.prototype.forEach.call(wrap.querySelectorAll('.spec-tbl-row-active'), function (el) {
        el.classList.remove('spec-tbl-row-active');
      });
      Array.prototype.forEach.call(wrap.querySelectorAll('.spec-tbl-col-active'), function (el) {
        el.classList.remove('spec-tbl-col-active');
      });
    }

    function hideInsertRail(wrap) {
      if (!wrap) return;
      if (wrap._tblInsertLine) wrap._tblInsertLine.hidden = true;
      if (wrap._tblInsertBtn) {
        wrap._tblInsertBtn.hidden = true;
        if (typeof wrap._tblInsertBtn.removeAttribute === 'function') {
          wrap._tblInsertBtn.removeAttribute('data-tbl-insert');
          wrap._tblInsertBtn.removeAttribute('data-tbl-index');
        }
      }
    }

    function hideTableHandles(wrap) {
      if (!wrap) return;
      if (wrap._tblRowHandle) {
        wrap._tblRowHandle.hidden = true;
        wrap._tblRowHandle.setAttribute('aria-expanded', 'false');
      }
      if (wrap._tblColHandle) {
        wrap._tblColHandle.hidden = true;
        wrap._tblColHandle.setAttribute('aria-expanded', 'false');
      }
    }

    function closeTableMenu(restoreFocus) {
      if (!activeTableMenu) return;
      var st = activeTableMenu;
      activeTableMenu = null;
      if (st.menuEl) {
        st.menuEl.hidden = true;
        st.menuEl.innerHTML = '';
      }
      if (st.anchorBtn) st.anchorBtn.setAttribute('aria-expanded', 'false');
      clearTableMenuHighlight(st.wrap);
      if (restoreFocus && st.anchorBtn && !st.anchorBtn.hidden && typeof st.anchorBtn.focus === 'function') {
        st.anchorBtn.focus();
      }
    }

    function positionRowHandle(wrap, bodyRowIdx) {
      if (!wrap || !wrap._tblRowHandle) return;
      var handle = wrap._tblRowHandle;
      if (readOnly || isRaw) {
        handle.hidden = true;
        return;
      }
      var table = wrap.querySelector('table');
      var tbody = table ? table.querySelector('tbody') : null;
      var tr = tbody && bodyRowIdx >= 0 ? tbody.children[bodyRowIdx] : null;
      if (!tr) {
        handle.hidden = true;
        return;
      }
      wrap._handleRowIdx = bodyRowIdx;
      handle.hidden = false;
      var wrapRect = safeRect(wrap);
      var scrollRect = safeRect(wrap.querySelector('.spec-ed-table-scroll')) || safeRect(table);
      var trRect = safeRect(tr);
      if (wrapRect && scrollRect && trRect) {
        var left = Math.round(scrollRect.left - wrapRect.left - 10);
        var top = Math.round(trRect.top - wrapRect.top + (trRect.height - 20) / 2);
        handle.style.left = left + 'px';
        handle.style.top = top + 'px';
      }
    }

    function positionColHandle(wrap, colIdx) {
      if (!wrap || !wrap._tblColHandle) return;
      var handle = wrap._tblColHandle;
      if (readOnly || isRaw) {
        handle.hidden = true;
        return;
      }
      var table = wrap.querySelector('table');
      var headRow = table ? table.querySelector('thead tr') : null;
      var th = headRow && colIdx >= 0 ? headRow.children[colIdx] : null;
      if (!th) {
        handle.hidden = true;
        return;
      }
      wrap._handleColIdx = colIdx;
      handle.hidden = false;
      var wrapRect = safeRect(wrap);
      var scrollRect = safeRect(wrap.querySelector('.spec-ed-table-scroll')) || safeRect(table);
      var thRect = safeRect(th);
      if (wrapRect && scrollRect && thRect) {
        var visRight = Math.min(scrollRect.right, thRect.right);
        var left = Math.max(0, Math.round(visRight - wrapRect.left - 22 - 4));
        var top = Math.round(thRect.top - wrapRect.top + Math.min(4, Math.max(0, (thRect.height - 20) / 2)));
        handle.style.left = left + 'px';
        handle.style.top = top + 'px';
      }
    }

    function wireTableWrapEvents(wrap) {
      if (wrap._tblWired) return;
      wrap._tblWired = true;

      listen(wrap, 'mousemove', function (e) {
        if (readOnly || isRaw) return;
        if (activeTableMenu && activeTableMenu.wrap === wrap) {
          hideInsertRail(wrap);
          return;
        }
        var target = e.target;
        if (target && target.closest) {
          if (target.closest('.spec-tbl-menu')) {
            hideInsertRail(wrap);
            return;
          }
          if (target.closest('.spec-tbl-row-grip') || target.closest('.spec-tbl-col-grip')) {
            hideInsertRail(wrap);
            return;
          }
          if (target.closest('.spec-tbl-insert-btn') || target.closest('.spec-tbl-insert-line')) {
            return;
          }
        }

        var table = wrap.querySelector('table');
        var scroll = wrap.querySelector('.spec-ed-table-scroll');
        var headRow = table ? table.querySelector('thead tr') : null;
        var tbody = table ? table.querySelector('tbody') : null;
        if (!table || !headRow || !tbody) return;

        var wrapRect = safeRect(wrap);
        var scrollRect = safeRect(scroll) || safeRect(table);
        var tableRect = safeRect(table);
        var headRect = safeRect(headRow);
        if (!wrapRect || !scrollRect || !tableRect || !headRect) return;

        var clientX = e.clientX;
        var clientY = e.clientY;
        var thEls = Array.prototype.slice.call(headRow.children);
        var bodyRows = Array.prototype.slice.call(tbody.children);

        var activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        var focusedInWrap = Boolean(activeEl && wrap.contains(activeEl));
        var focusedTh = focusedInWrap && activeEl.closest ? activeEl.closest('th') : null;
        var focusedTd = focusedInWrap && activeEl.closest ? activeEl.closest('td') : null;

        // Show column handle when hovering a <th> (or keep focused <th> handle)
        var hoveredColIdx = -1;
        if (clientY >= scrollRect.top - 4 && clientY <= headRect.bottom) {
          for (var c = 0; c < thEls.length; c++) {
            var thR = safeRect(thEls[c]);
            if (thR && clientX >= thR.left && clientX <= thR.right) {
              hoveredColIdx = c;
              break;
            }
          }
        }
        if (hoveredColIdx >= 0) {
          positionColHandle(wrap, hoveredColIdx);
        } else if (focusedTh) {
          positionColHandle(wrap, Array.prototype.indexOf.call(headRow.children, focusedTh));
        } else if (wrap._tblColHandle) {
          wrap._tblColHandle.hidden = true;
        }

        // Show row handle when hovering a body row (or keep focused <td> handle)
        var hoveredBodyRowIdx = -1;
        if (clientX >= wrapRect.left && clientX <= scrollRect.right + 16) {
          for (var r = 0; r < bodyRows.length; r++) {
            var trR = safeRect(bodyRows[r]);
            if (trR && clientY >= trR.top && clientY <= trR.bottom) {
              hoveredBodyRowIdx = r;
              break;
            }
          }
        }
        if (hoveredBodyRowIdx >= 0) {
          positionRowHandle(wrap, hoveredBodyRowIdx);
        } else if (focusedTd && focusedTd.closest('tbody')) {
          positionRowHandle(wrap, bodyRows.indexOf(focusedTd.closest('tr')));
        } else if (wrap._tblRowHandle) {
          wrap._tblRowHandle.hidden = true;
        }

        // Zone 1: Column insert along top edge of table header
        if (clientY >= wrapRect.top - 4 && clientY <= headRect.top + 14 && clientX >= scrollRect.left - 8 && clientX <= scrollRect.right + 8) {
          var thRects = thEls.map(safeRect);
          var bestCol = null;
          var checkCol = function (idx, pos) {
            if (pos < scrollRect.left - 4 || pos > scrollRect.right + 4) return;
            var dist = Math.abs(clientX - pos);
            if (dist <= 12 && (!bestCol || dist < bestCol.dist)) {
              bestCol = { idx: idx, pos: pos, dist: dist };
            }
          };
          if (thRects.length > 0 && thRects[0]) {
            checkCol(0, thRects[0].left);
            for (var ci = 1; ci < thRects.length; ci++) {
              if (thRects[ci - 1] && thRects[ci]) {
                checkCol(ci, (thRects[ci - 1].right + thRects[ci].left) / 2);
              }
            }
            var lastTh = thRects[thRects.length - 1];
            if (lastTh) checkCol(thRects.length, lastTh.right);
          }
          if (bestCol) {
            var colX = Math.round(bestCol.pos - wrapRect.left);
            var btnTop = Math.max(10, Math.round(scrollRect.top - wrapRect.top - 8));
            wrap._tblInsertBtn.setAttribute('data-tbl-insert', 'col');
            wrap._tblInsertBtn.setAttribute('data-tbl-index', String(bestCol.idx));
            wrap._tblInsertBtn.setAttribute('aria-label', 'Insert column');
            wrap._tblInsertBtn.style.left = colX + 'px';
            wrap._tblInsertBtn.style.top = btnTop + 'px';
            wrap._tblInsertBtn.hidden = false;

            wrap._tblInsertLine.setAttribute('data-axis', 'col');
            wrap._tblInsertLine.style.left = (colX - 1) + 'px';
            wrap._tblInsertLine.style.top = btnTop + 'px';
            wrap._tblInsertLine.style.width = '2px';
            wrap._tblInsertLine.style.height = Math.max(0, Math.round(scrollRect.bottom - wrapRect.top - btnTop)) + 'px';
            wrap._tblInsertLine.hidden = false;
            return;
          }
        }

        // Zone 2: Row insert along left/right edge or bottom edge
        var bodyRects = bodyRows.map(safeRect);
        var isLeftEdge = clientX >= wrapRect.left - 4 && clientX <= scrollRect.left + 26;
        var isRightEdge = clientX >= scrollRect.right - 26 && clientX <= scrollRect.right + 18;
        var bottomY = bodyRects.length > 0 && bodyRects[bodyRects.length - 1]
          ? bodyRects[bodyRects.length - 1].bottom
          : headRect.bottom;
        var bestRow = null;
        var checkRow = function (idx, pos, side) {
          var dist = Math.abs(clientY - pos);
          if (dist <= 10 && (!bestRow || dist < bestRow.dist)) {
            bestRow = { idx: idx, pos: pos, dist: dist, side: side };
          }
        };

        if ((isLeftEdge || isRightEdge) && clientY >= headRect.bottom - 10 && clientY <= scrollRect.bottom + 14) {
          var edgeSide = isRightEdge && !isLeftEdge ? 'right' : 'left';
          if (bodyRects.length === 0) {
            checkRow(0, headRect.bottom, edgeSide);
          } else {
            if (bodyRects[0]) checkRow(0, (headRect.bottom + bodyRects[0].top) / 2, edgeSide);
            for (var ri = 1; ri < bodyRects.length; ri++) {
              if (bodyRects[ri - 1] && bodyRects[ri]) {
                checkRow(ri, (bodyRects[ri - 1].bottom + bodyRects[ri].top) / 2, edgeSide);
              }
            }
            if (bodyRects[bodyRects.length - 1]) {
              checkRow(bodyRects.length, bodyRects[bodyRects.length - 1].bottom, edgeSide);
            }
          }
        } else if (clientX >= scrollRect.left && clientX <= scrollRect.right && Math.abs(clientY - bottomY) <= 12) {
          bestRow = { idx: bodyRows.length, pos: bottomY, dist: Math.abs(clientY - bottomY), side: 'left' };
        }

        if (bestRow) {
          var side = bestRow.side;
          var sLeft = Math.round(scrollRect.left - wrapRect.left);
          var sRight = Math.round(scrollRect.right - wrapRect.left);
          var btnX = side === 'right' ? sRight + 10 : sLeft - 10;
          var btnY = Math.round(bestRow.pos - wrapRect.top);
          wrap._tblInsertBtn.setAttribute('data-tbl-insert', 'row');
          wrap._tblInsertBtn.setAttribute('data-tbl-index', String(bestRow.idx));
          wrap._tblInsertBtn.setAttribute('aria-label', 'Insert row');
          wrap._tblInsertBtn.style.left = btnX + 'px';
          wrap._tblInsertBtn.style.top = btnY + 'px';
          wrap._tblInsertBtn.hidden = false;

          wrap._tblInsertLine.setAttribute('data-axis', 'row');
          wrap._tblInsertLine.style.left = (side === 'right' ? sLeft : btnX) + 'px';
          wrap._tblInsertLine.style.top = (btnY - 1) + 'px';
          wrap._tblInsertLine.style.width = Math.max(0, side === 'right' ? btnX - sLeft : sRight - btnX) + 'px';
          wrap._tblInsertLine.style.height = '2px';
          wrap._tblInsertLine.hidden = false;

          if (side === 'left' && wrap._tblRowHandle && !wrap._tblRowHandle.hidden) {
            var rhTop = parseFloat(wrap._tblRowHandle.style.top || '0') + 10;
            if (Math.abs(btnY - rhTop) < 18) wrap._tblRowHandle.hidden = true;
          }
          return;
        }

        hideInsertRail(wrap);
      });

      listen(wrap, 'mouseleave', function () {
        hideInsertRail(wrap);
        if (activeTableMenu && activeTableMenu.wrap === wrap) return;
        var activeEl = typeof document !== 'undefined' ? document.activeElement : null;
        if (activeEl && wrap.contains(activeEl)) {
          var th = activeEl.closest ? activeEl.closest('th') : null;
          var td = activeEl.closest ? activeEl.closest('td') : null;
          if (!th && wrap._tblColHandle) wrap._tblColHandle.hidden = true;
          if (!(td && td.closest('tbody')) && wrap._tblRowHandle) wrap._tblRowHandle.hidden = true;
        } else {
          hideTableHandles(wrap);
        }
      });
    }

    function enhanceTables() {
      closeTableMenu(false);
      var tables = Array.prototype.slice.call(surfaceEl.querySelectorAll('table'));
      tables.forEach(function (table) {
        table.classList.add('spec-md-table');
        var wrap = table.closest('.spec-ed-table-wrap');
        if (!wrap) {
          wrap = document.createElement('div');
          wrap.className = 'spec-ed-table-wrap';
          wrap.contentEditable = 'false';
          var scroll = document.createElement('div');
          scroll.className = 'spec-ed-table-scroll';
          table.parentNode.insertBefore(wrap, table);
          scroll.appendChild(table);
          wrap.appendChild(scroll);

          var insertLine = document.createElement('div');
          insertLine.className = 'spec-tbl-insert-line';
          insertLine.setAttribute('data-ed-chrome', '1');
          insertLine.setAttribute('aria-hidden', 'true');
          insertLine.hidden = true;

          var insertBtn = document.createElement('button');
          insertBtn.type = 'button';
          insertBtn.className = 'spec-tbl-insert-btn';
          insertBtn.setAttribute('data-ed-chrome', '1');
          insertBtn.setAttribute('aria-label', 'Insert row or column');
          insertBtn.innerHTML = renderIcon('plus', '<path d="M8 3.5v9M3.5 8h9"/>', 12);
          insertBtn.hidden = true;

          var rowHandle = document.createElement('button');
          rowHandle.type = 'button';
          rowHandle.className = 'spec-tbl-row-grip';
          rowHandle.setAttribute('data-ed-chrome', '1');
          rowHandle.setAttribute('aria-label', 'Row actions');
          rowHandle.setAttribute('title', 'Row actions');
          rowHandle.setAttribute('aria-haspopup', 'menu');
          rowHandle.setAttribute('aria-expanded', 'false');
          rowHandle.innerHTML = renderIcon('more', '<circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none"/>', 14);
          rowHandle.hidden = true;

          var colHandle = document.createElement('button');
          colHandle.type = 'button';
          colHandle.className = 'spec-tbl-col-grip';
          colHandle.setAttribute('data-ed-chrome', '1');
          colHandle.setAttribute('aria-label', 'Column actions');
          colHandle.setAttribute('title', 'Column actions');
          colHandle.setAttribute('aria-haspopup', 'menu');
          colHandle.setAttribute('aria-expanded', 'false');
          colHandle.innerHTML = renderIcon('more', '<circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none"/>', 14);
          colHandle.hidden = true;

          var menuEl = document.createElement('div');
          menuEl.className = 'spec-tbl-menu';
          menuEl.setAttribute('data-ed-chrome', '1');
          menuEl.setAttribute('role', 'menu');
          menuEl.hidden = true;

          wrap.append(insertLine, insertBtn, rowHandle, colHandle, menuEl);
          wrap._tblInsertLine = insertLine;
          wrap._tblInsertBtn = insertBtn;
          wrap._tblRowHandle = rowHandle;
          wrap._tblColHandle = colHandle;
          wrap._tblMenuEl = menuEl;
          wrap._handleRowIdx = -1;
          wrap._handleColIdx = -1;
        }

        if (readOnly) {
          hideInsertRail(wrap);
          hideTableHandles(wrap);
        }

        Array.prototype.forEach.call(table.querySelectorAll('th, td'), function (cell) {
          cell.contentEditable = readOnly ? 'false' : 'true';
        });
        wireTableWrapEvents(wrap);
      });
    }

    function updateEmptyState() {
      var hasBlock = Boolean(surfaceEl.querySelector('table, hr, ul, ol, blockquote, pre, .spec-md-callout'));
      var hasText = Boolean(surfaceEl.textContent.replace(/\u200B/g, '').trim());
      surfaceEl.classList.toggle('is-empty', !hasBlock && !hasText);
    }

    function ensureEditableTrailingBlock() {
      if (readOnly) return;
      if (!surfaceEl.firstElementChild && !surfaceEl.textContent.trim()) {
        surfaceEl.innerHTML = '<p><br></p>';
        return;
      }
      var last = surfaceEl.lastElementChild;
      if (last && hasClass(last, 'spec-ed-table-wrap')) {
        var p = document.createElement('p');
        p.innerHTML = '<br>';
        surfaceEl.appendChild(p);
      }
    }

    function renderIntoSurface(md) {
      setSafeHtml(surfaceEl, renderMarkdown(md));
      enhanceTables();
      ensureEditableTrailingBlock();
      updateEmptyState();
    }

    function getSelectionBlock() {
      var sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return null;
      var node = sel.anchorNode;
      if (!node || !surfaceEl.contains(node)) return null;
      var el = node.nodeType === 1 ? node : node.parentElement;
      if (!el || el === surfaceEl) return null;
      if (el.closest('.spec-ed-table-wrap')) return null;
      return el.closest('p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, div.spec-md-callout-body') || el;
    }

    function toggleInlineFormat(tagName) {
      if (readOnly || isRaw) return;
      var sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      var range = sel.getRangeAt(0);
      if (!surfaceEl.contains(range.commonAncestorContainer)) return;

      var el = range.commonAncestorContainer.nodeType === 1
        ? range.commonAncestorContainer
        : range.commonAncestorContainer.parentElement;
      if (el && el.closest('[data-ed-chrome="1"]')) return;

      var matchSelector = tagName === 'strong' ? 'strong, b' : tagName === 'em' ? 'em, i' : tagName;
      var existing = el ? el.closest(matchSelector) : null;
      if (existing && surfaceEl.contains(existing)) {
        var parent = existing.parentNode;
        var lastMoved = null;
        while (existing.firstChild) {
          lastMoved = existing.firstChild;
          parent.insertBefore(lastMoved, existing);
        }
        parent.removeChild(existing);
        if (lastMoved) {
          var nextR = document.createRange();
          nextR.setStartAfter(lastMoved);
          nextR.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nextR);
        }
        emitCommit(false);
        return;
      }

      var wrapper = document.createElement(tagName);
      if (range.collapsed) {
        var zwsp = document.createTextNode('\u200B');
        wrapper.appendChild(zwsp);
        range.insertNode(wrapper);
        var caretR = document.createRange();
        caretR.setStart(zwsp, 1);
        caretR.collapse(true);
        sel.removeAllRanges();
        sel.addRange(caretR);
      } else {
        var frag = range.extractContents();
        if (tagName === 'code') {
          wrapper.textContent = frag.textContent || '';
        } else {
          wrapper.appendChild(frag);
        }
        range.insertNode(wrapper);
        var afterR = document.createRange();
        afterR.selectNodeContents(wrapper);
        sel.removeAllRanges();
        sel.addRange(afterR);
      }
      emitCommit(false);
    }

    function convertCurrentBlockToList(listType) {
      if (readOnly || isRaw) return;
      var sel = window.getSelection();
      var block = getSelectionBlock();
      if (!block || block === surfaceEl) {
        var newList = document.createElement(listType === 'ol' ? 'ol' : 'ul');
        var newLi = createListItemEl(listType === 'task', '');
        newList.appendChild(newLi);
        surfaceEl.appendChild(newList);
        placeCaretAtEnd(newLi.querySelector('span') || newLi);
        emitCommit(false);
        return;
      }

      if (block.tagName === 'LI') {
        var parentList = block.parentElement;
        if (listType === 'task') {
          var existingCb = block.querySelector('input.spec-md-check');
          if (existingCb) {
            // Unwrap back to plain li
            var span = block.querySelector('span');
            var txt = span ? span.innerHTML : block.textContent;
            block.className = '';
            block.innerHTML = txt;
          } else {
            var liHtml = block.innerHTML;
            block.className = 'spec-md-task';
            block.innerHTML = '<input type="checkbox" class="spec-md-check" aria-label="Toggle task"><span>' + liHtml + '</span>';
          }
          placeCaretAtEnd(block.querySelector('span') || block);
          emitCommit(false);
          return;
        }
        var targetTag = listType === 'ol' ? 'OL' : 'UL';
        if (parentList && parentList.tagName !== targetTag) {
          var replacementList = document.createElement(targetTag.toLowerCase());
          while (parentList.firstChild) {
            var childLi = parentList.firstChild;
            if (childLi.nodeType === 1 && hasClass(childLi, 'spec-md-task')) {
              var sp = childLi.querySelector('span');
              childLi.className = '';
              childLi.innerHTML = sp ? sp.innerHTML : '';
            }
            replacementList.appendChild(childLi);
          }
          parentList.parentNode.replaceChild(replacementList, parentList);
          placeCaretAtEnd(block);
          emitCommit(false);
        }
        return;
      }

      var listTag = listType === 'ol' ? 'ol' : 'ul';
      var listEl = document.createElement(listTag);
      var liEl = createListItemEl(listType === 'task', block.innerHTML === '<br>' ? '' : block.innerHTML);
      listEl.appendChild(liEl);
      block.parentNode.replaceChild(listEl, block);
      placeCaretAtEnd(liEl.querySelector('span') || liEl);
      if (sel) emitCommit(false);
    }

    function createListItemEl(isTask, innerHtml) {
      var li = document.createElement('li');
      var cleanInner = innerHtml && innerHtml !== '<br>' ? innerHtml : '';
      if (isTask) {
        li.className = 'spec-md-task';
        li.innerHTML = '<input type="checkbox" class="spec-md-check" aria-label="Toggle task"><span>' + (cleanInner || '<br>') + '</span>';
      } else {
        li.innerHTML = cleanInner || '<br>';
      }
      return li;
    }

    function insertTableAtCursor() {
      if (readOnly || isRaw) return;
      var block = getSelectionBlock();
      var holder = document.createElement('div');
      holder.innerHTML = createBlankTableHtml(3, 2);
      var tbl = holder.firstElementChild;
      if (block && block.parentNode === surfaceEl) {
        var isEmptyP = block.tagName === 'P' && !block.textContent.trim();
        if (isEmptyP) {
          surfaceEl.replaceChild(tbl, block);
        } else if (block.nextSibling) {
          surfaceEl.insertBefore(tbl, block.nextSibling);
        } else {
          surfaceEl.appendChild(tbl);
        }
      } else {
        surfaceEl.appendChild(tbl);
      }
      enhanceTables();
      ensureEditableTrailingBlock();
      var firstTh = tbl.querySelector('th');
      if (firstTh) {
        firstTh.focus();
        placeCaretAtEnd(firstTh);
      }
      emitCommit(false);
    }

    function createLinkEl(safeHref, label) {
      var a = document.createElement('a');
      a.href = safeHref;
      if (isExternalHttpUrl(safeHref)) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      a.textContent = label;
      return a;
    }

    function openSafeHref(rawHref) {
      var safeHref = sanitizeLinkHref(rawHref);
      if (!safeHref) return false;
      if (isExternalHttpUrl(safeHref)) {
        if (typeof window !== 'undefined' && typeof window.open === 'function') {
          var win = window.open(safeHref, '_blank', 'noopener,noreferrer');
          if (win) win.opener = null;
        }
        return true;
      }
      if (/^mailto:/i.test(safeHref) && typeof window !== 'undefined' && window.location) {
        window.location.href = safeHref;
        return true;
      }
      if (safeHref.charAt(0) === '#' && typeof document !== 'undefined') {
        var targetId = safeHref.slice(1);
        var targetEl = targetId ? document.getElementById(targetId) : null;
        if (targetEl && typeof targetEl.scrollIntoView === 'function') {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        return true;
      }
      return false;
    }

    function openLinkPopover() {
      if (readOnly || isRaw) return;
      var sel = window.getSelection();
      editingAnchor = null;
      if (sel && sel.rangeCount > 0 && surfaceEl.contains(sel.anchorNode)) {
        savedRange = sel.getRangeAt(0).cloneRange();
        var anchorEl = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
        var existing = anchorEl && anchorEl.closest ? anchorEl.closest('a') : null;
        if (existing && surfaceEl.contains(existing)) {
          editingAnchor = existing;
          linkTextInput.value = existing.textContent || '';
          linkUrlInput.value = existing.getAttribute('href') || '';
        } else {
          linkTextInput.value = sel.toString() || '';
          linkUrlInput.value = '';
        }
      } else {
        savedRange = null;
        linkTextInput.value = '';
        linkUrlInput.value = '';
      }
      linkBarEl.hidden = false;
      (linkTextInput.value && !linkUrlInput.value ? linkUrlInput : (linkUrlInput.value ? linkUrlInput : linkTextInput)).focus();
    }

    function closeLinkPopover(restoreFocus) {
      linkBarEl.hidden = true;
      editingAnchor = null;
      if (restoreFocus && !readOnly) {
        surfaceEl.focus();
        if (savedRange) {
          var sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(savedRange);
          }
        }
      }
    }

    function applyLinkFromPopover() {
      var rawUrl = linkUrlInput.value.trim();
      var safeHref = sanitizeLinkHref(rawUrl);
      if (!safeHref) {
        linkUrlInput.setCustomValidity('Enter an http, https, mailto, www., or # link.');
        if (typeof linkUrlInput.reportValidity === 'function') linkUrlInput.reportValidity();
        return;
      }
      linkUrlInput.setCustomValidity('');
      var label = linkTextInput.value.trim() || safeHref;
      var targetAnchor = editingAnchor && surfaceEl.contains(editingAnchor) ? editingAnchor : null;
      closeLinkPopover(true);
      if (targetAnchor) {
        targetAnchor.href = safeHref;
        if (isExternalHttpUrl(safeHref)) {
          targetAnchor.target = '_blank';
          targetAnchor.rel = 'noopener noreferrer';
        } else {
          targetAnchor.removeAttribute('target');
          targetAnchor.removeAttribute('rel');
        }
        targetAnchor.textContent = label;
        placeCaretAtEnd(targetAnchor);
      } else {
        var a = createLinkEl(safeHref, label);
        var sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && surfaceEl.contains(sel.anchorNode)) {
          var r = sel.getRangeAt(0);
          r.deleteContents();
          r.insertNode(a);
          r.setStartAfter(a);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        } else {
          var p = document.createElement('p');
          p.appendChild(a);
          surfaceEl.appendChild(p);
        }
      }
      emitCommit(false);
    }

    function toggleRawMode() {
      if (readOnly) return;
      closeTableMenu(false);
      var rawBtn = toolbarEl.querySelector('[data-cmd="raw"]');
      if (!isRaw) {
        currentMd = htmlToMarkdown(surfaceEl);
        rawEl.value = currentMd;
        isRaw = true;
        rootEl.classList.add('is-raw');
        surfaceEl.hidden = true;
        linkBarEl.hidden = true;
        rawEl.hidden = false;
        if (rawBtn) rawBtn.setAttribute('aria-pressed', 'true');
        rawEl.focus();
      } else {
        currentMd = rawEl.value.replace(/\r\n?/g, '\n');
        isRaw = false;
        rootEl.classList.remove('is-raw');
        rawEl.hidden = true;
        surfaceEl.hidden = false;
        renderIntoSurface(currentMd);
        if (rawBtn) rawBtn.setAttribute('aria-pressed', 'false');
        surfaceEl.focus();
      }
      emitCommit(false);
    }

    function copyCellAlignAttrs(srcCell, dstCell) {
      if (!srcCell || !dstCell || !srcCell.getAttribute) return;
      var da = srcCell.getAttribute('data-align');
      var al = srcCell.getAttribute('align');
      if (da) dstCell.setAttribute('data-align', da);
      if (al) dstCell.setAttribute('align', al);
    }

    function insertRowAt(wrap, rowIdx) {
      if (readOnly || !wrap) return;
      var table = wrap.querySelector('table');
      if (!table) return;
      var headRow = table.querySelector('thead tr');
      var tbody = table.querySelector('tbody');
      if (!headRow || !tbody) return;
      var colCount = headRow.children.length;
      var bodyRows = Array.prototype.slice.call(tbody.children);
      var targetIdx = typeof rowIdx === 'number' && Number.isFinite(rowIdx)
        ? Math.max(0, Math.min(bodyRows.length, rowIdx))
        : bodyRows.length;

      var tr = document.createElement('tr');
      for (var c = 0; c < colCount; c++) {
        var td = document.createElement('td');
        td.contentEditable = 'true';
        copyCellAlignAttrs(headRow.children[c], td);
        td.innerHTML = '<br>';
        tr.appendChild(td);
      }
      tbody.insertBefore(tr, bodyRows[targetIdx] || null);
      hideInsertRail(wrap);
      if (tr.firstElementChild) {
        tr.firstElementChild.focus();
        placeCaretAtStart(tr.firstElementChild);
      }
      emitCommit(false);
    }

    function duplicateRowAt(wrap, rowIdx) {
      if (readOnly || !wrap) return;
      var table = wrap.querySelector('table');
      if (!table) return;
      var tbody = table.querySelector('tbody');
      if (!tbody) return;
      var bodyRows = Array.prototype.slice.call(tbody.children);
      if (rowIdx < 0 || rowIdx >= bodyRows.length) return;
      var srcRow = bodyRows[rowIdx];
      var tr = document.createElement('tr');
      Array.prototype.forEach.call(srcRow.children, function (srcCell) {
        var td = document.createElement('td');
        td.contentEditable = 'true';
        copyCellAlignAttrs(srcCell, td);
        td.innerHTML = srcCell.innerHTML || '<br>';
        tr.appendChild(td);
      });
      tbody.insertBefore(tr, srcRow.nextSibling || null);
      if (tr.firstElementChild) {
        tr.firstElementChild.focus();
        placeCaretAtStart(tr.firstElementChild);
      }
      emitCommit(false);
    }

    function deleteRowAt(wrap, rowIdx) {
      if (readOnly || !wrap) return;
      var table = wrap.querySelector('table');
      if (!table) return;
      var tbody = table.querySelector('tbody');
      if (!tbody) return;
      var bodyRows = Array.prototype.slice.call(tbody.children);
      if (bodyRows.length <= 1 || rowIdx < 0 || rowIdx >= bodyRows.length) return;
      tbody.removeChild(bodyRows[rowIdx]);
      wrap._activeRowIdx = -1;
      hideTableHandles(wrap);
      var remaining = Array.prototype.slice.call(tbody.children);
      var nextRow = remaining[Math.min(rowIdx, remaining.length - 1)];
      if (nextRow && nextRow.firstElementChild) {
        nextRow.firstElementChild.focus();
        placeCaretAtStart(nextRow.firstElementChild);
      }
      emitCommit(false);
    }

    function insertColAt(wrap, colIdx) {
      if (readOnly || !wrap) return;
      var table = wrap.querySelector('table');
      if (!table) return;
      var headRow = table.querySelector('thead tr');
      var tbody = table.querySelector('tbody');
      if (!headRow || !tbody) return;
      var colCount = headRow.children.length;
      var targetIdx = typeof colIdx === 'number' && Number.isFinite(colIdx)
        ? Math.max(0, Math.min(colCount, colIdx))
        : colCount;

      var newTh = document.createElement('th');
      newTh.contentEditable = 'true';
      newTh.textContent = 'Column ' + (colCount + 1);
      headRow.insertBefore(newTh, headRow.children[targetIdx] || null);

      Array.prototype.forEach.call(tbody.children, function (row) {
        var newTd = document.createElement('td');
        newTd.contentEditable = 'true';
        newTd.innerHTML = '<br>';
        row.insertBefore(newTd, row.children[targetIdx] || null);
      });
      hideInsertRail(wrap);
      newTh.focus();
      placeCaretAtEnd(newTh);
      emitCommit(false);
    }

    function duplicateColAt(wrap, colIdx) {
      if (readOnly || !wrap) return;
      var table = wrap.querySelector('table');
      if (!table) return;
      var headRow = table.querySelector('thead tr');
      var tbody = table.querySelector('tbody');
      if (!headRow || !tbody) return;
      var colCount = headRow.children.length;
      if (colIdx < 0 || colIdx >= colCount) return;

      var srcTh = headRow.children[colIdx];
      var newTh = document.createElement('th');
      newTh.contentEditable = 'true';
      copyCellAlignAttrs(srcTh, newTh);
      newTh.innerHTML = srcTh.innerHTML || 'Column';
      headRow.insertBefore(newTh, srcTh.nextSibling || null);

      Array.prototype.forEach.call(tbody.children, function (row) {
        var srcTd = row.children[colIdx];
        var newTd = document.createElement('td');
        newTd.contentEditable = 'true';
        if (srcTd) {
          copyCellAlignAttrs(srcTd, newTd);
          newTd.innerHTML = srcTd.innerHTML || '<br>';
        } else {
          newTd.innerHTML = '<br>';
        }
        row.insertBefore(newTd, srcTd ? srcTd.nextSibling || null : null);
      });

      newTh.focus();
      placeCaretAtEnd(newTh);
      emitCommit(false);
    }

    function deleteColAt(wrap, colIdx) {
      if (readOnly || !wrap) return;
      var table = wrap.querySelector('table');
      if (!table) return;
      var headRow = table.querySelector('thead tr');
      var tbody = table.querySelector('tbody');
      if (!headRow || !tbody) return;
      var colCount = headRow.children.length;
      if (colCount <= 1 || colIdx < 0 || colIdx >= colCount) return;

      if (headRow.children[colIdx]) headRow.removeChild(headRow.children[colIdx]);
      Array.prototype.forEach.call(tbody.children, function (row) {
        if (row.children[colIdx]) row.removeChild(row.children[colIdx]);
      });
      var nextIdx = Math.min(colIdx, headRow.children.length - 1);
      wrap._activeColIdx = nextIdx;
      hideTableHandles(wrap);
      if (headRow.children[nextIdx]) {
        headRow.children[nextIdx].focus();
        placeCaretAtEnd(headRow.children[nextIdx]);
      }
      emitCommit(false);
    }

    function deleteTableWrap(wrap) {
      if (readOnly || !wrap) return;
      closeTableMenu(false);
      if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
      ensureEditableTrailingBlock();
      updateEmptyState();
      if (typeof surfaceEl.focus === 'function') surfaceEl.focus();
      emitCommit(false);
    }

    function buildTableMenuItem(act, label, iconHtml, opts) {
      var o = opts || {};
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'spec-tbl-menu-item' + (o.danger ? ' is-danger' : '');
      btn.setAttribute('role', 'menuitem');
      btn.setAttribute('data-tbl-menu-act', act);
      if (o.disabled) btn.disabled = true;
      btn.innerHTML = iconHtml + '<span>' + escapeHtml(label) + '</span>';
      return btn;
    }

    function openTableMenu(wrap, kind, idx, anchorBtn) {
      if (readOnly || isRaw || !wrap || !wrap._tblMenuEl) return;
      if (
        activeTableMenu &&
        activeTableMenu.wrap === wrap &&
        activeTableMenu.kind === kind &&
        activeTableMenu.idx === idx
      ) {
        closeTableMenu(true);
        return;
      }
      closeTableMenu(false);
      hideInsertRail(wrap);

      var table = wrap.querySelector('table');
      if (!table) return;
      var headRow = table.querySelector('thead tr');
      var tbody = table.querySelector('tbody');
      if (!headRow || !tbody) return;
      var bodyRows = Array.prototype.slice.call(tbody.children);
      var colCount = headRow.children.length;

      var plusIcon = renderIcon('plus', '<path d="M8 3.5v9M3.5 8h9"/>', 14);
      var dupIcon = renderIcon('clipboard', '<rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1"/><path d="M10.5 3H4a1 1 0 0 0-1 1v6.5"/>', 14);
      var trashIcon = renderIcon('trash', '<path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.7 8.2a1 1 0 0 0 1 .8h3.6a1 1 0 0 0 1-.8l.7-8.2"/>', 14);

      var menuEl = wrap._tblMenuEl;
      menuEl.innerHTML = '';

      if (kind === 'row') {
        if (idx < 0 || idx >= bodyRows.length) return;
        bodyRows[idx].classList.add('spec-tbl-row-active');
        var rowSep = document.createElement('div');
        rowSep.className = 'spec-tbl-menu-sep';
        rowSep.setAttribute('role', 'separator');
        menuEl.append(
          buildTableMenuItem('row-insert-above', 'Insert row above', plusIcon),
          buildTableMenuItem('row-insert-below', 'Insert row below', plusIcon),
          buildTableMenuItem('row-dup', 'Duplicate row', dupIcon),
          rowSep,
          buildTableMenuItem('row-del', 'Delete row', trashIcon, { danger: true, disabled: bodyRows.length <= 1 })
        );
      } else {
        if (idx < 0 || idx >= colCount) return;
        if (headRow.children[idx]) headRow.children[idx].classList.add('spec-tbl-col-active');
        bodyRows.forEach(function (tr) {
          if (tr.children[idx]) tr.children[idx].classList.add('spec-tbl-col-active');
        });
        var colSep = document.createElement('div');
        colSep.className = 'spec-tbl-menu-sep';
        colSep.setAttribute('role', 'separator');
        menuEl.append(
          buildTableMenuItem('col-insert-left', 'Insert column left', plusIcon),
          buildTableMenuItem('col-insert-right', 'Insert column right', plusIcon),
          buildTableMenuItem('col-dup', 'Duplicate column', dupIcon),
          colSep,
          buildTableMenuItem('col-del', 'Delete column', trashIcon, { danger: true, disabled: colCount <= 1 }),
          buildTableMenuItem('table-del', 'Delete table', trashIcon, { danger: true })
        );
      }

      if (anchorBtn) anchorBtn.setAttribute('aria-expanded', 'true');
      menuEl.hidden = false;

      var wrapRect = safeRect(wrap);
      var anchorRect = safeRect(anchorBtn);
      if (wrapRect && anchorRect) {
        var menuW = menuEl.offsetWidth || 176;
        var menuH = menuEl.offsetHeight || 168;
        var maxLeft = Math.max(0, (wrap.clientWidth || wrapRect.width) - menuW);
        var left = Math.max(0, Math.min(maxLeft, Math.round(anchorRect.left - wrapRect.left)));
        var vh = (typeof window !== 'undefined' && window.innerHeight) || 720;
        var fitsBelow = anchorRect.bottom + 4 + menuH <= vh - 8;
        var fitsAbove = anchorRect.top - 4 - menuH >= 8;
        var top = !fitsBelow && fitsAbove
          ? Math.round(anchorRect.top - wrapRect.top - menuH - 4)
          : Math.round(anchorRect.bottom - wrapRect.top + 4);
        menuEl.style.left = left + 'px';
        menuEl.style.top = top + 'px';
      }

      activeTableMenu = {
        wrap: wrap,
        kind: kind,
        idx: idx,
        anchorBtn: anchorBtn,
        menuEl: menuEl
      };

      var firstEnabled = Array.prototype.slice.call(menuEl.querySelectorAll('.spec-tbl-menu-item')).find(function (b) {
        return !b.disabled;
      });
      if (firstEnabled && typeof firstEnabled.focus === 'function') {
        firstEnabled.focus();
      }
    }

    function handleTableMenuAction(btn) {
      if (readOnly || !activeTableMenu) return;
      if (btn.disabled) return;
      var act = btn.getAttribute('data-tbl-menu-act');
      var wrap = activeTableMenu.wrap;
      var idx = activeTableMenu.idx;
      closeTableMenu(false);

      if (act === 'row-insert-above') insertRowAt(wrap, idx);
      else if (act === 'row-insert-below') insertRowAt(wrap, idx + 1);
      else if (act === 'row-dup') duplicateRowAt(wrap, idx);
      else if (act === 'row-del') deleteRowAt(wrap, idx);
      else if (act === 'col-insert-left') insertColAt(wrap, idx);
      else if (act === 'col-insert-right') insertColAt(wrap, idx + 1);
      else if (act === 'col-dup') duplicateColAt(wrap, idx);
      else if (act === 'col-del') deleteColAt(wrap, idx);
      else if (act === 'table-del') deleteTableWrap(wrap);
    }

    function handleInsertButton(btn) {
      if (readOnly || !btn) return;
      var wrap = btn.closest('.spec-ed-table-wrap');
      if (!wrap) return;
      var kind = btn.getAttribute('data-tbl-insert');
      var rawIdx = btn.getAttribute('data-tbl-index');
      var idx = rawIdx != null && rawIdx !== '' ? parseInt(rawIdx, 10) : NaN;
      if (kind === 'row') insertRowAt(wrap, idx);
      else if (kind === 'col') insertColAt(wrap, idx);
    }

    function replaceTextMatchWithLink(textNode, matchStart, matchEnd, safeHref, label, trailingText, caretOffset) {
      var parent = textNode.parentNode;
      if (!parent) return null;
      var beforeText = textNode.textContent.slice(0, matchStart);
      var afterText = trailingText + textNode.textContent.slice(matchEnd);
      var a = createLinkEl(safeHref, label);
      var frag = document.createDocumentFragment();
      if (beforeText) frag.appendChild(document.createTextNode(beforeText));
      frag.appendChild(a);
      var afterNode = document.createTextNode(afterText || '\u200B');
      frag.appendChild(afterNode);
      parent.replaceChild(frag, textNode);
      var pos = trailingText ? trailingText.length : (afterText ? 0 : 1);
      if (typeof caretOffset === 'number') pos = Math.max(0, Math.min(afterNode.textContent.length, caretOffset));
      if (typeof document.createRange === 'function') {
        var r = document.createRange();
        r.setStart(afterNode, pos);
        r.collapse(true);
        var sel = window.getSelection();
        if (sel) {
          sel.removeAllRanges();
          sel.addRange(r);
        }
      }
      return { node: afterNode, offset: pos };
    }

    function tryLiveTypingTrigger() {
      var sel = window.getSelection();
      if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return false;
      var range = sel.getRangeAt(0);
      var node = range.startContainer;
      if (!node || node.nodeType !== 3 || !surfaceEl.contains(node)) return false;
      var el = node.parentElement;
      if (!el || el.closest('code') || el.closest('pre')) return false;

      var beforeCaret = node.textContent.slice(0, range.startOffset);
      if (!el.closest('a')) {
        var converted = false;
        while (beforeCaret) {
          var mdRe = /\[([^\[\]\r\n]+)\]\(((?:[^()\s\r\n]|\([^()\r\n]*\))+)\)/g;
          var mdPick = null;
          var mdM;
          while ((mdM = mdRe.exec(beforeCaret)) !== null) {
            var safeMd = sanitizeLinkHref(mdM[2]);
            if (safeMd) {
              mdPick = { index: mdM.index, end: mdM.index + mdM[0].length, href: safeMd, label: mdM[1], trail: '' };
              break;
            }
          }
          var webRe = /(^|[\s(])((?:https?:\/\/|www\.)[^\s<>"'\u00A0]+)([\s\u00A0])/g;
          var webPick = null;
          var webM;
          while ((webM = webRe.exec(beforeCaret)) !== null) {
            var parts = splitUrlTrailing(webM[2]);
            var safeWeb = sanitizeLinkHref(parts.url);
            if (safeWeb) {
              var uStart = webM.index + webM[1].length;
              var uEnd = webM.index + webM[0].length;
              webPick = { index: uStart, end: uEnd, href: safeWeb, label: parts.url, trail: parts.trail + webM[3] };
              break;
            }
          }
          var pick = mdPick && webPick ? (mdPick.index <= webPick.index ? mdPick : webPick) : (mdPick || webPick);
          if (!pick) break;
          var remainingBefore = beforeCaret.slice(pick.end);
          var nextPos = pick.trail.length + remainingBefore.length;
          var res = replaceTextMatchWithLink(node, pick.index, pick.end, pick.href, pick.label, pick.trail, nextPos);
          if (!res) break;
          converted = true;
          node = res.node;
          beforeCaret = node.textContent.slice(0, res.offset);
        }
        if (converted) return true;
      }

      if (el.closest('.spec-ed-table-wrap')) return false;

      var block = el.closest('p, div, li');
      if (!block || block === surfaceEl) return false;
      // Verify no preceding sibling text in the same block (except checkbox inside li)
      if (block.tagName === 'LI') {
        if (!hasClass(block, 'spec-md-task')) {
          var taskTrig = beforeCaret.match(/^\[([ xX]?)\][\s\u00A0]$/);
          if (taskTrig) {
            var checked = taskTrig[1].toLowerCase() === 'x';
            var restAfterTask = node.textContent.slice(range.startOffset);
            block.className = 'spec-md-task' + (checked ? ' is-done' : '');
            block.innerHTML =
              '<input type="checkbox" class="spec-md-check"' + (checked ? ' checked' : '') + ' aria-label="Toggle task">' +
              '<span>' + (restAfterTask ? escapeHtml(restAfterTask) : '<br>') + '</span>';
            placeCaretAtStart(block.querySelector('span'));
            return true;
          }
        }
        return false;
      }

      if (node.previousSibling) return false;
      var rest = node.textContent.slice(range.startOffset);

      var hMatch = beforeCaret.match(/^(#{1,4})[\s\u00A0]$/);
      if (hMatch) {
        var depth = hMatch[1].length <= 2 ? 2 : hMatch[1].length;
        var hEl = document.createElement('h' + depth);
        hEl.innerHTML = rest ? escapeHtml(rest) : '<br>';
        block.parentNode.replaceChild(hEl, block);
        placeCaretAtStart(hEl);
        return true;
      }

      if (/^[-*][\s\u00A0]$/.test(beforeCaret)) {
        var ul = document.createElement('ul');
        var li = createListItemEl(false, rest ? escapeHtml(rest) : '');
        ul.appendChild(li);
        block.parentNode.replaceChild(ul, block);
        placeCaretAtStart(li);
        return true;
      }

      if (/^1\.[\s\u00A0]$/.test(beforeCaret)) {
        var ol = document.createElement('ol');
        var oli = createListItemEl(false, rest ? escapeHtml(rest) : '');
        ol.appendChild(oli);
        block.parentNode.replaceChild(ol, block);
        placeCaretAtStart(oli);
        return true;
      }

      var taskLineMatch = beforeCaret.match(/^-\s+\[([ xX]?)\][\s\u00A0]$/);
      if (taskLineMatch) {
        var isChecked = taskLineMatch[1].toLowerCase() === 'x';
        var tul = document.createElement('ul');
        var tli = createListItemEl(true, rest ? escapeHtml(rest) : '');
        if (isChecked) {
          tli.classList.add('is-done');
          tli.querySelector('input').checked = true;
        }
        tul.appendChild(tli);
        block.parentNode.replaceChild(tul, block);
        placeCaretAtStart(tli.querySelector('span'));
        return true;
      }

      if (/^>[\s\u00A0]$/.test(beforeCaret)) {
        var bq = document.createElement('blockquote');
        bq.innerHTML = rest ? escapeHtml(rest) : '<br>';
        block.parentNode.replaceChild(bq, block);
        placeCaretAtStart(bq);
        return true;
      }

      return false;
    }

    function indentListItem(li, outdent) {
      var parentList = li.parentElement;
      if (!parentList || (parentList.tagName !== 'UL' && parentList.tagName !== 'OL')) return;
      if (!outdent) {
        var prevLi = li.previousElementSibling;
        if (!prevLi || prevLi.tagName !== 'LI') return;
        var subTag = parentList.tagName.toLowerCase();
        var subList = prevLi.querySelector(':scope > ' + subTag);
        if (!subList) {
          subList = document.createElement(subTag);
          prevLi.appendChild(subList);
        }
        subList.appendChild(li);
        placeCaretAtEnd(li.querySelector('span') || li);
      } else {
        var ownerLi = parentList.parentElement;
        if (!ownerLi || ownerLi.tagName !== 'LI') return;
        var grandList = ownerLi.parentElement;
        if (!grandList) return;
        grandList.insertBefore(li, ownerLi.nextSibling);
        if (!parentList.children.length) parentList.parentNode.removeChild(parentList);
        placeCaretAtEnd(li.querySelector('span') || li);
      }
      emitCommit(false);
    }

    function cycleHeadingBlock() {
      if (readOnly || isRaw) return;
      ensureEditableBlock();
      var block = findClosestBlock(getCaretNode());
      if (!block || !block.parentNode || block.classList.contains('spec-ed-table-wrap')) return;
      var tag = block.tagName;
      var nextTag = tag === 'H2' ? 'h3' : tag === 'H3' ? 'h4' : tag === 'H4' ? 'p' : 'h2';
      var nextEl = document.createElement(nextTag);
      while (block.firstChild) nextEl.appendChild(block.firstChild);
      if (!nextEl.firstChild) nextEl.innerHTML = '<br>';
      block.parentNode.replaceChild(nextEl, block);
      placeCaretAtEnd(nextEl);
      emitCommit(false);
    }

    /* --- Event Wiring --- */

    listen(toolbarEl, 'mousedown', function (e) {
      e.preventDefault();
    });

    listen(toolbarEl, 'click', function (e) {
      var btn = e.target.closest('button[data-cmd]');
      if (!btn || readOnly) return;
      var cmd = btn.getAttribute('data-cmd');
      if (cmd === 'heading') cycleHeadingBlock();
      else if (cmd === 'bold') toggleInlineFormat('strong');
      else if (cmd === 'italic') toggleInlineFormat('em');
      else if (cmd === 'code') toggleInlineFormat('code');
      else if (cmd === 'link') openLinkPopover();
      else if (cmd === 'ul') convertCurrentBlockToList('ul');
      else if (cmd === 'ol') convertCurrentBlockToList('ol');
      else if (cmd === 'task') convertCurrentBlockToList('task');
      else if (cmd === 'table') insertTableAtCursor();
      else if (cmd === 'raw') toggleRawMode();
    });

    listen(linkApplyBtn, 'click', applyLinkFromPopover);
    listen(linkCancelBtn, 'click', function () { closeLinkPopover(true); });
    listen(linkBarEl, 'keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyLinkFromPopover();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeLinkPopover(true);
      }
    });

    listen(surfaceEl, 'focusin', function (e) {
      rootEl.classList.add('is-focused');
      var cell = e.target.closest ? e.target.closest('th, td') : null;
      if (cell) {
        var wrap = cell.closest('.spec-ed-table-wrap');
        var info = getCellIndexInfo(cell);
        if (wrap && info) {
          surfaceEl.querySelectorAll('.spec-ed-cell-active').forEach(function (c) {
            c.classList.remove('spec-ed-cell-active');
          });
          cell.classList.add('spec-ed-cell-active');
          wrap._activeRowIdx = info.rowIdx;
          wrap._activeColIdx = info.colIdx;
          if (!readOnly && !isRaw) {
            if (info.inHead) {
              positionColHandle(wrap, info.colIdx);
              if (wrap._tblRowHandle) wrap._tblRowHandle.hidden = true;
            } else {
              var bodyRows = Array.prototype.slice.call(info.table.querySelectorAll('tbody tr'));
              var bodyIdx = bodyRows.indexOf(info.tr);
              if (bodyIdx >= 0) positionRowHandle(wrap, bodyIdx);
              if (wrap._tblColHandle) wrap._tblColHandle.hidden = true;
            }
          }
        }
      }
    });

    listen(rootEl, 'focusin', function () {
      rootEl.classList.add('is-focused');
    });

    listen(rootEl, 'focusout', function (e) {
      var nextTarget = e.relatedTarget;
      if (!nextTarget || !rootEl.contains(nextTarget)) {
        closeTableMenu(false);
        Array.prototype.forEach.call(surfaceEl.querySelectorAll('.spec-ed-table-wrap'), function (w) {
          hideInsertRail(w);
          hideTableHandles(w);
        });
        rootEl.classList.remove('is-focused');
        surfaceEl.querySelectorAll('.spec-ed-cell-active').forEach(function (c) { c.classList.remove('spec-ed-cell-active'); });
        if (!readOnly) emitCommit(false);
      }
    });

    if (typeof document !== 'undefined') {
      listen(document, 'mousedown', function (e) {
        // A click outside this editor always drops focus from it, even when the click target blocks default focus change
        var ae = document.activeElement;
        if (ae && ae !== document.body && rootEl.contains(ae) && !rootEl.contains(e.target)
            && !(activeTableMenu && activeTableMenu.menuEl.contains(e.target))) {
          ae.blur();
        }
        if (!activeTableMenu) return;
        var t = e.target;
        if (t && (activeTableMenu.menuEl.contains(t) || activeTableMenu.anchorBtn === t || (activeTableMenu.anchorBtn.contains && activeTableMenu.anchorBtn.contains(t)))) {
          return;
        }
        closeTableMenu(false);
      });

      listen(document, 'keydown', function (e) {
        if (!activeTableMenu) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeTableMenu(true);
        }
      }, true);
    }

    listen(surfaceEl, 'change', function (e) {
      var target = e.target;
      if (!target || !hasClass(target, 'spec-md-check')) return;
      var li = target.closest('li');
      if (li) li.classList.toggle('is-done', Boolean(target.checked));
      if (!readOnly) emitCommit(true);
    });

    listen(surfaceEl, 'mousedown', function (e) {
      if (e.target && e.target.closest && e.target.closest('[data-ed-chrome="1"]')) {
        e.preventDefault();
      }
    });

    listen(surfaceEl, 'click', function (e) {
      var menuItem = e.target.closest ? e.target.closest('.spec-tbl-menu-item') : null;
      if (menuItem) {
        e.preventDefault();
        handleTableMenuAction(menuItem);
        return;
      }

      var rowHandle = e.target.closest ? e.target.closest('.spec-tbl-row-grip') : null;
      if (rowHandle) {
        e.preventDefault();
        var rWrap = rowHandle.closest('.spec-ed-table-wrap');
        if (rWrap) {
          var rIdx = rWrap._handleRowIdx >= 0
            ? rWrap._handleRowIdx
            : (rWrap._activeRowIdx >= 1 ? rWrap._activeRowIdx - 1 : 0);
          openTableMenu(rWrap, 'row', rIdx, rowHandle);
        }
        return;
      }

      var colHandle = e.target.closest ? e.target.closest('.spec-tbl-col-grip') : null;
      if (colHandle) {
        e.preventDefault();
        var cWrap = colHandle.closest('.spec-ed-table-wrap');
        if (cWrap) {
          var cIdx = cWrap._handleColIdx >= 0
            ? cWrap._handleColIdx
            : (cWrap._activeColIdx >= 0 ? cWrap._activeColIdx : 0);
          openTableMenu(cWrap, 'col', cIdx, colHandle);
        }
        return;
      }

      var insBtn = e.target.closest ? e.target.closest('.spec-tbl-insert-btn') : null;
      if (insBtn) {
        e.preventDefault();
        handleInsertButton(insBtn);
        return;
      }

      var insLine = e.target.closest ? e.target.closest('.spec-tbl-insert-line') : null;
      if (insLine) {
        e.preventDefault();
        var lWrap = insLine.closest('.spec-ed-table-wrap');
        if (lWrap && lWrap._tblInsertBtn && !lWrap._tblInsertBtn.hidden) {
          handleInsertButton(lWrap._tblInsertBtn);
        }
        return;
      }

      var anchor = e.target.closest ? e.target.closest('a') : null;
      if (anchor) {
        var safeAnchorHref = sanitizeLinkHref(anchor.getAttribute('href') || '');
        if (!readOnly) {
          e.preventDefault();
          if (safeAnchorHref) openSafeHref(safeAnchorHref);
        } else if (!safeAnchorHref) {
          e.preventDefault();
        }
      }
    });

    listen(surfaceEl, 'paste', function (e) {
      if (readOnly || !e.clipboardData) return;
      var plain = e.clipboardData.getData ? (e.clipboardData.getData('text/plain') || '') : '';
      var html = e.clipboardData.getData ? (e.clipboardData.getData('text/html') || '') : '';
      var sel = window.getSelection();
      if (!sel || sel.rangeCount === 0 || !surfaceEl.contains(sel.anchorNode)) return;
      var trimmedPlain = plain.trim();

      if (!sel.isCollapsed && trimmedPlain && !/\s/.test(trimmedPlain)) {
        var selHref = sanitizeLinkHref(trimmedPlain);
        if (selHref) {
          e.preventDefault();
          var a = createLinkEl(selHref, sel.toString());
          var rSel = sel.getRangeAt(0);
          rSel.deleteContents();
          rSel.insertNode(a);
          rSel.setStartAfter(a);
          rSel.collapse(true);
          sel.removeAllRanges();
          sel.addRange(rSel);
          updateEmptyState();
          emitCommit(false);
          return;
        }
      }

      var hasPlainLink = /\[([^\]]+)\]\(((?:[^()\r\n]|\([^()\r\n]*\))+)\)|(?:https?:\/\/|www\.)[^\s<>]+/i.test(plain);
      var insertHtml = '';
      if (hasPlainLink && (!html || !/<a\b/i.test(html))) {
        insertHtml = sanitizeHtml(renderInline(plain, { allowLineBreaks: true }));
      } else if (html) {
        insertHtml = sanitizeHtml(html);
      }
      if (!insertHtml) return;
      e.preventDefault();
      var range = sel.getRangeAt(0);
      range.deleteContents();
      var temp = document.createElement('div');
      setSafeHtml(temp, insertHtml);
      var frag = document.createDocumentFragment();
      var lastNode = null;
      while (temp.firstChild) {
        lastNode = temp.firstChild;
        frag.appendChild(lastNode);
      }
      if (lastNode) {
        range.insertNode(frag);
        range.setStartAfter(lastNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
      updateEmptyState();
      emitCommit(false);
    });

    listen(surfaceEl, 'input', function () {
      if (readOnly) return;
      tryLiveTypingTrigger();
      updateEmptyState();
      emitChange();
    });

    listen(surfaceEl, 'keydown', function (e) {
      if (readOnly) return;

      if (activeTableMenu) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeTableMenu(true);
          return;
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
          var items = Array.prototype.slice.call(activeTableMenu.menuEl.querySelectorAll('.spec-tbl-menu-item')).filter(function (b) {
            return !b.disabled;
          });
          if (items.length) {
            e.preventDefault();
            var activeEl = typeof document !== 'undefined' ? document.activeElement : null;
            var curIdx = items.indexOf(activeEl);
            var nextIdx = 0;
            if (e.key === 'ArrowDown') nextIdx = curIdx >= 0 ? (curIdx + 1) % items.length : 0;
            else if (e.key === 'ArrowUp') nextIdx = curIdx >= 0 ? (curIdx - 1 + items.length) % items.length : items.length - 1;
            else if (e.key === 'End') nextIdx = items.length - 1;
            if (typeof items[nextIdx].focus === 'function') items[nextIdx].focus();
          }
          return;
        }
      }

      var mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey) {
        var k = e.key.toLowerCase();
        if (k === 'b') { e.preventDefault(); toggleInlineFormat('strong'); return; }
        if (k === 'i') { e.preventDefault(); toggleInlineFormat('em'); return; }
        if (k === 'e') { e.preventDefault(); toggleInlineFormat('code'); return; }
        if (k === 'k') { e.preventDefault(); openLinkPopover(); return; }
      }

      var sel = window.getSelection();
      var anchorEl = sel && sel.anchorNode
        ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)
        : null;

      // Table cell navigation & Enter handling
      var cell = anchorEl ? anchorEl.closest('th, td') : null;
      if (cell && surfaceEl.contains(cell)) {
        if (e.key === 'Tab') {
          e.preventDefault();
          var info = getCellIndexInfo(cell);
          if (!info) return;
          var flatCells = Array.prototype.slice.call(info.table.querySelectorAll('th, td'));
          var pos = flatCells.indexOf(cell);
          var nextPos = e.shiftKey ? pos - 1 : pos + 1;
          if (nextPos >= 0 && nextPos < flatCells.length) {
            flatCells[nextPos].focus();
            placeCaretAtEnd(flatCells[nextPos]);
          }
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          if (sel && sel.rangeCount > 0) {
            var r = sel.getRangeAt(0);
            r.deleteContents();
            var br = document.createElement('br');
            r.insertNode(br);
            r.setStartAfter(br);
            r.collapse(true);
            sel.removeAllRanges();
            sel.addRange(r);
            emitChange();
          }
          return;
        }
        return;
      }

      // List Tab / Shift+Tab and Enter handling
      var li = anchorEl ? anchorEl.closest('li') : null;
      if (li && surfaceEl.contains(li)) {
        if (e.key === 'Tab') {
          e.preventDefault();
          indentListItem(li, e.shiftKey);
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey && hasClass(li, 'spec-md-task')) {
          e.preventDefault();
          var span = li.querySelector('span');
          var textVal = String((span ? span.textContent : li.textContent) || '').replace(/\u200B/g, '').trim();
          var parentList = li.parentElement;
          if (!textVal && parentList) {
            var exitP = document.createElement('p');
            exitP.innerHTML = '<br>';
            parentList.parentNode.insertBefore(exitP, parentList.nextSibling);
            parentList.removeChild(li);
            if (!parentList.children.length) parentList.parentNode.removeChild(parentList);
            placeCaretAtStart(exitP);
          } else {
            var nextTask = createListItemEl(true, '');
            li.parentNode.insertBefore(nextTask, li.nextSibling);
            placeCaretAtStart(nextTask.querySelector('span'));
          }
          emitCommit(false);
        }
      }
    });

    listen(rawEl, 'input', function () {
      if (readOnly) return;
      emitChange();
    });

    renderIntoSurface(currentMd);

    return {
      getMarkdown: function () {
        if (destroyed) return currentMd;
        if (isRaw) return rawEl.value.replace(/\r\n?/g, '\n');
        if (readOnly) return currentMd;
        currentMd = htmlToMarkdown(surfaceEl);
        return currentMd;
      },
      setMarkdown: function (md) {
        if (destroyed) return;
        currentMd = String(md == null ? '' : md).replace(/\r\n?/g, '\n');
        lastCommittedMd = currentMd;
        if (isRaw) {
          rawEl.value = currentMd;
        } else {
          renderIntoSurface(currentMd);
        }
      },
      setReadOnly: function (ro) {
        if (destroyed) return;
        readOnly = Boolean(ro);
        rootEl.dataset.readonly = String(readOnly);
        if (readOnly && isRaw) {
          currentMd = rawEl.value.replace(/\r\n?/g, '\n');
          isRaw = false;
          rawEl.hidden = true;
          surfaceEl.hidden = false;
          var rawBtn = toolbarEl.querySelector('[data-cmd="raw"]');
          if (rawBtn) rawBtn.setAttribute('aria-pressed', 'false');
        }
        toolbarEl.hidden = readOnly;
        if (readOnly) {
          linkBarEl.hidden = true;
          closeTableMenu(false);
        }
        surfaceEl.contentEditable = readOnly ? 'false' : 'true';
        renderIntoSurface(currentMd);
      },
      focus: function () {
        if (destroyed || readOnly) return;
        if (isRaw) {
          rawEl.focus();
        } else {
          surfaceEl.focus();
          var sel = window.getSelection();
          if (sel && (!sel.anchorNode || !surfaceEl.contains(sel.anchorNode))) {
            placeCaretAtEnd(surfaceEl.lastElementChild || surfaceEl);
          }
        }
      },
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        closeTableMenu(false);
        while (cleanups.length) {
          try {
            cleanups.pop()();
          } catch (_e) {
            // ignore cleanup errors
          }
        }
        container.innerHTML = '';
      }
    };
  }

  return {
    ALLOWED_ELEMENTS: ALLOWED_ELEMENTS.slice(),
    ALLOWED_ATTRIBUTES: ALLOWED_ATTRIBUTES.slice(),
    sanitizeLinkHref: sanitizeLinkHref,
    sanitizeHtml: sanitizeHtml,
    setSafeHtml: setSafeHtml,
    renderMarkdown: renderMarkdown,
    parseMarkdownBlocks: parseMarkdownBlocks,
    serializeTableMarkdown: serializeTableMarkdown,
    htmlToMarkdown: htmlToMarkdown,
    mount: mount
  };
})();

if (typeof window !== 'undefined') window.FlowchartSpecEditor = FlowchartSpecEditor;
if (typeof globalThis !== 'undefined') globalThis.FlowchartSpecEditor = FlowchartSpecEditor;
if (typeof module !== 'undefined' && module.exports) module.exports = FlowchartSpecEditor;
