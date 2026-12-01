(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.AcuPrivateNotes = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_KEY = 'acu_bot2.private_notes.v1';
  const SCHEMA_VERSION = 1;
  const MAX_NOTE_LENGTH = 20000;
  const MAX_NOTES_COUNT = 200;
  const MAX_STORAGE_BYTES = 1024 * 1024; // 1 MB UTF-8 JSON payload limit

  const ERROR_CODES = Object.freeze({
    VALIDATION_EMPTY: 'VALIDATION_EMPTY',
    VALIDATION_TOO_LONG: 'VALIDATION_TOO_LONG',
    NOTES_LIMIT_REACHED: 'NOTES_LIMIT_REACHED',
    STORAGE_LIMIT_REACHED: 'STORAGE_LIMIT_REACHED',
    STORAGE_UNAVAILABLE: 'STORAGE_UNAVAILABLE',
    QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
    WRITE_FAILED: 'WRITE_FAILED',
    CORRUPT_DATA: 'CORRUPT_DATA',
    NOT_FOUND: 'NOT_FOUND',
    RESET_NOT_CONFIRMED: 'RESET_NOT_CONFIRMED'
  });

  const DANGEROUS_BLOCK_TAGS = [
    'script',
    'style',
    'iframe',
    'object',
    'embed',
    'svg',
    'math',
    'noscript',
    'template',
    'head',
    'title'
  ];

  const BLOCK_BREAK_TAGS = new Set([
    'div',
    'p',
    'li',
    'tr',
    'blockquote',
    'pre',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6'
  ]);

  const CURATED_SWATCHES = Object.freeze([
    // Row 1: 9 pastel swatches
    { id: 'pastel-gray', label: '柔和灰', row: 'pastel', lightBg: '#F1F5F9', lightText: '#1E293B', darkBg: '#334155', darkText: '#F1F5F9' },
    { id: 'pastel-rose', label: '柔和玫瑰', row: 'pastel', lightBg: '#FFE4E6', lightText: '#881337', darkBg: '#4C1D24', darkText: '#FFE4E6' },
    { id: 'pastel-orange', label: '柔和橘', row: 'pastel', lightBg: '#FFEDD5', lightText: '#7C2D12', darkBg: '#431407', darkText: '#FFEDD5' },
    { id: 'pastel-amber', label: '柔和琥珀', row: 'pastel', lightBg: '#FEF3C7', lightText: '#78350F', darkBg: '#451A03', darkText: '#FEF3C7' },
    { id: 'pastel-lime', label: '柔和萊姆', row: 'pastel', lightBg: '#ECFCCB', lightText: '#365314', darkBg: '#1A2E05', darkText: '#ECFCCB' },
    { id: 'pastel-emerald', label: '柔和翠綠', row: 'pastel', lightBg: '#D1FAE5', lightText: '#064E3B', darkBg: '#064E3B', darkText: '#D1FAE5' },
    { id: 'pastel-sky', label: '柔和天藍', row: 'pastel', lightBg: '#E0F2FE', lightText: '#0C4A6E', darkBg: '#0C4A6E', darkText: '#E0F2FE' },
    { id: 'pastel-indigo', label: '柔和靛藍', row: 'pastel', lightBg: '#E0E7FF', lightText: '#312E81', darkBg: '#312E81', darkText: '#E0E7FF' },
    { id: 'pastel-purple', label: '柔和紫', row: 'pastel', lightBg: '#F3E8FF', lightText: '#581C87', darkBg: '#3B0764', darkText: '#F3E8FF' },
    // Row 2: 9 vivid swatches (white text #FFFFFF)
    { id: 'vivid-slate', label: '深岩灰', row: 'vivid', lightBg: '#475569', lightText: '#FFFFFF', darkBg: '#475569', darkText: '#FFFFFF' },
    { id: 'vivid-crimson', label: '緋紅', row: 'vivid', lightBg: '#DC2626', lightText: '#FFFFFF', darkBg: '#DC2626', darkText: '#FFFFFF' },
    { id: 'vivid-orange', label: '亮橘', row: 'vivid', lightBg: '#EA580C', lightText: '#FFFFFF', darkBg: '#EA580C', darkText: '#FFFFFF' },
    { id: 'vivid-amber', label: '琥珀金', row: 'vivid', lightBg: '#D97706', lightText: '#FFFFFF', darkBg: '#D97706', darkText: '#FFFFFF' },
    { id: 'vivid-emerald', label: '翠綠', row: 'vivid', lightBg: '#059669', lightText: '#FFFFFF', darkBg: '#059669', darkText: '#FFFFFF' },
    { id: 'vivid-teal', label: '藍綠', row: 'vivid', lightBg: '#0D9488', lightText: '#FFFFFF', darkBg: '#0D9488', darkText: '#FFFFFF' },
    { id: 'vivid-blue', label: '寶藍', row: 'vivid', lightBg: '#2563EB', lightText: '#FFFFFF', darkBg: '#2563EB', darkText: '#FFFFFF' },
    { id: 'vivid-indigo', label: '靛藍', row: 'vivid', lightBg: '#4F46E5', lightText: '#FFFFFF', darkBg: '#4F46E5', darkText: '#FFFFFF' },
    { id: 'vivid-purple', label: '亮紫', row: 'vivid', lightBg: '#9333EA', lightText: '#FFFFFF', darkBg: '#9333EA', darkText: '#FFFFFF' }
  ]);

  const VALID_SWATCH_IDS = new Set(CURATED_SWATCHES.map(function (s) { return s.id; }));

  function extractValidSwatchId(attrString) {
    if (typeof attrString !== 'string' || !attrString) return null;
    const m = attrString.match(/\bdata-bg\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
    if (!m) return null;
    const candidate = (m[1] || m[2] || m[3] || '').trim();
    return VALID_SWATCH_IDS.has(candidate) ? candidate : null;
  }

  function decodeBasicEntities(str) {
    return str
      .replace(/&nbsp;/gi, ' ')
      .replace(/&#160;/gi, ' ')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&#x27;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&amp;/gi, '&');
  }

  function escapeHtmlText(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function stripDangerousBlocks(input) {
    let result = input;
    let prev;
    do {
      prev = result;
      result = result.replace(/<!--[\s\S]*?-->/g, '');
      for (let i = 0; i < DANGEROUS_BLOCK_TAGS.length; i++) {
        const tag = DANGEROUS_BLOCK_TAGS[i];
        const pairedRe = new RegExp('<' + tag + '\\b[^>]*>[\\s\\S]*?<\\/' + tag + '\\s*>', 'gi');
        result = result.replace(pairedRe, '');
      }
    } while (result !== prev);

    // Strip any unclosed dangerous block tags through end of string
    for (let i = 0; i < DANGEROUS_BLOCK_TAGS.length; i++) {
      const tag = DANGEROUS_BLOCK_TAGS[i];
      const unclosedRe = new RegExp('<' + tag + '\\b[^>]*>[\\s\\S]*$', 'gi');
      result = result.replace(unclosedRe, '');
    }

    return result;
  }

  /**
   * Whitelist HTML sanitizer for private & shared notes.
   * Allowed tags ONLY: <strong> (normalized from <b>/<strong>), <u>, <br>, and <mark data-bg="<swatchId>"> (18 curated swatches).
   * Strips ALL other HTML attributes and all other tags; strips script/style/iframe/etc. with inner content.
   */
  function sanitizeNoteHtml(raw) {
    if (typeof raw !== 'string' || raw.length === 0) {
      return '';
    }

    let cleaned = raw.replace(/\r\n?/g, '\n');
    cleaned = stripDangerousBlocks(cleaned);

    const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)([^>]*)>/g;
    const output = [];
    const openStack = [];
    let lastIndex = 0;
    let match;

    function pushText(segment) {
      if (!segment) return;
      const decoded = decodeBasicEntities(segment);
      const escaped = escapeHtmlText(decoded).replace(/\n/g, '<br>');
      output.push(escaped);
    }

    function openFormatTag(tagName, bgId) {
      for (let i = 0; i < openStack.length; i++) {
        if (openStack[i].tag === tagName) {
          return;
        }
      }
      if (tagName === 'mark') {
        if (!bgId || !VALID_SWATCH_IDS.has(bgId)) {
          return;
        }
        openStack.push({ tag: 'mark', bg: bgId });
        output.push('<mark data-bg="' + bgId + '">');
      } else {
        openStack.push({ tag: tagName });
        output.push('<' + tagName + '>');
      }
    }

    function closeFormatTag(tagName) {
      let idx = -1;
      for (let i = openStack.length - 1; i >= 0; i--) {
        if (openStack[i].tag === tagName) {
          idx = i;
          break;
        }
      }
      if (idx === -1) {
        return;
      }
      const toReopen = [];
      for (let i = openStack.length - 1; i > idx; i--) {
        const entry = openStack.pop();
        output.push('</' + entry.tag + '>');
        toReopen.unshift(entry);
      }
      const closed = openStack.pop();
      output.push('</' + closed.tag + '>');
      for (let i = 0; i < toReopen.length; i++) {
        const entry = toReopen[i];
        openStack.push(entry);
        if (entry.tag === 'mark') {
          output.push('<mark data-bg="' + entry.bg + '">');
        } else {
          output.push('<' + entry.tag + '>');
        }
      }
    }

    while ((match = tokenRe.exec(cleaned)) !== null) {
      if (match.index > lastIndex) {
        pushText(cleaned.slice(lastIndex, match.index));
      }

      const isClosing = match[1] === '/';
      const tagName = match[2].toLowerCase();

      if (tagName === 'b' || tagName === 'strong') {
        if (isClosing) {
          closeFormatTag('strong');
        } else {
          openFormatTag('strong');
        }
      } else if (tagName === 'u') {
        if (isClosing) {
          closeFormatTag('u');
        } else {
          openFormatTag('u');
        }
      } else if (tagName === 'mark') {
        if (isClosing) {
          closeFormatTag('mark');
        } else {
          const swatchId = extractValidSwatchId(match[3] || '');
          if (swatchId) {
            openFormatTag('mark', swatchId);
          }
        }
      } else if (tagName === 'br') {
        if (!isClosing) {
          output.push('<br>');
        }
      } else if (BLOCK_BREAK_TAGS.has(tagName)) {
        if (isClosing) {
          output.push('<br>');
        }
      }
      // All other tags and ALL attributes are discarded.

      lastIndex = tokenRe.lastIndex;
    }

    if (lastIndex < cleaned.length) {
      pushText(cleaned.slice(lastIndex));
    }

    while (openStack.length > 0) {
      const entry = openStack.pop();
      output.push('</' + entry.tag + '>');
    }

    let html = output.join('');

    // Remove empty formatting pairs repeatedly
    let prevHtml;
    do {
      prevHtml = html;
      html = html
        .replace(/<strong><\/strong>/g, '')
        .replace(/<u><\/u>/g, '')
        .replace(/<mark data-bg="[a-z0-9-]+"><\/mark>/g, '');
    } while (html !== prevHtml);

    // Trim trailing bare line breaks introduced by block closing tags
    html = html.replace(/(?:<br>)+$/g, function () {
      return '';
    });

    return html;
  }

  /**
   * Extract plain text from sanitized HTML for blank/whitespace validation and previews.
   */
  function extractPlainText(html) {
    const safe = sanitizeNoteHtml(html);
    const withNewlines = safe
      .replace(/<br>/g, '\n')
      .replace(/<\/?(?:strong|u)>/g, '')
      .replace(/<mark data-bg="[a-z0-9-]+">|<\/mark>/g, '');
    return decodeBasicEntities(withNewlines);
  }

  /**
   * Returns true if the note content is empty or contains only whitespace/line breaks.
   */
  function isNoteContentEmpty(html) {
    const plain = extractPlainText(html);
    return plain.replace(/[\s\u00A0\u200B\uFEFF]/g, '').length === 0;
  }

  /**
   * Parse sanitized note HTML into a safe AST so React / DOM can render without
   * ever calling dangerouslySetInnerHTML or innerHTML.
   * Node types:
   *  - { type: 'text', value: string }
   *  - { type: 'br' }
   *  - { type: 'strong', children: Node[] }
   *  - { type: 'u', children: Node[] }
   *  - { type: 'mark', bg: string, children: Node[] }
   */
  function parseSafeNoteToAst(inputHtml) {
    const safe = sanitizeNoteHtml(inputHtml);
    const root = { type: 'root', children: [] };
    const stack = [root];
    const tokenRe = /<(\/?)(strong|u|br|mark)(?:\s+data-bg="([a-z0-9-]+)")?>/g;
    let lastIndex = 0;
    let match;

    while ((match = tokenRe.exec(safe)) !== null) {
      if (match.index > lastIndex) {
        const textVal = decodeBasicEntities(safe.slice(lastIndex, match.index));
        if (textVal.length > 0) {
          stack[stack.length - 1].children.push({ type: 'text', value: textVal });
        }
      }

      const isClosing = match[1] === '/';
      const tag = match[2];

      if (tag === 'br') {
        stack[stack.length - 1].children.push({ type: 'br' });
      } else if (tag === 'mark') {
        if (!isClosing && match[3] && VALID_SWATCH_IDS.has(match[3])) {
          const node = { type: 'mark', bg: match[3], children: [] };
          stack[stack.length - 1].children.push(node);
          stack.push(node);
        } else if (isClosing && stack.length > 1 && stack[stack.length - 1].type === 'mark') {
          stack.pop();
        }
      } else if (!isClosing) {
        const node = { type: tag, children: [] };
        stack[stack.length - 1].children.push(node);
        stack.push(node);
      } else if (stack.length > 1 && stack[stack.length - 1].type === tag) {
        stack.pop();
      }

      lastIndex = tokenRe.lastIndex;
    }

    if (lastIndex < safe.length) {
      const tail = decodeBasicEntities(safe.slice(lastIndex));
      if (tail.length > 0) {
        stack[stack.length - 1].children.push({ type: 'text', value: tail });
      }
    }

    return root.children;
  }

  /**
   * Walk a contentEditable DOM element and serialize it into whitelist-sanitized HTML
   * without trusting innerHTML.
   */
  function serializeEditorElement(element) {
    if (!element || !element.childNodes) {
      return '';
    }

    function walkNodes(nodes) {
      let out = '';
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (node.nodeType === 3) {
          // TEXT_NODE
          out += escapeHtmlText(node.nodeValue || '').replace(/\n/g, '<br>');
        } else if (node.nodeType === 1) {
          // ELEMENT_NODE
          const tag = (node.tagName || '').toLowerCase();
          if (DANGEROUS_BLOCK_TAGS.indexOf(tag) !== -1) {
            continue;
          }
          if (tag === 'br') {
            out += '<br>';
            continue;
          }

          let inner = walkNodes(node.childNodes || []);

          let isBold = tag === 'strong' || tag === 'b';
          let isUnderline = tag === 'u';
          let markBgId = null;

          if (tag === 'mark' || tag === 'span') {
            const attrBg = typeof node.getAttribute === 'function' ? node.getAttribute('data-bg') : null;
            if (attrBg && VALID_SWATCH_IDS.has(attrBg.trim())) {
              markBgId = attrBg.trim();
            } else if (typeof node.className === 'string' && node.className) {
              const clsMatch = node.className.match(/\bnote-hl-([a-z0-9-]+)\b/);
              if (clsMatch && VALID_SWATCH_IDS.has(clsMatch[1])) {
                markBgId = clsMatch[1];
              }
            }
          }

          if (tag === 'span' && node.style) {
            const fw = String(node.style.fontWeight || '').toLowerCase();
            if (fw === 'bold' || fw === 'bolder' || (Number(fw) >= 600 && Number(fw) <= 900)) {
              isBold = true;
            }
            const td = String(node.style.textDecoration || node.style.textDecorationLine || '').toLowerCase();
            if (td.indexOf('underline') !== -1) {
              isUnderline = true;
            }
          }

          if (isUnderline) {
            inner = '<u>' + inner + '</u>';
          }
          if (isBold) {
            inner = '<strong>' + inner + '</strong>';
          }
          if (markBgId) {
            inner = '<mark data-bg="' + markBgId + '">' + inner + '</mark>';
          }

          if (BLOCK_BREAK_TAGS.has(tag)) {
            // In contentEditable, <div><br></div> represents an empty line
            if (inner === '<br>') {
              out += '<br>';
            } else if (inner.length > 0) {
              out += (out.length > 0 && !out.endsWith('<br>') ? '<br>' : '') + inner + '<br>';
            }
          } else {
            out += inner;
          }
        }
      }
      return out;
    }

    return sanitizeNoteHtml(walkNodes(element.childNodes));
  }

  /**
   * Populate a DOM container from sanitized HTML using only createElement('strong'|'u'|'br')
   * and createTextNode (never uses innerHTML).
   */
  function renderAstIntoDom(container, html, doc) {
    const targetDoc = doc || (container && container.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    if (!container || !targetDoc) return;

    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }

    const ast = parseSafeNoteToAst(html);

    function appendNodes(parent, nodes) {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.type === 'text') {
          parent.appendChild(targetDoc.createTextNode(n.value));
        } else if (n.type === 'br') {
          parent.appendChild(targetDoc.createElement('br'));
        } else if (n.type === 'strong' || n.type === 'u') {
          const el = targetDoc.createElement(n.type);
          appendNodes(el, n.children || []);
          parent.appendChild(el);
        } else if (n.type === 'mark' && VALID_SWATCH_IDS.has(n.bg)) {
          const el = targetDoc.createElement('mark');
          el.setAttribute('data-bg', n.bg);
          el.className = 'note-hl note-hl-' + n.bg;
          appendNodes(el, n.children || []);
          parent.appendChild(el);
        }
      }
    }

    appendNodes(container, ast);
  }

  function defaultGenerateId() {
    const rand = Math.random().toString(36).slice(2, 10);
    return 'note_' + Date.now() + '_' + rand;
  }

  function sortNotesDesc(notes) {
    return notes.slice().sort(function (a, b) {
      if (a.updatedAt !== b.updatedAt) {
        return a.updatedAt < b.updatedAt ? 1 : -1;
      }
      if (a.createdAt !== b.createdAt) {
        return a.createdAt < b.createdAt ? 1 : -1;
      }
      return a.id < b.id ? 1 : -1;
    });
  }

  function isQuotaExceededError(err) {
    if (!err) return false;
    return (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014
    );
  }

  function isValidStoredNote(item) {
    return (
      item !== null &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      typeof item.id === 'string' &&
      item.id.trim().length > 0 &&
      typeof item.content === 'string' &&
      typeof item.createdAt === 'string' &&
      typeof item.updatedAt === 'string'
    );
  }

  function getByteLength(str) {
    if (typeof str !== 'string') return 0;
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).length;
    }
    if (typeof Buffer !== 'undefined' && typeof Buffer.byteLength === 'function') {
      return Buffer.byteLength(str, 'utf8');
    }
    return unescape(encodeURIComponent(str)).length;
  }

  /**
   * LocalStorage adapter implementing the NotesRepository interface:
   * - async list()
   * - async create({ content })
   * - async update(id, { content })
   * - async delete(id)
   * - async resetCorruptedData({ confirmed })
   *
   * Future cloud upgrade: swap this adapter with an ApiNotesRepository implementing
   * the same async interface without rewriting the UI layer.
   */
  class LocalStorageNotesRepository {
    constructor(options) {
      const opts = options || {};
      this.storageKey = opts.storageKey || STORAGE_KEY;
      this.now = typeof opts.now === 'function' ? opts.now : function () { return new Date().toISOString(); };
      this.generateId = typeof opts.generateId === 'function' ? opts.generateId : defaultGenerateId;
      this.maxNoteLength = typeof opts.maxNoteLength === 'number' && opts.maxNoteLength > 0 ? opts.maxNoteLength : MAX_NOTE_LENGTH;
      this.maxNotesCount = typeof opts.maxNotesCount === 'number' && opts.maxNotesCount > 0 ? opts.maxNotesCount : MAX_NOTES_COUNT;
      this.maxStorageBytes = typeof opts.maxStorageBytes === 'number' && opts.maxStorageBytes > 0 ? opts.maxStorageBytes : MAX_STORAGE_BYTES;
      this._storageOverride = Object.prototype.hasOwnProperty.call(opts, 'storage') ? opts.storage : undefined;
    }

    _getStorage() {
      if (this._storageOverride !== undefined) {
        return this._storageOverride;
      }
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return window.localStorage;
        }
      } catch (e) {
        return null;
      }
      return null;
    }

    _readState() {
      const storage = this._getStorage();
      if (!storage || typeof storage.getItem !== 'function') {
        return {
          ok: false,
          notes: [],
          corrupted: false,
          error: {
            code: ERROR_CODES.STORAGE_UNAVAILABLE,
            message: '目前瀏覽器無法存取本機儲存空間（localStorage 可能已停用或受限）。'
          }
        };
      }

      let raw;
      try {
        raw = storage.getItem(this.storageKey);
      } catch (err) {
        return {
          ok: false,
          notes: [],
          corrupted: false,
          error: {
            code: ERROR_CODES.STORAGE_UNAVAILABLE,
            message: '讀取本機儲存空間失敗，請確認瀏覽器未封鎖網站資料存取。',
            cause: err
          }
        };
      }

      if (raw === null || raw === undefined || raw === '') {
        return { ok: true, notes: [], corrupted: false };
      }

      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        // CRITICAL: Never clear or overwrite raw corrupted data automatically.
        return {
          ok: false,
          notes: [],
          corrupted: true,
          rawPreserved: true,
          error: {
            code: ERROR_CODES.CORRUPT_DATA,
            message: '本機筆記資料格式受損，無法解析。為避免造成資料遺失，系統已保留原始資料且暫停寫入；請確認是否要重設受損資料。',
            cause: err
          }
        };
      }

      // Validate envelope schema: { version: 1, notes: [...] }
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed) ||
        !Array.isArray(parsed.notes)
      ) {
        return {
          ok: false,
          notes: [],
          corrupted: true,
          rawPreserved: true,
          error: {
            code: ERROR_CODES.CORRUPT_DATA,
            message: '本機筆記資料結構異常，無法讀取。為避免覆寫原始資料，系統已保留現有資料且暫停寫入。'
          }
        };
      }

      const normalized = [];
      for (let i = 0; i < parsed.notes.length; i++) {
        const item = parsed.notes[i];
        if (!isValidStoredNote(item)) {
          return {
            ok: false,
            notes: [],
            corrupted: true,
            rawPreserved: true,
            error: {
              code: ERROR_CODES.CORRUPT_DATA,
              message: '本機筆記中含異常項目，無法安全讀取。系統已保留原始資料且暫停寫入。'
            }
          };
        }
        normalized.push({
          id: item.id,
          content: sanitizeNoteHtml(item.content),
          createdAt: item.createdAt,
          updatedAt: item.updatedAt
        });
      }

      return {
        ok: true,
        notes: sortNotesDesc(normalized),
        corrupted: false
      };
    }

    _writeNotes(notes, options) {
      const opts = options || {};
      const enforceStorageLimit = opts.enforceStorageLimit !== false;
      const storage = this._getStorage();
      if (!storage || typeof storage.setItem !== 'function') {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.STORAGE_UNAVAILABLE,
            message: '目前瀏覽器無法寫入本機儲存空間，您的編輯內容已保留。'
          }
        };
      }

      const sorted = sortNotesDesc(notes);
      const payload = JSON.stringify({
        version: SCHEMA_VERSION,
        notes: sorted
      });

      if (enforceStorageLimit && getByteLength(payload) > this.maxStorageBytes) {
        const limitKb = Math.max(1, Math.round(this.maxStorageBytes / 1024));
        return {
          ok: false,
          error: {
            code: ERROR_CODES.STORAGE_LIMIT_REACHED,
            message: '私人筆記總儲存容量已超過安全上限（約 ' + limitKb + ' KB），無法儲存。您的編輯內容已保留，請刪減部分筆記後再試。'
          }
        };
      }

      try {
        storage.setItem(this.storageKey, payload);
        return { ok: true, notes: sorted };
      } catch (err) {
        if (isQuotaExceededError(err)) {
          return {
            ok: false,
            error: {
              code: ERROR_CODES.QUOTA_EXCEEDED,
              message: '瀏覽器本機儲存空間已滿，無法儲存筆記。您的編輯內容已保留，請刪除部分舊筆記或清理空間後再試。',
              cause: err
            }
          };
        }
        return {
          ok: false,
          error: {
            code: ERROR_CODES.WRITE_FAILED,
            message: '無法寫入本機儲存空間（可能處於隱私瀏覽模式或權限受限）。您的編輯內容已保留。',
            cause: err
          }
        };
      }
    }

    async list() {
      return this._readState();
    }

    async create(input) {
      const state = this._readState();
      if (!state.ok) {
        return state;
      }

      const rawContent = input && typeof input.content === 'string' ? input.content : '';
      const sanitized = sanitizeNoteHtml(rawContent);
      if (isNoteContentEmpty(sanitized)) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.VALIDATION_EMPTY,
            message: '筆記內容不可為空白，請輸入文字後再儲存。'
          }
        };
      }

      if (sanitized.length > this.maxNoteLength) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.VALIDATION_TOO_LONG,
            message: '單篇筆記內容不可超過 ' + this.maxNoteLength + ' 字元，您的編輯內容已保留，請精簡後再儲存。'
          }
        };
      }

      if (state.notes.length >= this.maxNotesCount) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.NOTES_LIMIT_REACHED,
            message: '私人筆記已達上限（最多 ' + this.maxNotesCount + ' 則），您的編輯內容已保留，請先刪除部分舊筆記後再新增。'
          }
        };
      }

      const timestamp = this.now();
      const newNote = {
        id: this.generateId(),
        content: sanitized,
        createdAt: timestamp,
        updatedAt: timestamp
      };

      const nextNotes = [newNote].concat(state.notes);
      const writeRes = this._writeNotes(nextNotes, { enforceStorageLimit: true });
      if (!writeRes.ok) {
        return writeRes;
      }

      return {
        ok: true,
        note: newNote,
        notes: writeRes.notes
      };
    }

    async update(id, input) {
      const state = this._readState();
      if (!state.ok) {
        return state;
      }

      const rawContent = input && typeof input.content === 'string' ? input.content : '';
      const sanitized = sanitizeNoteHtml(rawContent);
      if (isNoteContentEmpty(sanitized)) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.VALIDATION_EMPTY,
            message: '筆記內容不可為空白，請輸入文字後再儲存。'
          }
        };
      }

      if (sanitized.length > this.maxNoteLength) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.VALIDATION_TOO_LONG,
            message: '單篇筆記內容不可超過 ' + this.maxNoteLength + ' 字元，您的編輯內容已保留，請精簡後再儲存。'
          }
        };
      }

      if (state.notes.length > this.maxNotesCount) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.NOTES_LIMIT_REACHED,
            message: '私人筆記總數已超過上限（最多 ' + this.maxNotesCount + ' 則），您的編輯內容已保留，請先刪除部分舊筆記後再更新。'
          }
        };
      }

      const idx = state.notes.findIndex(function (n) { return n.id === id; });
      if (idx === -1) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.NOT_FOUND,
            message: '找不到要更新的筆記，可能已被刪除。'
          }
        };
      }

      const existing = state.notes[idx];
      const updatedNote = {
        id: existing.id,
        content: sanitized,
        createdAt: existing.createdAt,
        updatedAt: this.now()
      };

      const nextNotes = state.notes.slice();
      nextNotes[idx] = updatedNote;

      const writeRes = this._writeNotes(nextNotes, { enforceStorageLimit: true });
      if (!writeRes.ok) {
        return writeRes;
      }

      return {
        ok: true,
        note: updatedNote,
        notes: writeRes.notes
      };
    }

    async delete(id) {
      const state = this._readState();
      if (!state.ok) {
        return state;
      }

      const exists = state.notes.some(function (n) { return n.id === id; });
      if (!exists) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.NOT_FOUND,
            message: '找不到要刪除的筆記。'
          }
        };
      }

      const nextNotes = state.notes.filter(function (n) { return n.id !== id; });
      const writeRes = this._writeNotes(nextNotes, { enforceStorageLimit: false });
      if (!writeRes.ok) {
        return writeRes;
      }

      return {
        ok: true,
        deletedId: id,
        notes: writeRes.notes
      };
    }

    async resetCorruptedData(options) {
      const confirmed = Boolean(options && options.confirmed === true);
      if (!confirmed) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.RESET_NOT_CONFIRMED,
            message: '必須明確二次確認後才能清除受損資料。'
          }
        };
      }

      const storage = this._getStorage();
      if (!storage || typeof storage.removeItem !== 'function') {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.STORAGE_UNAVAILABLE,
            message: '目前瀏覽器無法存取本機儲存空間，無法執行重設。'
          }
        };
      }

      try {
        storage.removeItem(this.storageKey);
        return { ok: true, notes: [], corrupted: false };
      } catch (err) {
        return {
          ok: false,
          error: {
            code: ERROR_CODES.WRITE_FAILED,
            message: '清除受損資料失敗，請檢查瀏覽器儲存權限。',
            cause: err
          }
        };
      }
    }
  }

  function createLocalNotesRepository(options) {
    return new LocalStorageNotesRepository(options);
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    SCHEMA_VERSION: SCHEMA_VERSION,
    MAX_NOTE_LENGTH: MAX_NOTE_LENGTH,
    MAX_NOTES_COUNT: MAX_NOTES_COUNT,
    MAX_STORAGE_BYTES: MAX_STORAGE_BYTES,
    ERROR_CODES: ERROR_CODES,
    CURATED_SWATCHES: CURATED_SWATCHES,
    getByteLength: getByteLength,
    sanitizeNoteHtml: sanitizeNoteHtml,
    extractPlainText: extractPlainText,
    isNoteContentEmpty: isNoteContentEmpty,
    parseSafeNoteToAst: parseSafeNoteToAst,
    serializeEditorElement: serializeEditorElement,
    renderAstIntoDom: renderAstIntoDom,
    sortNotesDesc: sortNotesDesc,
    LocalStorageNotesRepository: LocalStorageNotesRepository,
    createLocalNotesRepository: createLocalNotesRepository
  };
});
