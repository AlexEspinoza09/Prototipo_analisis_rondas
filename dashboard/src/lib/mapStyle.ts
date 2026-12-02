import type { StyleSpecification } from 'maplibre-gl';

// Free OSM raster tiles, no token required.
export const OSM_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
};

// Guayaquil, framed to show the whole city until a session or the device
// location gives a closer view.
export const DEFAULT_VIEW = { longitude: -79.92, latitude: -2.16, zoom: 12 };

// Free vector tiles (no token, no limits) — needed for 3D building extrusion,
// which raster OSM tiles cannot provide. https://openfreemap.org
export const VECTOR_3D_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
