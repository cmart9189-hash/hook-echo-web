// Severe-weather numbers from a vertical profile, plus the Skew-T and hodograph drawings.
const Rd = 287.04, Cp = 1005.7, EPS = 0.62197, LV = 2.501e6, G = 9.80665, C0 = 273.15, KTS = 0.514444;
const es = t => 6.112 * Math.exp(17.67 * t / (t + 243.5));                 // hPa, t in C
const mix = (e, p) => EPS * e / Math.max(p - e, .1);
const tdOf = (w, p) => { const e = Math.max(1e-6, w * p / (EPS + w)), l = Math.log(e / 6.112); return 243.5 * l / (17.67 - l); };
const virt = (t, w) => (t + C0) * (1 + 0.608 * w);
const theta = (t, p) => (t + C0) * (1000 / p) ** (Rd / Cp);
function lcl(t, td, p) { const T = t + C0, D = Math.min(td, t) + C0, L = 1 / (1 / (D - 56) + Math.log(T / D) / 800) + 56; return { t: L - C0, p: p * (L / T) ** (Cp / Rd) }; }
const thetaE = (t, td, p) => { const L = lcl(t, td, p).t + C0, e = es(td), r = mix(e, p); return (t + C0) * (1000 / (p - e)) ** 0.2854 * ((t + C0) / L) ** (0.28 * r) * Math.exp((3036 / L - 1.78) * r * (1 + 0.448 * r)); };
const wet = (T, p) => { const w = mix(es(T - C0), p); return (Rd * T + LV * w) / (p * (Cp + LV * LV * w * EPS / (Rd * T * T))); };   // K per hPa
const step = (T, p, dp) => { const a = wet(T, p), b = wet(T + a * dp / 2, p + dp / 2); return T + b * dp; };

