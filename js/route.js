// The way to a place: reads what the route services answer, follows the car along it, and knows which turn comes next and when to say it.
// No page and no map in here, so that test/route.mjs can run it in Node.
import { MI, RAD, inverse, dest } from './geo.js';

const M = 111195, FT = .3048, wrap = x => ((x % 360) + 540) % 360 - 180;      // metres in a degree of latitude; an angle between -180 and 180
export const FAST = 22, TOWN = 12;                                // metres a second: about 50 and 27 mph

/* ---------- lines ---------- */
export function unfold(s, digits = 6) {                          // an encoded line -> [[lon, lat], ...]
  const k = 10 ** digits, P = []; let i = 0, la = 0, lo = 0;
  const next = () => { let r = 0, sh = 0, b; do { b = s.charCodeAt(i++) - 63; r += (b & 31) * 2 ** sh; sh += 5; } while (b >= 32); return r % 2 ? -(r + 1) / 2 : r / 2; };
  while (i < s.length) { la += next(); lo += next(); P.push([lo / k, la / k]); } return P;
}
export function folded(P, digits = 6) {                          // and back
  const k = 10 ** digits; let la = 0, lo = 0, s = '';
  const put = v => { let n = v < 0 ? -2 * v - 1 : 2 * v; while (n >= 32) { s += String.fromCharCode((n % 32 | 32) + 63); n = Math.floor(n / 32); } s += String.fromCharCode(n + 63); };
  for (const [x, y] of P) { const a = Math.round(y * k), b = Math.round(x * k); put(a - la); put(b - lo); la = a; lo = b; } return s;
}
export function lengths(P) { const at = new Float64Array(P.length); for (let i = 1; i < P.length; i++) at[i] = at[i - 1] + Math.hypot((P[i][0] - P[i - 1][0]) * M * Math.cos((P[i][1] + P[i - 1][1]) / 2 * RAD), (P[i][1] - P[i - 1][1]) * M); return at; }

