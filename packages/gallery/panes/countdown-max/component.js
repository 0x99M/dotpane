// Several countdowns on one timeline, kept in dash.storage. Yearly events (birthdays) roll on
// to their next date, one-off events count up once they have passed. No network.
const DAY = 86400000;
const SVG = 'http://www.w3.org/2000/svg';
const list = document.getElementById('list');
const line = document.getElementById('timeline');
const form = /** @type {HTMLFormElement} */ (document.getElementById('form'));
const field = (name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));
const message = document.getElementById('msg');
const fmtDate = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'short' });
const fmtTime = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });

const saved = await dash.storage.get('events').catch(() => undefined);
/** @type {{ id: string, name: string, date: string, time: string, yearly: boolean }[]} */
let events = Array.isArray(saved)
  ? saved.filter((e) => e && typeof e.name === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(e.date))
  : [
      {
        id: 'new-year',
        name: 'New Year',
        date: `${new Date().getFullYear() + 1}-01-01`,
        time: '',
        yearly: true,
      },
    ];
let rangeDays = 365;
let rows = []; // [{ event, at, el }]
let timer;
let lastFull = 0;

function at(e, year) {
  const [y, m, d] = e.date.split('-').map(Number);
  const [h, mi] = e.time ? e.time.split(':').map(Number) : [0, 0];
  return new Date(year ?? y, m - 1, d, h, mi);
}

// The moment that counts: the next yearly date (today's stays until the day ends), or the date.
function nextOf(e, now) {
  if (!e.yearly) return at(e);
  const y = now.getFullYear();
  let when = at(e, y);
  const endOfDay = e.time ? when.getTime() : when.getTime() + DAY;
  if (endOfDay <= now.getTime()) when = at(e, y + 1);
  return when;
}

