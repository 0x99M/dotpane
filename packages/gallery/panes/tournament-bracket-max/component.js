// Several tournaments kept in dash.storage: single elimination (optional third-place match),
// double elimination (losers bracket, grand final and decider) and round robin (circle-method
// rounds, typed scores, standings). Every bracket is a graph of matches fed by seeds, winners or losers.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const BYE = -1;
const TBD = -2;
const MAX = 16;
const FORMATS = {
  single: 'Single elimination',
  double: 'Double elimination',
  robin: 'Round robin',
};
const FROM_PROP = {
  'Single elimination': 'single',
  'Double elimination': 'double',
  'Round robin': 'robin',
};

const propNames = (props) =>
  (Array.isArray(props.entrants) ? props.entrants : [])
    .map((n) => String(n).trim())
    .filter(Boolean)
    .slice(0, MAX);

function fresh(name, props, names) {
  return {
    id: `t${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    name,
    format: FROM_PROP[String(props.format)] ?? 'double',
    names,
    third: true,
    legs: 1,
    picks: {},
    scores: {},
  };
}

function clean(t) {
  if (!t || typeof t !== 'object' || typeof t.id !== 'string') return null;
  return {
    id: t.id,
    name: String(t.name ?? 'Tournament').slice(0, 60),
    format: FORMATS[t.format] ? t.format : 'single',
    names: Array.isArray(t.names) ? t.names.map(String).slice(0, MAX) : [],
    third: t.third !== false,
    legs: t.legs === 2 ? 2 : 1,
    picks: t.picks && typeof t.picks === 'object' ? t.picks : {},
    scores: t.scores && typeof t.scores === 'object' ? t.scores : {},
  };
}

/** @type {any} */
const index = (await dash.storage.get('index').catch(() => undefined)) ?? {};
/** @type {any[]} */
let all = [];
for (const id of Array.isArray(index.ids) ? index.ids.slice(0, 40) : []) {
  const t = clean(await dash.storage.get(`t-${String(id)}`).catch(() => undefined));
  if (t) all.push(t);
}
if (all.length === 0) all = [fresh('Office cup', dash.props, propNames(dash.props))];
let current = all.find((t) => t.id === index.current) ?? all[0];
let touched = Array.isArray(index.ids);
let view = 'play';
let round = -1;
const dirty = new Set();
let timer;

// Save a second after the last change, one key per tournament, well under 60 writes a minute.
function save(t) {
  touched = true;
  if (t) dirty.add(t.id);
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const ids = [...dirty];
    dirty.clear();
    try {
      await dash.storage.set('index', { ids: all.map((x) => x.id), current: current.id });
      for (const id of ids) {
        const t = all.find((x) => x.id === id);
        if (t) await dash.storage.set(`t-${id}`, t);
        else await dash.storage.remove(`t-${id}`);
      }
    } catch (err) {
      dash.log('not saved:', err.code ?? err);
    }
  }, 1000);
}

function seedOrder(size) {
  let order = [0];
  while (order.length < size) {
    const len = order.length * 2;
    order = order.flatMap((s) => [s, len - 1 - s]);
  }
  return order;
}

/** W2-0 reads as W2·1: the second-round match 1. */
const label = (id) => id.replace(/-(\d+)$/u, (_, m) => `·${String(Number(m) + 1)}`);

function roundName(count) {
  if (count === 1) return 'Final';
  if (count === 2) return 'Semi-finals';
  if (count === 4) return 'Quarter-finals';
  return `Round of ${String(count * 2)}`;
}

/** Builds the match graph of an elimination tournament and resolves who plays and wins. */
function elimination(t) {
  const n = t.names.length;
  let size = 2;
  while (size < n) size *= 2;
  const k = Math.round(Math.log2(size));
  const order = seedOrder(size);
  const double = t.format === 'double';
  /** @type {Map<string, any>} */
  const matches = new Map();
  const add = (id, section, col, title, srcs) =>
    matches.set(id, { id, section, col, title, srcs, label: label(id) });
  for (let r = 1; r <= k; r++) {
    const count = size >> r;
    const title = double ? (r === k ? 'WB final' : `WB round ${String(r)}`) : roundName(count);
    for (let m = 0; m < count; m++) {
      const srcs =
        r === 1
          ? [{ seed: order[2 * m] }, { seed: order[2 * m + 1] }]
          : [
              { w: `W${String(r - 1)}-${String(2 * m)}` },
              { w: `W${String(r - 1)}-${String(2 * m + 1)}` },
            ];
      add(`W${String(r)}-${String(m)}`, 'W', r, title, srcs);
    }
  }
  const lastL = 2 * k - 2;
  if (double) {
    const lTitle = (r) => (r === lastL ? 'LB final' : `LB round ${String(r)}`);
    for (let m = 0; m < size / 4; m++)
      add(`L1-${String(m)}`, 'L', 1, lTitle(1), [
        { l: `W1-${String(2 * m)}` },
        { l: `W1-${String(2 * m + 1)}` },
      ]);
    for (let j = 1; j <= k - 1; j++) {
      const count = size >> (j + 1);
      for (let m = 0; m < count; m++)
        add(`L${String(2 * j)}-${String(m)}`, 'L', 2 * j, lTitle(2 * j), [
          { w: `L${String(2 * j - 1)}-${String(m)}` },
          { l: `W${String(j + 1)}-${String(count - 1 - m)}` },
        ]);
      if (j <= k - 2)
        for (let m = 0; m < size >> (j + 2); m++)
          add(`L${String(2 * j + 1)}-${String(m)}`, 'L', 2 * j + 1, lTitle(2 * j + 1), [
            { w: `L${String(2 * j)}-${String(2 * m)}` },
            { w: `L${String(2 * j)}-${String(2 * m + 1)}` },
          ]);
    }
    const gf = [{ w: `W${String(k)}-0` }, { w: `L${String(lastL)}-0` }];
    add('GF-0', 'F', 1, 'Grand final', gf);
    add('GF-1', 'F', 2, 'Decider', gf);
  } else if (t.third && k >= 2) {
    const semi = `W${String(k - 1)}`;
    add('T-0', 'T', 1, 'Third place', [{ l: `${semi}-0` }, { l: `${semi}-1` }]);
  }

  const memo = new Map();
  const value = (src) => {
    if ('seed' in src) return src.seed < n ? src.seed : BYE;
    const r = result(src.w ?? src.l);
    return 'w' in src ? r.w : r.l;
  };
  function result(id) {
    if (memo.has(id)) return memo.get(id);
    const mt = matches.get(id);
    const a = value(mt.srcs[0]);
    const b = value(mt.srcs[1]);
    const p = t.picks[id];
    let res = { w: TBD, l: TBD };
    if (id === 'GF-1' && t.picks['GF-0'] !== 1) res = { w: TBD, l: TBD, hidden: true };
    else if (a === BYE) res = { w: b, l: BYE };
    else if (b === BYE) res = { w: a, l: BYE };
    else if (a >= 0 && b >= 0 && p === 0) res = { w: a, l: b };
    else if (a >= 0 && b >= 0 && p === 1) res = { w: b, l: a };
    const out = { ...mt, ...res, a, b };
    memo.set(id, out);
    return out;
  }
  const list = [...matches.keys()].map(result);

  // Who depends on whom, so a changed result clears every later match it fed.
  const deps = new Map();
  for (const mt of matches.values())
    for (const src of mt.srcs) {
      const from = src.w ?? src.l;
      if (from) deps.set(from, [...(deps.get(from) ?? []), mt.id]);
    }
  if (double) deps.set('GF-0', [...(deps.get('GF-0') ?? []), 'GF-1']);

  // Placings: champion, runner-up, third, then the round each entrant went out in.
  const places = new Map();
  let champion = TBD;
  if (double) {
    const final = t.picks['GF-0'] === 1 ? result('GF-1') : result('GF-0');
    if (final.w >= 0) {
      champion = final.w;
      places.set(final.w, [0, 'Champion']);
      places.set(final.l, [1, 'Runner-up']);
    }
    const lf = result(`L${String(lastL)}-0`);
    if (lf.l >= 0) places.set(lf.l, [2, 'Third']);
    for (const mt of list)
      if (mt.section === 'L' && mt.l >= 0 && !places.has(mt.l))
        places.set(mt.l, [100 - mt.col, `Out in ${mt.title}`]);
  } else {
    const final = result(`W${String(k)}-0`);
    if (final.w >= 0) {
      champion = final.w;
      places.set(final.w, [0, 'Champion']);
      places.set(final.l, [1, 'Runner-up']);
    }
    if (matches.has('T-0')) {
      const third = result('T-0');
      if (third.w >= 0) {
        places.set(third.w, [2, 'Third']);
        places.set(third.l, [3, 'Fourth']);
      }
    }
    for (const mt of list)
      if (mt.section === 'W' && mt.l >= 0 && !places.has(mt.l))
        places.set(mt.l, [100 - mt.col, mt.col === k - 1 ? 'Semi-finalist' : `Out in ${mt.title}`]);
  }
  return { list, deps, champion, places };
}

/** Circle method: one seat stays, the rest rotate; an odd field gets a sit-out each round. */
function schedule(n, legs) {
  let seats = [...Array(n).keys()];
  if (n % 2) seats.push(-1);
  const len = seats.length;
  const rounds = [];
  for (let r = 0; r < len - 1; r++) {
    const games = [];
    let sits = -1;
    for (let i = 0; i < len / 2; i++) {
      const a = seats[i];
      const b = seats[len - 1 - i];
      if (a < 0 || b < 0) sits = Math.max(a, b);
      else games.push(i === 0 && r % 2 === 1 ? [b, a] : [a, b]);
    }
    rounds.push({ games, sits });
    seats = [seats[0], seats[len - 1], ...seats.slice(1, len - 1)];
  }
  if (legs === 2)
    rounds.push(...rounds.map((x) => ({ sits: x.sits, games: x.games.map(([a, b]) => [b, a]) })));
  return rounds;
}

const gameKey = (r, g) => `${String(r)}-${String(g[0])}-${String(g[1])}`;
const without = (obj, keys) =>
  Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.has(k)));

function standings(t, rounds) {
  const win = Number.isFinite(Number(dash.props.winPoints)) ? Number(dash.props.winPoints) : 3;
  const draw = Number.isFinite(Number(dash.props.drawPoints)) ? Number(dash.props.drawPoints) : 1;
  const rows = t.names.map((name, i) => ({ i, name, p: 0, w: 0, d: 0, l: 0, f: 0, a: 0, pts: 0 }));
  rounds.forEach((rd, r) => {
    for (const g of rd.games) {
      const s = t.scores[gameKey(r, g)];
      if (!Array.isArray(s)) continue;
      const [x, y] = s.map(Number);
      const home = rows[g[0]];
      const away = rows[g[1]];
      if (!home || !away || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      home.p++;
      away.p++;
      home.f += x;
      home.a += y;
      away.f += y;
      away.a += x;
      if (x === y) {
        home.d++;
        away.d++;
      } else {
        (x > y ? home : away).w++;
        (x > y ? away : home).l++;
      }
    }
  });
  for (const row of rows) row.pts = row.w * win + row.d * draw;
  return rows.sort(
    (p, q) => q.pts - p.pts || q.f - q.a - (p.f - p.a) || q.f - p.f || p.name.localeCompare(q.name),
  );
}

const nameOf = (t, i) => t.names[i] ?? '';
/** Marks a value as private, for shared pictures (FR-16.3). @type {(node: HTMLElement) => HTMLElement} */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

/** @type {(tag: string, cls?: string, text?: string) => any} */
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function slot(t, mt, side, data) {
  const who = side === 0 ? mt.a : mt.b;
  const button = el('button');
  button.type = 'button';
  const name = el('span');
  const tag = el('small');
  if (who >= 0) {
    name.textContent = nameOf(t, who);
    name.dataset.dashPrivate = '';
    tag.textContent = String(who + 1);
  } else if (who === BYE) name.textContent = 'bye';
  else {
    const src = mt.srcs[side];
    name.className = 'hint';
    name.textContent =
      'seed' in src ? '—' : `${src.w ? 'Winner' : 'Loser'} ${label(src.w ?? src.l)}`;
  }
  button.append(name, tag);
  const playable = mt.a >= 0 && mt.b >= 0;
  button.disabled = !playable;
  if (mt.w >= 0 && who >= 0) button.className = mt.w === who ? 'won' : 'lost';
  if (playable) {
    button.setAttribute('aria-pressed', String(mt.w === who));
    button.setAttribute('aria-label', `${name.textContent} wins ${mt.title}`);
    button.addEventListener('click', () => {
      const was = t.picks[mt.id];
      const drop = new Set([mt.id]);
      const stack = [...(data.deps.get(mt.id) ?? [])];
      while (stack.length > 0) {
        const id = stack.pop();
        drop.add(id);
        stack.push(...(data.deps.get(id) ?? []));
      }
      t.picks = without(t.picks, drop);
      if (was !== side) t.picks[mt.id] = side;
      save(t);
      render();
    });
  }
  return button;
}

function bracket(t, data, matches) {
  const cols = new Map();
  for (const mt of matches) cols.set(mt.col, [...(cols.get(mt.col) ?? []), mt]);
  const grid = el('div', 'bracket');
  for (const col of [...cols.keys()].sort((a, b) => a - b)) {
    const ms = cols.get(col);
    const box = el('div', 'round');
    box.append(el('h3', '', ms[0].title));
    const list = el('div', 'matches');
    for (const mt of ms) {
      const m = el('div', 'match');
      m.setAttribute('role', 'group');
      m.setAttribute('aria-label', `${mt.title}, match ${mt.label}`);
      m.append(slot(t, mt, 0, data), slot(t, mt, 1, data));
      list.append(m);
    }
    box.append(list);
    grid.append(box);
  }
  return grid;
}

function renderElimination(t) {
  const data = elimination(t);
  const shown = data.list.filter((m) => !m.hidden && !(m.a === BYE && m.b === BYE));
  const real = shown.filter((m) => m.a !== BYE && m.b !== BYE);
  const played = real.filter((m) => m.w >= 0).length;
  $('progress').textContent = `${String(played)} of ${String(real.length)} played`;
  const hero = $('hero');
  if (data.champion >= 0) {
    hero.replaceChildren('Champion  ', el('b', '', nameOf(t, data.champion)));
  } else {
    const next = real.find((m) => m.a >= 0 && m.b >= 0 && m.w < 0);
    hero.textContent = next
      ? `Next: ${nameOf(t, next.a)} v ${nameOf(t, next.b)} · ${next.title}`
      : 'Pick the winners';
  }
  const parts = [];
  const sections =
    t.format === 'double'
      ? [
          ['W', 'Winners bracket'],
          ['L', 'Losers bracket'],
          ['F', 'Finals'],
        ]
      : [
          ['W', ''],
          ['T', 'Third place'],
        ];
  for (const [section, title] of sections) {
    const ms = shown.filter((m) => m.section === section);
    if (ms.length === 0) continue;
    if (title) parts.push(el('h2', '', title));
    parts.push(bracket(t, data, ms));
  }
  $('play').replaceChildren(...parts);

  const table = el('table');
  const head = el('tr');
  head.append(el('th', '', '#'), el('th', 'name', 'Entrant'), el('th', '', 'Result'));
  table.append(head);
  const rows = t.names
    .map((name, i) => ({ name, i, place: data.places.get(i) ?? [50, 'Still in'] }))
    .sort((p, q) => p.place[0] - q.place[0] || p.i - q.i);
  rows.forEach((row, n) => {
    const tr = el('tr', row.place[0] === 0 ? 'top' : '');
    tr.append(
      el('td', '', String(n + 1)),
      priv(el('td', 'name', `${row.name} (${String(row.i + 1)})`)),
      el('td', '', row.place[1]),
    );
    table.append(tr);
  });
  $('table').replaceChildren(table);
}

function renderRobin(t) {
  const rounds = schedule(t.names.length, t.legs);
  const total = rounds.reduce((s, r) => s + r.games.length, 0);
  const played = rounds.reduce(
    (s, rd, r) => s + rd.games.filter((g) => Array.isArray(t.scores[gameKey(r, g)])).length,
    0,
  );
  $('progress').textContent = `${String(played)} of ${String(total)} played`;
  if (round < 0 || round >= rounds.length) {
    const open = rounds.findIndex((rd, r) => rd.games.some((g) => !t.scores[gameKey(r, g)]));
    round = open < 0 ? rounds.length - 1 : open;
  }
  const table = standings(t, rounds);
  const lead = table[0];
  const hero = $('hero');
  if (lead && played > 0) {
    hero.replaceChildren(
      played === total ? 'Champion  ' : 'Leader  ',
      el('b', '', lead.name),
      `  ${String(lead.pts)} pts`,
    );
  } else hero.textContent = 'Type the scores of each round';

  const nav = el('div', 'nav');
  const prev = el('button', '', '‹');
  const next = el('button', '', '›');
  prev.type = 'button';
  next.type = 'button';
  prev.setAttribute('aria-label', 'Previous round');
  next.setAttribute('aria-label', 'Next round');
  prev.disabled = round === 0;
  next.disabled = round >= rounds.length - 1;
  prev.addEventListener('click', () => {
    round--;
    render();
  });
  next.addEventListener('click', () => {
    round++;
    render();
  });
  nav.append(prev, el('span', '', `Round ${String(round + 1)} of ${String(rounds.length)}`), next);
  const rd = rounds[round];
  const games = el('div', 'games');
  for (const g of rd?.games ?? []) {
    const key = gameKey(round, g);
    const s = Array.isArray(t.scores[key]) ? t.scores[key] : null;
    const row = el('div', s ? 'game done' : 'game');
    const inputs = [0, 1].map((side) => {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.inputMode = 'numeric';
      input.value = s ? String(s[side]) : '';
      input.setAttribute('aria-label', `${nameOf(t, g[side])} score`);
      return input;
    });
    const update = () => {
      const [x, y] = inputs.map((i) => i.value.trim());
      if (x !== '' && y !== '' && Number(x) >= 0 && Number(y) >= 0)
        t.scores[key] = [Math.floor(Number(x)), Math.floor(Number(y))];
      else t.scores = without(t.scores, new Set([key]));
      save(t);
      render();
    };
    for (const input of inputs) input.addEventListener('change', update);
    row.append(priv(el('span', '', nameOf(t, g[0]))), inputs[0], el('b', '', '–'), inputs[1]);
    row.append(priv(el('span', '', nameOf(t, g[1]))));
    games.append(row);
  }
  const parts = [nav, games];
  if (rd && rd.sits >= 0) parts.push(priv(el('p', 'sits', `Sits out: ${nameOf(t, rd.sits)}`)));
  $('play').replaceChildren(...parts);

  const tbl = el('table');
  const head = el('tr');
  for (const [c, cls] of [
    ['#', ''],
    ['Entrant', 'name'],
    ['P', ''],
    ['W', ''],
    ['D', ''],
    ['L', ''],
    ['+/−', ''],
    ['Pts', ''],
  ])
    head.append(el('th', cls, c));
  tbl.append(head);
  table.forEach((row, n) => {
    const tr = el('tr', n === 0 && played > 0 ? 'top' : '');
    const diff = row.f - row.a;
    for (const [v, cls] of [
      [String(n + 1), ''],
      [row.name, 'name'],
      [String(row.p), ''],
      [String(row.w), ''],
      [String(row.d), ''],
      [String(row.l), ''],
      [diff > 0 ? `+${String(diff)}` : String(diff), ''],
      [String(row.pts), 'pts'],
    ])
      tr.append(cls === 'name' ? priv(el('td', cls, v)) : el('td', cls, v));
    tbl.append(tr);
  });
  $('table').replaceChildren(tbl);
}

function render() {
  const which = $('which');
  which.replaceChildren(
    ...all.map((t) => {
      const o = el('option', '', `${t.name} · ${FORMATS[t.format]}`);
      o.value = t.id;
      return o;
    }),
  );
  which.value = current.id;
  const robin = current.format === 'robin';
  $('tab-play').textContent = robin ? 'Rounds' : 'Bracket';
  $('tab-table').textContent = robin ? 'Standings' : 'Placings';
  for (const name of ['play', 'table', 'setup']) {
    $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
    $(name).hidden = view !== name;
  }
  const min = current.format === 'double' ? 3 : 2;
  if (current.names.length < min) {
    $('progress').textContent = '';
    $('hero').textContent = `Add at least ${String(min)} entrants in Setup`;
    $('play').replaceChildren();
    $('table').replaceChildren();
  } else if (robin) renderRobin(current);
  else renderElimination(current);
  $('hero').hidden = view === 'setup';
}

function fillSetup() {
  $('name').value = current.name;
  $('format').value = current.format;
  $('third').checked = current.third;
  $('legs').value = String(current.legs);
  $('names').value = current.names.join('\n');
  $('error').hidden = true;
  syncSetup();
}

function syncSetup() {
  $('third-wrap').hidden = $('format').value !== 'single';
  $('legs-wrap').hidden = $('format').value !== 'robin';
}

function show(name) {
  view = name;
  if (name === 'setup') fillSetup();
  render();
}

// Two clicks within three seconds instead of confirm(), which the sandbox blocks.
function armed(button, label) {
  if (button.dataset.armed) return true;
  const old = button.textContent;
  button.dataset.armed = '1';
  button.textContent = label;
  setTimeout(() => {
    delete button.dataset.armed;
    button.textContent = old;
  }, 3000);
  return false;
}

for (const name of ['play', 'table', 'setup'])
  $(`tab-${name}`).addEventListener('click', () => show(name));

$('which').addEventListener('change', () => {
  current = all.find((t) => t.id === $('which').value) ?? current;
  round = -1;
  save();
  show(view === 'setup' ? 'setup' : 'play');
});

$('add').addEventListener('click', () => {
  const t = fresh(`Tournament ${String(all.length + 1)}`, dash.props, [...current.names]);
  all.push(t);
  current = t;
  round = -1;
  save(t);
  show('setup');
});

$('format').addEventListener('change', syncSetup);

$('shuffle').addEventListener('click', () => {
  const names = String($('names').value)
    .split('\n')
    .map((n) => n.trim())
    .filter(Boolean);
  for (let i = names.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [names[i], names[j]] = [names[j], names[i]];
  }
  $('names').value = names.join('\n');
});

$('apply').addEventListener('click', () => {
  const names = String($('names').value)
    .split('\n')
    .map((n) => n.trim())
    .filter(Boolean);
  const format = $('format').value;
  const min = format === 'double' ? 3 : 2;
  const bad =
    names.length < min
      ? `Type at least ${String(min)} entrants`
      : names.length > MAX
        ? `At most ${String(MAX)} entrants`
        : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) return;
  const legs = Number($('legs').value) === 2 ? 2 : 1;
  const third = $('third').checked === true;
  // Renames keep results; a different shape of tournament starts fresh.
  if (
    format !== current.format ||
    names.length !== current.names.length ||
    legs !== current.legs ||
    third !== current.third
  ) {
    current.picks = {};
    current.scores = {};
  }
  Object.assign(current, {
    name: String($('name').value).trim().slice(0, 60) || 'Tournament',
    format,
    names,
    legs,
    third,
  });
  round = -1;
  save(current);
  show('play');
});

$('delete').addEventListener('click', (e) => {
  if (!armed(e.currentTarget, 'Click again to delete')) return;
  const gone = current;
  all = all.filter((t) => t !== gone);
  if (all.length === 0) all = [fresh('Office cup', dash.props, propNames(dash.props))];
  current = all[0];
  dirty.add(gone.id);
  save(current);
  show('play');
});

// Until anything is changed here, new entrants or format in the settings reshape the first one.
dash.onProps((props) => {
  if (!touched && all.length === 1) {
    all[0].names = propNames(props);
    all[0].format = FROM_PROP[String(props.format)] ?? all[0].format;
  }
  render();
});

render();
