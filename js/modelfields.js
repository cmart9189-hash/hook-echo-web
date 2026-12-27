// What the forecast maps can show: names, units, how the numbers are packed, and the colours.
// Stops are [value, r, g, b, alpha]; two stops at one value make a hard edge. The map and its key are painted from the same table.
import { KT, MI } from './geo.js';
import { settings } from './util.js';
import { table, TYPES } from './palettes.js';

// Steps of one colour each, all equally wide on the key however uneven the values are. Below the first value: nothing.
const steps = (...L) => {
  const S = L.flatMap(([v, ...c], i) => [[v, ...c], [L[i + 1] ? L[i + 1][0] : v * 1.25, ...c]]), none = [...L[0].slice(1, 4), 0]; S.unshift([0, ...none], [L[0][0], ...none]);
  return { stops: S, min: 0, max: S[S.length - 1][0], x: even([...new Set(S.map(s => s[0]))]) };
};
const even = E => v => { let i = 1; while (i < E.length - 1 && v >= E[i]) i++; const t = (v - E[i - 1]) / (E[i] - E[i - 1]); return i === 1 ? t * .3 : i - 1.7 + t; };

// One order of colours for every wind map: nothing, blue, teal, green, yellow, orange, red, magenta, white. top = the speed (kt) that is magenta.
// The green just before the yellow is a bluish one, as a yellowish one looks like the orange just after it to the colour-blind.
const AIR = [[.05, 70, 104, 146, 0], [.13, 64, 104, 160, .45], [.22, 44, 120, 200, .72], [.32, 24, 150, 184, .8], [.42, 24, 164, 98, .82], [.52, 100, 208, 136, .86],
  [.6, 255, 240, 110, .93], [.71, 255, 150, 30, .93], [.84, 236, 62, 40, .92], [1, 206, 24, 122, .92], [1.2, 232, 112, 240, .94], [1.5, 255, 232, 255, .96]];
const air = (top, ticks) => {
  const m = top * KT; return { unit: 'm/s', wind: true, dp: 0, pack: [100, 1], ticks, stops: AIR.map(([t, ...c]) => [t * m, ...c]), min: 0, max: 1.5 * m, x: v => v < m ? v : m + (v - m) * .6 };
};
// Shades that run from one to the other inside each ten degrees and jump at the next, so the tens can be counted.
const tens = (from, a, ...C) => C.flatMap(([p, q], i) => [[from + i * 10, ...p, a], [from + i * 10 + 9.9, ...q, a]]);

