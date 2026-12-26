/* The suggestions for [country] questions.

   One place per line. Anything after a | is another name people might type;
   it finds the place, but the first name is the one that's saved. Edit freely. */

const COUNTRIES = `
Afghanistan
Åland Islands
Albania
Algeria
American Samoa
Andorra
Angola
Anguilla
Antigua and Barbuda
Argentina
Armenia
Aruba
Australia
Austria
Azerbaijan
Bahamas
Bahrain
Bangladesh
Barbados
Belarus
Belgium
Belize
Benin
Bermuda
Bhutan
Bolivia
Bosnia and Herzegovina
Botswana
Brazil | Brasil
British Virgin Islands
Brunei
Bulgaria
Burkina Faso
Burundi
Cabo Verde | Cape Verde
Cambodia
Cameroon
Canada
Caribbean Netherlands | Bonaire | Sint Eustatius | Saba
Cayman Islands
Central African Republic
Chad
Chile
China
Christmas Island
Cocos (Keeling) Islands
Colombia
Comoros
Cook Islands
Costa Rica
Côte d'Ivoire | Ivory Coast
Croatia
Cuba
Curaçao
Cyprus
Czechia | Czech Republic
Democratic Republic of the Congo | DRC | DR Congo | Congo-Kinshasa
Denmark
Djibouti
Dominica
Dominican Republic
Ecuador
Egypt
El Salvador
Equatorial Guinea
Eritrea
Estonia
Eswatini | Swaziland
Ethiopia
Falkland Islands | Malvinas
Faroe Islands
Fiji
Finland
France
French Guiana
French Polynesia | Tahiti
Gabon
Gambia
Georgia
Germany | Deutschland
Ghana
Gibraltar
Greece
Greenland
Grenada
Guadeloupe
Guam
Guatemala
Guernsey
Guinea
Guinea-Bissau
Guyana
Haiti
Honduras
Hong Kong
Hungary
Iceland
India
Indonesia
Iran
Iraq
Ireland | Republic of Ireland | Éire
Isle of Man
Israel
Italy
Jamaica
Japan
Jersey
Jordan
Kazakhstan
Kenya
Kiribati
Kosovo
Kuwait
Kyrgyzstan
Laos
Latvia
Lebanon
Lesotho
Liberia
Libya
Liechtenstein
Lithuania
Luxembourg
Macau | Macao
Madagascar
Malawi
Malaysia
Maldives
Mali
Malta
Marshall Islands
Martinique
Mauritania
Mauritius
Mayotte
Mexico | México
Micronesia
Moldova
Monaco
Mongolia
Montenegro
Montserrat
Morocco
Mozambique
Myanmar | Burma
Namibia
Nauru
Nepal
Netherlands | Holland
New Caledonia
New Zealand | NZ | Aotearoa
Nicaragua
Niger
Nigeria
Niue
Norfolk Island
North Korea | DPRK
North Macedonia | Macedonia
Northern Cyprus
Northern Mariana Islands
Norway
Oman
Pakistan
Palau
Palestine | Palestinian Territories | Gaza | West Bank
Panama
Papua New Guinea | PNG
Paraguay
Peru
Philippines
Pitcairn Islands
Poland
Portugal
Puerto Rico
Qatar
Republic of the Congo | Congo-Brazzaville
Réunion
Romania
Russia | Russian Federation
Rwanda
Saint Barthélemy
Saint Helena, Ascension and Tristan da Cunha
Saint Kitts and Nevis
Saint Lucia
Saint Martin
Saint Pierre and Miquelon
Saint Vincent and the Grenadines
Samoa
San Marino
São Tomé and Príncipe
Saudi Arabia | KSA
Senegal
Serbia
Seychelles
Sierra Leone
Singapore
Sint Maarten
Slovakia
Slovenia
Solomon Islands
Somalia
Somaliland
South Africa
South Korea | ROK | Republic of Korea
South Sudan
Spain | España
Sri Lanka
Sudan
Suriname
Svalbard and Jan Mayen
Sweden
Switzerland
Syria
Taiwan
Tajikistan
Tanzania
Thailand
Timor-Leste | East Timor
Togo
Tokelau
Tonga
Trinidad and Tobago
Tunisia
Türkiye | Turkey
Turkmenistan
Turks and Caicos Islands
Tuvalu
U.S. Virgin Islands | US Virgin Islands | United States Virgin Islands
Uganda
Ukraine
United Arab Emirates | UAE
United Kingdom | UK | Great Britain | Britain | England | Scotland | Wales | Northern Ireland
United States | US | USA | United States of America | America
Uruguay
Uzbekistan
Vanuatu
Vatican City | Holy See
Venezuela
Vietnam | Viet Nam
Wallis and Futuna
Western Sahara
Yemen
Zambia
Zimbabwe
`.trim().split('\n').map(line => {
  const names = line.split('|').map(n => n.trim());
  return { name: names[0], names: names.map(plainName) };
});

