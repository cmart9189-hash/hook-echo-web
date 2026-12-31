// The split screen: up to four maps of the same scan side by side, each with another measurement. They move as one, and the value under the pointer stands in all of them.
// There is only one map from the library. It draws itself once for every measurement, and all of those pictures but the last are copied onto canvases of their own. So the maps cannot
// drift apart, and nothing is loaded or kept twice. What fingers and the mouse do on the others is handed to that one map, as if it had happened there.
import { $, $$, settings, saveSettings, store, desk, web, foot, toast, clock, clamp } from './util.js';
import { S, ctx, cells, chips, paint, valueAt, falling, fallSheet, topSheet, colorKey, deckHeight } from './app.js';
import { PRODUCTS, product, show, reads } from './palettes.js';
import { spot } from './ptype.js';
import { ROOM } from './playback.js';

const GAP = 2, NONE = { top: 0, right: 0, bottom: 0, left: 0 }, SHARE = { 2: .75, 4: .5 };      // SHARE: how much of the longest loop is left, for several measurements of a scan take more memory than one
const sideways = matchMedia('(min-width:560px) and (max-height:480px)'), TOUCH = ['touchstart', 'touchmove', 'touchend', 'touchcancel'];
const put = (e, k, v) => { if (e['_' + k] !== v) { e['_' + k] = v; if (k === 'text') e.textContent = v; else e.setAttribute(k, v); } };      // leaves the page alone when nothing changed

export class Split {
  constructor(map, engine, layer) {
    Object.assign(this, { map, E: engine, layer, n: 1, now: 0, lent: 0, at: null, over: 0, grip: null, mine: new WeakSet(), held: new Set(), first: 0, size: [0, 0], spots: [], dz: 0, key: '', panes: [] });      // now: the map the buttons below are about. at: the pointer, from the corner of the map it is on (over). held: the fingers that are on the maps, first: the map where the first of them came down. lent: see solo
    const P = map.painter, draw = P.render.bind(P), cv = map.getCanvas();
    P.render = (style, o) => {
      if (this.on) { const first = layer.cur; for (const p of this.panes.slice(1)) { layer.cur = p.cur; draw(style, o); p.g.drawImage(cv, 0, 0); P.context.setDirty(); P.setBaseState(); } layer.cur = first; }
      draw(style, o);
    };
    this.spread(ctx.flow.p);
    engine.addEventListener('more', e => { if (this.on && e.detail === engine.frame) this.paint(); });
    engine.addEventListener('frame', () => { const f = engine.frame; if (this.on && f && engine.wanted.some(m => !engine.has(f, m))) engine.extras(f); });
    engine.addEventListener('free', e => { for (const p of this.panes) if (p.cur && p.cur.s === e.detail) p.cur = null; });
    const box = map.getCanvasContainer(); box.addEventListener('pointerdown', e => { if (e.isPrimary !== false) this.pick(0); }); for (const t of TOUCH) box.addEventListener(t, e => this.fingers(e), { capture: true, passive: false }); box.addEventListener('mousemove', e => { if (!this.mine.has(e)) this.over = 0; }, true); new MutationObserver(() => this.twins()).observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    this.panes.push(this.pane(0)); this.b = $('#b-split'); this.room(this.seats);      // the radar opens before the maps are divided, and is to know by then how long its loop may be
  }
  get on() { return this.n > 1; }
  get most() { return desk() || Math.min(innerWidth, innerHeight) >= 600 ? 4 : 2; }      // how many this window has room for
  get ids() { return [this.E.product, ...settings.split.more.slice(0, this.n - 1)]; }      // what the maps are to show
  get id() { return this.ids[this.on ? this.now : 0]; }
  get cur() { return this.on ? this.panes[this.now].cur : null; }      // the sweep and the measurement that the chosen map shows
  shows(...L) { return this.ids.some(id => L.includes(id)); }
  // What a set of wind particles draws is copied onto the maps that it is for (flow.js).
  spread(q) { const blow = q.draw.bind(q); q.draw = () => { blow(); if (this.on) for (const p of this.panes.slice(1)) { if (ctx.flow.of(p.id) !== q) continue; const a = q.canvas, b = p.w.canvas; if (b.width !== a.width || b.height !== a.height) { b.width = a.width; b.height = a.height; } else p.w.clearRect(0, 0, b.width, b.height); if (q.n) p.w.drawImage(a, 0, 0); } }; }

