/**
 * Leaves for /sign-in with a full page load (after sign-out, account deletion or an expired
 * session), so nothing from the ended session survives in the tab: query cache, pane frames,
 * component state. A client-side navigation would keep all of that.
 */
export function leaveForSignIn(): void {
  if (window.location.pathname === '/sign-in') return;
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- the full reload is the point (see above)
  window.location.assign('/sign-in');
}

/** Leaves the app for a URL the api handed us (Paddle's checkout page or customer portal). */
export function leaveFor(url: string): void {
  window.location.assign(url);
}
