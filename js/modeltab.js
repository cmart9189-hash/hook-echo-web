// The Models tab: which forecast model and what it shows. models.js does the fetching, modellayer.js the drawing.
import { dayClock, settings, store } from './util.js';
import { S, ctx, sheet, closeSheet, chips, paint } from './app.js';
import { MODELS } from './models.js';
import { FIELDS } from './modelfields.js';

const picked = store.get('model', { m: 'hrrr', f: 'refc' }), hour = t => new Date(t).getUTCHours();
export const runName = t => String(hour(t)).padStart(2, '0') + 'Z';

// Opens the tab on whatever was up last, or on what has just been picked.
export function choose(m = picked.m, f = picked.f) {
  const M = ctx.models; if (!Object.keys(MODELS).includes(m)) m = 'hrrr'; picked.m = m; if (MODELS[m].fields.includes(f)) picked.f = f; store.set('model', picked);
  M.open(m, picked.f).catch(() => {}); chips(); paint();
}
export const heading = M => M.model ? [MODELS[M.model].n, FIELDS[M.field].n] : ['Models', ''];
export const stale = f => Date.now() - f.run > 864e5;             // never in normal times: something is wrong at the source
export const when = M => {
  const f = M.frames[M.i]; if (!f) return 'Finding the newest run'; const day = stale(f) ? new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(f.run) + ' ' : '';
  return `${dayClock(f.t)} · ${f.note} · ${day}${runName(f.run)}${f.t - Date.now() > 432e6 ? '' : ' run'}`;
};
export const whichRow = M => Object.values(MODELS).map(m => `<button data-m="${m.id}" aria-pressed="${m.id === M.model}">${m.n}</button>`).join('');
export const fieldChips = M => M.model ? MODELS[M.model].fields.map(f => [f, FIELDS[f].n, f === M.field]) : [];

// A mark at every midnight, with the day beside it when there is room.
export function dayTicks(F, x) {
  if (F.length < 2) return ''; const a = F[0].t, b = F[F.length - 1].t, d = new Date(a), step = Math.max(1, Math.ceil((b - a) / 864e5 / 6)), out = []; let n = 0;
  if (settings.utc) d.setUTCHours(24, 0, 0, 0); else d.setHours(24, 0, 0, 0);
  for (; +d < b; settings.utc ? d.setUTCDate(d.getUTCDate() + 1) : d.setDate(d.getDate() + 1), n++) { const p = x(+d); out.push(`<i class="day" style="left:${p.toFixed(2)}%">${n % step === 0 && p > 5 && p < 95 ? `<b>${new Intl.DateTimeFormat('en-US', { weekday: 'short', ...(settings.utc ? { timeZone: 'UTC' } : {}) }).format(+d + 36e5)}</b>` : ''}</i>`); }
  return out.join('');
}

export function modelSheet() {
  const M = ctx.models, notes = (MODELS[M.model] || {}).notes || {}, tick = '<svg style="color:var(--wheat)"><use href="#i-check"/></svg>', f = M.frames[M.i], last = M.frames[M.frames.length - 1], runs = f ? [...new Set([Math.max(...M.frames.map(q => q.run)), last.run])] : [];
  sheet('Forecast maps', `${Object.values(MODELS).map(m => `<button class="row" data-m="${m.id}"><span class="g"><b>${m.n}</b><small>${m.about}</small></span>${m.id === M.model ? tick : ''}</button>`).join('')}
    ${f ? `<p class="mute small" style="padding-top:12px">${MODELS[M.model].n} here comes from the ${runs.map(r => `${runName(r)} run, started ${dayClock(r)}`).join(', and further out from the ')}. It goes to ${dayClock(last.t)}.</p>` : ''}
    <h3 class="h">What to show</h3>${MODELS[M.model || 'hrrr'].fields.map(k => `<button class="row" data-f="${k}"><span class="g"><b>${FIELDS[k].n}</b><small>${FIELDS[k].long}${notes[k] ? '. ' + notes[k] : ''}</small></span>${k === M.field ? tick : ''}</button>`).join('')}`).onclick = e => {
    const m = e.target.closest('[data-m]'), k = e.target.closest('[data-f]'); if (m || k) { closeSheet(); choose(m ? m.dataset.m : M.model, k ? k.dataset.f : undefined); }
  };
}
