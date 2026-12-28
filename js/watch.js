// Warnings for the own places while the page is open, on a computer also in a tab behind others. A phone or tablet stops a page as soon as something else is in front of it.
// In the phone's app Android does that in the background, with the page closed too. For a page in a browser that would take a server that sends the messages, and there is none. The switches are those of the Alerts page (alerts.js), under the same names as on the phone.
import { $, store, clock, net, hand, safe } from './util.js';
import { backup, has, YOUNG } from './backup.js';
import { distToPoly, outline } from './geo.js';

const USUAL = { on: false, tor: true, svr: true, ffw: true, watch: true, other: false, loud: true, me: true }, MIN = 6e4;
export const kind = e => /^(Tornado|Extreme Wind) Warning$/.test(e) ? 'tor' : e === 'Severe Thunderstorm Warning' ? 'svr' : e === 'Flash Flood Warning' ? 'ffw' : /^(Tornado|Severe Thunderstorm) Watch$/.test(e) ? 'watch' : /Warning$/.test(e) ? 'other' : '';
const one = (P, k) => ((P[k] || [])[0] || '') + '';
// What there is to say about an alert of the Weather Service: { key, kind, title, text, end, id, sent }. null: it is over, or called off. A warning that gets worse has another key, so it is told again.
export function told(f, now = Date.now()) {
  const p = f.properties, P = p.parameters || {}, end = Date.parse(p.ends || p.expires), v = /\/O\.([A-Z]{3})\.([A-Z]{4})\.([A-Z]{2})\.([A-Z])\.(\d{4})\./.exec(one(P, 'VTEC')), k = kind(p.event);
  if (!k || p.status !== 'Actual' || p.messageType === 'Cancel' || v && /^(CAN|EXP)$/.test(v[1]) || !(end > now)) return null;
  const threat = one(P, 'tornadoDamageThreat'), seen = one(P, 'tornadoDetection'), storm = one(P, 'thunderstormDamageThreat'), flood = one(P, 'flashFloodDamageThreat'), wind = parseInt(one(P, 'maxWindGust')), hail = parseFloat(one(P, 'maxHailSize'));
  const worst = threat === 'CATASTROPHIC' ? 'Tornado Emergency' : flood === 'CATASTROPHIC' ? 'Flash Flood Emergency' : threat === 'CONSIDERABLE' && k === 'tor' ? 'Dangerous Tornado Warning' : storm === 'DESTRUCTIVE' ? 'Destructive Thunderstorm Warning' : p.event;
  return { id: p.id, kind: k, end, sent: Date.parse(p.sent), title: worst, key: [v ? v.slice(2).join('.') : p.event + p.senderName + p.onset, threat, seen === 'OBSERVED' ? 'seen' : '', storm === 'DESTRUCTIVE' ? 'worse' : '', flood === 'CATASTROPHIC' ? 'worst' : ''].join('|'),
    text: [`Until ${clock(end, end - now > 9e6 ? 'day' : 'hm')}.`, k === 'tor' && (seen === 'OBSERVED' ? 'Tornado confirmed.' : seen ? 'Tornado seen by radar.' : ''), wind > 0 && k !== 'watch' && `Wind to ${wind} mph.`, hail > 0 && k !== 'watch' && `Hail to ${hail} in.`, k === 'tor' && 'Take cover now.', k === 'ffw' && 'Move to higher ground.'].filter(Boolean).join(' ') };
}

