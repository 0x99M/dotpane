// Translates into several languages at once with DeepL and your own key, with source language,
// formality and your DeepL glossaries. It can create a glossary, shows the period's character
// usage, and keeps the last 25 translations in dash.storage. It calls DeepL only when you act.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const NAMES = {
  AR: 'Arabic',
  BG: 'Bulgarian',
  CS: 'Czech',
  DA: 'Danish',
  DE: 'German',
  EL: 'Greek',
  EN: 'English',
  'EN-GB': 'English (UK)',
  'EN-US': 'English (US)',
  ES: 'Spanish',
  'ES-419': 'Spanish (Latin America)',
  ET: 'Estonian',
  FI: 'Finnish',
  FR: 'French',
  HE: 'Hebrew',
  HU: 'Hungarian',
  ID: 'Indonesian',
  IT: 'Italian',
  JA: 'Japanese',
  KO: 'Korean',
  LT: 'Lithuanian',
  LV: 'Latvian',
  NB: 'Norwegian',
  NL: 'Dutch',
  PL: 'Polish',
  PT: 'Portuguese',
  'PT-BR': 'Portuguese (Brazil)',
  'PT-PT': 'Portuguese (Portugal)',
  RO: 'Romanian',
  RU: 'Russian',
  SK: 'Slovak',
  SL: 'Slovenian',
  SV: 'Swedish',
  TH: 'Thai',
  TR: 'Turkish',
  UK: 'Ukrainian',
  VI: 'Vietnamese',
  ZH: 'Chinese',
  'ZH-HANS': 'Chinese (simplified)',
  'ZH-HANT': 'Chinese (traditional)',
};
// Source languages and glossary languages are the base codes, without a variant.
const BASES = Object.keys(NAMES).filter((c) => !c.includes('-'));
const TARGETS = Object.keys(NAMES).filter((c) => !['EN', 'PT', 'ZH'].includes(c));
const FORMALITY = { 'More formal': 'prefer_more', 'Less formal': 'prefer_less' };
const HTTP = {
  400: 'DeepL could not read the request.',
  403: 'DeepL answered 403: check the key, and that the plan in the settings matches it.',
  404: 'DeepL did not find that.',
  413: 'The text is too long for one request.',
  429: 'Too many requests to DeepL; wait a moment.',
  456: 'Your DeepL character quota for this period is used up.',
};
const name = (code) => NAMES[code] ?? code;
const base = (code) => code.split('-')[0].toLowerCase();

let glossaries = [];
let history = [];
let current = null;

function opt(label, value) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  return o;
}

function options(select, codes, first) {
  select.replaceChildren(
    ...(first ? [first] : []).concat(codes).map((code) => {
      const o = document.createElement('option');
      o.value = code === first ? '' : code;
      o.textContent = code === first ? first : name(code);
      return o;
    }),
  );
}
options($('source'), BASES, 'Detect');
options(
  $('gsource'),
  BASES.filter((c) => c !== 'TH'),
);
options(
  $('gtarget'),
  BASES.filter((c) => c !== 'TH'),
);
$('gsource').value = 'EN';
$('gtarget').value = 'DE';

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

function failed(err, what) {
  dash.log(`DeepL ${what} failed:`, err.code ?? err);
  say(
    err.code === 'PROXY_SECRET_NOT_BOUND'
      ? 'Add your DeepL API key in the settings.'
      : `Could not reach DeepL (${what}).`,
    'bad',
  );
}

const host = () => (dash.props.plan === 'Pro' ? 'api.deepl.com' : 'api-free.deepl.com');
const AUTH = { authorization: 'DeepL-Auth-Key {{secrets.DEEPL_API_KEY}}' };

function targets() {
  const list = Array.isArray(dash.props.targets) ? dash.props.targets : [];
  const codes = list.map((c) => String(c).trim().toUpperCase()).filter((c) => TARGETS.includes(c));
  return [...new Set(codes)].slice(0, 6);
}

