// Looks up a domain's A, AAAA, MX and TXT records through Cloudflare's public DNS-over-HTTPS
// resolver, with TTLs and the DNSSEC flag. One query per type every 30 minutes, cached 5 minutes.
const DOMAIN =
  /^(?=.{1,253}\.?$)(?:[a-z0-9_](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]\.?$/iu;
const TYPES = [
  { name: 'A', code: 1 },
  { name: 'AAAA', code: 28 },
  { name: 'MX', code: 15 },
  { name: 'TXT', code: 16 },
];
const records = document.getElementById('records');
const note = document.getElementById('note');

function failure(err) {
  switch (err?.code) {
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'The DNS resolver took too long to answer';
    default:
      return err?.code
        ? `Could not reach the DNS resolver (${err.code})`
        : 'Could not read the DNS resolver’s answer';
  }
}

function ttl(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s)) return '';
  if (s < 120) return `${s} s`;
  if (s < 7200) return `${Math.round(s / 60)} min`;
  if (s < 172_800) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86_400)} d`;
}

/** TXT data arrives as one or more quoted strings; joined back into one value. */
function txt(data) {
  const parts = [...String(data).matchAll(/"((?:[^"\\]|\\.)*)"/gu)].map((m) => m[1]);
  return parts.length ? parts.join('').replace(/\\(.)/gu, '$1') : String(data);
}

/** @returns {Promise<any>} */
async function query(domain, type) {
  const res = await dash.fetch(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${type}`,
    { headers: { accept: 'application/dns-json' }, cache: 300 },
  );
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  return res.json();
}

function item(value, seconds) {
  const li = document.createElement('li');
  const v = document.createElement('span');
  v.className = 'value';
  v.textContent = value;
  v.title = value;
  const t = document.createElement('span');
  t.className = 'ttl';
  t.textContent = ttl(seconds);
  t.title = `TTL ${seconds} seconds`;
  li.append(v, t);
  return li;
}

function section(type, answer) {
  const s = document.createElement('section');
  const h = document.createElement('h2');
  const ul = document.createElement('ul');
  const own = (answer.Answer ?? []).filter((r) => r.type === type.code);
  const aliases = (answer.Answer ?? []).filter((r) => r.type === 5);
  h.textContent = type.name;
  let rows = own.map((r) => ({ value: String(r.data), ttl: r.TTL }));
  if (type.name === 'MX')
    rows.sort((a, b) => Number.parseInt(a.value, 10) - Number.parseInt(b.value, 10));
  if (type.name === 'TXT') rows = rows.map((r) => ({ ...r, value: txt(r.value) }));
  const items = rows.map((r) => item(r.value, r.ttl));
  for (const a of aliases) items.unshift(item(`alias of ${a.data}`, a.TTL));
  if (items.length === 0) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = `No ${type.name} records`;
    items.push(li);
  }
  ul.append(...items);
  s.append(h, ul);
  return s;
}

async function load() {
  const domain = String(dash.props.domain ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//u, '')
    .replace(/\/.*$/u, '');
  document.getElementById('domain').textContent = domain || 'DNS';
  const chip = document.getElementById('dnssec');
  if (!DOMAIN.test(domain)) {
    records.replaceChildren();
    chip.hidden = true;
    note.textContent = 'Set a domain name in the pane settings';
    return;
  }
  try {
    const answers = await Promise.all(TYPES.map((t) => query(domain, t.name)));
    const status = answers[0].Status;
    if (status === 3) {
      records.replaceChildren();
      chip.hidden = true;
      note.textContent = 'This domain does not exist (NXDOMAIN)';
      return;
    }
    records.replaceChildren(...TYPES.map((t, i) => section(t, answers[i])));
    const signed = answers.every((a) => a.AD === true);
    chip.hidden = !signed;
    chip.textContent = signed ? 'DNSSEC' : '';
    chip.title = signed ? 'The resolver confirmed these answers are DNSSEC-signed' : '';
    note.textContent = status === 2 ? 'The resolver could not get a full answer (SERVFAIL)' : '';
  } catch (err) {
    note.textContent = err.status ? `The DNS resolver answered ${err.status}` : failure(err);
  }
}

dash.refresh(1800, load);
dash.onProps(load);
