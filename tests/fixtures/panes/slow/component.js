// Slow (TEST-PLAN §6.2): one fetch that takes 3 s at mock-upstream.
const res = await dash.fetch('https://upstream.mock.dotpane.com/slow?ms=3000');
document.getElementById('out').textContent = `done ${res.status}`;
