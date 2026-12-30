// The thinking of the tornado finder that needs neither map nor radar: following a spot from scan to scan, how sure to be of it, and what to say about it.
import { inverse, compass, MI, KT, FT, RAD } from './geo.js';

export const MIN = 6e4;
export const LEVELS = { 0: { n: '' }, .25: { n: 'Faint signs', c: '#bdb6a6' }, .5: { n: 'Weak signs', c: '#d9c9a0' }, 1: { n: 'Rotation', c: '#ffc233' }, 2: { n: 'Tornado likely', c: '#ff3b30' }, 3: { n: 'Tornado likely, debris seen', c: '#ff2fd0' } };
// From the score to a likelihood, from which likelihood on a spot is marked, and within how many metres of a surer one it is taken for the same storm's. Fitted on storms the network had not learned from (tools/tornado/).
// The same rotation means more where the Weather Service has a tornado warning out, and less where it has none: the people there see far more than one tilt of one radar. So there are three lines, for a spot inside of a tornado warning, for one outside, and by the radar alone where nobody knows. They were worked out one by one, and for the surest spots the one inside of warnings lies a little below that of the radar alone. There the higher one counts: a warning never speaks against a tornado.
export const FIT = { radar: { alone: [-.901, .684], then: [-.778, .437, .238] }, inside: { alone: [-.352, .537], then: [-.437, .395, .167] }, outside: { alone: [-1.542, .642], then: [-1.561, .457, .184] }, link: -4, faint: .05, weak: .1, watch: .2, likely: .5, one: 8e3 };
const sig = z => 1 / (1 + Math.exp(-z)), chance = (f, s, p) => sig(p ? f.then[0] + f.then[1] * s.z + f.then[2] * p.z : f.alone[0] + f.alone[1] * s.z);

// Debris is what the correlation coefficient shows when a tornado has picked something up: it drops right at the rotation, where the echo is still strong, and is high in the storm around it.
export const debris = s => s.cc !== null && s.cc < .8 && s.dbz >= 35 && s.low >= .4 && s.around > .93;

export const GAP = 12 * MIN; const REACH = 2500, FAST = 28;                      // metres, and metres a second: how far a spot may have moved since the scan before
// looks: [{ t, spots: [{ lat, lon, z: the score, warn: whether a tornado warning is out for the place, or null, … }] }], oldest first. Each spot learns where it was one scan before (back: [look, spot]), since when it has been followed, in how many scans,
// where it is going, how likely it is a tornado (q), how likely by the radar alone (own), and what to show it as (level). Where the scan before had no echo at the spot, because an old radar lost those rays, its score was low for that reason alone and does not count.
export function follow(looks) {
  looks.forEach((L, i) => {
    const P = looks[i - 1], dt = P ? (L.t - P.t) / 1e3 : 0, near = P && dt > 20 && dt * 1e3 <= GAP, R = REACH + FAST * dt, taken = new Set();
    for (const s of L.spots) {                                     // the surest first: each spot of the scan before is the past of one spot only
      let best = null; if (near) P.spots.forEach((p, k) => { if (taken.has(k) || p.z < FIT.link) return; const d = inverse(p.lat, p.lon, s.lat, s.lon).d, w = p.z - 2 * (d / R) ** 2; if (d < R && (!best || w > best.w)) best = { w, k, p }; });
      s.back = s.side = null; s.since = L.t; s.n = 1; if (best) { taken.add(best.k); s.back = [i - 1, best.k]; s.since = best.p.since; s.n = best.p.n + 1; }
      const p = best && best.p.dbz !== null && best.p; s.own = chance(FIT.radar, s, p); s.q = s.warn === true ? Math.max(s.own, chance(FIT.inside, s, p)) : s.warn === false ? chance(FIT.outside, s, p) : s.own; s.level = s.q >= FIT.likely ? debris(s) ? 3 : 2 : s.q >= FIT.watch ? 1 : s.q >= FIT.weak ? .5 : s.q >= FIT.faint ? .25 : 0;
    }
    const up = L.spots.filter(s => s.level).sort((a, b) => b.q - a.q), kept = []; for (const s of up) { const o = kept.find(o => inverse(o.lat, o.lon, s.lat, s.lon).d < FIT.one); if (o) { if (s.level === 3 && o.level < 3) { o.level = 3; o.side = s; } s.level = 0; } else kept.push(s); }      // one mark for each storm, and debris right beside it counts for it
  }); return looks;
}
// Where a spot has been: [[look, spot], …], the newest first.
export const track = (looks, L, s) => { const out = [[L, s]]; while (s.back) { L = looks[s.back[0]]; s = L.spots[s.back[1]]; out.push([L, s]); } return out; };
// How it moves, from up to 20 minutes of its track: { to: degrees, ms }, or null when that is too little to tell.
export function moving(T) {
  const [L, s] = T[0], old = T.filter(([K]) => L.t - K.t <= 20 * MIN).pop(), dt = (L.t - old[0].t) / 1e3; if (dt < 200) return null; const { d, az } = inverse(old[1].lat, old[1].lon, s.lat, s.lon); return { to: az, ms: d / dt };
}

