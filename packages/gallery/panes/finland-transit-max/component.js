// Departures from up to four Finnish stops in one Digitransit GraphQL query (your free key),
// with a mode filter and the service alerts for those stops and the lines that serve them.
const board = document.getElementById('board');
const alertsEl = document.getElementById('alerts');
const modesEl = document.getElementById('modes');
const note = document.getElementById('note');
const updated = document.getElementById('updated');

const ROUTERS = {
  'HSL (Helsinki region)': 'hsl',
  'Waltti (other cities)': 'waltti',
  'Finland (all)': 'finland',
};
const MODES = {
  BUS: ['Bus', '#007ac9'],
  TRAM: ['Tram', '#00985f'],
  RAIL: ['Train', '#8c4799'],
  SUBWAY: ['Metro', '#ff6319'],
  FERRY: ['Ferry', '#00b9e4'],
};
const ALERT =
  'alertHeaderText alertDescriptionText alertSeverityLevel effectiveStartDate effectiveEndDate';
const FRAGMENT = `fragment F on Stop {
  gtfsId
  name
  code
  stoptimesWithoutPatterns(numberOfDepartures: 12, omitNonPickups: true) {
    scheduledDeparture
    realtimeDeparture
    departureDelay
    realtime
    realtimeState
    serviceDay
    headsign
    trip { route { shortName mode color textColor } }
  }
  alerts { ${ALERT} }
  routes { shortName mode alerts { ${ALERT} } }
}`;

class Problem extends Error {}

let stops = [];
let alerts = [];
let fetchedAt = 0;
let timer = 0;
const hidden = new Set();

function ids() {
  const raw = Array.isArray(dash.props.stops) ? dash.props.stops : [];
  return [
    ...new Set(raw.map((s) => String(s ?? '').trim()).filter((s) => /^[A-Za-z]+:[\w.-]+$/.test(s))),
  ].slice(0, 4);
}

