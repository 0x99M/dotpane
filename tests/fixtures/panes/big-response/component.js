// Big response (TEST-PLAN §6.2, TC-RT-015): a 2 MB text body and a binary body.
const big = await dash.fetch('https://upstream.mock.dotpane.com/big?bytes=2000000');
document.getElementById('big').textContent = String((await big.text()).length);
const bin = await dash.fetch('https://upstream.mock.dotpane.com/binary?bytes=1024');
document.getElementById('bin').textContent = String((await bin.arrayBuffer()).byteLength);
