// Smoke zen pane (TEST-PLAN §3.22, §6.3; TC-SMK-003): fetches https://api.github.com/zen through
// the proxy. The harmless x-dp-smoke header carries SMOKE_TOKEN, so every smoke run (and the
// restore drill) also decrypts a secret. A failure shows its status or error code, for the logs.
const out = document.getElementById('zen');
try {
  const res = await dash.fetch('https://api.github.com/zen', {
    headers: { 'x-dp-smoke': '{{secrets.SMOKE_TOKEN}}' },
  });
  out.dataset.status = String(res.status);
  out.textContent = res.ok ? await res.text() : `error ${res.status}`;
} catch (e) {
  out.dataset.status = (e && e.code) || 'error';
  out.textContent = `error ${out.dataset.status}`;
}
