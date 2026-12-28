// Whole leagues kept in dash.storage: a round-robin fixture list by matchday (circle method),
// scores typed per match, a table with form and home/away splits, and season stats.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_TEAMS = 20;
const MAX_LEAGUES = 20;
const SVG = 'http://www.w3.org/2000/svg';

const propTeams = (props) =>
  [
    ...new Set(
      (Array.isArray(props.teams) ? props.teams : []).map((t) => String(t).trim()).filter(Boolean),
    ),
  ].slice(0, MAX_TEAMS);
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);

/** Circle method: seat 0 stays, the rest turn one place a round; an odd team out rests. */
function makeFixtures(count, legs) {
  let seats = [...Array(count).keys()];
  for (let i = seats.length - 1; i > 1; i--) {
    const j = 1 + Math.floor(Math.random() * i);
    [seats[i], seats[j]] = [seats[j], seats[i]];
  }
  if (count % 2) seats.push(-1);
  const len = seats.length;
  const out = [];
  for (let r = 0; r < len - 1; r++) {
    for (let i = 0; i < len / 2; i++) {
      const a = seats[i];
      const b = seats[len - 1 - i];
      if (a < 0 || b < 0) continue;
      const [h, w] = (i === 0 ? r % 2 === 1 : i % 2 === 1) ? [b, a] : [a, b];
      out.push({ md: r + 1, h, a: w, hs: null, as: null });
    }
    seats = [seats[0], seats[len - 1], ...seats.slice(1, len - 1)];
  }
  if (legs === 2)
    for (const f of [...out]) out.push({ md: f.md + len - 1, h: f.a, a: f.h, hs: null, as: null });
  return out;
}

