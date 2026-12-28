// Asks Datadog's monitor search every 5 minutes on your site's fixed API host, counts monitors by
// state and lists the ones in Alert, Warn or No Data first.
const HOSTS = {
  'US1 (datadoghq.com)': 'api.datadoghq.com',
  'US3 (us3.datadoghq.com)': 'api.us3.datadoghq.com',
  'US5 (us5.datadoghq.com)': 'api.us5.datadoghq.com',
  'EU1 (datadoghq.eu)': 'api.datadoghq.eu',
  'AP1 (ap1.datadoghq.com)': 'api.ap1.datadoghq.com',
  'AP2 (ap2.datadoghq.com)': 'api.ap2.datadoghq.com',
  'UK1 (uk1.datadoghq.com)': 'api.uk1.datadoghq.com',
  'US1-FED (ddog-gov.com)': 'api.ddog-gov.com',
  'US2-FED (us2.ddog-gov.com)': 'api.us2.ddog-gov.com',
};
const STATES = {
  Alert: ['bad', 0],
  Warn: ['warn', 1],
  'No Data': ['info', 2],
  Unknown: ['off', 3],
  Skipped: ['off', 4],
  Ignored: ['off', 5],
  OK: ['ok', 6],
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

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

function ago(seconds) {
  const t = Number(seconds) * 1000;
  if (!Number.isFinite(t) || t <= 0) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const stateOf = (m) => STATES[m?.status] ?? ['off', 3];

function render(data) {
  const monitors = (Array.isArray(data.monitors) ? data.monitors : []).filter((m) => m && m.id);
  const total = Number(data.metadata?.total_count) || monitors.length;
  const counts = Array.isArray(data.counts?.status) ? data.counts.status : [];
  const bad = counts
    .filter((c) => c?.name === 'Alert' || c?.name === 'Warn')
    .reduce((s, c) => s + (Number(c.count) || 0), 0);
  document.getElementById('summary').textContent =
    `${total} monitors${bad ? ` · ${bad} need attention` : ''}`;
  document.getElementById('counts').replaceChildren(
    ...counts
      .filter((c) => c && Number(c.count) > 0)
      .sort((a, b) => (STATES[a.name]?.[1] ?? 9) - (STATES[b.name]?.[1] ?? 9))
      .map((c) => {
        const chip = el('span', 'chip', `${String(c.name)} ${Number(c.count)}`);
        chip.dataset.tone = STATES[c.name]?.[0] ?? 'off';
        return chip;
      }),
  );
  if (monitors.length === 0) return list.replaceChildren(el('li', 'msg', 'No monitors found.'));
  monitors.sort(
    (a, b) =>
      stateOf(a)[1] - stateOf(b)[1] ||
      (Number(b.last_triggered_ts) || 0) - (Number(a.last_triggered_ts) || 0),
  );
  list.replaceChildren(
    ...monitors.slice(0, 60).map((m) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = stateOf(m)[0];
      li.append(
        dot,
        priv(el('span', 'name', String(m.name ?? `Monitor ${m.id}`))),
        el('span', 'side', String(m.status ?? '')),
      );
      const tags = (Array.isArray(m.tags) ? m.tags : []).slice(0, 3).map(String);
      const parts = [
        String(m.type ?? ''),
        m.last_triggered_ts ? `triggered ${ago(m.last_triggered_ts)}` : '',
        tags.join(' '),
      ];
      li.append(priv(el('span', 'sub', parts.filter(Boolean).join(' · '))));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  const host = HOSTS[String(dash.props.site)] ?? 'api.datadoghq.com';
  try {
    const res = await dash.fetch(
      `https://${host}/api/v1/monitor/search?per_page=100&sort=status,asc`,
      {
        headers: {
          'dd-api-key': '{{secrets.DD_API_KEY}}',
          'dd-application-key': '{{secrets.DD_APP_KEY}}',
          accept: 'application/json',
        },
      },
    );
    if (res.status === 403)
      return show('Datadog answered 403. Check both keys and the site in settings.');
    if (!res.ok) return show(`Datadog answered ${res.status}. Check the keys and site.`);
    render(/** @type {any} */ (await res.json()));
  } catch (err) {
    dash.log('Datadog call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Datadog API and application keys in settings.');
    show(`Could not reach Datadog (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
