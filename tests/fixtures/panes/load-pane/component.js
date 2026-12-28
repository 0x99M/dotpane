// Load pane (TEST-PLAN §6.2, TC-LD-003): a light, realistic pane for canvas timing.
const out = document.getElementById('out');
dash.refresh(15, async () => {
  const res = await dash.fetch('https://upstream.mock.dotpane.com/slow?ms=100');
  out.textContent = String(res.status);
});
