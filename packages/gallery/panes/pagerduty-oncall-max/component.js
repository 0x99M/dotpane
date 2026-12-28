// Every 5 minutes: open PagerDuty incidents (triggered or acknowledged), with an Acknowledge
// action; every hour: the on-call shifts of the next 7 days, drawn per escalation policy.
const API = 'https://api.pagerduty.com';
const HEADERS = {
  authorization: 'Token token={{secrets.PAGERDUTY_KEY}}',
  accept: 'application/vnd.pagerduty+json;version=2',
};
const WEEK = 7 * 86400000;

const msg = document.getElementById('msg');
const tabs = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('[data-tab]')]);
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric' });
const when = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
let tab = 'incidents';
let incidents = [];
let shifts = [];
let shiftsAt = 0;
let windowStart = Date.now();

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

function ago(time) {
  if (!Number.isFinite(time)) return '';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  return min < 1440 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} d ago`;
}

function why(err) {
  dash.log('PagerDuty call failed:', err.code ?? err);
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your PagerDuty API key in settings.';
  return err.code
    ? `Could not reach PagerDuty (${String(err.code)}).`
    : String(err.message ?? 'PagerDuty call failed.');
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (res.status === 401 || res.status === 403)
    throw new Error('PagerDuty did not accept the API key. Check it in settings.');
  if (!res.ok) throw new Error(`PagerDuty answered ${res.status}.`);
  return /** @type {Promise<any>} */ (res.json());
}

async function acknowledge(incident, button) {
  const email = String(dash.props.email ?? '').trim();
  if (!email.includes('@')) {
    button.textContent = 'Add your PagerDuty email in settings first';
    return;
  }
  if (button.dataset.armed !== 'true') {
    button.dataset.armed = 'true';
    button.textContent = `Click again to acknowledge #${String(incident.incident_number ?? '')}`;
    return;
  }
  button.disabled = true;
  button.textContent = 'Acknowledging…';
  try {
    const res = await dash.fetch(`${API}/incidents/${encodeURIComponent(String(incident.id))}`, {
      method: 'PUT',
      headers: { ...HEADERS, from: email, 'content-type': 'application/json' },
      body: JSON.stringify({ incident: { type: 'incident_reference', status: 'acknowledged' } }),
    });
    if (!res.ok) {
      button.disabled = false;
      button.dataset.armed = 'false';
      button.textContent = `Failed (${res.status}) · check the key and your email`;
      return;
    }
    await load();
  } catch (err) {
    button.disabled = false;
    button.dataset.armed = 'false';
    button.textContent = why(err);
  }
}

function renderIncidents() {
  const list = document.getElementById('view-incidents');
  if (incidents.length === 0)
    return list.replaceChildren(el('li', 'msg', 'No open incidents. Quiet shift.'));
  list.replaceChildren(
    ...incidents.map((i) => {
      const triggered = i.status === 'triggered';
      const li = el('li');
      const dot = el('span', 'dot');
      dot.dataset.tone = triggered ? 'bad' : 'warn';
      const chip = el(
        'span',
        'chip',
        `${triggered ? 'Triggered' : 'Acknowledged'} · ${i.urgency === 'high' ? 'High' : 'Low'}`,
      );
      chip.dataset.tone = triggered ? 'bad' : 'warn';
      li.append(
        dot,
        el(
          'span',
          'name',
          `#${String(i.incident_number ?? '')} ${String(i.title ?? i.summary ?? '')}`,
        ),
        chip,
      );
      const who = (Array.isArray(i.assignments) ? i.assignments : [])
        .map((a) => String(a?.assignee?.summary ?? ''))
        .filter(Boolean);
      const parts = [
        String(i.service?.summary ?? ''),
        ago(Date.parse(i.created_at)),
        who.length > 0 ? `assigned to ${who.join(', ')}` : '',
      ];
      li.append(el('span', 'sub', parts.filter(Boolean).join(' · ')));
      if (triggered) {
        const button = el('button', 'act', 'Acknowledge');
        button.type = 'button';
        button.addEventListener('click', () => void acknowledge(i, button));
        li.append(button);
      }
      return li;
    }),
  );
}

