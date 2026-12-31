// Colour tables. Stops are [value, r, g, b, alpha]; two stops at one value make a hard edge.
import { KT, MI } from './geo.js';
import { settings } from './util.js';

const k = KT;
const P = {
  REF: { min: -32, max: 80, unit: 'dBZ', dp: 1, ticks: [10, 20, 30, 40, 50, 60, 70], s: [
    [-32, 96, 108, 118, 0], [-6, 96, 108, 118, .12], [5, 92, 110, 122, .55], [12, 74, 128, 146, .9], [19.9, 58, 158, 152, 1],
    [20, 92, 220, 92, 1], [27, 32, 176, 46, 1], [34.9, 8, 98, 26, 1], [35, 255, 238, 74, 1], [44.9, 222, 156, 14, 1],
    [45, 255, 142, 24, 1], [49.9, 232, 92, 8, 1], [50, 255, 40, 32, 1], [59.9, 138, 0, 14, 1], [60, 255, 78, 228, 1], [64.9, 178, 30, 178, 1],
    [65, 164, 92, 246, 1], [69.9, 112, 54, 190, 1], [70, 244, 244, 255, 1], [80, 170, 255, 255, 1]] },
  VEL: { min: -75, max: 75, wind: true, dp: 0, ticks: [-100, -60, -30, 0, 30, 60, 100], s: [
    [-146 * k, 196, 176, 255, 1], [-110 * k, 98, 92, 255, 1], [-80 * k, 22, 140, 255, 1], [-60 * k, 0, 222, 255, 1], [-46 * k, 40, 255, 190, 1], [-32 * k, 0, 226, 60, 1],
    [-12 * k, 4, 118, 34, 1], [-3 * k, 52, 92, 62, .92], [0, 116, 116, 116, .85], [3 * k, 104, 58, 60, .92], [12 * k, 124, 10, 22, 1],
    [32 * k, 226, 22, 32, 1], [46 * k, 255, 84, 54, 1], [60 * k, 255, 160, 48, 1], [80 * k, 255, 226, 80, 1], [110 * k, 255, 178, 214, 1], [146 * k, 255, 244, 250, 1]] },
  ROT: { min: -20, max: 25, unit: '×10⁻³/s', dp: 1, ticks: [-10, 0, 5, 10, 15, 20], s: [
    [-20, 210, 236, 255, 1], [-12, 60, 150, 255, 1], [-7, 28, 74, 160, .95], [-3.5, 26, 44, 80, .5], [-2, 30, 40, 50, 0], [2, 40, 36, 30, 0],
    [3.5, 92, 78, 30, .5], [6, 226, 190, 40, 1], [9, 255, 122, 20, 1], [13, 255, 26, 40, 1], [18, 255, 70, 220, 1], [25, 255, 255, 255, 1]] },
  CC: { min: 0.2, max: 1.06, unit: '', dp: 2, ticks: [0.4, 0.6, 0.8, 0.9, 1], s: [
    [0.2, 26, 32, 74, 1], [0.45, 46, 74, 168, 1], [0.65, 44, 150, 226, 1], [0.75, 60, 214, 208, 1], [0.8, 84, 226, 96, 1], [0.87, 226, 232, 60, 1],
    [0.93, 250, 156, 34, 1], [0.96, 226, 60, 32, 1], [0.985, 148, 20, 46, 1], [1.0, 108, 16, 60, 1], [1.02, 216, 150, 196, 1], [1.06, 250, 236, 246, 1]] },
  ZDR: { min: -4, max: 8, unit: 'dB', dp: 1, ticks: [-2, 0, 1, 2, 3, 4, 6], s: [
    [-4, 236, 236, 240, 1], [-1.5, 128, 130, 140, 1], [-0.2, 48, 52, 62, 1], [0, 26, 52, 122, 1], [0.6, 34, 128, 214, 1], [1.2, 40, 208, 190, 1], [1.8, 62, 204, 62, 1],
    [2.5, 238, 230, 60, 1], [3.3, 252, 150, 32, 1], [4.2, 232, 36, 36, 1], [5.2, 232, 60, 190, 1], [8, 255, 236, 252, 1]] },
  SW: { min: 0, max: 20, wind: true, dp: 0, ticks: [5, 10, 15, 20, 30], s: [
    [0, 34, 42, 46, .8], [3 * k, 70, 86, 92, 1], [8 * k, 40, 150, 90, 1], [13 * k, 236, 220, 60, 1], [19 * k, 250, 128, 30, 1], [26 * k, 226, 30, 40, 1], [34 * k, 240, 90, 220, 1], [40 * k, 255, 255, 255, 1]] },
};
P.SRV = P.VEL;
// The echo tops, in thousands of feet, in about the colors that the Weather Service has for them: blue up to 20,000 feet, green to 35,000, yellow at 40,000, red from 50,000 on.
P.TOP = { min: 0, max: 70, unit: 'thousand ft', brief: 'kft', dp: 0, ticks: [10, 20, 30, 40, 50, 60], s: [
  [0, 58, 68, 96, .7], [5, 62, 88, 156, .9], [10, 74, 140, 204, 1], [15, 84, 196, 214, 1], [19.9, 104, 222, 190, 1], [20, 60, 208, 72, 1], [27, 24, 164, 40, 1], [34, 40, 116, 24, 1], [37, 150, 166, 20, 1], [40, 255, 222, 40, 1],
  [45, 255, 168, 24, 1], [49.9, 255, 116, 16, 1], [50, 248, 30, 30, 1], [59.9, 150, 0, 24, 1], [60, 255, 96, 232, 1], [65, 176, 92, 246, 1], [70, 246, 240, 255, 1]] };
