// Every 10 minutes: Datadog monitors (optionally filtered by a tag) and active downtimes; every 20
// minutes the last day's monitor events. Mute 1 h schedules a downtime, Unmute cancels it, after a second click.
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
const AUTH = {
  'dd-api-key': '{{secrets.DD_API_KEY}}',
  'dd-application-key': '{{secrets.DD_APP_KEY}}',
  accept: 'application/json',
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
const EVENT_TONE = {
  error: 'bad',
  failure: 'bad',
  warning: 'warn',
  warn: 'warn',
  success: 'ok',
  ok: 'ok',
};

const list = document.getElementById('list');
const msg = document.getElementById('msg');
const note = document.getElementById('note');
let search = { monitors: [], counts: {} };
let downtimes = new Map();
let events = [];
let eventsAt = 0;
let eventsKey = '';
let chosenTag = null;
let tab = 'monitors';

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

function why(err) {
  dash.log('Datadog call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND')
    return 'Add your Datadog API and application keys in settings.';
  return err.code ? `Could not reach Datadog (${String(err.code)}).` : String(err.message);
}

function ago(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

const host = () => HOSTS[String(dash.props.site)] ?? 'api.datadoghq.com';
const tag = () => (chosenTag ?? String(dash.props.tag ?? '').trim()).replace(/["\\]/gu, '');
const stateOf = (m) => STATES[m?.status] ?? ['off', 3];
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

async function call(path, init = {}) {
  const res = await dash.fetch(`https://${host()}${path}`, {
    ...init,
    headers: { ...AUTH, ...(init.headers ?? {}) },
  });
  if (res.status === 403)
    throw new Error('Datadog answered 403. Check both keys, their scopes and the site.');
  if (!res.ok) throw new Error(`Datadog answered ${res.status}.`);
  return res;
}

async function loadMonitors() {
  const q = tag() ? `&query=${encodeURIComponent(`tag:"${tag()}"`)}` : '';
  const res = await call(`/api/v1/monitor/search?per_page=100&sort=status,asc${q}`);
  search = /** @type {any} */ (await res.json()) ?? {};
}

async function loadDowntimes() {
  try {
    const res = await call('/api/v2/downtime?current_only=true&page%5Blimit%5D=100');
    const data = /** @type {any} */ (await res.json());
    downtimes = new Map();
    for (const d of Array.isArray(data?.data) ? data.data : []) {
      const a = d?.attributes ?? {};
      const id = Number(a.monitor_identifier?.monitor_id);
      if (!Number.isFinite(id) || (a.status !== 'active' && a.status !== 'scheduled')) continue;
      const end = Date.parse(String(a.schedule?.current_downtime?.end ?? a.schedule?.end ?? ''));
      downtimes.set(id, { id: String(d.id), end, scope: String(a.scope ?? '*') });
    }
  } catch (err) {
    dash.log(why(err));
  }
}

async function loadEvents(force) {
  const key = `${host()}|${tag()}`;
  if (!force && key === eventsKey && Date.now() - eventsAt < 1200000) return;
  eventsKey = key;
  eventsAt = Date.now();
  const query = `source:alert${tag() ? ` ${tag()}` : ''}`;
  try {
    const res = await call(
      `/api/v2/events?filter%5Bquery%5D=${encodeURIComponent(query)}&filter%5Bfrom%5D=now-1d&sort=-timestamp&page%5Blimit%5D=50`,
    );
    const data = /** @type {any} */ (await res.json());
    events = (Array.isArray(data?.data) ? data.data : []).filter(Boolean);
  } catch (err) {
    events = [];
    dash.log(why(err));
  }
}

async function act(m, button) {
  const muted = downtimes.get(Number(m.id));
  if (button.dataset.armed !== 'true') {
    for (const b of list.querySelectorAll('button'))
      /** @type {HTMLButtonElement} */ (b).dataset.armed = 'false';
    button.dataset.armed = 'true';
    button.textContent = muted ? 'Click again to unmute' : 'Click again to mute for 1 h';
    return;
  }
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    if (muted) {
      await call(`/api/v2/downtime/${encodeURIComponent(muted.id)}`, { method: 'DELETE' });
      downtimes.delete(Number(m.id));
      note.textContent = `Unmuted ${String(m.name)}.`;
    } else {
      const end = new Date(Date.now() + 3600000);
      const res = await call('/api/v2/downtime', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          data: {
            type: 'downtime',
            attributes: {
              monitor_identifier: { monitor_id: Number(m.id) },
              scope: '*',
              message: 'Muted for an hour from Dotpane',
              schedule: { end: end.toISOString() },
            },
          },
        }),
      });
      const data = /** @type {any} */ (await res.json().catch(() => null));
      downtimes.set(Number(m.id), {
        id: String(data?.data?.id ?? ''),
        end: end.getTime(),
        scope: '*',
      });
      note.textContent = `Muted ${String(m.name)} until ${clock(end.getTime())}.`;
    }
  } catch (err) {
    note.textContent = err.code
      ? why(err)
      : `${String(err.message)} Muting needs monitors_downtime.`;
  }
  render();
}

