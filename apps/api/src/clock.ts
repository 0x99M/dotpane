/** Injected time source (TEST-PLAN §1: time is injected). */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };
