// Visitors on your site right now (unique visitors in the last 5 minutes, as Plausible counts
// them) every 3 minutes, and today's visitors and pageviews every 15 minutes, from Stats API v2.
const $ = (id) => document.getElementById(id);
const note = $('note');
const number = (n) => new Intl.NumberFormat().format(n);
let runs = 0;

class Answer extends Error {}

async function query(body) {
  const res = await dash.fetch('https://plausible.io/api/v2/query', {
    method: 'POST',
    headers: {
      authorization: 'Bearer {{secrets.PLAUSIBLE_KEY}}',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ site_id: String(dash.props.site), ...body }),
  });
  if (!res.ok) {
    let detail;
    try {
      detail = String(/** @type {any} */ (await res.json())?.error ?? '').slice(0, 120);
    } catch {
      detail = '';
    }
    throw new Answer(
      `Plausible answered ${String(res.status)}${res.status === 401 ? ' — check the API key' : detail ? `: ${detail}` : ''}.`,
    );
  }
  const data = /** @type {any} */ (await res.json());
  return Array.isArray(data?.results) ? data.results : [];
}

const stamp = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;

async function load() {
  $('site').textContent = String(dash.props.site || 'Plausible');
  try {
    const now = Date.now();
    const [live] = await query({
      metrics: ['visitors'],
      date_range: [stamp(now - 5 * 60_000), stamp(now)],
    });
    const current = Number(live?.metrics?.[0]) || 0;
    $('current').textContent = number(current);
    $('label').textContent = current === 1 ? 'current visitor' : 'current visitors';
    if (runs % 5 === 0) {
      const [today] = await query({ metrics: ['visitors', 'pageviews'], date_range: 'day' });
      $('visitors').textContent = number(Number(today?.metrics?.[0]) || 0);
      $('pageviews').textContent = number(Number(today?.metrics?.[1]) || 0);
    }
    runs += 1;
    note.textContent = `Last 5 minutes · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Plausible (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(180, load);
dash.onProps(() => {
  runs = 0;
  void load();
});
