// Every 5 minutes lists the active items of your Rollbar project at the chosen levels, newest
// occurrence first, with counts by level.
const LEVELS = {
  'All levels': [],
  'Warning and up': ['warning', 'error', 'critical'],
  'Error and up': ['error', 'critical'],
  'Critical only': ['critical'],
};
const TONES = {
  critical: ['bad', 0],
  error: ['bad', 1],
  warning: ['warn', 2],
  info: ['info', 3],
  debug: ['off', 4],
};
const NUMBERED = { 50: 'critical', 40: 'error', 30: 'warning', 20: 'info', 10: 'debug' };

const list = document.getElementById('list');
const msg = document.getElementById('msg');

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

const levelOf = (item) => {
  const raw = item?.level;
  const name = typeof raw === 'number' ? NUMBERED[raw] : String(raw ?? '');
  return TONES[name] ? name : 'error';
};

function render(result) {
  const items = (Array.isArray(result?.items) ? result.items : []).filter((i) => i && i.id);
  const total = Number(result?.total_count);
  const env = String(dash.props.environment ?? '').trim();
  document.getElementById('summary').textContent =
    `${Number.isFinite(total) && total > 0 ? total : items.length} active${env ? ` in ${env}` : ''}`;
  const byLevel = new Map();
  for (const item of items) byLevel.set(levelOf(item), (byLevel.get(levelOf(item)) ?? 0) + 1);
  document.getElementById('counts').replaceChildren(
    ...[...byLevel.entries()]
      .sort((a, b) => TONES[a[0]][1] - TONES[b[0]][1])
      .map(([name, n]) => {
        const chip = el('span', 'chip', `${name} ${n}`);
        chip.dataset.tone = TONES[name][0];
        return chip;
      }),
  );
  if (items.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No active items. All quiet.'));
  items.sort(
    (a, b) =>
      (Number(b.last_occurrence_timestamp) || 0) - (Number(a.last_occurrence_timestamp) || 0),
  );
  list.replaceChildren(
    ...items.slice(0, 60).map((item) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = TONES[levelOf(item)][0];
      li.append(
        dot,
        el('span', 'name', String(item.title ?? `Item ${item.id}`)),
        el('span', 'side', item.counter ? `#${Number(item.counter)}` : ''),
      );
      const n = Number(item.total_occurrences);
      const parts = [
        levelOf(item),
        String(item.environment ?? ''),
        Number.isFinite(n) ? `${n.toLocaleString()} ${n === 1 ? 'occurrence' : 'occurrences'}` : '',
        item.last_occurrence_timestamp ? `last ${ago(item.last_occurrence_timestamp)}` : '',
        item.first_occurrence_timestamp ? `first ${ago(item.first_occurrence_timestamp)}` : '',
      ];
      li.append(el('span', 'sub', parts.filter(Boolean).join(' · ')));
      return li;
    }),
  );
}

async function load() {
  msg.hidden = true;
  const params = new URLSearchParams({ status: 'active' });
  for (const level of LEVELS[String(dash.props.level)] ?? LEVELS['Warning and up'])
    params.append('level', level);
  const env = String(dash.props.environment ?? '').trim();
  if (env) params.append('environment', env);
  try {
    const res = await dash.fetch(`https://api.rollbar.com/api/1/items/?${params}`, {
      headers: {
        'x-rollbar-access-token': '{{secrets.ROLLBAR_TOKEN}}',
        accept: 'application/json',
      },
    });
    if (res.status === 401 || res.status === 403)
      return show(`Rollbar answered ${res.status}. Check the project token and its read scope.`);
    if (res.status === 429) return show('Rollbar is rate limiting this token. Trying again soon.');
    if (!res.ok) return show(`Rollbar answered ${res.status}.`);
    const data = /** @type {any} */ (await res.json());
    if (data?.err) return show(`Rollbar said: ${String(data.message ?? 'error').slice(0, 160)}`);
    render(data?.result);
  } catch (err) {
    dash.log('Rollbar call failed:', err.code ?? err);
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your Rollbar project access token in settings.');
    show(`Could not reach Rollbar (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(300, load);
dash.onProps(load);
