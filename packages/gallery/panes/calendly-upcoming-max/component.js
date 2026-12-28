// Your Calendly week every 15 minutes: the next 7 days as columns, cancellations with reasons,
// no-shows of the last 7 days and meetings per event type over 30 days. Invitees are read at
// most 10 events a run and kept in dash.storage, so most refreshes cost two calls.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.calendly.com/';
const HEADERS = { authorization: 'Bearer {{secrets.CALENDLY_TOKEN}}' };
const DAY = 86_400_000;
const RECHECK = 6 * 3_600_000;
const TABS = ['week', 'cancelled', 'noshows', 'types'];
let tab = 'week';
let view = null;

class Answer extends Error {}

async function get(url) {
  const res = await dash.fetch(url, { headers: HEADERS });
  if (!res.ok)
    throw new Answer(
      `Calendly answered ${String(res.status)}${res.status === 401 ? ' — check the access token' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

async function userUri() {
  const stored = await dash.storage.get('user');
  if (typeof stored === 'string' && stored.startsWith(`${API}users/`)) return stored;
  const me = await get(`${API}users/me`);
  const uri = String(me?.resource?.uri ?? '');
  if (!uri.startsWith(`${API}users/`)) throw new Answer('Calendly did not say who owns the token.');
  await dash.storage.set('user', uri);
  return uri;
}

async function events(user, status, from, to, maxPages) {
  const all = [];
  let url = `${API}scheduled_events?${new URLSearchParams({ user, status, min_start_time: from.toISOString(), max_start_time: to.toISOString(), sort: 'start_time:asc', count: '100' })}`;
  for (let page = 0; url && page < maxPages; page += 1) {
    const body = await get(url);
    all.push(...(Array.isArray(body?.collection) ? body.collection : []));
    const next = String(body?.pagination?.next_page ?? '');
    url = next.startsWith(`${API}scheduled_events?`) ? next : '';
  }
  return all;
}

async function load() {
  const now = Date.now();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  try {
    const user = await userUri();
    const active = await events(
      user,
      'active',
      new Date(now - 30 * DAY),
      new Date(today.getTime() + 7 * DAY),
      3,
    );
    const cancelled = await events(
      user,
      'canceled',
      new Date(now - 14 * DAY),
      new Date(today.getTime() + 7 * DAY),
      1,
    );
    // Invitees: upcoming ones once, past week's again after 6 hours to see no-shows.
    const people = /** @type {any} */ (await dash.storage.get('people')) ?? {};
    const inWeek = active.filter(
      (e) =>
        Date.parse(e.start_time) >= now - 7 * DAY &&
        Date.parse(e.start_time) < today.getTime() + 7 * DAY,
    );
    const due = inWeek.filter((e) => {
      const seen = people[e.uri];
      if (!seen) return true;
      return (
        Date.parse(e.end_time) < now &&
        seen.at < Date.parse(e.end_time) + 7 * DAY &&
        now - seen.at > RECHECK
      );
    });
    for (const e of due.slice(0, 10)) {
      if (!String(e.uri).startsWith(`${API}scheduled_events/`)) continue;
      const body = await get(`${String(e.uri)}/invitees?count=10`);
      const list = Array.isArray(body?.collection) ? body.collection : [];
      people[e.uri] = {
        at: now,
        names: list
          .map((p) => String(p.name || p.email || '').slice(0, 60))
          .filter(Boolean)
          .slice(0, 3),
        noShow: list
          .filter((p) => p.no_show)
          .map((p) => String(p.name || p.email || '').slice(0, 60)),
      };
    }
    // Keep only this window's events, so storage stays small.
    const kept = Object.fromEntries(
      Object.entries(people).filter(([uri]) => inWeek.some((e) => e.uri === uri)),
    );
    await dash.storage.set('people', kept);
    view = { active, cancelled, people: kept, today };
    render();
    $('updated').textContent =
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
    note.textContent = due.length > 10 ? 'Reading more invitees on the next refresh.' : '';
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Calendly (${String(err?.code ?? 'error')}).`;
  }
}

const time = (t) =>
  new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const date = (t) =>
  new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

