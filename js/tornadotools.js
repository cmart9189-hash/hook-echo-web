// Everything about tornadoes behind one button at the edge of the map: the tools with their switches, the archive, and past tornadoes to replay. The button has a mark while something is going on.
import { $, settings, saveSettings, clock, esc } from './util.js';
import { distToPoly, bounds } from './geo.js';
import * as ov from './overlays.js';
import { LEVELS, percent } from './torlogic.js';
import { pastRows, replayPast, openHistory } from './tools.js';
import { S, ctx, sheet, closeSheet, overlay, tab } from './app.js';

const REACH = 23e4, MOST = 3;                                      // REACH: how far a radar sees, 143 miles. MOST: so many warnings have a row of their own
const next = '<svg><use href="#i-right"/></svg>', more = t => ` <span style="color:var(--wheat)">${t}</span>`, away = re => { if (!re.test(S.tab)) tab('radar'); };
// The tools, in the order of the page. k: the switch in settings.layers, if it has one. open: on a tab where the tool has nothing to show, the radar comes first
const TOOLS = [
  { x: 'ai', k: 'tornado', icon: 'tornado', n: 'AI tornado ID', s: 'Looks for rotation and debris in every scan.' + more('What it sees now'), open: () => { away(/^radar$/); ctx.finder.open(); } },
  { x: 'size', k: 'size', icon: 'size', n: 'Tornado size', s: 'How wide each likely one would be, up close to scale.' + more('Sizes now'), open: () => { away(/^radar$/); ctx.size.open(); } },
  { x: 'odds', k: 'odds', icon: 'odds', n: 'Storm odds', s: 'NOAA\'s chance of a tornado, hail and wind.' + more('Most dangerous storms'), open: () => { away(/^(radar|satellite)$/); ctx.odds.open(); } },
  { x: 'paths', k: 'paths', icon: 'path', n: 'Tornado paths', s: 'Possible ones of the last 48 hours, and where they are heading.' + more('List'), open: () => ctx.paths.open() },
  { x: 'deep', icon: 'cube', n: 'Storm in 3D', s: 'Walk around a storm and see the air move through it', open: () => { closeSheet(); ctx.deep.start(); } },
  { x: 'archive', icon: 'search', n: 'Archive of tornado paths', s: '73,000 since 1950, by place, year, strength or measured wind', open: () => ctx.archive.show('real') },
];
const row = t => { const text = `<svg><use href="#i-${t.icon}"/></svg><span class="g"><b>${t.n}</b><small id="x-${t.x}">${t.s}</small></span>`; return t.k ? `<div class="row two"><button class="g" data-x="${t.x}">${text}</button><button role="switch" aria-checked="${settings.layers[t.k]}" aria-label="${t.n} on the map" data-k="${t.k}"><i class="sw"></i></button></div>` : `<button class="row" data-x="${t.x}">${text}${next}</button>`; };
const count = (n, one) => `${n > 1 ? n : 'A'} ${one}${n > 1 ? 's' : ''}`;

export class TornadoTools {
  constructor(engine) { this.engine = engine; this.view = 'site'; this.open_ = false; this.W = []; }
  show(view) { this.view = view; this.turn(); }

  /* ---------- what is going on ---------- */
  get past() { return this.view === 'past'; }
  // The marks of the AI, the surest first: those in the newest scan of a live radar, whatever the loop shows right now, and in a past storm those in the scan on screen. { L: the scan, P: its marks }
  sees() { const F = ctx.finder, L = F && F.on ? this.past ? F.now() : F.seen(Date.now()) : null; return { L, P: F ? F.marked(L) : [] }; }
  // The tornado warnings in effect where the radar on screen sees, or on the other maps, where the map is. The closest ones first. A past storm has none: they would be about today
  warned() {
    const A = ctx.alerts, s = this.view === 'site' && this.engine.siteInfo(); if (!A || this.past || this.view === 'site' && !s) return []; const b = s ? null : ctx.map.getBounds();
    const near = g => { if (s) return distToPoly(s[3], s[4], g) < REACH; const [[x0, y0], [x1, y1]] = bounds(g); return x1 > b.getWest() && x0 < b.getEast() && y1 > b.getSouth() && y0 < b.getNorth(); };
    return A.now().filter(a => a.event === 'Tornado Warning' && a.geom && near(a.geom)).map(a => [A.dist(a) ?? 0, a]).sort((p, q) => p[0] - q[0] || q[1].sent - p[1].sent).map(p => p[1]);
  }

