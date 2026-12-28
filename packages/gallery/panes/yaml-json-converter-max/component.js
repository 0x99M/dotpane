// Converts YAML or JSON to JSON, YAML, TOML or CSV as you type, with a YAML 1.2 reader written for
// the pane: errors with line, column and caret, notes on YAML 1.1 traps. Text kept in dash.storage.

// ---- YAML 1.2 reader --------------------------------------------------------------------------
// A YAML 1.2 reader for the everyday subset: block maps and lists, flow [ ] and { }, plain,
// quoted and block (| >) scalars, comments, --- documents, anchors, aliases and << merges.
// Maps come back as Map (keys keep their order), integers past 2^53 as Big.
class YamlError extends Error {
  constructor(message, pos) {
    super(message);
    this.name = 'YamlError';
    this.pos = pos;
  }
}

class Big {
  constructor(s) {
    this.s = s;
  }

  toString() {
    return this.s;
  }
}

class Scalar {
  constructor(text, plain) {
    this.text = text;
    this.plain = plain;
  }

  toString() {
    return this.text;
  }
}

// The \ escapes of double-quoted YAML, and what each one stands for.
const ESC = Object.fromEntries(
  [...'0abt\tnvfre "/\\N_LP'].map((c, k) => [
    c,
    '\0\x07\b\t\t\n\v\f\r\x1b "/\\\x85\xa0\u2028\u2029'[k],
  ]),
);
const OLD_BOOL = /^(?:y|Y|yes|Yes|YES|n|N|no|No|NO|on|On|ON|off|Off|OFF)$/u;

function int(b) {
  return Number.isSafeInteger(Number(b)) ? Number(b) : new Big(b.toString());
}

// The YAML 1.2 core schema: what a plain scalar means.
function core(t) {
  if (/^(?:~|null|Null|NULL|)$/u.test(t)) return null;
  if (/^(?:true|True|TRUE)$/u.test(t)) return true;
  if (/^(?:false|False|FALSE)$/u.test(t)) return false;
  if (/^[-+]?\d+$/u.test(t)) return int(BigInt(t));
  if (/^0o[0-7]+$/u.test(t) || /^0x[0-9a-fA-F]+$/u.test(t)) return int(BigInt(t));
  if (/^[-+]?(?:\.\d+|\d+(?:\.\d*)?)(?:[eE][-+]?\d+)?$/u.test(t)) return Number(t);
  if (/^[-+]?\.(?:inf|Inf|INF)$/u.test(t)) return t[0] === '-' ? -Infinity : Infinity;
  if (/^\.(?:nan|NaN|NAN)$/u.test(t)) return NaN;
  return t;
}

