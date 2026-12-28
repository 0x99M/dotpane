// Sleep over the last 30 nights from dash.storage: a bar chart of hours against the target,
// the average, a consistency score from how much bed and wake times vary, and a target bedtime.
const SVG = 'http://www.w3.org/2000/svg';
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const dateIn = $('date');
const bedIn = $('bed');
const wakeIn = $('wake');
const KEEP_DAYS = 120;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const clock = (min) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};
// Minutes after noon, so 23:30 and 00:30 average to midnight rather than to midday.
const fromNoon = (t) => (toMin(t) + 720) % 1440;
const slept = (n) => (toMin(n.wake) - toMin(n.bed) + 1440) % 1440;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs) => Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2)));

function span(min) {
  const h = Math.floor(Math.round(min) / 60);
  const m = Math.round(min) % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [day, n] of Object.entries(value))
    if (
      DATE.test(day) &&
      n !== null &&
      typeof n === 'object' &&
      TIME.test(n.bed) &&
      TIME.test(n.wake)
    )
      out[day] = { bed: n.bed, wake: n.wake };
  return out;
}

function settings(props) {
  const n = Number(props.targetHours);
  const bed = String(props.targetBedtime ?? '').trim();
  return { hours: Number.isFinite(n) && n >= 1 && n <= 16 ? n : 8, bed: TIME.test(bed) ? bed : '' };
}

