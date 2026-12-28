// The tornado finder on the map. The radar worker looks over the lowest tilt of every scan in the loop (tornado.js). Here what it found is followed from scan to scan, marked, and explained.
import { $, settings, saveSettings, clock, esc, desk, say } from './util.js';
import { dest, inverse, compass, ground, MI, KT, RAD } from './geo.js';
import { lut, table, N } from './palettes.js';
import * as ov from './overlays.js';
import { follow, track, facts, percent, strength, rating, ratingSaid, bars, size, sized, span, LEVELS, EF, GAP, MIN } from './torlogic.js';
import { nearby } from './tools.js';
import { S, ctx, sheet, closeSheet, overlay, setSource, chips, paint, cells, goTo } from './app.js';

const KEEP = 100 * MIN, LATE = 7 * MIN;                            // how long a live scan's findings are kept, and for how long they stay up while the next scan is not looked at yet
const badge = l => `<i class="tor" style="--c1:${LEVELS[l].c}"><svg><use href="#i-tornado"/></svg></i>`;
const wide = matchMedia('(min-width:760px),(min-width:560px) and (max-height:480px)');                 // the sheet stands beside the map instead of below it
const put = (id, h) => { const e = $(id); if (e && e._h !== h) e.innerHTML = e._h = h; };
const cap = s => s[0].toUpperCase() + s.slice(1), off = s => ctx.me ? inverse(ctx.me.lat, ctx.me.lon, s.lat, s.lon) : { d: 9e9 };

export class Finder {
  constructor(map, engine) { Object.assign(this, { map, engine, looks: [], asked: new WeakMap(), busy: 0, gen: -1, n: 0, on: false, key: '' }); }      // n: goes up with every look
  show(view) { const on = settings.layers.tornado && ov.fits('tornado', view); if (on !== this.on) { this.on = on; this.asked = new WeakMap(); } this.scan(); }

  // Something is new: another frame on screen, more frames in the loop, or the next piece of a live scan.
  scan() { const E = this.engine; if (this.gen !== E.gen) { this.gen = E.gen; this.looks = []; this.asked = new WeakMap(); } if (this.on) this.work(); this.draw(); }

  // The look that belongs to a frame. A scan out of the archive has one. A live scan repeats its lowest tilt, and the worker says which of them is the frame's: its number is kept in f.cut.
  // The wind comes a moment after the echo, so at first that may be the one before. f.sure: no closer one can come. Until the worker has answered, the time tells, or the marks would jump with every change of the product.
  of(f) { return this.looks.find(L => L.vol === f.vol.id && (!f.vol.liveVol || (f.cut ? L.num === f.cut : L.t > f.t - 5e3 && L.t < f.t + MIN * .75))); }
  // The look for the frame on screen. A scan that is still coming in has none for a while: until then, the one before it.
  now() { const f = this.engine.frame; return f ? this.of(f) || f.vol.liveVol && this.looks.filter(L => L.t < f.t + 5e3 && f.t - L.t < LATE).pop() || null : null; }

