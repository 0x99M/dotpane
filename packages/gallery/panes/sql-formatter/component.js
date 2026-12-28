// Formats SQL in the browser: a tokenizer that knows strings, quoted names and comments,
// then one clause per line with lists, subqueries and CASE indented. Kept in dash.storage.

// What each dialect adds to the tokenizer.
const DIALECTS = {
  Standard: {},
  PostgreSQL: { dollar: true },
  MySQL: { backtick: true, hash: true, backslash: true, dquoteString: true, atVar: true },
  SQLite: { backtick: true, bracket: true, atVar: true },
  'SQL Server': { bracket: true, atVar: true },
  Any: { backtick: true, dollar: true, atVar: true },
};
const words = (s) => new Set(s.split(' '));
const KEYWORDS = words(
  'ADD ALL ALTER AND ANY AS ASC BETWEEN BY CASCADE CASE CAST CHECK COLLATE COLUMN CONFLICT ' +
    'CONSTRAINT CREATE CROSS CURRENT_DATE CURRENT_TIME CURRENT_TIMESTAMP DATABASE DEFAULT DELETE ' +
    'DESC DISTINCT DO DROP ELSE END ESCAPE EXCEPT EXISTS FALSE FETCH FILTER FIRST FOLLOWING FOR ' +
    'FOREIGN FROM FULL GROUP HAVING IF ILIKE IN INDEX INNER INSERT INTERSECT INTERVAL INTO IS JOIN ' +
    'KEY LAST LATERAL LEFT LIKE LIMIT MINUS NATURAL NEXT NOT NOTHING NULL NULLS OF OFFSET ON ONLY ' +
    'OR ORDER OUTER OVER PARTITION PRECEDING PRIMARY QUALIFY RANGE RECURSIVE REFERENCES REPLACE ' +
    'RETURNING RIGHT ROLLUP ROW ROWS SELECT SET SOME TABLE TEMP TEMPORARY THEN TIES TO TOP TRUE ' +
    'TRUNCATE UNBOUNDED UNION UNIQUE UPDATE USING VALUES VIEW WHEN WHERE WINDOW WITH ' +
    'BIGINT BOOLEAN CHAR DATE DECIMAL DOUBLE FLOAT INT INTEGER JSON JSONB NUMERIC REAL SERIAL ' +
    'SMALLINT TEXT TIMESTAMP TIMESTAMPTZ UUID VARCHAR AUTO_INCREMENT AUTOINCREMENT IDENTITY DUPLICATE',
);
const FUNCTIONS = words(
  'ABS ARRAY_AGG AVG COALESCE CONCAT COUNT DATE_TRUNC DATEADD DATEDIFF DENSE_RANK EXTRACT ' +
    'FIRST_VALUE GREATEST GROUP_CONCAT IFNULL ISNULL JSON_AGG LAG LAST_VALUE LEAD LEAST LENGTH ' +
    'LOWER MAX MIN NOW NULLIF RANK ROUND ROW_NUMBER STRING_AGG SUBSTRING SUM TRIM UPPER',
);
// Several words that act as one keyword, longest first.
const PHRASES = [
  'ON DUPLICATE KEY UPDATE',
  'INSERT OR REPLACE INTO',
  'CREATE OR REPLACE VIEW',
  'LEFT OUTER JOIN',
  'RIGHT OUTER JOIN',
  'FULL OUTER JOIN',
  'GROUP BY',
  'ORDER BY',
  'PARTITION BY',
  'LEFT JOIN',
  'RIGHT JOIN',
  'FULL JOIN',
  'INNER JOIN',
  'CROSS JOIN',
  'NATURAL JOIN',
  'UNION ALL',
  'UNION DISTINCT',
  'INSERT INTO',
  'REPLACE INTO',
  'DELETE FROM',
  'ON CONFLICT',
  'CREATE TABLE',
  'CREATE VIEW',
  'ALTER TABLE',
  'DROP TABLE',
  'FETCH FIRST',
  'FETCH NEXT',
  'SELECT DISTINCT',
  'WITH RECURSIVE',
].map((p) => p.split(' '));
const CLAUSES = words(
  'SELECT FROM WHERE HAVING LIMIT OFFSET SET VALUES UPDATE DELETE WITH RETURNING WINDOW QUALIFY',
);
for (const p of PHRASES) {
  const k = p.join(' ');
  if (!/JOIN|UNION|PARTITION/u.test(k)) CLAUSES.add(k);
}
const INLINE_CLAUSES = words('LIMIT OFFSET');
INLINE_CLAUSES.add('FETCH FIRST').add('FETCH NEXT');
const SET_OPS = words('UNION INTERSECT EXCEPT MINUS');
SET_OPS.add('UNION ALL').add('UNION DISTINCT');
const TABLE_AFTER = words('FROM JOIN UPDATE INTO TABLE');
const SPACE_BEFORE_PAREN = words(
  'AS IN ON AND OR NOT EXISTS ANY ALL SOME USING FROM JOIN INTO WHERE SELECT OVER THEN ELSE WHEN ' +
    'RETURNING KEY TABLE WITH SET BY IS LIKE BETWEEN CASE VALUES UNION EXCEPT INTERSECT FILTER',
);
const OPS = [
  '->>',
  '#>>',
  '::',
  '@>',
  '<@',
  '@@',
  '#>',
  '#-',
  '!~*',
  '~*',
  '!~',
  '->',
  '<>',
  '!=',
  '<=',
  '>=',
  '||',
  ':=',
  '=>',
  '<<',
  '>>',
  '&&',
];

