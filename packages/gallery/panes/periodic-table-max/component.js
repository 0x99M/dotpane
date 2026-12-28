// The periodic table drawn from data built into the pane (PubChem: symbol|name|weight|electrons|
// electronegativity|state|melt K|boil K|density|family|year): click for details, pick out a
// family, search, or play a quiz whose score is kept in dash.storage. Runs in the browser only.
const DATA = `H|Hydrogen|1.008|1s1|2.2|g|13.8|20.3|8.99e-05|n|1766
He|Helium|4.003|1s2||g|0.9|4.2|0.000179|g|1868
Li|Lithium|7|[He]2s1|0.98|s|453.6|1615|0.534|a|1817
Be|Beryllium|9.012|[He]2s2|1.57|s|1560|2744|1.85|e|1798
B|Boron|10.81|[He]2s2 2p1|2.04|s|2348|4273|2.37|m|1808
C|Carbon|12.011|[He]2s2 2p2|2.55|s|3823|4098|2.267|n|a
N|Nitrogen|14.007|[He] 2s2 2p3|3.04|g|63.1|77.4|0.00125|n|1772
O|Oxygen|15.999|[He]2s2 2p4|3.44|g|54.4|90.2|0.00143|n|1774
F|Fluorine|18.998|[He]2s2 2p5|3.98|g|53.5|85|0.0017|h|1670
Ne|Neon|20.18|[He]2s2 2p6||g|24.6|27.1|0.0009|g|1898
Na|Sodium|22.99|[Ne]3s1|0.93|s|370.9|1156|0.97|a|1807
Mg|Magnesium|24.305|[Ne]3s2|1.31|s|923|1363|1.74|e|1808
Al|Aluminum|26.982|[Ne]3s2 3p1|1.61|s|933.4|2792|2.7|p|a
Si|Silicon|28.085|[Ne]3s2 3p2|1.9|s|1687|3538|2.33|m|1854
P|Phosphorus|30.974|[Ne]3s2 3p3|2.19|s|317.3|553.6|1.82|n|1669
S|Sulfur|32.07|[Ne]3s2 3p4|2.58|s|388.4|717.8|2.067|n|a
Cl|Chlorine|35.45|[Ne]3s2 3p5|3.16|g|171.7|239.1|0.00321|h|1774
Ar|Argon|39.9|[Ne]3s2 3p6||g|83.8|87.3|0.00178|g|1894
K|Potassium|39.098|[Ar]4s1|0.82|s|336.5|1032|0.89|a|1807
Ca|Calcium|40.08|[Ar]4s2|1|s|1115|1757|1.54|e|a
Sc|Scandium|44.956|[Ar]4s2 3d1|1.36|s|1814|3109|2.99|t|1879
Ti|Titanium|47.867|[Ar]4s2 3d2|1.54|s|1941|3560|4.5|t|1791
V|Vanadium|50.941|[Ar]4s2 3d3|1.63|s|2183|3680|6|t|1801
Cr|Chromium|51.996|[Ar]3d5 4s1|1.66|s|2180|2944|7.15|t|1797
Mn|Manganese|54.938|[Ar]4s2 3d5|1.55|s|1519|2334|7.3|t|1774
Fe|Iron|55.84|[Ar]4s2 3d6|1.83|s|1811|3134|7.874|t|a
Co|Cobalt|58.933|[Ar]4s2 3d7|1.88|s|1768|3200|8.86|t|1735
Ni|Nickel|58.693|[Ar]4s2 3d8|1.91|s|1728|3186|8.912|t|1751
Cu|Copper|63.55|[Ar]4s1 3d10|1.9|s|1357.8|2835|8.933|t|a
Zn|Zinc|65.4|[Ar]4s2 3d10|1.65|s|692.7|1180|7.134|t|1746
Ga|Gallium|69.723|[Ar]4s2 3d10 4p1|1.81|s|302.9|2477|5.91|p|1875
Ge|Germanium|72.63|[Ar]4s2 3d10 4p2|2.01|s|1211.4|3106|5.323|m|1886
As|Arsenic|74.922|[Ar]4s2 3d10 4p3|2.18|s|1090|887|5.776|m|a
Se|Selenium|78.97|[Ar]4s2 3d10 4p4|2.55|s|493.6|958|4.809|n|1817
Br|Bromine|79.9|[Ar]4s2 3d10 4p5|2.96|l|265.9|331.9|3.11|h|1826
Kr|Krypton|83.8|[Ar]4s2 3d10 4p6|3|g|115.8|119.9|0.00373|g|1898
Rb|Rubidium|85.468|[Kr]5s1|0.82|s|312.5|961|1.53|a|1861
Sr|Strontium|87.62|[Kr]5s2|0.95|s|1050|1655|2.64|e|1790
Y|Yttrium|88.906|[Kr]5s2 4d1|1.22|s|1795|3618|4.47|t|1794
Zr|Zirconium|91.22|[Kr]5s2 4d2|1.33|s|2128|4682|6.52|t|1789
Nb|Niobium|92.906|[Kr]5s1 4d4|1.6|s|2750|5017|8.57|t|1801
Mo|Molybdenum|95.95|[Kr]5s1 4d5|2.16|s|2896|4912|10.2|t|1778
Tc|Technetium|96.906|[Kr]5s2 4d5|1.9|s|2430|4538|11|t|1937
Ru|Ruthenium|101.1|[Kr]5s1 4d7|2.2|s|2607|4423|12.1|t|1827
Rh|Rhodium|102.91|[Kr]5s1 4d8|2.28|s|2237|3968|12.4|t|1803
Pd|Palladium|106.42|[Kr]4d10|2.2|s|1828|3236|12|t|1803
Ag|Silver|107.87|[Kr]5s1 4d10|1.93|s|1234.9|2435|10.5|t|a
Cd|Cadmium|112.41|[Kr]5s2 4d10|1.69|s|594.2|1040|8.69|t|1817
In|Indium|114.82|[Kr]5s2 4d10 5p1|1.78|s|429.8|2345|7.31|p|1863
Sn|Tin|118.71|[Kr]5s2 4d10 5p2|1.96|s|505.1|2875|7.287|p|a
Sb|Antimony|121.76|[Kr]5s2 4d10 5p3|2.05|s|903.8|1860|6.685|m|a
Te|Tellurium|127.6|[Kr]5s2 4d10 5p4|2.1|s|722.7|1261|6.232|m|1782
I|Iodine|126.9|[Kr]5s2 4d10 5p5|2.66|s|386.9|457.6|4.93|h|1811
Xe|Xenon|131.29|[Kr]5s2 4d10 5p6|2.6|g|161.4|165|0.00589|g|1898
Cs|Cesium|132.91|[Xe]6s1|0.79|s|301.6|944|1.93|a|1860
Ba|Barium|137.33|[Xe]6s2|0.89|s|1000|2170|3.62|e|1808
La|Lanthanum|138.91|[Xe]6s2 5d1|1.1|s|1191|3737|6.15|l|1839
Ce|Cerium|140.12|[Xe]6s2 4f1 5d1|1.12|s|1071|3697|6.77|l|1803
Pr|Praseodymium|140.91|[Xe]6s2 4f3|1.13|s|1204|3793|6.77|l|1885
Nd|Neodymium|144.24|[Xe]6s2 4f4|1.14|s|1294|3347|7.01|l|1885
Pm|Promethium|144.91|[Xe]6s2 4f5||s|1315|3273|7.26|l|1945
Sm|Samarium|150.4|[Xe]6s2 4f6|1.17|s|1347|2067|7.52|l|1879
Eu|Europium|151.96|[Xe]6s2 4f7||s|1095|1802|5.24|l|1901
Gd|Gadolinium|157.25|[Xe]6s2 4f7 5d1|1.2|s|1586|3546|7.9|l|1880
Tb|Terbium|158.93|[Xe]6s2 4f9||s|1629|3503|8.23|l|1843
Dy|Dysprosium|162.5|[Xe]6s2 4f10|1.22|s|1685|2840|8.55|l|1886
Ho|Holmium|164.93|[Xe]6s2 4f11|1.23|s|1747|2973|8.8|l|1878
Er|Erbium|167.26|[Xe]6s2 4f12|1.24|s|1802|3141|9.07|l|1843
Tm|Thulium|168.93|[Xe]6s2 4f13|1.25|s|1818|2223|9.32|l|1879
Yb|Ytterbium|173.05|[Xe]6s2 4f14||s|1092|1469|6.9|l|1878
Lu|Lutetium|174.97|[Xe]6s2 4f14 5d1|1.27|s|1936|3675|9.84|l|1907
Hf|Hafnium|178.49|[Xe]6s2 4f14 5d2|1.3|s|2506|4876|13.3|t|1923
Ta|Tantalum|180.95|[Xe]6s2 4f14 5d3|1.5|s|3290|5731|16.4|t|1802
W|Tungsten|183.84|[Xe]6s2 4f14 5d4|2.36|s|3695|5828|19.3|t|1783
Re|Rhenium|186.21|[Xe]6s2 4f14 5d5|1.9|s|3459|5869|20.8|t|1925
Os|Osmium|190.2|[Xe]6s2 4f14 5d6|2.2|s|3306|5285|22.57|t|1803
Ir|Iridium|192.22|[Xe]6s2 4f14 5d7|2.2|s|2719|4701|22.42|t|1803
Pt|Platinum|195.08|[Xe]6s1 4f14 5d9|2.28|s|2041.5|4098|21.46|t|1735
Au|Gold|196.97|[Xe]6s1 4f14 5d10|2.54|s|1337.3|3129|19.28|t|a
Hg|Mercury|200.59|[Xe]6s2 4f14 5d10|2|l|234.3|629.9|13.53|t|a
Tl|Thallium|204.38|[Xe]6s2 4f14 5d10 6p1|1.62|s|577|1746|11.8|p|1861
Pb|Lead|207|[Xe]6s2 4f14 5d10 6p2|2.33|s|600.6|2022|11.34|p|a
Bi|Bismuth|208.98|[Xe]6s2 4f14 5d10 6p3|2.02|s|544.5|1837|9.807|p|1753
Po|Polonium|208.98|[Xe]6s2 4f14 5d10 6p4|2|s|527|1235|9.32|m|1898
At|Astatine|209.99|[Xe]6s2 4f14 5d10 6p5|2.2|s|575||7|h|1940
Rn|Radon|222.02|[Xe]6s2 4f14 5d10 6p6||g|202|211.4|0.00973|g|1900
Fr|Francium|223.02|[Rn]7s1|0.7|s|300|||a|1939
Ra|Radium|226.03|[Rn]7s2|0.9|s|973|1413|5|e|1898
Ac|Actinium|227.03|[Rn]7s2 6d1|1.1|s|1324|3471|10.07|c|1899
Th|Thorium|232.04|[Rn]7s2 6d2|1.3|s|2023|5061|11.72|c|1828
Pa|Protactinium|231.04|[Rn]7s2 5f2 6d1|1.5|s|1845||15.37|c|1913
U|Uranium|238.03|[Rn]7s2 5f3 6d1|1.38|s|1408|4404|18.95|c|1789
Np|Neptunium|237.05|[Rn]7s2 5f4 6d1|1.36|s|917|4175|20.25|c|1940
Pu|Plutonium|244.06|[Rn]7s2 5f6|1.28|s|913|3501|19.84|c|1940
Am|Americium|243.06|[Rn]7s2 5f7|1.3|s|1449|2284|13.69|c|1944
Cm|Curium|247.07|[Rn]7s2 5f7 6d1|1.3|s|1618|3400|13.51|c|1944
Bk|Berkelium|247.07|[Rn]7s2 5f9|1.3|s|1323||14|c|1949
Cf|Californium|251.08|[Rn]7s2 5f10|1.3|s|1173|||c|1950
Es|Einsteinium|252.08|[Rn]7s2 5f11|1.3|s|1133|||c|1952
Fm|Fermium|257.1|[Rn] 5f12 7s2|1.3|s|1800|||c|1952
Md|Mendelevium|258.1|[Rn]7s2 5f13|1.3|s|1100|||c|1955
No|Nobelium|259.1|[Rn]7s2 5f14|1.3|s|1100|||c|1957
Lr|Lawrencium|266.12|[Rn]7s2 5f14 6d1|1.3|s|1900|||c|1961
Rf|Rutherfordium|267.12|[Rn]7s2 5f14 6d2||s||||t|1964
Db|Dubnium|268.13|[Rn]7s2 5f14 6d3||s||||t|1967
Sg|Seaborgium|269.13|[Rn]7s2 5f14 6d4||s||||t|1974
Bh|Bohrium|270.13|[Rn]7s2 5f14 6d5||s||||t|1976
Hs|Hassium|269.13|[Rn]7s2 5f14 6d6||s||||t|1984
Mt|Meitnerium|277.15|[Rn]7s2 5f14 6d7*||s||||t|1982
Ds|Darmstadtium|282.17|[Rn]7s2 5f14 6d8*||l?||||t|1994
Rg|Roentgenium|282.17|[Rn]7s2 5f14 6d9*||l?||||t|1994
Cn|Copernicium|286.18|[Rn]7s2 5f14 6d10*||l?||||t|1996
Nh|Nihonium|286.18|[Rn]5f14 6d10 7s2 7p1*||l?||||p|2004
Fl|Flerovium|290.19|[Rn]7s2 7p2 5f14 6d10*||l?||||p|1998
Mc|Moscovium|290.2|[Rn]7s2 7p3 5f14 6d10*||l?||||p|2003
Lv|Livermorium|293.2|[Rn]7s2 7p4 5f14 6d10*||l?||||p|2000
Ts|Tennessine|294.21|[Rn]7s2 7p5 5f14 6d10*||l?||||h|2010
Og|Oganesson|295.22|[Rn]7s2 7p6 5f14 6d10*||g?||||g|2006`;
const FAMILY = {
  a: 'Alkali metal',
  e: 'Alkaline earth metal',
  t: 'Transition metal',
  p: 'Post-transition metal',
  m: 'Metalloid',
  n: 'Nonmetal',
  h: 'Halogen',
  g: 'Noble gas',
  l: 'Lanthanide',
  c: 'Actinide',
};
const STATE = {
  s: 'Solid',
  l: 'Liquid',
  g: 'Gas',
  's?': 'Solid (expected)',
  'l?': 'Liquid (expected)',
  'g?': 'Gas (expected)',
};
const START = [1, 3, 11, 19, 37, 55, 87, 119];

