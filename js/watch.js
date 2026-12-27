// Warnings for the own places while the page is open, also in a tab behind others. In the phone's app Android does that in the background, with the page closed too. For a page in a browser
// that would take a server that sends the messages, and there is none. The switches are those of the Alerts page (alerts.js), under the same names as on the phone.
import { store, clock, net } from './util.js';

const USUAL = { on: false, tor: true, svr: true, ffw: true, watch: true, other: false, loud: true, me: true }, MIN = 6e4;
export const kind = e => /^(Tornado|Extreme Wind) Warning$/.test(e) ? 'tor' : e === 'Severe Thunderstorm Warning' ? 'svr' : e === 'Flash Flood Warning' ? 'ffw' : /^(Tornado|Severe Thunderstorm) Watch$/.test(e) ? 'watch' : /Warning$/.test(e) ? 'other' : '';
const one = (P, k) => ((P[k] || [])[0] || '') + '';
// What there is to say about an alert of the Weather Service: { key, kind, title, text, end, id }. null: it is over, or called off. A warning that gets worse has another key, so it is told again.
export function told(f, now = Date.now()) {
  const p = f.properties, P = p.parameters || {}, end = Date.parse(p.ends || p.expires), v = /\/O\.([A-Z]{3})\.([A-Z]{4})\.([A-Z]{2})\.([A-Z])\.(\d{4})\./.exec(one(P, 'VTEC')), k = kind(p.event);
  if (!k || p.status !== 'Actual' || p.messageType === 'Cancel' || v && /^(CAN|EXP)$/.test(v[1]) || !(end > now)) return null;
  const threat = one(P, 'tornadoDamageThreat'), seen = one(P, 'tornadoDetection'), storm = one(P, 'thunderstormDamageThreat'), flood = one(P, 'flashFloodDamageThreat'), wind = parseInt(one(P, 'maxWindGust')), hail = parseFloat(one(P, 'maxHailSize'));
  const worst = threat === 'CATASTROPHIC' ? 'Tornado Emergency' : flood === 'CATASTROPHIC' ? 'Flash Flood Emergency' : threat === 'CONSIDERABLE' && k === 'tor' ? 'Dangerous Tornado Warning' : storm === 'DESTRUCTIVE' ? 'Destructive Thunderstorm Warning' : p.event;
  return { id: p.id, kind: k, end, title: worst, key: [v ? v.slice(2).join('.') : p.event + p.senderName + p.onset, threat, seen === 'OBSERVED' ? 'seen' : '', storm === 'DESTRUCTIVE' ? 'worse' : '', flood === 'CATASTROPHIC' ? 'worst' : ''].join('|'),
    text: [`Until ${clock(end, end - now > 9e6 ? 'day' : 'hm')}.`, k === 'tor' && (seen === 'OBSERVED' ? 'Tornado confirmed.' : seen ? 'Tornado seen by radar.' : ''), wind > 0 && k !== 'watch' && `Wind to ${wind} mph.`, hail > 0 && k !== 'watch' && `Hail to ${hail} in.`, k === 'tor' && 'Take cover now.', k === 'ffw' && 'Move to higher ground.'].filter(Boolean).join(' ') };
}

