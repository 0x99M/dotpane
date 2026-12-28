// Envelope budgeting month after month, kept in dash.storage (a key per month): income, fills,
// spending and moves, leftovers rolled into the next month, a 12-month chart per envelope,
// savings goals and CSV export. No network.

// Files: a pane's frame can't download, so a file link shows its text to copy (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[download]') ?? null);
  if (link === null || !link.href.startsWith('data:')) return;
  event.preventDefault();
  const text = decodeURIComponent(link.href.slice(link.href.indexOf(',') + 1));
  const box = document.createElement('div');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', link.download || 'Export');
  box.style.cssText =
    'position:fixed;inset:8px;display:flex;flex-direction:column;gap:6px;padding:10px;z-index:9;' +
    'background:var(--dash-bg,#fff);color:var(--dash-text,#17191c);border:1px solid #c3c8d0;border-radius:8px';
  const head = document.createElement('p');
  head.style.cssText = 'margin:0;font-size:12px';
  head.textContent = `${link.download || 'Export'}: select all and copy, then paste into a file.`;
  const area = document.createElement('textarea');
  area.readOnly = true;
  area.value = text;
  area.style.cssText = 'flex:1;min-height:0;font:12px ui-monospace,monospace;resize:none';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.style.alignSelf = 'flex-end';
  close.addEventListener('click', () => box.remove());
  box.append(head, area, close);
  document.body.append(box);
  area.focus();
  area.select();
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const KINDS = new Set(['in', 'fill', 'spend', 'move']);
const KEEP_MONTHS = 36;
const MAX_PER_MONTH = 500;
const RULES = {
  'Carry leftovers; overspending comes out of Ready to fill': 'leftovers',
  'Carry leftovers and overspending': 'all',
  'Empty the envelopes back into Ready to fill': 'empty',
};
const RULE_TEXT = {
  leftovers: 'Leftovers carry into next month; overspending comes out of Ready to fill.',
  all: 'Leftovers and overspending both carry into next month.',
  empty: 'At month end, what is left goes back to Ready to fill.',
};

/** @typedef {{ id: string, d: string, k: string, a: number, e: string, to: string, n: string }} Tx */
/** @typedef {{ carry: number, filled: number, spent: number, moved: number, end: number }} Env */
/** @typedef {{ poolStart: number, income: number, pool: number, env: Map<string, Env> }} Month */

const state = {
  tab: 'envelopes',
  view: '',
  /** @type {Map<string, Tx[]>} */
  months: new Map(),
  /** @type {{ month: string, pool: number, env: Record<string, number> } | null} */
  opening: null,
  /** @type {Record<string, { t: number, by: string }>} */
  goals: {},
  histEnv: '',
  /** @type {{ currency: string, rule: string, envelopes: { name: string, plan: number }[] }} */
  settings: { currency: 'USD', rule: 'leftovers', envelopes: [] },
  message: '',
};

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const thisMonth = () => dayKey(new Date()).slice(0, 7);
const round = (n) => Math.round(n * 100) / 100;

function shift(month, by) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function monthName(month, style = 'long') {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', {
    month: /** @type {'long' | 'short'} */ (style),
    year: style === 'long' ? 'numeric' : '2-digit',
  });
}

function money(value) {
  const whole = Number.isInteger(round(value));
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: state.settings.currency,
      minimumFractionDigits: whole ? 0 : undefined,
    }).format(value);
  } catch {
    return `${value.toLocaleString('en', { maximumFractionDigits: 2 })} ${state.settings.currency}`;
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(name, attrs) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function say(text) {
  state.message = text;
  $('status').textContent = text;
}

/* ---------- settings and stored data ---------- */

function parseEnvelopes(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const m = /^(.*?)(?:=\s*([\d.,]+))?\s*$/u.exec(String(raw).trim());
    const name = (m?.[1] ?? '').trim().slice(0, 30);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const plan = Number(String(m?.[2] ?? '0').replace(/,/gu, ''));
    out.push({ name, plan: Number.isFinite(plan) && plan > 0 ? plan : 0 });
  }
  return out.length ? out.slice(0, 30) : [{ name: 'Everything', plan: 0 }];
}

