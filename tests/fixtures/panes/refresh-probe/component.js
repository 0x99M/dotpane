// Refresh probe (TEST-PLAN §6.2, TC-E2E-028): records every refresh run. With
// MIN_REFRESH_SECONDS=1 (E2E stack) it runs every second while visible. Canvas frames drop
// dash.log, so the run times are also kept in #out's data-times (the last 200) for the test.
const out = document.getElementById('out');
let runs = 0;
const times = [];
dash.refresh(1, () => {
  runs += 1;
  times.push(Date.now());
  if (times.length > 200) times.shift();
  out.dataset.runs = String(runs);
  out.dataset.times = times.join(',');
  out.textContent = String(runs);
  dash.log('refresh', runs, times[times.length - 1]);
});
