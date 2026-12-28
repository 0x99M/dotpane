// Unix permissions with setuid, setgid and sticky: boxes, octal, ls -l strings and chmod changes
// (u+x,g-w,o=) kept in step, explained for files or folders, with commands to copy and a umask
// calculator. The mode, type, path and umask are kept in dash.storage.

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const pane = /** @type {HTMLElement} */ (document.querySelector('.pane'));
const CLASSES = [
  { key: 'u', name: 'Owner', shift: 6, special: 0o4000, sname: 'setuid' },
  { key: 'g', name: 'Group', shift: 3, special: 0o2000, sname: 'setgid' },
  { key: 'o', name: 'Others', shift: 0, special: 0o1000, sname: 'sticky' },
];
const PRESETS = [
  ['644', 'Normal file'],
  ['600', 'Private file, like an SSH key'],
  ['400', 'Read-only for the owner'],
  ['755', 'Program or folder'],
  ['700', 'Private folder'],
  ['775', 'Shared with the group'],
  ['2775', 'Group folder: new files get its group'],
  ['1777', 'Shared drop folder, like /tmp'],
  ['4755', 'Program that runs as its owner'],
];
const UMASKS = [
  ['022', 'Usual default: only you can write'],
  ['002', 'Your group can write too'],
  ['027', 'Others get nothing'],
  ['077', 'Private: only you'],
];
const S = { mode: 0o755, type: 'd', path: './site', umask: '022', prop: '' };
let saveTimer;
let typing;

const isDir = () => S.type === 'd';
const oct = (m) => m.toString(8).padStart(m > 0o777 ? 4 : 3, '0');
const oct4 = (m) => m.toString(8).padStart(4, '0');

function lsString(m, type = S.type) {
  let out = type;
  for (const c of CLASSES) {
    const bits = (m >> c.shift) & 7;
    out += bits & 4 ? 'r' : '-';
    out += bits & 2 ? 'w' : '-';
    const x = bits & 1;
    if (m & c.special) out += c.key === 'o' ? (x ? 't' : 'T') : x ? 's' : 'S';
    else out += x ? 'x' : '-';
  }
  return out;
}

function symbolicChmod(m) {
  return CLASSES.map((c) => {
    const bits = (m >> c.shift) & 7;
    let p = `${bits & 4 ? 'r' : ''}${bits & 2 ? 'w' : ''}${bits & 1 ? 'x' : ''}`;
    if (m & c.special) p += c.key === 'o' ? 't' : 's';
    return `${c.key}=${p}`;
  }).join(',');
}

// ---- parsing -------------------------------------------------------------------------------------

function parseOctal(text) {
  return /^[0-7]{1,4}$/u.test(text) ? parseInt(text, 8) : null;
}

function parseLs(text) {
  const t = text.length === 10 ? text.slice(1) : text;
  if (t.length !== 9 || (text.length === 10 && !/^[-dlcbps]/u.test(text))) return null;
  let m = 0;
  for (const [i, c] of CLASSES.entries()) {
    const [r, w, x] = t.slice(i * 3, i * 3 + 3);
    if (!'r-'.includes(r) || !'w-'.includes(w)) return null;
    const sp = c.key === 'o' ? 'tT' : 'sS';
    if (!`x-${sp}`.includes(x)) return null;
    m |=
      ((r === 'r' ? 4 : 0) | (w === 'w' ? 2 : 0) | (x === 'x' || x === sp[0] ? 1 : 0)) << c.shift;
    if (sp.includes(x)) m |= c.special;
  }
  return { mode: m, type: text.length === 10 ? (text[0] === 'd' ? 'd' : '-') : null };
}

