// Chores that move on to the next person every week (or day): chore i goes to person
// (i + turn) mod people. Ticks for the current turn are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const KEEP = 10;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const dayNumber = (d) =>
  Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
});

function list(value, max) {
  const raw = Array.isArray(value) ? value : [];
  return [...new Set(raw.map((v) => String(v).trim().slice(0, 30)).filter((v) => v !== ''))].slice(
    0,
    max,
  );
}
function settingsFrom(props) {
  return {
    people: list(props.people, 8),
    chores: list(props.chores, 20),
    daily: props.rotate === 'Every day',
  };
}
function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, v] of Object.entries(value))
    if (DATE.test(k) && Array.isArray(v))
      out[k] = v.filter((c) => typeof c === 'string').slice(0, 20);
  return out;
}

let set = settingsFrom(dash.props);
let done = {};
try {
  done = clean(await dash.storage.get('done'));
} catch (err) {
  dash.log('could not read ticks:', err.code ?? err);
}
let offset = 0; // turns away from the current one
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const keep = Object.keys(done).sort().slice(-KEEP);
    done = Object.fromEntries(keep.map((k) => [k, done[k]]).filter(([, v]) => v.length > 0));
    dash.storage.set('done', done).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// The first day of the turn `n` turns away from now, and the turn's number.
function turn(n) {
  const start = set.daily ? addDays(today(), n) : addDays(mondayOf(today()), 7 * n);
  const number = set.daily ? dayNumber(start) : Math.floor((dayNumber(start) - 4) / 7);
  return { start, key: dayKey(start), number };
}

function render() {
  const { people, chores, daily } = set;
  const t = turn(offset);
  const label = daily
    ? offset === 0
      ? 'Today'
      : offset === 1
        ? 'Tomorrow'
        : fmtDay.format(t.start)
    : offset === 0
      ? `This week · ${fmtShort.format(t.start)}`
      : offset === 1
        ? `Next week · ${fmtShort.format(t.start)}`
        : `Week of ${fmtShort.format(t.start)}`;
  $('when').textContent = label;
  const ready = people.length > 0 && chores.length > 0;
  $('empty').hidden = ready;
  if (!ready) {
    $('list').replaceChildren();
    $('people').replaceChildren();
    return;
  }
  const ticks = new Set(done[t.key] ?? []);
  const count = new Map(people.map((p) => [p, 0]));
  $('list').replaceChildren(
    ...chores.map((chore, i) => {
      const pi = (((i + t.number) % people.length) + people.length) % people.length;
      const person = people[pi];
      const isDone = ticks.has(chore);
      if (!isDone) count.set(person, (count.get(person) ?? 0) + 1);
      const li = document.createElement('li');
      li.className = isDone ? 'done' : '';
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'tick';
      tick.textContent = isDone ? '✓' : '';
      tick.disabled = offset !== 0;
      tick.setAttribute('aria-pressed', String(isDone));
      tick.setAttribute('aria-label', `${chore} done`);
      tick.id = `c${i}`;
      tick.addEventListener('click', () => {
        const now = new Set(done[t.key] ?? []);
        if (now.has(chore)) now.delete(chore);
        else now.add(chore);
        done[t.key] = [...now];
        save();
        render();
        $(`c${i}`)?.focus();
      });
      const name = document.createElement('span');
      name.className = 'chore';
      name.dataset.dashPrivate = '';
      name.textContent = chore;
      const who = document.createElement('span');
      who.className = `who p${pi % 4}`;
      who.dataset.dashPrivate = '';
      who.textContent = person;
      li.append(tick, name, who);
      return li;
    }),
  );
  $('people').replaceChildren(
    ...people.map((p) => {
      const span = document.createElement('span');
      const b = document.createElement('b');
      b.textContent = p;
      const n = count.get(p) ?? 0;
      span.append(b, ` ${n === 0 ? 'all done' : `${n} to do`}`);
      return span;
    }),
  );
}

$('prev').addEventListener('click', () => {
  offset -= 1;
  render();
});
$('next').addEventListener('click', () => {
  offset += 1;
  render();
});

function atMidnight() {
  setTimeout(
    () => {
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  set = settingsFrom(props);
  render();
});
render();
atMidnight();