function parseYaml(src) {
  const n = src.length;
  const anchors = new Map();
  const notes = [];
  let i = 0;
  let depth = 0;
  let anchorCount = 0;
  const fail = (msg, at = i) => {
    throw new YamlError(msg, at);
  };
  const sp = (c) => c === ' ' || c === '\t';
  const brk = (p) => p >= n || src[p] === '\n';
  const blankAfter = (p) => brk(p) || sp(src[p]);
  const col = (p) => p - (src.lastIndexOf('\n', p - 1) + 1);
  const isMarker = (p) =>
    col(p) === 0 && (src.startsWith('---', p) || src.startsWith('...', p)) && blankAfter(p + 3);
  const isDash = (p) => src[p] === '-' && blankAfter(p + 1);
  const here = () => (i >= n ? 'the end of the text' : `“${src[i] === '\n' ? '↵' : src[i]}”`);
  const enter = () => {
    if (++depth > 300) fail('Nested more than 300 levels deep');
  };

  function skipLine() {
    while (sp(src[i])) i++;
    if (src[i] === '#') while (!brk(i)) i++;
  }
  function endLine() {
    skipLine();
    if (!brk(i))
      fail(
        src[i] === ':'
          ? 'A value with “: ” in it needs quotes (or the line is indented too far)'
          : `Unexpected ${here()} after the value`,
      );
  }
  // Moves past blank lines and comments to the next content. False at the end or at --- / ...
  function toContent() {
    for (;;) {
      skipLine();
      if (i >= n) return false;
      if (src[i] !== '\n') return !isMarker(i);
      i++;
      let p = i;
      while (src[p] === ' ') p++;
      if (src[p] === '\t') {
        let q = p;
        while (sp(src[q])) q++;
        if (!brk(q) && src[q] !== '#') fail("Tabs can't indent YAML: use spaces", p);
      }
    }
  }

  function plain(parent, flow) {
    let out = '';
    for (;;) {
      const seg = i;
      while (i < n && src[i] !== '\n') {
        const c = src[i];
        if (c === ':' && (blankAfter(i + 1) || (flow && ',[]{}'.includes(src[i + 1])))) break;
        if (c === '#' && i > seg && sp(src[i - 1])) break;
        if (flow && ',[]{}'.includes(c)) break;
        i++;
      }
      out += src.slice(seg, i).replace(/[ \t]+$/u, '');
      if (src[i] !== '\n') return out;
      let p = i;
      let breaks = 0;
      while (src[p] === '\n') {
        breaks++;
        p++;
        while (sp(src[p])) p++;
      }
      if (p >= n || src[p] === '#' || isMarker(p) || (!flow && col(p) <= parent)) return out;
      if (flow && ',[]{}:'.includes(src[p])) return out;
      out += breaks === 1 ? ' ' : '\n'.repeat(breaks - 1);
      i = p;
    }
  }

  function quoted() {
    const start = i;
    const q = src[i++];
    let out = '';
    let hard = 0;
    for (;;) {
      if (i >= n) fail(`This quoted value never ends: a closing ${q} is missing`, start);
      const c = src[i];
      if (c === q) {
        if (q === "'" && src[i + 1] === "'") {
          out += "'";
          i += 2;
          continue;
        }
        i++;
        return out;
      }
      if (c === '\\' && q === '"') {
        const e = src[i + 1] ?? '';
        if (e === '\n') {
          i += 2;
          while (sp(src[i])) i++;
          hard = out.length;
          continue;
        }
        if (Object.hasOwn(ESC, e)) {
          out += ESC[e];
          i += 2;
        } else {
          const len = { x: 2, u: 4, U: 8 }[e];
          const hex = len ? src.slice(i + 2, i + 2 + len) : '';
          if (!len || !/^[0-9a-fA-F]+$/u.test(hex) || hex.length !== len)
            fail(len ? `\\${e} needs ${len} hex digits` : `\\${e} is not a valid escape`);
          const cp = parseInt(hex, 16);
          if (cp > 0x10ffff) fail(`\\${e}${hex} is past the last Unicode character`);
          out += String.fromCodePoint(cp);
          i += 2 + len;
        }
        hard = out.length;
        continue;
      }
      if (c === '\n') {
        let t = out.length;
        while (t > hard && sp(out[t - 1])) t--;
        out = out.slice(0, t);
        let breaks = 0;
        while (src[i] === '\n') {
          breaks++;
          i++;
          while (sp(src[i])) i++;
        }
        if (isMarker(i)) fail(`This quoted value never ends: a closing ${q} is missing`, start);
        out += breaks === 1 ? ' ' : '\n'.repeat(breaks - 1);
        hard = out.length;
        continue;
      }
      out += c;
      i++;
    }
  }

  function blockScalar(parent) {
    const fold = src[i++] === '>';
    let chomp = '';
    let extra = 0;
    for (let k = 0; k < 2; k++) {
      if ((src[i] === '-' || src[i] === '+') && !chomp) chomp = src[i++];
      else if (src[i] >= '1' && src[i] <= '9' && !extra) extra = Number(src[i++]);
    }
    skipLine();
    if (!brk(i)) fail(`Only a comment can follow ${fold ? '>' : '|'} on its line`);
    let ind = extra ? Math.max(parent, 0) + extra : -1;
    let out = '';
    let empty = 0;
    let did = false;
    let more = false;
    let last = i;
    let s = i + 1;
    while (s < n) {
      let e = src.indexOf('\n', s);
      if (e < 0) e = n;
      const line = src.slice(s, e);
      const lead = /^ */u.exec(line)[0].length;
      if (/^[ \t]*$/u.test(line) && (ind < 0 || lead <= ind)) {
        empty++;
        s = e + 1;
        continue;
      }
      if (ind < 0) {
        if (lead <= parent) break;
        ind = lead;
      }
      if (lead < ind || isMarker(s)) break;
      const text = line.slice(ind);
      if (!fold) out += '\n'.repeat(did ? 1 + empty : empty);
      else if (sp(text[0])) {
        more = true;
        out += '\n'.repeat(did ? 1 + empty : empty);
      } else if (more) {
        more = false;
        out += '\n'.repeat(empty + 1);
      } else if (empty === 0) out += did ? ' ' : '';
      else out += '\n'.repeat(empty);
      out += text;
      did = true;
      empty = 0;
      last = e;
      s = e + 1;
    }
    if (chomp === '+') out += '\n'.repeat(did ? 1 + empty : empty);
    else if (chomp === '' && did) out += '\n';
    i = last;
    return out;
  }

  function properties() {
    let anchor = '';
    let tag = '';
    const at = i;
    for (;;) {
      const re =
        src[i] === '&' && !anchor
          ? /&([^\s,[\]{}]+)/y
          : src[i] === '!' && !tag
            ? /!(?:<[^>\s]*>|[^\s,[\]{}]*)/y
            : null;
      if (!re) break;
      re.lastIndex = i;
      const m = re.exec(src);
      if (!m) fail('An anchor needs a name after &');
      if (m[0][0] === '&') {
        anchor = m[1];
        anchorCount++;
      } else tag = m[0];
      i += m[0].length;
      while (sp(src[i])) i++;
    }
    return anchor || tag ? { anchor, tag, at } : null;
  }

  function alias() {
    const at = i;
    const m = /\*([^\s,[\]{}]+)/y;
    m.lastIndex = i;
    const r = m.exec(src);
    if (!r) fail('An alias needs a name after *');
    i += r[0].length;
    if (!anchors.has(r[1])) fail(`*${r[1]} has no anchor &${r[1]} before it`, at);
    return anchors.get(r[1]);
  }

  function finish(node, props, at) {
    let v = node;
    const tag = props?.tag ?? '';
    if (node instanceof Scalar) {
      if (tag === '!' || tag === '!!str') v = node.text;
      else if (!node.plain && !tag) v = node.text;
      else {
        v = core(node.text);
        const want = {
          '!!int': 'integer',
          '!!float': 'number',
          '!!bool': 'boolean',
          '!!null': 'null',
        }[tag];
        const kind =
          v === null
            ? 'null'
            : typeof v === 'boolean'
              ? 'boolean'
              : v instanceof Big || Number.isInteger(v)
                ? 'integer'
                : typeof v;
        if (want && !(want === kind || (want === 'number' && kind === 'integer')))
          fail(`“${node.text}” is not a valid ${tag.slice(2)}`, at);
        if (node.plain && !tag && typeof v === 'string' && OLD_BOOL.test(v))
          notes.push({
            pos: at,
            msg: `“${v}” is text in YAML 1.2 (YAML 1.1 read it as a boolean)`,
          });
        if (node.plain && !tag && /^[-+]?0\d+$/u.test(node.text))
          notes.push({
            pos: at,
            msg: `“${node.text}” is the decimal ${String(v)} in YAML 1.2, not octal`,
          });
      }
    }
    if (tag && !/^!(?:!(?:str|int|float|bool|null|map|seq|binary|timestamp))?$/u.test(tag))
      notes.push({
        pos: props.at,
        msg: `The tag ${tag} has no meaning here; the value is kept as is`,
      });
    if (props?.anchor) anchors.set(props.anchor, v);
    return v;
  }

  function keyText(v, at) {
    if (typeof v === 'string') return v;
    if (v === null || typeof v === 'boolean') return String(v);
    if (v instanceof Big) return v.s;
    if (typeof v === 'number') return numText(v);
    return fail("A list or map can't be used as a key here", at);
  }

  // ---- flow style: [a, b] and {a: 1} ----
  function flowWs() {
    for (;;) {
      while (sp(src[i]) || src[i] === '\n') i++;
      if (src[i] !== '#') return;
      while (!brk(i)) i++;
    }
  }
  function flowNode() {
    flowWs();
    const at = i;
    const props = properties();
    flowWs();
    const c = src[i];
    let node;
    if (c === '[' || c === '{') node = flowCollection();
    else if (c === '"' || c === "'") node = new Scalar(quoted(), false);
    else if (c === '*') node = alias();
    else if (i >= n || ',]}'.includes(c)) node = new Scalar('', true);
    else if ('@`|>'.includes(c) || (c === '-' && blankAfter(i + 1)))
      fail(`${here()} can't start a value inside [ ] or { }`);
    else node = new Scalar(plain(-1, true), true);
    return finish(node, props, at);
  }
  function flowCollection() {
    const start = i;
    const list = src[i++] === '[';
    const close = list ? ']' : '}';
    const arr = [];
    const map = new Map();
    enter();
    for (;;) {
      flowWs();
      if (src[i] === close) break;
      const at = i;
      let v = flowNode();
      flowWs();
      let val = null;
      const pair = src[i] === ':';
      if (pair) {
        i++;
        val = flowNode();
        flowWs();
      }
      if (list) {
        arr.push(pair ? new Map([[keyText(v, at), val]]) : v);
      } else {
        const k = keyText(v, at);
        if (map.has(k)) fail(`Duplicate key “${k}”`, at);
        map.set(k, val);
      }
      if (src[i] === ',') {
        i++;
        continue;
      }
      if (src[i] === close) break;
      if (i >= n)
        fail(`This ${list ? 'list' : 'map'} never ends: a closing ${close} is missing`, start);
      fail(`Expected “,” or “${close}”, found ${here()}`);
    }
    i++;
    depth--;
    return list ? arr : map;
  }

  // ---- block style ----
  function isKey(p) {
    const q0 = src[p];
    let q = p;
    if (q0 === '"' || q0 === "'") {
      q++;
      while (q < n && src[q] !== '\n') {
        if (src[q] === '\\' && q0 === '"') q += 2;
        else if (src[q] === q0 && q0 === "'" && src[q + 1] === "'") q += 2;
        else if (src[q] === q0) break;
        else q++;
      }
      if (src[q] !== q0) return false;
      q++;
      while (sp(src[q])) q++;
      return src[q] === ':' && blankAfter(q + 1);
    }
    if ('[{|>'.includes(q0)) return false;
    for (; q < n && src[q] !== '\n'; q++) {
      if (src[q] === ':' && blankAfter(q + 1)) return true;
      if (src[q] === '#' && q > p && sp(src[q - 1])) return false;
    }
    return false;
  }

  function blockNode(c, parent) {
    enter();
    let v;
    if (isDash(i)) v = blockSeq(c);
    else if (src[i] === '?' && blankAfter(i + 1)) fail('Keys written with “? ” are not supported');
    else if ('@`'.includes(src[i])) fail(`${here()} can't start a value: put the value in quotes`);
    else if (isKey(i)) v = blockMap(c);
    else {
      const ch = src[i];
      if (ch === '|' || ch === '>') v = new Scalar(blockScalar(parent), false);
      else if (ch === '[' || ch === '{') v = flowCollection();
      else if (ch === '"' || ch === "'") v = new Scalar(quoted(), false);
      else if (ch === '*') v = alias();
      else if ('@`,]}&!'.includes(ch))
        fail(`${here()} can't start a value: put the value in quotes`);
      else v = new Scalar(plain(parent, false), true);
    }
    depth--;
    return v;
  }

  // Right after “key:”, “-”, “---” or at the start: the value, on this line or the next ones.
  function valueAfter(parent, kind) {
    while (sp(src[i])) i++;
    const at = i;
    const props = properties();
    skipLine();
    if (brk(i)) {
      const save = i;
      if (toContent()) {
        const c = col(i);
        const p = i;
        if (c > parent || (c === parent && kind === 'map' && isDash(i)))
          return finish(blockNode(c, parent), props, p);
      }
      i = save;
      return finish(new Scalar('', true), props, at);
    }
    if (kind === 'map' && isDash(i)) fail("A list can't start on the same line as its key");
    if (kind === 'map' && isKey(i))
      fail("A map can't start on the same line as its key: put it on the next line, indented");
    const p = i;
    return finish(blockNode(col(i), parent), props, p);
  }

  function blockSeq(c) {
    const out = [];
    for (;;) {
      i++;
      out.push(valueAfter(c, 'seq'));
      endLine();
      const save = i;
      if (!toContent()) {
        i = save;
        return out;
      }
      if (col(i) > c) fail('This line is indented more than the list item above it');
      if (col(i) < c || !isDash(i)) {
        i = save;
        return out;
      }
    }
  }

  function blockMap(c) {
    const map = new Map();
    const merges = [];
    let mergeAt = 0;
    for (;;) {
      if (isDash(i)) fail("A list item can't sit between keys at the same indent");
      if (src[i] === '?' && blankAfter(i + 1)) fail('Keys written with “? ” are not supported');
      if (!isKey(i)) fail('Expected “key: value” here');
      const at = i;
      const raw =
        src[i] === '"' || src[i] === "'"
          ? new Scalar(quoted(), false)
          : new Scalar(plain(Infinity, false), true);
      while (sp(src[i])) i++;
      i++;
      const merge = raw.plain && raw.text === '<<';
      const key = merge ? '<<' : keyText(finish(raw, null, at), at);
      if (!merge && map.has(key)) fail(`Duplicate key “${key}”`, at);
      const v = valueAfter(c, 'map');
      if (merge) {
        if (merges.length === 0) mergeAt = map.size;
        merges.push([v, at]);
      } else map.set(key, v);
      endLine();
      const save = i;
      if (!toContent() || col(i) < c) {
        i = save;
        break;
      }
      if (col(i) > c) fail('This line is indented more than the key above it');
    }
    if (merges.length === 0) return map;
    const merged = new Map();
    for (const [v, at] of merges)
      for (const m of Array.isArray(v) ? v : [v]) {
        if (!(m instanceof Map)) fail('<< merges a map, or a list of maps', at);
        for (const [k, x] of m) if (!merged.has(k) && !map.has(k)) merged.set(k, x);
      }
    // Merged keys go where the << was; keys written in the map itself win.
    const own = [...map];
    return new Map([...own.slice(0, mergeAt), ...merged, ...own.slice(mergeAt)]);
  }

  const docs = [];
  for (;;) {
    const content = toContent();
    if (i >= n) break;
    if (content && src[i] === '%' && col(i) === 0) {
      while (!brk(i)) i++;
      continue;
    }
    if (!content && src[i] === '.') {
      i += 3;
      endLine();
      continue;
    }
    if (!content) i += 3;
    else if (docs.length > 0) fail('A new document needs a --- line before it');
    anchors.clear();
    docs.push(valueAfter(-1, 'doc'));
    endLine();
    const save = i;
    if (toContent()) fail("This line doesn't fit the structure above it: check its indent");
    if (i >= n) i = save;
  }
  return { docs, notes, anchorCount };
}