function span(ms) {
  let s = Math.floor(Math.abs(ms) / 1000);
  const d = Math.floor(s / 86400);
  s %= 86400;
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${d > 0 ? `${d} d ` : ''}${hh}:${mm}:${ss}`;
}

function save() {
  dash.storage.set('events', events).catch((err) => {
    message.textContent = 'Not saved, try again in a minute.';
    dash.log('events not saved:', err.code ?? err);
  });
}

function drawTimeline(now) {
  const W = 600;
  const H = 86;
  const AXIS = 56;
  const x0 = 12;
  const x1 = W - 12;
  const end = now.getTime() + rangeDays * DAY;
  const x = (t) => x0 + ((t - now.getTime()) / (end - now.getTime())) * (x1 - x0);
  const nodes = [];
  const add = (name, attrs, text) => {
    const n = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    if (text !== undefined) n.textContent = text;
    nodes.push(n);
    return n;
  };
  add('line', { x1: x0, x2: x1, y1: AXIS, y2: AXIS, class: 'axis' });
  // A tick at the start of each month in range, labelled while there is room.
  const months = [];
  const m = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  while (m.getTime() < end) {
    months.push(new Date(m));
    m.setMonth(m.getMonth() + 1);
  }
  const every = Math.ceil(months.length / 12);
  months.forEach((d, i) => {
    add('line', {
      x1: x(d.getTime()),
      x2: x(d.getTime()),
      y1: AXIS - 4,
      y2: AXIS + 4,
      class: 'tick',
    });
    if (i % every === 0)
      add('text', { x: x(d.getTime()) + 2, y: AXIS + 18, class: 'month' }, fmtMonth.format(d));
  });
  add('circle', { cx: x0, cy: AXIS, r: 4, class: 'now' });
  const upcoming = rows.filter((r) => r.at.getTime() >= now.getTime() && r.at.getTime() <= end);
  // Each name goes on the highest of three label rows where it does not overlap another.
  const taken = [[], [], []];
  for (const r of upcoming) {
    const cx = x(r.at.getTime());
    const name = r.event.name.length > 18 ? `${r.event.name.slice(0, 17)}…` : r.event.name;
    const w = name.length * 6.2 + 6;
    const left = Math.min(Math.max(cx - w / 2, 0), W - w);
    const level = taken.findIndex((row) => row.every(([a, b]) => left + w < a || left > b));
    if (level >= 0) {
      taken[level].push([left, left + w]);
      const y = 12 + level * 13;
      add('line', { x1: cx, x2: cx, y1: y + 3, y2: AXIS, class: 'stem' });
      add(
        'text',
        { x: left + w / 2, y, class: 'name', 'text-anchor': 'middle' },
        name,
      ).dataset.dashPrivate = '';
    }
    add('circle', { cx, cy: AXIS, r: 5, class: 'event' });
  }
  line.setAttribute('viewBox', `0 0 ${W} ${H}`);
  line.setAttribute(
    'aria-label',
    `Timeline of the next ${rangeDays} days: ${upcoming.map((r) => r.event.name).join(', ') || 'nothing yet'}`,
  );
  line.replaceChildren(...nodes);
}

function render() {
  const now = new Date();
  lastFull = now.getTime();
  rows = events
    .map((event) => ({ event, at: nextOf(event, now), el: null }))
    .sort((a, b) => {
      const pa = a.at.getTime() < now.getTime();
      const pb = b.at.getTime() < now.getTime();
      if (pa !== pb) return pa ? 1 : -1; // past one-off events go last, newest first
      return pa ? b.at.getTime() - a.at.getTime() : a.at.getTime() - b.at.getTime();
    });
  document.getElementById('count').textContent =
    `${events.length} ${events.length === 1 ? 'event' : 'events'}`;
  document.getElementById('empty').hidden = events.length > 0;
  list.replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      li.innerHTML =
        '<span class="name" data-dash-private></span><span class="left"></span><span class="meta"></span><button type="button" class="remove">×</button>';
      const [name, left, meta, remove] = li.children;
      name.textContent = r.event.name;
      const bits = [fmtDate.format(r.at)];
      if (r.event.time) bits.push(fmtTime.format(r.at));
      if (r.event.yearly) {
        const years = r.at.getFullYear() - Number(r.event.date.slice(0, 4));
        bits.push(
          years > 0 && years < 200
            ? `every year · ${years} ${years === 1 ? 'year' : 'years'}`
            : 'every year',
        );
      }
      meta.textContent = bits.join(' · ');
      remove.setAttribute('aria-label', `Remove ${r.event.name}`);
      remove.addEventListener('click', () => {
        events = events.filter((e) => e.id !== r.event.id);
        save();
        render();
      });
      r.el = left;
      return li;
    }),
  );
  drawTimeline(now);
  tick();
}

function tick() {
  clearTimeout(timer);
  const now = Date.now();
  if (now - lastFull > 60000) {
    render();
    return;
  }
  for (const r of rows) {
    const diff = r.at.getTime() - now;
    const allDayToday = r.event.yearly && !r.event.time && diff <= 0;
    r.el.parentElement.classList.toggle('past', diff < 0 && !allDayToday);
    r.el.textContent = allDayToday ? 'Today' : diff >= 0 ? `in ${span(diff)}` : `${span(diff)} ago`;
  }
  timer = setTimeout(tick, 1000 - (Date.now() % 1000));
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = field('name').value.trim();
  const date = field('date').value;
  const time = field('time').value;
  if (name === '' || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    message.textContent = 'Give the event a name and a date.';
    return;
  }
  if (events.length >= 40) {
    message.textContent = 'Up to 40 events.';
    return;
  }
  message.textContent = '';
  events.push({
    id: `${Date.now()}-${Math.random()}`,
    name,
    date,
    time: /^\d{2}:\d{2}$/u.test(time) ? time : '',
    yearly: field('yearly').checked,
  });
  form.reset();
  save();
  render();
});

function settings(props) {
  const n = Number(props.rangeDays);
  rangeDays = Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 7), 3650) : 365;
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
