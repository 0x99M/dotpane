// A public-domain poem each day from PoetryDB's keyless API: once a day it asks for one random poem
// of a length picked by the date (or a sonnet) and keeps it in dash.storage until tomorrow.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const SHORT = [4, 6, 8, 10, 12, 14, 16, 18, 20, 24];

function say(text) {
  $('msg').textContent = text;
  $('msg').hidden = text === '';
  if (text) $('poem').hidden = true;
}

function today() {
  const d = new Date();
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function seed(text) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Stanzas from the poem's lines: empty lines split them. */
function render(poem) {
  $('title').textContent = poem.title;
  $('author').textContent = poem.author;
  const stanzas = [];
  let cur = [];
  for (const line of poem.lines) {
    if (line.trim() === '') {
      if (cur.length) stanzas.push(cur);
      cur = [];
    } else cur.push(line);
  }
  if (cur.length) stanzas.push(cur);
  $('lines').replaceChildren(
    ...stanzas.map((st) => {
      const p = document.createElement('p');
      st.forEach((line, i) => {
        if (i) p.append(document.createElement('br'));
        p.append(document.createTextNode(line));
      });
      return p;
    }),
  );
  $('count').textContent = `${String(poem.lines.filter((l) => l.trim()).length)} lines`;
  say('');
  $('poem').hidden = false;
}

async function load() {
  const day = today();
  const sonnet = String(dash.props.length).startsWith('Sonnet');
  try {
    /** @type {any} */
    const kept = await dash.storage.get('poem').catch(() => undefined);
    if (kept?.day === day && kept.sonnet === sonnet && Array.isArray(kept.poem?.lines))
      return render(kept.poem);
    const n = sonnet ? 14 : SHORT[seed(day) % SHORT.length];
    const res = await dash.fetch(`https://poetrydb.org/linecount,random/${String(n)};1`, {
      cache: 300,
    });
    if (!res.ok) return say(`PoetryDB answered ${String(res.status)} — trying again later.`);
    /** @type {any} */
    const data = await res.json();
    const p = Array.isArray(data) ? data[0] : null;
    if (!p || !Array.isArray(p.lines)) return say('No poem found today. Trying again later.');
    const poem = {
      title: String(p.title || 'Untitled'),
      author: String(p.author ?? ''),
      lines: p.lines.map((l) => String(l)).slice(0, 80),
    };
    render(poem);
    await dash.storage.set('poem', { day, sonnet, poem }).catch(() => undefined);
  } catch (err) {
    say(`Could not reach PoetryDB (${String(err?.code ?? 'error')}).`);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
