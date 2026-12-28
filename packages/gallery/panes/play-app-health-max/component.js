// An Android app's crash rate and not-responding (ANR) rate from Google Play's vitals, once an
// hour: the latest day, the 28-day rate, the last 14 days, and the latest day by app version. Play's reporting API takes a token
// that lasts an hour, not a fixed key: the {{google:…}} placeholder (FR-07.10) is filled in on the
// server with a read-only token made from the service account key file bound to PLAY_KEY.
const note = document.getElementById('note');
const chart = document.getElementById('chart');
const table = document.getElementById('rows');
const SVG = 'http://www.w3.org/2000/svg';
const DAY_MS = 86_400_000;
const DAYS = 14;
const VERSIONS = 8;
const BASE = 'https://playdeveloperreporting.googleapis.com/v1beta1/apps';
const PACKAGE = /^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*)+$/u;
const HEADERS = {
  authorization: 'Bearer {{google:PLAY_KEY:playdeveloperreporting}}',
  'content-type': 'application/json',
  accept: 'application/json',
};
// Play counts its days in Pacific time, the only zone its daily figures take.
const ZONE = { id: 'America/Los_Angeles' };
const SETS = {
  crash: {
    set: 'crashRateMetricSet',
    rate: 'userPerceivedCrashRate',
    rate28: 'userPerceivedCrashRate28dUserWeighted',
  },
  anr: {
    set: 'anrRateMetricSet',
    rate: 'userPerceivedAnrRate',
    rate28: 'userPerceivedAnrRate28dUserWeighted',
  },
};
const fmt = new Intl.NumberFormat('en');
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const pacific = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function problem(status) {
  if (status === 401) return 'Google answered 401 — check the key file';
  if (status === 403)
    return 'Google answered 403 — invite the service account’s email in Play Console with “View app information”, and turn on the Google Play Developer Reporting API in its project';
  if (status === 404 || status === 400)
    return `Google answered ${String(status)} — check the package name in the pane settings`;
  if (status === 429) return 'Google is limiting calls — trying again later';
  return `Google answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add your Google key file in the pane settings';
    case 'PROXY_SECRET_HOST_MISMATCH':
      return 'Allow playdeveloperreporting.googleapis.com for the key on the Keys page';
    case 'VALIDATION_FAILED':
      return 'The key is not a Google service account key file (the JSON from Google Cloud)';
    case 'PROXY_UPSTREAM_ERROR':
      return 'Google did not accept the key file — check that the key still exists in Google Cloud';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Google took too long to answer';
    default:
      return err?.code
        ? `Could not reach Google (${String(err.code)})`
        : 'Could not read Google’s answer';
  }
}

function svg(tag, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS(SVG, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** A day of Play's calendar as a time (midnight UTC of that date), or NaN. */
const dayOf = (d) => Date.UTC(Number(d?.year), Number(d?.month) - 1, Number(d?.day));
const dateTime = (t) => {
  const d = new Date(t);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    timeZone: ZONE,
  };
};

async function call(url, init) {
  const res = await dash.fetch(url, { headers: HEADERS, ...init });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  return body;
}

/** The day after the last one Play has daily figures for (its "freshness"), kept for an hour. */
async function reaches(app, set) {
  const info = await call(`${BASE}/${app}/${set}`, { cache: 3600 });
  const daily = (info?.freshnessInfo?.freshnesses ?? []).find(
    (f) => f?.aggregationPeriod === 'DAILY',
  );
  const end = dayOf(daily?.latestEndTime);
  // No word on freshness: Play is usually two days behind.
  return Number.isFinite(end)
    ? end
    : Date.parse(`${pacific.format(new Date())}T00:00:00Z`) - DAY_MS;
}

/** A metric's value in a row. Play sends decimals as text; a rate is a share of users (0 to 1). */
function value(row, name) {
  const found = (row?.metrics ?? []).find((m) => m?.metric === name);
  const n = Number(found?.decimalValue?.value);
  return found === undefined || !Number.isFinite(n) ? NaN : n;
}

/** The latest day's rate for each app version: a map from the version to its rate and users. */
async function byVersion(app, { set, rate }, end) {
  // `fields` keeps the answer to what the table uses.
  const body = await call(
    `${BASE}/${app}/${set}:query?fields=${encodeURIComponent('rows(dimensions,metrics)')}`,
    {
      method: 'POST',
      body: JSON.stringify({
        timelineSpec: {
          aggregationPeriod: 'DAILY',
          startTime: dateTime(end - DAY_MS),
          endTime: dateTime(end),
        },
        dimensions: ['versionCode'],
        metrics: [rate, 'distinctUsers'],
        pageSize: 200,
      }),
    },
  );
  return new Map(
    (Array.isArray(body?.rows) ? body.rows : []).map((r) => {
      const d = (r?.dimensions ?? []).find((x) => x?.dimension === 'versionCode');
      return [
        String(d?.valueLabel ?? d?.int64Value ?? d?.stringValue ?? '?'),
        { rate: value(r, rate), users: value(r, 'distinctUsers') },
      ];
    }),
  );
}

async function rates(app, { set, rate, rate28 }) {
  const end = await reaches(app, set);
  const body = await call(`${BASE}/${app}/${set}:query`, {
    method: 'POST',
    body: JSON.stringify({
      timelineSpec: {
        aggregationPeriod: 'DAILY',
        startTime: dateTime(end - DAYS * DAY_MS),
        endTime: dateTime(end),
      },
      metrics: [rate, rate28, 'distinctUsers'],
      pageSize: 50,
    }),
  });
  const byDay = new Map(
    (Array.isArray(body?.rows) ? body.rows : []).map((r) => [dayOf(r?.startTime), r]),
  );
  const days = Array.from({ length: DAYS }, (_, i) => {
    const t = end - (DAYS - i) * DAY_MS;
    const row = byDay.get(t);
    return {
      t,
      rate: value(row, rate),
      rate28: value(row, rate28),
      users: value(row, 'distinctUsers'),
    };
  });
  return { days, versions: await byVersion(app, { set, rate }, end) };
}

function cell(text, high) {
  const td = document.createElement('td');
  td.textContent = text;
  if (high) td.className = 'high';
  return td;
}

/** The versions with the most users; a rate above the whole app's that day is marked. */
function versions(crash, anr, overall) {
  const names = [...new Set([...crash.keys(), ...anr.keys()])];
  const users = (name) => crash.get(name)?.users || anr.get(name)?.users || 0;
  table.replaceChildren(
    ...names
      .sort((a, b) => users(b) - users(a))
      .slice(0, VERSIONS)
      .map((name) => {
        const tr = document.createElement('tr');
        const c = crash.get(name)?.rate ?? NaN;
        const a = anr.get(name)?.rate ?? NaN;
        tr.append(
          cell(name, false),
          cell(percent(c), c > overall.crash),
          cell(percent(a), a > overall.anr),
          cell(users(name) > 0 ? fmt.format(users(name)) : '–', false),
        );
        return tr;
      }),
  );
}

const percent = (n) => (Number.isFinite(n) ? `${(n * 100).toFixed(2)}%` : '–');
/** The newest day that has a figure. */
const newest = (list) => list.findLast((d) => Number.isFinite(d.rate));

function show(id, list) {
  const last = newest(list);
  document.getElementById(id).textContent = percent(last?.rate ?? NaN);
  document.getElementById(`${id}-28`).textContent = Number.isFinite(last?.rate28)
    ? `28 days: ${percent(last.rate28)}`
    : '';
}

function draw(crash, anr) {
  const most = Math.max(1e-9, ...[...crash, ...anr].map((d) => d.rate).filter(Number.isFinite));
  const w = 280 / DAYS;
  const worst = crash.reduce((a, b, i) => ((b.rate || 0) > (crash[a].rate || 0) ? i : a), 0);
  const bars = crash.map((d, i) => {
    const h = ((d.rate || 0) / most) * 92;
    const rect = svg('rect', {
      x: (i * w + w * 0.15).toFixed(2),
      y: (100 - h).toFixed(2),
      width: (w * 0.7).toFixed(2),
      height: Math.max(h, 0.5).toFixed(2),
      class: i === worst && d.rate > 0 ? 'hot' : 'col',
    });
    const title = svg('title', {});
    title.textContent = `${day.format(d.t)}: crashes ${percent(d.rate)}, not responding ${percent(anr[i].rate)}`;
    rect.append(title);
    return rect;
  });
  const points = anr
    .map((d, i) =>
      Number.isFinite(d.rate)
        ? `${(i * w + w / 2).toFixed(1)},${(100 - (d.rate / most) * 92).toFixed(1)}`
        : '',
    )
    .filter(Boolean)
    .join(' ');
  chart.replaceChildren(...bars, svg('polyline', { points, class: 'line' }));
  chart.setAttribute(
    'aria-label',
    `Crash rate per day from ${day.format(crash[0].t)} to ${day.format(crash[DAYS - 1].t)}; highest ${day.format(crash[worst].t)} at ${percent(crash[worst].rate)}`,
  );
}

async function load() {
  const app = String(dash.props.app ?? '').trim();
  document.getElementById('app').textContent = app;
  if (!PACKAGE.test(app)) {
    note.textContent = 'Set the app’s package name (com.example.app) in the pane settings';
    return;
  }
  try {
    const [c, a] = await Promise.all([rates(app, SETS.crash), rates(app, SETS.anr)]);
    const crash = c.days;
    const anr = a.days;
    show('crash', crash);
    show('anr', anr);
    draw(crash, anr);
    const last = newest(crash);
    versions(c.versions, a.versions, {
      crash: last?.rate ?? Infinity,
      anr: newest(anr)?.rate ?? Infinity,
    });
    note.textContent =
      last === undefined
        ? 'Play has no figures for these days yet'
        : `Share of users who noticed · ${day.format(last.t)}${Number.isFinite(last.users) ? ` · ${fmt.format(last.users)} users` : ''} · above the app’s rate in red`;
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