let target = settings(dash.props);
let nights = {};
try {
  nights = clean(await dash.storage.get('nights'));
} catch (err) {
  dash.log('could not read nights:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(today(), -KEEP_DAYS));
    nights = Object.fromEntries(Object.entries(nights).filter(([day]) => day >= oldest));
    dash.storage.set('nights', nights).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const chosen = () =>
  DATE.test(dateIn.value) && dateIn.value <= dayKey(today()) ? dateIn.value : dayKey(today());

function fillForm() {
  const night = nights[chosen()];
  bedIn.value = night?.bed ?? '';
  wakeIn.value = night?.wake ?? '';
  $('remove').disabled = !night;
}

function change() {
  if (!TIME.test(bedIn.value) || !TIME.test(wakeIn.value)) return;
  nights[chosen()] = { bed: bedIn.value, wake: wakeIn.value };
  save();
  render();
}

function stat(label, value, sub) {
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  const dd = document.createElement('dd');
  dt.textContent = label;
  dd.textContent = value;
  div.append(dt, dd);
  if (sub) {
    const small = document.createElement('small');
    small.textContent = sub;
    div.append(small);
  }
  return div;
}

function svgEl(tag, attrs, text) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

function render() {
  const now = today();
  dateIn.max = dayKey(now);
  $('remove').disabled = !nights[chosen()];
  const days = Array.from({ length: 30 }, (_, i) => addDays(now, i - 29));
  const recent = days.map((d) => nights[dayKey(d)]).filter(Boolean);
  const goal = target.hours * 60;

  // Stats need a few nights before they mean anything.
  const stats = [];
  const avgWake = recent.length ? mean(recent.map((n) => fromNoon(n.wake))) - 720 : null;
  const targetBed =
    target.bed !== '' ? toMin(target.bed) : avgWake !== null ? avgWake - goal : null;
  if (recent.length === 0) {
    stats.push(stat('Average', '–', 'no nights yet'));
  } else {
    const hours = recent.map(slept);
    stats.push(stat('Average', span(mean(hours)), `${recent.length} of 30 nights`));
    stats.push(
      stat(
        'On target',
        `${hours.filter((h) => h >= goal - 10).length} nights`,
        `${target.hours} h or more`,
      ),
    );
    if (recent.length >= 3) {
      const bedSd = sd(recent.map((n) => fromNoon(n.bed)));
      const wakeSd = sd(recent.map((n) => fromNoon(n.wake)));
      const score = Math.max(0, Math.round(100 - ((bedSd + wakeSd) / 2) * (100 / 90)));
      stats.push(stat('Consistency', `${score} / 100`, `bedtime ±${Math.round(bedSd)} min`));
    } else {
      stats.push(stat('Consistency', '–', 'needs 3 nights'));
    }
    const avgBed = mean(recent.map((n) => fromNoon(n.bed))) - 720;
    let sub = '';
    if (targetBed !== null) {
      const late = Math.round(((avgBed - targetBed + 2160) % 1440) - 720);
      sub =
        Math.abs(late) < 5
          ? `on target ${clock(targetBed)}`
          : `${span(Math.abs(late))} ${late > 0 ? 'later' : 'earlier'} than ${clock(targetBed)}`;
    }
    stats.push(stat('Average bedtime', clock(avgBed), sub));
  }
  $('stats').replaceChildren(...stats);
  $('hint').textContent =
    targetBed === null
      ? 'Log a night to get a target bedtime.'
      : target.bed !== ''
        ? `Target bedtime ${clock(targetBed)}, from the settings.`
        : `Go to bed by ${clock(targetBed)} to sleep ${target.hours} h before your usual ${clock(avgWake ?? 0)} wake-up.`;

  // Bars of hours slept, a dashed line at the target, the chosen night outlined.
  const chart = $('chart');
  const left = 26;
  const bottom = 140;
  const top = 8;
  const maxH = Math.max(12, ...recent.map((n) => Math.ceil(slept(n) / 60)));
  const y = (min) => bottom - (min / (maxH * 60)) * (bottom - top);
  const step = (600 - left) / 30;
  const nodes = [];
  for (const h of [0, 4, 8, 12].filter((h) => h <= maxH)) {
    nodes.push(svgEl('line', { x1: left, x2: 600, y1: y(h * 60), y2: y(h * 60), class: 'grid' }));
    nodes.push(svgEl('text', { x: left - 6, y: y(h * 60) + 4, class: 'lbl end' }, `${h}h`));
  }
  const pick = chosen();
  days.forEach((d, i) => {
    const k = dayKey(d);
    const n = nights[k];
    const x = left + i * step + 2;
    if (n) {
      const min = slept(n);
      const bar = svgEl('rect', {
        x,
        y: y(min),
        width: step - 4,
        height: bottom - y(min),
        rx: 2,
        class: `${min >= goal - 10 ? 'bar met' : 'bar'}${k === pick ? ' picked' : ''}`,
      });
      bar.append(svgEl('title', {}, `${fmtShort.format(d)}: ${span(min)}, ${n.bed}–${n.wake}`));
      nodes.push(bar);
    }
    if (i % 7 === 1 || i === 29)
      nodes.push(
        svgEl(
          'text',
          { x: x + (step - 4) / 2, y: 155, class: 'lbl mid' },
          i === 29 ? 'Today' : fmtShort.format(d),
        ),
      );
  });
  nodes.push(svgEl('line', { x1: left, x2: 600, y1: y(goal), y2: y(goal), class: 'goal' }));
  chart.replaceChildren(...nodes);
  chart.setAttribute(
    'aria-label',
    recent.length
      ? `Hours slept, last 30 nights: ${recent.length} nights logged, average ${span(mean(recent.map(slept)))}, target ${target.hours} h`
      : 'Hours slept, last 30 nights: none logged yet',
  );
}

dateIn.addEventListener('change', () => {
  fillForm();
  render();
});
bedIn.addEventListener('change', change);
wakeIn.addEventListener('change', change);
$('remove').addEventListener('click', () => {
  nights = Object.fromEntries(Object.entries(nights).filter(([day]) => day !== chosen()));
  save();
  fillForm();
  render();
  bedIn.focus();
});

function atMidnight() {
  setTimeout(
    () => {
      const wasToday = dateIn.value === dateIn.max;
      if (wasToday) dateIn.value = dayKey(today());
      fillForm();
      render();
      atMidnight();
    },
    addDays(new Date(), 1).getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  target = settings(props);
  render();
});
dateIn.value = dayKey(today());
fillForm();
render();
atMidnight();
