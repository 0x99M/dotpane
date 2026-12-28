// Compares two countries with World Bank figures drawn as paired bars, and runs a flag and capital
// quiz from the World Bank's country list, keeping the score in pane storage.
const API = 'https://api.worldbank.org/v2/';
const WEEK = 7 * 86_400_000;
const INDICATORS = [
  ['SP.POP.TOTL', 'Population'],
  ['AG.LND.TOTL.K2', 'Land area'],
  ['DENSITY', 'People per km²'],
  ['NY.GDP.PCAP.CD', 'GDP per person'],
  ['SP.DYN.LE00.IN', 'Life expectancy'],
  ['SP.URB.TOTL.IN.ZS', 'Live in cities'],
  ['IT.NET.USER.ZS', 'Use the internet'],
];
const $ = (id) => document.getElementById(id);
/** @type {string[][]} [iso2, name, capital, region, income] */
let list = [];
let pair = ['FR', 'JP'];
let mode = 'flag';
let stats = { right: 0, asked: 0, streak: 0, best: 0 };
let answered = false;
let misses = 0;

function status(text) {
  $('status').hidden = !text;
  $('status').textContent = text;
}

const code = (v) =>
  String(v ?? '')
    .trim()
    .toUpperCase();
const find = (iso2) => list.find((c) => c[0] === iso2);

async function loadList() {
  const saved = /** @type {any} */ (await dash.storage.get('countries'));
  if (saved && Array.isArray(saved.list) && saved.list.length > 0 && Date.now() - saved.at < WEEK) {
    list = saved.list;
    return;
  }
  const res = await dash.fetch(`${API}country?format=json&per_page=400`, { cache: 3600 });
  if (!res.ok) throw new Error(`The World Bank answered ${res.status}`);
  const body = await res.json();
  list = (Array.isArray(body) && Array.isArray(body[1]) ? body[1] : [])
    .filter((c) => c.region?.id !== 'NA' && /^[A-Z0-9]{2}$/u.test(c.iso2Code ?? ''))
    .map((c) => [
      c.iso2Code,
      c.name,
      c.capitalCity ?? '',
      (c.region?.value ?? '').trim(),
      c.incomeLevel?.value ?? '',
    ])
    .sort((a, b) => a[1].localeCompare(b[1]));
  if (list.length > 0) await dash.storage.set('countries', { at: Date.now(), list });
}

function fillPickers() {
  for (const [id, value] of [
    ['pickA', pair[0]],
    ['pickB', pair[1]],
  ]) {
    const select = /** @type {HTMLSelectElement} */ ($(id));
    select.replaceChildren(
      ...list.map(([iso2, name]) => {
        const option = document.createElement('option');
        option.value = iso2;
        option.textContent = name;
        return option;
      }),
    );
    select.value = value;
  }
}

function format(id, v) {
  if (id === 'SP.POP.TOTL')
    return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
  if (id === 'AG.LND.TOTL.K2') return `${Math.round(v).toLocaleString('en')} km²`;
  if (id === 'DENSITY') return Math.round(v).toLocaleString('en');
  if (id === 'NY.GDP.PCAP.CD') return `$${Math.round(v).toLocaleString('en')}`;
  if (id === 'SP.DYN.LE00.IN') return `${v.toFixed(1)} yrs`;
  return `${v.toFixed(0)}%`;
}

function head(side, iso2) {
  const c = find(iso2);
  const flag = /** @type {HTMLImageElement} */ ($(`flag${side}`));
  flag.hidden = !c;
  flag.onerror = () => {
    flag.hidden = true;
  };
  if (c) {
    flag.src = `https://flagcdn.com/w80/${iso2.toLowerCase()}.png`;
    flag.alt = `Flag of ${c[1]}`;
  }
  $(`name${side}`).textContent = c ? c[1] : iso2 || 'Pick a country';
  $(`meta${side}`).textContent = c
    ? [c[2] && `Capital ${c[2]}`, c[3]].filter(Boolean).join(' · ')
    : 'Unknown code';
}

function bar(side, value, max, id, year) {
  const div = document.createElement('div');
  div.className = `bar ${side}`;
  const fill = document.createElement('i');
  const text = document.createElement('span');
  if (value === undefined) {
    text.textContent = 'No data';
  } else {
    fill.style.width = `${Math.max(1, (value / max) * 58)}%`;
    text.textContent = format(id, value);
    if (year) {
      const small = document.createElement('small');
      small.textContent = ` ${year}`;
      text.append(small);
    }
  }
  div.append(fill, text);
  return div;
}

async function compare() {
  const [a, b] = pair;
  head('A', a);
  head('B', b);
  if (!find(a) || !find(b)) {
    $('rows').replaceChildren();
    return status('Pick two countries from the lists.');
  }
  const ids = INDICATORS.map((i) => i[0]).filter((id) => id !== 'DENSITY');
  const res = await dash.fetch(
    `${API}country/${a};${b}/indicator/${ids.join(';')}?source=2&format=json&mrnev=1&per_page=50`,
    { cache: 3600 },
  );
  if (!res.ok) return status(`The World Bank answered ${res.status}. Trying again later.`);
  const body = await res.json();
  const rows = Array.isArray(body) && Array.isArray(body[1]) ? body[1] : [];
  const get = (iso2, id) => {
    const r = rows.find((x) => x.country?.id === iso2 && x.indicator?.id === id);
    return typeof r?.value === 'number' && Number.isFinite(r.value)
      ? { v: r.value, year: r.date }
      : undefined;
  };
  const value = (iso2, id) => {
    if (id !== 'DENSITY') return get(iso2, id);
    const pop = get(iso2, 'SP.POP.TOTL');
    const area = get(iso2, 'AG.LND.TOTL.K2');
    return pop && area && area.v > 0 ? { v: pop.v / area.v, year: pop.year } : undefined;
  };
  $('rows').replaceChildren(
    ...INDICATORS.map(([id, label]) => {
      const va = value(a, id);
      const vb = value(b, id);
      const max = Math.max(va?.v ?? 0, vb?.v ?? 0) || 1;
      const row = document.createElement('div');
      row.className = 'row';
      const name = document.createElement('span');
      name.className = 'label';
      name.textContent = label;
      row.append(name, bar('a', va?.v, max, id, va?.year), bar('b', vb?.v, max, id, vb?.year));
      return row;
    }),
  );
  status('');
}

