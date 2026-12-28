// A weekly review journal kept in dash.storage, one key per week: guided questions with last
// week's plans beside you, a searchable archive, a review streak and a chart of week ratings.
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const answer = /** @type {HTMLTextAreaElement} */ ($('answer'));
const back = /** @type {HTMLButtonElement} */ ($('back'));
const forward = /** @type {HTMLButtonElement} */ ($('forward'));
const find = /** @type {HTMLInputElement} */ ($('find'));
const KEEP_WEEKS = 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const PREFIX = 'w:';
const RATING_Q = 'How was the week overall?';
const RATINGS = ['', 'Rough', 'Meh', 'Okay', 'Good', 'Great'];
const DAYS = { Friday: 5, Saturday: 6, Sunday: 0 };

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fromKey = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const shift = (k, weeks) => dayKey(addDays(fromKey(k), weeks * 7));
const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const range = (k) => `${fmt.format(fromKey(k))} – ${fmt.format(addDays(fromKey(k), 6))}`;
const plural = (n, w) => `${String(n)} ${w}${n === 1 ? '' : 's'}`;

function questionsFrom(props) {
  const raw = Array.isArray(props.questions) ? props.questions : [];
  const list = [...new Set(raw.map((q) => String(q).trim().slice(0, 120)).filter(Boolean))];
  return (list.length > 0 ? list : ['What went well this week?']).slice(0, 6);
}

function cleanReview(v) {
  const r = v !== null && typeof v === 'object' ? v : {};
  const answers = {};
  if (r.answers && typeof r.answers === 'object')
    for (const [q, a] of Object.entries(r.answers))
      if (typeof a === 'string') answers[q.slice(0, 120)] = a.slice(0, 400);
  return {
    order: Array.isArray(r.order) ? r.order.filter((q) => typeof q === 'string').slice(0, 6) : [],
    answers,
    rating: Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5 ? r.rating : 0,
    done: typeof r.done === 'string' && DATE.test(r.done) ? r.done : '',
  };
}

let questions = questionsFrom(dash.props);
let reviewDay = DAYS[String(dash.props.reviewDay)] ?? 5;
/** @type {Record<string, any>} */
let reviews = {};
try {
  const keys = (await dash.storage.keys()).filter((k) => DATE.test(k.slice(PREFIX.length)));
  const values = await Promise.all(keys.map((k) => dash.storage.get(k)));
  keys.forEach((k, i) => {
    reviews[k.slice(PREFIX.length)] = cleanReview(values[i]);
  });
} catch (err) {
  dash.log('could not read the reviews:', err.code ?? err);
}
let thisWeek = dayKey(mondayOf(new Date()));
let week = thisWeek;
let step = 0;
let editing = false;
let view = 'review';
let opened = '';
const dirty = new Set();
let timer;

const review = (k = week) => (reviews[k] ??= cleanReview(null));
const asked = (k = week) => {
  const r = review(k);
  return r.done && r.order.length > 0 ? r.order : questions;
};
const hasContent = (r) => r.rating > 0 || Object.values(r.answers).some((a) => a.trim() !== '');

