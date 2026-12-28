// Team standup notes kept in dash.storage: yesterday, today and blockers per teammate and day,
// a team view, a history of earlier days, and the whole day's standup copied as plain text.
const FIELDS = ['yesterday', 'today', 'blockers'];
const LABELS = { yesterday: 'Yesterday', today: 'Today', blockers: 'Blockers' };
const HINTS = {
  yesterday: 'What got done',
  today: 'What is planned',
  blockers: 'Anything in the way',
};
const KEEP_DAYS = 120;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const TEAM = '\u0000team'; // the Team tab; never a teammate's name
const $ = (id) => document.getElementById(id);
const main = $('main');
const tabs = $('tabs');
const historyList = $('history');
const copyBox = $('copy-box');
const copyText = /** @type {HTMLTextAreaElement} */ ($('copy-text'));
const nextBtn = /** @type {HTMLButtonElement} */ ($('next'));

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const parseDay = (k) => new Date(`${k}T12:00:00`);
const blank = () => ({ yesterday: '', today: '', blockers: '' });
const isEmpty = (p) => !p || FIELDS.every((f) => p[f].trim() === '');
const fmtLong = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const fmtShort = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

function teamFrom(props) {
  const raw = Array.isArray(props.teammates) ? props.teammates : [];
  const names = raw.map((t) => String(t).trim().slice(0, 30)).filter((t) => t !== '');
  const list = [...new Set(names)].slice(0, 10);
  return list.length > 0 ? list : ['Me'];
}

function clean(value) {
  const out = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [k, day] of Object.entries(value)) {
    if (!DATE.test(k) || day === null || typeof day !== 'object') continue;
    out[k] = {};
    for (const [name, v] of Object.entries(day)) {
      if (v === null || typeof v !== 'object') continue;
      const p = blank();
      for (const f of FIELDS) if (typeof v[f] === 'string') p[f] = v[f].slice(0, 1500);
      out[k][name.slice(0, 30)] = p;
    }
  }
  return out;
}

let team = teamFrom(dash.props);
let notes = {};
try {
  notes = clean(await dash.storage.get('notes'));
} catch (err) {
  dash.log('could not read notes:', err.code ?? err);
}
let today = dayKey(new Date());
let shown = today;
let tab = team[0];
let timer;

const entry = (k, name) => notes[k]?.[name];
const editable = (name) => ((notes[shown] ??= {})[name] ??= blank());

function lastPlan(name, before) {
  const earlier = Object.keys(notes)
    .filter((k) => k < before && (entry(k, name)?.today ?? '').trim() !== '')
    .sort();
  return earlier.length > 0 ? entry(earlier[earlier.length - 1], name).today : '';
}

// Save a second after the last keystroke, which keeps well under 60 writes a minute.
function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const oldest = dayKey(addDays(new Date(), -KEEP_DAYS));
    const kept = {};
    for (const [k, day] of Object.entries(notes)) {
      if (k < oldest) continue;
      const people = Object.entries(day).filter(([, p]) => !isEmpty(p));
      if (people.length > 0) kept[k] = Object.fromEntries(people);
    }
    notes = kept;
    dash.storage.set('notes', notes).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function button(text, onClick, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  if (cls) b.className = cls;
  b.addEventListener('click', onClick);
  return b;
}

function drawHeader() {
  $('day').textContent =
    shown === today
      ? `Today · ${fmtShort.format(parseDay(shown))}`
      : fmtLong.format(parseDay(shown));
  nextBtn.disabled = shown >= today;
  $('to-today').hidden = shown === today;
  const filled = team.filter((n) => !isEmpty(entry(shown, n))).length;
  const blocked = team.filter((n) => (entry(shown, n)?.blockers ?? '').trim() !== '').length;
  $('summary').textContent = `${String(filled)} of ${String(team.length)} in${
    blocked > 0 ? ` · ${String(blocked)} blocked` : ''
  }`;
}

function drawTabs() {
  tabs.replaceChildren(
    ...[TEAM, ...team].map((name) => {
      const b = button('', () => {
        tab = name;
        drawTabs();
        drawMain();
        drawHistory();
      });
      b.setAttribute('aria-pressed', String(tab === name));
      if (name === TEAM) b.textContent = 'Team';
      else {
        const p = entry(shown, name);
        const mark = document.createElement('span');
        const blocked = (p?.blockers ?? '').trim() !== '';
        mark.className = blocked ? 'mark blocked' : isEmpty(p) ? 'mark' : 'mark in';
        mark.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = name;
        b.append(mark, label);
        b.title = blocked ? `${name}: blocked` : isEmpty(p) ? `${name}: not in yet` : `${name}: in`;
      }
      return b;
    }),
  );
}