// --- quiz -------------------------------------------------------------------------------------

function showScore() {
  $('score').textContent =
    `${stats.right} of ${stats.asked} right · streak ${stats.streak} · best ${stats.best}`;
}

function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function ask() {
  answered = false;
  $('feedback').textContent = '';
  const pool = mode === 'capital' ? list.filter((c) => c[2]) : list;
  if (pool.length < 4) {
    $('qtext').textContent = 'Loading countries…';
    return;
  }
  const [answer, ...others] = shuffle(pool).slice(0, 4);
  const flag = /** @type {HTMLImageElement} */ ($('qflag'));
  if (mode === 'flag') {
    flag.hidden = false;
    // A flag that does not load gets another question, a few times at most.
    flag.onerror = () => {
      misses += 1;
      if (misses < 5) ask();
    };
    flag.onload = () => {
      misses = 0;
    };
    flag.src = `https://flagcdn.com/w320/${answer[0].toLowerCase()}.png`;
    $('qtext').textContent = 'Which country has this flag?';
  } else {
    flag.hidden = true;
    $('qtext').textContent = `What is the capital of ${answer[1]}?`;
  }
  const label = (c) => (mode === 'capital' ? c[2] : c[1]);
  $('options').replaceChildren(
    ...shuffle([answer, ...others]).map((c) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label(c);
      button.dataset.right = String(c === answer);
      button.addEventListener('click', () => void choose(button, label(answer)));
      return button;
    }),
  );
}

async function choose(button, correct) {
  if (answered) return;
  answered = true;
  const right = button.dataset.right === 'true';
  stats.asked += 1;
  stats.right += right ? 1 : 0;
  stats.streak = right ? stats.streak + 1 : 0;
  stats.best = Math.max(stats.best, stats.streak);
  for (const b of $('options').querySelectorAll('button')) {
    b.disabled = true;
    if (b.dataset.right === 'true') b.classList.add('right');
  }
  if (!right) button.classList.add('wrong');
  $('feedback').textContent = right ? 'Right!' : `It was ${correct}.`;
  showScore();
  try {
    await dash.storage.set('quiz', stats);
  } catch (err) {
    dash.log('could not save the score:', err?.code ?? err);
  }
}

function setMode(next) {
  mode = next;
  $('mode-flag').setAttribute('aria-pressed', String(mode === 'flag'));
  $('mode-capital').setAttribute('aria-pressed', String(mode === 'capital'));
  ask();
}

function setTab(quiz) {
  $('tab-compare').setAttribute('aria-selected', String(!quiz));
  $('tab-quiz').setAttribute('aria-selected', String(quiz));
  $('compare').hidden = quiz;
  $('quiz').hidden = !quiz;
  if (quiz && !$('options').firstChild) ask();
}

$('tab-compare').addEventListener('click', () => setTab(false));
$('tab-quiz').addEventListener('click', () => setTab(true));
$('mode-flag').addEventListener('click', () => setMode('flag'));
$('mode-capital').addEventListener('click', () => setMode('capital'));
$('next').addEventListener('click', ask);
$('reset').addEventListener('click', () => {
  stats = { right: 0, asked: 0, streak: 0, best: 0 };
  showScore();
  void dash.storage.set('quiz', stats).catch(() => undefined);
});
for (const [id, i] of [
  ['pickA', 0],
  ['pickB', 1],
]) {
  $(id).addEventListener('change', (e) => {
    pair[i] = /** @type {HTMLSelectElement} */ (e.target).value;
    void dash.storage.set('pair', pair).catch(() => undefined);
    void compare().catch(fail);
  });
}

function fail(err) {
  status(`Could not reach the World Bank (${err?.code ?? err?.message ?? 'error'}).`);
  dash.log('World Bank call failed:', err?.code ?? err);
}

async function load(fromProps = false) {
  try {
    const saved = /** @type {any} */ (await dash.storage.get('quiz'));
    if (saved && Number.isFinite(saved.asked)) stats = { ...stats, ...saved };
    showScore();
    if (fromProps) await dash.storage.remove('pair');
    const savedPair = await dash.storage.get('pair');
    pair =
      Array.isArray(savedPair) && savedPair.length === 2
        ? savedPair.map(code)
        : [code(dash.props.countryA) || 'FR', code(dash.props.countryB) || 'JP'];
    await loadList();
    if (list.length === 0) return status('The World Bank sent no countries.');
    fillPickers();
    if (!$('quiz').hidden && !$('options').firstChild) ask();
    await compare();
  } catch (err) {
    fail(err);
  }
}

dash.refresh(21600, load);
dash.onProps(() => void load(true));
