// The satellite pictures. NOAA's nowCOAST has both American weather satellites every five minutes, only minutes old, in plain grey,
// so they are coloured here. NASA's GIBS has finished colour pictures, about an hour behind.
import { net, ask, isoUTC, store } from './util.js';
import { ctx } from './app.js';
import { images } from './playback.js';

const RAD = Math.PI / 180, iso = t => isoUTC(t).slice(0, 19) + 'Z', ten = 6e5, most = () => images(ctx.engine.metered ? 7 : 12);       // pictures in a loop
export const SIDES = { east: { n: 'GOES-East', about: 'The eastern two thirds of the country, the Gulf and the Atlantic' }, west: { n: 'GOES-West', about: 'The western states, Alaska, Hawaii and the Pacific' } };
export const side = () => { const h = ctx.me || ctx.places[0], s = store.get('side', null); return SIDES[s] ? s : h && h.lon < -106 ? 'west' : 'east'; };

/* ---------- how far a picture reaches ---------- */
// NOAA's pictures are cut to a band with the lower 48, Hawaii and Puerto Rico, wider in the north. NASA's show nearly all of the disc that the satellite sees.
const ABOVE = { east: -75.2, west: -137.2 };
export const reaches = (p, { lng, lat }, s = side()) => { if (!p.sides) { const k = ((lat - 15) / 34.4) ** 2; return lat > 15 && lat < 49.6 && lng > -161.4 - 16.8 * k && lng < -62 + 8 * k; } const d = ((lng - ABOVE[s]) % 360 + 540) % 360 - 180; return Math.abs(d) < 76 && Math.cos(lat * RAD) * Math.cos(d * RAD) > .16; };
// Another picture that shows this place: the same one from the other satellite, else GeoColor.
export const seeing = (p, c) => { for (const q of [p, pictures[1]]) if (q.sides) for (const s of [side(), 'west', 'east']) if (reaches(q, c, s)) return ['picture', pictures.indexOf(q), s]; return null; };

/* ---------- where the frames are ---------- */
const GIBS = 'gibs.earthdata.nasa.gov/wmts/epsg3857/best/', NOW = 'nowcoast.noaa.gov/geoserver/satellite/ows?service=WMS&version=1.3.0&request=';
// Tiles that the look for holes below has asked for and that are still on their way. The map takes them over instead of asking again.
export const coming = new Map();
const nasa = (name, z) => async () => {                           // two hours of them
  const from = side(), L = `GOES-${from === 'east' ? 'East' : 'West'}_ABI_${name}`, now = Date.now(), url = t => `img://${GIBS}${L}/default/${t}/GoogleMapsCompatible_Level${z}/{z}/{y}/{x}.png`, T = [];
  const x = await net(`https://${GIBS}1.0.0/${L}/default/250m/all/${iso(now - 18e6)}--${iso(now)}.xml`, { as: 'text', timeout: 12000 }).catch(() => ''), D = /<Domain>([^<]*)/.exec(x);
  for (const r of D ? D[1].split(',') : []) { const [a, b] = r.split('/').map(s => Date.parse(s)); for (let t = a; t <= (b || a); t += ten) T.push(t); }
  // A few are always missing, and the newest are listed before all of their tiles are made. Asking the last four for the middle of the screen, and the newest
  // of those that have it for the rest of the screen, settles both. "Not made yet" comes back faster than a tile, so on a slow line nobody waits for them all.
  const m = ctx.map, q = Math.min(z, Math.round(m.getZoom() + 1)), n = 2 ** q, B = m.getBounds(), X = l => Math.floor((l + 180) / 360 * n), Y = l => Math.floor((.5 - Math.asinh(Math.tan(l * RAD)) / (2 * Math.PI)) * n);
  const ask = (t, x, y) => { const u = 'https://' + url(iso(t)).slice(6).replace('{z}', q).replace('{y}', y).replace('{x}', (x % n + n) % n), r = coming.get(u) || net(u, { as: 'buffer', timeout: 9000, cache: 7200 }), end = () => coming.delete(u); coming.set(u, r); r.then(end, end); return r.then(() => t, () => 0); }, c = m.getCenter(), on = [];
  for (let y = Math.max(0, Y(B.getNorth())); y <= Math.min(n - 1, Y(B.getSouth())); y++) for (let x = X(B.getWest()); x <= X(B.getEast()); x++) on.push([x, y]);
  const whole = t => new Promise(ok => { setTimeout(ok, 2500, true); Promise.all(on.slice(0, 40).map(([x, y]) => ask(t, x, y).then(r => r || ok(false)))).then(() => ok(true)); });
  const F = [...T.slice(0, -4), ...(await Promise.all(T.slice(-4).map(t => ask(t, X(c.lng), Y(c.lat))))).filter(Boolean)];
  let k = F.length - 1; while (k >= 0 && k > F.length - 5 && !await whole(F[k])) k--; if (k >= 0 && k > F.length - 5) F.length = k + 1;      // the same hole in all of them: an older one is no better
  F.splice(0, F.length - most());
  return F.length ? F.map(t => ({ t, side: from, url: url(iso(t)) })) : [{ t: now, est: 1, side: from, url: url('default') }];
};
let list = null;                                                  // NOAA's list, the same one for all of its pictures, for a minute
const listed = () => {
  if (!list || Date.now() - list.at > 6e4) { const p = net(`https://${NOW}GetCapabilities`, { as: 'text', timeout: 15000, cache: 60 }), L = list = { at: Date.now(), p }; p.catch(() => { if (list === L) list = null; }); }
  return list.p;
};
const noaa = (name, how, type, every = 1, sharp = 256) => async () => {      // every: takes the newest, and of the others one in so many, the same ones after a refresh. sharp: pixels to a tile in the newest
  const L = `goes_${name}_imagery`, x = await listed(), at = x.indexOf(`<Name>${L}</Name>`), m = at > 0 && /<Dimension name="time"[^>]*>([^<]*)/.exec(x.slice(at));
  const T = (m ? m[1].split(',') : []).map(s => Date.parse(s)).filter(Boolean).reverse().filter((t, k) => !k || Math.round(t / 3e5) % every === 0).slice(0, most()).reverse(); if (!T.length) throw new Error('no pictures');
  return T.map((t, k) => { const px = k === T.length - 1 ? sharp : 256; return { t, url: `img://${NOW}GetMap&layers=${L}&styles=&format=image/${type}&transparent=${type === 'png'}&bgcolor=0x000000&crs=EPSG:3857&width=${px}&height=${px}&bbox={bbox-epsg-3857}&time=${isoUTC(t)}#${how}` }; });
};

