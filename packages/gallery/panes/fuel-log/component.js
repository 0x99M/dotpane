// A fuel log kept in dash.storage: each fill-up's odometer reading, fuel and cost. Filling the tank
// each time, the fuel put in over the distance since the last fill-up is the consumption. No network.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const UNITS = {
  'km and litres': { dist: 'km', vol: 'litres', rate: (l, d) => (l / d) * 100, label: 'L/100 km' },
  'miles and US gallons': { dist: 'mi', vol: 'gallons', rate: (g, d) => d / g, label: 'mpg' },
  'miles and UK gallons': { dist: 'mi', vol: 'gallons', rate: (g, d) => d / g, label: 'mpg' },
};
let units = UNITS['km and litres'];
let money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const num = (text) => Number(String(text).replace(/[^\d.]/g, ''));
const one = (n) => n.toLocaleString('en', { maximumFractionDigits: 1, minimumFractionDigits: 1 });

const raw = await dash.storage.get('fills').catch(() => undefined);
/** @type {{ id: string, d: string, odo: number, vol: number, cost: number }[]} */
let fills = (Array.isArray(raw) ? raw : [])
  .filter(
    (f) => f && /^\d{4}-\d{2}-\d{2}/.test(String(f.d)) && Number(f.odo) >= 0 && Number(f.vol) > 0,
  )
  .slice(-300)
  .map((f) => ({
    id: String(f.id ?? Math.random()).slice(0, 20),
    d: String(f.d).slice(0, 10),
    odo: Number(f.odo),
    vol: Number(f.vol),
    cost: Math.max(0, Number(f.cost) || 0),
  }))
  .sort((a, b) => a.odo - b.odo);

function fail(err) {
  $('error').textContent = `Not saved (${err?.code ?? 'error'})`;
  $('error').hidden = false;
}

function render() {
  // Each fill after the first covers the distance since the one before it.
  const legs = fills
    .slice(1)
    .map((f, i) => ({ f, dist: f.odo - fills[i].odo }))
    .filter((l) => l.dist > 0);
  const dist = legs.reduce((s, l) => s + l.dist, 0);
  const vol = legs.reduce((s, l) => s + l.f.vol, 0);
  const cost = legs.reduce((s, l) => s + l.f.cost, 0);
  const last = legs.at(-1);
  $('avg').textContent =
    dist > 0 ? `${one(units.rate(vol, dist))} ${units.label}` : 'Add two fill-ups';
  $('last').textContent = last
    ? `${one(units.rate(last.f.vol, last.dist))} ${units.label} over ${Math.round(last.dist)} ${units.dist}`
    : '—';
  $('cost-label').textContent = `Fuel cost per ${units.dist}`;
  $('per').textContent = dist > 0 && cost > 0 ? money.format(cost / dist) : '—';
  $('vol').placeholder = units.vol === 'litres' ? 'Litres' : 'Gallons';
  const byId = new Map(legs.map((l) => [l.f, l]));
  $('list').replaceChildren(
    ...fills
      .slice()
      .reverse()
      .slice(0, 30)
      .map((f) => {
        const li = document.createElement('li');
        const d = document.createElement('span');
        d.className = 'sub';
        d.textContent = new Date(`${f.d}T12:00:00`).toLocaleDateString('en-GB', {
          day: 'numeric',
          month: 'short',
        });
        const what = document.createElement('span');
        what.className = 'grow';
        const leg = byId.get(f);
        what.textContent = `${one(f.vol)} ${units.vol === 'litres' ? 'L' : 'gal'}${f.cost > 0 ? ` · ${money.format(f.cost)}` : ''}`;
        const rate = document.createElement('span');
        rate.className = 'num';
        rate.textContent = leg ? `${one(units.rate(f.vol, leg.dist))}` : 'First';
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'x';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Remove the fill-up at ${f.odo}`);
        remove.addEventListener('click', () => {
          fills = fills.filter((x) => x !== f);
          dash.storage.set('fills', fills).catch(fail);
          render();
        });
        li.append(d, what, rate, remove);
        return li;
      }),
  );
  if (fills.length === 0) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'Fill the tank, then add the odometer reading, the fuel and what you paid.';
    $('list').replaceChildren(li);
  }
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault();
  const odo = num($('odo').value);
  const vol = num($('vol').value);
  const cost = num($('cost').value);
  const top = fills.at(-1)?.odo ?? -1;
  if (!(vol > 0) || !(odo >= 0)) return;
  if (odo <= top) {
    $('error').textContent = `The odometer should be past ${top}.`;
    $('error').hidden = false;
    return;
  }
  $('error').hidden = true;
  fills.push({ id: Date.now().toString(36), d: dayKey(new Date()), odo, vol, cost });
  fills = fills.slice(-300);
  for (const id of ['odo', 'vol', 'cost']) $(id).value = '';
  dash.storage.set('fills', fills).catch(fail);
  render();
});

function applyProps(props) {
  units = UNITS[String(props.units)] ?? UNITS['km and litres'];
  try {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: String(props.currency) });
  } catch {
    money = new Intl.NumberFormat('en', { style: 'currency', currency: 'USD' });
  }
  render();
}
dash.onProps(applyProps);
applyProps(dash.props);
