/** Errors the api's auth redirects put in `/sign-in?error=` (apps/api auth controller). */
export const SIGN_IN_ERRORS: Readonly<Record<string, string>> = {
  invite_required: 'Dotpane is invite-only right now. Ask for an invite.',
  link_invalid: 'This sign-in link has expired or was already used. Request a new one.',
  oauth_failed: "GitHub sign-in didn't finish. Try again.",
  github_email_unverified:
    "Your GitHub account's primary email isn't verified. Verify it on GitHub, or sign in with an email link.",
};

/** The message for a `?error=` value; unknown values get a generic one, absent gets none. */
export function signInErrorMessage(code: string | undefined): string | undefined {
  if (code === undefined || code === '') return undefined;
  return Object.hasOwn(SIGN_IN_ERRORS, code)
    ? SIGN_IN_ERRORS[code]
    : "Sign-in didn't work. Try again.";
}
