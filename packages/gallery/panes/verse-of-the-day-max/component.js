// A Bible reading plan on bible-api.com (keyless, public-domain translations): a chapter a day with
// progress and a map of every chapter, kept in dash.storage, plus the verse of the day and a
// look-up for any passage. Each chapter or passage is one call, cached for an hour.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://bible-api.com';
const TRANSLATIONS = {
  'World English Bible': 'web',
  'King James Version': 'kjv',
  'American Standard Version (1901)': 'asv',
  'Berean Standard Bible': 'bsb',
  'Bible in Basic English': 'bbe',
  'World English Bible, British Edition': 'webbe',
  'Darby Bible': 'darby',
  'Douay-Rheims 1899 American Edition': 'dra',
};
const BOOKS = {
  GEN: ['Genesis', 50],
  PSA: ['Psalms', 150],
  PRO: ['Proverbs', 31],
  MAT: ['Matthew', 28],
  MRK: ['Mark', 16],
  LUK: ['Luke', 24],
  JHN: ['John', 21],
  ACT: ['Acts', 28],
  ROM: ['Romans', 16],
  '1CO': ['1 Corinthians', 16],
  '2CO': ['2 Corinthians', 13],
  GAL: ['Galatians', 6],
  EPH: ['Ephesians', 6],
  PHP: ['Philippians', 4],
  COL: ['Colossians', 4],
  '1TH': ['1 Thessalonians', 5],
  '2TH': ['2 Thessalonians', 3],
  '1TI': ['1 Timothy', 6],
  '2TI': ['2 Timothy', 4],
  TIT: ['Titus', 3],
  PHM: ['Philemon', 1],
  HEB: ['Hebrews', 13],
  JAS: ['James', 5],
  '1PE': ['1 Peter', 5],
  '2PE': ['2 Peter', 3],
  '1JN': ['1 John', 5],
  '2JN': ['2 John', 1],
  '3JN': ['3 John', 1],
  JUD: ['Jude', 1],
  REV: ['Revelation', 22],
};
const NT = [
  'MAT',
  'MRK',
  'LUK',
  'JHN',
  'ACT',
  'ROM',
  '1CO',
  '2CO',
  'GAL',
  'EPH',
  'PHP',
  'COL',
  '1TH',
  '2TH',
  '1TI',
  '2TI',
  'TIT',
  'PHM',
  'HEB',
  'JAS',
  '1PE',
  '2PE',
  '1JN',
  '2JN',
  '3JN',
  'JUD',
  'REV',
];
const PLANS = {
  'Gospels in 89 days': ['MAT', 'MRK', 'LUK', 'JHN'],
  'New Testament in 260 days': NT,
  'Psalms in 150 days': ['PSA'],
  'Proverbs in 31 days': ['PRO'],
  'Genesis in 50 days': ['GEN'],
};
const VOTD = [
  'Joshua 1:9',
  'Psalm 23:1-3',
  'Psalm 27:1',
  'Psalm 46:1',
  'Psalm 46:10',
  'Psalm 118:24',
  'Psalm 119:105',
  'Psalm 121:1-2',
  'Proverbs 3:5-6',
  'Proverbs 16:3',
  'Isaiah 26:3',
  'Isaiah 40:31',
  'Isaiah 41:10',
  'Jeremiah 29:11',
  'Lamentations 3:22-23',
  'Micah 6:8',
  'Matthew 5:14-16',
  'Matthew 6:33',
  'Matthew 11:28-30',
  'Mark 10:27',
  'Luke 6:31',
  'John 1:5',
  'John 3:16',
  'John 14:27',
  'John 16:33',
  'Romans 8:28',
  'Romans 12:2',
  'Romans 15:13',
  '1 Corinthians 13:4-7',
  '2 Corinthians 5:17',
  'Galatians 5:22-23',
  'Galatians 6:9',
  'Ephesians 4:32',
  'Philippians 4:6-7',
  'Philippians 4:13',
  'Colossians 3:23',
  '2 Timothy 1:7',
  'Hebrews 11:1',
  'James 1:5',
  '1 Peter 5:7',
  '1 John 4:18',
  'Revelation 21:4',
];
let planName = 'Gospels in 89 days';
let chapters = [];
/** @type {Record<string, { start: string, read: number[] }>} */
let plans = {};
let at = 0;
let lookedUp = false;
let confirmTimer = 0;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function ymd(d) {
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function daysSince(start) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(String(start));
  if (!m) return 0;
  const s = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.max(0, Math.round((new Date().setHours(0, 0, 0, 0) - s.getTime()) / 864e5));
}

