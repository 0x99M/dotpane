// All your Jotform forms at once every 15 minutes: unread and recent counts, submissions per form
// and per day for 30 days, and an inbox where you mark submissions read or flag them.
const $ = (id) => document.getElementById(id);
const note = $('note');
const HOSTS = ['api.jotform.com', 'eu-api.jotform.com', 'hipaa-api.jotform.com'];
const SUB_ID = /^\d{1,24}$/u;
const SKIP = /control_(head|button|text|image|divider|pagebreak|collapse|captcha|widget)$/u;
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const TABS = ['inbox', 'forms', 'days'];
let tab = 'inbox';
let view = null;

class Answer extends Error {}

function host() {
  return HOSTS.includes(String(dash.props.host)) ? String(dash.props.host) : HOSTS[0];
}

async function call(path, init = {}) {
  const res = await dash.fetch(`https://${host()}/${path}`, {
    ...init,
    headers: {
      apikey: '{{secrets.JOTFORM_KEY}}',
      ...(init.body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
    },
  });
  if (!res.ok)
    throw new Answer(
      `Jotform answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key, its access and the API host' : res.status === 429 ? ' — the daily API limit is used up' : ''}.`,
    );
  /** @type {any} */
  const body = await res.json();
  return body?.content;
}

/** Jotform times are "YYYY-MM-DD HH:MM:SS" in the account's time zone; read as local time. */
function when(text) {
  return Date.parse(String(text ?? '').replace(' ', 'T'));
}

function stamp(t) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${String(d.getFullYear())}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
}

function preview(answers) {
  const out = [];
  const list = Object.values(answers && typeof answers === 'object' ? answers : {})
    .filter((a) => a && !SKIP.test(String(a.type)))
    .sort((a, b) => Number(a.order) - Number(b.order));
  for (const a of list) {
    if (typeof a.prettyFormat === 'string' && a.prettyFormat.trim())
      out.push(a.prettyFormat.trim());
    else if (typeof a.answer === 'string' && a.answer.trim()) out.push(a.answer.trim());
    else if (Array.isArray(a.answer) && a.answer.length) out.push(a.answer.map(String).join(', '));
  }
  return out;
}