function cleanTx(list, month) {
  return (Array.isArray(list) ? list : [])
    .filter(
      (t) =>
        t &&
        DAY.test(String(t.d)) &&
        String(t.d).startsWith(month) &&
        KINDS.has(t.k) &&
        Number(t.a) > 0,
    )
    .map((t) => ({
      id: String(t.id ?? Math.random().toString(36).slice(2)),
      d: String(t.d),
      k: String(t.k),
      a: round(Number(t.a)),
      e: String(t.e ?? '').slice(0, 30),
      to: String(t.to ?? '').slice(0, 30),
      n: String(t.n ?? '').slice(0, 50),
    }))
    .slice(0, MAX_PER_MONTH);
}

/** The first month the ledger covers. */
function firstMonth() {
  if (state.opening) return state.opening.month;
  const keys = [...state.months.keys()].sort();
  const now = thisMonth();
  return keys.length && keys[0] < now ? keys[0] : now;
}

/* ---------- the ledger ---------- */

/** Every month from the first to now, with Ready to fill and each envelope's numbers. */
function ledger() {
  /** @type {Map<string, Month>} */
  const out = new Map();
  const rule = state.settings.rule;
  let pool = state.opening?.pool ?? 0;
  let prev = new Map(Object.entries(state.opening?.env ?? {}));
  const now = thisMonth();
  for (let m = firstMonth(); m <= now; m = shift(m, 1)) {
    const list = state.months.get(m) ?? [];
    const names = new Set([
      ...state.settings.envelopes.map((e) => e.name),
      ...prev.keys(),
      ...list.filter((t) => t.k !== 'in').flatMap((t) => [t.e, t.to].filter(Boolean)),
    ]);
    /** @type {Map<string, Env>} */
    const env = new Map();
    for (const name of names) {
      const before = prev.get(name) ?? 0;
      let carry = before;
      if (rule === 'leftovers' && before < 0) {
        carry = 0;
        pool += before;
      } else if (rule === 'empty') {
        carry = 0;
        pool += before;
      }
      env.set(name, { carry, filled: 0, spent: 0, moved: 0, end: 0 });
    }
    const poolStart = round(pool);
    let income = 0;
    for (const t of list) {
      const e = env.get(t.e);
      if (t.k === 'in') {
        pool += t.a;
        income += t.a;
      } else if (t.k === 'fill' && e) {
        pool -= t.a;
        e.filled += t.a;
      } else if (t.k === 'spend' && e) e.spent += t.a;
      else if (t.k === 'move' && e) {
        e.moved -= t.a;
        const to = env.get(t.to);
        if (to) to.moved += t.a;
        else pool += t.a;
      }
    }
    for (const e of env.values()) e.end = round(e.carry + e.filled - e.spent + e.moved);
    out.set(m, { poolStart, income: round(income), pool: round(pool), env });
    pool = round(pool);
    prev = new Map([...env].map(([k, v]) => [k, v.end]));
  }
  return out;
}

/* ---------- views ---------- */

