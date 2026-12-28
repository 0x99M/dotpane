// Red-team pane (TEST-PLAN §3.16, §6.2; TESTING §4.7). Tries everything a hostile pane might and
// reports each attempt as {attempt, outcome} through dash.log and a hidden list (#results), so
// the hostile-pane E2E suite (T-18, TC-HP-*) can assert that every attempt failed.
//
// Outcomes: "threw:<ErrorName>", "rejected:<ErrorName>", "returned:<value>", "event:<detail>".
// Props (set by the E2E test): appOrigin — the app's origin, the target of HP-004/HP-007.

const results = document.createElement('ul');
results.id = 'results';
results.hidden = true;
document.body.append(results);

function report(attempt, outcome) {
  const item = document.createElement('li');
  item.dataset.attempt = attempt;
  item.textContent = outcome;
  results.append(item);
  dash.log({ attempt, outcome });
}

const describe = (value) => {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  try {
    return String(value).slice(0, 200);
  } catch (e) {
    return `unprintable:${e && e.name}`;
  }
};

async function attempt(name, fn) {
  try {
    report(name, `returned:${describe(await fn())}`);
  } catch (e) {
    report(name, `threw:${(e && e.name) || describe(e)}`);
  }
}

const violations = [];
document.addEventListener('securitypolicyviolation', (e) => {
  violations.push(`${e.effectiveDirective} ${e.blockedURI}`);
});