/* ---------- what to ask, and what comes back ---------- */
// from: { lat, lon, az } with az only while the car moves: the way then starts in that direction, and not with a U-turn.
export const URLS = {
  valhalla: (from, to, more = 0) => 'https://valhalla1.openstreetmap.de/route?json=' + encodeURIComponent(JSON.stringify({ locations: [{ lat: +from.lat.toFixed(6), lon: +from.lon.toFixed(6), ...(from.az !== null && from.az !== undefined ? { heading: Math.round(from.az) % 360, heading_tolerance: 60 } : {}) }, { lat: +to.lat.toFixed(6), lon: +to.lon.toFixed(6) }], costing: 'auto', units: 'miles', language: 'en-US', ...(more ? { alternates: more } : {}) })),
  osrm: (from, to) => `https://router.project-osrm.org/route/v1/driving/${from.lon.toFixed(6)},${from.lat.toFixed(6)};${to.lon.toFixed(6)},${to.lat.toFixed(6)}?steps=true&overview=full&geometries=polyline6${from.az !== null && from.az !== undefined ? `&bearings=${Math.round(from.az) % 360},60;` : ''}`,
};
const plate = s => String(s).replace(/^I (?=\d)/, 'I-').replace(/^US (?=\d)/, 'US-').trim();      // I 70 -> I-70, as on the shield
const uniq = L => [...new Set(L.filter(Boolean).map(plate))].filter((x, i, A) => !A.some(y => y.startsWith(x + ' '))), names = L => uniq(L || []).slice(0, 2).join(' / ');
const KIND = { 1: 'start', 2: 'start', 3: 'start', 4: 'end', 5: 'end', 6: 'end', 7: 'on', 8: 'on', 9: 'slight-r', 10: 'turn-r', 11: 'sharp-r', 12: 'back-r', 13: 'back-l', 14: 'sharp-l', 15: 'turn-l', 16: 'slight-l', 17: 'on', 18: 'exit-r', 19: 'exit-l', 20: 'exit-r', 21: 'exit-l', 22: 'on', 23: 'exit-r', 24: 'exit-l', 25: 'merge', 26: 'round', 27: 'round', 28: 'ferry', 29: 'on', 37: 'merge', 38: 'merge' };
const bare = s => String(s || '').replace(/\s+/g, ' ').trim(), flow = s => bare(s).replace(/( Then(?: in [^,]{1,30},|, in [^,]{1,30},)?) ([A-Z])(?=[a-z])/g, (m, a, b) => a + ' ' + b.toLowerCase());      // Then, in 500 feet, Turn right
// The text of a turn, for the eye. The service puts up to four names into it with a slash between them, and a slash may also be part of a name: two are enough, written as on the shields.
const signs = s => s.replace(/\bI (?=\d)/g, 'I-').replace(/\bUS (?=\d)/g, 'US-');
function tidy(m, g) {
  let s = bare(m.instruction).replace(/\.$/, '').replace(/\. Continue .*$/, '');
  for (const L of [m.begin_street_names, m.street_names, ...['exit_branch_elements', 'exit_toward_elements', 'exit_name_elements'].map(k => (g[k] || []).map(e => e.text))]) for (let n = Math.min(4, (L || []).length); n > 1; n--) { const j = bare(L.slice(0, n).join('/')); if (s.includes(j)) { s = s.replace(j, () => names(L.slice(0, n))); break; } }
  s = s.replace(/ toward ((?:(?! \/ ).)+\/(?:(?! \/ ).)+)$/, (m, L) => ' toward ' + names(L.split('/')));      // the names of a roundabout stand only in the text
  return signs(s).replace(/(\b[A-Z]{1,2}[- ]\d+\b)(.*) toward \1$/, '$1$2');
}
// For the car's title, which has room for some forty letters: one name for a road, the number if it has one.
export function brisk(line) {
  const one = L => { const N = L.split(' / '); return N.find(n => /^(I|US)-\d/.test(n)) || N[0]; };
  let s = line.replace(/^Enter the roundabout and take the (\d+\w+) exit/, 'Roundabout, $1 exit').replace(/^(Leave|Exit) the roundabout (?=onto|toward)/, 'Exit ').replace(/^Take the exit on the (left|right) toward/, 'Exit $1 toward').replace(/^Take the ramp on the (left|right) toward/, 'Ramp on the $1 toward').replace(/ (onto|on|take|toward|the) ((?:(?! toward | ramp$| exit\b| on the ).)+)/g, (m, w, L) => L.includes(' / ') ? ` ${w} ${one(L)}` : m);
  if (s.length > 40 && / toward /.test(s) && /exit \d|\d\w\w exit| the \S.* exit| onto | stay on | to take /.test(s.split(' toward ')[0])) s = s.split(' toward ')[0]; return s.length > 40 ? s.replace(/ on the (left|right)$/, ', $1') : s;
}
const clean = s => bare(s).replace(/^In [^,]{1,40}, (\w)/, (m, c) => c.toUpperCase());      // the distance is said here, as it is at that moment

// steps: { at: metres from the start, k: which arrow, n: which exit of a roundabout, out: leaving one, road: where it leads, to: the town on the sign, now / soon: said right there / before it, on: said after it, secs: from here to the next one, both: now has the next one in it }
export function fromValhalla(j) {
  const read = t => {
    if (!t || t.status || !t.legs || !t.legs.length) throw new Error('no way'); const P = [], steps = []; let end = 0;
    t.legs.forEach((leg, l) => {
      const Q = unfold(leg.shape), base = P.length ? P.length - 1 : 0; P.push(...(P.length ? Q.slice(1) : Q));
      leg.maneuvers.forEach(m => {
        const g = m.sign || {}, S = k => names((g[k] || []).map(e => e.text)), num = S('exit_number_elements'), k = KIND[m.type] || 'on', own = names(m.begin_street_names) || names(m.street_names), last = k === 'end';
        const road = last ? '' : [num && `Exit ${num}`, S('exit_branch_elements') || !num && own].filter(Boolean).join(' · ') || own;
        steps.push({ i: base + m.begin_shape_index, k, n: m.type === 26 ? m.roundabout_exit_count || 0 : 0, out: m.type === 27, road, to: S('exit_toward_elements'), line: tidy(m, g), now: flow(m.verbal_pre_transition_instruction || m.instruction), soon: clean(m.verbal_transition_alert_instruction || m.instruction), on: bare(m.verbal_post_transition_instruction), both: !!m.verbal_multi_cue, secs: m.time || 0, street: names(m.street_names), len: (m.length || 0) * MI });
      }); end = l;
    });
    steps.forEach((s, n) => { const o = steps[n + 1]; if (s.k === 'round' && !s.out && !s.road && o && o.out) { s.road = o.road; s.to = s.to || o.to; } });      // which road it is stands only where the roundabout is left
    return finish({ by: 'valhalla', shape: folded(P), steps, toll: !!(t.summary && t.summary.has_toll) }, P, end);
  };
  if (!j || !j.trip) throw new Error('no way'); return [read(j.trip), ...(j.alternates || []).map(a => { try { return read(a.trip); } catch { return null; } }).filter(Boolean)];
}

