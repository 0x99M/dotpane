// Values next.config.ts inlines at build time (`env`). Declared so `process.env.NAME` (the form
// Next.js replaces) type-checks.
declare namespace NodeJS {
  interface ProcessEnv {
    readonly DOTPANE_RUNTIME_BUILD_ID?: string;
    readonly DOTPANE_DASH_DTS?: string;
    readonly NEXT_PUBLIC_DP_TEST?: string;
  }
}
