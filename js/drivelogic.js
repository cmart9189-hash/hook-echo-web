// What matters to somebody on the road: which warning, storm or heavy rain is here, on the way or coming closer, and when to say so.
// No page and no map in here, so that test/drive.mjs can run it in Node.
import { inverse, dest, inPoly, MI, KT, RAD } from './geo.js';

const MIN = 6e4, SHORT = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], LONG = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
const POLY = /^(Tornado|Extreme Wind|Severe Thunderstorm|Flash Flood|Dust Storm|Snow Squall) Warning$/;      // the warnings that come with an outline of their own
const eighth = az => Math.round(((az % 360) + 360) % 360 / 45) % 8;
const round = m => { const x = m / MI; return x < 20 ? Math.round(x) : Math.round(x / 5) * 5; };
export const miles = m => round(m) < 1 ? 'under 1 mi' : round(m) + ' mi';
const about = m => round(m) < 1 ? 'under 1 mi' : 'about ' + miles(m), roughly = m => round(m) < 1 ? 'less than a mile' : 'about ' + spoken(m);
const spoken = m => round(m) < 1 ? 'less than a mile' : round(m) === 1 ? '1 mile' : round(m) + ' miles';

// Distance to an outline and the direction of its nearest point. 0 inside.
export function near(lat, lon, g) {
  if (inPoly(lon, lat, g)) return { d: 0, az: 0 };
  const k = Math.cos(lat * RAD) * 111195, m = 111195; let d = 1e12, az = 0;
  const ring = r => { for (let i = 1; i < r.length; i++) { const x1 = (r[i - 1][0] - lon) * k, y1 = (r[i - 1][1] - lat) * m, dx = (r[i][0] - lon) * k - x1, dy = (r[i][1] - lat) * m - y1, t = Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / (dx * dx + dy * dy || 1))), x = x1 + t * dx, y = y1 + t * dy, q = Math.hypot(x, y); if (q < d) { d = q; az = (Math.atan2(x, y) / RAD + 360) % 360; } } };
  const walk = q => typeof q[0][0] === 'number' ? ring(q) : q.forEach(walk); (g.type === 'GeometryCollection' ? g.geometries : [g]).forEach(q => walk(q.coordinates));
  return { d, az };
}

const BOX = new WeakMap(), box = g => { let b = BOX.get(g); if (!b) { BOX.set(g, b = [180, 90, -180, -90]); const walk = q => { if (typeof q[0] !== 'number') return q.forEach(walk); b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); }; (g.type === 'GeometryCollection' ? g.geometries : [g]).forEach(q => walk(q.coordinates)); } return b; };

// How the car moves, from its last fixes [{ lat, lon, t, mps, az }]. A single fix jumps about, so this looks at the way made in the last minute or so.
export function moving(trail) {
  const b = trail[trail.length - 1]; if (!b) return { v: 0, course: null };
  const back = s => { for (let i = trail.length - 2; i >= 0; i--) if (b.t - trail[i].t >= s * 1000) return trail[i]; return trail[0]; };
  const a = back(25), dt = (b.t - a.t) / 1000, r = dt > 3 ? inverse(a.lat, a.lon, b.lat, b.lon) : { d: 0, az: 0 };
  const v = b.mps !== null && b.mps !== undefined && b.mps >= 0 ? b.mps : dt > 3 ? r.d / dt : 0; if (v > 70) return { v: 0, course: null };      // a jump, no drive
  if (v < 3) return { v: v < 1 ? 0 : v, course: null };
  const c = back(90), far = inverse(c.lat, c.lon, b.lat, b.lon), own = b.az !== null && b.az !== undefined && b.az >= 0 ? b.az : r.d > 60 ? r.az : null, long = far.d > 400 ? far.az : own; if (own === null) return { v, course: null };
  // The road bends: half where the car points now, half where it has been heading. After a real turn only what it does now counts.
  const x = ((long - own + 540) % 360) - 180; return { v, course: (own + (Math.abs(x) < 50 ? x / 2 : 0) + 360) % 360 };
}

// The radar follows dozens of cells. These are the ones a driver should know of.
const turning = c => !!c.tvs || !!c.meso && (parseInt(c.mesoRank) || 5) >= 5;
export const strong = c => turning(c) || c.size >= 1 || c.dbz >= 50 && c.vil >= 20;

