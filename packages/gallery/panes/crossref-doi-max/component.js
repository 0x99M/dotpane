// A citation desk on Crossref's keyless REST API: find a work by DOI or title (one call each),
// read it, walk its references, format citations locally in 7 styles, and keep a reading list
// in storage that exports in any style. The open work refreshes every 6 hours.
const API = 'https://api.crossref.org';
const STYLES = ['APA', 'MLA', 'Chicago', 'Harvard', 'IEEE', 'BibTeX', 'RIS'];
const MAX_LIST = 200;

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const input = /** @type {HTMLInputElement} */ ($('q'));
const view = $('view');
const status = $('status');

let tab = 'work';
let style = 'APA';
/** @type {any} */
let work = null;
let candidates = [];
let trail = [];
let mine = [];

function clean(value) {
  const doi = String(value ?? '')
    .trim()
    .replace(/^(https?:\/\/)?(dx\.)?doi\.org\//iu, '')
    .replace(/^doi:\s*/iu, '');
  return /^10\.\d{4,9}\/\S+$/u.test(doi) ? doi.slice(0, 200) : '';
}

const path = (doi) => doi.split('/').map(encodeURIComponent).join('/');
const plain = (s) =>
  String(s ?? '')
    .replace(/<[^>]*>/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, try again in a minute';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'Crossref took too long';
  return code ? `Could not load (${code})` : 'Could not load';
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = String(text);
  return e;
}

function button(text, onClick, cls = '') {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** The fields the citation styles need, small enough to keep in storage. */
function slim(w) {
  const parts = (w.published ?? w.issued)?.['date-parts']?.[0] ?? w.date ?? [];
  return {
    doi: String(w.DOI ?? w.doi ?? '').slice(0, 200),
    title: plain(Array.isArray(w.title) ? w.title[0] : w.title).slice(0, 500),
    authors: (Array.isArray(w.author) ? w.author : (w.authors ?? []))
      .slice(0, 30)
      .map((a) => ({
        given: plain(a.given).slice(0, 80),
        family: plain(a.family ?? a.name).slice(0, 120),
      }))
      .filter((a) => a.family),
    venue: plain(Array.isArray(w['container-title']) ? w['container-title'][0] : w.venue).slice(
      0,
      300,
    ),
    date: (Array.isArray(parts) ? parts : []).map(Number).filter(Number.isFinite).slice(0, 3),
    volume: plain(w.volume).slice(0, 20),
    issue: plain(w.issue).slice(0, 20),
    page: plain(w.page).slice(0, 30),
    type: plain(w.type).slice(0, 40),
    publisher: plain(w.publisher).slice(0, 200),
  };
}

const initials = (g) =>
  g
    .split(/[\s.]+/u)
    .filter(Boolean)
    .map((p) =>
      p
        .split('-')
        .map((x) => `${x[0]}.`)
        .join('-'),
    )
    .join(' ');

function joinList(names, two, many) {
  if (names.length <= 2) return names.join(two);
  return `${names.slice(0, -1).join(', ')}${many}${names.at(-1)}`;
}

function cite(w, s) {
  const year = w.date[0] ? String(w.date[0]) : 'n.d.';
  const a = w.authors;
  const doi = w.doi ? `https://doi.org/${w.doi}` : '';
  const vi = [w.volume, w.issue ? `(${w.issue})` : ''].join('');
  const firstPage = w.page.split(/[-–]/u)[0] ?? '';
  const lastPage = w.page.split(/[-–]/u)[1] ?? '';
  if (s === 'BibTeX') {
    const key = `${(a[0]?.family ?? 'anon').replace(/[^A-Za-z]/gu, '')}${year}${(w.title.match(/[A-Za-z]{4,}/u)?.[0] ?? '').toLowerCase()}`;
    const kind =
      w.type === 'journal-article' ? 'article' : w.type.startsWith('book') ? 'book' : 'misc';
    const f = [
      ['title', `{${w.title}}`],
      ['author', a.map((x) => `${x.family}, ${x.given}`.replace(/, $/u, '')).join(' and ')],
      [kind === 'article' ? 'journal' : 'howpublished', w.venue],
      ['volume', w.volume],
      ['number', w.issue],
      ['pages', w.page.replace(/[-–]/u, '--')],
      ['year', w.date[0] ? year : ''],
      ['publisher', w.publisher],
      ['doi', w.doi],
    ].filter(([, v]) => v);
    return `@${kind}{${key},\n${f.map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}`;
  }
  if (s === 'RIS') {
    const ty = w.type === 'journal-article' ? 'JOUR' : w.type.startsWith('book') ? 'BOOK' : 'GEN';
    const lines = [
      ['TY', ty],
      ...a.map((x) => ['AU', [x.family, x.given].filter(Boolean).join(', ')]),
      ['TI', w.title],
      ['T2', w.venue],
      ['PY', w.date[0] ? year : ''],
      ['VL', w.volume],
      ['IS', w.issue],
      ['SP', firstPage],
      ['EP', lastPage],
      ['PB', w.publisher],
      ['DO', w.doi],
      ['ER', ''],
    ].filter(([k, v]) => v || k === 'ER');
    return lines.map(([k, v]) => `${k}  - ${v}`).join('\n');
  }
  if (s === 'MLA') {
    const who =
      a.length === 0
        ? ''
        : a.length === 1
          ? `${a[0].family}, ${a[0].given}`
          : a.length === 2
            ? `${a[0].family}, ${a[0].given}, and ${a[1].given} ${a[1].family}`
            : `${a[0].family}, ${a[0].given}, et al`;
    const bits = [
      w.venue,
      w.volume && `vol. ${w.volume}`,
      w.issue && `no. ${w.issue}`,
      year,
      w.page && `pp. ${w.page}`,
    ]
      .filter(Boolean)
      .join(', ');
    return plain(`${who ? `${who}. ` : ''}“${w.title}.” ${bits}. ${doi}`).replace(/\.\./gu, '.');
  }
  if (s === 'Chicago') {
    const names = a
      .slice(0, 10)
      .map((x, i) => (i === 0 ? `${x.family}, ${x.given}` : `${x.given} ${x.family}`));
    const who = joinList(names, ' and ', ', and ') + (a.length > 10 ? ', et al' : '');
    const where = [w.venue, w.volume, w.issue ? `(${w.issue})` : ''].filter(Boolean).join(' ');
    return `${who ? `${who}. ` : ''}${year}. “${w.title}.” ${where}${w.page ? `: ${w.page}` : ''}. ${doi}`.trim();
  }
  if (s === 'Harvard') {
    const names = a.slice(0, 3).map((x) => `${x.family}, ${initials(x.given)}`);
    const who = a.length > 3 ? `${names[0]} et al.` : joinList(names, ' and ', ' and ');
    return `${who} (${year}) '${w.title}', ${[w.venue, vi, w.page && `pp. ${w.page}`].filter(Boolean).join(', ')}. ${w.doi ? `doi:${w.doi}` : ''}`.trim();
  }
  if (s === 'IEEE') {
    const names = a.slice(0, 6).map((x) => `${initials(x.given)} ${x.family}`.trim());
    const who = a.length > 6 ? `${names[0]} et al.` : joinList(names, ' and ', ', and ');
    const bits = [
      w.venue,
      w.volume && `vol. ${w.volume}`,
      w.issue && `no. ${w.issue}`,
      w.page && `pp. ${w.page}`,
      year,
    ]
      .filter(Boolean)
      .join(', ');
    return `${who ? `${who}, ` : ''}“${w.title},” ${bits}${w.doi ? `, doi: ${w.doi}` : ''}.`;
  }
  // APA 7
  const names = a.slice(0, 20).map((x) => `${x.family}, ${initials(x.given)}`.replace(/, $/u, ''));
  const who =
    names.length > 1 ? `${names.slice(0, -1).join(', ')}, & ${names.at(-1)}` : names.join('');
  const where = [w.venue, vi, w.page].filter(Boolean).join(', ');
  return `${who ? `${who} ` : ''}(${year}). ${w.title}. ${where ? `${where}. ` : ''}${doi}`.trim();
}

async function persist() {
  try {
    await dash.storage.set('list', mine);
  } catch (err) {
    dash.log('could not save the list:', err.code ?? err);
  }
}

function inList(doi) {
  return mine.some((m) => m.doi.toLowerCase() === doi.toLowerCase());
}

function toggleList(w) {
  if (inList(w.doi)) mine = mine.filter((m) => m.doi.toLowerCase() !== w.doi.toLowerCase());
  else mine = [...mine, w].slice(-MAX_LIST);
  render();
  void persist();
}

function copyBox(text) {
  const box = el('textarea');
  box.readOnly = true;
  box.value = text;
  box.setAttribute('aria-label', 'Citation text');
  const copy = button('Copy', async () => {
    try {
      await navigator.clipboard.writeText(text);
      copy.textContent = 'Copied';
    } catch {
      box.select();
      copy.textContent = 'Press Ctrl+C (⌘C) to copy';
    }
  });
  return [box, copy];
}

function styleSelect() {
  const sel = el('select');
  sel.setAttribute('aria-label', 'Citation style');
  for (const s of STYLES) {
    const o = el('option', '', s);
    o.value = s;
    o.selected = s === style;
    sel.append(o);
  }
  sel.addEventListener('change', () => {
    style = sel.value;
    render();
  });
  return sel;
}

function workView() {
  if (candidates.length) {
    const ol = el('ol');
    for (const c of candidates) {
      const li = el('li');
      const names = c.authors.map((x) => x.family);
      li.append(
        el('span', 'text', c.title || c.doi),
        button('Open', () => void lookup(c.doi), 'primary'),
        el(
          'span',
          'muted',
          [names.slice(0, 3).join(', ') + (names.length > 3 ? ' et al.' : ''), c.venue, c.date[0]]
            .filter(Boolean)
            .join(' · '),
        ),
      );
      ol.append(li);
    }
    return [el('p', 'muted', 'Best matches in Crossref'), ol];
  }
  if (!work) return [el('p', 'muted', 'Find a work by DOI or title.')];
  const w = work.slim;
  const names = w.authors.map((x) => [x.given, x.family].filter(Boolean).join(' '));
  const numbers = el('div', 'numbers');
  for (const [label, value] of [
    ['citations', (Number(work.raw['is-referenced-by-count']) || 0).toLocaleString()],
    ['references', (Number(work.raw['references-count']) || 0).toLocaleString()],
    ['published', w.date[0] ?? '–'],
  ]) {
    const d = el('div');
    d.append(el('b', '', value), el('span', '', label));
    numbers.append(d);
  }
  const out = [
    el('p', 'kind', w.type.replace(/-/gu, ' ')),
    el('h2', '', w.title || 'Untitled'),
    el(
      'p',
      'muted',
      names.slice(0, 12).join(', ') + (names.length > 12 ? ` and ${names.length - 12} more` : ''),
    ),
    el(
      'p',
      'muted',
      [
        w.venue,
        [w.volume && `vol. ${w.volume}`, w.issue && `no. ${w.issue}`, w.page && `pp. ${w.page}`]
          .filter(Boolean)
          .join(', '),
        w.publisher,
      ]
        .filter(Boolean)
        .join(' · '),
    ),
    numbers,
  ];
  const abstract = plain(work.raw.abstract).replace(/^Abstract\s*/iu, '');
  if (abstract) out.push(el('p', 'abstract', abstract.slice(0, 2500)));
  const subjects = Array.isArray(work.raw.subject) ? work.raw.subject.map(plain).slice(0, 6) : [];
  if (subjects.length) out.push(el('p', 'muted', `Subjects: ${subjects.join(', ')}`));
  const row = el('div', 'row');
  row.append(
    button(
      inList(w.doi) ? 'In my list' : 'Add to my list',
      () => toggleList(w),
      inList(w.doi) ? 'primary' : '',
    ),
    button('Open', () => void dash.openLink(`https://doi.org/${path(w.doi)}`)),
  );
  out.push(row);
  return out;
}

function refsView() {
  const refs = Array.isArray(work?.raw?.reference) ? work.raw.reference : [];
  if (refs.length === 0)
    return [
      el(
        'p',
        'muted',
        work
          ? 'The publisher has not shared this work’s references with Crossref.'
          : 'Find a work first.',
      ),
    ];
  const ol = el('ol');
  refs.slice(0, 300).forEach((r, i) => {
    const li = el('li');
    const text =
      plain(r.unstructured) ||
      [
        r.author,
        r.year && `(${r.year})`,
        r['article-title'],
        r['journal-title'] ?? r['volume-title'],
      ]
        .filter(Boolean)
        .map(plain)
        .join(' ');
    li.append(el('span', 'text', `${i + 1}. ${text || r.DOI || 'Reference without details'}`));
    const doi = clean(r.DOI);
    if (doi) li.append(button('Open', () => void lookup(doi, { push: true })));
    ol.append(li);
  });
  return [
    el(
      'p',
      'muted',
      `${refs.length} references${refs.some((r) => r.DOI) ? ', those with a DOI open here' : ''}`,
    ),
    ol,
  ];
}

function citeView() {
  if (!work) return [el('p', 'muted', 'Find a work first.')];
  const row = el('div', 'row');
  row.append(styleSelect());
  const [box, copy] = copyBox(cite(work.slim, style));
  row.append(copy);
  return [row, box];
}

function listView() {
  if (mine.length === 0)
    return [el('p', 'muted', 'Your list is empty. Use Add to my list on a work.')];
  const ol = el('ol');
  for (const m of mine) {
    const li = el('li');
    li.append(
      el('span', 'text', m.title || m.doi),
      button('Remove', () => toggleList(m)),
      el('span', 'muted', [m.authors[0]?.family, m.venue, m.date[0]].filter(Boolean).join(' · ')),
    );
    li.querySelector('.text')?.addEventListener('click', () => void lookup(m.doi));
    ol.append(li);
  }
  const row = el('div', 'row');
  row.append(el('span', 'muted', `${mine.length} works · export as`), styleSelect());
  const sep = style === 'BibTeX' || style === 'RIS' ? '\n\n' : '\n';
  const [box, copy] = copyBox(mine.map((m) => cite(m, style)).join(sep));
  row.append(copy);
  return [row, box, ol];
}

function render() {
  document.querySelectorAll('[data-tab]').forEach((b) => {
    const t = b.getAttribute('data-tab');
    b.setAttribute('aria-selected', String(t === tab));
    if (t === 'refs')
      b.textContent = `References${work?.raw?.reference?.length ? ` (${work.raw.reference.length})` : ''}`;
    if (t === 'list') b.textContent = `My list (${mine.length})`;
  });
  $('back').hidden = trail.length === 0;
  const parts =
    tab === 'refs'
      ? refsView()
      : tab === 'cite'
        ? citeView()
        : tab === 'list'
          ? listView()
          : workView();
  view.replaceChildren(...parts);
}

async function lookup(doi, { push = false, quiet = false } = {}) {
  if (push && work) trail = [...trail, work.slim.doi].slice(-20);
  candidates = [];
  input.value = doi;
  if (!quiet) status.textContent = 'Looking up…';
  try {
    const res = await dash.fetch(`${API}/works/${path(doi)}`, { cache: 3600 });
    if (res.status === 404) {
      status.textContent =
        'Crossref has no record of this DOI (it may be registered elsewhere, such as DataCite).';
      return;
    }
    if (!res.ok) {
      status.textContent = `Crossref answered ${res.status}`;
      return;
    }
    /** @type {any} */
    const data = await res.json();
    if (!data?.message?.DOI) {
      status.textContent = 'Crossref sent something unexpected';
      return;
    }
    work = { raw: data.message, slim: slim(data.message) };
    if (!quiet) tab = tab === 'list' ? 'work' : tab;
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    dash.storage
      .set('doi', work.slim.doi)
      .catch((err) => dash.log('could not keep the DOI:', err.code ?? err));
  } catch (err) {
    status.textContent = failure(err);
  }
  render();
}

async function find(words) {
  status.textContent = 'Searching…';
  try {
    const res = await dash.fetch(
      `${API}/works?query.bibliographic=${encodeURIComponent(words)}&rows=5&select=DOI,title,author,issued,container-title,type`,
      { cache: 3600 },
    );
    if (!res.ok) {
      status.textContent = `Crossref answered ${res.status}`;
      return;
    }
    /** @type {any} */
    const data = await res.json();
    candidates = (Array.isArray(data?.message?.items) ? data.message.items : [])
      .map(slim)
      .filter((c) => c.doi);
    tab = 'work';
    status.textContent = candidates.length
      ? `${candidates.length} matches`
      : 'No matches in Crossref';
  } catch (err) {
    status.textContent = failure(err);
  }
  render();
}

$('form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim().slice(0, 300);
  if (!text) return;
  const doi = clean(text);
  trail = [];
  if (doi) void lookup(doi);
  else void find(text);
});
$('back').addEventListener('click', () => {
  const prev = trail.at(-1);
  trail = trail.slice(0, -1);
  if (prev) void lookup(prev);
});
document.querySelectorAll('[data-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    tab = String(b.getAttribute('data-tab'));
    render();
  }),
);

async function start() {
  style = STYLES.includes(String(dash.props.style)) ? String(dash.props.style) : 'APA';
  let doi = clean(dash.props.doi) || '10.1038/nature12373';
  try {
    const [kept, list] = await Promise.all([dash.storage.get('doi'), dash.storage.get('list')]);
    if (clean(kept)) doi = clean(kept);
    if (Array.isArray(list))
      mine = list
        .filter((m) => m && typeof m.doi === 'string')
        .map(slim)
        .slice(-MAX_LIST);
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  input.value = doi;
  render();
  dash.refresh(21600, () => lookup(work?.slim?.doi ?? doi, { quiet: true }));
}

dash.onProps((props) => {
  style = STYLES.includes(String(props.style)) ? String(props.style) : style;
  const doi = clean(props.doi);
  trail = [];
  if (doi) void lookup(doi);
  else render();
});
void start();
