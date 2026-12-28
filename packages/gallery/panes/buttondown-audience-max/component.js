// Your Buttondown newsletter in depth every 30 minutes: sign-ups per day for 30 days, and open
// and click rates for your last 12 sent emails, as a chart, a list and two averages.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.buttondown.com/v1/';
const HEADERS = { authorization: 'Token {{secrets.BUTTONDOWN_KEY}}' };
const DAYS = 30;
const DAY = 86_400_000;
const MAX_PAGES = 10;
const NS = 'http://www.w3.org/2000/svg';
const number = (n) => new Intl.NumberFormat().format(n);
const isoDay = (d) =>
  `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pct = (v) => `${v.toFixed(1)}%`;

class Answer extends Error {}

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Buttondown answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function load() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (DAYS - 1));
  try {
    const all = await get(`${API}subscribers?type=regular`);
    const perDay = new Array(DAYS).fill(0);
    let next = `${API}subscribers?type=regular&date__start=${isoDay(start)}`;
    let fresh = 0;
    let pages = 0;
    for (; next && pages < MAX_PAGES; pages += 1) {
      const body = await get(next);
      if (pages === 0) fresh = Number(body?.count) || 0;
      for (const s of Array.isArray(body?.results) ? body.results : []) {
        const d = new Date(Date.parse(s.creation_date));
        d.setHours(0, 0, 0, 0);
        const i = Math.round((d.getTime() - start.getTime()) / DAY);
        if (i >= 0 && i < DAYS) perDay[i] += 1;
      }
      next = typeof body?.next === 'string' && body.next.startsWith(API) ? body.next : '';
    }
    const emails = await get(
      `${API}emails?status=sent&ordering=-publish_date&excluded_fields=body`,
    );
    $('total').textContent = number(Number(all?.count) || 0);
    $('new').textContent = `+${number(fresh)}`;
    drawGrowth(perDay, start);
    renderEmails((Array.isArray(emails?.results) ? emails.results : []).slice(0, 12));
    $('updated').textContent =
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    note.textContent = next
      ? `Busy month: the chart shows the newest ${String(perDay.reduce((a, b) => a + b, 0))} sign-ups.`
      : 'Rates are unique opens and clicks over deliveries.';
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Buttondown (${String(err?.code ?? 'error')}).`;
  }
}

function bar(x, y, w, h, cls) {
  const rect = document.createElementNS(NS, 'rect');
  rect.setAttribute('x', String(x));
  rect.setAttribute('y', String(y));
  rect.setAttribute('width', String(w));
  rect.setAttribute('height', String(h));
  if (cls) rect.setAttribute('class', cls);
  return rect;
}

function drawGrowth(perDay, start) {
  const top = Math.max(...perDay, 1);
  const width = 300 / DAYS;
  $('growth').replaceChildren(
    ...perDay.map((v, i) => {
      const h = Math.max((v / top) * 98, v > 0 ? 2 : 1);
      return bar(i * width + width * 0.15, 100 - h, width * 0.7, h, i === DAYS - 1 ? 'hi' : '');
    }),
  );
  const from = start.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  $('growth').setAttribute(
    'aria-label',
    `New subscribers per day from ${from}: ${perDay.join(', ')}`,
  );
}

function rateOf(e) {
  const a = e.analytics ?? {};
  const delivered = Number(a.deliveries) || Number(a.recipients) || 0;
  return {
    subject: String(e.subject || 'Untitled'),
    when: Date.parse(e.publish_date),
    delivered,
    open: delivered ? ((Number(a.opens) || 0) / delivered) * 100 : 0,
    click: delivered ? ((Number(a.clicks) || 0) / delivered) * 100 : 0,
  };
}

function renderEmails(emails) {
  const rows = emails.map(rateOf);
  const avg = (key) => (rows.length ? rows.reduce((sum, r) => sum + r[key], 0) / rows.length : 0);
  $('open').textContent = rows.length ? pct(avg('open')) : '–';
  $('click').textContent = rows.length ? pct(avg('click')) : '–';

  const oldestFirst = [...rows].reverse();
  const top = Math.max(...oldestFirst.map((r) => r.open), 1);
  const width = 300 / Math.max(oldestFirst.length, 1);
  $('rates').replaceChildren(
    ...oldestFirst.flatMap((r, i) => {
      const ho = Math.max((r.open / top) * 98, 1);
      const hc = Math.max((r.click / top) * 98, 1);
      return [
        bar(i * width + width * 0.12, 100 - ho, width * 0.36, ho, ''),
        bar(i * width + width * 0.52, 100 - hc, width * 0.36, hc, 'hi'),
      ];
    }),
  );
  $('rates').setAttribute(
    'aria-label',
    oldestFirst.length
      ? `Open and click rates, oldest first: ${oldestFirst.map((r) => `${r.subject} ${pct(r.open)} opened, ${pct(r.click)} clicked`).join('; ')}`
      : 'No emails sent yet',
  );

  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No emails sent yet.';
    $('emails').replaceChildren(li);
    return;
  }
  $('emails').replaceChildren(
    ...rows.map((r) => {
      const li = document.createElement('li');
      const subject = document.createElement('span');
      subject.className = 'main';
      subject.dataset.dashPrivate = '';
      subject.textContent = r.subject;
      const value = document.createElement('span');
      value.className = 'amount';
      value.textContent = `${pct(r.open)} · ${pct(r.click)}`;
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = `${Number.isFinite(r.when) ? new Date(r.when).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''} · ${number(r.delivered)} delivered`;
      li.append(subject, value, meta);
      return li;
    }),
  );
}

let tab = 'growth';
for (const name of ['growth', 'emails'])
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    for (const other of ['growth', 'emails']) {
      $(`tab-${other}`).setAttribute('aria-selected', String(other === tab));
      $(`view-${other}`).hidden = other !== tab;
    }
  });

dash.refresh(1800, load);
