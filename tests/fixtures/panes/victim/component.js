// Victim pane (TEST-PLAN §6.2): a secret-backed fetch to mock-upstream every second (E2E runs with
// MIN_REFRESH_SECONDS=1). TC-HP-010/011 check that it keeps refreshing while the red team attacks.
const out = document.getElementById('out');
let count = 0;

dash.refresh(1, async () => {
  const res = await dash.fetch('https://upstream.mock.dotpane.com/echo', {
    headers: { authorization: 'Bearer {{secrets.TEST_TOKEN}}' },
  });
  count++;
  out.dataset.count = String(count);
  out.textContent = `${count}: ${res.status}`;
});
