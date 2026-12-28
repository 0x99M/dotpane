// Asks Plausible for a site's visitors by source every 5 minutes and draws the shares as a
// donut: the four biggest sources, and every other source together as "Other".
const COLORS = [dash.theme['--dash-text'] ?? '#17191c', '#6d9bff', '#b79cff', '#c9f24d', '#c3c8d0'];
const CIRCUMFERENCE = 2 * Math.PI * 44;
const svg = document.getElementById('donut');
const note = document.getElementById('note');
const legend = document.getElementById('legend');
const pct = document.getElementById('pct');
const name = document.getElementById('name');
let slices = [];
let picked = 0;

/** What went wrong, in words, under the data (LR-89): a pane's log isn't shown on a canvas. */
function problem(status) {
  if (status === 401) return 'Plausible answered 401 — check the key';
  if (status === 403) return 'Plausible answered 403 — the key has no access';
  if (status === 404) return 'Plausible answered 404 — check the site name';
  if (status === 429) return 'Plausible answered 429 — too many calls, trying again soon';
  return `Plausible answered ${status}`;
}

function failure(err) {
  switch (err?.code) {
    case 'PROXY_SECRET_NOT_BOUND':
      return 'Add a Plausible key in the pane settings';
    case 'RATE_LIMITED':
      return 'Too many calls this minute — trying again soon';
    case 'QUOTA_EXCEEDED':
      return 'Monthly call limit reached';
    case 'PROXY_TIMEOUT':
      return 'Plausible took too long to answer';
    default:
      return err?.code
        ? `Could not reach Plausible (${err.code})`
        : 'Could not read Plausible’s answer';
  }
}

async function load() {
  const query = new URLSearchParams({
    site_id: String(dash.props.site),
    period: String(dash.props.period),
    property: 'visit:source',
    limit: '100',
  });
  try {
    const res = await dash.fetch(`https://plausible.io/api/v1/stats/breakdown?${query}`, {
      headers: { authorization: 'Bearer {{secrets.PLAUSIBLE_KEY}}' },
    });
    if (!res.ok) {
      note.textContent = problem(res.status);
      return dash.log('Plausible answered', res.status, await res.text());
    }

    /** @type {{ results: { source: string, visitors: number }[] }} */
    const { results } = await res.json();
    const total = results.reduce((sum, r) => sum + r.visitors, 0);
    const top = results.slice(0, 4).map((r) => ({ name: r.source, visitors: r.visitors }));
    const other = results.slice(4).reduce((sum, r) => sum + r.visitors, 0);
    if (other > 0) top.push({ name: 'Other', visitors: other });
    slices = total === 0 ? [] : top.map((s) => ({ name: s.name, share: s.visitors / total }));
    render();
    note.textContent = '';
  } catch (err) {
    note.textContent = failure(err);
    dash.log('Plausible call failed:', err.code ?? err);
  }
}

const percent = (share) => Math.round(share * 100) + '%';

function render() {
  let start = 0;
  svg.replaceChildren(
    ...slices.map((s, i) => {
      const arc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      arc.setAttribute('cx', '54');
      arc.setAttribute('cy', '54');
      arc.setAttribute('r', '44');
      arc.style.stroke = COLORS[i];
      arc.style.strokeDasharray = `${Math.max(s.share * CIRCUMFERENCE - 2, 0)} ${CIRCUMFERENCE}`;
      arc.style.strokeDashoffset = String(-start);
      start += s.share * CIRCUMFERENCE;
      return arc;
    }),
  );
  svg.setAttribute('aria-label', slices.map((s) => `${s.name} ${percent(s.share)}`).join(', '));

  legend.replaceChildren(
    ...slices.map((s, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.innerHTML =
        '<span class="swatch"></span><span class="label"></span><span class="value"></span>';
      button.querySelector('.swatch').setAttribute('style', `background: ${COLORS[i]}`);
      button.querySelector('.label').textContent = s.name;
      button.querySelector('.value').textContent = percent(s.share);
      button.addEventListener('click', () => pick(i));
      return button;
    }),
  );
  pick(Math.min(picked, slices.length - 1));
}

// Thicken one slice and show its share in the middle, without rebuilding the legend.
function pick(i) {
  picked = Math.max(i, 0);
  svg.querySelectorAll('circle').forEach((arc, j) => {
    arc.style.strokeWidth = j === picked ? '18' : '11';
  });
  legend.querySelectorAll('button').forEach((button, j) => {
    button.setAttribute('aria-pressed', String(j === picked));
  });
  const slice = slices[picked];
  pct.textContent = slice ? percent(slice.share) : '0%';
  name.textContent = slice ? slice.name : 'No visitors';
}

dash.refresh(300, load);
dash.onProps(load);
