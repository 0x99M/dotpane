// A scientific calculator. A small recursive-descent parser reads the expression; nothing is run
// with eval or Function. The memory and a tape of finished sums are kept in dash.storage.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const exprEl = $('expr');
const resultEl = $('result');
let expr = '';
let fresh = false; // right after "=": a number starts a new sum, an operator carries on from it
let degrees = dash.props.angle !== 'Radians';

const storedTape = await dash.storage.get('tape').catch(() => undefined);
const storedMem = await dash.storage.get('memory').catch(() => undefined);
let tape = Array.isArray(storedTape)
  ? storedTape
      .filter((t) => typeof t?.e === 'string' && typeof t.r === 'string' && t.e.length < 200)
      .slice(0, 50)
  : [];
let memory = typeof storedMem === 'number' && Number.isFinite(storedMem) ? storedMem : null;
let ans = tape.length > 0 ? Number(tape[0].r) : 0;

// cos 90° comes out as 6e-17 in floating point; anything that small from a trig function is 0.
const tidy = (v) => (Math.abs(v) < 1e-12 ? 0 : v);
const rad = (x) => (degrees ? (x * Math.PI) / 180 : x);
const FUNCS = {
  sin: (x) => tidy(Math.sin(rad(x))),
  cos: (x) => tidy(Math.cos(rad(x))),
  tan: (x) => {
    if (degrees && Math.abs(x % 180) === 90) return Infinity; // tan 90° is undefined
    return tidy(Math.tan(rad(x)));
  },
  asin: (x) => Math.asin(x) * (degrees ? 180 / Math.PI : 1),
  acos: (x) => Math.acos(x) * (degrees ? 180 / Math.PI : 1),
  atan: (x) => Math.atan(x) * (degrees ? 180 / Math.PI : 1),
  ln: Math.log,
  log: Math.log10,
  sqrt: Math.sqrt,
  abs: Math.abs,
};
const CONSTS = { pi: Math.PI, e: Math.E };
const NAME = /^(asin|acos|atan|sin|cos|tan|ln|log|sqrt|abs|ans|pi|e)/i;

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const rest = src.slice(i);
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(rest);
    const name = NAME.exec(rest);
    if (ch === ' ') {
      i += 1;
    } else if (num) {
      tokens.push({ t: 'num', v: Number(num[0]) });
      i += num[0].length;
    } else if (name) {
      const n = name[0].toLowerCase();
      if (n === 'ans') tokens.push({ t: 'num', v: ans });
      else if (n in CONSTS) tokens.push({ t: 'num', v: CONSTS[n] });
      else tokens.push({ t: 'fn', v: n });
      i += n.length;
    } else {
      const map = { '×': '*', '÷': '/', '−': '-', π: 'num', '√': 'fn' };
      const t = map[ch] ?? ch;
      if (t === 'num') tokens.push({ t, v: Math.PI });
      else if (t === 'fn') tokens.push({ t, v: 'sqrt' });
      else if ('+-*/^!%()'.includes(t)) tokens.push({ t });
      else throw new SyntaxError(`unexpected ${ch}`);
      i += 1;
    }
  }
  return tokens;
}

function factorial(n) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('Factorial needs a whole number ≥ 0');
  if (n > 170) return Infinity;
  let f = 1;
  for (let k = 2; k <= n; k += 1) f *= k;
  return f;
}

