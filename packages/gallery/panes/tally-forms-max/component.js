// A per-question summary of a Tally form's last 30 days (switch forms in the header): choice bars,
// rating averages, recent text answers, a daily chart, completion rate and the newest submissions.
const $ = (id) => document.getElementById(id);
const note = $('note');
const FORM_ID = /^[A-Za-z0-9_-]{1,32}$/u;
const SVG = 'http://www.w3.org/2000/svg';
const DAY = 86_400_000;
const TABS = ['questions', 'trend', 'latest'];
const CHOICE = /MULTIPLE_CHOICE|CHECKBOX|DROPDOWN|MULTI_SELECT|RANKING/u;
const MULTI = /CHECKBOX|MULTI_SELECT|RANKING/u;
const NUMERIC = /RATING|LINEAR_SCALE|INPUT_NUMBER/u;
const SKIP = /HIDDEN_FIELDS|CALCULATED_FIELDS|CAPTCHA|SIGNATURE|FILE_UPLOAD|PAYMENT/u;
let tab = 'questions';
let forms = null;
let formsAt = 0;
let current = '';
let data = null;

class Answer extends Error {}

async function get(path) {
  const res = await dash.fetch(`https://api.tally.so/${path}`, {
    headers: { authorization: 'Bearer {{secrets.TALLY_KEY}}' },
  });
  if (!res.ok)
    throw new Answer(
      res.status === 404
        ? 'Tally answered 404 — check the form ID.'
        : `Tally answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

function text(r) {
  if (typeof r?.formattedAnswer === 'string' && r.formattedAnswer.trim()) return r.formattedAnswer;
  const a = r?.answer;
  if (typeof a === 'string' || typeof a === 'number') return String(a);
  if (typeof a === 'boolean') return a ? 'Yes' : 'No';
  if (Array.isArray(a)) return a.filter((x) => typeof x === 'string').join(', ');
  return '';
}

/** The labels a choice answer counts toward. */
function choices(r, multi) {
  const a = r?.answer;
  if (Array.isArray(a) && a.length && a.every((x) => typeof x === 'string'))
    return typeof r.formattedAnswer === 'string' && r.formattedAnswer.trim() && !multi
      ? [r.formattedAnswer.trim()]
      : a;
  const t = text(r).trim();
  if (!t) return [];
  return multi ? t.split(/,\s+/u) : [t];
}

async function loadForms() {
  if (forms && Date.now() - formsAt < 3_600_000) return;
  const body = await get('forms?limit=100');
  forms = (Array.isArray(body?.items) ? body.items : [])
    .filter((f) => FORM_ID.test(String(f?.id)) && f.status !== 'BLANK')
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  formsAt = Date.now();
  const wanted = String(dash.props.form ?? '').trim();
  if (!current) current = forms.some((f) => f.id === wanted) ? wanted : '';
  if (!forms.some((f) => f.id === current)) current = forms[0]?.id ?? '';
  const select = /** @type {HTMLSelectElement} */ ($('form'));
  select.replaceChildren(
    ...forms.map((f) => {
      const o = document.createElement('option');
      o.value = String(f.id);
      o.textContent = `${String(f.name || 'Untitled form')}${f.isClosed ? ' (closed)' : ''}`;
      o.selected = f.id === current;
      return o;
    }),
  );
}

async function load() {
  try {
    await loadForms();
    if (!current) {
      note.textContent = 'No forms in this Tally account yet.';
      return;
    }
    const id = current;
    const start = new Date(Date.now() - 30 * DAY).toISOString();
    const body = await get(
      `forms/${id}/submissions?filter=completed&limit=500&startDate=${encodeURIComponent(start)}`,
    );
    if (id !== current) return;
    data = {
      questions: (Array.isArray(body?.questions) ? body.questions : []).filter(
        (q) => q && !q.isDeleted && !SKIP.test(String(q.type)),
      ),
      submissions: Array.isArray(body?.submissions) ? body.submissions : [],
      totals: body?.totalNumberOfSubmissionsPerFilter ?? {},
      more: Boolean(body?.hasMore),
    };
    render();
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Tally (${String(err?.code ?? 'error')}).`;
  }
}

function span(cls, value, hide = cls !== 'fill') {
  const el = document.createElement('span');
  el.className = cls;
  if (hide) el.dataset.dashPrivate = '';
  el.textContent = value;
  return el;
}

