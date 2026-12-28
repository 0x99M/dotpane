// /runtime/v1/{buildId}/frame.html (TDD §6.3). sdk.js is loaded synchronously from the same
// versioned directory, so its `message` listener exists before the host's `load` handler posts
// `dp:init`. Everything else arrives in `boot`.
export const FRAME_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pane</title>
<style>
html, body { margin: 0; padding: 0; height: 100%; }
body {
  background: var(--dash-bg, transparent);
  color: var(--dash-text, inherit);
  font-family: var(--dash-font, system-ui, sans-serif);
}
#pane-root { height: 100%; }
</style>
<script src="sdk.js"></script>
</head>
<body><div id="pane-root"></div></body>
</html>
`;
