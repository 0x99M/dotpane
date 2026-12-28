// Translates the text you type into one language with DeepL and your own API key when you press
// Translate, and shows the period's character usage when it opens. The last text and its
// translation are kept in dash.storage.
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
const TARGETS = Object.keys(NAMES).filter((c) => !['EN', 'PT', 'ZH'].includes(c));
const text = $('text');
const target = $('target');
const out = $('out');
const status = $('status');
const go = $('go');

target.replaceChildren(
  ...TARGETS.map((code) => {
    const o = document.createElement('option');
    o.value = code;
    o.textContent = NAMES[code];
    return o;
  }),
);

/** The code inside the brackets of a select option such as "German (DE)". */
function codeOf(option) {
  const m = /\(([A-Z0-9-]+)\)\s*$/u.exec(String(option ?? ''));
  return m && TARGETS.includes(m[1]) ? m[1] : 'DE';
}

const host = () => (dash.props.plan === 'Pro' ? 'api.deepl.com' : 'api-free.deepl.com');

function say(message, kind = '') {
  status.textContent = message;
  status.className = `status ${kind}`;
}

function counted() {
  const n = text.value.length;
  $('count').textContent = `${n.toLocaleString('en')} character${n === 1 ? '' : 's'}`;
}

function show(result) {
  out.replaceChildren();
  if (!result) return;
  const p = document.createElement('p');
  p.className = 'translation';
  p.textContent = result.text;
  const from = document.createElement('span');
  from.className = 'muted from';
  from.textContent = `${NAMES[result.from] ?? result.from} → ${NAMES[result.to] ?? result.to}`;
  out.append(from, p);
}

const HTTP = {
  400: 'DeepL could not read the request.',
  403: 'DeepL answered 403: check the key, and that the plan in the settings matches it.',
  413: 'The text is too long for one request.',
  429: 'Too many requests to DeepL; wait a moment.',
  456: 'Your DeepL character quota for this period is used up.',
};

async function translate() {
  const value = text.value.trim();
  if (value === '') return say('Type some text first.');
  go.disabled = true;
  say('Translating…');
  try {
    const to = target.value;
    const res = await dash.fetch(`https://${host()}/v2/translate`, {
      method: 'POST',
      headers: {
        authorization: 'DeepL-Auth-Key {{secrets.DEEPL_API_KEY}}',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ text: [value], target_lang: to }),
    });
    if (!res.ok) return say(HTTP[res.status] ?? `DeepL answered ${res.status}.`, 'bad');
    /** @type {any} */
    const data = await res.json();
    const first = data?.translations?.[0];
    if (typeof first?.text !== 'string') return say('DeepL sent no translation.', 'bad');
    const result = { text: first.text, from: String(first.detected_source_language ?? '?'), to };
    show(result);
    say('Translated by DeepL.');
    dash.storage.set('last', { input: value, ...result }).catch(() => undefined);
  } catch (err) {
    say(
      err.code === 'PROXY_SECRET_NOT_BOUND'
        ? 'Add your DeepL API key in the settings.'
        : 'Could not reach DeepL.',
      'bad',
    );
    dash.log('DeepL call failed:', err.code ?? err);
  } finally {
    go.disabled = false;
  }
}

go.addEventListener('click', translate);
text.addEventListener('input', counted);
text.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    void translate();
  }
});

// On open, one GET of /v2/usage checks the key and shows how much of the allowance is left.
async function usage() {
  try {
    const res = await dash.fetch(`https://${host()}/v2/usage`, {
      headers: { authorization: 'DeepL-Auth-Key {{secrets.DEEPL_API_KEY}}' },
      cache: 300,
    });
    if (!res.ok) return say(HTTP[res.status] ?? `DeepL answered ${res.status}.`, 'bad');
    /** @type {any} */
    const u = await res.json();
    const used = Number(u?.character_count);
    const limit = Number(u?.character_limit);
    if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) return;
    say(
      limit >= 1e11
        ? `${used.toLocaleString('en')} characters used this period.`
        : `${used.toLocaleString('en')} of ${limit.toLocaleString('en')} characters used this period.`,
    );
  } catch (err) {
    say(
      err.code === 'PROXY_SECRET_NOT_BOUND'
        ? 'Add your DeepL API key in the settings.'
        : 'Could not reach DeepL.',
      'bad',
    );
  }
}

function apply(props) {
  target.value = codeOf(props.target);
  void usage();
}

const last = /** @type {any} */ (await dash.storage.get('last').catch(() => undefined));
apply(dash.props);
if (typeof last?.input === 'string' && typeof last.text === 'string') {
  text.value = last.input;
  show({ text: last.text, from: String(last.from ?? '?'), to: String(last.to ?? '') });
}
counted();
dash.onProps(apply);