function numText(v) {
  if (Number.isNaN(v)) return '.nan';
  if (!Number.isFinite(v)) return v > 0 ? '.inf' : '-.inf';
  return String(v);
}

function lineCol(text, pos) {
  const before = text.slice(0, pos).split('\n');
  return { line: before.length, col: before[before.length - 1].length + 1 };
}

// ---- writers ----------------------------------------------------------------------------------
// Aliases can repeat a node many times over; writing stops at half a million values.
let budget = 0;
function tick() {
  if (++budget > 500_000)
    throw new YamlError('The output would be too big: aliases repeat too much', 0);
}

function toJson(v, indent, warn) {
  budget = 0;
  const parts = [];
  const nl = indent === '' ? '' : '\n';
  const colon = indent === '' ? ':' : ': ';
  const walk = (x, pad) => {
    tick();
    if (x instanceof Map || Array.isArray(x)) {
      const map = x instanceof Map;
      const items = map ? [...x] : x;
      if (items.length === 0) return void parts.push(map ? '{}' : '[]');
      const inner = pad + indent;
      parts.push(map ? '{' : '[');
      items.forEach((item, k) => {
        parts.push(k ? `,${nl}${inner}` : `${nl}${inner}`);
        if (map) {
          parts.push(JSON.stringify(item[0]), colon);
          walk(item[1], inner);
        } else walk(item, inner);
      });
      parts.push(nl, pad, map ? '}' : ']');
    } else if (x instanceof Big) parts.push(x.s);
    else if (typeof x === 'number' && !Number.isFinite(x)) {
      warn(`${numText(x)} has no JSON form: written as null`);
      parts.push('null');
    } else parts.push(JSON.stringify(x));
  };
  walk(v, '');
  return parts.join('');
}

