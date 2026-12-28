// Compares up to three job offers before tax: base, bonus, equity, sign-on, retirement match and
// benefits, less commuting costs, and what each pays per hour of your time once hours, days off and
// commuting are counted. Also converts pay between periods. Kept in dash.storage. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const FIELDS = [
  ['name', 'Offer', 'text'],
  ['base', 'Base salary a year', 'money'],
  ['bonus', 'Bonus % of base', 'pct'],
  ['equity', 'Equity a year', 'money'],
  ['signon', 'Sign-on bonus', 'money'],
  ['match', 'Retirement match %', 'pct'],
  ['benefits', 'Other benefits a year', 'money'],
  ['hours', 'Hours a week', 'n'],
  ['off', 'Paid days off a year', 'n'],
  ['commute', 'Commute minutes each way', 'n'],
  ['office', 'Office days a week', 'n'],
  ['cost', 'Commute cost a day', 'money'],
];
const DEFAULTS = [
  {
    name: 'Current job',
    base: 85000,
    bonus: 5,
    equity: 0,
    signon: 0,
    match: 4,
    benefits: 3000,
    hours: 40,
    off: 25,
    commute: 35,
    office: 5,
    cost: 12,
  },
  {
    name: 'Startup',
    base: 95000,
    bonus: 0,
    equity: 15000,
    signon: 5000,
    match: 0,
    benefits: 1500,
    hours: 45,
    off: 20,
    commute: 0,
    office: 0,
    cost: 0,
  },
  {
    name: 'Big company',
    base: 105000,
    bonus: 10,
    equity: 8000,
    signon: 10000,
    match: 6,
    benefits: 4000,
    hours: 42,
    off: 28,
    commute: 50,
    office: 3,
    cost: 15,
  },
];
const LIMITS = { bonus: 200, match: 50, hours: 100, off: 200, commute: 300, office: 7 };
let money = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});
let cents = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
let tab = 'offers';

const clampField = (k, v) => {
  const n = Math.max(0, Number(v) || 0);
  return k in LIMITS ? Math.min(LIMITS[k], n) : Math.min(n, 1e9);
};

const stored = /** @type {any} */ (await dash.storage.get('offers').catch(() => undefined));
/** @type {Record<string, any>[]} */
const offers = DEFAULTS.map((d, i) => {
  const s = stored?.offers?.[i];
  if (!s || typeof s !== 'object') return { ...d };
  return Object.fromEntries(
    FIELDS.map(([k]) => [
      k,
      k === 'name' ? String(s.name ?? d.name).slice(0, 24) : clampField(k, s[k] ?? d[k]),
    ]),
  );
});
if (['chart', 'convert'].includes(stored?.tab)) tab = stored.tab;
const conv = {
  amount: String(stored?.conv?.amount ?? '50').slice(0, 15),
  per: ['hour', 'day', 'week', 'month', 'year'].includes(stored?.conv?.per)
    ? stored.conv.per
    : 'hour',
  hours: String(stored?.conv?.hours ?? '40').slice(0, 5),
  weeks: String(stored?.conv?.weeks ?? '52').slice(0, 5),
};

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage
      .set('offers', { offers, tab, conv })
      .catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function figures(o) {
  const workDays = Math.max(0, 52 * 5 - o.off);
  const workHours = (o.hours / 5) * workDays;
  const commuteHours = ((o.commute * 2) / 60) * (Math.min(o.office, 5) / 5) * workDays;
  const commuteCost = o.cost * (Math.min(o.office, 5) / 5) * workDays;
  const parts = {
    base: o.base,
    bonus: (o.base * o.bonus) / 100,
    equity: o.equity,
    perks: (o.base * o.match) / 100 + o.benefits,
  };
  const yearly = parts.base + parts.bonus + parts.equity + parts.perks - commuteCost;
  return {
    parts,
    yearly,
    first: yearly + o.signon,
    commuteHours,
    commuteCost,
    hourly: workHours + commuteHours > 0 ? yearly / (workHours + commuteHours) : 0,
  };
}

function buildInputs() {
  const rows = FIELDS.map(([k, label, kind]) => {
    const tr = el('tr');
    tr.append(el('th', label));
    offers.forEach((o, i) => {
      const td = el('td');
      const input = el('input');
      input.value = String(o[k]);
      if (kind === 'text') input.maxLength = 24;
      else input.inputMode = 'decimal';
      input.setAttribute('aria-label', `${label}, offer ${i + 1}`);
      input.addEventListener('input', () => {
        o[k] =
          kind === 'text'
            ? input.value.slice(0, 24)
            : clampField(k, input.value.replace(/[^\d.]/g, ''));
        save();
        update();
      });
      td.append(input);
      tr.append(td);
    });
    return tr;
  });
  $('names').replaceChildren(rows[0]);
  $('inputs').replaceChildren(...rows.slice(1));
}

