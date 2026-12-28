// Several decision wheels kept in dash.storage, with weighted options, a history of results, and
// a mode that takes each winner off the wheel. Winners are drawn with crypto.getRandomValues.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const FILLS = ['#c9f24d', '#e3f7a8', '#1a1c1f', '#ffffff'];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wheelEl = $('wheel');
let rotation = 0;
let spinning = false;
let confirmDelete = false;

const str = (v, max) =>
  String(v ?? '')
    .trim()
    .slice(0, max);
const cleanItem = (it) => ({
  label: str(it?.label, 40),
  w: Math.min(Math.max(Math.round(Number(it?.w)) || 1, 1), 10),
});
function cleanWheel(w) {
  const items = (Array.isArray(w?.items) ? w.items : []).map(cleanItem).filter((i) => i.label);
  return {
    id: str(w?.id, 40) || String(Date.now()),
    name: str(w?.name, 40) || 'Wheel',
    items: items.slice(0, 30),
    removed: (Array.isArray(w?.removed) ? w.removed : []).map((r) => str(r, 40)).slice(0, 30),
    removeMode: w?.removeMode === true,
  };
}

const fromProps = (props) => ({
  id: 'settings',
  name: str(props.title, 40) || 'Lunch',
  items: (Array.isArray(props.options) ? props.options : [])
    .map((o) => cleanItem({ label: o, w: 1 }))
    .filter((i) => i.label)
    .slice(0, 30),
  removed: [],
  removeMode: false,
});

const [storedWheels, storedActive, storedHistory] = await Promise.all(
  ['wheels', 'active', 'history'].map((k) => dash.storage.get(k).catch(() => undefined)),
);
let wheels = Array.isArray(storedWheels) ? storedWheels.slice(0, 20).map(cleanWheel) : [];
if (wheels.length === 0) wheels = [fromProps(dash.props)];
let active = wheels.find((w) => w.id === storedActive) ?? wheels[0];
let history = Array.isArray(storedHistory)
  ? storedHistory
      .filter(
        (h) => typeof h?.label === 'string' && typeof h.wheel === 'string' && Number.isFinite(h.at),
      )
      .slice(0, 100)
  : [];

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    Promise.all([
      dash.storage.set('wheels', wheels),
      dash.storage.set('active', active.id),
      dash.storage.set('history', history),
    ]).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do window.crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