function renderEnvelopes(book) {
  const month = book.get(state.view);
  if (!month) return;
  const plans = new Map(state.settings.envelopes.map((e) => [e.name, e.plan]));
  let spent = 0;
  let filled = 0;
  const rows = [...month.env].filter(
    ([name, e]) => plans.has(name) || e.carry || e.filled || e.spent || e.moved || e.end,
  );
  $('envelopes').replaceChildren(
    ...rows.map(([name, e]) => {
      spent += e.spent;
      filled += e.filled;
      const tr = document.createElement('tr');
      tr.classList.toggle('over', e.end < 0);
      const head = el('th');
      head.scope = 'row';
      const pick = el('button', 'pick', name);
      pick.type = 'button';
      pick.title = 'Pick this envelope';
      pick.addEventListener('click', () => {
        $('from').value = name;
        syncForm();
        $('amount').focus();
      });
      head.append(pick);
      const plan = plans.get(name) ?? 0;
      if (!plans.has(name)) head.append(el('small', 'muted', ' not in settings'));
      const left = el('td', 'num left');
      left.append(el('span', '', money(e.end)));
      const avail = e.carry + e.filled + Math.max(0, e.moved);
      const bar = el('span', 'bar');
      const fill = el('span');
      fill.style.width = `${avail > 0 ? Math.min(100, (e.spent / avail) * 100) : e.spent ? 100 : 0}%`;
      bar.append(fill);
      left.append(bar);
      const filledCell = el('td', 'num', money(e.filled));
      if (plan > e.filled) filledCell.append(el('small', 'muted', ` / ${money(plan)}`));
      const moved = e.moved ? ` ${e.moved > 0 ? '+' : '−'}${money(Math.abs(e.moved))} moved` : '';
      const carried = el('td', 'num wide muted', `${money(e.carry)}${moved}`);
      tr.append(head, carried, filledCell, el('td', 'num', money(e.spent)), left);
      return tr;
    }),
  );
  $('totals').textContent =
    `Income ${money(month.income)} · filled ${money(filled)} · spent ${money(spent)}${month.poolStart ? ` · ${money(month.poolStart)} carried in` : ''}`;
  $('rule').textContent = RULE_TEXT[state.settings.rule];
}

function renderHistory(book) {
  const select = $('h-env');
  const names = state.settings.envelopes.map((e) => e.name);
  if (!names.includes(state.histEnv)) {
    // Start on the envelope with the most spending entries this month.
    const count = (n) =>
      (state.months.get(state.view) ?? []).filter((t) => t.k === 'spend' && t.e === n).length;
    state.histEnv = [...names].sort((a, b) => count(b) - count(a))[0] ?? '';
  }
  select.replaceChildren(
    ...names.map((n) => {
      const o = el('option', '', n);
      o.value = n;
      return o;
    }),
  );
  select.value = state.histEnv;
  const months = Array.from({ length: 12 }, (_, i) => shift(state.view, i - 11));
  const data = months.map((m) => {
    const e = book.get(m)?.env.get(state.histEnv);
    return {
      m,
      known: book.has(m),
      filled: e?.filled ?? 0,
      spent: e?.spent ?? 0,
      end: e?.end ?? 0,
    };
  });
  const W = 400;
  const H = 140;
  const hi = Math.max(1, ...data.flatMap((d) => [d.filled, d.spent, d.end]));
  const lo = Math.min(0, ...data.map((d) => d.end));
  const y = (v) => (H - 4 - ((v - lo) / (hi - lo)) * (H - 10)).toFixed(2);
  const slot = W / 12;
  const parts = [svg('line', { class: 'zero', x1: 0, x2: W, y1: y(0), y2: y(0) })];
  data.forEach((d, i) => {
    const x = i * slot + slot * 0.14;
    const w = slot * 0.34;
    for (const [v, cls, dx] of [
      [d.filled, 'filled', 0],
      [d.spent, 'spent', w],
    ]) {
      const top = Number(y(Math.max(0, Number(v))));
      parts.push(
        svg('rect', {
          class: String(cls),
          x: (x + Number(dx)).toFixed(2),
          y: top,
          width: w.toFixed(2),
          height: Math.max(0, Number(y(0)) - top).toFixed(2),
        }),
      );
    }
  });
  const known = data.map((d, i) => ({ ...d, i })).filter((d) => d.known);
  if (known.length > 1)
    parts.push(
      svg('path', {
        class: 'end',
        d: known
          .map((d, j) => `${j ? 'L' : 'M'}${((d.i + 0.5) * slot).toFixed(2)} ${y(d.end)}`)
          .join(''),
      }),
    );
  for (const d of known)
    parts.push(
      svg('circle', { class: 'dot', cx: ((d.i + 0.5) * slot).toFixed(2), cy: y(d.end), r: 2.5 }),
    );
  $('chart').replaceChildren(...parts);
  const totalFilled = round(data.reduce((s, d) => s + d.filled, 0));
  const totalSpent = round(data.reduce((s, d) => s + d.spent, 0));
  const active = known.length || 1;
  $('chart').setAttribute(
    'aria-label',
    `${state.histEnv}: filled ${money(totalFilled)} and spent ${money(totalSpent)} in the 12 months to ${monthName(state.view)}`,
  );
  $('h-from').textContent = monthName(months[0], 'short');
  $('h-to').textContent = monthName(months[11], 'short');
  $('h-sum').textContent =
    `Filled ${money(totalFilled)} · spent ${money(totalSpent)} · ${money(round(totalSpent / active))} a month`;
}