async function load() {
  try {
    const formsBody = await call('user/forms?limit=200&orderby=updated_at');
    const forms = (Array.isArray(formsBody) ? formsBody : []).filter(
      (f) => f && f.status !== 'DELETED',
    );
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const from = start.getTime() - 29 * DAY;
    const filter = encodeURIComponent(JSON.stringify({ 'created_at:gt': stamp(from) }));
    const subsBody = await call(`user/submissions?limit=1000&orderby=created_at&filter=${filter}`);
    const subs = (Array.isArray(subsBody) ? subsBody : [])
      .filter((s) => s && s.status !== 'DELETED')
      .sort((a, b) => when(b.created_at) - when(a.created_at));
    view = { forms, subs, today: start.getTime() };
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Jotform (${String(err?.code ?? 'error')}).`;
  }
}

/** Marks a value that is private to the user, so a shared picture can blur it. */
function priv(node) {
  node.dataset.dashPrivate = '';
  return node;
}

function span(cls, text) {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('days').hidden = tab !== 'days';
  $('list').hidden = tab === 'days';
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!view) return;
  const { forms, subs, today } = view;
  const fmt = new Intl.NumberFormat();
  const titles = new Map(forms.map((f) => [String(f.id), String(f.title || 'Untitled form')]));
  const days = Array.from({ length: 30 }, () => 0);
  const perForm = new Map();
  for (const s of subs) {
    const d = new Date(when(s.created_at));
    d.setHours(0, 0, 0, 0);
    const i = 29 - Math.round((today - d.getTime()) / DAY);
    if (i >= 0 && i < 30) days[i] += 1;
    perForm.set(String(s.form_id), (perForm.get(String(s.form_id)) ?? 0) + 1);
  }
  const plus = subs.length >= 1000 ? '+' : '';
  $('count').textContent = `${String(forms.length)} forms`;
  $('unread').textContent = fmt.format(forms.reduce((s, f) => s + (Number(f.new) || 0), 0));
  $('today').textContent = fmt.format(days[29]);
  $('week').textContent = fmt.format(days.slice(23).reduce((s, v) => s + v, 0));
  $('month').textContent = `${fmt.format(subs.length)}${plus}`;

  if (tab === 'days') {
    const top = Math.max(1, ...days);
    $('chart').replaceChildren(
      ...days.map((v, i) => {
        const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
        const h = v > 0 ? Math.max(2, (v / top) * 98) : 1;
        rect.setAttribute('x', String(i * 10 + 1));
        rect.setAttribute('y', String(100 - h));
        rect.setAttribute('width', '8');
        rect.setAttribute('height', String(h));
        if (i === 29) rect.setAttribute('class', 'hi');
        return rect;
      }),
    );
    const best = days.indexOf(Math.max(...days));
    $('from').textContent = new Date(today - 29 * DAY).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    });
    $('best').textContent = subs.length
      ? `Busiest: ${new Date(today - (29 - best) * DAY).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })} · ${String(days[best])}`
      : 'No submissions in 30 days';
  } else {
    let rows;
    if (tab === 'forms') {
      const sorted = [...forms].sort(
        (a, b) => (perForm.get(String(b.id)) ?? 0) - (perForm.get(String(a.id)) ?? 0),
      );
      const top = Math.max(1, ...sorted.map((f) => perForm.get(String(f.id)) ?? 0));
      rows = sorted.slice(0, 100).map((f) => {
        const n = perForm.get(String(f.id)) ?? 0;
        const li = document.createElement('li');
        const fill = span('fill', '');
        fill.style.width = `${String(Math.max(n ? 2 : 0, (n / top) * 100))}%`;
        const last = when(f.last_submission);
        li.append(
          priv(
            span(
              'main',
              `${String(f.title || 'Untitled form')}${f.status === 'DISABLED' ? ' (off)' : ''}`,
            ),
          ),
          priv(span('amount', `${fmt.format(n)} in 30 days`)),
          fill,
          span(
            'meta',
            `${fmt.format(Number(f.count) || 0)} in total · ${fmt.format(Number(f.new) || 0)} unread${Number.isFinite(last) ? ` · last ${new Date(last).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}`,
          ),
        );
        return li;
      });
    } else {
      rows = subs.slice(0, 40).map((s) => inboxRow(s, titles));
    }
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = tab === 'forms' ? 'No forms yet.' : 'No submissions in the last 30 days.';
      rows = [li];
    }
    $('list').replaceChildren(...rows);
  }
  note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function inboxRow(s, titles) {
  const li = document.createElement('li');
  const texts = preview(s.answers);
  const main = priv(span('main', ''));
  if (String(s.new) === '1') {
    const dot = span('dot', '');
    dot.setAttribute('aria-label', 'Unread');
    main.append(dot);
  }
  main.append(texts[0] ?? 'No answers shown');
  const t = when(s.created_at);
  const meta = priv(
    span('meta', [titles.get(String(s.form_id)) ?? 'Form', ...texts.slice(1, 3)].join(' · ')),
  );
  if (String(s.flag) === '1') meta.append(span('flag', 'flagged'));
  li.append(
    main,
    span(
      'amount',
      Number.isFinite(t)
        ? new Date(t).toLocaleString(undefined, {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          })
        : '',
    ),
    meta,
  );
  if (!SUB_ID.test(String(s.id))) return li;
  const act = document.createElement('div');
  act.className = 'act';
  if (String(s.new) === '1')
    act.append(button('Mark read', 'go', (b) => void edit(s, 'new', '0', b, 'Marked as read.')));
  const flagged = String(s.flag) === '1';
  act.append(
    button(
      flagged ? 'Unflag' : 'Flag',
      '',
      (b) => void edit(s, 'flag', flagged ? '0' : '1', b, flagged ? 'Flag removed.' : 'Flagged.'),
    ),
  );
  li.append(act);
  return li;
}

function button(text, cls, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `small ${cls}`;
  b.textContent = text;
  b.addEventListener('click', () => onClick(b));
  return b;
}

async function edit(s, field, value, b, done) {
  b.disabled = true;
  try {
    await call(`submission/${String(s.id)}`, {
      method: 'POST',
      body: `${encodeURIComponent(`submission[${field}]`)}=${value}`,
    });
    s[field] = value;
    const form = view?.forms.find((f) => String(f.id) === String(s.form_id));
    if (form && field === 'new') form.new = String(Math.max(0, (Number(form.new) || 0) - 1));
    render();
    note.textContent = done;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Jotform (${String(err?.code ?? 'error')}).`;
    b.disabled = false;
  }
}

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(900, load);
dash.onProps(() => void load());
