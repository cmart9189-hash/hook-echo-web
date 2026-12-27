// Draws the wind as small moving comets, on a canvas of its own so that the heavy map below is not redrawn for every frame.
// A particle is a place on the earth that the wind carries along; its tail is where it was during the last second.
//
// Places are double precision here and reach the graphics chip as small numbers counted from a nearby origin, and the shaders
// use only + - * / and sqrt, for the reason given in radarlayer.js.
const PX = 3.2;                                                   // screen px a second for every m/s, at any zoom
const AREA = 190, SQUARE = 4.6, EDGE = 28;                        // px² of screen for each particle; how many of those make one square of the census; px looked after beyond the screen
const STEP = .07, KEEP = 20, SEG = 14;                            // a tail runs through points this many seconds apart; how many are kept; pieces it is drawn in
const TAIL = 1.26, TURN = 3.4, SPIN = 14;                         // longest tail in seconds (at most KEEP - 2 steps); furthest it bends round (radians); fastest turning the eye can follow (radians/s)
const ROW = 1024, MOST = 8 * ROW;                                 // particles in a row of the texture, and the most there can ever be
const CASE = 1, DARK = [.035, .06, .065], SHADE = .85;            // dark edge round a streak: px, colour, strength

// Colour by speed: m/s, red, green, blue.
export const SPEED = [
  [0, 214, 230, 244], [4, 160, 222, 240], [9, 84, 232, 212], [15, 104, 240, 116], [22, 244, 240, 88], [31, 255, 178, 62], [42, 255, 116, 98], [60, 255, 112, 236], [75, 255, 215, 255],
];
const HUE = new Uint8Array(256 * 3);                              // the same, every .3 m/s
for (let i = 0, j = 1; i < 256; i++) {
  const v = Math.min(i * .3, 75); while (SPEED[j][0] < v) j++;
  const a = SPEED[j - 1], b = SPEED[j], t = (v - a[0]) / (b[0] - a[0]); for (let c = 0; c < 3; c++) HUE[i * 3 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * t;
}

const VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
layout(location = 0) in vec2 p;   // place along the streak (-1 the round cap, 0 the head, ${SEG} the end) and which side of it
layout(location = 1) in vec2 a;   // tail in seconds, half width in px
layout(location = 2) in vec4 c;   // colour, strength
uniform sampler2D u_t;            // where every particle was: a block of rows for each moment
uniform ivec3 u_k;                // newest block, blocks, rows in a block
uniform vec2 u_d;                 // seconds since the last kept moment, seconds between two of them
uniform vec3 u_w;                 // px per world unit, px of the origin
uniform vec4 u_s;                 // 2 / width, 2 / height, dark edge and soft rim in px
out vec4 v; out vec4 q;
vec4 at(int k){ return texelFetch(u_t, ivec2(gl_InstanceID % ${ROW}, (u_k.x + u_k.y - k) % u_k.y * u_k.z + gl_InstanceID / ${ROW}), 0); }
void main(){
  q = c; v = vec4(0.); if (c.a < .004) { gl_Position = vec4(2., 2., 0., 1.); return; }
  float f = max(p.x, 0.) / ${SEG}., t = f * a.x, d = u_d.x, g; int k = 0;
  if (t < d) g = t / d; else { g = (t - d) / u_d.y; k = 1 + int(g); g = fract(g); d = u_d.y; }
  vec4 A = at(k), B = at(k + 1); float m = 1. - g;                // a curve through both places that leaves each the way the wind blew there
  vec2 x = (A.xy + g * g * (3. - 2. * g) * (B.xy - A.xy) - d * g * m * (m * A.zw - g * B.zw)) * u_w.x + u_w.yz, w = (A.zw * m + B.zw * g) * u_w.x;
  float l = length(w), r = a.y * (1. - .85 * f) + u_s.z + u_s.w, h = p.x < 0. ? r : 0.; vec2 e = l > 1e-5 ? w / l : vec2(1., 0.);
  x += e * (h - f * max(0., 3. - a.x * l)) + vec2(-e.y, e.x) * p.y * r; v = vec4(p.y * r, h, f, a.y);             // in a near calm still a drop, not half a dot
  gl_Position = vec4(x.x * u_s.x - 1., 1. - x.y * u_s.y, 0., 1.);
}`;
const FS = `#version 300 es
precision highp float;
in vec4 v; in vec4 q; out vec4 o;
uniform vec3 u_f;                 // device px in a px, dark edge in px, its strength
void main(){
  float m = 1. - v.z, d = v.y > 0. ? length(v.xy) : abs(v.x), r = v.w * (1. - .85 * v.z);
  float i = clamp((r - d) * u_f.x + .5, 0., 1.) * q.a * m * sqrt(m), j = clamp((r + u_f.y - d) * u_f.x * .8 + .5, 0., 1.) * q.a * m * u_f.z * (1. - i);
  o = vec4(mix(q.rgb, vec3(1.), .3 * m * m) * i + vec3(${DARK}) * j, i + j);                                      // a coloured one gets a lighter head
}`;

let U = 0, V = 0, Q = 0;                                          // what at() found: east, north, share measured by the radar
function at(f, x, y) {                                            // the wind at a place, between four nodes. False where it is not known
  const gx = (x - f.x0) / f.s, gy = (y - f.y0) / f.s, i = Math.floor(gx), j = Math.floor(gy), n = f.nx;
  if (!(i >= 0 && j >= 0 && i < n - 1 && j < f.ny - 1)) return false;
  const a = gx - i, b = gy - j, k = j * n + i, A = (1 - a) * (1 - b), B = a * (1 - b), C = (1 - a) * b, D = a * b, u = f.u, v = f.v, q = f.q;
  U = u[k] * A + u[k + 1] * B + u[k + n] * C + u[k + n + 1] * D; V = v[k] * A + v[k + 1] * B + v[k + n] * C + v[k + n + 1] * D;
  Q = q ? q[k] * A + q[k + 1] * B + q[k + n] * C + q[k + n + 1] * D : 0;
  return U === U && V === V;
}
const near = (f, a, x, y) => a[Math.round((y - f.y0) / f.s) * f.nx + Math.round((x - f.x0) / f.s)] || 0;
let seed = 1; const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647;
const tail = p => 1.3 / (1 + p / 75);                             // seconds of tail at p px a second. Less for fast ones, or they would cover the map while light winds stay dots
const CALM = 6e4;                                                 // nobody has touched the screen for so long: 30 pictures a second will do, which spares the battery
const clock = () => (document.timeline && document.timeline.currentTime) || performance.now();     // the time of this frame, the same for everyone who draws in it

export class Particles {
  constructor(map, canvas) {
    Object.assign(this, { map, canvas, f: null, old: null, on: false, lost: false, raf: 0, n: 0, cap: 0, alive: 0, sum: 0, W: 0, x0: 0, y0: 0, w: 0, h: 0, r: 1, ox: 0, oy: 0 });
    Object.assign(this, { cur: 0, since: 0, turn: 0, last: 0, seen: 0, due: 0, byMap: 0, share: 1, roof: 1, more: 1, fps: 0, ms: 0, c: { t: 0, n: 0, skip: true, was: 0, vain: 0, deaf: 0 } });
    this.o = { density: 1, colour: 'white', rel: null, faint: .5, only: false, gain: 1, still: false, foot: 0 };
    this.cnt = new Int16Array(0); this.loop = this.loop.bind(this); this.moved = this.moved.bind(this); this.redo = this.redo.bind(this);
    this.held = false; this.touched = 0; this.touch = () => { this.touched = performance.now(); };
    this.shown = () => { if (document.hidden) return; this.touch(); if (this.o.still) this.draw(); this.wake(); };
    this.down = e => { e.preventDefault(); this.lost = true; cancelAnimationFrame(this.raf); this.raf = 0; };
    this.up = () => { this.lost = false; this.init(); this.fresh = true; this.redo(); this.wake(); };
    canvas.addEventListener('webglcontextlost', this.down); canvas.addEventListener('webglcontextrestored', this.up);
    this.gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: !!window.TEST });
    try { this.init(); } catch (e) { console.error('wind particles: ' + (e && e.message)); this.gl = null; }                            // then there are none, and the rest of the app goes on
  }
  start() {
    if (this.on || !this.gl) return; this.on = true; this.c.t = 0;
    this.map.on('render', this.moved); this.map.on('moveend', this.redo); document.addEventListener('visibilitychange', this.shown); document.addEventListener('pointerdown', this.touch, true); this.touch(); this.redo(); this.wake();
  }
  stop() {
    if (!this.on) return; this.on = false; cancelAnimationFrame(this.raf); this.raf = 0;
    this.map.off('render', this.moved); this.map.off('moveend', this.redo); document.removeEventListener('visibilitychange', this.shown); document.removeEventListener('pointerdown', this.touch, true); this.empty(); this.draw();
  }
  destroy() {
    this.stop(); const c = this.canvas, x = this.gl && this.gl.getExtension('WEBGL_lose_context');
    c.removeEventListener('webglcontextlost', this.down); c.removeEventListener('webglcontextrestored', this.up); if (x) x.loseContext(); this.gl = null;
  }
  get running() { return this.on; }
  stats() { return { fps: Math.round(this.fps), ms: +this.ms.toFixed(2), n: this.alive }; }

  setField(f) {
    f = f || null; if (!f && this.f) this.old = this.f; this.f = f; const { n, S, X, Y, A, B, OA, OB, o } = this, [ru, rv] = o.rel || [0, 0];
    for (let i = 0; i < n; i++) {                                 // everybody keeps going as before, and this difference dies away. Without a field they fade
      if (!f) S[i] = S[i] && 2; else if (S[i] && at(f, X[i], Y[i])) { OA[i] = A[i] - U + ru; OB[i] = B[i] - V + rv; }
    }
    this.redo(); this.wake();
  }
  set(o) {
    const was = this.o, n = this.o = { ...was }; for (const k in o) if (o[k] !== undefined) n[k] = o[k];
    const [a, b] = was.rel || [0, 0], [c, d] = n.rel || [0, 0];
    if (a !== c || b !== d) for (let i = 0; i < this.n; i++) { this.OA[i] += c - a; this.OB[i] += d - b; }
    if (n.still !== was.still) { this.empty(); this.wake(); } if (n.still && Object.keys(n).some(k => String(n[k]) !== String(was[k]))) this.redo();
  }

  // ---- when to draw ----
  hold(on) { this.held = on; if (!on) this.wake(); }             // while something covers the map
  wake() { this.sum = this.sum || 1; if (this.on && !this.raf && !this.lost && !this.held && !this.o.still && !document.hidden) this.raf = requestAnimationFrame(this.loop); }
  loop(t) {
    this.raf = 0; if (document.hidden || this.held || this.o.still) return; this.raf = requestAnimationFrame(this.loop);
    const was = this.seen, calm = t - this.touched > CALM; this.seen = t; this.due = Math.min(2, this.due + (t - was) * (calm ? .03 : .06));
    if (this.byMap >= was && this.map.isMoving()) return;         // the map drew itself last time and is about to again, and moved() goes with it
    if (this.due < .87) return; this.due = Math.max(0, this.due - 1);                                    // a screen faster than 60 Hz: not every time
    this.look(); this.frame(t, calm); if (!this.alive && !this.sum) { cancelAnimationFrame(this.raf); this.raf = 0; this.old = null; }                // nothing to show: sleep till that changes
  }
  moved() {                                                       // the map has just drawn itself: if the view changed, go with it in this very frame
    if (this.lost || !this.look() || !this.f && !this.alive) return; const t = this.byMap = clock(); if (this.o.still) this.draw(); else { this.frame(t, true); this.wake(); }
  }
  redo() { if (this.on && this.o.still && !this.lost) { this.settle(); this.draw(); } }
  // moving: the map is on the move, or half the pictures are left out on purpose, so counting them says nothing about the phone.
  frame(t, moving) {
    const a = performance.now(), d = t - this.last; this.last = t; if (d > 0) this.sim(d > 250 ? .016 : Math.min(d, 100) / 1000); this.draw();
    this.ms += (performance.now() - a - this.ms) * .05; if (d > 0) this.pace(t, moving);
  }
  // Counts frames, and while the map rests lets some particles go if the phone cannot keep up. They come back slowly. Where that does
  // not help they are not to blame (a power saver may hold every page to 30), so all come back at once and are left alone for a while.
  pace(t, moving) {
    const c = this.c; if (t - c.t > 2500) { c.t = t; c.n = 0; c.skip = true; } c.n++; c.skip = c.skip || moving; if (t - c.t < 1000) return;
    const fps = this.fps = (c.n - 1) * 1000 / (t - c.t), skip = c.skip; c.t = t; c.n = 1; c.skip = false; if (skip) return;
    if (fps < 40 && this.share > .35 && t > c.deaf) {
      if (c.was && fps < c.was * 1.04 && ++c.vain > 1) { this.share = this.roof = 1; c.deaf = t + 3e5; c.was = c.vain = 0; }
      else { this.roof = this.share * .92; this.share *= .8; c.was = fps; }
    } else if (fps > 52) { c.was = c.vain = 0; this.roof = Math.min(1, this.roof + .004); this.share = Math.min(this.roof, this.share + .03); }
  }
  tick(ms) { this.look(); for (; ms > .01; ms -= 16.7) this.sim(Math.min(16.7, ms) / 1000); this.draw(); }                          // by hand, for tests

  // ---- the view ----
  look() {                                                        // True when it has changed since last time
    const m = this.map, c = m.getCenter(), W = 512 * 2 ** m.getZoom(), q = m.project(c), { width: w, height: h } = m.transform, r = Math.min(2, window.devicePixelRatio || 1), cv = this.canvas;
    const x0 = (c.lng + 180) / 360 - q.x / W, y0 = .5 - Math.asinh(Math.tan(c.lat * Math.PI / 180)) / (2 * Math.PI) - q.y / W, a = Math.round(w * r), b = Math.round(h * r);
    if (W === this.W && x0 === this.x0 && y0 === this.y0 && w === this.w && h === this.h && cv.width === a && cv.height === b) return false;
    if (cv.width !== a || cv.height !== b) { cv.width = a; cv.height = b; cv.style.width = w + 'px'; cv.style.height = h + 'px'; }
    this.w = w; this.h = h; this.r = r; this.W = W; this.x0 = x0; this.y0 = y0;
    const dx = this.ox - x0, dy = this.oy - y0, g = this.ring;    // when the origin is far behind, count from here instead
    if (Math.max(Math.abs(dx), Math.abs(dy)) * W > 5e4) { this.ox = x0; this.oy = y0; if (g) { for (let i = 0; i < g.length; i += 4) { g[i] += dx; g[i + 1] += dy; } this.fresh = true; } }
    return true;
  }

  // ---- the particles ----
  room(n) {                                                       // space for n of them, keeping those there are
    const was = this.cap; n = Math.min(MOST, Math.ceil(n / ROW) * ROW); if (n <= was) return;
    const grow = (T, ...ks) => { for (const k of ks) { const a = new T(n); if (was) a.set(this[k]); this[k] = a; } };
    grow(Float64Array, 'X', 'Y');                                 // where, in world units
    grow(Float32Array, 'A', 'B', 'OA', 'OB');                     // moving east and north, and how much of that is left over from the wind before (m/s)
    grow(Float32Array, 'AGE', 'LIFE', 'E', 'L', 'T', 'R', 'SL');  // seconds lived and left, how far faded in, brightness, tail, a number of its own, slowing in tight turns
    grow(Uint8Array, 'S'); this.nxt = new Int32Array(n); this.idle = new Int32Array(n);                         // 0 nobody, 1 alive, 2 fading out
    const g = new Float32Array(n * KEEP * 4); for (let k = 0; was && k < KEEP; k++) g.set(this.ring.subarray(k * was * 4, (k + 1) * was * 4), k * n * 4); this.ring = g;
    const b = new ArrayBuffer(n * 12); this.IF = new Float32Array(b); this.IB = new Uint8ClampedArray(b); this.cap = n; this.fresh = true;
  }
  empty() { this.old = null; if (this.S) this.S.fill(0); this.n = this.alive = this.since = 0; this.sum = 1; }

  // Moves everybody on by d seconds: half a step to feel the wind there, then the whole step in that direction. Its length is as
  // much of the speed at the start as points that way: with this a step ends on the circle it began on, whatever the vortex is like.
  move(d) {
    const { n, X, Y, A, B, OA, OB, AGE, E, L, T, S, SL, o } = this, f = this.f || this.old, g = PX * o.gain, k = g / this.W, [ru, rv] = o.rel || [0, 0];
    const z = Math.exp(-d / .11), e = 1 - Math.exp(-d / .15); let alive = 0;
    for (let i = 0; i < n; i++) {
      if (!S[i]) continue;
      const a = A[i], b = B[i], h = d * k * SL[i]; let c = a, s = b; OA[i] *= z; OB[i] *= z;
      if (f && at(f, X[i] + a * h * .5, Y[i] - b * h * .5)) {
        c = U - ru + OA[i]; s = V - rv + OB[i]; const m = Math.max(0, Math.min(2, (a * c + b * s) / (c * c + s * s + 1e-9))); c *= m; s *= m;
      }
      X[i] += c * h; Y[i] -= s * h; AGE[i] += d;
      if (f && at(f, X[i], Y[i])) {
        c = A[i] = U - ru + OA[i]; s = B[i] = V - rv + OB[i];
        const spin = Math.abs(a * s - b * c) / Math.max(1e-6, a * c + b * s) / d / SL[i];                                               // radians a second it would turn at full speed
        SL[i] += (Math.min(1, SPIN / (spin + 1e-6)) - SL[i]) * e; T[i] += (Math.min(tail(g * Math.sqrt(c * c + s * s)), TURN / (Math.min(spin, SPIN) + 1e-6)) - T[i]) * e;
        L[i] += ((o.only ? Math.min(1, Q * 2) : o.faint + (1 - o.faint) * Q) - L[i]) * e;
      } else S[i] = 2;                                            // no wind here: fade while drifting on
      if (S[i] === 1) { E[i] = Math.min(1, E[i] + d / .35); alive++; } else if ((E[i] -= d / .3) > 0) alive++; else E[i] = S[i] = 0;
    }
    this.alive = alive;
  }

  // Every STEP: who is where, whose time is up, and where new ones are wanted. This keeps the spread even whatever the flow does.
  census() {
    const { w, W, x0, y0, f, o } = this, h = this.h - o.foot, [ru, rv] = o.rel || [0, 0];
    const C = Math.sqrt(AREA * SQUARE / o.density), cx = Math.ceil((w + 2 * EDGE) / C), cy = Math.ceil((h + 2 * EDGE) / C), nc = cx * cy;
    if (this.cnt.length < nc) { this.cnt = new Int16Array(nc); this.want = new Int16Array(nc); this.hd = new Int32Array(nc); }
    const { cnt, want, hd } = this, full = SQUARE * this.share; let sum = 0, plain = 0, extra = 0; cnt.fill(0, 0, nc); hd.fill(-1, 0, nc); want.fill(0, 0, nc);
    // How many each square of the screen should hold, felt at four points in it. Long streaks need more room, and turning places
    // get more of them, though not when they fill the screen. The last term rounds up here and down there.
    if (f) for (let c = 0, b = 0; b < cy; b++) for (let a = 0; a < cx; a++, c++) {
      let t = 0, l = 0, v = 0, q = 0;
      for (let k = 0; k < 4; k++) {
        const x = x0 + ((a + .25 + (k & 1) * .5) * C - EDGE) / W, y = y0 + ((b + .25 + (k >> 1) * .5) * C - EDGE) / W;
        if (at(f, x, y)) { t += o.only ? Math.min(1, Q * 2) : 1; l++; v += Math.sqrt((U - ru) ** 2 + (V - rv) ** 2); if (f.w) q += near(f, f.w, x, y); }
      }
      if (!t) continue; const p = PX * o.gain * v / l, m = full * t / 4 / Math.sqrt(Math.max(.55, p * tail(p) / 30)); plain += m; extra += q *= .3 * m;
      sum += want[c] = Math.floor(m + q * this.more + (a * .7548776662 + b * .5698402910) % 1);
    }
    this.more = Math.min(1, .2 * plain / (extra + 1e-9)); this.sum = sum; this.room(Math.max(sum * 1.35, 64)); const { S, X, Y, LIFE, nxt, idle } = this; let top = 0, free = 0;
    for (let i = 0; i < this.n; i++) {
      if (!S[i]) { idle[free++] = i; continue; }
      const x = (X[i] - x0) * W + EDGE, y = (Y[i] - y0) * W + EDGE, a = Math.floor(x / C), b = Math.floor(y / C);
      if (a < 0 || b < 0 || a >= cx || b >= cy) { S[i] = 2; if (x < -90 || y < -90 || x > cx * C + 90 || y > cy * C + 90) { S[i] = 0; idle[free++] = i; continue; } }
      top = i + 1; if (S[i] === 1) { const c = b * cx + a; cnt[c]++; nxt[i] = hd[c]; hd[c] = i; }
    }
    let lack = 0;                                                 // how many are missing in all. Those in a crowd age faster, and the worst of a crowd does not count
    for (let c = 0; c < nc; c++) {
      const age = STEP * (1 + 4 * Math.max(0, cnt[c] / Math.max(1, want[c]) - 1.4)); lack += want[c] - Math.min(cnt[c], want[c] * 1.4);
      for (let i = hd[c]; i >= 0; i = nxt[i]) if ((LIFE[i] -= age) <= 0) S[i] = 2;
    }
    this.n = top; this.used = 0; this.free = free; while (this.free && idle[this.free - 1] >= top) this.free--;
    for (let p = 1; p <= 4 && lack > 0; p++) {                    // the emptiest squares first, starting somewhere else every time
      this.turn = (this.turn + 197) % nc;
      for (let k = 0; k < nc && lack > 0; k++) { const c = (k + this.turn) % nc; while (cnt[c] < want[c] * p / 4 && lack > 0) { this.born(c, C, cx, cy); cnt[c]++; lack--; } }
    }
  }
  // One new particle in square c, at the best of a few places: the one furthest from its neighbours, sideways counting more than along the flow.
  born(c, C, cx, cy) {
    const { x0, y0, W, f, o, X, Y, hd, nxt } = this, ca = c % cx, cb = (c - ca) / cx, [ru, rv] = o.rel || [0, 0]; let best = -1, bx = 0, by = 0, bu = 0, bv = 0, bq = 0;
    for (let t = 0; t < 6; t++) {
      const x = x0 + ((ca + rnd()) * C - EDGE) / W, y = y0 + ((cb + rnd()) * C - EDGE) / W; if (!at(f, x, y) || o.only && Q < .1) continue;
      const u = U - ru, v = V - rv, s = Math.sqrt(u * u + v * v) + 1e-6, ex = u / s, ey = -v / s, q = Q; let gap = 1e9;
      for (let b = Math.max(0, cb - 1); b <= Math.min(cy - 1, cb + 1); b++) for (let a = Math.max(0, ca - 1); a <= Math.min(cx - 1, ca + 1); a++) for (let j = hd[b * cx + a]; j >= 0; j = nxt[j]) {
        const dx = (X[j] - x) * W, dy = (Y[j] - y) * W, l = dx * ex + dy * ey, k = dy * ex - dx * ey; gap = Math.min(gap, l * l * .2 + k * k);
      }
      if (gap > best) { best = gap; bx = x; by = y; bu = u; bv = v; bq = q; }
    }
    if (best < 0) return; let i; if (this.used < this.free) i = this.idle[this.used++]; else if (this.n < this.cap) i = this.n++; else return;
    X[i] = bx; Y[i] = by; this.A[i] = bu; this.B[i] = bv; this.OA[i] = this.OB[i] = this.AGE[i] = this.E[i] = 0; this.S[i] = this.SL[i] = 1; this.R[i] = rnd(); this.LIFE[i] = 2 + 4 * rnd();
    this.L[i] = o.only ? Math.min(1, bq * 2) : o.faint + (1 - o.faint) * bq; this.T[i] = tail(PX * o.gain * Math.sqrt(bu * bu + bv * bv)); nxt[i] = hd[c]; hd[c] = i;
  }

  sim(dt) {                                                       // steps end exactly on the kept moments, so those are evenly spaced however the frames fall
    while (dt > 1e-5) { const d = Math.min(dt, STEP - this.since, .035); this.move(d); this.since += d; dt -= d; if (this.since > STEP - 1e-5) { this.census(); this.keep(); } }
  }
  keep() { this.put(this.cur); this.cur = (this.cur + 1) % KEEP; this.since = 0; }
  // Reduced motion: finished streaks at once. The heads stay where the census put them, and each tail is found by going back against the wind.
  settle() {
    this.empty(); seed = 1; this.look(); const f = this.f; if (!f) return; this.census(); this.since = STEP; this.fresh = true; this.alive = this.n;
    const { n, X, Y, A, B, SL, T, AGE, E, ring, cap, cur, ox, oy, o } = this, g = PX * o.gain, k = g / this.W, [ru, rv] = o.rel || [0, 0];
    for (let i = 0; i < n; i++) {
      let x = X[i], y = Y[i], a = A[i], b = B[i], h = k * STEP / 2, j = 0; if (!at(f, x - a * h, y + b * h)) { U = a + ru; V = b + rv; }
      const spin = Math.abs(Math.atan2(a * (V - rv) - b * (U - ru), a * (U - ru) + b * (V - rv))) / STEP * 2; SL[i] = Math.min(1, SPIN / (spin + 1e-6)); h *= SL[i];
      T[i] = Math.min(tail(g * Math.sqrt(a * a + b * b)), TURN / (Math.min(spin, SPIN) + 1e-6)); E[i] = 1;
      for (; j < 2 * KEEP; j++) {                                 // two steps from one kept moment to the one before
        if (!(j & 1)) { const q = ((cur - j / 2 + KEEP) % KEEP * cap + i) * 4, m = k * SL[i]; ring[q] = x - ox; ring[q + 1] = y - oy; ring[q + 2] = a * m; ring[q + 3] = -b * m; }
        if (!at(f, x - a * h / 2, y + b * h / 2)) break; const c = U - ru, s = V - rv, m = Math.max(0, Math.min(2, (a * c + b * s) / (c * c + s * s + 1e-9))) * h;
        x -= c * m; y += s * m; if (!at(f, x, y)) break; a = U - ru; b = V - rv;
      }
      AGE[i] = Math.floor(j / 2) * STEP;
    }
  }

  // ---- drawing ----
  init() {
    const gl = this.gl; if (!gl) return;
    const sh = (t, s) => {
      const q = gl.createShader(t); gl.shaderSource(q, s); gl.compileShader(q); if (!gl.getShaderParameter(q, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(q)); return q;
    };
    const P = this.P = gl.createProgram(); gl.attachShader(P, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(P);
    if (!gl.getProgramParameter(P, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(P));
    this.u = {}; for (const n of ['t', 'k', 'd', 'w', 's', 'f']) this.u[n] = gl.getUniformLocation(P, 'u_' + n);
    const m = []; for (let s = -1; s <= SEG; s++) m.push(s, -1, s, 1);
    this.va = gl.createVertexArray(); gl.bindVertexArray(this.va); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); this.ib = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.ib);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 12, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 12, 8); gl.vertexAttribDivisor(2, 1); gl.bindVertexArray(null);
    this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    for (const k of ['MIN_FILTER', 'MAG_FILTER', 'WRAP_S', 'WRAP_T']) gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], k[0] === 'M' ? gl.NEAREST : gl.CLAMP_TO_EDGE);
  }
  put(b) {                                                        // block b of the tails: where everybody is now and how they are moving
    const { gl, n, X, Y, A, B, SL, ring, ox, oy, cap } = this, k = PX * this.o.gain / this.W, at = b * cap * 4;
    for (let i = 0, q = at; i < n; i++, q += 4) { const s = k * SL[i]; ring[q] = X[i] - ox; ring[q + 1] = Y[i] - oy; ring[q + 2] = A[i] * s; ring[q + 3] = -B[i] * s; }
    if (this.fresh || !n || !gl) return; gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, b * cap / ROW, ROW, Math.ceil(n / ROW), gl.RGBA, gl.FLOAT, ring, at);
  }
  draw() {
    const { gl, n, u, w, h, W, r, S, E, L, T, AGE, A, B, R, IF, IB } = this; if (!gl || this.lost) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); if (!n) return;
    const hue = this.o.colour === 'speed', wide = hue ? 1.25 : 1, least = hue ? .8 : .5, rows = this.cap / ROW;
    for (let i = 0; i < n; i++) {
      const j = i * 3, k = i * 12 + 8; if (!S[i]) { IB[k + 3] = 0; continue; }
      const v = Math.sqrt(A[i] * A[i] + B[i] * B[i]), e = E[i], l = L[i], q = R[i];                            // thin faint ones and stout bright ones (q) give depth; colours need more light
      IF[j] = Math.min(AGE[i], T[i] * (.85 + .3 * q), TAIL); IF[j + 1] = wide * (.55 + .35 * q) * Math.min(1.15, .82 + v * .014);
      if (hue) { const c = Math.min(255, Math.round(v / .3)) * 3; IB[k] = HUE[c]; IB[k + 1] = HUE[c + 1]; IB[k + 2] = HUE[c + 2]; } else IB[k] = IB[k + 1] = IB[k + 2] = 255;
      IB[k + 3] = 255 * (least + (1 - least) * q) * e * e * (3 - 2 * e) * l * (1.4 - .4 * l) * Math.min(1, .3 + v * .16);
    }
    this.put(this.cur); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (this.fresh) { this.fresh = false; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, ROW, rows * KEEP, 0, gl.RGBA, gl.FLOAT, this.ring); }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ib); gl.bufferData(gl.ARRAY_BUFFER, IB, gl.DYNAMIC_DRAW, 0, n * 12); gl.useProgram(this.P); gl.bindVertexArray(this.va);
    gl.uniform1i(u.t, 0); gl.uniform3i(u.k, this.cur, KEEP, rows); gl.uniform2f(u.d, this.since, STEP); gl.uniform3f(u.w, W, (this.ox - this.x0) * W, (this.oy - this.y0) * W);
    gl.uniform4f(u.s, 2 / w, 2 / h, CASE, .65 / r); gl.uniform3f(u.f, r, CASE, SHADE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * SEG + 4, n); gl.bindVertexArray(null);
    const G = this.gaps ? this.gaps() : []; if (G.length) gl.enable(gl.SCISSOR_TEST); for (const [a, b, c, d] of G) if (c > 0 && d > 0 && a < w && b < h) { gl.scissor(Math.round(a * r), Math.round((h - d) * r), Math.round((c - a) * r), Math.round((d - b) * r)); gl.clear(gl.COLOR_BUFFER_BIT); } gl.disable(gl.SCISSOR_TEST);      // numbers on the map stay readable
  }
}
