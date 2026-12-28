// The newest PubMed records for a search from NCBI's keyless E-utilities, once an hour: esearch
// for the IDs (newest first), then one esummary call for their titles, journals and authors.
const EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const TYPES = [
  'Review',
  'Systematic Review',
  'Meta-Analysis',
  'Randomized Controlled Trial',
  'Clinical Trial',
];

const list = document.getElementById('list');
const count = document.getElementById('count');
const status = document.getElementById('status');

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'PubMed took too long';
  if (err instanceof Error && !code) return err.message;
  return code ? `Could not load (${code})` : 'Could not load';
}

async function get(path) {
  const res = await dash.fetch(`${EUTILS}${path}`, { cache: 3600 });
  if (res.status === 429) throw new Error('PubMed is busy, retrying next hour');
  if (!res.ok) throw new Error(`PubMed answered ${res.status}`);
  /** @type {any} */
  const data = await res.json();
  return data;
}

function row(r) {
  const li = document.createElement('li');
  const title = document.createElement('button');
  title.type = 'button';
  title.className = 'title';
  title.textContent = String(r.title ?? '').replace(/<[^>]*>/gu, '');
  const id = String(r.uid ?? '');
  title.addEventListener('click', () => {
    if (/^\d+$/u.test(id)) void dash.openLink(`https://pubmed.ncbi.nlm.nih.gov/${id}/`);
  });
  const age = document.createElement('span');
  age.className = 'age';
  age.textContent = String(r.pubdate ?? '');
  const meta = document.createElement('div');
  meta.className = 'meta';
  const types = Array.isArray(r.pubtype) ? r.pubtype.map(String) : [];
  const type = TYPES.find((t) => types.includes(t));
  if (type) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = type;
    meta.append(badge);
  }
  const authors = Array.isArray(r.authors) ? r.authors.map((a) => String(a?.name ?? '')) : [];
  const by = authors.slice(0, 2).join(', ') + (authors.length > 2 ? ' et al.' : '');
  meta.append([String(r.source ?? ''), by].filter(Boolean).join(' · '));
  li.append(title, age, meta);
  return li;
}

function message(text) {
  const li = document.createElement('li');
  li.className = 'meta';
  li.textContent = text;
  list.replaceChildren(li);
}

async function load() {
  const query =
    String(dash.props.query ?? '')
      .trim()
      .slice(0, 300) || 'CRISPR gene therapy';
  document.getElementById('query').textContent = query;
  try {
    const found = await get(
      `/esearch.fcgi?db=pubmed&retmode=json&retmax=20&term=${encodeURIComponent(query)}`,
    );
    const ids = (found?.esearchresult?.idlist ?? []).map(String).filter((id) => /^\d+$/u.test(id));
    const total = Number(found?.esearchresult?.count) || 0;
    count.textContent = `PubMed · ${total.toLocaleString()}`;
    if (ids.length === 0) {
      message('No PubMed records match this search.');
    } else {
      const sum = await get(`/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}`);
      const rows = ids.map((id) => sum?.result?.[id]).filter((r) => r && r.title);
      if (rows.length) list.replaceChildren(...rows.map(row));
      else message('PubMed sent no summaries.');
    }
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(3600, load);
dash.onProps(() => void load());
