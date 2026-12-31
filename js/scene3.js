// Draws a storm in three dimensions: the lowest scan as the floor, a cut standing on it, see-through shells of echo, and the air as moving comets like those of particles.js.
// Knows nothing about radars or the app: storm3d.js hands it what to draw, in km east and north of the middle of the box and km above the ground.
// The shaders use only + - * / and sqrt, for the reason given in radarlayer.js. Turning is worked out here and goes to the chip as a matrix.
export const TALL = 1.7;                                          // heights are drawn this much taller, or a storm 10 miles high and 30 wide would look flat
const SEG = 20, FOV = .42;                                        // pieces of a comet; the height that the eye takes in at a distance of 1
const HEAD = '#version 300 es\nprecision highp float; precision highp int; precision highp sampler2D;\n', DARK = 'vec3(.03, .05, .055)';

const FLAT = [HEAD + `layout(location = 0) in vec3 p; layout(location = 1) in vec2 t; uniform mat4 u_m; out vec2 v; void main(){ v = t; gl_Position = u_m * vec4(p, 1.); }`,
  HEAD + `in vec2 v; out vec4 o; uniform sampler2D u_a, u_b; uniform vec4 u_c; uniform vec3 u_w; uniform int u_k;     // 0: one color, 1: the floor, 2: the cut. u_w: where the box lies in the picture of the land
void main(){
  if (u_k == 0) { o = u_c; return; }
  if (u_k == 2) { vec4 c = texture(u_a, v); if (c.a < .5) discard; o = vec4(c.rgb / c.a, 1.); return; }
  vec4 r = texture(u_a, v), m = texture(u_b, v * u_w.z + u_w.xy); o = vec4(mix(u_c.rgb, r.a > 0. ? r.rgb / r.a : r.rgb, r.a * u_c.a) * (1. - m.a) + m.rgb, 1.);
}`];
const LINE = [HEAD + `layout(location = 0) in vec2 p; layout(location = 1) in vec3 a; layout(location = 2) in vec3 b; layout(location = 3) in vec4 c; layout(location = 4) in float w;
uniform mat4 u_m; uniform vec2 u_v; out vec4 q; out float s; out float r;
void main(){
  vec4 A = u_m * vec4(a, 1.), B = u_m * vec4(b, 1.); q = c; if (A.w < .1 || B.w < .1) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 d = (B.xy / B.w - A.xy / A.w) * u_v; float l = sqrt(dot(d, d)); vec2 e = l > 1e-5 ? d / l : vec2(1., 0.); vec4 P = p.x < .5 ? A : B; r = w * .5; s = p.y * (r + 1.);
  gl_Position = vec4(P.xy + vec2(-e.y, e.x) * s / u_v * P.w, P.z - .0004 * P.w, P.w);
}`, HEAD + `in vec4 q; in float s; in float r; out vec4 o; void main(){ float a = clamp(r + .5 - abs(s), 0., 1.) * q.a; o = vec4(q.rgb * a, a); }`];
const COMET = [HEAD + `layout(location = 0) in vec2 p;   // along the comet (-1 the round cap, 0 the head, ${SEG} the end) and which side of it
layout(location = 1) in vec4 a;   // its path, how many points that has, where on it, kind
uniform sampler2D u_t; uniform mat4 u_m; uniform vec2 u_v, u_w; uniform vec2 u_s; uniform vec4 u_c[3];      // u_s: time and length of a tail, in points of a path. u_w: half its width in px, and at what distance
out vec4 v; out vec4 q;
vec4 at(float x){                 // a smooth curve through the points
  float n = a.y - 1.; x = clamp(x, 0., n); int i = int(x), y = int(a.x), e = int(n); float f = x - float(i);
  vec4 A = texelFetch(u_t, ivec2(max(i - 1, 0), y), 0), B = texelFetch(u_t, ivec2(i, y), 0), C = texelFetch(u_t, ivec2(min(i + 1, e), y), 0), D = texelFetch(u_t, ivec2(min(i + 2, e), y), 0);
  return B + .5 * f * (C - A + f * (2. * A - 5. * B + 4. * C - D + f * (3. * (B - C) + D - A)));
}
void main(){
  float f = max(p.x, 0.) / ${SEG}., all = a.y + u_s.y, h = a.z * all + u_s.x; h -= all * floor(h / all); float x = h - f * u_s.y;
  vec4 P = at(x), A = u_m * vec4(at(x + .4).xyz, 1.), B = u_m * vec4(at(x - .4).xyz, 1.), C = u_m * vec4(P.xyz, 1.), k = a.w > .5 ? u_c[2] : mix(u_c[0], u_c[1], clamp(P.w, 0., 1.));
  float on = clamp(x / 4., 0., 1.) * clamp((a.y - 1. - x) / 5., 0., 1.) * k.a; q = vec4(k.rgb, on); v = vec4(0.); if (C.w < .5 || on < .004) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 d = (A.xy / A.w - B.xy / B.w) * u_v; float l = sqrt(dot(d, d)), w = u_w.x * clamp(u_w.y / C.w, .55, 1.9), r = w * (1. - .82 * f) + 1.7; vec2 e = l > 1e-5 ? d / l : vec2(1., 0.); float c = p.x < 0. ? r : 0.;
  v = vec4(p.y * r, c, f, w); gl_Position = vec4(C.xy + (e * c + vec2(-e.y, e.x) * p.y * r) / u_v * C.w, C.z, C.w);
}`, HEAD + `in vec4 v; in vec4 q; out vec4 o; uniform float u_a;
void main(){
  float m = 1. - v.z, d = v.y > 0. ? sqrt(dot(v.xy, v.xy)) : abs(v.x), r = v.w * (1. - .82 * v.z), i = clamp(r - d + .5, 0., 1.) * q.a * m * sqrt(m), j = clamp((r + 1.2 - d) * .8 + .5, 0., 1.) * q.a * m * .8 * (1. - i);
  o = vec4(mix(q.rgb, vec3(1.), .14 * m * m) * i + ${DARK} * j, i + j) * u_a;      // only a little white at the head: more of it, and all streaks look alike
}`];
const SHELL = [HEAD + `layout(location = 0) in vec3 p; layout(location = 1) in vec3 n; uniform mat4 u_m; uniform vec3 u_h; out vec3 w; out vec3 d; void main(){ w = p * u_h; d = n; gl_Position = u_m * vec4(w, 1.); }`,
  HEAD + `in vec3 w; in vec3 d; out vec4 o; uniform vec4 u_c; uniform vec3 u_e; uniform vec4 u_k;      // u_e: the eye. u_k: the cut, and what stands before it is left away
void main(){
  if (u_k.w * (dot(u_k.xy, w.xy) - u_k.z) > .05) discard; vec3 N = d / sqrt(dot(d, d) + 1e-6), E = u_e - w; E /= sqrt(dot(E, E)); float f = abs(dot(N, E)), l = .62 + .38 * clamp(N.z * .8 + N.x * -.3 + .3, 0., 1.), a = u_c.a * (.55 + 1.6 * (1. - f) * (1. - f)); o = vec4(u_c.rgb * l * a, a);
}`];

