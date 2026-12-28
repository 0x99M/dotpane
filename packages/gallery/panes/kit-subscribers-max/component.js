// Kit (ConvertKit) in depth every 30 minutes: subscriber count and 30-day growth, sign-ups per
// day, recent broadcasts with open and click rates, and subscribers per tag.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.kit.com/v4/';
const HEADERS = { 'x-kit-api-key': '{{secrets.KIT_KEY}}', accept: 'application/json' };
const DAYS = 30;
const DAY = 86_400_000;
const TABS = ['growth', 'broadcasts', 'tags'];
const number = (n) => new Intl.NumberFormat().format(n);
const isoDay = (d) =>
  `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

class Answer extends Error {}

async function get(path, optional = false) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (optional && (res.status === 403 || res.status === 404)) return null;
  if (!res.ok)
    throw new Answer(
      `Kit answered ${String(res.status)}${res.status === 401 ? ' — check the V4 API key' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function load() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (DAYS - 1));
  try {
    const count = await get('subscribers?per_page=1&include_total_count=true&slim=true');
    const growth = await get(
      `account/growth_stats?starting=${isoDay(start)}&ending=${isoDay(new Date())}`,
    );
    const perDay = new Array(DAYS).fill(0);
    let after = '';
    let partial = false;
    for (let page = 0; page < 5; page += 1) {
      const query = new URLSearchParams({
        status: 'all',
        created_after: isoDay(start),
        per_page: '1000',
        slim: 'true',
      });
      if (after) query.set('after', after);
      const body = await get(`subscribers?${query}`);
      for (const s of body?.subscribers ?? []) {
        const d = new Date(Date.parse(s.created_at));
        d.setHours(0, 0, 0, 0);
        const i = Math.round((d.getTime() - start.getTime()) / DAY);
        if (i >= 0 && i < DAYS) perDay[i] += 1;
      }
      after = body?.pagination?.has_next_page ? String(body.pagination.end_cursor ?? '') : '';
      if (!after) break;
      if (page === 4) partial = true;
    }
    const since = new Date(Date.now() - 180 * DAY).toISOString();
    const broadcasts = await get(
      `broadcasts/stats?status=completed&per_page=100&sent_after=${encodeURIComponent(since)}`,
      true,
    );
    const tags = await get('tags?include=subscriber_count&per_page=1000', true);
    renderTiles(count, growth);
    renderChart(perDay, start, partial);
    renderBroadcasts(broadcasts);
    renderTags(tags);
    $('updated').textContent =
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    note.textContent = partial
      ? 'Busy month: the chart shows the first 5,000 sign-ups.'
      : 'Sign-ups per day include people who later left.';
  } catch (err) {
    note.textContent =
      err instanceof Answer ? err.message : `Couldn't reach Kit (${String(err?.code ?? 'error')}).`;
  }
}

function renderTiles(count, growth) {
  const s = growth?.stats ?? {};
  const total = Number(count?.pagination?.total_count);
  const shown = Number.isFinite(total) ? total : Number(s.subscribers) || 0;
  const fresh = Number(s.new_subscribers) || 0;
  const left = Number(s.cancellations) || 0;
  const net = Number.isFinite(Number(s.net_new_subscribers))
    ? Number(s.net_new_subscribers)
    : fresh - left;
  $('total').textContent = number(shown);
  $('new').textContent = `+${number(fresh)}`;
  $('left').textContent = left ? `−${number(left)}` : '0';
  const before = shown - net;
  $('rate').textContent =
    before > 0
      ? `${net >= 0 ? '+' : '−'}${Math.abs((net / before) * 100).toFixed(1)}%`
      : `${net >= 0 ? '+' : '−'}${number(Math.abs(net))}`;
}

