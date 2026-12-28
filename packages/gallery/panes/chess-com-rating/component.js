// Shows a Chess.com player's ratings per time control, with the best rating and the record.
// It asks Chess.com's keyless public API every 30 minutes, one call at a time, cached.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MODES = [
  ['chess_rapid', 'Rapid'],
  ['chess_blitz', 'Blitz'],
  ['chess_bullet', 'Bullet'],
  ['chess_daily', 'Daily'],
  ['chess960_daily', 'Daily 960'],
];
const fmt = new Intl.NumberFormat('en');

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('cards').hidden = text !== '';
}

class ChessError extends Error {}

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`https://api.chess.com/pub/player/${path}`, { cache: 1800 });
  if (res.status === 404) throw new ChessError('Chess.com has no player with that username.');
  if (res.status === 429) throw new ChessError('Chess.com is busy. Trying again later.');
  if (!res.ok) throw new ChessError(`Chess.com answered ${res.status} — trying again later.`);
  return res.json();
}

function card(label, rating, best, record) {
  const li = document.createElement('li');
  const l = document.createElement('p');
  l.className = 'label';
  l.textContent = label;
  const r = document.createElement('p');
  r.className = 'rating';
  r.textContent = fmt.format(rating);
  li.append(l, r);
  if (best || record) {
    const rec = document.createElement('p');
    rec.className = 'record';
    rec.textContent = [best ? `best ${fmt.format(best)}` : '', record].filter(Boolean).join(' · ');
    li.append(rec);
  }
  return li;
}

async function load() {
  const user = String(dash.props.username ?? '')
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9_-]{1,40}$/.test(user)) return say('Add a Chess.com username in settings.');
  try {
    const profile = await get(user);
    const stats = await get(`${user}/stats`);
    $('name').textContent =
      `${profile?.title ? `${String(profile.title)} ` : ''}${String(profile?.username ?? user)}`;
    const avatar = String(profile?.avatar ?? '');
    $('avatar').hidden = !avatar.startsWith('https://');
    if (!$('avatar').hidden) $('avatar').src = avatar;

    const cards = [];
    for (const [key, label] of MODES) {
      const mode = stats?.[key];
      const rating = Number(mode?.last?.rating);
      if (!Number.isFinite(rating)) continue;
      const rec = mode.record ?? {};
      const record = ['win', 'loss', 'draw'].every((k) => Number.isFinite(Number(rec[k])))
        ? `${rec.win}W ${rec.loss}L ${rec.draw}D`
        : '';
      cards.push({ label, rating, best: Number(mode.best?.rating) || 0, record });
    }
    const top = Math.max(...cards.map((c) => c.rating));
    const items = cards.map((c) => {
      const li = card(c.label, c.rating, c.best, c.record);
      li.classList.toggle('top', c.rating === top);
      return li;
    });
    const puzzles = Number(stats?.tactics?.highest?.rating);
    if (Number.isFinite(puzzles)) items.push(card('Puzzles (best)', puzzles, 0, ''));
    const fide = Number(stats?.fide);
    $('extra').textContent =
      Number.isFinite(fide) && fide > 0 ? `FIDE ${fmt.format(fide)}` : String(profile?.name ?? '');
    if (items.length === 0) return say('This player has no rated games yet.');
    say('');
    $('cards').replaceChildren(...items);
  } catch (err) {
    if (err instanceof ChessError) return say(err.message);
    say(`Could not reach Chess.com (${err?.code ?? 'error'}).`);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
