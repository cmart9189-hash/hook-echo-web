// How big a tornado would be, to look at: the plan drawn to scale, and the page of the tool. The guess itself is made in tornado.js (a score for every scan) and torlogic.js (size).
import { $, settings, saveSettings, esc, toast } from './util.js';
import { RAD, MI, inverse } from './geo.js';
import { LEVELS, percent, across, span, fields, MIN } from './torlogic.js';
import { whose } from './archivelogic.js';
import { nearby } from './tools.js';
import { S, ctx, sheet, closeSheet, overlay, setSource, tab, play, goTo } from './app.js';

const next = '<svg><use href="#i-right"/></svg>', badge = l => `<i class="tor" style="--c1:${LEVELS[l].c}"><svg><use href="#i-tornado"/></svg></i>`, FAR = 1e5;      // FAR: from how many metres on the radar can hardly tell the size

// Seen from above, everything to one scale: broken circles around the range that holds 2 of 3, the best guess in between, the official width of a past storm in white, and beside them a football field and a line of a round length.
export function plan(g, c, real = 0) {
  const W = 340, H = 168, k = (H - 10) / Math.max(g.hi, real, 110), r = y => (y * k / 2).toFixed(1), X = W - H / 2 - 4, Y = H / 2, [fw, fh] = [100 * k, 53.3 * k], bar = [50, 100, 250, 440, 880, 1760, 3520].filter(b => b * k < 118).pop(), bw = bar * k, ring = (y, more) => `<circle cx="${X}" cy="${Y}" r="${r(y)}" ${more}/>`, fy = 46 - fh / 2, R = g.hi * k / 2 * .7071;
  const best = across(g.yards), most = across(g.hi), low = g.yards * k / 2 + 17 < H / 2 - 5 ? Y + g.yards * k / 2 + 17 : Y + 5, side = Y + R + 11, up = R + 5 < best.length * 4.3 + 3 && side > low - 18 && side < low + 18;      // up: beside a far larger official width the circles are small, and the end of the range would stand on the best guess. So it goes above them
  return `<svg class="plan" viewBox="0 0 ${W} ${H}" role="img" style="--c1:${c}" aria-label="To scale: ${span(g)} wide, the best guess is ${across(g.yards)}${real ? `, and the official ${across(real)}` : ''}, beside a football field">
    <rect class="f" x="10" y="${fy.toFixed(1)}" width="${Math.max(2, fw).toFixed(1)}" height="${Math.max(1.4, fh).toFixed(1)}" rx="${Math.min(2, fh / 8).toFixed(1)}"/>${fw > 24 ? `<path class="fl" d="M${(10 + fw / 2).toFixed(1)} ${fy.toFixed(1)}v${fh.toFixed(1)}M${(10 + fw / 4).toFixed(1)} ${fy.toFixed(1)}v${fh.toFixed(1)}M${(10 + fw * .75).toFixed(1)} ${fy.toFixed(1)}v${fh.toFixed(1)}"/>` : ''}<text x="10" y="${(Math.max(60, 46 + fh / 2) + 13).toFixed(1)}">Football field</text>
    <path class="b" d="M10 ${H - 34}v8M10 ${H - 30}h${bw.toFixed(1)}M${(10 + bw).toFixed(1)} ${H - 34}v8"/><text x="10" y="${H - 9}">${across(bar)}</text>
    ${ring(g.hi, 'class="r"')}${ring(g.yards, 'class="m"')}${ring(g.lo, 'class="r"')}${real ? ring(real, 'class="s"') : ''}<text class="v" text-anchor="middle" x="${X}" y="${low.toFixed(1)}">${best}</text><text class="e" text-anchor="${up ? 'middle' : 'end'}" x="${(up ? X : X - R - 5).toFixed(1)}" y="${(up ? Y - g.hi * k / 2 - 6 : side).toFixed(1)}">${most}</text></svg>`;
}

