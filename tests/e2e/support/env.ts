// Where the compose e2e stack listens (TEST-PLAN §6.1, OQ-51): browsers go through the `tls`
// proxy (OQ-16, OQ-74).
export const APP_URL = process.env['E2E_APP_URL'] ?? 'https://localhost:3443';
export const USERCONTENT_ORIGIN = process.env['E2E_USERCONTENT_ORIGIN'] ?? 'https://127.0.0.1:4443';
export const MAILPIT_URL = process.env['E2E_MAILPIT_URL'] ?? 'http://127.0.0.1:8025';
/** The mock upstream as panes reach it (through egress only). */
export const MU = 'upstream.mock.dotpane.com';
/** TEST-PLAN §6.5. */
export const TEST_SECRET = 'dp_test_secret_value_7f3a9c2e';