  coming(f) { const v = this.engine.live; return !!v && f.vol === v && !v.ended; }      // its scan is still coming in
  work() {                                                         // two at a time: the frame on screen, then those around it or the newest
    const E = this.engine, now = E.frame; if (!now) return; const far = f => f === now ? -1 : E.archive ? Math.abs(f.t - now.t) : 1e14 - f.t, tick = f => this.coming(f) ? E.liveAt : f.vol.liveVol ? 2 : 1;
    for (const f of [...E.frames].sort((a, b) => far(a) - far(b))) { if (this.busy > 1) return; if (!f.vol.own && !(f.sure && this.of(f)) && this.asked.get(f) !== tick(f)) { this.asked.set(f, tick(f)); this.look(f); } }
  }
  async look(f) {
    const E = this.engine, g = this.gen; this.busy++; let r = null, lost = false;
    try { r = await E.spots(f, this.looks.filter(L => L.vol === f.vol.id).map(L => L.num)); } catch { lost = true; }
    this.busy--; if (g !== E.gen) return this.scan(); if (r) { f.cut = r.num; f.sure = r.sure; f.torn = 0; if (!r.known) this.take(f, r); } else if (lost) { f.torn = (f.torn || 0) + 1; clearTimeout(f.wait); f.wait = setTimeout(() => { if (g === E.gen && f.torn) { this.asked.delete(f); this.scan(); } }, Math.min(3e5, 2e4 * f.torn)); }      // the line dropped: once more in a while, then less and less often
    if (this.on) this.work(); this.draw();
  }
  mend() { for (const f of this.engine.frames) if (f.torn) { f.torn = 0; this.asked.delete(f); } this.scan(); }      // the line is back: all that failed, at once
  take(f, r) {
    const E = this.engine, at = s => { const [lo, la] = dest(r.lat, r.lon, s.az / RAD, ground(s.r, r.elev)); return { ...s, lat: la, lon: lo }; }, old = E.archive ? 0 : Date.now() - KEEP, loop = new Set(E.frames.map(x => x.vol.id));
    const stays = L => loop.has(L.vol) ? L.vol !== f.vol.id || L.num !== r.num : L.t > old && Math.abs(L.t - r.t) > 2e4;      // the live pieces of a scan take the place of its file, with the very same sweep: that counts once
    this.looks = [...this.looks.filter(stays), { vol: f.vol.id, num: r.num, t: r.t, elev: r.elev, cc: r.cc, spots: r.spots.map(at) }].sort((a, b) => a.t - b.t); follow(this.looks); this.n++; this.key = ''; this.draw();
  }