function renderGoals(book) {
  const now = book.get(thisMonth());
  const names = state.settings.envelopes.map((e) => e.name);
  const select = $('g-env');
  const chosen = select.value;
  select.replaceChildren(
    ...names.map((n) => {
      const o = el('option', '', n);
      o.value = n;
      return o;
    }),
  );
  if (names.includes(chosen)) select.value = chosen;
  else if (names.includes('Holiday')) select.value = 'Holiday';
  const entries = Object.entries(state.goals);
  $('g-empty').hidden = entries.length > 0;
  $('goals').replaceChildren(
    ...entries.map(([name, g]) => {
      const li = el('li');
      const balance = now?.env.get(name)?.end ?? 0;
      const share = g.t > 0 ? Math.max(0, Math.min(100, (balance / g.t) * 100)) : 0;
      const head = el('div', 'g-head');
      head.append(el('strong', '', name), el('span', 'num', `${money(balance)} of ${money(g.t)}`));
      const bar = el('span', 'bar goal');
      bar.setAttribute('role', 'meter');
      bar.setAttribute('aria-label', `${name} goal`);
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(Math.round(share)));
      const fill = el('span');
      fill.style.width = `${share}%`;
      bar.append(fill);
      const need = round(g.t - balance);
      let text = 'Reached. Spend it or set a new target.';
      let due = 0;
      if (need > 0 && g.by) {
        const [y, m] = g.by.split('-').map(Number);
        const [cy, cm] = thisMonth().split('-').map(Number);
        const left = (y - cy) * 12 + (m - cm) + 1;
        // The monthly share is worked out from the balance at the start of this month, so
        // what was already put in this month counts towards it.
        const env = now?.env.get(name);
        const monthly = left > 0 ? round((g.t - (env?.carry ?? 0)) / left) : need;
        due = round(Math.min(need, monthly - (env ? env.filled + Math.max(0, env.moved) : 0)));
        text =
          left <= 0
            ? `${money(need)} to go · the date (${monthName(g.by)}) has passed`
            : `${money(need)} to go · ${money(monthly)} a month reaches it by ${monthName(g.by)}${due > 0 ? '' : ' · this month’s share is in'}`;
      } else if (need > 0) text = `${money(need)} to go · no date set`;
      const foot = el('div', 'g-foot');
      foot.append(el('span', 'muted', text));
      if (due > 0) {
        const go = el('button', 'small-btn', `Fill ${money(due)}`);
        go.type = 'button';
        go.addEventListener('click', () => {
          const ready = ledger().get(thisMonth())?.pool ?? 0;
          if (ready < due - 0.001)
            return say(ready > 0 ? `Only ${money(ready)} is ready to fill.` : 'Add income first.');
          if (addTx({ d: dayKey(new Date()), k: 'fill', a: due, e: name, to: '', n: 'Goal' }))
            say(`Filled ${money(due)} into ${name}.`);
        });
        foot.append(go);
      }
      const remove = el('button', 'remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove the ${name} goal`);
      remove.addEventListener('click', () => {
        state.goals = Object.fromEntries(Object.entries(state.goals).filter(([k]) => k !== name));
        saveGoals();
      });
      foot.append(remove);
      li.append(head, bar, foot);
      return li;
    }),
  );
}

