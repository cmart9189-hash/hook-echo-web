// Draws one forecast picture on the map: numbers on the model's own grid, coloured by the graphics chip for every pixel.
//
// Where the grid lies is worked out here, in double precision, for a loose net of its points; the chip only blends between them.
// So the shader needs no sin, atan, exp or the like, which some phone chips get wrong (see radarlayer.js). Keep it that way.
import './grid.js';
import { FIELDS, fieldLut, along, N } from './modelfields.js';

const VS = `#version 300 es
precision highp float;
in vec4 p; in vec2 g;                                  // place on the map, as a rounded part and the rest; column and row
uniform mat4 u_m; uniform vec4 u_c; uniform vec3 u_g; out vec2 v;
void main(){ v = (g - u_g.xy) * u_g.z; gl_Position = u_m * vec4((p.xy - u_c.xy) + (p.zw - u_c.zw), 0., 1.); }`;

const FS = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D; precision highp sampler2D;
in vec2 v; out vec4 o;                                 // v: columns and rows from grid point u_b, which is near the middle of the screen
uniform usampler2D u_d, u_k; uniform sampler2D u_p;    // numbers, kinds, and one colour for each of the 65536 numbers
uniform ivec2 u_b;
uniform ivec4 u_n;                                     // columns, rows, 1 if the columns go round the world, 1 if there are kinds (rain, mix, ice, snow)
uniform ivec2 u_l;                                     // raw steps between contour lines (0 = none), and what to add to a raw number to count from a line
uniform float u_alpha, u_px; uniform bool u_smooth, u_curve;

bool deep = false;                                     // set where all the points looked at lie inside the grid, to save asking
ivec2 spot(ivec2 c){                                   // the texel for a grid point, x < 0 where there is none
  c += u_b; if (deep) return c;
  if (u_n.z == 1) { if (c.x < 0) c.x += u_n.x; if (c.x < 0) c.x += u_n.x; if (c.x >= u_n.x) c.x -= u_n.x; }
  return c.x < 0 || c.y < 0 || c.x >= u_n.x || c.y >= u_n.y ? ivec2(-1) : c;
}
vec4 type(ivec2 q){ return vec4(equal(uvec4(texelFetch(u_k, q, 0).r), uvec4(1u, 2u, 3u, 4u))); }
vec4 paint(float r, int kind){ int q = int(clamp(r + .5, 1., 65535.)); vec4 c = texelFetch(u_p, ivec2(q & 255, (q >> 8) + 256 * kind), 0); return vec4(c.rgb * c.a, c.a); }

// A soft curve through the points round about (cubic B-spline) for fields with contour lines, and its slope.
void lines(vec2 dx, vec2 dy){
  vec2 c0 = floor(v), f = v - c0, h = 1. - f, a[4], s[4]; ivec2 c = ivec2(c0);
  a[0] = h * h * h / 6.; a[1] = (4. - 6. * f * f + 3. * f * f * f) / 6.; a[2] = (4. - 6. * h * h + 3. * h * h * h) / 6.; a[3] = f * f * f / 6.;
  s[0] = -h * h * .5; s[1] = (3. * f - 4.) * f * .5; s[2] = (4. - 3. * h) * h * .5; s[3] = f * f * .5;
  if (!u_curve) { a[1] = h; a[2] = f; s[1] = vec2(-1.); s[2] = vec2(1.); }
  ivec2 m = spot(ivec2(floor(v + .5))); int mid = m.x < 0 ? 0 : int(texelFetch(u_d, m, 0).r); if (mid == 0) discard;
  float d = 0.; vec2 slope = vec2(0.);                 // from the nearest point, so that small differences keep all their digits
  for (int k = 0; k < 16; k++) {
    int i = k & 3, j = k >> 2; if (!u_curve && (i == 0 || i == 3 || j == 0 || j == 3)) continue;
    ivec2 q = spot(c + ivec2(i, j) - 1); int t = q.x < 0 ? 0 : int(texelFetch(u_d, q, 0).r); if (t == 0) continue;
    float z = float(t - mid); d += z * a[i].x * a[j].y; slope += z * vec2(s[i].x * a[j].y, a[i].x * s[j].y);
  }
  o = paint(float(mid) + d, 0) * u_alpha;
  float every = float(u_l.x), off = (float((mid + u_l.y) % u_l.x) + d) / every, per = length(vec2(dot(slope, dx), dot(slope, dy)));
  float px = abs(fract(off + .5) - .5) * every / max(per, 1e-9), w = (1. - smoothstep(u_px * .6 - .5, u_px * .6 + .5, px)) * .8 * u_alpha;
  o = o * (1. - w) + vec4(.93, .96, .95, 1.) * w;
}

