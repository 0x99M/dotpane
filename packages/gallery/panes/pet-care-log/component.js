// A pet care log kept in dash.storage (times as ISO strings): one tap for a feed or a walk, today's entries with their
// times, and a countdown to the next vet, flea or worming date.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const KEEP_DAYS = 14;
const KINDS = { feed: 'Fed', walk: 'Walked' };
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const parseDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const between = (a, b) => Math.round((b.getTime() - a.getTime()) / 86400000);
const fmtTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

function clean(value) {
  const v = isObj(value) ? value : {};
  const log = (Array.isArray(v.log) ? v.log : [])
    .filter((e) => isObj(e) && Object.hasOwn(KINDS, e.k) && typeof e.t === 'string')
    .map((e) => ({ t: Date.parse(e.t), k: e.k }))
    .filter((e) => Number.isFinite(e.t))
    .sort((a, b) => a.t - b.t);
  const dates = (Array.isArray(v.dates) ? v.dates : [])
    .filter((d) => isObj(d) && str(d.name, 30) !== '' && typeof d.d === 'string' && DATE.test(d.d))
    .map((d, i) => ({ id: Number.isInteger(d.id) ? d.id : i + 1, name: str(d.name, 30), d: d.d }))
    .slice(0, 12);
  return { log, dates };
}

let props = dash.props;
let state = clean(undefined);
try {
  state = clean(await dash.storage.get('pet'));
} catch (err) {
  dash.log('could not read the log:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = addDays(today(), -KEEP_DAYS).getTime();
    state.log = state.log.filter((e) => e.t >= oldest);
    const stored = {
      log: state.log.map((e) => ({ t: new Date(e.t).toISOString(), k: e.k })),
      dates: state.dates,
    };
    dash.storage.set('pet', stored).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const meals = () => {
  const n = Number(props.meals);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : 2;
};
const todays = () => {
  const start = today().getTime();
  return state.log.filter((e) => e.t >= start);
};

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, cls, onClick, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 || h >= 10 ? `${h} h ago` : `${h} h ${m % 60} min ago`;
}

function render() {
  const pet = str(props.pet, 30) || 'Your pet';
  $('pet').textContent = pet;
  $('day').textContent = fmtDay.format(today());
  const list = todays();
  const fed = list.filter((e) => e.k === 'feed');
  const walks = list.filter((e) => e.k === 'walk');
  const lastFeed = fed[fed.length - 1];
  const lastWalk = walks[walks.length - 1];

  $('fed').replaceChildren(
    el('strong', '', `Fed ${fed.length}/${meals()}`),
    el('span', '', lastFeed ? ago(lastFeed.t) : 'not yet today'),
  );
  $('fed').setAttribute('aria-label', `Log a feed for ${pet}. ${fed.length} of ${meals()} today`);
  $('fed').classList.toggle('full', fed.length >= meals());
  $('walked').replaceChildren(
    el('strong', '', `Walked ${walks.length}`),
    el('span', '', lastWalk ? ago(lastWalk.t) : 'not yet today'),
  );
  $('walked').setAttribute('aria-label', `Log a walk for ${pet}. ${walks.length} today`);

  $('log').replaceChildren(
    ...[...list].reverse().map((e) => {
      const li = el('li');
      li.append(
        el('span', 'time', fmtTime.format(new Date(e.t))),
        el('span', 'what', KINDS[e.k]),
        btn(
          '×',
          'del',
          () => {
            state.log = state.log.filter((x) => x !== e);
            save();
            render();
          },
          `Undo ${KINDS[e.k]} at ${fmtTime.format(new Date(e.t))}`,
        ),
      );
      return li;
    }),
  );
  if (list.length === 0) $('log').append(el('li', 'none', 'Nothing logged today.'));

  const now = today();
  const dates = state.dates
    .map((d) => ({ ...d, n: between(now, parseDay(d.d)) }))
    .sort((a, b) => a.n - b.n);
  $('dates').replaceChildren(
    ...dates.map((d) => {
      const li = el('li', d.n < 0 ? 'late' : d.n <= 7 ? 'soon' : '');
      const when =
        d.n < 0 ? `${-d.n} d ago` : d.n === 0 ? 'today' : d.n === 1 ? 'tomorrow' : `in ${d.n} d`;
      const x = btn(
        '×',
        'del',
        () => {
          state.dates = state.dates.filter((y) => y.id !== d.id);
          save();
          render();
        },
        `Remove ${d.name}`,
      );
      const name = el('span', 'what', d.name);
      name.title = fmtDay.format(parseDay(d.d));
      li.append(name, el('span', 'time', when), x);
      return li;
    }),
  );
  if (dates.length === 0) $('dates').append(el('li', 'none', 'Add the next vet or flea date.'));
}

function log(k) {
  state.log.push({ t: Date.now(), k });
  save();
  render();
}
$('fed').addEventListener('click', () => log('feed'));
$('walked').addEventListener('click', () => log('walk'));
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = str($('what').value, 30);
  const d = String($('when').value);
  if (name === '' || !DATE.test(d) || state.dates.length >= 12) return;
  const id = Math.max(0, ...state.dates.map((x) => x.id)) + 1;
  state.dates.push({ id, name, d });
  $('what').value = '';
  $('when').value = '';
  save();
  render();
});

// Keep "x min ago" fresh, and start the new day empty after midnight.
function tick() {
  render();
  setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
}

dash.onProps((p) => {
  props = p;
  render();
});
setTimeout(tick, 60000 - (Date.now() % 60000) + 50);
render();
