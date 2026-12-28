// Up to three calendars (Google, or Microsoft 365 published calendars) in a week grid and an
// agenda, every 15 minutes, read from their secret iCal addresses with the private key part as a
// secret placeholder. A local timer counts down to the next meeting and finds its join link.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const nextBox = document.getElementById('next');
const nextText = document.getElementById('nextText');
const join = /** @type {HTMLAnchorElement} */ (document.getElementById('join'));
const legend = document.getElementById('legend');
const body = document.getElementById('body');
const message = document.getElementById('message');
const tabs = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.tabs button')]);
const COLORS = {
  Lime: '#c9f24d',
  Blue: '#7fb2ff',
  Orange: '#ffb36b',
  Pink: '#f59ac8',
  Purple: '#b9a6f5',
  Teal: '#6fd6c8',
  Grey: '#b8bec8',
};
/** Each calendar's secret slot, written out so the placeholders are plain to see. */
const SLOTS = { 1: '{{secrets.CAL_1}}', 2: '{{secrets.CAL_2}}', 3: '{{secrets.CAL_3}}' };
const MEETING =
  /https:\/\/(?:meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|teams\.live\.com|[\w.-]*webex\.com|whereby\.com)\/[^\s<>"]+/;

let view = 'week';
/** @type {any[]} */
let events = [];
let countdown = 0;

// ---- iCalendar (RFC 5545) reading: VEVENTs, DTSTART/DTEND in UTC, a TZID or all-day, and
// RRULE (DAILY, WEEKLY with BYDAY, MONTHLY, YEARLY) with INTERVAL, COUNT, UNTIL and EXDATE.
const DAY = 86400_000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
/** Windows zone names some calendars (Outlook) use instead of IANA ones. */
const WINDOWS_ZONES = {
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Romance Standard Time': 'Europe/Paris',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Central European Standard Time': 'Europe/Warsaw',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Kyiv',
  'GTB Standard Time': 'Europe/Bucharest',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Russian Standard Time': 'Europe/Moscow',
  'Israel Standard Time': 'Asia/Jerusalem',
  'Jordan Standard Time': 'Asia/Amman',
  'Arab Standard Time': 'Asia/Riyadh',
  'Arabian Standard Time': 'Asia/Dubai',
  'Egypt Standard Time': 'Africa/Cairo',
  'South Africa Standard Time': 'Africa/Johannesburg',
  'India Standard Time': 'Asia/Kolkata',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'China Standard Time': 'Asia/Shanghai',
  'Singapore Standard Time': 'Asia/Singapore',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'Eastern Standard Time': 'America/New_York',
  'Central Standard Time': 'America/Chicago',
  'Mountain Standard Time': 'America/Denver',
  'US Mountain Standard Time': 'America/Phoenix',
  'Pacific Standard Time': 'America/Los_Angeles',
  'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Atlantic Standard Time': 'America/Halifax',
  'E. South America Standard Time': 'America/Sao_Paulo',
  UTC: 'UTC',
};
/** @type {Map<string, Intl.DateTimeFormat | null>} */
const zoneFormats = new Map();

function zoneFormat(zone) {
  if (!zoneFormats.has(zone)) {
    let format;
    try {
      format = new Intl.DateTimeFormat('en-US', {
        timeZone: WINDOWS_ZONES[zone] ?? zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
    } catch {
      format = null;
    }
    zoneFormats.set(zone, format);
  }
  return zoneFormats.get(zone);
}

/** The real time of a wall-clock time (as fake-UTC milliseconds) in a zone; null zone = local. */
function toReal(wall, zone) {
  if (zone === 'Z') return wall;
  const format = zone ? zoneFormat(zone) : null;
  if (!format) {
    const d = new Date(wall);
    return new Date(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate(),
      d.getUTCHours(),
      d.getUTCMinutes(),
      d.getUTCSeconds(),
    ).getTime();
  }
  const offset = (t) => {
    const p = Object.fromEntries(
      format.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]),
    );
    return (
      Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000
    );
  };
  const first = wall - offset(wall);
  return wall - offset(first);
}

function unescapeText(value) {
  return value.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

/** A DTSTART-like value: wall time as fake-UTC ms, its zone ('Z', a TZID or null) and all-day. */
function parseTime(value, params) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const wall = Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4] ?? 0),
    Number(m[5] ?? 0),
    Number(m[6] ?? 0),
  );
  const allDay = m[4] === undefined;
  const zone = allDay ? null : m[7] ? 'Z' : (params.TZID ?? null);
  return { wall, zone, allDay };
}

function realOf(t) {
  return t.allDay ? toReal(t.wall, null) : toReal(t.wall, t.zone);
}

