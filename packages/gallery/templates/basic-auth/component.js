// Template: HTTP Basic sign-in. The user stores two secrets (here an email and an API token) and
// binds them to the two slots; "Basic {{basic:JIRA_EMAIL:JIRA_TOKEN}}" becomes the base64 of
// "email:token" on the server. It works only in a header value, and both secrets must allow the
// host. The site is a setting, so the network entry is a one-label wildcard.
const msg = document.getElementById('msg');

function show(text) {
  msg.textContent = text;
  msg.hidden = false;
}

async function load() {
  msg.hidden = true;
  const site = String(dash.props.site ?? '')
    .trim()
    .toLowerCase()
    .replace(/\.atlassian\.net.*$/u, '');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/u.test(site))
    return show('Set your Jira site (your-team.atlassian.net) in settings.');
  document.getElementById('site').textContent = `${site}.atlassian.net`;
  try {
    const res = await dash.fetch(`https://${site}.atlassian.net/rest/api/3/myself`, {
      headers: {
        authorization: 'Basic {{basic:JIRA_EMAIL:JIRA_TOKEN}}',
        accept: 'application/json',
      },
    });
    if (res.status === 401) return show('Jira did not accept the email and token.');
    if (!res.ok) return show(`Jira answered ${String(res.status)}.`);
    const me = /** @type {any} */ (await res.json());
    const name = document.getElementById('name');
    name.textContent = String(me?.displayName ?? 'Signed in');
    name.dataset.dashPrivate = '';
  } catch (err) {
    if (err.code === 'PROXY_SECRET_NOT_BOUND')
      return show('Add your email and API token in settings.');
    show(`Could not reach Jira (${String(err.code ?? 'bad answer')}).`);
  }
}

dash.refresh(3600, load);
dash.onProps(load);
