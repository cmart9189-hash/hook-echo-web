// Draws one radar sweep on the map. The graphics chip works out, for every pixel, which gate of
// which ray it falls in, so there is no triangle mesh and any zoom stays sharp.
//
// Phone graphics chips are allowed to be sloppy with sin, cos, atan and the like, and some are: the
// built-in atan put the whole picture 26 km too far north on one. So the geometry below uses nothing
// but + - * / and sqrt, which every chip gets right. Keep it that way (test/checks/geometry.js looks).
import { RAD, RE, KA } from './geo.js';
import { lut, table, N } from './palettes.js';

const VS = `#version 300 es
precision highp float;
in vec2 p; uniform mat4 u_m; uniform vec2 u_ext; out vec2 v;
void main(){ v = p * u_ext; gl_Position = u_m * vec4(v, 0., 1.); }`;

// type: the picture of what falls. It is a program of its own, made when first asked for, so that nothing about it can get in the way of the others.
const FS = type => `#version 300 es${type ? '\n#define TYPE' : ''}
precision highp float; precision highp int; precision highp usampler2D; precision highp sampler2D;
in vec2 v; out vec4 o;
uniform usampler2D u_d; uniform sampler2D u_p;
uniform vec2 u_lat;      // sin, cos of the radar's latitude
uniform vec4 u_k, u_k2;  // turns map up-down distance into latitude, as a power series about the radar
uniform vec4 u_gate;     // first gate, spacing, sin and cos of the tilt
uniform ivec2 u_size;    // gates, rays
uniform vec2 u_conv;     // scale, offset
uniform vec2 u_rng;      // colour table min, max
uniform vec3 u_storm;    // storm motion east, north (m/s), on/off
uniform float u_floor, u_alpha, u_smooth;
const float PI = 3.14159265358979, RE = ${RE.toFixed(1)}, KA = ${KA.toFixed(1)};

float sn(float x){ float q = x * x; return x * (1. - q / 6. * (1. - q / 20. * (1. - q / 42.))); }          // small angles only
float cs(float x){ float q = x * x; return 1. - q / 2. * (1. - q / 12. * (1. - q / 30.)); }
float bearing(vec2 d){                                                             // of (east, north), 0 to 2 pi
  vec2 a = abs(d); float t = min(a.x, a.y) / max(max(a.x, a.y), 1e-20), q = t * t;
  float r = t * (1. + q * (-.3333314528 + q * (.1999355085 + q * (-.1420889944 + q * (.1065626393 + q * (-.0752896400 + q * (.0429096138 + q * (-.0161657367 + q * .0028662257))))))));
  if (a.x > a.y) r = PI * .5 - r; if (d.y < 0.) r = PI - r; if (d.x < 0.) r = 2. * PI - r; return r;
}

#ifdef TYPE
uniform sampler2D u_ta, u_tb;                    // how likely rain, ice and snow are, at the full hour before and the one after
uniform vec4 u_tw; uniform float u_tf;           // from the map to those two; how far the time is from the one to the other, below 0: they are not there yet
uint raw(int g, int r){ if (g < 0 || g >= u_size.x) return 0u; r = (r + u_size.y) % u_size.y; uint q = texelFetch(u_d, ivec2(g, r), 0).r; return (q & 512u) != 0u ? 0u : q & 255u; }      // 512: no precipitation (echo.js)
float kind(ivec2 at){                            // a row of the colour table. The same rule as kindOf() in ptypelogic.js
  float k = 0.; if (u_tf >= 0.) {
    vec2 q = v * u_tw.xy + u_tw.zw; vec4 T = mix(texture(u_ta, q), texture(u_tb, q), u_tf); float s = T.r + T.b;
    if (T.a > .5) k = T.g >= T.r && T.g >= T.b ? 3. : T.g < .5 * s && min(T.r, T.b) > .25 * s ? 2. : T.r >= T.b ? 1. : 4.;
  }
  return k < 1.5 && (texelFetch(u_d, at, 0).r & 256u) != 0u ? 5. : k;              // 256: hail. Where it is cold enough for snow, a strong echo is melting snow
}
#else
uniform uint u_mask;                             // for the echo tops 127: 128 is a mark on its own there (tops.js), for places where the storm goes on above what the radar sees
uint raw(int g, int r){ if (g < 0 || g >= u_size.x) return 0u; r = (r + u_size.y) % u_size.y; return texelFetch(u_d, ivec2(g, r), 0).r & u_mask; }
#endif
float val(uint q){ return (float(q) - u_conv.y) / u_conv.x; }

void main(){
  float t = v.y, dp = t * (u_k.x + t * (u_k.y + t * (u_k.z + t * (u_k.w + t * (u_k2.x + t * (u_k2.y + t * (u_k2.z + t * u_k2.w)))))));
  float sd = sn(dp), sh = sn(dp * .5), sl = sn(v.x * .5), cp = u_lat.y * cs(dp) - u_lat.x * sd;
  float a = sh * sh + u_lat.y * cp * sl * sl;
  float s = 2. * RE * sqrt(a) * (1. + a * (1. / 6. + a * (3. / 40. + a * 5. / 112.)));                      // ground distance
  vec2 to = vec2(sn(v.x) * cp, sd + 2. * u_lat.x * cp * sl * sl);                  // east, north from the radar
  float az = bearing(to), al = s / KA, sa = sn(al), r = KA * sa / (u_gate.w * cs(al) - u_gate.z * sa);      // along the beam
  float gf = (r - u_gate.x) / u_gate.y, rf = az / (2. * PI) * float(u_size.y);
  int g = int(floor(gf + .5)), k = int(floor(rf));
  if (gf < -.5 || g >= u_size.x) discard;
  float x, w = 1.; uint q = raw(g, k);
  if (u_smooth > .5) {
    float fx = fract(gf), fy = fract(rf - .5); int g0 = int(floor(gf)), k0 = int(floor(rf - .5));
    float sum = 0., tot = 0., near = q > 1u ? val(q) : 1e9;
    for (int i = 0; i < 4; i++) {
      int di = i & 1, dj = i >> 1; uint t = raw(g0 + di, k0 + dj); if (t < 2u) continue;
      float z = val(t); if (u_smooth > 1.5 && near < 1e8 && abs(z - near) > 18.) continue;
      float c = (di == 1 ? fx : 1. - fx) * (dj == 1 ? fy : 1. - fy); sum += z * c; tot += c;
    }
    if (tot < .4) { if (q != 1u) discard; } else { x = sum / tot; w = smoothstep(.4, .75, tot); q = 2u; }
  } else x = val(q);
  if (q == 0u) discard;
  if (q == 1u) { o = vec4(.31, .20, .38, 1.) * (.62 * u_alpha); return; }          // range folded
  if (u_storm.z > .5) x -= dot(u_storm.xy, to) / max(length(to), 1e-9);
  if (x < u_floor) discard;
#ifndef TYPE
  if (u_mask == 127u && (texelFetch(u_d, ivec2(max(g, 0), k), 0).r & 128u) != 0u) w *= .5;
#endif
#ifdef TYPE
  vec4 c = texture(u_p, vec2((x - u_rng.x) / (u_rng.y - u_rng.x), (kind(ivec2(clamp(g, 0, u_size.x - 1), k)) + .5) / 6.));
#else
  vec4 c = texture(u_p, vec2((x - u_rng.x) / (u_rng.y - u_rng.x), .5));
#endif
  float A = c.a * u_alpha * w; o = vec4(c.rgb * A, A);
}`;