// Each week is its own key; old weeks beyond the limit are removed.
function save(k = week) {
  dirty.add(k);
  clearTimeout(timer);
  timer = setTimeout(() => {
    const writes = [...dirty].map((d) =>
      hasContent(reviews[d])
        ? dash.storage.set(PREFIX + d, reviews[d])
        : dash.storage.remove(PREFIX + d),
    );
    dirty.clear();
    const stored = Object.keys(reviews)
      .filter((d) => hasContent(reviews[d]))
      .sort();
    const old = new Set(stored.slice(0, Math.max(0, stored.length - KEEP_WEEKS)));
    for (const d of old) writes.push(dash.storage.remove(PREFIX + d));
    if (old.size > 0)
      reviews = Object.fromEntries(Object.entries(reviews).filter(([d]) => !old.has(d)));
    Promise.all(writes).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// Weeks in a row with a finished review, up to this week (or last week while this one is open).
function streaks() {
  const done = (k) => Boolean(reviews[k]?.done);
  let k = done(thisWeek) ? thisWeek : shift(thisWeek, -1);
  let current = 0;
  while (done(k)) {
    current += 1;
    k = shift(k, -1);
  }
  let longest = 0;
  let run = 0;
  let prev = '';
  for (const d of Object.keys(reviews).filter(done).sort()) {
    run = prev && shift(prev, 1) === d ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = d;
  }
  return { current, longest };
}

function renderStreak() {
  const { current } = streaks();
  const el = $('streak');
  el.className = current > 0 ? 'streak on' : 'streak';
  el.textContent = current > 0 ? `Streak ${plural(current, 'week')}` : 'No streak yet';
}

function isDue() {
  if (week !== thisWeek || review().done) return false;
  const day = new Date().getDay();
  // Days of this week from the review day to Sunday.
  const order = (d) => (d + 6) % 7;
  return order(day) >= order(reviewDay);
}

function renderTitle() {
  $('week').textContent =
    week === thisWeek
      ? `This week · ${range(week)}`
      : week === shift(thisWeek, -1)
        ? `Last week · ${range(week)}`
        : range(week);
  const r = review();
  const qs = asked();
  const filled = qs.filter((q) => (r.answers[q] ?? '').trim() !== '').length;
  const status = $('status');
  if (r.done) {
    status.className = 'done';
    status.textContent = `Done${r.rating ? ` · ${RATINGS[r.rating]}` : ''}`;
  } else if (isDue()) {
    status.className = 'due';
    status.textContent = 'Review due';
  } else {
    status.className = '';
    status.textContent =
      filled > 0 || r.rating > 0 ? `${String(filled)} of ${String(qs.length)}` : 'Not started';
  }
}

function renderSteps() {
  const r = review();
  const qs = asked();
  const reading = r.done !== '' && !editing;
  $('steps').replaceChildren(
    ...Array.from({ length: qs.length + 1 }, (_, i) => {
      const li = document.createElement('li');
      const has = i < qs.length ? (r.answers[qs[i]] ?? '').trim() !== '' : r.rating > 0;
      li.className = i === step && !reading ? 'here' : has ? 'filled' : '';
      li.title = i < qs.length ? qs[i] : RATING_Q;
      return li;
    }),
  );
}

// The week before's answer to its last question: usually the plans for this week.
function renderLast() {
  const prev = reviews[shift(week, -1)];
  const qs = prev ? (prev.order.length > 0 ? prev.order : questions) : [];
  const q = qs[qs.length - 1];
  const text = prev && q ? (prev.answers[q] ?? '').trim() : '';
  $('last').hidden = text === '';
  if (text) {
    $('last-q').textContent = `Last week: ${q}`;
    $('last-a').textContent = text;
  }
}

function fillAnswers(dl, k) {
  const r = review(k);
  const nodes = [];
  for (const q of asked(k)) {
    const dt = document.createElement('dt');
    dt.textContent = q;
    const dd = document.createElement('dd');
    dd.dataset.dashPrivate = '';
    const a = (r.answers[q] ?? '').trim();
    dd.textContent = a || 'No answer';
    if (!a) dd.className = 'none';
    nodes.push(dt, dd);
  }
  const dt = document.createElement('dt');
  dt.textContent = RATING_Q;
  const dd = document.createElement('dd');
  dd.textContent = r.rating ? `${String(r.rating)} of 5 · ${RATINGS[r.rating]}` : 'Not rated';
  if (!r.rating) dd.className = 'none';
  nodes.push(dt, dd);
  dl.replaceChildren(...nodes);
}

function renderAsk() {
  const r = review();
  const qs = asked();
  const onRating = step >= qs.length;
  $('q').textContent = onRating ? RATING_Q : qs[step];
  answer.hidden = onRating;
  $('rate').hidden = !onRating;
  if (!onRating) answer.value = r.answers[qs[step]] ?? '';
  else
    $('rate').replaceChildren(
      ...[1, 2, 3, 4, 5].map((n) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = String(n);
        b.title = RATINGS[n];
        b.setAttribute('aria-label', `${String(n)}, ${RATINGS[n]}`);
        b.setAttribute('aria-pressed', String(r.rating === n));
        b.addEventListener('click', () => {
          r.rating = n;
          save();
          renderReview();
        });
        return b;
      }),
    );
  back.disabled = step === 0;
  forward.textContent = onRating ? 'Finish' : 'Next';
  $('count').textContent = `${String(step + 1)} of ${String(qs.length + 1)}`;
}

function renderReview() {
  const reading = review().done !== '' && !editing;
  $('ask').hidden = reading;
  $('read').hidden = !reading;
  renderTitle();
  renderSteps();
  renderLast();
  if (reading) fillAnswers($('answers'), week);
  else renderAsk();
}

// Text with every match of q wrapped in <mark>, built from text nodes.
function highlighted(text, q) {
  const span = document.createElement('span');
  span.className = 'snip';
  span.dataset.dashPrivate = '';
  if (!q) {
    span.textContent = text;
    return span;
  }
  const lower = text.toLowerCase();
  let at = lower.indexOf(q);
  const start = Math.max(0, at - 30);
  let i = start;
  if (start > 0) span.append('…');
  while (at !== -1) {
    span.append(text.slice(i, at));
    const m = document.createElement('mark');
    m.textContent = text.slice(at, at + q.length);
    span.append(m);
    i = at + q.length;
    at = lower.indexOf(q, i);
  }
  span.append(text.slice(i));
  return span;
}

function renderPast() {
  const q = find.value.trim().toLowerCase();
  const weeks = Object.keys(reviews)
    .filter((k) => hasContent(reviews[k]))
    .sort()
    .reverse();
  $('open').hidden = opened === '';
  $('list').hidden = opened !== '';
  find.hidden = opened !== '';
  if (opened) {
    $('open-week').textContent = range(opened);
    fillAnswers($('open-answers'), opened);
    $('none').hidden = true;
    return;
  }
  const items = [];
  for (const k of weeks) {
    const r = reviews[k];
    const all = Object.values(r.answers)
      .map((a) => a.trim())
      .filter(Boolean)
      .join(' · ');
    if (q && !all.toLowerCase().includes(q)) continue;
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    const score = document.createElement('span');
    score.className = `score r${String(r.rating)}`;
    score.textContent = r.rating ? String(r.rating) : '–';
    score.title = r.rating ? RATINGS[r.rating] : 'Not rated';
    const when = document.createElement('span');
    when.className = 'when';
    when.textContent = `${range(k)}${r.done ? '' : ' · not finished'}`;
    b.append(score, when, highlighted(all || 'No answers', q));
    b.setAttribute(
      'aria-label',
      `Week of ${range(k)}, rated ${r.rating ? String(r.rating) : 'none'}`,
    );
    b.addEventListener('click', () => {
      opened = k;
      renderPast();
    });
    li.append(b);
    items.push(li);
  }
  $('list').replaceChildren(...items);
  $('none').hidden = items.length > 0;
  $('none').textContent = q ? 'No review mentions that.' : 'No reviews yet.';
}

function renderTrends() {
  const weeks = Array.from({ length: 12 }, (_, i) => shift(thisWeek, i - 11));
  const rated = weeks.map((k) => reviews[k]?.rating ?? 0).filter((r) => r > 0);
  const avg = rated.length > 0 ? rated.reduce((a, b) => a + b, 0) / rated.length : 0;
  const { current, longest } = streaks();
  const facts = [
    ['Current streak', plural(current, 'week')],
    ['Longest streak', plural(longest, 'week')],
    ['Reviewed', `${String(weeks.filter((k) => reviews[k]?.done).length)} of 12 weeks`],
    ['Average rating', rated.length > 0 ? `${avg.toFixed(1)} of 5` : '–'],
  ];
  $('facts').replaceChildren(
    ...facts.map(([k, v]) => {
      const div = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      div.append(dt, dd);
      return div;
    }),
  );
  // The chart is drawn last, in its own pixels, so its labels keep their size.
  const wrap = $('chart').parentElement.getBoundingClientRect();
  const W = wrap.width > 100 ? Math.round(wrap.width) : 360;
  const H = wrap.height > 60 ? Math.round(wrap.height) : 140;
  const left = 26;
  const bottom = H - 16;
  const topY = 8;
  const x = (i) => left + ((W - left - 10) * i) / 11;
  const y = (v) => bottom - ((v - 1) / 4) * (bottom - topY);
  const svg = $('chart');
  svg.setAttribute('viewBox', `0 0 ${String(W)} ${String(H)}`);
  const nodes = [];
  for (let v = 1; v <= 5; v += 1) {
    const l = document.createElementNS(SVG, 'line');
    l.setAttribute('class', 'grid-line');
    l.setAttribute('x1', String(left));
    l.setAttribute('x2', String(W - 4));
    l.setAttribute('y1', String(y(v)));
    l.setAttribute('y2', String(y(v)));
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', '4');
    t.setAttribute('y', String(y(v) + 3));
    t.textContent = String(v);
    nodes.push(l, t);
  }
  // The line breaks where a week has no rating.
  let d = '';
  let pen = false;
  const dots = [];
  weeks.forEach((k, i) => {
    const r = reviews[k]?.rating ?? 0;
    if (r > 0) {
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(r).toFixed(1)}`;
      pen = true;
      const c = document.createElementNS(SVG, 'circle');
      c.setAttribute('class', 'dot');
      c.setAttribute('cx', String(x(i)));
      c.setAttribute('cy', String(y(r)));
      c.setAttribute('r', '4');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${range(k)}: ${String(r)} of 5`;
      c.append(tip);
      dots.push(c);
    } else pen = false;
    if (i % 2 === 1 || i === 11) {
      const t = document.createElementNS(SVG, 'text');
      t.setAttribute('x', String(x(i)));
      t.setAttribute('y', String(H - 3));
      t.setAttribute('text-anchor', 'middle');
      t.textContent = i === 11 ? 'This wk' : fmt.format(fromKey(k));
      nodes.push(t);
    }
  });
  if (d) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('class', 'line');
    path.setAttribute('d', d);
    nodes.push(path);
  }
  svg.replaceChildren(...nodes, ...dots);
  svg.setAttribute(
    'aria-label',
    `Week ratings for the last 12 weeks${rated.length > 0 ? `, average ${avg.toFixed(1)} of 5` : ', none yet'}`,
  );
}

