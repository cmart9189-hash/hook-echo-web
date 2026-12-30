// The tornado finder on the map. The radar worker looks over the lowest tilt of every scan in the loop (tornado.js). Here what it found is followed from scan to scan, marked, and explained.
import { $, settings, saveSettings, clock, esc, desk, say } from './util.js';
import { dest, inverse, compass, ground, inPoly, abroad, MI, KT, RAD } from './geo.js';
import { lut, table, N } from './palettes.js';
import * as ov from './overlays.js';
import { follow, track, facts, percent, strength, airSaid, rating, ratingSaid, bars, size, sized, span, LEVELS, FIT, EF, GAP, MIN } from './torlogic.js';
import { outlines } from './pathlogic.js';
import { YOUNG } from './backup.js';
import { nearby } from './tools.js';
import { S, ctx, sheet, closeSheet, overlay, setSource, chips, paint, cells, goTo } from './app.js';

const KEEP = 100 * MIN, LATE = 7 * MIN;                            // how long a live scan's findings are kept, and for how long they stay up while the next scan is not looked at yet
const DRAWN = Date.UTC(2007, 9, 1);                                // since then a warning is for the outline of a storm. Before, it was for whole counties, and to be inside of one said much less
const TOR = /^.(\w{3})\.TO\.W\.0*(\d+)/;                             // a tornado warning by its key on the list of what is in effect, KOUN.TO.W.0036. In the messages it is OUN.36
const badge = l => `<i class="tor" style="--c1:${LEVELS[l].c}"><svg><use href="#i-tornado"/></svg></i>`;
const wide = matchMedia('(min-width:760px),(min-width:560px) and (max-height:480px)');                 // the sheet stands beside the map instead of below it
const put = (id, h) => { const e = $(id); if (e && e._h !== h) e.innerHTML = e._h = h; };
const cap = s => s[0].toUpperCase() + s.slice(1), off = s => ctx.me ? inverse(ctx.me.lat, ctx.me.lon, s.lat, s.lon) : { d: 9e9 };