const psiOf = lat => Math.asinh(Math.tan(lat * RAD));
const series = lat => {                                             // latitude = lat + k0 t + k1 t^2 + ... for t up or down the map
  const c = [Math.cos(lat * RAD)], s = [Math.sin(lat * RAD)], k = [];
  for (let n = 0; n < 8; n++) { k.push(c[n] / (n + 1)); let a = 0, b = 0; for (let j = 0; j <= n; j++) { a += s[j] * c[n - j]; b += c[j] * c[n - j]; } c.push(-a / (n + 1)); s.push(b / (n + 1)); }
  return k;
};

export class RadarLayer {
  constructor() { this.id = 'radar'; this.type = 'custom'; this.renderingMode = '2d'; this.tex = new Map(); this.pal = new Map(); this.maps = new Map(); this.falls = null; this.on = true; this.cur = null; this.opt = { alpha: .9, smooth: 0, floor: -99, storm: null }; }

  onAdd(map, gl) {
    this.map = map; this.gl = gl;
    const sh = (t, s) => { const q = gl.createShader(t); gl.shaderSource(q, s); gl.compileShader(q); if (!gl.getShaderParameter(q, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(q)); return q; };
    this.make = type => {
      const P = gl.createProgram(), u = {}; gl.attachShader(P, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(P, sh(gl.FRAGMENT_SHADER, FS(type)));
      gl.bindAttribLocation(P, 0, 'p'); gl.linkProgram(P);
      if (!gl.getProgramParameter(P, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(P));
      for (const n of ['m', 'ext', 'd', 'p', 'lat', 'k', 'k2', 'gate', 'size', 'conv', 'rng', 'storm', 'floor', 'alpha', 'smooth', 'mask', 'ta', 'tb', 'tw', 'tf']) u[n] = gl.getUniformLocation(P, 'u_' + n);
      return { P, u };
    };
    this.one = this.make(false); this.two = null;
    this.vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.va = gl.createVertexArray(); gl.bindVertexArray(this.va); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
    this.tex.clear(); this.pal.clear(); this.maps.clear();
  }

  // sweep: a result from the worker plus { lat, lon }. product decides the colours.
  show(sweep, product) { this.cur = sweep ? { s: sweep, product } : null; if (this.map) this.map.triggerRepaint(); }
  set(o) { Object.assign(this.opt, o); if (this.map) this.map.triggerRepaint(); }
  changed(sweep) { const t = this.tex.get(sweep.d); if (t) t.stale = true; if (this.map) this.map.triggerRepaint(); }
  // A map of what falls, from ptype.js.
  fall(m) {
    const gl = this.gl; let t = this.maps.get(m); if (t) return t; this.maps.set(m, t = gl.createTexture()); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, m.win.nx, m.win.ny, 0, gl.RGBA, gl.UNSIGNED_BYTE, m.data);
    for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b); return t;
  }
  drop(m) { const t = this.maps.get(m); if (t) { this.gl.deleteTexture(t); this.maps.delete(m); } }
  free(sweep) { const t = sweep && this.tex.get(sweep.d); if (t) { this.gl.deleteTexture(t.t); this.tex.delete(sweep.d); } if (sweep && this.cur && this.cur.s === sweep) this.cur = null; }      // drawn once more, it would come back here for good

  texture(s) {
    const gl = this.gl, d = s.d; let e = this.tex.get(d);
    if (e && !e.stale) return e.t;
    if (!e) {
      e = { t: gl.createTexture() }; this.tex.set(d, e); gl.bindTexture(gl.TEXTURE_2D, e.t);
      for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
    } else gl.bindTexture(gl.TEXTURE_2D, e.t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (d.bits === 16) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, d.ng, s.n, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, d.data);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, d.ng, s.n, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, d.data);
    e.stale = false; return e.t;
  }
  palette(id) {
    const gl = this.gl; let t = this.pal.get(id);
    if (!t) {
      this.pal.set(id, t = gl.createTexture()); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, lut(id).length / N / 4, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut(id));
      for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b);
    }
    return t;
  }

  render(gl, args) {
    if (!this.on || !this.cur) return;
    const { s, product } = this.cur, d = s.d, T = table(product), o = this.opt, type = product === 'TYPE', { P, u } = type ? this.two = this.two || this.make(true) : this.one, F = type && this.falls ? this.falls(s) : null;
    gl.activeTexture(gl.TEXTURE0); const t0 = this.texture(s), t1 = this.palette(product), ta = F && this.fall(F.a), tb = F && this.fall(F.b);
    // The matrix is moved to the radar in double precision first, so nothing jitters when zoomed right in.
    const M = args.defaultProjectionData ? args.defaultProjectionData.mainMatrix : args, k = 1 / (2 * Math.PI), psi = psiOf(s.lat);
    const mx = (s.lon + 180) / 360, my = 0.5 - psi * k, m = new Float32Array(16);
    for (let i = 0; i < 4; i++) { m[i] = M[i] * k; m[4 + i] = -M[4 + i] * k; m[8 + i] = M[8 + i]; m[12 + i] = M[i] * mx + M[4 + i] * my + M[12 + i]; }
    const reach = Math.min(480e3, d.r0 + d.dr * d.ng + 5e3) / RE, ext = reach / Math.cos((Math.abs(s.lat) + reach / RAD) * RAD);
    gl.useProgram(P); gl.bindVertexArray(this.va);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t0); gl.uniform1i(u.d, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, t1); gl.uniform1i(u.p, 1);
    if (type) {                                                     // the samplers get units of their own even when there is nothing in them
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, ta || t1); gl.uniform1i(u.ta, 2); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tb || t1); gl.uniform1i(u.tb, 3); gl.uniform1f(u.tf, F ? F.f : -1);
      if (F) { const w = F.a.win, a = 1 / w.s; gl.uniform4f(u.tw, k * a / w.nx, -k * a / w.ny, ((mx - w.x0) * a + .5) / w.nx, ((my - w.y0) * a + .5) / w.ny); }
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.uniformMatrix4fv(u.m, false, m); gl.uniform2f(u.ext, ext, ext);
    const K = series(s.lat), tilt = s.elev * RAD; gl.uniform2f(u.lat, Math.sin(s.lat * RAD), Math.cos(s.lat * RAD)); gl.uniform4f(u.k, ...K.slice(0, 4)); gl.uniform4f(u.k2, ...K.slice(4));
    gl.uniform4f(u.gate, d.r0, d.dr, Math.sin(tilt), Math.cos(tilt)); gl.uniform2i(u.size, d.ng, s.n); gl.uniform2f(u.conv, d.scale, d.offset); gl.uniform2f(u.rng, T.min, T.max);
    const st = product === 'SRV' && o.storm; gl.uniform3f(u.storm, st ? o.storm[0] : 0, st ? o.storm[1] : 0, st ? 1 : 0);
    gl.uniform1f(u.floor, product === 'REF' || type ? o.floor : -999); gl.uniform1f(u.alpha, o.alpha); if (!type) gl.uniform1ui(u.mask, product === 'TOP' ? 127 : 0xffff);
    gl.uniform1f(u.smooth, o.smooth ? (T.wind && product !== 'SW' || product === 'ROT' ? 2 : 1) : 0);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST); gl.disable(gl.STENCIL_TEST); gl.disable(gl.CULL_FACE);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
  }
}

// The value under a point: { v, raw, r (slant m), az, over (see reads() in palettes.js) }, for what falls also the marks of echo.js: 256 hail, 512 no precipitation, 1024 or debris.
export function sample(s, product, d, az, storm) {
  const q = s.d, r = KA * Math.sin(d / KA) / Math.cos(s.elev * RAD + d / KA), g = Math.round((r - q.r0) / q.dr), row = Math.floor(az / 360 * s.n) % s.n;
  let raw = g >= 0 && g < q.ng ? q.data[row * q.ng + g] : 0; const mark = product === 'TYPE' ? raw & ~255 : product === 'TOP' ? raw & 128 : 0; raw -= mark;
  let v = raw > 1 ? (raw - q.offset) / q.scale : null;
  if (v !== null && product === 'SRV' && storm) v -= storm[0] * Math.sin(az * RAD) + storm[1] * Math.cos(az * RAD);
  return { v, raw, r, az, mark, over: product === 'TOP' && v !== null && mark > 0 };
}
