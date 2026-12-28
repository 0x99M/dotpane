// Shows a Typeform form's total completed responses and the 10 newest, each with its first answer,
// every 10 minutes. With no form ID it uses the most recently edited form (looked up hourly).
const $ = (id) => document.getElementById(id);
const note = $('note');
const HOSTS = ['api.typeform.com', 'api.eu.typeform.com', 'api.typeform.eu'];
const FORM_ID = /^[A-Za-z0-9]{1,32}$/u;
let form = null;
let formKey = '';
let formAt = 0;

class Answer extends Error {}

async function get(path) {
  const host = HOSTS.includes(String(dash.props.host)) ? String(dash.props.host) : HOSTS[0];
  const res = await dash.fetch(`https://${host}/${path}`, {
    headers: { authorization: 'Bearer {{secrets.TYPEFORM_TOKEN}}' },
  });
  if (!res.ok)
    throw new Answer(
      res.status === 404
        ? 'Typeform answered 404 — check the form ID and API host.'
        : `Typeform answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the token and its scopes' : ''}.`,
    );
  return /** @type {Promise<any>} */ (res.json());
}

/** A short text for any Typeform answer type. */
function answerText(a) {
  switch (a?.type) {
    case 'text':
      return a.text;
    case 'email':
      return a.email;
    case 'url':
      return a.url;
    case 'phone_number':
      return a.phone_number;
    case 'number':
      return Number.isFinite(a.number) ? String(a.number) : '';
    case 'boolean':
      return a.boolean ? 'Yes' : 'No';
    case 'date':
      return String(a.date ?? '').slice(0, 10);
    case 'choice':
      return a.choice?.label ?? a.choice?.other;
    case 'choices':
      return [...(a.choices?.labels ?? []), ...(a.choices?.other ? [a.choices.other] : [])].join(
        ', ',
      );
    case 'file_url':
      return 'A file';
    default:
      return '';
  }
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
    const key = `${String(dash.props.host)}/${wanted}`;
    if (!form || formKey !== key || Date.now() - formAt > 3_600_000) {
      if (wanted) {
        const body = await get(`forms/${wanted}`);
        form = { id: wanted, title: String(body?.title || 'Untitled form') };
      } else {
        const body = await get('forms?page_size=1&sort_by=last_updated_at&order_by=desc');
        const f = Array.isArray(body?.items) ? body.items[0] : undefined;
        form =
          f && FORM_ID.test(String(f.id))
            ? { id: String(f.id), title: String(f.title || 'Untitled form') }
            : null;
      }
      formKey = key;
      formAt = Date.now();
    }
    if (!form) {
      $('title').textContent = 'Typeform';
      note.textContent = 'No forms in this Typeform account yet.';
      return;
    }
    $('title').textContent = form.title;
    const body = await get(`forms/${form.id}/responses?page_size=10&sort=submitted_at,desc`);
    const items = Array.isArray(body?.items) ? body.items : [];
    const total = Number(body?.total_items) || 0;
    $('total').textContent = new Intl.NumberFormat().format(total);
    $('sub').textContent = total === 1 ? 'response' : 'responses';
    const rows = items.map((r) => {
      const li = document.createElement('li');
      const preview = document.createElement('span');
      preview.dataset.dashPrivate = '';
      preview.className = 'preview';
      const first = (Array.isArray(r.answers) ? r.answers : [])
        .map(answerText)
        .find((t) => typeof t === 'string' && t.trim());
      if (Date.now() - Date.parse(r.submitted_at) < 86_400_000) {
        const dot = document.createElement('span');
        dot.className = 'new';
        dot.setAttribute('aria-label', 'New today');
        preview.append(dot);
      }
      preview.append(first ? String(first).trim() : 'No answers shown');
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = ago(r.submitted_at);
      li.append(preview, when);
      return li;
    });
    if (rows.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No responses yet.';
      rows.push(li);
    }
    $('list').replaceChildren(...rows);
    note.textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    note.textContent =
      err instanceof Answer
        ? err.message
        : `Couldn't reach Typeform (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
dash.onProps(() => {
  form = null;
  void load();
});
