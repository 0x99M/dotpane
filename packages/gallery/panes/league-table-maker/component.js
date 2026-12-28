// Your own league table, kept in dash.storage: add teams and results, and the table counts
// played, won, drawn, lost, goals and points, sorted by points, goal difference, then goals.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX_TEAMS = 40;
const MAX_RESULTS = 600;

const propTeams = (props) =>
  [
    ...new Set(
      (Array.isArray(props.teams) ? props.teams : []).map((t) => String(t).trim()).filter(Boolean),
    ),
  ].slice(0, MAX_TEAMS);

/** @type {{ teams: string[], results: { h: string, a: string, hs: number, as: number }[] }} */
let league = { teams: propTeams(dash.props), results: [] };
/** @type {any} */
const saved = await dash.storage.get('league').catch(() => undefined);
if (saved && Array.isArray(saved.teams)) {
  league = {
    teams: saved.teams.map(String).slice(0, MAX_TEAMS),
    results: (Array.isArray(saved.results) ? saved.results : [])
      .filter((r) => r && Number.isFinite(r.hs) && Number.isFinite(r.as))
      .map((r) => ({ h: String(r.h), a: String(r.a), hs: r.hs, as: r.as }))
      .slice(-MAX_RESULTS),
  };
}
let touched = Boolean(saved);
let view = 'table';
let timer;

// Save a second after the last change, which keeps well under 60 writes a minute.
function save() {
  touched = true;
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('league', league).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

const points = (name, fallback) =>
  Number.isFinite(Number(dash.props[name])) ? Number(dash.props[name]) : fallback;

function table() {
  const win = points('winPoints', 3);
  const draw = points('drawPoints', 1);
  const rows = new Map(
    league.teams.map((name) => [name, { name, p: 0, w: 0, d: 0, l: 0, f: 0, a: 0, pts: 0 }]),
  );
  for (const r of league.results) {
    const home = rows.get(r.h);
    const away = rows.get(r.a);
    if (!home || !away) continue;
    home.p++;
    away.p++;
    home.f += r.hs;
    home.a += r.as;
    away.f += r.as;
    away.a += r.hs;
    if (r.hs === r.as) {
      home.d++;
      away.d++;
    } else if (r.hs > r.as) {
      home.w++;
      away.l++;
    } else {
      away.w++;
      home.l++;
    }
  }
  const list = [...rows.values()];
  for (const row of list) row.pts = row.w * win + row.d * draw;
  return list.sort(
    (p, q) => q.pts - p.pts || q.f - q.a - (p.f - p.a) || q.f - p.f || p.name.localeCompare(q.name),
  );
}

/** @type {(tag: string, cls?: string, text?: string) => any} */
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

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

function render() {
  $('title').textContent = String(dash.props.title ?? '').trim() || 'League';
  const n = league.results.length;
  $('count').textContent = `${String(n)} ${n === 1 ? 'result' : 'results'}`;
  for (const name of ['table', 'results', 'teams']) {
    $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
    $(name).hidden = view !== name;
  }

  const rows = table();
  $('rows').replaceChildren(
    ...rows.map((row, i) => {
      const tr = el('tr', i === 0 && n > 0 ? 'top' : '');
      const gd = row.f - row.a;
      for (const [v, cls] of [
        [String(i + 1), ''],
        [row.name, 'name'],
        [String(row.p), ''],
        [String(row.w), ''],
        [String(row.d), ''],
        [String(row.l), ''],
        [String(row.f), 'wide'],
        [String(row.a), 'wide'],
        [gd > 0 ? `+${String(gd)}` : String(gd), ''],
        [String(row.pts), 'pts'],
      ])
        tr.append(cls === 'name' ? priv(el('td', cls, v)) : el('td', cls, v));
      return tr;
    }),
  );
  if (rows.length === 0) {
    const tr = el('tr');
    const td = el('td', 'name', 'Add teams in the Teams tab.');
    td.colSpan = 10;
    tr.append(td);
    $('rows').replaceChildren(tr);
  }

  for (const id of ['home', 'away']) {
    const select = $(id);
    const keep = select.value;
    select.replaceChildren(
      ...league.teams.map((t) => {
        const o = el('option', '', t);
        o.value = t;
        return o;
      }),
    );
    if (league.teams.includes(keep)) select.value = keep;
    else if (id === 'away' && league.teams.length > 1) select.selectedIndex = 1;
  }
  $('no-results').hidden = n > 0;
  $('list').replaceChildren(
    ...league.results
      .map((r, i) => ({ r, i }))
      .reverse()
      .map(({ r, i }) => {
        const li = el('li');
        const text = priv(el('span'));
        text.append(`${r.h} `, el('b', '', `${String(r.hs)}–${String(r.as)}`), ` ${r.a}`);
        const x = el('button', 'x', '×');
        x.type = 'button';
        x.setAttribute('aria-label', `Remove ${r.h} ${String(r.hs)}–${String(r.as)} ${r.a}`);
        x.addEventListener('click', () => {
          league.results.splice(i, 1);
          save();
          render();
        });
        li.append(text, x);
        return li;
      }),
  );

  $('team-list').replaceChildren(
    ...league.teams.map((t) => {
      const li = el('li');
      const games = league.results.filter((r) => r.h === t || r.a === t).length;
      li.append(
        priv(el('span', '', t)),
        el('span', 'muted', games ? `${String(games)} played` : ''),
      );
      const x = el('button', 'x', 'Remove');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${t}`);
      x.addEventListener('click', () => {
        if (games > 0 && !armed(x, `Also removes ${String(games)} results`)) return;
        league.teams = league.teams.filter((name) => name !== t);
        league.results = league.results.filter((r) => r.h !== t && r.a !== t);
        save();
        render();
      });
      li.append(x);
      return li;
    }),
  );
}

$('add-result').addEventListener('submit', (e) => {
  e.preventDefault();
  const h = $('home').value;
  const a = $('away').value;
  const hs = $('hs').value.trim();
  const as = $('as').value.trim();
  const bad =
    league.teams.length < 2
      ? 'Add at least two teams first'
      : h === a
        ? 'Pick two different teams'
        : hs === '' || as === '' || !(Number(hs) >= 0) || !(Number(as) >= 0)
          ? 'Type both scores'
          : league.results.length >= MAX_RESULTS
            ? `At most ${String(MAX_RESULTS)} results`
            : '';
  $('result-error').textContent = bad;
  $('result-error').hidden = bad === '';
  if (bad) return;
  league.results.push({ h, a, hs: Math.floor(Number(hs)), as: Math.floor(Number(as)) });
  $('hs').value = '';
  $('as').value = '';
  save();
  render();
  $('home').focus();
});

$('add-team').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $('team').value.trim().slice(0, 40);
  if (name === '' || league.teams.includes(name) || league.teams.length >= MAX_TEAMS) return;
  league.teams.push(name);
  $('team').value = '';
  save();
  render();
});

for (const name of ['table', 'results', 'teams'])
  $(`tab-${name}`).addEventListener('click', () => {
    view = name;
    render();
  });

// Until anything is changed here, new teams in the settings replace the starting list.
dash.onProps((props) => {
  if (!touched) league.teams = propTeams(props);
  render();
});
render();