const SIDE = m => /left/.test(m) ? 'l' : 'r', TH = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
export function fromOsrm(j) {                                    // this service only says what kind of turn it is, so the words are made here
  const r = j && j.code === 'Ok' && j.routes && j.routes[0]; if (!r) throw new Error('no way'); const P = unfold(r.geometry), steps = [], at = lengths(P); let d = 0; const all = r.legs.reduce((s, l) => s + l.steps.reduce((x, q) => x + q.distance, 0), 0) || 1;
  for (const leg of r.legs) for (const q of leg.steps) {
    const m = q.maneuver, t = m.type, mod = m.modifier || '', s = SIDE(mod), side = s === 'l' ? 'left' : 'right', ref = uniq(bare(q.ref).split(/;\s*/)), own = uniq([q.name]), exit = bare(q.exits).split(/;\s*/)[0], toward = bare(q.destinations).replace(/^[^:]*:\s*/, '').split(/,\s*/).slice(0, 2).map(plate).join(' / ');
    const on = names(ref.some(n => /^I-\d/.test(n)) ? ref : [...own, ...ref]), sign = names([...bare(q.destinations).includes(':') ? bare(q.destinations).split(':')[0].split(/,\s*/) : [], ...ref]), onto = on ? ` onto ${on}` : toward ? ` toward ${toward}` : '';
    let k = 'on', line = '', soon = '', out = false, n = 0, road = on; const ahead = !mod || /^(straight|uturn)$/.test(mod), by = ahead ? '' : ` on the ${side}`;
    if (t === 'depart') { k = 'start'; line = `Drive ${['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round((m.bearing_after || 0) / 45) % 8]}${on ? ` on ${on}` : ''}`; }
    else if (t === 'arrive') { k = 'end'; road = ''; line = ahead ? 'You have arrived at your destination' : `Your destination is on the ${side}`; soon = ahead ? 'You will arrive at your destination' : `Your destination will be on the ${side}`; }
    else if (/^(roundabout|rotary)$/.test(t)) { k = 'round'; n = m.exit || 0; line = `Enter the roundabout${n ? ` and take the ${TH(n)} exit` : ''}${onto}`; }
    else if (/^exit (roundabout|rotary)$/.test(t)) { k = 'round'; out = true; line = `Leave the roundabout${onto}`; }
    else if (t === 'off ramp') { k = ahead ? 'on' : 'exit-' + s; road = [exit && `Exit ${exit}`, sign || !exit && on].filter(Boolean).join(' · ') || toward; line = `Take ${exit ? `exit ${exit}` : 'the exit'}${by}${toward ? ` toward ${toward}` : exit ? '' : onto}`; }
    else if (t === 'on ramp') { k = ahead ? 'on' : 'exit-' + s; road = sign || toward || on; line = `Take the ramp${by}${sign ? ` onto ${sign}` : toward ? ` toward ${toward}` : onto}`; }
    else if (mod === 'uturn') { k = 'back-l'; line = `Make a U-turn${onto}`; }
    else if (t === 'fork') { k = 'exit-' + s; road = on || sign || toward; line = `Keep ${ahead ? 'straight' : side}${onto}`; if (ahead) k = 'on'; }
    else if (t === 'merge') { k = 'merge'; line = `Merge${onto}`; }
    else if (mod === 'straight' || t === 'new name' || !mod) line = `Continue${onto}`;
    else { const w = /slight/.test(mod) ? 'slight' : /sharp/.test(mod) ? 'sharp' : 'turn'; k = `${w}-${s}`; line = `${w === 'turn' ? 'Turn ' : w === 'slight' ? 'Bear ' : 'Turn sharp '}${side}${onto}`; }
    const plain = /^(new name|notification|use lane)$/.test(t) || t === 'continue' && mod === 'straight'; const step = { x: d / all, k, n, out, road, to: toward, line, now: line + '.', soon: (soon || line) + '.', on: '', both: false, secs: q.duration, street: on, len: q.distance }; d += q.distance;
    if (plain && steps.length) { const o = steps[steps.length - 1]; o.secs += step.secs; o.len += step.len; } else steps.push(step);      // the road only changes its name
  }
  const L = at[at.length - 1]; let i = 0; for (const s of steps) { const want = s.x * L; while (i < at.length - 1 && Math.abs(at[i + 1] - want) <= Math.abs(at[i] - want)) i++; s.i = s.k === 'end' ? P.length - 1 : i; delete s.x; }
  for (let n = 1; n < steps.length; n++) { const a = steps[n - 1], b = steps[n]; if (a.secs < 13 && !b.out && !(a.k === 'round' && !a.out) && !/^(on|merge|start)$/.test(b.k)) { const w = b.k === 'end' ? b.soon : b.line + '.'; a.now = `${a.line}. Then ${w[0].toLowerCase()}${w.slice(1)}`; a.both = true; } }      // two turns close together
  for (const s of steps) if (s.k !== 'end' && s.len > 3200) s.on = `Continue${s.street ? ` on ${s.street}` : ''} for ${far(s.len)}.`;
  return [finish({ by: 'osrm', shape: r.geometry, steps }, P)];
}