// Ignores capitals, accents and punctuation, so "cote divoire" and "U.S.A." both work.
function plainName(text) {
  return text.toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[.'’]/g, '').replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim().replace(/^st /, 'saint ').replace(/^the /, '');
}

// Best matches first: the exact name, then names starting with the text,
// then names with a later word starting with it.
function findCountries(text, limit = 8) {
  const typed = plainName(text);
  if (!typed) return [];
  const rank = c => {
    if (c.names.includes(typed)) return 0;
    if (c.names[0].startsWith(typed)) return 1;
    if (c.names.some(n => n.startsWith(typed))) return 2;
    if (c.names.some(n => ` ${n}`.includes(` ${typed}`))) return 3;
    return 9;
  };
  return COUNTRIES
    .map(c => ({ name: c.name, rank: rank(c) }))
    .filter(c => c.rank < 9)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(c => c.name);
}

/* ---------- the suggestions box ---------- */

const listFor = input => $(input.getAttribute('aria-controls'));

function openCountries(input) {
  const list = listFor(input);
  const matches = findCountries(input.value);
  if (!input.value.trim()) return closeCountries(input);
  list.innerHTML = matches.length
    ? matches.map((name, i) => `<li role="option" id="${list.id}-${i}" aria-selected="false">${esc(name)}</li>`).join('')
    : '<li role="option" aria-disabled="true">Not on the list, but you can leave it as you’ve typed it.</li>';
  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  input.removeAttribute('aria-activedescendant');
}

function closeCountries(input) {
  listFor(input).hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
}

function chooseCountry(input, name) {
  input.value = name;
  closeCountries(input);
  saveDraft();
}

function moveHighlight(input, by) {
  const items = [...listFor(input).querySelectorAll('li:not([aria-disabled])')];
  if (!items.length) return;
  const now = items.findIndex(li => li.getAttribute('aria-selected') === 'true');
  const next = now < 0 ? (by > 0 ? 0 : items.length - 1) : (now + by + items.length) % items.length;
  items.forEach((li, i) => li.setAttribute('aria-selected', String(i === next)));
  items[next].scrollIntoView({ block: 'nearest' });
  input.setAttribute('aria-activedescendant', items[next].id);
}

form.addEventListener('input', e => {
  if (e.target.matches('.country')) openCountries(e.target);
});

form.addEventListener('keydown', e => {
  const input = e.target;
  if (!input.matches('.country')) return;
  const isOpen = !listFor(input).hidden;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!isOpen) openCountries(input);
    moveHighlight(input, e.key === 'ArrowDown' ? 1 : -1);
  } else if (e.key === 'Enter' && isOpen) {
    const active = listFor(input).querySelector('[aria-selected="true"]');
    if (active) chooseCountry(input, active.textContent);
  } else if (e.key === 'Escape') {
    closeCountries(input);
  }
});

// Keep the cursor in the box while a suggestion is being clicked.
form.addEventListener('mousedown', e => {
  if (e.target.closest('.suggestions')) e.preventDefault();
});
form.addEventListener('click', e => {
  const item = e.target.closest('.suggestions li:not([aria-disabled])');
  if (item) chooseCountry(item.closest('.combo').querySelector('input'), item.textContent);
});

// On leaving the box, tidy "usa" into "United States". Anything unrecognised is kept as typed.
form.addEventListener('focusout', e => {
  if (!e.target.matches('.country')) return;
  const typed = plainName(e.target.value);
  const exact = COUNTRIES.find(c => c.names.includes(typed));
  chooseCountry(e.target, exact ? exact.name : e.target.value.trim());
});