export class Finder {
  constructor(map, engine) { Object.assign(this, { map, engine, looks: [], asked: new WeakMap(), busy: 0, gen: -1, n: 0, on: false, key: '', outs: null, spare: new Map(), gone: new Map(), from: 0, till: 0 }); }      // n: goes up with every look. The last five: for drawn()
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
    this.looks = [...this.looks.filter(stays), { vol: f.vol.id, num: r.num, t: r.t, elev: r.elev, cc: r.cc, spots: r.spots.map(at) }].sort((a, b) => a.t - b.t); for (const L of this.looks) this.warned(L); follow(this.looks); this.n++; this.key = ''; this.draw();
    this.ask();
  }

  // The tornado warnings of the Weather Service count for how sure the AI is (torlogic.js). For each spot of a scan: whether one was out for that place at that time, or null where that is not known, as in other countries. Says whether anything is new.
  // In a past storm the warnings of the whole replay are there. Live, the list of what is in effect is a minute old at most, and what was out earlier in the loop comes from the messages of the last days, which the tornado paths need too.
  warned(L) {
    const A = ctx.alerts, Q = ctx.paths, past = this.engine.archive, t = L.t; let W = [], known = false;
    if (past) { known = !!A && !!A.hist && A.kinds.has('TO') && t >= DRAWN; if (known) W = A.hist.filter(w => w.ph === 'TO' && w.from <= t && t < w.to).map(w => w.geom); }
    else if (A) { W = [...A.list.filter(a => a.event === 'Tornado Warning' && a.geom && a.sent <= t && t < a.end).map(a => a.geom), ...(this.outs = this.outs || this.drawn()).filter(w => w.a <= t && t < w.b).map(w => w.g)]; known = t < A.at + 4 * MIN && (t > A.at - 2 * MIN || !!Q && t <= Q.upto + MIN || t > this.from - 2 * MIN && t <= this.till + MIN); }
    let news = false; for (const s of L.spots) { const w = W.some(g => inPoly(s.lon, s.lat, g)) || (known && !abroad(s.lat, s.lon) || s.warn === false ? false : null); if (s.warn !== w) { s.warn = w; news = true; } } return news;
  }
  // The outlines of the tornado warnings of the last hours, each from when to when it counted: from the messages, and as long as those are missing or the Weather Service's server is down from the list of what is in effect, which has only the newest outline of each. from, till: since when the second source has been asked, and until when.
  // One that should still be out but is no longer on the list was called off. It counts until then: the message about it may come late, or not at all.
  drawn() {
    const A = ctx.alerts, Q = ctx.paths, R = this.spare, G = this.gone, on = new Set(); if (A.spare) { if (A.spare > this.till + YOUNG) this.from = A.spare; this.till = A.spare; } else if (Q && Q.heard > this.till) R.clear();
    for (const a of A.list) {
      const m = TOR.exec(a.key), k = m && m[1] + '.' + m[2]; if (!k || !a.geom) continue; on.add(k); G.delete(k); if (!a.raw && Q && Q.heard) continue;
      const P = R.get(k) || [], p = P[P.length - 1]; if (p && p.at === a.sent) p.b = a.end; else { if (p) p.b = a.sent; P.push({ k, at: a.sent, a: p ? a.sent : a.from, b: a.end, g: a.geom }); R.set(k, P); }
    }
    const M = Q && Q.heard ? outlines([...Q.msgs.values()]) : [], L = [...M, ...[...R.values()].flat().map(w => ({ ...w }))]; for (const w of L) if (!on.has(w.k) && !G.has(w.k) && w.b > A.at && w.a < A.at - YOUNG) G.set(w.k, A.at);
    for (const w of M) { const p = (R.get(w.k) || []).find(p => p.at > w.a); if (p) w.b = Math.min(w.b, p.at); }      // from then on the newer outline of the second source counts
    for (const w of L) if (G.has(w.k)) w.b = Math.min(w.b, G.get(w.k)); return L;
  }
  heed() { this.outs = null; this.ask(); if (this.looks.map(L => this.warned(L)).some(Boolean)) { follow(this.looks); this.n++; this.key = ''; this.draw(); } }      // a warning is new, has changed or is over
  // The messages about what was out before now: of the last hours at the start, and of a pause of the app. With the tornado paths on they are there already.
  ask() { const A = ctx.alerts, Q = ctx.paths; if (A && Q && !this.engine.archive && this.looks.length > 1 && this.looks.some(L => L.t > Q.upto + MIN && L.t < A.at - 2 * MIN)) Q.run('msg', 10 * MIN, () => Q.messages()); }

  home(s) { return this.looks.find(L => L.spots.includes(s)) || null; }      // the look a finding is from. What is on screen may be another one by now
  // The look for a time in a past storm, or the newest one there is.
  seen(t, past) { if (!this.on) return null; let b = null; for (const L of this.looks) { const d = Math.abs(L.t - t); if (d < (past ? 5 : 15) * MIN && !(past && b && d >= Math.abs(b.t - t))) b = L; } return b; }
  marked(L) { return L ? L.spots.filter(s => s.level >= settings.tornado.least).sort((a, b) => b.level - a.level || b.q - a.q) : []; }      // its marks, the surest first
  list() { return this.marked(this.on && this.now()); }
  draw() {
    const E = this.engine, L = this.on ? this.now() : null, P = this.list();
    if (E.older && !E.torn && !E.archive && !E.lean && this.back !== E.gen && P.some(s => s.level > 1)) { this.back = E.gen; E.history(L.t - EF.over - MIN); }      // On mobile data only the newest scan is loaded at first. A likely tornado is worth the half hour before it: how strong it would be shows when it is at its strongest, and one scan alone often says too little. (torn: some that failed will come by themselves)
    this.write(); if (S.deep) ctx.deep.touch(); if (ctx.tornado) ctx.tornado.turn(); if (ctx.size) ctx.size.write(); const key = L ? [L.vol, L.num, P.length, settings.tornado.least, settings.layers.size].join() : ''; const page = $('#t-found'); if (page) { const h = this.found(); if (page._h !== h) page.innerHTML = page._h = h; }
    if (key === this.key) return this.chip(P); this.key = key;
    const wide = P.map(s => s.level > 1 && settings.layers.size ? this.size(s) : null);
    ov.setTornado(this.map, P.map((s, i) => ({ i, lat: s.lat, lon: s.lon, level: s.level, p: percent(s), ef: s.level > 1 && this.ef(s) ? '~' + rating(this.ef(s)) : '', wide: wide[i] ? sized(wide[i]) : '', size: wide[i], trail: s.level < 1 || ctx.paths && ctx.paths.view && (q => q && ctx.paths.drawn_(q, L.t))(ctx.paths.at(s.lat, s.lon, L.t)) ? [] : track(this.looks, L, s).map(([, q]) => [q.lon, q.lat]) }))); this.chip(P); if (ctx.odds) ctx.odds.turn();
  }
  where(s) { const { d, az } = off(s); return this.engine.archive || d > 4e5 ? nearby(s.lat, s.lon) : d < 1.5 * MI ? 'right where you are' : `${Math.round(d / MI)} mi ${compass(az)} of you`; }
  // From which scan of the half hour on it could follow a mark up to L: not over a gap, where one is missing.
  since(L) { let a = L; for (const K of this.looks.filter(K => K.t < L.t).reverse()) { if (a.t - K.t > GAP || L.t - K.t > EF.over) break; a = K; } return a; }
  alone(L) { return L.t - this.since(L).t <= 3e4; }      // no scan before it has been looked at: on mobile data, or because they are still coming in
  // How strong it would be, and what that goes by.
  ef(s) {
    const L = this.home(s), g = L && strength(track(this.looks, L, s), ctx.air ? ctx.air.at(L.t, s.lat, s.lon) : null); if (!g) return null; const a = this.since(L);
    return { ...g, from: this.alone(L) ? 'in a single scan' : L.t - a.t < 20 * MIN ? `at its strongest since ${this.time(a)}` : 'at its strongest in the last half hour' };
  }
  size(s) { const L = this.home(s); return L && size(track(this.looks, L, s)); }      // how wide it would be
  go(s, zoom = Math.max(this.map.getZoom(), 9)) { this.map.flyTo({ center: [s.lon, s.lat], zoom, offset: desk() || ctx.split.on ? [0, 0] : wide.matches ? [215, 0] : [0, -innerHeight * .175], speed: 1.8 }); }      // an offset, because the map would keep a padding for good
  // What the pill under the radar's name speaks of: the likely tornadoes in the scan on screen. Without one, and with the sensitivity on High, the strong rotation
  told(P) { const H = P.filter(s => s.level > 1); return H.length || settings.tornado.least >= 1 ? H : P.filter(s => s.level === 1); }
  chip(P) {
    const e = $('#hud-tor'), H = this.told(P), mine = !this.engine.archive && ctx.me, s = mine ? H.reduce((a, b) => !a || off(b).d < off(a).d ? b : a, null) : H[0]; e.hidden = !s; if (!s) return;
    const text = `${H.length > 1 ? s.level > 1 ? `${H.length} likely tornadoes` : `Rotation in ${H.length} places` : LEVELS[s.level].n}<small>${esc(cap((H.length > 1 ? mine ? 'nearest ' : 'surest ' : '') + this.where(s)))}</small>`, c = LEVELS[Math.max(...H.map(s => s.level))].c;
    if (e._t !== text + c) { e._t = text + c; e.style.setProperty('--c1', c); e.innerHTML = `<svg><use href="#i-tornado"/></svg><span>${text}</span>`; }
  }
  tapped() { const P = this.told(this.list()); if (P.length === 1) this.detail(P[0], true); else this.open(); }
  tap([lon, lat]) { const s = this.list().map(s => [inverse(lat, lon, s.lat, s.lon).d, s]).sort((a, b) => a[0] - b[0])[0]; if (s && s[0] < 1e4) this.detail(s[1]); }      // by its place: while the loop plays, the map may still show the marks of the scan before
  frame(L) { return this.engine.frames.findIndex(f => L.t > f.t - 5e3 && L.t < f.t + MIN); }
  time(L) { const f = this.engine.frames[this.frame(L)]; return clock(f ? f.t : L.t); }      // the wind is measured a moment after the echo: one scan, one time

  detail(s, go) {
    const L = this.home(s); if (!L) return this.open(); if (go) this.go(s);
    const pic = (k, n) => `<figure><canvas data-k="${k}"></canvas><figcaption>${n}</figcaption></figure>`, P = s.pics;
    const b = sheet(LEVELS[s.level].n || 'Rotation', `<div id="t-top"></div>
      <p class="mute small">How sure the AI is that a tornado is on the ground here. It can be wrong, and it misses some. A warning for where you are always comes first.</p>
      ${P ? `<div class="tor-pics">${pic('V', 'Rotation: winds toward the radar beside winds away from it')}${P.RHO ? pic('RHO', 'Correlation: blue and green inside a strong echo can be debris, or big hail') : ''}${P.REF ? pic('REF', 'Reflectivity') : ''}</div>` : ''}<div id="t-more"></div>
      <div id="s-odds"></div><div id="s-path"></div><div class="btns"><button class="btn alt" data-p="SRV">See the rotation</button>${L.cc ? '<button class="btn alt" data-p="CC">See the correlation</button>' : ''}<button class="btn alt" data-x="deep">See it in 3D</button></div><button class="row" data-x="about"><span class="g"><b>About the AI tornado ID</b><small>How it works, how good it is, on and off</small></span><svg><use href="#i-right"/></svg></button>`, { peek: true, onclose: () => { this.page = null; } });
    const o = this.page = { s, L, gen: this.gen, n: -1 }; this.write();
    if (P) for (const c of b.querySelectorAll('canvas')) small(c, P[c.dataset.k], c.dataset.k, P.n); ctx.odds.fill(ctx.odds.there(s.lat, s.lon, 8e3, (this.engine.frames[this.frame(L)] || L).t)); ctx.paths.fill(() => ctx.paths.at(o.s.lat, o.s.lon, o.L.t));
    b.onclick = e => { const p = e.target.closest('[data-p]'); if (e.target.closest('[data-x=about]')) return this.open(); if (e.target.closest('[data-x=odds]')) return ctx.odds.detail(ctx.odds.hit); if (e.target.closest('[data-x=path]')) return ctx.paths.detail(ctx.paths.hit); if (e.target.closest('[data-x=size]')) return ctx.size.open(); if (e.target.closest('[data-x=scale]')) return ctx.size.scale(o.s); if (p || e.target.closest('[data-x=deep]')) { const E = this.engine, i = this.frame(o.L); if (i >= 0 && !S.playing && S.src === 'site') goTo(i); if (!p) { closeSheet(); return ctx.deep.start({ lat: o.s.lat, lng: o.s.lon }, { reach: 8 }); } if (S.deep) ctx.deep.stop(); ctx.split.show(p.dataset.p); if (E.elev !== null) E.setTilt(null); chips(); cells(); paint(); if (!go) this.go(o.s); } };
  }
  // The open page of a mark stays with its scan. But the scans before that one may still be coming in, and they count for how sure the AI is and for the strength. And the whole file of a live scan takes the place of its first pieces.
  write() {
    const o = this.page; if (!o || o.n === this.n || o.gen !== this.gen) return; o.n = this.n; const K = this.home(o.s) || this.looks.find(K => Math.abs(K.t - o.L.t) < 2e4); if (!K) return;
    if (!K.spots.includes(o.s)) { const [d, q] = K.spots.map(q => [inverse(o.s.lat, o.s.lon, q.lat, q.lon).d, q]).sort((a, b) => a[0] - b[0])[0] || [9e9]; if (d > 3e3) return; o.s = q; } o.L = K;
    const { s, L } = o, T = track(this.looks, L, s), past = this.engine.archive, firm = s.q >= FIT.watch, ef = firm ? this.ef(s) : null, e = $('#sheet-t'), t = LEVELS[s.level].n || 'Rotation'; if (e && e.textContent !== t) e.textContent = t;
    // firm: a weak sign has no strength and no size, here as in the list. Most often there is no tornado at all
    put('#t-top', `<div class="tor-top">${badge(s.level || 1)}<b class="num">${percent(s)}%</b><span>${esc(nearby(s.lat, s.lon))}<small>${past ? '' : ctx.me && off(s).d < 4e5 ? cap(this.where(s)) + ' · ' : ''}${this.engine.site}, ${this.time(L)}</small></span></div>`);
    put('#t-more', `${ef ? bars(ef, 'If it is a tornado', 'its rotation ' + ef.from + airSaid(ef.air)) : ''}${firm && ctx.size ? ctx.size.part(this.size(s), s, L) : ''}<h3 class="h">What it goes by</h3>${facts(s, L, T, settings.radarWind).map(([n, x]) => `<div class="row"><span class="mute" style="width:92px">${n}</span><span class="g">${typeof x !== 'string' ? `In ${x.n} scans since ${this.time(T[T.length - 1][0])}` : n === 'Seen' && this.alone(L) ? 'In this scan. The ones before it have not been looked at' : x}</span></div>`).join('')}`);
  }

  renew() { this.n++; this.key = ''; this.draw(); }      // something else that the marks go by has come in: the air around the storms
  // The archive's list has come in only after a page was opened: now the official width can stand there too.
  again() { if (this.page) this.page.n = -1; this.write(); if (ctx.size) ctx.size.write(); }

  // Why there is nothing to say about the scan on screen
  why() {
    const E = this.engine, f = E.frame; return !f ? E.idle ? 'There is no scan to look at.' : 'Waiting for the scan' : f.vol.own ? 'The full scans of this time are lost, and the coarser ones in their place are not enough for it.' : this.busy ? 'Looking at the scan' : f.torn ? 'The connection dropped while the wind was loading. It keeps trying.' : this.coming(f) ? 'Waiting for the wind data of this scan' : 'This scan has no wind data it could look at.';
  }
  found() {                                                        // what it sees in the scan on screen
    if (!settings.layers.tornado) return ''; const L = this.on && this.now(), P = this.list(), here = S.src === 'site', E = this.engine, H = L ? L.spots.filter(s => s.level).sort((a, b) => b.q - a.q) : [];      // H: also those that the sensitivity hides
    return `<h3 class="h">${L && here ? `${E.site} at ${this.time(L)}` : 'Now'}</h3>` + (!here ? '<p class="mute">It looks at the scans of one radar at a time.</p><div class="btns"><button class="btn alt" data-x="site">Show one radar</button></div>' : !L ? `<p class="mute">${this.why()}</p>` : P.length ? P.map((s, i) => `<button class="row" data-i="${i}">${badge(s.level)}<span class="g"><b>${LEVELS[s.level].n}</b><small>${esc(nearby(s.lat, s.lon))}${s.level >= 1 && this.ef(s) ? ` · ${ratingSaid(this.ef(s))}${this.size(s) ? `, ${span(this.size(s))} wide` : ''}, if it is one` : ''}</small></span><b class="num pc">${percent(s)}%</b><svg><use href="#i-right"/></svg></button>`).join('') : `<p>${H.length ? `Nothing from ${FROM[settings.tornado.least]}% up between 3 and 100 miles from ${E.site}. The sensitivity below hides ${H.length > 1 ? `${H.length} weaker signs, the surest of ${percent(H[0])}%` : `a weaker sign of ${percent(H[0])}%`}.` : `Nothing that looks like a tornado between 3 and 100 miles from ${E.site}.`}</p>`);
  }
  open() {                                                         // the tool: what it sees now, on and off, and what to make of it
    const on = () => settings.layers.tornado;
    const b = sheet('AI tornado ID', `<button class="row" role="switch" aria-checked="${on()}" data-on="1"><span class="g"><b>Look for tornadoes</b><small>An AI looks over every scan of the radar on screen for rotation and debris</small></span><i class="sw"></i></button>
      <div id="t-show"${on() ? '' : ' class="off"'}><div id="t-found">${this.found()}</div>
      <div class="row" style="border:0;flex-wrap:wrap;row-gap:6px"><b style="flex:1 0 auto">Sensitivity</b><div class="seg" style="flex:1 1 270px;max-width:330px">${[[.25, 'Max'], [.5, 'High'], [1, 'Medium'], [2, 'Low']].map(([k, n]) => `<button data-f="${k}" aria-pressed="${settings.tornado.least === k}">${n}</button>`).join('')}</div></div><p class="mute small" style="margin:-2px 0 10px">${WHICH[settings.tornado.least] || WHICH[1]}</p></div>${ABOUT}`, { peek: true });
    b.onclick = e => {
      const o = e.target.closest('[data-on]'), f = e.target.closest('[data-f]'), i = e.target.closest('[data-i]'); if (e.target.closest('[data-x=site]')) { closeSheet(); return setSource('site'); }
      if (i) { const s = this.list()[+i.dataset.i]; return s && this.detail(s, true); } if (o) { settings.layers.tornado = !on(); saveSettings(); overlay(); return this.open(); }
      if (f) { settings.tornado.least = +f.dataset.f; saveSettings(); this.key = ''; this.draw(); return this.open(); }
    };
  }
}
const FROM = { .25: FIT.faint * 100, .5: FIT.weak * 100, 1: FIT.watch * 100, 2: FIT.likely * 100 }, WHICH = {
  .25: 'Max marks even the faintest signs, from 5%. In the test it caught 93 of 100 tornadoes, also most of those without a warning. Of its marks 1 in 5 had a tornado there within ten minutes, and half were false alarms.', .5: 'High marks weak signs too, from 10%. In the test it caught 86 of 100 tornadoes. Of its marks 1 in 3 had a tornado there within ten minutes, and 4 in 10 were false alarms.',
  1: 'Medium marks rotation, from 20%. In the test it caught 68 of 100 tornadoes. Of its marks nearly half had a tornado there within ten minutes, and 3 in 10 were false alarms.', 2: 'Low marks only likely tornadoes, from 50%. In the test it caught 40 of 100. Of its marks 8 in 10 had a tornado there within ten minutes, and 1 in 12 was a false alarm.' };