  home(s) { return this.looks.find(L => L.spots.includes(s)) || null; }      // the look a finding is from. What is on screen may be another one by now
  // The look for a time in a past storm, or the newest one there is.
  seen(t, past) { if (!this.on) return null; let b = null; for (const L of this.looks) { const d = Math.abs(L.t - t); if (d < (past ? 5 : 15) * MIN && !(past && b && d >= Math.abs(b.t - t))) b = L; } return b; }
  marked(L) { return L ? L.spots.filter(s => s.level >= settings.tornado.from).sort((a, b) => b.level - a.level || b.q - a.q) : []; }      // its marks, the surest first
  list() { return this.marked(this.on && this.now()); }
  draw() {
    const E = this.engine, L = this.on ? this.now() : null, P = this.list();
    if (E.older && !E.torn && !E.archive && !E.lean && this.back !== E.gen && P.some(s => s.level > 1)) { this.back = E.gen; E.history(L.t - EF.over - MIN); }      // On mobile data only the newest scan is loaded at first. A likely tornado is worth the half hour before it: how strong it would be shows when it is at its strongest, and one scan alone often says too little. (torn: some that failed will come by themselves)
    this.write(); if (ctx.tornado) ctx.tornado.turn(); if (ctx.size) ctx.size.write(); const key = L ? [L.vol, L.num, P.length, settings.tornado.from, settings.layers.size].join() : ''; const page = $('#t-found'); if (page) { const h = this.found(); if (page._h !== h) page.innerHTML = page._h = h; }
    if (key === this.key) return this.chip(P); this.key = key;
    const wide = P.map(s => s.level > 1 && settings.layers.size ? this.size(s) : null);
    ov.setTornado(this.map, P.map((s, i) => ({ i, lat: s.lat, lon: s.lon, level: s.level, p: percent(s), ef: s.level > 1 && this.ef(s) ? '~' + rating(this.ef(s)) : '', wide: wide[i] ? sized(wide[i]) : '', size: wide[i], trail: ctx.paths && ctx.paths.view && (q => q && ctx.paths.drawn_(q, L.t))(ctx.paths.at(s.lat, s.lon, L.t)) ? [] : track(this.looks, L, s).map(([, q]) => [q.lon, q.lat]) }))); this.chip(P); if (ctx.odds) ctx.odds.turn();
  }
  where(s) { const { d, az } = off(s); return this.engine.archive || d > 4e5 ? nearby(s.lat, s.lon) : d < 1.5 * MI ? 'right where you are' : `${Math.round(d / MI)} mi ${compass(az)} of you`; }
  // From which scan of the half hour on it could follow a mark up to L: not over a gap, where one is missing.
  since(L) { let a = L; for (const K of this.looks.filter(K => K.t < L.t).reverse()) { if (a.t - K.t > GAP || L.t - K.t > EF.over) break; a = K; } return a; }
  alone(L) { return L.t - this.since(L).t <= 3e4; }      // no scan before it has been looked at: on mobile data, or because they are still coming in
  // How strong it would be, and what that goes by.
  ef(s) {
    const L = this.home(s), g = L && strength(track(this.looks, L, s)); if (!g) return null; const a = this.since(L);
    return { ...g, from: this.alone(L) ? 'in a single scan' : L.t - a.t < 20 * MIN ? `at its strongest since ${this.time(a)}` : 'at its strongest in the last half hour' };
  }
  size(s) { const L = this.home(s); return L && size(track(this.looks, L, s)); }      // how wide it would be
  go(s, zoom = Math.max(this.map.getZoom(), 9)) { this.map.flyTo({ center: [s.lon, s.lat], zoom, offset: desk() || ctx.split.on ? [0, 0] : wide.matches ? [215, 0] : [0, -innerHeight * .175], speed: 1.8 }); }      // an offset, because the map would keep a padding for good
  chip(P) {                                                        // under the radar's name: a likely tornado in the scan on screen
    const e = $('#hud-tor'), H = P.filter(s => s.level > 1), mine = !this.engine.archive && ctx.me, s = mine ? H.reduce((a, b) => !a || off(b).d < off(a).d ? b : a, null) : H[0]; e.hidden = !s; if (!s) return;
    const text = `${H.length > 1 ? `${H.length} likely tornadoes` : LEVELS[s.level].n}<small>${esc(cap((H.length > 1 ? mine ? 'nearest ' : 'surest ' : '') + this.where(s)))}</small>`, c = LEVELS[Math.max(...H.map(s => s.level))].c;
    if (e._t !== text + c) { e._t = text + c; e.style.setProperty('--c1', c); e.innerHTML = `<svg><use href="#i-tornado"/></svg><span>${text}</span>`; }
  }
  tapped() { const P = this.list().filter(s => s.level > 1); if (P.length === 1) this.detail(P[0], true); else this.open(); }
  tap([lon, lat]) { const s = this.list().map(s => [inverse(lat, lon, s.lat, s.lon).d, s]).sort((a, b) => a[0] - b[0])[0]; if (s && s[0] < 1e4) this.detail(s[1]); }      // by its place: while the loop plays, the map may still show the marks of the scan before
  frame(L) { return this.engine.frames.findIndex(f => L.t > f.t - 5e3 && L.t < f.t + MIN); }
  time(L) { const f = this.engine.frames[this.frame(L)]; return clock(f ? f.t : L.t); }      // the wind is measured a moment after the echo: one scan, one time