  /* ---------- one, two or four ---------- */
  get seats() { const n = settings.split.n; return n >= 4 && this.most > 2 ? 4 : n > 1 ? 2 : 1; }      // how many a single radar gets
  want() { return S.src !== 'site' || S.drive || S.tab === 'outlook' || this.solo ? 1 : this.seats; }
  // On a phone held sideways the page of the cross-section covers all of the left map, and with it the dots of the cut. Until that closes there is one map, and it shows what the chosen one did:
  // the two change places (lent) and change back afterwards.
  get solo() { return !!(ctx.slice && ctx.slice.active) && sideways.matches && !desk(); }
  swap(k) { const { more } = settings.split, id = more[k - 1]; more[k - 1] = this.E.product; saveSettings(); this.E.setProduct(id); }
  set(n) {
    const { more } = settings.split; if (n === 1) this.lent = 0; if (n > this.n) for (let k = 1; k < n; k++) { const L = [this.E.product, ...more.slice(0, n - 1)]; if (L.indexOf(L[k]) < k) more[k - 1] = ['REF', 'VEL', 'CC', 'ZDR', ...PRODUCTS.map(p => p.id)].find(id => !L.includes(id)); }      // a new map does not begin with what another one shows already
    settings.split.n = n; if (n > 1) settings.split.last = n; saveSettings(); this.sync(); if (n > 1 && !store.get('split', false)) { store.set('split', true); toast('Tap a map, then choose below what it shows', 5000); }
  }
  toggle() { if (S.deep) { const was = ctx.deep.many; ctx.deep.stop(); if (was) return; } if (S.src === 'site' && S.tab === 'radar') this.set(this.on ? 1 : Math.min(this.most, settings.split.last || 4)); }
  // Something that decides how many maps there are may have changed: a setting, the source, drive mode, the size of the window.
  // keep: the zoom stays as it is, because somebody else has set it or is about to. Otherwise the maps show about as much as was in sight before.
  sync(keep) {
    if (this.solo && this.on && this.now) { this.lent = this.now; this.swap(this.now); } const n = this.want(), m = this.map, B = document.body; put(this.b, 'aria-pressed', n > 1); for (const b of $$('[data-split]')) put(b, 'aria-pressed', +b.dataset.split === n); put(this.b.querySelector('use'), 'href', this.most > 2 ? '#i-split' : '#i-split2'); if (n === this.n) return this.fit();
    const c = m.getCenter(), z = m.getZoom(), [, , W, H] = this.area(); this.n = n; if (this.now >= n) this.now = 0; B.classList.toggle('split', n > 1); B.dataset.maps = n; while (this.panes.length > n) this.panes.pop().e.remove(); while (this.panes.length < n) this.panes.push(this.pane(this.panes.length));
    const [w, h] = n > 1 ? this.grid(W, H).size : [W, H], dz = .5 * Math.log2(w * h / (W * H)), zoom = keep ? z : z + dz - this.dz; this.dz = dz; this.key = ''; const go = () => m.jumpTo({ center: c, zoom, padding: NONE });
    if (n === 1) { const s = $('#map').style, v = $('#wind').style; s.left = s.top = s.right = s.bottom = s.width = s.height = v.left = v.top = ''; m.resize(); }      // before anything is fitted into a map that is still as small as one of four
    this.then = go; deckHeight(); this.then = null; if (n === 1) { go(); if (web) web.center(); m.redraw(); }
    if (this.lent && this.lent < n) { this.swap(this.now = this.lent); this.lent = 0; } this.load(); chips(); paint(); cells(); ctx.flow.sync();
  }
  // The radar is told what the maps show, and how long a loop there is room for. That stays the same on the other tabs, which have one map: otherwise every trip to the satellite would load the rest of a long loop, only to throw it away again.
  room(n) { const k = SHARE[n]; this.E.cap = k ? { live: Math.round(ROOM.live * k), before: Math.round(ROOM.before * k), after: Math.round(ROOM.after * k) } : null; }
  load() {
    const E = this.E, long = () => E.archive ? `${E.few('before')},${E.few('after')}` : E.many, was = long(); this.room(this.seats);
    if (long() !== was && E.frames.length) E.resize(S.playing || !E.metered); E.also(this.ids.slice(1).map(id => product(id).m));
  }
  mend() { const E = this.E; if (this.on && E.frames.some(f => E.wanted.some(m => !E.has(f, m)) && !(f.asked && f.asked.size))) E.fill(); }      // what did not come when the line dropped
  // The map the buttons below are about, and what it is to show
  pick(k) { if (!this.on || k === this.now) return; this.now = k; chips(); this.paint(); ctx.slice.follow(); }
  choose(id) { if (!this.on || !this.now) { this.E.setProduct(id); return ctx.flow.sync(); } settings.split.more[this.now - 1] = id; saveSettings(); this.load(); this.paint(); ctx.slice.follow(); ctx.flow.sync(); }
  show(id) { const k = this.on ? this.ids.indexOf(id) : -1; if (k < 0) this.choose(id); else this.pick(k); }      // the map that shows this already, or the chosen one from now on
  more(add) { const { n, more } = settings.split; if (n > 1) add('split', more.slice(0, n - 1).join()); }      // for the address of the browser version

