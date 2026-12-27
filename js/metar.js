// Airport weather reports (METAR): what a report says, in numbers and in plain words. No map and no network in here, so that Node can check it.
const KINDS = { DZ: 'drizzle', RA: 'rain', SN: 'snow', SG: 'snow grains', IC: 'ice crystals', PL: 'sleet', PE: 'sleet', GR: 'hail', GS: 'small hail', UP: 'precipitation of an unknown kind', BR: 'mist', FG: 'fog', FU: 'smoke', VA: 'volcanic ash', DU: 'dust', SA: 'sand', HZ: 'haze', PY: 'spray', PO: 'dust whirls', SQ: 'squalls', FC: 'funnel cloud', SS: 'sandstorm', DS: 'dust storm' };
const HOW = { MI: 'shallow', PR: 'partial', BC: 'patches of', DR: 'drifting', BL: 'blowing', FZ: 'freezing' }, FALLS = /DZ|RA|SN|SG|IC|PL|PE|GR|GS|UP/;
const WEATHER = /^(\+|-|VC)?(MI|PR|BC|DR|BL|SH|TS|FZ)?((?:DZ|RA|SN|SG|IC|PL|PE|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS){0,3})$/;
const PLACE = '((?: (?:(?:OHD|VC|DSNT|ALQDS|ALQS|[NSEW]{1,2})(?:-(?:OHD|VC|DSNT|ALQDS|ALQS|[NSEW]{1,2}))*|AND|THRU))*)', LIGHTNING = new RegExp(`\\s(?:(OCNL|FRQ|CONS) )?LTG(?:IC|CC|CG|CA|CW)*${PLACE}(?=\\s|$)`), MOVES = new RegExp(`\\sTS${PLACE.replace('((', '(?:(')} MOV ([NSEW]{1,2})(?=\\s|$)`);
const cap = s => s && s[0].toUpperCase() + s.slice(1), num = s => s === undefined || /[^M\d]/.test(s) ? null : s[0] === 'M' ? -s.slice(1) || 0 : +s;
const part = (a, b) => b === undefined ? +a : +a / +b;

// The report without what the services put around it. Some of them come twice in one line: then the second is the full one.
export function tidy(raw) { const s = String(raw).replace(/\s+/g, ' ').trim().replace(/^((METAR|SPECI) )+/, '').replace(/ ?=$/, ''), k = s.lastIndexOf(' ' + s.slice(0, 13)); return k > 0 && /^\S{4} \d{6}Z/.test(s) ? s.slice(k + 1) : s; }