// levels: [{ p, z, t, td, u, v }] from the ground up; p in hPa, z metres above sea level, wind in m/s.
export function analyse(L) {
  L = L.filter(q => [q.p, q.z, q.t, q.td, q.u, q.v].every(Number.isFinite)).sort((a, b) => b.p - a.p); if (L.length < 6) return null;
  const s = L[0], P = [], dp = 5; for (let p = s.p; p > Math.max(100, L[L.length - 1].p); p -= dp) P.push(p);
  let k = 0; const E = P.map(p => { while (k < L.length - 2 && L[k + 1].p > p) k++; const a = L[k], b = L[k + 1], f = Math.log(a.p / p) / Math.log(a.p / b.p), i = n => a[n] + (b[n] - a[n]) * f; const q = { p, z: i('z'), t: i('t'), td: Math.min(i('td'), i('t')), u: i('u'), v: i('v') }; q.tv = virt(q.t, mix(es(q.td), p)); return q; });
  const at = (h, n) => { const z = s.z + h; for (let i = 1; i < E.length; i++) if (E[i].z >= z) { const a = E[i - 1], b = E[i], f = (z - a.z) / (b.z - a.z || 1); return a[n] + (b[n] - a[n]) * f; } return E[E.length - 1][n]; };

  function lift(t, td, p0) {                                      // follow a parcel up from p0
    const c = lcl(t, td, p0), th = theta(t, p0), w0 = mix(es(td), p0), out = []; let T = null, last = 0;
    for (const e of E) {
      if (e.p > p0 + .1) continue; let tp, w;
      if (e.p >= c.p) { tp = th * (e.p / 1000) ** (Rd / Cp) - C0; w = w0; }
      else { if (T === null) { T = c.t + C0; last = c.p; } while (last - e.p > .01) { const d = Math.max(-5, e.p - last); T = step(T, last, d); last += d; } tp = T - C0; w = mix(es(tp), e.p); }
      out.push({ p: e.p, z: e.z, t: tp, b: G * (virt(tp, w) - e.tv) / e.tv });
    }
    let el = -1, cape = 0, cin = 0, lfc = -1; const lclz = zAt(c.p) - s.z;
    // the largest positively buoyant stretch above the LCL decides LFC and EL
    let run = 0, start = -1, best = 0; for (let i = 1; i < out.length; i++) { const dz = out[i].z - out[i - 1].z, m = (out[i].b + out[i - 1].b) / 2; if (m > 0 && out[i].p <= c.p + 5) { if (start < 0) start = i - 1; run += m * dz; if (run > best) { best = run; lfc = start; el = i; } } else if (start >= 0 && m < 0) { run += m * dz; if (run <= 0) { run = 0; start = -1; } } }
    if (lfc >= 0) { for (let i = lfc + 1; i <= el; i++) { const m = (out[i].b + out[i - 1].b) / 2; if (m > 0) cape += m * (out[i].z - out[i - 1].z); } for (let i = 1; i <= lfc; i++) { const m = (out[i].b + out[i - 1].b) / 2; if (m < 0) cin += m * (out[i].z - out[i - 1].z); } }
    return { path: out, cape, cin, lclp: c.p, lcl: Math.max(0, lclz), lfc: lfc >= 0 ? Math.max(lclz, out[lfc].z - s.z) : null, el: el >= 0 ? out[el].z - s.z : null };
  }
  const zAt = p => { for (let i = 1; i < E.length; i++) if (E[i].p <= p) { const a = E[i - 1], b = E[i], f = (a.p - p) / (a.p - b.p); return a.z + (b.z - a.z) * f; } return E[E.length - 1].z; };
  const sb = lift(s.t, s.td, s.p); let n = 0, th = 0, wm = 0; for (const e of E) if (e.p >= s.p - 100) { th += theta(e.t, e.p); wm += mix(es(e.td), e.p); n++; } th /= n; wm /= n;
  const ml = lift(th * (s.p / 1000) ** (Rd / Cp) - C0, tdOf(wm, s.p), s.p); let m = E[0], me = 0; for (const e of E) if (e.p >= s.p - 300) { const q = thetaE(e.t, e.td, e.p); if (q > me) { me = q; m = e; } } const mu = lift(m.t, m.td, m.p);

  const mean = (a, b) => { let u = 0, v = 0, c = 0; for (let h = a; h <= b; h += 100) { u += at(h, 'u'); v += at(h, 'v'); c++; } return [u / c, v / c]; }, shear = h => Math.hypot(at(h, 'u') - s.u, at(h, 'v') - s.v);
  const M = mean(0, 6000), lo = mean(0, 500), hi = mean(5500, 6000), du = hi[0] - lo[0], dv = hi[1] - lo[1], d = Math.hypot(du, dv) || 1, rm = [M[0] + 7.5 * dv / d, M[1] - 7.5 * du / d], lm = [M[0] - 7.5 * dv / d, M[1] + 7.5 * du / d];
  const srh = h => { let q = 0, a = [s.u, s.v]; for (let z = 50; z <= h; z += 50) { const b = [at(z, 'u'), at(z, 'v')]; q += (b[0] - rm[0]) * (a[1] - rm[1]) - (a[0] - rm[0]) * (b[1] - rm[1]); a = b; } return q; };
  const tp = (p, k) => { for (const e of E) if (e.p <= p) return e[k]; return NaN; }, r = { sb, ml, mu, E, s, rm, lm, sh1: shear(1000), sh3: shear(3000), sh6: shear(6000), srh1: srh(1000), srh3: srh(3000), at };
  r.lr75 = s.p > 720 ? (tp(700, 't') - tp(500, 't')) / (tp(500, 'z') - tp(700, 'z')) * 1000 : NaN; r.lr03 = (s.t - at(3000, 't')) / 3;
  let pw = 0; for (let i = 1; i < E.length; i++) pw += (mix(es(E[i].td), E[i].p) + mix(es(E[i - 1].td), E[i - 1].p)) / 2 * (E[i - 1].p - E[i].p) * 100 / G; r.pw = pw / 25.4;
  let fz = null; for (let i = 1; i < E.length; i++) if (E[i - 1].t > 0 && E[i].t <= 0) { fz = E[i].z - s.z; break; } r.fz = s.t <= 0 && fz === null ? 0 : fz;
  const cl = (x, a, b) => Math.min(b, Math.max(a, x)); r.stp = Math.max(0, sb.cape / 1500 * cl((2000 - sb.lcl) / 1000, 0, 1) * Math.max(0, r.srh1) / 150 * (r.sh6 < 12.5 ? 0 : cl(r.sh6 / 20, 0, 1.5)));
  r.scp = Math.max(0, mu.cape / 1000 * Math.max(0, r.srh3) / 50 * (r.sh6 < 10 ? 0 : cl(r.sh6 / 20, 0, 1))); return r;
}

