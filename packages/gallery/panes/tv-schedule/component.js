// Tonight's TV schedule for a country from TVmaze's keyless API, every 30 minutes (cached for
// 30 minutes): time, show, channel and episode, with what is on right now highlighted.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const FROM = { 'Whole day': 0, 'From 6 pm': 18 * 60, 'From 8 pm': 20 * 60 };

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  $('list').hidden = text !== '';
}

function today() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Minutes after midnight of "HH:MM"; times after midnight count as the end of the evening. */
function minutes(time) {
  const m = /^(\d{1,2}):(\d{2})$/u.exec(String(time ?? ''));
  if (!m) return -1;
  const t = Number(m[1]) * 60 + Number(m[2]);
  return t < 5 * 60 ? t + 24 * 60 : t;
}

function code(ep) {
  const s = Number(ep.season);
  const n = Number(ep.number);
  if (!Number.isFinite(s) || !Number.isFinite(n) || n <= 0) return '';
  return `S${String(s)}E${String(n)}`;
}

function row(ep) {
  const show = ep.show ?? {};
  const li = document.createElement('li');
  const start = Date.parse(String(ep.airstamp ?? ''));
  const length = (Number(ep.runtime) || 30) * 60000;
  if (Number.isFinite(start) && Date.now() >= start && Date.now() < start + length)
    li.className = 'now';
  const time = document.createElement('span');
  time.className = 'time';
  time.textContent = String(ep.airtime || '–');
  const name = document.createElement('span');
  name.className = 'show';
  name.textContent = String(show.name ?? 'Untitled');
  name.title = name.textContent;
  const sub = document.createElement('span');
  sub.className = 'sub';
  const channel = show.network?.name ?? show.webChannel?.name ?? '';
  const plain = /^(episode\s*)?\d+$/iu.test(String(ep.name ?? '').trim());
  const title = ep.name && ep.name !== show.name && !plain ? `“${String(ep.name)}”` : '';
  sub.textContent = [channel, code(ep), title].filter(Boolean).join(' · ');
  li.append(time, name, sub);
  return li;
}

async function load() {
  const country = String(dash.props.country ?? 'US')
    .trim()
    .toUpperCase()
    .slice(0, 2);
  const from = FROM[String(dash.props.from)] ?? 0;
  $('head').textContent = `TV tonight · ${country || 'US'}`;
  try {
    const res = await dash.fetch(
      `https://api.tvmaze.com/schedule?country=${encodeURIComponent(country || 'US')}&date=${today()}`,
      { cache: 1800 },
    );
    if (!res.ok)
      return say(
        res.status === 404
          ? `TVmaze has no schedule for “${country}”. Use a code such as US or GB.`
          : `TVmaze answered ${String(res.status)} — trying again later.`,
      );
    /** @type {any} */
    const data = await res.json();
    const all = Array.isArray(data) ? data : [];
    const shown = all
      .filter((ep) => minutes(ep.airtime) >= from)
      .sort((a, b) => minutes(a.airtime) - minutes(b.airtime));
    $('count').textContent = `${String(shown.length)} airings`;
    if (shown.length === 0)
      return say(all.length ? 'Nothing more on tonight.' : 'No schedule for today yet.');
    $('list').replaceChildren(...shown.map(row));
    say('');
    const live = $('list').querySelector('.now');
    if (live) live.scrollIntoView?.({ block: 'nearest' });
  } catch (err) {
    say(`Could not reach TVmaze (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
