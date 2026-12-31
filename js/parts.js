// The three parts of the 3D view: its floor, the cut, and the see-through storm. Each can show a measurement of its own. The row in the bar says which one shows what, with the colors that go with it, and which of them the
// buttons below it change. The page of the view has the rest: how solid the cut and the storm are, and the gate, which says what values of the storm are drawn. storm3d.js holds the view itself, dye.js what a gate does.
import { $, $$, clamp, desk, hand, settings, saveSettings } from './util.js';
import { PRODUCTS, product, lut, table, N, unit, conv, unconv } from './palettes.js';
import { KIND, BINS, span, usual, gate, before, graph, passes, words, side } from './dye.js';
import { chips, colorKey, deckHeight } from './app.js';

const P = settings.deep, NAMES = { all: 'All', floor: 'Floor', cut: 'Cut', body: 'Storm' }, LIST = PRODUCTS.filter(p => KIND[p.id]), press = (b, on) => b.setAttribute('aria-pressed', !!on);
const FRONT = [[1, 'As it is'], [2, 'No haze'], [.2, 'Faint'], [0, 'Hidden']];
const TELL = {                                                    // what one looks for in the see-through storm
  REF: 'Rain and hail. With the gate at 50 dBZ and more only the core is left',
  VEL: 'Green and blue air comes toward the radar, red and yellow air moves away from it',
  SRV: 'The wind with the motion of the storm itself taken off. Side by side, seen from the radar, the two colors are a sign of rotation',
  ROT: 'Yellow and orange turn counterclockwise, as nearly all tornadoes here do, blue turns clockwise',
  CC: 'How alike what is in the air is. Dark red is plain rain or snow. Yellow, green and blue in strong echo can be debris of a tornado, but also big hail, or hail mixed with rain',
  ZDR: 'How flat the drops are. High values are big raindrops. High up in the storm they are a sign of an updraft',
  SW: 'How many speeds the radar sees at once. High values are rough air, or a tight rotation',
};

export class Parts {
  constructor(deep) { this.deep = deep; }

  /* ---------- the row in the bar ---------- */
  open() {
    this.close(); const b = (k, s) => `<button data-part="${k}">${s}</button>`; $('#legend').insertAdjacentHTML('beforebegin', `<div id="parts" role="group" aria-label="Which part the buttons below change">${b('all', '<b>All</b>')}${['floor', 'cut', 'body'].map(k => b(k, `<span><i><u></u>${NAMES[k]}</i><b></b></span><canvas></canvas>`)).join('')}</div>`);
    $('#parts').onclick = e => { const b = e.target.closest('[data-part]'); if (b) this.pick(b.dataset.part); }; this.eye = new ResizeObserver(() => { this.was = ''; this.mark(); }); this.eye.observe($('#parts')); this.mark(); requestAnimationFrame(deckHeight);
  }
  close() { const e = $('#parts'); if (!e) return; this.eye.disconnect(); e.remove(); this.was = ''; requestAnimationFrame(deckHeight); }
  // Which part the buttons change from now on. One that was off comes on with that, and a second tap on it opens its settings
  pick(k) {
    const D = this.deep, again = k === P.part && k !== 'all'; P.part = k; if (k === 'body' && !D.body || k === 'cut' && !P.cut) D.flip(k); else if (again) D.options(k); saveSettings(); chips(); this.mark();
  }
  shows(k) { return this.deep.lit(k); }
  mark() {
    const e = $('#parts'), V = this.deep; if (!e) return; const now = [P.part, ...['floor', 'cut', 'body'].map(k => [V.of(k), this.shows(k)]), JSON.stringify(P.gates), settings.radarWind, e.clientWidth].join(); if (now === this.was) return; this.was = now;
    for (const b of e.children) {
      const k = b.dataset.part, id = k === 'all' ? '' : V.of(k); press(b, (P.part || 'all') === k); if (!id) { b.setAttribute('aria-label', 'All three parts'); continue; }
      b.classList.toggle('dim', !this.shows(k)); $('b', b).textContent = product(id).short; $('u', b).textContent = unit(id).length < 5 || b.clientWidth > 130 ? unit(id) : ''; b.setAttribute('aria-label', `${{ floor: 'Floor', cut: 'Cut', body: 'See-through storm' }[k]}: ${product(id).name}${this.shows(k) ? '' : ', switched off'}`);
      const c = $('canvas', b); if (!c.clientWidth) continue; const s = colorKey(c, id, 2); if (k === 'body' && s) veil(c.getContext('2d'), c.clientWidth, s, id);
    }
  }