/** Where element z sits: its period, its group (0 in the f-block), and its cell in an 18 × 10 grid. */
function place(z) {
  const period = START.findIndex((s, i) => z >= s && z < START[i + 1]) + 1;
  const offset = z - START[period - 1];
  let group = offset + 1;
  if (period === 1) group = z === 1 ? 1 : 18;
  else if (period <= 3) group = offset < 2 ? offset + 1 : offset + 11;
  else if (period >= 6) group = offset < 2 ? offset + 1 : offset <= 16 ? 0 : offset - 13;
  const row = group ? period : period + 3;
  const col = group || offset + 1;
  return { period, group, row, col };
}

const ELEMENTS = DATA.split('\n').map((line, i) => {
  const [symbol, name, weight, config, en, state, melt, boil, density, family, year] =
    line.split('|');
  return {
    z: i + 1,
    symbol,
    name,
    weight,
    config,
    en,
    state,
    melt,
    boil,
    density,
    family,
    year,
    ...place(i + 1),
  };
});

function find(text) {
  const t = String(text ?? '')
    .trim()
    .toLowerCase();
  if (t === '') return null;
  if (/^\d+$/u.test(t)) return ELEMENTS[Number(t) - 1] ?? null;
  return (
    ELEMENTS.find((e) => e.symbol.toLowerCase() === t || e.name.toLowerCase() === t) ??
    ELEMENTS.find((e) => e.name.toLowerCase().startsWith(t)) ??
    null
  );
}

