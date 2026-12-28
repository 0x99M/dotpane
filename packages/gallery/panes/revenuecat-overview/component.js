// Asks RevenueCat for a project's overview metrics every 15 minutes and shows MRR big, with
// active subscriptions, trials and the 28-day revenue, new customers and active users below.
const $ = (id) => document.getElementById(id);
const note = $('note');
const ORDER = ['active_subscriptions', 'active_trials', 'revenue', 'new_customers', 'active_users'];

function format(metric, currency) {
  const value = Number(metric.value);
  if (!Number.isFinite(value)) return '–';
  if (metric.unit === '$') {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency,
        maximumFractionDigits: value >= 1000 ? 0 : 2,
      }).format(value);
    } catch {
      return `${value.toFixed(2)} ${currency}`;
    }
  }
  if (metric.unit === '%') return `${value.toFixed(1)}%`;
  return new Intl.NumberFormat().format(value);
}

function label(metric) {
  const name = String(metric.name || String(metric.id).replaceAll('_', ' '));
  return metric.period === 'P28D' ? `${name} · 28 days` : name;
}

async function load() {
  const project = String(dash.props.projectId ?? '').trim();
  const currency = String(dash.props.currency || 'USD');
  $('project').textContent = project;
  if (!/^[A-Za-z0-9_-]{3,64}$/u.test(project)) {
    note.textContent = 'Add your RevenueCat project ID in the settings.';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://api.revenuecat.com/v2/projects/${project}/metrics/overview?currency=${currency}`,
      { headers: { authorization: 'Bearer {{secrets.REVENUECAT_KEY}}' }, cache: 300 },
    );
    if (!res.ok) {
      note.textContent = `RevenueCat answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the v2 secret key and its Charts & Metrics access' : res.status === 404 ? ' — check the project ID' : ''}.`;
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const metrics = (Array.isArray(body?.metrics) ? body.metrics : []).filter(
      (m) => m && typeof m.id === 'string',
    );
    const cur = typeof body?.currency === 'string' ? body.currency : currency;
    const mrr = metrics.find((m) => m.id === 'mrr');
    $('mrr').textContent = mrr ? format(mrr, cur) : '–';
    const rank = (m) => {
      const i = ORDER.indexOf(m.id);
      return i < 0 ? 99 : i;
    };
    const rest = metrics.filter((m) => m.id !== 'mrr').sort((a, b) => rank(a) - rank(b));
    $('metrics').replaceChildren(
      ...rest.map((m) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        const value = document.createElement('span');
        name.textContent = label(m);
        value.textContent = format(m, cur);
        if (m.id === 'active_trials') li.className = 'hi';
        li.append(name, value);
        return li;
      }),
    );
    // last_updated_at is in ms; take seconds too, in case.
    const updated = Math.max(
      0,
      ...metrics.map((m) => {
        const t = Number(m.last_updated_at) || 0;
        return t > 0 && t < 1e12 ? t * 1000 : t;
      }),
    );
    note.textContent =
      updated > 0
        ? `RevenueCat updated ${new Date(updated).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
        : 'Updated just now';
  } catch (err) {
    note.textContent = `Couldn't reach RevenueCat (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(900, load);
dash.onProps(() => void load());