let c = { ...USUAL, places: [] }, open = new Map(), heard = null, held = new Map(), at = 0, timer = 0, busy = false, sound = null, title = document.title; const can = 'Notification' in window;      // open: the notifications in sight, heard: what has been told already, until when it holds, held: what was in effect at each place the last time
const url = p => `https://api.weather.gov/alerts/active?status=actual&message_type=alert,update&point=${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
async function look() {
  if (!c.on || busy || navigator.onLine === false) return; busy = true;
  try {
    let own = true, lost = 0; const now = Date.now(), list = j => { if (!Array.isArray(j.features)) throw new Error('no list'); return j.features; }, was = held, here = p => net(url(p), { timeout: 15000 }).then(list).then(F => [F, false]).catch(() => { own = false; return backup().then(L => L && [L.filter(f => distToPoly(p.lat, p.lon, outline(f.geometry)) === 0), true]); }); held = new Map();
    const all = await Promise.all(c.places.map(p => here(p).catch(() => null).then(r => {
      const id = p.n + url(p), old = (was.get(id) || []).filter(w => w.end > now && c[w.kind]); if (!r) { lost++; held.set(id, old); return old; } const [F, raw] = r, L = F.map(f => ({ ...safe(() => told(f, now)), n: p.n, raw })).filter(w => w.key && c[w.kind]);
      L.push(...old.filter(w => w.raw !== raw && now - w.sent < YOUNG && !L.some(x => x.key === w.key))); held.set(id, L); return L;      // one source is often a minute ahead of the other. So after a change what the other had from the last minutes stays, see join() in alerts.js
    }))); if (lost < all.length) at = now;      // own: all of it is from the Weather Service's own server. The second source has no watches. lost: places for which neither of them has answered. What is known for those stays until its time is over
    if (!heard) { heard = new Map(store.get('heard', [])); const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration().catch(() => null); if (r) for (const n of await r.getNotifications().catch(() => [])) if (n.tag && n.tag !== 'test' && !open.has(n.tag)) open.set(n.tag, n); }      // what was told before the page loaded itself again is still in sight, and is to go when it is over
    const on = new Map(); for (const w of all.flat()) if (on.has(w.key)) on.get(w.key).n.push(w.n); else on.set(w.key, { ...w, n: [w.n] });      // one warning for two of the places is told once
    for (const [k, w] of on) { const first = !heard.has(k); heard.set(k, w.end); if (first) await tell(w); }      // the end can move
    for (const [k, n] of open) if (!on.has(k) && (heard.get(k) < now || !lost && (own || has(k)))) { n.close(); open.delete(k); if (heard.get(k) > now) heard.delete(k); }      // over, or called off. Should it come back it is told again. The second source can tell that only for the kinds it has
    for (const [k, end] of heard) if (end < now - 36e5) heard.delete(k); store.set('heard', [...new Map([...store.get('heard', []).filter(x => x[1] > now - 36e5), ...heard])]);
    const top = [...on.values()].filter(w => /^(tor|svr|ffw)$/.test(w.kind)).sort((a, b) => 'tor svr ffw'.indexOf(a.kind) - 'tor svr ffw'.indexOf(b.kind))[0]; document.title = top ? `⚠ ${top.title}, ${short(top)}` : title;      // the only thing of the page to be seen while its tab is behind others
  } finally { busy = false; }
}
// The page may be open in two windows, and each of them looks for itself. An alarm that has been heard from one of them is not sounded again by the other.
const rung = () => store.get('rung', []).filter(x => x[1] > Date.now() - 36e5);
const short = w => w.n.map(n => n.split(',')[0]).join(' and ');
async function tell(w) {
  const test = w.kind === 'test', L = test ? [] : rung(); if ((test || !L.some(x => x[0] === w.key)) && safe(() => ring(w.kind === 'tor' && c.loud ? 3 : 1)) && !test) store.set('rung', [...L, [w.key, w.end]]); if (!can || Notification.permission !== 'granted') return;
  const name = `${w.title} for ${short(w)}`, o = { body: w.text, tag: w.key, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', requireInteraction: w.kind === 'tor' || w.kind === 'test', data: { id: w.id } };
  try {
    const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (r && r.active) { await r.showNotification(name, o); for (const n of await r.getNotifications({ tag: w.key })) open.set(w.key, n); return; }      // a phone only takes them from there. A tap comes back as a message, see offline.js
    const n = new Notification(name, o); n.onclick = () => { focus(); n.close(); if (window.openAlertId) window.openAlertId(w.id); }; open.set(w.key, n);
  } catch { /* the sound and the title of the page are left */ }
}
// Browsers let a page make a sound only after somebody has touched it. Rising and falling for a tornado, two short tones for the rest.
const wake = () => { try { if (!sound) { sound = new AudioContext(); sound.onstatechange = silent; } if (sound.state !== 'running') sound.resume().then(silent, () => {}); } catch { /* no sound here */ } };
// After a start or a reload nobody has done that yet, so the alarm would be silent. Then this says so, until somebody does.
function silent() {
  const need = c.on && !!window.AudioContext && !(sound && sound.state === 'running'); let e = $('#hud-mute'); if (!e) { if (!need || !$('#hud')) return; e = document.createElement('div'); e.id = 'hud-mute'; e.setAttribute('role', 'status'); e.innerHTML = hand('<svg><use href="#i-bell"/></svg><span>Tap anywhere once, so that warnings can make a sound</span>'); $('#hud').append(e); } e.hidden = !need;
}
for (const k of ['pointerdown', 'keydown']) addEventListener(k, () => { if (c.on) wake(); }, { capture: true, passive: true });
function ring(n) {                                                // true: it can be heard
  if (!sound || sound.state !== 'running') return false; const t = sound.currentTime + .05, v = sound.createGain(), o = sound.createOscillator(), end = n > 1 ? n * 2.4 : .7; o.type = n > 1 ? 'sawtooth' : 'sine'; o.connect(v); v.connect(sound.destination); v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(n > 1 ? .22 : .3, t + .05);
  if (n > 1) for (let i = 0; i < n; i++) { o.frequency.setValueAtTime(420, t + i * 2.4); o.frequency.linearRampToValueAtTime(880, t + i * 2.4 + 1.2); o.frequency.linearRampToValueAtTime(420, t + i * 2.4 + 2.4); } else { o.frequency.setValueAtTime(660, t); o.frequency.setValueAtTime(880, t + .3); }
  v.gain.setValueAtTime(n > 1 ? .22 : .3, t + end - .1); v.gain.linearRampToValueAtTime(0, t + end); o.start(t); o.stop(t + end); return true;
}

// ---- what alerts.js asks for, under the names of the phone's side ----
export const setAlerts = json => { const was = c.on; c = { ...USUAL, ...JSON.parse(json) }; clearInterval(timer); if (c.on) { wake(); setTimeout(silent, 1200); } else silent(); if (!c.on) { document.title = title; if (was) for (const n of open.values()) n.close(); open.clear(); return; } timer = setInterval(look, MIN); setTimeout(look, 1500); };
export const alertStatus = () => JSON.stringify({ notify: !can || Notification.permission !== 'denied', last: at });
export async function askNotify() { wake(); if (can && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { /* an old way of asking */ } } if (window.onNative) window.onNative(); }
export function testAlert() { wake(); tell({ kind: 'test', key: 'test', id: 'test', title: 'Test', n: ['Hook Echo'], text: 'This is how a warning will look.' }); if (c.loud) setTimeout(() => ring(3), 900); }
const ua = navigator.userAgent, ios = /iP(hone|ad|od)/.test(ua) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1, robot = /Android/.test(ua), pocket = ios || robot, home = navigator.standalone === true;
export const shown = () => can && Notification.permission === 'granted';
export const while_ = pocket ? ', while this page is on the screen' : ', as long as this page is open';
// The switch, the sound and the end of the page about the alerts, in the words that hold on this device
export const says = {
  on: of => !of ? 'Save a place or allow the location first, so that it is clear where to look' : `Checks the Weather Service every minute for ${of}, ` + (pocket ? `but only while this page is on the screen. Your ${ios ? 'iPhone or iPad' : 'phone or tablet'} stops it as soon as you open another app or tab, or lock the screen` : 'as long as this page is open. It may be behind other windows or tabs'),
  loud: 'If the sound of this device is on, and only after one tap on the page since it was opened',
  end: `It cannot warn you while ${pocket ? 'something else is on the screen, the screen is off' : 'this page is closed, the computer sleeps'} or you are offline${robot ? '. The Hook Echo app for Android also does that when it is closed' : ''}`,
};
export function words() {                                         // what stands under the switch
  const p = can ? Notification.permission : 'none', note = (t, s, x) => `<${x ? 'button' : 'div'} class="row"${x ? ' data-x="askNotify"' : ''}><span class="g"><b style="color:var(--wheat)">${t}</b><small>${s}</small></span>${x ? '<svg><use href="#i-right"/></svg>' : ''}</${x ? 'button' : 'div'}>`;
  return (p === 'denied' ? note('Notifications are blocked for this page', `Allow them ${ios ? 'in the Settings app, under Notifications and Hook Echo' : /Safari/.test(ua) && !/Chrom|Android/.test(ua) ? 'in Safari: Settings, Websites, Notifications' : 'in your browser: the icon to the left of the address, then Notifications'}. Until then there is only the sound and the title of the tab`) : p === 'default' ? note('Allow notifications', 'Your browser will ask once. Without them there is only the sound and the title of the tab', true) : p === 'none' ? note('This browser shows no notifications here', ios && !home ? 'There is only the sound. Put Hook Echo on the Home Screen (see Help) to get them' : 'There is only the sound and the title of the tab') : '')
    + `<p class="mute small" style="padding:8px 0">Checks every minute.${at ? ' Last check at ' + clock(at) + '.' : ''}</p>`;
}
export const begin = () => { title = 'Hook Echo'; document.addEventListener('visibilitychange', () => { if (document.hidden || !c.on) return; if (sound && sound.state !== 'running') wake(); if (Date.now() - at > MIN) look(); }); addEventListener('online', look); };
