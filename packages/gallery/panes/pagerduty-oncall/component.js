// Asks PagerDuty who is on call now every 5 minutes, grouped by escalation policy: the first
// level's person, their schedule and shift end, and who is at the next levels.
const msg = document.getElementById('msg');
const list = document.getElementById('list');
const when = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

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

function until(end) {
  const time = Date.parse(end);
  return Number.isFinite(time) ? `until ${when.format(time)}` : 'always on call';
}

function render(oncalls) {
  const policies = new Map();
  for (const o of oncalls) {
    const id = String(o.escalation_policy?.id ?? 'none');
    const group = policies.get(id) ?? {
      name: String(o.escalation_policy?.summary ?? 'Escalation policy'),
      levels: [],
    };
    group.levels.push(o);
    policies.set(id, group);
  }
  const groups = [...policies.values()].sort((a, b) => a.name.localeCompare(b.name));
  document.getElementById('count').textContent =
    `${groups.length} ${groups.length === 1 ? 'policy' : 'policies'}`;
  if (groups.length === 0) return list.replaceChildren(el('li', 'msg', 'Nobody is on call.'));
  list.replaceChildren(
    ...groups.map((g) => {
      g.levels.sort(
        (a, b) => (Number(a.escalation_level) || 99) - (Number(b.escalation_level) || 99),
      );
      const first = g.levels[0];
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = 'ok';
      li.append(el('span', 'policy', g.name), dot);
      li.append(
        el('span', 'name who', String(first.user?.summary ?? 'Nobody')),
        el('span', 'side', until(first.end)),
      );
      const next = g.levels
        .filter((o) => o !== first)
        .map((o) => `L${Number(o.escalation_level) || '?'} ${String(o.user?.summary ?? '')}`);
      const schedule = first.schedule?.summary
        ? String(first.schedule.summary)
        : 'Directly on the policy';
      li.append(
        el(
          'span',
          'sub',
          [schedule, next.length > 0 ? `then ${next.join(', ')}` : ''].filter(Boolean).join(' · '),
        ),
      );
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  try {
    const res = await dash.fetch('https://api.pagerduty.com/oncalls?earliest=true&limit=100', {
      headers: {
        authorization: 'Token token={{secrets.PAGERDUTY_KEY}}',
        accept: 'application/vnd.pagerduty+json;version=2',
      },
    });
    if (res.status === 401 || res.status === 403)
      return show('PagerDuty did not accept the API key. Check it in settings.');
    if (!res.ok) return show(`PagerDuty answered ${res.status}. Trying again later.`);
    const data = /** @type {any} */ (await res.json());
    render((Array.isArray(data.oncalls) ? data.oncalls : []).filter(Boolean));
  } catch (err) {
    dash.log('PagerDuty call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your PagerDuty API key in settings.');
    show(`Could not reach PagerDuty (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
