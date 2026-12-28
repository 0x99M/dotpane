// A meeting planner: 24 hours of your day as columns, with the matching hour in every city
// from the props, working hours shaded and the hours that suit everyone marked. Pick an
// hour to see it in all cities. No network; it moves the "now" line every minute.
const HOUR = 3600000;
const grid = document.getElementById('grid');
const pick = document.getElementById('pick');
const dateInput = /** @type {HTMLInputElement} */ (document.getElementById('date'));
const best = document.getElementById('best');
const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
const fmts = new Map();
let zones = [];
let work = [9, 17];
let hour12 = false;
let day = new Date(); // the day shown, in your own time
let chosen = -1; // the picked column, or -1
let timer;

function formatter(zone) {
  if (!fmts.has(zone))
    fmts.set(
      zone,
      new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        weekday: 'short',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
      }),
    );
  return fmts.get(zone);
}

function wall(zone, t) {
  const p = Object.fromEntries(
    formatter(zone)
      .formatToParts(t)
      .map((x) => [x.type, x.value]),
  );
  return { wd: p.weekday, d: +p.day, h: +p.hour % 24, mi: +p.minute };
}

const city = (zone) => zone.split('/').pop().replaceAll('_', ' ');
const pad = (n) => String(n).padStart(2, '0');
function clock(h, mi) {
  if (!hour12) return `${pad(h)}:${pad(mi)}`;
  return `${h % 12 || 12}${mi ? `:${pad(mi)}` : ''} ${h < 12 ? 'am' : 'pm'}`;
}
function short(h, mi = 0) {
  const hh = hour12 ? String(h % 12 || 12) : String(h);
  return `${hh}${mi ? `:${pad(mi)}` : ''}${hour12 ? (h < 12 ? 'a' : 'p') : ''}`;
}
const isWork = (w) => w.h + w.mi / 60 >= work[0] && w.h + w.mi / 60 < work[1];
const dayStart = () => new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();

function rows() {
  const out = [{ zone: own, label: `You · ${city(own)}` }];
  for (const zone of zones) {
    try {
      formatter(zone);
      if (zone !== own) out.push({ zone, label: city(zone) });
    } catch {
      out.push({ zone, label: city(zone), bad: true });
    }
  }
  return out;
}

function render() {
  clearTimeout(timer);
  const start = dayStart();
  const all = rows();
  const good = all.filter((r) => !r.bad);
  const cells = [];
  const head = document.createElement('div');
  head.className = 'name head';
  head.textContent = day.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  cells.push(head);
  const fits = [];
  const counts = [];
  for (let i = 0; i < 24; i += 1) {
    const t = start + i * HOUR;
    counts.push(good.filter((r) => isWork(wall(r.zone, t))).length);
    const fit = counts[i] === good.length;
    fits.push(fit);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `col${fit ? ' fit' : ''}${i === chosen ? ' on' : ''}`;
    b.textContent = short(new Date(t).getHours());
    b.setAttribute('aria-pressed', String(i === chosen));
    b.setAttribute(
      'aria-label',
      `${clock(new Date(t).getHours(), 0)} your time${fit ? ', working hours for everyone' : ''}`,
    );
    b.addEventListener('click', () => {
      chosen = chosen === i ? -1 : i;
      render();
    });
    cells.push(b);
  }
  // With no hour for everyone, the hours that suit the most cities get a lighter mark.
  const most = Math.max(...counts);
  if (!fits.includes(true) && most > 1)
    cells.slice(1).forEach((b, i) => b.classList.toggle('most', counts[i] === most));
  for (const r of all) {
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = r.label;
    name.title = r.zone;
    cells.push(name);
    for (let i = 0; i < 24; i += 1) {
      const c = document.createElement('div');
      if (r.bad) {
        c.className = 'cell bad';
        if (i === 0) {
          c.textContent = `Unknown time zone "${r.zone}"`;
          c.style.gridColumn = 'span 24';
          cells.push(c);
          break;
        }
        continue;
      }
      const w = wall(r.zone, start + i * HOUR);
      const night = w.h < 7 || w.h >= 22;
      c.className = `cell${isWork(w) ? ' work' : night ? ' night' : ''}${i === chosen ? ' on' : ''}${w.h === 0 && w.mi === 0 ? ' midnight' : ''}`;
      // The first hour of a new day shows the day's name instead.
      c.textContent = w.h === 0 && w.mi === 0 && i > 0 ? w.wd : short(w.h, w.mi);
      c.title = `${w.wd} ${clock(w.h, w.mi)}`;
      cells.push(c);
    }
  }
  grid.replaceChildren(...cells);

  // The "now" line, when the shown day is today.
  const now = Date.now();
  const line = document.getElementById('now');
  line.hidden = now < start || now >= start + 24 * HOUR;
  line.style.setProperty('--at', String((now - start) / (24 * HOUR)));

  // The longest stretch that suits everyone.
  let run = [0, 0];
  for (let i = 0, from = -1; i <= 24; i += 1) {
    if (i < 24 && fits[i]) {
      if (from < 0) from = i;
    } else if (from >= 0) {
      if (i - from > run[1] - run[0]) run = [from, i];
      from = -1;
    }
  }
  best.textContent =
    run[1] > run[0]
      ? `Everyone is at work ${clock(run[0], 0)}–${clock(run[1] % 24, 0)} your time (${run[1] - run[0]} h).`
      : partial(counts, good.length);

  // The picked hour in every city.
  pick.replaceChildren();
  if (chosen >= 0) {
    const t = start + chosen * HOUR;
    for (const r of good) {
      const w = wall(r.zone, t);
      const li = document.createElement('li');
      li.className = isWork(w) ? 'work' : '';
      li.innerHTML = '<span></span><b></b>';
      li.children[0].textContent = r.zone === own ? 'You' : city(r.zone);
      li.children[1].textContent = `${w.wd} ${clock(w.h, w.mi)}`;
      pick.append(li);
    }
  }
  document.getElementById('hint').hidden = chosen >= 0;
  timer = setTimeout(render, 60000 - (Date.now() % 60000));
}

// When no hour suits everyone: the hours that suit the most cities.
function partial(counts, total) {
  const most = Math.max(...counts);
  if (most === 0) return 'Nobody is at work on this day.';
  const hours = counts.flatMap((n, i) => (n === most ? [clock(i, 0)] : []));
  const shown = hours.length > 4 ? `${hours.slice(0, 4).join(', ')}…` : hours.join(', ');
  return `No hour suits everyone. ${most} of ${total} are at work at ${shown} your time.`;
}

dateInput.addEventListener('change', () => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(dateInput.value);
  if (m) day = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  render();
});
document.getElementById('today').addEventListener('click', () => {
  day = new Date();
  dateInput.value = '';
  render();
});

function settings(props) {
  zones = (Array.isArray(props.zones) ? props.zones : [])
    .map((z) => String(z).trim())
    .filter((z) => z !== '')
    .slice(0, 10);
  const num = (v, d) => (Number.isFinite(Number(v)) ? Math.min(Math.max(Number(v), 0), 24) : d);
  work = [num(props.workStart, 9), num(props.workEnd, 17)];
  if (work[1] <= work[0]) work = [9, 17];
  hour12 = props.hour12 === true;
}

settings(dash.props);
dash.onProps((props) => {
  settings(props);
  render();
});
render();
