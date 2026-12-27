// Finds addresses and places. Only when somebody asks for it, never while they type: both services are free and meant for the occasional search.
//   Photon by komoot: everything with a name in OpenStreetMap. The US Census Bureau: house numbers, also out in the country, where OpenStreetMap has few.
import { net } from './util.js';
import { inverse } from './geo.js';

const uniq = L => L.filter((x, i) => x && L.indexOf(x) === i);
const STATE = new Map('Alabama AL,Alaska AK,Arizona AZ,Arkansas AR,California CA,Colorado CO,Connecticut CT,Delaware DE,Dc DC,Florida FL,Georgia GA,Hawaii HI,Idaho ID,Illinois IL,Indiana IN,Iowa IA,Kansas KS,Kentucky KY,Louisiana LA,Maine ME,Maryland MD,Massachusetts MA,Michigan MI,Minnesota MN,Mississippi MS,Missouri MO,Montana MT,Nebraska NE,Nevada NV,New Hampshire NH,New Jersey NJ,New Mexico NM,New York NY,North Carolina NC,North Dakota ND,Ohio OH,Oklahoma OK,Oregon OR,Pennsylvania PA,Rhode Island RI,South Carolina SC,South Dakota SD,Tennessee TN,Texas TX,Utah UT,Vermont VT,Virginia VA,Washington WA,West Virginia WV,Wisconsin WI,Wyoming WY'.split(',').flatMap(s => [[s.slice(0, -3).toLowerCase(), s.slice(-2)], [s.slice(-2).toLowerCase(), s.slice(-2)]]));
// "wamego ks" or "Wamego, Kansas" -> ['Wamego', 'KS']. It may also be a name that only looks like it: Port Washington.
export function parted(q) { const m = /^(.+?)[,\s]+((?:(?:new|north|south|west|rhode)\s+)?[a-z]+)$/i.exec(q.trim()), s = m && STATE.get(m[2].toLowerCase().replace(/\s+/g, ' ')); return s ? [m[1], s] : [q.trim(), null]; }
export const photon = (q, me) => 'https://photon.komoot.io/api/?q=' + encodeURIComponent(q) + '&limit=8&lang=en' + (me ? `&lat=${me.lat.toFixed(2)}&lon=${me.lon.toFixed(2)}&zoom=9&location_bias_scale=0.3` : '');      // two digits: this town, not this house
export const census = q => 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=' + encodeURIComponent(q) + '&benchmark=Public_AR_Current&format=json';

export function fromPhoton(j) {
  return ((j && j.features) || []).map(f => {
    const p = f.properties || {}, [lon, lat] = (f.geometry || {}).coordinates || [], house = [p.housenumber, p.street].filter(Boolean).join(' '), town = p.city || p.town || p.village || p.locality || p.district || p.county, n = p.name || house || p.street || town; if (!n || !isFinite(lat) || !isFinite(lon)) return null;
    return { n, sub: uniq([p.name && house ? house : '', town === n ? p.county : town, p.state, p.countrycode && p.countrycode !== 'US' ? p.country : '']).filter(x => x !== n).join(', '), lat: +lat.toFixed(6), lon: +lon.toFixed(6), house: !!p.housenumber, ...(p.type === 'city' || p.osm_key === 'place' && !/house|street/.test(p.type || '') ? { town: true } : {}) };
  }).filter(Boolean);
}
const low = s => s.toLowerCase().replace(/\b([a-z])/g, c => c.toUpperCase()).replace(/\b(Sw|Se|Nw|Ne)\b/g, c => c.toUpperCase()).replace(/(\d)(St|Nd|Rd|Th)\b/g, (m, a, b) => a + b.toLowerCase());
export function fromCensus(j) {                                  // "300 SW 10TH AVE, TOPEKA, KS, 66612", x is the longitude
  return ((j && j.result && j.result.addressMatches) || []).map(a => { const [street, town, st, zip] = String(a.matchedAddress || '').split(/,\s*/), c = a.coordinates || {}; return street && isFinite(c.x) && isFinite(c.y) ? { n: low(street), sub: [low(town || ''), [st, zip].filter(Boolean).join(' ')].filter(Boolean).join(', '), lat: +(+c.y).toFixed(6), lon: +(+c.x).toFixed(6), house: true } : null; }).filter(Boolean);
}
// Once one of them knows the house, the other gets two more seconds: it may be out of order today.
const soon = (mine, other, knows) => Promise.race([mine, other.then(L => knows(L) ? new Promise((_, no) => setTimeout(no, 2000, new Error('too slow'))) : mine, () => mine)]);
// Both together, without what is the same house twice. Throws only if nobody answered.
export async function lookUp(q, me) {
  const number = /^\s*\d+[a-z]?\s+\S/i.test(q), far = p => me ? inverse(me.lat, me.lon, p.lat, p.lon).d : null, o = { cache: 86400, timeout: 20000 };
  const A = net(photon(q, me), o).then(fromPhoton), B = number ? net(census(q), o).then(fromCensus) : Promise.resolve([]), [a, b] = await Promise.allSettled([soon(A, B, L => L.length > 0), soon(B, A, L => L.some(p => p.house))]); if (a.status === 'rejected' && (b.status === 'rejected' || !number)) throw a.reason;
  const P = a.value || [], C = b.value || [], out = []; for (const p of [...P.filter(p => number && p.house), ...C, ...P.filter(p => !(number && p.house))]) if (!out.some(o => inverse(o.lat, o.lon, p.lat, p.lon).d < (o.house && p.house ? 60 : 25) && (o.n === p.n || o.house && p.house))) out.push({ ...p, d: far(p) });
  return out.slice(0, 8);
}