const celsius = (k) =>
  k === '' ? '' : `${Math.round(Number(k) - 273.15).toLocaleString('en')} °C`;

function densityText(e) {
  if (e.density === '') return '';
  const d = Number(e.density);
  return e.state.startsWith('g') ? `${(d * 1000).toPrecision(3)} g/L` : `${d} g/cm³`;
}

/** The facts worth listing for an element, skipping the ones PubChem does not know. */
function facts(e) {
  return [
    ['Electrons', e.config.replace('*', ' (predicted)')],
    ['At 25 °C', STATE[e.state] ?? ''],
    ['Melts', celsius(e.melt)],
    ['Boils', celsius(e.boil)],
    ['Density', densityText(e)],
    ['Electronegativity', e.en],
    ['Found', e.year === 'a' ? 'Known since ancient times' : e.year],
  ].filter(([, v]) => v !== '');
}

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const cells = new Map();
let selected = ELEMENTS[25];
let highlight = '';
let mode = 'explore';
let quiz = null;
let locked = false;
let score = { right: 0, total: 0, streak: 0, best: 0 };

const saved = /** @type {any} */ (await dash.storage.get('quiz').catch(() => undefined));
if (saved && ['right', 'total', 'streak', 'best'].every((k) => Number.isInteger(saved[k])))
  score = { right: saved.right, total: saved.total, streak: saved.streak, best: saved.best };