// Splits SQL into tokens, each { t: type, v: text, line }. Problems (an unclosed string or
// comment) are collected, never thrown.
function tokenize(sql, dialect) {
  const d = DIALECTS[dialect] ?? DIALECTS.Standard;
  const out = [];
  const problems = [];
  const n = sql.length;
  let i = 0;
  let line = 1;
  const push = (t, end) => {
    const v = sql.slice(i, end);
    out.push({ t, v, line });
    for (const ch of v) if (ch === '\n') line++;
    i = end;
  };
  // A quoted run that ends at `close`; doubling it escapes it (and \ when the dialect says so).
  const quoted = (t, close, from, backslash, what) => {
    let j = from;
    for (;;) {
      if (j >= n) {
        problems.push({ line, msg: `${what} that starts on line ${line} is never closed` });
        return push(t, n);
      }
      if (backslash && sql[j] === '\\') j += 2;
      else if (sql[j] === close && sql[j + 1] === close) j += 2;
      else if (sql[j] === close) return push(t, j + 1);
      else j++;
    }
  };
  const re = (r) => {
    r.lastIndex = i;
    const m = r.exec(sql);
    return m ? m[0] : '';
  };
  while (i < n) {
    const c = sql[i];
    const two = sql.slice(i, i + 2);
    let m;
    if (/\s/u.test(c)) push('ws', i + re(/\s+/uy).length);
    else if (two === '--' || (d.hash && c === '#' && sql[i + 1] !== '>')) {
      const j = sql.indexOf('\n', i);
      push('comment', j < 0 ? n : j);
    } else if (two === '/*') {
      const j = sql.indexOf('*/', i + 2);
      if (j < 0) problems.push({ line, msg: `A /* comment on line ${line} is never closed` });
      push('comment', j < 0 ? n : j + 2);
    } else if (c === "'" || (c === '"' && d.dquoteString))
      quoted('string', c, i + 1, d.backslash, 'A string');
    else if ((c === 'E' || c === 'e') && sql[i + 1] === "'" && d.dollar)
      quoted('string', "'", i + 2, true, 'A string');
    else if (c === '"' || (c === '`' && d.backtick)) quoted('ident', c, i + 1, false, 'A name');
    else if (c === '[' && d.bracket) quoted('ident', ']', i + 1, false, 'A [name]');
    else if (c === '$' && d.dollar && (m = re(/\$[A-Za-z_]?\w*\$/uy)) && !/^\$\d/u.test(m)) {
      const j = sql.indexOf(m, i + m.length);
      if (j < 0) problems.push({ line, msg: `A ${m} string on line ${line} is never closed` });
      push('string', j < 0 ? n : j + m.length);
    } else if ((m = re(/0x[\da-f]+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/iuy)))
      push('number', i + m.length);
    else if ((m = re(/[A-Za-z_À-￿][\w$À-￿]*/uy))) push('word', i + m.length);
    else if (
      (m = re(d.atVar ? /[?]\d*|[$]\d+|:[A-Za-z_]\w*|@@?\w+/uy : /[?]\d*|[$]\d+|:[A-Za-z_]\w*/uy))
    )
      push('param', i + m.length);
    else if (c === '(' || c === ')' || c === ',' || c === ';' || c === '.')
      push(c === '(' ? 'open' : c === ')' ? 'close' : c, i + 1);
    else push('op', i + (OPS.find((o) => sql.startsWith(o, i))?.length ?? 1));
  }
  return { tokens: out, problems };
}

