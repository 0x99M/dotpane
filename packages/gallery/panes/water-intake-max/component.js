// Water drunk today in the cup sizes from the props, a pace between the first and last glass
// times that says when the next glass is due, and a 30-day bar chart. Kept in dash.storage.
const SVG = 'http://www.w3.org/2000/svg';
const KEEP_DAYS = 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(Math.floor(min % 60))}`;
const litres = (ml) => `${(ml / 1000).toLocaleString('en-GB', { maximumFractionDigits: 2 })} L`;
const minuteNow = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

function minutes(text, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/u.exec(String(text).trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return fallback;
  return Number(m[1]) * 60 + Number(m[2]);
}

// "Mug 350" is a cup called Mug that holds 350 ml.
function cupsFrom(props) {
  const raw = Array.isArray(props.cups) ? props.cups : [];
  const cups = [];
  for (const item of raw) {
    const m = /^(.*?)\s*(\d{2,4})\s*(?:ml)?$/iu.exec(String(item).trim());
    if (!m) continue;
    const ml = Math.min(Math.max(Number(m[2]), 10), 3000);
    cups.push({ name: m[1].slice(0, 24) || `${ml} ml`, ml });
  }
  return cups.length > 0 ? cups.slice(0, 5) : [{ name: 'Glass', ml: 250 }];
}

function settings(props) {
  const goal = Number(props.goalMl);
  const start = minutes(props.dayStart, 480);
  const end = minutes(props.dayEnd, 1260);
  return {
    goal: Number.isFinite(goal) ? Math.min(Math.max(Math.round(goal), 250), 8000) : 2000,
    cups: cupsFrom(props),
    start: Math.min(start, end),
    end: Math.max(start, end),
  };
}

// Stored as { days: { date: ml }, today: { d: date, items: [[minute, ml, cup]] } }.
function clean(value) {
  const out = { days: {}, today: { d: '', items: [] } };
  if (value === null || typeof value !== 'object') return out;
  if (value.days && typeof value.days === 'object')
    for (const [d, ml] of Object.entries(value.days))
      if (DATE.test(d) && Number.isFinite(ml) && ml > 0) out.days[d] = Math.min(ml, 99999);
  const t = value.today;
  if (t && typeof t.d === 'string' && Array.isArray(t.items))
    out.today = {
      d: t.d,
      items: t.items
        .filter((i) => Array.isArray(i) && Number.isFinite(i[0]) && Number.isFinite(i[1]))
        .map((i) => [i[0], i[1], String(i[2] ?? '').slice(0, 24)])
        .slice(-60),
    };
  return out;
}

let cfg = settings(dash.props);
let data = clean(undefined);
try {
  data = clean(await dash.storage.get('data'));
} catch (err) {
  dash.log('could not read the log:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    data.days = Object.fromEntries(Object.entries(data.days).filter(([d]) => d >= oldest));
    dash.storage.set('data', data).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

// Today's list belongs to one date; an older list is dropped (its total stays in days).
function todayItems() {
  const key = dayKey(new Date());
  if (data.today.d !== key) data.today = { d: key, items: [] };
  return data.today.items;
}

function add(cup) {
  const items = todayItems();
  if (items.length >= 60) items.shift();
  items.push([minuteNow(), cup.ml, cup.name]);
  const key = dayKey(new Date());
  data.days[key] = (data.days[key] ?? 0) + cup.ml;
  save();
  render();
}

function remove(index) {
  const items = todayItems();
  const [item] = items.splice(index, 1);
  const key = dayKey(new Date());
  data.days[key] = Math.max((data.days[key] ?? 0) - item[1], 0);
  save();
  render(index);
}

// The goal spread evenly from the first to the last glass time: the next glass is due when
// that line passes what you have drunk.
function nextText(drunk) {
  const now = minuteNow();
  const { goal, start, end, cups } = cfg;
  if (drunk >= goal) return 'Goal reached for today.';
  if (now >= end) return `Day over · ${Math.ceil((goal - drunk) / 10) * 10} ml short`;
  if (end === start) return `${goal - drunk} ml to go`;
  const due = start + ((drunk + cups[0].ml / 2) / goal) * (end - start);
  if (due <= now) {
    const target = (goal * (now - start)) / (end - start);
    const behind = Math.round((target - drunk) / 10) * 10;
    return behind > 0 ? `Next glass: now · ${behind} ml behind` : 'Next glass: now';
  }
  return `Next glass at ${hhmm(Math.max(due, start))}`;
}

function chart() {
  const svg = document.getElementById('chart');
  const W = 300;
  const H = 150;
  const bottom = 16;
  const now = new Date();
  const days = Array.from({ length: 30 }, (_, i) => addDays(now, i - 29));
  const values = days.map((d) => data.days[dayKey(d)] ?? 0);
  const top = Math.max(cfg.goal * 1.25, ...values);
  const y = (ml) => H - bottom - (ml / top) * (H - bottom - 4);
  const step = W / 30;
  const nodes = [];
  const label = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
  days.forEach((d, i) => {
    const v = values[i];
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * step + 1));
    r.setAttribute('width', String(step - 2));
    r.setAttribute('y', String(y(v)));
    r.setAttribute('height', String(Math.max(H - bottom - y(v), v > 0 ? 1 : 0)));
    r.setAttribute('class', v >= cfg.goal ? 'met' : 'under');
    const t = document.createElementNS(SVG, 'title');
    t.textContent = `${label.format(d)}: ${v} ml`;
    r.append(t);
    nodes.push(r);
  });
  const line = document.createElementNS(SVG, 'line');
  line.setAttribute('x1', '0');
  line.setAttribute('x2', String(W));
  line.setAttribute('y1', String(y(cfg.goal)));
  line.setAttribute('y2', String(y(cfg.goal)));
  line.setAttribute('class', 'goal');
  nodes.push(line);
  /** @type {[number, string][]} */
  const ends = [
    [0, 'start'],
    [29, 'end'],
  ];
  for (const [i, anchor] of ends) {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('x', String(i === 0 ? 0 : W));
    t.setAttribute('y', String(H - 3));
    t.setAttribute('text-anchor', anchor);
    t.textContent = i === 29 ? 'Today' : label.format(days[i]);
    nodes.push(t);
  }
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.replaceChildren(...nodes);
  const logged = values.filter((v) => v > 0);
  const avg = logged.length ? logged.reduce((a, b) => a + b, 0) / logged.length : 0;
  const met = values.filter((v) => v >= cfg.goal).length;
  svg.setAttribute(
    'aria-label',
    `Water per day for the last 30 days, goal ${cfg.goal} ml: met on ${met} days`,
  );
  document.getElementById('summary').textContent =
    `Avg ${litres(Math.round(avg))} · goal met ${met} d`;
}

function render(focusIndex) {
  const items = todayItems();
  const drunk = data.days[dayKey(new Date())] ?? 0;
  const share = Math.min(drunk / cfg.goal, 1);
  document.getElementById('total').textContent = litres(drunk);
  document.getElementById('goal').textContent = `of ${litres(cfg.goal)}`;
  document.getElementById('fill').style.width = `${Math.round(share * 100)}%`;
  document.querySelector('.bar').setAttribute('aria-valuenow', String(Math.round(share * 100)));
  document.querySelector('.total').classList.toggle('met', drunk >= cfg.goal);
  document.getElementById('next').textContent = nextText(drunk);

  document.getElementById('cups').replaceChildren(
    ...cfg.cups.map((cup) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `+ ${cup.name} ${cup.ml}`;
      b.setAttribute('aria-label', `Add ${cup.name}, ${cup.ml} millilitres`);
      b.addEventListener('click', () => add(cup));
      return b;
    }),
  );

  const log = document.getElementById('log');
  const rows = items.map((item, index) => {
    const li = document.createElement('li');
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = hhmm(item[0]);
    const what = document.createElement('span');
    what.className = 'what';
    what.textContent = `${item[2] || 'Drink'} · ${item[1]} ml`;
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'remove';
    x.textContent = '×';
    x.setAttribute('aria-label', `Remove ${item[2] || 'drink'} at ${hhmm(item[0])}`);
    x.addEventListener('click', () => remove(index));
    li.append(time, what, x);
    return li;
  });
  rows.reverse(); // newest first
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'Nothing logged yet today.';
    rows.push(li);
  }
  log.replaceChildren(...rows);
  if (focusIndex !== undefined) {
    const buttons = log.querySelectorAll('.remove');
    /** @type {HTMLElement | null} */ (
      buttons[buttons.length - Math.min(focusIndex + 1, buttons.length)] ??
        document.querySelector('#cups button')
    )?.focus();
  }
  chart();
}

// The next-glass time moves with the clock; once a minute is enough.
function everyMinute() {
  setTimeout(
    () => {
      render();
      everyMinute();
    },
    60000 - (Date.now() % 60000),
  );
}

dash.onProps((props) => {
  cfg = settings(props);
  render();
});
render();
everyMinute();
