// The book you are reading now: the page you are on, pages read today and a progress bar.
// Progress and a short per-day log are kept in dash.storage.
const KEEP_DAYS = 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const $ = (id) => document.getElementById(id);
const field = (id) => /** @type {HTMLInputElement} */ (document.getElementById(id));
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fmt = new Intl.NumberFormat('en-GB');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function clean(v) {
  if (!isObj(v)) return { title: '', page: 0, log: {} };
  const log = isObj(v.log)
    ? Object.fromEntries(
        Object.entries(v.log).filter(([k, n]) => DATE.test(k) && Number.isFinite(n)),
      )
    : {};
  return {
    title: typeof v.title === 'string' ? v.title.slice(0, 120) : '',
    page: Number.isFinite(v.page) ? Math.max(0, Math.round(v.page)) : 0,
    log,
  };
}

let state = { title: '', page: 0, log: {} };
try {
  state = clean(await dash.storage.get('progress'));
} catch (err) {
  dash.log('could not read progress:', err.code ?? err);
}
let title = '';
let pages = 1;
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    state.log = Object.fromEntries(
      Object.entries(state.log).filter(([k, n]) => k >= oldest && n > 0),
    );
    dash.storage.set('progress', state).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function setPage(page) {
  const next = Math.max(0, Math.min(pages, Math.round(page)));
  const key = dayKey(new Date());
  state.log[key] = Math.max(0, (state.log[key] ?? 0) + next - state.page);
  state.page = next;
  save();
  render();
}

function render() {
  const pct = Math.round((state.page / pages) * 100);
  const left = pages - state.page;
  $('title').textContent = title;
  $('pct').textContent = `${pct}%`;
  $('fill').style.width = `${pct}%`;
  $('bar').setAttribute('aria-valuenow', String(pct));
  const today = state.log[dayKey(new Date())] ?? 0;
  $('today').textContent = fmt.format(today);
  $('today-label').textContent = today === 1 ? 'page today' : 'pages today';
  // Pace over the last 7 days, to say roughly when the book will be done.
  let week = 0;
  for (let i = 0; i < 7; i += 1) week += state.log[dayKey(addDays(new Date(), -i))] ?? 0;
  const days = week > 0 ? Math.ceil(left / (week / 7)) : 0;
  $('where').textContent =
    left === 0
      ? `Finished, all ${fmt.format(pages)} pages. Set your next book in the settings.`
      : `Page ${fmt.format(state.page)} of ${fmt.format(pages)} · ${fmt.format(left)} left${
          days > 0 ? ` · about ${days} day${days === 1 ? '' : 's'} at this week's pace` : ''
        }`;
  field('page').max = String(pages);
  field('page').placeholder = String(state.page);
}

function setProps(props) {
  title =
    String(props.title ?? '')
      .trim()
      .slice(0, 120) || 'My book';
  const n = Number(props.pages);
  pages = Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), 5000) : 1;
  // A different book starts again from the first page.
  if (state.title !== title) {
    state.title = title;
    state.page = 0;
    save();
  }
  state.page = Math.min(state.page, pages);
  render();
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = Number(field('page').value);
  if (field('page').value === '' || !Number.isFinite(n)) return;
  field('page').value = '';
  setPage(n);
});
$('ten').addEventListener('click', () => setPage(state.page + 10));

dash.onProps(setProps);
setProps(dash.props);
