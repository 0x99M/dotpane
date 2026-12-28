// Your upcoming Cal.com bookings every 10 minutes: when, the title, the attendees and where,
// from one call to Cal.com's v2 bookings API.
const list = document.getElementById('list');
const note = document.getElementById('note');
const next = document.getElementById('next');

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

function where(b) {
  const loc = String(b.meetingUrl || b.location || '');
  if (/^https:\/\/([a-z0-9-]+\.)*zoom\.us\//u.test(loc)) return 'Zoom';
  if (loc.startsWith('https://meet.google.com/')) return 'Google Meet';
  if (loc.startsWith('https://teams.microsoft.com/')) return 'Microsoft Teams';
  if (/^https:\/\/app\.cal\.com\/video\//u.test(loc) || loc.startsWith('integrations:daily'))
    return 'Cal Video';
  return loc.startsWith('integrations:') ? '' : loc.slice(0, 60);
}

async function load() {
  const count = Math.min(Math.max(Math.round(Number(dash.props.count) || 8), 1), 20);
  try {
    const res = await dash.fetch(
      `https://api.cal.com/v2/bookings?status=upcoming&sortStart=asc&limit=${String(count)}`,
      {
        headers: { authorization: 'Bearer {{secrets.CAL_KEY}}', 'cal-api-version': '2026-05-01' },
      },
    );
    if (!res.ok) {
      note.textContent = `Cal.com answered ${String(res.status)}${res.status === 401 ? ' — check the API key' : ''}.`;
      return;
    }
    const body = /** @type {any} */ (await res.json());
    const bookings = (Array.isArray(body?.data) ? body.data : [])
      .filter((b) => b && b.start)
      .slice(0, count);
    if (bookings.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No upcoming bookings.';
      list.replaceChildren(li);
      next.textContent = '';
    } else {
      next.textContent = `Next ${until(Date.parse(bookings[0].start))}`;
      list.replaceChildren(
        ...bookings.map((b) => {
          const start = new Date(Date.parse(b.start));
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
          const title = document.createElement('span');
          title.dataset.dashPrivate = '';
          title.className = 'main';
          title.textContent = String(b.title || 'Booking');
          const badge = document.createElement('span');
          if (b.status === 'pending' || b.status === 'awaiting_host') {
            badge.className = 'tag';
            badge.textContent = 'Needs confirming';
          } else if (start.getTime() - Date.now() < 3_600_000) {
            badge.className = 'soon';
            badge.textContent = until(start.getTime());
          }
          const meta = document.createElement('span');
          meta.dataset.dashPrivate = '';
          meta.className = 'meta';
          const people = (Array.isArray(b.attendees) ? b.attendees : [])
            .map((a) => a.name || a.email)
            .filter(Boolean);
          const who =
            people.length > 1
              ? `${String(people[0])} +${String(people.length - 1)}`
              : String(people[0] ?? '');
          meta.textContent = [who, where(b)].filter(Boolean).join(' · ') || ' ';
          li.append(when, title, badge, meta);
          return li;
        }),
      );
    }
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent = `Couldn't reach Cal.com (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
dash.onProps(load);
