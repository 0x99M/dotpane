// One big counter kept in dash.storage: + and − change it by the step from the props, and Reset
// (pressed twice) sets it back to zero.
const out = document.getElementById('count');
const reset = document.getElementById('reset');
const fmt = new Intl.NumberFormat('en-GB');

let count = 0;
try {
  const saved = await dash.storage.get('count');
  if (typeof saved === 'number' && Number.isFinite(saved)) count = saved;
} catch (err) {
  dash.log('could not read the count:', err.code ?? err);
}
let step = 1;
let timer;
let armed;

function save() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    dash.storage.set('count', count).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 1000);
}

function render() {
  out.textContent = fmt.format(count);
}

function change(by) {
  count = Math.max(-1e9, Math.min(1e9, count + by));
  save();
  render();
}

function setProps(props) {
  const n = Number(props.step);
  step = Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), 1000) : 1;
  document.getElementById('label').textContent = String(props.label ?? '').trim() || 'Count';
  document.getElementById('plus').setAttribute('aria-label', `Plus ${step}`);
  document.getElementById('minus').setAttribute('aria-label', `Minus ${step}`);
}

document.getElementById('plus').addEventListener('click', () => change(step));
document.getElementById('minus').addEventListener('click', () => change(-step));
reset.addEventListener('click', () => {
  if (armed === undefined) {
    reset.textContent = 'Press again to reset';
    reset.classList.add('armed');
    armed = setTimeout(() => {
      armed = undefined;
      reset.textContent = 'Reset';
      reset.classList.remove('armed');
    }, 3000);
    return;
  }
  clearTimeout(armed);
  armed = undefined;
  reset.textContent = 'Reset';
  reset.classList.remove('armed');
  count = 0;
  save();
  render();
});

dash.onProps(setProps);
setProps(dash.props);
render();
