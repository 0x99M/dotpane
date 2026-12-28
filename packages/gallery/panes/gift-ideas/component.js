// Gift ideas grouped by person, each with an occasion and a bought tick. Kept in dash.storage,
// so the list is still there after a reload.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const MAX = 100;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Stored data comes back as whatever was saved; keep only well-formed ideas.
function clean(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((x) => isObj(x) && str(x.idea, 60) !== '' && str(x.person, 30) !== '')
    .map((x, i) => ({
      id: Number.isFinite(x.id) ? x.id : i + 1,
      idea: str(x.idea, 60),
      person: str(x.person, 30),
      occasion: str(x.occasion, 30),
      bought: x.bought === true,
    }))
    .slice(0, MAX);
}

let hide = dash.props.hideBought === true;
let ideas = [];
try {
  ideas = clean(await dash.storage.get('ideas'));
} catch (err) {
  dash.log('could not read ideas:', err.code ?? err);
}
let timer;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('ideas', ideas).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function btn(text, cls, onClick, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  if (label) b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

// The × button asks "Sure?" first, as the sandbox has no confirm().
function removeButton(x) {
  const b = btn('×', 'del', () => {
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1';
      b.textContent = 'Sure?';
      setTimeout(() => {
        b.dataset.armed = '';
        b.textContent = '×';
      }, 3000);
      return;
    }
    ideas = ideas.filter((y) => y.id !== x.id);
    save();
    render();
  });
  b.setAttribute('aria-label', `Delete ${x.idea}`);
  return b;
}

function render(focusId) {
  const people = [...new Set(ideas.map((x) => x.person))].sort((a, b) => a.localeCompare(b));
  /** @type {HTMLButtonElement | undefined} */
  let focus;
  const nodes = [];
  for (const person of people) {
    const all = ideas.filter((x) => x.person === person);
    const shown = all.filter((x) => !hide || !x.bought);
    const got = all.filter((x) => x.bought).length;
    if (shown.length === 0 && hide) continue;
    const h = el('h3', '');
    h.append(el('span', '', person), el('span', 'count', `${got} of ${all.length} bought`));
    const ul = el('ul');
    for (const x of shown.sort((a, b) => Number(a.bought) - Number(b.bought))) {
      const li = el('li', x.bought ? 'done' : '');
      const tick = btn(
        x.bought ? '✓' : '',
        'tick',
        () => {
          x.bought = !x.bought;
          save();
          render(x.id);
        },
        `${x.idea} for ${person}, bought`,
      );
      tick.setAttribute('aria-pressed', String(x.bought));
      if (x.id === focusId) focus = tick;
      const text = el('span', 'idea');
      text.append(el('span', 'name', x.idea));
      if (x.occasion) text.append(el('span', 'tag', x.occasion));
      li.append(tick, text, removeButton(x));
      ul.append(li);
    }
    nodes.push(h, ul);
  }
  $('list').replaceChildren(...nodes);
  $('empty').hidden = nodes.length > 0;
  $('empty').textContent =
    ideas.length > 0 ? 'Everything is bought.' : 'No ideas yet. Add one below.';
  const open = ideas.filter((x) => !x.bought).length;
  $('score').textContent =
    ideas.length > 0
      ? `${open} to buy · ${people.length} ${people.length === 1 ? 'person' : 'people'}`
      : '';
  $('people').replaceChildren(
    ...people.map((p) => {
      const o = document.createElement('option');
      o.value = p;
      return o;
    }),
  );
  focus?.focus();
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const idea = str($('idea').value, 60);
  const person = str($('person').value, 30);
  if (idea === '' || person === '' || ideas.length >= MAX) return;
  const id = Math.max(0, ...ideas.map((x) => x.id)) + 1;
  ideas.push({ id, idea, person, occasion: str($('occasion').value, 30), bought: false });
  save();
  $('idea').value = '';
  render();
  $('idea').focus();
});

dash.onProps((props) => {
  hide = props.hideBought === true;
  render();
});
render();
