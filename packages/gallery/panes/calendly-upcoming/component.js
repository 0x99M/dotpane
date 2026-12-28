// Your next Calendly meetings every 10 minutes: when, the event, the invitee and where. Each
// event's invitee is read once and remembered, so a refresh is usually a single call.
const list = document.getElementById('list');
const note = document.getElementById('note');
const next = document.getElementById('next');
const API = 'https://api.calendly.com/';
const HEADERS = { authorization: 'Bearer {{secrets.CALENDLY_TOKEN}}' };
const PLACES = {
  physical: 'In person',
  outbound_call: 'Phone call',
  inbound_call: 'Phone call',
  google_conference: 'Google Meet',
  zoom: 'Zoom',
  gotomeeting: 'GoToMeeting',
  microsoft_teams_conference: 'Microsoft Teams',
  webex_conference: 'Webex',
  ask_invitee: 'Invitee’s choice',
  custom: 'Custom location',
};
const invitees = new Map();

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

const place = (loc) =>
  loc?.type === 'physical' && loc.location ? String(loc.location) : (PLACES[loc?.type] ?? '');

function until(time) {
  const min = Math.round((time - Date.now()) / 60000);
  if (min <= 0) return 'now';
  if (min < 60) return `in ${String(min)} min`;
  return min < 1440
    ? `in ${String(Math.round(min / 60))} h`
    : `in ${String(Math.round(min / 1440))} d`;
}

function dayLabel(date) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return date.toLocaleDateString(
    undefined,
    diff < 7 ? { weekday: 'short' } : { day: 'numeric', month: 'short' },
  );
}

async function load() {
  const count = Math.min(Math.max(Math.round(Number(dash.props.count) || 8), 1), 20);
  try {
    const user = await userUri();
    const query = new URLSearchParams({
      user,
      status: 'active',
      min_start_time: new Date().toISOString(),
      sort: 'start_time:asc',
      count: String(count),
    });
    const body = await get(`${API}scheduled_events?${query}`);
    const events = Array.isArray(body?.collection) ? body.collection : [];
    for (const e of events.slice(0, 10)) {
      const uri = String(e.uri ?? '');
      if (invitees.has(uri) || !uri.startsWith(`${API}scheduled_events/`)) continue;
      const people = await get(`${uri}/invitees?status=active&count=5`);
      const names = (people?.collection ?? []).map((p) => p.name || p.email).filter(Boolean);
      invitees.set(
        uri,
        names.length > 1
          ? `${String(names[0])} +${String(names.length - 1)}`
          : String(names[0] ?? ''),
      );
    }
    render(events);
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Calendly (${String(err?.code ?? 'error')}).`;
  }
}

function render(events) {
  if (events.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Nothing scheduled.';
    list.replaceChildren(li);
    next.textContent = '';
  } else {
    next.textContent = `Next ${until(Date.parse(events[0].start_time))}`;
    list.replaceChildren(
      ...events.map((e) => {
        const start = new Date(Date.parse(e.start_time));
        const li = document.createElement('li');
        const when = document.createElement('span');
        when.className = 'when';
        when.textContent = start.toLocaleTimeString(undefined, {
          hour: '2-digit',
          minute: '2-digit',
        });
        const day = document.createElement('small');
        day.textContent = dayLabel(start);
        when.append(day);
        const name = document.createElement('span');
        name.className = 'main';
        name.dataset.dashPrivate = '';
        name.textContent = String(e.name || 'Meeting');
        const soon = document.createElement('span');
        const min = (start.getTime() - Date.now()) / 60000;
        if (min < 60) {
          soon.className = 'soon';
          soon.textContent = until(start.getTime());
        }
        const meta = document.createElement('span');
        meta.className = 'meta';
        meta.dataset.dashPrivate = '';
        meta.textContent =
          [invitees.get(e.uri), place(e.location)].filter(Boolean).join(' · ') || ' ';
        li.append(when, name, soon, meta);
        return li;
      }),
    );
  }
  note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

dash.refresh(600, load);
dash.onProps(load);