function fresh(name, props) {
  const teams = propTeams(props);
  const legs = String(props.legs) === 'Once' ? 1 : 2;
  return {
    id: `l${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    name,
    teams,
    legs,
    win: num(props.winPoints, 3),
    draw: num(props.drawPoints, 1),
    fixtures: makeFixtures(teams.length, legs),
  };
}

function clean(l) {
  if (!l || typeof l !== 'object' || typeof l.id !== 'string' || !Array.isArray(l.teams))
    return null;
  const teams = l.teams.map(String).slice(0, MAX_TEAMS);
  const score = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  return {
    id: l.id,
    name: String(l.name ?? 'League').slice(0, 60),
    teams,
    legs: l.legs === 1 ? 1 : 2,
    win: num(l.win, 3),
    draw: num(l.draw, 1),
    fixtures: (Array.isArray(l.fixtures) ? l.fixtures : [])
      .filter((f) => f && teams[f.h] !== undefined && teams[f.a] !== undefined)
      .map((f) => ({ md: Number(f.md) || 1, h: f.h, a: f.a, hs: score(f.hs), as: score(f.as) })),
  };
}

/** @type {any} */
const index = (await dash.storage.get('index').catch(() => undefined)) ?? {};
/** @type {any[]} */
let all = [];
for (const id of Array.isArray(index.ids) ? index.ids.slice(0, MAX_LEAGUES) : []) {
  const l = clean(await dash.storage.get(`l-${String(id)}`).catch(() => undefined));
  if (l) all.push(l);
}
if (all.length === 0) all = [fresh('Sunday league', dash.props)];
let current = all.find((l) => l.id === index.current) ?? all[0];
let touched = Array.isArray(index.ids);
let view = 'table';
let split = 'all';
let md = 0;
const dirty = new Set();
let timer;

// Save a second after the last change, one key per league, well under 60 writes a minute.
function save(l) {
  touched = true;
  if (l) dirty.add(l.id);
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const ids = [...dirty];
    dirty.clear();
    try {
      await dash.storage.set('index', { ids: all.map((x) => x.id), current: current.id });
      for (const id of ids) {
        const l = all.find((x) => x.id === id);
        if (l) await dash.storage.set(`l-${id}`, l);
        else await dash.storage.remove(`l-${id}`);
      }
    } catch (err) {
      dash.log('not saved:', err.code ?? err);
    }
  }, 1000);
}

/** @type {(tag: string, cls?: string, text?: string) => any} */
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const played = (l) => l.fixtures.filter((f) => f.hs !== null && f.as !== null);
const signed = (n) => (n > 0 ? `+${String(n)}` : String(n));

function table(l, which) {
  const rows = l.teams.map((name, i) => ({ i, name, p: 0, w: 0, d: 0, l: 0, f: 0, a: 0, pts: 0 }));
  /** @type {string[][]} */
  const form = l.teams.map(() => []);
  const games = played(l).sort((p, q) => p.md - q.md);
  for (const g of games) {
    for (const [side, me, mine, theirs] of [
      ['home', g.h, g.hs, g.as],
      ['away', g.a, g.as, g.hs],
    ]) {
      const result = mine > theirs ? 'W' : mine < theirs ? 'L' : 'D';
      form[me].push(result);
      if (which !== 'all' && which !== side) continue;
      const row = rows[me];
      row.p++;
      row.f += mine;
      row.a += theirs;
      if (result === 'W') row.w++;
      else if (result === 'D') row.d++;
      else row.l++;
    }
  }
  for (const row of rows) row.pts = row.w * l.win + row.d * l.draw;
  rows.sort(
    (p, q) => q.pts - p.pts || q.f - q.a - (p.f - p.a) || q.f - p.f || p.name.localeCompare(q.name),
  );
  return { rows, form };
}

function renderTable(l) {
  for (const s of ['all', 'home', 'away'])
    $(`split-${s}`).setAttribute('aria-pressed', String(split === s));
  const { rows, form } = table(l, split);
  const any = played(l).length > 0;
  $('rows').replaceChildren(
    ...rows.map((row, n) => {
      const tr = el('tr', n === 0 && any ? 'top' : '');
      for (const [v, cls] of [
        [String(n + 1), ''],
        [row.name, 'name'],
        [String(row.p), ''],
        [String(row.w), ''],
        [String(row.d), ''],
        [String(row.l), ''],
        [String(row.f), 'wide'],
        [String(row.a), 'wide'],
        [signed(row.f - row.a), ''],
        [String(row.pts), 'pts'],
      ])
        tr.append(cls === 'name' ? priv(el('td', cls, v)) : el('td', cls, v));
      const td = el('td', 'form-col');
      const chips = el('span', 'form');
      const last = form[row.i].slice(-5);
      chips.setAttribute('aria-label', last.length ? `Last results ${last.join(' ')}` : 'No games');
      for (const r of last) chips.append(el('i', r, r));
      td.append(chips);
      tr.append(td);
      return tr;
    }),
  );
}

function renderFixtures(l) {
  const days = Math.max(0, ...l.fixtures.map((f) => f.md));
  if (md < 1 || md > days) {
    const open = l.fixtures.filter((f) => f.hs === null).sort((p, q) => p.md - q.md)[0];
    md = open ? open.md : Math.max(days, 1);
  }
  $('md').textContent = days ? `Matchday ${String(md)} of ${String(days)}` : 'No fixtures';
  $('prev').disabled = md <= 1;
  $('next').disabled = md >= days;
  const games = l.fixtures.filter((f) => f.md === md);
  $('games').replaceChildren(
    ...games.map((g) => {
      const done = g.hs !== null && g.as !== null;
      const row = el(
        'div',
        `game${done && g.hs > g.as ? ' won-h' : ''}${done && g.as > g.hs ? ' won-a' : ''}`,
      );
      const inputs = ['hs', 'as'].map((side) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '0';
        input.inputMode = 'numeric';
        input.value = g[side] === null ? '' : String(g[side]);
        input.setAttribute('aria-label', `${l.teams[side === 'hs' ? g.h : g.a] ?? ''} goals`);
        input.addEventListener('change', () => {
          const [x, y] = inputs.map((i) => i.value.trim());
          const ok = x !== '' && y !== '' && Number(x) >= 0 && Number(y) >= 0;
          g.hs = ok ? Math.floor(Number(x)) : null;
          g.as = ok ? Math.floor(Number(y)) : null;
          save(l);
          render();
        });
        return input;
      });
      row.append(priv(el('span', '', l.teams[g.h] ?? '')), inputs[0], el('b', '', '–'), inputs[1]);
      row.append(priv(el('span', '', l.teams[g.a] ?? '')));
      return row;
    }),
  );
  const busy = new Set(games.flatMap((g) => [g.h, g.a]));
  const resting = l.teams.filter((_, i) => !busy.has(i));
  $('rests').textContent = resting.length && games.length ? `Rests: ${resting.join(', ')}` : '';
}

function card(label, value, note) {
  const div = el('div');
  div.append(el('span', '', label), el('b', '', value));
  if (note) div.append(el('small', '', note));
  return div;
}

function renderStats(l) {
  const games = played(l);
  const goals = games.reduce((s, g) => s + g.hs + g.as, 0);
  const pct = (n) => (games.length ? `${String(Math.round((n / games.length) * 100))}%` : '–');
  const { rows } = table(l, 'all');
  const by = (key, low) =>
    [...rows].filter((r) => r.p > 0).sort((p, q) => (low ? p[key] - q[key] : q[key] - p[key]))[0];
  const attack = by('f', false);
  const defence = [...rows]
    .filter((r) => r.p > 0)
    .sort((p, q) => p.a / p.p - q.a / q.p || q.p - p.p)[0];
  const wins = by('w', false);
  const big = [...games].sort(
    (p, q) => Math.abs(q.hs - q.as) - Math.abs(p.hs - p.as) || q.hs + q.as - (p.hs + p.as),
  )[0];
  // Longest run of wins in a row, in matchday order.
  let run = { team: '', n: 0 };
  l.teams.forEach((name, i) => {
    let n = 0;
    for (const g of [...games].sort((p, q) => p.md - q.md)) {
      if (g.h !== i && g.a !== i) continue;
      const won = g.h === i ? g.hs > g.as : g.as > g.hs;
      n = won ? n + 1 : 0;
      if (n > run.n) run = { team: name, n };
    }
  });
  const name = (r) => (r ? r.name : '–');
  $('cards').replaceChildren(
    card('Played', `${String(games.length)} of ${String(l.fixtures.length)}`),
    card(
      'Goals',
      String(goals),
      games.length ? `${(goals / games.length).toFixed(2)} a game` : 'No games yet',
    ),
    card(
      'Home · draw · away',
      `${pct(games.filter((g) => g.hs > g.as).length)} · ${pct(games.filter((g) => g.hs === g.as).length)} · ${pct(games.filter((g) => g.hs < g.as).length)}`,
    ),
    card('Best attack', name(attack), attack ? `${String(attack.f)} scored` : ''),
    card(
      'Best defence',
      name(defence),
      defence ? `${String(defence.a)} conceded in ${String(defence.p)}` : '',
    ),
    card(
      'Most wins',
      wins && wins.w > 0 ? wins.name : '–',
      wins && wins.w > 0 ? `${String(wins.w)} ${wins.w === 1 ? 'win' : 'wins'}` : '',
    ),
    card(
      'Biggest win',
      big
        ? `${l.teams[big.h] ?? ''} ${String(big.hs)}–${String(big.as)} ${l.teams[big.a] ?? ''}`
        : '–',
      big ? `Matchday ${String(big.md)}` : '',
    ),
    card('Longest winning run', run.n ? run.team : '–', run.n ? `${String(run.n)} in a row` : ''),
  );

  // Goals by matchday, the highest one in lime.
  const days = Math.max(0, ...l.fixtures.map((f) => f.md));
  const per = Array.from({ length: days }, (_, i) =>
    games.filter((g) => g.md === i + 1).reduce((s, g) => s + g.hs + g.as, 0),
  );
  const top = Math.max(1, ...per);
  const chart = $('chart');
  const w = 300 / Math.max(days, 1);
  chart.replaceChildren(
    ...per.map((v, i) => {
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      const h = Math.max((v / top) * 72, v > 0 ? 2 : 0.5);
      rect.setAttribute('x', String(i * w + w * 0.15));
      rect.setAttribute('width', String(w * 0.7));
      rect.setAttribute('y', String(78 - h));
      rect.setAttribute('height', String(h));
      if (v === top && v > 0) rect.setAttribute('class', 'hi');
      const title = document.createElementNS(SVG, 'title');
      title.textContent = `Matchday ${String(i + 1)}: ${String(v)} goals`;
      rect.append(title);
      return rect;
    }),
  );
  chart.setAttribute('aria-label', `Goals by matchday, most ${String(Math.max(0, ...per))}`);
}

function render() {
  $('which').replaceChildren(
    ...all.map((l) => {
      const o = el('option', '', l.name);
      o.value = l.id;
      return o;
    }),
  );
  $('which').value = current.id;
  const n = played(current).length;
  $('count').textContent = `${String(n)} of ${String(current.fixtures.length)} played`;
  for (const name of ['table', 'fixtures', 'stats', 'setup']) {
    $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
    $(name).hidden = view !== name;
  }
  renderTable(current);
  renderFixtures(current);
  renderStats(current);
}

function fillSetup() {
  $('name').value = current.name;
  $('legs').value = String(current.legs);
  $('win').value = String(current.win);
  $('draw').value = String(current.draw);
  $('teams').value = current.teams.join('\n');
  $('error').hidden = true;
}

function show(name) {
  view = name;
  if (name === 'setup') fillSetup();
  render();
}

// Two clicks within three seconds instead of confirm(), which the sandbox blocks.
/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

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

for (const name of ['table', 'fixtures', 'stats', 'setup'])
  $(`tab-${name}`).addEventListener('click', () => show(name));
for (const s of ['all', 'home', 'away'])
  $(`split-${s}`).addEventListener('click', () => {
    split = s;
    render();
  });
$('prev').addEventListener('click', () => {
  md--;
  render();
});
$('next').addEventListener('click', () => {
  md++;
  render();
});

$('which').addEventListener('change', () => {
  current = all.find((l) => l.id === $('which').value) ?? current;
  md = 0;
  save();
  show(view);
});

$('add').addEventListener('click', () => {
  if (all.length >= MAX_LEAGUES) return;
  const l = fresh(`League ${String(all.length + 1)}`, dash.props);
  l.teams = [...current.teams];
  l.fixtures = makeFixtures(l.teams.length, l.legs);
  all.push(l);
  current = l;
  md = 0;
  save(l);
  show('setup');
});

$('save').addEventListener('click', (e) => {
  const teams = String($('teams').value)
    .split('\n')
    .map((t) => t.trim().slice(0, 40))
    .filter(Boolean);
  const unique = new Set(teams).size === teams.length;
  const bad =
    teams.length < 2
      ? 'Type at least 2 teams'
      : teams.length > MAX_TEAMS
        ? `At most ${String(MAX_TEAMS)} teams`
        : !unique
          ? 'Each team needs its own name'
          : '';
  $('error').textContent = bad;
  $('error').hidden = bad === '';
  if (bad) return;
  const legs = Number($('legs').value) === 2 ? 2 : 1;
  const reshape = teams.length !== current.teams.length || legs !== current.legs;
  if (reshape && played(current).length > 0 && !armed(e.currentTarget, 'Click again: scores go'))
    return;
  current.name = String($('name').value).trim().slice(0, 60) || 'League';
  current.teams = teams;
  current.legs = legs;
  current.win = num($('win').value, 3);
  current.draw = num($('draw').value, 1);
  if (reshape) current.fixtures = makeFixtures(teams.length, legs);
  md = 0;
  save(current);
  show('table');
});

$('reshuffle').addEventListener('click', (e) => {
  if (played(current).length > 0 && !armed(e.currentTarget, 'Click again: scores go')) return;
  current.fixtures = makeFixtures(current.teams.length, current.legs);
  md = 0;
  save(current);
  show('fixtures');
});

$('delete').addEventListener('click', (e) => {
  if (!armed(e.currentTarget, 'Click again to delete')) return;
  const gone = current;
  all = all.filter((l) => l !== gone);
  if (all.length === 0) all = [fresh('Sunday league', dash.props)];
  current = all[0];
  dirty.add(gone.id);
  md = 0;
  save(current);
  show('table');
});

// Until anything is changed here, the settings reshape the first league.
dash.onProps((props) => {
  if (!touched && all.length === 1) all[0] = { ...fresh(all[0].name, props), id: all[0].id };
  current = all.find((l) => l.id === current.id) ?? all[0];
  render();
});

render();
