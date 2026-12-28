// A capital-city quiz over the 193 UN member states built into the pane
// (country|capitals|continent|ISO code). Runs in the browser only; the score is kept in
// dash.storage.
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
const CONTINENTS = {
  F: 'Africa',
  A: 'Asia',
  E: 'Europe',
  N: 'North America',
  S: 'South America',
  O: 'Oceania',
};
const COUNTRIES = DATA.split('\n').map((line) => {
  const [name, capitals, continent] = line.split('|');
  return { name, capitals: capitals.split('/'), continent };
});
/** @type {(id: string) => any} */
const $ = (id) => document.getElementById(id);
let pool = COUNTRIES;
let q = null;
let locked = false;
let stats = { right: 0, total: 0, streak: 0, best: 0 };

const saved = /** @type {any} */ (await dash.storage.get('stats').catch(() => undefined));
if (saved && ['right', 'total', 'streak', 'best'].every((k) => Number.isInteger(saved[k])))
  stats = { right: saved.right, total: saved.total, streak: saved.streak, best: saved.best };

const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

function build(props) {
  const code = Object.keys(CONTINENTS).find((k) => CONTINENTS[k] === props.continent);
  pool = code ? COUNTRIES.filter((c) => c.continent === code) : COUNTRIES;
  next();
}

function next() {
  locked = false;
  let c = pool[Math.floor(Math.random() * pool.length)];
  if (c === q && pool.length > 1) c = pool[(pool.indexOf(c) + 1) % pool.length];
  q = c;
  // Wrong answers from the same continent, so the guess is not too easy.
  const near = shuffle(COUNTRIES.filter((x) => x.continent === c.continent && x !== c)).slice(0, 3);
  $('country').textContent = c.name;
  $('where').textContent = CONTINENTS[c.continent];
  $('choices').replaceChildren(
    ...shuffle([c, ...near]).map((x) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = x.capitals[0];
      b.addEventListener('click', () => answer(x === c, b));
      return b;
    }),
  );
  $('status').textContent = '';
  show();
}

function answer(ok, button) {
  if (locked) return;
  locked = true;
  stats.total += 1;
  if (ok) {
    stats.right += 1;
    stats.streak += 1;
    stats.best = Math.max(stats.best, stats.streak);
  } else stats.streak = 0;
  for (const b of $('choices').children) {
    b.disabled = true;
    if (b.textContent === q.capitals[0]) b.classList.add('right');
  }
  if (!ok) button.classList.add('wrong');
  const also = q.capitals.length > 1 ? ` (also ${q.capitals.slice(1).join(', ')})` : '';
  $('status').textContent = ok
    ? `Right!${also}`
    : `The capital of ${q.name} is ${q.capitals[0]}${also}.`;
  $('status').className = ok ? 'status good' : 'status bad';
  show();
  dash.storage.set('stats', stats).catch((err) => dash.log('not saved:', err.code ?? err));
  setTimeout(next, ok ? 900 : 2200);
}

function show() {
  $('score').textContent = `${stats.right} / ${stats.total}`;
  $('streak').textContent = `Streak ${stats.streak} · best ${stats.best}`;
}

build(dash.props);
dash.onProps(build);
