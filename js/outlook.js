// Storm Prediction Center outlooks and mesoscale discussions.
import { $, esc, net, clock, toast, hand } from './util.js';
import { inPoly } from './geo.js';
import * as ov from './overlays.js';
import { S, ctx, sheet, closeSheet, paint } from './app.js';

const MS = 'https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer/', SPC = 'https://www.spc.noaa.gov/products/outlook/';
// layer number on the Weather Service map server, and the same thing as a file on spc.noaa.gov
const DAYS = {
  1: { cat: [1, 'day1otlk_cat'], torn: [3, 'day1otlk_torn', 2, 'day1otlk_cigtorn'], wind: [7, 'day1otlk_wind', 6, 'day1otlk_cigwind'], hail: [5, 'day1otlk_hail', 4, 'day1otlk_cighail'] },
  2: { cat: [9, 'day2otlk_cat'], torn: [11, 'day2otlk_torn', 10, 'day2otlk_cigtorn'], wind: [15, 'day2otlk_wind', 14, 'day2otlk_cigwind'], hail: [13, 'day2otlk_hail', 12, 'day2otlk_cighail'] },
  3: { cat: [17, 'day3otlk_cat'], prob: [19, 'day3otlk_prob', 18, 'day3otlk_cigprob'] },
  4: { prob: [21, 'day4otlk_prob'] }, 5: { prob: [22, 'day5otlk_prob'] }, 6: { prob: [23, 'day6otlk_prob'] }, 7: { prob: [24, 'day7otlk_prob'] }, 8: { prob: [25, 'day8otlk_prob'] },
};
const HAZ = { cat: 'Overall risk', torn: 'Tornado', wind: 'Wind', hail: 'Hail', prob: 'Any severe' };
const RISK = { TSTM: ['Thunderstorms', 0], MRGL: ['Marginal risk', 1], SLGT: ['Slight risk', 2], ENH: ['Enhanced risk', 3], MDT: ['Moderate risk', 4], HIGH: ['High risk', 5] };
const TEXT = { 1: 'DY1', 2: 'DY2', 3: 'DY3' };

const low = p => Object.fromEntries(Object.entries(p).map(([k, v]) => [k.toLowerCase(), v]));
const cache = new Map();
async function layer(n, file) {
  const c = cache.get(n); if (c && Date.now() - c.t < 6e5) return c.f; let j;
  try { j = await net(`${MS}${n}/query?where=1%3D1&outFields=*&f=geojson`, { timeout: 15000, cache: 300 }); if (!j.features) throw 0; } catch { j = await net(`${SPC}${file}.nolyr.geojson`, { timeout: 15000, cache: 300 }); }
  const f = j.features.filter(x => x.geometry && low(x.properties).label).map(x => ({ geometry: x.geometry, p: low(x.properties) })).sort((a, b) => (+a.p.dn || 0) - (+b.p.dn || 0)); cache.set(n, { t: Date.now(), f }); return f;
}
const pct = l => { const v = parseFloat(l); return Number.isFinite(v) ? Math.round(v * 100) + '%' : l; };
const utc = s => /^\d{12}$/.test(s || '') ? Date.UTC(s.slice(0, 4), s.slice(4, 6) - 1, s.slice(6, 8), s.slice(8, 10), s.slice(10, 12)) : 0;

