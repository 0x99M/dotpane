// Makes passwords or passphrases with crypto.getRandomValues, several at once, and rates them in
// bits of entropy with the time a fast guessing attack would need. Nothing is saved or sent.
// A built-in list of 594 short, common English words, written for this pane.
const WORDS = `
able acid acorn actor adapt adobe agent alarm album alert alien alley alpha amber ample angle
ankle apple april apron arena argue armor arrow aspen atlas atom attic audio autumn avid award
axis bacon badge bagel baker balmy bamboo banjo barn basil basin batch beach beacon beard
bench berry bike bingo birch bison blank blaze blend bloom blue blush board boat bonus boost
booth boss brave bread breeze brick bridge brief brisk brook broom brush bubble bucket buddy
bugle bunch bunny cabin cable cactus cadet camel camp canal candy canoe canvas canyon cargo
carol carpet carrot carton cedar cello chair chalk charm chart chase cheek cheer chess chili
chimp chip choir chord cider cinema circle civic clam clap claw clay clerk cliff climb clock
cloud clover coach coast cobra cocoa comet comic coral corn cosmic cotton couch cove crab
craft crane crate crayon creek crisp crow crown crumb cube cupid curly cycle daisy dance dawn
decal decoy delta denim depot desk dial diary diner dingo disco dock dodge dolphin domino
donut dove draft dragon drama dream drift drum duck dune dusk eagle early easel echo eclipse
elbow elder elm ember emerald enjoy entry equal erupt essay ethic evening exact fable fabric
falcon fancy fawn feast fern ferry fiber fiddle field fig finch fjord flag flame flash fleet
flint flock flute focus foggy forest forge fossil fox frame fresh frog frost fudge gala galaxy
garden garlic gecko gem genie giant ginger glade glass globe glove glow goat gold golf goose
gorge grain grape graph grass gravy green grove guava guest guide guitar gull gust habit
hammer harbor harp hatch hawk hazel heart hedge helmet herb hero heron hiker hill hippo hobby
honey hood hoop horse hotel humble husky icicle igloo index inlet iris iron island ivory ivy
jacket jade jaguar jam jazz jelly jewel jockey jolly judge juice jumbo jungle kayak kettle
kiosk kite kiwi koala ladder lagoon lake lamp lantern laser latch lava lawn lemon lens level
lilac lily lime linen lion llama lobby lodge lotus lucky lunar lunch lyric macaw magic magnet
mango maple marble march market maze meadow melon mental merit metro mild mint mirror mocha
model molar monk moose mosaic moss motel motor mural museum music nacho napkin navy nectar
needle nest nickel noble north notch novel nutmeg oasis ocean olive omega onion opal opera
orbit orchid otter oval owl oyster paddle panda panel paper parade parrot pasta patio peach
peanut pearl pebble pecan pedal pencil pepper piano pickle pilot pine pixel pizza plaza plum
poem polar pond poppy porch potato prism prize puffin pulse pumpkin puppy quail quartz quest
quiet quill quilt rabbit radar radio raft rain ranch raven razor recipe reef relay relic rhyme
ribbon ridge ripple river robin rocket rodeo roof rose rover ruby rugby ruler rustic saddle
safari saga sail salad salmon salt sandal satin sauce savvy scarf scout season seed shadow
shell sherpa shore shrub signal silk silver siren sketch skier slate sled slope smile snack
snow soap sock sofa solar sonic spark spice spider spiral spoon spring spruce squid stamp star
steam stone storm stove straw stream sugar summit sunny surf swan sweet swift syrup table taco
talon tango teapot tempo tent thorn thyme tiger timber toast token tomato topaz torch totem
tower trail tram trend tribe trout tulip tuna tundra turtle tutor twig umbrella unicorn union
urban valley vanilla velvet venus verse violin visor vivid vocal voyage waffle wagon walnut
walrus water wave whale wheat willow window winter wizard wolf wombat wonder woods yacht yarn
yeast yodel yogurt zebra zero zesty zinc zipper zone
`
  .trim()
  .split(/\s+/);

const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?/~',
};
const SIMILAR = /[Il1O0o|]/g;
// Elements by id, typed loosely: each id is a known input, select, button or SVG node.
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
let mode = 'Passphrase';
let results = [];

// A whole number from 0 to n − 1, every value equally likely (values past the last full
// multiple of n are drawn again).
function randomInt(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do
    window.crypto.getRandomValues(buf); // Web Crypto, the browser's own
  while (buf[0] >= limit);
  return buf[0] % n;
}

