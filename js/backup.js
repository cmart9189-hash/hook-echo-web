// A second way to the warnings. Now and then the Weather Service's own server is down, sometimes for an hour. Its warnings also go out over a line of their own, and Iowa State University has them seconds later: all that have an outline, so no watches, nothing about winter weather and no advisories.
// They are put into the form in which the Weather Service's server sends them. So everything that reads those can read these too.
import { net, safe } from './util.js';
import { outline } from './geo.js';

const IEM = 'https://mesonet.agron.iastate.edu/', WHAT = { TO: 'Tornado Warning', EW: 'Extreme Wind Warning', SV: 'Severe Thunderstorm Warning', FF: 'Flash Flood Warning', DS: 'Dust Storm Warning', SQ: 'Snow Squall Warning', MA: 'Special Marine Warning' };
export const HAS = new Set(Object.values(WHAT)), texts = new Map();      // texts: those that have been fetched, by the name of their bulletin
export const YOUNG = 3e5;      // so long, in ms, a new warning may be on the list of one of the two sources only
export const has = key => { const m = /^[A-Z]{4}\.([A-Z]{2})\.W\./.exec(key); return !!m && m[1] in WHAT; };      // whether it has warnings of this kind, by the key of one: KOUN.TO.W.0036
// f: a warning as Iowa State has it, text: its bulletin. null: not one of these kinds
export function like(f, text = '') {
  const p = f.properties, event = WHAT[p.phenomena]; if (!event || p.significance !== 'W' || !outline(f.geometry)) return null;
  const office = (/^\d+-([A-Z]{4})-/.exec(p.product_id) || [0, 'K' + p.wfo])[1], code = `${office}.${p.phenomena}.W.${String(p.eventid).padStart(4, '0')}`, part = text.replace(/\r/g, '').split(/\n\$\$/).find(s => s.includes(`.${p.status}.${code}.`)) || '';      // one bulletin can be about several warnings, or call one off for one county and go on with it for the next
  const [, body = ''] = /\n\/[A-Z]\.[^\n]*\/\n(?:\/[^\n]*\/\n)*([\s\S]*)/.exec(part) || [], [says, acts = ''] = body.split(/\nPRECAUTIONARY\/PREPAREDNESS ACTIONS\.\.\.\s*/), clip = s => s.split(/\n&&|\nLAT\.\.\.LON/)[0].replace(/^(?:[^\n]*-\n)*\d+ [AP]M [^\n]*\n/, '').trim(), begin = Date.parse(p.polygon_begin), M = {}, put = (k, v) => { if (v) M[k] = [String(v)]; };
  const m = /TIME\.\.\.MOT\.\.\.LOC\s+(\d\d)(\d\d)Z\s+(\d+)DEG\s+(\d+)KT((?:\s+\d{4,5})+)/.exec(part); if (m) { const d = new Date(begin), P = m[5].trim().split(/\s+/); let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), +m[1], +m[2]); if (t - begin > 432e5) t -= 864e5; if (begin - t > 432e5) t += 864e5; put('eventMotionDescription', `${new Date(t).toISOString().slice(0, 19)}-00:00...storm...${m[3]}DEG...${m[4]}KT...${P.flatMap((v, i) => i % 2 ? [] : [`${v / 100},${-P[i + 1] / 100}`]).join(' ')}`); }
  put('VTEC', `/O.${p.status}.${code}.000000T0000Z-000000T0000Z/`); put('tornadoDetection', p.tornadotag); put('maxHailSize', !/HAIL[^\n]*\.\.\.\s*</.test(part) && p.hailtag); if (p.phenomena !== 'MA') put('maxWindGust', p.windtag && p.windtag + ' MPH');      // less than an inch of hail, "<1.00 IN", is one inch in the list. Only the text can tell
  put({ TO: 'tornadoDamageThreat', SV: 'thunderstormDamageThreat', FF: 'flashFloodDamageThreat' }[p.phenomena] || 'threat', p.is_emergency ? 'CATASTROPHIC' : p.phenomena === 'FF' ? p.floodtag_damage : p.damagetag || p.is_pds && 'CONSIDERABLE');
  return { type: 'Feature', geometry: f.geometry, properties: { id: `${code}.${p.polygon_begin}`, event, status: 'Actual', messageType: p.status === 'NEW' ? 'Alert' : 'Update', areaDesc: '', sent: p.polygon_begin, onset: p.issue, ends: p.expire_utc, expires: p.expire_utc, description: clip(says), instruction: clip(acts), senderName: 'National Weather Service, ' + office, parameters: M, raw: f } };
}

let raw = null, at = 0, way = null; export const since = () => at; const all = () => raw.flatMap(f => safe(() => like(f, texts.get(f.properties.product_id))) || []);
// All that are in effect now, or null without an answer. Who asks within half a minute gets the same ones. An empty list is no answer either: some river is nearly always over its banks, and nothing would be worse here than to take a fault for the end of every warning. Backup.java does the same.
export function backup() {
  if (raw && Math.abs(Date.now() - at) < 3e4) return Promise.resolve(all()); return way = way || net(IEM + 'geojson/sbw.geojson', { timeout: 12000 }).then(j => { if (!Array.isArray(j.features) || !j.features.length) throw new Error('no list'); raw = j.features; at = Date.now(); return all(); }).catch(() => null).finally(() => { way = null; });
}
// One of them again, with its text. null: that does not load
const asks = new Map();
export function full(f) {
  const id = f.properties.product_id; if (!asks.has(id)) asks.set(id, net(`${IEM}api/1/nwstext/${encodeURIComponent(id)}`, { as: 'text', timeout: 15000, cache: 86400 }).then(t => { texts.set(id, t); }).catch(() => { asks.delete(id); })); return asks.get(id).then(() => texts.has(id) ? like(f, texts.get(id)) : null);
}
