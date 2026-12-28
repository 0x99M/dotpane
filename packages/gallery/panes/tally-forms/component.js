// Shows a Tally form's completed and partial submission counts and its 10 newest submissions with
// their first answer, every 10 minutes. With no form ID it uses the most recently edited form.
const $ = (id) => document.getElementById(id);
const note = $('note');
const FORM_ID = /^[A-Za-z0-9_-]{1,32}$/u;
let forms = null;
let formsAt = 0;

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

/** Tally answers can be text, numbers, lists or objects; formattedAnswer is the readable one. */
function answerText(r) {
  if (typeof r?.formattedAnswer === 'string' && r.formattedAnswer.trim()) return r.formattedAnswer;
  const a = r?.answer;
  if (typeof a === 'string' || typeof a === 'number') return String(a);
  if (typeof a === 'boolean') return a ? 'Yes' : 'No';
  if (Array.isArray(a)) return a.filter((x) => typeof x === 'string').join(', ');
  return '';
}

function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 3600) return `${String(Math.max(1, Math.floor(s / 60)))} min ago`;
  if (s < 86400) return `${String(Math.floor(s / 3600))} h ago`;
  return `${String(Math.floor(s / 86400))} d ago`;
}

async function load() {
  const wanted = String(dash.props.form ?? '').trim();
  if (wanted && !FORM_ID.test(wanted)) {
    note.textContent = 'The form ID in settings looks wrong.';
    return;
  }
  try {
    if (!forms || Date.now() - formsAt > 3_600_000) {
      const body = await get('forms?limit=100');
      forms = (Array.isArray(body?.items) ? body.items : []).filter((f) =>
        FORM_ID.test(String(f?.id)),
      );
      formsAt = Date.now();
    }
    const form = wanted
      ? (forms.find((f) => f.id === wanted) ?? { id: wanted, name: 'Tally form' })
      : [...forms]
          .filter((f) => f.status !== 'BLANK')
          .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
    if (!form) {
      note.textContent = 'No forms in this Tally account yet.';
      return;
    }
    $('title').textContent = String(form.name || 'Untitled form');
    const body = await get(`forms/${String(form.id)}/submissions?filter=completed&limit=10`);
    const totals = body?.totalNumberOfSubmissionsPerFilter ?? {};
    const completed = Number(totals.completed) || 0;
    const partial = Number(totals.partial) || 0;
    const fmt = new Intl.NumberFormat();
    $('total').textContent = fmt.format(completed);
    $('sub').textContent = `completed${partial ? ` · ${fmt.format(partial)} partial` : ''}`;
    const order = new Map(
      (Array.isArray(body?.questions) ? body.questions : []).map((q, i) => [q.id, i]),
    );
    const subs = Array.isArray(body?.submissions) ? body.submissions : [];
    const rows = subs.map((s) => {
      const li = document.createElement('li');
      const preview = document.createElement('span');
      preview.dataset.dashPrivate = '';
      preview.className = 'preview';
      const first = [...(Array.isArray(s.responses) ? s.responses : [])]
        .sort((a, b) => (order.get(a.questionId) ?? 99) - (order.get(b.questionId) ?? 99))
        .map(answerText)
        .find((t) => t.trim());
      if (Date.now() - Date.parse(s.submittedAt) < 86_400_000) {
        const dot = document.createElement('span');
        dot.className = 'new';
        dot.setAttribute('aria-label', 'New today');
        preview.append(dot);
      }
      preview.append(first ? first.trim() : 'No answers shown');
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = ago(s.submittedAt);
      li.append(preview, when);
      return li;
    });
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No submissions yet.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Tally (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
dash.onProps(() => void load());