void main(){
  vec2 dx = dFdx(v), dy = dFdy(v); float wide = max(length(dx), length(dy));             // grid points to a pixel
  ivec2 mid = ivec2(floor(v)) + u_b, rim = ivec2(3. + 2. * wide); deep = all(greaterThan(mid, rim)) && all(lessThan(mid + rim, u_n.xy));
  if (u_l.x > 0) { lines(dx, dy); return; }
  float r, w = 1., soft = 0.; int kind = 0; bool kinds = u_n.w == 1;
  if (!u_smooth) {
    ivec2 c = spot(ivec2(floor(v + .5))); if (c.x < 0) discard; uint t = texelFetch(u_d, c, 0).r; if (t == 0u) discard; r = float(t);
    if (kinds) { kind = int(texelFetch(u_k, c, 0).r) - 1; if (kind < 0) discard; }
  } else {
    float sum = 0., tot = 0., lo = 65535., hi = 0.; vec4 share = vec4(0.);
    int n = wide > 3. ? 3 : wide > 1.5 ? 2 : 1;        // several grid points to a pixel: look in a few places and average
    for (int a = 0; a < n * n; a++) {
      vec2 at = v + ((float(a % n) + .5) / float(n) - .5) * dx + ((float(a / n) + .5) / float(n) - .5) * dy, c0 = floor(at), f = at - c0; ivec2 c = ivec2(c0);
      float four[4]; int have = 0;
      for (int k = 0; k < 4; k++) {                    // a dry point counts as nothing falling, any other point without a number is left out
        ivec2 q = spot(c + ivec2(k & 1, k >> 1)); if (q.x < 0) continue;
        float z = ((k & 1) == 1 ? f.x : 1. - f.x) * ((k >> 1) == 1 ? f.y : 1. - f.y), t = float(texelFetch(u_d, q, 0).r); four[k] = t;
        if (kinds && !u_curve) share += z * type(q); if (t == 0. && !kinds) continue;
        sum += z * t; tot += z; lo = min(lo, t); hi = max(hi, t); have++;
      }
      if (have == 4) { vec2 s = vec2(mix(four[1] - four[0], four[3] - four[2], f.y), mix(four[2] - four[0], four[3] - four[1], f.x)); soft = .4 * (abs(dot(s, dx)) + abs(dot(s, dy))); }
      if (kinds && u_curve) {                          // which kind has the largest share of the nearest nine points: smooth edges between rain and snow, no blended colours
        vec2 m = floor(at + .5), d = at - m, g[3]; g[0] = .5 * (.5 - d) * (.5 - d); g[1] = .75 - d * d; g[2] = .5 * (.5 + d) * (.5 + d);
        for (int k = 0; k < 9; k++) { int i = k % 3, j = k / 3; ivec2 q = spot(ivec2(m) + ivec2(i, j) - 1); if (q.x >= 0) share += g[i].x * g[j].y * type(q); }
      } else if (u_curve && !kinds && wide < .125 && have == 4 && paint(lo, 0) != paint(hi, 0)) {
        // Many pixels to a grid point: a curve through twelve points instead of straight lines between four, but never beyond those four.
        vec2 g[4]; g[0] = f * (-.5 + f * (1. - .5 * f)); g[1] = 1. + f * f * (1.5 * f - 2.5); g[2] = f * (.5 + f * (2. - 1.5 * f)); g[3] = f * f * (.5 * f - .5); sum = tot = 0.;
        for (int k = 1; k < 15; k++) {
          int i = k & 3, j = k >> 2; if (k == 3 || k == 12) continue; float z = g[i].x * g[j].y, t = four[(i > 1 ? 1 : 0) + (j > 1 ? 2 : 0)];
          if (i == 0 || i == 3 || j == 0 || j == 3) { ivec2 q = spot(c + ivec2(i, j) - 1); uint e = q.x < 0 ? 0u : texelFetch(u_d, q, 0).r; if (e > 0u) t = float(e); }
          sum += z * t; tot += z;
        }
        sum = clamp(sum / tot, lo, hi); tot = 1.;
      }
    }
    tot /= float(n * n); sum /= float(n * n); if (tot < .4) discard; r = sum / tot; w = smoothstep(.4, .75, tot);
    if (kinds) { float top = max(max(share.x, share.y), max(share.z, share.w)); if (top <= 0.) discard; kind = share.x == top ? 0 : share.y == top ? 1 : share.z == top ? 2 : 3; }
  }
  o = (paint(r - soft, kind) + paint(r + soft, kind)) * .5 * u_alpha * w;                // across the width of a pixel, so that the edges between steps of colour are not jagged
}`;

const RAD = Math.PI / 180, TOP = 85.0511287798066, merc = (lon, lat) => [(lon + 180) / 360, .5 - Math.asinh(Math.tan(lat * RAD)) / (2 * Math.PI)];
const range = (a, b, n) => Array.from({ length: n + 1 }, (_, k) => k === n ? b : a + (b - a) * k / n);

// Every 16th grid point (every degree or so on a latitude/longitude grid), with its place on the map.
function net(g) {
  let I, J, at;
  if (g.kind === 'll') {
    const lon = g.wrap ? [-180, 180] : [g.lon0, g.lon0 + (g.nx - 1) * g.dlon], lat = [Math.max(-TOP, g.lat0), Math.min(TOP, g.lat0 + (g.ny - 1) * g.dlat)];
    I = range(...lon, Math.ceil((lon[1] - lon[0]) / 5)).map(x => (x - g.lon0) / g.dlon); J = range(...lat, Math.ceil(lat[1] - lat[0])).map(y => (y - g.lat0) / g.dlat);
    at = (i, j) => merc(g.lon0 + i * g.dlon, g.lat0 + j * g.dlat);
  } else {
    [I, J] = [g.nx, g.ny].map(n => { const m = Math.ceil((n - 1) / 16); return [...range(0, 16 * (m - 1), m - 1), n - 1]; }); at = (i, j) => merc(...GRID.ll(g, i, j));
  }
  const n = I.length, P = new Float32Array(n * J.length * 6), T = new Uint16Array((n - 1) * (J.length - 1) * 6); let k = 0;
  for (const j of J) for (const i of I) { const [x, y] = at(i, j), X = Math.fround(x), Y = Math.fround(y); P.set([X, Y, x - X, y - Y, i, j], k); k += 6; } k = 0;
  for (let j = 0; j < J.length - 1; j++) for (let i = 0; i < n - 1; i++) { const q = j * n + i; T.set([q, q + 1, q + n, q + 1, q + n + 1, q + n], k); k += 6; }
  return { P, T };
}

// Sea-level pressure is noisy over mountains, where there is no sea. For smooth lines, blocks of points are averaged to about 24 km and then
// blurred with their neighbours, but not below about 990 mb: the tight middle of a hurricane is real.
function calm({ nx: X, ny: Y, data: D, scale, offset }, f, wrap) {
  const nx = Math.ceil(X / f), ny = Math.ceil(Y / f), lo = 990 * scale + offset, hi = 1004 * scale + offset; let a = D;
  if (f > 1) {
    a = new Uint16Array(nx * ny);
    for (let j = 0, at = 0; j < ny; j++) for (let i = 0; i < nx; i++, at++) {
      let s = 0, n = 0; for (let y = j * f, e = Math.min(Y, y + f); y < e; y++) for (let k = y * X + i * f, e = Math.min(k + f, y * X + X); k < e; k++) if (D[k]) { s += D[k]; n++; }
      if (n) a[at] = s / n + .5;
    }
  }
  if (a.includes(0)) return { nx, ny, data: a };                   // points missing: leave it at that
  const b = new Uint16Array(nx * ny), data = new Uint16Array(nx * ny), row = new Uint16Array(nx + 6);
  for (let j = 0, at = 0; j < ny; j++, at += nx) {                 // along the rows: each number plus the one before it, six times over, makes weights of 1 6 15 20 15 6 1
    row.set(a.subarray(at, at + nx), 3); for (let q = 0; q < 3; q++) { row[q] = a[wrap ? at + nx - 3 + q : at]; row[nx + 3 + q] = a[wrap ? at + q : at + nx - 1]; }
    for (let i = -6, c = 0, d = 0, e = 0, g = 0, h = 0, k = 0; i < nx; i++) {
      let x = row[i + 6], y = x + c; c = x; x = y + d; d = y; y = x + e; e = x; x = y + g; g = y; y = x + h; h = x; x = y + k; k = y; if (i >= 0) b[at + i] = x + 32 >> 6;
    }
  }
  for (let j = 0, at = 0; j < ny; j++) {                           // and up and down, 1 4 6 4 1
    const [k, l, m, n] = [-2, -1, 1, 2].map(q => (Math.min(ny - 1, Math.max(0, j + q)) - j) * nx);
    for (let i = 0; i < nx; i++, at++) {
      const t = a[at], v = 6 * b[at] + 4 * (b[at + l] + b[at + m]) + b[at + k] + b[at + n] + 8 >> 4; data[at] = t >= hi ? v : t <= lo ? t : t + (v - t) * (t - lo) / (hi - lo) + .5;
    }
  }
  return { nx, ny, data };
}

export class ModelLayer {
  constructor() {
    this.id = 'model'; this.type = 'custom'; this.renderingMode = '2d'; this.on = false; this.cur = null; this.opt = { alpha: .9, smooth: true };
    this.tex = new Map(); this.pal = new Map(); this.nets = new Map(); this.pace = 16; this.last = 0; this.slow = false;
  }

  onAdd(map, gl) { this.map = map; this.gl = gl; this.P = null; this.tex.clear(); this.pal.clear(); this.nets.clear(); }

  build(gl) {                                                      // at the first picture, not at start-up
    const sh = (t, s) => { const q = gl.createShader(t); gl.shaderSource(q, s); gl.compileShader(q); if (!gl.getShaderParameter(q, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(q)); return q; };
    const P = gl.createProgram(); gl.attachShader(P, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, FS));
    gl.bindAttribLocation(P, 0, 'p'); gl.bindAttribLocation(P, 1, 'g'); gl.linkProgram(P);
    if (!gl.getProgramParameter(P, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(P));
    this.u = {}; for (const n of ['m', 'c', 'g', 'd', 'k', 'p', 'b', 'n', 'l', 'alpha', 'px', 'smooth', 'curve']) this.u[n] = gl.getUniformLocation(P, 'u_' + n);
    this.P = P;
  }

  // pic: { grid, d: { nx, ny, data, scale, offset }, kinds? } from models.js. field decides the colours.
  show(pic, field) { this.cur = pic ? { pic, field } : null; if (this.map) this.map.triggerRepaint(); }
  set(o) { Object.assign(this.opt, o); if (this.map) this.map.triggerRepaint(); }
  free(pic) { const t = pic && this.tex.get(pic.d); if (t) { this.gl.deleteTexture(t.t); if (t.k) this.gl.deleteTexture(t.k); this.tex.delete(pic.d); } }

  load(format, nx, ny, from, type, data) {
    const gl = this.gl, t = gl.createTexture(), P = gl.TEXTURE_2D; gl.bindTexture(P, t);
    gl.texParameteri(P, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(P, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(P, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(P, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(P, 0, format, nx, ny, 0, from, type, data); return t;
  }
  texture(pic, F) {
    const gl = this.gl, d = pic.d, g = pic.grid; let e = this.tex.get(d);
    if (!e) {
      let f = 1, q = d; if (F.line) { f = Math.max(1, Math.round(24 / (g.kind === 'll' ? g.dlat * 111 : g.dx / 1000))); if (g.wrap && d.nx % f) f = 1; q = calm(d, f, g.wrap); }
      e = { nx: q.nx, ny: q.ny, f, t: this.load(gl.R16UI, q.nx, q.ny, gl.RED_INTEGER, gl.UNSIGNED_SHORT, q.data), k: pic.kinds ? this.load(gl.R8UI, d.nx, d.ny, gl.RED_INTEGER, gl.UNSIGNED_BYTE, pic.kinds) : null };
      if (this.tex.size > 2) this.free({ d: this.tex.keys().next().value });
    } else this.tex.delete(d);
    this.tex.set(d, e); return e;                                  // the newest is always last
  }
  palette(id, F, { scale, offset }) {                              // one colour for each of the 65536 raw numbers, so any key scale works without sums on the chip
    const gl = this.gl, k = [id, scale, offset].join(); let t = this.pal.get(k);
    if (!t) {
      const L = (id === 'ptype' ? [1, 2, 3, 4] : [0]).map(q => new Uint32Array(fieldLut(id, q).buffer)), px = new Uint32Array(65536 * L.length), at = r => Math.min(N - 1, Math.floor(along(id, (r - offset) / scale) * N));
      for (let r = 1; r < 65536; r += 16) {
        const e = Math.min(65536, r + 16), a = at(r), z = at(e - 1); for (let s = r; s < e; s++) { const i = a === z ? a : at(s); for (let q = 0; q < L.length; q++) px[q * 65536 + s] = L[q][i]; }
      }
      this.pal.set(k, t = this.load(gl.RGBA8, 256, 256 * L.length, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px.buffer)));
    }
    return t;
  }
  mesh(g) {
    const gl = this.gl, k = Object.values(g).join(); let m = this.nets.get(k);
    if (!m) {
      const { P, T } = net(g); m = { n: T.length, va: gl.createVertexArray() }; gl.bindVertexArray(m.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, P, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, T, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16); gl.bindVertexArray(null);
      this.nets.set(k, m);
    }
    return m;
  }

  // The curve may cost a weak chip too much at 60 pictures a second. Once moving the map has stuttered, the curve waits until the map rests.
  fine() {
    const map = this.map, now = performance.now(), dt = now - this.last; if (!map.isMoving()) { this.last = 0; return true; }
    if (this.last && dt < 400) this.pace += (Math.min(dt, 60) - this.pace) * .05; this.last = now;                 // longer than that is a finger held still
    if (this.pace > 26) this.slow = true; if (!this.slow) return true;
    if (!this.wait) { this.wait = true; map.once('moveend', () => { this.wait = false; map.triggerRepaint(); }); } return false;
  }

  render(gl, args) {
    if (!this.on || !this.cur) return;
    const { pic, field } = this.cur, g = pic.grid, d = pic.d, F = FIELDS[field], o = this.opt; if (!this.P) this.build(gl);
    gl.activeTexture(gl.TEXTURE0); const u = this.u, t = this.texture(pic, F), p = this.palette(field, F, d), n = this.mesh(g);
    // Places are counted from the middle of the screen and columns and rows from the grid point nearest to it, so nothing jitters when zoomed right in.
    const M = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args, c = this.map.getCenter(), [cx, cy] = merc(c.lng, c.lat), X = Math.fround(cx), Y = Math.fround(cy), m = new Float32Array(16);
    for (let i = 0; i < 4; i++) { m[i] = M[i]; m[4 + i] = M[4 + i]; m[8 + i] = M[8 + i]; m[12 + i] = M[i] * cx + M[4 + i] * cy + M[12 + i]; }
    const near = g.kind === 'll' ? [(c.lng - g.lon0) / g.dlon, (c.lat - g.lat0) / g.dlat] : GRID.ij(g, c.lng, c.lat);
    const b = near.map((x, i) => { const most = i ? t.ny : t.nx; return Math.max(-most, Math.min(most, Math.round((x + .5) / t.f - .5))); }), every = Math.round((F.line || 0) * d.scale);
    gl.useProgram(this.P); gl.bindVertexArray(n.va);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, t.k || t.t); gl.uniform1i(u.k, 2);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, p); gl.uniform1i(u.p, 1);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t.t); gl.uniform1i(u.d, 0);
    gl.uniformMatrix4fv(u.m, false, m); gl.uniform4f(u.c, X, Y, cx - X, cy - Y); gl.uniform3f(u.g, (b[0] + .5) * t.f - .5, (b[1] + .5) * t.f - .5, 1 / t.f);
    gl.uniform2i(u.b, b[0], b[1]); gl.uniform4i(u.n, t.nx, t.ny, g.wrap ? 1 : 0, t.k ? 1 : 0); gl.uniform2i(u.l, every, every ? (-d.offset % every + every) % every : 0);
    gl.uniform1f(u.alpha, o.alpha); gl.uniform1f(u.px, this.map.getPixelRatio()); gl.uniform1i(u.smooth, o.smooth === false ? 0 : 1); gl.uniform1i(u.curve, this.fine() ? 1 : 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
    gl.drawElements(gl.TRIANGLES, n.n, gl.UNSIGNED_SHORT, 0); gl.bindVertexArray(null);
  }
}

// The number under a point, blended between the grid points round it that have one: { v, kind }, or null where the nearest has none.
// For rain or snow a point without a number is a dry one, and the kind is found the way it is drawn, so a reading says what the colour shows.
export function sampleModel(pic, lon, lat) {
  const g = pic.grid, K = pic.kinds, { nx, ny, data, scale, offset } = pic.d, [x, y] = GRID.ij(g, lon, lat), a = Math.round(x), b = Math.round(y), i = Math.floor(x), j = Math.floor(y);
  const at = (i, j) => { if (g.wrap) i = (i % nx + nx) % nx; return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i; }, k = at(a, b); if (k < 0 || !K && !data[k]) return null;
  let sum = 0, tot = 0;
  for (let c = 0; c < 4; c++) {
    const q = at(i + (c & 1), j + (c >> 1)), t = q < 0 ? 0 : data[q] || (K ? offset : 0), w = (c & 1 ? x - i : 1 - x + i) * (c >> 1 ? y - j : 1 - y + j); if (t) { sum += t * w; tot += w; }
  }
  const v = (sum / tot - offset) / scale; if (!K || v <= 0) return { v, kind: 0 };
  const share = [0, 0, 0, 0, 0], w = (d, n) => n ? .5 * (.5 + n * d) ** 2 : .75 - d * d;
  for (let c = 0; c < 9; c++) { const m = c % 3 - 1, n = (c / 3 | 0) - 1, q = at(a + m, b + n); if (q >= 0) share[K[q]] += w(x - a, m) * w(y - b, n); }
  share[0] = 0; return { v, kind: share.indexOf(Math.max(...share)) };
}
