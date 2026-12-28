// Checks JSON as you type with a strict parser that reports the line and column of the first
// mistake, and formats or minifies it in place. The text is kept in dash.storage.

// A strict JSON parser that reports where it stopped, keeps keys in order and numbers exactly
// as written (so 12345678901234567890 does not turn into 12345678901234567000).
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

function parseJson(text) {
  let i = 0;
  const dupes = [];
  const fail = (msg) => {
    const err = new Error(msg);
    err.name = 'JsonError';
    throw Object.assign(err, { pos: i });
  };
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i])) i++;
  };
  const here = () =>
    i >= text.length ? 'the end of the text' : `“${text[i] === '\n' ? '↵' : text[i]}”`;

  function string() {
    i++;
    let out = '';
    for (;;) {
      const start = i;
      while (i < text.length && text[i] !== '"' && text[i] !== '\\' && text[i] >= ' ') i++;
      out += text.slice(start, i);
      if (i >= text.length) fail('This string never ends: a closing " is missing');
      const c = text[i];
      if (c === '"') {
        i++;
        return out;
      }
      if (c < ' ') fail('Strings cannot hold line breaks or tabs: write \\n or \\t');
      const e = text[i + 1];
      if (e === 'u') {
        const hex = text.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/u.test(hex)) fail('\\u needs four hex digits');
        out += String.fromCharCode(parseInt(hex, 16));
        i += 6;
      } else if (e in ESCAPES) {
        out += ESCAPES[e];
        i += 2;
      } else fail(`\\${e ?? ''} is not a valid escape`);
    }
  }

  function value(depth, path) {
    if (depth > 400) fail('Nested more than 400 levels deep');
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const entries = [];
      const seen = new Set();
      ws();
      if (text[i] === '}') {
        i++;
        return { t: 'object', v: entries };
      }
      for (;;) {
        ws();
        if (text[i] !== '"')
          fail(
            `Expected a key in double quotes, found ${here()}${text[i] === "'" ? ' (JSON uses " not \')' : ''}`,
          );
        const key = string();
        if (seen.has(key)) dupes.push(`${path}${keyPath(key)}`);
        seen.add(key);
        ws();
        if (text[i] !== ':') fail(`Expected “:” after the key, found ${here()}`);
        i++;
        entries.push([key, value(depth + 1, `${path}${keyPath(key)}`)]);
        ws();
        if (text[i] === ',') {
          i++;
          ws();
          if (text[i] === '}') fail('A comma before “}” is not allowed in JSON');
          continue;
        }
        if (text[i] === '}') {
          i++;
          return { t: 'object', v: entries };
        }
        fail(`Expected “,” or “}”, found ${here()}`);
      }
    }
    if (c === '[') {
      i++;
      const items = [];
      ws();
      if (text[i] === ']') {
        i++;
        return { t: 'array', v: items };
      }
      for (;;) {
        items.push(value(depth + 1, `${path}[${items.length}]`));
        ws();
        if (text[i] === ',') {
          i++;
          ws();
          if (text[i] === ']') fail('A comma before “]” is not allowed in JSON');
          continue;
        }
        if (text[i] === ']') {
          i++;
          return { t: 'array', v: items };
        }
        fail(`Expected “,” or “]”, found ${here()}`);
      }
    }
    if (c === '"') return { t: 'string', v: string() };
    NUMBER.lastIndex = i;
    const num = NUMBER.exec(text);
    if (num) {
      i += num[0].length;
      return { t: 'number', v: num[0] };
    }
    for (const [word, v] of /** @type {[string, boolean | null][]} */ ([
      ['true', true],
      ['false', false],
      ['null', null],
    ]))
      if (text.startsWith(word, i)) {
        i += word.length;
        return { t: v === null ? 'null' : 'boolean', v };
      }
    if (i >= text.length)
      fail(text.trim() === '' ? 'Paste some JSON' : 'The text ends before a value');
    fail(`Expected a value, found ${here()}`);
    return null;
  }

  const root = value(0, '$');
  ws();
  if (i < text.length) fail(`Unexpected ${here()} after the end of the JSON`);
  return { root, dupes };
}