function tr() {
  return TRANSLATIONS[String(dash.props.translation)] ?? 'web';
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function state() {
  if (!plans[planName]) plans[planName] = { start: ymd(new Date()), read: [] };
  return plans[planName];
}

async function save() {
  await dash.storage
    .set('plans', plans)
    .catch((err) => say(`Not saved (${String(err?.code ?? 'error')}).`));
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 3600 });
  if (res.status === 429) throw Object.assign(new Error('busy'), { status: 429 });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

function failText(err) {
  if (err?.status === 429) return 'bible-api.com is busy — try again in a moment.';
  if (err?.status === 404)
    return 'That passage was not found. Try a form like “John 3:16” or “Psalm 23”.';
  return err?.status
    ? `bible-api.com answered ${String(err.status)}.`
    : `Could not reach bible-api.com (${String(err?.code ?? 'error')}).`;
}

function label(i) {
  const c = chapters[i];
  return c ? `${String(BOOKS[c.book][0])} ${String(c.ch)}` : '';
}

/** Today's chapter: the first unread one, or the one the calendar has reached if that is later. */
function todayIndex() {
  const s = state();
  const read = new Set(s.read);
  const first = chapters.findIndex((_, i) => !read.has(i));
  return first < 0 ? chapters.length - 1 : first;
}

function renderStatus() {
  const s = state();
  const done = s.read.length;
  const total = chapters.length;
  const day = daysSince(s.start) + 1;
  // Behind: chapters the calendar expected up to yesterday that are not read yet.
  const behind = Math.max(0, Math.min(total, day - 1) - done);
  $('plan-name').textContent = planName;
  $('status').textContent =
    done >= total
      ? `Finished: all ${String(total)} chapters read.`
      : `Day ${String(day)} · ${String(done)} of ${String(total)} read${behind > 0 ? ` · ${String(behind)} behind` : ' · on track'}`;
  $('fill').style.width = `${String(Math.round((done / Math.max(1, total)) * 100))}%`;
  $('meter').setAttribute('aria-valuemax', String(total));
  $('meter').setAttribute('aria-valuenow', String(done));
}

function renderMap() {
  const read = new Set(state().read);
  const next = todayIndex();
  $('map').replaceChildren(
    ...chapters.map((c, i) => {
      const b = el(
        'button',
        `cell${read.has(i) ? ' read' : ''}${i === next ? ' next' : ''}${i === at && !lookedUp ? ' at' : ''}`,
      );
      b.type = 'button';
      b.title = `${label(i)}${read.has(i) ? ' · read' : ''}`;
      b.setAttribute('aria-label', b.title);
      if (c.ch === 1) b.textContent = c.book.slice(0, 3);
      b.addEventListener('click', () => void openChapter(i));
      return b;
    }),
  );
}

function renderVerses(verses) {
  $('text').replaceChildren(
    ...verses.map((v) => {
      const p = el('p');
      p.append(
        el('sup', '', String(v.verse ?? '')),
        document.createTextNode(
          ` ${String(v.text ?? '')
            .replace(/\s+/gu, ' ')
            .trim()}`,
        ),
      );
      return p;
    }),
  );
  $('text').scrollTop = 0;
}

function markButton() {
  const on = !lookedUp && state().read.includes(at);
  $('mark').hidden = lookedUp;
  $('mark').setAttribute('aria-pressed', String(on));
  $('mark').textContent = on ? '✓ Read' : 'Mark read';
  $('prev').disabled = !lookedUp && at <= 0;
  $('next').disabled = !lookedUp && at >= chapters.length - 1;
}

