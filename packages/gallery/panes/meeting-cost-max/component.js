// Meeting cost by role: each role has a head count and an hourly rate, and the cost counts up
// live. Meetings are saved to dash.storage, with this month's total and a six-month chart.
const SVG = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);
const titleInput = /** @type {HTMLInputElement} */ ($('title'));
const go = /** @type {HTMLButtonElement} */ ($('go'));
const saveBtn = /** @type {HTMLButtonElement} */ ($('save'));
const logMin = /** @type {HTMLInputElement} */ ($('log-min'));
const live = /** @type {HTMLElement} */ (document.querySelector('.live'));
const rolesBody = $('roles');
const chart = $('chart');
const savedList = $('saved');
const MAX_MEETINGS = 300;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const num = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(Math.max(n, lo), hi) : fallback;
};
const plural = (n, word) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;
const headCount = (n) => `${String(n)} ${n === 1 ? 'person' : 'people'}`;

function formatter(code) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: code });
  } catch {
    return new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
}
let money = formatter(String(dash.props.currency ?? 'USD'));

const DEFAULT_ROLES = [
  { name: 'Engineer', count: 3, rate: 90 },
  { name: 'Designer', count: 1, rate: 80 },
  { name: 'Product manager', count: 1, rate: 100 },
];
let nextId = 1;
const role = (r) => ({
  id: nextId++,
  name: typeof r.name === 'string' ? r.name.slice(0, 40) : 'Role',
  count: Math.round(num(r.count, 0, 500, 1)),
  rate: num(r.rate, 0, 10000, 50),
  banked: num(r.banked, 0, 1e12, 0),
});

// The meeting in progress: roles with cost banked so far, banked time, and when it started.
let meeting = { title: '', roles: DEFAULT_ROLES.map(role), ms: 0, since: 0 };
let meetings = [];
try {
  const [m, list] = /** @type {any[]} */ (
    await Promise.all([dash.storage.get('meeting'), dash.storage.get('meetings')])
  );
  if (m && typeof m === 'object' && Array.isArray(m.roles))
    meeting = {
      title: typeof m.title === 'string' ? m.title.slice(0, 60) : '',
      roles: m.roles.slice(0, 12).map(role),
      ms: num(m.ms, 0, 1e12, 0),
      since: num(m.since, 0, Date.now(), 0),
    };
  if (Array.isArray(list))
    meetings = list
      .filter((x) => x && DATE.test(x.date))
      .map((x, i) => ({
        id: Number.isFinite(x.id) ? x.id : i + 1,
        title: typeof x.title === 'string' ? x.title.slice(0, 60) : '',
        date: x.date,
        ms: num(x.ms, 0, 1e12, 0),
        cost: num(x.cost, 0, 1e12, 0),
        people: Math.round(num(x.people, 0, 10000, 0)),
      }))
      .slice(-MAX_MEETINGS);
} catch (err) {
  dash.log('could not read meetings:', err.code ?? err);
}
let timer;
let tickTimer;
let asking = 0; // id of the saved meeting whose delete is being confirmed

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const m = {
      ...meeting,
      roles: meeting.roles.map((r) => ({
        name: r.name,
        count: r.count,
        rate: r.rate,
        banked: r.banked,
      })),
    };
    Promise.all([dash.storage.set('meeting', m), dash.storage.set('meetings', meetings)]).catch(
      (err) => dash.log('not saved:', err.code ?? err),
    );
  }, 1000);
}

const running = () => meeting.since > 0;
const span = () => (running() ? Math.max(0, Date.now() - meeting.since) : 0);
const roleCost = (r) => r.banked + (span() * r.count * r.rate) / 3_600_000;
const totalCost = () => meeting.roles.reduce((s, r) => s + roleCost(r), 0);
const people = () => meeting.roles.reduce((s, r) => s + r.count, 0);
const hourly = () => meeting.roles.reduce((s, r) => s + r.count * r.rate, 0);

// Fold the running stretch into each role, before a head count or rate changes.
function bank() {
  if (!running()) return;
  const s = span();
  for (const r of meeting.roles) r.banked += (s * r.count * r.rate) / 3_600_000;
  meeting.ms += s;
  meeting.since = Date.now();
}

