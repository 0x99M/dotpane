// Lists your upcoming Google Calendar events every 15 minutes. It reads the calendar's secret
// iCal address (the private key part is a secret placeholder) and expands the events itself,
// including repeating ones, so it needs no Google sign-in.
const daysEl = document.getElementById('days');
const title = document.getElementById('title');
const count = document.getElementById('count');
const message = document.getElementById('message');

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
  if (code === 'PROXY_SECRET_NOT_BOUND')
    return 'Add the private part of your secret iCal address in settings.';
  if (code === 'PROXY_RESPONSE_TOO_LARGE')
    return 'This calendar file is over 2 MB, more than the pane can read.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'Google Calendar did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach Google Calendar (${code}).`
    : 'The calendar file could not be read.';
}

const timeText = (t) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayStart = (t) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

function dayName(t) {
  const today = dayStart(Date.now());
  if (t === today) return 'Today';
  if (t === dayStart(today + DAY + 3600_000)) return 'Tomorrow';
  return new Date(t).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
}

function render(events, from, to) {
  const now = Date.now();
  const byDay = new Map();
  for (const e of events) {
    // An event spanning several days is listed on each of them.
    for (
      let d = Math.max(dayStart(e.start), from);
      d < Math.min(e.end, to);
      d = dayStart(d + DAY + 3600_000)
    ) {
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(e);
      if (e.end <= e.start) break;
    }
  }
  const parts = [];
  for (const [day, list] of [...byDay].sort((a, b) => a[0] - b[0])) {
    const h = document.createElement('h3');
    h.textContent = dayName(day);
    const ol = document.createElement('ol');
    for (const e of list) {
      const li = document.createElement('li');
      if (!e.allDay && e.start <= now && e.end > now) li.className = 'now';
      const time = document.createElement('span');
      time.className = 'time';
      time.textContent = e.allDay
        ? 'All day'
        : e.start < day
          ? `until ${timeText(e.end)}`
          : `${timeText(e.start)}–${timeText(e.end)}`;
      const summary = document.createElement('span');
      summary.className = 'summary';
      summary.textContent = e.summary || '(No title)';
      summary.dataset.dashPrivate = '';
      li.append(time, summary);
      if (e.location) {
        const location = document.createElement('span');
        location.className = 'location';
        location.textContent = e.location;
        location.dataset.dashPrivate = '';
        li.append(location);
      }
      ol.append(li);
    }
    parts.push(h, ol);
  }
  daysEl.replaceChildren(...parts);
  count.textContent = `${events.length} events`;
  say(events.length === 0 ? 'Nothing on the calendar.' : '');
}

async function load() {
  const id = String(dash.props.calendarId ?? '').trim();
  if (id === '') {
    daysEl.replaceChildren();
    return say('Add your calendar ID and the private part of its secret iCal address in settings.');
  }
  const days = Math.min(31, Math.max(1, Number(dash.props.days) || 7));
  title.textContent = days === 1 ? 'Today' : `Next ${days} days`;
  let calendar;
  try {
    calendar = decodeURIComponent(id);
  } catch {
    calendar = id;
  }
  try {
    const res = await dash.fetch(
      `https://calendar.google.com/calendar/ical/${encodeURIComponent(calendar)}/{{secrets.ICAL_PATH}}/basic.ics`,
    );
    if (!res.ok)
      return say(
        res.status === 404 || res.status === 403
          ? `Google answered ${res.status}; check the calendar ID and the private part of the address.`
          : `Google answered ${res.status}.`,
      );
    const text = await res.text();
    if (!text.includes('BEGIN:VCALENDAR')) return say('That address did not return a calendar.');
    const from = dayStart(Date.now());
    const to = dayStart(from + days * DAY + 3600_000);
    render(occurrences(text, Date.now(), to), from, to);
  } catch (err) {
    dash.log('Calendar call failed:', err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(900, load);
dash.onProps(load);