  /* ---------- the button ---------- */
  // It is lit while one of the tools draws on this map, like the ones of the wind and the METARs. The mark stands for now, so a past storm has none: there the sign below the name of the radar says what the AI sees.
  turn() {
    const b = $('#b-tornado'), { L, P } = this.sees(), W = this.W = this.warned(), H = this.past ? [] : P.filter(s => s.level > 1), c = H.length ? LEVELS[Math.max(...H.map(s => s.level))].c : W.length ? LEVELS[2].c : '';
    const name = ['Tornado tools', W.length && `${count(W.length, 'tornado warning')} ${W.length > 1 ? 'are' : 'is'} in effect ${this.view === 'site' ? 'near ' + this.engine.site : 'in the area of this map'}`, H.length && `The AI sees ${count(H.length, 'likely tornado').replace(/^A/, 'a').replace(/os$/, 'oes')}`].filter(Boolean).join('. '), lit = TOOLS.some(t => t.k && t.k !== 'size' && settings.layers[t.k] && ov.fits(t.k, this.view));
    const key = [name, lit, c].join(); if (b && b._key !== key) { b._key = key; b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', lit); b.classList.toggle('mark', !!c); b.style.setProperty('--c1', c || 'transparent'); }
    if (this.open_) this.write(L, P);
  }

  /* ---------- the page ---------- */
  put(id, h) { const e = $(id); if (e && e._h !== h) e.innerHTML = e._h = h; }
  // What the switches do not do on this map. On a computer the page stays open while another map comes, so this changes too
  note() {
    const t = TOOLS.every(t => !t.k || ov.fits(t.k, this.view)) ? '' : this.view === 'model' || this.view === 'outlook' ? 'The switches are for the radar and satellite maps. On this map they change nothing.' : 'The AI looks at one radar at a time, so it has no marks on this map.'; return t && `<p class="mute small" style="padding-top:10px">${t}</p>`;
  }
  write(L, P) {
    this.put('#x-note', this.note());
    const s = P[0], rest = s ? P.filter(q => q.level >= Math.min(1, s.level)).length - 1 : 0, W = this.W, few = W.length > MOST ? W.slice(0, MOST - 1) : W;
    this.put('#x-ai', s ? `<span style="color:${LEVELS[s.level].c}">${LEVELS[s.level].n}, ${percent(s)}%</span>, ${esc(ctx.finder.where(s))} at ${ctx.finder.time(L)}${rest ? `, and ${rest} more` : ''}` : TOOLS[0].s);
    const z = ctx.size && ctx.size.say(P); this.put('#x-size', z ? `<span style="color:${z.c}">${z.t}</span>, ${esc(ctx.finder.where(z.s))}${z.n ? `, and ${z.n} more` : ''}` : settings.layers.tornado ? TOOLS[1].s : 'Goes by the AI tornado ID, which is off.' + more('About it'));
    const box = $('#x-now'), h = box && box.offsetHeight, at = document.activeElement && document.activeElement.closest && document.activeElement.closest('#x-now [data-w]'), was = at && this.few && this.few[+at.dataset.w];
    this.put('#x-now', W.length ? `<h3 class="h">In effect ${this.view === 'site' ? 'near ' + this.engine.site : 'in the area of this map'}</h3>${few.map((a, i) => `<button class="row" data-w="${i}"><span class="glyph" style="background:${a.c}">${a.g}</span><span class="g"><b>${esc(a.name)}</b><small>For ${esc(a.part)}, until ${clock(a.end)}</small></span>${next}</button>`).join('')}${W.length > few.length ? `<button class="row" data-x="all"><span class="g"><b>${W.length - few.length} more tornado warnings</b></span>${next}</button>` : ''}<h3 class="h">Tools</h3>` : ''); this.few = few;
    if (box && box.offsetHeight !== h) this.still = Date.now() + 400;      // a warning came or went, and everything below it has moved: a tap right now was meant for what was there before
    if (was && !at.isConnected) { const k = few.findIndex(a => a.id === was.id), e = k < 0 ? null : box.querySelector(`[data-w="${k}"]`); if (e) e.focus(); }      // the keyboard stays on the row it was on
  }
  open() {
    const b = sheet('Tornado tools', `<div id="x-now"></div>${TOOLS.map(row).join('')}<div id="x-note">${this.note()}</div>
      <h3 class="h">Past tornadoes</h3><p class="mute small" style="margin-bottom:4px">To replay on the radar. Each one starts an hour before, so press play to watch the storm form.</p>${pastRows(true)}<button class="row" data-x="past"><svg><use href="#i-clock"/></svg><span class="g"><b>Past storms</b><small>Any US radar back to 1991</small></span>${next}</button>`, { onclose: () => { this.open_ = false; } });
    this.open_ = true; this.turn(); this.still = 0;
    b.onclick = e => {
      if (Date.now() < this.still) return; const k = e.target.closest('[data-k]'), x = e.target.closest('[data-x]'), i = e.target.closest('[data-i]'), w = e.target.closest('[data-w]');
      if (k) { const on = !settings.layers[k.dataset.k]; settings.layers[k.dataset.k] = on; k.setAttribute('aria-checked', on); if (on && k.dataset.k === 'size' && !settings.layers.tornado) { settings.layers.tornado = true; const e = b.querySelector('[data-k=tornado]'); if (e) e.setAttribute('aria-checked', true); } saveSettings(); return overlay(); }      // the size stands at the marks of the AI, so they come along
      if (w) return this.few[+w.dataset.w] && ctx.alerts.open(this.few[+w.dataset.w], true); if (i) return replayPast(+i.dataset.i); if (!x) return;
      if (x.dataset.x === 'past') return openHistory(); if (x.dataset.x === 'all') return tab('alerts'); TOOLS.find(t => t.x === x.dataset.x).open();
    };
  }
}
