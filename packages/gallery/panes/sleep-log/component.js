// Last night's sleep: bedtime and wake time, the hours slept and how that compares with the
// target from the settings. Nights are kept in dash.storage under the day you woke up.
const bedIn = /** @type {HTMLInputElement} */ (document.getElementById('bed'));
const wakeIn = /** @type {HTMLInputElement} */ (document.getElementById('wake'));
const KEEP_DAYS = 14;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/u;

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const today = () => addDays(new Date(), 0);
const fmtDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

// Minutes between bedtime and wake time; a bedtime later than the wake time was the evening before.
const slept = (night) => (toMin(night.wake) - toMin(night.bed) + 1440) % 1440;

function span(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [day, night] of Object.entries(value))
    if (
      DATE.test(day) &&
      night !== null &&
      typeof night === 'object' &&
      TIME.test(night.bed) &&
      TIME.test(night.wake)
    )
      out[day] = { bed: night.bed, wake: night.wake };
  return out;
}

const targetFrom = (props) => {
  const n = Number(props.targetHours);
  return Number.isFinite(n) && n >= 1 && n <= 16 ? n : 8;
};

let target = targetFrom(dash.props);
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

function change() {
  if (!TIME.test(bedIn.value) || !TIME.test(wakeIn.value)) return render(false);
  nights[dayKey(today())] = { bed: bedIn.value, wake: wakeIn.value };
  save();
  render(false);
}

function render(fillInputs = true) {
  const now = today();
  const night = nights[dayKey(now)];
  document.getElementById('day').textContent = `Last night · woke ${fmtDay.format(now)}`;
  if (fillInputs) {
    bedIn.value = night?.bed ?? '';
    wakeIn.value = night?.wake ?? '';
  }
  const hours = document.getElementById('hours');
  const fill = document.getElementById('fill');
  const note = document.getElementById('note');
  const before = nights[dayKey(addDays(now, -1))];
  const beforeText = before ? ` Night before: ${span(slept(before))}.` : '';
  if (!night) {
    hours.textContent = '–';
    fill.style.width = '0';
    note.textContent = `Enter when you went to bed and woke up.${beforeText}`;
    return;
  }
  const min = slept(night);
  const goal = Math.round(target * 60);
  hours.textContent = span(min);
  fill.style.width = `${Math.min(min / goal, 1) * 100}%`;
  fill.classList.toggle('short', min < goal);
  const diff = min - goal;
  const vs =
    Math.abs(diff) < 10
      ? `On target of ${target} h.`
      : diff < 0
        ? `${span(-diff)} short of ${target} h.`
        : `${span(diff)} over ${target} h.`;
  note.textContent = `${vs}${beforeText}`;
}

bedIn.addEventListener('change', change);
wakeIn.addEventListener('change', change);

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
  target = targetFrom(props);
  render(false);
});
render();
atMidnight();