/** Splits an ICS text into events: { props: { NAME: [{ value, params }] } }. */
function readEvents(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  /** @type {any[]} */
  const events = [];
  let current = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') current = {};
    else if (line === 'END:VEVENT') {
      if (current) events.push(current);
      current = null;
    } else if (current) {
      const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
      if (colon < 0) continue;
      const [name, ...rest] = line.slice(0, colon).split(';');
      const params = {};
      for (const p of rest) {
        const eq = p.indexOf('=');
        if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
      }
      const key = name.toUpperCase();
      (current[key] ??= []).push({ value: line.slice(colon + 1), params });
    }
  }
  return events;
}

/** Wall-clock candidates of a recurrence, in order, as fake-UTC ms (with start's time of day). */
function* candidates(start, rule) {
  const freq = rule.FREQ;
  const interval = Math.max(1, Number(rule.INTERVAL) || 1);
  const s = new Date(start);
  const time = start - Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
  if (freq === 'DAILY') {
    for (let k = 0; ; k += 1) yield start + k * interval * DAY;
  } else if (freq === 'WEEKLY') {
    const days = (rule.BYDAY ? rule.BYDAY.split(',') : [WEEKDAYS[s.getUTCDay()]])
      .map((d) => WEEKDAYS.indexOf(d.slice(-2)))
      .filter((d) => d >= 0);
    const wkst = WEEKDAYS.indexOf(rule.WKST ?? 'MO');
    const order = (d) => (d - wkst + 7) % 7;
    days.sort((a, b) => order(a) - order(b));
    const weekStart = start - order(s.getUTCDay()) * DAY;
    for (let k = 0; ; k += 1)
      for (const d of days) {
        const t = weekStart + (k * interval * 7 + order(d)) * DAY;
        if (t >= start) yield t;
      }
  } else if (freq === 'MONTHLY' || freq === 'YEARLY') {
    const step = freq === 'MONTHLY' ? interval : interval * 12;
    const byDay = rule.BYDAY ? /^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(rule.BYDAY) : null;
    const dayOfMonth = Number(rule.BYMONTHDAY) || s.getUTCDate();
    for (let k = 0; k < 20000; k += 1) {
      const y = s.getUTCFullYear();
      const month = s.getUTCMonth() + k * step;
      let date;
      if (byDay) {
        const n = Number(byDay[1] ?? 1);
        const wd = WEEKDAYS.indexOf(byDay[2]);
        if (n > 0) {
          const first = new Date(Date.UTC(y, month, 1)).getUTCDay();
          date = 1 + ((wd - first + 7) % 7) + (n - 1) * 7;
        } else {
          const lastDate = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
          const last = new Date(Date.UTC(y, month, lastDate)).getUTCDay();
          date = lastDate - ((last - wd + 7) % 7) + (n + 1) * 7;
        }
      } else date = dayOfMonth;
      const t = Date.UTC(y, month, date) + time;
      // Skip months without that day (31st, 29 February, a fifth Monday).
      if (new Date(t).getUTCMonth() !== ((month % 12) + 12) % 12) continue;
      if (t >= start) yield t;
    }
  } else yield start;
}

/**
 * Occurrences of the events in an ICS text that overlap [from, to): { start, end, allDay,
 * summary, location, description, url, uid }. All times are real milliseconds.
 */