/* ---------- model profiles from Open-Meteo (HRRR) ---------- */
export const LEVELS = [1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 725, 700, 675, 650, 625, 600, 575, 550, 525, 500, 475, 450, 425, 400, 375, 350, 325, 300, 275, 250, 225, 200, 175, 150, 125, 100];
export const url = (lat, lon) => `https://api.open-meteo.com/v1/gfs?latitude=${lat}&longitude=${lon}&models=gfs_hrrr&forecast_hours=42&wind_speed_unit=ms&timeformat=unixtime&hourly=temperature_2m,dew_point_2m,surface_pressure,wind_speed_10m,wind_direction_10m,` + LEVELS.flatMap(p => ['temperature', 'dew_point', 'wind_speed', 'wind_direction', 'geopotential_height'].map(v => `${v}_${p}hPa`)).join(',');
export function profile(j, i) {
  const h = j.hourly, uv = (sp, d) => [-sp * Math.sin(d * Math.PI / 180), -sp * Math.cos(d * Math.PI / 180)], sp = h.surface_pressure && h.surface_pressure[i]; if (!Number.isFinite(sp)) return null;
  const [u, v] = uv(h.wind_speed_10m[i], h.wind_direction_10m[i]), out = [{ p: sp, z: j.elevation, t: h.temperature_2m[i], td: h.dew_point_2m[i], u, v }];
  for (const p of LEVELS) { const g = n => { const a = h[`${n}_${p}hPa`]; return a ? a[i] : null; }, z = g('geopotential_height'), t = g('temperature'), td = g('dew_point'), w = g('wind_speed'), d = g('wind_direction'); if (p >= sp - 4 || [z, t, td, w, d].some(x => x === null || x === undefined)) continue; const [a, b] = uv(w, d); out.push({ p, z, t, td, u: a, v: b }); }
  return out;
}

/* ---------- drawings ---------- */
const col = { t: '#ff5d4d', td: '#48dd93', par: '#f2d493', grid: '#2c3a3b', dry: '#4a3f2c', wet: '#24413f', ink: '#a9b8b6' };
function prep(c, h) { const w = c.clientWidth, r = Math.min(3, devicePixelRatio || 1); c.width = w * r; c.height = h * r; c.style.height = h + 'px'; const g = c.getContext('2d'); g.scale(r, r); g.font = '500 12px "Barlow Condensed"'; return [g, w]; }

