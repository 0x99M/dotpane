// Five pads that each play a note with the Web Audio API. The sound is made in the browser,
// so the pane needs no network and no secrets.
const NOTES = [
  { name: 'C', hz: 261.63 },
  { name: 'D', hz: 293.66 },
  { name: 'E', hz: 329.63 },
  { name: 'G', hz: 392.0 },
  { name: 'A', hz: 440.0 },
];
const note = document.getElementById('note');
const hz = document.getElementById('hz');
/** @type {OscillatorType} */
let wave = 'sine';
let audio; // made on the first tap: browsers start sound only after a click or key press

function play(freq) {
  audio ??= new AudioContext();
  const t = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = wave;
  osc.frequency.value = freq;
  // A short swell and a fade, so the note does not click on and off.
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(wave === 'sine' ? 0.22 : 0.09, t + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + 0.75);
}

for (const button of document.querySelectorAll('.waves button')) {
  button.addEventListener('click', () => {
    wave = /** @type {OscillatorType} */ (button.getAttribute('data-wave'));
    for (const b of document.querySelectorAll('.waves button')) {
      b.setAttribute('aria-pressed', String(b === button));
    }
  });
}

for (const pad of document.querySelectorAll('.pads button')) {
  pad.addEventListener('click', () => {
    const { name, hz: base } = NOTES[Number(pad.getAttribute('data-i'))];
    const octave = Number(dash.props.octave ?? 4);
    const freq = base * 2 ** (octave - 4);
    play(freq);
    for (const p of document.querySelectorAll('.pads button')) p.classList.toggle('on', p === pad);
    note.textContent = name + octave;
    hz.textContent = `${freq.toFixed(1)} Hz · ${wave}`;
  });
}