// A chmod change like "u+x,g-w,o=", "a+rX" or "g=u", applied the way chmod does it.
function applyChmod(expr, start, dir) {
  let m = start;
  for (const clause of expr.split(',')) {
    const found = /^([ugoa]*)((?:[-+=](?:[ugo]|[rwxXst]*))+)$/u.exec(clause.trim());
    if (!found) throw new Error(`“${clause.trim() || ' '}” is not a chmod change`);
    let who = found[1].replaceAll('a', 'ugo');
    if (who === '') who = 'ugo';
    for (const [, op, perms] of found[2].matchAll(/([-+=])([ugo]|[rwxXst]*)/gu)) {
      for (const c of CLASSES.filter((k) => who.includes(k.key))) {
        let bits = 0;
        let special = 0;
        if (/^[ugo]$/u.test(perms)) {
          const from = CLASSES.find((k) => k.key === perms);
          bits = (m >> from.shift) & 7;
        } else {
          if (perms.includes('r')) bits |= 4;
          if (perms.includes('w')) bits |= 2;
          if (perms.includes('x') || (perms.includes('X') && (dir || (m & 0o111) !== 0))) bits |= 1;
          if (perms.includes('s') && c.key !== 'o') special = c.special;
          if (perms.includes('t') && c.key === 'o') special = c.special;
        }
        if (op === '+') m |= (bits << c.shift) | special;
        else if (op === '-') m &= ~((bits << c.shift) | special);
        else {
          m &= ~(7 << c.shift);
          // chmod keeps setgid on folders unless it is named.
          if (!(dir && c.key === 'g')) m &= ~c.special;
          m |= (bits << c.shift) | special;
        }
      }
    }
  }
  return m;
}

// ---- drawing -------------------------------------------------------------------------------------

const el = (tag, cls = '', text = '') => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
};

for (const c of CLASSES) {
  const tr = el('tr');
  const th = el('th', '', c.name);
  th.scope = 'row';
  tr.append(th);
  const boxes = [
    [4 << c.shift, 'read'],
    [2 << c.shift, 'write'],
    [1 << c.shift, 'run'],
    [c.special, c.sname],
  ];
  for (const [bit, word] of boxes) {
    const td = el('td');
    const box = el('input');
    box.type = 'checkbox';
    box.dataset.bit = String(bit);
    box.setAttribute('aria-label', word === c.sname ? `${c.sname}` : `${c.name} can ${word}`);
    box.addEventListener('change', () => {
      S.mode = box.checked ? S.mode | Number(bit) : S.mode & ~Number(bit);
      $('msg').textContent = '';
      $('entry').value = oct(S.mode);
      draw();
    });
    td.append(box);
    if (word === c.sname) td.append(el('small', '', c.sname));
    tr.append(td);
  }
  $('rows').append(tr);
}

for (const [mode, label] of PRESETS) {
  const b = el('button', 'chip', mode);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', `${mode}: ${label}`);
  b.addEventListener('click', () => {
    S.mode = parseInt(mode, 8);
    if (/^[127]/u.test(mode) && mode.length === 4) S.type = mode.startsWith('4') ? '-' : 'd';
    $('entry').value = mode;
    $('msg').textContent = label;
    $('msg').className = 'msg';
    draw();
  });
  $('presets').append(b);
}

function sentence(c, m) {
  const bits = (m >> c.shift) & 7;
  /** @type {[number, string][]} */
  const verbs = isDir()
    ? [
        [4, 'list its contents'],
        [2, 'change its entries'],
        [1, 'enter it'],
      ]
    : [
        [4, 'read it'],
        [2, 'change it'],
        [1, 'run it as a program'],
      ];
  const can = verbs.filter(([b]) => bits & b).map(([, v]) => v);
  if (can.length === 0) return `${c.name}: no access.`;
  const list = can.length === 1 ? can[0] : `${can.slice(0, -1).join(', ')} and ${can.at(-1)}`;
  let text = `${c.name} can ${list}.`;
  if (isDir() && bits & 2 && !(bits & 1)) text += ' Write does nothing without run.';
  if (isDir() && bits & 4 && !(bits & 1)) text += ' Without run, only names can be listed.';
  return text;
}