function monitorRows() {
  const monitors = (Array.isArray(search.monitors) ? search.monitors : []).filter((m) => m && m.id);
  if (monitors.length === 0)
    return [el('li', 'msg', tag() ? `No monitors tagged ${tag()}.` : 'No monitors found.')];
  monitors.sort(
    (a, b) =>
      stateOf(a)[1] - stateOf(b)[1] ||
      (Number(b.last_triggered_ts) || 0) - (Number(a.last_triggered_ts) || 0),
  );
  return monitors.slice(0, 80).map((m) => {
    const li = el('li');
    const dot = el('span', 'dot');
    dot.dataset.tone = stateOf(m)[0];
    const name = priv(el('span', 'name', String(m.name ?? `Monitor ${m.id}`)));
    li.append(dot, name, el('span', 'side', String(m.status ?? '')));
    const muted = downtimes.get(Number(m.id));
    const sub = priv(
      el(
        'span',
        'sub',
        [
          String(m.type ?? ''),
          m.last_triggered_ts ? `triggered ${ago(Number(m.last_triggered_ts) * 1000)}` : '',
          (Array.isArray(m.tags) ? m.tags : []).slice(0, 3).map(String).join(' '),
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    );
    li.append(sub);
    const row = el('span', 'sub row');
    if (muted) {
      const chip = el(
        'span',
        'chip',
        Number.isFinite(muted.end) ? `muted until ${clock(muted.end)}` : 'muted',
      );
      chip.dataset.tone = 'info';
      row.append(chip);
    }
    const button = el('button', 'act', muted ? 'Unmute' : 'Mute 1 h');
    button.type = 'button';
    button.addEventListener('click', () => act(m, button));
    row.append(button);
    li.append(row);
    return li;
  });
}

function eventRows() {
  if (events.length === 0) return [el('li', 'msg', 'No monitor events in the last 24 hours.')];
  return events.map((e) => {
    const a = e.attributes ?? {};
    const inner = a.attributes ?? {};
    const li = el('li');
    const dot = el('span', 'dot');
    dot.dataset.tone = EVENT_TONE[inner.status] ?? 'off';
    const when = Date.parse(String(a.timestamp ?? '')) || Number(inner.timestamp) * 1000;
    li.append(
      dot,
      priv(el('span', 'name', String(inner.title ?? a.message ?? 'Event'))),
      el('span', 'side', ago(when)),
      priv(
        el(
          'span',
          'sub',
          (Array.isArray(a.tags) ? a.tags : [])
            .filter((t) => t !== 'monitor')
            .slice(0, 4)
            .map(String)
            .join(' '),
        ),
      ),
    );
    return li;
  });
}

function render() {
  const counts = Array.isArray(search.counts?.status) ? search.counts.status : [];
  const total = Number(search.metadata?.total_count) || 0;
  const mutedCount = downtimes.size;
  document.getElementById('summary').textContent = [
    `${total} monitors${tag() ? ` tagged ${tag()}` : ''}`,
    mutedCount ? `${mutedCount} muted` : '',
  ]
    .filter(Boolean)
    .join(' · ');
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
  const tags = (Array.isArray(search.counts?.tag) ? search.counts.tag : [])
    .filter((t) => t && typeof t.name === 'string')
    .slice(0, 8);
  const active = tag();
  if (active && !tags.some((t) => t.name === active)) tags.unshift({ name: active, count: total });
  document.getElementById('tags').replaceChildren(
    ...tags.map((t) => {
      const b = priv(el('button', 'tag', `${String(t.name)} ${Number(t.count) || 0}`));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(t.name === active));
      b.addEventListener('click', () => {
        chosenTag = t.name === active ? '' : String(t.name);
        load();
      });
      return b;
    }),
  );
  document.getElementById('events-tab').textContent = events.length
    ? `Events, 24 h · ${events.length}`
    : 'Events, 24 h';
  list.replaceChildren(...(tab === 'monitors' ? monitorRows() : eventRows()));
}

for (const button of document.querySelectorAll('[data-tab]'))
  button.addEventListener('click', () => {
    tab = /** @type {HTMLElement} */ (button).dataset.tab ?? 'monitors';
    for (const b of document.querySelectorAll('[data-tab]'))
      b.setAttribute('aria-selected', String(b === button));
    render();
  });

async function load() {
  msg.hidden = true;
  try {
    await Promise.all([loadMonitors(), loadDowntimes(), loadEvents(false)]);
    render();
  } catch (err) {
    show(why(err));
  }
}

dash.refresh(600, load);
dash.onProps(() => {
  chosenTag = null;
  load();
});