function renderWeek() {
  const view = document.getElementById('view-week');
  const all = dash.props.allLevels === true;
  const lanes = new Map();
  for (const s of shifts) {
    const level = Number(s.escalation_level) || 1;
    if (!all && level !== 1) continue;
    const key = `${String(s.escalation_policy?.id ?? '')}:${level}`;
    const lane = lanes.get(key) ?? {
      name: String(s.escalation_policy?.summary ?? 'Escalation policy'),
      level,
      shifts: [],
    };
    lane.shifts.push(s);
    lanes.set(key, lane);
  }
  const days = el('ol', 'days');
  for (let d = 0; d < 7; d += 1)
    days.append(el('li', '', weekday.format(windowStart + d * 86400000)));
  const sorted = [...lanes.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.level - b.level,
  );
  if (sorted.length === 0)
    return view.replaceChildren(el('p', 'msg', 'No on-call shifts in the next 7 days.'));
  view.replaceChildren(
    days,
    ...sorted.map((lane) => {
      const box = el('section', 'lane');
      box.append(el('h3', '', all ? `${lane.name} · level ${lane.level}` : lane.name));
      const bar = el('div', 'bar');
      bar.setAttribute('role', 'list');
      lane.shifts.sort((a, b) => (Date.parse(a.start) || 0) - (Date.parse(b.start) || 0));
      lane.shifts.forEach((s, n) => {
        const start = Math.max(
          Number.isFinite(Date.parse(s.start)) ? Date.parse(s.start) : windowStart,
          windowStart,
        );
        const end = Math.min(
          Number.isFinite(Date.parse(s.end)) ? Date.parse(s.end) : windowStart + WEEK,
          windowStart + WEEK,
        );
        if (end <= start) return;
        const name = String(s.user?.summary ?? 'Nobody');
        const block = el(
          'span',
          `shift${start <= Date.now() && Date.now() < end ? ' now' : n % 2 ? ' alt' : ''}`,
          name,
        );
        block.setAttribute('role', 'listitem');
        block.title = `${name}: ${when.format(start)} – ${when.format(end)}`;
        block.setAttribute('aria-label', block.title);
        block.style.left = `${(((start - windowStart) / WEEK) * 100).toFixed(2)}%`;
        block.style.width = `${(((end - start) / WEEK) * 100).toFixed(2)}%`;
        bar.append(block);
      });
      box.append(bar);
      return box;
    }),
  );
}

function render() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  document.getElementById('view-incidents').hidden = tab !== 'incidents';
  document.getElementById('view-week').hidden = tab !== 'week';
  const triggered = incidents.filter((i) => i.status === 'triggered').length;
  document.getElementById('count').textContent =
    `${triggered} triggered · ${incidents.length - triggered} acknowledged`;
  renderIncidents();
  renderWeek();
}

async function load() {
  msg.hidden = true;
  try {
    const open = await get(
      '/incidents?statuses[]=triggered&statuses[]=acknowledged&sort_by=created_at:desc&limit=25',
    );
    incidents = (Array.isArray(open.incidents) ? open.incidents : []).filter(Boolean);
    if (Date.now() - shiftsAt > 3600000) {
      windowStart = Date.now();
      const since = new Date(windowStart).toISOString();
      const until = new Date(windowStart + WEEK).toISOString();
      const week = await get(
        `/oncalls?since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}&limit=100`,
      );
      shifts = (Array.isArray(week.oncalls) ? week.oncalls : []).filter(Boolean);
      shiftsAt = Date.now();
    }
    render();
  } catch (err) {
    show(why(err));
  }
}

for (const b of tabs)
  b.addEventListener('click', () => {
    tab = b.dataset.tab ?? 'incidents';
    render();
  });

dash.refresh(300, load);
dash.onProps(load);
