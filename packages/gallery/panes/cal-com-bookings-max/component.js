// Your Cal.com week every 15 minutes: the next 7 days as columns, 30-day stats (held, cancelled,
// no-shows, per event type) and a Manage tab that cancels or reschedules a booking.
const $ = (id) => document.getElementById(id);
const note = $('note');
const API = 'https://api.cal.com/v2/bookings';
const AUTH = { authorization: 'Bearer {{secrets.CAL_KEY}}' };
const DAY = 86_400_000;
const TABS = ['week', 'manage', 'types'];
let tab = 'week';
let view = null;

class Answer extends Error {}

async function call(url, version, init = {}) {
  const res = await dash.fetch(url, {
    ...init,
    headers: { ...AUTH, 'cal-api-version': version, 'content-type': 'application/json' },
  });
  if (!res.ok) {
    let detail;
    try {
      detail = String(/** @type {any} */ (await res.json())?.error?.message ?? '').slice(0, 120);
    } catch {
      detail = '';
    }
    throw new Answer(
      `Cal.com answered ${String(res.status)}${res.status === 401 ? ' — check the API key' : detail ? `: ${detail}` : ''}.`,
    );
  }
  return /** @type {Promise<any>} */ (res.json());
}

const list = async (query) => {
  const body = await call(
    `${API}?${new URLSearchParams({ ...query, limit: '100' })}`,
    '2026-05-01',
  );
  return (Array.isArray(body?.data) ? body.data : []).filter((b) => b && b.start);
};

async function load() {
  const now = Date.now();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  try {
    const upcoming = await list({
      status: 'upcoming',
      afterStart: new Date(today).toISOString(),
      beforeEnd: new Date(today.getTime() + 7 * DAY).toISOString(),
      sortStart: 'asc',
    });
    const past = await list({
      status: 'past',
      afterStart: new Date(now - 30 * DAY).toISOString(),
      sortStart: 'desc',
    });
    const cancelled = await list({
      status: 'cancelled',
      afterStart: new Date(now - 30 * DAY).toISOString(),
      sortStart: 'desc',
    });
    view = { upcoming, past, cancelled, today };
    render();
    $('updated').textContent =
      `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Cal.com (${String(err?.code ?? 'error')}).`;
  }
}

const time = (t) =>
  new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const date = (t) =>
  new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const people = (b) =>
  (Array.isArray(b.attendees) ? b.attendees : [])
    .map((a) => String(a.name || a.email || ''))
    .filter(Boolean);

const priv = (node) => {
  node.dataset.dashPrivate = '';
  return node;
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (['main', 'meta'].includes(cls)) node.dataset.dashPrivate = '';
  if (text !== undefined) node.textContent = text;
  return node;
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('week').hidden = tab !== 'week';
  $('list').hidden = tab === 'week';
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!view) return;
  const { upcoming, past, cancelled, today } = view;
  const noShows = past.filter((b) => (b.attendees ?? []).some((a) => a.absent) || b.absentHost);
  $('upcoming').textContent = String(upcoming.length);
  $('held').textContent = String(past.length - noShows.length);
  $('cancelled').textContent = String(cancelled.length);
  $('noshows').textContent = String(noShows.length);
  note.textContent =
    past.length + cancelled.length >= 200
      ? 'Busy month: stats count the first 100 of each.'
      : 'Stats cover the last 30 days.';

  $('week').replaceChildren(
    ...Array.from({ length: 7 }, (_, i) => {
      const start = today.getTime() + i * DAY;
      const col = el('section', i === 0 ? 'day today' : 'day');
      const head = el(
        'h4',
        '',
        i === 0
          ? 'Today'
          : new Date(start).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }),
      );
      col.append(head);
      const mine = upcoming.filter(
        (b) => Date.parse(b.start) >= start && Date.parse(b.start) < start + DAY,
      );
      for (const b of mine) {
        const slot = el('div', 'slot');
        slot.append(
          el('b', '', time(Date.parse(b.start))),
          priv(el('span', '', String(b.title || 'Booking'))),
          priv(el('span', '', people(b).join(', ') || ' ')),
        );
        col.append(slot);
      }
      col.setAttribute(
        'aria-label',
        `${head.textContent}: ${String(mine.length)} ${mine.length === 1 ? 'booking' : 'bookings'}`,
      );
      return col;
    }),
  );

  let rows;
  if (tab === 'manage') rows = upcoming.map(manageRow);
  else {
    const types = new Map();
    for (const b of past) {
      const key = String(b.eventType?.slug || b.eventTypeId || 'other');
      const t = types.get(key) ?? { n: 0, absent: 0 };
      t.n += 1;
      if (noShows.includes(b)) t.absent += 1;
      types.set(key, t);
    }
    for (const b of cancelled) {
      const key = String(b.eventType?.slug || b.eventTypeId || 'other');
      const t = types.get(key) ?? { n: 0, absent: 0 };
      t.cancelled = (t.cancelled ?? 0) + 1;
      types.set(key, t);
    }
    rows = [...types]
      .sort((a, b) => b[1].n - a[1].n)
      .map(([slug, t]) => {
        const li = el('li');
        li.append(
          el('span', 'main', slug),
          el('span', 'amount', `${String(t.n - t.absent)} held`),
          el(
            'span',
            'meta',
            `${String(t.cancelled ?? 0)} cancelled · ${String(t.absent)} no-shows · 30 days`,
          ),
        );
        return li;
      });
  }
  if (rows.length === 0)
    rows = [
      el(
        'li',
        'empty',
        tab === 'manage' ? 'No bookings in the next 7 days.' : 'No bookings in the last 30 days.',
      ),
    ];
  $('list').replaceChildren(...rows);
}