function occurrences(text, from, to) {
  const events = readEvents(text);
  const first = (e, name) => e[name]?.[0];
  const overridden = new Map();
  for (const e of events) {
    const rid = first(e, 'RECURRENCE-ID');
    const uid = first(e, 'UID')?.value ?? '';
    if (rid) {
      const t = parseTime(rid.value, rid.params);
      if (t) (overridden.get(uid) ?? overridden.set(uid, new Set()).get(uid)).add(realOf(t));
    }
  }
  const out = [];
  for (const e of events) {
    if ((first(e, 'STATUS')?.value ?? '').toUpperCase() === 'CANCELLED') continue;
    const dtstart = first(e, 'DTSTART');
    const start = dtstart ? parseTime(dtstart.value, dtstart.params) : null;
    if (!start) continue;
    const dtend = first(e, 'DTEND');
    const end = dtend ? parseTime(dtend.value, dtend.params) : null;
    let length = end ? end.wall - start.wall : start.allDay ? DAY : 0;
    const duration = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
      first(e, 'DURATION')?.value ?? '',
    );
    if (!end && duration)
      length =
        ((Number(duration[1] ?? 0) * 7 + Number(duration[2] ?? 0)) * 24 * 3600 +
          Number(duration[3] ?? 0) * 3600 +
          Number(duration[4] ?? 0) * 60 +
          Number(duration[5] ?? 0)) *
        1000;
    const zone = start.allDay ? null : start.zone;
    const info = {
      uid: first(e, 'UID')?.value ?? '',
      summary: unescapeText(first(e, 'SUMMARY')?.value ?? ''),
      location: unescapeText(first(e, 'LOCATION')?.value ?? ''),
      description: unescapeText(first(e, 'DESCRIPTION')?.value ?? ''),
      url:
        (
          first(e, 'X-GOOGLE-CONFERENCE') ??
          first(e, 'X-MICROSOFT-SKYPETEAMSMEETINGURL') ??
          first(e, 'URL')
        )?.value ?? '',
      allDay: start.allDay,
    };
    const push = (wall) => {
      const s = toReal(wall, zone);
      const f = start.allDay ? toReal(wall + length, null) : s + length;
      if (f > from && s < to) out.push({ ...info, start: s, end: Math.max(f, s) });
    };
    const rruleText = first(e, 'RRULE')?.value;
    if (!rruleText || first(e, 'RECURRENCE-ID')) {
      push(start.wall);
      continue;
    }
    const rule = Object.fromEntries(rruleText.split(';').map((p) => p.split('=')));
    const until = rule.UNTIL ? parseTime(rule.UNTIL, {}) : null;
    const untilReal = until
      ? until.allDay
        ? toReal(until.wall + DAY - 1, null)
        : realOf(until)
      : Infinity;
    const count = Number(rule.COUNT) || Infinity;
    const skip = new Set(overridden.get(info.uid) ?? []);
    for (const ex of e.EXDATE ?? [])
      for (const v of ex.value.split(',')) {
        const t = parseTime(v, ex.params);
        if (t)
          skip.add(
            t.allDay && !start.allDay ? toReal(t.wall + (start.wall % DAY), start.zone) : realOf(t),
          );
      }
    // Wall times are within a day of real times, so a margin of 2 days finds every overlap.
    const lastWall = to + 2 * DAY;
    let n = 0;
    let guard = 0;
    for (const wall of candidates(start.wall, rule)) {
      if (n >= count || wall > lastWall || (guard += 1) > 100000) break;
      n += 1;
      if (wall + length < from - 2 * DAY) continue;
      const real = toReal(wall, zone);
      if (real > untilReal) break;
      if (!skip.has(real)) push(wall);
    }
  }
  return out.sort((a, b) => a.start - b.start || Number(b.allDay) - Number(a.allDay));
}
// ---- end of iCalendar reading

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function problem(err) {
  const code = err?.code;
  if (code === 'PROXY_RESPONSE_TOO_LARGE') return 'its file is over 2 MB';
  if (code === 'PROXY_TIMEOUT') return 'no answer in time';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED') return 'too many calls just now';
  return typeof code === 'string' ? `could not be reached (${code})` : 'its file could not be read';
}

const timeText = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayStart = (t) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const nextDay = (t) => dayStart(t + DAY + 3600_000);

function calendars() {
  const list = [];
  for (const n of [1, 2, 3]) {
    const raw = String(dash.props[`cal${n}Id`] ?? '').trim();
    if (raw === '') continue;
    let id;
    try {
      id = decodeURIComponent(raw);
    } catch {
      id = raw;
    }
    const microsoft = dash.props[`cal${n}Source`] === 'Microsoft 365';
    const url = microsoft
      ? `https://outlook.office365.com/owa/calendar/${encodeURIComponent(id)}/${SLOTS[n]}/calendar.ics`
      : `https://calendar.google.com/calendar/ical/${encodeURIComponent(id)}/${SLOTS[n]}/basic.ics`;
    list.push({
      n,
      url,
      name: String(dash.props[`cal${n}Name`] ?? '').trim() || `Calendar ${n}`,
      color: COLORS[String(dash.props[`cal${n}Color`])] ?? COLORS.Lime,
      service: microsoft ? 'Microsoft' : 'Google',
    });
  }
  return list;
}

