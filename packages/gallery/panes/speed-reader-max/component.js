// A speed-reading coach in the browser: a library of up to ten texts with your place in each,
// one to three words at a time, a training mode that raises the speed towards a goal, and a
// chart of reading speed per session. Texts, places and sessions are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const SAMPLES = [
  {
    title: 'Pride and Prejudice (Austen, 1813)',
    text: 'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters.',
  },
  {
    title: 'Alice in Wonderland (Carroll, 1865)',
    text: 'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, “and what is the use of a book,” thought Alice “without pictures or conversations?” So she was considering in her own mind (as well as she could, for the hot day made her feel very sleepy and stupid), whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her.',
  },
];
const END = /[.!?]["'”’)\]]*$/u;

/** library = [{ id, title, words, at }]; each text is kept under its own key, "text:<id>". */
let library = [];
/** sessions = [{ at, words, secs }] */
let sessions = [];
let current = null;
let words = [];
let at = 0;
let wpm = 300;
let playing = false;
let timer = 0;
let session = null;

const lib = /** @type {any} */ (await dash.storage.get('library').catch(() => undefined));
library = (Array.isArray(lib) ? lib : [])
  .filter((x) => typeof x?.id === 'string' && typeof x.title === 'string')
  .slice(0, 10);
const ses = /** @type {any} */ (await dash.storage.get('sessions').catch(() => undefined));
sessions = (Array.isArray(ses) ? ses : [])
  .filter((x) => Number.isFinite(x?.words) && Number.isFinite(x?.secs) && x.secs > 0)
  .slice(-60);
const state = /** @type {any} */ (await dash.storage.get('state').catch(() => undefined));

const store = (key, value) =>
  dash.storage.set(key, value).catch((err) => dash.log('not saved:', err.code ?? err));
let saveTimer = 0;
function savePlace() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (current) current.at = at;
    void store('library', library);
    void store('state', { id: current?.id ?? '', wpm });
  }, 1500);
}

async function addText(title, text) {
  const id = Math.random().toString(36).slice(2, 10);
  const count = text.split(/\s+/u).filter(Boolean).length;
  // A failed save is shown on the pane by the app (LR-88).
  await dash.storage.set(`text:${id}`, text).catch(() => undefined);
  library = [...library, { id, title, words: count, at: 0 }];
  await store('library', library);
  return library[library.length - 1];
}

async function open(item) {
  const text = /** @type {any} */ (
    await dash.storage.get(`text:${item.id}`).catch(() => undefined)
  );
  if (typeof text !== 'string') return say('That text could not be read back.', 'bad');
  stop();
  current = item;
  words = text.split(/\s+/u).filter(Boolean);
  at = Math.min(Math.max(0, Number(item.at) || 0), Math.max(0, words.length - 1));
  $('title').textContent = item.title;
  show();
  savePlace();
}

function chunk() {
  return Math.min(3, Math.max(1, Number(dash.props.chunk) || 1));
}

function pivot(word) {
  const n = word.replace(/[^\p{L}\p{N}]/gu, '').length;
  return n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4;
}

function show() {
  const group = words.slice(at, at + chunk());
  const w = group.join(' ');
  // In a group, the pivot is in the middle word.
  const mid = group.slice(0, Math.floor(group.length / 2)).join(' ');
  const offset = mid ? mid.length + 1 : 0;
  const word = group[Math.floor(group.length / 2)] ?? '';
  const p = offset + Math.max(0, word.search(/[\p{L}\p{N}]/u)) + pivot(word);
  $('pre').textContent = w.slice(0, p);
  $('pivot').textContent = w.charAt(p);
  $('post').textContent = w.slice(p + 1);
  $('bar').style.width =
    `${words.length ? (Math.min(words.length, at + chunk()) / words.length) * 100 : 0}%`;
  $('speed').textContent = `${wpm} wpm`;
  $('play').textContent = playing ? 'Pause' : at + chunk() >= words.length ? 'Again' : 'Play';
  const left = Math.max(0, words.length - at);
  if (!playing)
    say(`${left} words left · about ${Math.max(1, Math.round(left / wpm))} min at ${wpm} wpm`);
  context();
}

