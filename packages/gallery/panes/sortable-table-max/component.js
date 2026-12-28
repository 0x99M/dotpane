// Every 5 minutes, one GitHub call reads the last 50 runs of a workflow. Shows the success rate,
// the median time and a chart of run times, filters and sorts the runs, and can re-run the failed
// jobs of a run after you confirm.

// Links: a pane's frame can't open tabs, so a click on one asks Dotpane to open it (LR-90).
document.addEventListener('click', (event) => {
  const target = /** @type {Element | null} */ (event.target);
  const link = /** @type {HTMLAnchorElement | null} */ (target?.closest?.('a[href]') ?? null);
  if (link === null || link.hasAttribute('download') || !link.href.startsWith('https://')) return;
  event.preventDefault();
  void dash.openLink(link.href);
});

const rows = document.getElementById('rows');
const heads = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('th[data-key]')]);
const branchSel = /** @type {HTMLSelectElement} */ (document.getElementById('branch'));
const statusSel = /** @type {HTMLSelectElement} */ (document.getElementById('status'));
const note = document.getElementById('note');
const msg = document.getElementById('msg');
const barG = document.getElementById('bar-g');
const medianLine = document.getElementById('median-line');
const bars = document.getElementById('bars');
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const SVG = 'http://www.w3.org/2000/svg';
const FAILED = ['failure', 'timed_out', 'startup_failure'];
const HEADERS = {
  accept: 'application/vnd.github+json',
  authorization: 'Bearer {{secrets.GITHUB_TOKEN}}',
  'x-github-api-version': '2022-11-28',
};

let runs = [];
let repo = '';
let sortKey = 'started';
let dir = -1; // newest first
let confirming = 0; // id of the run whose re-run is being confirmed
let busy = 0; // id of the run being re-run

function duration(s) {
  if (!Number.isFinite(s)) return '–';
  if (s < 60) return `${String(Math.floor(s))} s`;
  if (s < 3600) return `${String(Math.floor(s / 60))} m ${String(Math.floor(s % 60))} s`;
  return `${String(Math.floor(s / 3600))} h ${String(Math.floor((s % 3600) / 60))} m`;
}

function ago(time) {
  if (!Number.isFinite(time)) return '–';
  const min = Math.round((Date.now() - time) / 60000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${String(min)} min ago`;
  return min < 1440
    ? `${String(Math.round(min / 60))} h ago`
    : `${String(Math.round(min / 1440))} d ago`;
}

function median(list) {
  if (list.length === 0) return NaN;
  const s = [...list].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

async function load() {
  repo = String(dash.props.repo ?? '').trim();
  const workflow = String(dash.props.workflow ?? '').trim();
  document.getElementById('where').textContent = workflow ? `${repo} · ${workflow}` : repo;
  if (!REPO.test(repo)) {
    note.textContent = 'Set the repository as owner/repo.';
    return;
  }
  const path = workflow ? `actions/workflows/${encodeURIComponent(workflow)}/runs` : 'actions/runs';
  try {
    const res = await dash.fetch(`https://api.github.com/repos/${repo}/${path}?per_page=50`, {
      headers: HEADERS,
    });
    if (!res.ok) {
      note.textContent = `GitHub answered ${String(res.status)}${res.status === 401 ? ' — check the token' : res.status === 404 ? ' — check the repository and workflow' : ''}.`;
      return;
    }
    /** @type {any} */
    const body = await res.json();
    const list = Array.isArray(body.workflow_runs) ? body.workflow_runs : [];
    runs = list
      .filter((r) => r && Number.isInteger(r.id))
      .map((r) => {
        const done = r.status === 'completed';
        const started = Date.parse(r.run_started_at ?? r.created_at);
        const end = done ? Date.parse(r.updated_at) : Date.now();
        return {
          id: r.id,
          number: Number(r.run_number) || 0,
          title: String(r.display_title ?? r.name ?? ''),
          url:
            typeof r.html_url === 'string' && r.html_url.startsWith('https://github.com/')
              ? r.html_url
              : '',
          branch: String(r.head_branch ?? '–'),
          status: done ? String(r.conclusion ?? 'unknown') : 'running',
          queued: !done && r.status !== 'in_progress',
          done,
          took: (end - started) / 1000,
          started,
        };
      });
    note.textContent = `Updated ${new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(Date.now())}`;
    fillBranches();
    render();
  } catch (err) {
    note.textContent = `Couldn't reach GitHub (${String(err?.code ?? 'error')}).`;
  }
}

function fillBranches() {
  const keep = branchSel.value;
  const names = [...new Set(runs.map((r) => r.branch))].sort();
  const option = (text, value) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = text;
    return o;
  };
  branchSel.replaceChildren(option('All branches', ''), ...names.map((n) => option(n, n)));
  branchSel.value = names.includes(keep) ? keep : '';
}

function filtered() {
  const b = branchSel.value;
  const s = statusSel.value;
  return runs.filter((r) => {
    if (b && r.branch !== b) return false;
    if (s === 'running') return !r.done;
    if (s === 'failure') return FAILED.includes(r.status);
    return !s || r.status === s;
  });
}