function render() {
  for (const b of document.querySelectorAll('.tabs button'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  $('review').hidden = view !== 'review';
  $('past').hidden = view !== 'past';
  $('trends').hidden = view !== 'trends';
  renderStreak();
  if (view === 'review') renderReview();
  else if (view === 'past') renderPast();
  else renderTrends();
}

for (const b of document.querySelectorAll('.tabs button'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view');
    if (view === 'review' && week !== thisWeek) {
      week = thisWeek;
      step = 0;
      editing = false;
    }
    opened = '';
    render();
  });

answer.addEventListener('input', () => {
  const r = review();
  const q = asked()[step];
  if (q === undefined) return;
  r.answers[q] = answer.value;
  r.order = [...asked()];
  save();
  renderTitle();
  renderSteps();
});

back.addEventListener('click', () => {
  step = Math.max(0, step - 1);
  renderReview();
  answer.focus();
});

forward.addEventListener('click', () => {
  const qs = asked();
  if (step < qs.length) {
    step += 1;
    renderReview();
    if (step < qs.length) answer.focus();
    return;
  }
  const r = review();
  r.order = [...qs];
  r.done = dayKey(new Date());
  editing = false;
  save();
  render();
});

$('edit').addEventListener('click', () => {
  editing = true;
  step = 0;
  renderReview();
  answer.focus();
});

$('close').addEventListener('click', () => {
  opened = '';
  renderPast();
  find.focus();
});

$('redo').addEventListener('click', () => {
  week = opened;
  opened = '';
  view = 'review';
  editing = true;
  step = 0;
  render();
});

find.addEventListener('input', renderPast);

function atMidnight() {
  const next = addDays(new Date(), 1);
  setTimeout(
    () => {
      const k = dayKey(mondayOf(new Date()));
      if (k !== thisWeek) {
        if (week === thisWeek) {
          week = k;
          step = 0;
          editing = false;
        }
        thisWeek = k;
      }
      render();
      atMidnight();
    },
    next.getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  questions = questionsFrom(props);
  reviewDay = DAYS[String(props.reviewDay)] ?? 5;
  step = Math.min(step, questions.length);
  render();
});
dash.onResize(() => {
  if (view === 'trends') renderTrends();
});
render();
atMidnight();
