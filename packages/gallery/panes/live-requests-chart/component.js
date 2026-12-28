// Asks a metrics API for the current requests per second every 15 seconds and draws the
// last 40 answers (ten minutes) as a line.
const now = document.getElementById('now');
const line = document.getElementById('line');
const points = [];
let service = String(dash.props.service ?? 'api');

async function load() {
  try {
    const res = await dash.fetch(
      'https://api.example.com/metrics/rps?service=' + encodeURIComponent(service),
      { headers: { authorization: 'Bearer {{secrets.METRICS_TOKEN}}' } },
    );
    if (!res.ok) return dash.log('metrics answered', res.status);

    /** @type {{ value: number }} */
    const { value } = await res.json();
    points.push(value);
    if (points.length > 40) points.shift();
    draw();
  } catch (err) {
    // A DashError, such as PROXY_TIMEOUT: keep the line we have and try again next time.
    dash.log('metrics call failed:', err.code ?? err);
  }
}

function draw() {
  if (points.length === 0) return;
  const max = Math.max(...points, 1);
  now.textContent = String(Math.round(points[points.length - 1]));
  line.setAttribute(
    'd',
    'M' + points.map((v, i) => (i * 400) / 39 + ' ' + (110 - (v / max) * 100)).join(' L'),
  );
}

dash.refresh(15, load);

dash.onProps((props) => {
  service = String(props.service ?? 'api');
  points.length = 0;
  load();
});