/** While paused, show the sentence around the current word. */
function context() {
  const box = $('context');
  box.hidden = playing || words.length === 0;
  if (box.hidden) return;
  let s = at;
  while (s > 0 && !END.test(words[s - 1])) s -= 1;
  let e = at;
  while (e < words.length - 1 && !END.test(words[e])) e += 1;
  const mark = document.createElement('mark');
  mark.textContent = words.slice(at, at + chunk()).join(' ');
  box.replaceChildren(
    words.slice(Math.max(s, at - 30), at).join(' ') + ' ',
    mark,
    ' ' + words.slice(at + chunk(), Math.min(e + 1, at + 30)).join(' '),
  );
}

function delay(group) {
  const last = group[group.length - 1] ?? '';
  let ms = (60000 / wpm) * group.length;
  if (group.some((w) => w.length > 8)) ms *= 1.2;
  if (END.test(last)) ms *= 2;
  else if (/[,;:]$/u.test(last)) ms *= 1.4;
  return ms;
}

function step() {
  if (!playing) return;
  const n = chunk();
  if (at + n >= words.length) return stop(true);
  at += n;
  if (session) session.words += n;
  // Training: 10 wpm faster every 50 words, up to the goal.
  const goal = Math.min(1200, Math.max(150, Number(dash.props.goal) || 450));
  if (dash.props.train !== false && session && session.words % 50 < n && wpm < goal)
    wpm = Math.min(goal, wpm + 10);
  show();
  savePlace();
  timer = setTimeout(step, delay(words.slice(at, at + n)));
}

function play() {
  if (playing) return stop();
  if (!current) return say('Pick a text in the Library first.');
  if (at + chunk() >= words.length) at = 0;
  playing = true;
  session = { start: Date.now(), words: 0 };
  show();
  timer = setTimeout(step, delay(words.slice(at, at + chunk())));
}

function stop(finished = false) {
  clearTimeout(timer);
  const was = playing;
  playing = false;
  if (was && session && session.words >= 20) {
    const secs = (Date.now() - session.start) / 1000;
    sessions = [
      ...sessions,
      { at: Date.now(), words: session.words, secs: Math.round(secs) },
    ].slice(-60);
    void store('sessions', sessions);
  }
  session = null;
  if (current) {
    show();
    if (finished) say(`Finished “${current.title}”.`, 'good');
  }
  savePlace();
}

function back() {
  let i = Math.max(0, at - 1);
  while (i > 0 && !END.test(words[i - 1])) i -= 1;
  at = i;
  show();
  savePlace();
}

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