function clock(ms) {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

function drawLive() {
  const on = running();
  const ms = meeting.ms + span();
  $('cost').textContent = money.format(totalCost());
  $('elapsed').textContent = clock(ms);
  live.classList.toggle('on', on);
  go.classList.toggle('on', on);
  go.textContent = on ? 'Pause' : ms > 0 ? 'Carry on' : 'Start';
  saveBtn.disabled = ms < 1000;
  $('state').textContent = on ? 'Running' : ms > 0 ? 'Paused' : 'Not started';
  $('state').classList.toggle('on', on);
  $('pace').textContent = `${headCount(people())} · ${money.format(
    hourly(),
  )} an hour · ${money.format(hourly() / 60)} a minute`;
  rolesBody.querySelectorAll('td.so-far').forEach((td, i) => {
    const r = meeting.roles[i];
    if (r) td.textContent = money.format(roleCost(r));
  });
}

function loop() {
  clearTimeout(tickTimer);
  drawLive();
  if (running()) tickTimer = setTimeout(loop, 250);
}

function cellInput(r, key, label) {
  const input = document.createElement('input');
  input.setAttribute('aria-label', `${label} for ${r.name}`);
  if (key === 'name') {
    input.maxLength = 40;
    input.value = r.name;
  } else {
    input.type = 'number';
    input.min = '0';
    input.max = key === 'count' ? '500' : '10000';
    input.step = '1';
    input.value = String(r[key]);
  }
  input.addEventListener('input', () => {
    bank();
    if (key === 'name') r.name = input.value.slice(0, 40);
    else r[key] = num(input.value, 0, key === 'count' ? 500 : 10000, r[key]);
    if (key === 'count') r.count = Math.round(r.count);
    save();
    drawLive();
  });
  const td = document.createElement('td');
  td.append(input);
  return td;
}

function drawRoles(focusLast = false) {
  rolesBody.replaceChildren(
    ...meeting.roles.map((r) => {
      const tr = document.createElement('tr');
      const soFar = document.createElement('td');
      soFar.className = 'so-far';
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'x';
      x.textContent = '×';
      x.setAttribute('aria-label', `Remove ${r.name || 'role'}`);
      x.addEventListener('click', () => {
        // A removed role's cost so far stays in the meeting total.
        bank();
        const rest = meeting.roles.filter((o) => o !== r);
        if (rest.length === 0) return;
        rest[0].banked += r.banked;
        meeting.roles = rest;
        save();
        drawRoles();
        drawLive();
      });
      const tdX = document.createElement('td');
      tdX.append(x);
      tr.append(
        cellInput(r, 'name', 'Role'),
        cellInput(r, 'count', 'People'),
        cellInput(r, 'rate', 'Rate per hour'),
        soFar,
        tdX,
      );
      return tr;
    }),
  );
  if (focusLast)
    /** @type {HTMLInputElement | null} */ (
      rolesBody.querySelector('tr:last-child input')
    )?.focus();
  /** @type {HTMLButtonElement} */ ($('add-role')).disabled = meeting.roles.length >= 12;
}

function svg(tag, attrs) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function drawMonth() {
  const now = new Date();
  const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const months = Array.from(
    { length: 6 },
    (_, i) => new Date(now.getFullYear(), now.getMonth() - 5 + i, 1),
  );
  const sums = months.map((m) =>
    meetings.filter((x) => x.date.startsWith(monthKey(m))).reduce((s, x) => s + x.cost, 0),
  );
  const short = new Intl.DateTimeFormat('en-GB', { month: 'short' });
  const thisMonth = meetings.filter((x) => x.date.startsWith(monthKey(now)));
  $('month-name').textContent = new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
  }).format(now);
  $('month-total').textContent =
    `${money.format(sums[5])} · ${plural(thisMonth.length, 'meeting')}`;

  const top = Math.max(...sums, 1);
  const bars = months.map((m, i) => {
    const h = Math.round((sums[i] / top) * 56);
    const g = svg('g', {});
    const rect = svg('rect', {
      class: i === 5 ? 'bar this' : 'bar',
      x: i * 50 + 10,
      y: 62 - Math.max(h, 1),
      width: 30,
      height: Math.max(h, 1),
      rx: 3,
    });
    const title = svg('title', {});
    title.textContent = `${short.format(m)}: ${money.format(sums[i])}`;
    rect.append(title);
    const label = svg('text', { x: i * 50 + 25, y: 76 });
    label.textContent = short.format(m);
    g.append(rect, label);
    return g;
  });
  chart.replaceChildren(...bars);
  chart.setAttribute(
    'aria-label',
    `Meeting cost by month: ${months.map((m, i) => `${short.format(m)} ${money.format(sums[i])}`).join(', ')}`,
  );

  const fmtDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
  $('none').hidden = meetings.length > 0;
  savedList.replaceChildren(
    ...meetings
      .slice()
      .reverse()
      .slice(0, 60)
      .map((x) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = x.title || 'Meeting';
        name.title = name.textContent;
        const amount = document.createElement('span');
        amount.className = 'amount';
        amount.textContent = money.format(x.cost);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'x';
        del.textContent = '×';
        del.setAttribute('aria-label', `Delete ${name.textContent}`);
        del.addEventListener('click', () => {
          asking = x.id;
          drawMonth();
          /** @type {HTMLButtonElement | null} */ (
            savedList.querySelector('.ask .danger')
          )?.focus();
        });
        const meta = document.createElement('span');
        meta.className = 'meta';
        meta.textContent = `${fmtDay.format(new Date(`${x.date}T12:00:00`))} · ${String(
          Math.max(1, Math.round(x.ms / 60000)),
        )} min · ${headCount(x.people)}`;
        li.append(name, amount, del, meta);
        if (asking === x.id) {
          const ask = document.createElement('div');
          ask.className = 'ask';
          const q = document.createElement('span');
          q.textContent = 'Delete this meeting?';
          const yes = document.createElement('button');
          yes.type = 'button';
          yes.className = 'danger';
          yes.textContent = 'Delete';
          yes.addEventListener('click', () => {
            meetings = meetings.filter((o) => o !== x);
            asking = 0;
            save();
            drawMonth();
          });
          const no = document.createElement('button');
          no.type = 'button';
          no.textContent = 'Keep';
          no.addEventListener('click', () => {
            asking = 0;
            drawMonth();
          });
          ask.append(q, yes, no);
          li.append(ask);
        }
        return li;
      }),
  );
}

