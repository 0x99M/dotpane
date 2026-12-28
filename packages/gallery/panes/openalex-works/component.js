// The newest works of an author or on a topic from OpenAlex's keyless API, once an hour. An author
// name is looked up once (a search call) and the match is kept in storage; later calls are cheap.
const API = 'https://api.openalex.org';
const SELECT = 'id,doi,display_name,publication_date,cited_by_count,primary_location';

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const list = $('list');
const status = $('status');

const short = (url) => String(url ?? '').replace(/^https:\/\/openalex\.org\//u, '');

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'OpenAlex took too long';
  if (err instanceof Error && !code) return err.message;
  return code ? `Could not load (${code})` : 'Could not load';
}

async function get(path, cache = 3600) {
  const res = await dash.fetch(`${API}${path}`, { cache });
  if (res.status === 429) throw new Error("OpenAlex's free daily budget is used up, try tomorrow");
  if (!res.ok) throw new Error(`OpenAlex answered ${res.status}`);
  /** @type {any} */
  const data = await res.json();
  return data;
}

async function author(name) {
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

function row(w) {
  const li = document.createElement('li');
  const title = document.createElement('button');
  title.type = 'button';
  title.className = 'title';
  title.textContent = String(w.display_name ?? '').replace(/<[^>]*>/gu, '');
  const link = String(w.doi || w.primary_location?.landing_page_url || w.id || '');
  title.addEventListener('click', () => {
    if (link.startsWith('https://')) void dash.openLink(link);
  });
  const n = Number(w.cited_by_count) || 0;
  const cites = document.createElement('span');
  cites.className = n ? 'cites' : 'cites zero';
  cites.textContent = `${n.toLocaleString()} cited`;
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [w.primary_location?.source?.display_name, w.publication_date]
    .filter(Boolean)
    .join(' · ');
  li.append(title, cites, meta);
  return li;
}

function empty(text) {
  const li = document.createElement('li');
  li.className = 'empty';
  li.textContent = text;
  list.replaceChildren(li);
}

async function load() {
  const kind = dash.props.kind === 'Topic' ? 'Topic' : 'Author';
  const search =
    String(dash.props.search ?? '')
      .trim()
      .slice(0, 120) || 'Jennifer Doudna';
  const today = new Date().toISOString().slice(0, 10);
  try {
    let filter = `title_and_abstract.search:${encodeURIComponent(search.replace(/[,:]/gu, ' '))}`;
    if (kind === 'Author') {
      const id = await author(search);
      if (!id) {
        $('who').textContent = search;
        $('stats').textContent = '';
        empty('OpenAlex knows no author by that name.');
        status.textContent = '';
        return;
      }
      const a = await get(
        `/authors/${id}?select=display_name,works_count,cited_by_count,summary_stats,last_known_institutions`,
      );
      $('who').textContent = String(a.display_name ?? search);
      $('where').textContent = String(a.last_known_institutions?.[0]?.display_name ?? '');
      const stats = $('stats');
      stats.replaceChildren();
      for (const [label, value] of [
        ['works', a.works_count],
        ['citations', a.cited_by_count],
        ['h-index', a.summary_stats?.h_index],
      ]) {
        if (!Number.isFinite(Number(value))) continue;
        const b = document.createElement('b');
        b.textContent = Number(value).toLocaleString();
        stats.append(b, ` ${label}   `);
      }
      filter = `author.id:${id}`;
    } else {
      $('who').textContent = search;
      $('where').textContent = 'Topic';
    }
    const data = await get(
      `/works?filter=${filter},to_publication_date:${today}&sort=publication_date:desc&per_page=15&select=${SELECT}`,
    );
    const works = Array.isArray(data?.results) ? data.results.filter((w) => w?.display_name) : [];
    if (kind === 'Topic')
      $('stats').textContent = `${(Number(data?.meta?.count) || 0).toLocaleString()} works match`;
    if (works.length) list.replaceChildren(...works.map(row));
    else empty('No works found.');
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(() => void load());