function renderLibrary() {
  const list = $('library');
  list.replaceChildren(
    ...library.map((item) => {
      const li = document.createElement('li');
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'open';
      const name = document.createElement('b');
      name.textContent = item.title;
      const meta = document.createElement('span');
      meta.className = 'muted';
      const pct = item.words ? Math.round((Math.min(item.at, item.words) / item.words) * 100) : 0;
      meta.textContent = `${item.words} words · ${pct}% read`;
      openBtn.append(name, meta);
      if (item === current) openBtn.setAttribute('aria-current', 'true');
      openBtn.addEventListener('click', async () => {
        await open(item);
        tab('read');
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'small';
      del.textContent = 'Delete';
      del.setAttribute('aria-label', `Delete ${item.title}`);
      del.addEventListener('click', async () => {
        // Ask once in the pane before deleting.
        if (del.textContent !== 'Sure?') {
          del.textContent = 'Sure?';
          setTimeout(() => (del.textContent = 'Delete'), 3000);
          return;
        }
        library = library.filter((x) => x !== item);
        await dash.storage.remove(`text:${item.id}`).catch(() => undefined);
        void store('library', library);
        if (current === item) {
          current = null;
          words = [];
          $('title').textContent = '';
          if (library[0]) await open(library[0]);
        }
        renderLibrary();
      });
      li.append(openBtn, del);
      return li;
    }),
  );
  $('add').hidden = library.length >= 10;
}

function renderProgress() {
  const day = new Date().toDateString();
  const today = sessions.filter((s) => new Date(s.at).toDateString() === day);
  const rate = (s) => Math.round(s.words / (s.secs / 60));
  const recent = sessions.slice(-5);
  $('t-today').textContent = today.reduce((t, s) => t + s.words, 0).toLocaleString('en');
  $('t-avg').textContent = recent.length
    ? String(Math.round(recent.reduce((t, s) => t + rate(s), 0) / recent.length))
    : '–';
  $('t-best').textContent = sessions.length ? String(Math.max(...sessions.map(rate))) : '–';
  $('t-total').textContent = sessions.reduce((t, s) => t + s.words, 0).toLocaleString('en');
  const svg = $('chart');
  svg.replaceChildren();
  const list = sessions.slice(-20);
  if (list.length < 2) {
    const t = /** @type {SVGElement} */ (document.createElementNS(NS, 'text'));
    t.setAttribute('x', '150');
    t.setAttribute('y', '55');
    t.setAttribute('text-anchor', 'middle');
    t.setAttribute('class', 'empty');
    t.textContent = 'Read a little to see your speed here';
    svg.append(t);
    return;
  }
  const rates = list.map(rate);
  const hi = Math.max(...rates) * 1.1;
  const lo = Math.max(0, Math.min(...rates) * 0.8);
  const x = (i) => 10 + (i / (list.length - 1)) * 280;
  const y = (v) => 90 - ((v - lo) / Math.max(1, hi - lo)) * 80;
  const line = /** @type {SVGElement} */ (document.createElementNS(NS, 'polyline'));
  line.setAttribute(
    'points',
    rates.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '),
  );
  line.setAttribute('class', 'line');
  svg.append(line);
  rates.forEach((v, i) => {
    const c = /** @type {SVGElement} */ (document.createElementNS(NS, 'circle'));
    c.setAttribute('cx', x(i).toFixed(1));
    c.setAttribute('cy', y(v).toFixed(1));
    c.setAttribute('r', '3');
    c.setAttribute('class', i === rates.length - 1 ? 'dot last' : 'dot');
    const title = document.createElementNS(NS, 'title');
    title.textContent = `${v} wpm, ${list[i].words} words`;
    c.append(title);
    svg.append(c);
  });
  svg.setAttribute(
    'aria-label',
    `Reading speed over the last ${list.length} sessions, latest ${rates[rates.length - 1]} wpm`,
  );
}

function tab(which) {
  for (const v of ['read', 'library', 'progress']) {
    $(`tab-${v}`).setAttribute('aria-selected', String(v === which));
    $(`view-${v}`).hidden = v !== which;
  }
  if (which !== 'read') stop();
  if (which === 'library') renderLibrary();
  if (which === 'progress') renderProgress();
}

$('play').addEventListener('click', play);
$('back').addEventListener('click', back);
$('slower').addEventListener('click', () => {
  wpm = Math.max(100, wpm - 25);
  show();
  savePlace();
});
$('faster').addEventListener('click', () => {
  wpm = Math.min(1200, wpm + 25);
  show();
  savePlace();
});
$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('new-text').value.trim();
  if (!text) return;
  const title = $('new-title').value.trim() || text.split(/\s+/u).slice(0, 5).join(' ');
  try {
    const item = await addText(title.slice(0, 60), text.slice(0, 20000));
    $('add').reset();
    await open(item);
    tab('read');
  } catch (err) {
    dash.log('not saved:', err.code ?? err);
  }
});
for (const v of ['read', 'library', 'progress'])
  $(`tab-${v}`).addEventListener('click', () => tab(v));

if (library.length === 0) for (const s of SAMPLES) await addText(s.title, s.text);
const start = Math.round(Number(dash.props.wpm));
wpm = Number.isInteger(state?.wpm) ? state.wpm : Number.isFinite(start) ? start : 300;
await open(library.find((x) => x.id === state?.id) ?? library[0]);
dash.onProps((props) => {
  const n = Math.round(Number(props.wpm));
  if (Number.isFinite(n)) wpm = Math.min(1200, Math.max(100, n));
  show();
});