/** The URL to join an event's call: its conference link, or one found in its place or notes. */
function meetingLink(e) {
  if (/^https:\/\//.test(e.url)) return e.url;
  return MEETING.exec(`${e.location} ${e.description}`)?.[0] ?? '';
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function inMinutes(ms) {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 === 0 ? `${h} h` : `${h} h ${min % 60} min`;
}

function tick() {
  clearTimeout(countdown);
  const now = Date.now();
  const timed = events.filter((e) => !e.allDay && e.end > now);
  const current = timed.find((e) => e.start <= now);
  const upcoming = timed.find((e) => e.start > now);
  const e = current ?? upcoming;
  nextBox.hidden = !e;
  if (e) {
    nextText.textContent = current
      ? `Now: ${e.summary || '(No title)'} · ends in ${inMinutes(e.end - now)}`
      : `Next: ${e.summary || '(No title)'} · in ${inMinutes(e.start - now)} (${timeText(e.start)})`;
    const link = meetingLink(e);
    join.hidden = link === '';
    if (link !== '') join.href = link;
  }
  countdown = setTimeout(tick, 30_000);
}

function chip(e, day) {
  const now = Date.now();
  const node = el('span', `chip${e.allDay ? ' all' : ''}${e.end <= now ? ' past' : ''}`);
  node.style.setProperty('--c', e.color);
  node.title = `${e.calendar}: ${e.summary}`;
  const name = el('b', '', e.summary || '(No title)');
  name.dataset.dashPrivate = '';
  node.append(name);
  if (!e.allDay)
    node.append(el('span', '', e.start < day ? `until ${timeText(e.end)}` : timeText(e.start)));
  return node;
}

function byDay(from, days) {
  const map = new Map();
  let d = from;
  for (let i = 0; i < days; i += 1) {
    map.set(d, []);
    d = nextDay(d);
  }
  for (const e of events)
    for (const day of map.keys()) if (e.start < nextDay(day) && e.end > day) map.get(day).push(e);
  return map;
}

function week() {
  const today = dayStart(Date.now());
  const grid = el('div', 'week');
  for (const [day, list] of byDay(today, 7)) {
    const col = el('div', day === today ? 'day today' : 'day');
    col.append(
      el('h3', '', new Date(day).toLocaleDateString([], { weekday: 'short', day: 'numeric' })),
    );
    col.append(...list.map((e) => chip(e, day)));
    grid.append(col);
  }
  return [grid];
}

function agenda() {
  const parts = [];
  const now = Date.now();
  for (const [day, list] of byDay(dayStart(now), 14)) {
    const shown = list.filter((e) => e.end > now);
    if (shown.length === 0) continue;
    const ol = el('ol');
    for (const e of shown) {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.style.setProperty('--c', e.color);
      dot.title = e.calendar;
      const time = e.allDay
        ? 'All day'
        : e.start < day
          ? `until ${timeText(e.end)}`
          : `${timeText(e.start)}–${timeText(e.end)}`;
      const summary = el('span', 'summary', e.summary || '(No title)');
      summary.dataset.dashPrivate = '';
      li.append(dot, el('span', 'time', time), summary);
      if (e.location) {
        const where = el('span', 'where', e.location);
        where.dataset.dashPrivate = '';
        li.append(where);
      }
      ol.append(li);
    }
    const label =
      day === dayStart(now)
        ? 'Today'
        : new Date(day).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
    parts.push(el('h3', '', label), ol);
  }
  return parts.length > 0 ? parts : [el('p', '', 'Nothing in the next two weeks.')];
}

function render() {
  for (const tab of tabs) tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  body.replaceChildren(...(view === 'agenda' ? agenda() : week()));
  tick();
}

async function load() {
  const list = calendars();
  if (list.length === 0) {
    body.replaceChildren();
    legend.replaceChildren();
    return say('Add a calendar ID and the private part of its secret iCal address in settings.');
  }
  const from = dayStart(Date.now());
  const to = from + 15 * DAY;
  const problems = [];
  const all = [];
  const counts = new Map();
  for (const cal of list) {
    try {
      const res = await dash.fetch(cal.url);
      if (!res.ok) {
        problems.push(`${cal.name}: ${cal.service} answered ${res.status}`);
        continue;
      }
      const text = await res.text();
      if (!text.includes('BEGIN:VCALENDAR')) {
        problems.push(`${cal.name}: the address did not return a calendar`);
        continue;
      }
      const found = occurrences(text, from, to).map((e) => ({
        ...e,
        color: cal.color,
        calendar: cal.name,
      }));
      counts.set(cal.n, found.length);
      all.push(...found);
    } catch (err) {
      if (err?.code === 'PROXY_SECRET_NOT_BOUND')
        problems.push(`${cal.name}: add its private key in settings`);
      else problems.push(`${cal.name}: ${problem(err)}`);
      dash.log('Calendar call failed:', cal.name, err?.code ?? err);
    }
  }
  events = all.sort((a, b) => a.start - b.start || Number(b.allDay) - Number(a.allDay));
  legend.replaceChildren(
    ...list.map((cal) => {
      const li = el('li');
      const dot = el('span', 'dot');
      dot.style.setProperty('--c', cal.color);
      li.append(dot, counts.has(cal.n) ? `${cal.name} · ${counts.get(cal.n)}` : cal.name);
      return li;
    }),
  );
  say(problems.length > 0 ? `${problems.join('. ')}.` : '');
  render();
}

for (const tab of tabs)
  tab.addEventListener('click', () => {
    view = tab.dataset.view ?? 'week';
    render();
  });

dash.refresh(900, load);
dash.onProps(load);
