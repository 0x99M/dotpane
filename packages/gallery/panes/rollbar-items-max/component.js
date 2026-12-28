// Every 10 minutes: a Rollbar project's occurrences per hour, its top items of the last 24 hours with
// sparklines, and all active items. Resolve and Mute change an item's status after a second click.
const LEVELS = {
  'All levels': [],
  'Warning and up': ['warning', 'error', 'critical'],
  'Error and up': ['error', 'critical'],
  'Critical only': ['critical'],
};
const MIN_LEVEL = {
  'All levels': 'debug',
  'Warning and up': 'warning',
  'Error and up': 'error',
  'Critical only': 'critical',
};
const TONES = {
  critical: ['bad', 0],
  error: ['bad', 1],
  warning: ['warn', 2],
  info: ['info', 3],
  debug: ['off', 4],
};
const NUMBERED = { 50: 'critical', 40: 'error', 30: 'warning', 20: 'info', 10: 'debug' };
const SVG = 'http://www.w3.org/2000/svg';
const API = 'https://api.rollbar.com/api/1';

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
let active = [];
let activeTotal = NaN;
let top = [];
let hourly = [];
let tab = 'top';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function why(err) {
  dash.log('Rollbar call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND')
    return 'Add your Rollbar project access token in settings.';
  return err.code ? `Could not reach Rollbar (${String(err.code)}).` : String(err.message);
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

const hour = (sec) =>
  new Date(sec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const levels = () => LEVELS[String(dash.props.level)] ?? LEVELS['Warning and up'];
const env = () => String(dash.props.environment ?? '').trim();
const levelOf = (item) => {
  const raw = item?.level;
  const name = typeof raw === 'number' ? NUMBERED[raw] : String(raw ?? '');
  return TONES[name] ? name : 'error';
};

async function call(path, init = {}) {
  const res = await dash.fetch(`${API}${path}`, {
    ...init,
    headers: {
      'x-rollbar-access-token': '{{secrets.ROLLBAR_TOKEN}}',
      accept: 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (res.status === 401 || res.status === 403)
    throw new Error(`Rollbar answered ${res.status}. Check the token and its scopes.`);
  if (res.status === 429)
    throw new Error('Rollbar is rate limiting this token. Trying again soon.');
  if (!res.ok) throw new Error(`Rollbar answered ${res.status}.`);
  const data = /** @type {any} */ (await res.json());
  if (data?.err) throw new Error(`Rollbar said: ${String(data.message ?? 'error').slice(0, 160)}`);
  return data?.result;
}

async function loadActive() {
  const params = new URLSearchParams({ status: 'active' });
  for (const level of levels()) params.append('level', level);
  if (env()) params.append('environment', env());
  const result = await call(`/items/?${params}`);
  active = (Array.isArray(result?.items) ? result.items : []).filter((i) => i && i.id);
  activeTotal = Number(result?.total_count);
}

async function loadTop() {
  try {
    const params = new URLSearchParams({ hours: '24' });
    if (env()) params.append('environments', env());
    const result = await call(`/reports/top_active_items?${params}`);
    const wanted = levels();
    top = (Array.isArray(result) ? result : []).filter(
      (r) => r?.item?.id && (wanted.length === 0 || wanted.includes(levelOf(r.item))),
    );
  } catch (err) {
    top = [];
    dash.log(why(err));
  }
}

async function loadHourly() {
  try {
    const params = new URLSearchParams({
      bucket_size: '3600',
      min_level: MIN_LEVEL[String(dash.props.level)] ?? 'warning',
    });
    if (env()) params.append('environments', env());
    const result = await call(`/reports/occurrence_counts?${params}`);
    hourly = (Array.isArray(result) ? result : [])
      .filter((p) => Array.isArray(p) && Number.isFinite(Number(p[0])))
      .map((p) => [Number(p[0]), Number(p[1]) || 0])
      .sort((a, b) => a[0] - b[0])
      .slice(-24);
  } catch (err) {
    hourly = [];
    dash.log(why(err));
  }
}

function renderHourly() {
  const chart = document.getElementById('chart');
  const total = hourly.reduce((s, p) => s + p[1], 0);
  const peak = hourly.reduce((b, p) => (!b || p[1] > b[1] ? p : b), null);
  document.getElementById('hourly-head').textContent = hourly.length
    ? `${total.toLocaleString()} occurrences in ${hourly.length} h`
    : 'Occurrences per hour';
  document.getElementById('peak').textContent =
    peak && peak[1] > 0 ? `busiest ${hour(peak[0])} · ${peak[1].toLocaleString()}` : '';
  if (hourly.length === 0) return chart.replaceChildren(el('span', 'msg', 'No hourly counts.'));
  const w = 240;
  const h = 54;
  const max = Math.max(1, ...hourly.map((p) => p[1]));
  const step = w / hourly.length;
  const svg = svgEl('svg', {
    viewBox: `0 0 ${w} ${h}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': `Occurrences per hour, ${total} in total`,
  });
  svg.append(svgEl('line', { class: 'base', x1: 0, x2: w, y1: h - 0.5, y2: h - 0.5 }));
  hourly.forEach(([sec, n], i) => {
    const bh = Math.max(n > 0 ? 1.5 : 0, (n / max) * (h - 3));
    const rect = svgEl('rect', {
      class: peak && sec === peak[0] && n > 0 ? 'bar hi' : 'bar',
      x: i * step + step * 0.15,
      width: Math.max(0.6, step * 0.7),
      y: h - bh,
      height: bh,
    });
    const tip = svgEl('title', {});
    tip.textContent = `${hour(sec)}: ${n.toLocaleString()}`;
    rect.append(tip);
    svg.append(rect);
  });
  chart.replaceChildren(svg);
}

function spark(counts) {
  const values = counts.map((n) => Number(n) || 0);
  const max = Math.max(1, ...values);
  const w = 64;
  const h = 18;
  const svg = svgEl('svg', {
    class: 'spark-box',
    viewBox: `0 0 ${w} ${h}`,
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': `Last ${values.length} hours, peak ${max}`,
  });
  const pts = values
    .map((n, i) => {
      const x = values.length > 1 ? (i / (values.length - 1)) * w : w / 2;
      return `${x.toFixed(1)},${(h - 1 - (n / max) * (h - 3)).toFixed(1)}`;
    })
    .join(' ');
  svg.append(svgEl('polyline', { class: 'spark', points: pts }));
  return svg;
}

function forget(id) {
  active = active.filter((i) => Number(i.id) !== id);
  if (Number.isFinite(activeTotal)) activeTotal -= 1;
  top = top.filter((r) => Number(r.item.id) !== id);
}

async function act(item, status, button) {
  if (button.dataset.armed !== 'true') {
    for (const b of list.querySelectorAll('button')) {
      const other = /** @type {HTMLButtonElement} */ (b);
      if (other.dataset.armed === 'true') other.textContent = other.dataset.label ?? '';
      other.dataset.armed = 'false';
    }
    button.dataset.armed = 'true';
    button.textContent = status === 'resolved' ? 'Click again to resolve' : 'Click again to mute';
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    await call(`/item/${encodeURIComponent(String(item.id))}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    forget(Number(item.id));
    note.textContent = `${status === 'resolved' ? 'Resolved' : 'Muted'} #${Number(item.counter) || item.id}: ${String(item.title ?? '')}`;
  } catch (err) {
    note.textContent = err.code ? why(err) : `${String(err.message)} Resolve and Mute need write.`;
  }
  render();
}

function actions(item) {
  const row = el('span', 'sub row');
  for (const [status, label] of [
    ['resolved', 'Resolve'],
    ['muted', 'Mute'],
  ]) {
    const b = el('button', 'act', label);
    b.type = 'button';
    b.dataset.label = label;
    b.addEventListener('click', () => act(item, status, b));
    row.append(b);
  }
  return row;
}

function topRows() {
  if (top.length === 0)
    return [el('li', 'msg', 'No items fired in the last 24 hours at these levels.')];
  return top.slice(0, 40).map((r) => {
    const item = r.item;
    const counts = Array.isArray(r.counts) ? r.counts : [];
    const sum = counts.reduce((s, n) => s + (Number(n) || 0), 0);
    const li = el('li', 'top');
    const dot = el('span', 'dot');
    dot.dataset.tone = TONES[levelOf(item)][0];
    li.append(
      dot,
      el('span', 'name', String(item.title ?? `Item ${item.id}`)),
      spark(counts),
      el('span', 'side', `${sum.toLocaleString()} in 24 h`),
    );
    const total = Number(item.occurrences);
    li.append(
      el(
        'span',
        'sub',
        [
          item.counter ? `#${Number(item.counter)}` : '',
          levelOf(item),
          String(item.environment ?? ''),
          Number.isFinite(total) ? `${total.toLocaleString()} all time` : '',
          item.last_occurrence_timestamp ? `last ${ago(item.last_occurrence_timestamp)}` : '',
        ]
          .filter(Boolean)
          .join(' · '),
      ),
      actions(item),
    );
    return li;
  });
}

function activeRows() {
  if (active.length === 0) return [el('li', 'msg', 'No active items. All quiet.')];
  return [...active]
    .sort(
      (a, b) =>
        (Number(b.last_occurrence_timestamp) || 0) - (Number(a.last_occurrence_timestamp) || 0),
    )
    .slice(0, 80)
    .map((item) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = TONES[levelOf(item)][0];
      const n = Number(item.total_occurrences);
      li.append(
        dot,
        el('span', 'name', String(item.title ?? `Item ${item.id}`)),
        el('span', 'side', item.counter ? `#${Number(item.counter)}` : ''),
        el(
          'span',
          'sub',
          [
            levelOf(item),
            String(item.environment ?? ''),
            Number.isFinite(n)
              ? `${n.toLocaleString()} ${n === 1 ? 'occurrence' : 'occurrences'}`
              : '',
            item.last_occurrence_timestamp ? `last ${ago(item.last_occurrence_timestamp)}` : '',
            item.first_occurrence_timestamp ? `first ${ago(item.first_occurrence_timestamp)}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
        actions(item),
      );
      return li;
    });
}

function render() {
  const total = Number.isFinite(activeTotal) && activeTotal > 0 ? activeTotal : active.length;
  document.getElementById('summary').textContent = `${total} active${env() ? ` in ${env()}` : ''}`;
  const byLevel = new Map();
  for (const item of active) byLevel.set(levelOf(item), (byLevel.get(levelOf(item)) ?? 0) + 1);
  document.getElementById('counts').replaceChildren(
    ...[...byLevel.entries()]
      .sort((a, b) => TONES[a[0]][1] - TONES[b[0]][1])
      .map(([name, n]) => {
        const chip = el('span', 'chip', `${name} ${n}`);
        chip.dataset.tone = TONES[name][0];
        return chip;
      }),
  );
  document.getElementById('top-tab').textContent = top.length
    ? `Top, 24 h · ${top.length}`
    : 'Top, 24 h';
  document.getElementById('active-tab').textContent = `Active · ${total}`;
  renderHourly();
  list.replaceChildren(...(tab === 'top' ? topRows() : activeRows()));
}

for (const button of document.querySelectorAll('[data-tab]'))
  button.addEventListener('click', () => {
    tab = /** @type {HTMLElement} */ (button).dataset.tab ?? 'top';
    for (const b of document.querySelectorAll('[data-tab]'))
      b.setAttribute('aria-selected', String(b === button));
    note.textContent = '';
    render();
  });

async function load() {
  msg.hidden = true;
  try {
    await Promise.all([loadActive(), loadTop(), loadHourly()]);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(load);
