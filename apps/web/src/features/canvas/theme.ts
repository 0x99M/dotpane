// The app's tokens, passed to panes as `--dash-*` variables (TDD §6.5, UI-BASIC §1).
import type { Theme } from '@dotpane/shared';

/** `--dash-*` name → the app token it mirrors. */
export const DASH_TOKENS: Readonly<Record<string, string>> = {
  '--dash-bg': '--color-bg',
  '--dash-surface': '--color-surface',
  '--dash-text': '--color-text',
  '--dash-muted': '--color-muted',
  '--dash-border': '--color-border',
  '--dash-accent': '--color-accent',
  '--dash-radius': '--radius-card',
  '--dash-font': '--font-sans',
};

/** Reads the tokens from computed style (`getComputedStyle(document.documentElement)`). */
export function dashTheme(style: Pick<CSSStyleDeclaration, 'getPropertyValue'>): Theme {
  const theme: Theme = {};
  for (const [name, token] of Object.entries(DASH_TOKENS)) {
    const value = style.getPropertyValue(token).trim();
    // ThemeSchema caps values at 200 characters.
    if (value !== '') theme[name] = value.slice(0, 200);
  }
  return theme;
}
