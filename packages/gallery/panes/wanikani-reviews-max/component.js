// WaniKani study board. Every 10 minutes the summary report (lessons, reviews, 24-hour forecast).
// Every 3 hours, kept in dash.storage: your level, kanji passed at it, items per SRS stage, days
// per level and the items you get wrong most. Your API token is a placeholder; all reads.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://api.wanikani.com/v2';
const HEADERS = {
  authorization: 'Bearer {{secrets.WANIKANI_TOKEN}}',
  'wanikani-revision': '20170710',
};
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86400000;
const SLOW = 3 * 3600000;
const STAGES = [
  ['Apprentice', '1,2,3,4'],
  ['Guru', '5,6'],
  ['Master', '7'],
  ['Enlightened', '8'],
  ['Burned', '9'],
];
const fmt = new Intl.NumberFormat('en');
/** @type {any} */
let slow = null;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function problem(status) {
  if (status === 401) return 'WaniKani answered 401 — check the token.';
  if (status === 429) return 'WaniKani asked us to slow down. Trying again later.';
  return `WaniKani answered ${String(status)} — trying again later.`;
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok) throw Object.assign(new Error('status'), { status: res.status });
  return /** @type {Promise<any>} */ (res.json());
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function when(t) {
  const min = Math.round((t - Date.now()) / 60000);
  if (min < 60) return `in ${String(Math.max(min, 1))} min`;
  if (min < 1440)
    return new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(t);
  return new Intl.DateTimeFormat('en', { weekday: 'short', hour: 'numeric' }).format(t);
}

