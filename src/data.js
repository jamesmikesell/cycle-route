import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { cachedTraffic } from './traffic-cache.js';
import stateBounds from './state-bounds.json' with { type: 'json' };

export const sources = {
  pa: {
    name: 'PennDOT AADT',
    url: 'https://gis.penndot.pa.gov/gis/rest/services/opendata/roadwaytraffic/MapServer/0',
    field: 'CUR_AADT',
  },
  fhwa: {
    name: 'FHWA HPMS',
    url: 'https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/HPMS_National_2024_FullJoin_FHWA/FeatureServer/0',
    field: 'AADT',
    fields: ['RouteName'],
    byState: true,
  },
  bike: { name: 'MyBikeTraffic' },
};

async function request(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response;
}

async function queryAgency(source, bbox, signal, state) {
  const pageSize = state ? 2000 : 1000;
  const roads = [];
  for (let offset = 0; ; offset += pageSize) {
    const params = new URLSearchParams({
      f: state ? 'json' : 'geojson', where: state ? `STATE_ID=${state} AND AADT > 0` : 'CUR_AADT > 0',
      geometry: bbox, geometryType: 'esriGeometryEnvelope',
      inSR: '4326', outSR: '4326', spatialRel: 'esriSpatialRelIntersects',
      outFields: [source.field, ...(source.fields ?? [])].join(','),
      orderByFields: 'OBJECTID ASC', resultRecordCount: String(pageSize), resultOffset: String(offset),
      geometryPrecision: '6', maxAllowableOffset: '0.00002',
    });
    const response = await request(`${source.url}/query?${params}`, signal);
    const data = await response.json();
    if (!Array.isArray(data.features)) throw new Error(data.error?.message ?? 'Invalid road data');
    for (const feature of data.features) {
      const geometry = state
        ? { type: 'MultiLineString', coordinates: feature.geometry?.paths }
        : feature.geometry;
      if (!geometry?.coordinates?.length) continue;
      const properties = feature.attributes ?? feature.properties;
      const count = properties[source.field];
      roads.push({
        type: 'Feature', geometry, properties,
        rate: Number.isFinite(count) && count > 0 ? count / 1440 : null,
      });
    }
    if (data.features.length < pageSize && !data.exceededTransferLimit && !data.properties?.exceededTransferLimit) break;
    if (!data.features.length) break;
  }
  return roads;
}

export function agencyRoads(source, bbox, signal) {
  // Use stable bounds when the same map center is restored after a refresh.
  const bounds = bbox.split(',').map((value, index) => {
    const edge = index < 2 ? Math.floor : Math.ceil;
    return edge(Number(value) * 1e5) / 1e5;
  }).join(',');
  return cachedTraffic(['agency', source.url, bounds], signal, () => downloadAgencyRoads(source, bounds, signal));
}

async function downloadAgencyRoads(source, bbox, signal) {
  if (!source.byState) return queryAgency(source, bbox, signal);
  const [west, south, east, north] = bbox.split(',').map(Number);
  // Constrain national queries to the indexed state IDs in the viewport.
  const states = Object.entries(stateBounds)
    .filter(([, [minLon, minLat, maxLon, maxLat]]) =>
      east >= minLon && west <= maxLon && north >= minLat && south <= maxLat)
    .map(([state]) => state);
  return (await Promise.all(states.map(state => queryAgency(source, bbox, signal, state)))).flat();
}

function bikeTile(x, y, z, signal) {
  const url = `https://www.mybiketraffic.com/proxdata/allhours/${z}/${x}/${y}.pbf?v=20260720v2`;
  return cachedTraffic(['bike-tile', url], signal, async () => {
    const response = await fetch(url, { signal });
    if (response.status === 404 || response.status === 204) return [];
    if (!response.ok) throw new Error(`Tile failed (${response.status})`);
    const layer = new VectorTile(new PbfReader(await response.arrayBuffer())).layers.traffic;
    const roads = [];
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const feature = layer.feature(i).toGeoJSON(x, y, z);
      const { total_pass_count: passes, total_minutes: minutes } = feature.properties;
      if (Number.isFinite(passes) && passes >= 0 && Number.isFinite(minutes) && minutes > 0) {
        roads.push({ ...feature, rate: passes / minutes });
      }
    }
    return roads;
  });
}