function explain(m) {
  const lines = CLASSES.map((c) => sentence(c, m));
  if (m & 0o4000)
    lines.push(
      isDir()
        ? 'setuid: ignored on folders by most systems.'
        : 'setuid: the program runs with the rights of the file’s owner, whoever starts it.',
    );
  if (m & 0o2000)
    lines.push(
      isDir()
        ? 'setgid: new files and folders inside get this folder’s group.'
        : 'setgid: the program runs with the rights of the file’s group.',
    );
  if (m & 0o1000)
    lines.push(
      isDir()
        ? 'Sticky: in this folder, only an entry’s owner (or root) can delete or rename it.'
        : 'Sticky: has no effect on files on modern systems.',
    );
  const warns = [];
  if ((m & 0o777) === 0o777) warns.push('Everyone can do everything here.');
  else if (m & 0o002 && !(isDir() && m & 0o1000))
    warns.push(
      isDir()
        ? 'Anyone can delete or rename what is inside: add the sticky bit, or remove write for others.'
        : 'Anyone on the system can change this file.',
    );
  if (m & 0o6000 && m & 0o022 && !isDir())
    warns.push('A setuid or setgid program that others can change is a security hole.');
  if (m & 0o4000 && !(m & 0o100))
    warns.push('setuid without run for the owner shows as S and has no effect.');
  if (m & 0o2000 && !(m & 0o010) && !isDir())
    warns.push(
      'setgid without run for the group shows as S: on some systems it means mandatory locking.',
    );
  if (m & 0o1000 && !(m & 0o001) && isDir())
    warns.push('Sticky without run for others shows as T: others cannot enter the folder.');
  if (!(m & 0o400)) warns.push('The owner cannot read it.');
  return { lines, warns };
}