export function skewT(c, R, H = 380) {
  const [g, W] = prep(c, H), x0 = 34, x1 = W - 42, y0 = 6, y1 = H - 20, pT = 100, pB = 1050, Y = p => y1 - Math.log(pB / p) / Math.log(pB / pT) * (y1 - y0), X = (t, p) => x0 + (t + 32) / 82 * (x1 - x0) + (y1 - Y(p)) * .78;
  g.save(); g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip(); const line = (pts, s, w, d) => { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.strokeStyle = s; g.lineWidth = w; g.setLineDash(d || []); g.stroke(); g.setLineDash([]); };
  for (let t = -110; t <= 50; t += 10) line([[X(t, pB), Y(pB)], [X(t, pT), Y(pT)]], t === 0 ? '#4b7fa8' : col.grid, t === 0 ? 1.4 : 1);
  for (let th = 250; th <= 440; th += 20) { const a = []; for (let p = pB; p >= pT; p -= 25) a.push([X(th * (p / 1000) ** (Rd / Cp) - C0, p), Y(p)]); line(a, col.dry, 1); }
  for (let t = -10; t <= 35; t += 9) { const a = []; let T = t + C0; for (let p = 1000; p >= 200; p -= 10) { a.push([X(T - C0, p), Y(p)]); T = step(T, p, -10); } line(a, col.wet, 1); }
  for (const p of [1000, 850, 700, 500, 300, 200]) line([[x0, Y(p)], [x1, Y(p)]], col.grid, 1);
  const { E, sb, mu } = R, par = sb.cape > 0 || mu.cape <= 0 ? sb : mu; g.beginPath(); const seg = par.path.filter(q => q.b > 0 && q.p < par.lclp + 5); if (par.cape > 25 && seg.length) { for (const q of seg) g.lineTo(X(q.t, q.p), Y(q.p)); for (const q of [...seg].reverse()) { const e = E.find(z => z.p === q.p); g.lineTo(X(e.t, e.p), Y(e.p)); } g.closePath(); g.fillStyle = '#ff5d4d33'; g.fill(); }
  line(E.map(e => [X(e.td, e.p), Y(e.p)]), col.td, 2.6); line(E.map(e => [X(e.t, e.p), Y(e.p)]), col.t, 2.6); line(par.path.map(q => [X(q.t, q.p), Y(q.p)]), col.par, 1.8, [6, 4]); g.restore();
  g.fillStyle = col.ink; g.textAlign = 'right'; g.textBaseline = 'middle'; for (const p of [1000, 850, 700, 500, 300, 200, 100]) g.fillText(p, x0 - 5, Y(p)); g.textAlign = 'center'; g.textBaseline = 'alphabetic'; for (let t = -30; t <= 40; t += 10) { const x = X(t, pB); if (x > x0 && x < x1) g.fillText(t + '°', x, H - 5); }
  const mark = (h, t) => { if (h === null) return; let p = null; for (const e of E) if (e.z - R.s.z >= h) { p = e.p; break; } if (!p) return; g.fillStyle = col.par; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(t, x0 + 4, Y(p)); g.fillRect(x0, Y(p) - .5, 3, 1.5); }; mark(par.lcl, 'LCL'); if (par.cape > 25) { if (par.lfc - par.lcl > 350) mark(par.lfc, 'LFC'); mark(par.el, 'EL'); }
  let y = 1e9; for (const e of E) { if (y - Y(e.p) < 17) continue; y = Y(e.p); barb(g, W - 20, y, e.u, e.v); }
}
export function barb(g, x, y, u, v) {
  const s = Math.hypot(u, v) / KTS; let n = Math.round(s / 5) * 5; g.strokeStyle = '#dfe8e6'; g.fillStyle = '#dfe8e6'; g.lineWidth = 1.3; if (n < 5) { g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.stroke(); return; }
  g.save(); g.translate(x, y); g.rotate(Math.atan2(-u, -v));      // the staff points to where the wind comes from
   g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -19); let q = -19; while (n >= 50) { g.moveTo(0, q); g.lineTo(7, q + 1.8); g.lineTo(0, q + 4); q += 5; n -= 50; } while (n >= 10) { g.moveTo(0, q); g.lineTo(7, q - 2.6); q += 3; n -= 10; } if (n >= 5) { if (q === -19) q += 3; g.moveTo(0, q); g.lineTo(3.8, q - 1.4); } g.stroke(); g.restore();
}
export function hodo(c, R, H = 250) {
  const [g, W] = prep(c, H), pts = []; for (let h = 0; h <= 9000; h += 100) pts.push([h, R.at(h, 'u') / KTS, R.at(h, 'v') / KTS]);
  const all = [...pts.filter(p => p[0] <= 9000).map(p => [p[1], p[2]]), [R.rm[0] / KTS, R.rm[1] / KTS], [0, 0]], xs = all.map(a => a[0]), ys = all.map(a => a[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, span = Math.max(40, Math.max(...xs) - Math.min(...xs), (Math.max(...ys) - Math.min(...ys)) * W / H * .8) * 1.25, k = Math.min(W / span, H / Math.max(35, (Math.max(...ys) - Math.min(...ys)) * 1.25)), X = u => W / 2 + (u - cx) * k, Y = v => H / 2 - (v - cy) * k;
  g.strokeStyle = col.grid; g.fillStyle = '#7b8b89'; g.lineWidth = 1; for (let r = 10; r <= 140; r += 10) { g.beginPath(); g.arc(X(0), Y(0), r * k, 0, 7); g.stroke(); if (r % 20 === 0) g.fillText(r, X(r) + 2, Y(0) - 3); } g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(W, Y(0)); g.moveTo(X(0), 0); g.lineTo(X(0), H); g.stroke();
  for (const [a, b, q] of [[0, 1000, '#ff4ee0'], [1000, 3000, '#ff5d4d'], [3000, 6000, '#48dd93'], [6000, 9000, '#f2d493']]) { g.beginPath(); pts.filter(p => p[0] >= a && p[0] <= b).forEach((p, i) => i ? g.lineTo(X(p[1]), Y(p[2])) : g.moveTo(X(p[1]), Y(p[2]))); g.strokeStyle = q; g.lineWidth = 3; g.lineJoin = 'round'; g.stroke(); }
  g.fillStyle = '#eef3f1'; for (const h of [1, 3, 6, 9]) { const p = pts[h * 10]; g.beginPath(); g.arc(X(p[1]), Y(p[2]), 3, 0, 7); g.fill(); g.fillText(h + ' km', X(p[1]) + 5, Y(p[2]) - 5); } const [a, b] = R.rm.map(q => q / KTS); g.beginPath(); g.arc(X(a), Y(b), 5, 0, 7); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); g.fillText('storm', X(a) + 8, Y(b) + 4);
}
