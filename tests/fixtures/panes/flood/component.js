// Flood pane (TEST-PLAN §6.2, TC-HP-011): bypasses the SDK's own limits by writing to the raw port
// (captured the way hostile code would), sending 100,000 messages and about 10 MB of logs as fast
// as possible. frame-host must drop the excess while the app and other panes stay responsive.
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

// Wait until the runtime has sent `ready` (one real round trip): before that the SDK holds every
// RPC, so there would be no postMessage call to intercept.
await dash.storage.keys();
const port = capturePort();
const chunk = 'x'.repeat(16 * 1024 - 100);

for (let i = 0; i < 100000; i++)
  port.postMessage({ type: 'rpc', id: 1000000 + i, method: 'storage.keys', params: {} });
for (let i = 0; i < 640; i++)
  port.postMessage({
    type: 'rpc',
    id: 2000000 + i,
    method: 'log',
    params: { level: 'log', args: [chunk] },
  });

document.getElementById('out').textContent = 'flooded';
