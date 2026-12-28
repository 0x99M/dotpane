// An author's or a topic's research record from OpenAlex's keyless API every 6 hours: totals, a
// per-year chart, the newest and most cited works, and frequent co-authors. Author names are
// looked up once and kept in storage; choosing a co-author follows them until Back.
const API = 'https://api.openalex.org';
const SELECT = 'id,doi,display_name,publication_date,cited_by_count,primary_location,authorships';
const SVG = 'http://www.w3.org/2000/svg';

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const list = $('list');
const status = $('status');
const chart = $('chart');

let tab = 'new';
let measure = 'cites';
/** @type {{ id: string, name: string } | null} */
let followed = null;
/** @type {any} */
let state = { kind: 'Author', id: '', newest: [], top: [], years: [], people: [] };

const short = (url) => String(url ?? '').replace(/^https:\/\/openalex\.org\//u, '');
const fmt = (n) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString() : '–');

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'OpenAlex took too long';
  if (err instanceof Error && !code) return err.message;
  return code ? `Could not load (${code})` : 'Could not load';
}

async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { cache: 3600 });
  if (res.status === 429) throw new Error("OpenAlex's free daily budget is used up, try tomorrow");
  if (!res.ok) throw new Error(`OpenAlex answered ${res.status}`);
  /** @type {any} */
  const data = await res.json();
  return data;
}

async function resolve(name) {
  try {
    /** @type {any} */
    const kept = await dash.storage.get('author');
    if (kept && kept.name === name && /^A\d+$/u.test(String(kept.id))) return String(kept.id);
  } catch (err) {
    dash.log('storage unavailable:', err.code ?? err);
  }
  const found = await get(
    `/authors?search=${encodeURIComponent(name)}&per_page=1&select=id,display_name`,
  );
  const id = short(found?.results?.[0]?.id);
  if (!/^A\d+$/u.test(id)) return '';
  try {
    await dash.storage.set('author', { name, id });
  } catch (err) {
    dash.log('could not keep the author:', err.code ?? err);
  }
  return id;
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = String(text);
  return e;
}

function tiles(pairs) {
  $('tiles').replaceChildren(
    ...pairs.map(([label, value]) => {
      const t = el('div', 'tile');
      t.append(el('b', '', value), el('span', '', label));
      return t;
    }),
  );
}

function yearsWanted() {
  const n = Math.round(Number(dash.props.years));
  return Number.isFinite(n) ? Math.min(30, Math.max(5, n)) : 15;
}

function drawChart() {
  const now = new Date().getFullYear();
  const span = yearsWanted();
  const byYear = new Map(state.years.map((y) => [y.year, y]));
  const key = state.kind === 'Topic' || measure === 'works' ? 'works' : 'cites';
  const data = [];
  for (let y = now - span + 1; y <= now; y += 1)
    data.push({ year: y, v: byYear.get(y)?.[key] ?? 0 });
  const label = key === 'works' ? 'Works per year' : 'Citations per year';
  $('chart-title').textContent = label;
  const W = Math.round(chart.clientWidth) || 300;
  const H = Math.round(chart.clientHeight) || 90;
  const top = Math.max(1, ...data.map((d) => d.v));
  const bw = W / data.length;
  chart.setAttribute('viewBox', `0 0 ${W} ${H}`);
  chart.setAttribute(
    'aria-label',
    `${label}, ${data[0].year} to ${now}: highest ${top.toLocaleString()}`,
  );
  const parts = [];
  data.forEach((d, i) => {
    const h = ((H - 14) * d.v) / top;
    const r = /** @type {SVGElement} */ (document.createElementNS(SVG, 'rect'));
    r.setAttribute('x', String(i * bw + 1));
    r.setAttribute('y', String(H - 12 - h));
    r.setAttribute('width', String(Math.max(1, bw - 2)));
    r.setAttribute('height', String(Math.max(h, d.v ? 1 : 0)));
    r.setAttribute('fill', d.year === now ? '#e3f7a8' : '#c9f24d');
    r.setAttribute('stroke', '#1a1c1f');
    r.setAttribute('stroke-width', '0.6');
    const tip = /** @type {SVGElement} */ (document.createElementNS(SVG, 'title'));
    tip.textContent = `${d.year}${d.year === now ? ' (so far)' : ''}: ${d.v.toLocaleString()}`;
    r.append(tip);
    parts.push(r);
  });
  for (const [i, text, anchor] of [
    [0, String(data[0].year), 'start'],
    [data.length - 1, `${now}`, 'end'],
  ]) {
    const t = /** @type {SVGElement} */ (document.createElementNS(SVG, 'text'));
    t.setAttribute('class', 'axis');
    t.setAttribute('x', String(anchor === 'end' ? W : Number(i) * bw));
    t.setAttribute('y', String(H - 1));
    t.setAttribute('text-anchor', String(anchor));
    t.textContent = String(text);
    parts.push(t);
  }
  const peak = /** @type {SVGElement} */ (document.createElementNS(SVG, 'text'));
  peak.setAttribute('class', 'axis');
  peak.setAttribute('x', String(W / 2));
  peak.setAttribute('y', String(H - 1));
  peak.setAttribute('text-anchor', 'middle');
  peak.textContent = `max ${top.toLocaleString()}`;
  parts.push(peak);
  chart.replaceChildren(...parts);
}

