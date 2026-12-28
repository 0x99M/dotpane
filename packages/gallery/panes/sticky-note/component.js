// One note, typed straight into the pane and saved to dash.storage a second after the last
// keystroke. The title and paper colour come from the props.
const note = /** @type {HTMLTextAreaElement} */ (document.getElementById('note'));
const status = document.getElementById('status');
const COLOURS = ['Yellow', 'Lime', 'Blue', 'Pink', 'Grey'];
let timer;

function apply(props) {
  const title = String(props.title ?? '').trim();
  const el = document.getElementById('title');
  el.textContent = title || 'Note';
  el.classList.toggle('hidden', title === '');
  const colour = COLOURS.includes(props.colour) ? props.colour : 'Yellow';
  /** @type {HTMLElement} */ (document.querySelector('.pane')).dataset.colour =
    colour.toLowerCase();
}

try {
  const saved = await dash.storage.get('note');
  if (typeof saved === 'string') note.value = saved.slice(0, 10000);
} catch (err) {
  status.textContent = 'Could not load';
  dash.log('could not read the note:', err.code ?? err);
}

note.addEventListener('input', () => {
  clearTimeout(timer);
  status.textContent = 'Saving…';
  timer = setTimeout(() => {
    dash.storage
      .set('note', note.value)
      .then(() => {
        status.textContent = 'Saved';
      })
      .catch((err) => {
        status.textContent = err.code === 'RATE_LIMITED' ? 'Not saved, try again' : 'Not saved';
        dash.log('not saved:', err.code ?? err);
      });
  }, 1000);
});

apply(dash.props);
dash.onProps(apply);
