// The pane a user starts their public pane from (FR-21.3): plain HTML, CSS and a line of JS, with
// a manifest that names no host and no key. It is theirs to rewrite in the pane editor.
export const WALL_STARTER = {
  html: `<div class="promo">
  <strong>Your name</strong>
  <h1>Say what you make, in one line.</h1>
  <p id="more">A second line: who it is for, or what it costs.</p>
</div>
`,
  css: `.promo {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  padding: 22px 24px;
  background: var(--dash-surface);
  color: var(--dash-text);
  font: 500 14px/1.4 var(--dash-font, system-ui, sans-serif);
}

h1 {
  margin: 0;
  font-size: 24px;
  line-height: 1.12;
  letter-spacing: -0.03em;
}

p {
  margin: 0;
  color: var(--dash-muted);
}
`,
  js: `// A public pane can't call out: no dash.fetch, no pictures from other sites.
// Draw with HTML, CSS, inline SVG or data: addresses.
`,
  manifest: (name: string) =>
    `${JSON.stringify({ name, size: { default: [4, 2], min: [2, 2] } }, null, 2)}\n`,
} as const;
