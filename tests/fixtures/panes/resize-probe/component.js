// Resize probe (TEST-PLAN §6.2, TC-E2E-014): renders the size it was last given.
const out = document.getElementById('out');
const show = (s) => {
  const text = `${s.cols}x${s.rows} ${s.width}x${s.height}`;
  out.dataset.size = text;
  out.textContent = text;
};
dash.onResize(show);
