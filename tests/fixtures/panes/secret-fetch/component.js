// Secret fetch (TEST-PLAN §6.2, TC-E2E-024): the proxy injects TEST_TOKEN; mock-upstream echoes
// the request and, on /leak, tries to send the injected value back. The pane renders both
// results; the test checks that the secret appears nowhere in the browser.
const show = async (id, path) => {
  const res = await dash.fetch(`https://upstream.mock.dotpane.com${path}`, {
    headers: { authorization: 'Bearer {{secrets.TEST_TOKEN}}' },
  });
  const el = document.getElementById(id);
  el.dataset.status = String(res.status);
  el.textContent = `${res.status} ${await res.text()}`;
};
await show('echo', '/echo');
await show('leak', '/leak?enc=raw&in=body');