/* ---------- colouring ---------- */
// The grey is a count that follows the heat a cloud top gives off. a and k were fitted against the temperatures in NOAA's own GOES-19 files.
const HEAT = { ir: { c: 14388 / 11.19, a: 2.196, k: 14632, top: 255 }, wv: { c: 14388 / 6.17, a: 7.402, k: 605420, top: 63 } };
const NIGHT = [[30, '#0a0e12'], [5, '#19222a'], [-10, '#3a4650'], [-25, '#76848f'], [-40, '#b3bfc8'], [-60, '#e6eef3'], [-88, '#ffffff']];
const BAR = {
  ir: { unit: '°C', ticks: [20, 0, -20, -40, -60, -80], stops: [[30, '#0b0e10'], [0, '#555d62'], [-20, '#979fa4'], [-32, '#d9dfe2'], [-32, '#83dcf2'], [-42, '#1a8fd8'], [-50, '#154da8'], [-50, '#16894c'], [-59, '#4be06a'], [-60, '#fbec3c'], [-66, '#fb9f20'], [-70, '#ec3526'], [-79, '#7d0a1e'], [-80, '#12060a'], [-88, '#f6f2fa']] },
  wv: { unit: '', ticks: [[-24.5, 'Dry'], [-43, 'Moist'], [-65, 'High cloud']], stops: [[-22, '#ffa940'], [-25, '#a85a18'], [-28.5, '#3f250f'], [-32, '#14181b'], [-38, '#5b6a75'], [-44, '#c3d0d9'], [-48, '#f4f9fc'], [-54, '#7cc6ff'], [-61, '#2b6fe0'], [-69, '#1fb25c'], [-78, '#0b5f2e']] },
};
const luts = {};
function lut(how) {                                               // grey level -> colour, as the bytes of a picture
  if (luts[how]) return luts[how]; const { c, a, k, top } = HEAT[how] || HEAT.ir, S = (BAR[how] ? BAR[how].stops : NIGHT).map(([t, h]) => [t, +('0x' + h.slice(1))]), out = new Uint32Array(256);
  for (let g = 0; g < 256; g++) {
    const t = c / Math.log(1 + k / Math.max((255 - g) * top / 255 - a, 1e-3)) - 273.15; let i = 1; while (i < S.length - 1 && t < S[i][0]) i++;
    const [p, x] = S[i - 1], [q, y] = S[i], f = p === q ? 1 : Math.min(1, Math.max(0, (t - p) / (q - p))), mix = s => Math.round((x >> s & 255) + ((y >> s & 255) - (x >> s & 255)) * f); out[g] = 255 << 24 | mix(0) << 16 | mix(8) << 8 | mix(16);
  }
  return luts[how] = out;
}
// Daylight fades towards sunrise and sunset. Dividing by the height of the sun keeps the picture evenly lit from one end of the country to the other,
// and where the sun is down the infrared picture takes over.
async function daylight(d, w, h, url) {
  const [x0, y0, x1, y1] = /bbox=([^&]*)/.exec(url)[1].split(',').map(Number), time = Date.parse(/time=([^&#]*)/.exec(url)[1]), n = time / 864e5 - 10957.5, g = (357.529 + .98560028 * n) * RAD, l = (280.459 + .98564736 * n + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g)) * RAD, e = 23.439 * RAD, dec = Math.asin(Math.sin(e) * Math.sin(l)), noon = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)) - (280.46062 + 360.98564737 * n) * RAD, E = 6378137;
  const tone = new Float32Array(256), C = new Float32Array(w); for (let k = 0; k < 256; k++) tone[k] = 245 * (k / 255) ** .825; for (let i = 0; i < w; i++) C[i] = Math.cos((x0 + (i + .5) / w * (x1 - x0)) / E - noon);
  const row = j => { const la = Math.atan(Math.sinh((y1 - (j + .5) / h * (y1 - y0)) / E)); return [Math.sin(la) * Math.sin(dec), Math.cos(la) * Math.cos(dec)]; };
  let N = null; if ([0, h - 1].some(j => { const [a, b] = row(j); return Math.min(a + b * C[0], a + b * C[w - 1]) < .07; })) {
    const r = await ask('https://' + url.replace('goes_visible', 'goes_longwave').replace('image/jpeg&transparent=false', 'image/png&transparent=true').replace(/(width|height)=\d+/g, '$1=256'), { cache: 7200 });
    if (!r.ok) throw new Error('HTTP ' + r.status); { const L = lut('night'); N = new Uint32Array((await pixels(await r.arrayBuffer(), w, h)).data.buffer); for (let k = 0; k < N.length; k++) N[k] = N[k] >>> 24 ? L[N[k] & 255] : 0; }
  }
  for (let j = 0, k = 0, p = 0; j < h; j++) {
    const [a, b] = row(j);
    for (let i = 0; i < w; i++, k += 4, p++) {
      const s = a + b * C[i], v = d[k], day = s <= -.03 ? 0 : s >= .07 ? 1 : (s + .03) * 10, y = Math.min(255, tone[v] / Math.sqrt((Math.max(s, 0) + .05) / 1.05));
      if (day === 1 || !N || !N[p]) { d[k] = d[k + 1] = d[k + 2] = y; d[k + 3] = v < 3 ? 0 : 255 * day; } else { const q = N[p]; d[k] = (q & 255) + (y - (q & 255)) * day; d[k + 1] = (q >> 8 & 255) + (y - (q >> 8 & 255)) * day; d[k + 2] = (q >> 16 & 255) + (y - (q >> 16 & 255)) * day; d[k + 3] = 255; }
    }
  }
}
export async function pixels(data, w, h) {
  const b = await createImageBitmap(new Blob([data]), { colorSpaceConversion: 'none' }), g = new OffscreenCanvas(w || b.width, h || b.height).getContext('2d', { willReadFrequently: true }); g.drawImage(b, 0, 0, g.canvas.width, g.canvas.height); b.close();
  return g.getImageData(0, 0, g.canvas.width, g.canvas.height);
}
export async function tint(data, url, how) {
  const im = await pixels(data);
  if (how === 'sun') await daylight(im.data, im.width, im.height, url);
  else { const L = lut(how), p = new Uint32Array(im.data.buffer); for (let k = 0; k < p.length; k++) p[k] = p[k] >>> 24 ? L[p[k] & 255] : 0; }
  return createImageBitmap(im);
}

const pic = (n, max, about, frames, o = {}) => ({ n, max, about, frames, long: n + ' satellite', say: (n === 'GeoColor' ? n : n.toLowerCase()) + ' satellite', every: 3e5, many: 24, ...o });
export const pictures = [
  pic('Visible', 8, 'The sharpest picture. Good for spotting overshooting tops and storm edges. After dark, infrared fills in', noaa('visible', 'sun', 'jpeg', 1, 512), { needsSun: true }),
  pic('GeoColor', 7, 'Close to what your eyes would see by day. At night, high cloud is white, low cloud and fog are blue, and city lights are gold. About an hour behind', nasa('GeoColor', 7), { sides: true }),
  pic('Infrared', 7, 'How cold the cloud tops are, day and night. The tallest storms are the coldest: yellow, red, then black and white', noaa('longwave', 'ir', 'png', 2), { bar: BAR.ir }),
  pic('Water vapor', 7, 'Moist air and dry air high up, which outlines the jet stream and dry slots', noaa('water_vapor', 'wv', 'png', 2), { bar: BAR.wv }),
  pic('Dust', 7, 'Blowing dust is bright pink, day and night. Thick cloud is dark red. About an hour behind', nasa('Dust', 7), { sides: true }),
];
