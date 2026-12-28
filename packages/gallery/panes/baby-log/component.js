// A baby log kept in dash.storage: feeds (left, right or bottle), sleeps with a running timer
// and nappies, with how long ago the last feed was and today's counts.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MIN = 60000;
const KEEP_DAYS = 14;
const SIDES = { L: 'Left', R: 'Right', bottle: 'Bottle' };
const OZ = 29.5735;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ms = (v) => (typeof v === 'string' ? Date.parse(v) : NaN);
const iso = (t) => `${new Date(t).toISOString().slice(0, 16)}Z`;
const fmtTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

function dur(t) {
  const m = Math.max(0, Math.floor(t / MIN));
  if (m < 1) return 'under a minute';
  const h = Math.floor(m / 60);
  return h > 0 ? `${h} h ${m % 60} m` : `${m} m`;
}

// Stored data comes back as whatever was saved; keep only well-formed entries, oldest first.
function clean(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const e of value) {
    if (!isObj(e) || !Number.isFinite(ms(e.t))) continue;
    const t = iso(ms(e.t));
    if (e.kind === 'feed') {
      const side = typeof e.side === 'string' && Object.hasOwn(SIDES, e.side) ? e.side : 'L';
      const ml = Number.isFinite(e.ml) ? Math.min(999, Math.max(0, Math.round(e.ml))) : 0;
      out.push(side === 'bottle' ? { kind: 'feed', t, side, ml } : { kind: 'feed', t, side });
    } else if (e.kind === 'sleep') {
      const end = ms(e.end);
      out.push({ kind: 'sleep', t, end: end >= ms(t) ? iso(end) : '' });
    } else if (e.kind === 'nappy') {
      const dirty = e.dirty === true;
      out.push({ kind: 'nappy', t, wet: e.wet === true || !dirty, dirty });
    }
  }
  out.sort((a, b) => a.t.localeCompare(b.t));
  // Only the newest sleep may still be running.
  let last = -1;
  out.forEach((e, i) => {
    if (e.kind === 'sleep') last = i;
  });
  return out
    .filter((e, i) => e.kind !== 'sleep' || e.end !== '' || i === last)
    .map((e, i) => ({ id: i + 1, ...e }));
}

let unit = dash.props.unit === 'oz' ? 'oz' : 'ml';
let log = [];
try {
  log = clean(await dash.storage.get('log'));
} catch (err) {
  dash.log('could not read the log:', err.code ?? err);
}
let timer;

const amountText = (ml) =>
  unit === 'oz' ? `${(Math.round((ml / OZ) * 10) / 10).toFixed(1)} oz` : `${ml} ml`;

function bottleDefault() {
  const n = Number(dash.props.bottle);
  return Number.isFinite(n) && n > 0 ? Math.min(999, n) : unit === 'oz' ? 4 : 120;
}

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = Date.now() - KEEP_DAYS * 86400000;
    log = log.filter((e) => ms(e.t) >= oldest || (e.kind === 'sleep' && e.end === ''));
    dash.storage.set('log', log).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const nextId = () => Math.max(0, ...log.map((e) => e.id)) + 1;
const running = () => log.find((e) => e.kind === 'sleep' && e.end === '');
function lastOf(kind) {
  for (let i = log.length - 1; i >= 0; i -= 1) if (log[i].kind === kind) return log[i];
  return undefined;
}
const startOfToday = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

function add(entry, button) {
  log.push({ id: nextId(), t: iso(Date.now()), ...entry });
  save();
  render();
  if (button) {
    button.classList.add('flash');
    setTimeout(() => button.classList.remove('flash'), 600);
  }
}

function describe(e) {
  if (e.kind === 'feed')
    return e.side === 'bottle' ? `Bottle · ${amountText(e.ml)}` : `Feed · ${SIDES[e.side]}`;
  if (e.kind === 'nappy')
    return `Nappy · ${e.wet && e.dirty ? 'wet and dirty' : e.dirty ? 'dirty' : 'wet'}`;
  if (e.end === '') return 'Sleep · still asleep';
  return `Sleep · ${dur(ms(e.end) - ms(e.t))}, woke ${fmtTime.format(ms(e.end))}`;
}

