// Rolls dice notation (2d6+3, 4d6kh3, 2d20kl1, d%) with crypto.getRandomValues, charts the chance
// of every total (exact, or from 20,000 simulated rolls when dice are dropped), and keeps a history.
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const QUICK = [
  ['d4', '1d4'],
  ['d6', '1d6'],
  ['d8', '1d8'],
  ['d10', '1d10'],
  ['d12', '1d12'],
  ['d20', '1d20'],
  ['d100', '1d100'],
  ['Advantage', '2d20kh1'],
  ['Disadvantage', '2d20kl1'],
  ['Stat', '4d6kh3'],
];
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const stored = await dash.storage.get('history').catch(() => undefined);
let history = Array.isArray(stored)
  ? stored
      .filter(
        (h) =>
          typeof h?.n === 'string' &&
          Number.isFinite(h.t) &&
          typeof h.d === 'string' &&
          Number.isFinite(h.at),
      )
      .slice(0, 60)
  : [];
let rolling = false;
let last = null; // { n, total }

function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do window.crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % n;
}

// "2d6+1d4-1" → [{ sign, n, sides, keep }, { sign, flat }]. Throws with a message for people.
function parse(src) {
  const s = src.toLowerCase().replace(/\s+/g, '');
  if (s === '') throw new Error('Type some dice, such as 2d6+3');
  if (s.length > 60) throw new Error('That is too long');
  const re = /([+-]?)(?:(\d*)d(\d+|%)(?:k([hl]?)(\d+))?|(\d+))/y;
  const terms = [];
  let dice = 0;
  while (re.lastIndex < s.length) {
    const m = re.exec(s);
    if (m === null || (terms.length > 0 && m[1] === ''))
      throw new Error('Use dice like 2d6, 4d6kh3 or 1d20+5');
    const sign = m[1] === '-' ? -1 : 1;
    if (m[6] !== undefined) {
      terms.push({ sign, flat: Math.min(Number(m[6]), 100000) });
      continue;
    }
    const n = m[2] === '' ? 1 : Number(m[2]);
    const sides = m[3] === '%' ? 100 : Number(m[3]);
    if (n < 1 || n > 100) throw new Error('Roll 1 to 100 dice at a time');
    if (sides < 2 || sides > 1000) throw new Error('Dice have 2 to 1000 sides');
    let keep = null;
    if (m[5] !== undefined) {
      const k = Number(m[5]);
      if (k < 1 || k > n) throw new Error(`Keep between 1 and ${n} of ${n}d${sides}`);
      keep = { high: m[4] !== 'l', k };
    }
    dice += n;
    terms.push({ sign, n, sides, keep });
  }
  if (dice > 200) throw new Error('Roll at most 200 dice');
  return terms;
}

// One roll with the given random source: { total, dice: [{ v, sides, dropped }] }.
function rollTerms(terms, rnd) {
  let total = 0;
  const dice = [];
  for (const t of terms) {
    if (t.flat !== undefined) {
      total += t.sign * t.flat;
      continue;
    }
    const vals = Array.from({ length: t.n }, () => rnd(t.sides) + 1);
    let kept = vals.map((_, i) => i);
    if (t.keep) {
      kept.sort((a, b) => (t.keep.high ? vals[b] - vals[a] : vals[a] - vals[b]));
      kept = kept.slice(0, t.keep.k);
    }
    vals.forEach((v, i) => {
      const dropped = !kept.includes(i);
      if (!dropped) total += t.sign * v;
      dice.push({ v, sides: t.sides, dropped });
    });
  }
  return { total, dice };
}