// The numbers come from storm days it had not learned from (tools/tornado/README.md).
const GOOD = `<h3 class="h">How good it is</h3><p class="mute">It was tested on 537 tornadoes that it had never seen. Half of the best guesses were within a factor of two of the official width, and two out of three official widths were inside the range.</p><p class="mute" style="margin-top:8px">The largest are nearly always wider than it says. Of those half a mile wide or more, two out of three were more than twice as wide as the best guess. So a small number never means that a tornado is harmless.</p>`;
const HOW = `<h3 class="h">How it works</h3><p class="mute">In every scan the app measures how strongly and how roughly the air turns there, over how large an area, and how much debris is in it. From more than 7,000 tornadoes since 2010 an AI has learned how wide the paths of such ones were. It goes by the two scans of the last 20 minutes in which the tornado looked largest.</p>
  <p class="mute" style="margin-top:10px">The width is that of the whole strip with damage at its widest place, as the survey teams of the Weather Service measure it. It is not the width of the funnel. In open country there is little to be damaged, so the official width is often too small: in 120 tornadoes that radar trucks looked at from close by, the strongest winds were typically 280 to 550 yards apart, while most of them were listed as narrower than 110 yards.</p>`;
const SIZES = [['EF0', 50], ['EF1', 150], ['EF2', 300], ['EF3', 600], ['EF4', 1300], ['El Reno 2013', 4576]];      // official widths from 2013 to 2025, the one in the middle for each rating, and the widest one on record

export class Sizes {
  constructor(engine) { this.engine = engine; this.open_ = false; }
  // What NOAA's list has for a past storm right there and then: { yd, ef, … }, or null
  real(s, L) { const A = ctx.archive, T = this.engine.archive; if (!T || !L) return null; const R = A.around(T); return whose(A.A, R, s.lat, s.lon, L.t); }
  // The part of a mark's own page. g: its size, L: the look it is from
  part(g, s, L) {
    if (!g) return ''; const o = this.real(s, L), far = s.r > FAR;
    return `<h3 class="h">How wide it would be: ${span(g)}</h3>${plan(g, LEVELS[s.level || 1].c, o && o.yd)}
      <p class="small" style="margin:4px 0 6px">2 of 3 such tornadoes are in this range at their widest, between the two broken circles. The best guess is about <b>${across(g.yards)}</b>, ${fields(g.yards)}.${o ? ` Officially it was <b>${across(o.yd)}</b> wide, the white circle.` : ''}</p>
      <p class="mute small">A rough guess: the radar cannot see the tornado itself, only the wind and the debris around it.${far ? ` This storm is ${Math.round(s.r / MI)} miles away from it, and from there it can hardly tell the size.` : ''} The widest ones are nearly always wider than the guess, so a small number never means that a tornado is harmless.</p>
      ${s.level > 1 ? '<p class="small" style="margin-top:8px">On the map the circles show how wide it would be, and not where it is: the mark is often half a mile off or more. So a place outside of them is not safe.</p>' : ''}<div class="btns">${s.level > 1 ? '<button class="btn alt" data-x="scale">To scale on the map</button>' : ''}<button class="btn alt" data-x="size">About the size</button></div>`;      // a yellow mark has no circles on the map
  }
  // To the circles of a mark, close enough to see them beside the streets. They belong to one scan, so that one comes on screen: from another map it goes back to the radar, and a loop stops there
  scale(s) {
    const F = ctx.finder, E = this.engine, L = F.home(s), i = L ? E.frames.findIndex(f => f.vol.id === L.vol) : -1, g = F.size(s); if (i < 0 || !g) return toast('That scan is not on the map any more');
    if (S.playing) play(false); if (!settings.layers.size || !settings.layers.tornado) { settings.layers.size = settings.layers.tornado = true; saveSettings(); overlay(); } if (S.tab !== 'radar') tab('radar'); if (S.src !== 'site') setSource('site'); if (F.now() !== L) goTo(i);
    const [d, m] = F.list().filter(m => m.level > 1).map(m => [inverse(s.lat, s.lon, m.lat, m.lon).d, m]).sort((a, b) => a[0] - b[0])[0] || [9e9], o = d < 5e3 ? m : s; F.go(o, Math.min(14, Math.log2(78271.5 * Math.cos(o.lat * RAD) * 170 / ((F.size(o) || g).hi * .9144))));      // a live scan repeats its lowest tilt: by now there may be a newer look at the same storm
  }

