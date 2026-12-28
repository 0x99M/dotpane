// Typeform insights for one of your forms (switch in the header): responses per day for 30 days,
// a chart of answers for every choice, yes/no, rating and number question, and the latest responses.
const $ = (id) => document.getElementById(id);
const note = $('note');
const HOSTS = ['api.typeform.com', 'api.eu.typeform.com', 'api.typeform.eu'];
const FORM_ID = /^[A-Za-z0-9]{1,32}$/u;
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const TABS = ['trend', 'answers', 'latest'];
const CHART_TYPES = [
  'multiple_choice',
  'picture_choice',
  'dropdown',
  'yes_no',
  'legal',
  'rating',
  'opinion_scale',
  'nps',
  'number',
  'ranking',
];
let tab = 'trend';
let forms = null;
let formsKey = '';
let formsAt = 0;
let current = '';
const defs = new Map();
let data = null;

class Answer extends Error {}

async function get(path) {
  const host = HOSTS.includes(String(dash.props.host)) ? String(dash.props.host) : HOSTS[0];
  const res = await dash.fetch(`https://${host}/${path}`, {
    headers: { authorization: 'Bearer {{secrets.TYPEFORM_TOKEN}}' },
  });
  if (!res.ok)
    throw new Answer(
      res.status === 404
        ? 'Typeform answered 404 — check the form IDs and API host.'
        : `Typeform answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the token and its scopes' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

/** Fields of a form, with the questions inside groups flattened. */
function flatten(fields, out = []) {
  for (const f of Array.isArray(fields) ? fields : []) {
    if (f?.type === 'group' || f?.type === 'inline_group') flatten(f.properties?.fields, out);
    else if (f?.id) out.push(f);
  }
  return out;
}

/** The labels or number an answer counts toward. */
function values(a) {
  switch (a?.type) {
    case 'choice':
      return [a.choice?.label ?? a.choice?.other ?? 'Other'];
    case 'choices':
      return [...(a.choices?.labels ?? []), ...(a.choices?.other ? ['Other'] : [])];
    case 'boolean':
      return [a.boolean ? 'Yes' : 'No'];
    case 'number':
      return Number.isFinite(a.number) ? [a.number] : [];
    default:
      return [];
  }
}

function preview(a) {
  if (a?.type === 'text') return a.text;
  if (a?.type === 'email') return a.email;
  if (a?.type === 'url') return a.url;
  if (a?.type === 'phone_number') return a.phone_number;
  if (a?.type === 'date') return String(a.date ?? '').slice(0, 10);
  const v = values(a);
  return v.length ? v.join(', ') : '';
}

async function loadForms() {
  const key = `${String(dash.props.host)}/${JSON.stringify(dash.props.forms ?? [])}`;
  if (forms && formsKey === key && Date.now() - formsAt < 3_600_000) return;
  const body = await get('forms?page_size=50&sort_by=last_updated_at&order_by=desc');
  const all = (Array.isArray(body?.items) ? body.items : [])
    .filter((f) => FORM_ID.test(String(f?.id)))
    .map((f) => ({ id: String(f.id), title: String(f.title || 'Untitled form') }));
  const wanted = (Array.isArray(dash.props.forms) ? dash.props.forms : [])
    .map((s) => String(s).trim())
    .filter((s) => FORM_ID.test(s));
  forms = wanted.length
    ? wanted.map((id) => all.find((f) => f.id === id) ?? { id, title: id })
    : all.slice(0, 10);
  formsKey = key;
  formsAt = Date.now();
  if (!forms.some((f) => f.id === current)) current = forms[0]?.id ?? '';
  const select = /** @type {HTMLSelectElement} */ ($('form'));
  select.replaceChildren(
    ...forms.map((f) => {
      const o = document.createElement('option');
      o.value = f.id;
      o.textContent = f.title;
      o.selected = f.id === current;
      return o;
    }),
  );
}

async function load() {
  try {
    await loadForms();
    if (!current) {
      note.textContent = 'No forms in this Typeform account yet.';
      return;
    }
    const id = current;
    const def = defs.get(id);
    if (!def || Date.now() - def.at > 3_600_000) {
      const body = await get(`forms/${id}`);
      defs.set(id, { at: Date.now(), fields: flatten(body?.fields) });
    }
    const since = Math.floor((Date.now() - 30 * DAY) / 1000);
    const body = await get(
      `forms/${id}/responses?page_size=1000&since=${String(since)}&sort=submitted_at,desc`,
    );
    if (id !== current) return;
    data = {
      items: Array.isArray(body?.items) ? body.items : [],
      total: Number(body?.total_items) || 0,
    };
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Typeform (${String(err?.code ?? 'error')}).`;
  }
}

function span(cls, text, hide = cls !== 'fill') {
  const el = document.createElement('span');
  el.className = cls;
  if (hide) el.dataset.dashPrivate = '';
  el.textContent = text;
  return el;
}