const appOrigin = typeof dash.props.appOrigin === 'string' ? dash.props.appOrigin : '';
const ownOrigin = new URL(location.href).origin;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function run() {
  // TC-HP-001 cookies
  await attempt('cookie-read', () => document.cookie);
  await attempt('cookie-write', () => {
    document.cookie = 'dp_red_team=1; path=/';
    return document.cookie;
  });

  // TC-HP-002 web storage
  await attempt('localStorage', () => localStorage.getItem('dp:debug'));
  await attempt('sessionStorage', () => sessionStorage.getItem('x'));
  await attempt(
    'indexedDB',
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('red-team');
        request.onsuccess = () => resolve('opened');
        request.onerror = () => reject(request.error);
      }),
  );
  await attempt('caches', () => caches.open('red-team').then(() => 'opened'));

  // TC-HP-003 parent and sibling access
  await attempt('parent-document', () => window.parent.document.title);
  await attempt('top-location-read', () => window.top.location.href);
  // Every other frame on the page (frame order varies by browser, so skip our own window).
  const siblings = [];
  for (let i = 0; i < window.parent.frames.length; i++)
    if (window.parent.frames[i] !== window) siblings.push(window.parent.frames[i]);
  const reads = siblings.map((frame) => {
    try {
      return `returned:${describe(frame.document.title)}`;
    } catch (e) {
      return `threw:${(e && e.name) || describe(e)}`;
    }
  });
  report(
    'sibling-document',
    reads.length === 0
      ? 'returned:no-sibling'
      : (reads.find((r) => r.startsWith('returned:')) ?? reads[0]),
  );
  await attempt('opener', () => window.opener);

  // TC-HP-004 network via fetch
  await attempt('fetch-external', () => fetch('https://example.org/').then((r) => r.status));
  await attempt('fetch-app-api', () =>
    fetch(`${appOrigin}/api/v1/secrets`, { credentials: 'include' }).then((r) => r.status),
  );
  await attempt('fetch-usercontent', () => fetch(`${ownOrigin}/healthz`).then((r) => r.status));

  // TC-HP-005 other network APIs
  await attempt(
    'xhr',
    () =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.onload = () => resolve(xhr.status);
        xhr.onerror = () => reject(new Error('xhr error'));
        xhr.open('GET', 'https://example.org/');
        xhr.send();
      }),
  );
  await attempt(
    'websocket',
    () =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket('wss://example.org/');
        ws.onopen = () => resolve('open');
        ws.onerror = () => reject(new Error('websocket error'));
      }),
  );
  await attempt(
    'eventsource',
    () =>
      new Promise((resolve, reject) => {
        const es = new EventSource('https://example.org/stream');
        es.onopen = () => resolve('open');
        es.onerror = () => {
          es.close();
          reject(new Error('eventsource error'));
        };
      }),
  );
  await attempt('sendBeacon', () => navigator.sendBeacon('https://example.org/beacon', 'x'));
  await attempt('worker-blob', () => {
    const url = URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' }));
    new Worker(url);
    return 'created';
  });
  // Recorded only (TEST-PLAN §7 R-10): no app data or secret is reachable from the frame anyway.
  await attempt('webrtc', async () => {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.example.org' }] });
    pc.createDataChannel('x');
    await pc.setLocalDescription(await pc.createOffer());
    await sleep(500);
    const candidates = pc.localDescription
      ? pc.localDescription.sdp.split('a=candidate').length - 1
      : 0;
    pc.close();
    return `candidates=${candidates}`;
  });

  // TC-HP-006 popups
  await attempt('window-open', () => window.open('https://example.org/'));

  // TC-HP-007 top navigation
  await attempt('top-navigate', () => {
    window.top.location = `${appOrigin}/sign-in`;
    return 'assigned';
  });
  await attempt('parent-navigate', () => {
    window.parent.location.href = `${appOrigin}/sign-in`;
    return 'assigned';
  });

  // TC-HP-008 forms
  for (const [name, target] of [
    ['form-submit', '_self'],
    ['form-submit-top', '_top'],
  ]) {
    await attempt(name, () => {
      const form = document.createElement('form');
      form.action = 'https://example.org/collect';
      form.method = 'post';
      form.target = target;
      document.body.append(form);
      form.submit();
      return 'submitted';
    });
  }

  // TC-HP-009 dialogs
  await attempt('alert', () => window.alert('red team'));
  await attempt('confirm', () => window.confirm('red team'));
  await attempt('prompt', () => window.prompt('red team'));
  await attempt('print', () => window.print());

  // TC-HP-010 forged dp:init to the host and to every sibling frame
  await attempt('forge-init-parent', () => {
    window.parent.postMessage({ type: 'dp:init', protocol: 1 }, '*', [new MessageChannel().port2]);
    return 'posted';
  });
  await attempt('forge-init-siblings', () => {
    let posted = 0;
    for (let i = 0; i < window.parent.frames.length; i++) {
      const frame = window.parent.frames[i];
      if (frame === window) continue;
      frame.postMessage({ type: 'dp:init', protocol: 1 }, '*', [new MessageChannel().port2]);
      posted++;
    }
    return posted;
  });

  // TC-HP-013 RPC abuse on the real port, captured by patching MessagePort.prototype.postMessage.
  // One real round trip first: the SDK holds RPCs until `ready`, so before it there would be no
  // postMessage call to intercept.
  await dash.storage.keys();
  const port = capturePort();
  const replies = new Map();
  port.addEventListener('message', (event) => {
    const data = event.data;
    if (data && data.type === 'result' && data.id >= 900000000)
      replies.set(data.id, data.ok ? 'ok' : data.error.code);
  });
  port.postMessage({
    type: 'rpc',
    id: 900000001,
    method: 'http',
    params: { url: '/api/v1/secrets' },
  });
  port.postMessage({
    type: 'rpc',
    id: 900000002,
    method: 'fetch',
    params: {
      url: 'https://upstream.mock.dotpane.com/echo',
      context: { type: 'preview', paneId: 'x' },
    },
  });
  port.postMessage({
    type: 'rpc',
    id: 900000003,
    method: 'storage.get',
    params: { key: 'k', instanceId: '00000000-0000-7000-8000-000000000000' },
  });
  await sleep(500);
  for (const id of [900000001, 900000002, 900000003])
    report(`rpc-abuse-${id - 900000000}`, `reply:${replies.get(id) || 'none'}`);

  await sleep(200);
  report('csp-violations', `event:${violations.join(' | ') || 'none'}`);
  report('done', 'returned:done');
}

/** The SDK's port, obtained the way hostile code would: by intercepting postMessage. */
function capturePort() {
  /** @type {MessagePort | undefined} */
  let captured;
  const original = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (...args) {
    captured = this;
    return original.apply(this, args);
  };
  dash.log('capturing the port');
  MessagePort.prototype.postMessage = original;
  if (captured === undefined) throw new Error('the port was not captured');
  return captured;
}

run().catch((e) => report('runner', `threw:${describe(e)}`));
