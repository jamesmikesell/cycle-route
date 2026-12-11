import L from 'leaflet';
import { formatRate } from './traffic-scale.js';
import { sources, trafficLayerOrder } from './data.js';

export function roadInspection(map) {
  const container = map.getContainer();
  const tooltip = L.tooltip({ className: 'road-tooltip', direction: 'top', offset: [0, -8] });
  const cellSize = 32;
  const cells = new Map();
  const inspectionOrder = [...trafficLayerOrder].reverse();
  let touch;
  let suppressUntil = 0;

  function cellKey(x, y) {
    return `${x},${y}`;
  }

  function rebuild(data, gaps) {
    cells.clear();
    tooltip.remove();
    const origin = map.getPixelOrigin();
    for (const id of inspectionOrder) {
      const roads = id === 'unknown' ? gaps : data[id] ?? [];
      for (const road of roads) {
        if (id !== 'unknown' && road.rate === null) continue;
        const { type, coordinates } = road.geometry;
        const lines = type === 'Point' ? [[coordinates, coordinates]]
          : type === 'MultiLineString' ? coordinates : [coordinates];
        for (const line of lines) {
          const points = line.map(([lng, lat]) => map.project([lat, lng]).subtract(origin));
          for (let i = 1; i < points.length; i++) {
            const a = points[i - 1];
            const b = points[i];
            const length = a.distanceTo(b);
            if (!length && type !== 'Point') continue;
            const segment = { a, b, length, road, id };
            const steps = Math.max(1, Math.ceil(length / cellSize));
            const visited = new Set();
            for (let j = 0; j <= steps; j++) {
              const x = Math.floor((a.x + (b.x - a.x) * j / steps) / cellSize);
              const y = Math.floor((a.y + (b.y - a.y) * j / steps) / cellSize);
              const key = cellKey(x, y);
              if (visited.has(key)) continue;
              visited.add(key);
              if (!cells.has(key)) cells.set(key, []);
              cells.get(key).push(segment);
            }
          }
        }
      }
    }
  }

  function nearbySegments(point, radius) {
    const segments = new Set();
    // A segment that clips a cell corner can be indexed in the next cell over.
    radius += cellSize;
    for (let x = Math.floor((point.x - radius) / cellSize); x <= Math.floor((point.x + radius) / cellSize); x++) {
      for (let y = Math.floor((point.y - radius) / cellSize); y <= Math.floor((point.y + radius) / cellSize); y++) {
        for (const segment of cells.get(cellKey(x, y)) ?? []) segments.add(segment);
      }
    }
    return segments;
  }

  function aligned(anchor, segment) {
    const dot = (anchor.b.x - anchor.a.x) * (segment.b.x - segment.a.x)
      + (anchor.b.y - anchor.a.y) * (segment.b.y - segment.a.y);
    return Math.abs(dot) >= 0.85 * anchor.length * segment.length;
  }

  function inspect(event, radius) {
    const point = map.mouseEventToLayerPoint(event);
    const location = map.layerPointToLatLng(point);
    const metersPerPixel = map.distance(location, map.layerPointToLatLng(point.add([1, 0])));
    const roadTolerance = 17 / metersPerPixel;
    const siteTolerance = 5 / metersPerPixel;
    const hovered = [...nearbySegments(point, radius)]
      .map(segment => ({ segment, distance: L.LineUtil.pointToSegmentDistance(point, segment.a, segment.b) }))
      .filter(match => match.distance < radius)
      .sort((a, b) => a.distance - b.distance);
    if (!hovered.length) {
      tooltip.remove();
      return;
    }

    const nearest = hovered[0].segment;
    const anchor = nearest.length ? nearest : hovered.find(({ segment, distance }) =>
      segment.length && distance <= hovered[0].distance + siteTolerance)?.segment;
    const position = anchor ? L.LineUtil.closestPointOnSegment(point, anchor.a, anchor.b) : nearest.a;
    const matches = new Map();
    for (const segment of nearbySegments(position, Math.max(roadTolerance, siteTolerance))) {
      if (segment.road.rate === null) continue;
      const distance = L.LineUtil.pointToSegmentDistance(position, segment.a, segment.b);
      if (segment.length) {
        if (!anchor || !aligned(anchor, segment) || distance > roadTolerance) continue;
      } else if (segment !== nearest && (distance > siteTolerance || segment.a.distanceTo(point) >= radius)) continue;

      const direction = segment.road.properties[sources[segment.id].directionField];
      const key = JSON.stringify([segment.id, direction]);
      if (!matches.has(key) || distance < matches.get(key).distance) {
        matches.set(key, { segment, distance });
      }
    }

    const readings = [...matches.values()].sort((a, b) =>
      inspectionOrder.indexOf(a.segment.id) - inspectionOrder.indexOf(b.segment.id) || a.distance - b.distance);
    const label = document.createElement('div');
    const name = readings.map(({ segment }) => segment.road.properties[sources[segment.id].nameField]).find(Boolean);
    if (name) {
      const heading = document.createElement('strong');
      heading.textContent = name;
      label.append(heading);
    }
    for (const { segment: { road, id } } of readings) {
      const source = sources[id];
      const row = document.createElement('div');
      row.textContent = [
        source.name, `${formatRate(road.rate)} veh/min`,
        road.properties[source.directionField], road.properties[source.yearField],
      ].filter(Boolean).join(' · ');
      label.append(row);
    }
    if (!readings.length) label.textContent = 'No matching traffic count';
    tooltip.setLatLng(location).setContent(label).addTo(map);
  }

  function clearTouch() {
    if (touch) clearTimeout(touch.timer);
    if (touch?.held) suppressUntil = performance.now() + 750;
    touch = undefined;
  }

  const isMapSurface = target => !target.closest('.leaflet-marker-icon, .leaflet-popup, .leaflet-control');

  container.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse') return;
    clearTouch();
    tooltip.remove();
    if (!event.isPrimary || !isMapSurface(event.target)) return;
    suppressUntil = 0;
    touch = { event, held: false, timer: setTimeout(() => {
      touch.held = true;
      inspect(event, 16);
    }, 500) };
  });
  container.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') {
      if (!event.buttons && isMapSurface(event.target)) inspect(event, 9);
      else tooltip.remove();
    } else if (touch && event.pointerId === touch.event.pointerId &&
      Math.hypot(event.clientX - touch.event.clientX, event.clientY - touch.event.clientY) > 8) {
      clearTouch();
      tooltip.remove();
    }
  });
  document.addEventListener('pointerup', clearTouch);
  document.addEventListener('pointercancel', clearTouch);
  container.addEventListener('pointerleave', event => {
    if (event.pointerType === 'mouse') tooltip.remove();
  });
  container.addEventListener('contextmenu', event => {
    if (touch || performance.now() < suppressUntil) event.preventDefault();
  });
  map.on('movestart', () => {
    clearTouch();
    tooltip.remove();
  });

  return {
    rebuild,
    wasLongPress: () => touch?.held || performance.now() < suppressUntil,
    clear: () => tooltip.remove(),
  };
}