// Everything the report tells, and null for what it leaves out. Temperatures in °C, wind in knots, visibility in miles, clouds in feet.
export function decode(raw) {
  const all = tidy(raw), cut = all.search(/\s(RMK|TEMPO|BECMG|NOSIG)(\s|$)/), L = (cut < 0 ? all : all.slice(0, cut)).split(/\s+/), notes = cut < 0 ? all : all.slice(cut), said = re => re.exec(notes);
  const r = { id: L[0], min: /^\d{6}Z$/.test(L[1]) ? +L[1].slice(4, 6) : null, auto: false, dir: null, kt: null, gust: null, turns: null, vis: null, visIs: '', wx: [], sky: [], t: null, td: null, alt: null, slp: null }; let m;
  for (let i = 1; i < L.length; i++) {
    const w = L[i];
    if (w === 'AUTO') r.auto = true;
    else if (m = /^(\d{3}|VRB|\/{3})P?(\d{2,3}|\/\/)(?:G(?:P?(\d{2,3})|\/\/))?(KT|MPS)$/.exec(w)) { const k = m[4] === 'MPS' ? 1.94384 : 1; r.kt = m[2] === '//' ? null : Math.round(m[2] * k); r.dir = r.kt && /\d/.test(m[1]) ? +m[1] % 360 : null; r.gust = m[3] ? Math.round(m[3] * k) : null; }
    else if (m = /^(\d{3})V(\d{3})$/.exec(w)) r.turns = [+m[1], +m[2]];
    else if (m = /^([MP])?(\d{1,2})(?:\/(\d{1,2}))?SM$/.exec(w)) { r.vis = part(m[2], m[3]) + (m[3] && /^\d$/.test(L[i - 1]) ? +L[i - 1] : 0); r.visIs = m[1] === 'M' ? '<' : m[1] === 'P' ? '>' : ''; }
    else if (w === 'CAVOK') { r.vis = 6.2; r.visIs = '>'; } else if (r.vis === null && /^\d{4}$/.test(w)) { r.vis = +w / 1609.34; r.visIs = w === '9999' ? '>' : ''; }
    else if (m = /^(SKC|CLR|NSC|NCD|FEW|SCT|BKN|OVC|VV)(\d{3}|\/{3})?(CB|TCU)?/.exec(w)) r.sky.push({ c: m[1], ft: m[2] && m[2][0] !== '/' ? +m[2] * 100 : null, kind: m[3] || '' });
    else if (m = /^(M?\d{1,2}|\/\/|XX)\/(M?\d{1,2}|\/\/|XX)?$/.exec(w)) { r.t = num(m[1]); r.td = num(m[2]); }
    else if (m = /^A(\d{4})$/.exec(w)) r.alt = m[1] / 100; else if (m = /^Q(\d{4})$/.exec(w)) r.alt = m[1] / 33.8639;
    else if (WEATHER.test(w) && w.length > 1) r.wx.push(w);
  }
  if (m = said(/\sT([01])(\d{3})(?:([01])(\d{3}))?(?=\s|$)/)) { const c = (s, v) => v === undefined ? null : (s === '1' ? -v : +v) / 10 || 0, a = c(m[1], m[2]), b = c(m[3], m[4]); if (r.t === null || Math.abs(a - r.t) <= 1.1) r.t = a; if (b !== null && (r.td === null || Math.abs(b - r.td) <= 1.1)) r.td = b; }      // to a tenth
  if (m = said(/\sSLP(\d{3})(?=\s|$)/)) { const v = m[1] / 10, a = r.alt && r.alt * 33.8639, p = (a ? Math.abs(900 + v - a) < Math.abs(1000 + v - a) : v >= 50) ? 900 + v : 1000 + v; if (!a || Math.abs(p - a) < 30) r.slp = p; }      // only the last digits are sent
  if (m = said(/\sP(\d{4})(?=\s|$)/)) r.rain = m[1] / 100;
  if (m = said(/\sPK WND (\d{3})(\d{2,3})\/(\d{2})?(\d{2})(?=\s|$)/)) r.peak = { dir: +m[1] % 360, kt: +m[2], h: m[3] ? +m[3] : null, min: +m[4] };
  if (m = said(/\sWSHFT (\d{2})?(\d{2})( FROPA)?(?=\s|$)/)) r.shift = { h: m[1] ? +m[1] : null, min: +m[2], front: !!m[3] };
  if (m = said(/\sPRES(RR|FR)(?=\s|$)/)) r.press = m[1] === 'RR' ? 1 : -1;
  if (m = said(/\s(TORNADO|FUNNEL CLOUD|WATERSPOUT)(?=\s|$)/)) r.funnel = m[1].toLowerCase();
  if (m = said(/\sGR (?:(\d) )?(?:(\d)\/(\d)|(\d))(?=\s|$)/)) r.hail = m[4] ? +m[4] : +(m[1] || 0) + m[2] / m[3];
  if (m = said(LIGHTNING)) r.ltg = { often: m[1] || '', where: m[2].trim() }; if (m = said(MOVES)) r.moves = m[1];
  return r;
}

export const fahrenheit = c => c === null ? null : c * 1.8 + 32;
const vapor = c => 6.112 * Math.exp(17.67 * c / (c + 243.5));
export const humidity = r => r.t === null || r.td === null ? null : Math.min(100, 100 * vapor(r.td) / vapor(r.t));
// What it feels like, °F: the Weather Service's wind chill and heat index. null while neither applies.
export function feels(r) {
  const f = fahrenheit(r.t), v = (r.kt || 0) * 1.15078, h = humidity(r); if (f === null) return null;
  if (f <= 50 && v > 3) return 35.74 + .6215 * f + (.4275 * f - 35.75) * v ** .16;
  if (f < 80 || h === null) return null; let x = -42.379 + 2.04901523 * f + 10.14333127 * h - .22475541 * f * h - 6.83783e-3 * f * f - 5.481717e-2 * h * h + 1.22874e-3 * f * f * h + 8.5282e-4 * f * h * h - 1.99e-6 * f * f * h * h;
  if (h < 13 && f <= 112) x -= (13 - h) / 4 * Math.sqrt((17 - Math.abs(f - 95)) / 17); else if (h > 85 && f <= 87) x += (h - 85) / 10 * (87 - f) / 5; const easy = .5 * (f + 61 + (f - 68) * 1.2 + h * .094); return (easy + f) / 2 < 80 ? (easy + f) / 2 : x;
}
// The same, or the temperature itself while neither applies. null when it cannot be told: in the cold without the wind, in the heat without the humidity.
export const felt = r => { const f = fahrenheit(r.t); return f === null || f <= 50 && r.kt === null || f >= 80 && r.td === null ? null : feels(r) ?? f; };

// The height of the lowest cloud layer that covers more than half the sky, in feet. Infinity: there is none. null: not reported.
export const ceiling = r => { const L = r.sky.filter(s => /BKN|OVC|VV/.test(s.c)); return L.length ? L.reduce((a, s) => s.ft === null ? a : Math.min(a ?? Infinity, s.ft), null) : r.sky.length ? Infinity : null; };
// The flight category pilots go by, from ceiling and visibility. One low value is enough for a poor one, but a good one takes both.
export function category(r) {
  const c = ceiling(r), v = r.vis; if (c === null && v === null) return null; const C = c ?? Infinity, V = v ?? 99;
  return C < 500 || V < 1 || V === 1 && r.visIs === '<' ? 'LIFR' : C < 1000 || V < 3 ? 'IFR' : C <= 3000 || V <= 5 ? 'MVFR' : c === null || v === null ? null : 'VFR';
}

