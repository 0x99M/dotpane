// Every 15 seconds, asks a build API for the lines a service's latest deploy has written since
// the last call, and adds them to the bottom of the log.
const log = document.getElementById('log');
const state = document.getElementById('state');
let build = null;
let next = 0; // the number of the first line we have not seen yet

async function load() {
  const service = String(dash.props.service);
  document.getElementById('title').textContent = `Deploy log · ${service}`;
  try {
    const res = await dash.fetch(
      `https://api.example.com/deploys/latest/log?service=${encodeURIComponent(service)}&after=${next}`,
      { headers: { authorization: 'Bearer {{secrets.BUILDS_TOKEN}}' } },
    );
    if (!res.ok) return dash.log('build API answered', res.status);

    /** @type {{ build: string, lines: string[], next: number, finished: boolean }} */
    const data = await res.json();
    if (data.build !== build) {
      // A new deploy started: clear the log and read the new one from its first line.
      const stale = next > 0;
      build = data.build;
      next = 0;
      log.replaceChildren();
      if (stale) return load();
    }
    append(data.lines);
    next = data.next;
    state.textContent = data.finished ? 'finished' : 'running';
  } catch (err) {
    dash.log('build API call failed:', err.code ?? err);
  }
}

function kind(text) {
  if (text.startsWith('$')) return 'cmd';
  if (text.startsWith('✓')) return 'ok';
  return /error|failed/i.test(text) ? 'err' : 'info';
}

function append(lines) {
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 8;
  for (const text of lines) {
    const line = document.createElement('div');
    line.className = kind(text);
    line.textContent = text;
    log.append(line);
  }
  while (log.childElementCount > 200) log.firstElementChild.remove();
  // Follow new lines, unless you have scrolled up to read something.
  if (atEnd) log.scrollTop = log.scrollHeight;
}

dash.refresh(15, load);

dash.onProps(() => {
  build = null;
  next = 0;
  log.replaceChildren();
  load();
});
