// Shows the time every second with a local timer. It needs no network, and dash.refresh
// would be too slow: its shortest interval is 15 seconds.
const face = document.getElementById('face');
const time = document.getElementById('time');
const hourHand = document.getElementById('h');
const minuteHand = document.getElementById('m');
const secondHand = document.getElementById('s');
let format;

function formatter(timeZone) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

// An empty time zone means the viewer's own; a name it does not know falls back to it.
function setZone(props) {
  const zone = String(props.timeZone ?? '').trim();
  try {
    format = formatter(zone || undefined);
  } catch {
    dash.log('unknown time zone:', zone);
    format = formatter(undefined);
  }
  document.getElementById('zone').textContent = zone || 'Local time';
}

function tick() {
  const text = format.format(new Date());
  const [h, m, s] = text.split(':').map(Number);
  time.textContent = text;
  face.setAttribute('aria-label', `Analogue clock showing ${text.slice(0, 5)}`);
  hourHand.style.transform = `rotate(${(h % 12) * 30 + m * 0.5}deg)`;
  minuteHand.style.transform = `rotate(${m * 6 + s * 0.1}deg)`;
  secondHand.style.transform = `rotate(${s * 6}deg)`;
  // Wait for the start of the next second, so the clock does not drift.
  setTimeout(tick, 1000 - (Date.now() % 1000));
}

setZone(dash.props);
dash.onProps(setZone);
tick();