const onWheel = () => active.items.filter((i) => !active.removed.includes(i.label));
const point = (deg, r) => {
  const a = (deg * Math.PI) / 180;
  return `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
};
function svg(tag, attrs) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

// Slices sized by weight. Returns each slice's start and end angle (clockwise from the top).
function slices() {
  const items = onWheel();
  const total = items.reduce((s, i) => s + i.w, 0);
  let at = 0;
  return items.map((item) => {
    const start = at;
    at += (item.w / total) * 360;
    return { item, start, end: at };
  });
}

function drawWheel() {
  const list = slices();
  const n = list.length;
  wheelEl.replaceChildren(
    ...list.flatMap(({ item, start, end }, i) => {
      const fill = n > 1 && i === n - 1 && i % 4 === 0 ? FILLS[2] : FILLS[i % 4];
      const shape =
        n === 1
          ? svg('circle', { r: 100, fill })
          : svg('path', {
              d: `M 0 0 L ${point(start, 100)} A 100 100 0 ${end - start > 180 ? 1 : 0} 1 ${point(end, 100)} Z`,
              fill,
            });
      shape.setAttribute('class', 'slice');
      const nodes = [shape];
      if (end - start >= 9) {
        const text = svg('text', {
          transform: `rotate(${(start + end) / 2}) translate(0 -58) rotate(-90)`,
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          fill: fill === '#1a1c1f' ? '#ffffff' : '#1a1c1f',
          'font-size': end - start < 20 ? 9 : 12,
        });
        text.textContent = item.label.length > 14 ? `${item.label.slice(0, 13)}…` : item.label;
        nodes.push(text);
      }
      return nodes;
    }),
  );
  const empty = n === 0;
  $('spin').disabled = empty || spinning;
  if (empty && !spinning)
    $('result').textContent =
      active.items.length === 0 ? 'Add some options' : 'Every option is picked. Put them back?';
}

function drawItems() {
  const total = active.items.reduce((s, i) => s + (active.removed.includes(i.label) ? 0 : i.w), 0);
  $('items').replaceChildren(
    ...active.items.map((item, idx) => {
      const li = document.createElement('li');
      const off = active.removed.includes(item.label);
      if (off) li.className = 'off';
      const label = document.createElement('input');
      label.type = 'text';
      label.maxLength = 40;
      label.value = item.label;
      label.setAttribute('aria-label', `Option ${idx + 1}`);
      label.addEventListener('change', () => {
        const v = str(label.value, 40);
        if (v === '') return;
        active.removed = active.removed.map((r) => (r === item.label ? v : r));
        item.label = v;
        changed();
      });
      const weight = document.createElement('input');
      weight.type = 'number';
      weight.min = '1';
      weight.max = '10';
      weight.value = String(item.w);
      weight.setAttribute('aria-label', `Weight of ${item.label}`);
      weight.addEventListener('change', () => {
        item.w = cleanItem({ w: weight.value }).w;
        weight.value = String(item.w);
        changed();
      });
      const chance = document.createElement('span');
      chance.className = 'chance';
      chance.textContent = off || total === 0 ? 'picked' : `${Math.round((item.w / total) * 100)}%`;
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'x';
      x.textContent = '×';
      x.setAttribute('aria-label', `Remove ${item.label}`);
      x.addEventListener('click', () => {
        active.items.splice(idx, 1);
        active.removed = active.removed.filter((r) => r !== item.label);
        changed();
      });
      li.append(label, weight, chance, x);
      return li;
    }),
  );
}

function ago(at) {
  const min = Math.round((Date.now() - at) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function drawHistory() {
  $('history').replaceChildren(
    ...history.map((h) => {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = h.label;
      const meta = document.createElement('span');
      meta.textContent = `${h.wheel} · ${ago(h.at)}`;
      li.append(b, meta);
      return li;
    }),
  );
  $('no-history').hidden = history.length > 0;
}

function drawAll() {
  $('pick-wheel').replaceChildren(
    ...wheels.map((w) => {
      const option = document.createElement('option');
      option.value = w.id;
      option.textContent = w.name;
      return option;
    }),
  );
  $('pick-wheel').value = active.id;
  $('name').value = active.name;
  $('remove-mode').checked = active.removeMode;
  $('reset').hidden = active.removed.length === 0;
  $('reset').textContent = `Put back ${active.removed.length}`;
  $('delete').textContent = confirmDelete ? 'Sure?' : 'Delete';
  $('delete').disabled = wheels.length < 2;
  if (!spinning) $('result').textContent = 'Press Spin';
  $('result').classList.remove('won');
  drawWheel();
  drawItems();
  drawHistory();
}

function changed() {
  save();
  drawAll();
}

function spin() {
  const list = slices();
  if (spinning || list.length === 0) return;
  spinning = true;
  $('spin').disabled = true;
  $('result').classList.remove('won');
  $('result').textContent = 'Spinning…';
  // Draw by weight: a number below the total weight falls in exactly one option's share.
  let r = randomInt(list.reduce((s, x) => s + x.item.w, 0));
  const win = list.find((x) => (r -= x.item.w) < 0);
  const target = win.start + (win.end - win.start) * (0.15 + (randomInt(1000) / 1000) * 0.7);
  rotation += (reduceMotion ? 0 : 5 * 360) + ((((-target - rotation) % 360) + 360) % 360);
  wheelEl.style.transitionDuration = reduceMotion ? '0s' : '4s';
  wheelEl.style.transform = `rotate(${rotation}deg)`;
  const wheel = active;
  setTimeout(
    () => {
      spinning = false;
      history = [{ label: win.item.label, wheel: wheel.name, at: Date.now() }, ...history].slice(
        0,
        100,
      );
      if (wheel.removeMode) wheel.removed.push(win.item.label);
      save();
      drawAll();
      $('result').textContent = win.item.label;
      $('result').classList.add('won');
    },
    reduceMotion ? 50 : 4100,
  );
}

function showTab(which) {
  $('tab-options').setAttribute('aria-selected', String(which === 'options'));
  $('tab-history').setAttribute('aria-selected', String(which === 'history'));
  $('panel-options').hidden = which !== 'options';
  $('panel-history').hidden = which !== 'history';
}

$('spin').addEventListener('click', spin);
$('svg').addEventListener('click', spin);
$('pick-wheel').addEventListener('change', (e) => {
  if (spinning) return drawAll();
  active = wheels.find((w) => w.id === e.target.value) ?? wheels[0];
  confirmDelete = false;
  changed();
});
$('new').addEventListener('click', () => {
  if (spinning || wheels.length >= 20) return;
  active = cleanWheel({ id: String(Date.now()), name: `Wheel ${wheels.length + 1}`, items: [] });
  wheels.push(active);
  showTab('options');
  changed();
  $('add-label').focus();
});
$('delete').addEventListener('click', () => {
  if (spinning || wheels.length < 2) return;
  if (!confirmDelete) {
    confirmDelete = true;
    drawAll();
    return;
  }
  confirmDelete = false;
  wheels = wheels.filter((w) => w !== active);
  active = wheels[0];
  changed();
});
$('name').addEventListener('change', () => {
  active.name = str($('name').value, 40) || 'Wheel';
  changed();
});
$('remove-mode').addEventListener('change', (e) => {
  active.removeMode = e.target.checked;
  changed();
});
$('reset').addEventListener('click', () => {
  active.removed = [];
  changed();
});
$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const label = str($('add-label').value, 40);
  if (label === '' || active.items.length >= 30 || active.items.some((i) => i.label === label))
    return;
  active.items.push({ label, w: 1 });
  $('add-label').value = '';
  changed();
});
$('clear-history').addEventListener('click', () => {
  history = [];
  changed();
});
$('tab-options').addEventListener('click', () => showTab('options'));
$('tab-history').addEventListener('click', () => showTab('history'));
// The first wheel follows the pane's settings; wheels made in the pane are your own.
dash.onProps((props) => {
  const fresh = fromProps(props);
  const i = wheels.findIndex((w) => w.id === 'settings');
  if (i === -1) return;
  const old = wheels[i];
  fresh.items = fresh.items.map((it) => old.items.find((o) => o.label === it.label) ?? it);
  fresh.removeMode = old.removeMode;
  fresh.removed = old.removed.filter((r) => fresh.items.some((it) => it.label === r));
  wheels[i] = fresh;
  if (active === old) active = fresh;
  changed();
});
drawAll();