function record(ms, cost) {
  meetings.push({
    id: Date.now(),
    title: titleInput.value.trim().slice(0, 60),
    date: dayKey(new Date()),
    ms,
    cost,
    people: people(),
  });
  meetings = meetings.slice(-MAX_MEETINGS);
}

function resetMeeting() {
  for (const r of meeting.roles) r.banked = 0;
  meeting.ms = 0;
  meeting.since = 0;
}

go.addEventListener('click', () => {
  if (running()) {
    bank();
    meeting.since = 0;
  } else meeting.since = Date.now();
  save();
  loop();
});

saveBtn.addEventListener('click', () => {
  bank();
  record(meeting.ms, totalCost());
  resetMeeting();
  titleInput.value = '';
  meeting.title = '';
  save();
  loop();
  drawMonth();
});

$('reset').addEventListener('click', () => {
  resetMeeting();
  save();
  loop();
});

$('add-role').addEventListener('click', () => {
  if (meeting.roles.length >= 12) return;
  meeting.roles.push(role({ name: 'Role', count: 1, rate: 50 }));
  save();
  drawRoles(true);
  drawLive();
});

titleInput.addEventListener('input', () => {
  meeting.title = titleInput.value.slice(0, 60);
  save();
});

$('log').addEventListener('submit', (e) => {
  e.preventDefault();
  const minutes = num(logMin.value, 0, 600, 0);
  if (minutes < 1) {
    logMin.focus();
    return;
  }
  record(minutes * 60000, (hourly() * minutes) / 60);
  logMin.value = '';
  save();
  drawMonth();
});

dash.onProps((props) => {
  money = formatter(String(props.currency ?? 'USD'));
  drawLive();
  drawMonth();
});

titleInput.value = meeting.title;
drawRoles();
loop();
drawMonth();