// "+TSRA" is a thunderstorm with heavy rain.
export function weather(code) {
  if (code === '+FC') return 'Tornado'; const m = WEATHER.exec(code); if (!m) return code; const [, sign, how, rest] = m, K = (rest.match(/../g) || []).map(k => KINDS[k]), near = sign === 'VC' ? ' nearby' : '';
  const what = K.length > 2 ? K.slice(0, -1).join(', ') + ' and ' + K[K.length - 1] : K.join(' and '), force = !FALLS.test(rest) && !/SS|DS/.test(rest) ? '' : sign === '-' ? 'light ' : sign === '+' ? 'heavy ' : '';
  if (how === 'TS') return 'Thunderstorm' + near + (what ? ` with ${force}${what}` : ''); if (how === 'SH') return cap(force + (what ? what + ' showers' : 'showers') + near);
  return cap(force + (HOW[how] ? HOW[how] + ' ' : '') + what + near);
}
const feet = ft => ft === null ? '' : ' at ' + (ft || 100).toLocaleString('en-US') + ' ft', COVER = { FEW: 'A few clouds', SCT: 'Scattered clouds', BKN: 'Broken clouds', OVC: 'Overcast' };
export function sky(r) {
  if (!r.sky.length) return '';
  return r.sky.map((s, i) => { const t = s.c === 'VV' ? s.ft === null ? 'Sky hidden' : `Sky hidden, view up ${(s.ft || 100).toLocaleString('en-US')} ft` : COVER[s.c] ? COVER[s.c] + feet(s.ft) + (s.kind === 'CB' ? ', thunderclouds' : s.kind === 'TCU' ? ', towering' : '') : s.c === 'CLR' && r.auto ? 'Clear below 12,000 ft' : 'Clear'; return i ? t[0].toLowerCase() + t.slice(1) : t; }).join('; ');
}
const FRACTION = { '.0625': '1/16', '.125': '⅛', '.1875': '3/16', '.25': '¼', '.3125': '5/16', '.375': '⅜', '.5': '½', '.625': '⅝', '.75': '¾', '.875': '⅞' };
export function miles(v) { if (v === null) return ''; const n = Math.floor(v), f = FRACTION[String(+(v - n).toFixed(4)).slice(1)]; return f ? (n || '') + f : v < 3 && v !== n ? v.toFixed(1) : String(Math.round(v)); }

// The remarks a storm watcher wants to know, in words. clock(h, min) turns their UTC time into one to read; h is null when only the minutes are given.
export function remarks(r, clock, wind) {
  const L = [], w = r.ltg && r.ltg.where, near = w && [/OHD/.test(w) && 'overhead', /VC/.test(w) && 'nearby', /DSNT/.test(w) && 'in the distance'].filter(Boolean).join(' and '), dirs = w && w.replace(/OHD|VC|DSNT|ALQDS|ALQS/g, '').replace(/THRU/g, 'through').replace(/AND/g, 'and').replace(/-+/g, ' to ').replace(/\s+/g, ' ').replace(/^( ?(to|and|through) )+|( (to|and|through) ?)+$/g, '').trim();
  if (r.funnel && !r.wx.some(x => /FC/.test(x))) L.push(cap(r.funnel) + ' in the remarks'); if (r.hail) L.push(`Hail, ${miles(r.hail)} in`);
  if (r.ltg) L.push(cap(`${{ OCNL: 'occasional ', FRQ: 'frequent ', CONS: 'constant ' }[r.ltg.often] || ''}lightning${near ? ' ' + near : ''}${/ALQ/.test(w) ? ', in all directions' : dirs ? ', ' + dirs : ''}`)); if (r.moves) L.push(`Thunderstorm moving ${r.moves}`);
  if (r.peak) L.push(`Peak wind ${wind(r.peak.kt)} from ${r.peak.dir || 360}° at ${clock(r.peak.h, r.peak.min)}`); if (r.shift) L.push(`Wind shift at ${clock(r.shift.h, r.shift.min)}${r.shift.front ? ', a front passed' : ''}`);
  if (r.press) L.push(`Pressure ${r.press > 0 ? 'rising' : 'falling'} rapidly`); if (r.rain !== undefined) L.push(`${r.rain ? r.rain.toFixed(2) + ' in of ' + (r.t !== null && r.t <= 0 ? 'melted snow or ice' : 'rain') : 'A trace of precipitation'} ${r.min === null || r.min > 49 || r.min < 2 ? 'in the last hour' : 'since the last hourly report'}`);
  return L;
}

// How much of the sky is covered, in eighths. -1: it cannot be seen. null: not reported.
export const cover = r => r.sky.reduce((a, s) => s.c === 'VV' ? -1 : a === -1 ? a : Math.max(a ?? 0, { FEW: 2, SCT: 4, BKN: 6, OVC: 8 }[s.c] || 0), null);
