// The base map: offline tiles first, street detail from OpenFreeMap when zoomed in and online.
const C = {
  sea: '#0b1214', land: '#152022', urban: '#1e2c2e', lake: '#0b1214', river: '#16282c',
  county: '#ffffff', state: '#dfe8e6', road1: '#d9b978', road2: '#a99a78', road3: '#7f8a86',
  town: '#f1f4f2', halo: '#0a1011', muted: '#a8b6b4',
};
export const FONT = ['Barlow Condensed Medium'], BOLD = ['Barlow Condensed SemiBold'];
const L = (id, type, layer, paint, o = {}) => ({ id, type, source: o.source || 'base', 'source-layer': layer, paint, ...(o.min !== undefined ? { minzoom: o.min } : {}), ...(o.max !== undefined ? { maxzoom: o.max } : {}), ...(o.filter ? { filter: o.filter } : {}), ...(o.layout ? { layout: o.layout } : {}) });
const Z = (...a) => ['interpolate', ['linear'], ['zoom'], ...a];

export function style() {
  return {
    version: 8,
    sources: { base: { type: 'vector', tiles: ['base://{z}/{x}/{y}'], minzoom: 0, maxzoom: 8 }, world: { type: 'vector', tiles: ['world://{z}/{x}/{y}'], minzoom: 0, maxzoom: 5 } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': C.sea } },
      L('land-w', 'fill', 'land', { 'fill-color': C.land, 'fill-antialias': false }, { source: 'world' }),
      L('land', 'fill', 'land', { 'fill-color': C.land, 'fill-antialias': false }),
      L('urban', 'fill', 'urban', { 'fill-color': C.urban, 'fill-opacity': Z(5.5, 0, 7, 1) }, { min: 5.5 }),
      L('lake', 'fill', 'lake', { 'fill-color': C.lake }, { filter: ['<=', ['get', 'k'], ['+', ['zoom'], 2]] }),
      L('river', 'line', 'river', { 'line-color': C.river, 'line-width': Z(5, .6, 9, 2) }, { min: 5, filter: ['<=', ['get', 'k'], ['+', ['zoom'], 2]] }),
      { id: 'under-colors', type: 'background', layout: { visibility: 'none' }, paint: {} },      // the lakes and rivers of the street map come before this one, the colors of the weather between the two
      { id: 'under-radar', type: 'background', layout: { visibility: 'none' }, paint: {} },
      { id: 'over-radar', type: 'background', layout: { visibility: 'none' }, paint: {} },
      L('county', 'line', 'county', { 'line-color': C.county, 'line-opacity': Z(5, .05, 7, .2, 10, .28), 'line-width': Z(5, .5, 9, 1) }, { min: 5 }),
      L('road3', 'line', 'road', { 'line-color': C.road3, 'line-opacity': Z(8, 0, 8.6, .5), 'line-width': Z(8, .6, 11, 1.3) }, { min: 8, filter: ['>=', ['get', 'r'], 3], layout: { 'line-join': 'round' } }),
      L('road2', 'line', 'road', { 'line-color': C.road2, 'line-opacity': Z(6, 0, 7, .55), 'line-width': Z(6, .6, 11, 1.8) }, { min: 6, filter: ['==', ['get', 'r'], 2], layout: { 'line-join': 'round' } }),
      L('road1x', 'line', 'road', { 'line-color': C.halo, 'line-opacity': .55, 'line-width': Z(4.5, 1.4, 11, 5) }, { min: 4.6, filter: ['==', ['get', 'r'], 1], layout: { 'line-join': 'round' } }),
      L('road1', 'line', 'road', { 'line-color': C.road1, 'line-opacity': Z(4.5, .35, 6.5, .85), 'line-width': Z(4.5, .7, 11, 2.6) }, { min: 4.6, filter: ['==', ['get', 'r'], 1], layout: { 'line-join': 'round' } }),
      L('statex', 'line', 'state', { 'line-color': C.halo, 'line-opacity': .5, 'line-width': Z(3, 1.6, 9, 4) }),
      L('state', 'line', 'state', { 'line-color': C.state, 'line-opacity': Z(3, .45, 6, .72), 'line-width': Z(3, .6, 9, 1.7) }),
      L('natl', 'line', 'natl', { 'line-color': C.state, 'line-opacity': .8, 'line-width': Z(3, 1, 9, 2.4) }),
      { id: 'under-labels', type: 'background', layout: { visibility: 'none' }, paint: {} },
      L('shield', 'symbol', 'road', { 'text-color': '#1c160a' }, { min: 6.2, filter: ['all', ['<=', ['get', 'r'], 2], ['!=', ['get', 'q'], ''], ['any', ['==', ['get', 'r'], 1], ['>=', ['zoom'], 7.6]]],
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 340, 'text-field': ['get', 'q'], 'text-font': BOLD, 'text-size': 11, 'text-rotation-alignment': 'viewport', 'icon-rotation-alignment': 'viewport', 'icon-image': ['match', ['get', 'r'], 1, 'shield1', 'shield2'], 'icon-text-fit': 'both', 'icon-text-fit-padding': [1, 4, 1, 4], 'text-padding': 12 } }),
      L('cname', 'symbol', 'cname', { 'text-color': C.muted, 'text-opacity': .75, 'text-halo-color': C.halo, 'text-halo-width': 1 }, { min: 8.2, max: 11, layout: { 'text-field': ['upcase', ['get', 'n']], 'text-font': FONT, 'text-size': 11, 'text-letter-spacing': .14, 'text-padding': 8 } }),
      L('town', 'symbol', 'town', { 'text-color': C.town, 'text-halo-color': C.halo, 'text-halo-width': 1.5, 'text-halo-blur': .4 }, {
        filter: ['<=', ['get', 'z'], ['+', ['zoom'], 0.35]],
        layout: { 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 3, ['interpolate', ['linear'], ['get', 'p'], 150, 11, 220, 14], 9, ['interpolate', ['linear'], ['get', 'p'], 100, 12.5, 200, 19]], 'symbol-sort-key': ['-', 0, ['get', 'p']], 'text-padding': 6, 'text-max-width': 7 },
      }),
      { id: 'top', type: 'background', layout: { visibility: 'none' }, paint: {} },
    ],
  };
}

