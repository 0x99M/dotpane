// Round-by-round score sheets for several games in dash.storage: a reusable player list, totals and
// the leader, a race chart of running totals, and wins and averages per player across games.
const SVG = 'http://www.w3.org/2000/svg';
const MAX_GAMES = 40;
const MAX_PLAYERS = 10;
const MAX_ROUNDS = 300;
const MAX_ROSTER = 40;
const LIMIT = 1e7;

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const view = $('view');
const gameSelect = /** @type {HTMLSelectElement} */ ($('game'));
const setup = /** @type {HTMLFormElement} */ ($('setup'));
const tabs = { sheet: $('tab-sheet'), race: $('tab-race'), stats: $('tab-stats') };
const dateFmt = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/**
 * @typedef {{ id: string, name: string, players: string[], rounds: number[][], target: number,
 *   lowWins: boolean, created: string, done: boolean }} Game
 * @type {{ roster: string[], games: Game[], current: string }}
 */
let state = { roster: [], games: [], current: '' };
let tab = 'sheet';
let saveTimer = 0;
/** Which two-click button is armed ("finish", "delete", "round:3", "game:<id>"). */
let armed = '';
let armTimer = 0;

const n = (v) => v.toLocaleString('en');
const clean = (s, max) =>
  String(s ?? '')
    .trim()
    .slice(0, max);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, className, onClick, label) {
  const b = el('button', className, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

/** A button that needs a second click within three seconds (the sandbox has no confirm()). */
function twoClick(id, text, sure, onConfirm) {
  return button(armed === id ? sure : text, armed === id ? 'armed' : 'quiet', () => {
    clearTimeout(armTimer);
    if (armed === id) {
      armed = '';
      onConfirm();
    } else {
      armed = id;
      armTimer = setTimeout(() => {
        armed = '';
        render();
      }, 3000);
    }
    render();
  });
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    // Keep well under the 64 KB value limit: drop the oldest finished games first.
    while (JSON.stringify(state).length > 60000) {
      const i = state.games.findIndex((g) => g.done && g.id !== state.current);
      if (i < 0) break;
      state.games.splice(i, 1);
    }
    dash.storage.set('sheet', state).catch((err) => dash.log('save failed', err?.code ?? err));
  }, 800);
}

const current = () => state.games.find((g) => g.id === state.current) ?? null;

function totals(g, upTo = g.rounds.length) {
  return g.players.map((_, p) => g.rounds.slice(0, upTo).reduce((s, r) => s + (r[p] ?? 0), 0));
}

/** Player indexes in the lead; ties share it, and nobody leads before the first round. */
function leaders(g) {
  if (g.rounds.length === 0) return new Set();
  const t = totals(g);
  const best = g.lowWins ? Math.min(...t) : Math.max(...t);
  return new Set(t.flatMap((v, i) => (v === best ? [i] : [])));
}

function winnerText(g) {
  const lead = [...leaders(g)].map((i) => g.players[i]);
  if (lead.length === 0) return 'No rounds were played';
  return lead.length === 1 ? `${lead[0]} won` : `Tie: ${lead.join(', ')}`;
}