function renderStatus() {
  const now = Date.now();
  const from = startOfToday();
  const today = log.filter((e) => ms(e.t) >= from);
  let sleep = 0;
  for (const e of log)
    if (e.kind === 'sleep') {
      const a = Math.max(ms(e.t), from);
      const b = e.end === '' ? now : ms(e.end);
      if (b > a) sleep += b - a;
    }
  const feeds = today.filter((e) => e.kind === 'feed').length;
  const nappies = today.filter((e) => e.kind === 'nappy').length;
  $('day').textContent = `Today · ${fmtDay.format(now)}`;
  $('counts').textContent =
    `${feeds} feeds · ${dur(sleep).replace('under a minute', '0 m')} sleep · ${nappies} nappies`;

  const feed = lastOf('feed');
  $('lastfeed').textContent = feed
    ? `${dur(now - ms(feed.t))} ago · ${feed.side === 'bottle' ? amountText(feed.ml) : SIDES[feed.side]}`
    : 'None yet';
  $('feedbox').title = feed ? `Started ${fmtTime.format(ms(feed.t))}` : '';

  const run = running();
  const slept = lastOf('sleep');
  $('sleepbox').classList.toggle('on', Boolean(run));
  $('sleeplabel').textContent = run ? 'Asleep for' : 'Awake for';
  $('sleepnow').textContent = run
    ? dur(now - ms(run.t))
    : slept
      ? dur(now - ms(slept.end))
      : 'No sleep logged';
  const b = $('sleep');
  b.textContent = run ? 'Woke up' : 'Asleep';
  b.classList.toggle('stop', Boolean(run));
  b.setAttribute('aria-pressed', String(Boolean(run)));
}

function remove(e, b) {
  if (b.dataset.armed !== '1') {
    b.dataset.armed = '1';
    b.textContent = 'Sure?';
    setTimeout(() => {
      b.dataset.armed = '';
      b.textContent = '×';
    }, 3000);
    return;
  }
  log = log.filter((x) => x.id !== e.id);
  save();
  render();
}

function render() {
  renderStatus();
  const recent = log.slice(-8).reverse();
  $('empty').hidden = log.length > 0;
  $('recent').replaceChildren(
    ...recent.map((e) => {
      const li = document.createElement('li');
      const time = document.createElement('span');
      time.className = 'time';
      time.textContent = fmtTime.format(ms(e.t));
      time.title = fmtDay.format(ms(e.t));
      const what = document.createElement('span');
      what.className = 'what';
      what.textContent = describe(e);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'undo';
      b.textContent = '×';
      b.setAttribute('aria-label', `Remove ${describe(e)} at ${fmtTime.format(ms(e.t))}`);
      b.addEventListener('click', () => remove(e, b));
      li.append(time, what, b);
      return li;
    }),
  );
}

for (const b of document.querySelectorAll('[data-feed]'))
  b.addEventListener('click', () => {
    const side = b.getAttribute('data-feed') ?? 'L';
    if (side !== 'bottle') return add({ kind: 'feed', side }, b);
    const n = Number($('amount').value);
    if (!(n > 0 && n <= 999)) return $('amount').focus();
    const ml = Math.min(999, Math.round(unit === 'oz' ? n * OZ : n));
    add({ kind: 'feed', side, ml }, b);
  });

for (const b of document.querySelectorAll('[data-nappy]'))
  b.addEventListener('click', () => {
    const kind = b.getAttribute('data-nappy');
    add({ kind: 'nappy', wet: kind !== 'dirty', dirty: kind !== 'wet' }, b);
  });

$('sleep').addEventListener('click', () => {
  const run = running();
  if (run) {
    run.end = iso(Math.max(Date.now(), ms(run.t)));
    save();
    render();
  } else add({ kind: 'sleep', end: '' });
  $('sleep').focus();
});

// "Ago" times move on their own; redraw the status every 30 seconds.
function tick() {
  renderStatus();
  setTimeout(tick, 30000);
}

dash.onProps((props) => {
  unit = props.unit === 'oz' ? 'oz' : 'ml';
  $('amount').value = String(bottleDefault());
  render();
});
$('amount').value = String(bottleDefault());
render();
setTimeout(tick, 30000);
