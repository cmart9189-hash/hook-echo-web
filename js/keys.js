// The keyboard. The same list stands in pages.js, for the help.
import { $, $$, clamp } from './util.js';
import * as desk from './desk.js';
import * as pages from './pages.js';

const press = s => { const b = $(s); if (b && !b.hidden && !b.disabled) b.click(); }, MAPS = /^(radar|satellite|models)$/;
const TAB = { r: 'radar', s: 'satellite', m: 'models', o: 'outlook', a: 'alerts', f: 'forecast' }, DO = { l: 'layers', t: 'tools', x: 'tornado', w: 'wind', g: 'locate', q: 'split' };
let A = null;
export function begin(api) {
  A = api; A.map.keyboard.disable();                              // the map's own keys would move it with the arrows
  document.addEventListener('keydown', key); document.addEventListener('pointerover', e => { const b = e.target.closest && e.target.closest('button[aria-label],[role=slider]'); if (b && e.pointerType === 'mouse') { const t = hint(b); if (b.title !== t) b.title = t; } });
  // A strip of buttons below the map that goes on to the right also moves with the wheel. There is nothing else there for it to move.
  for (const s of ['#deck', '#odeck']) $(s).addEventListener('wheel', e => { const r = e.target.closest('.scroll'); if (!r || e.ctrlKey || r.scrollWidth <= r.clientWidth + 1 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; e.preventDefault(); r.scrollLeft += e.deltaY * (e.deltaMode ? 24 : 1); }, { passive: false });
}
// The name of a button and its key, shown when the mouse rests on it
const NAMES = { split: 'Q', layers: 'L', tools: 'T', tornado: 'X', wind: 'W', locate: 'G', find: '/', help: '?', 'zoom-in': '+', 'zoom-out': '−', 'tilt-up': '↑', 'tilt-down': '↓', earlier: '←', later: '→', deep: 'D' };
function hint(b) { const k = b.id === 'play' ? 'space' : b.id === 'scrub' ? '← →' : NAMES[b.dataset.act], n = b.getAttribute('aria-label') || ''; return n + (k ? ` (${k})` : ''); }

function key(e) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return; const { S, map, engine, models, raster, slice } = A, t = e.target, k = e.key, write = t.matches('input:not([type=range]):not([type=checkbox]),select,textarea');
  if (k === 'Escape') { e.preventDefault(); if (slice.active) return slice.stop(); if ($('#sheet').classList.contains('on')) return A.closeSheet(); if (S.drive) return A.ctx.drive.stop(); if (desk.close()) return; if (S.deep) return A.ctx.deep.stop(); if (S.choosing) return A.ctx.deep.back(); if (S.inspect) A.setInspect(false); return; }
  const f = $('#f-q'); if (!write && f && k.length === 1 && k !== ' ' && $('#sheet').classList.contains('on')) return f.focus({ preventScroll: true });      // the letter itself goes into the field then
  if (write || S.drive) return; const F = S.src === 'site' ? engine : S.src === 'model' ? models : raster, on = MAPS.test(S.tab), way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k], own = t.closest('button,a,summary');
  if (way) {
    if (t.matches('[type=range]') || t.closest('#scrub') && way[0] && !e.shiftKey) return; const list = t.closest('.page,#sheet-b'), strip = t.closest('.scroll'); if (list && way[1] && !e.shiftKey || strip && way[0] && !e.shiftKey && strip.scrollWidth > strip.clientWidth + 1) return; e.preventDefault();
    if (S.deep && (e.shiftKey || way[1])) return A.ctx.deep.nudge(...way); if (e.shiftKey) return map.panBy([way[0] * 160, way[1] * 160], { duration: 220 }, { originalEvent: e }); if (!on) return; if (way[1]) { if (S.src === 'site') A.tilt(-way[1]); return; } return A.hop(way[0]);
  }
  if (k === ' ') { if (own || !on) return; e.preventDefault(); return e.repeat || A.play(); } if (e.repeat && !/^[+=-]$/.test(k)) return;
  if (S.deep && /^[+=_-]$/.test(k)) return A.ctx.deep.zoom(/[+=]/.test(k) ? .8 : 1.25); if (k === '+' || k === '=') return map.zoomIn({}, { originalEvent: e }); if (k === '-' || k === '_') return map.zoomOut({}, { originalEvent: e }); if (k === '/') { e.preventDefault(); return pages.search(); } if (k === '?') return pages.help();
  if (/^[1-9]$/.test(k)) { const b = $$('#chips [data-p]')[k - 1]; if (on && b) b.click(); return; } const c = k.toLowerCase(); if (TAB[c]) return desk.toggle(TAB[c]) || A.tab(TAB[c]);
  if (c === 'n') return on && press('#now'); if (c === 'v') return desk.setReads(!desk.reads()); if (c === 'd') return S.deep ? A.ctx.deep.stop() : S.tab === 'radar' && A.ctx.deep.start(); if (c === 'w' && S.deep) return A.ctx.deep.flip('air'); if (DO[c]) press(`#side [data-act=${DO[c]}]`);
}
