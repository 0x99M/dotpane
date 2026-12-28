// Lists the job posts in this month's Hacker News "Who is hiring?" thread that mention a word, from
// the HN Algolia search API. Posts arrive over the month; it searches every 30 minutes.
const API = 'https://hn.algolia.com/api/v1/search_by_date';
const list = document.getElementById('list');
const note = document.getElementById('note');
const parser = new DOMParser();

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'HN search took too long to answer';
    default:
      return err?.code ? `Could not search HN (${err.code})` : 'Could not read HN search’s answer';
  }
}

/** HN comment HTML as plain text: parsed, never inserted. */
function plain(html) {
  return (parser.parseFromString(String(html), 'text/html').body.textContent ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** A job post's first line ("Company | Role | Place | ...") split into company and the rest. */
function headline(html) {
  const first = plain(String(html).split(/<p>/iu)[0]).slice(0, 300);
  const parts = first.split(/\s+[|•·–—-]\s+|\s*\|\s*/u).filter(Boolean);
  return { company: parts[0] ?? first, rest: parts.slice(1).join(' · '), line: first };
}

function ago(seconds) {
  const min = Math.round((Date.now() / 1000 - seconds) / 60);
  if (min < 60) return `${Math.max(min, 1)} min`;
  if (min < 1440) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} d`;
}

async function thread() {
  const res = await dash.fetch(
    `${API}?tags=story,author_whoishiring&hitsPerPage=6&attributesToRetrieve=title,created_at_i&attributesToHighlight=%5B%5D`,
    { cache: 3600 },
  );
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  /** @type {{ hits?: { objectID: string, title: string, created_at_i: number }[] }} */
  const body = await res.json();
  return (body.hits ?? []).find((h) => /^ask hn: who is hiring\?/iu.test(h.title)) ?? null;
}

async function load() {
  const word = String(dash.props.word ?? '').trim();
  if (!word) {
    list.replaceChildren();
    note.textContent = 'Set a word to look for in the pane settings';
    return;
  }
  try {
    const story = await thread();
    if (!story) {
      note.textContent = 'No “Who is hiring?” thread found yet';
      return;
    }
    const id = String(story.objectID).replace(/\D/gu, '');
    document.getElementById('thread').textContent = story.title.replace(/^ask hn:\s*/iu, '');
    const res = await dash.fetch(
      `${API}?tags=comment,story_${id}&numericFilters=parent_id%3D${id}&query=${encodeURIComponent(word)}&typoTolerance=false&queryType=prefixNone&hitsPerPage=100&attributesToRetrieve=comment_text,created_at_i&attributesToHighlight=%5B%5D`,
      { cache: 600 },
    );
    if (!res.ok) {
      note.textContent = `HN search answered ${res.status}`;
      return;
    }
    /** @type {{ nbHits?: number, hits?: { objectID: string, comment_text?: string, created_at_i: number }[] }} */
    const body = await res.json();
    const hits = (body.hits ?? []).filter((h) => h.comment_text);
    const total = Number(body.nbHits ?? hits.length);
    document.getElementById('count').textContent = `${total} mention “${word}”`;
    note.textContent = hits.length ? '' : `No job post mentions “${word}” yet this month`;
    list.replaceChildren(
      ...hits.map((h) => {
        const { company, rest, line } = headline(h.comment_text);
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'job';
        b.title = line;
        const top = document.createElement('span');
        top.className = 'top';
        const name = document.createElement('span');
        name.className = 'company';
        name.textContent = company;
        top.append(name);
        if (/remote/iu.test(line)) {
          const r = document.createElement('span');
          r.className = 'remote';
          r.textContent = 'Remote';
          top.append(r);
        }
        const age = document.createElement('span');
        age.className = 'age';
        age.textContent = ago(h.created_at_i);
        top.append(age);
        const more = document.createElement('span');
        more.className = 'rest';
        more.textContent = rest || 'No details in the first line';
        b.append(top, more);
        const item = String(h.objectID).replace(/\D/gu, '');
        b.addEventListener('click', () => {
          void dash.openLink(`https://news.ycombinator.com/item?id=${item}`);
        });
        li.append(b);
        return li;
      }),
    );
  } catch (err) {
    note.textContent = err.status ? `HN search answered ${err.status}` : failure(err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