export const FIELDS = {
  refc: {
    n: 'Reflectivity', long: 'What the radar would show, about 3,000 feet up', unit: 'dBZ', dp: 0, min: -5, max: 75, ticks: [10, 20, 30, 40, 50, 60, 70], pack: [100, 4000],
    stops: [[-5, 92, 110, 122, 0], [2, 92, 110, 122, 0], ...table('REF').s.filter(s => s[0] >= 5)],
  },
  ptype: { n: 'Rain or snow', long: 'What is falling, and how hard', unit: 'mm/h', dp: 2, min: .06, max: 60, ticks: [], pack: [100, 1], x: v => Math.sqrt(Math.sqrt(Math.max(0, v))), stops: null },
  rain: {
    n: 'Rain total', long: 'Rain and melted snow since the forecast began', unit: 'in', dp: 2, pack: [1000, 1], ticks: [.1, .25, .5, 1, 2, 3, 4, 6, 10],
    ...steps([.01, 84, 108, 124, .5], [.1, 54, 96, 176, .78], [.25, 40, 146, 240, .84], [.5, 26, 170, 140, .84], [.75, 44, 196, 74, .86], [1, 146, 220, 58, .88], [1.5, 214, 236, 72, .9],
      [2, 255, 214, 50, .92], [3, 255, 146, 34, .92], [4, 236, 46, 36, .92], [6, 176, 12, 78, .92], [8, 198, 40, 196, .93], [10, 238, 122, 246, .94], [15, 255, 226, 255, .95]),
  },
  snow: {
    n: 'Snow total', long: 'New snow since the forecast began', unit: 'in', dp: 1, pack: [100, 1], ticks: [1, 2, 4, 6, 8, 12, 18, 24, 36],
    ...steps([.1, 104, 126, 144, .5], [1, 138, 196, 228, .78], [2, 80, 156, 238, .84], [4, 44, 84, 226, .86], [6, 255, 248, 168, .9], [8, 255, 204, 40, .92],
      [12, 250, 134, 24, .92], [18, 226, 36, 28, .92], [24, 142, 8, 44, .92], [36, 192, 130, 246, .93], [48, 246, 228, 255, .95]),
  },
  temp: {
    n: 'Temperature', long: 'Air temperature near the ground', unit: '°F', dp: 0, min: -50, max: 120, ticks: [-20, 0, 20, 32, 50, 70, 90, 110], pack: [100, 15000],
    stops: [[-60, 244, 232, 252, .86], [-30.1, 222, 170, 236, .86],
      ...tens(-30, .86, [[206, 132, 222], [186, 96, 208]], [[158, 74, 198], [138, 58, 190]], [[108, 54, 188], [92, 50, 186]], [[62, 60, 196], [50, 74, 208]], [[40, 100, 224], [48, 128, 234]]),
      [20, 76, 158, 240, .86], [29.9, 134, 200, 246, .86], [30, 176, 222, 250, .86], [31.9, 196, 232, 252, .86], [32, 14, 96, 100, .86], [39.9, 20, 118, 104, .86],      // pale blue to dark green: freezing
      ...tens(40, .86, [[32, 140, 88], [48, 160, 82]], [[96, 182, 72], [132, 200, 70]], [[182, 216, 72], [214, 226, 80]], [[252, 226, 76], [254, 206, 58]],
        [[254, 176, 46], [250, 148, 38]], [[240, 104, 32], [226, 72, 32]], [[196, 30, 38], [170, 16, 44]], [[132, 6, 52], [108, 4, 60]]), [120, 226, 110, 196, .9]],
  },
  dew: {
    n: 'Dew point', long: 'How humid it feels: 65 and up is sticky', unit: '°F', dp: 0, min: -10, max: 85, ticks: [0, 20, 40, 50, 60, 70, 80], pack: [100, 15000],
    stops: [[-40, 56, 42, 34, .82], [0, 78, 56, 42, .82], [20, 116, 82, 54, .82], [40, 184, 144, 96, .84], [49.9, 230, 212, 164, .84], [50, 178, 218, 136, .84], [59.9, 96, 192, 92, .84],
      [60, 46, 160, 72, .84], [69.9, 6, 102, 54, .86], [70, 20, 190, 196, .86], [74.9, 36, 146, 226, .86], [75, 62, 98, 232, .88], [80, 142, 66, 222, .9], [87, 240, 134, 240, .92]],
  },
  wind: { n: 'Wind', long: 'Wind speed near the ground', ...air(58, [10, 20, 30, 40, 50, 60, 80]) },
  gust: { n: 'Gusts', long: 'Strongest gusts near the ground', ...air(58, [10, 20, 30, 40, 50, 60, 80]) },
  cape: {
    n: 'CAPE', long: 'Fuel for thunderstorms', unit: 'J/kg', dp: 0, pack: [5, 1], ticks: [250, 500, 1000, 2000, 3000, 4000, 5000],
    ...steps([100, 84, 106, 122, .42], [250, 58, 104, 160, .7], [500, 34, 148, 190, .8], [1000, 48, 178, 96, .84], [1500, 206, 228, 76, .9], [2000, 255, 204, 52, .92],
      [2500, 255, 142, 36, .92], [3000, 232, 48, 36, .92], [4000, 178, 14, 88, .92], [5000, 214, 74, 226, .94], [6000, 255, 220, 255, .95]),
  },
  srh: {
    n: 'Low-level spin', long: 'Turning wind near the ground, which can make storms rotate', unit: 'm²/s²', dp: 0, pack: [10, 20000], ticks: [50, 100, 150, 200, 300, 400, 500],
    ...steps([50, 74, 104, 134, .5], [100, 38, 130, 200, .78], [150, 40, 176, 116, .84], [200, 255, 234, 84, .9],
      [300, 255, 150, 38, .92], [400, 232, 46, 38, .92], [500, 186, 20, 120, .92], [700, 240, 150, 250, .94]),
  },
  uh: {
    n: 'Rotating storms', long: 'The paths of storms that spin, hour by hour', unit: 'm²/s²', dp: 0, pack: [20, 1000], ticks: [25, 50, 75, 100, 150, 200, 300],
    ...steps([25, 60, 132, 206, .86], [50, 40, 214, 190, .92], [75, 255, 242, 100, .95], [100, 255, 164, 40, .95], [150, 244, 58, 40, .95], [200, 224, 36, 150, .96], [300, 255, 176, 255, .97]),
  },
  shear: { n: 'Shear', long: 'Wind change with height, which keeps storms going', ...air(75, [20, 30, 40, 50, 60, 80, 100]) },
  w850: { n: '850 mb wind', long: 'Wind about 5,000 feet above sea level. In the high West that is below the ground', ...air(85, [20, 30, 40, 50, 60, 80, 100]) },
  w500: { n: '500 mb wind', long: 'Wind about 18,000 feet above sea level', ...air(130, [30, 50, 70, 90, 110, 130, 160]) },
  w250: { n: 'Jet stream', long: 'Wind about 34,000 feet above sea level', ...air(170, [50, 75, 100, 125, 150, 175, 200]) },
  pres: {
    n: 'Pressure', long: 'Highs and lows, with a line every 4 mb', unit: 'hPa', dp: 0, min: 964, max: 1052, ticks: [970, 980, 990, 1000, 1010, 1020, 1030, 1040], pack: [200, -160000], line: 4,
    stops: [[950, 176, 40, 120, .8], [976, 198, 60, 80, .7], [996, 176, 98, 84, .5], [1012, 120, 118, 118, .22], [1022, 92, 122, 156, .36], [1036, 72, 128, 208, .6], [1056, 120, 170, 250, .8]],
  },
  cloud: {
    n: 'Clouds', long: 'How much of the sky is covered', unit: '%', dp: 0, min: 0, max: 100, ticks: [20, 40, 60, 80, 100], pack: [100, 1],
    stops: [[0, 150, 164, 172, 0], [10, 150, 164, 172, 0], [50, 150, 164, 172, .36], [100, 184, 196, 202, .82]],
  },
  pwat: {
    n: 'Moisture', long: 'All the water in the air overhead', unit: 'in', dp: 2, pack: [1000, 1], ticks: [.5, .75, 1, 1.25, 1.5, 1.75, 2, 2.5],
    ...steps([.5, 120, 98, 70, .5], [.75, 150, 146, 84, .7], [1, 122, 184, 86, .82], [1.25, 40, 158, 92, .84], [1.5, 24, 184, 190, .86],
      [1.75, 36, 124, 232, .87], [2, 72, 66, 214, .88], [2.25, 154, 56, 206, .9], [2.5, 238, 96, 200, .92], [3, 255, 220, 244, .94]),
  },
};