// The speed of the wind on the national map, in the colors that the forecast maps have for the wind at 5,000 feet (air() in modelfields.js). There a calm is clear, here it is a dim blue: it says that the radars see it.
P.WIND = { min: 0, max: 127 * k, wind: true, dp: 0, ticks: [20, 40, 60, 80, 100, 120], s: [
  [0, 58, 78, 108, .5], [11 * k, 64, 104, 160, .62], [19 * k, 44, 120, 200, .76], [27 * k, 24, 150, 184, .82], [36 * k, 24, 164, 98, .84], [44 * k, 100, 208, 136, .88], [51 * k, 255, 240, 110, .93],
  [60 * k, 255, 150, 30, .93], [71 * k, 236, 62, 40, .92], [85 * k, 206, 24, 122, .92], [102 * k, 232, 112, 240, .94], [127 * k, 255, 232, 255, .96]] };

// What falls. Each kind has a colour of its own, from dim for weak to bright for strong; at: the dBZ those five shades stand for. The four of the
// weather stay apart for colour-blind eyes too, rain and ice above all. The forecast maps use the same (modelfields.js). The first is for echoes of which it is not known yet.
export const TYPES = [
  { n: 'Unknown', say: 'not known yet', at: [5, 20, 35, 50, 65], c: [[70, 80, 84], [104, 116, 120], [144, 156, 160], [188, 198, 202], [232, 238, 240]] },
  { n: 'Rain', say: 'rain', at: [5, 20, 35, 46, 57], c: [[24, 102, 76], [30, 146, 106], [138, 234, 80], [255, 238, 82], [255, 254, 200]] },
  { n: 'Mix', say: 'wintry mix', at: [5, 17, 28, 38, 48], c: [[100, 28, 80], [158, 42, 140], [206, 66, 172], [236, 110, 196], [250, 168, 230]] },
  { n: 'Ice', say: 'freezing rain or sleet', at: [5, 14, 24, 34, 46], c: [[176, 74, 20], [212, 88, 24], [240, 112, 42], [248, 160, 100], [252, 208, 182]] },
  { n: 'Snow', say: 'snow', at: [1, 12, 22, 31, 40], c: [[46, 94, 160], [60, 134, 232], [124, 190, 255], [195, 229, 255], [240, 248, 255]] },
  { n: 'Hail', say: 'hail', at: [46, 51, 56, 62, 68], c: [[124, 0, 26], [176, 0, 36], [226, 6, 57], [255, 78, 102], [255, 174, 188]] },
];
P.TYPE = { min: -12, max: 78, unit: 'dBZ', dp: 0, ticks: [], rows: TYPES.map(({ at, c }) => at.map((v, i) => [v, ...c[i]])), s: [] };
// Weak echoes fade out, as in reflectivity. Snow is hardly ever a strong echo, so it is let through a little earlier.
const seen = (k, v) => { const d = k === 4 ? 6 : 0; return v < -10 - d ? 0 : v < 5 - d ? (v + 10 + d) / 15 * .6 : v < 18 - d ? .6 + (v - 5 + d) / 13 * .4 : 1; };