// The numbers come from storm days the AI had not learned from (tools/tornado/networks/README.md).
const ABOUT = `<h3 class="h">What the marks mean</h3>${[[.25, 'Faint signs', '5 to 9%, only shown with Max. 1 in 11 had a tornado there within ten minutes, and 6 in 10 had none at all'], [.5, 'Weak signs', '10 to 19%. Nearly 1 in 5 had a tornado there within ten minutes, and half had none at all'], [1, 'Rotation', 'Strong rotation, 20 to 49%. Nearly 4 in 10 had a tornado there within ten minutes, and 1 in 3 had none at all'], [2, 'Tornado likely', '50% or more. 8 in 10 had a tornado there within ten minutes, and 1 in 12 had none at all'], [3, 'Debris seen', '50% or more, and the correlation drops inside a strong echo, as it does with debris in the air']].map(([l, n, x]) => `<div class="row">${badge(l)}<span class="g"><b>${n}</b><small>${x}</small></span></div>`).join('')}
  <p class="mute" style="margin-top:10px">Below the percentage of a red or magenta mark, <b>~EF3 · 150 mph</b> is the app's own guess of how strong the tornado would be: its highest wind, and the EF class of that wind. <b>100–700 yd wide</b> is the range of sizes it would have. Nobody has measured them, and they are no official rating.</p>
  <h3 class="h">How it works</h3><p class="mute">In every scan it looks for places where the wind turns tightly close to the ground. It measures how fast and how tight it turns, the echo around it, the winds in the area, and whether the correlation coefficient drops, a sign of debris in the air. Then an AI says how likely a tornado is. An official tornado warning counts too: the same rotation gets a higher percentage inside of one than outside. The AI has learned from about 29,500 radar scans since 1998, with 9,300 real tornadoes and many storms that made none. All of it runs on your ${say('phone', 'device')}.</p>
  <h3 class="h">How good it is</h3><p class="mute">Tested on 358 hours of weather in 2026 that it had never seen, most of it severe, with 134 tornadoes on the ground during a scan. With the sensitivity on High:</p>${[['20 of 20', 'strong tornadoes (EF2 and up) got a mark, 17 of them a red one'], ['115 of 134', 'tornadoes of any strength got a mark, 54 of them a red one. Most of those missed were weak and short'], ['8 of 18', 'got a mark of those that had no official warning. With the sensitivity on Max it was 13'], ['124 of 174', 'got a mark before they touched down, often about 15 minutes before. Only 32 had a red one by then'], ['1 of 3', 'marks had a tornado there within ten minutes, of the red ones 8 of 10'], ['4 of 10', 'were false alarms, in storms without any tornado, of the red ones 1 of 12. The others were near a tornado, or earlier or later']].map(([n, x]) => `<div class="row"><b class="num" style="width:82px;font:600 20px/1.1 var(--c)">${n}</b><span class="g mute">${x}</span></div>`).join('')}
  <p class="mute" style="margin-top:10px">Tornadoes without a warning are rarer in this test than in the weather. With the share they had in all of 2026, it would have caught about 80 of 100, and marked 66 of 100 before they touched down.</p>
  <h3 class="h">How strong it would be</h3><p class="mute">For every mark from 20% up the app also guesses the highest wind near the ground, if it is a tornado, and which EF class that wind belongs to. It tells the wind and not the rating that a survey would give, because a rating goes by the damage: of 82 tornadoes that radar trucks measured, 3 of 4 had been rated too low, by one and a half classes on average. In open country there is often nothing that could show how strong a tornado was.</p>
  <p class="mute" style="margin-top:10px">An AI has learned from 8,800 tornadoes which ones look stronger on radar. It went by the highest wind that the damage stands for, or by the wind that a radar had measured close by, where there was one. For storms since the end of April 2021 the air around counts too, from NOAA's RAP model: how much energy it holds, and how much the wind turns and grows with height.</p>
  <p class="mute" style="margin-top:10px">A second step turns that into mph. It comes from 45 tornadoes that were measured up close, like El Reno 2013: 302 mph, though the damage made it an EF3. Each of them was tested without itself, at its strongest:</p>${[['2 of 3', 'had their highest wind inside the range it gives'], ['Half', 'were within about 15% of the wind it said'], ['4 of 10', 'had a wind of just the EF class it said, and more than 8 of 10 of that one or the next one up or down. Their ratings from the damage: 2 of 10, and 6 of 10. Where the air is not known, as in older storms, it does nearly as well']].map(([n, x]) => `<div class="row"><b class="num" style="width:82px;font:600 20px/1.1 var(--c)">${n}</b><span class="g mute">${x}</span></div>`).join('')}
  <p class="mute" style="margin-top:10px">For the very strongest it says too little: with 300 mph measured at El Reno 2013 and Greenfield 2024, it says 215 to 225. The tornado may also still be growing, and the radar sees it only every few minutes. So a weak guess is no reason to wait.</p>
  <p class="mute" style="margin-top:10px">The past storms in the app were not among the 8,800, so there you can see what it says about a storm it does not know. Only the second step has seen four of them: Bridge Creek 1999, Moore 2013, El Reno 2013 and Greenfield 2024. Of the tornadoes in the archive that can be replayed, about 1 in 5 were among the 8,800, and there it does better than with a new storm.</p>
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