function render() {
  const shown = filtered();
  const decided = shown.filter((r) => r.status === 'success' || FAILED.includes(r.status));
  const ok = decided.filter((r) => r.status === 'success').length;
  const times = shown.filter((r) => r.done && r.status !== 'skipped').map((r) => r.took);
  const med = median(times.filter(Number.isFinite));
  document.getElementById('rate').textContent = decided.length
    ? `${String(Math.round((ok / decided.length) * 100))}%`
    : '–';
  document.getElementById('median').textContent = duration(med);
  document.getElementById('failed').textContent = String(
    shown.filter((r) => FAILED.includes(r.status)).length,
  );
  drawBars(shown, med);

  const sorted = [...shown].sort((a, b) => {
    const x = sortKey === 'took' && !a.done ? Infinity : a[sortKey];
    const y = sortKey === 'took' && !b.done ? Infinity : b[sortKey];
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
  rows.replaceChildren(...sorted.map(row));
  if (sorted.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'empty';
    td.textContent = runs.length ? 'No run matches the filters.' : 'No runs yet.';
    tr.append(td);
    rows.append(tr);
  }
  for (const th of heads) {
    const on = th.dataset.key === sortKey;
    th.setAttribute('aria-sort', on ? (dir === 1 ? 'ascending' : 'descending') : 'none');
  }
}

function row(r) {
  const tr = document.createElement('tr');
  const run = document.createElement('td');
  run.className = 'run';
  const num = document.createElement('b');
  num.textContent = `#${String(r.number)}`;
  const title = document.createElement(r.url ? 'a' : 'span');
  title.textContent = r.title;
  title.title = r.title;
  if (title instanceof HTMLAnchorElement) {
    title.href = r.url;
    title.target = '_blank';
    title.rel = 'noopener noreferrer';
  }
  run.append(num, ' ', title);
  const branch = document.createElement('td');
  branch.className = 'branch';
  branch.textContent = r.branch;
  const status = document.createElement('td');
  const pill = document.createElement('span');
  pill.className = 'pill';
  pill.dataset.status = r.status;
  pill.textContent = r.queued ? 'queued' : r.status.replaceAll('_', ' ');
  status.append(pill);
  const took = document.createElement('td');
  took.textContent = r.done ? duration(r.took) : `${duration(r.took)} so far`;
  const started = document.createElement('td');
  started.textContent = ago(r.started);
  const act = document.createElement('td');
  act.className = 'act';
  if (FAILED.includes(r.status)) act.append(...actions(r));
  tr.append(run, branch, status, took, started, act);
  return tr;
}

function button(text, cls, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.addEventListener('click', fn);
  return b;
}

function actions(r) {
  if (busy === r.id) return [document.createTextNode('Asking GitHub…')];
  if (confirming === r.id)
    return [
      button('Re-run', 'go', () => void rerun(r)),
      button('Keep', 'ghost', () => {
        confirming = 0;
        render();
      }),
    ];
  const b = button('Re-run failed', 'ghost', () => {
    confirming = r.id;
    render();
  });
  b.setAttribute('aria-label', `Re-run the failed jobs of run ${String(r.number)}`);
  return [b];
}

function say(text, bad) {
  msg.hidden = false;
  msg.dataset.bad = String(bad);
  msg.textContent = text;
}

async function rerun(r) {
  confirming = 0;
  busy = r.id;
  render();
  try {
    const res = await dash.fetch(
      `https://api.github.com/repos/${repo}/actions/runs/${String(r.id)}/rerun-failed-jobs`,
      { method: 'POST', headers: HEADERS },
    );
    if (res.status === 201) {
      say(`Re-running the failed jobs of #${String(r.number)}.`, false);
      setTimeout(() => void load(), 5000);
    } else {
      /** @type {any} */
      const body = await res.json().catch(() => ({}));
      const why = typeof body?.message === 'string' ? `: ${body.message.slice(0, 120)}` : '';
      say(
        res.status === 403
          ? 'GitHub answered 403 — the token needs Actions write access.'
          : `GitHub answered ${String(res.status)}${why}.`,
        true,
      );
    }
  } catch (err) {
    say(`Couldn't reach GitHub (${String(err?.code ?? 'error')}).`, true);
  } finally {
    busy = 0;
    render();
  }
}

function drawBars(shown, med) {
  const list = [...shown].sort((a, b) => a.started - b.started).filter((r) => r.took >= 0);
  const top = Math.max(...list.map((r) => (Number.isFinite(r.took) ? r.took : 0)), 1);
  const w = 500 / Math.max(list.length, 10);
  barG.replaceChildren(
    ...list.map((r, i) => {
      const h = Math.max((r.took / top) * 56, 1.5);
      const rect = /** @type {SVGRectElement} */ (document.createElementNS(SVG, 'rect'));
      rect.setAttribute('x', (i * w + w * 0.15).toFixed(1));
      rect.setAttribute('width', (w * 0.7).toFixed(1));
      rect.setAttribute('y', (60 - h).toFixed(1));
      rect.setAttribute('height', h.toFixed(1));
      rect.dataset.status = FAILED.includes(r.status) ? 'failure' : r.status;
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = `#${String(r.number)} · ${r.branch} · ${r.status} · ${duration(r.took)}`;
      rect.append(tip);
      return rect;
    }),
  );
  const y = Number.isFinite(med) ? 60 - (med / top) * 56 : 0;
  medianLine.setAttribute('visibility', Number.isFinite(med) ? 'visible' : 'hidden');
  medianLine.setAttribute('y1', y.toFixed(1));
  medianLine.setAttribute('y2', y.toFixed(1));
  bars.setAttribute(
    'aria-label',
    list.length
      ? `Run times of ${String(list.length)} runs, oldest first; longest ${duration(top)}, median ${duration(med)}`
      : 'No runs to chart',
  );
}

for (const th of heads) {
  th.querySelector('button').addEventListener('click', () => {
    dir = th.dataset.key === sortKey ? -dir : 1;
    sortKey = th.dataset.key ?? 'started';
    render();
  });
}
branchSel.addEventListener('change', render);
statusSel.addEventListener('change', render);

dash.refresh(300, load);
dash.onProps(load);