function renderSummary(data) {
  const now = Date.now();
  const size = (x) => (Array.isArray(x?.subject_ids) ? x.subject_ids.length : 0);
  const lessons = (data?.lessons ?? [])
    .filter((x) => Date.parse(x?.available_at) <= now)
    .reduce((s, x) => s + size(x), 0);
  const reviewsList = Array.isArray(data?.reviews) ? data.reviews : [];
  const reviews = reviewsList
    .filter((x) => Date.parse(x?.available_at) <= now)
    .reduce((s, x) => s + size(x), 0);
  $('lessons').textContent = fmt.format(lessons);
  $('reviews').textContent = fmt.format(reviews);
  $('t-lessons').classList.toggle('on', lessons > 0);
  $('t-reviews').classList.toggle('on', reviews > 0);
  const future = reviewsList.filter((x) => Date.parse(x?.available_at) > now);
  const next = future.find((x) => size(x) > 0);
  $('next').textContent = next
    ? `${fmt.format(size(next))} ${when(Date.parse(next.available_at))}`
    : 'None today';

  // 24 hourly bars, with a line for the running total on top of what is waiting now.
  const hours = Array.from({ length: 24 }, (_, i) => {
    const from = now + i * 3600000;
    return future
      .filter((x) => {
        const t = Date.parse(x.available_at);
        return t > from - (i === 0 ? 3600000 : 0) && t <= from + 3600000;
      })
      .reduce((s, x) => s + size(x), 0);
  });
  const total = hours.reduce((a, b) => a + b, 0);
  const top = Math.max(1, ...hours);
  const peak = Math.max(1, reviews + total);
  const w = 480 / 24;
  $('bars').replaceChildren(
    ...hours.map((n, i) => {
      const h = n ? Math.max((n / top) * 80, 2) : 0;
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (89 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      rect.setAttribute('class', n === top && n > 0 ? 'peak' : 'bar');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${new Intl.DateTimeFormat('en', { hour: 'numeric' }).format(now + (i + 1) * 3600000)}: ${String(n)} reviews`;
      rect.append(tip);
      return rect;
    }),
  );
  let run = reviews;
  const pts = [`0,${(89 - (run / peak) * 84).toFixed(1)}`];
  hours.forEach((n, i) => {
    run += n;
    pts.push(`${((i + 1) * w).toFixed(1)},${(89 - (run / peak) * 84).toFixed(1)}`);
  });
  $('cum').setAttribute('points', pts.join(' '));
  $('day-total').textContent =
    `${fmt.format(total)} more · ${fmt.format(reviews + total)} if you wait`;
  const busiest = hours.indexOf(top);
  $('forecast').setAttribute(
    'aria-label',
    `Review forecast: ${String(total)} reviews in the next 24 hours${total ? `, the most (${String(top)}) in hour ${String(busiest + 1)}` : ''}`,
  );
}

async function refreshSlow() {
  if (slow && Date.now() - slow.at < SLOW && slow.weakAt === Number(dash.props.weak)) return;
  const user = await get('/user');
  const level = Number(user?.data?.level) || 1;
  const weakBelow = Math.round(Number(dash.props.weak) || 75);
  const [progressions, kanjiDone, kanjiAll, weak, ...stages] = await Promise.all([
    get('/level_progressions'),
    get(`/assignments?levels=${String(level)}&subject_types=kanji&hidden=false`),
    get(`/subjects?levels=${String(level)}&types=kanji&hidden=false`),
    get(`/review_statistics?hidden=false&percentages_less_than=${String(weakBelow)}`),
    ...STAGES.map(([, s]) => get(`/assignments?srs_stages=${s}&hidden=false&started=true`)),
  ]);
  const worst = (Array.isArray(weak?.data) ? weak.data : [])
    .map((s) => s?.data)
    .filter((d) => d && Number.isFinite(d.percentage_correct))
    .sort((a, b) => a.percentage_correct - b.percentage_correct)
    .slice(0, 6);
  let subjects = [];
  if (worst.length) {
    const body = await get(`/subjects?ids=${worst.map((d) => d.subject_id).join(',')}`);
    subjects = Array.isArray(body?.data) ? body.data : [];
  }
  const byId = new Map(subjects.map((s) => [s.id, s]));
  slow = {
    at: Date.now(),
    weakAt: Number(dash.props.weak),
    user: String(user?.data?.username ?? ''),
    level,
    passed: (Array.isArray(kanjiDone?.data) ? kanjiDone.data : []).filter((a) => a?.data?.passed_at)
      .length,
    kanji: Number(kanjiAll?.total_count) || 0,
    stages: stages.map((s) => Number(s?.total_count) || 0),
    levels: (Array.isArray(progressions?.data) ? progressions.data : [])
      .map((p) => p?.data)
      .filter((d) => d && !d.abandoned_at && Number.isFinite(Date.parse(d.unlocked_at)))
      .map((d) => ({
        level: d.level,
        days: ((Date.parse(d.passed_at) || Date.now()) - Date.parse(d.unlocked_at)) / DAY,
        now: !d.passed_at,
      }))
      .slice(-8),
    weakTotal: Number(weak?.total_count) || 0,
    weakBelow,
    weak: worst.map((d) => {
      const s = byId.get(d.subject_id)?.data ?? {};
      return {
        type: d.subject_type,
        text: String(s.characters || s.slug || '?'),
        meaning: String((s.meanings ?? []).find((m) => m?.primary)?.meaning ?? ''),
        pct: d.percentage_correct,
      };
    }),
  };
  await dash.storage.set('slow', slow).catch(() => undefined);
}

function renderSlow() {
  if (!slow) return;
  $('who').textContent = slow.user ? `${slow.user} · WaniKani` : 'WaniKani study';
  const need = Math.ceil(slow.kanji * 0.9);
  $('level-label').textContent = `Level ${String(slow.level)} kanji`;
  $('kanji').textContent = slow.kanji
    ? `${String(slow.passed)} / ${String(need)} to level up`
    : 'No kanji at this level';
  $('kanji-fill').style.width =
    `${String(need ? Math.min(100, Math.round((slow.passed / need) * 100)) : 0)}%`;
  $('kanji-track').setAttribute(
    'aria-label',
    `${String(slow.passed)} of the ${String(need)} kanji needed to level up are passed`,
  );

  const total = Math.max(
    1,
    slow.stages.reduce((a, b) => a + b, 0),
  );
  $('stages').replaceChildren(
    ...STAGES.map(([name], i) => {
      const li = el('li');
      li.style.setProperty('--share', `${String((slow.stages[i] / total) * 100)}%`);
      li.append(el('span', 'small', name), el('span', 'num', fmt.format(slow.stages[i] ?? 0)));
      return li;
    }),
  );

  const most = Math.max(1, ...slow.levels.map((l) => l.days));
  $('levels').replaceChildren(
    ...slow.levels.map((l) => {
      const li = el('li', l.now ? 'now' : '');
      const bar = el('span', 'bar');
      const fill = el('span');
      fill.style.width = `${String(Math.max(2, Math.round((l.days / most) * 100)))}%`;
      bar.append(fill);
      li.append(
        el('span', 'small', `L${String(l.level)}`),
        bar,
        el(
          'span',
          'num',
          `${l.days < 10 ? l.days.toFixed(1) : Math.round(l.days)} d${l.now ? ' so far' : ''}`,
        ),
      );
      return li;
    }),
  );
  if (slow.levels.length === 0) $('levels').append(el('li', 'small', 'No level history yet.'));

  $('weak-total').textContent =
    `${fmt.format(slow.weakTotal)} under ${String(slow.weakBelow)}% correct`;
  $('weak').replaceChildren(
    ...slow.weak.map((w) => {
      const li = el('li', String(w.type));
      li.append(
        el('span', 'ja', w.text),
        el('span', 'small', w.meaning),
        el('span', 'num', `${String(Math.round(w.pct))}%`),
      );
      return li;
    }),
  );
  if (slow.weak.length === 0) $('weak').append(el('li', 'small', 'No weak items. Nice!'));
}

async function load() {
  try {
    const summary = await get('/summary');
    renderSummary(summary?.data);
    await refreshSlow();
    renderSlow();
    say('');
    $('note').textContent =
      `Updated ${new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(Date.now())}`;
  } catch (err) {
    say(
      err?.status
        ? problem(err.status)
        : `Could not reach WaniKani (${String(err?.code ?? 'error')}).`,
    );
  }
}

async function start() {
  try {
    /** @type {any} */
    const saved = await dash.storage.get('slow');
    if (saved && Number.isFinite(saved.at) && Array.isArray(saved.stages)) slow = saved;
  } catch {
    // read it all again
  }
  renderSlow();
  dash.refresh(600, load);
}

dash.onProps(load);
void start();