function render() {
  for (const name of TABS) $(`tab-${name}`).setAttribute('aria-selected', String(name === tab));
  $('trend').hidden = tab !== 'trend';
  $('list').hidden = tab === 'trend';
  $('list').setAttribute('aria-labelledby', `tab-${tab}`);
  if (!data) return;
  const { questions, submissions, totals, more } = data;
  const fmt = new Intl.NumberFormat();
  const done = Number(totals.completed) || 0;
  const partial = Number(totals.partial) || 0;
  const form = forms.find((f) => f.id === current);
  $('count').textContent = more ? `newest ${fmt.format(submissions.length)} read` : '';
  $('done').textContent = fmt.format(done);
  $('partial').textContent = fmt.format(partial);
  $('rate').textContent =
    done + partial ? `${String(Math.round((done / (done + partial)) * 100))}%` : '–';
  $('ever').textContent = fmt.format(Number(form?.numberOfSubmissions) || 0);

  if (tab === 'trend') {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const today = start.getTime();
    const days = Array.from({ length: 30 }, () => 0);
    for (const s of submissions) {
      const d = new Date(s.submittedAt);
      d.setHours(0, 0, 0, 0);
      const i = 29 - Math.round((today - d.getTime()) / DAY);
      if (i >= 0 && i < 30) days[i] += 1;
    }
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
    $('best').textContent = submissions.length
      ? `Busiest: ${new Date(today - (29 - best) * DAY).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })} · ${String(days[best])}`
      : 'No submissions in 30 days';
  } else {
    const rows =
      tab === 'questions'
        ? questionRows(questions, submissions)
        : latestRows(questions, submissions);
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No submissions in the last 30 days.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
  }
  note.textContent = `Completed submissions, last 30 days · Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}

function questionRows(questions, submissions) {
  const rows = [];
  for (const q of questions) {
    const answers = submissions
      .map((s) =>
        (Array.isArray(s.responses) ? s.responses : []).find((r) => r.questionId === q.id),
      )
      .filter(Boolean);
    if (answers.length === 0) continue;
    const type = String(q.type);
    const li = document.createElement('li');
    li.className = 'question';
    const h = document.createElement('h3');
    h.dataset.dashPrivate = '';
    li.append(h);
    let title = `${String(q.title || 'Question')} (${String(answers.length)} answers`;
    if (CHOICE.test(type) || NUMERIC.test(type)) {
      const counts = new Map();
      const numbers = [];
      for (const r of answers) {
        const labels = NUMERIC.test(type) ? [text(r)] : choices(r, MULTI.test(type));
        for (const label of labels) {
          if (!label) continue;
          counts.set(label, (counts.get(label) ?? 0) + 1);
          if (NUMERIC.test(type) && Number.isFinite(Number(label))) numbers.push(Number(label));
        }
      }
      if (numbers.length)
        title += ` · average ${(numbers.reduce((s, v) => s + v, 0) / numbers.length).toFixed(1)}`;
      const entries = [...counts.entries()].sort((a, b) =>
        numbers.length ? Number(a[0]) - Number(b[0]) : b[1] - a[1],
      );
      const top = Math.max(1, ...entries.map((e) => e[1]));
      for (const [label, count] of entries.slice(0, 11)) {
        const opt = document.createElement('div');
        opt.className = 'opt';
        const fill = span('fill', '');
        fill.style.width = `${String(Math.max(2, (count / top) * 100))}%`;
        opt.append(
          span('main', label),
          span('amount', `${String(Math.round((count / answers.length) * 100))}%`),
          fill,
        );
        li.append(opt);
      }
    } else {
      for (const r of answers.slice(0, 3)) {
        const opt = document.createElement('div');
        opt.className = 'opt';
        opt.append(span('main', text(r).trim() || '–'), span('amount', ''));
        li.append(opt);
      }
    }
    h.textContent = `${title})`;
    rows.push(li);
  }
  return rows;
}

function latestRows(questions, submissions) {
  const order = new Map(questions.map((q, i) => [q.id, i]));
  return submissions.slice(0, 30).map((s) => {
    const li = document.createElement('li');
    const texts = [...(Array.isArray(s.responses) ? s.responses : [])]
      .sort((a, b) => (order.get(a.questionId) ?? 99) - (order.get(b.questionId) ?? 99))
      .map(text)
      .filter((t) => t.trim());
    const t = new Date(s.submittedAt);
    li.append(
      span('main', texts[0] ?? 'No answers shown'),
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
  current = '';
  void load();
});