// expr := term (+|- term)* ; term := unary ((*|/|nothing) unary)* ; unary := -unary | power ;
// power := postfix (^ unary)? ; postfix := primary (!|%)* ;
// primary := number | ( expr ) | fn ( expr ) | fn power
function evaluate(src) {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos]?.t;
  const startsPrimary = () => ['num', 'fn', '('].includes(peek());
  function expression() {
    let v = term();
    while (peek() === '+' || peek() === '-') {
      const op = tokens[pos++].t;
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function term() {
    let v = unary();
    for (;;) {
      if (peek() === '*' || peek() === '/') {
        const op = tokens[pos++].t;
        const r = unary();
        v = op === '*' ? v * r : v / r;
      } else if (startsPrimary()) {
        v *= unary(); // 2π, 3(4+1), 2sin(30)
      } else return v;
    }
  }
  function unary() {
    if (peek() === '-' || peek() === '+') {
      const op = tokens[pos++].t;
      const v = unary();
      return op === '-' ? -v : v;
    }
    return power();
  }
  function power() {
    const base = postfix();
    if (peek() !== '^') return base;
    pos += 1;
    return base ** unary(); // right-associative: 2^3^2 = 2^9
  }
  function postfix() {
    let v = primary();
    while (peek() === '!' || peek() === '%') {
      v = tokens[pos++].t === '!' ? factorial(v) : v / 100;
    }
    return v;
  }
  function primary() {
    const tok = tokens[pos];
    if (tok === undefined) throw new SyntaxError('unexpected end');
    pos += 1;
    if (tok.t === 'num') return tok.v;
    if (tok.t === 'fn') return FUNCS[tok.v](peek() === '(' ? primary() : power());
    if (tok.t === '(') {
      const v = expression();
      if (peek() !== ')') throw new SyntaxError('expected )');
      pos += 1;
      return v;
    }
    throw new SyntaxError(`unexpected ${tok.t}`);
  }
  const value = expression();
  if (pos < tokens.length) throw new SyntaxError('unexpected input');
  return value;
}

function format(n) {
  const a = Math.abs(n);
  if (a !== 0 && (a >= 1e15 || a < 1e-9)) return n.toExponential(9).replace(/\.?0+e/, 'e');
  return String(Number(n.toPrecision(12)));
}

const closed = (src) =>
  src + ')'.repeat(Math.max((src.match(/\(/g) ?? []).length - (src.match(/\)/g) ?? []).length, 0));

function compute(src) {
  if (src.trim() === '') return { error: 'Nothing to work out' };
  try {
    const v = evaluate(closed(src));
    if (Number.isNaN(v)) return { error: 'Not a real number' };
    if (!Number.isFinite(v)) return { error: 'Too big, or divided by zero' };
    return { value: format(v), n: v };
  } catch (err) {
    return { error: err instanceof RangeError ? err.message : 'Check the expression' };
  }
}

const display = (s) => s.replace(/sqrt\(/g, '√(').replace(/pi/g, 'π');

function show(final) {
  $('mode').textContent = degrees ? 'DEG' : 'RAD';
  $('drg').textContent = degrees ? 'Deg' : 'Rad';
  $('mem').hidden = memory === null;
  $('mem').title = memory === null ? '' : `Memory: ${format(memory)}`;
  exprEl.textContent = expr === '' ? ' ' : display(expr);
  if (expr === '') {
    resultEl.textContent = '0';
    resultEl.classList.remove('error');
    return;
  }
  const r = compute(expr);
  if (r.error !== undefined && !final) return; // a half-typed sum stays quiet
  resultEl.textContent = r.error ?? r.value;
  resultEl.classList.toggle('error', r.error !== undefined);
}

// Puts a number into the sum, in brackets when it is negative and follows something.
function insertNumber(n) {
  const text = format(n).replace(/^-/, '−');
  if (fresh) expr = '';
  fresh = false;
  expr += n < 0 && expr !== '' ? `(${text})` : text;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    Promise.all([dash.storage.set('tape', tape), dash.storage.set('memory', memory)]).catch((err) =>
      dash.log('not saved:', err.code ?? err),
    );
  }, 1000);
}

function current() {
  const r = compute(expr);
  return r.n ?? (expr === '' ? 0 : null);
}

function press(k) {
  if (k === 'C') {
    expr = '';
    fresh = false;
  } else if (k === '⌫') {
    expr = fresh
      ? ''
      : expr.replace(/(asin\(|acos\(|atan\(|sin\(|cos\(|tan\(|ln\(|log\(|√\(|Ans|.)$/u, '');
    fresh = false;
  } else if (k === 'DRG') {
    degrees = !degrees;
  } else if (k === 'MC') {
    memory = null;
    save();
  } else if (k === 'MR') {
    if (memory !== null) insertNumber(memory);
  } else if (k === 'M+' || k === 'M−') {
    const v = current();
    if (v === null) return show(true);
    memory = (memory ?? 0) + (k === 'M+' ? v : -v);
    save();
  } else if (k === '=') {
    const r = compute(expr);
    show(true);
    if (r.value === undefined) return;
    tape = [{ e: display(expr), r: r.value }, ...tape].slice(0, 50);
    ans = r.n;
    save();
    drawTape();
    exprEl.textContent = `${display(expr)} =`;
    expr = r.value.replace(/^-/, '−');
    fresh = true;
    return;
  } else {
    // After "=", an operator carries on from the answer; anything else starts again.
    if (fresh && !/^[+−×÷^!%]/.test(k) && k !== '^2') expr = '';
    fresh = false;
    if ('+−×÷'.includes(k) && /[+−×÷]$/.test(expr)) expr = expr.slice(0, -1);
    if (expr.length < 160) expr += k;
  }
  show(false);
}

function drawTape() {
  $('tape').replaceChildren(
    ...tape.map((t) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      const e = document.createElement('span');
      e.className = 'e';
      e.textContent = t.e;
      const r = document.createElement('span');
      r.className = 'r';
      r.textContent = `= ${t.r}`;
      button.append(e, r);
      button.setAttribute('aria-label', `${t.e} equals ${t.r}, use the answer`);
      button.addEventListener('click', () => {
        const n = Number(t.r);
        if (Number.isFinite(n)) insertNumber(n);
        show(false);
      });
      li.append(button);
      return li;
    }),
  );
  $('no-tape').hidden = tape.length > 0;
}

for (const pad of [$('keys'), $('sci')])
  pad.addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (button) press(button.dataset.k);
  });
$('back').addEventListener('click', () => press('⌫'));
$('clear-tape').addEventListener('click', () => {
  tape = [];
  save();
  drawTape();
});

const KEYS = {
  '*': '×',
  x: '×',
  '/': '÷',
  '-': '−',
  ',': '.',
  Enter: '=',
  Escape: 'C',
  Delete: 'C',
};
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key === 'Backspace' ? '⌫' : (KEYS[e.key] ?? e.key);
  if (!/^[\d.()%+−×÷=C⌫^!]$/.test(k)) return;
  e.preventDefault();
  press(k);
  const button = document.querySelector(`[data-k="${k}"]`);
  if (button) {
    button.classList.add('down');
    setTimeout(() => button.classList.remove('down'), 120);
  }
});
dash.onProps((props) => {
  degrees = props.angle !== 'Radians';
  show(false);
});

drawTape();
show(false);