function visibleTiles(map, maxZoom, load) {
  const zoom = Math.min(map.getZoom(), maxZoom);
  const bounds = map.getPixelBounds(map.getCenter(), zoom);
  const last = 2 ** zoom - 1;
  const tiles = [];
  for (let x = Math.floor(bounds.min.x / 256); x <= Math.floor(bounds.max.x / 256); x++) {
    for (let y = Math.max(0, Math.floor(bounds.min.y / 256)); y <= Math.min(last, Math.floor(bounds.max.y / 256)); y++) {
      tiles.push(load(((x % (last + 1)) + last + 1) % (last + 1), y, zoom));
    }
  }
  return Promise.all(tiles).then(results => results.flat());
}

export function bikeRoads(map, signal) {
  return visibleTiles(map, 13, (x, y, z) => bikeTile(x, y, z, signal));
}

const publicRoadClasses = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'residential', 'unclassified', 'living_street']);

export async function publicRoads(map, signal) {
  const catalog = 'https://tiles.openfreemap.org/planet';
  const roadTemplate = await cachedTraffic(['road-catalog', catalog], signal, async () => {
    const metadata = await (await request(catalog, signal)).json();
    const template = metadata.tiles?.[0];
    if (typeof template !== 'string') throw new Error('Invalid road tile catalog');
    return template;
  });

  return visibleTiles(map, 14, (x, y, z) => {
    const url = roadTemplate.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    return cachedTraffic(['road-tile', url], signal, async () => {
      const response = await request(url, signal);
      const layer = new VectorTile(new PbfReader(await response.arrayBuffer())).layers.transportation;
      const roads = [];
      for (let i = 0; i < (layer?.length ?? 0); i++) {
        const feature = layer.feature(i);
        const { class: roadClass, access, subclass } = feature.properties;
        if (publicRoadClasses.has(roadClass) && access !== 'private' && access !== 'no' && subclass !== 'service') {
          roads.push(feature.toGeoJSON(x, y, z));
        }
      }
      return roads;
    });
  });
}

function decodeShape(shape) {
  let index = 0;
  let lat = 0;
  let lon = 0;
  const coordinates = [];
  function readOffset() {
    let value = 0;
    let shift = 0;
    let next;
    do {
      if (index >= shape.length || shift > 30) throw new Error('Invalid route geometry');
      next = shape.charCodeAt(index++) - 63;
      value |= (next & 31) << shift;
      shift += 5;
    } while (next >= 32);
    return (value & 1) ? ~(value >>> 1) : value >>> 1;
  }
  while (index < shape.length) {
    lat += readOffset();
    lon += readOffset();
    coordinates.push([lat / 1e6, lon / 1e6]);
  }
  return coordinates;
}

export async function cycleRoute(points, signal) {
  const params = new URLSearchParams({ json: JSON.stringify({
    locations: points.map(({lat, lng}) => ({ lat, lon: lng })),
    costing: 'bicycle',
    costing_options: { bicycle: { bicycle_type: 'Road', use_roads: 1, use_ferry: 0, exclude_unpaved: true } },
    units: 'miles',
    directions_type: 'none',
  }) });
  const response = await request(`https://valhalla1.openstreetmap.de/route?${params}`, signal);
  const { trip } = await response.json();
  if (!trip?.legs?.length || trip.summary.has_ferry) throw new Error('No road cycling route found');
  const legs = trip.legs.map(leg => decodeShape(leg.shape));
  if (legs.some(leg => leg.length < 2)) throw new Error('Incomplete route');
  return { legs, miles: trip.summary.length, seconds: trip.summary.time };
}

export function makeGpx({ legs }) {
  const track = legs.flatMap((leg, index) => {
    if (!index) return leg;
    const [lat, lon] = legs[index - 1].at(-1);
    return leg[0][0] === lat && leg[0][1] === lon ? leg.slice(1) : leg;
  });
  const points = track.map(([lat, lon]) => `      <trkpt lat="${lat}" lon="${lon}"/>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Quiet Miles" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>Quiet Miles ride</name>
    <trkseg>
${points}
    </trkseg>
  </trk>
</gpx>
`;
}