  /* ---------- where they are ---------- */
  area() { if (desk()) { const a = web.area(); return [a.left, a.top, a.right - a.left, a.bottom - a.top]; } return [0, 0, innerWidth, innerHeight - foot()]; }      // the part of the window they share: left, top, width, height
  grid(W, H) { const [c, r] = this.n > 2 ? [2, 2] : W > H ? [2, 1] : [1, 2]; return { c, size: [Math.floor((W - GAP * (c - 1)) / c), Math.floor((H - GAP * (r - 1)) / r)] }; }
  fit() {
    if (!this.on || !$('#deck').offsetHeight) return; const [x, y, W, H] = this.area(), { c, size: [w, h] } = this.grid(W, H), key = [this.n, x, y, w, h, devicePixelRatio].join(); if (key === this.key) return;
    this.key = key; this.size = [w, h]; this.spots = this.panes.map((_, k) => [x + k % c * (w + GAP), y + Math.floor(k / c) * (h + GAP)]); const place = (s, [a, b]) => { s.left = a + 'px'; s.top = b + 'px'; s.width = w + 'px'; s.height = h + 'px'; };
    this.panes.forEach((p, k) => place(p.e.style, this.spots[k])); const s = $('#map').style, v = $('#wind').style; place(s, [x, y]); s.right = s.bottom = 'auto'; v.left = x + 'px'; v.top = y + 'px';
    this.map.resize(); if (this.then) this.then(); const cv = this.map.getCanvas(); for (const p of this.panes.slice(1)) { p.g.canvas.width = cv.width; p.g.canvas.height = cv.height; } this.at = null; if (web) web.lost(); this.look(); this.map.redraw(); this.paint(); this.twins();      // where the mouse is on them is only known again when it moves
  }
  // What is in sight of a map beside the tool bar and an open page, in its own pixels: left, top, right, bottom. Both are measured where they will be, for a page takes a moment to slide in.
  part(k) {
    const [x, y] = this.spots[k] || [0, 0], [w, h] = this.size, km = v => Math.max(0, v[2] - v[0]) * Math.max(0, v[3] - v[1]); let p = [0, 0, w, h]; for (const e of [$('#side'), $('#sheet.on')]) {
      if (!e || !e.offsetWidth) continue; const [l, t, r, b] = p, a = e.offsetLeft - x, c = e.offsetTop - y, d = a + e.offsetWidth, f = c + e.offsetHeight; if (d <= l || a >= r || f <= t || c >= b) continue;
      p = [[l, t, a, b], [d, t, r, b], [l, t, r, c], [l, f, r, b]].reduce((a, b) => km(b) > km(a) ? b : a);
    } return p;
  }
  where(x, y) { return this.on ? Math.max(0, this.spots.findIndex(([a, b]) => x >= a && y >= b && x < a + this.size[0] && y < b + this.size[1])) : 0; }      // the map at a place of the window
  // For what is to be shown whole: how much stays free around it, on the map of which the most is in sight. box: what is in sight of map k, with a margin of g. null: the screen is not split
  free() {
    if (!this.on) return null; const [w, h] = this.size, km = v => (v[2] - v[0]) * (v[3] - v[1]), [l, t, r, b] = this.panes.map(p => this.part(p.k)).reduce((a, b) => km(b) > 1.2 * km(a) ? b : a), v = Math.min(64, (b - t) * .22), q = Math.min(34, (r - l) * .1);
    return { top: t + v, bottom: h - b + v, left: l + q, right: w - r + q };
  }
  box(g, k = 0) { if (!this.on) return null; const [l, t, r, b] = this.part(k); return [l + g, t + g, Math.max(l + g, r - g), Math.max(t + g, b - g)]; }