let c = { ...USUAL, places: [] }, open = new Map(), heard = null, at = 0, timer = 0, busy = false, sound = null, title = document.title; const can = 'Notification' in window;      // open: the notifications in sight, heard: what has been told already, until when it holds
const url = p => `https://api.weather.gov/alerts/active?status=actual&message_type=alert,update&point=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
async function look() {
  if (!c.on || busy || navigator.onLine === false) return; busy = true;
  try {
    const now = Date.now(), all = await Promise.all(c.places.map(p => net(url(p), { timeout: 15000 }).then(j => (j.features || []).map(f => ({ ...told(f, now), n: p.n })).filter(w => w.key && c[w.kind]), () => null))); if (all.every(L => !L)) return; at = now;
    heard = heard || new Map(store.get('heard', [])); const on = new Map(); for (const w of all.filter(Boolean).flat()) if (on.has(w.key)) on.get(w.key).n.push(w.n); else on.set(w.key, { ...w, n: [w.n] });      // one warning for two of the places is told once
    for (const [k, w] of on) if (!heard.has(k)) { heard.set(k, w.end); await tell(w); }
    if (all.every(Boolean)) for (const [k, n] of open) if (!on.has(k)) { n.close(); open.delete(k); }      // over, or called off
    for (const [k, end] of heard) if (end < now - 36e5) heard.delete(k); store.set('heard', [...heard]);
    const top = [...on.values()].filter(w => /^(tor|svr|ffw)$/.test(w.kind)).sort((a, b) => 'tor svr ffw'.indexOf(a.kind) - 'tor svr ffw'.indexOf(b.kind))[0]; document.title = top ? `⚠ ${top.title}, ${short(top)}` : title;      // the only thing of the page to be seen while its tab is behind others
  } finally { busy = false; }
}
const short = w => w.n.map(n => n.split(',')[0]).join(' and ');
async function tell(w) {
  if (w.kind !== 'test' || c.loud) ring(w.kind === 'tor' && c.loud ? 3 : 1); if (!can || Notification.permission !== 'granted') return;
  const name = `${w.title} for ${short(w)}`, o = { body: w.text, tag: w.key, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', requireInteraction: w.kind === 'tor' || w.kind === 'test', data: { id: w.id } };
  try {
    const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (r && r.active) { await r.showNotification(name, o); for (const n of await r.getNotifications({ tag: w.key })) open.set(w.key, n); return; }      // a phone only takes them from there. A tap comes back as a message, see offline.js
    const n = new Notification(name, o); n.onclick = () => { focus(); n.close(); if (window.openAlertId) window.openAlertId(w.id); }; open.set(w.key, n);
  } catch { /* the sound and the title of the page are left */ }
}
// Browsers let a page make a sound only after somebody has touched it. Rising and falling for a tornado, two short tones for the rest.
const wake = () => { try { sound = sound || new AudioContext(); sound.resume(); } catch { /* no sound here */ } };
for (const k of ['pointerdown', 'keydown']) addEventListener(k, () => { if (c.on) wake(); }, { capture: true, passive: true });
function ring(n) {
  if (!sound || sound.state !== 'running') return; const t = sound.currentTime + .05, v = sound.createGain(), o = sound.createOscillator(), end = n > 1 ? n * 2.4 : .7; o.type = n > 1 ? 'sawtooth' : 'sine'; o.connect(v); v.connect(sound.destination); v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(n > 1 ? .22 : .3, t + .05);
  if (n > 1) for (let i = 0; i < n; i++) { o.frequency.setValueAtTime(420, t + i * 2.4); o.frequency.linearRampToValueAtTime(880, t + i * 2.4 + 1.2); o.frequency.linearRampToValueAtTime(420, t + i * 2.4 + 2.4); } else { o.frequency.setValueAtTime(660, t); o.frequency.setValueAtTime(880, t + .3); }
  v.gain.setValueAtTime(n > 1 ? .22 : .3, t + end - .1); v.gain.linearRampToValueAtTime(0, t + end); o.start(t); o.stop(t + end);
}

// ---- what alerts.js asks for, under the names of the phone's side ----
export const setAlerts = json => { const was = c.on; c = { ...USUAL, ...JSON.parse(json) }; clearInterval(timer); if (!c.on) { document.title = title; if (was) for (const n of open.values()) n.close(); open.clear(); return; } timer = setInterval(look, MIN); setTimeout(look, 1500); };
export const alertStatus = () => JSON.stringify({ notify: !can || Notification.permission !== 'denied', last: at });
export async function askNotify() { wake(); if (can && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* an old way of asking */ } } if (window.onNative) window.onNative(); }
export function testAlert() { wake(); tell({ kind: 'test', key: 'test', id: 'test', title: 'Test', n: ['Hook Echo'], text: 'This is how a warning will look.' }); if (c.loud) setTimeout(() => ring(3), 900); }
const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
export function words() {                                         // what stands under the switch
  const p = can ? Notification.permission : 'none', note = (t, s, x) => `<${x ? 'button' : 'div'} class="row"${x ? ' data-x="askNotify"' : ''}><span class="g"><b style="color:var(--wheat)">${t}</b><small>${s}</small></span>${x ? '<svg><use href="#i-right"/></svg>' : ''}</${x ? 'button' : 'div'}>`;
  return (p === 'denied' ? note('Notifications are blocked for this page', 'Allow them in your browser: the sign to the left of the address, then Notifications. Until then there is only the sound and the title of the tab') : p === 'default' ? note('Allow notifications', 'Your browser will ask once. Without them there is only the sound and the title of the tab', true) : p === 'none' ? note('This browser shows no notifications here', ios ? 'On an iPhone or iPad only the sound works, and only while this page is in front' : 'There is only the sound and the title of the tab') : '')
    + `<p class="mute small" style="padding:8px 0">Checks every minute.${at ? ' Last check at ' + clock(at) + '.' : ''}</p>`;
}
export const begin = () => { title = 'Hook Echo'; document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - at > MIN) look(); }); addEventListener('online', look); };
