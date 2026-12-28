// Props probe (TEST-PLAN §6.2, TC-E2E-020/021): renders its props; props changes arrive live,
// without reloading the frame (the test counts the frame's load events).
const out = document.getElementById('out');
const show = (p) => {
  const text = JSON.stringify(p);
  out.dataset.props = text;
  out.textContent = text;
};
show(dash.props);
dash.onProps(show);