  /* ---------- what they show ---------- */
  // Until a newly chosen measurement is there, a map goes on showing the one before, under that one's name. The first map does the same by itself (engine.drawn).
  look() {
    const E = this.E, f = E.frame, ids = this.ids; for (const p of this.panes) {
      const id = ids[p.k]; if (p.id && p.id !== id) p.from = p.was || p.id; p.id = id; if (!p.k) { p.cur = this.layer.cur; p.s = !f ? undefined : f.sweep || (f.stale ? undefined : null); p.old = p.late = false; continue; }
      p.late = id === 'TYPE' && !!E.archive && E.archive < E.since; let q = p.late ? {} : E.other(product(id).m, f), as = id; if (q.s !== undefined) p.was = id; p.s = q.s;
      if (!p.late) for (const x of [p.was, p.from]) if (q.s === undefined && x && x !== id) { const o = E.other(product(x).m, f); if (o.s) { q = o; as = x; } }      // from: one scan may have the new one already, and the next one not yet
      p.old = q.old; p.cur = q.s ? { s: q.s, product: as } : null;
    }
    this.map.triggerRepaint();
  }
  note(p) {
    const E = this.E, f = E.frame, c = p.cur; if (p.late) return `Known from ${clock(E.since, 'date')} on`; if (!f) return '';
    if (!c) return p.s === undefined ? 'Loading' : f.vol.liveVol && !f.vol.ended ? 'Not in this scan yet' : 'Not in this scan'; if (c.product !== p.id) return `Loading ${product(p.id).short.toLowerCase()}`; if (f.vol.own) return 'Level III data';
    if (p.k && f.sweep && c.s.elev !== null && f.sweep.elev !== null && Math.abs(c.s.elev - f.sweep.elev) > .2) return `At ${c.s.elev.toFixed(1)}°`;      // this scan has the measurement at another tilt only
    return p.k && (p.old || Math.abs(c.s.start - (f.sweep ? f.sweep.start : f.t)) > 45e3) ? `From ${clock(c.s.start)}` : '';      // the dish measures the wind a little after the echoes. More than that is worth a word
  }
  typed() { const p = this.on && this.panes.find(p => p.cur && p.cur.product === 'TYPE'); return p ? p.cur.s : null; }
  paint() {
    if (!this.on) return; this.look(); for (const p of this.panes) {
      const id = p.cur ? p.cur.product : p.id, q = product(id), on = p.k === this.now; put(p.name, 'text', q.short); put(p.note, 'text', this.note(p)); p.e.classList.toggle('on', on); put(p.t, 'aria-pressed', on); put(p.t, 'aria-label', `Map ${p.k + 1}: ${q.name}. ${on ? 'The buttons below choose what it shows' : 'Choose what it shows'}`);
      const key = [id, p.bar.clientWidth, devicePixelRatio, settings.radarWind].join(); if (key !== p.key && p.bar.clientWidth) { p.key = key; p.ends = colorKey(p.bar, id, true); }
    }
    this.mark();
  }
  // The cross and the value in every map. at: where the pointer is, null: nowhere
  mark(at = this.at) {
    this.at = at; if (!this.on) return; const [w, h] = this.size, a = at || (S.inspect ? { x: w / 2, y: h / 2 } : null), q = a && this.map.unproject([a.x, a.y]); for (const p of this.panes) {
      const c = p.cur, v = q && c ? valueAt(q.lng, q.lat, c.s, c.product) : null, has = !!v && v.v !== null, kind = has && c.product === 'TYPE' ? falling(v, q.lat, q.lng) : null, points = has && (!kind || !!kind[1]);
      put(p.v, 'text', !v ? '' : !has ? v.raw === 1 ? 'Range folded' : '' : kind ? kind[1] ? `${kind[0]}, ${show('TYPE', v.v)}` : kind[0] : reads(c.product, v));
      p.mk.hidden = !points; if (points) p.mk.style.left = (kind ? spot(kind[1], v.v) : p.ends ? clamp((v.v - p.ends.a) / (p.ends.b - p.ends.a), 0, 1) : 0) * 100 + '%';
      p.x.hidden = !a || !!at && p.k === this.over; if (!p.x.hidden) p.x.style.transform = `translate(${Math.round(a.x)}px,${Math.round(a.y)}px)`; if (p.k) p.e.style.cursor = this.map.getCanvas().style.cursor;
    }
  }

