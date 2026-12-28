// Fonts are bundled and served from the app's own origin: the CSP allows font-src 'self' only.
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '../styles/globals.css';

import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import { connection } from 'next/server';
import type { ReactNode } from 'react';

import { Providers } from '../components/Providers.tsx';
import { THEME_SCRIPT } from '../lib/theme-script.ts';

export const metadata: Metadata = {
  title: { default: 'Dotpane', template: '%s · Dotpane' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page renders per request: the CSP nonce is new each time (SEC-17), and Next.js can
  // only put it on scripts it renders after the request arrives.
  await connection();
  // OQ-152: the theme is set before the first paint, by a few lines in the <head> that carry
  // this request's nonce like every script of the page (SEC-17). The attribute it sets on
  // <html> is not in the server's HTML, which React is told to expect.
  const nonce = /'nonce-([^']+)'/.exec((await headers()).get('content-security-policy') ?? '')?.[1];
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