const grave = a => a.rank >= 90;                                    // tornado, extreme wind, flash flood emergency, destructive storm
const title = a => a.rank >= 100 ? 'Tornado emergency' : a.event === 'Tornado Warning' && a.rank >= 98 ? 'Very dangerous tornado warning' : a.rank === 94 ? 'Flash flood emergency' : a.rank === 90 ? 'Destructive storm warning' : a.event[0] + a.event.slice(1).toLowerCase();

// Everything worth knowing, the most important first.
//   kind   here, ahead, near (warnings with an outline), storm, rain, area (watches and warnings for whole counties)
//   level  3 act now, 2 serious, 1 good to know, 0 only for the screen
// inside: the warnings the car was in a moment ago. A road along the edge of one is no way out of it.
// way: with directions on, where the car will be, as [lon, lat, seconds from now, metres from here]. Without them it is taken to go straight on.
export function look({ now, pos, v = 0, course = null, warnings = [], mine = [], cells = [], drift = null, echo = null, age = 0, inside = [], way = null }) {
  const F = [], soon = now + 60 * MIN, go = way ? true : v >= 4 && course !== null, along = way && track(way, pos), cw = way ? along.pace : go ? [v * Math.sin(course * RAD), v * Math.cos(course * RAD)] : [0, 0], had = new Set();
  for (const a of warnings) try {                                  // one that cannot be measured must not take the others with it
    if (!a.geom || a.end <= now || !POLY.test(a.event)) continue; const key = a.key || a.id, g = grave(a), { d, az } = near(pos.lat, pos.lon, a.geom), f = { key, a, d, az, now, rank: a.rank, end: a.end };
    if (d === 0 || d < MI && inside.includes(key)) { had.add(key); F.push({ ...f, kind: 'here', level: g ? 3 : 2 }); continue; }
    let hits = 0, first = 1e9, run = 0;
    if (way) { const [x0, y0, x1, y1] = box(a.geom), q = along.dense.find(q => q[0] >= x0 && q[0] <= x1 && q[1] >= y0 && q[1] <= y1 && inPoly(q[0], q[1], a.geom)); if (q) { hits = 2; first = q[2]; run = q[3]; } }
    if (d > 70 * MI && !hits) continue;
    if (!way && go && d < v * 2400) for (const turn of [0, -8, 8, -16, 16]) for (let t = 30; t <= 2400; t += 30) { const p = dest(pos.lat, pos.lon, course + turn, v * t); if (inPoly(p[0], p[1], a.geom)) { hits++; first = Math.min(first, t); break; } }
    if (hits > 1 && now + first * 1000 < a.end + 5 * MIN) F.push({ ...f, kind: 'ahead', way: !!way, d: way ? run : v * first, t: now + first * 1000, level: g ? first < 2400 ? 3 : 2 : first < 1500 ? 2 : 1 });
    else if (d < (g ? 40 : 20) * MI) F.push({ ...f, kind: 'near', level: g ? d < 15 * MI ? 2 : 1 : d < 8 * MI ? 1 : 0 });
  } catch (e) { console.error(e); }
  for (const a of mine) { const key = a.key || a.id; if (a.end <= now || a.from > soon || had.has(key)) continue; had.add(key);      // what begins tomorrow is not for the road today
    const p = POLY.test(a.event); F.push({ key, a, d: 0, az: 0, now, from: a.from > now ? a.from : 0, rank: a.rank, end: a.end, kind: p ? 'here' : 'area', level: p ? grave(a) ? 3 : 2 : /Warning|Watch/.test(a.event) ? 1 : 0 }); }

  const C = [];
  for (const c of cells) {
    const spin = turning(c), hail = c.size >= 1; if (!strong(c) || now - c.t > 20 * MIN) continue;
    const known = c.kt > 0, both = [!known && drift && drift.kt > 3 ? drift : c, !known && drift && drift.kt > 3 && c].filter(Boolean).map(m => {      // new in the radar's table, often the old storm under a new name: no movement of its own yet. It may go with the others or stand still
    const mps = m.kt > 3 ? m.kt * KT : 0, to = (m.from || 0) + 180, p = dest(c.lat, c.lon, to, mps * Math.max(0, now - c.t) / 1000), { d, az } = inverse(pos.lat, pos.lon, p[1], p[0]); if (d > 100 * MI) return null;
    // Both move, the storm along its track and the car along the road. When are they closest, and how close is that?
    const x = d * Math.sin(az * RAD), y = d * Math.cos(az * RAD), wx = mps * Math.sin(to * RAD) - cw[0], wy = mps * Math.cos(to * RAD) - cw[1], ex = mps * Math.sin(to * RAD), ey = mps * Math.cos(to * RAD), pass = (a, b) => { const W = a * a + b * b, s = W > 4 ? -(x * a + y * b) / W : 0; return [s, s > 0 ? Math.hypot(x + a * s, y + b * s) : d]; };
    let [s, miss] = way ? along.meet(x, y, ex, ey, d) : pass(wx, wy), goes = go; if (way && v < 1 && !(s > 0 && s < 3600 && miss < 5 * MI)) { const q = pass(ex, ey); if (q[0] > 0 && q[0] < 3600 && q[1] < 5 * MI) { [s, miss] = q; goes = false; } }      // at a gas station the route is still on, but the car may stay there: then what comes here counts as well
    const here = d < 4 * MI, comes = !here && s > 0 && s < (goes && !way ? 2400 : 3600) && miss < 5 * MI;
    return { key: 'storm', id: c.id, c, lat: p[1], lon: p[0], mps, go: goes, spin, hail, d, az, known, kt: c.kt, to, here, comes, miss, t: now + s * 1000, soon: here ? 0 : comes ? s : 1e5 + d, kind: 'storm', rank: spin ? here || comes ? 92 : 60 : hail ? 40 : 30, level: spin && (here || comes && s < 2700 || d < 10 * MI) ? 2 : here || comes ? 1 : 0 };
    }).filter(Boolean).sort((a, b) => b.level - a.level || a.soon - b.soon); if (both[0]) C.push(both[0]);
  }
  C.sort((a, b) => b.level - a.level || a.soon - b.soon); if (C[0]) F.push(C[0]);

  // Heavy rain on the way, both moving again. Looked at every 500 metres of the rain, and three times in a row counts.
  const rain = (along, go, cw) => {
    const u = drift && drift.kt > 3 ? [-Math.sin(drift.from * RAD) * drift.kt * KT, -Math.cos(drift.from * RAD) * drift.kt * KT] : [0, 0], against = (a, b) => Math.hypot(a - u[0], b - u[1]), sp = against(...cw), at = (s, turn) => { const c = Math.cos(turn * RAD), q = Math.sin(turn * RAD), k = cw[0] * c + cw[1] * q, l = cw[1] * c - cw[0] * q, T = s, [X, Y] = along ? along.at(s, turn / 8) : [k * T, l * T], p = dest(pos.lat, pos.lon, Math.atan2(X - u[0] * (T + age), Y - u[1] * (T + age)) / RAD, Math.hypot(X - u[0] * (T + age), Y - u[1] * (T + age))); return echo(p[1], p[0]); };
    const heavy = s => { const L = (go ? [0, -6, 6] : [0]).map(t => at(s, t)).filter(x => x !== null && x >= 40); return L.length > (go ? 1 : 0) ? Math.max(...L) : 0; }, step = s => along ? 500 / Math.max(8, against(...along.speed(s))) : sp > 2 ? 500 / sp : 0, more = s => along ? s <= 2700 && along.run(s) < 9e4 : sp > 2 ? s <= 2700 && s * sp < 9e4 : s < 1; let run = 0, from = null, top = 0, to = null;
    for (let s = 0; more(s); s += step(s) || 1) { const z = heavy(s); if (z) { run++; top = Math.max(top, z); if (run === 1 && from === null) from = s; } else { if (from !== null && run >= 3) { to = s; break; } run = 0; from = null; top = 0; } }
    return from !== null && (run >= 3 || !step(0) && run) ? { key: 'rain', kind: 'rain', here: from < 1, top, go, way: !!along, d: along ? along.run(from) : go ? v * from : 0, t: now + from * 1000, left: to !== null && go ? along ? along.run(to) - along.run(from) : v * (to - from) : null, rank: 20, level: from >= 1 && from < 1500 ? 1 : 0 } : null;
  };
  const wet = echo && (rain(along, go, cw) || way && v < 1 && rain(null, false, [0, 0])); if (wet) F.push(wet);      // at a gas station also what comes there
  const place = { here: 60, ahead: 30, storm: 20, near: 0, area: 5, rain: 0 }; for (const f of F) f.score = f.level * 1000 + f.rank * 3 + place[f.kind] - Math.min(30, f.d / 8000);
  F.on = new Set([...warnings, ...mine].filter(a => a.end > now).map(a => a.key || a.id)); return F.sort((a, b) => b.score - a.score);      // on: whatever is still in effect, however far away
}
// The car's way as a track in metres east and north of where it is now, second by second.
function track(way, pos) {
  const kx = Math.cos(pos.lat * RAD) * 111195, T = way.map(q => [(q[0] - pos.lon) * kx, (q[1] - pos.lat) * 111195, q[2], q[3]]), last = T[T.length - 1], dense = [];
  way.forEach((q, i) => { const b = way[i + 1]; for (let k = 0; k < (b ? 2 : 1); k++) dense.push(k ? q.map((x, n) => (x + b[n]) / 2) : q); });      // the points are half a mile apart, an outline can be narrow
  const find = s => { let a = 0, b = T.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (T[m][2] <= s) a = m; else b = m; } const A = T[a], B = T[b], f = B[2] > A[2] ? Math.max(0, Math.min(1, (s - A[2]) / (B[2] - A[2]))) : 0; return A.map((x, n) => x + (B[n] - x) * f); };
  const near = find(600), t = Math.max(1, near[2]);
  return {
    dense, pace: [near[0] / t, near[1] / t], run: s => find(s)[3], speed: s => { const p = find(s), q = find(s + 20); return [(q[0] - p[0]) / 20, (q[1] - p[1]) / 20]; },
    at: (s, side) => { const p = find(s), q = find(s + 60), L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [p[0] + (q[1] - p[1]) / L * side * 1500, p[1] - (q[0] - p[0]) / L * side * 1500]; },      // side: a mile to the left or right of the road
    meet: (x, y, ex, ey, d) => { let best = d, when = 0; for (let s = 0; s <= Math.min(5400, last[2] + 3600); s += 60) { const p = find(s), m = Math.hypot(x + ex * s - p[0], y + ey * s - p[1]); if (m < best - 50) { best = m; when = s; } if (when && best < 5 * MI && s - when > 900) break; } return [when, best]; },
  };
}
export const none = F => F.some(f => f.kind === 'near') ? 'No warning right here' : 'No warnings near you';      // for when nothing in F is above level 0