// Tokens without spaces, with multi-word keywords joined into one token whose `k` is the
// upper-case keyword ('' for anything that is not a keyword).
function significant(tokens) {
  const list = tokens.filter((t) => t.t !== 'ws');
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const prev = out.at(-1);
    const after = list[i + 1];
    if (t.t !== 'word' || prev?.t === '.' || after?.t === '.') {
      out.push({ ...t, k: '' });
      continue;
    }
    const phrase = PHRASES.find((p) =>
      p.every((w, k) => list[i + k]?.t === 'word' && list[i + k].v.toUpperCase() === w),
    );
    if (phrase) {
      const parts = list.slice(i, i + phrase.length);
      out.push({
        t: 'word',
        v: parts.map((p) => p.v).join(' '),
        parts,
        line: t.line,
        k: phrase.join(' '),
      });
      i += phrase.length - 1;
    } else {
      const up = t.v.toUpperCase();
      out.push({
        ...t,
        k: KEYWORDS.has(up) ? up : '',
        fn: FUNCTIONS.has(up) && after?.t === 'open',
      });
    }
  }
  return out;
}

function cased(t, mode) {
  if (t.t !== 'word' || !(t.k || t.fn) || mode === 'Keep') return t.v;
  return mode === 'lower' ? t.v.toLowerCase() : t.v.toUpperCase().replace(/\s+/gu, ' ');
}

// Whether a space goes between two tokens on the same line.
function spaced(prev, t, unary) {
  if (!prev || unary) return false;
  if (t.t === ',' || t.t === ';' || t.t === 'close' || t.t === '.' || t.v === '::') return false;
  if (prev.t === 'open' || prev.t === '.' || prev.v === '::' || prev.v === '[') return false;
  if (t.v === ']') return false;
  if (t.v === '[') return !['word', 'ident', 'close', 'param'].includes(prev.t) && prev.v !== ']';
  if (t.t === 'open')
    return !(
      (prev.t === 'word' && !SPACE_BEFORE_PAREN.has(prev.k)) ||
      prev.t === 'ident' ||
      prev.t === 'close'
    );
  return true;
}

function isUnary(prev) {
  return (
    !prev ||
    prev.t === 'op' ||
    prev.t === 'open' ||
    prev.t === ',' ||
    (prev.t === 'word' && prev.k !== '')
  );
}