// The chance of every total: exact by convolution when nothing is dropped and the work is small,
// otherwise counted from 20,000 simulated rolls.
function distribution(terms) {
  let work = 0;
  let width = 1;
  for (const t of terms)
    if (t.n) {
      work += t.n * width * t.sides;
      width += t.n * (t.sides - 1);
    }
  const exact = terms.every((t) => !t.keep) && work < 3e6;
  const counts = new Map();
  if (exact) {
    let min = 0;
    let p = [1];
    for (const t of terms) {
      if (t.flat !== undefined) {
        min += t.sign * t.flat;
        continue;
      }
      for (let d = 0; d < t.n; d += 1) {
        const next = new Array(p.length + t.sides - 1).fill(0);
        for (let i = 0; i < p.length; i += 1)
          for (let f = 0; f < t.sides; f += 1) next[i + f] += p[i] / t.sides;
        p = next;
        min += t.sign > 0 ? 1 : -t.sides; // a face f (0-based) is 1 + f, or −sides + f
      }
    }
    p.forEach((v, i) => counts.set(min + i, v));
  } else {
    const rnd = (n) => Math.floor(Math.random() * n); // fine for a chart, never for a roll
    for (let i = 0; i < 20000; i += 1) {
      const { total } = rollTerms(terms, rnd);
      counts.set(total, (counts.get(total) ?? 0) + 1 / 20000);
    }
  }
  return { exact, counts };
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('history', history).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function tile(d) {
  const span = document.createElement('span');
  span.className = `die${d.dropped ? ' dropped' : ''}${d.sides === 20 && d.v === 20 ? ' crit' : ''}`;
  span.textContent = String(d.v);
  return span;
}

function drawTray(dice) {
  const shown = dice.slice(0, 40);
  const nodes = shown.map(tile);
  if (dice.length > shown.length) {
    const more = document.createElement('span');
    more.className = 'more';
    more.textContent = `+${dice.length - shown.length} more`;
    nodes.push(more);
  }
  $('tray').replaceChildren(...nodes);
}

function drawChart(terms) {
  const { exact, counts } = distribution(terms);
  const totals = [...counts.keys()].sort((a, b) => a - b);
  const lo = totals[0];
  const hi = totals[totals.length - 1];
  const bins = Math.min(hi - lo + 1, 60);
  const size = (hi - lo + 1) / bins;
  const bars = new Array(bins).fill(0);
  let mean = 0;
  for (const [t, p] of counts) {
    bars[Math.min(Math.floor((t - lo) / size), bins - 1)] += p;
    mean += t * p;
  }
  const top = Math.max(...bars);
  const w = 300 / bins;
  const mark = last && last.n === $('notation').value ? last.total : null;
  const ns = 'http://www.w3.org/2000/svg';
  $('chart').replaceChildren(
    ...bars.map((p, i) => {
      const rect = document.createElementNS(ns, 'rect');
      const h = top > 0 ? (p / top) * 104 : 0;
      rect.setAttribute('x', String(i * w + w * 0.1));
      rect.setAttribute('width', String(w * 0.8));
      rect.setAttribute('y', String(110 - h));
      rect.setAttribute('height', String(h));
      const inBar = mark !== null && Math.min(Math.floor((mark - lo) / size), bins - 1) === i;
      rect.setAttribute('class', inBar ? 'hit' : '');
      return rect;
    }),
  );
  $('exact').textContent = exact ? '' : '(estimated)';
  $('min').textContent = String(lo);
  $('mean').textContent = `average ${mean.toFixed(1)}`;
  $('max').textContent = String(hi);
  $('chart').setAttribute(
    'aria-label',
    `Chance of each total from ${lo} to ${hi}, average ${mean.toFixed(1)}`,
  );
  if (mark === null) {
    $('odds').textContent = 'Roll to see how lucky you were.';
    return;
  }
  let atLeast = 0;
  for (const [t, p] of counts) if (t >= mark) atLeast += p;
  const pct = atLeast * 100;
  $('odds').textContent =
    `A total of ${mark} or more comes up ${pct < 0.1 ? 'under 0.1' : pct.toFixed(1)}% of the time.`;
}

function ago(at) {
  const min = Math.round((Date.now() - at) / 60000);
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  return min < 1440 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} d`;
}

function drawHistory() {
  $('history').replaceChildren(
    ...history.map((h) => {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', `${h.n} rolled ${h.t}, roll it again`);
      const parts = [
        ['n', h.n],
        ['t', String(h.t)],
        ['d', h.d],
        ['a', ago(h.at)],
      ];
      for (const [cls, text] of parts) {
        const span = document.createElement('span');
        span.className = cls;
        span.textContent = text;
        button.append(span);
      }
      button.addEventListener('click', () => {
        $('notation').value = h.n;
        roll();
      });
      li.append(button);
      return li;
    }),
  );
  $('no-history').hidden = history.length > 0;
}

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = message === '';
}

function preview() {
  try {
    const terms = parse($('notation').value);
    showError('');
    drawChart(terms);
  } catch (err) {
    showError(err.message);
  }
}

function roll() {
  if (rolling) return;
  let terms;
  try {
    terms = parse($('notation').value);
  } catch (err) {
    showError(err.message);
    return;
  }
  showError('');
  rolling = true;
  const result = rollTerms(terms, randomInt);
  let frames = reduceMotion ? 0 : 7;
  const step = () => {
    if (frames > 0) {
      frames -= 1;
      drawTray(rollTerms(terms, randomInt).dice);
      $('tray').classList.add('rolling');
      setTimeout(step, 60);
      return;
    }
    $('tray').classList.remove('rolling');
    drawTray(result.dice);
    const n = $('notation').value.trim();
    last = { n: $('notation').value, total: result.total };
    $('total').textContent = String(result.total);
    const kept = result.dice.filter((d) => !d.dropped).map((d) => d.v);
    const detail = kept.length > 12 ? `${kept.length} dice` : kept.join(' + ');
    $('detail').textContent = `${n}${detail ? ` · ${detail}` : ''}`;
    history = [{ n, t: result.total, d: detail, at: Date.now() }, ...history].slice(0, 60);
    save();
    drawHistory();
    drawChart(terms);
    rolling = false;
  };
  step();
}

$('quick').replaceChildren(
  ...QUICK.map(([label, notation]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.title = notation;
    button.addEventListener('click', () => {
      $('notation').value = notation;
      roll();
    });
    return button;
  }),
);
$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  roll();
});
$('notation').addEventListener('input', preview);
$('clear').addEventListener('click', () => {
  history = [];
  save();
  drawHistory();
});
function applyProps(props) {
  const n = String(props.notation ?? '').trim();
  $('notation').value = n === '' ? '2d6+3' : n.slice(0, 60);
  preview();
}
dash.onProps(applyProps);
applyProps(dash.props);
drawHistory();