function sheetView(g) {
  const out = [];
  const t = totals(g);
  const lead = leaders(g);
  const strip = el('div', 'totals');
  g.players.forEach((name, i) => {
    const chip = el('div', lead.has(i) ? 'chip lead' : 'chip');
    chip.append(el('span', 'name', name), el('b', '', n(t[i])));
    if (g.target > 0 && !g.lowWins && !g.done)
      chip.append(el('span', 'to', t[i] >= g.target ? 'reached' : `${n(g.target - t[i])} to go`));
    strip.append(chip);
  });
  out.push(strip);
  const reached = g.target > 0 && t.some((v) => v >= g.target);
  if (g.done || reached) {
    const note = el('p', 'banner');
    note.textContent = g.done
      ? `Finished · ${winnerText(g)}`
      : `Target ${n(g.target)} reached · ${winnerText(g).replace(' won', ' leads')}`;
    out.push(note);
  }

  const wrap = el('div', 'sheet');
  const table = document.createElement('table');
  const head = document.createElement('tr');
  head.append(el('th', 'r', '#'), ...g.players.map((p) => el('th', '', p)), el('th', 'x'));
  const thead = document.createElement('thead');
  thead.append(head);
  const body = document.createElement('tbody');
  const running = g.players.map(() => 0);
  g.rounds.forEach((round, r) => {
    const tr = document.createElement('tr');
    tr.append(el('td', 'r', String(r + 1)));
    round.forEach((v, p) => {
      running[p] += v;
      const td = el('td', '', n(v));
      td.title = `${g.players[p]}: ${n(running[p])} after round ${String(r + 1)}`;
      tr.append(td);
    });
    const x = el('td', 'x');
    if (!g.done)
      x.append(
        twoClick(`round:${String(r)}`, '×', 'Remove?', () => {
          g.rounds.splice(r, 1);
          save();
        }),
      );
    tr.append(x);
    body.append(tr);
  });
  const foot = document.createElement('tfoot');
  const tr = document.createElement('tr');
  tr.append(
    el('th', 'r', 'Total'),
    ...t.map((v, i) => el('th', lead.has(i) ? 'lead' : '', n(v))),
    el('th', 'x'),
  );
  foot.append(tr);
  table.append(thead, body, foot);
  wrap.append(table);
  if (g.rounds.length === 0) wrap.append(el('p', 'muted', 'No rounds yet. Type the points below.'));
  out.push(wrap);

  if (!g.done) {
    const form = document.createElement('form');
    form.className = 'entry';
    const inputs = g.players.map((p) => {
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'numeric';
      input.placeholder = p;
      input.setAttribute('aria-label', `Points for ${p}`);
      return input;
    });
    const error = el('span', 'error');
    form.append(...inputs, el('button', 'primary', 'Add round'), error);
    form.style.setProperty('--cols', String(g.players.length));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const values = inputs.map((i) =>
        i.value.trim() === '' ? 0 : Number(i.value.replace(/[\s,]/gu, '')),
      );
      if (values.some((v) => !Number.isFinite(v))) {
        error.textContent = 'Points are whole numbers, like 12 or -5';
        return;
      }
      if (g.rounds.length >= MAX_ROUNDS) {
        error.textContent = `${String(MAX_ROUNDS)} rounds at most`;
        return;
      }
      g.rounds.push(values.map((v) => Math.min(Math.max(Math.round(v), -LIMIT), LIMIT)));
      save();
      render();
      const first = view.querySelector('.entry input');
      if (first) first.focus();
    });
    out.push(form);
  }

  const actions = el('div', 'actions');
  if (g.done)
    actions.append(
      button('Reopen', 'quiet', () => {
        g.done = false;
        save();
        render();
      }),
    );
  else
    actions.append(
      twoClick('finish', 'Finish game', 'Sure? Click again', () => {
        g.done = true;
        save();
      }),
    );
  actions.append(
    twoClick('delete', 'Delete game', 'Delete for good?', () => {
      state.games = state.games.filter((x) => x.id !== g.id);
      state.current = state.games.at(-1)?.id ?? '';
      save();
    }),
  );
  out.push(actions);
  return out;
}

