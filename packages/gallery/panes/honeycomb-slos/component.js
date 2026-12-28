// Every 10 minutes lists your Honeycomb SLOs, then reads their latest reported compliance and
// error budget in one reporting call, and shows the SLOs nearest to running out first.
const HOSTS = { US: 'api.honeycomb.io', EU: 'api.eu1.honeycomb.io' };
const HEADERS = { 'X-Honeycomb-Team': '{{secrets.HONEYCOMB_API_KEY}}', accept: 'application/json' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

const host = () => HOSTS[String(dash.props.region)] ?? HOSTS.US;
const dataset = () => encodeURIComponent(String(dash.props.dataset ?? '').trim() || '__all__');
const pct = (v, digits = 1) => (Number.isFinite(v) ? `${v.toFixed(digits)}%` : '–');
const tone = (budget) =>
  !Number.isFinite(budget) ? 'off' : budget <= 0 ? 'bad' : budget < 25 ? 'warn' : 'ok';

async function history(ids) {
  if (ids.length === 0) return {};
  const end = Math.floor(Date.now() / 1000);
  try {
    const res = await dash.fetch(`https://${host()}/1/reporting/slos/historical`, {
      method: 'POST',
      headers: { ...HEADERS, 'content-type': 'application/json' },
      body: JSON.stringify({ ids: ids.slice(0, 24), start_time: end - 7 * 86400, end_time: end }),
    });
    if (!res.ok) {
      dash.log(`Honeycomb SLO history answered ${res.status}`);
      return {};
    }
    return /** @type {any} */ (await res.json()) ?? {};
  } catch (err) {
    dash.log('Honeycomb SLO history failed:', err.code ?? err);
    return {};
  }
}

function latest(points) {
  const sorted = (Array.isArray(points) ? points : [])
    .filter((p) => p && Number.isFinite(Number(p.timestamp)))
    .sort((a, b) => Number(a.timestamp) - Number(b.timestamp));
  const last = sorted[sorted.length - 1];
  return {
    compliance: last ? Number(last.compliance) : NaN,
    budget: last ? Number(last.budget_remaining) : NaN,
  };
}

function render(slos, hist) {
  const rows = slos.map((s) => ({ ...s, ...latest(hist[s.id]) }));
  rows.sort(
    (a, b) =>
      (Number.isFinite(a.budget) ? a.budget : 1e9) - (Number.isFinite(b.budget) ? b.budget : 1e9) ||
      String(a.name).localeCompare(String(b.name)),
  );
  const spent = rows.filter((r) => Number.isFinite(r.budget) && r.budget <= 0).length;
  const low = rows.filter((r) => tone(r.budget) === 'warn').length;
  document.getElementById('summary').textContent = [
    `${rows.length} SLOs`,
    spent ? `${spent} out of budget` : '',
    low ? `${low} low` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (rows.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No SLOs here. Check the dataset slug.'));
  list.replaceChildren(
    ...rows.map((s) => {
      const li = el('li');
      const target = Number(s.target_per_million) / 10000;
      const days = Number(s.time_period_days);
      const side = el(
        'span',
        'side',
        Number.isFinite(s.budget) ? `${pct(s.budget, 0)} budget` : 'no data yet',
      );
      side.dataset.tone = tone(s.budget);
      const meter = el('span', 'meter');
      meter.dataset.tone = tone(s.budget);
      const fill = el('span');
      fill.style.width = `${Number.isFinite(s.budget) ? Math.min(100, Math.max(0, s.budget)) : 0}%`;
      meter.append(fill);
      meter.setAttribute('role', 'img');
      meter.setAttribute('aria-label', `Error budget left: ${pct(s.budget, 0)}`);
      li.append(
        priv(el('span', 'name', String(s.name ?? s.id))),
        side,
        meter,
        el(
          'span',
          'sub',
          [
            Number.isFinite(target) ? `target ${pct(target, 2)}` : '',
            Number.isFinite(days) ? `${days} d` : '',
            Number.isFinite(s.compliance) ? `compliance ${pct(s.compliance, 2)}` : '',
            s.sli?.alias ? `SLI ${String(s.sli.alias)}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch(`https://${host()}/1/slos/${dataset()}`, {
      headers: HEADERS,
      cache: 300,
    });
    if (res.status === 401) return show('Honeycomb answered 401. Check the configuration key.');
    if (res.status === 403)
      return show(
        'Honeycomb answered 403. The key needs Manage SLOs, and SLOs need Pro or Enterprise.',
      );
    if (res.status === 404)
      return show('Honeycomb answered 404. Check the dataset slug and region.');
    if (!res.ok) return show(`Honeycomb answered ${res.status}.`);
    const data = /** @type {any} */ (await res.json());
    const slos = (Array.isArray(data) ? data : []).filter((s) => s && s.id);
    render(slos, await history(slos.map((s) => String(s.id))));
  } catch (err) {
    dash.log('Honeycomb call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Honeycomb configuration key in settings.');
    show(`Could not reach Honeycomb (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(600, load);
dash.onProps(load);
