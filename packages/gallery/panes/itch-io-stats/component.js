// Adds up views, downloads, purchases and earnings over all your itch.io games, every 30
// minutes, from itch.io's server-side API with your API key as a placeholder.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function money(cents, currency) {
  try {
    const f = new Intl.NumberFormat('en', { style: 'currency', currency });
    const digits = f.resolvedOptions().maximumFractionDigits ?? 2;
    return f.format(cents / 10 ** digits);
  } catch {
    return `${String(cents / 100)} ${currency}`;
  }
}

const big = (n) => (n >= 100000 ? compact.format(n) : fmt.format(n));

async function load() {
  try {
    const res = await dash.fetch('https://api.itch.io/profile/games', {
      headers: { authorization: 'Bearer {{secrets.ITCH_KEY}}' },
    });
    if (res.status === 401 || res.status === 403)
      return say(`itch.io answered ${String(res.status)} — check the API key.`);
    if (!res.ok) return say(`itch.io answered ${String(res.status)} — trying again later.`);
    /** @type {any} */
    const body = await res.json();
    if (Array.isArray(body?.errors)) return say(`itch.io said: ${String(body.errors[0])}`);
    const games = Array.isArray(body?.games) ? body.games : [];
    const sum = (key) => games.reduce((s, g) => s + (Number(g?.[key]) || 0), 0);
    $('views').textContent = big(sum('views_count'));
    $('downloads').textContent = big(sum('downloads_count'));
    $('purchases').textContent = big(sum('purchases_count'));
    const earned = new Map();
    for (const g of games)
      for (const e of Array.isArray(g?.earnings) ? g.earnings : [])
        if (typeof e?.currency === 'string')
          earned.set(e.currency, (earned.get(e.currency) ?? 0) + (Number(e.amount) || 0));
    const sorted = [...earned].sort((a, b) => b[1] - a[1]);
    $('earnings').textContent = sorted.length ? money(sorted[0][1], sorted[0][0]) : money(0, 'USD');
    $('earnings').title = sorted.map(([c, a]) => money(a, c)).join(' + ');
    const published = games.filter((g) => g?.published).length;
    $('games').textContent =
      `${String(games.length)} ${games.length === 1 ? 'project' : 'projects'}${published < games.length ? ` · ${String(published)} live` : ''}`;
    const top = [...games].sort((a, b) => (b?.views_count ?? 0) - (a?.views_count ?? 0))[0];
    $('top').textContent = top
      ? `Most viewed: ${String(top.title ?? 'Untitled')} · ${fmt.format(Number(top.views_count) || 0)} views`
      : '';
    say(games.length === 0 ? 'No projects on itch.io yet.' : '');
  } catch (err) {
    say(`Could not reach itch.io (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(1800, load);