// What falls, by mm/h of water: dim is light, bright is heavy. Nothing below .1. The radar has the same colors.
export const KINDS = [null, ...TYPES.slice(1, 5).map(({ n, say, c }) => ({ n, say, stops: [.06, .099, .1, 1, 5, 20, 60].map((v, i) => [v, ...c[Math.max(0, i - 2)], [0, 0, .66, .82, .9, .93, .95][i]]) }))];
FIELDS.ptype.stops = KINDS[1].stops;
for (const [id, F] of Object.entries(FIELDS)) { F.id = id; F.smooth = true; F.wind = !!F.wind; F.line = F.line || null; F.fmt = (v, kind) => fmt(id, v, kind); }

export const N = 1024;
const line = v => v, cache = {};
export const along = (id, v) => { const F = FIELDS[id], x = F.x || line, a = x(F.min); return Math.min(1, Math.max(0, (x(v) - a) / (x(F.max) - a))); };       // 0..1, where a value sits on its key
export function fieldLut(id, kind = 0) {                          // N RGBA texels, straight alpha. For ptype, kind 1 to 4 (0 gives rain)
  const k = id + kind; if (cache[k]) return cache[k];
  const F = FIELDS[id], S = id === 'ptype' && KINDS[kind] ? KINDS[kind].stops : F.stops, x = F.x || line, a = x(F.min), b = x(F.max), P = S.map(s => (x(s[0]) - a) / (b - a)), L = new Uint8Array(N * 4);
  for (let i = 0, j = 0; i < N; i++) {
    const p = (i + .5) / N; while (j < S.length - 1 && P[j + 1] <= p) j++;
    const s = S[j], e = S[Math.min(j + 1, S.length - 1)], t = P[j] > p ? 0 : e === s ? 0 : (p - P[j]) / (P[j + 1] - P[j]);
    for (let c = 0; c < 4; c++) L[i * 4 + c] = Math.round((s[c + 1] + (e[c + 1] - s[c + 1]) * t) * (c === 3 ? 255 : 1));
  }
  return cache[k] = L;
}