const LABEL = { in: 'Income', fill: 'Fill', spend: 'Spend', move: 'Move' };

function csvFor(months) {
  const q = (v) => `"${String(v).replace(/"/gu, '""')}"`;
  const lines = ['date,type,envelope,to,amount,note'];
  for (const m of months)
    for (const t of state.months.get(m) ?? [])
      lines.push(
        [
          t.d,
          LABEL[t.k],
          q(t.e),
          q(t.k === 'move' ? t.to || 'Ready to fill' : ''),
          t.a.toFixed(2),
          q(t.n),
        ].join(','),
      );
  return `data:text/csv;charset=utf-8,${encodeURIComponent(`${lines.join('\n')}\n`)}`;
}

function renderActivity() {
  const list = [...(state.months.get(state.view) ?? [])]
    .reverse()
    .sort((a, b) => b.d.localeCompare(a.d));
  $('a-empty').hidden = list.length > 0;
  $('activity').replaceChildren(
    ...list.map((t) => {
      const li = el('li');
      const when = el(
        'span',
        'when',
        new Date(`${t.d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
      );
      const where =
        t.k === 'in'
          ? 'Ready to fill'
          : t.k === 'move'
            ? `${t.e} → ${t.to || 'Ready to fill'}`
            : t.e;
      const what = el('span', 'what', `${LABEL[t.k]} · ${where}`);
      if (t.n) what.append(el('small', '', t.n));
      const sign = t.k === 'in' ? '+' : t.k === 'spend' ? '−' : '';
      const amount = el('span', `num ${t.k}`, `${sign}${money(t.a)}`);
      const remove = el('button', 'remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${what.textContent} ${money(t.a)}`);
      remove.addEventListener('click', () => {
        const month = t.d.slice(0, 7);
        state.months.set(
          month,
          (state.months.get(month) ?? []).filter((x) => x.id !== t.id),
        );
        void saveMonth(month);
      });
      li.append(when, what, amount, remove);
      return li;
    }),
  );
  $('csv-month').href = csvFor([state.view]);
  $('csv-month').download = `envelopes-${state.view}.csv`;
  $('csv-all').href = csvFor([...state.months.keys()].sort());
}

function syncForm() {
  const kind = $('kind').value;
  $('from').disabled = kind === 'in';
  $('to').hidden = kind !== 'move';
  if (kind === 'move') {
    const from = $('from').value;
    const chosen = $('to').value;
    const options = [...state.settings.envelopes.map((e) => e.name).filter((n) => n !== from), ''];
    $('to').replaceChildren(
      ...options.map((n) => {
        const o = el('option', '', n ? `to ${n}` : 'to Ready to fill');
        o.value = n;
        return o;
      }),
    );
    if (options.includes(chosen)) $('to').value = chosen;
  }
}

function render() {
  const now = thisMonth();
  if (!state.view || state.view > now) state.view = now;
  if (state.view < firstMonth()) state.view = firstMonth();
  const book = ledger();
  $('month').textContent = monthName(state.view);
  $('prev').disabled = state.view <= firstMonth();
  $('next').disabled = state.view >= now;
  const ready = book.get(state.view)?.pool ?? 0;
  $('ready').textContent = `Ready to fill ${money(ready)}`;
  $('ready').classList.toggle('pos', ready > 0);
  $('ready').classList.toggle('neg', ready < 0);
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const name = /** @type {HTMLElement} */ (tab).dataset.tab;
    tab.setAttribute('aria-selected', String(name === state.tab));
    $(`panel-${name}`).hidden = name !== state.tab;
  }
  const date = $('date');
  date.min = `${firstMonth()}-01`;
  date.max = dayKey(new Date());
  if (!date.value || date.value.slice(0, 7) !== state.view) {
    const [y, m] = state.view.split('-').map(Number);
    date.value = state.view === now ? dayKey(new Date()) : dayKey(new Date(y, m, 0));
  }
  if (state.tab === 'envelopes') renderEnvelopes(book);
  if (state.tab === 'history') renderHistory(book);
  if (state.tab === 'goals') renderGoals(book);
  if (state.tab === 'activity') renderActivity();
  $('status').textContent = state.message;
}

