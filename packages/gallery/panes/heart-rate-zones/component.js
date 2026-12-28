// Five heart rate zones in bpm, 50–100% of the maximum heart rate. The maximum comes from the
// settings, or from the rough 220 − age estimate when none is set. No network, no storage.
/** @type {[string, number, number][]} */
const ZONES = [
  ['Easy', 50, 60],
  ['Steady', 60, 70],
  ['Moderate', 70, 80],
  ['Hard', 80, 90],
  ['Maximum', 90, 100],
];

function maxFrom(props) {
  const own = Number(props.maxHr);
  if (Number.isFinite(own) && own >= 100 && own <= 230) return { max: Math.round(own), own: true };
  const a = Number(props.age);
  const age = Number.isFinite(a) ? Math.min(Math.max(Math.round(a), 10), 100) : 35;
  return { max: 220 - age, own: false, age };
}

function render(props) {
  const { max, own, age } = maxFrom(props);
  document.getElementById('max').textContent = `Max ${max} bpm`;
  document.getElementById('note').textContent = own
    ? 'From the maximum heart rate in the settings.'
    : `Estimated as 220 − ${age}: a rough estimate. Set your own maximum for better zones.`;
  document.getElementById('zones').replaceChildren(
    ...ZONES.map(([name, lo, hi], i) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = `${i + 1} ${name}`;
      const pct = document.createElement('span');
      pct.className = 'pct';
      pct.textContent = `${lo}–${hi}%`;
      label.append(pct);
      const bpm = document.createElement('span');
      bpm.className = 'bpm';
      const from = Math.round((max * Number(lo)) / 100);
      const to = Math.round((max * Number(hi)) / 100);
      bpm.textContent = `${from}–${to} bpm`;
      // The track runs from 50% to 100% of the maximum.
      const track = document.createElement('span');
      track.className = 'track';
      track.setAttribute('aria-hidden', 'true');
      const fill = document.createElement('span');
      fill.className = `fill z${i + 1}`;
      fill.style.left = `${(Number(lo) - 50) * 2}%`;
      fill.style.width = `${(Number(hi) - Number(lo)) * 2}%`;
      track.append(fill);
      li.append(label, bpm, track);
      return li;
    }),
  );
}

render(dash.props);
dash.onProps(render);
