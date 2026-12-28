// Nest injection tokens. Every dependency is injected explicitly with @Inject(TOKEN), so nothing
// relies on emitDecoratorMetadata (which the Vitest transform and erasable TS don't provide).
export const CONFIG = Symbol('CONFIG');
export const CLOCK = Symbol('CLOCK');
export const DB = Symbol('DB');
export const REDIS = Symbol('REDIS');
export const MAILER = Symbol('MAILER');
export const LOGGER = Symbol('LOGGER');
export const KEY_PROVIDER = Symbol('KEY_PROVIDER');
export const DEK_CACHE = Symbol('DEK_CACHE');
export const READINESS = Symbol('READINESS');
export const RATE_LIMITER = Symbol('RATE_LIMITER');
export const REPOS = Symbol('REPOS');
export const EGRESS_CLIENT = Symbol('EGRESS_CLIENT');
export const PADDLE = Symbol('PADDLE');
/** The stores' license checks (FR-15.6). */
export const STORES = Symbol('STORES');
