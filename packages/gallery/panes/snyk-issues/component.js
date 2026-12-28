// The open issues of a Snyk organization every 30 minutes from Snyk's REST API (in the chosen
// region): counts by severity, and the worst first with their kind, age and a fixable mark.
const list = document.getElementById('list');
const note = document.getElementById('note');
const levelsEl = document.getElementById('levels');
const VERSION = '2024-10-15';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const SLUG = /^[\w.-]+$/u;
const HOSTS = {
  'US (api.snyk.io)': 'api.snyk.io',
  'US-02 (api.us.snyk.io)': 'api.us.snyk.io',
  'EU (api.eu.snyk.io)': 'api.eu.snyk.io',
  'AU (api.au.snyk.io)': 'api.au.snyk.io',
};
const HEADERS = {
  authorization: 'token {{secrets.SNYK_TOKEN}}',
  accept: 'application/vnd.api+json',
};
const LEVELS = ['critical', 'high', 'medium', 'low'];
const KINDS = {
  package_vulnerability: 'Open source',
  license: 'Licence',
  code: 'Code',
  config: 'Infrastructure',
  cloud: 'Cloud',
  custom: 'Custom',
  secrets: 'Secrets',
};

function ago(time) {
  const min = Math.round((Date.now() - time) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 60) return `${String(Math.max(min, 1))} min`;
  return min < 1440 ? `${String(Math.round(min / 60))} h` : `${String(Math.round(min / 1440))} d`;
}

function problem(status) {
  if (status === 401) return 'Snyk answered 401 — check the token and the region';
  if (status === 403)
    return 'Snyk answered 403 — API access needs an Enterprise plan and org access';
  if (status === 404) return 'Snyk answered 404 — check the organization';
  if (status === 429) return 'Snyk answered 429 — too many calls, trying again later';
  return `Snyk answered ${String(status)}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Snyk token in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Snyk took too long to answer';
    default:
      return err?.code
        ? `Could not reach Snyk (${String(err.code)})`
        : 'Could not read Snyk’s answer';
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function get(url, cache) {
  const res = await dash.fetch(url, cache ? { headers: HEADERS, cache } : { headers: HEADERS });
  if (!res.ok) throw new Error(problem(res.status));
  /** @type {any} */
  const body = await res.json();
  return body;
}

/** The organization's ID: the prop when it is one, else looked up by slug or the first one. */
async function orgId(api, wanted) {
  if (UUID.test(wanted)) return { id: wanted, name: '' };
  const q = new URLSearchParams({ version: VERSION, limit: '100' });
  if (wanted) q.set('slug', wanted);
  const body = await get(`${api}/orgs?${q.toString()}`, 3600);
  const org = Array.isArray(body?.data) ? body.data[0] : null;
  if (!org?.id)
    throw new Error(
      wanted
        ? `Snyk has no organization “${wanted}” for this token`
        : 'This token sees no Snyk organization',
    );
  return { id: String(org.id), name: String(org.attributes?.name ?? org.attributes?.slug ?? '') };
}

function level(i) {
  const l = String(i.attributes?.effective_severity_level ?? 'low');
  return LEVELS.includes(l) ? l : 'low';
}

function fixable(i) {
  const coords = Array.isArray(i.attributes?.coordinates) ? i.attributes.coordinates : [];
  return coords.some((c) => c?.is_fixable_snyk || c?.is_upgradeable || c?.is_patchable);
}

function row(i) {
  const lvl = level(i);
  const li = el('li');
  const title = el('span', 'title', String(i.attributes?.title ?? 'Issue'));
  title.title = title.textContent;
  const meta = el('span', 'meta');
  meta.append(el('span', 'kind', KINDS[String(i.attributes?.type)] ?? 'Issue'));
  if (fixable(i)) meta.append(el('span', 'fix', 'Fixable'));
  const problemId = i.attributes?.problems?.[0]?.id;
  if (problemId) meta.append(el('span', 'pid', String(problemId)));
  li.append(
    el('span', `sev ${lvl}`, lvl),
    title,
    el('span', 'age', ago(Date.parse(i.attributes?.created_at))),
    meta,
  );
  return li;
}

async function load() {
  const host = HOSTS[String(dash.props.region)] ?? 'api.snyk.io';
  const api = `https://${host}/rest`;
  const wanted = String(dash.props.org ?? '').trim();
  if (wanted && !UUID.test(wanted) && !SLUG.test(wanted)) {
    note.textContent = 'Set the organization ID or slug in the pane settings';
    return;
  }
  try {
    const org = await orgId(api, wanted);
    document.getElementById('org').textContent = org.name || wanted || org.id.slice(0, 8);
    const q = new URLSearchParams({ version: VERSION, status: 'open', limit: '100' });
    const body = await get(`${api}/orgs/${org.id}/issues?${q.toString()}`, 0);
    const issues = (Array.isArray(body?.data) ? body.data : [])
      .filter((i) => i && i.attributes && !i.attributes.ignored)
      .sort(
        (a, b) =>
          LEVELS.indexOf(level(a)) - LEVELS.indexOf(level(b)) ||
          Date.parse(a.attributes.created_at) - Date.parse(b.attributes.created_at),
      );
    const more = Boolean(body?.links?.next);
    levelsEl.replaceChildren(
      ...LEVELS.map((l) => {
        const n = issues.filter((i) => level(i) === l).length;
        const li = el('li', `tile ${l}${n ? '' : ' zero'}`);
        li.append(
          el('span', 'n', String(n)),
          el('span', 'l', `${l[0].toUpperCase()}${l.slice(1)}`),
        );
        return li;
      }),
    );
    list.replaceChildren(...issues.map(row));
    const fix = issues.filter(fixable).length;
    note.textContent = issues.length
      ? `${String(issues.length)}${more ? '+' : ''} open · ${String(fix)} fixable`
      : 'No open issues. Nice.';
  } catch (err) {
    note.textContent = err instanceof Error && !('code' in err) ? err.message : failure(err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