function update() {
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
  for (const t of ['offers', 'chart', 'convert']) $(`panel-${t}`).hidden = t !== tab;
  const f = offers.map(figures);
  const name = (i) => offers[i].name || `Offer ${i + 1}`;
  const argmax = (vals) => vals.indexOf(Math.max(...vals));
  const argmin = (vals) => vals.indexOf(Math.min(...vals));
  const bp = argmax(f.map((x) => x.yearly));
  const bh = argmax(f.map((x) => x.hourly));
  const bc = argmin(f.map((x) => x.commuteHours));
  $('best-pay').textContent = `${name(bp)} · ${money.format(f[bp].yearly)}`;
  $('best-hour').textContent = `${name(bh)} · ${cents.format(f[bh].hourly)}`;
  $('best-commute').textContent = `${name(bc)} · ${Math.round(f[bc].commuteHours)} h a year`;

  const rows = [
    ['Total a year', f.map((x) => x.yearly), 'max', money],
    ['First year with sign-on', f.map((x) => x.first), 'max', money],
    ['Commute hours a year', f.map((x) => x.commuteHours), 'min', null],
    ['Commute cost a year', f.map((x) => x.commuteCost), 'min', money],
    ['Per hour of your time', f.map((x) => x.hourly), 'max', cents],
  ];
  $('results').replaceChildren(
    ...rows.map(([label, vals, best, fmt]) => {
      const tr = el('tr');
      tr.append(el('th', String(label)));
      const nums = /** @type {number[]} */ (vals);
      const pick = best === 'max' ? Math.max(...nums) : Math.min(...nums);
      for (const v of nums)
        tr.append(
          el(
            'td',
            fmt ? /** @type {Intl.NumberFormat} */ (fmt).format(v) : `${Math.round(v)} h`,
            v === pick ? 'best' : '',
          ),
        );
      return tr;
    }),
  );

  if (tab === 'chart') {
    const top = Math.max(
      1,
      ...f.map((x) => x.parts.base + x.parts.bonus + x.parts.equity + x.parts.perks),
    );
    $('mix').replaceChildren(
      ...f.map((x, i) => {
        const li = el('li');
        const track = el('div', undefined, 'track');
        track.setAttribute('role', 'img');
        track.setAttribute(
          'aria-label',
          `${name(i)}: base ${money.format(x.parts.base)}, bonus ${money.format(x.parts.bonus)}, equity ${money.format(x.parts.equity)}, match and benefits ${money.format(x.parts.perks)}`,
        );
        for (const [k, cls] of [
          ['base', 'ink'],
          ['bonus', 'lime'],
          ['equity', 'pale'],
          ['perks', 'grey'],
        ]) {
          const seg = el('i', undefined, cls);
          seg.style.width = `${(x.parts[k] / top) * 100}%`;
          track.append(seg);
        }
        const head = el('div', undefined, 'mix-head');
        head.append(
          el('b', name(i)),
          el('span', money.format(x.parts.base + x.parts.bonus + x.parts.equity + x.parts.perks)),
        );
        li.append(head, track);
        return li;
      }),
    );
  }
  if (tab === 'convert') convert();
}

function convert() {
  const amount = Number(String($('c-amount').value).replace(/[^\d.]/g, ''));
  const hours = Number($('c-hours').value);
  const weeks = Number($('c-weeks').value);
  const per = $('c-per').value;
  const n = { hour: hours * weeks, day: 5 * weeks, week: weeks, month: 12, year: 1 };
  const ok = amount > 0 && hours >= 1 && hours <= 100 && weeks >= 1 && weeks <= 53;
  const yearly = amount * (n[per] ?? 1);
  $('c-out').replaceChildren(
    ...['hour', 'day', 'week', 'month', 'year'].map((p) => {
      const li = el('li', undefined, p === per ? 'from' : '');
      li.append(
        el('span', `A ${p}`),
        el('b', ok ? (yearly / n[p] >= 1000 ? money : cents).format(yearly / n[p]) : '—'),
      );
      return li;
    }),
  );
}

for (const id of ['c-amount', 'c-per', 'c-hours', 'c-weeks'])
  $(id).addEventListener(id === 'c-per' ? 'change' : 'input', () => {
    conv.amount = String($('c-amount').value).slice(0, 15);
    conv.per = $('c-per').value;
    conv.hours = String($('c-hours').value).slice(0, 5);
    conv.weeks = String($('c-weeks').value).slice(0, 5);
    save();
    convert();
  });
for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => {
    tab = t.dataset.tab ?? 'offers';
    save();
    update();
  });

function applyProps(props) {
  const currency = String(props.currency);
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 });
    cents = new Intl.NumberFormat('en', { style: 'currency', currency });
  } catch {
    money = new Intl.NumberFormat('en', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    });
    cents = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
  update();
}
$('c-amount').value = conv.amount;
$('c-per').value = conv.per;
$('c-hours').value = conv.hours;
$('c-weeks').value = conv.weeks;
buildInputs();
dash.onProps(applyProps);
applyProps(dash.props);