function renderChart(perDay, start, partial) {
  const NS = 'http://www.w3.org/2000/svg';
  const top = Math.max(...perDay, 1);
  const width = 300 / DAYS;
  $('chart').replaceChildren(
    ...perDay.map((v, i) => {
      const rect = document.createElementNS(NS, 'rect');
      const h = Math.max((v / top) * 98, v > 0 ? 2 : 1);
      rect.setAttribute('x', String(i * width + width * 0.15));
      rect.setAttribute('y', String(100 - h));
      rect.setAttribute('width', String(width * 0.7));
      rect.setAttribute('height', String(h));
      if (i === DAYS - 1) rect.setAttribute('class', 'hi');
      return rect;
    }),
  );
  const from = start.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  $('chart').setAttribute(
    'aria-label',
    `New subscribers per day from ${from}${partial ? ' (first 5,000)' : ''}: ${perDay.join(', ')}`,
  );
}

/** Kit's rate fields are documented only as numbers; the opens/recipients ratio tells the scale. */
function rates(stats) {
  const recipients = Number(stats.recipients) || 0;
  const opened = Number(stats.emails_opened) || 0;
  const open = Number(stats.open_rate) || 0;
  const scale =
    recipients > 0 && opened > 0 && open > 0 && open <= (opened / recipients) * 2 ? 100 : 1;
  return { open: open * scale, click: (Number(stats.click_rate) || 0) * scale, recipients };
}

function renderBroadcasts(body) {
  const list = Array.isArray(body?.broadcasts) ? body.broadcasts : [];
  const sorted = list
    .filter((b) => b && b.stats)
    .sort((a, b) => (Date.parse(b.send_at) || b.id) - (Date.parse(a.send_at) || a.id))
    .slice(0, 12);
  if (sorted.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = body
      ? 'No broadcasts sent in the last 6 months.'
      : 'Broadcast stats need a Kit plan that includes them.';
    $('broadcasts').replaceChildren(li);
    return;
  }
  $('broadcasts').replaceChildren(
    ...sorted.map((b) => {
      const r = rates(b.stats);
      const li = document.createElement('li');
      const subject = document.createElement('span');
      subject.className = 'main';
      subject.textContent = String(b.subject || 'Untitled broadcast');
      subject.dataset.dashPrivate = '';
      const value = document.createElement('span');
      value.className = 'amount';
      value.textContent = `${r.open.toFixed(1)}% · ${r.click.toFixed(1)}%`;
      value.title = 'Open rate · click rate';
      const meta = document.createElement('span');
      meta.className = 'meta rates';
      const open = document.createElement('span');
      open.className = 'rate';
      open.style.width = `${String(Math.min(r.open, 100) * 0.6)}%`;
      const click = document.createElement('span');
      click.className = 'rate click';
      click.style.width = `${String(Math.min(r.click, 100) * 0.6)}%`;
      const when = Date.parse(b.send_at);
      const text = document.createElement('span');
      text.textContent = `${number(r.recipients)} sent${Number.isFinite(when) ? ` · ${new Date(when).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}`;
      meta.append(open, click, text);
      li.append(subject, value, meta);
      return li;
    }),
  );
}

function renderTags(body) {
  const tags = (Array.isArray(body?.tags) ? body.tags : [])
    .map((t) => ({ name: String(t.name ?? ''), n: Number(t.subscriber_count) || 0 }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 15);
  if (tags.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No tags yet.';
    $('tags').replaceChildren(li);
    return;
  }
  const top = Math.max(tags[0].n, 1);
  $('tags').replaceChildren(
    ...tags.map((t) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'main';
      name.textContent = t.name;
      name.dataset.dashPrivate = '';
      const value = document.createElement('span');
      value.className = 'amount';
      value.textContent = number(t.n);
      const fill = document.createElement('span');
      fill.className = 'fill';
      fill.style.width = `${String(Math.max((t.n / top) * 100, 2))}%`;
      li.append(name, value, fill);
      return li;
    }),
  );
}

let tab = 'growth';
for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    for (const other of TABS) {
      $(`tab-${other}`).setAttribute('aria-selected', String(other === tab));
      $(`view-${other}`).hidden = other !== tab;
    }
  });

dash.refresh(1800, load);
