// The latest confirmed exoplanets from the NASA Exoplanet Archive's keyless TAP service (ADQL on
// the pscomppars table), every 6 hours: planets whose discovery was published recently, newest
// first, plus the total count of confirmed planets.
const TAP = 'https://exoplanetarchive.ipac.caltech.edu/TAP/sync?format=json&query=';

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const list = $('list');
const status = $('status');

function failure(err) {
  const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
  if (code === 'RATE_LIMITED') return 'Too many calls, retrying soon';
  if (code === 'QUOTA_EXCEEDED') return 'Monthly call limit used up';
  if (code === 'PROXY_TIMEOUT') return 'The archive took too long';
  if (err instanceof Error && !code) return err.message;
  return code ? `Could not load (${code})` : 'Could not load';
}

async function query(adql) {
  const res = await dash.fetch(`${TAP}${encodeURIComponent(adql)}`, { cache: 3600 });
  if (!res.ok) throw new Error(`The archive answered ${res.status}`);
  /** @type {any} */
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error('The archive sent something unexpected');
  return rows;
}

const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

function sizeClass(r) {
  if (!Number.isFinite(r)) return '';
  if (r < 1.25) return 'Earth-size';
  if (r < 2) return 'super-Earth';
  if (r < 6) return 'Neptune-size';
  return r < 15 ? 'Jupiter-size' : 'larger than Jupiter';
}

function period(days) {
  if (!Number.isFinite(days)) return '';
  if (days < 2) return `${(days * 24).toFixed(0)} h orbit`;
  if (days < 1000) return `${days < 10 ? days.toFixed(1) : Math.round(days)} d orbit`;
  return `${(days / 365.25).toFixed(1)} yr orbit`;
}

function since(months) {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - months + 1);
  return d.toISOString().slice(0, 7);
}

function row(p) {
  const li = document.createElement('li');
  const r = num(p.pl_rade);
  const dot = document.createElement('span');
  dot.className = 'dot';
  const px = Number.isFinite(r) ? Math.max(6, Math.min(22, 5 + Math.sqrt(r) * 4)) : 6;
  dot.style.width = `${px}px`;
  dot.style.height = `${px}px`;
  dot.title = Number.isFinite(r) ? `${r.toFixed(2)} Earth radii` : 'Radius not measured';
  const name = document.createElement('button');
  name.type = 'button';
  name.className = 'name';
  name.textContent = String(p.pl_name ?? '');
  const host = String(p.hostname ?? '');
  name.addEventListener('click', () => {
    if (host)
      void dash.openLink(
        `https://exoplanetarchive.ipac.caltech.edu/overview/${encodeURIComponent(host)}`,
      );
  });
  const method = document.createElement('span');
  method.className = 'method';
  method.textContent = String(p.discoverymethod ?? '');
  const dist = num(p.sy_dist);
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [
    sizeClass(r) && `${sizeClass(r)} (${r.toFixed(1)} R⊕)`,
    period(num(p.pl_orbper)),
    Number.isFinite(dist) && `${Math.round(dist * 3.26156).toLocaleString()} ly`,
    p.disc_pubdate,
  ]
    .filter(Boolean)
    .join(' · ');
  li.append(dot, name, method, meta);
  return li;
}

async function load() {
  const m = Math.round(num(dash.props.months));
  const months = Number.isFinite(m) ? Math.min(24, Math.max(1, m)) : 6;
  try {
    const [recent, total] = [
      await query(
        `select pl_name,hostname,disc_pubdate,discoverymethod,disc_facility,pl_rade,pl_orbper,sy_dist from pscomppars where disc_pubdate >= '${since(months)}' order by disc_pubdate desc`,
      ),
      await query('select count(*) as n from pscomppars'),
    ];
    const n = num(total[0]?.n);
    $('total').textContent = Number.isFinite(n) ? `${n.toLocaleString()} exoplanets` : 'Exoplanets';
    $('recent').textContent = `${recent.length} new in ${months} month${months === 1 ? '' : 's'}`;
    const rows = recent
      .filter((p) => p && p.pl_name)
      .sort((a, b) => String(b.disc_pubdate).localeCompare(String(a.disc_pubdate)))
      .slice(0, 60)
      .map(row);
    if (rows.length) list.replaceChildren(...rows);
    else {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No discoveries published in this time.';
      list.replaceChildren(li);
    }
    status.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    status.textContent = failure(err);
  }
}

dash.refresh(21600, load);
dash.onProps(() => void load());