const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };

export class Scene {
  constructor(canvas) {
    this.canvas = canvas; this.w = this.h = 0; this.lost = false; this.has = {}; this.lines = []; this.eye = [0, 0, 0]; this.M = new Float32Array(16);
    canvas.addEventListener('webglcontextlost', this.down = e => { e.preventDefault(); this.lost = true; }); canvas.addEventListener('webglcontextrestored', this.up = () => { this.lost = false; this.init(); if (this.onback) this.onback(); });
    this.gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true, stencil: false, preserveDrawingBuffer: !!window.TEST }); if (!this.gl) throw new Error('no WebGL 2'); this.init();
  }
  init() {
    const gl = this.gl, sh = (t, s) => { const q = gl.createShader(t); gl.shaderSource(q, s); gl.compileShader(q); if (!gl.getShaderParameter(q, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(q)); return q; };
    const make = ([v, f], ...U) => { const P = gl.createProgram(); gl.attachShader(P, sh(gl.VERTEX_SHADER, v)); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, f)); gl.linkProgram(P); if (!gl.getProgramParameter(P, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(P)); const u = {}; for (const n of U) u[n] = gl.getUniformLocation(P, 'u_' + n); return { P, u }; };
    this.flat = make(FLAT, 'm', 'a', 'b', 'c', 'w', 'k'); this.line = make(LINE, 'm', 'v'); this.comet = make(COMET, 't', 'm', 'v', 'w', 's', 'c', 'a'); this.shell = make(SHELL, 'm', 'h', 'c', 'e', 'k');
    const buf = (d, t = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); if (d) gl.bufferData(t, d, gl.STATIC_DRAW); return b; }, at = (i, n, type, norm, stride, off, div) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, type, norm, stride, off); if (div) gl.vertexAttribDivisor(i, div); }; this.buf = buf; this.at = at;
    this.quads = {}; for (const k of ['floor', 'cut', 'side']) { const a = gl.createVertexArray(); gl.bindVertexArray(a); const b = buf(); at(0, 3, gl.FLOAT, false, 20, 0); at(1, 2, gl.FLOAT, false, 20, 12); this.quads[k] = { a, b, n: 0 }; }
    { const a = gl.createVertexArray(); gl.bindVertexArray(a); buf(new Float32Array([0, -1, 0, 1, 1, -1, 1, 1])); at(0, 2, gl.FLOAT, false, 0, 0); const b = buf(); at(1, 3, gl.FLOAT, false, 44, 0, 1); at(2, 3, gl.FLOAT, false, 44, 12, 1); at(3, 4, gl.FLOAT, false, 44, 24, 1); at(4, 1, gl.FLOAT, false, 44, 40, 1); this.ln = { a, b, n: 0 }; }
    { const m = []; for (let s = -1; s <= SEG; s++) m.push(s, -1, s, 1); const a = gl.createVertexArray(); gl.bindVertexArray(a); buf(new Float32Array(m)); at(0, 2, gl.FLOAT, false, 0, 0); const b = buf(); at(1, 4, gl.FLOAT, false, 0, 0, 1); this.cm = { a, b, n: 0 }; } gl.bindVertexArray(null);
    this.tex = {}; for (const k of ['radar', 'map', 'cut', 'paths']) { const t = this.tex[k] = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }
    this.sharp = gl.getExtension('EXT_texture_filter_anisotropic'); this.meshes = []; for (const [k, a] of Object.entries(this.has)) this[k](...a);
  }
  destroy() { const c = this.canvas; c.removeEventListener('webglcontextlost', this.down); c.removeEventListener('webglcontextrestored', this.up); const x = this.gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); this.has = {}; }

  // ---- what there is to see ----
  picture(k, src, w, h, soft) {
    const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, this.tex[k]); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); if (src.length) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    const far = k === 'map'; gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, soft || far ? gl.LINEAR : gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, far ? gl.LINEAR_MIPMAP_LINEAR : soft ? gl.LINEAR : gl.NEAREST); if (far) { gl.generateMipmap(gl.TEXTURE_2D); if (this.sharp) gl.texParameteri(gl.TEXTURE_2D, this.sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8); }
  }
  quad(k, v) { const gl = this.gl, q = this.quads[k]; gl.bindBuffer(gl.ARRAY_BUFFER, q.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.DYNAMIC_DRAW); q.n = v.length / 5; }
  // Colors of the lowest scan, n x n places, the northwest corner first; half: km from the middle to the edge
  floor(rgba, n, half, soft) {
    this.has.floor = [rgba, n, half, soft]; this.half = half; this.picture('radar', rgba, n, n, soft); const a = .5 / n, b = 1 - a, H = half, D = -1.1; this.quad('floor', [-H, H, 0, a, a, -H, -H, 0, a, b, H, H, 0, b, a, H, -H, 0, b, b]);
    const s = []; for (const [x, y, u, v] of [[-H, -H, H, -H], [H, -H, H, H], [H, H, -H, H], [-H, H, -H, -H]]) s.push(x, y, 0, 0, 0, x, y, D, 0, 0, u, v, 0, 0, 0, u, v, 0, 0, 0, x, y, D, 0, 0, u, v, D, 0, 0); this.quad('side', s);
  }
  map(canvas, wide) { this.has.map = [canvas, wide]; this.wide = wide; this.picture('map', canvas); }      // roads and borders: a square picture of the land, wide km from its middle to the edge
  land(x, y) { this.has.land = [x, y]; this.mid0 = [x, y]; }      // where the middle of that picture is now: the box goes along with the storm
  cut(rgba, nx, nz, A, B, top, soft) { this.has.cut = [rgba, nx, nz, A, B, top, soft]; if (rgba) this.picture('cut', rgba, nx, nz, soft); const a = .5 / nx, b = 1 - a; this.quad('cut', [A[0], A[1], .02, a, 0, B[0], B[1], .02, b, 0, A[0], A[1], top, a, 1, B[0], B[1], top, b, 1]); this.AB = [A, B]; }
  strokes(L) { this.has.strokes = [L]; const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.ln.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L.flatMap(([a, b, c, w]) => [...a, ...b, ...c, w])), gl.DYNAMIC_DRAW); this.ln.n = L.length; }      // [from, to, color, px]
  shells(L) {                                                     // [{ P, T, color: [r, g, b, a] }], the outermost first
    this.has.shells = [L]; const gl = this.gl; for (const m of this.meshes) { gl.deleteVertexArray(m.a); gl.deleteBuffer(m.b); gl.deleteBuffer(m.i); }
    this.meshes = L.filter(s => s && s.T.length).map(s => { const a = gl.createVertexArray(); gl.bindVertexArray(a); const b = this.buf(s.P); this.at(0, 3, gl.SHORT, true, 12, 0); this.at(1, 3, gl.SHORT, true, 12, 6); const i = this.buf(s.T, gl.ELEMENT_ARRAY_BUFFER); gl.bindVertexArray(null); return { a, b, i, n: s.T.length, color: s.color }; });
  }
  // The paths of the air: P holds points points for each (x, y, z, and how much of it is updraft), len how many of them count, kind 1 for the rear-flank downdraft. every: points of a path to a comet
  air(P, len, kind, points, every) {
    this.has.air = [P, len, kind, points, every]; const gl = this.gl, n = len.length; this.cm.n = 0; if (!n) return; gl.bindTexture(gl.TEXTURE_2D, this.tex.paths); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, points, n, 0, gl.RGBA, gl.FLOAT, P); let seed = 3; const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647, L = [];
    for (let k = 0; k < n; k++) { const m = Math.max(1, Math.round(len[k] / every)), o = rnd(); for (let i = 0; i < m; i++) L.push([k, len[k], (o + (i + rnd() * .5) / m) % 1, kind[k]]); } for (let i = L.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [L[i], L[j]] = [L[j], L[i]]; }      // in no order, so that fewer of them can be drawn on a slow phone
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cm.b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L.flat()), gl.STATIC_DRAW); this.cm.n = L.length;
  }

  // ---- the eye ----
  size(w, h, r) { const c = this.canvas, a = Math.round(w * r), b = Math.round(h * r); this.w = w; this.h = h; this.r = r; if (c.width !== a || c.height !== b) { c.width = a; c.height = b; } }
  // az: the direction it looks in (0 north), up: degrees above the floor, far: km away from what it looks at (x, y, z). mid: where on the screen that is, from the middle, in px
  look({ az, up, far, x = 0, y = 0, z = 0 }, mid = [0, 0]) {
    const R = Math.PI / 180, sa = Math.sin(az * R), ca = Math.cos(az * R), su = Math.sin(up * R), cu = Math.cos(up * R), f = [sa * cu, ca * cu, -su], s = [ca, -sa, 0], u = [sa * su, ca * su, cu], Z = z * TALL, e = [x - f[0] * far, y - f[1] * far, Z - f[2] * far], d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const V = new Float32Array([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -d(s, e), -d(u, e), d(f, e), 1]), n = Math.max(.5, far - 90), m = far + 160, k = 1 / FOV, P = new Float32Array([k * this.h / this.w, 0, 0, 0, 0, k, 0, 0, -mid[0] * 2 / this.w, mid[1] * 2 / this.h, -(m + n) / (m - n), -1, 0, 0, -2 * m * n / (m - n), 0]);
    this.M = mul(mul(P, V), new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, TALL, 0, 0, 0, 0, 1])); this.eye = [e[0], e[1], e[2] / TALL]; this.far = far; this.axes = { s, u, f, e }; this.mid = mid;
  }
  // A place as px from the top left of the canvas, with its distance; null behind the eye
  spot([x, y, z]) { const M = this.M, w = M[3] * x + M[7] * y + M[11] * z + M[15]; return w < .5 ? null : [((M[0] * x + M[4] * y + M[8] * z + M[12]) / w + 1) / 2 * this.w, (1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / w) / 2 * this.h, w]; }
  // The place on the floor (or at height z) under a point of the screen, null above the horizon
  under(px, py, z = 0) {
    const { s, u, f, e } = this.axes, a = (px - this.w / 2 - this.mid[0]) * 2 / this.h * FOV, b = (this.h / 2 + this.mid[1] - py) * 2 / this.h * FOV, d = [0, 1, 2].map(i => f[i] + s[i] * a + u[i] * b), t = (z * TALL - e[2]) / d[2]; return t > 0 ? [e[0] + d[0] * t, e[1] + d[1] * t] : null;
  }

  // ---- one picture ----
  // o: { cut, body, air: is it shown, time: in points of a path, tail, colors: [inflow, updraft, rear flank] as [r, g, b, a], share: how many of the comets, back, ground: colors }
  draw(o) {
    const gl = this.gl, M = this.M, { floor, cut, side } = this.quads; if (this.lost || !this.w) return; gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(...o.back, 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    const bind = (i, k) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, this.tex[k]); }, F = this.flat, tri = (q, mode = gl.TRIANGLE_STRIP) => { gl.bindVertexArray(q.a); gl.drawArrays(mode, 0, q.n); }; gl.useProgram(F.P); gl.uniformMatrix4fv(F.u.m, false, M); gl.uniform1i(F.u.a, 0); gl.uniform1i(F.u.b, 1); bind(0, 'radar'); bind(1, 'map');
    if (floor.n) { gl.uniform1i(F.u.k, 0); gl.uniform4f(F.u.c, .135, .19, .215, 1); tri(side, gl.TRIANGLES); const [x, y] = this.mid0 || [0, 0], H = this.half, W = this.wide || H, a = .5 / this.has.floor[1], s = H / W / (1 - 2 * a); gl.uniform3f(F.u.w, .5 - (H + x) / 2 / W - s * a, .5 + (y - H) / 2 / W - s * a, s); gl.uniform1i(F.u.k, 1); gl.uniform4f(F.u.c, ...o.ground, o.faint || .94); tri(floor); }
    if (o.cut && this.has.cut && this.has.cut[0]) { bind(0, 'cut'); gl.uniform1i(F.u.k, 2); tri(cut); }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    if (o.body && this.meshes.length) {
      const q = this.shell, [A, B] = this.AB || [[0, 0], [1, 0]], nx = B[1] - A[1], ny = A[0] - B[0], l = Math.sqrt(nx * nx + ny * ny) || 1, c = (nx * A[0] + ny * A[1]) / l, side = Math.sign((nx * this.eye[0] + ny * this.eye[1]) / l - c); gl.useProgram(q.P); gl.uniformMatrix4fv(q.u.m, false, M); gl.uniform3f(q.u.h, this.half * 32767 / 32000, this.half * 32767 / 32000, 20 * 32767 / 32000); gl.uniform3f(q.u.e, ...this.eye); gl.uniform4f(q.u.k, nx / l, ny / l, c, o.cut && o.open ? side : 0); gl.enable(gl.CULL_FACE);
      const one = (m, face) => { gl.cullFace(face); gl.uniform4f(q.u.c, ...m.color); gl.bindVertexArray(m.a); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_INT, 0); }; for (const m of this.meshes) one(m, gl.FRONT); for (const m of [...this.meshes].reverse()) one(m, gl.BACK); gl.disable(gl.CULL_FACE);      // the far sides from the outside in, then the near ones from the inside out
    }
    if (this.ln.n) { gl.useProgram(this.line.P); gl.uniformMatrix4fv(this.line.u.m, false, M); gl.uniform2f(this.line.u.v, this.canvas.width / 2, this.canvas.height / 2); gl.bindVertexArray(this.ln.a); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.ln.n); }
    if (o.air && this.cm.n) {
      const q = this.comet, n = Math.round(this.cm.n * (o.share || 1)); gl.useProgram(q.P); bind(0, 'paths'); gl.uniform1i(q.u.t, 0); gl.uniformMatrix4fv(q.u.m, false, M); gl.uniform2f(q.u.v, this.canvas.width / 2, this.canvas.height / 2); gl.uniform2f(q.u.w, 1.25 * this.r, this.far); gl.uniform2f(q.u.s, o.time, o.tail); gl.uniform4fv(q.u.c, o.colors.flat()); gl.bindVertexArray(this.cm.a);
      for (const [f, a] of [[gl.GREATER, .2], [gl.LEQUAL, 1]]) { gl.depthFunc(f); gl.uniform1f(q.u.a, a); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEG + 2) * 2, n); }      // first, faintly, those behind the cut
    }
    gl.bindVertexArray(null); gl.depthMask(true);
  }
}
