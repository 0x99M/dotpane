// Template: a sortable table. Every 10 minutes one secret-free GET; clicking a heading sorts by
// that column (again to reverse), and aria-sort tells screen readers which one is sorted.
const rows = document.getElementById('rows');
const msg = document.getElementById('msg');
const headings = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('[data-sort]')]);
const count = new Intl.NumberFormat();
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
/** @type {{ name: string, stars: number, forks: number, pushed: number }[]} */
let data = [];
let sortBy = 'stars';
let descending = true;

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

function cell(text, numeric) {
  const td = document.createElement('td');
  if (numeric) td.className = 'num';
  td.textContent = text;
  return td;
}

function render() {
  const sorted = [...data].sort((a, b) => {
    const x = a[sortBy];
    const y = b[sortBy];
    const order = typeof x === 'string' ? x.localeCompare(String(y)) : Number(x) - Number(y);
    return descending ? -order : order;
  });
  for (const button of headings) {
    const th = /** @type {HTMLElement} */ (button.parentElement);
    if (button.dataset.sort === sortBy)
      th.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
    else th.removeAttribute('aria-sort');
  }
  rows.replaceChildren(
    ...sorted.map((r) => {
      const tr = document.createElement('tr');
      tr.append(
        cell(r.name, false),
        cell(count.format(r.stars), true),
        cell(count.format(r.forks), true),
        cell(Number.isFinite(r.pushed) ? day.format(r.pushed) : '', true),
      );
      return tr;
    }),
  );
}

for (const button of headings)
  button.addEventListener('click', () => {
    const key = String(button.dataset.sort);
    descending = key === sortBy ? !descending : key !== 'name';
    sortBy = key;
    render();
  });

async function load() {
  msg.hidden = true;
  const org = String(dash.props.org ?? '').trim();
  if (!/^[\w.-]{1,39}$/u.test(org)) return show('Set a GitHub organisation in settings.');
  document.getElementById('title').textContent = org;
  try {
    const res = await dash.fetch(
      `https://api.github.com/orgs/${org}/repos?per_page=100&sort=pushed`,
      {
        headers: { accept: 'application/vnd.github+json' },
        cache: 300,
      },
    );
    if (res.status === 404) return show('No such organisation.');
    if (!res.ok) return show(`GitHub answered ${String(res.status)}.`);
    const body = /** @type {any} */ (await res.json());
    data = (Array.isArray(body) ? body : []).map((r) => ({
      name: String(r?.name ?? ''),
      stars: Number(r?.stargazers_count) || 0,
      forks: Number(r?.forks_count) || 0,
      pushed: Date.parse(String(r?.pushed_at ?? '')),
    }));
    document.getElementById('count').textContent = `${String(data.length)} repositories`;
    render();
  } catch (err) {
    show(`Could not reach GitHub (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(600, load);
dash.onProps(load);