// Text that needs quotes in YAML: anything a reader would take as another type or as syntax.
function yamlString(s) {
  if (/[\p{Cc}\u2028\u2029\ufeff]/u.test(s)) return JSON.stringify(s);
  const needs =
    s === '' ||
    typeof core(s) !== 'string' ||
    OLD_BOOL.test(s) ||
    /^[-?:,[\]{}#&*!|>'"%@`]|^\s|\s$|: |:$| #|\t/u.test(s) ||
    /^[-+]?0\d+$/u.test(s) ||
    /^(?:---|\.\.\.)/u.test(s);
  return needs ? `'${s.replaceAll("'", "''")}'` : s;
}

function toYaml(v) {
  budget = 0;
  const pad = (k) => ' '.repeat(k);
  const scalar = (x, ind) => {
    if (x === null) return 'null';
    if (x instanceof Big) return x.s;
    if (typeof x === 'number') return numText(x);
    if (typeof x === 'boolean') return String(x);
    const s = String(x);
    const lines = s.split('\n');
    const first = lines.find((l) => l !== '') ?? '';
    if (
      lines.length > 1 &&
      s.trim() !== '' &&
      !/^[ \t]/u.test(first) &&
      !/[ \t]\n|[ \t]$/u.test(s) &&
      yamlString(s.replaceAll('\n', ''))[0] !== '"'
    ) {
      const trail = /\n*$/u.exec(s)[0].length;
      const body = trail ? lines.slice(0, -trail) : lines;
      return `|${trail === 0 ? '-' : trail === 1 ? '' : '+'}\n${body.map((l) => (l ? pad(ind) + l : '')).join('\n')}${trail > 1 ? '\n'.repeat(trail - 1) : ''}`;
    }
    return yamlString(s);
  };
  const node = (x, ind) => {
    tick();
    if (Array.isArray(x)) {
      if (x.length === 0) return '[]';
      return x.map((item, k) => `${k ? pad(ind) : ''}- ${node(item, ind + 2)}`).join('\n');
    }
    if (x instanceof Map) {
      if (x.size === 0) return '{}';
      return [...x]
        .map(([key, item], k) => {
          const head = `${k ? pad(ind) : ''}${yamlString(key)}:`;
          const big =
            (item instanceof Map && item.size > 0) || (Array.isArray(item) && item.length > 0);
          return big
            ? `${head}\n${pad(ind + 2)}${node(item, ind + 2)}`
            : `${head} ${node(item, ind + 2)}`;
        })
        .join('\n');
    }
    return scalar(x, ind);
  };
  return node(v, 0);
}
// TOML 1.0: maps become [tables], lists of maps [[tables]]. TOML has no null, so nulls are left out.
function toToml(root, warn) {
  budget = 0;
  if (!(root instanceof Map))
    throw new YamlError('TOML needs a map at the top, not a list or a value', 0);
  const lines = [];
  const key = (k) => (/^[A-Za-z0-9_-]+$/u.test(k) ? k : tomlStr(k));
  const tables = (x) => Array.isArray(x) && x.length > 0 && x.every((m) => m instanceof Map);
  const inline = (x, path) => {
    tick();
    if (x instanceof Big) return x.s;
    if (typeof x === 'number')
      return Number.isNaN(x) ? 'nan' : !Number.isFinite(x) ? (x > 0 ? 'inf' : '-inf') : String(x);
    if (typeof x === 'boolean') return String(x);
    if (typeof x === 'string') return tomlStr(x);
    if (Array.isArray(x)) {
      const kept = x.filter((y) => y !== null);
      if (kept.length < x.length) warn(`${path}: nulls left out of the list (TOML has no null)`);
      return `[${kept.map((y) => inline(y, path)).join(', ')}]`;
    }
    const pairs = [...x].filter(([k, y]) => {
      if (y === null) warn(`${path}.${k}: null left out (TOML has no null)`);
      return y !== null;
    });
    return pairs.length
      ? `{ ${pairs.map(([k, y]) => `${key(k)} = ${inline(y, `${path}.${k}`)}`).join(', ')} }`
      : '{}';
  };
  const table = (map, path) => {
    const subs = [];
    for (const [k, x] of map) {
      const p = [...path, key(k)];
      if (x === null) warn(`${p.join('.')}: null left out (TOML has no null)`);
      else if (x instanceof Map || tables(x)) subs.push([p, x]);
      else lines.push(`${key(k)} = ${inline(x, p.join('.'))}`);
    }
    for (const [p, x] of subs)
      for (const m of x instanceof Map ? [x] : x) {
        lines.push('', x instanceof Map ? `[${p.join('.')}]` : `[[${p.join('.')}]]`);
        table(m, p);
      }
  };
  table(root, []);
  return lines.join('\n').replace(/^\n/u, '');
}

function tomlStr(s) {
  return JSON.stringify(s).replaceAll('\x7f', '\\u007f');
}

// CSV (RFC 4180): one row per item of the list, nested keys flattened to a.b.c.
function toCsv(root, warn) {
  budget = 0;
  let rows = root;
  if (root instanceof Map) {
    const found = [...root].find(
      ([, x]) => Array.isArray(x) && x.length > 0 && x.every((m) => m instanceof Map),
    );
    if (found) {
      warn(`Rows from “${found[0]}”, the first list of maps`);
      rows = found[1];
    } else rows = [root];
  } else if (!Array.isArray(root)) rows = [root];
  const cols = [];
  const flat = rows.map((row) => {
    const out = new Map();
    const walk = (x, path) => {
      tick();
      if (x instanceof Map && x.size > 0)
        for (const [k, y] of x) walk(y, path ? `${path}.${k}` : k);
      else out.set(path || 'value', x);
    };
    walk(row, '');
    for (const k of out.keys()) if (!cols.includes(k)) cols.push(k);
    return out;
  });
  const cell = (x) => {
    const s =
      x === null || x === undefined
        ? ''
        : x instanceof Big
          ? x.s
          : typeof x === 'number'
            ? numText(x)
            : x instanceof Map || Array.isArray(x)
              ? toJson(x, '', () => undefined)
              : String(x);
    return /[",\n\r]|^\s|\s$/u.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [cols.map(cell), ...flat.map((r) => cols.map((c) => cell(r.get(c))))]
    .map((r) => r.join(','))
    .join('\n');
}

// ---- the pane ---------------------------------------------------------------------------------
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const input = /** @type {HTMLTextAreaElement} */ ($('input'));
const output = /** @type {HTMLTextAreaElement} */ ($('output'));
const docSel = /** @type {HTMLSelectElement} */ ($('doc'));
const SAMPLE = `# A service config
service: dotpane-api
version: 1.4.0
replicas: 3
autoscale: yes
mode: 0755
defaults: &defaults
  region: eu-west
  timeout: 30
environments:
  - name: staging
    <<: *defaults
    url: https://staging.example.com
  - name: production
    <<: *defaults
    region: us-east
    url: https://example.com
    tags: [blue, green]
notes: |
  Deploy on weekdays only.
  Ask before scaling down.
---
# A second document
name: worker
replicas: 1
`;
const TABS = { JSON: 'json', YAML: 'yaml', TOML: 'toml', CSV: 'csv' };
let tab = TABS[String(dash.props.format)] ?? 'json';
let parsed = null;
let timer;
let saveTimer;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Keys in A–Z order at every level, for a stable diff-friendly output.
function sorted(v) {
  if (Array.isArray(v)) return v.map(sorted);
  if (!(v instanceof Map)) return v;
  return new Map(
    [...v].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, x]) => [k, sorted(x)]),
  );
}