  // One of them. The first lies over the map itself and is only made of what stands on it.
  pane(k) {
    const e = document.createElement('div'); e.className = k ? 'pane' : 'pane one'; e.innerHTML = `${k ? '<canvas class="pane-m"></canvas><canvas class="pane-w"></canvas>' : ''}<i class="pane-x" hidden></i><button class="pane-t"><span><b></b><output></output></span><span class="pane-k"><canvas></canvas><i hidden></i></span><small></small></button>`;
    const q = s => e.querySelector(s), p = { k, e, cur: null, was: null, twins: new Map(), x: q('.pane-x'), t: q('.pane-t'), name: q('b'), v: q('output'), bar: q('.pane-k canvas'), mk: q('.pane-k i'), note: q('small') }; if (k) { p.g = q('.pane-m').getContext('2d', { alpha: false }); p.w = q('.pane-w').getContext('2d'); this.hands(p); }
    let had = true; p.t.addEventListener('pointerdown', () => { had = this.now === k; }, true); p.t.addEventListener('click', () => { const id = had && this.now === k && p.cur && p.cur.product; if (id === 'TYPE') fallSheet(); else if (id === 'TOP') topSheet(p.cur.s); else this.pick(k); had = true; });      // once more on the chosen one: what the colors mean
    for (const t of TOUCH) e.addEventListener(t, x => this.fingers(x), { capture: true, passive: false }); const last = this.panes[this.panes.length - 1]; (last ? last.e : $('#wind')).after(e); return p;
  }

  // What stands on the map as an element of the page (the dots of the cross-section, the pin of a place) is not in the pictures that are copied, so every other map gets a twin of it, which looks like it at any time.
  // A finger that comes down on the twin of a dot takes hold of the dot itself. From there on the browser sends everything this finger does to that one (tools.js), and it only counts how far the finger goes.
  twins() {
    if (!this.on) return; const L = [...this.map.getCanvasContainer().querySelectorAll('.maplibregl-marker')]; for (const p of this.panes.slice(1)) {
      for (const [e, t] of p.twins) if (!L.includes(e)) { t.remove(); p.twins.delete(e); }
      for (const e of L) {
        let t = p.twins.get(e); if (!t) { t = e.cloneNode(true); t.setAttribute('aria-hidden', 'true'); p.twins.set(e, t); p.x.before(t); for (const k of ['pointerdown', 'touchstart', 'mousedown', 'click', 'dblclick', 'contextmenu']) t.addEventListener(k, x => { x.stopPropagation(); if (k === 'pointerdown') e.dispatchEvent(new PointerEvent(k, x)); }, { passive: true }); }
        if (t.className !== e.className) t.className = e.className; if (t.style.cssText !== e.style.cssText) t.style.cssText = e.style.cssText;
      }
    }
  }