  detail(s, go) {
    const L = this.home(s); if (!L) return this.open(); if (go) this.go(s);
    const pic = (k, n) => `<figure><canvas data-k="${k}"></canvas><figcaption>${n}</figcaption></figure>`, P = s.pics;
    const b = sheet(LEVELS[s.level].n || 'Rotation', `<div id="t-top"></div>
      <p class="mute small">How sure the AI is that a tornado is on the ground here. It can be wrong, and it misses some. A warning for where you are always comes first.</p>
      ${P ? `<div class="tor-pics">${pic('V', 'Rotation: winds toward the radar beside winds away from it')}${P.RHO ? pic('RHO', 'Correlation: blue and green inside a strong echo can be debris, or big hail') : ''}${P.REF ? pic('REF', 'Reflectivity') : ''}</div>` : ''}<div id="t-more"></div>
      <div id="s-odds"></div><div id="s-path"></div><div class="btns"><button class="btn alt" data-p="SRV">See the rotation</button>${L.cc ? '<button class="btn alt" data-p="CC">See the correlation</button>' : ''}</div><button class="row" data-x="about"><span class="g"><b>About the AI tornado ID</b><small>How it works, how good it is, on and off</small></span><svg><use href="#i-right"/></svg></button>`, { peek: true, onclose: () => { this.page = null; } });
    const o = this.page = { s, L, gen: this.gen, n: -1 }; this.write();
    if (P) for (const c of b.querySelectorAll('canvas')) small(c, P[c.dataset.k], c.dataset.k, P.n); ctx.odds.fill(ctx.odds.there(s.lat, s.lon, 8e3, (this.engine.frames[this.frame(L)] || L).t)); ctx.paths.fill(() => ctx.paths.at(o.s.lat, o.s.lon, o.L.t));
    b.onclick = e => { const p = e.target.closest('[data-p]'); if (e.target.closest('[data-x=about]')) return this.open(); if (e.target.closest('[data-x=odds]')) return ctx.odds.detail(ctx.odds.hit); if (e.target.closest('[data-x=path]')) return ctx.paths.detail(ctx.paths.hit); if (e.target.closest('[data-x=size]')) return ctx.size.open(); if (e.target.closest('[data-x=scale]')) return ctx.size.scale(o.s); if (p) { const E = this.engine, i = this.frame(o.L); if (i >= 0 && !S.playing && S.src === 'site') goTo(i); ctx.split.show(p.dataset.p); if (E.elev !== null) E.setTilt(null); chips(); cells(); paint(); if (!go) this.go(o.s); } };
  }
  // The open page of a mark stays with its scan. But the scans before that one may still be coming in, and they count for how sure the AI is and for the strength. And the whole file of a live scan takes the place of its first pieces.
  write() {
    const o = this.page; if (!o || o.n === this.n || o.gen !== this.gen) return; o.n = this.n; const K = this.home(o.s) || this.looks.find(K => Math.abs(K.t - o.L.t) < 2e4); if (!K) return;
    if (!K.spots.includes(o.s)) { const [d, q] = K.spots.map(q => [inverse(o.s.lat, o.s.lon, q.lat, q.lon).d, q]).sort((a, b) => a[0] - b[0])[0] || [9e9]; if (d > 3e3) return; o.s = q; } o.L = K;
    const { s, L } = o, T = track(this.looks, L, s), past = this.engine.archive, ef = this.ef(s), e = $('#sheet-t'), t = LEVELS[s.level].n || 'Rotation'; if (e && e.textContent !== t) e.textContent = t;
    put('#t-top', `<div class="tor-top">${badge(s.level || 1)}<b class="num">${percent(s)}%</b><span>${esc(nearby(s.lat, s.lon))}<small>${past ? '' : ctx.me && off(s).d < 4e5 ? cap(this.where(s)) + ' · ' : ''}${this.engine.site}, ${this.time(L)}</small></span></div>`);
    put('#t-more', `${ef ? bars(ef, 'If it is a tornado', 'its rotation ' + ef.from) : ''}${ctx.size ? ctx.size.part(this.size(s), s, L) : ''}<h3 class="h">What it goes by</h3>${facts(s, L, T, settings.radarWind).map(([n, x]) => `<div class="row"><span class="mute" style="width:92px">${n}</span><span class="g">${typeof x !== 'string' ? `In ${x.n} scans since ${this.time(T[T.length - 1][0])}` : n === 'Seen' && this.alone(L) ? 'In this scan. The ones before it have not been looked at' : x}</span></div>`).join('')}`);
  }

  // The archive's list has come in only after a page was opened: now the official width can stand there too.
  again() { if (this.page) this.page.n = -1; this.write(); if (ctx.size) ctx.size.write(); }

