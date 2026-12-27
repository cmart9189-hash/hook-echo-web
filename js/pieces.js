// Which file of the browser version a tile of the base map is in. tools/web.mjs cuts tiles.bin up by this, and tiles.js finds them again.
// The far-out tiles of the United States are large and stand alone. From zoom 6 on they go with the tile of zoom 6 that they lie in. Those of the rest of the world go with that of zoom 2.
export const piece = (set, z, x, y) => set === 0 ? z < 6 ? `a${z}-${x}-${y}` : `b${x >> z - 6}-${y >> z - 6}` : z < 4 ? 'w' : `w${x >> z - 2}-${y >> z - 2}`;