function drawPerson(name) {
  const p = entry(shown, name) ?? blank();
  const plan = lastPlan(name, shown);
  main.replaceChildren(
    ...FIELDS.map((f) => {
      const wrap = document.createElement('div');
      wrap.className = 'field';
      const head = document.createElement('div');
      head.className = 'field-head';
      const label = document.createElement('label');
      label.htmlFor = `f-${f}`;
      label.textContent = LABELS[f];
      head.append(label);
      const area = document.createElement('textarea');
      area.id = `f-${f}`;
      area.maxLength = 1500;
      area.placeholder = HINTS[f];
      area.value = p[f];
      if (f === 'yesterday' && p.yesterday.trim() === '' && plan !== '') {
        const use = button(
          'Use last plan',
          () => {
            editable(name).yesterday = plan;
            area.value = plan;
            use.remove();
            save();
            drawHeader();
            drawTabs();
            drawHistory();
            area.focus();
          },
          'small',
        );
        head.append(use);
      }
      area.addEventListener('input', () => {
        editable(name)[f] = area.value.slice(0, 1500);
        save();
        drawHeader();
        drawTabs();
        drawHistory();
      });
      wrap.append(head, area);
      return wrap;
    }),
  );
}

function drawTeam() {
  const grid = document.createElement('div');
  grid.className = 'team';
  for (const name of team) {
    const p = entry(shown, name);
    const card = document.createElement('div');
    card.className = 'card';
    if ((p?.blockers ?? '').trim() !== '') card.classList.add('blocked');
    const title = document.createElement('strong');
    title.textContent = name;
    card.append(title);
    for (const f of FIELDS) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      const h = document.createElement('h3');
      h.textContent = LABELS[f];
      const text = document.createElement('p');
      const value = (p?.[f] ?? '').trim();
      text.textContent = value || (f === 'blockers' ? 'None' : 'Not written');
      if (!value) text.className = 'none';
      cell.append(h, text);
      card.append(cell);
    }
    grid.append(card);
  }
  main.replaceChildren(grid);
}

function drawMain() {
  if (tab === TEAM) drawTeam();
  else drawPerson(tab);
}

// Earlier days with notes for this teammate (or anyone, on the Team tab), newest first.
function drawHistory() {
  const days = Object.keys(notes)
    .filter((k) =>
      tab === TEAM ? team.some((n) => !isEmpty(entry(k, n))) : !isEmpty(entry(k, tab)),
    )
    .sort()
    .reverse()
    .slice(0, 60);
  $('no-history').hidden = days.length > 0;
  historyList.replaceChildren(
    ...days.map((k) => {
      const li = document.createElement('li');
      const b = button('', () => {
        shown = k;
        drawAll();
      });
      if (k === shown) b.setAttribute('aria-current', 'date');
      const when = document.createElement('span');
      when.textContent = k === today ? 'Today' : fmtShort.format(parseDay(k));
      const line = document.createElement('span');
      line.className = 'line';
      if (tab === TEAM) {
        const n = team.filter((name) => !isEmpty(entry(k, name))).length;
        line.textContent = `${String(n)} of ${String(team.length)} in`;
      } else {
        const p = entry(k, tab);
        line.textContent = (p.today || p.yesterday || p.blockers).split('\n')[0];
      }
      b.append(when, line);
      li.append(b);
      return li;
    }),
  );
}

function drawAll() {
  drawHeader();
  drawTabs();
  drawMain();
  drawHistory();
}

function asText() {
  const lines = [`Standup · ${fmtLong.format(parseDay(shown))}`];
  for (const name of team) {
    const p = entry(shown, name);
    if (isEmpty(p)) continue;
    lines.push('', name);
    for (const f of FIELDS) {
      const value = p[f].trim();
      if (value === '' && f !== 'blockers') continue;
      lines.push(`  ${LABELS[f]}: ${(value || 'none').replace(/\n+/gu, '; ')}`);
    }
  }
  if (lines.length === 1) lines.push('', 'No notes yet.');
  return lines.join('\n');
}

$('copy').addEventListener('click', async () => {
  const text = asText();
  copyText.value = text;
  copyBox.hidden = false;
  let copied = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    copied = false; // the sandbox may not allow the clipboard
  }
  $('copy-msg').textContent = copied ? 'Copied to the clipboard.' : 'Press Ctrl+C (⌘C) to copy.';
  copyText.focus();
  copyText.select();
});
$('copy-close').addEventListener('click', () => {
  copyBox.hidden = true;
});

$('prev').addEventListener('click', () => {
  shown = dayKey(addDays(parseDay(shown), -1));
  drawAll();
});
nextBtn.addEventListener('click', () => {
  if (shown < today) shown = dayKey(addDays(parseDay(shown), 1));
  drawAll();
});
$('to-today').addEventListener('click', () => {
  shown = today;
  drawAll();
});

// Move to the new day just after midnight, if the pane was showing today.
function atMidnight() {
  const next = addDays(new Date(), 1);
  setTimeout(
    () => {
      const was = today;
      today = dayKey(new Date());
      if (shown === was) shown = today;
      drawAll();
      atMidnight();
    },
    next.getTime() - Date.now() + 1000,
  );
}

dash.onProps((props) => {
  team = teamFrom(props);
  if (tab !== TEAM && !team.includes(tab)) tab = team[0];
  drawAll();
});
drawAll();
atMidnight();