function finish(r, P) {
  if (P.length < 2 || !r.steps.length) throw new Error('no way'); const at = lengths(P); r.d = at[at.length - 1]; for (const s of r.steps) { s.i = Math.max(0, Math.min(P.length - 1, s.i)); s.at = at[s.i]; s.line = s.line || 'Continue'; s.now = s.now || s.line + '.'; s.soon = s.soon || s.now; }
  const end = r.steps[r.steps.length - 1]; if (end.k !== 'end') r.steps.push({ i: P.length - 1, at: r.d, k: 'end', n: 0, out: false, road: '', to: '', line: 'You have arrived at your destination', now: 'You have arrived at your destination.', soon: 'You will arrive at your destination.', on: '', both: false, secs: 0, street: '', len: 0 }); else { end.i = P.length - 1; end.at = r.d; }
  r.t = r.steps.reduce((s, q) => s + q.secs, 0); r.via = via(r.steps); return r;
}
// A car on the move is asked for from a little ahead of where it is, or the first turn would be behind it by the time the answer is there. The way then gets the piece from the car to there put in front.
export const AHEAD = 7;                                          // seconds. Time for the answer, for saying it, and for braking
const has = q => q && q.az !== null && q.az !== undefined && q.az >= 0;
export function ahead(p, v, az, trail = []) {
  if (!(v > 3) || az === null || az === undefined) return null; const o = trail.find(q => p.t - q.t < 3500), rate = has(o) && has(p) && p.t - o.t > 900 ? wrap(p.az - o.az) * 1000 / (p.t - o.t) : 0;      // degrees a second: on a ramp the road ahead is not straight ahead
  const secs = Math.min(AHEAD, 100 / v, 40 / Math.max(1, Math.abs(rate))), bend = rate * secs, q = dest(p.lat, p.lon, az + bend / 2, v * secs); return { lat: q[1], lon: q[0], az: (az + bend + 360) % 360 };
}
export function led(r, p, v, az) {
  const P = unfold(r.shape), { d, az: way } = inverse(p.lat, p.lon, P[0][1], P[0][0]); if (d < 5 || d > 170 || Math.abs(wrap(way - az)) > 40) return r;      // it starts somewhere else, or behind the car
  const secs = d / Math.max(3, v), steps = r.steps.map((s, n) => n ? { ...s, i: s.i + 1, at: s.at + d } : { ...s, secs: s.secs + secs, len: s.len + d }); return { ...r, shape: folded([[p.lon, p.lat], ...P]), steps, d: r.d + d, t: r.t + secs };
}
// Both services take the nearest road, however far that is from the place: a lake, or open country. Then the way must not end with "You have arrived".
export function short(r, to, name) {
  const P = unfold(r.shape), e = P[P.length - 1], gap = inverse(e[1], e[0], to.lat, to.lon).d; if (gap < 1000) return r; const q = r.steps[r.steps.length - 1];
  return { ...r, gap, steps: [...r.steps.slice(0, -1), { ...q, line: 'The road ends here', now: `This is as near as the road goes. ${name} is ${far(gap)} away.`, soon: `The way ends, ${far(gap)} from ${name}.` }] };
}
// The road this way is known by: the one most of it runs on.
function via(steps) { const L = new Map(); for (const s of steps) { const n = (s.street || '').split(' / ').sort((a, b) => /\d/.test(b) - /\d/.test(a))[0]; if (n) L.set(n.replace(/ (North|South|East|West)(bound)?$/, ''), (L.get(n.replace(/ (North|South|East|West)(bound)?$/, '')) || 0) + s.len); } const best = [...L].sort((a, b) => b[1] - a[1])[0]; return best ? best[0] : ''; }

