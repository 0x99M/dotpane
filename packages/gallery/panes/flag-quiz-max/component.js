// Three flag games with no images: flags are drawn as SVG from short recipes, country names come
// from a built-in list (country|capitals|continent|ISO code). Misses come back more often; best
// streaks, sprint scores and days played are kept in dash.storage. Runs in the browser only.
const DATA = `Afghanistan|Kabul|A|AF
Albania|Tirana|E|AL
Algeria|Algiers|F|DZ
Andorra|Andorra la Vella|E|AD
Angola|Luanda|F|AO
Antigua and Barbuda|Saint John's|N|AG
Argentina|Buenos Aires|S|AR
Armenia|Yerevan|A|AM
Australia|Canberra|O|AU
Austria|Vienna|E|AT
Azerbaijan|Baku|A|AZ
Bahamas|Nassau|N|BS
Bahrain|Manama|A|BH
Bangladesh|Dhaka|A|BD
Barbados|Bridgetown|N|BB
Belarus|Minsk|E|BY
Belgium|Brussels|E|BE
Belize|Belmopan|N|BZ
Benin|Porto-Novo|F|BJ
Bhutan|Thimphu|A|BT
Bolivia|Sucre/La Paz|S|BO
Bosnia and Herzegovina|Sarajevo|E|BA
Botswana|Gaborone|F|BW
Brazil|Brasília|S|BR
Brunei|Bandar Seri Begawan|A|BN
Bulgaria|Sofia|E|BG
Burkina Faso|Ouagadougou|F|BF
Burundi|Gitega|F|BI
Cambodia|Phnom Penh|A|KH
Cameroon|Yaoundé|F|CM
Canada|Ottawa|N|CA
Cape Verde|Praia|F|CV
Central African Republic|Bangui|F|CF
Chad|N'Djamena|F|TD
Chile|Santiago|S|CL
China|Beijing|A|CN
Colombia|Bogotá|S|CO
Comoros|Moroni|F|KM
Costa Rica|San José|N|CR
Croatia|Zagreb|E|HR
Cuba|Havana|N|CU
Cyprus|Nicosia|E|CY
Czechia|Prague|E|CZ
DR Congo|Kinshasa|F|CD
Denmark|Copenhagen|E|DK
Djibouti|Djibouti|F|DJ
Dominica|Roseau|N|DM
Dominican Republic|Santo Domingo|N|DO
Ecuador|Quito|S|EC
Egypt|Cairo|F|EG
El Salvador|San Salvador|N|SV
Equatorial Guinea|Malabo|F|GQ
Eritrea|Asmara|F|ER
Estonia|Tallinn|E|EE
Eswatini|Mbabane/Lobamba|F|SZ
Ethiopia|Addis Ababa|F|ET
Fiji|Suva|O|FJ
Finland|Helsinki|E|FI
France|Paris|E|FR
Gabon|Libreville|F|GA
Gambia|Banjul|F|GM
Georgia|Tbilisi|A|GE
Germany|Berlin|E|DE
Ghana|Accra|F|GH
Greece|Athens|E|GR
Grenada|St. George's|N|GD
Guatemala|Guatemala City|N|GT
Guinea|Conakry|F|GN
Guinea-Bissau|Bissau|F|GW
Guyana|Georgetown|S|GY
Haiti|Port-au-Prince|N|HT
Honduras|Tegucigalpa|N|HN
Hungary|Budapest|E|HU
Iceland|Reykjavik|E|IS
India|New Delhi|A|IN
Indonesia|Jakarta|A|ID
Iran|Tehran|A|IR
Iraq|Baghdad|A|IQ
Ireland|Dublin|E|IE
Israel|Jerusalem|A|IL
Italy|Rome|E|IT
Ivory Coast|Yamoussoukro|F|CI
Jamaica|Kingston|N|JM
Japan|Tokyo|A|JP
Jordan|Amman|A|JO
Kazakhstan|Astana|A|KZ
Kenya|Nairobi|F|KE
Kiribati|South Tarawa|O|KI
Kuwait|Kuwait City|A|KW
Kyrgyzstan|Bishkek|A|KG
Laos|Vientiane|A|LA
Latvia|Riga|E|LV
Lebanon|Beirut|A|LB
Lesotho|Maseru|F|LS
Liberia|Monrovia|F|LR
Libya|Tripoli|F|LY
Liechtenstein|Vaduz|E|LI
Lithuania|Vilnius|E|LT
Luxembourg|Luxembourg|E|LU
Madagascar|Antananarivo|F|MG
Malawi|Lilongwe|F|MW
Malaysia|Kuala Lumpur|A|MY
Maldives|Malé|A|MV
Mali|Bamako|F|ML
Malta|Valletta|E|MT
Marshall Islands|Majuro|O|MH
Mauritania|Nouakchott|F|MR
Mauritius|Port Louis|F|MU
Mexico|Mexico City|N|MX
Micronesia|Palikir|O|FM
Moldova|Chișinău|E|MD
Monaco|Monaco|E|MC
Mongolia|Ulan Bator|A|MN
Montenegro|Podgorica|E|ME
Morocco|Rabat|F|MA
Mozambique|Maputo|F|MZ
Myanmar|Naypyidaw|A|MM
Namibia|Windhoek|F|NA
Nauru|Yaren|O|NR
Nepal|Kathmandu|A|NP
Netherlands|Amsterdam|E|NL
New Zealand|Wellington|O|NZ
Nicaragua|Managua|N|NI
Niger|Niamey|F|NE
Nigeria|Abuja|F|NG
North Korea|Pyongyang|A|KP
North Macedonia|Skopje|E|MK
Norway|Oslo|E|NO
Oman|Muscat|A|OM
Pakistan|Islamabad|A|PK
Palau|Ngerulmud|O|PW
Panama|Panama City|N|PA
Papua New Guinea|Port Moresby|O|PG
Paraguay|Asunción|S|PY
Peru|Lima|S|PE
Philippines|Manila|A|PH
Poland|Warsaw|E|PL
Portugal|Lisbon|E|PT
Qatar|Doha|A|QA
Republic of the Congo|Brazzaville|F|CG
Romania|Bucharest|E|RO
Russia|Moscow|E|RU
Rwanda|Kigali|F|RW
Saint Kitts and Nevis|Basseterre|N|KN
Saint Lucia|Castries|N|LC
Saint Vincent and the Grenadines|Kingstown|N|VC
Samoa|Apia|O|WS
San Marino|City of San Marino|E|SM
Saudi Arabia|Riyadh|A|SA
Senegal|Dakar|F|SN
Serbia|Belgrade|E|RS
Seychelles|Victoria|F|SC
Sierra Leone|Freetown|F|SL
Singapore|Singapore|A|SG
Slovakia|Bratislava|E|SK
Slovenia|Ljubljana|E|SI
Solomon Islands|Honiara|O|SB
Somalia|Mogadishu|F|SO
South Africa|Pretoria/Bloemfontein/Cape Town|F|ZA
South Korea|Seoul|A|KR
South Sudan|Juba|F|SS
Spain|Madrid|E|ES
Sri Lanka|Sri Jayawardenepura Kotte/Colombo|A|LK
Sudan|Khartoum|F|SD
Suriname|Paramaribo|S|SR
Sweden|Stockholm|E|SE
Switzerland|Bern|E|CH
Syria|Damascus|A|SY
São Tomé and Príncipe|São Tomé|F|ST
Tajikistan|Dushanbe|A|TJ
Tanzania|Dodoma|F|TZ
Thailand|Bangkok|A|TH
Timor-Leste|Dili|A|TL
Togo|Lomé|F|TG
Tonga|Nuku'alofa|O|TO
Trinidad and Tobago|Port of Spain|N|TT
Tunisia|Tunis|F|TN
Turkmenistan|Ashgabat|A|TM
Tuvalu|Funafuti|O|TV
Türkiye|Ankara|A|TR
Uganda|Kampala|F|UG
Ukraine|Kyiv|E|UA
United Arab Emirates|Abu Dhabi|A|AE
United Kingdom|London|E|GB
United States|Washington D.C.|N|US
Uruguay|Montevideo|S|UY
Uzbekistan|Tashkent|A|UZ
Vanuatu|Port Vila|O|VU
Venezuela|Caracas|S|VE
Vietnam|Hanoi|A|VN
Yemen|Sana'a|A|YE
Zambia|Lusaka|F|ZM
Zimbabwe|Harare|F|ZW`;
// Each flag is drawn on a 30 × 20 grid from layers separated by ";":
// h/v colours… = equal horizontal/vertical stripes · r c x y w h = rectangle · p c x,y … = polygon
// o c cx cy r = disc · q c cx cy r width = ring · s c cx cy r = five-pointed star
// n c [inner] = Nordic cross · x c w = saltire · d c w = band from lower hoist to upper fly
// e c w = band from upper hoist to lower fly. Colours are the letters in COLOURS.
const COLOURS = {
  w: '#ffffff',
  k: '#1a1a1a',
  r: '#d52b1e',
  m: '#9e3039',
  y: '#fcd116',
  o: '#ff8200',
  s: '#ff9933',
  g: '#009246',
  G: '#006a4e',
  b: '#0055a4',
  n: '#002868',
  l: '#4aa3df',
  a: '#00abc9',
};
const FLAGS = `FR:v b w r
IT:v g w r
IE:v g w o
BE:v k y r
RO:v n y r
ML:v g y r
GN:v r y g
NG:v g w g
PE:v r w r
CI:v o w g
CM:v g r y;s y 15 10 3
SN:v g y r;s g 15 10 3
DE:h k r y
NL:h r w n
RU:h w b r
AT:h r w r
HU:h r w g
BG:h w g r
LT:h y g r
EE:h b k w
LU:h r w l
UA:h b y
PL:h w r
ID:h r w
YE:h r w k
SL:h g w b
GA:h g y b
CO:h y y b r
AM:h r b o
BO:h r y g
LV:h m m w m m
TH:h r w n n w r
MU:h r b y g
ES:h r y y r
CR:h n w r r w n
SR:h g g w r r r r w g g;s y 15 10 3.2
GM:h r r r r r r w b b b b w g g g g g g
DK:h r;n w
SE:h b;n y
NO:h r;n w n
FI:h w;n b
IS:h b;n w r
JP:h w;o r 15 10 6
BD:h G;o r 13.5 10 6
PW:h l;o y 13 10 6
LA:h r n n r;o w 15 10 4
NE:h o w g;o o 15 10 2.6
IN:h s w g;q n 15 10 2.6 0.6
AR:h l w l;o y 15 10 2.4
CZ:h w r;p b 0,0 15,10 0,20
SD:h r w k;p g 0,0 10,10 0,20
BS:h a y a;p k 0,0 13,10 0,20
CU:h b w b w b;p r 0,0 17,10 0,20;s w 5.8 10 2.8
DJ:h l g;p w 0,0 15,10 0,20;s r 5 10 2
GW:h y g;r r 0 0 10 20;s k 5 10 2.6
ST:h g g y y y g g;p r 0,0 10,10 0,20;s k 15 10 2;s k 22 10 2
SS:h k k k w r r r w g g g;p b 0,0 13,10 0,20;s y 4.5 10 2.4
VN:h r;s y 15 10 6
SO:h l;s w 15 10 5
GH:h r y g;s k 15 10 3.2
BF:h r g;s y 15 10 3.5
MM:h y g r;s w 15 11 7
CN:h r;s y 5 5 3;s y 10 2 1;s y 12 4 1;s y 12 7 1;s y 10 9 1
SY:h g w k;s r 10 10 1.8;s r 15 10 1.8;s r 20 10 1.8
CL:h w r;r b 0 0 10 10;s w 5 5 2.5
LR:h r w r w r w r w r w r;r n 0 0 9.2 9.2;s w 4.6 4.6 2.7
TG:h g y g y g;r r 0 0 12 12;s w 6 6 3.3
BJ:h y r;r g 0 0 12 20
MG:h r g;r w 0 0 10 20
AE:h g w k;r r 0 0 7.5 20
KW:h g w r;p k 0,0 7.5,6.67 7.5,13.33 0,20
CH:h r;r w 13 4 4 12;r w 9 8 12 4
GE:h w;r r 13.5 0 3 20;r r 0 8.5 30 3;r r 6.25 2.75 1 3;r r 5.25 3.75 3 1;r r 22.75 2.75 1 3;r r 21.75 3.75 3 1;r r 6.25 14.25 1 3;r r 5.25 15.25 3 1;r r 22.75 14.25 1 3;r r 21.75 15.25 3 1
TO:h r;r w 0 0 12 10;r r 4.9 1.8 2.2 6.4;r r 2.8 3.9 6.4 2.2
PA:h w;r r 15 0 15 10;r b 0 10 15 10;s b 7.5 5 2.6;s r 22.5 15 2.6
FM:h l;s w 15 4.5 1.8;s w 15 15.5 1.8;s w 9.5 10 1.8;s w 20.5 10 1.8
HN:h b w b;s b 15 10 1.1;s b 10.5 8.5 1.1;s b 10.5 11.5 1.1;s b 19.5 8.5 1.1;s b 19.5 11.5 1.1
GR:h b w b w b w b w b;r b 0 0 11.1 11.1;r w 4.44 0 2.22 11.1;r w 0 4.44 11.1 2.22
UY:h w b w b w b w b w;r w 0 0 11.1 11.1;o y 5.55 5.55 3
TR:h r;o w 11 10 5;o r 12.3 10 4;s w 17 10 2.4
JM:h g;p k 0,0 15,10 0,20;p k 30,0 15,10 30,20;x y 2.6
TZ:p g 0,0 30,0 0,20;p l 30,0 30,20 0,20;d y 7;d k 5
CG:p g 0,0 30,0 0,20;p r 30,0 30,20 0,20;d y 6
CD:h l;d y 6;d r 4.4;s y 5.5 5 3
TT:h r;e w 8;e k 6
SC:p b 0,20 0,0 10,0;p y 0,20 10,0 20,0;p r 0,20 20,0 30,0 30,6.67;p w 0,20 30,6.67 30,13.33;p g 0,20 30,13.33 30,20
BI:p r 0,0 30,0 15,10;p r 0,20 30,20 15,10;p g 0,0 15,10 0,20;p g 30,0 15,10 30,20;x w 3;o w 15 10 5;s r 15 7.7 1.2;s r 13 11.2 1.2;s r 17 11.2 1.2
RW:h l l y g;o y 25 5 2.4
GY:h g;p w 0,0 30,10 0,20;p y 0,1 28,10 0,19;p k 0,0 15,10 0,20;p r 0,1.2 13.5,10 0,18.8
LC:h l;p w 15,2.5 22.5,18 7.5,18;p k 15,5 21,18 9,18;p y 15,11 22.5,18 7.5,18
PH:h b r;p w 0,0 17.3,10 0,20;o y 5.8 10 2.3;s y 1.6 2.6 0.8;s y 1.6 17.4 0.8;s y 14.4 10 0.8`;
const REGIONS = {
  F: 'Africa',
  N: 'The Americas',
  S: 'The Americas',
  A: 'Asia and Oceania',
  O: 'Asia and Oceania',
  E: 'Europe',
};
const COUNTRY = Object.fromEntries(
  DATA.split('\n').map((line) => {
    const [name, , continent, code] = line.split('|');
    return [code, { name, region: REGIONS[continent] }];
  }),
);
const ALL = FLAGS.split('\n').map((line) => {
  const [code, spec] = line.split(':');
  return { code, spec, ...COUNTRY[code] };
});

