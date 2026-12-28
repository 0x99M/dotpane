// Shows today's coding time from WakaTime every 5 minutes, with the time per language as bars.
// The status bar endpoint answers from WakaTime's own cache, so it is cheap to ask.
const total = document.getElementById('total');
const list = document.getElementById('list');
const message = document.getElementById('message');
const updated = document.getElementById('updated');

function say(text) {
  message.textContent = text;
  message.hidden = text === '';
}

function statusText(status) {
  if (status === 401 || status === 403) return `WakaTime answered ${status}; check the API key.`;
  if (status === 429) return 'WakaTime asks to slow down; trying again later.';
  return `WakaTime answered ${status}.`;
}

function problem(err) {
  const code = err?.code;
  if (code === 'PROXY_SECRET_NOT_BOUND') return 'Add your WakaTime API key in settings.';
  if (code === 'RATE_LIMITED' || code === 'QUOTA_EXCEEDED')
    return 'Too many calls; trying again soon.';
  if (code === 'PROXY_TIMEOUT') return 'WakaTime did not answer in time.';
  return typeof code === 'string'
    ? `Could not reach WakaTime (${code}).`
    : 'WakaTime sent an answer the pane could not read.';
}

function duration(seconds) {
  const min = Math.round((Number(seconds) || 0) / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

async function load() {
  try {
    const res = await dash.fetch(
      'https://wakatime.com/api/v1/users/current/status_bar/today?api_key={{secrets.WAKATIME_KEY}}',
    );
    if (!res.ok) return say(statusText(res.status));
    /** @type {any} */
    const body = await res.json();
    const data = body?.data ?? {};
    const seconds = Number(data.grand_total?.total_seconds) || 0;
    total.textContent = duration(seconds);
    const count = Math.min(15, Math.max(1, Number(dash.props.languages) || 5));
    const languages = (Array.isArray(data.languages) ? data.languages : [])
      .filter((l) => Number(l.total_seconds) > 0)
      .slice(0, count);
    const most = Math.max(1, ...languages.map((l) => Number(l.total_seconds) || 0));
    list.replaceChildren(
      ...languages.map((l) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = l.name ?? 'Other';
        const time = document.createElement('span');
        time.className = 'time';
        time.textContent = `${duration(l.total_seconds)} · ${Math.round(Number(l.percent) || 0)}%`;
        const bar = document.createElement('span');
        bar.className = 'bar';
        const fill = document.createElement('span');
        fill.style.width = `${((Number(l.total_seconds) || 0) / most) * 100}%`;
        bar.append(fill);
        li.append(name, time, bar);
        return li;
      }),
    );
    say(seconds === 0 ? 'No coding yet today.' : '');
    const cached = Date.parse(body?.cached_at ?? '');
    updated.textContent = Number.isNaN(cached)
      ? ''
      : `Updated ${new Date(cached).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  } catch (err) {
    dash.log('WakaTime call failed:', err?.code ?? err);
    say(problem(err));
  }
}

dash.refresh(300, load);
dash.onProps(load);