async function load() {
  const list = ids();
  if (!list.length) {
    note.textContent = 'Add stop IDs such as HSL:1040129 in settings.';
    return;
  }
  const router = ROUTERS[String(dash.props.region ?? '')] ?? 'hsl';
  const vars = list.map((_, i) => `$s${i}: String!`).join(', ');
  const fields = list.map((_, i) => `s${i}: stop(id: $s${i}) { ...F }`).join('\n  ');
  const query = `query (${vars}) {\n  ${fields}\n}\n${FRAGMENT}`;
  const variables = Object.fromEntries(list.map((id, i) => [`s${i}`, id]));
  try {
    const res = await dash.fetch(`https://api.digitransit.fi/routing/v2/${router}/gtfs/v1`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept-language': 'en',
        'digitransit-subscription-key': '{{secrets.DIGITRANSIT_KEY}}',
      },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401 || res.status === 403)
      throw new Problem('Digitransit refused the key — check it in settings.');
    if (res.status === 429) throw new Problem('Digitransit rate limit reached. Trying again soon.');
    if (!res.ok) throw new Problem(`Digitransit answered ${res.status}.`);
    /** @type {any} */
    const json = await res.json();
    if (Array.isArray(json?.errors) && json.errors.length && !json.data)
      throw new Problem(`Digitransit: ${String(json.errors[0]?.message ?? 'query failed')}`);
    const seen = new Map();
    stops = list.map((id, i) => {
      const stop = json?.data?.[`s${i}`];
      if (!stop) return { id, name: id, missing: true, departures: [] };
      const keep = (a, where) => {
        const head = String(a?.alertHeaderText ?? '').trim();
        if (!head || seen.has(head)) return;
        seen.set(head, {
          head,
          text: String(a?.alertDescriptionText ?? ''),
          level: String(a?.alertSeverityLevel ?? 'INFO'),
          end: Number(a?.effectiveEndDate) * 1000,
          where,
        });
      };
      for (const a of Array.isArray(stop.alerts) ? stop.alerts : [])
        keep(a, String(stop.name ?? id));
      for (const r of Array.isArray(stop.routes) ? stop.routes : [])
        for (const a of Array.isArray(r?.alerts) ? r.alerts : [])
          keep(a, `Line ${String(r?.shortName ?? '')}`);
      return {
        id,
        name: [stop.name, stop.code].filter(Boolean).join(' · ') || id,
        missing: false,
        departures: (Array.isArray(stop.stoptimesWithoutPatterns)
          ? stop.stoptimesWithoutPatterns
          : []
        )
          .map((s) => {
            const route = s?.trip?.route ?? {};
            const mode = String(route.mode ?? 'BUS');
            return {
              at:
                (Number(s?.serviceDay) + Number(s?.realtimeDeparture ?? s?.scheduledDeparture)) *
                1000,
              live: s?.realtime === true,
              cancelled: s?.realtimeState === 'CANCELED',
              late: Math.round((Number(s?.departureDelay) || 0) / 60),
              line: String(route.shortName ?? '·'),
              mode,
              bg: /^[0-9a-f]{6}$/i.test(String(route.color ?? ''))
                ? `#${route.color}`
                : ((MODES[mode] ?? [])[1] ?? '#1a1c1f'),
              fg: /^[0-9a-f]{6}$/i.test(String(route.textColor ?? ''))
                ? `#${route.textColor}`
                : '#fff',
              dest: String(s?.headsign ?? '').trim() || 'Departure',
            };
          })
          .filter((d) => Number.isFinite(d.at)),
      };
    });
    const rank = { SEVERE: 0, WARNING: 1, INFO: 2 };
    alerts = [...seen.values()].sort((a, b) => (rank[a.level] ?? 3) - (rank[b.level] ?? 3));
    fetchedAt = Date.now();
    note.textContent = '';
  } catch (err) {
    if (err instanceof Problem) note.textContent = err.message;
    else {
      dash.log('Digitransit call failed:', err?.code ?? err);
      note.textContent = 'Could not reach Digitransit.';
    }
  }
  render();
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function hhmm(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function renderBoard() {
  const modes = new Set(stops.flatMap((s) => s.departures.map((d) => d.mode)));
  modesEl.replaceChildren(
    ...[...modes].map((mode) => {
      const b = el('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(!hidden.has(mode)));
      const dot = el('i');
      dot.style.background = (MODES[mode] ?? [])[1] ?? '#1a1c1f';
      b.append(dot, (MODES[mode] ?? [mode])[0]);
      b.addEventListener('click', () => {
        if (hidden.has(mode)) hidden.delete(mode);
        else hidden.add(mode);
        render();
      });
      return b;
    }),
  );
  const per = Math.min(12, Math.max(2, Number(dash.props.perStop) || 6));
  board.replaceChildren(
    ...stops.map((s) => {
      const card = el('section', 'card');
      card.append(el('h3', '', s.name));
      const live = s.departures
        .filter((d) => d.at > Date.now() - 30000 && !hidden.has(d.mode))
        .slice(0, per);
      const ul = el('ul');
      for (const d of live) {
        const li = el('li', d.cancelled ? 'row cancelled' : 'row');
        const badge = el('span', 'badge', d.line);
        badge.style.background = d.bg;
        badge.style.color = d.fg;
        const where = el('span', 'where', d.dest);
        const late = d.live && d.late > 0;
        where.append(
          el(
            'small',
            d.cancelled || late ? 'warn' : '',
            d.cancelled
              ? 'Cancelled'
              : `${hhmm(d.at)}${d.live ? (late ? ` · ${d.late} min late` : ' · live') : ''}`,
          ),
        );
        const times = el('span', 'times');
        const m = Math.floor((d.at - Date.now()) / 60000);
        times.append(el('b', m <= 0 ? 'now' : '', m <= 0 ? 'Now' : `${m} min`));
        li.append(badge, where, times);
        ul.append(li);
      }
      card.append(
        live.length
          ? ul
          : el(
              'p',
              'empty',
              s.missing ? 'Stop not found in this region.' : 'No departures coming up.',
            ),
      );
      return card;
    }),
  );
}

function renderAlerts() {
  alertsEl.replaceChildren(
    ...(alerts.length
      ? alerts.map((a) => {
          const li = el('li', a.level === 'INFO' ? '' : 'mine');
          const b = el('b');
          const tag = a.level === 'SEVERE' ? 'Severe' : a.level === 'WARNING' ? 'Warning' : 'Info';
          b.append(el('span', a.level === 'SEVERE' ? 'tag severe' : 'tag', tag), a.head);
          li.append(b, el('p', '', a.text));
          const bits = [a.where];
          if (Number.isFinite(a.end) && a.end > 0)
            bits.push(
              `until ${new Date(a.end).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`,
            );
          li.append(el('p', '', bits.join(' · ')));
          return li;
        })
      : [el('li', 'empty', 'No alerts for these stops and lines.')]),
  );
  document.getElementById('alert-count').textContent = alerts.length ? String(alerts.length) : '';
}

function render() {
  clearTimeout(timer);
  renderBoard();
  renderAlerts();
  updated.textContent = fetchedAt ? `Live · ${hhmm(fetchedAt)}` : '';
  timer = setTimeout(render, 15000);
}

for (const tab of document.querySelectorAll('[role="tab"]'))
  tab.addEventListener('click', () => {
    for (const t of document.querySelectorAll('[role="tab"]'))
      t.setAttribute('aria-selected', String(t === tab));
    const name = tab.getAttribute('data-tab');
    for (const view of document.querySelectorAll('.view'))
      /** @type {HTMLElement} */ (view).hidden = view.id !== name;
    modesEl.hidden = name !== 'board';
  });

dash.refresh(180, load);
dash.onProps(load);