function manageRow(b) {
  const li = el('li');
  li.append(
    el('span', 'main', String(b.title || 'Booking')),
    el('span', 'amount', `${date(Date.parse(b.start))} ${time(Date.parse(b.start))}`),
    el('span', 'meta', people(b).join(', ') || ' '),
  );
  const actions = el('div', 'actions');
  const idle = () => {
    const cancel = el('button', '', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => confirmCancel());
    const move = el('button', '', 'Reschedule');
    move.type = 'button';
    move.addEventListener('click', () => pickTime());
    actions.replaceChildren(cancel, move);
  };
  const confirmCancel = () => {
    const reason = el('input');
    reason.placeholder = 'Reason (optional)';
    reason.maxLength = 200;
    reason.setAttribute('aria-label', 'Reason for cancelling');
    const yes = el('button', 'go', 'Cancel booking');
    yes.type = 'button';
    yes.addEventListener(
      'click',
      () =>
        void act(b, 'cancel', { cancellationReason: reason.value.trim() || 'Cancelled by host' }),
    );
    const no = el('button', '', 'Keep');
    no.type = 'button';
    no.addEventListener('click', idle);
    actions.replaceChildren(reason, yes, no);
  };
  const pickTime = () => {
    const input = el('input');
    input.type = 'datetime-local';
    input.setAttribute('aria-label', 'New start time');
    const start = new Date(Date.parse(b.start));
    input.value = new Date(start.getTime() - start.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    const go = el('button', 'go', 'Move');
    go.type = 'button';
    go.addEventListener('click', () => {
      const when = new Date(input.value);
      if (Number.isNaN(when.getTime()) || when.getTime() < Date.now()) {
        note.textContent = 'Pick a time in the future.';
        return;
      }
      void act(b, 'reschedule', {
        start: when.toISOString(),
        reschedulingReason: 'Rescheduled by host',
      });
    });
    const no = el('button', '', 'Back');
    no.type = 'button';
    no.addEventListener('click', idle);
    actions.replaceChildren(input, go, no);
  };
  idle();
  li.append(actions);
  return li;
}

async function act(b, action, body) {
  const uid = String(b.uid ?? '');
  if (!/^[A-Za-z0-9_-]+$/u.test(uid)) return;
  note.textContent = action === 'cancel' ? 'Cancelling…' : 'Rescheduling…';
  try {
    await call(`${API}/${uid}/${action}`, '2026-02-25', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    await load();
    note.textContent =
      action === 'cancel'
        ? `Cancelled ${String(b.title || 'the booking')}.`
        : `Moved ${String(b.title || 'the booking')}.`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Cal.com (${String(err?.code ?? 'error')}).`;
  }
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(900, load);