function count(v, seen = { values: 0, keys: 0 }) {
  if (++seen.values > 200000) return seen;
  if (v instanceof Map) {
    seen.keys += v.size;
    for (const x of v.values()) count(x, seen);
  } else if (Array.isArray(v)) for (const x of v) count(x, seen);
  return seen;
}

function problem(cls, text, pos, snippet) {
  const li = el('li', cls);
  li.append(el('span', '', text));
  if (snippet) li.append(el('pre', 'where', snippet));
  if (pos !== undefined) {
    li.tabIndex = 0;
    li.title = 'Show in the text';
    const go = () => {
      input.focus();
      input.setSelectionRange(pos, Math.min(pos + 1, input.value.length));
    };
    li.addEventListener('click', go);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') go();
    });
  }
  $('problems').append(li);
}

function check() {
  const text = input.value;
  $('problems').replaceChildren();
  parsed = null;
  try {
    parsed = text.trim() === '' ? null : parseYaml(text);
  } catch (err) {
    if (!(err instanceof YamlError)) throw err;
    const { line, col } = lineCol(text, err.pos);
    const lineText = text.split('\n')[line - 1] ?? '';
    const from = Math.max(0, col - 40);
    const shown = lineText.slice(from, from + 90).replaceAll('\t', ' ');
    const caret = ' '.repeat(col - 1 - from + (from > 0 ? 1 : 0));
    problem(
      'error',
      `Line ${line}, column ${col}: ${err.message}`,
      err.pos,
      `${from > 0 ? '…' : ''}${shown}\n${caret}^`,
    );
    $('status').className = 'status bad';
    $('status').textContent = `Not valid: line ${line}`;
  }
  // The document picker, kept on the same choice when the count stays the same.
  const docs = parsed?.docs.length ?? 0;
  // Several documents open on the first one: TOML and CSV need a single document.
  const keep = docSel.options.length === docs + 1 ? docSel.value : docs > 1 ? '0' : 'all';
  const option = (text, value) => {
    const o = el('option', '', text);
    o.value = value;
    return o;
  };
  docSel.replaceChildren(option('All documents', 'all'));
  for (let k = 0; k < docs; k++) docSel.append(option(`Document ${k + 1}`, String(k)));
  docSel.value = keep;
  docSel.hidden = docs < 2;
  if (parsed) {
    let json = true;
    try {
      JSON.parse(text);
    } catch {
      json = false;
    }
    const c = count(parsed.docs);
    const parts = [
      `Valid ${json ? 'JSON' : 'YAML'}`,
      docs === 1 ? '1 document' : `${docs} documents`,
      `${c.keys} keys`,
    ];
    if (parsed.anchorCount)
      parts.push(`${parsed.anchorCount} anchor${parsed.anchorCount === 1 ? '' : 's'}`);
    $('status').className = 'status ok';
    $('status').textContent = docs === 0 ? 'Only comments so far' : parts.join(' · ');
    for (const note of parsed.notes) {
      const { line } = lineCol(text, note.pos);
      problem('note', `Line ${line}: ${note.msg}`, note.pos);
    }
  } else if (text.trim() === '') {
    $('status').className = 'status';
    $('status').textContent = 'Paste YAML or JSON';
  }
  render();
}