function keyPath(key) {
  return /^[A-Za-z_$][\w$]*$/u.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`;
}

function lineCol(text, pos) {
  const before = text.slice(0, pos).split('\n');
  return { line: before.length, col: before[before.length - 1].length + 1 };
}

// Back to text with any indent ('' is minified), optionally with keys sorted.
function stringify(node, indent, sortKeys = false) {
  const parts = [];
  const nl = indent === '' ? '' : '\n';
  const colon = indent === '' ? ':' : ': ';
  const walk = (n, pad) => {
    if (n.t === 'object' || n.t === 'array') {
      const open = n.t === 'object' ? '{' : '[';
      const close = n.t === 'object' ? '}' : ']';
      if (n.v.length === 0) return void parts.push(open, close);
      parts.push(open);
      const inner = pad + indent;
      let list = n.v;
      if (n.t === 'object' && sortKeys)
        list = [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      list.forEach((item, k) => {
        parts.push(k ? `,${nl}${inner}` : `${nl}${inner}`);
        if (n.t === 'object') {
          parts.push(JSON.stringify(item[0]), colon);
          walk(item[1], inner);
        } else walk(item, inner);
      });
      parts.push(nl, pad, close);
    } else if (n.t === 'string') parts.push(JSON.stringify(n.v));
    else parts.push(String(n.v));
  };
  walk(node, '');
  return parts.join('');
}

function stats(node) {
  const s = { keys: 0, values: 0, depth: 0 };
  const walk = (n, d) => {
    s.values++;
    s.depth = Math.max(s.depth, d);
    if (n.t === 'object') {
      s.keys += n.v.length;
      for (const [, c] of n.v) walk(c, d + 1);
    } else if (n.t === 'array') for (const c of n.v) walk(c, d + 1);
  };
  walk(node, 0);
  return s;
}

function sizeText(bytes) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

function describe(root, text) {
  const s = stats(root);
  const what =
    root.t === 'object'
      ? `object with ${root.v.length} key${root.v.length === 1 ? '' : 's'}`
      : root.t === 'array'
        ? `array of ${root.v.length}`
        : root.t;
  return `Valid JSON · ${what} · ${s.values} values · ${s.depth} level${s.depth === 1 ? '' : 's'} deep · ${sizeText(new TextEncoder().encode(text).length)}`;
}

const input = /** @type {HTMLTextAreaElement} */ (document.getElementById('input'));
const status = document.getElementById('status');
const where = document.getElementById('where');
const SAMPLE =
  '{"name":"dotpane","version":"1.4.0","private":true,"scripts":{"dev":"next dev",' +
  '"build":"next build"},"keywords":["dashboard","panes"],"downloads":12345678901234567890,' +
  '"maintainers":[{"name":"Ada","email":"ada@example.com"}],"license":null}';
const INDENTS = { '2 spaces': '  ', '4 spaces': '    ', Tab: '\t' };
let indent = INDENTS[String(dash.props.indent)] ?? '  ';
let timer;
let saveTimer;
/** @type {any} */
let parsed = null;
let errorPos = -1;

function check() {
  const text = input.value;
  parsed = null;
  errorPos = -1;
  where.replaceChildren();
  where.hidden = true;
  try {
    parsed = parseJson(text);
    status.className = 'status ok';
    status.textContent = describe(parsed.root, text);
    if (parsed.dupes.length > 0) {
      const n = parsed.dupes.length;
      status.textContent += ` · ${n} duplicate key${n === 1 ? '' : 's'}: ${parsed.dupes.slice(0, 3).join(', ')}`;
    }
  } catch (err) {
    if (err.name !== 'JsonError') throw err;
    errorPos = err.pos;
    const { line, col } = lineCol(text, err.pos);
    status.className = 'status bad';
    status.textContent =
      text.trim() === '' ? err.message : `Line ${line}, column ${col}: ${err.message}`;
    if (text.trim() === '') return;
    // The line with the error and a caret under the spot.
    const lineText = text.split('\n')[line - 1] ?? '';
    const from = Math.max(0, col - 40);
    const shown = lineText.slice(from, from + 80).replaceAll('\t', ' ');
    where.hidden = false;
    where.append(
      `${from > 0 ? '…' : ''}${shown}\n`,
      `${' '.repeat(col - 1 - from + (from > 0 ? 1 : 0))}^`,
    );
  }
  /** @type {HTMLButtonElement} */ (document.getElementById('format')).disabled = parsed === null;
  /** @type {HTMLButtonElement} */ (document.getElementById('minify')).disabled = parsed === null;
}

function rewrite(withIndent) {
  if (parsed === null) return;
  input.value = stringify(parsed.root, withIndent);
  check();
  save();
}

// Saved a second after the last change; big documents are only checked, not kept.
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (input.value.length > 50000) return;
    dash.storage.set('json', input.value).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

input.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(check, 200);
  save();
});
document.getElementById('format').addEventListener('click', () => rewrite(indent));
document.getElementById('minify').addEventListener('click', () => rewrite(''));
where.addEventListener('click', () => {
  if (errorPos < 0) return;
  input.focus();
  input.setSelectionRange(errorPos, errorPos + 1);
});

let stored;
try {
  stored = await dash.storage.get('json');
} catch (err) {
  dash.log('could not read the JSON:', err.code ?? err);
}
input.value = typeof stored === 'string' ? stored : SAMPLE;
dash.onProps((props) => {
  indent = INDENTS[String(props.indent)] ?? '  ';
});
check();
if (stored === undefined && parsed !== null) input.value = stringify(parsed.root, indent);
