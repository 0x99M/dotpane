// Shows a Lichess player's ratings per time control and for puzzles, with the recent change.
// It asks Lichess's keyless public API every 15 minutes, cached, one request at a time.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const PERFS = [
  ['bullet', 'Bullet'],
  ['blitz', 'Blitz'],
  ['rapid', 'Rapid'],
  ['classical', 'Classical'],
  ['correspondence', 'Correspondence'],
  ['chess960', 'Chess960'],
  ['puzzle', 'Puzzles'],
];
const fmt = new Intl.NumberFormat('en');

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('cards').hidden = text !== '';
}

function card(label, perf) {
  const li = document.createElement('li');
  const l = document.createElement('p');
  l.className = 'label';
  l.textContent = label;
  const r = document.createElement('p');
  r.className = 'rating';
  r.textContent = `${fmt.format(perf.rating)}${perf.prov ? '?' : ''}`;
  const meta = document.createElement('p');
  meta.className = 'meta';
  meta.textContent = `${fmt.format(Number(perf.games) || 0)} games`;
  const prog = Number(perf.prog);
  if (Number.isFinite(prog) && prog !== 0) {
    const p = document.createElement('span');
    p.className = prog > 0 ? 'up' : '';
    p.textContent = ` · ${prog > 0 ? '▲' : '▼'} ${Math.abs(prog)}`;
    p.title = 'Change over the last 12 games';
    meta.append(p);
  }
  li.append(l, r, meta);
  return li;
}

async function load() {
  const user = String(dash.props.username ?? '').trim();
  if (!/^[\w-]{2,30}$/.test(user)) return say('Add a Lichess username in settings.');
  try {
    const res = await dash.fetch(`https://lichess.org/api/user/${encodeURIComponent(user)}`, {
      headers: { accept: 'application/json' },
      cache: 900,
    });
    if (res.status === 404) return say(`Lichess has no player called "${user}".`);
    if (res.status === 429) return say('Lichess asked us to slow down. Trying again later.');
    if (!res.ok) return say(`Lichess answered ${res.status} — trying again later.`);
    const data = /** @type {any} */ (await res.json());
    if (data?.disabled) return say('This Lichess account is closed.');
    $('name').textContent =
      `${data?.title ? `${String(data.title)} ` : ''}${String(data?.username ?? user)}`;
    const all = Number(data?.count?.all);
    $('games').textContent = Number.isFinite(all) ? `${fmt.format(all)} games` : '';
    const perfs = PERFS.map(([key, label]) => [label, data?.perfs?.[key]]).filter(
      ([, p]) => Number.isFinite(Number(p?.rating)) && Number(p.games) > 0,
    );
    if (perfs.length === 0) return say('This player has no rated games yet.');
    const top = Math.max(...perfs.filter(([, p]) => !p.prov).map(([, p]) => Number(p.rating)), 0);
    say('');
    $('cards').replaceChildren(
      ...perfs.map(([label, p]) => {
        const li = card(label, p);
        li.classList.toggle('top', !p.prov && Number(p.rating) === top);
        return li;
      }),
    );
  } catch (err) {
    say(`Could not reach Lichess (${err?.code ?? 'error'}).`);
  }
}

dash.refresh(900, load);
dash.onProps(load);