/* ---------- in words ---------- */
const hazards = (a, loud) => { const L = (a.tags || []).filter(t => /mph wind|in hail/.test(t)); return loud ? L.map(t => t.replace(/ mph wind/, ' mile per hour wind').replace(/^([\d.]+) in hail/, (m, n) => `hail up to ${+n} inch${+n === 1 ? '' : 'es'}`)).join(' and ') : L.join(', '); };
const sure = a => (a.hot || []).some(h => /confirmed/i.test(h)) || /OBSERVED/.test((a.tags || []).join());
const stormy = f => f.spin ? 'Rotating storm' : f.hail ? 'Hail storm' : 'Strong storm', five = t => Math.round(t / (5 * MIN)) * 5 * MIN;

// "until 7:30 PM", with the day once that is more than half a day off.
const till = (f, clock, day) => { const e = f.a.end, h = (e - f.now) / 36e5; return f.a.loose ? 'until further notice' : 'until ' + (h > 144 ? clock(e, 'md') : (h > 12 ? clock(e, day) + ' ' : '') + clock(e)); };

// For the screen: a headline and a line under it. clock(ms) writes a time.
export function card(f, clock) {
  const a = f.a, end = a && till(f, clock, 'wd'), dir = SHORT[eighth(f.az || 0)];
  if (f.kind === 'here') return { head: title(a) + ' here', sub: [end, sure(a) && 'tornado confirmed', hazards(a)].filter(Boolean).join(' · ') };
  if (f.kind === 'ahead') return { head: title(a) + ' ahead', sub: [`${f.way ? 'on your route, ' : ''}in ${about(f.d)}`, end].join(' · ') };
  if (f.kind === 'near') return { head: title(a), sub: [`${miles(f.d)} ${dir} of you`, end].join(' · ') };
  if (f.kind === 'area') return { head: title(a), sub: f.from ? `here from ${clock(f.from)}` : 'here ' + end };
  if (f.kind === 'storm') { const m = f.kt > 3 ? `moving ${SHORT[eighth(f.to)]} at ${Math.round(f.kt * 1.15078)} mph` : f.known ? 'hardly moving' : f.comes ? '' : 'movement not known yet'; return { head: f.here ? stormy(f) + ' here' : `${stormy(f)} ${miles(f.d)} ${dir}`, sub: [m, f.comes && `${f.go ? 'you could meet it' : 'here'} about ${clock(five(f.t))}`].filter(Boolean).join(' · ') }; }
  const r = f.top >= 52 ? 'Very heavy rain' : 'Heavy rain'; return f.here ? { head: r + ' here', sub: f.left ? `for ${about(f.left)} more` : '' } : f.go ? { head: r + ' ahead', sub: `in ${about(f.d)}` } : { head: r + ' coming', sub: `here about ${clock(five(f.t))}` };
}