const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS(NS, tag));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function starPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 10; i += 1) {
    const rad = i % 2 ? r * 0.382 : r;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(2)},${(cy + rad * Math.sin(a)).toFixed(2)}`);
  }
  return pts.join(' ');
}

/** Draw the flag `spec` into a new 30 × 20 SVG. */
function drawFlag(spec, label) {
  const svg = el('svg', { viewBox: '0 0 30 20', role: 'img', 'aria-label': label, class: 'flag' });
  for (const layer of spec.split(';')) {
    const [kind, colour, ...rest] = layer.split(' ');
    const fill = COLOURS[colour] ?? '#888';
    const n = rest.map(Number);
    if (kind === 'h' || kind === 'v') {
      const stripes = [colour, ...rest];
      const size = (kind === 'h' ? 20 : 30) / stripes.length;
      // Neighbouring stripes of one colour are drawn as one, so no seam shows between them.
      for (let i = 0; i < stripes.length;) {
        let j = i + 1;
        while (stripes[j] === stripes[i]) j += 1;
        const at = i * size;
        const len = (j - i) * size + (j < stripes.length ? 0.05 : 0);
        svg.append(
          el(
            'rect',
            kind === 'h'
              ? { x: 0, y: at, width: 30, height: len, fill: COLOURS[stripes[i]] }
              : { x: at, y: 0, width: len, height: 20, fill: COLOURS[stripes[i]] },
          ),
        );
        i = j;
      }
    } else if (kind === 'r')
      svg.append(el('rect', { x: n[0], y: n[1], width: n[2], height: n[3], fill }));
    else if (kind === 'p') svg.append(el('polygon', { points: rest.join(' '), fill }));
    else if (kind === 'o') svg.append(el('circle', { cx: n[0], cy: n[1], r: n[2], fill }));
    else if (kind === 'q')
      svg.append(
        el('circle', {
          cx: n[0],
          cy: n[1],
          r: n[2],
          fill: 'none',
          stroke: fill,
          'stroke-width': n[3],
        }),
      );
    else if (kind === 's')
      svg.append(el('polygon', { points: starPoints(n[0], n[1], n[2]), fill }));
    else if (kind === 'n') {
      svg.append(
        el('rect', { x: 8, y: 0, width: 4, height: 20, fill }),
        el('rect', { x: 0, y: 8, width: 30, height: 4, fill }),
      );
      if (rest[0])
        svg.append(
          el('rect', { x: 9, y: 0, width: 2, height: 20, fill: COLOURS[rest[0]] }),
          el('rect', { x: 0, y: 9, width: 30, height: 2, fill: COLOURS[rest[0]] }),
        );
    } else if (kind === 'x' || kind === 'd' || kind === 'e') {
      const lines = {
        d: [[-3, 22, 33, -2]],
        e: [[-3, -2, 33, 22]],
        x: [
          [-3, 22, 33, -2],
          [-3, -2, 33, 22],
        ],
      }[kind];
      for (const [x1, y1, x2, y2] of lines)
        svg.append(el('line', { x1, y1, x2, y2, stroke: fill, 'stroke-width': n[0] }));
    }
  }
  // A thin edge, so white flags stand out on a white pane.
  svg.append(
    el('rect', {
      x: 0.05,
      y: 0.05,
      width: 29.9,
      height: 19.9,
      fill: 'none',
      stroke: '#1a1c1f',
      'stroke-opacity': 0.3,
      'stroke-width': 0.15,
    }),
  );
  return svg;
}

const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
const today = () => new Date().toISOString().slice(0, 10);
let pool = ALL;
let q = null;
let locked = false;
let sprint = null;
let tick = 0;
let stats = {
  streak: 0,
  best: { flag: 0, country: 0, sprint: 0 },
  day: '',
  days: 0,
  misses: {},
  right: {},
};

const saved = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
if (saved && typeof saved === 'object') {
  const num = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
  const counts = (o) =>
    Object.fromEntries(
      Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => Number.isInteger(v)),
    );
  stats = {
    streak: num(saved.streak),
    best: {
      flag: num(saved.best?.flag),
      country: num(saved.best?.country),
      sprint: num(saved.best?.sprint),
    },
    day: typeof saved.day === 'string' ? saved.day : '',
    days: num(saved.days),
    misses: counts(saved.misses),
    right: counts(saved.right),
  };
}

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));
  }, 800);
}

/** Count the days in a row on which you have played. */
function markDay() {
  const t = today();
  if (stats.day === t) return;
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  stats.days = stats.day === yesterday ? stats.days + 1 : 1;
  stats.day = t;
}

function setPool() {
  const region = $('region').value;
  pool = ALL.filter((f) => region === 'The whole world' || f.region === region);
  if (pool.length < 4) pool = ALL;
}

/** Flags you have missed come back more often. */
function choose() {
  const list = pool.filter((f) => f !== q);
  const weight = (f) =>
    1 + Math.min(4, stats.misses[f.code] ?? 0) * 1.5 + (stats.right[f.code] ? 0 : 1);
  let roll = Math.random() * list.reduce((t, f) => t + weight(f), 0);
  for (const f of list) {
    roll -= weight(f);
    if (roll <= 0) return f;
  }
  return list[0];
}

function say(message, kind = '') {
  $('status').textContent = message;
  $('status').className = `status ${kind}`;
}

function mode() {
  return $('mode').value;
}

function ask() {
  locked = false;
  const f = choose();
  q = f;
  const others = shuffle(pool.filter((x) => x !== f)).slice(0, 3);
  const options = shuffle([f, ...others]);
  const byFlag = mode() === 'country';
  $('stage').replaceChildren(
    byFlag ? text(f.name) : drawFlag(f.spec, 'Which country has this flag?'),
  );
  $('choices').className = byFlag ? 'choices flags' : 'choices';
  $('choices').replaceChildren(
    ...options.map((x) => {
      const b = document.createElement('button');
      b.type = 'button';
      if (byFlag) {
        b.append(drawFlag(x.spec, `Flag ${options.indexOf(x) + 1}`));
        b.setAttribute('aria-label', `Flag ${options.indexOf(x) + 1}`);
      } else b.textContent = x.name;
      b.dataset.ok = String(x === f);
      b.addEventListener('click', () => answer(x === f, b));
      return b;
    }),
  );
  if (!sprint) say(byFlag ? 'Which flag is it?' : 'Which country has this flag?');
}

function text(t) {
  const b = document.createElement('b');
  b.className = 'name';
  b.textContent = t;
  return b;
}

function answer(ok, button) {
  if (locked || !q) return;
  if (mode() === 'sprint' && !sprint) return;
  const f = q;
  markDay();
  if (ok) {
    stats.right[f.code] = (stats.right[f.code] ?? 0) + 1;
    if (stats.misses[f.code]) stats.misses[f.code] -= 1;
    stats.streak += 1;
  } else {
    stats.misses[f.code] = (stats.misses[f.code] ?? 0) + 1;
    stats.streak = 0;
  }
  const m = mode() === 'country' ? 'country' : 'flag';
  if (mode() !== 'sprint') stats.best[m] = Math.max(stats.best[m], stats.streak);
  save();
  if (sprint) {
    if (ok) sprint.score += 1;
    else sprint.wrong += 1;
    say(ok ? `${sprint.score} right` : `That was ${f.name}.`, ok ? 'good' : 'bad');
    showStats();
    return ask();
  }
  locked = true;
  for (const b of $('choices').children) {
    b.disabled = true;
    if (b.dataset.ok === 'true') b.classList.add('right');
  }
  if (!ok) button.classList.add('wrong');
  say(ok ? 'Right!' : `That is ${f.name}.`, ok ? 'good' : 'bad');
  showStats();
  setTimeout(ask, ok ? 900 : 2200);
}

function startSprint() {
  sprint = { score: 0, wrong: 0, end: Date.now() + 60000 };
  $('start').hidden = true;
  say('Go!');
  ask();
  clearInterval(tick);
  tick = setInterval(timer, 250);
  timer();
}

function timer() {
  if (!sprint) return;
  const left = Math.max(0, sprint.end - Date.now());
  $('clock').textContent = `${Math.ceil(left / 1000)} s`;
  if (left > 0) return;
  clearInterval(tick);
  const done = sprint;
  sprint = null;
  const record = done.score > stats.best.sprint;
  stats.best.sprint = Math.max(stats.best.sprint, done.score);
  save();
  $('stage').replaceChildren(text(`${done.score} flags`));
  $('choices').replaceChildren();
  $('start').hidden = false;
  $('start').textContent = 'Play again';
  say(`Time! ${done.score} right, ${done.wrong} wrong${record ? ' · new best' : ''}.`, 'good');
  showStats();
}

function showStats() {
  const b = stats.best;
  const m = mode();
  const best =
    m === 'sprint' ? `best ${b.sprint} in 60 s` : `best ${m === 'country' ? b.country : b.flag}`;
  $('stats').textContent =
    `Streak ${stats.streak} · ${best} · ${stats.days} day${stats.days === 1 ? '' : 's'} in a row`;
}

function setMode() {
  clearInterval(tick);
  sprint = null;
  $('clock').textContent = '';
  const isSprint = mode() === 'sprint';
  $('start').hidden = !isSprint;
  $('start').textContent = 'Start 60 s';
  showStats();
  if (isSprint) {
    $('stage').replaceChildren(text('As many flags as you can in 60 seconds'));
    $('choices').replaceChildren();
    say('');
  } else ask();
}

function learn() {
  const term = $('find').value.trim().toLowerCase();
  const list = pool
    .filter((f) => f.name.toLowerCase().includes(term))
    .sort((a, b) => a.name.localeCompare(b.name));
  $('gallery').replaceChildren(
    ...list.map((f) => {
      const fig = document.createElement('figure');
      const cap = document.createElement('figcaption');
      cap.textContent = f.name;
      const misses = stats.misses[f.code] ?? 0;
      if (misses) {
        const m = document.createElement('span');
        m.className = 'chip';
        m.textContent = `missed ${misses}`;
        cap.append(' ', m);
      }
      fig.append(drawFlag(f.spec, `Flag of ${f.name}`), cap);
      return fig;
    }),
  );
  $('count').textContent = `${list.length} flags`;
}

function tab(which) {
  for (const v of ['quiz', 'learn']) {
    $(`tab-${v}`).setAttribute('aria-selected', String(v === which));
    $(`view-${v}`).hidden = v !== which;
  }
  if (which === 'learn') {
    clearInterval(tick);
    sprint = null;
    learn();
  } else setMode();
}

$('mode').addEventListener('change', setMode);
$('region').addEventListener('change', () => {
  setPool();
  if (!$('view-learn').hidden) learn();
  else setMode();
});
$('start').addEventListener('click', startSprint);
$('find').addEventListener('input', learn);
$('tab-quiz').addEventListener('click', () => tab('quiz'));
$('tab-learn').addEventListener('click', () => tab('learn'));

function start(props) {
  const region = String(props.region ?? 'The whole world');
  $('region').value = [...$('region').options].some((o) => o.value === region)
    ? region
    : 'The whole world';
  setPool();
  tab('quiz');
}
start(dash.props);
dash.onProps(start);
