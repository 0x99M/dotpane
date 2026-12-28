// Lists the newest Stack Overflow questions for a tag from the public Stack Exchange API. The
// keyless quota is 300 calls a day per address, so it asks every 15 minutes and obeys "backoff".
const TAG = /^[a-z0-9+#.-]{1,35}$/iu;
const list = document.getElementById('list');
const note = document.getElementById('note');
const parser = new DOMParser();
let waitUntil = 0;

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Stack Exchange took too long to answer';
    default:
      return err?.code
        ? `Could not reach Stack Exchange (${err.code})`
        : 'Could not read Stack Exchange’s answer';
  }
}

/** Titles come HTML-escaped (&#39;); parsed as text, never inserted as HTML. */
function plain(html) {
  return (parser.parseFromString(String(html), 'text/html').body.textContent ?? '').trim();
}

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

function box(value, label, cls) {
  const b = document.createElement('span');
  b.className = `box ${cls}`;
  const small = document.createElement('small');
  small.textContent = label;
  b.append(String(value), small);
  return b;
}

async function load() {
  const tag = String(dash.props.tag ?? '')
    .trim()
    .toLowerCase();
  document.getElementById('tag').textContent = tag || 'Stack Overflow';
  if (!TAG.test(tag)) {
    list.replaceChildren();
    note.textContent = 'Set a tag in the pane settings';
    return;
  }
  if (Date.now() < waitUntil) {
    note.textContent = 'Stack Exchange asked for a short pause — trying again soon';
    return;
  }
  try {
    const res = await dash.fetch(
      `https://api.stackexchange.com/2.3/questions?order=desc&sort=creation&tagged=${encodeURIComponent(tag)}&site=stackoverflow&pagesize=20&filter=default`,
      { cache: 600 },
    );
    /** @type {{ items?: { question_id: number, title: string, link: string, score: number, answer_count: number, is_answered: boolean, accepted_answer_id?: number, view_count: number, creation_date: number }[], backoff?: number, error_name?: string, error_message?: string }} */
    const body = await res.json().catch(() => ({}));
    if (body.backoff) waitUntil = Date.now() + Number(body.backoff) * 1000;
    if (!res.ok) {
      note.textContent =
        body.error_name === 'throttle_violation'
          ? 'Stack Exchange’s daily limit for your network is used up — trying again later'
          : `Stack Exchange answered ${res.status}`;
      return;
    }
    const items = body.items ?? [];
    document.getElementById('count').textContent = `${items.length} newest questions`;
    note.textContent = items.length ? '' : 'No questions with this tag yet';
    list.replaceChildren(
      ...items.map((q) => {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'q';
        const answers = Number(q.answer_count) || 0;
        const state = q.accepted_answer_id ? 'accepted' : answers ? 'some' : '';
        const text = document.createElement('span');
        text.className = 'text';
        const title = document.createElement('span');
        title.className = 'title';
        title.textContent = plain(q.title);
        const meta = document.createElement('span');
        meta.className = 'meta';
        meta.textContent = `${ago(q.creation_date)} · ${Number(q.view_count) || 0} views`;
        text.append(title, meta);
        b.append(
          box(Number(q.score) || 0, 'votes', 'score'),
          box(answers, answers === 1 ? 'answer' : 'answers', `answers ${state}`),
          text,
        );
        b.title = title.textContent;
        b.addEventListener('click', () => {
          if (/^https:\/\/stackoverflow\.com\//u.test(q.link)) void dash.openLink(q.link);
        });
        li.append(b);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = failure(err);
  }
}

dash.refresh(900, load);
dash.onProps(load);
