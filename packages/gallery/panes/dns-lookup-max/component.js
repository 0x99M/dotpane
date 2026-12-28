// Shows several domains at a glance and every common DNS record of the one picked, with its email
// setup and changes since the last look, via Cloudflare's DNS-over-HTTPS resolver. Hourly.
const DOMAIN =
  /^(?=.{1,253}\.?$)(?:[a-z0-9_](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]\.?$/iu;
const TYPES = [
  { name: 'A', code: 1 },
  { name: 'AAAA', code: 28 },
  { name: 'CNAME', code: 5 },
  { name: 'MX', code: 15 },
  { name: 'NS', code: 2 },
  { name: 'TXT', code: 16 },
  { name: 'CAA', code: 257 },
  { name: 'SOA', code: 6 },
];
/** Types whose changes are worth a mark; addresses behind CDNs rotate too often. */
const TRACKED = ['CNAME', 'MX', 'NS', 'TXT', 'CAA', 'DMARC'];
const WEEK = 7 * 86_400_000;
const note = document.getElementById('note');

/** @type {{ domain: string, status: number, ad: boolean, ips: string[], error: string }[]} */
let overview = [];
let picked = '';
/** @type {Record<string, { sig: Record<string, string>, changes: Record<string, number> }>} */
let snapshots = {};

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

function ago(time) {
  const min = Math.round((Date.now() - time) / 60_000);
  if (min < 60) return `${Math.max(min, 1)} min ago`;
  if (min < 2880) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

function txt(data) {
  const parts = [...String(data).matchAll(/"((?:[^"\\]|\\.)*)"/gu)].map((m) => m[1]);
  return parts.length ? parts.join('').replace(/\\(.)/gu, '$1') : String(data);
}

/** @returns {Promise<{ Status: number, AD: boolean, Answer?: { name: string, type: number, TTL: number, data: string }[] }>} */
async function query(name, type) {
  const res = await dash.fetch(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
    { headers: { accept: 'application/dns-json' }, cache: 600 },
  );
  if (!res.ok) throw Object.assign(new Error('http'), { status: res.status });
  return res.json();
}

function clean(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//u, '')
    .replace(/\/.*$/u, '');
}

function drawDomains() {
  document.getElementById('domains').replaceChildren(
    ...overview.map((d) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'domain';
      b.setAttribute('aria-pressed', String(d.domain === picked));
      const name = document.createElement('b');
      const changes = Object.values(snapshots[d.domain]?.changes ?? {});
      if (changes.some((t) => Date.now() - t < WEEK)) {
        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.title = 'Records changed this week';
        name.append(dot);
      }
      name.append(d.domain);
      const small = document.createElement('small');
      if (d.error) small.textContent = d.error;
      else if (d.status === 3) small.textContent = 'does not exist';
      else if (d.ips.length)
        small.textContent = `${d.ips[0]}${d.ips.length > 1 ? ` +${d.ips.length - 1}` : ''}${d.ad ? ' · DNSSEC' : ''}`;
      else small.textContent = 'no IPv4 address';
      b.append(name, small);
      b.addEventListener('click', () => {
        picked = d.domain;
        drawDomains();
        void drawDetail();
      });
      li.append(b);
      return li;
    }),
  );
}

function fact(label, value, title = '') {
  const div = document.createElement('div');
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = value;
  dd.title = title || value;
  div.append(dt, dd);
  return div;
}

function drawEmail(byType, dmarc) {
  const mx = [...(byType.MX ?? [])].sort(
    (a, b) => Number.parseInt(a.value, 10) - Number.parseInt(b.value, 10),
  );
  const spf = (byType.TXT ?? []).map((r) => r.value).find((v) => /^v=spf1\b/iu.test(v));
  const all = spf ? /([-~?+])all\b/iu.exec(spf)?.[1] : undefined;
  const spfText = !spf
    ? 'None'
    : all === '-'
      ? 'Strict (-all)'
      : all === '~'
        ? 'Soft (~all)'
        : all === '?'
          ? 'Neutral (?all)'
          : all === '+'
            ? 'Allows all (+all)'
            : 'Set';
  const policy = dmarc ? /\bp=([a-z]+)/iu.exec(dmarc)?.[1] : undefined;
  const nullMx = mx.length === 1 && /^\d+\s+\.$/u.test(mx[0].value);
  document
    .getElementById('email')
    .replaceChildren(
      fact(
        'Mail servers',
        nullMx
          ? 'Takes no mail'
          : mx.length
            ? `${mx.length} · ${mx[0].value.replace(/^\d+\s+/u, '')}`
            : 'None',
        mx.map((r) => r.value).join('\n'),
      ),
      fact('SPF', spfText, spf ?? ''),
      fact('DMARC', policy ? `p=${policy}` : dmarc ? 'Set' : 'None', dmarc ?? ''),
    );
}

async function remember(domain, sig) {
  const old = snapshots[domain];
  const changes = { ...(old?.changes ?? {}) };
  let dirty = !old;
  for (const t of TRACKED) {
    if (old && old.sig[t] !== undefined && old.sig[t] !== sig[t]) {
      changes[t] = Date.now();
      dirty = true;
    }
  }
  const kept = Object.fromEntries(
    Object.entries(changes).filter(([, at]) => Date.now() - at <= 30 * 86_400_000),
  );
  snapshots = { ...snapshots, [domain]: { sig, changes: kept } };
  if (dirty) {
    try {
      await dash.storage.set('snapshots', snapshots);
    } catch {
      // Storage is a convenience here; the records still show.
    }
  }
  return kept;
}

