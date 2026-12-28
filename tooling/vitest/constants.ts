// TEST-PLAN §6.5. Every value derived from TEST_SECRET contains it, so the SEC-03 sweep finds it.
export const TEST_SECRET = 'dp_test_secret_value_7f3a9c2e';
export const OTHER_SECRET = 'dp_test_other_value_4b1d8e60';
export const SHORT_SECRET = 'abc1234';
export const SPECIAL_SECRET = `${TEST_SECRET}/?#% x`;

/** Redis for integration tests (api, jobs): pinned by digest like every test image. */
export const REDIS_TEST_IMAGE =
  'redis:8.8.4-alpine@sha256:c027ae0f677dcf73d74038256f5b88c9ba7b11ccbfae97e96a9f091208d36125';
