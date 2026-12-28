// Every 30 minutes, six Brevo calls: the 20 latest sent campaigns with stats, your contact lists,
// the contact total and the contacts created in the last 7, 30 and 90 days (limit=1 makes Brevo
// send the count with a single contact).
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.brevo.com/v3/';
const HEADERS = { 'api-key': '{{secrets.BREVO_KEY}}', accept: 'application/json' };
const SVG = 'http://www.w3.org/2000/svg';
const VIEWS = ['Campaigns', 'Lists', 'Growth'];
const SPANS = [7, 30, 90];
const number = (n) => new Intl.NumberFormat().format(n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const share = (part, whole) => (whole > 0 ? (part / whole) * 100 : NaN);
const pct = (n) => (Number.isFinite(n) ? `${n.toFixed(1)}%` : '–');

class Answer extends Error {}

let view = VIEWS.includes(String(dash.props.view)) ? String(dash.props.view) : 'Campaigns';
let data = null;

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS, cache: 300 });
  if (!res.ok)
    throw new Answer(
      `Brevo answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : res.status === 429 ? ' — too many calls, it will try again' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

/** Midnight UTC `days` ago, so the URL (and its cache) stays the same all day. */
function since(days) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - days);
  return encodeURIComponent(d.toISOString());
}

async function load() {
  try {
    const [campaigns, lists, all, ...gained] = await Promise.all([
      get(
        'emailCampaigns?status=sent&statistics=globalStats&limit=20&offset=0&sort=desc&excludeHtmlContent=true',
      ),
      get('contacts/lists?limit=20&offset=0&sort=desc'),
      get('contacts?limit=1&offset=0'),
      ...SPANS.map((d) => get(`contacts?limit=1&offset=0&createdSince=${since(d)}`)),
    ]);
    data = {
      campaigns: Array.isArray(campaigns?.campaigns) ? campaigns.campaigns : [],
      lists: (Array.isArray(lists?.lists) ? lists.lists : [])
        .slice()
        .sort((a, b) => num(b?.uniqueSubscribers) - num(a?.uniqueSubscribers)),
      total: num(all?.count),
      gained: gained.map((g) => num(g?.count)),
    };
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Brevo (${String(err?.code ?? 'error')}).`;
  }
}

const statsOf = (c) => c?.statistics?.globalStats ?? {};
const openOf = (c) => share(num(statsOf(c).uniqueViews), num(statsOf(c).delivered));
const clickOf = (c) => share(num(statsOf(c).uniqueClicks), num(statsOf(c).delivered));

function average(values) {
  const ok = values.filter(Number.isFinite);
  return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : NaN;
}

function render() {
  for (const name of VIEWS) $(`tab-${name}`).setAttribute('aria-selected', String(view === name));
  if (!data) return;
  $('contacts').textContent = number(data.total);
  $('new30').textContent = number(data.gained[1]);
  $('open').textContent = pct(average(data.campaigns.map(openOf)));
  $('click').textContent = pct(average(data.campaigns.map(clickOf)));
  $('when').textContent = `${String(data.lists.length)} lists`;
  $('growth').hidden = view !== 'Growth';
  $('list').hidden = view === 'Growth';
  if (view === 'Growth') drawGrowth();
  else $('list').replaceChildren(...(view === 'Campaigns' ? campaignRows() : listRows()));
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function row(title, value, meta, fill) {
  const li = el('li');
  li.append(el('span', 'main', title), el('span', 'amount', value), el('span', 'meta', meta));
  if (fill !== null) {
    const bar = el('span', 'fill');
    bar.style.width = `${String(Math.max(0, Math.min(Number.isFinite(fill) ? fill : 0, 100)))}%`;
    li.append(bar);
  }
  return li;
}

function when(text) {
  const t = Date.parse(String(text ?? ''));
  return Number.isFinite(t)
    ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    : '';
}

function campaignRows() {
  if (data.campaigns.length === 0) return [el('li', 'empty', 'No sent campaigns yet.')];
  return data.campaigns.map((c) => {
    const s = statsOf(c);
    return row(
      String(c?.name || c?.subject || 'Campaign'),
      `${pct(openOf(c))} open`,
      [
        when(c?.sentDate ?? c?.scheduledAt),
        `${number(num(s.delivered))} delivered`,
        `${pct(clickOf(c))} click`,
        `${number(num(s.hardBounces) + num(s.softBounces))} bounced`,
        `${number(num(s.unsubscriptions))} unsubscribed`,
      ]
        .filter(Boolean)
        .join(' · '),
      openOf(c),
    );
  });
}

function listRows() {
  if (data.lists.length === 0) return [el('li', 'empty', 'No contact lists yet.')];
  const top = Math.max(...data.lists.map((l) => num(l?.uniqueSubscribers)), 1);
  return data.lists.map((l) =>
    row(
      String(l?.name || 'List'),
      number(num(l?.uniqueSubscribers)),
      `${number(num(l?.totalSubscribers))} subscribed · ${number(num(l?.totalBlacklisted))} blocklisted`,
      (num(l?.uniqueSubscribers) / top) * 100,
    ),
  );
}

function drawGrowth() {
  const top = Math.max(...data.gained, 1);
  const w = 300 / SPANS.length;
  $('bar-g').replaceChildren(
    ...SPANS.map((d, i) => {
      const n = data.gained[i];
      const h = Math.max((n / top) * 92, n > 0 ? 2 : 0.5);
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.2).toFixed(1));
      rect.setAttribute('width', (w * 0.6).toFixed(1));
      rect.setAttribute('y', (100 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      if (i === 0) rect.setAttribute('class', 'hi');
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `${number(n)} new contacts in ${String(d)} days`;
      rect.append(tip);
      return rect;
    }),
  );
  $('glabels').replaceChildren(
    ...SPANS.map((d, i) => {
      const s = el('span');
      s.append(el('b', '', number(data.gained[i])), ` new · ${String(d)} days`);
      return s;
    }),
  );
  $('bars').setAttribute(
    'aria-label',
    `New contacts: ${SPANS.map((d, i) => `${number(data.gained[i])} in ${String(d)} days`).join(', ')}`,
  );
}

for (const name of VIEWS)
  $(`tab-${name}`).addEventListener('click', () => {
    view = name;
    render();
  });

dash.onProps(() => {
  if (VIEWS.includes(String(dash.props.view))) view = String(dash.props.view);
  render();
});
render();
dash.refresh(1800, load);