function workRow(w) {
  const li = el('li');
  const title = el('button', 'title', String(w.display_name ?? '').replace(/<[^>]*>/gu, ''));
  title.type = 'button';
  const link = String(w.doi || w.primary_location?.landing_page_url || w.id || '');
  title.addEventListener('click', () => {
    if (link.startsWith('https://')) void dash.openLink(link);
  });
  const names = (Array.isArray(w.authorships) ? w.authorships : []).map((a) =>
    String(a?.author?.display_name ?? ''),
  );
  const by = names.slice(0, 3).join(', ') + (names.length > 3 ? ' et al.' : '');
  li.append(
    title,
    el('span', 'num', `${fmt(w.cited_by_count)} cited`),
    el(
      'div',
      'meta',
      [by, w.primary_location?.source?.display_name, w.publication_date]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  return li;
}

function personRow(p) {
  const li = el('li');
  const name = el('button', 'title', p.name);
  name.type = 'button';
  name.title = `Follow ${p.name}`;
  name.addEventListener('click', () => {
    followed = { id: p.id, name: p.name };
    tab = 'new';
    void load();
  });
  li.append(
    name,
    el('span', 'num', `${p.n} shared`),
    el('div', 'meta', p.where || 'Shared works in the lists above'),
  );
  return li;
}

function people() {
  const counts = new Map();
  const seen = new Set();
  for (const w of [...state.newest, ...state.top]) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    for (const a of Array.isArray(w.authorships) ? w.authorships : []) {
      const id = short(a?.author?.id);
      if (!id || id === state.id) continue;
      const c = counts.get(id) ?? {
        id,
        name: String(a.author.display_name ?? id),
        where: String(a.institutions?.[0]?.display_name ?? ''),
        n: 0,
      };
      c.n += 1;
      counts.set(id, c);
    }
  }
  return [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 20);
}

function renderList() {
  document.querySelectorAll('[data-tab]').forEach((b) => {
    b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === tab));
    if (b.getAttribute('data-tab') === 'people')
      b.textContent = state.kind === 'Topic' ? 'Frequent authors' : 'Co-authors';
  });
  const rows =
    tab === 'people'
      ? state.people.map(personRow)
      : (tab === 'top' ? state.top : state.newest).map(workRow);
  if (rows.length) list.replaceChildren(...rows);
  else list.replaceChildren(el('li', 'empty', 'Nothing to show.'));
}

