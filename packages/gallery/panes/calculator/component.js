// A basic calculator. A small parser reads the expression (numbers, + − × ÷, %, brackets);
// nothing is ever run with eval or Function. Works with the keyboard and the on-screen keys.
const exprEl = document.getElementById('expr');
const resultEl = document.getElementById('result');
const keys = document.getElementById('keys');
let expr = '';
let fresh = false; // true right after "=": a digit starts a new sum, an operator continues it

// Splits "12.5×(3−1)%" into tokens. Anything else is a syntax error.
function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ') {
      i += 1;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
    if (num) {
      tokens.push({ t: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const op = { '×': '*', '÷': '/', '−': '-', '*': '*', '/': '/', '-': '-', '+': '+' }[ch];
    if (op) tokens.push({ t: op });
    else if ('()%'.includes(ch)) tokens.push({ t: ch });
    else throw new SyntaxError(`unexpected ${ch}`);
    i += 1;
  }
  return tokens;
}

// expr := term (+|- term)* ; term := unary (*|/ unary)* ; unary := -unary | postfix ;
// postfix := primary %* ; primary := number | ( expr )
function evaluate(src) {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos]?.t;
  const take = (t) => {
    if (peek() !== t) throw new SyntaxError(`expected ${t}`);
    pos += 1;
  };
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
    while (peek() === '*' || peek() === '/') {
      const op = tokens[pos++].t;
      const r = unary();
      v = op === '*' ? v * r : v / r;
    }
    return v;
  }
  function unary() {
    if (peek() === '-' || peek() === '+') {
      const op = tokens[pos++].t;
      const v = unary();
      return op === '-' ? -v : v;
    }
    let v = primary();
    while (peek() === '%') {
      pos += 1;
      v /= 100;
    }
    return v;
  }
  function primary() {
    const tok = tokens[pos];
    if (tok?.t === 'num') {
      pos += 1;
      return tok.v;
    }
    take('(');
    const v = expression();
    take(')');
    return v;
  }
  if (tokens.length === 0) return 0;
  const value = expression();
  if (pos < tokens.length) throw new SyntaxError('unexpected input');
  return value;
}

function format(n) {
  const a = Math.abs(n);
  if (a !== 0 && (a >= 1e15 || a < 1e-9)) return n.toExponential(9).replace(/\.?0+e/, 'e');
  return String(Number(n.toPrecision(12)));
}

// Close any open brackets so "2×(3+4" already shows 14 while you type.
function closed(src) {
  const open = (src.match(/\(/g) ?? []).length - (src.match(/\)/g) ?? []).length;
  return src + ')'.repeat(Math.max(open, 0));
}

function compute(src) {
  try {
    const v = evaluate(closed(src));
    if (!Number.isFinite(v)) return { error: "Can't divide by zero" };
    return { value: format(v) };
  } catch {
    return { error: 'Check the expression' };
  }
}

function show(final) {
  exprEl.textContent = expr === '' ? ' ' : expr;
  if (expr === '') {
    resultEl.textContent = '0';
    resultEl.classList.remove('error');
    return;
  }
  const r = compute(expr);
  // While typing, a half-finished sum ("3+") keeps the screen quiet instead of showing an error.
  if (r.error !== undefined && !final) return;
  resultEl.textContent = r.error ?? r.value;
  resultEl.classList.toggle('error', r.error !== undefined);
}

function press(k) {
  if (k === 'C') {
    expr = '';
    fresh = false;
  } else if (k === '⌫') {
    expr = fresh ? '' : expr.slice(0, -1);
    fresh = false;
  } else if (k === '=') {
    const r = compute(expr);
    show(true);
    if (r.value !== undefined && expr !== '') {
      exprEl.textContent = `${expr} =`;
      expr = r.value.replace(/^-/, '−');
      fresh = true;
    }
    return;
  } else {
    if (fresh && /[\d.(]/.test(k)) expr = '';
    fresh = false;
    if ('+−×÷'.includes(k) && /[+−×÷]$/.test(expr)) expr = expr.slice(0, -1);
    if (expr.length < 120) expr += k;
  }
  show(false);
}

keys.addEventListener('click', (e) => {
  const button = /** @type {Element} */ (e.target).closest('button');
  if (button) press(button.dataset.k);
});
document.getElementById('back').addEventListener('click', () => press('⌫'));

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
  if (!/^[\d.()%+−×÷=C⌫]$/.test(k)) return;
  e.preventDefault();
  press(k);
  const button = keys.querySelector(`[data-k="${k === '⌫' ? 'none' : k}"]`);
  if (button) {
    button.classList.add('down');
    setTimeout(() => button.classList.remove('down'), 120);
  }
});

show(false);
