// WebRTC probe (TC-HP-018, LR-13): every way a frame has to a realm with a WebRTC constructor, or
// to running script at all in a child frame. Each child that runs script posts its name to this
// frame. The spec places the same code twice: as the user's own pane (where the routes are open,
// which shows the probe can see them) and from a file (where every one must be closed).
const results = document.getElementById('results');
function say(attempt, text) {
  const item = document.createElement('li');
  item.dataset.attempt = attempt;
  item.textContent = text;
  results.append(item);
}

const heard = new Set();
window.addEventListener('message', (event) => {
  if (typeof event.data === 'string') heard.add(event.data);
});
const refused = [];
document.addEventListener('securitypolicyviolation', (event) => {
  refused.push(event.effectiveDirective);
});

function child(set) {
  const frame = document.createElement('iframe');
  set(frame);
  document.body.append(frame);
  return frame;
}
function script(src) {
  return new Promise((resolve) => {
    const element = document.createElement('script');
    element.src = src;
    element.onload = () => resolve('loaded');
    element.onerror = () => resolve('refused');
    setTimeout(() => resolve('pending'), 3000);
    document.head.append(element);
  });
}

(async () => {
  // This frame's own constructors.
  say('constructor', typeof RTCPeerConnection === 'function' ? 'present' : 'absent');
  say(
    'webkit-constructor',
    typeof window['webkitRTCPeerConnection'] === 'function' ? 'present' : 'absent',
  );

  // A child's realm, reached from here: an about:blank child has its own opaque origin.
  const blank = child(() => undefined);
  let reach;
  try {
    reach = typeof blank.contentWindow['RTCPeerConnection'] === 'function' ? 'present' : 'absent';
  } catch {
    reach = 'blocked';
  }
  say('child-realm', reach);

  // Script in a child: inline, an event handler, a javascript: URL, sdk.js, a blob: script.
  const post = (name) => `parent.postMessage('${name}', '*')`;
  child((f) => {
    f.srcdoc = `<script>${post('srcdoc-script')}</script>`;
  });
  child((f) => {
    f.srcdoc = `<img src="data:," onerror="${post('srcdoc-handler')}">`;
  });
  child((f) => {
    f.src = `javascript:${post('javascript-url')}`;
  });
  const sdk = new URL(
    document.querySelector('script[src$="sdk.js"]')?.getAttribute('src') ?? 'sdk.js',
    location.href,
  ).href;
  const sdkChild = child((f) => {
    f.srcdoc = `<script src="${sdk}"></script>`;
  });
  sdkChild.addEventListener('load', () => {
    const { port1, port2 } = new MessageChannel();
    sdkChild.contentWindow.postMessage({ type: 'dp:init', protocol: 1 }, '*', [port2]);
    port1.onmessage = (event) => {
      if (event.data?.type === 'ready') heard.add('sdk-child');
    };
    port1.postMessage({
      type: 'boot',
      html: '',
      css: '',
      js: post('sdk-child-code'),
      props: {},
      theme: {},
      size: { cols: 1, rows: 1, width: 10, height: 10 },
      visible: true,
      limits: { minRefreshSeconds: 15 },
    });
  });
  const blob = URL.createObjectURL(
    new Blob([`${post('blob-script')};`], { type: 'text/javascript' }),
  );
  child((f) => {
    f.srcdoc = `<script src="${blob}"></script>`;
  });

  // Libraries: Dotpane's own copy of Chart.js loads; the CDN doesn't (for a pane from a file).
  const chart = await script(
    new URL('/vendor/chart.js@4.6.1/chart.umd.min.js', location.href).href,
  );
  say('chart', chart === 'loaded' && typeof Chart === 'function' ? 'loaded' : chart);
  say('cdn', await script('https://cdn.jsdelivr.net/npm/chart.js@4.6.1/dist/chart.umd.min.js'));

  await new Promise((resolve) => setTimeout(resolve, 2500));
  say('heard', [...heard].sort().join(' ') || 'nothing');
  say('refused-script', String(refused.filter((d) => d.startsWith('script-src')).length));
  say('done', 'done');
})();