async function load() {
  const kind = followed ? 'Author' : dash.props.kind === 'Topic' ? 'Topic' : 'Author';
  const search =
    String(dash.props.search ?? '')
      .trim()
      .slice(0, 120) || 'Jennifer Doudna';
  const today = new Date().toISOString().slice(0, 10);
  $('back').hidden = !followed;
  $('toggle').hidden = kind === 'Topic';
  status.textContent = 'Loading…';
  try {
    let filter;
    const next = { kind, id: '', newest: [], top: [], years: [], people: [] };
    if (kind === 'Author') {
      const id = followed ? followed.id : await resolve(search);
      if (!id) {
        $('who').textContent = search;
        $('where').textContent = '';
        tiles([]);
        state = next;
        drawChart();
        renderList();
        status.textContent = 'OpenAlex knows no author by that name.';
        return;
      }
      const a = await get(
        `/authors/${id}?select=display_name,works_count,cited_by_count,summary_stats,counts_by_year,last_known_institutions`,
      );
      $('who').textContent = String(a.display_name ?? search);
      $('where').textContent = String(a.last_known_institutions?.[0]?.display_name ?? '');
      const mean = Number(a.summary_stats?.['2yr_mean_citedness']);
      tiles([
        ['works', fmt(a.works_count)],
        ['citations', fmt(a.cited_by_count)],
        ['h-index', fmt(a.summary_stats?.h_index)],
        ['i10-index', fmt(a.summary_stats?.i10_index)],
        ['2-year mean cites', Number.isFinite(mean) ? mean.toFixed(1) : '–'],
      ]);
      next.id = id;
      next.years = (Array.isArray(a.counts_by_year) ? a.counts_by_year : []).map((y) => ({
        year: Number(y.year),
        works: Number(y.works_count) || 0,
        cites: Number(y.cited_by_count) || 0,
      }));
      filter = `author.id:${id}`;
    } else {
      filter = `title_and_abstract.search:${encodeURIComponent(search.replace(/[,:]/gu, ' '))}`;
      $('who').textContent = search;
      $('where').textContent = 'Topic';
      const g = await get(`/works?filter=${filter}&group_by=publication_year`);
      next.years = (Array.isArray(g?.group_by) ? g.group_by : []).map((x) => ({
        year: Number(x.key),
        works: Number(x.count) || 0,
        cites: 0,
      }));
      const now = new Date().getFullYear();
      const count = (y) => next.years.find((x) => x.year === y)?.works ?? 0;
      const last = count(now - 1);
      const before = count(now - 2);
      tiles([
        ['works in all', fmt(g?.meta?.count)],
        [`in ${now} so far`, fmt(count(now))],
        [`in ${now - 1}`, fmt(last)],
        [
          `change on ${now - 2}`,
          before
            ? `${last >= before ? '+' : ''}${Math.round(((last - before) / before) * 100)}%`
            : '–',
        ],
      ]);
    }
    const base = `/works?filter=${filter},to_publication_date:${today}&per_page=20&select=${SELECT}`;
    const [newest, top] = [
      await get(`${base}&sort=publication_date:desc`),
      await get(`${base}&sort=cited_by_count:desc`),
    ];
    next.newest = Array.isArray(newest?.results)
      ? newest.results.filter((w) => w?.display_name)
      : [];
    next.top = Array.isArray(top?.results) ? top.results.filter((w) => w?.display_name) : [];
    state = next;
    state.people = people();
    drawChart();
    renderList();
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

document.querySelectorAll('[data-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    tab = String(b.getAttribute('data-tab'));
    renderList();
  }),
);
document.querySelectorAll('[data-measure]').forEach((b) =>
  b.addEventListener('click', () => {
    measure = String(b.getAttribute('data-measure'));
    document
      .querySelectorAll('[data-measure]')
      .forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    drawChart();
  }),
);
$('back').addEventListener('click', () => {
  followed = null;
  void load();
});

dash.onResize(() => {
  if (state.years.length) drawChart();
});
dash.refresh(21600, load);
dash.onProps(() => {
  followed = null;
  void load();
});
