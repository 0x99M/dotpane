// Storage counter (TEST-PLAN §6.2, TC-E2E-026): the count survives a reload via dash.storage.
const out = document.getElementById('out');
const stored = await dash.storage.get('count');
let count = typeof stored === 'number' ? stored : 0;
out.textContent = String(count);
document.getElementById('inc').addEventListener('click', async () => {
  count += 1;
  await dash.storage.set('count', count);
  out.textContent = String(count);
});