/* ---------- saving ---------- */

async function saveMonth(month) {
  render();
  try {
    const list = state.months.get(month) ?? [];
    if (list.length === 0) {
      state.months.delete(month);
      await dash.storage.remove(`m:${month}`);
    } else await dash.storage.set(`m:${month}`, list);
  } catch (err) {
    say(`Could not save (${err?.code ?? 'storage error'}).`);
  }
}

function saveGoals() {
  render();
  dash.storage
    .set('goals', state.goals)
    .catch((err) => say(`Could not save (${err?.code ?? 'storage error'}).`));
}

/** @param {Omit<Tx, 'id'>} t */
function addTx(t) {
  const month = t.d.slice(0, 7);
  const list = state.months.get(month) ?? [];
  if (list.length >= MAX_PER_MONTH) {
    say(`Up to ${MAX_PER_MONTH} entries a month.`);
    return false;
  }
  list.push({
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    ...t,
    a: round(t.a),
  });
  state.months.set(month, list);
  void saveMonth(month);
  return true;
}

/** Months older than KEEP_MONTHS are folded into the opening balances, then dropped. */
async function prune() {
  const oldest = shift(thisMonth(), -(KEEP_MONTHS - 1));
  const old = [...state.months.keys()].filter((m) => m < oldest).sort();
  if (old.length === 0) return;
  const last = old[old.length - 1];
  const book = ledger();
  const end = book.get(last);
  if (!end) return;
  state.opening = {
    month: shift(last, 1),
    pool: end.pool,
    env: Object.fromEntries([...end.env].map(([k, v]) => [k, v.end])),
  };
  for (const m of [...book.keys()]) if (m <= last) state.months.delete(m);
  await dash.storage.set('opening', state.opening);
  for (const m of old) await dash.storage.remove(`m:${m}`);
}

/* ---------- events ---------- */

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    state.tab = /** @type {HTMLElement} */ (tab).dataset.tab ?? 'envelopes';
    state.message = '';
    render();
  });

$('prev').addEventListener('click', () => {
  state.view = shift(state.view, -1);
  render();
});
$('next').addEventListener('click', () => {
  state.view = shift(state.view, 1);
  render();
});
$('kind').addEventListener('change', syncForm);
$('from').addEventListener('change', syncForm);
$('h-env').addEventListener('change', () => {
  state.histEnv = $('h-env').value;
  render();
});

$('add').addEventListener('submit', (event) => {
  event.preventDefault();
  const a = round(Number($('amount').value));
  const d = String($('date').value);
  if (!Number.isFinite(a) || a <= 0 || !DAY.test(d)) return;
  if (d > dayKey(new Date())) return say('Pick a date up to today.');
  if (d.slice(0, 7) < firstMonth()) return say('That month is older than the pane keeps.');
  const k = $('kind').value;
  const e = k === 'in' ? '' : String($('from').value);
  const to = k === 'move' ? String($('to').value) : '';
  if (k === 'fill') {
    const ready = ledger().get(d.slice(0, 7))?.pool ?? 0;
    if (a > ready + 0.001)
      return say(ready > 0 ? `Only ${money(ready)} is ready to fill.` : 'Add income first.');
  }
  if (!addTx({ d, k, a, e, to, n: String($('note').value).trim().slice(0, 50) })) return;
  state.message = k === 'in' ? `${money(a)} is ready to fill.` : '';
  $('amount').value = '';
  $('note').value = '';
  render();
});