// One line of some forty letters for the screen of the car: what, how far, when.
export function brief(f, clock) {
  const a = f.a, name = a && title(a).replace('Severe thunderstorm', 'Severe storm'), dir = SHORT[eighth(f.az || 0)];
  if (f.kind === 'ahead') return `${name} in ${miles(f.d)}`;
  if (f.kind === 'near') return `${name} ${miles(f.d)} ${dir}`;
  if (a) return f.from ? `${name} here from ${clock(f.from)}` : `${name} here ${till(f, clock, 'wd')}`;
  if (f.kind === 'storm') return f.here ? stormy(f) + ' here' : `${stormy(f)} ${miles(f.d)} ${dir}${f.comes ? `, ${f.go ? 'near you' : 'here'} ${clock(five(f.t))}` : ''}`;
  return card(f, clock).head.replace(' ahead', '') + (f.here ? '' : f.go ? ` in ${miles(f.d)}` : ` ${clock(five(f.t))}`);
}

// Out loud. Short, the most important word first.
export function words(f, clock) {
  const a = f.a, end = a && till(f, clock, 'weekday'), dir = LONG[eighth(f.az || 0)];
  if (f.kind === 'here') {
    const act = a.event === 'Tornado Warning' ? 'Get into a sturdy building now.' : a.event === 'Extreme Wind Warning' ? 'Take cover now.' : /Flood/.test(a.event) ? 'Never drive into water on the road.' : a.event === 'Dust Storm Warning' ? 'If you cannot see, pull off the road and stop.' : a.event === 'Snow Squall Warning' ? 'Expect sudden whiteouts and ice.' : grave(a) ? 'Get into a sturdy building.' : '';
    return [`${title(a)} here, ${end}.`, sure(a) && 'A tornado is confirmed.', a.event === 'Severe Thunderstorm Warning' && hazards(a, 1) && `Expect ${hazards(a, 1)}.`, act].filter(Boolean).join(' ');
  }
  if (f.kind === 'ahead') return `${title(a)} ${f.way ? 'on your route' : 'ahead'}, in ${roughly(f.d)}, ${end}.${grave(a) ? ' Do not drive into it.' : ''}`;
  if (f.kind === 'near') return `${title(a)}, ${spoken(f.d)} ${dir} of you, ${end}.`;
  if (f.kind === 'area') return f.from ? `${title(a)} here from ${clock(f.from)}.` : `${title(a)} here, ${end}.`;
  if (f.kind === 'storm') { const m = f.kt > 3 ? `, moving ${LONG[eighth(f.to)]} at ${Math.round(f.kt * 1.15078)} miles per hour` : f.known ? ', hardly moving' : ''; return f.here ? `${stormy(f)} right here${m}.` : `${stormy(f)} ${spoken(f.d)} ${dir}${m}.${f.comes ? ` ${f.go ? 'You could meet it' : 'It could reach you'} about ${clock(five(f.t))}.` : ''}`; }
  const r = f.top >= 52 ? 'Very heavy rain' : 'Heavy rain'; return f.here ? `${r} here${f.left ? `, for ${roughly(f.left)} more` : ''}.` : f.go ? `${r} ahead, in ${roughly(f.d)}.` : `${r} coming, about ${clock(five(f.t))}.`;
}

