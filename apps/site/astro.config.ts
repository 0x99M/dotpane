// Static build of dotpane.com (docs/SITE.md §5). Every page is prerendered HTML (SITE-01);
// addresses have no trailing slash and no .html (`/pricing` is `dist/pricing.html`).
import { defineConfig } from 'astro/config';

import { SITE_URL } from './src/lib/site.ts';

export default defineConfig({
  site: SITE_URL,
  output: 'static',
  trailingSlash: 'never',
  build: { format: 'file', assets: '_assets' },
  devToolbar: { enabled: false },
  // Code blocks are styled by the site's own CSS (docs/design/site tokens), not a theme.
  markdown: { syntaxHighlight: false },
  // Scripts and styles are files, never inlined, so the CSP can say `script-src 'self'`
  // (src/server/static.ts).
  vite: { build: { assetsInlineLimit: 0 } },
});
