// A hiragana and katakana quiz: one kana, four readings to choose from. Runs in the browser
// only; the score and best streak are kept in dash.storage.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const BASIC =
  'a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo ya yu yo ra ri ru re ro wa wo n';
const VOICED = 'ga gi gu ge go za ji zu ze zo da ji zu de do ba bi bu be bo pa pi pu pe po';
const HIRA = [
  'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん',
  'がぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ',
];
const KATA = [
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン',
  'ガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポ',
];

function table(romaji, hira, kata) {
  const r = romaji.split(' ');
  return r.map((reading, i) => ({ reading, hira: [...hira][i], kata: [...kata][i] }));
}
const ROWS = [table(BASIC, HIRA[0], KATA[0]), table(VOICED, HIRA[1], KATA[1])];

let pool = [];
let question = null;
let locked = false;
let stats = { right: 0, total: 0, streak: 0, best: 0 };

const saved = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
if (saved && ['right', 'total', 'streak', 'best'].every((k) => Number.isInteger(saved[k])))
  stats = { right: saved.right, total: saved.total, streak: saved.streak, best: saved.best };

function build(props) {
  const rows = props.voiced === true ? [...ROWS[0], ...ROWS[1]] : ROWS[0];
  const script = String(props.script ?? 'Hiragana');
  pool = [];
  for (const k of rows) {
    if (script !== 'Katakana') pool.push({ kana: k.hira, reading: k.reading });
    if (script !== 'Hiragana') pool.push({ kana: k.kata, reading: k.reading });
  }
  next();
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function next() {
  locked = false;
  let q = pick(pool);
  if (question && pool.length > 1) while (q.kana === question.kana) q = pick(pool);
  question = q;
  // Three other readings, all different from the answer and from each other.
  const others = [...new Set(pool.map((p) => p.reading))].filter((r) => r !== q.reading);
  const wrong = [];
  while (wrong.length < 3 && others.length > 0)
    wrong.push(others.splice(Math.floor(Math.random() * others.length), 1)[0]);
  const options = [q.reading, ...wrong].sort(() => Math.random() - 0.5);
  $('kana').textContent = q.kana;
  $('kana').setAttribute('aria-label', `Kana ${q.kana}`);
  $('choices').replaceChildren(
    ...options.map((reading) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = reading;
      b.addEventListener('click', () => answer(b, reading));
      return b;
    }),
  );
  $('status').textContent = 'Pick the reading.';
  $('status').className = 'status';
  show();
}

function answer(button, reading) {
  if (locked) return;
  locked = true;
  const ok = reading === question.reading;
  stats.total += 1;
  if (ok) {
    stats.right += 1;
    stats.streak += 1;
    stats.best = Math.max(stats.best, stats.streak);
  } else stats.streak = 0;
  for (const b of $('choices').children) {
    if (b.textContent === question.reading) b.classList.add('right');
    b.disabled = true;
  }
  if (!ok) button.classList.add('wrong');
  $('status').textContent = ok ? 'Right!' : `${question.kana} is “${question.reading}”.`;
  $('status').className = ok ? 'status good' : 'status bad';
  show();
  dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));
  setTimeout(next, ok ? 700 : 1600);
}

function show() {
  $('score').textContent = `${stats.right} / ${stats.total}`;
  $('streak').textContent = `Streak ${stats.streak} · best ${stats.best}`;
}

build(dash.props);
dash.onProps(build);