// The two highest scores along its track in the last minutes. One look counts for every 4 minutes of the clock: a live radar goes through its lowest tilt up to four times a scan, but the tests had one look at each scan, and out of more looks the highest ones are higher.
const highest = (T, over, k) => { const now = T[0][0].t, had = new Set(); return T.filter(([L, s]) => { const q = Math.floor(L.t / (4 * MIN)); return now - L.t <= over && s[k] !== undefined && !had.has(q) && had.add(q); }).map(([, s]) => s[k]).sort((a, b) => b - a).slice(0, 2); };

// How strong it would be if it is a tornado. The trees give every spot a score for that (might). What counts is the mean of the two strongest scans of the last half hour, and it says two things:
// The wind: the highest one near the ground, as a radar truck next to the tornado would measure it, a short gust. The curve goes by 45 tornadoes that were measured like that and could be scored here, and by 77 more with their ratings (tools/tornado/wind.py). The natural logarithm of the miles per hour is wind[0] + wind[1] x + wind[2] x². spread: how far off it is, in the same measure. air: how much the air around the storm counts, and what it is like around a usual tornado. from: where the winds of EF0, 1, 2, 3, 4 and 5 begin.
// The rating: what a survey of the damage would say (mid). It mostly comes out lower than the wind, above all in open country, where there is little to be damaged. Four curves (slope, at) make the odds of each rating, and mid is the one in the middle of them. Of the 110 tornadoes of 2026 it was tested on, the real one was that one or the next, up or down, in 98%.
export const EF = { slope: 1.897, at: [.845, 3.35, 5.433, 7.714], over: 30 * MIN, wind: [4.54, .205, .0081], spread: .27, air: [.338, .768], from: [65, 86, 111, 136, 166, 201], mph: ['65 to 85', '86 to 110', '111 to 135', '136 to 165', '166 to 200', 'over 200'] };
const below = z => { const t = 1 / (1 + .2316419 * Math.abs(z)), p = Math.exp(-z * z / 2) * .3989423 * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; };      // how much of a bell curve lies below z
const five = v => Math.round(v / 5) * 5;
export const classOf = v => Math.max(0, EF.from.filter(a => v >= a).length - 1);
// x: the score. What comes out: { x, v: the wind in mph, lo, hi: 2 out of 3 lie between them, top: 1 out of 10 has more, c: the EF class of v, p: the odds of the winds of EF0 to EF5, mid: the rating a survey would give }
export function grade(x) {
  const [a, b, c] = EF.wind, m = a + b * x + c * x * x, up = EF.from.slice(1).map(v => 1 - below((Math.log(v) - m) / EF.spread)), v = five(Math.exp(m)), s = .967 * EF.spread;
  return { x, v, lo: five(Math.exp(m - s)), hi: five(Math.exp(m + s)), top: five(Math.exp(m + 1.282 * EF.spread)), c: classOf(v), p: [1, ...up].map((p, i) => p - (up[i] || 0)), mid: EF.at.filter(k => EF.slope * x >= k).length };
}
// air: what the air around the storm is made for (air.js), or null where that is not known. The same rotation goes with a stronger tornado where there is much energy and the wind changes a lot with height
export function strength(T, air = null) {
  const m = highest(T, EF.over, 'might'); return m.length ? { ...grade(m.reduce((a, b) => a + b) / m.length + (air === null ? 0 : EF.air[0] * (air - EF.air[1]))), air } : null;
}
export const airSaid = a => typeof a !== 'number' ? '' : `, and from the air around the storm, in which ${a < .4 ? 'strong tornadoes are rare' : a < 1 ? 'strong tornadoes are possible' : 'violent tornadoes are possible'}`;
export const rating = g => `EF${g.c} · ${g.v} mph`, ratingSaid = g => `about ${g.v} mph, EF${g.c}`;
const share = p => p < .005 ? '<1%' : Math.min(99, Math.round(p * 100)) + '%';
// The odds of the winds of each class, weak to violent, as bars. The one in the middle and those next to it stand out.
export const bars = (g, title, from) => `<h3 class="h">${title}: ${ratingSaid(g)}</h3><div class="meters ef" role="img" aria-label="${g.p.map((p, i) => `EF${i} ${share(p)}`).join(', ')}">${g.p.map((p, i) => `<div class="meter${Math.abs(i - g.c) > 1 ? ' faint' : ''}"><span>EF${i}<small>${EF.mph[i]} mph</small></span><i><u style="width:${Math.max(p * 100, .8)}%"></u></i><b class="num">${share(p)}</b></div>`).join('')}</div>
  <p class="small" style="margin:8px 0 6px">Half of such tornadoes have more than <b>${g.v} mph</b>, which is the wind of an EF${g.c}. 2 of 3 have their highest wind between <b>${g.lo} and ${g.hi} mph</b>, and ${g.top > 300 ? 'at least ' : ''}1 in 10 has more than <b>${Math.min(300, g.top)} mph</b>.${g.c < 5 && g.p.indexOf(Math.max(...g.p)) === 5 ? ' EF5 has the longest bar because it has no upper end.' : ''} A survey of the damage would probably say ${g.mid > 2 ? 'EF3 or stronger' : 'about EF' + g.mid}${g.mid < Math.min(3, g.c) ? ', because ratings mostly come out lower than the wind' : ''}.</p>
  <p class="mute small">A rough guess of the highest wind near the ground, from ${from}. It goes by tornadoes that radar trucks have measured. Weak tornadoes kill too, so take cover from any of them.</p>`;