// Decides what is new enough to be said. Every warning is said once when it is near, once when it is ahead and once when it is here, and again if it gets worse.
const STAGE = { area: 3, near: 1, ahead: 2, here: 3 }, grade = f => f.level < 2 ? 1 : f.here ? 4 : f.comes ? 3 : 2, wet = a => /Flood/.test(a.event), tag = f => f.key + f.kind + (f.kind === 'storm' ? f.id : '');      // grade: how bad a storm is, from one that may bring hail to a rotating one right here
export class Voice {
  constructor() { this.said = new Map(); this.first = new Map(); this.inside = new Map(); this.storms = []; this.last = 0; }
  mark(f, now) {
    this.said.set(f.key, { stage: STAGE[f.kind] || 1, rank: f.rank, t: now }); this.last = now; if (f.kind !== 'storm') return;
    let s = this.known(f, now); if (!s) this.storms.push(s = {}); Object.assign(s, { t: now, g: Math.max(grade(f), now - s.t < 12 * MIN ? s.g : 0) }); this.follow(s, f, now); this.storms = this.storms.filter(s => now - s.t < 40 * MIN);
  }
  follow(s, f, now) { Object.assign(s, { id: f.id, lat: f.lat, lon: f.lon, to: f.to, mps: f.mps, at: now }); }
  // The storm that was spoken of before, if this is the same one. The radar gives them new names now and then, so what counts is whether it is about where that one would be by now.
  known(f, now) { let best = null, d = 1e12; for (const s of this.storms) { const p = dest(s.lat, s.lon, s.to, s.mps * (now - s.at) / 1000), q = inverse(p[1], p[0], f.lat, f.lon).d; if (q < (s.id === f.id ? 25 : 7) * MI && q < d) { d = q; best = s; } } return best; }
  // On the way in: the two most important things, or that there is nothing. Whatever else is serious comes a little later, the rest is only on the screen.
  open(F, now, clock) {
    const L = F.filter((f, i) => f.level || !i).slice(0, 2); for (const f of F) { if (f.level === 1 || f.level && L.includes(f)) this.mark(f, now); if (f.kind === 'here') this.inside.set(f.key, f.a); }
    return { level: L[0] ? L[0].level : 0, text: L.length ? [L[0].level ? '' : none(F) + '.', ...L.map(f => words(f, clock))].filter(Boolean).join(' ') : none(F) + '.' };
  }
  // late: no newer warnings come in at the moment.
  next(F, now, clock, late = false) {
    const out = [], left = [];
    for (const [k, a] of this.inside) if (!F.some(f => f.key === k && f.kind === 'here')) { this.inside.delete(k); this.said.set(k, { stage: 1, rank: a.rank, t: now, out: true }); if (grave(a) && !F.some(f => f.kind === 'here' && f.level > 2 && wet(f.a) === wet(a))) left.push({ k, a }); }      // nothing that sounds like an all-clear while another one like it is on here
    if (left.length) {                                             // and never without what is still out there
      const { k, a } = left.sort((x, y) => y.a.rank - x.a.rank)[0], gone = now >= a.end - MIN || !F.on.has(k), rest = F.find(f => f.level > 1 && !left.some(l => l.k === f.key));
      out.push({ level: rest ? rest.level : 1, text: (gone && late ? `The ${title(a).toLowerCase()} here was to end now, but newer warnings are not loading.` : gone ? `The ${title(a).toLowerCase()} here has ended.` : `You are out of the ${title(a).toLowerCase()} area.`) + (rest ? ' ' + words(rest, clock) : '') }); if (rest) this.mark(rest, now);
    }
    for (const f of F) {
      if (f.kind === 'here') this.inside.set(f.key, f.a); if (!f.level) continue; const s = this.said.get(f.key), urgent = f.kind === 'here' && f.level > 1;
      if (f.kind === 'storm') {                                    // the same storm once in a while, or when it gets worse. Another one that is dangerous at once
        const k = this.known(f, now), any = s ? now - s.t : 1e9; if (k) this.follow(k, f, now); if (!(k ? now - k.t > 12 * MIN || grade(f) > k.g && any > MIN : any > (f.level > 1 ? 1 : 12) * MIN)) continue;
      }
      else if (f.kind === 'rain') { if (s && now - s.t < 15 * MIN || f.t - now < 90e3) continue; }
      else if (s && f.rank <= s.rank && (STAGE[f.kind] <= s.stage || s.out && f.kind === 'ahead' && now - s.t < 2 * MIN)) continue;      // out: the road may lead back into it
      if (!urgent) {                                               // a bend in the road or one odd fix is no reason to speak
        const id = tag(f); if (!this.first.has(id)) this.first.set(id, now); if (now - this.first.get(id) < 9000 || out.length > 1 || now - this.last < 20e3 && !out.length) continue;
      }
      if (out.length > 2) break; this.mark(f, now); out.push({ level: f.level, text: words(f, clock) });
    }
    for (const [id, t] of this.first) if (now - t > 2 * MIN || !F.some(f => tag(f) === id)) this.first.delete(id);
    return out;
  }
}