export const PRODUCTS = [
  { id: 'REF', name: 'Reflectivity', short: 'Reflectivity', m: 'REF' },
  { id: 'TYPE', name: 'Precipitation type', short: 'Precip type', m: 'TYPE' },
  { id: 'VEL', name: 'Velocity', short: 'Velocity', m: 'VEL' },
  { id: 'SRV', name: 'Storm-relative velocity', short: 'Storm-relative', m: 'VEL' },
  { id: 'ROT', name: 'Rotation', short: 'Rotation', m: 'ROT' },
  { id: 'TOP', name: 'Echo tops', short: 'Echo tops', m: 'TOP' },
  { id: 'CC', name: 'Correlation coefficient', short: 'Correlation', m: 'RHO' },
  { id: 'ZDR', name: 'Differential reflectivity', short: 'ZDR', m: 'ZDR' },
  { id: 'SW', name: 'Spectrum width', short: 'Spec. width', m: 'SW' },
];
export const product = id => PRODUCTS.find(p => p.id === id);

export const N = 2048;
const cache = {};
export function lut(id) {                                         // N RGBA texels across min..max, for TYPE a row of them for each kind
  if (cache[id]) return cache[id];
  const p = P[id], R = p.rows || [p.s], out = new Uint8Array(N * 4 * R.length);
  R.forEach((s, r) => {
    for (let i = 0, o = r * N * 4; i < N; i++, o += 4) {
      const v = p.min + (i + 0.5) / N * (p.max - p.min);
      let a = s[0], b = s[s.length - 1];
      if (v <= a[0]) b = a; else if (v >= b[0]) a = b;
      else for (let j = 1; j < s.length; j++) if (v < s[j][0]) { a = s[j - 1]; b = s[j]; break; }
      const t = b[0] > a[0] ? (v - a[0]) / (b[0] - a[0]) : 0;
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(a[c + 1] + (b[c + 1] - a[c + 1]) * t);
      out[o + 3] = Math.round(255 * (p.rows ? seen(r, v) : a[4] + (b[4] - a[4]) * t));
    }
  });
  return cache[id] = out;
}
export const table = id => P[id];
export const windUnit = () => settings.radarWind;
export const conv = (id, v) => P[id].wind ? v / (settings.radarWind === 'mph' ? MI / 3600 : KT) : v;
export const unconv = (id, v) => P[id].wind ? v * (settings.radarWind === 'mph' ? MI / 3600 : KT) : v;
export const unit = id => P[id].wind ? settings.radarWind : P[id].unit;
export const show = (id, v) => { if (id === 'TOP') return `${(Math.round(v) * 1000).toLocaleString()} ft`; const p = P[id], x = conv(id, v); return (x > 0 && p.min < 0 && p.unit !== 'dBZ' && !p.wind ? '+' : '') + x.toFixed(p.dp) + (unit(id) ? ' ' + unit(id) : ''); };
export const reads = (id, q) => (q.over ? 'Over ' : '') + show(id, q.v);      // q: what sample() in radarlayer.js has read. over: the highest tilt still sees the echo, so that its top is somewhere above that
export function colorAt(id, v) { const p = P[id], i = Math.max(0, Math.min(N - 1, Math.floor((v - p.min) / (p.max - p.min) * N))), L = lut(id); return [L[i * 4], L[i * 4 + 1], L[i * 4 + 2], L[i * 4 + 3]]; }
