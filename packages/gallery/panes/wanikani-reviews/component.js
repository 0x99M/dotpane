// Shows the WaniKani lessons and reviews waiting now and when the next reviews come. It reads
// the summary report every 10 minutes and your level once an hour, with your token as a placeholder.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const API = 'https://api.wanikani.com/v2';
const HEADERS = {
  authorization: 'Bearer {{secrets.WANIKANI_TOKEN}}',
  'wanikani-revision': '20170710',
};
const fmt = new Intl.NumberFormat('en');
let userAt = 0;

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
}

function problem(status) {
  if (status === 401) return 'WaniKani answered 401 — check the token.';
  if (status === 429) return 'WaniKani asked us to slow down. Trying again later.';
  return `WaniKani answered ${String(status)} — trying again later.`;
}

function when(t) {
  const min = Math.round((t - Date.now()) / 60000);
  if (min < 60) return `in ${String(Math.max(min, 1))} min`;
  if (min < 1440)
    return `at ${new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(t)}`;
  return new Intl.DateTimeFormat('en', {
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(t);
}

async function loadUser() {
  if (Date.now() - userAt < 3600000) return;
  const res = await dash.fetch(`${API}/user`, { headers: HEADERS });
  if (!res.ok) return;
  /** @type {any} */
  const body = await res.json();
  const level = Number(body?.data?.level);
  $('level').textContent = Number.isFinite(level) ? `Level ${String(level)}` : '';
  if (body?.data?.current_vacation_started_at) $('level').textContent += ' · on vacation';
  userAt = Date.now();
}

async function load() {
  try {
    const res = await dash.fetch(`${API}/summary`, { headers: HEADERS });
    if (!res.ok) return say(problem(res.status));
    /** @type {any} */
    const body = await res.json();
    const now = Date.now();
    const count = (list) =>
      (Array.isArray(list) ? list : [])
        .filter((x) => Date.parse(x?.available_at) <= now)
        .reduce((s, x) => s + (Array.isArray(x.subject_ids) ? x.subject_ids.length : 0), 0);
    const lessons = count(body?.data?.lessons);
    const reviews = count(body?.data?.reviews);
    $('lessons').textContent = fmt.format(lessons);
    $('reviews').textContent = fmt.format(reviews);
    document.querySelector('.lessons').classList.toggle('on', lessons > 0);
    document.querySelector('.reviews').classList.toggle('on', reviews > 0);

    const later = (Array.isArray(body?.data?.reviews) ? body.data.reviews : []).filter(
      (x) => Date.parse(x?.available_at) > now && x.subject_ids?.length > 0,
    );
    const day = later.reduce((s, x) => s + x.subject_ids.length, 0);
    const next = later[0];
    const nextAt = Date.parse(body?.data?.next_reviews_at);
    $('next').textContent = next
      ? `Next: ${fmt.format(next.subject_ids.length)} ${when(Date.parse(next.available_at))}`
      : Number.isFinite(nextAt) && nextAt > now
        ? `Next reviews ${when(nextAt)}`
        : reviews > 0
          ? 'No more reviews in the next 24 hours.'
          : 'No reviews scheduled.';
    $('day').textContent = `${fmt.format(day)} more in the next 24 hours`;
    say('');
    await loadUser();
  } catch (err) {
    say(`Could not reach WaniKani (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(600, load);
