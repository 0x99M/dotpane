// A guided weekly review kept in dash.storage: the questions from the settings one at a time,
// a 1-5 rating for the week, then the answers read back together. Eight weeks are kept.
const $ = (id) => document.getElementById(id);
const answer = /** @type {HTMLTextAreaElement} */ ($('answer'));
const back = /** @type {HTMLButtonElement} */ ($('back'));
const forward = /** @type {HTMLButtonElement} */ ($('forward'));
const prevWeek = /** @type {HTMLButtonElement} */ ($('prev'));
const nextWeek = /** @type {HTMLButtonElement} */ ($('next'));
const KEEP_WEEKS = 8;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const RATING_Q = 'How was the week overall?';
const RATINGS = ['', 'Rough', 'Meh', 'Okay', 'Good', 'Great'];

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fromKey = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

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
      if (typeof a === 'string') answers[q.slice(0, 120)] = a.slice(0, 500);
  return {
    order: Array.isArray(r.order) ? r.order.filter((q) => typeof q === 'string').slice(0, 6) : [],
    answers,
    rating: Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5 ? r.rating : 0,
    done: typeof r.done === 'string' && DATE.test(r.done) ? r.done : '',
  };
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, r] of Object.entries(value)) if (DATE.test(k)) out[k] = cleanReview(r);
  return out;
}

let questions = questionsFrom(dash.props);
let reviews = {};
try {
  reviews = clean(await dash.storage.get('reviews'));
} catch (err) {
  dash.log('could not read the reviews:', err.code ?? err);
}
let thisWeek = dayKey(mondayOf(new Date()));
let week = thisWeek;
let step = 0;
let editing = false;
let timer;

const review = () => (reviews[week] ??= cleanReview(null));
// A finished review keeps the questions it was written with.
const asked = () => (review().done && review().order.length > 0 ? review().order : questions);

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const keep = Object.keys(reviews)
      .filter((k) => {
        const r = reviews[k];
        return k === week || r.rating > 0 || Object.values(r.answers).some((a) => a.trim());
      })
      .sort()
      .slice(-KEEP_WEEKS);
    reviews = Object.fromEntries(keep.map((k) => [k, reviews[k]]));
    dash.storage.set('reviews', reviews).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function renderHeader() {
  const monday = fromKey(week);
  const label = `${fmt.format(monday)} – ${fmt.format(addDays(monday, 6))}`;
  $('week').textContent =
    week === thisWeek
      ? `This week · ${label}`
      : week === prevKey(thisWeek)
        ? `Last week · ${label}`
        : label;
  const r = review();
  const qs = asked();
  const filled = qs.filter((q) => (r.answers[q] ?? '').trim() !== '').length;
  const status = $('status');
  status.className = r.done ? 'done' : '';
  status.textContent = r.done
    ? `Done${r.rating ? ` · ${RATINGS[r.rating]}` : ''}`
    : filled > 0 || r.rating > 0
      ? `${String(filled)} of ${String(qs.length)}`
      : 'Not started';
  prevWeek.disabled = week <= dayKey(addDays(fromKey(thisWeek), -7 * (KEEP_WEEKS - 1)));
  nextWeek.disabled = week >= thisWeek;
}

function prevKey(k) {
  return dayKey(addDays(fromKey(k), -7));
}

function renderSteps() {
  const r = review();
  const qs = asked();
  const total = qs.length + 1;
  $('steps').replaceChildren(
    ...Array.from({ length: total }, (_, i) => {
      const li = document.createElement('li');
      const has = i < qs.length ? (r.answers[qs[i]] ?? '').trim() !== '' : r.rating > 0;
      li.className = i === step && !(r.done && !editing) ? 'here' : has ? 'filled' : '';
      li.title = i < qs.length ? qs[i] : RATING_Q;
      return li;
    }),
  );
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
          renderAsk();
          renderHeader();
          renderSteps();
        });
        return b;
      }),
    );
  back.disabled = step === 0;
  forward.textContent = onRating ? 'Finish' : 'Next';
  $('count').textContent = `${String(step + 1)} of ${String(qs.length + 1)}`;
}

function renderRead() {
  const r = review();
  const nodes = [];
  for (const q of asked()) {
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
  $('answers').replaceChildren(...nodes);
}

function render() {
  const reading = review().done !== '' && !editing;
  $('ask').hidden = reading;
  $('read').hidden = !reading;
  renderHeader();
  renderSteps();
  if (reading) renderRead();
  else renderAsk();
}

answer.addEventListener('input', () => {
  const r = review();
  const q = asked()[step];
  if (q === undefined) return;
  r.answers[q] = answer.value;
  r.order = [...asked()];
  save();
  renderHeader();
  renderSteps();
});

back.addEventListener('click', () => {
  step = Math.max(0, step - 1);
  render();
  answer.focus();
});

forward.addEventListener('click', () => {
  const qs = asked();
  if (step < qs.length) {
    step += 1;
    render();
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
  render();
  answer.focus();
});

function goWeek(k) {
  week = k;
  editing = false;
  step = 0;
  render();
}
prevWeek.addEventListener('click', () => goWeek(prevKey(week)));
nextWeek.addEventListener('click', () => goWeek(dayKey(addDays(fromKey(week), 7))));

// A new week starts on Monday; follow it if the current week was showing.
function atMidnight() {
  const next = addDays(new Date(), 1);
  setTimeout(
    () => {
      const k = dayKey(mondayOf(new Date()));
      if (k !== thisWeek) {
        const follow = week === thisWeek;
        thisWeek = k;
        if (follow) goWeek(k);
        else render();
      }
      atMidnight();
    },
    next.getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  questions = questionsFrom(props);
  step = Math.min(step, questions.length);
  render();
});
render();
atMidnight();
