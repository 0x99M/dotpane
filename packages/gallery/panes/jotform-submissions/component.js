// Lists the 15 newest Jotform submissions every 10 minutes, from one form or all, with the form's
// title, the first answer and an unread mark. The form list (titles, unread counts) is read hourly.
const $ = (id) => document.getElementById(id);
const note = $('note');
const HOSTS = ['api.jotform.com', 'eu-api.jotform.com', 'hipaa-api.jotform.com'];
const FORM_ID = /^\d{1,24}$/u;
const SKIP = /control_(head|button|text|image|divider|pagebreak|collapse|captcha|widget)$/u;
let forms = null;
let formsKey = '';
let formsAt = 0;

class Answer extends Error {}

async function get(path) {
  const host = HOSTS.includes(String(dash.props.host)) ? String(dash.props.host) : HOSTS[0];
  const res = await dash.fetch(`https://${host}/${path}`, {
    headers: { apikey: '{{secrets.JOTFORM_KEY}}' },
  });
  if (!res.ok)
    throw new Answer(
      `Jotform answered ${String(res.status)}${res.status === 401 || res.status === 403 ? ' — check the API key and API host' : res.status === 429 ? ' — the daily API limit is used up' : ''}.`,
    );
  /** @type {any} */
  const body = await res.json();
  return body?.content;
}

/** Jotform times are "YYYY-MM-DD HH:MM:SS" in the account's time zone; read as local time. */
function when(text) {
  return Date.parse(String(text ?? '').replace(' ', 'T'));
}

function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (!Number.isFinite(s)) return '';
  if (s < 3600) return `${String(Math.max(1, Math.floor(s / 60)))} min ago`;
  if (s < 86400) return `${String(Math.floor(s / 3600))} h ago`;
  return `${String(Math.floor(s / 86400))} d ago`;
}

/** The first answer worth showing, in the form's question order. */
function preview(answers) {
  const list = Object.values(answers && typeof answers === 'object' ? answers : {})
    .filter((a) => a && !SKIP.test(String(a.type)))
    .sort((a, b) => Number(a.order) - Number(b.order));
  for (const a of list) {
    if (typeof a.prettyFormat === 'string' && a.prettyFormat.trim()) return a.prettyFormat.trim();
    if (typeof a.answer === 'string' && a.answer.trim()) return a.answer.trim();
    if (Array.isArray(a.answer) && a.answer.length) return a.answer.map(String).join(', ');
  }
  return '';
}

async function load() {
  const wanted = String(dash.props.form ?? '').trim();
  if (wanted && !FORM_ID.test(wanted)) {
    note.textContent = 'The form ID in settings looks wrong.';
    return;
  }
  try {
    if (!forms || formsKey !== String(dash.props.host) || Date.now() - formsAt > 3_600_000) {
      const content = await get('user/forms?limit=200&orderby=updated_at');
      forms = Array.isArray(content) ? content.filter((f) => f && f.status !== 'DELETED') : [];
      formsKey = String(dash.props.host);
      formsAt = Date.now();
    }
    const titles = new Map(forms.map((f) => [String(f.id), String(f.title || 'Untitled form')]));
    const form = wanted ? forms.find((f) => String(f.id) === wanted) : undefined;
    $('title').textContent = wanted
      ? (titles.get(wanted) ?? 'Jotform form')
      : 'Jotform · all forms';
    const unread = (form ? [form] : forms).reduce((s, f) => s + (Number(f.new) || 0), 0);
    const content = await get(
      wanted
        ? `form/${wanted}/submissions?limit=15&orderby=created_at`
        : 'user/submissions?limit=15&orderby=created_at',
    );
    const subs = (Array.isArray(content) ? content : [])
      .filter((s) => s && s.status !== 'DELETED')
      .sort((a, b) => when(b.created_at) - when(a.created_at));
    $('total').textContent = new Intl.NumberFormat().format(unread);
    $('sub').textContent = unread === 1 ? 'unread submission' : 'unread submissions';
    const rows = subs.map((s) => {
      const li = document.createElement('li');
      const text = document.createElement('span');
      text.className = 'preview';
      text.dataset.dashPrivate = '';
      if (String(s.new) === '1') {
        const dot = document.createElement('span');
        dot.className = 'new';
        dot.setAttribute('aria-label', 'Unread');
        text.append(dot);
      }
      text.append(preview(s.answers) || 'No answers shown');
      const at = document.createElement('span');
      at.className = 'when';
      at.textContent = ago(when(s.created_at));
      li.append(text, at);
      if (!wanted) {
        const f = document.createElement('span');
        f.className = 'form';
        f.dataset.dashPrivate = '';
        f.textContent = titles.get(String(s.form_id)) ?? 'Form';
        li.append(f);
      }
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
        : `Couldn't reach Jotform (${String(err?.code ?? 'error')}).`;
  }
}

dash.refresh(600, load);
dash.onProps(() => void load());