  /* ---------- the page of the tool ---------- */
  // For the page of all tools: the widest of the likely ones among the marks M, which are those the line above it speaks of
  say(M) { const F = ctx.finder, P = M.filter(s => s.level > 1).map(s => [F.size(s), s]).filter(q => q[0]).sort((a, b) => b[0].yards - a[0].yards); return P.length ? { c: LEVELS[P[0][1].level].c, t: `${span(P[0][0])} wide`, s: P[0][1], n: P.length - 1 } : null; }
  found() {
    const F = ctx.finder, P = F.list().filter(s => s.level >= 1), L = F.now(), up = L && L.spots ? L.spots.filter(s => s.level) : []; if (!settings.layers.tornado) return '<p>It goes by the marks of the AI tornado ID, and that is off.</p><div class="btns"><button class="btn alt" data-x="ai">Turn it on</button></div>'; if (S.src !== 'site') return '<p class="mute">It looks at the scans of one radar at a time.</p><div class="btns"><button class="btn alt" data-x="site">Show one radar</button></div>';
    return `<h3 class="h">${L ? `${this.engine.site} at ${F.time(L)}` : 'Now'}</h3>` + (P.length ? P.map((s, i) => { const g = F.size(s); const o = this.real(s, L); return `<button class="row" data-i="${i}">${badge(s.level)}<span class="g"><b>${g ? `${span(g)} wide` : 'Too little to go by'}</b><small>${esc(nearby(s.lat, s.lon))}.${g ? ` Best guess ${across(g.yards)}` : ''}${o ? `${g ? ', officially' : ' Officially'} ${across(o.yd)}` : ''}</small></span><b class="num pc">${percent(s)}%</b>${next}</button>`; }).join('') + '<p class="mute small" style="margin-top:8px">If it is a tornado: the percentage says how likely that is. 2 of 3 are in the range at their widest.</p>' : `<p class="mute">${!L ? F.why() : up.some(s => s.level >= 1) ? 'The sensitivity of the AI tornado ID hides what it sees in this scan.' : up.length ? 'Only weak signs in this scan. A size is guessed from 20% up.' : 'No rotation that looks like a tornado in this scan. Open a past storm to see how it works.'}</p>`);
  }
  write() { if (!this.open_) return; const e = $('#z-found'), h = this.found(); if (e && e._h !== h) e.innerHTML = e._h = h; }
  open() {
    const on = () => settings.layers.size, most = SIZES[SIZES.length - 1][1];
    const b = sheet('Tornado size', `<p class="mute small" style="margin-bottom:10px">How wide each tornado would be on the ground, guessed from what the radar sees around it.</p><div id="z-found"></div>
      <button class="row" role="switch" aria-checked="${on()}" data-on="1" style="margin-top:8px"><span class="g"><b>Show it on the map</b><small>Beside every likely tornado, and up close as circles in real size. They do not show where it is: outside of them is not safe</small></span><i class="sw"></i></button>
      <h3 class="h">How wide tornadoes are</h3><div class="meters ef wides">${SIZES.map(([n, y]) => `<div class="meter"><span>${n}</span><i><u style="width:${(y / most * 100).toFixed(1)}%"></u></i><b class="num">${across(y).replace(' yards', ' yd').replace(/ miles?/, ' mi')}</b></div>`).join('')}</div><p class="mute small">The official width in the middle of each rating, 2013 to 2025, and the widest one on record. Half of all tornadoes are no wider than 75 yards, and 1 in 30 is half a mile or more.</p>${GOOD}${HOW}`, { peek: true, onclose: () => { this.open_ = false; } });
    this.open_ = true; this.write();
    b.onclick = e => {
      const i = e.target.closest('[data-i]'), o = e.target.closest('[data-on]'), x = (e.target.closest('[data-x]') || { dataset: {} }).dataset.x; if (i) { const s = ctx.finder.list()[+i.dataset.i]; return s && ctx.finder.detail(s, true); }
      if (o) { settings.layers.size = !on(); o.setAttribute('aria-checked', on()); saveSettings(); return overlay(); } if (x === 'ai') { settings.layers.tornado = true; saveSettings(); overlay(); this.write(); } if (x === 'site') { closeSheet(); if (S.tab !== 'radar') tab('radar'); setSource('site'); }
    };
  }
}