// --- the table -----------------------------------------------------------------------------
function buildTable() {
  const grid = $('table');
  const nodes = [];
  for (const e of ELEMENTS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `el f-${e.family}`;
    // Rows 9 and 10 hold the f-block, below a thin row 8, as on printed tables.
    b.style.gridRow = String(e.row);
    b.style.gridColumn = String(e.col);
    const z = document.createElement('small');
    z.textContent = String(e.z);
    const s = document.createElement('b');
    s.textContent = e.symbol;
    b.append(z, s);
    b.setAttribute('aria-label', `${e.z} ${e.name}`);
    b.addEventListener('click', () => pick(e));
    cells.set(e.z, b);
    nodes.push(b);
  }
  for (const [row, label] of [
    [6, '57–71'],
    [7, '89–103'],
  ]) {
    const span = document.createElement('span');
    span.className = 'gap';
    span.style.gridRow = String(row);
    span.style.gridColumn = '3';
    span.textContent = String(label);
    nodes.push(span);
  }
  const spacer = document.createElement('span');
  spacer.className = 'spacer';
  spacer.style.gridRow = '8';
  spacer.style.gridColumn = '1';
  nodes.push(spacer);
  grid.replaceChildren(...nodes);
}

function buildLegend() {
  $('legend').replaceChildren(
    ...Object.entries(FAMILY).map(([k, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `key f-${k}`;
      b.textContent = label;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        highlight = highlight === k ? '' : k;
        paint();
      });
      return b;
    }),
  );
}

