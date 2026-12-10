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
    for (const id of inspectionOrder) {
      const roads = id === 'unknown' ? gaps : data[id] ?? [];
      for (const road of roads) {
        if (id !== 'unknown' && road.rate === null) continue;
        const { type, coordinates } = road.geometry;
        const lines = type === 'Point' ? [[coordinates, coordinates]]
          : type === 'MultiLineString' ? coordinates : [coordinates];
        for (const line of lines) {
          const points = line.map(([lng, lat]) => map.latLngToLayerPoint([lat, lng]));
          for (let i = 1; i < points.length; i++) {
            const a = points[i - 1];
            const b = points[i];
            const segment = { a, b, road, id };
            const steps = Math.max(1, Math.ceil(a.distanceTo(b) / cellSize));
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

  function inspect(event, radius) {
    const point = map.mouseEventToLayerPoint(event);
    const x = Math.floor(point.x / cellSize);
    const y = Math.floor(point.y / cellSize);
    let best;
    let distance = radius;
    for (let a = x - 1; a <= x + 1; a++) {
      for (let b = y - 1; b <= y + 1; b++) {
        for (const segment of cells.get(cellKey(a, b)) ?? []) {
          const next = L.LineUtil.pointToSegmentDistance(point, segment.a, segment.b);
          if (next < distance) {
            best = segment;
            distance = next;
          }
        }
      }
    }
    if (!best) {
      tooltip.remove();
      return;
    }
    const label = document.createElement('span');
    const { road, id } = best;
    const rate = road.rate === null ? 'No matching traffic count' : `${formatRate(road.rate)} veh/min`;
    const source = sources[id];
    const { properties } = road;
    label.textContent = [
      properties[source?.nameField], rate, properties[source?.directionField],
      properties[source?.yearField], source?.name,
    ].filter(Boolean).join(' · ');
    tooltip.setLatLng(map.layerPointToLatLng(point)).setContent(label).addTo(map);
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