  // Why there is nothing to say about the scan on screen
  why() {
    const E = this.engine, f = E.frame; return !f ? E.idle ? 'There is no scan to look at.' : 'Waiting for the scan' : f.vol.own ? 'The full scans of this time are lost, and the coarser ones in their place are not enough for it.' : this.busy ? 'Looking at the scan' : f.torn ? 'The connection dropped while the wind was loading. It keeps trying.' : this.coming(f) ? 'Waiting for the wind data of this scan' : 'This scan has no wind data it could look at.';
  }
  found() {                                                        // what it sees in the scan on screen
    if (!settings.layers.tornado) return ''; const L = this.on && this.now(), P = this.list(), here = S.src === 'site', E = this.engine;
    return `<h3 class="h">${L && here ? `${E.site} at ${this.time(L)}` : 'Now'}</h3>` + (!here ? '<p class="mute">It looks at the scans of one radar at a time.</p><div class="btns"><button class="btn alt" data-x="site">Show one radar</button></div>' : !L ? `<p class="mute">${this.why()}</p>` : P.length ? P.map((s, i) => `<button class="row" data-i="${i}">${badge(s.level)}<span class="g"><b>${LEVELS[s.level].n}</b><small>${esc(nearby(s.lat, s.lon))}${this.ef(s) ? ` · ${ratingSaid(this.ef(s))}${this.size(s) ? `, ${span(this.size(s))} wide` : ''}, if it is one` : ''}</small></span><b class="num pc">${percent(s)}%</b><svg><use href="#i-right"/></svg></button>`).join('') : `<p>Nothing that looks like a tornado between 3 and 100 miles from ${E.site}.</p>`);
  }
  open() {                                                         // the tool: what it sees now, on and off, and what to make of it
    const on = () => settings.layers.tornado;
    const b = sheet('AI tornado ID', `<button class="row" role="switch" aria-checked="${on()}" data-on="1"><span class="g"><b>Look for tornadoes</b><small>An AI looks over every scan of the radar on screen for rotation and debris</small></span><i class="sw"></i></button>
      <div id="t-show"${on() ? '' : ' class="off"'}><div id="t-found">${this.found()}</div>
      <div class="row"><span class="g"><b>Mark on the map</b></span><div class="seg" style="width:210px">${[[1, 'Any rotation'], [2, 'Only likely']].map(([k, n]) => `<button data-f="${k}" aria-pressed="${settings.tornado.from === k}">${n}</button>`).join('')}</div></div></div>${ABOUT}`, { peek: true });
    b.onclick = e => {
      const o = e.target.closest('[data-on]'), f = e.target.closest('[data-f]'), i = e.target.closest('[data-i]'); if (e.target.closest('[data-x=site]')) { closeSheet(); return setSource('site'); }
      if (i) { const s = this.list()[+i.dataset.i]; return s && this.detail(s, true); } if (o) { settings.layers.tornado = !on(); saveSettings(); overlay(); return this.open(); }
      if (f) { settings.tornado.from = +f.dataset.f; saveSettings(); this.key = ''; this.draw(); return this.open(); }
    };
  }
}
// The numbers come from storm days the AI had not learned from (tools/tornado/README.md).
const ABOUT = `<h3 class="h">What the marks mean</h3>${[[1, 'Rotation', 'Strong rotation, 20 to 49%. Fewer than 1 in 4 had a tornado within 2.6 miles, and 4 in 10 had none at all'], [2, 'Tornado likely', '50% or more. 2 of 3 had a tornado within 2.6 miles, and 1 in 10 had none at all'], [3, 'Debris seen', '50% or more, and the correlation drops inside a strong echo, as it does with debris in the air']].map(([l, n, x]) => `<div class="row">${badge(l)}<span class="g"><b>${n}</b><small>${x}</small></span></div>`).join('')}
  <p class="mute" style="margin-top:10px">Below the percentage of a red or magenta mark, <b>~EF3 · 150 mph</b> is the app's own guess of how strong the tornado would be: its highest wind, and the EF class of that wind. <b>100–700 yd wide</b> is the range of sizes it would have. Nobody has measured them, and they are no official rating.</p>
  <h3 class="h">How it works</h3><p class="mute">In every scan it looks for places where the wind turns tightly close to the ground. It measures how fast and how tight it turns, the echo around it, and whether the correlation coefficient drops, a sign of debris in the air. Then an AI says how likely a tornado is. It has learned from about 9,000 radar scans since 1998, with 3,500 real tornadoes and many storms that made none. All of it runs on your ${say('phone', 'device')}.</p>
  <h3 class="h">How good it is</h3><p class="mute">Tested on 115 hours of severe storms it had never seen, with 111 tornadoes on the ground during a scan:</p>${[['27 of 29', 'strong tornadoes (EF2 and up) got a mark, 19 of them a red one'], ['71 of 111', 'tornadoes of any strength got a mark, 32 of them a red one. Most of those missed were weak and short'], ['37 of 73', 'got a mark before they touched down, often about 15 minutes before. Only 11 had a red one by then'], ['11 of 103', 'red marks were false alarms, in storms without any tornado. 68 were right on one, the others close to one, or shortly before or after']].map(([n, x]) => `<div class="row"><b class="num" style="width:82px;font:600 20px/1.1 var(--c)">${n}</b><span class="g mute">${x}</span></div>`).join('')}
  <h3 class="h">How strong it would be</h3><p class="mute">For every mark the app also guesses the highest wind near the ground, if it is a tornado, and which EF class that wind belongs to. It tells the wind and not the rating that a survey would give, because a rating goes by the damage: of 82 tornadoes that radar trucks measured, 3 of 4 had been rated too low, by one and a half classes on average. In open country there is often nothing that could show how strong a tornado was.</p>
  <p class="mute" style="margin-top:10px">From 3,700 rated tornadoes an AI has learned which ones look stronger on radar. What wind goes with that comes from tornadoes that were measured up close, like El Reno 2013: 302 mph, though the damage made it an EF3. Tested on 45 of them, each time without the one tested, at their strongest:</p>${[['2 of 3', 'had their highest wind inside the range it gives'], ['Half', 'were within 18% of the wind it said'], ['9 of 10', 'had winds of the EF class it said, or the next one up or down. Their ratings from the damage: 6 of 10']].map(([n, x]) => `<div class="row"><b class="num" style="width:82px;font:600 20px/1.1 var(--c)">${n}</b><span class="g mute">${x}</span></div>`).join('')}
  <p class="mute" style="margin-top:10px">For the very strongest it says too little: with 300 mph measured at El Reno 2013 and Greenfield 2024, it says about 200. The tornado may also still be growing, and the radar sees it only every few minutes. So a weak guess is no reason to wait.</p>
  <p class="mute" style="margin-top:10px">On mobile data only the newest scan is loaded at first. When it shows a likely tornado, the half hour before it is loaded too, 5 to 17 MB, because one scan alone often says too little.</p>
  <p class="mute" style="margin-top:10px">It looks from 3 to 100 miles around the radar. For a storm farther away, choose a closer radar. It sees nothing between two scans, and far from the radar only what goes on high above the ground. Use it next to the official warnings, never instead of them.</p>`;