/** Dim everything but the highlighted family, or the search matches. */
function paint() {
  const term = $('search').value.trim().toLowerCase();
  for (const e of ELEMENTS) {
    const cell = cells.get(e.z);
    const match = term
      ? e.name.toLowerCase().includes(term) ||
        e.symbol.toLowerCase() === term ||
        String(e.z) === term
      : !highlight || e.family === highlight;
    cell.classList.toggle('dim', !match);
    cell.classList.toggle('on', mode === 'explore' && e === selected);
  }
  for (const b of $('legend').children)
    b.setAttribute('aria-pressed', String(b.classList.contains(`f-${highlight}`)));
}

function details(e) {
  selected = e;
  $('d-symbol').textContent = e.symbol;
  $('d-tile').className = `tile f-${e.family}`;
  $('d-z').textContent = String(e.z);
  $('d-weight').textContent = e.weight;
  $('d-name').textContent = e.name;
  $('d-family').textContent = FAMILY[e.family] ?? '';
  $('d-place').textContent = e.group
    ? `Group ${e.group} · Period ${e.period}`
    : `Period ${e.period} · f-block`;
  $('d-facts').replaceChildren(
    ...facts(e).flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }),
  );
  paint();
}

function pick(e) {
  if (mode === 'explore') return details(e);
  if (quiz?.kind === 'find') answer(e === quiz.e, cells.get(e.z));
}

