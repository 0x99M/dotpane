// Several "days since" counters kept in dash.storage, each with a reset button, the history of
// its resets, and its longest streak. No network; it checks every minute for a new day.
const DAY = 86400000;
const SVG = 'http://www.w3.org/2000/svg';
const grid = document.getElementById('grid');
const detail = document.getElementById('detail');
const form = /** @type {HTMLFormElement} */ (document.getElementById('form'));
const field = (name) => /** @type {HTMLInputElement} */ (form.elements.namedItem(name));
const message = document.getElementById('msg');
const fmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const saved = await dash.storage.get('counters').catch(() => undefined);
/** @type {{ id: string, name: string, start: number, history: { from: number, to: number }[] }[]} */
let counters = Array.isArray(saved)
  ? saved
      .filter((c) => c && typeof c.name === 'string' && Number.isFinite(c.start))
      .map((c) => ({ ...c, history: Array.isArray(c.history) ? c.history : [] }))
  : [];
let selected = counters[0]?.id ?? '';
let armed = ''; // the counter whose Reset was clicked once
let armTimer;
let timer;

const midnight = (t) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const daysBetween = (a, b) => Math.max(Math.round((midnight(b) - midnight(a)) / DAY), 0);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const longest = (c) =>
  Math.max(daysBetween(c.start, Date.now()), ...c.history.map((h) => daysBetween(h.from, h.to)));

function save() {
  dash.storage.set('counters', counters).catch((err) => {
    message.textContent = 'Not saved, try again in a minute.';
    dash.log('counters not saved:', err.code ?? err);
  });
}

function reset(c) {
  const now = Date.now();
  c.history.push({ from: c.start, to: now });
  c.history = c.history.slice(-100);
  c.start = now;
  armed = '';
  save();
  render();
}

function card(c) {
  const days = daysBetween(c.start, Date.now());
  const best = longest(c);
  const el = document.createElement('div');
  el.className = `card${c.id === selected ? ' on' : ''}`;
  el.innerHTML =
    '<span class="name"></span><b class="days"></b><span class="meta"></span><div class="actions"><button type="button" class="reset"></button><button type="button" class="hist">History</button></div>';
  const [name, big, meta, actions] = el.children;
  const [resetBtn, histBtn] = actions.children;
  name.textContent = c.name;
  big.textContent = String(days);
  big.setAttribute('aria-label', `${plural(days, 'day')} since ${c.name}`);
  meta.textContent = `${days === best && best > 0 ? 'Best streak!' : `Best ${plural(best, 'day')}`} · ${plural(c.history.length, 'reset')}`;
  resetBtn.textContent = armed === c.id ? 'Sure?' : 'Reset';
  resetBtn.classList.toggle('armed', armed === c.id);
  resetBtn.setAttribute(
    'aria-label',
    armed === c.id ? `Confirm reset of ${c.name}` : `Reset ${c.name}`,
  );
  resetBtn.addEventListener('click', () => {
    if (armed === c.id) {
      reset(c);
      return;
    }
    armed = c.id;
    clearTimeout(armTimer);
    armTimer = setTimeout(() => {
      armed = '';
      render();
    }, 3000);
    render();
    /** @type {HTMLElement | null} */ (grid.querySelector('.armed'))?.focus();
  });
  histBtn.setAttribute('aria-pressed', String(c.id === selected));
  histBtn.addEventListener('click', () => {
    selected = c.id;
    render();
  });
  return el;
}

function chart(c) {
  const streaks = [
    ...c.history.map((h) => ({ days: daysBetween(h.from, h.to), to: h.to, now: false })),
    { days: daysBetween(c.start, Date.now()), to: Date.now(), now: true },
  ].slice(-24);
  const max = Math.max(...streaks.map((s) => s.days), 1);
  const W = 300;
  const H = 90;
  const bw = W / streaks.length;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H + 14}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute(
    'aria-label',
    `Streak lengths of ${c.name}, oldest first: ${streaks.map((s) => s.days).join(', ')} days`,
  );
  streaks.forEach((s, i) => {
    const h = Math.max((s.days / max) * H, 2);
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('x', String(i * bw + bw * 0.15));
    r.setAttribute('y', String(H - h));
    r.setAttribute('width', String(bw * 0.7));
    r.setAttribute('height', String(h));
    r.setAttribute('class', s.now ? 'now' : s.days === max ? 'best' : 'bar');
    const t = document.createElementNS(SVG, 'title');
    t.textContent = `${plural(s.days, 'day')}${s.now ? ' (now)' : `, ended ${fmt.format(s.to)}`}`;
    r.append(t);
    svg.append(r);
  });
  const base = document.createElementNS(SVG, 'line');
  base.setAttribute('x1', '0');
  base.setAttribute('x2', String(W));
  base.setAttribute('y1', String(H));
  base.setAttribute('y2', String(H));
  svg.append(base);
  const label = document.createElementNS(SVG, 'text');
  label.setAttribute('x', '0');
  label.setAttribute('y', String(H + 12));
  label.textContent = `Longest ${plural(max, 'day')}`;
  svg.append(label);
  return svg;
}

function renderDetail() {
  const c = counters.find((x) => x.id === selected);
  detail.hidden = c === undefined;
  if (c === undefined) return;
  const head = document.createElement('div');
  head.className = 'dhead';
  head.innerHTML = '<strong></strong><button type="button" class="delete">Delete</button>';
  head.firstElementChild.textContent = `${c.name} · since ${fmt.format(c.start)}`;
  head.lastElementChild.setAttribute('aria-label', `Delete the counter ${c.name}`);
  head.lastElementChild.addEventListener('click', () => {
    counters = counters.filter((x) => x.id !== c.id);
    selected = counters[0]?.id ?? '';
    save();
    render();
  });
  const list = document.createElement('ol');
  list.className = 'resets';
  for (const h of [...c.history].reverse()) {
    const li = document.createElement('li');
    li.textContent = `${fmt.format(h.to)}: reset after ${plural(daysBetween(h.from, h.to), 'day')}`;
    list.append(li);
  }
  if (c.history.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Never reset.';
    list.append(li);
  }
  detail.replaceChildren(head, chart(c), list);
}

function render() {
  clearTimeout(timer);
  document.getElementById('empty').hidden = counters.length > 0;
  grid.replaceChildren(...counters.map(card));
  renderDetail();
  timer = setTimeout(render, 60000);
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = field('name').value.trim();
  const date = field('start').value;
  if (name === '') {
    message.textContent = 'Give the counter a name.';
    return;
  }
  if (counters.length >= 20) {
    message.textContent = 'Up to 20 counters.';
    return;
  }
  let start = Date.now();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(date);
  if (m) start = Math.min(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime(), start);
  message.textContent = '';
  const id = `${Date.now()}-${Math.random()}`;
  counters.push({ id, name, start, history: [] });
  selected = id;
  form.reset();
  save();
  render();
});

render();
