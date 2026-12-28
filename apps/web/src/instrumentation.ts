// Runs once when the Next.js server starts. Skipped while `next build` collects pages, where the
// runtime variables may not be set: the build does not depend on them.
export async function register(): Promise<void> {
  if (process.env['NEXT_RUNTIME'] !== 'nodejs') return;
  if (process.env['NEXT_PHASE'] === 'phase-production-build') return;
  await import('./server/boot.ts');
}