async function drawDetail() {
  const domain = picked;
  const records = document.getElementById('records');
  const chip = document.getElementById('dnssec');
  const changedChip = document.getElementById('changed');
  document.getElementById('pick').textContent = domain || 'Pick a domain';
  if (!domain) {
    records.replaceChildren();
    document.getElementById('email').replaceChildren();
    return;
  }
  let answers;
  let dmarcAnswer;
  try {
    [dmarcAnswer, ...answers] = await Promise.all([
      query(`_dmarc.${domain}`, 'TXT'),
      ...TYPES.map((t) => query(domain, t.name)),
    ]);
  } catch (err) {
    note.textContent = err.status ? `The DNS resolver answered ${err.status}` : failure(err);
    return;
  }
  if (domain !== picked) return;
  if (answers[0].Status === 3) {
    records.replaceChildren();
    document.getElementById('email').replaceChildren();
    chip.hidden = true;
    changedChip.hidden = true;
    note.textContent = 'This domain does not exist (NXDOMAIN)';
    return;
  }
  note.textContent = '';
  /** @type {Record<string, { value: string, ttl: number }[]>} */
  const byType = {};
  for (const [i, t] of TYPES.entries()) {
    const own = (answers[i].Answer ?? []).filter((r) => r.type === t.code);
    byType[t.name] = own.map((r) => ({
      value: t.name === 'TXT' ? txt(r.data) : String(r.data),
      ttl: r.TTL,
    }));
  }
  const dmarc = (dmarcAnswer.Answer ?? [])
    .filter((r) => r.type === 16)
    .map((r) => txt(r.data))
    .find((v) => /^v=dmarc1/iu.test(v));
  drawEmail(byType, dmarc);
  const sig = Object.fromEntries(
    TYPES.map((t) => [
      t.name,
      byType[t.name]
        .map((r) => r.value)
        .sort()
        .join('\n'),
    ]),
  );
  sig.DMARC = dmarc ?? '';
  const changes = await remember(domain, sig);
  const recent = Object.entries(changes).filter(([, at]) => Date.now() - at < WEEK);
  changedChip.hidden = recent.length === 0;
  changedChip.textContent = recent.length
    ? `Changed: ${recent.map(([t]) => t).join(', ')} · ${ago(Math.max(...recent.map(([, at]) => at)))}`
    : '';
  const signed = answers.every((a) => a.AD === true);
  chip.hidden = !signed;
  chip.textContent = signed ? 'DNSSEC' : '';
  records.replaceChildren(
    ...TYPES.map((t) => {
      const div = document.createElement('div');
      div.className = recent.some(([n]) => n === t.name) ? 'type moved' : 'type';
      const h = document.createElement('h3');
      h.textContent = t.name;
      const ul = document.createElement('ul');
      let rows = byType[t.name];
      if (t.name === 'MX')
        rows = [...rows].sort(
          (a, b) => Number.parseInt(a.value, 10) - Number.parseInt(b.value, 10),
        );
      if (rows.length === 0) {
        const li = document.createElement('li');
        li.className = 'none';
        li.textContent = 'none';
        ul.append(li);
      }
      for (const r of rows) {
        const li = document.createElement('li');
        const v = document.createElement('span');
        v.className = 'value';
        v.textContent = r.value;
        v.title = r.value;
        const tt = document.createElement('span');
        tt.className = 'ttl';
        tt.textContent = ttl(r.ttl);
        tt.title = `TTL ${r.ttl} seconds`;
        li.append(v, tt);
        ul.append(li);
      }
      div.append(h, ul);
      return div;
    }),
  );
  drawDomains();
}

async function load() {
  const stored = await dash.storage.get('snapshots').catch(() => undefined);
  if (stored && typeof stored === 'object') snapshots = /** @type {any} */ (stored);
  const domains = [
    ...new Set(
      (Array.isArray(dash.props.domains) ? dash.props.domains : [])
        .map(clean)
        .filter((d) => DOMAIN.test(d)),
    ),
  ].slice(0, 6);
  if (domains.length === 0) {
    overview = [];
    picked = '';
    drawDomains();
    await drawDetail();
    note.textContent = 'Add domains in the pane settings';
    return;
  }
  overview = await Promise.all(
    domains.map(async (domain) => {
      try {
        const a = await query(domain, 'A');
        return {
          domain,
          status: a.Status,
          ad: a.AD === true,
          ips: (a.Answer ?? []).filter((r) => r.type === 1).map((r) => String(r.data)),
          error: '',
        };
      } catch (err) {
        return {
          domain,
          status: -1,
          ad: false,
          ips: [],
          error: err.status ? `answered ${err.status}` : failure(err),
        };
      }
    }),
  );
  if (!domains.includes(picked)) picked = domains[0];
  drawDomains();
  await drawDetail();
}

dash.refresh(3600, load);
dash.onProps(load);
