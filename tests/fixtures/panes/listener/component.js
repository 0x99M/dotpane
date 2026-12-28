// Listener (TEST-PLAN §6.2, TC-E2E-027): renders every `tick` payload it receives.
const out = document.getElementById('out');
const seen = [];
dash.on('tick', (payload) => {
  seen.push(payload);
  out.dataset.ticks = seen.join(',');
  out.textContent = `ticks: ${seen.join(', ')}`;
});