// A spot from close by, 9 miles across, in the colors of the radar picture, with a ring of one mile around the middle.
const KIND = { V: ['VEL', v => (v - 128) / 2], RHO: ['CC', v => (v - 1) / 240], REF: ['REF', v => (v - 40) / 2.5] };
function small(c, d, k, n) {
  const [id, f] = KIND[k], P = table(id), C = lut(id), im = new ImageData(n, n), r = Math.min(3, devicePixelRatio || 1), w = Math.round(c.clientWidth * r) || 330, t = Object.assign(document.createElement('canvas'), { width: n, height: n }), g = c.getContext('2d');
  for (let i = 0; i < n * n; i++) { const v = d[i]; if (!v) continue; const q = Math.max(0, Math.min(N - 1, Math.floor((f(v) - P.min) / (P.max - P.min) * N))) * 4; im.data[i * 4] = C[q]; im.data[i * 4 + 1] = C[q + 1]; im.data[i * 4 + 2] = C[q + 2]; im.data[i * 4 + 3] = C[q + 3]; }
  t.getContext('2d').putImageData(im, 0, 0); c.width = c.height = w; g.fillStyle = '#0b1214'; g.fillRect(0, 0, w, w); g.imageSmoothingEnabled = false; g.drawImage(t, 0, 0, w, w);
  g.beginPath(); g.arc(w / 2, w / 2, w * 1609 / 14400, 0, 7); g.lineWidth = 3.6 * r; g.strokeStyle = '#0a1011'; g.stroke(); g.lineWidth = 1.6 * r; g.strokeStyle = '#fff'; g.stroke();
}