async function openChapter(i) {
  at = Math.max(0, Math.min(chapters.length - 1, i));
  lookedUp = false;
  const c = chapters[at];
  $('chapter').textContent = label(at);
  markButton();
  renderMap();
  try {
    const data = await get(`/data/${tr()}/${c.book}/${String(c.ch)}`);
    if (at !== i || lookedUp) return;
    renderVerses(Array.isArray(data?.verses) ? data.verses : []);
    $('tr').textContent = String(data?.translation?.name ?? '');
    say('');
  } catch (err) {
    say(failText(err));
  }
}

async function lookup(e) {
  e.preventDefault();
  const ref = String($('ref').value).trim();
  if (!ref) return;
  try {
    const data = await get(`/${encodeURIComponent(ref)}?translation=${tr()}`);
    lookedUp = true;
    $('chapter').textContent = String(data?.reference ?? ref);
    renderVerses(Array.isArray(data?.verses) ? data.verses : []);
    markButton();
    renderMap();
    say('');
  } catch (err) {
    say(failText(err));
  }
}

async function verseOfTheDay() {
  const day = ymd(new Date());
  /** @type {any} */
  const kept = await dash.storage.get('votd').catch(() => undefined);
  if (kept?.day === day && kept.tr === tr() && kept.text) {
    $('votd').textContent = `${String(kept.text)} — ${String(kept.ref)}`;
    return;
  }
  const n = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 1).getTime()) / 864e5);
  const ref = VOTD[n % VOTD.length];
  try {
    const data = await get(`/${encodeURIComponent(ref)}?translation=${tr()}`);
    const text = String(data?.text ?? '')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!text) return;
    $('votd').textContent = `${text} — ${String(data.reference || ref)}`;
    await dash.storage
      .set('votd', { day, tr: tr(), text, ref: String(data.reference || ref) })
      .catch(() => undefined);
  } catch {
    $('votd').textContent = '';
  }
}

function setup() {
  planName = String(dash.props.plan) in PLANS ? String(dash.props.plan) : 'Gospels in 89 days';
  chapters = PLANS[planName].flatMap((book) =>
    Array.from({ length: Number(BOOKS[book][1]) }, (_, k) => ({ book, ch: k + 1 })),
  );
}

let shownDay = '';
let shownPlan = '';

/** On a new day or plan, open today's chapter; otherwise leave the reader where it is. */
async function refresh() {
  setup();
  renderStatus();
  const day = ymd(new Date());
  if (day !== shownDay || planName !== shownPlan) {
    shownDay = day;
    shownPlan = planName;
    await openChapter(todayIndex());
  } else renderMap();
  await verseOfTheDay();
}

$('prev').addEventListener('click', () => void openChapter(lookedUp ? at : at - 1));
$('next').addEventListener('click', () => void openChapter(lookedUp ? at : at + 1));
$('mark').addEventListener('click', async () => {
  const s = state();
  s.read = s.read.includes(at)
    ? s.read.filter((i) => i !== at)
    : [...s.read, at].sort((a, b) => a - b);
  markButton();
  renderStatus();
  renderMap();
  await save();
});
$('lookup').addEventListener('submit', (e) => void lookup(e));
$('restart').addEventListener('click', async () => {
  // Two presses: the first asks, the second (within 4 seconds) clears this plan's progress.
  if (!confirmTimer) {
    $('restart').textContent = 'Press again to clear';
    confirmTimer = setTimeout(() => {
      confirmTimer = 0;
      $('restart').textContent = 'Start over';
    }, 4000);
    return;
  }
  clearTimeout(confirmTimer);
  confirmTimer = 0;
  $('restart').textContent = 'Start over';
  plans[planName] = { start: ymd(new Date()), read: [] };
  await save();
  shownDay = '';
  await refresh();
});
dash.onProps(() => {
  shownDay = '';
  void refresh();
});

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('plans');
    if (saved && typeof saved === 'object' && !Array.isArray(saved))
      for (const [k, v] of Object.entries(saved))
        if (k in PLANS && v && Array.isArray(v.read))
          plans[k] = {
            start: String(v.start ?? ymd(new Date())),
            read: v.read.filter(Number.isInteger),
          };
  } catch {
    // a fresh plan
  }
  setup();
  if (!plans[planName]) {
    state();
    await save();
  }
  dash.refresh(3600, refresh);
}

void start();
