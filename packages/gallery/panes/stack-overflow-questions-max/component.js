// Watches up to four Stack Overflow tags: newest, unanswered and top questions, counts per tag and
// a mark on new ones. One keyless call per tag every 30 minutes, obeying the API's "backoff".
const TAG = /^[a-z0-9+#.-]{1,35}$/iu;
const list = document.getElementById('list');
const note = document.getElementById('note');
const parser = new DOMParser();

/** @typedef {{ question_id: number, title: string, link: string, score: number, answer_count: number, accepted_answer_id?: number, view_count: number, creation_date: number, tags: string[] }} Question */
/** @type {Map<string, Question[]>} */
let byTag = new Map();
let tags = [];
let view = 'new';
let only = '';
let seenAt = 0;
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

function drawTags() {
  const dayAgo = Date.now() / 1000 - 86_400;
  document.getElementById('tags').replaceChildren(
    ...tags.map((tag) => {
      const qs = byTag.get(tag) ?? [];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tag';
      b.setAttribute('aria-pressed', String(only === tag));
      const name = document.createElement('b');
      name.textContent = tag;
      const counts = document.createElement('small');
      const today = qs.filter((q) => q.creation_date >= dayAgo).length;
      const open = qs.filter((q) => !q.answer_count).length;
      counts.textContent = `${today} today · ${open} unanswered`;
      b.append(name, counts);
      b.title = only === tag ? 'Show every tag' : `Show only ${tag}`;
      b.addEventListener('click', () => {
        only = only === tag ? '' : tag;
        draw();
      });
      return b;
    }),
  );
}

function draw() {
  for (const b of document.querySelectorAll('[data-view]'))
    b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === view));
  drawTags();
  const seen = new Map();
  for (const tag of tags)
    if (!only || only === tag) for (const q of byTag.get(tag) ?? []) seen.set(q.question_id, q);
  let qs = [...seen.values()];
  if (view === 'open') qs = qs.filter((q) => !q.answer_count);
  qs.sort((a, b) =>
    view === 'top'
      ? b.score - a.score || b.creation_date - a.creation_date
      : b.creation_date - a.creation_date,
  );
  qs = qs.slice(0, 40);
  if (!note.dataset.error)
    note.textContent = qs.length
      ? ''
      : view === 'open'
        ? 'Every recent question has an answer'
        : 'No questions yet';
  list.replaceChildren(
    ...qs.map((q) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'q';
      const dot = document.createElement('span');
      dot.className = q.creation_date * 1000 > seenAt ? 'dot new' : 'dot';
      if (q.creation_date * 1000 > seenAt) dot.title = 'New since you last looked';
      const answers = Number(q.answer_count) || 0;
      const state = q.accepted_answer_id ? 'accepted' : answers ? 'some' : '';
      const text = document.createElement('span');
      text.className = 'text';
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = plain(q.title);
      const meta = document.createElement('span');
      meta.className = 'meta';
      for (const t of (q.tags ?? []).slice(0, 4)) {
        const chip = document.createElement('span');
        chip.className = 'chip';
        chip.textContent = t;
        meta.append(chip);
      }
      meta.append(`${ago(q.creation_date)} · ${Number(q.view_count) || 0} views`);
      text.append(title, meta);
      b.append(
        dot,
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
}

for (const b of document.querySelectorAll('[data-view]'))
  b.addEventListener('click', () => {
    view = b.getAttribute('data-view') ?? 'new';
    draw();
  });

document.getElementById('seen').addEventListener('click', () => {
  seenAt = Date.now();
  void dash.storage.set('seenAt', seenAt).catch(() => undefined);
  draw();
});

async function fetchTag(tag) {
  const res = await dash.fetch(
    `https://api.stackexchange.com/2.3/questions?order=desc&sort=creation&tagged=${encodeURIComponent(tag)}&site=stackoverflow&pagesize=30&filter=default`,
    { cache: 1200 },
  );
  /** @type {{ items?: Question[], backoff?: number, quota_remaining?: number, error_name?: string }} */
  const body = await res.json().catch(() => ({}));
  if (body.backoff) waitUntil = Math.max(waitUntil, Date.now() + Number(body.backoff) * 1000);
  if (!res.ok)
    throw Object.assign(new Error('http'), { status: res.status, name2: body.error_name ?? '' });
  return { items: body.items ?? [], quota: body.quota_remaining };
}

async function load() {
  const stored = await dash.storage.get('seenAt').catch(() => undefined);
  // The first time, everything older than a day counts as seen.
  seenAt = typeof stored === 'number' ? stored : seenAt || Date.now() - 86_400_000;
  tags = [
    ...new Set(
      (Array.isArray(dash.props.tags) ? dash.props.tags : [])
        .map((t) => String(t).trim().toLowerCase())
        .filter((t) => TAG.test(t)),
    ),
  ].slice(0, 4);
  if (!tags.includes(only)) only = '';
  delete note.dataset.error;
  if (tags.length === 0) {
    byTag = new Map();
    draw();
    note.textContent = 'Add tags in the pane settings';
    return;
  }
  if (Date.now() < waitUntil) {
    note.textContent = 'Stack Exchange asked for a short pause — trying again soon';
    return;
  }
  const results = await Promise.allSettled(tags.map(fetchTag));
  const next = new Map();
  let quota = Infinity;
  let problem = '';
  for (const [i, r] of results.entries()) {
    if (r.status === 'fulfilled') {
      next.set(tags[i], r.value.items);
      if (Number.isFinite(r.value.quota)) quota = Math.min(quota, r.value.quota);
    } else {
      next.set(tags[i], byTag.get(tags[i]) ?? []);
      const e = r.reason;
      problem =
        e?.name2 === 'throttle_violation'
          ? 'Stack Exchange’s daily limit for your network is used up'
          : e?.status
            ? `Stack Exchange answered ${e.status} for “${tags[i]}”`
            : failure(e);
    }
  }
  byTag = next;
  document.getElementById('quota').textContent = Number.isFinite(quota)
    ? `${quota} calls left today`
    : '';
  if (problem) note.dataset.error = '1';
  draw();
  if (problem) note.textContent = problem;
}

dash.refresh(1800, load);
dash.onProps(load);