export class Outlook {
  constructor() { this.day = 1; this.haz = 'cat'; this.on = false; }
  show(on) { if (on === this.on) return; this.on = on; if (on) this.load(); else ov.put(ctx.map, 'spc', []); }
  async load() {
    const D = DAYS[this.day]; if (!D[this.haz]) this.haz = Object.keys(D)[0]; const day = this.day, haz = this.haz; this.deck('Loading…');
    try {
      const [n, f, cn, cf] = D[haz], A = await layer(n, f), C = cn ? await layer(cn, cf).catch(() => []) : []; if (day !== this.day || haz !== this.haz || !this.on) return;
      ov.put(ctx.map, 'spc', [...A.map(x => ov.feat(x.geometry, { fill: x.p.fill || '#ccc', stroke: x.p.stroke === '#005500' ? '#5fd36a' : x.p.stroke || '#fff', o: x.p.label === 'TSTM' ? .13 : .34 })), ...C.map(x => ov.feat(x.geometry, { cig: x.p.label, fill: '#000', stroke: '#fff', o: 0 }))]); this.A = A; this.C = C; this.issued = A[0] && utc(A[0].p.issue || A[0].p.valid); paint();
      const h = ctx.me || ctx.places[0], where = ctx.me ? 'You' : h && h.n.split(',')[0]; if (!h) return this.deck('Click an area to see how high the risk is there', A, C); const hit = L => L.filter(x => inPoly(h.lon, h.lat, x.geometry)).pop(), parts = [];
      const say = (k, x) => k === 'cat' ? (x ? RISK[x.p.label] ? `<b>${RISK[x.p.label][0]}</b>${RISK[x.p.label][1] ? ` (${RISK[x.p.label][1]} of 5)` : ''}` : esc(x.p.label2) : '<b>No thunder expected</b>') : x ? `${HAZ[k].toLowerCase()} <b>${pct(x.p.label)}</b>` : '';
      this.deck(`${where}: ${say(haz, hit(A)) || 'below the lowest threshold'}`, A, C);
      if (haz === 'cat' && day < 4) { for (const k of Object.keys(D).slice(1)) { const x = hit(await layer(D[k][0], D[k][1]).catch(() => [])); if (x) parts.push(say(k, x)); } if (day === this.day && haz === this.haz && parts.length) this.deck(`${where}: ${say('cat', hit(A))} · ${parts.join(', ')}`, A, C); }
    } catch { if (day === this.day && haz === this.haz && this.on) { ov.put(ctx.map, 'spc', []); this.A = null; this.C = []; this.issued = 0; this.deck('The outlook could not be loaded. Tap the day to try again.', null); paint(); } }
  }
  title() { return this.day < 4 ? 'Day ' + this.day : 'Day ' + this.day + ' of 8'; }
  deck(line, A = [], C = []) {
    const none = A ? line.includes('…') ? '&nbsp;' : 'No areas are outlined for this day.' : '&nbsp;'; A = A || [];
    const D = DAYS[this.day], name = d => { const t = new Date(Date.now() - 6 * 36e5 + (d - 1) * 864e5); return new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(t); }, key = [...new Map(A.map(x => [x.p.label, x])).values()], valid = A[0] && utc(A[0].p.expire);
    $('#odeck').innerHTML = `<div style="padding:4px 16px 0"><p style="min-height:46px;font-size:16px">${hand(line)}</p></div><div class="chips scroll" style="display:flex;gap:8px;padding:6px 16px">${key.length ? key.map(x => `<span style="display:flex;align-items:center;gap:6px;flex:none;font:500 15px var(--c);color:var(--mute)"><i style="width:14px;height:14px;border-radius:4px;background:${esc(x.p.fill)}"></i>${this.haz === 'cat' ? esc((RISK[x.p.label] || [x.p.label])[0].replace(' risk', '')) : esc(pct(x.p.label))}</span>`).join('') + (C.length ? '<span style="flex:none;font:500 15px var(--c);color:var(--mute)">Dashed: stronger storms possible</span>' : '') : `<span class="dim small">${none}</span>`}</div>
      <div class="scroll" style="display:flex;gap:8px;padding:6px 16px">${[1, 2, 3, 4, 5, 6, 7, 8].map(d => `<button class="chip" data-d="${d}" aria-pressed="${d === this.day}">${d === 1 ? 'Today' : name(d)}</button>`).join('')}</div>
      <div class="scroll" style="display:flex;gap:8px;padding:4px 16px 14px">${Object.keys(D).length > 1 ? Object.keys(D).map(k => `<button class="chip" data-h="${k}" aria-pressed="${k === this.haz}">${HAZ[k]}</button>`).join('') : ''}<button class="chip src" data-r="1" style="padding:0 14px">Read the discussion</button>${(ctx.mds || []).map(m => `<button class="chip src" data-md="${m.properties.num}" style="padding:0 14px;color:#9fd4ff">${esc(m.properties.n)}</button>`).join('')}</div>${valid ? `<p class="dim small" style="padding:0 16px 10px;margin-top:-6px">Valid until ${clock(valid, 'day')}</p>` : ''}`;
    $('#odeck').onclick = e => { const d = e.target.closest('[data-d]'), h = e.target.closest('[data-h]'), r = e.target.closest('[data-r]'), m = e.target.closest('[data-md]'); if (d) { this.day = +d.dataset.d; this.load(); } if (h) { this.haz = h.dataset.h; this.load(); } if (r) this.read(); if (m) this.discussion(m.dataset.md); };
    const on = $('#odeck [data-d][aria-pressed=true]'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  tap(e) { if (!this.A) return; const x = (this.A || []).filter(q => inPoly(e.lngLat.lng, e.lngLat.lat, q.geometry)).pop(), c = (this.C || []).filter(q => inPoly(e.lngLat.lng, e.lngLat.lat, q.geometry)).pop(); toast(x ? (this.haz === 'cat' ? (RISK[x.p.label] || [x.p.label2])[0] : `${HAZ[this.haz]} ${pct(x.p.label)} within 25 miles`) + (c ? ', intensity level ' + c.p.label.replace(/\D/g, '') : '') : 'Outside the outlined areas'); }
  async read() {
    const k = TEXT[this.day] || 'D48', b = sheet(this.day < 4 ? `Day ${this.day} discussion` : 'Day 4 to 8 discussion', '<p class="mute">Loading…</p>');
    try { const j = await net(`https://api.weather.gov/products/types/SWO/locations/${k}/latest`); b.innerHTML = `<p class="mute small">Storm Prediction Center, issued ${clock(Date.parse(j.issuanceTime), 'day')}</p>${prose(j.productText)}`; } catch { b.innerHTML = '<p>The discussion could not be loaded right now.</p>'; }
  }
  async discussion(num) {
    const b = sheet('Mesoscale discussion ' + num, '<p class="mute">Loading…</p>', { peek: true });
    try { const L = (await net('https://api.weather.gov/products/types/SWO/locations/MCD', { timeout: 15000 }))['@graph'].slice(0, 12); for (const q of L) { const j = await net('https://api.weather.gov/products/' + q.id, { cache: 86400 }); if (new RegExp('Discussion 0*' + (+num) + '\\b', 'i').test(j.productText)) { b.innerHTML = `<p class="mute small">Issued ${clock(Date.parse(j.issuanceTime), 'day')}</p>${prose(j.productText)}`; return; } } throw 0; } catch { b.innerHTML = `<p>The text could not be loaded. It is also at spc.noaa.gov/products/md.</p>`; }
  }
}
// Weather Service teletype text to readable paragraphs.
export function prose(t) {
  t = t.replace(/\r/g, '').replace(/^\s*\d{3}\s*\n/, '').replace(/\n\s*(&&|\$\$)\s*(?=\n|$)/g, '\n'); const i = t.search(/\n\s*(Valid|\.\.\.|\.[A-Z]|Areas affected)/); if (i > 0) t = t.slice(i);
  t = t.replace(/^Valid (\d\d)(\d\d)(\d\d)Z - (\d\d)(\d\d)(\d\d)Z/m, (all, ...q) => { const f = i => { const n = new Date(), d = [0, -1, 1].map(m => Date.UTC(n.getUTCFullYear(), n.getUTCMonth() + m, +q[i], +q[i + 1], +q[i + 2])).sort((a, b) => Math.abs(a - n) - Math.abs(b - n))[0]; return clock(d, 'day'); }; return `Valid ${f(0)} to ${f(3)}`; })
    .replace(/(^|\n)(SUMMARY|DISCUSSION)\.\.\./g, '$1...$2...\n').replace(/\n(?=MOST PROBABLE PEAK)/g, '\n\n');
  return t.split(/\n\s*\n/).map(p => p.trim()).filter(p => p && !/^(ATTN|LAT\.\.\.LON|CLICK TO GET|PLEASE SEE)/i.test(p) && !/^[\d\s]+$/.test(p)).map(p => { const lead = /^\.{3}([\s\S]{5,400}?)\.{3}$/.exec(p); if (lead) return `<p style="margin:4px 0 10px;font-weight:600">${esc(lead[1].replace(/\s+/g, ' '))}</p>`; const h = /^\.{1,3}([A-Z][^.\n]{2,80}?)\.{3}\s*/.exec(p); if (h) p = p.slice(h[0].length); const tb = /\S {4,}\S/.test(p); return (h ? `<h3 class="h">${esc(cap(h[1]))}</h3>` : '') + (p ? tb ? `<pre style="font-family:ui-monospace,monospace;font-size:12.5px;white-space:pre;overflow-x:auto">${esc(p)}</pre>` : `<p style="margin-bottom:10px;user-select:text;-webkit-user-select:text">${esc(p.replace(/\s*\n\s*(?=[-*•] )/g, '\u2028').replace(/\s*\n\s*/g, ' ')).replace(/\u2028/g, '<br>')}</p>` : ''); }).join('');
}
const cap = s => s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s;