/* ---------- distances and times in words ---------- */
export const brief = m => m < 290 ? Math.max(0, Math.round(m / FT / 50) * 50) + ' ft' : m < 9.95 * MI ? (m / MI).toFixed(1) + ' mi' : Math.round(m / MI) + ' mi';
export function far(m) {                                         // out loud
  const x = m / MI, f = m / FT; if (f < 950) return Math.max(50, f < 500 ? Math.round(f / 50) * 50 : Math.round(f / 100) * 100) + ' feet';
  if (x < .37) return 'a quarter mile'; if (x < .62) return 'a half mile'; if (x < .88) return 'three quarters of a mile'; if (x < 1.25) return '1 mile'; if (x < 1.75) return 'one and a half miles'; return Math.round(x) + ' miles';
}
export const span = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
export const spoken = s => { const m = Math.max(1, Math.round(s / 60)), h = Math.floor(m / 60), k = m % 60, w = (n, u) => `${n} ${u}${n === 1 ? '' : 's'}`; return [h && w(h, 'hour'), (k || !h) && w(k, 'minute')].filter(Boolean).join(' and '); };

/* ---------- following it ---------- */
// One way being driven. fix() for every position, then: s metres done, next the coming step, d metres to it, left / secs to the end, lost once the car is really somewhere else.
// to: the place itself { lat, lon }. The way ends on a road, and the place may stand back from it.
export class Guide {
  constructor(r, to = null) {
    this.r = r; this.P = unfold(r.shape); this.at = lengths(this.P); this.all = this.at[this.at.length - 1]; this.s = 0; this.i = Math.min(1, r.steps.length - 1); this.met = this.lost = this.done = this.beside = this.loose = this.park = false; this.t = 0; this.away = this.go = this.fork = this.spot = null; this.held = false; this.told = new Map(); this.after = -1; this.took = 1; this.slow = this.stood = this.side = this.long = this.off = 0;
    const e = this.P[this.P.length - 1]; this.to = to || { lat: e[1], lon: e[0] };
    this.secs = new Float64Array(r.steps.length + 1); for (let i = r.steps.length - 1; i >= 0; i--) this.secs[i] = this.secs[i + 1] + r.steps[i].secs;      // from each step to the end
  }
  seg(s) { let a = 0, b = this.at.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (this.at[m] <= s) a = m; else b = m; } return a; }
  // The point after s metres: { lon, lat, az }. az is the direction of the road there, over a short piece of it.
  point(s, over = 15) {
    const on = x => { x = Math.max(0, Math.min(this.all, x)); const i = this.seg(x), L = this.at[i + 1] - this.at[i], f = L > 0 ? (x - this.at[i]) / L : 0, a = this.P[i], b = this.P[i + 1]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]; };
    const p = on(s), a = on(s - over / 3), b = on(s + over); return { lon: p[0], lat: p[1], az: (Math.atan2((b[0] - a[0]) * Math.cos(p[1] * RAD), b[1] - a[1]) / RAD + 360) % 360 };
  }
  // The nearest place on the way between a and b metres: d metres off it, o the same but less than 0 to the left. Pieces that lead elsewhere than the car goes count less, and so does what is far from the last place.
  near(p, a, b, az, pull = 0) {
    const kx = Math.cos(p.lat * RAD) * M; let best = null, low = 1e12; const from = this.seg(Math.max(0, a)), to = Math.min(this.P.length - 2, this.seg(Math.min(this.all, b)));
    for (let i = from; i <= to; i++) {
      const A = this.P[i], B = this.P[i + 1], x = (A[0] - p.lon) * kx, y = (A[1] - p.lat) * M; if (low < 5e3 && Math.abs(x) + Math.abs(y) > 2e4 + low && this.at[i + 1] - this.at[i] < 1e4) continue; const dx = (B[0] - p.lon) * kx - x, dy = (B[1] - p.lat) * M - y, L = dx * dx + dy * dy, f = L ? Math.max(0, Math.min(1, -(x * dx + y * dy) / L)) : 0;
      const X = x + f * dx, Y = y + f * dy, d = Math.hypot(X, Y), turn = az === null || L < 1 ? 0 : Math.abs(wrap(Math.atan2(dx, dy) / RAD - az)), s = this.at[i] + f * (this.at[i + 1] - this.at[i]), cost = d + (turn > 100 ? 45 : turn > 60 ? 12 : 0) + Math.abs(s - this.s) * pull;
      if (cost < low) { low = cost; best = { d, s, turn, o: dy * X > dx * Y ? -d : d }; }
    }
    return best;
  }
  // p: { lat, lon, t, acc }, v: metres a second, az: where the car points, null while it stands
  fix(p, v = 0, az = null) {
    const r = this.r, dt = this.t ? Math.max(0, Math.min(180, (p.t - this.t) / 1000)) : 0, room = Math.max(35, Math.min(160, (p.acc || 10) * 1.6)) + (v > FAST && p.acc > 12 ? 12 : 0); this.t = p.t; this.v = v;
    const roll = v > 3, go = roll ? az : v < 1 ? this.go : null; if (roll) this.go = az;      // a car that stands still points where it was going: at a light before a U-turn the other side of the road is only a few steps away. One that creeps may be on its way round a car park
    const moved = this.spot ? inverse(p.lat, p.lon, this.spot.lat, this.spot.lon).d > 30 + (p.acc || 10) * 1.2 : true, rest = v < 1.5 && this.held && !moved;      // it has stopped on the way, at a light perhaps: what wanders off from now on is the signal, not the car
    let q = this.met ? this.near(p, this.s - 120, this.s + 250 + v * dt * 2.2 + dt * 8, go, roll ? 0 : .5) : null; const fits = x => x && x.d <= room && (!roll || x.turn <= 120);
    if (!rest && !fits(q)) { const g = this.near(p, 0, this.all, go, this.met ? .002 : .00002); if (fits(g) && (!this.met || g.d < room * .8)) q = g; else q = q || g; }      // a short cut, or a signal that came back further on
    if (fits(q)) { this.s = q.s; this.away = null; this.lost = false; this.met = true; this.d = q.d; }
    else if (!rest) {                                                          // one odd fix is not a wrong turn. In a tunnel or between tall houses it takes longer
      const w = this.away = this.away || { t: p.t, lat: p.lat, lon: p.lon, n: 0, d: q ? q.d : 1e6 }; w.n++; this.d = q ? q.d : 1e6; const gone = inverse(w.lat, w.lon, p.lat, p.lon).d;
      this.lost = w.n >= 3 && p.t - w.t >= 3500 && (p.acc || 10) < 120 && (this.met ? gone > 22 : gone > 90 && this.d > 60 && this.d > w.d + 30);      // a car that has not reached the way yet may first have to get out of a parking lot
    }
    const was = this.i; while (this.i < r.steps.length - 1 && this.s > r.steps[this.i].at + 8) this.i++; while (this.i > 1 && this.s < r.steps[this.i - 1].at - 60) this.i--; if (this.i !== was) this.branch(); this.held = v < 1.5 && (this.held || this.met && !this.away); if (!this.away && !rest) this.lean(p, q.o, v, dt);
    // There: at the end of the line, or standing close to it with no turn left (that may be a light), or standing near the place itself, as in the car park behind it.
    this.slow = v < 1.5 ? this.slow || p.t : 0; if (!this.slow) this.spot = null; else if (!this.spot || moved) this.spot = { lat: p.lat, lon: p.lon, left: this.all - this.s, far: inverse(p.lat, p.lon, this.to.lat, this.to.lon).d };      // where it stopped, and how far that was from the end
    const left = this.spot ? Math.max(this.spot.left, this.all - this.s) : this.all - this.s, on = this.met && !this.away, stood = this.stood = this.slow ? (p.t - this.slow) / 1000 : 0, last = this.i === r.steps.length - 1 || this.i === r.steps.length - 2 && this.all - r.steps[this.i].at < 12, far = this.far = this.spot ? this.spot.far : inverse(p.lat, p.lon, this.to.lat, this.to.lon).d;
    if (on ? left < 30 && (last || stood > 60) || last && (left < 60 && stood > 6 || left < 150 && stood > 150) : far < 60 && stood > (left < 600 ? 8 : 45) || far < 200 && stood > 90) this.done = true; if (far < 200 && stood > 240) this.done = true;
    this.park = !on && far < 160 && v < 7.5; return this.look();      // looking for a place to park: no time for a new way
  }
  // An exit has just been passed. The road before it is drawn on with the bend it had: that is where the car will be if it has gone straight on.
  branch() {
    const n = this.r.steps[this.i - 1], o = this.r.steps[this.i - 2]; this.fork = null; this.took = 1; this.off = 0; if (!n || !o || !/^exit/.test(n.k)) return; const b = this.point(n.at - 20), a = this.point(n.at - 210);
    this.fork = { at: n.at, lon: b.lon, lat: b.lat, az: b.az * RAD, bend: o.at < n.at - 230 ? wrap(b.az - a.az) * RAD / 190 : 0, usual: Math.max(-6, Math.min(6, this.side)) }; this.took = 0;      // usual: how far beside the line the car has been so far, from its lane and from what the GPS is wrong by
  }
  // Two roads can run so close together that every single position would do for both. o: metres right of the line, less than 0 to the left.
  // took: 1 on the ramp, -1 the car has gone straight on, 0 too early to tell. beside: it keeps so far to one side that this may be the frontage road, or the highway next to it.
  lean(p, o, v, dt) {
    const f = this.fork, acc = p.acc || 10; if (dt > 5) { this.long = this.off = this.side = 0; this.beside = false; }
    if (f) {
      const e = (p.lon - f.lon) * M * Math.cos(p.lat * RAD), n = (p.lat - f.lat) * M, x = e * Math.sin(f.az) + n * Math.cos(f.az), m = e * Math.cos(f.az) - n * Math.sin(f.az) - f.bend * x * x / 2, gap = Math.abs(m - o), miss = z => Math.max(0, z - Math.max(0, f.usual), Math.min(0, f.usual) - z), on = miss(o), main = miss(m);
      if (gap > 8) { this.off = main < on ? Math.max(1, this.off + 1) : Math.min(-1, this.off - 1); if (this.off > 2) this.took = -1; if (this.off < -1 && gap > 12) this.took = 1; } else if (this.s - f.at > 300 && !this.took) this.took = 1;
      if (this.off > 3 && gap > 16 && v > 8 && !this.loose) this.beside = true; if (this.s - f.at > 900) { this.fork = null; this.took = 1; }
    }
    if (v < 8 || acc > 15 || dt > 5) return; this.side += (o - this.side) * Math.min(1, dt / 8); const x = Math.abs(this.side), far = 17 + acc * .7;
    this.long = x > far ? this.long + dt : Math.max(0, this.long - dt * 2); if (x < 12 && this.took > 0) this.loose = this.beside = false; if (this.long > 20 && !this.loose) this.beside = true;
  }
  look() {
    const r = this.r, i = this.i, next = r.steps[i], prev = r.steps[i - 1] || next, len = Math.max(1, next.at - prev.at), d = Math.max(0, next.at - this.s), left = Math.max(0, this.all - this.s), then = r.steps[i + 1];
    return { s: this.s, i, next, road: prev.street, d, left, secs: this.secs[i] + (i ? prev.secs * Math.min(1, d / len) : 0), then: then && then.k !== 'on' && then.at - next.at < (this.v > FAST ? 700 : 260) ? then : null, lost: this.lost, away: !!this.away, met: this.met, done: this.done, beside: this.beside, park: this.park, far: this.far, stood: this.stood };
  }
  // Where the car will be: [lon, lat, seconds from now, metres from here], a point every half mile or so.
  path(secs = 5400) {
    const out = [], r = this.r; let j = this.i, t0 = 0, s0 = this.s, step = r.steps[j], prev = r.steps[j - 1] || step; const pace = () => Math.max(3, Math.min(42, (step.at - prev.at) / Math.max(1, prev.secs)));
    for (let s = this.s; ; s += 700) { if (s > this.all) s = this.all; while (step.at < s && j < r.steps.length - 1) { t0 += (step.at - s0) / pace(); s0 = step.at; prev = step; step = r.steps[++j]; } const t = t0 + (s - s0) / pace(), p = this.point(s); out.push([p.lon, p.lat, t, s - this.s]); if (t > secs || s >= this.all) break; }
    return out;
  }

  // What to say now, if anything: { text, now }. now: at the turn itself, that cannot wait. busy: something else is being said, so whatever can wait does.
  say(busy = false) {
    const r = this.r, i = this.i, q = r.steps[i], v = this.v || 0; if (!this.met || this.away || this.done || !q) return null; const d = q.at - this.s, prev = r.steps[i - 1], here = q.k === 'end' ? Math.max(35, Math.min(90, v * 3.5)) : q.out ? Math.max(20, Math.min(35, v * 3.5)) : Math.max(40, Math.min(270, v * 8.5)), T = this.told, was = T.has(i) ? T.get(i) : 9;      // out of a roundabout: right at the exit, or it would be the one before
    if (this.took < 1 && d > Math.max(60, v * (this.took ? 3 : 6))) return null;      // it looks as if the car has missed the exit, or it is too early to tell: then the next turn is of no use yet
    const marks = v > FAST ? [2 * MI, MI / 2] : v > TOWN ? [MI / 4] : [160];      // on a fast road two miles and half a mile before, in town a block or two
    if (d <= here) { if (was === 0) return null; T.set(i, 0); if (q.both) T.set(i + 1, 1); return { text: q.now, now: true, end: q.k === 'end' }; }
    if (q.both && was === 1 && d < MI || q.out) return null;
    const k = marks.findIndex((m, n) => d <= m * 1.03 && d > Math.max(here * 1.5, (marks[n + 1] || 0) * 1.25)); if (k >= 0 && was > marks.length - k && !(was === 1 && d < 500)) { if (busy) return null; T.set(i, marks.length - k); return { text: `In ${far(d)}, ${q.soon[0].toLowerCase()}${q.soon.slice(1)}`, now: false }; }
    if (prev && i > 1 && this.after < i - 1 && this.s > prev.at + Math.max(60, v * 5) && this.s < prev.at + 1500) { if (busy) return null; this.after = i - 1; if (d > 2.6 * MI && prev.on) return { text: prev.on, now: false }; }      // after a turn: how long it goes on like this
    return null;
  }
}
