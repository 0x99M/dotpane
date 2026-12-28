// Every 5 minutes asks New Relic's NerdGraph API for alert issues created or activated in the last
// few days and lists them by priority, newest first, with the entities they touch.
const HOSTS = { US: 'api.newrelic.com', EU: 'api.eu.newrelic.com' };
const PRIORITY = { CRITICAL: ['bad', 0], HIGH: ['bad', 1], MEDIUM: ['warn', 2], LOW: ['info', 3] };
const ISSUES = `query ($id: Int!, $start: EpochMilliseconds!, $end: EpochMilliseconds!) {
  actor {
    account(id: $id) {
      name
      aiIssues {
        issues(filter: { states: [CREATED, ACTIVATED], timeWindow: { startTime: $start, endTime: $end } }) {
          issues { issueId title priority state activatedAt createdAt acknowledgedAt acknowledgedBy entityNames totalIncidents }
        }
      }
    }
  }
}`;

const list = document.getElementById('list');
const msg = document.getElementById('msg');
let firstAccount = null;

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

function ago(ms) {
  const t = Number(ms);
  if (!Number.isFinite(t) || t <= 0) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const host = () => HOSTS[String(dash.props.region)] ?? HOSTS.US;
const rank = (i) => PRIORITY[i?.priority]?.[1] ?? 4;
const title = (i) => (Array.isArray(i.title) ? i.title : [i.title]).filter(Boolean).map(String);

async function graph(query, variables) {
  const res = await dash.fetch(`https://${host()}/graphql`, {
    method: 'POST',
    headers: {
      'API-Key': '{{secrets.NEW_RELIC_API_KEY}}',
      'content-type': 'application/json',
      'nerd-graph-unsafe-experimental-opt-in': 'AiIssues',
    },
    body: JSON.stringify({ query, variables }),
  });
  if (res.status === 401 || res.status === 403)
    throw new Error(`New Relic answered ${res.status}. Check the user key and data center.`);
  if (!res.ok) throw new Error(`New Relic answered ${res.status}.`);
  const body = /** @type {any} */ (await res.json());
  const first = Array.isArray(body?.errors) ? body.errors[0] : null;
  if (first && !body?.data?.actor)
    throw new Error(`New Relic: ${String(first.message ?? 'error')}`);
  return body?.data ?? {};
}

async function accountId() {
  const typed = Number.parseInt(String(dash.props.accountId ?? '').trim(), 10);
  if (Number.isFinite(typed) && typed > 0) return typed;
  if (firstAccount) return firstAccount;
  const data = await graph('{ actor { accounts { id name } } }', {});
  const accounts = Array.isArray(data.actor?.accounts) ? data.actor.accounts : [];
  firstAccount = Number(accounts[0]?.id) || null;
  if (!firstAccount) throw new Error('Your key sees no accounts. Set an account ID in settings.');
  return firstAccount;
}

function render(account) {
  const issues = (account?.aiIssues?.issues?.issues ?? []).filter((i) => i && i.issueId);
  const open = issues.length;
  const acked = issues.filter((i) => i.acknowledgedAt).length;
  document.getElementById('summary').textContent = [
    account?.name ? String(account.name) : '',
    `${open} open`,
    acked ? `${acked} acked` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  document.getElementById('counts').replaceChildren(
    ...Object.keys(PRIORITY)
      .map((p) => [p, issues.filter((i) => i.priority === p).length])
      .filter(([, n]) => n > 0)
      .map(([p, n]) => {
        const chip = el('span', 'chip', `${p[0]}${p.slice(1).toLowerCase()} ${n}`);
        chip.dataset.tone = PRIORITY[p][0];
        return chip;
      }),
  );
  if (open === 0) return list.replaceChildren(el('li', 'msg', 'No open issues. All quiet.'));
  issues.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (Number(b.activatedAt ?? b.createdAt) || 0) - (Number(a.activatedAt ?? a.createdAt) || 0),
  );
  list.replaceChildren(
    ...issues.slice(0, 60).map((i) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = PRIORITY[i.priority]?.[0] ?? 'off';
      const names = title(i);
      const name = el('span', 'name', names[0] ?? 'Untitled issue');
      name.title = names.join('\n');
      li.append(dot, name, el('span', 'side', ago(i.activatedAt ?? i.createdAt)));
      const entities = (Array.isArray(i.entityNames) ? i.entityNames : []).map(String);
      const incidents = Number(i.totalIncidents) || 0;
      li.append(
        el(
          'span',
          'sub',
          [
            String(i.priority ?? '').toLowerCase(),
            i.state === 'CREATED' ? 'pending' : '',
            i.acknowledgedAt ? 'Acked' : '',
            incidents > 1 ? `${incidents} incidents` : '',
            entities.slice(0, 2).join(', ') +
              (entities.length > 2 ? ` +${entities.length - 2}` : ''),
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
    const id = await accountId();
    const days = Math.min(30, Math.max(1, Number(dash.props.days) || 7));
    const end = Date.now();
    const data = await graph(ISSUES, { id, start: end - days * 86400000, end });
    if (!data.actor?.account) throw new Error(`No access to account ${id}. Check the account ID.`);
    render(data.actor.account);
  } catch (err) {
    dash.log('New Relic call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your New Relic user key in settings.');
    show(err.code ? `Could not reach New Relic (${String(err.code)}).` : String(err.message));
  }
}

dash.refresh(300, load);
dash.onProps(() => {
  firstAccount = null;
  load();
});
