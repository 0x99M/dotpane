/* global __ENV, open */
// k6 script for TESTING §4.9 / TEST-PLAN §3.19, driven by apps/api/src/bin/load-test.ts.
// SCENARIO=baseline  TC-LD-001 baseline: 50 req/s straight to mock-upstream /slow?ms=100.
// SCENARIO=proxy     TC-LD-001: 50 req/s through POST /v1/proxy, spread over the seeded users.
// SCENARIO=limits    TC-LD-002: one user, 200 VUs bursting; only 200 or 429 RATE_LIMITED.
import { check, sleep } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';

const fixture = JSON.parse(open(__ENV.FIXTURE));
const scenario = __ENV.SCENARIO;
const rate = Number(__ENV.RATE || 50);
const duration = __ENV.DURATION || '5m';
const target = `https://${fixture.muHost}/slow?ms=100`;

const arrival = {
  executor: 'constant-arrival-rate',
  rate,
  timeUnit: '1s',
  duration,
  preAllocatedVUs: 50,
  maxVUs: 200,
};

export const options = {
  scenarios: {
    main: scenario === 'limits' ? { executor: 'constant-vus', vus: 200, duration } : arrival,
  },
  hosts: { [fixture.muHostname]: '127.0.0.1' },
  // k6 can't load the throwaway test CA; egress verifies TLS on the proxied path.
  insecureSkipTLSVerify: true,
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

function proxy(user, loadUser) {
  const headers = [['authorization', 'Bearer {{secrets.TEST_TOKEN}}']];
  if (loadUser !== undefined) headers.push(['x-load-user', loadUser]);
  return http.post(
    `${fixture.apiUrl}/v1/proxy`,
    JSON.stringify({
      context: { type: 'instance', instanceId: user.instanceId },
      request: {
        method: 'GET',
        url: `https://${fixture.muHostname}/slow?ms=100`,
        headers,
        body: null,
      },
    }),
    {
      headers: {
        cookie: user.cookie,
        'content-type': 'application/json',
        'x-dotpane-client': 'web',
        origin: fixture.appOrigin,
      },
      tags: { name: 'proxy' },
    },
  );
}

export default function () {
  if (scenario === 'baseline') {
    const res = http.get(target, { tags: { name: 'baseline' } });
    check(res, { 'baseline 200': (r) => r.status === 200 });
    return;
  }
  if (scenario === 'proxy') {
    // Round-robin over the users: at 50 req/s and 60 users each stays at 50/min (< 60).
    const user = fixture.users[exec.scenario.iterationInTest % fixture.users.length];
    const res = proxy(user);
    check(res, {
      'proxy 200 with upstream 200': (r) => r.status === 200 && r.json('status') === 200,
    });
    return;
  }
  // limits: everything is either served or refused with RATE_LIMITED, never anything else.
  const res = proxy(fixture.limitsUser, 'ld2');
  check(res, {
    'served or rate limited': (r) =>
      (r.status === 200 && r.json('status') === 200) ||
      (r.status === 429 && r.json('code') === 'RATE_LIMITED'),
  });
  // A short pause after a refusal keeps 200 VUs bursting without a busy loop.
  if (res.status === 429) sleep(0.05);
}

export function handleSummary(data) {
  return { [__ENV.OUT]: JSON.stringify(data) };
}