const STREETS = 'https://tiles.openfreemap.org/planet'; let tried = 0;
// Streets and small places, added the first time someone zooms in close.
export function addStreets(map) {
  const s = map.getSource('ofm'), t = Date.now(); if (s) { if (!s.tiles && t - tried > 2e4) { tried = t; s.setUrl(STREETS); } return; }      // the first time without a signal: once more
  tried = t; map.addSource('ofm', { type: 'vector', url: STREETS, attribution: 'OpenFreeMap, OpenMapTiles, OpenStreetMap' });
  const o = { source: 'ofm' }, cls = (...c) => ['match', ['get', 'class'], c, true, false], add = (l, b) => map.addLayer(l, b);
  add(L('s-water', 'fill', 'water', { 'fill-color': C.lake }, { ...o, min: 9.5 }), 'under-colors');
  add(L('s-stream', 'line', 'waterway', { 'line-color': C.river, 'line-width': Z(10, .6, 14, 2.4) }, { ...o, min: 10 }), 'under-colors');
  add(L('s-minor', 'line', 'transportation', { 'line-color': C.road3, 'line-opacity': Z(11.5, 0, 12.5, .5), 'line-width': Z(12, .7, 16, 5) }, { ...o, min: 11.5, filter: cls('minor', 'service') }), 'statex');
  add(L('s-mid', 'line', 'transportation', { 'line-color': C.road3, 'line-opacity': Z(9.8, 0, 10.6, .7), 'line-width': Z(10, .8, 16, 7) }, { ...o, min: 9.8, filter: cls('secondary', 'tertiary') }), 'statex');
  add(L('s-main', 'line', 'transportation', { 'line-color': C.road2, 'line-opacity': .8, 'line-width': Z(9.5, 1.2, 16, 9) }, { ...o, min: 9.5, filter: cls('trunk', 'primary') }), 'statex');
  add(L('s-way', 'line', 'transportation', { 'line-color': C.road1, 'line-opacity': .9, 'line-width': Z(9.5, 1.6, 16, 11) }, { ...o, min: 9.5, filter: cls('motorway') }), 'statex');
  add(L('s-name', 'symbol', 'transportation_name', { 'text-color': C.muted, 'text-halo-color': C.halo, 'text-halo-width': 1.4 }, { ...o, min: 12.5, layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-font': FONT, 'text-size': 12 } }), 'cname');
  add(L('s-place', 'symbol', 'place', { 'text-color': C.town, 'text-halo-color': C.halo, 'text-halo-width': 1.5 }, { ...o, min: 9.6, filter: cls('village', 'hamlet', 'suburb', 'neighbourhood'), layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-font': FONT, 'text-size': 12.5, 'text-padding': 10 } }), 'town');
  // The offline roads are drawn from a coarser survey, so they step aside once real streets are in.
  let real = false; const use = on => { if (on === real) return; real = on; for (const id of ['road1', 'road1x', 'road2', 'road3']) map.setLayerZoomRange(id, map.getLayer(id).minzoom, on ? 9.5 : 24); };
  map.on('sourcedata', e => { if (e.sourceId === 'ofm' && e.isSourceLoaded && e.tile) use(true); });
  map.on('error', e => { if (e.sourceId === 'ofm') use(false); });                     // no signal: bring them back
}

export function shields(map) {                                    // small road-number plates
  const mk = (fill, line) => {
    const r = 2, w = 28, h = 20, c = Object.assign(document.createElement('canvas'), { width: w * r, height: h * r }), g = c.getContext('2d');
    g.scale(r, r); g.beginPath(); g.roundRect(1, 1, w - 2, h - 2, 5); g.fillStyle = fill; g.fill(); g.lineWidth = 1.4; g.strokeStyle = line; g.stroke();
    return [g.getImageData(0, 0, w * r, h * r), { pixelRatio: r, stretchX: [[14, 42]], stretchY: [[14, 26]], content: [8, 4, 48, 36] }];
  };
  map.addImage('shield1', ...mk('#e6c683', '#3a2e14')); map.addImage('shield2', ...mk('#c9c6b8', '#33322b'));
}
