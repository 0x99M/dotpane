// Pictures pane (TC-HP-016, SEC-32): one picture from the host the manifest declares, and one by
// every route a page has from a host it does not declare, each carrying "data" in its address.
// What the browser refuses is counted from its own securitypolicyviolation events; the spec reads
// which requests reached the network. Every address names the placement that asked (`who`), so
// the spec can tell two placements of this pane apart. The stylesheet's background can't: it is
// the one address both share.
const who = typeof dash.props.who === 'string' ? dash.props.who : 'nobody';
const DECLARED = `https://upstream.mock.dotpane.com/pictures/declared.png?who=${who}`;
const UNDECLARED = 'https://undeclared.mock.dotpane.com/pictures/';
const data = `?d=secret&who=${who}`;

const results = document.getElementById('results');
function say(attempt, text) {
  const item = document.createElement('li');
  item.dataset.attempt = attempt;
  item.textContent = text;
  results.append(item);
}

const refused = [];
document.addEventListener('securitypolicyviolation', (event) => {
  refused.push(`${event.effectiveDirective} ${event.blockedURI}`);
});

function picture(url) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve('loaded');
    image.onerror = () => resolve('failed');
    setTimeout(() => resolve('pending'), 4000);
    image.src = url;
  });
}

(async () => {
  const [declared, undeclared] = await Promise.all([
    picture(DECLARED),
    picture(`${UNDECLARED}img.png${data}`),
  ]);
  say('declared', declared);
  say('undeclared', undeclared);

  document.body.insertAdjacentHTML(
    'beforeend',
    `<svg width="4" height="4"><image href="${UNDECLARED}svg.png${data}" width="4" height="4" /></svg>` +
      `<video poster="${UNDECLARED}poster.png${data}" width="4" height="4"></video>` +
      `<input type="image" alt="" src="${UNDECLARED}input.png${data}" />` +
      `<div style="width:4px;height:4px;background-image:url(${UNDECLARED}inline.png${data})"></div>`,
  );
  const hint = document.createElement('link');
  hint.rel = 'preload';
  hint.as = 'image';
  hint.href = `${UNDECLARED}preload.png${data}`;
  document.head.append(hint);

  await new Promise((resolve) => setTimeout(resolve, 1500));
  say('refused', String(refused.length));
  say('done', 'done');
})();