// --- quiz ----------------------------------------------------------------------------------
function pool() {
  const level = String(dash.props.quizRange ?? 'First 36');
  const n = level === 'All 118' ? 118 : level === 'First 54' ? 54 : 36;
  return ELEMENTS.slice(0, n);
}

function ask() {
  locked = false;
  const list = pool();
  let e = list[Math.floor(Math.random() * list.length)];
  if (quiz && e === quiz.e) e = list[(e.z + 3) % list.length];
  const kind = $('kind').value;
  quiz = { e, kind };
  $('choices').replaceChildren();
  $('typed').hidden = kind !== 'symbol';
  $('choices').hidden = kind !== 'name';
  for (const c of cells.values()) c.classList.remove('right', 'wrong');
  if (kind === 'name') {
    $('ask').textContent = `Which element has the symbol ${e.symbol}?`;
    const others = list
      .filter((x) => x !== e)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3);
    $('choices').replaceChildren(
      ...[e, ...others]
        .sort(() => Math.random() - 0.5)
        .map((x) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = x.name;
          b.addEventListener('click', () => answer(x === e, b));
          return b;
        }),
    );
  } else if (kind === 'symbol') {
    $('ask').textContent = `What is the symbol for ${e.name}?`;
    $('guess').value = '';
  } else $('ask').textContent = `Find ${e.name} (${e.symbol}) on the table.`;
  say('');
  showScore();
}

function answer(ok, node) {
  if (locked || !quiz) return;
  locked = true;
  const e = quiz.e;
  score.total += 1;
  if (ok) {
    score.right += 1;
    score.streak += 1;
    score.best = Math.max(score.best, score.streak);
  } else score.streak = 0;
  if (node) node.classList.add(ok ? 'right' : 'wrong');
  cells.get(e.z).classList.add('right');
  for (const b of $('choices').children) if (b.textContent === e.name) b.classList.add('right');
  say(ok ? 'Right!' : `It was ${e.name}, ${e.symbol}, number ${e.z}.`, ok ? 'good' : 'bad');
  showScore();
  dash.storage.set('quiz', score).catch((err) => dash.log('not saved:', err.code ?? err));
  setTimeout(ask, ok ? 900 : 2200);
}

function showScore() {
  $('score').textContent =
    `${score.right} / ${score.total} · streak ${score.streak} · best ${score.best}`;
}

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

function setMode(which) {
  mode = which;
  $('tab-explore').setAttribute('aria-selected', String(which === 'explore'));
  $('tab-quiz').setAttribute('aria-selected', String(which === 'quiz'));
  $('details').hidden = which !== 'explore';
  $('quiz').hidden = which !== 'quiz';
  $('search').value = '';
  highlight = '';
  for (const c of cells.values()) c.classList.remove('right', 'wrong');
  if (which === 'quiz') ask();
  else {
    quiz = null;
    say('Click an element. Click a family to pick it out.');
  }
  paint();
}

$('typed').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const got = $('guess').value.trim().toLowerCase();
  if (got && quiz) answer(got === quiz.e.symbol.toLowerCase(), null);
});
$('kind').addEventListener('change', ask);
$('search').addEventListener('input', () => {
  paint();
  const term = $('search').value.trim();
  const hit = term && mode === 'explore' ? find(term) : null;
  if (hit) details(hit);
});
$('tab-explore').addEventListener('click', () => setMode('explore'));
$('tab-quiz').addEventListener('click', () => setMode('quiz'));

buildTable();
buildLegend();
details(find(dash.props.element) ?? selected);
setMode('explore');
dash.onProps((props) => {
  const e = find(props.element);
  if (e) details(e);
  if (mode === 'quiz') ask();
});