  /* ---------- the page ---------- */
  html() {
    const pick = k => `<div class="scroll set" data-set="${k}" role="group" aria-label="What the ${{ floor: 'floor', cut: 'cut', body: 'see-through storm' }[k]} shows">${LIST.map(p => `<button class="chip" data-id="${p.id}">${p.short}</button>`).join('')}</div>`;
    const slide = (k, n, a, b, s, name = n) => `<label class="row"><span class="g"><span class="ends"><b>${n}</b><span data-o="${k}"></span></span><input type="range" min="${a}" max="${b}" step="${s}" data-n="${k}" aria-label="${name}"></span></label>`;
    return `<div data-parts><section data-sec="body">${this.deep.row('body', 'See-through storm', ' ')}<div class="sub">${pick('body')}${slide('fog', 'Opacity', 5, 100, 5, 'Opacity of the see-through storm')}
      <div class="row"><span class="g"><span class="ends"><b>Data gate</b><span data-o="gate"></span></span><span class="gate"><canvas></canvas><input type="range" data-g="0" aria-label="Lowest value shown"><input type="range" data-g="1" aria-label="Highest value shown"></span></span></div>
      <div class="seg" data-ways role="group" aria-label="Which direction"></div>${slide('least', 'Only where the echo is at least', -10, 65, 5)}
      <div class="row" data-before><span class="g"><span class="ends"><b>What stands before the cut</b></span><span class="seg" role="group" aria-label="What stands before the cut">${FRONT.map(([v, n]) => `<button data-front="${v}">${n}</button>`).join('')}</span></span></div><button class="btn alt" data-usual>Back to the usual settings</button></div></section>
      <section data-sec="cut">${this.deep.row('cut', 'Cut', 'A wall through the storm. Drag A, B or the dot between them')}<div class="sub">${pick('cut')}${slide('wall', 'Opacity', 10, 100, 5, 'Opacity of the cut')}</div></section>
      <section data-sec="floor"><div class="row"><span class="g"><b>Floor</b><small>The lowest scan of the radar</small></span></div><div class="sub">${pick('floor')}</div></section></div>`;
  }
  // page: the body of the page. to: the part that somebody wants to set
  wire(page, to) {
    const b = this.page = $('[data-parts]', page); b.addEventListener('click', e => {      // its own element: the body is the same one for every page of the app
      const t = e.target.closest('button'), d = t && t.dataset, V = this.deep, id = V.of('body'); if (!d) return; if (d.id) V.give(t.closest('[data-set]').dataset.set, d.id); else if (d.front) { this.set(id).front = +d.front; this.done(); } else if (d.way) { this.set(id).way = +d.way; this.done(); } else if ('usual' in d) { P.gates[id] = { at: null, least: null, way: null, front: null }; P.fog = .5; this.done(); $('.gate input', b).focus({ preventScroll: true }); }      // null and not nothing: saveSettings() keeps what is only missing
    });
    b.addEventListener('input', e => {
      const i = e.target, d = i.dataset, V = this.deep, id = V.of('body'); if (d.n === 'fog') P.fog = i.value / 100; else if (d.n === 'wall') P.wall = i.value / 100; else if (d.n === 'least') this.set(id).least = +i.value === KIND[id].least ? null : +i.value; else if (d.g) this.move(+d.g, +i.value); else return; this.done(true);
    }); b.addEventListener('change', () => saveSettings()); const G = $('.gate', b), held = new Map(); let was = null;
    // The two ends of the gate: a finger anywhere on it takes the nearer one along, so that nobody has to hit the small handle, and a second finger the other one. The inputs themselves are there for the keyboard and for screen
    // readers. When a finger turns out to scroll the page (pointercancel), the gate goes back to where it was.
    const at = e => { const r = G.getBoundingClientRect(), [lo, hi, s] = span(this.deep.of('body')); return clamp(Math.round((lo + (hi - lo) * clamp((e.clientX - r.left - 13) / (r.width - 26), 0, 1)) / s) * s, lo, hi); };
    G.addEventListener('pointerdown', e => {
      if (e.button || held.size > 1) return; const id = this.deep.of('body'), v = at(e), [x, y] = this.ends(), k = held.size ? 1 - [...held.values()][0] : Math.abs(v - x) < Math.abs(v - y) || Math.abs(v - x) === Math.abs(v - y) && v < x ? 0 : 1; if (!held.size) was = [id, (P.gates[id] || {}).at || null];
      held.set(e.pointerId, k); G.setPointerCapture(e.pointerId); this.move(k, v); this.done(true); $$('input', G)[k].focus({ preventScroll: true }); e.preventDefault();
    });
    G.addEventListener('pointermove', e => { if (held.has(e.pointerId)) { this.move(held.get(e.pointerId), at(e)); this.done(true); } });
    for (const k of ['pointerup', 'pointercancel']) G.addEventListener(k, e => { if (!held.delete(e.pointerId)) return; if (k === 'pointercancel') { this.set(was[0]).at = was[1]; this.done(); } else saveSettings(); });
    this.fill(); if (to) { const s = $(`[data-sec=${to}]`, b); if (s && to !== 'body') page.scrollTop += s.getBoundingClientRect().top - page.getBoundingClientRect().top; }
  }
  set(id) { return P.gates[id] || (P.gates[id] = {}); }
  own(id) { return Object.values(P.gates[id] || {}).some(v => v !== null); }      // was anything set for this measurement?
  ends() { const id = this.deep.of('body'), [a, b] = span(id), g = P.gates[id], [x, y] = (g && g.at || usual(id)).map(v => clamp(conv(id, v), a, b)); return [x, y]; }      // in the units on screen
  move(i, v) { const id = this.deep.of('body'), [, , s] = span(id), E = this.ends(); E[i] = i ? Math.max(v, E[0] + s) : Math.min(v, E[1] - s); const [a, b] = span(id); if (E[0] < a || E[1] > b) return; this.set(id).at = [E[0] <= a ? -1e9 : E[0], E[1] >= b ? 1e9 : E[1]].map(v => Math.abs(v) > 1e8 ? v : +unconv(id, Math.round(v / s) * s).toFixed(6)); }      // an end of the slider is no limit, in the other units of the wind too
  // Something was set. soon: it still moves, so it is saved when the finger is off
  done(soon) { if (!soon) saveSettings(); this.fill(); this.mark(); this.deep.redye(); }
  fill() {
    const b = this.page; if (!b || !b.isConnected || !$('.gate', b)) return; const V = this.deep, id = V.of('body'), K = KIND[id], G = gate(id, P.gates[id]), out = (k, t) => { const e = $(`[data-o=${k}]`, b), i = $(`[data-n=${k}]`, b); if (e.textContent !== t) e.textContent = t; if (i) i.setAttribute('aria-valuetext', t); }, val = (k, v) => { const i = $(`[data-n=${k}]`, b); if (+i.value !== v) i.value = v; };
    for (const k of ['body', 'cut']) $(`[data-sec=${k}] .sub`, b).hidden = !this.shows(k); $('[data-show=body] small', b).textContent = TELL[id]; for (const s of $$('[data-set]', b)) for (const c of s.children) { const on = c.dataset.id === V.of(s.dataset.set); if (on && c.getAttribute('aria-pressed') !== 'true') requestAnimationFrame(() => { s.scrollLeft += c.offsetLeft - s.offsetLeft - (s.clientWidth - c.offsetWidth) / 2; }); press(c, on); }
    val('fog', Math.round(P.fog * 100)); out('fog', Math.round(P.fog * 100) + '%'); val('wall', Math.round(P.wall * 100)); out('wall', Math.round(P.wall * 100) + '%'); out('gate', (words(id, G) || 'everything') + side(id, G)); const l = $('[data-n=least]', b); l.closest('.row').hidden = K.least === undefined; if (K.least !== undefined) { val('least', G.least < -1e8 ? -10 : G.least); out('least', G.least < -1e8 ? 'any' : G.least + ' dBZ'); }
    const w = $('[data-ways]', b); w.hidden = !K.ways; if (K.ways) { if (w.children.length !== 3 || w.children[1].textContent !== K.ways[1]) w.innerHTML = K.ways.map((n, i) => `<button data-way="${[0, 1, -1][i]}">${n}</button>`).join(''); for (const x of w.children) press(x, +x.dataset.way === G.way); } const f = $('[data-before]', b); f.hidden = !P.cut; for (const x of $$('button', f)) press(x, +x.dataset.front === before(id, P.gates[id]));
    $('[data-usual]', b).hidden = !this.own(id) && P.fog === .5; const [lo, hi, s] = span(id), E = this.ends(), c = $('.gate canvas', b); $$('.gate input', b).forEach((i, k) => { Object.assign(i, { min: lo, max: hi, step: s }); i.value = E[k]; i.setAttribute('aria-valuetext', words(id, { from: k ? -1e9 : unconv(id, E[0]), to: k ? unconv(id, E[1]) : 1e9 })); });
    this.draw(c, id, [lo, hi], E);
  }
  // How often each value occurs in the storm, over the colors of the measurement. What the gate leaves out is dim. For the wind only the speed counts here, whichever way it blows.
  draw(c, id, [lo, hi], E) {
    const w = c.clientWidth, h = c.clientHeight, r = Math.min(3, devicePixelRatio || 1); if (!w) return; if (c.width !== Math.round(w * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); } const g = c.getContext('2d'), p = table(id), L = lut(id), R = this.deep.rec, H = R && R.body && R.body.id === id && R.body.known && graph(R.body.known, id), x0 = 13, W = w - 26, x = v => x0 + (v - lo) / (hi - lo) * W, bar = 7, color = v => { const k = clamp(Math.floor((unconv(id, v) - p.min) / (p.max - p.min) * N), 0, N - 1) * 4; return `rgb(${L[k]},${L[k + 1]},${L[k + 2]})`; };
    g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); const both = KIND[id].both, way = both && P.gates[id] && P.gates[id].way || 0, sign = id === 'ROT' ? 1 : -1;
    for (let i = 0; i < W; i++) { const v = lo + (i + .5) / W * (hi - lo), on = v >= E[0] && v <= E[1]; g.globalAlpha = on ? 1 : .22; if (H) { const t = H[Math.min(BINS - 1, Math.floor(i / W * BINS))] * (h - bar - 5); g.fillStyle = on ? '#8fa3a2' : '#6c7f7e'; g.fillRect(x0 + i, h - bar - 2 - t, 1.05, t); } if (both && !way) { g.fillStyle = color(-v); g.fillRect(x0 + i, h - bar, 1.05, bar / 2); g.fillStyle = color(v); g.fillRect(x0 + i, h - bar / 2, 1.05, bar / 2); } else { g.fillStyle = color(both ? v * way * sign : v); g.fillRect(x0 + i, h - bar, 1.05, bar); } }
    g.globalAlpha = 1; g.fillStyle = '#f2d493'; for (const v of E) g.fillRect(x(v) - .8, 2, 1.6, h - 2);
  }
}
// On the small key: what the gate leaves out is dim there too
function veil(g, w, { a, b }, id) {
  const G = gate(id, P.gates[id]), n = 60; g.fillStyle = '#101819c8'; for (let i = 0; i < n; i++) { if (!passes(id, G, a + (i + .5) / n * (b - a))) g.fillRect(i / n * w, 0, w / n + .5, 10); }
}
export const hint = () => desk() ? 'New: click Floor, Cut or Storm below, then choose what it shows' : 'New: tap Floor, Cut or Storm, then choose what it shows';