// Formats SQL: one clause keyword per line, its content indented, a list item per line,
// subqueries and CASE indented. o = { dialect, keywords: 'UPPER'|'lower'|'Keep', indent, commas }.
function formatSql(sql, o) {
  const { tokens, problems } = tokenize(sql, o.dialect);
  const toks = significant(tokens);
  const lines = [];
  let cur = '';
  let curLevel = 0;
  let prev = null;
  let pending = false; // the next token starts a new line at `lvl`
  let unaryNext = false;
  let base = 0; // where clause keywords go in the current block
  let lvl = 0; // where content goes
  let inlineClause = false;
  let between = false;
  let clause = '';
  let frames = [];
  let parens = []; // 'block' | 'inline' per open paren
  let cases = [];
  const opens = [];
  const newline = (level) => {
    if (cur.trim() !== '') lines.push(cur.trimEnd());
    cur = o.indent.repeat(level);
    curLevel = level;
    prev = null;
    pending = false;
  };
  const write = (t, text = cased(t, o.keywords)) => {
    if (pending) newline(lvl);
    if (spaced(prev, t, unaryNext)) cur += ' ';
    cur += text;
    unaryNext = false;
    prev = t;
  };
  const inlineDepth = () => {
    let k = 0;
    for (let j = parens.length - 1; j >= 0 && parens[j] === 'inline'; j--) k++;
    return k;
  };
  const reset = () => {
    base = lvl = 0;
    frames = [];
    parens = [];
    cases = [];
    clause = '';
    inlineClause = between = false;
  };
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const k = t.k;
    if (t.t === 'comment') {
      const block = t.v.startsWith('/*');
      if (block && t.v.includes('\n')) {
        newline(curLevel);
        cur += t.v;
        newline(lvl);
      } else {
        if (pending) newline(lvl);
        cur += (cur.trim() ? ' ' : '') + t.v;
        if (!block) pending = true;
        else prev = t;
      }
      continue;
    }
    if (t.t === ';') {
      cur += ';';
      const next = toks[i + 1];
      if (next?.t === 'comment' && next.line === t.line && !next.v.includes('\n')) {
        cur += ` ${next.v}`;
        i++;
      }
      newline(0);
      lines.push('');
      reset();
      prev = null;
      continue;
    }
    const depth = inlineDepth();
    if (k && SET_OPS.has(k) && depth === 0) {
      newline(base);
      write(t);
      lvl = base;
      clause = '';
      pending = true;
    } else if (
      k &&
      CLAUSES.has(k) &&
      depth === 0 &&
      !(k === 'SET' && clause === 'ON DUPLICATE KEY UPDATE')
    ) {
      newline(base);
      write(t);
      clause = k;
      inlineClause = INLINE_CLAUSES.has(k);
      lvl = base + 1;
      pending = !inlineClause;
    } else if (k && k.endsWith('JOIN') && depth === 0) {
      newline(base + 1);
      write(t);
      lvl = base + 1;
    } else if ((k === 'AND' || k === 'OR') && !(k === 'AND' && between) && depth === 0) {
      newline(lvl);
      write(t);
    } else if (k === 'CASE') {
      write(t);
      cases.push(lvl);
      lvl = curLevel + 1;
    } else if ((k === 'WHEN' || k === 'ELSE') && cases.length > 0) {
      newline(lvl);
      write(t);
    } else if (k === 'END' && cases.length > 0) {
      lvl = cases.pop();
      newline(lvl);
      write(t);
    } else if (t.t === 'open') {
      const next = toks.slice(i + 1).find((x) => x.t !== 'comment');
      const sub =
        next && (next.k === 'SELECT' || next.k === 'SELECT DISTINCT' || next.k === 'WITH');
      const table = depth === 0 && clause === 'CREATE TABLE';
      opens.push(t.line);
      if (sub || table) {
        if (prev && table) cur += ' ';
        write(t);
        frames.push({ base, lvl, clause, inlineClause, between, cases, line: curLevel });
        parens.push('block');
        base = curLevel + 1;
        lvl = table ? base : base;
        cases = [];
        clause = table ? 'CREATE' : '';
        inlineClause = false;
        pending = true;
      } else {
        if (prev && clause === 'INSERT INTO' && depth === 0 && prev.t !== 'open') cur += ' ';
        write(t);
        parens.push('inline');
      }
    } else if (t.t === 'close') {
      const kind = parens.pop();
      if (opens.length === 0)
        problems.push({ line: t.line, msg: `A “)” on line ${t.line} has no “(”` });
      opens.pop();
      if (kind === 'block') {
        const f = frames.pop();
        newline(f.line);
        ({ base, lvl, clause, inlineClause, between, cases } = f);
      }
      write(t);
    } else if (t.t === ',') {
      write(t);
      if (depth === 0 && !inlineClause && (clause || frames.length > 0)) {
        if (o.commas === 'Leading') {
          cur = cur.slice(0, -1);
          newline(lvl);
          cur += ',';
          prev = t;
        } else pending = true;
      }
    } else {
      const unary = t.t === 'op' && (t.v === '-' || t.v === '+') && isUnary(prev);
      write(t);
      if (unary) unaryNext = true;
      if (k === 'BETWEEN') between = true;
      else if (k === 'AND') between = false;
    }
  }
  if (cur.trim() !== '') lines.push(cur.trimEnd());
  for (const line of opens) problems.push({ line, msg: `A “(” on line ${line} is never closed` });
  while (lines.length && lines.at(-1) === '') lines.pop();
  const text = lines.join('\n').replace(/\n{3,}/gu, '\n\n');
  return { text, problems, toks };
}