function render() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  pane.dataset.tab = tab;
  $('out-label').textContent = tab.toUpperCase();
  for (const li of /** @type {NodeListOf<HTMLElement>} */ ($('problems').querySelectorAll('.warn')))
    li.remove();
  output.value = '';
  $('copy').disabled = true;
  $('copy').textContent = 'Copy';
  $('use').disabled = true;
  if (!parsed || parsed.docs.length === 0) return;
  const all = docSel.value === 'all' || docSel.hidden;
  let docs = all ? parsed.docs : [parsed.docs[Number(docSel.value)]];
  if ($('sort').checked) docs = docs.map(sorted);
  const one = docs.length === 1 ? docs[0] : docs;
  const warnings = [];
  const warn = (m) => {
    if (!warnings.includes(m)) warnings.push(m);
  };
  try {
    if (tab === 'json') {
      const ind = { '2 spaces': '  ', '4 spaces': '    ', Minified: '' }[$('indent').value] ?? '  ';
      output.value = toJson(one, ind, warn);
    } else if (tab === 'yaml') output.value = docs.map((d) => toYaml(d)).join('\n---\n');
    else if (tab === 'toml') {
      if (docs.length > 1) throw new YamlError('TOML holds one document: pick one above', 0);
      output.value = toToml(one, warn);
    } else output.value = toCsv(one, warn);
    $('copy').disabled = false;
    $('use').disabled = tab === 'toml' || tab === 'csv';
  } catch (err) {
    if (!(err instanceof YamlError)) throw err;
    warn(err.message);
  }
  for (const m of warnings.slice(0, 20)) problem('warn', m);
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (input.value.length > 50000) return;
    dash.storage.set('yaml', input.value).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API can be blocked in a frame; the older copy command often still works.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'offscreen';
    document.body.append(area);
    area.select();
    let done;
    try {
      done = document.execCommand('copy');
    } catch {
      done = false;
    }
    area.remove();
    return done;
  }
}

input.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(check, 250);
  save();
});
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab;
    render();
  });
for (const id of ['doc', 'indent', 'sort']) $(id).addEventListener('change', render);
$('copy').addEventListener('click', async () => {
  const done = await copyText(output.value);
  $('copy').textContent = done ? 'Copied' : 'Select and copy';
});
$('use').addEventListener('click', () => {
  input.value = output.value;
  check();
  save();
});
$('sample').addEventListener('click', () => {
  input.value = SAMPLE;
  check();
  save();
});

/** @type {any} */
let stored;
try {
  stored = await dash.storage.get('yaml');
} catch (err) {
  dash.log('could not read the text:', err.code ?? err);
}
input.value = typeof stored === 'string' ? stored : SAMPLE;
dash.onProps((props) => {
  tab = TABS[String(props.format)] ?? tab;
  render();
});
check();