function row(main, side, meta) {
  const li = document.createElement('li');
  for (const [cls, text] of [
    ['main', main],
    ['amount', side],
    ['meta', meta],
  ]) {
    const span = document.createElement('span');
    span.className = cls;
    if (cls !== 'amount') span.dataset.dashPrivate = '';
    span.textContent = text;
    li.append(span);
  }
  return li;
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('week').hidden = tab !== 'week';
  $('list').hidden = tab === 'week';
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!view) return;
  const { active, cancelled, people, today } = view;
  const now = Date.now();
  const end = today.getTime() + 7 * DAY;
  const upcoming = active.filter(
    (e) => Date.parse(e.end_time) >= now && Date.parse(e.start_time) < end,
  );
  const past = active.filter((e) => Date.parse(e.end_time) < now);
  const noShows = past.filter((e) => people[e.uri]?.noShow?.length);
  $('upcoming').textContent = String(upcoming.length);
  $('cancelled').textContent = String(cancelled.length);
  $('noshows').textContent = String(noShows.length);
  $('held').textContent = String(past.length - noShows.length);
  $('tab-cancelled').textContent = `Cancelled · ${String(cancelled.length)}`;
  $('tab-noshows').textContent = `No-shows · ${String(noShows.length)}`;

  // The week: one column per day from today.
  $('week').replaceChildren(
    ...Array.from({ length: 7 }, (_, i) => {
      const start = today.getTime() + i * DAY;
      const col = document.createElement('section');
      col.className = i === 0 ? 'day today' : 'day';
      const head = document.createElement('h4');
      head.textContent =
        i === 0
          ? 'Today'
          : new Date(start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
      col.append(head);
      for (const e of upcoming.filter(
        (x) => Date.parse(x.start_time) >= start && Date.parse(x.start_time) < start + DAY,
      )) {
        const slot = document.createElement('div');
        slot.className = 'slot';
        const t = document.createElement('b');
        t.textContent = time(Date.parse(e.start_time));
        const what = document.createElement('span');
        what.textContent = String(e.name || 'Meeting');
        what.dataset.dashPrivate = '';
        const who = document.createElement('span');
        who.textContent = people[e.uri]?.names?.join(', ') || ' ';
        who.dataset.dashPrivate = '';
        slot.append(t, what, who);
        col.append(slot);
      }
      const n = col.childElementCount - 1;
      col.setAttribute(
        'aria-label',
        `${head.textContent}: ${String(n)} ${n === 1 ? 'meeting' : 'meetings'}`,
      );
      return col;
    }),
  );

  let rows;
  let empty;
  if (tab === 'cancelled') {
    rows = [...cancelled]
      .reverse()
      .map((e) =>
        row(
          String(e.name || 'Meeting'),
          date(Date.parse(e.start_time)),
          `${e.cancellation?.canceler_type === 'host' ? 'You' : String(e.cancellation?.canceled_by || 'Invitee')} cancelled${e.cancellation?.reason ? `: ${String(e.cancellation.reason)}` : ''}`,
        ),
      );
    empty = 'No cancellations in the last 14 days.';
  } else if (tab === 'noshows') {
    rows = [...noShows]
      .reverse()
      .map((e) =>
        row(
          people[e.uri].noShow.join(', '),
          date(Date.parse(e.start_time)),
          `${String(e.name || 'Meeting')} at ${time(Date.parse(e.start_time))}`,
        ),
      );
    empty = 'No no-shows in the last 7 days.';
  } else {
    const types = new Map();
    for (const e of past) {
      const t = types.get(e.event_type) ?? { name: String(e.name || 'Meeting'), n: 0, minutes: 0 };
      t.n += 1;
      t.minutes += Math.max((Date.parse(e.end_time) - Date.parse(e.start_time)) / 60000, 0);
      types.set(e.event_type, t);
    }
    rows = [...types.values()]
      .sort((a, b) => b.n - a.n)
      .map((t) =>
        row(
          t.name,
          `${String(t.n)} held`,
          `${t.minutes < 120 ? `${String(Math.round(t.minutes))} min` : `${String(Math.round(t.minutes / 60))} h`} in total over 30 days`,
        ),
      );
    empty = 'No meetings in the last 30 days.';
  }
  if (rows.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = empty;
    rows = [li];
  }
  $('list').replaceChildren(...rows);
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(900, load);
