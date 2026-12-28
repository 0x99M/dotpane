// Reads your Checkly check statuses every 5 minutes (and the check list every 30 minutes), counts
// checks by state and lists the failing and degraded ones first.
const API = 'https://api.checklyhq.com/v1';
/** @type {Record<string, [string, number, string]>} */
const STATES = {
  failing: ['bad', 0, 'Failing'],
  degraded: ['warn', 1, 'Degraded'],
  passing: ['ok', 2, 'Passing'],
  paused: ['off', 3, 'Paused'],
  pending: ['info', 4, 'No runs yet'],
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let statuses = [];
let checks = new Map();
let checksAt = 0;
let account = '';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (['name', 'sub'].includes(className)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function ago(iso) {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function stateOf(row) {
  const c = row.check;
  if (c && c.activated === false) return 'paused';
  const s = row.status;
  if (!s) return 'pending';
  if (s.hasFailures || s.hasErrors) return 'failing';
  if (s.isDegraded) return 'degraded';
  return 'passing';
}

async function call(path, cache) {
  const res = await dash.fetch(`${API}${path}`, {
    headers: {
      authorization: 'Bearer {{secrets.CHECKLY_API_KEY}}',
      'x-checkly-account': account,
      accept: 'application/json',
    },
    ...(cache ? { cache } : {}),
  });
  if (res.status === 401) throw new Error('Checkly answered 401. Check the API key.');
  if (res.status === 403)
    throw new Error('Checkly answered 403. Check the account ID and that the key belongs to it.');
  if (res.status === 429) throw new Error('Checkly is rate limiting this key. It will retry.');
  if (!res.ok) throw new Error(`Checkly answered ${res.status}.`);
  return /** @type {any} */ (await res.json());
}

function rows() {
  const tag = String(dash.props.tag ?? '').trim();
  const out = statuses
    .filter((s) => s && s.checkId)
    .map((s) => ({ status: s, check: checks.get(s.checkId) }));
  const seen = new Set(out.map((r) => r.status.checkId));
  for (const c of checks.values()) if (!seen.has(c.id)) out.push({ status: null, check: c });
  return out.filter(
    (r) => !tag || (Array.isArray(r.check?.tags) && r.check.tags.map(String).includes(tag)),
  );
}

function render() {
  const all = rows();
  const tag = String(dash.props.tag ?? '').trim();
  /** @type {Record<string, number>} */
  const count = {};
  for (const r of all) count[stateOf(r)] = (count[stateOf(r)] ?? 0) + 1;
  document.getElementById('summary').textContent = [
    `${all.length} check${all.length === 1 ? '' : 's'}${tag ? ` tagged ${tag}` : ''}`,
    count.failing ? `${count.failing} failing` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  document.getElementById('counts').replaceChildren(
    ...Object.keys(STATES)
      .filter((k) => count[k])
      .map((k) => {
        const chip = el('span', 'chip', `${STATES[k][2]} ${count[k]}`);
        chip.dataset.tone = STATES[k][0];
        return chip;
      }),
  );
  if (all.length === 0)
    return list.replaceChildren(
      el('li', 'msg', tag ? `No checks tagged ${tag}.` : 'No checks in this account yet.'),
    );
  all.sort(
    (a, b) =>
      STATES[stateOf(a)][1] - STATES[stateOf(b)][1] ||
      String(a.check?.name ?? a.status?.name).localeCompare(
        String(b.check?.name ?? b.status?.name),
      ),
  );
  list.replaceChildren(
    ...all.slice(0, 100).map((r) => {
      const s = r.status ?? {};
      const c = r.check ?? {};
      const state = stateOf(r);
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = STATES[state][0];
      const type = String(c.checkType ?? '').toLowerCase();
      li.append(
        dot,
        el('span', 'name', String(c.name ?? s.name ?? 'Check')),
        el('span', 'side', state === 'passing' ? type : STATES[state][2].toLowerCase()),
      );
      const short = Number(s.shortestRun);
      const long = Number(s.longestRun);
      const ssl = Number(s.sslDaysRemaining);
      const parts = [
        s.updated_at ? `ran ${ago(s.updated_at)}` : '',
        s.lastRunLocation ? `in ${String(s.lastRunLocation)}` : '',
        Number.isFinite(short) && Number.isFinite(long) && long > 0
          ? `${Math.round(short)}–${Math.round(long)} ms`
          : '',
        Number.isFinite(ssl) && s.sslDaysRemaining !== null && ssl < 30 ? `SSL ${ssl} d left` : '',
        c.muted ? 'alerts muted' : '',
        (Array.isArray(c.tags) ? c.tags : []).slice(0, 3).map(String).join(' '),
      ];
      li.append(el('span', 'sub', parts.filter(Boolean).join(' · ') || 'No runs yet'));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  account = String(dash.props.account_id ?? '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(account)) {
    list.replaceChildren();
    return show('Add your Checkly account ID in settings. It is under Account settings, General.');
  }
  try {
    const jobs = [call('/check-statuses')];
    const fresh = Date.now() - checksAt >= 1795000;
    if (fresh) jobs.push(call('/checks?limit=100', 300));
    const [st, ch] = await Promise.all(jobs);
    statuses = Array.isArray(st) ? st : [];
    if (fresh) {
      checks = new Map(
        (Array.isArray(ch) ? ch : []).filter((c) => c && c.id).map((c) => [c.id, c]),
      );
      checksAt = Date.now();
    }
    render();
  } catch (err) {
    dash.log('Checkly call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND') return show('Add your Checkly API key in settings.');
    show(err.code ? `Could not reach Checkly (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(300, load);
dash.onProps(() => {
  checksAt = 0;
  load();
});