async function usage(cache = 300) {
  try {
    const res = await dash.fetch(`https://${host()}/v2/usage`, { headers: AUTH, cache });
    if (!res.ok) return say(HTTP[res.status] ?? `DeepL answered ${res.status}.`, 'bad');
    /** @type {any} */
    const u = await res.json();
    const used = Number(u.character_count);
    const limit = Number(u.character_limit);
    if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return;
    const pct = Math.min(100, (used / limit) * 100);
    $('usage').replaceChildren();
    const meter = document.createElement('span');
    meter.className = 'meter';
    meter.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.style.width = `${pct.toFixed(1)}%`;
    meter.append(fill);
    const label = document.createElement('span');
    label.textContent =
      limit >= 1e11
        ? `${used.toLocaleString('en')} characters this period`
        : `${used.toLocaleString('en')} of ${limit.toLocaleString('en')} characters`;
    $('usage').append(meter, label);
    $('usage').title = `${pct.toFixed(1)}% of this period's DeepL characters used`;
  } catch (err) {
    failed(err, 'usage');
  }
}

async function loadGlossaries(cache = 300) {
  try {
    const res = await dash.fetch(`https://${host()}/v3/glossaries`, { headers: AUTH, cache });
    if (!res.ok) return dash.log('glossaries:', res.status);
    /** @type {any} */
    const data = await res.json();
    glossaries = (Array.isArray(data?.glossaries) ? data.glossaries : [])
      .filter((g) => typeof g?.glossary_id === 'string')
      .map((g) => ({
        id: g.glossary_id,
        name: String(g.name ?? 'Glossary'),
        pairs: (Array.isArray(g.dictionaries) ? g.dictionaries : []).map((d) => [
          String(d.source_lang ?? '').toLowerCase(),
          String(d.target_lang ?? '').toLowerCase(),
        ]),
      }));
    const select = $('glossary');
    const keep = select.value;
    select.replaceChildren(opt(glossaries.length ? 'None' : 'No glossaries yet', ''));
    for (const g of glossaries) {
      const pairs = g.pairs.map(([s, t]) => `${s}→${t}`).join(', ');
      select.append(opt(`${g.name} (${pairs || 'empty'})`, g.id));
    }
    select.value = glossaries.some((g) => g.id === keep) ? keep : '';
  } catch (err) {
    failed(err, 'glossaries');
  }
}

function renderResults(entry) {
  const list = $('results');
  list.replaceChildren();
  if (!entry) return;
  for (const r of entry.results) {
    const li = document.createElement('li');
    const head = document.createElement('div');
    head.className = 'head';
    const lang = document.createElement('b');
    lang.textContent = name(r.to);
    const meta = document.createElement('span');
    meta.className = 'muted';
    meta.textContent = r.error ? '' : `from ${name(r.from)}${r.glossary ? ' · glossary' : ''}`;
    head.append(lang, meta);
    const p = document.createElement('p');
    p.textContent = r.error ?? r.text;
    if (r.error) p.className = 'bad';
    li.append(head, p);
    list.append(li);
  }
}

async function translateOne(text, source, to, glossaryId) {
  const g = glossaries.find((x) => x.id === glossaryId);
  const useGlossary =
    g && source !== '' && g.pairs.some(([s, t]) => s === base(source) && t === base(to));
  const body = { text: [text], target_lang: to };
  if (source) body.source_lang = source;
  const formality = FORMALITY[String(dash.props.formality)];
  if (formality) body.formality = formality;
  if (useGlossary) body.glossary_id = g.id;
  const res = await dash.fetch(`https://${host()}/v2/translate`, {
    method: 'POST',
    headers: { ...AUTH, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) return { to, error: HTTP[res.status] ?? `DeepL answered ${res.status}.` };
  /** @type {any} */
  const data = await res.json();
  const t = data?.translations?.[0];
  if (typeof t?.text !== 'string') return { to, error: 'DeepL sent no translation.' };
  return {
    to,
    text: t.text,
    from: String(t.detected_source_language ?? source ?? '?'),
    glossary: Boolean(useGlossary),
  };
}

async function translate() {
  const text = $('text').value.trim();
  const list = targets();
  if (text === '') return say('Type some text first.');
  if (list.length === 0) return say('Add target language codes, such as DE, in the settings.');
  const source = $('source').value;
  const glossaryId = $('glossary').value;
  $('go').disabled = true;
  say(`Translating into ${list.length} language${list.length === 1 ? '' : 's'}…`);
  try {
    // One request per target, because DeepL takes one target language per request.
    const results = await Promise.all(
      list
        .filter((to) => base(to) !== base(source || '-'))
        .map((to) => translateOne(text, source, to, glossaryId)),
    );
    current = { at: Date.now(), input: text, source, results };
    renderResults(current);
    const bad = results.filter((r) => r.error).length;
    if (glossaryId && !source) say('Choose a From language to apply the glossary.', 'bad');
    else
      say(bad ? `${bad} of ${results.length} failed.` : 'Translated by DeepL.', bad ? 'bad' : '');
    if (results.some((r) => !r.error)) {
      history = [current, ...history.filter((h) => h.input !== text)].slice(0, 25);
      dash.storage.set('history', history).catch(() => undefined);
      renderHistory();
      void usage(0);
    }
  } catch (err) {
    failed(err, 'translate');
  } finally {
    $('go').disabled = false;
  }
}

function renderHistory() {
  const list = $('history');
  list.replaceChildren();
  if (history.length === 0) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'Your translations will appear here.';
    list.append(li);
    return;
  }
  for (const h of history) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    const input = document.createElement('span');
    input.className = 'line';
    input.textContent = h.input;
    const meta = document.createElement('span');
    meta.className = 'muted';
    const langs = h.results
      .filter((r) => !r.error)
      .map((r) => r.to)
      .join(', ');
    meta.textContent = `${new Date(h.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} · ${langs}`;
    button.append(input, meta);
    button.addEventListener('click', () => {
      $('text').value = h.input;
      $('source').value = h.source ?? '';
      counted();
      renderResults(h);
      tab('translate');
    });
    li.append(button);
    list.append(li);
  }
}