  /* ---------- fingers and the mouse on the others ---------- */
  // All fingers of a gesture are moved over by as much as the one that came down first, so two of them on different maps zoom just as on the same one. A finger on the name of a map counts as soon
  // as another one is on a map. With all of them on the first map there is nothing to do.
  fingers(x) {
    const H = this.held, base = this.map.getCanvasContainer(); if (this.mine.has(x) || !this.on && !H.size) return; const at = t => t.target.closest('.handle') ? -1 : this.panes.findIndex(p => p.e.contains(t.target) || !p.k && base.contains(t.target)), all = [...x.touches], news = [...x.changedTouches];
    if (x.type === 'touchstart') { if (all.length === news.length) H.clear(); const L = all.filter(t => at(t) >= 0); if (L.some(t => H.has(t.identifier) || !t.target.closest('.pane-t'))) { if (!H.size) this.first = at(L[0]); for (const t of L) H.add(t.identifier); } }
    const T = all.filter(t => H.has(t.identifier)), C = news.filter(t => H.has(t.identifier)); if (/end|cancel/.test(x.type)) for (const t of C) H.delete(t.identifier); if (!C.length || !this.first && [...T, ...C].every(t => base.contains(t.target))) return;
    const cv = this.map.getCanvas(), [a, b] = this.spots[0], [c, d] = this.on && this.spots[this.first] || [a, b], dx = a - c, dy = b - d, y = new Event(x.type, { bubbles: true, cancelable: true }), put = L => L.map(t => ({ identifier: t.identifier, target: cv, clientX: t.clientX + dx, clientY: t.clientY + dy, pageX: t.pageX + dx, pageY: t.pageY + dy, screenX: t.screenX, screenY: t.screenY }));
    for (const [k, L] of [['touches', T], ['targetTouches', T], ['changedTouches', C]]) Object.defineProperty(y, k, { value: put(L) }); for (const k of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) Object.defineProperty(y, k, { value: x[k] });
    x.stopImmediatePropagation(); this.mine.add(y); cv.dispatchEvent(y); if (y.defaultPrevented) x.preventDefault();
  }
  hands(p) {
    const e = p.e, map = this.map, cv = map.getCanvas(), box = map.getCanvasContainer(), on = (k, f, o) => e.addEventListener(k, x => { if (!x.target.closest('.pane-t')) f(x); }, o);
    // The same event once more, on the map, moved over to where that is. True: the map does not want the browser to do anything with it.
    const send = x => {
      const [a, b] = this.spots[0], [c, d] = this.spots[p.k], dx = a - c, dy = b - d, o = { bubbles: true, cancelable: true, view: window, clientX: x.clientX + dx, clientY: x.clientY + dy }; for (const k of ['detail', 'screenX', 'screenY', 'movementX', 'movementY', 'button', 'buttons', 'altKey', 'ctrlKey', 'metaKey', 'shiftKey', 'deltaX', 'deltaY', 'deltaZ', 'deltaMode', 'pointerId', 'pointerType']) if (x[k] !== undefined) o[k] = x[k]; const y = new x.constructor(x.type, o);
      this.mine.add(y); cv.dispatchEvent(y); return y.defaultPrevented;
    }, hand = x => { if (send(x)) x.preventDefault(); };
    // A drag may leave this map. Until the button is up, the whole window belongs to it, and nobody hears of where the mouse really is.
    const drag = x => { if (this.mine.has(x)) return; x.stopImmediatePropagation(); hand(x); if (x.type === 'mouseup' || !x.buttons) { removeEventListener('mousemove', drag, true); removeEventListener('mouseup', drag, true); this.grip = null; } };
    e.addEventListener('pointerdown', x => { if (x.isPrimary !== false) this.pick(p.k); }); on('mousedown', x => { this.over = p.k; this.grip = p; hand(x); addEventListener('mousemove', drag, true); addEventListener('mouseup', drag, true); });
    on('mousemove', x => { if (x.buttons) return; this.over = p.k; hand(x); }); e.addEventListener('mouseleave', () => { if (!this.grip) box.dispatchEvent(new MouseEvent('mouseleave')); }); for (const k of ['click', 'dblclick', 'contextmenu']) on(k, hand);
    on('wheel', x => { send(x); x.preventDefault(); }, { passive: false });
  }
}