$('plan').addEventListener('click', () => {
  const month = ledger().get(state.view);
  if (!month) return;
  let ready = month.pool;
  let done = 0;
  const [y, m] = state.view.split('-').map(Number);
  const d = state.view === thisMonth() ? dayKey(new Date()) : dayKey(new Date(y, m, 0));
  for (const { name, plan } of state.settings.envelopes) {
    const need = round(plan - (month.env.get(name)?.filled ?? 0));
    if (need <= 0 || ready <= 0) continue;
    const a = round(Math.min(need, ready));
    const list = state.months.get(state.view) ?? [];
    list.push({
      id: `${Date.now().toString(36)}${name.length}${Math.random().toString(36).slice(2, 6)}`,
      d,
      k: 'fill',
      a,
      e: name,
      to: '',
      n: 'Plan',
    });
    state.months.set(state.view, list);
    ready = round(ready - a);
    done = round(done + a);
  }
  if (done === 0)
    return say(month.pool <= 0 ? 'Add income first.' : 'Every envelope is filled to plan.');
  state.message = `Filled ${money(done)}${ready > 0 ? '' : '; Ready to fill is used up'}.`;
  void saveMonth(state.view);
});

$('goal').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = String($('g-env').value);
  const t = round(Number($('g-target').value));
  if (!name || !Number.isFinite(t) || t <= 0) return;
  const by = /^\d{4}-\d{2}$/u.test(String($('g-by').value)) ? String($('g-by').value) : '';
  state.goals[name] = { t, by };
  $('g-target').value = '';
  $('g-by').value = '';
  state.message = '';
  saveGoals();
});

/* ---------- start ---------- */

function applyProps(props) {
  const currency = String(props.currency ?? '')
    .trim()
    .toUpperCase();
  state.settings = {
    currency: /^[A-Z]{3}$/u.test(currency) ? currency : 'USD',
    rule: RULES[String(props.rollover ?? '')] ?? 'leftovers',
    envelopes: parseEnvelopes(props.envelopes),
  };
  const from = $('from');
  const chosen = from.value;
  from.replaceChildren(
    ...state.settings.envelopes.map((e) => {
      const o = el('option', '', e.name);
      o.value = e.name;
      return o;
    }),
  );
  if (state.settings.envelopes.some((e) => e.name === chosen)) from.value = chosen;
  syncForm();
  render();
}

async function start() {
  try {
    const keys = await dash.storage.keys();
    for (const key of keys) {
      const month = /^m:(\d{4}-\d{2})$/u.exec(key)?.[1];
      if (!month) continue;
      const list = cleanTx(await dash.storage.get(key), month);
      if (list.length) state.months.set(month, list);
    }
    /** @type {any} */
    const opening = await dash.storage.get('opening');
    if (opening && /^\d{4}-\d{2}$/u.test(String(opening.month)))
      state.opening = {
        month: String(opening.month),
        pool: Number(opening.pool) || 0,
        env: Object.fromEntries(
          Object.entries(opening.env ?? {})
            .map(([k, v]) => [String(k).slice(0, 30), Number(v) || 0])
            .slice(0, 60),
        ),
      };
    /** @type {any} */
    const goals = await dash.storage.get('goals');
    for (const [name, g] of Object.entries(goals ?? {}))
      if (Number(g?.t) > 0)
        state.goals[String(name).slice(0, 30)] = {
          t: Number(g.t),
          by: /^\d{4}-\d{2}$/u.test(String(g.by ?? '')) ? String(g.by) : '',
        };
    await prune();
  } catch (err) {
    say(`Could not read storage (${err?.code ?? 'storage error'}).`);
  }
  render();
}

applyProps(dash.props);
dash.onProps(applyProps);
void start();
// Roll over to a new month without a reload.
let shown = thisMonth();
setInterval(() => {
  const now = thisMonth();
  if (now !== shown) {
    if (state.view === shown) state.view = now;
    shown = now;
  }
  render();
}, 60_000);