function parseEntries(raw) {
  const seen = new Set();
  const rows = [];
  for (const line of raw.split('\n')) {
    const at = line.indexOf('=');
    if (at < 0) continue;
    const term = line.slice(0, at).replace(/\s+/gu, ' ').trim();
    const translation = line
      .slice(at + 1)
      .replace(/\s+/gu, ' ')
      .trim();
    if (term && translation && !seen.has(term)) {
      seen.add(term);
      rows.push(`${term}\t${translation}`);
    }
  }
  return rows;
}

async function createGlossary(e) {
  e.preventDefault();
  const gname = $('gname').value.trim();
  const rows = parseEntries($('gentries').value);
  const s = $('gsource').value;
  const t = $('gtarget').value;
  if (!gname) return say('Give the glossary a name.');
  if (s === t) return say('Pick two different languages.');
  if (rows.length === 0) return say('Add at least one line like: term = translation');
  say('Creating the glossary…');
  try {
    const res = await dash.fetch(`https://${host()}/v3/glossaries`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: gname,
        dictionaries: [
          {
            source_lang: s.toLowerCase(),
            target_lang: t.toLowerCase(),
            entries: rows.join('\n'),
            entries_format: 'tsv',
          },
        ],
      }),
    });
    if (!res.ok) return say(HTTP[res.status] ?? `DeepL answered ${res.status}.`, 'bad');
    /** @type {any} */
    const g = await res.json();
    $('gform').reset();
    $('gsource').value = s;
    $('gtarget').value = t;
    await loadGlossaries(0);
    if (typeof g?.glossary_id === 'string') $('glossary').value = g.glossary_id;
    $('source').value = s;
    say(
      `Glossary “${gname}” created with ${rows.length} term${rows.length === 1 ? '' : 's'}.`,
      'good',
    );
    tab('translate');
  } catch (err) {
    failed(err, 'glossary');
  }
}

function tab(which) {
  for (const v of ['translate', 'history', 'glossary']) {
    $(`tab-${v}`).setAttribute('aria-selected', String(v === which));
    $(`view-${v}`).hidden = v !== which;
  }
}

function counted() {
  const n = $('text').value.length;
  $('count').textContent =
    `${n.toLocaleString('en')} character${n === 1 ? '' : 's'} · ${targets().length} languages`;
}

for (const v of ['translate', 'history', 'glossary'])
  $(`tab-${v}`).addEventListener('click', () => tab(v));
$('go').addEventListener('click', translate);
$('gform').addEventListener('submit', createGlossary);
$('text').addEventListener('input', counted);
$('text').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    void translate();
  }
});

const saved = /** @type {any} */ (await dash.storage.get('history').catch(() => undefined));
history = (Array.isArray(saved) ? saved : [])
  .filter((h) => typeof h?.input === 'string' && Array.isArray(h.results))
  .slice(0, 25);
renderHistory();
if (history[0]) {
  $('text').value = history[0].input;
  renderResults(history[0]);
}
counted();

function start() {
  counted();
  void usage();
  void loadGlossaries();
}
start();
dash.onProps(start);
