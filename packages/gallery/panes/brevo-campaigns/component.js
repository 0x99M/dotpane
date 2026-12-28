// Asks Brevo every 30 minutes for the 5 latest sent email campaigns with their global stats and
// shows the newest in full, the other four as rows. Rates are unique opens or clicks / delivered.
const $ = (id) => document.getElementById(id);
const note = $('note');
const number = (n) => new Intl.NumberFormat().format(n);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const pct = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : '–');

class Answer extends Error {}

function when(text) {
  const t = Date.parse(String(text ?? ''));
  return Number.isFinite(t)
    ? new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    : '';
}

const statsOf = (c) => c?.statistics?.globalStats ?? {};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function load() {
  try {
    const res = await dash.fetch(
      'https://api.brevo.com/v3/emailCampaigns?status=sent&statistics=globalStats&limit=5&offset=0&sort=desc&excludeHtmlContent=true',
      { headers: { 'api-key': '{{secrets.BREVO_KEY}}', accept: 'application/json' }, cache: 300 },
    );
    if (!res.ok)
      throw new Answer(
        `Brevo answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : ''}.`,
      );
    /** @type {any} */
    const body = await res.json();
    const campaigns = Array.isArray(body?.campaigns) ? body.campaigns : [];
    if (campaigns.length === 0) {
      $('name').textContent = 'No sent campaigns yet';
      $('list').replaceChildren();
    } else {
      const [first, ...rest] = campaigns;
      const s = statsOf(first);
      const delivered = num(s.delivered);
      $('name').textContent = String(first.name || first.subject || 'Campaign');
      $('date').textContent = when(first.sentDate ?? first.scheduledAt);
      $('open').textContent = pct(num(s.uniqueViews), delivered);
      $('click').textContent = pct(num(s.uniqueClicks), delivered);
      $('delivered').textContent = number(delivered);
      $('list').replaceChildren(
        ...rest.map((c) => {
          const cs = statsOf(c);
          const d = num(cs.delivered);
          const li = el('li');
          li.append(
            el('span', 'main', String(c.name || c.subject || 'Campaign')),
            el('span', 'amount', `${pct(num(cs.uniqueViews), d)} open`),
            el(
              'span',
              'meta',
              [
                when(c.sentDate ?? c.scheduledAt),
                `${number(d)} delivered`,
                `${pct(num(cs.uniqueClicks), d)} click`,
                `${number(num(cs.unsubscriptions))} unsubscribed`,
              ]
                .filter(Boolean)
                .join(' · '),
            ),
          );
          return li;
        }),
      );
    }
    note.textContent = `${number(num(statsOf(campaigns[0]).unsubscriptions))} unsubscribed · updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Brevo (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(1800, load);