// How wide it would be: the largest width of the path of its damage, as the official list would have it. More trees give every spot a score for that (wide). What counts is the mean of the two highest ones of the last 20 minutes. Three lines, a + b x, make of it the logarithm of the guess in the middle, and of the two ends of a range that holds 2 out of 3 (tools/tornado/size.py).
export const SIZE = { over: 20 * MIN, mid: [-1.0633, 1.1728], lo: [-.5599, .8806], hi: [.436, 1.0693] };
const even = v => { const s = v < 100 ? 10 : v < 500 ? 25 : v < 1000 ? 50 : 100; return Math.max(10, Math.round(v / s) * s); };      // no more exact than it is
export function size(T) {
  const m = highest(T, SIZE.over, 'wide'); if (!m.length) return null;
  const x = m.reduce((a, b) => a + b) / m.length, at = ([a, b]) => even(Math.exp(a + b * x)); return { yards: at(SIZE.mid), lo: at(SIZE.lo), hi: at(SIZE.hi) };
}
const mi = y => +(y / 1760).toFixed(1), miles = y => `${mi(y)} mile${mi(y) > 1 ? 's' : ''}`; export const across = y => y < 880 ? `${y} yards` : miles(y);      // half a mile is 880 yards
// The range in words, "200 yards to 1 mile", and short for the map, "200 yd–1 mi". One number alone would promise too much
export const span = ({ lo, hi }) => hi < 880 ? `${lo} to ${hi} yards` : lo < 880 ? `${lo} yards to ${miles(hi)}` : `${mi(lo)} to ${miles(hi)}`, sized = ({ lo, hi }) => (hi < 880 ? `${lo}–${hi} yd` : lo < 880 ? `${lo} yd–${mi(hi)} mi` : `${mi(lo)}–${mi(hi)} mi`) + ' wide';
// Beside something everybody knows: a football field is 100 yards long.
export const fields = y => { const n = y / 100; return n < .4 ? 'less than half the length of a football field' : n < .65 ? 'half the length of a football field' : n < .85 ? 'three quarters of the length of a football field' : n < 1.2 ? 'the length of a football field' : `the length of ${n < 5 ? Math.round(n * 2) / 2 : Math.round(n)} football fields`; };

const R = Math.round;
export const percent = s => Math.min(99, Math.max(1, Math.floor(s.q * 100 + 1e-6)));            // never rounded up: 50% is red, 49% is not
// What speaks for it and against it, in plain words: [[name, text], …]
export function facts(s, L, T, unit = 'mph') {
  const sp = v => `${R(v / (unit === 'mph' ? MI / 3600 : KT))} ${unit}`, F = [], m = moving(T);
  F.push(['Rotation', `Winds ${s.apart < MI / 2 ? 'less than half a mile' : (s.apart / MI).toFixed(1) + ' miles'} apart differ by ${sp(s.turn)}. That is a rotational velocity of ${sp(s.turn / 2)}`]);
  const own = debris(s) && s.q >= FIT.likely, near = s.side && !own; F.push(['Correlation', (s.cc === null ? L.cc ? 'Too little echo here to judge it' : 'This radar did not measure it yet, so the AI goes by the wind and the echo alone' : s.cc.toFixed(2) + ' at the lowest'
    + (own ? ', inside a strong echo. That is not rain or hail: debris is likely in the air' : near ? '' : s.cc < .8 ? `. That can be debris, but also big hail${s.dbz >= 35 ? '' : ' or a weak echo'}` : s.cc < .93 ? '. A little lower than rain. No clear sign of debris' : '. Only rain or hail, no debris to be seen'))
    + (near ? `. Right beside it, it drops to ${s.side.cc.toFixed(2)} inside a strong echo: debris is likely in the air` : '')]);
  F.push(['Echo', s.dbz === null ? 'None right there' : `Up to ${R(s.dbz)} dBZ around it`]);
  if (typeof s.warn === 'boolean') { const alone = percent({ q: s.own }), all = percent(s); F.push(['Warning', (s.warn ? 'Inside of a tornado warning by the Weather Service' : 'No tornado warning for this spot at that time') + (alone !== all ? `. By the radar alone it would be ${alone}%` : '')]); }
  F.push(['Seen', s.n > 1 ? { since: s.since, n: s.n } : 'In this scan only so far']); if (m) F.push(['Moving', m.ms < 2 ? 'Hardly at all' : `${compass(m.to)} at ${sp(m.ms)}`]);
  F.push(['Height', `The radar's beam is ${(Math.max(0, R(s.up / FT / 100)) * 100).toLocaleString('en-US')} ft higher here than at the radar${s.up > 1800 ? ', so it cannot see what goes on near the ground' : ''}`]); return F;
}
