// Seed content for new panes (FR-04.1, UI-BASIC §4). The manifest is editor text (OQ-26), so it
// is pretty-printed JSON the user edits directly.
import { CHART_JS_PATH, type PANE_TEMPLATES } from '@dotpane/shared';

export type PaneTemplate = (typeof PANE_TEMPLATES)[number];

export interface TemplateFiles {
  html: string;
  css: string;
  js: string;
  manifest: string;
}

/**
 * Pinned so a template never changes under a saved pane. Served by usercontent, the frame's own
 * origin, since a frame for a pane someone else wrote can't load scripts from the CDN (LR-13);
 * a path, so it resolves against whichever usercontent the frame came from.
 */
export { CHART_JS_PATH };

const PANE_CSS = `.pane {
  box-sizing: border-box;
  height: 100%;
  padding: 12px;
  background: var(--dash-surface);
  color: var(--dash-text);
  font-family: var(--dash-font);
  border: 1px solid var(--dash-border);
  border-radius: var(--dash-radius);
}
`;

const manifest = (value: object) => `${JSON.stringify(value, null, 2)}\n`;

export function templateFiles(template: PaneTemplate, name: string): TemplateFiles {
  switch (template) {
    case 'blank':
      return {
        html: '<div class="pane">\n  <p>New pane</p>\n</div>\n',
        css: PANE_CSS,
        js: "dash.log('ready');\n",
        manifest: manifest({ name, size: { default: [4, 4] } }),
      };
    case 'fetch-json':
      return {
        html: '<div class="pane">\n  <p id="zen">Loading…</p>\n</div>\n',
        css: `${PANE_CSS}
#zen {
  margin: 0;
  color: var(--dash-muted);
}
`,
        js: `// dash.fetch reaches only the hosts in manifest.json "network": through the Dotpane proxy, or
// straight from the browser for a call without a secret when the API allows it.
const out = document.getElementById('zen');

dash.refresh(60, async () => {
  const res = await dash.fetch('https://api.github.com/zen');
  out.textContent = res.ok ? await res.text() : \`Request failed: \${res.status}\`;
});
`,
        manifest: manifest({
          name,
          description: 'A line from https://api.github.com/zen, refreshed every minute.',
          size: { default: [4, 2], min: [2, 2] },
          network: ['api.github.com'],
        }),
      };
    case 'chart':
      return {
        html: '<div class="pane">\n  <canvas id="chart"></canvas>\n</div>\n',
        css: `${PANE_CSS}
#chart {
  display: block;
  width: 100%;
  height: 100%;
}
`,
        js: `// Draws sample data kept in dash.storage with Chart.js (served by Dotpane with the pane).
const CHART_JS = new URL('${CHART_JS_PATH}', location.href).href;
const SAMPLE = [
  { label: 'Mon', value: 3 },
  { label: 'Tue', value: 5 },
  { label: 'Wed', value: 4 },
  { label: 'Thu', value: 7 },
  { label: 'Fri', value: 6 },
];

function loadChartJs() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = CHART_JS;
    script.onload = resolve;
    script.onerror = () => reject(new Error('Chart.js did not load'));
    document.head.appendChild(script);
  });
}

async function main() {
  const stored = await dash.storage.get('points');
  const points = Array.isArray(stored) ? stored : SAMPLE;
  if (points === SAMPLE) await dash.storage.set('points', points);
  await loadChartJs();
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--dash-accent').trim();
  const chart = new Chart(document.getElementById('chart'), {
    type: 'line',
    data: {
      labels: points.map((p) => p.label),
      datasets: [{ data: points.map((p) => p.value), borderColor: accent || undefined, tension: 0.3 }],
    },
    options: { responsive: false, animation: false, plugins: { legend: { display: false } } },
  });
  dash.onResize(({ width, height }) => chart.resize(width - 24, height - 24));
}

main().catch((err) => dash.log('chart failed:', String(err)));
`,
        manifest: manifest({ name, size: { default: [6, 4], min: [3, 3] } }),
      };
  }
}
