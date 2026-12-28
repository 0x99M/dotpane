// Shows the status of every London Underground line (TfL Unified API, your free app key),
// problems first, with TfL's reason shown when a line is clicked.
const COLOURS = {
  bakerloo: '#b36305',
  central: '#e32017',
  circle: '#ffd300',
  district: '#00782a',
  'hammersmith-city': '#f3a9bb',
  jubilee: '#a0a5a9',
  metropolitan: '#9b0056',
  northern: '#000000',
  piccadilly: '#003688',
  victoria: '#0098d4',
  'waterloo-city': '#95cdba',
};
// Severity 10 is Good Service, 18 No Issues, 19 Information, 20 Service Closed (at night).
const CALM = new Set([10, 18, 19, 20]);
const linesEl = document.getElementById('lines');
const note = document.getElementById('note');
let open = '';
let lines = [];

function worst(line) {
  const statuses = Array.isArray(line?.lineStatuses) ? line.lineStatuses : [];
  return statuses.reduce(
    (a, s) => {
      const sev = Number(s?.statusSeverity);
      const bad = Number.isFinite(sev) && !CALM.has(sev);
      return bad && (!a.bad || sev < a.sev) ? { sev, bad, text: s.statusSeverityDescription } : a;
    },
    {
      sev: Number(statuses[0]?.statusSeverity ?? 10),
      bad: false,
      text: statuses[0]?.statusSeverityDescription ?? 'No report',
    },
  );
}

function reasons(line) {
  const statuses = Array.isArray(line?.lineStatuses) ? line.lineStatuses : [];
  const texts = statuses.map((s) => String(s?.reason ?? '').trim()).filter(Boolean);
  return [...new Set(texts)].join('\n\n');
}

async function load() {
  try {
    const res = await dash.fetch(
      'https://api.tfl.gov.uk/Line/Mode/tube/Status?app_key={{secrets.TFL_APP_KEY}}',
      { cache: 120 },
    );
    // TfL answers a wrong key with 429 "Invalid app_key is provided."
    const badKey = res.status === 429 && /app_key/i.test(await res.text());
    if (res.status === 401 || res.status === 403 || badKey) {
      note.textContent = 'TfL refused the key — check it in settings.';
      return;
    }
    if (res.status === 429) {
      note.textContent = 'TfL rate limit reached. Trying again in 5 minutes.';
      return;
    }
    if (!res.ok) {
      note.textContent = `TfL answered ${res.status}. Trying again in 5 minutes.`;
      return;
    }
    /** @type {any} */
    const json = await res.json();
    lines = (Array.isArray(json) ? json : [])
      .map((line, i) => ({
        id: String(line?.id ?? ''),
        name: String(line?.name ?? line?.id ?? 'Line'),
        status: worst(line),
        reason: reasons(line),
        i,
      }))
      .filter((l) => l.id)
      .sort((a, b) =>
        a.status.bad === b.status.bad
          ? a.status.bad
            ? a.status.sev - b.status.sev
            : a.i - b.i
          : a.status.bad
            ? -1
            : 1,
      );
    note.textContent = lines.length === 0 ? 'TfL sent no lines.' : '';
    render();
  } catch (err) {
    dash.log('TfL call failed:', err?.code ?? err);
    note.textContent = 'Could not reach TfL.';
  }
}

function render() {
  const bad = lines.filter((l) => l.status.bad).length;
  const closed = lines.length > 0 && lines.every((l) => l.status.sev === 20);
  document.getElementById('summary').textContent = closed
    ? 'Closed for the night'
    : bad === 0
      ? 'Good service'
      : `${bad} with problems`;
  linesEl.replaceChildren(
    ...lines.map((l) => {
      const li = document.createElement('li');
      const row = document.createElement(l.reason ? 'button' : 'div');
      row.className = 'line';
      if (row instanceof HTMLButtonElement) {
        row.type = 'button';
        row.setAttribute('aria-expanded', String(open === l.id));
        row.addEventListener('click', () => {
          open = open === l.id ? '' : l.id;
          render();
        });
      }
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = COLOURS[l.id] ?? '#1a1c1f';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = l.name;
      const status = document.createElement('span');
      status.className = l.status.bad ? 'status bad' : 'status';
      status.textContent = String(l.status.text);
      row.append(swatch, name, status);
      if (open === l.id && l.reason) {
        const reason = document.createElement('span');
        reason.className = 'reason';
        reason.textContent = l.reason;
        row.append(reason);
      }
      li.append(row);
      return li;
    }),
  );
}

dash.refresh(300, load);
