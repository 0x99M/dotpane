// Shows the Wise balances of one profile (personal or business), jars included, every 10
// minutes. The profile ids are looked up once a day and kept in dash.storage.
const $ = (id) => /** @type {any} */ (document.getElementById(id));
const API = 'https://api.transferwise.com';
const HEADERS = { authorization: 'Bearer {{secrets.WISE_TOKEN}}' };
let kind = 'PERSONAL';
let headline = '';

function money(value, currency) {
  if (!Number.isFinite(value)) return '–';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function say(text, error = false) {
  $('note').textContent = text;
  $('note').classList.toggle('error', error);
}

/** @returns {Promise<any>} */
async function get(path) {
  const res = await dash.fetch(`${API}${path}`, { headers: HEADERS });
  if (!res.ok) throw Object.assign(new Error('Wise'), { status: res.status });
  return res.json();
}

function errorText(err) {
  if (err.status === 401) return 'Wise answered 401 — check the token';
  if (err.status === 403) return 'Wise answered 403 — this token cannot read balances';
  if (err.status) return `Wise answered ${err.status}`;
  if (err.code === 'PROXY_SECRET_NOT_BOUND') return 'Add your Wise token in the pane settings';
  if (err.code === 'RATE_LIMITED' || err.code === 'QUOTA_EXCEEDED')
    return 'Call limit reached — trying again later';
  if (err.code === 'PROXY_TIMEOUT') return 'Wise took too long — trying again soon';
  return err.code ? `Wise call failed (${err.code})` : 'Could not read the balances';
}

async function profiles() {
  /** @type {any} */
  const saved = await dash.storage.get('profiles');
  const today = new Date().toISOString().slice(0, 10);
  if (saved?.at === today && Array.isArray(saved.list) && saved.list.length > 0) return saved.list;
  const body = await get('/v2/profiles');
  const list = (Array.isArray(body) ? body : []).map((p) => ({
    id: p.id,
    type: String(p.type ?? '').toUpperCase(),
    name: String(p.fullName ?? p.businessName ?? p.details?.name ?? ''),
  }));
  await dash.storage.set('profiles', { at: today, list });
  return list;
}

function row(b) {
  const li = document.createElement('li');
  li.dataset.dashPrivate = '';
  const jar = b.type === 'SAVINGS';
  li.className = jar ? 'jar' : '';
  const name = document.createElement('span');
  name.className = 'name';
  const code = document.createElement('span');
  code.className = 'code';
  code.textContent = String(b.currency ?? '');
  name.append(
    code,
    jar ? `${b.icon?.value ? `${b.icon.value} ` : ''}${b.name ?? 'Jar'}` : 'Balance',
  );
  const amt = document.createElement('span');
  amt.className = 'amt';
  amt.textContent = money(b.amount?.value, b.currency);
  li.append(name, amt);
  const reserved = b.reservedAmount?.value;
  if (Number.isFinite(reserved) && reserved > 0) {
    const small = document.createElement('small');
    small.textContent = `${money(reserved, b.currency)} reserved`;
    li.append(small);
  }
  return li;
}

async function load() {
  try {
    const list = await profiles();
    const profile = list.find((p) => p.type === kind) ?? list[0];
    if (!profile) return say('No Wise profile found for this token', true);
    $('who').textContent = profile.name || (profile.type === 'BUSINESS' ? 'Business' : 'Personal');
    const body = await get(
      `/v4/profiles/${encodeURIComponent(profile.id)}/balances?types=STANDARD,SAVINGS`,
    );
    const balances = (Array.isArray(body) ? body : []).filter(
      (b) => b.visible !== false && Number.isFinite(b.amount?.value),
    );
    const standard = balances.filter((b) => b.type !== 'SAVINGS');
    const main =
      standard.find((b) => b.currency === headline) ??
      [...standard].sort((a, b) => b.amount.value - a.amount.value)[0];
    if (!main) {
      $('main').textContent = '–';
      $('sub').textContent = '';
      $('list').replaceChildren(...balances.map(row));
      return say('No currency balances on this profile yet');
    }
    $('main').textContent = money(main.amount.value, main.currency);
    const reserved = main.reservedAmount?.value;
    $('sub').textContent =
      `${main.currency} available${Number.isFinite(reserved) && reserved > 0 ? ` · ${money(reserved, main.currency)} reserved` : ''}`;
    const rest = balances
      .filter((b) => b !== main)
      .sort((a, b) => (a.type === b.type ? 0 : a.type === 'SAVINGS' ? 1 : -1));
    $('list').replaceChildren(...rest.map(row));
    const now = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    say(`${balances.length} balance${balances.length === 1 ? '' : 's'} · updated ${now}`);
  } catch (err) {
    say(errorText(err), true);
  }
}

function setProps(props) {
  kind = props.profile === 'Business' ? 'BUSINESS' : 'PERSONAL';
  headline = String(props.currency ?? '')
    .trim()
    .toUpperCase();
}

setProps(dash.props);
dash.refresh(600, load);
dash.onProps((props) => {
  setProps(props);
  void load();
});