function shuffle(list) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Each returns { text, bits }: bits is the entropy of how it was made, which is what a guesser
// who knows the method has to search, not a guess from how the result looks.
function password() {
  const sets = Object.keys(SETS)
    .filter((k) => $(k).checked)
    .map((k) => ($('similar').checked ? SETS[k].replace(SIMILAR, '') : SETS[k]));
  if (sets.length === 0) {
    $('lower').checked = true;
    return password();
  }
  const pool = sets.join('');
  const n = Number($('len').value);
  const chars = sets.map((set) => set[randomInt(set.length)]);
  while (chars.length < n) chars.push(pool[randomInt(pool.length)]);
  return { text: shuffle(chars).join(''), bits: n * Math.log2(pool.length) };
}

function passphrase() {
  const n = Number($('words').value);
  const caps = $('caps').checked;
  const words = Array.from({ length: n }, () => {
    const w = WORDS[randomInt(WORDS.length)];
    return caps ? w[0].toUpperCase() + w.slice(1) : w;
  });
  let bits = n * Math.log2(WORDS.length);
  if ($('number').checked) {
    const i = randomInt(n);
    words[i] += String(randomInt(10));
    bits += Math.log2(10) + Math.log2(n);
  }
  return { text: words.join($('sep').value), bits };
}

// Time to try half of all possibilities at ten billion guesses a second (a fast offline attack).
function crackTime(bits) {
  const seconds = 2 ** (bits - 1) / 1e10;
  /** @type {[string, number][]} */
  const units = [
    ['years', 31557600],
    ['days', 86400],
    ['hours', 3600],
    ['minutes', 60],
  ];
  if (seconds < 1) return 'under a second';
  for (const [name, s] of units) {
    if (seconds >= s) {
      const v = seconds / s;
      if (name === 'years' && v >= 1e6) return `about 10^${Math.floor(Math.log10(v))} years`;
      return `about ${Math.round(v).toLocaleString('en')} ${name}`;
    }
  }
  return `about ${Math.round(seconds)} seconds`;
}

function verdict(bits) {
  if (bits < 45) return ['Weak', 'weak'];
  if (bits < 60) return ['Fair', 'fair'];
  if (bits < 80) return ['Strong', 'strong'];
  return ['Very strong', 'great'];
}

function render() {
  for (const tab of /** @type {NodeListOf<HTMLElement>} */ (
    document.querySelectorAll('[role=tab]')
  ))
    tab.setAttribute('aria-selected', String(tab.dataset.mode === mode));
  $('pw-opts').hidden = mode !== 'Password';
  $('pp-opts').hidden = mode !== 'Passphrase';
  $('len-value').textContent = $('len').value;
  $('words-value').textContent = $('words').value;
  const make = mode === 'Password' ? password : passphrase;
  results = Array.from({ length: Number($('count').value) }, make);
  const bits = results[0].bits;
  const [label, level] = verdict(bits);
  $('bar').style.width = `${Math.min(100, (bits / 128) * 100)}%`;
  $('bar').className = level;
  $('verdict').textContent = `${label} · ${Math.round(bits)} bits · ${crackTime(bits)} to guess`;
  $('list').replaceChildren(
    ...results.map((r, i) => {
      const li = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = r.text;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Copy';
      button.setAttribute('aria-label', `Copy number ${i + 1}`);
      button.addEventListener('click', async () => {
        button.textContent = (await copyText(r.text)) ? 'Copied' : 'Blocked';
      });
      li.append(code, button);
      return li;
    }),
  );
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The clipboard API can be blocked in a frame; the older copy command often still works.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.className = 'offscreen';
    document.body.append(area);
    area.select();
    let ok;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

function applyProps(props) {
  mode = props.mode === 'Password' ? 'Password' : 'Passphrase';
  const n = Math.round(Number(props.count));
  $('count').value = String(Number.isFinite(n) ? Math.min(Math.max(n, 1), 10) : 5);
  render();
}

$('count').replaceChildren(
  ...Array.from({ length: 10 }, (_, i) => {
    const option = document.createElement('option');
    option.textContent = String(i + 1);
    return option;
  }),
);
for (const tab of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[role=tab]')))
  tab.addEventListener('click', () => {
    mode = tab.dataset.mode;
    render();
  });
$('opts').addEventListener('input', render);
$('opts').addEventListener('submit', (e) => e.preventDefault());
$('again').addEventListener('click', render);
$('copy-all').addEventListener('click', async () => {
  const ok = await copyText(results.map((r) => r.text).join('\n'));
  $('copy-all').textContent = ok ? 'Copied all' : 'Copy blocked';
  setTimeout(() => ($('copy-all').textContent = 'Copy all'), 1500);
});
dash.onProps(applyProps);
applyProps(dash.props);