function quote(p) {
  return /^[\w./~-]+$/u.test(p) ? p : `'${p.replaceAll("'", "'\\''")}'`;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = el('textarea', 'offscreen');
    area.value = text;
    document.body.append(area);
    area.select();
    let ok;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

function drawCommands() {
  const p = quote(S.path.trim() || '.');
  const cmds = [
    [`chmod ${oct(S.mode)} ${p}`, 'Octal'],
    [`chmod ${symbolicChmod(S.mode)} ${p}`, 'Symbolic'],
    [
      `find ${p} -type ${isDir() ? 'd' : 'f'} -exec chmod ${oct(S.mode)} {} +`,
      `Every ${isDir() ? 'folder' : 'file'} below`,
    ],
  ];
  $('cmds').replaceChildren(
    ...cmds.map(([cmd, label]) => {
      const li = el('li');
      const code = el('code', '', cmd);
      code.title = label;
      const b = el('button', 'copy', 'Copy');
      b.type = 'button';
      b.setAttribute('aria-label', `Copy the ${label.toLowerCase()} command`);
      b.addEventListener('click', async () => {
        b.textContent = (await copyText(cmd)) ? 'Copied' : 'Failed';
        setTimeout(() => (b.textContent = 'Copy'), 1500);
      });
      li.append(el('small', '', label), code, b);
      return li;
    }),
  );
}

function draw() {
  for (const box of /** @type {NodeListOf<HTMLInputElement>} */ (
    document.querySelectorAll('[data-bit]')
  ))
    box.checked = (S.mode & Number(box.dataset.bit)) !== 0;
  $('type').value = S.type;
  $('oct').textContent = oct4(S.mode);
  $('sym').textContent = lsString(S.mode);
  const { lines, warns } = explain(S.mode);
  $('explain').replaceChildren(...lines.map((l) => el('li', '', l)));
  $('warn').replaceChildren(...warns.map((w) => el('li', '', w)));
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.chip')))
    b.setAttribute('aria-pressed', String(parseInt(b.textContent, 8) === S.mode));
  drawCommands();
  save();
}

function drawUmask() {
  const text = String(S.umask).trim();
  const u = parseOctal(text);
  const out = $('umask-out');
  if (u === null || u > 0o777) {
    $('umask-msg').textContent = 'Type three octal digits, like 022.';
    out.replaceChildren();
    return;
  }
  $('umask-msg').textContent = '';
  const file = 0o666 & ~u;
  const dir = 0o777 & ~u;
  const allowed = 0o777 & ~u;
  const rows = [
    ['New files', `${oct(file)}  ${lsString(file, '-')}`],
    ['New folders', `${oct(dir)}  ${lsString(dir, 'd')}`],
    ['umask -S', symbolicChmod(allowed)],
    ['Set it with', `umask ${u.toString(8).padStart(3, '0')}`],
  ];
  out.replaceChildren(...rows.flatMap(([k, v]) => [el('dt', '', k), el('dd', '', v)]));
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.umask-chip')))
    b.setAttribute('aria-pressed', String(b.dataset.u === text));
  save();
}

for (const [u, label] of UMASKS) {
  const b = el('button', 'chip umask-chip');
  b.type = 'button';
  b.dataset.u = u;
  b.append(el('b', '', u), ` ${label}`);
  b.addEventListener('click', () => {
    S.umask = u;
    $('umask').value = u;
    drawUmask();
  });
  $('umask-presets').append(b);
}

// ---- input --------------------------------------------------------------------------------------

function readEntry(applyChange) {
  const text = $('entry').value.trim();
  const msg = $('msg');
  msg.className = 'msg';
  if (text === '') {
    msg.textContent = '';
    return;
  }
  const o = parseOctal(text);
  if (o !== null) {
    S.mode = o;
    msg.textContent = '';
    draw();
    return;
  }
  const ls = parseLs(text);
  if (ls) {
    S.mode = ls.mode;
    if (ls.type) S.type = ls.type;
    msg.textContent = `Read as ls -l: ${oct4(ls.mode)}`;
    draw();
    return;
  }
  if (!applyChange) {
    msg.textContent = /^[ugoa]*[-+=]/u.test(text)
      ? 'Press Apply (or Enter) to apply this change to the mode below.'
      : '';
    return;
  }
  try {
    const before = S.mode;
    S.mode = applyChmod(text, S.mode, isDir());
    msg.textContent = `${text}: ${oct4(before)} → ${oct4(S.mode)}`;
    msg.className = 'msg ok';
    draw();
  } catch (err) {
    msg.textContent = `${err.message}. Try 0755, rwxr-xr-x or u+x,g-w.`;
    msg.className = 'msg bad';
  }
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('state', S).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

function setTab(tab) {
  pane.dataset.tab = tab;
  for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
    t.setAttribute('aria-selected', String(t.dataset.tab === tab));
}

for (const t of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  t.addEventListener('click', () => setTab(t.dataset.tab));
$('entry').addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(() => readEntry(false), 250);
});
$('entry').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') readEntry(true);
});
$('apply').addEventListener('click', () => readEntry(true));
$('type').addEventListener('change', () => {
  S.type = $('type').value;
  draw();
});
$('path').addEventListener('input', () => {
  S.path = $('path').value;
  drawCommands();
  save();
});
$('umask').addEventListener('input', () => {
  S.umask = $('umask').value;
  drawUmask();
});

function fromProps(props) {
  const m = parseOctal(String(props.mode ?? '').trim());
  if (m !== null) S.mode = m;
  S.type = props.type === 'File' ? '-' : 'd';
  if (typeof props.path === 'string' && props.path.trim() !== '') S.path = props.path;
  S.prop = `${props.mode}|${props.type}|${props.path}`;
}

fromProps(dash.props);
try {
  /** @type {any} */
  const saved = await dash.storage.get('state');
  // Saved state wins unless the props changed since it was saved.
  if (saved && typeof saved === 'object' && saved.prop === S.prop) {
    if (Number.isInteger(saved.mode) && saved.mode >= 0 && saved.mode <= 0o7777)
      S.mode = saved.mode;
    if (saved.type === 'd' || saved.type === '-') S.type = saved.type;
    if (typeof saved.path === 'string') S.path = saved.path;
    if (typeof saved.umask === 'string') S.umask = saved.umask;
  }
} catch (err) {
  dash.log('could not read the saved mode:', err.code ?? err);
}
dash.onProps((props) => {
  fromProps(props);
  $('path').value = S.path;
  $('entry').value = oct(S.mode);
  draw();
});
$('entry').value = oct(S.mode);
$('path').value = S.path;
$('umask').value = S.umask;
setTab('mode');
draw();
drawUmask();