function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function raceView(g) {
  if (g.rounds.length === 0)
    return [el('p', 'muted', 'The race chart starts after the first round.')];
  const series = g.players.map((_, p) => {
    let sum = 0;
    return [0, ...g.rounds.map((r) => (sum += r[p] ?? 0))];
  });
  const all = series.flat();
  const lo = Math.min(0, ...all);
  const hi = Math.max(1, ...all, g.target > 0 ? g.target : 0);
  const W = 400;
  const H = 180;
  const P = 6;
  const x = (i) => P + (i / g.rounds.length) * (W - 2 * P);
  const y = (v) => H - P - ((v - lo) / (hi - lo || 1)) * (H - 2 * P);
  const lead = leaders(g);
  const chart = /** @type {SVGSVGElement} */ (
    /** @type {unknown} */ (svg('svg', { viewBox: `0 0 ${String(W)} ${String(H)}`, class: 'race' }))
  );
  chart.setAttribute('role', 'img');
  const t = totals(g);
  chart.setAttribute(
    'aria-label',
    `Running totals over ${String(g.rounds.length)} rounds: ${g.players.map((p, i) => `${p} ${n(t[i])}`).join(', ')}`,
  );
  chart.append(svg('line', { x1: P, x2: W - P, y1: y(0), y2: y(0), class: 'axis' }));
  if (g.target > 0)
    chart.append(
      svg('line', { x1: P, x2: W - P, y1: y(g.target), y2: y(g.target), class: 'target' }),
    );
  const order = series.map((_, i) => i).sort((a, b) => Number(lead.has(a)) - Number(lead.has(b)));
  for (const i of order) {
    const points = series[i].map((v, r) => `${x(r).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const line = svg('polyline', { points, class: lead.has(i) ? 'line lead' : 'line' });
    line.style.strokeDasharray = lead.has(i) ? '' : ['', '6 3', '2 3', '8 3 2 3'][i % 4];
    chart.append(line);
  }
  const legend = el('ul', 'legend');
  g.players.forEach((p, i) => {
    const li = el('li', lead.has(i) ? 'lead' : '');
    const key = el('i', '');
    key.style.borderTopStyle =
      lead.has(i) || i % 4 === 0 ? 'solid' : i % 4 === 2 ? 'dotted' : 'dashed';
    li.append(key, el('span', '', `${p} · ${n(t[i])}`));
    legend.append(li);
  });
  const out = [chart, legend];
  if (g.target > 0) out.push(el('p', 'muted', `The dotted line is the target, ${n(g.target)}.`));
  return out;
}

function statsView() {
  const done = state.games.filter((g) => g.done && g.rounds.length > 0);
  if (done.length === 0) return [el('p', 'muted', 'Finish a game to see wins and averages here.')];
  /** @type {Map<string, { games: number, wins: number, total: number, best: number }>} */
  const by = new Map();
  for (const g of done) {
    const t = totals(g);
    const lead = leaders(g);
    g.players.forEach((p, i) => {
      const s = by.get(p) ?? { games: 0, wins: 0, total: 0, best: -Infinity };
      s.games += 1;
      s.total += t[i];
      if (lead.has(i)) s.wins += 1;
      for (const r of g.rounds) if (Number.isFinite(r[i])) s.best = Math.max(s.best, r[i]);
      by.set(p, s);
    });
  }
  const rows = [...by.entries()].sort((a, b) => b[1].wins - a[1].wins || b[1].games - a[1].games);
  const wrap = el('div', 'sheet');
  const table = document.createElement('table');
  const head = document.createElement('tr');
  for (const h of ['Player', 'Games', 'Wins', 'Win rate', 'Avg total', 'Best round'])
    head.append(el('th', '', h));
  table.append(head);
  rows.forEach(([name, s], i) => {
    const tr = el('tr', i === 0 && s.wins > 0 ? 'lead' : '');
    tr.append(
      el('td', '', name),
      el('td', '', String(s.games)),
      el('td', '', String(s.wins)),
      el('td', '', `${String(Math.round((s.wins / s.games) * 100))}%`),
      el('td', '', n(Math.round(s.total / s.games))),
      el('td', '', Number.isFinite(s.best) ? n(s.best) : '–'),
    );
    table.append(tr);
  });
  wrap.append(table);
  const past = el('ul', 'past');
  for (const g of [...done].reverse().slice(0, 20)) {
    const li = el('li', '');
    const when = new Date(g.created);
    li.append(
      el('span', 'name', g.name),
      el(
        'span',
        'muted',
        `${Number.isFinite(when.getTime()) ? dateFmt.format(when) : ''} · ${String(g.rounds.length)} rounds · ${winnerText(g)}`,
      ),
    );
    past.append(li);
  }
  return [
    el('p', 'muted', `${String(done.length)} finished ${done.length === 1 ? 'game' : 'games'}`),
    wrap,
    past,
  ];
}

function render() {
  gameSelect.replaceChildren(
    ...[...state.games].reverse().map((g) => {
      const o = el('option', '', `${g.name}${g.done ? ' (finished)' : ''}`);
      o.value = g.id;
      return o;
    }),
  );
  gameSelect.value = state.current;
  gameSelect.hidden = state.games.length === 0;
  for (const [name, b] of Object.entries(tabs))
    b.setAttribute('aria-selected', String(name === tab));
  view.setAttribute('aria-labelledby', tabs[tab].id);
  const g = current();
  if (tab === 'stats') view.replaceChildren(...statsView());
  else if (g === null)
    view.replaceChildren(el('p', 'muted', 'No game yet. Press New game to start a score sheet.'));
  else view.replaceChildren(...(tab === 'race' ? raceView(g) : sheetView(g)));
}

function openSetup() {
  $('setup-name').value = `Game ${String(state.games.length + 1)}`;
  $('setup-extra').value = '';
  $('setup-error').hidden = true;
  const g = current();
  const last = new Set(g ? g.players : state.roster.slice(0, 4));
  $('setup-players').replaceChildren(
    ...state.roster.map((name) => {
      const label = el('label', 'pick');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = name;
      box.checked = last.has(name);
      label.append(box, ` ${name}`);
      return label;
    }),
  );
  $('setup-target').value = String(g?.target ?? 0);
  $('setup-low').checked = g?.lowWins ?? false;
  setup.hidden = false;
  view.hidden = true;
  $('setup-name').focus();
}

function closeSetup() {
  setup.hidden = true;
  view.hidden = false;
}

setup.addEventListener('submit', (e) => {
  e.preventDefault();
  const picked = [...setup.querySelectorAll('.picks input:checked')].map(
    (b) => /** @type {HTMLInputElement} */ (b).value,
  );
  const extra = String($('setup-extra').value)
    .split(',')
    .map((s) => clean(s, 24))
    .filter(Boolean);
  const players = [...new Set([...picked, ...extra])];
  const error = $('setup-error');
  error.hidden = false;
  if (players.length < 1) return void (error.textContent = 'Pick at least one player');
  if (players.length > MAX_PLAYERS)
    return void (error.textContent = `${String(MAX_PLAYERS)} players at most`);
  error.hidden = true;
  for (const p of extra) if (!state.roster.includes(p)) state.roster.push(p);
  state.roster = state.roster.slice(-MAX_ROSTER);
  const target = Math.max(Math.round(Number($('setup-target').value)) || 0, 0);
  /** @type {Game} */
  const g = {
    id: `g${Date.now().toString(36)}`,
    name: clean($('setup-name').value, 40) || `Game ${String(state.games.length + 1)}`,
    players,
    rounds: [],
    target: Math.min(target, LIMIT),
    lowWins: $('setup-low').checked === true,
    created: new Date().toISOString(),
    done: false,
  };
  state.games.push(g);
  if (state.games.length > MAX_GAMES) {
    const i = state.games.findIndex((x) => x.done);
    state.games.splice(i < 0 ? 0 : i, 1);
  }
  state.current = g.id;
  tab = 'sheet';
  closeSetup();
  save();
  render();
});

$('setup-cancel').addEventListener('click', closeSetup);
$('new').addEventListener('click', openSetup);
gameSelect.addEventListener('change', () => {
  state.current = gameSelect.value;
  save();
  render();
});
for (const [name, b] of Object.entries(tabs))
  b.addEventListener('click', () => {
    tab = name;
    closeSetup();
    render();
  });

/** Checks stored data, since anything could have been saved under the key. */
function restore(raw) {
  const nums = (r) =>
    Array.isArray(r) ? r.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0)) : [];
  const games = (Array.isArray(raw?.games) ? raw.games : [])
    .filter((g) => g && typeof g.id === 'string' && Array.isArray(g.players))
    .slice(-MAX_GAMES)
    .map((g) => {
      const players = g.players.map((p) => clean(p, 24) || 'Player').slice(0, MAX_PLAYERS);
      return {
        id: g.id,
        name: clean(g.name, 40) || 'Game',
        players,
        rounds: (Array.isArray(g.rounds) ? g.rounds : [])
          .slice(0, MAX_ROUNDS)
          .map((r) => players.map((_, i) => nums(r)[i] ?? 0)),
        target: Math.max(Number(g.target) || 0, 0),
        lowWins: g.lowWins === true,
        created: typeof g.created === 'string' ? g.created : new Date().toISOString(),
        done: g.done === true,
      };
    });
  const roster = (Array.isArray(raw?.roster) ? raw.roster : [])
    .map((p) => clean(p, 24))
    .filter(Boolean);
  const current = games.some((g) => g.id === raw?.current) ? raw.current : (games.at(-1)?.id ?? '');
  return { roster: roster.slice(-MAX_ROSTER), games, current };
}

function seedRoster() {
  if (state.roster.length > 0) return;
  const names = Array.isArray(dash.props.players) ? dash.props.players : [];
  state.roster = [...new Set(names.map((p) => clean(p, 24)).filter(Boolean))].slice(0, MAX_ROSTER);
}

async function start() {
  try {
    state = restore(await dash.storage.get('sheet'));
  } catch (err) {
    dash.log('load failed', err?.code ?? err);
  }
  seedRoster();
  render();
}

dash.onProps(() => {
  seedRoster();
  render();
});
render();
void start();