// Speeds are kept in m/s and shown in the unit picked in the settings.
const per = () => settings.radarWind === 'mph' ? MI / 3600 : KT;
export const unit = id => FIELDS[id].wind ? settings.radarWind : id === 'pres' ? 'mb' : id === 'ptype' ? 'in/h' : FIELDS[id].unit;          // as people see it; 1 hPa is 1 mb

// A value the way it is read out: '62 °F', '0.35 in', '45 kt', 'Light snow, 0.04 in/h'.
export function fmt(id, v, kind) {
  const F = FIELDS[id], u = unit(id), whole = x => (Math.round(x) || 0).toLocaleString('en-US'); if (!Number.isFinite(v)) return '';
  if (id === 'ptype') {
    if (kind === 0 || v < .1) return 'Dry'; const [a, b] = kind === 4 ? [1, 2.5] : [2.5, 7.6], r = v / 25.4;
    return `${v < a ? 'Light' : v < b ? 'Moderate' : 'Heavy'} ${kind ? KINDS[kind].say : 'rain or snow'}, ${r < .01 ? 'under 0.01' : r.toFixed(2)} ${u}`;
  }
  if (id === 'refc') return v < 2 ? 'No echo' : whole(v) + ' ' + u;
  if (id === 'cape') return whole(Math.round(v / 10) * 10) + ' ' + u;
  if (id === 'cloud') return whole(v) + '%'; if (id === 'pres') return v.toFixed(0) + ' ' + u;
  if (F.dp) return (v < .5 / 10 ** F.dp ? '0' : v.toFixed(v < 10 ? F.dp : F.dp - 1)) + ' ' + u;
  return whole(F.wind ? v / per() : v) + ' ' + u;
}

const strips = {};
function strip(id, kind) {                                        // a colour table as a picture one pixel high
  const k = id + kind; if (strips[k]) return strips[k]; const c = strips[k] = document.createElement('canvas'); c.width = N; c.height = 1;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(fieldLut(id, kind)), N, 1), 0, 0); return c;
}
// The key for the deck, laid out like the radar's: a bar 10 px high with the numbers under it. g is already scaled to CSS pixels.
export function drawKey(g, w, id) {
  const F = FIELDS[id], u = unit(id), kinds = id === 'ptype' ? [1, 2, 3, 4] : [0], q = w / kinds.length;
  g.clearRect(0, 0, w, 30); g.font = '500 13px "Barlow Condensed"'; g.textBaseline = 'alphabetic';
  g.save(); g.beginPath(); g.roundRect(0, 0, w, 10, 5); g.clip(); g.fillStyle = '#ffffff12'; g.fillRect(0, 0, w, 10);
  kinds.forEach((k, i) => g.drawImage(strip(id, k), i * q, 0, q, 10)); g.restore(); g.fillStyle = '#a9b8b6';
  if (id === 'ptype') { g.textAlign = 'left'; kinds.forEach((k, i) => g.fillText(KINDS[k].n, i * q + 1, 26)); return; }
  g.textAlign = 'right'; g.fillStyle = '#eef3f1'; g.fillText(u, w, 26); const end = w - g.measureText(u).width - 14; g.textAlign = 'center'; g.fillStyle = '#a9b8b6';
  const L = F.ticks.map(t => { const s = String(t).replace(/^0\./, '.'); return { s, x: along(id, F.wind ? t * per() : t) * w, h: g.measureText(s).width / 2 }; }).filter(q => q.x > 6 && q.x < end), near = (a, b) => b.x - b.h - a.x - a.h < 6;
  for (let i = L.length - 1; i > 0; i--) if (near(L[i - 1], L[i])) L.splice(i === 1 ? 1 : i - 1, 1);                      // numbers that would touch: one of them goes
  for (const q of L) g.fillText(q.s, q.x, 26);
}
