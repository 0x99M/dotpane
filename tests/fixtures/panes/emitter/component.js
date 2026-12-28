// Emitter (TEST-PLAN §6.2, TC-E2E-027): every click emits `tick` with an increasing number.
let n = 0;
document.getElementById('emit').addEventListener('click', () => {
  n += 1;
  dash.emit('tick', n);
  document.getElementById('out').textContent = String(n);
});