// What the SQL does: statements by kind and the tables it names (CTE names left out).
function analyze(toks) {
  const kinds = new Map();
  const tables = new Map();
  const ctes = new Set();
  let start = true;
  let depth = 0;
  let clause = '';
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.t === 'comment') continue;
    if (t.t === ';') {
      start = true;
      continue;
    }
    if (start) {
      const kind = (t.k || t.v.toUpperCase()).split(' ')[0].replace('REPLACE', 'INSERT');
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
      start = false;
    }
    if (t.t === 'open') depth++;
    if (t.t === 'close') depth--;
    if (t.k && CLAUSES.has(t.k)) clause = t.k;
    if ((t.t === 'word' || t.t === 'ident') && toks[i + 1]?.k === 'AS' && toks[i + 2]?.t === 'open')
      ctes.add(t.v.toLowerCase());
    const last = t.k.split(' ').at(-1);
    const listed = t.t === ',' && clause === 'FROM' && depth === 0;
    if ((t.k && TABLE_AFTER.has(last)) || listed) {
      let j = i + 1;
      let name = '';
      while (toks[j] && (toks[j].t === 'word' || toks[j].t === 'ident') && !toks[j].k) {
        name += toks[j].v;
        if (toks[j + 1]?.t !== '.') break;
        name += '.';
        j += 2;
      }
      if (name && !ctes.has(name.toLowerCase())) tables.set(name, (tables.get(name) ?? 0) + 1);
    }
  }
  return { kinds, tables };
}

const input = /** @type {HTMLTextAreaElement} */ (document.getElementById('input'));
const status = document.getElementById('status');
const copyBtn = document.getElementById('copy');
const SAMPLE =
  "select u.id, u.email, count(o.id) as orders, sum(case when o.status = 'paid' then o.total " +
  'else 0 end) as paid from users u left join orders o on o.user_id = u.id where u.active = true ' +
  "and u.created_at >= '2025-01-01' group by u.id, u.email having count(o.id) > 2 order by paid " +
  'desc limit 20;';
const INDENTS = { '2 spaces': '  ', '4 spaces': '    ', Tab: '\t' };
let opts = optsFrom(dash.props);
let timer;
let saveTimer;

function optsFrom(props) {
  return {
    dialect: 'Any',
    keywords: props.keywords === 'lower' ? 'lower' : 'UPPER',
    indent: INDENTS[String(props.indent)] ?? '  ',
    commas: 'Trailing',
  };
}

const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// Reads the text and says what it holds, or the first problem.
function check() {
  const text = input.value;
  if (text.trim() === '') {
    status.className = 'status';
    status.textContent = 'Paste SQL here';
    return;
  }
  const { problems, toks } = formatSql(text, opts);
  if (problems.length > 0) {
    status.className = 'status bad';
    status.textContent = `Line ${problems[0].line}: ${problems[0].msg}`;
    return;
  }
  const { kinds, tables } = analyze(toks);
  const n = [...kinds.values()].reduce((a, b) => a + b, 0);
  status.className = 'status ok';
  status.textContent = [
    `${plural(n, 'statement')} (${[...kinds.keys()].join(', ')})`,
    tables.size > 0 ? `tables: ${[...tables.keys()].slice(0, 6).join(', ')}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (input.value.length > 50000) return;
    dash.storage.set('sql', input.value).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API can be blocked in a frame; the older copy command often still works.
    input.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

input.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(check, 250);
  copyBtn.textContent = 'Copy';
  save();
});
document.getElementById('format').addEventListener('click', () => {
  input.value = formatSql(input.value, opts).text;
  check();
  save();
});
copyBtn.addEventListener('click', async () => {
  copyBtn.textContent = (await copyText(input.value)) ? 'Copied' : 'Select and copy';
});

let stored;
try {
  stored = await dash.storage.get('sql');
} catch (err) {
  dash.log('could not read the SQL:', err.code ?? err);
}
input.value = typeof stored === 'string' ? stored : formatSql(SAMPLE, opts).text;
dash.onProps((props) => {
  opts = optsFrom(props);
});
check();