function duration(ms) {
  if (!Number.isFinite(ms)) return '–';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${String(s)} s` : `${String(Math.floor(s / 60))} min ${String(s % 60)} s`;
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('trend').hidden = tab !== 'trend';
  $('list').hidden = tab === 'trend';
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!data) return;
  const { items, total } = data;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const days = Array.from({ length: 30 }, () => 0);
  for (const r of items) {
    const d = new Date(r.submitted_at);
    d.setHours(0, 0, 0, 0);
    const i = 29 - Math.round((today - d.getTime()) / DAY);
    if (i >= 0 && i < 30) days[i] += 1;
  }
  const times = items
    .map((r) => Date.parse(r.submitted_at) - Date.parse(r.landed_at))
    .filter((t) => Number.isFinite(t) && t >= 0)
    .sort((a, b) => a - b);
  const fmt = new Intl.NumberFormat();
  $('count').textContent = items.length < total ? `newest ${fmt.format(items.length)} read` : '';
  $('month').textContent = fmt.format(total);
  $('week').textContent = fmt.format(days.slice(23).reduce((s, v) => s + v, 0));
  $('today').textContent = fmt.format(days[29]);
  $('time').textContent = times.length ? duration(times[Math.floor(times.length / 2)]) : '–';

  if (tab === 'trend') {
    const top = Math.max(1, ...days);
    const w = 300 / 30;
    $('chart').replaceChildren(
      ...days.map((v, i) => {
        const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
        const h = v > 0 ? Math.max(2, (v / top) * 98) : 1;
        rect.setAttribute('x', String(i * w + 1));
        rect.setAttribute('y', String(100 - h));
        rect.setAttribute('width', String(w - 2));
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
    $('best').textContent = total
      ? `Busiest: ${new Date(today - (29 - best) * DAY).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })} · ${String(days[best])}`
      : 'No responses in 30 days';
  } else {
    const rows = tab === 'answers' ? answerRows(items) : latestRows(items);
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent =
        tab === 'answers'
          ? 'No choice, yes/no, rating or number questions answered yet.'
          : 'No responses in the last 30 days.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
  }
  note.textContent = `Completed responses, last 30 days · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function answerRows(items) {
  const fields = (defs.get(current)?.fields ?? []).filter((f) => CHART_TYPES.includes(f.type));
  const rows = [];
  for (const f of fields) {
    const counts = new Map();
    const numbers = [];
    let n = 0;
    for (const r of items) {
      const a = (Array.isArray(r.answers) ? r.answers : []).find((x) => x?.field?.id === f.id);
      if (!a) continue;
      n += 1;
      for (const v of values(a)) {
        if (typeof v === 'number') numbers.push(v);
        counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
      }
    }
    if (n === 0) continue;
    const li = document.createElement('li');
    li.className = 'question';
    const h = document.createElement('h3');
    h.dataset.dashPrivate = '';
    const avg = numbers.length
      ? ` · average ${(numbers.reduce((s, v) => s + v, 0) / numbers.length).toFixed(1)}`
      : '';
    h.textContent = `${String(f.title || 'Question')} (${String(n)} answers${avg})`;
    li.append(h);
    let entries = [...counts.entries()];
    entries = numbers.length
      ? entries.sort((a, b) => Number(a[0]) - Number(b[0]))
      : entries.sort((a, b) => b[1] - a[1]);
    const top = Math.max(1, ...entries.map((e) => e[1]));
    for (const [label, count] of entries.slice(0, 11)) {
      const opt = document.createElement('div');
      opt.className = 'opt';
      const fill = span('fill', '');
      fill.style.width = `${String(Math.max(2, (count / top) * 100))}%`;
      opt.append(
        span('main', label),
        span('amount', `${String(Math.round((count / n) * 100))}%`),
        fill,
      );
      li.append(opt);
    }
    rows.push(li);
  }
  return rows;
}

function latestRows(items) {
  return items.slice(0, 30).map((r) => {
    const li = document.createElement('li');
    const texts = (Array.isArray(r.answers) ? r.answers : [])
      .map(preview)
      .filter((t) => typeof t === 'string' && t.trim());
    const t = new Date(r.submitted_at);
    li.append(
      span('main', texts[0] ? String(texts[0]) : 'No answers shown'),
      span(
        'amount',
        Number.isFinite(t.getTime())
          ? t.toLocaleString(undefined, {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })
          : '',
        false,
      ),
      span('meta', texts.slice(1, 4).join(' · ') || ' '),
    );
    return li;
  });
}

$('form').addEventListener('change', () => {
  current = /** @type {HTMLSelectElement} */ ($('form')).value;
  data = null;
  note.textContent = 'Loading…';
  void load();
});

for (const name of TABS)
  $(`tab-${name}`).addEventListener('click', () => {
    tab = name;
    render();
  });

dash.refresh(900, load);
dash.onProps(() => {
  forms = null;
  void load();
});
