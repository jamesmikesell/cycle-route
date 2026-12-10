// Compare short stretches of road in local meters. Requiring compatible
// bearings prevents a counted road from hiding an uncounted cross street.
export function missingCoverage(roads, countedRoads, latitude) {
  const longitudeScale = 111320 * Math.cos(latitude * Math.PI / 180);
  const project = ([lon, lat]) => [lon * longitudeScale, lat * 111320];
  const cellSize = 50;
  const tolerance = 17;
  const index = new Map();
  const lines = road => road.geometry.type === 'MultiLineString' ? road.geometry.coordinates : [road.geometry.coordinates];
  const cell = coordinate => Math.floor(coordinate / cellSize);

  for (const road of countedRoads) {
    for (const line of lines(road)) {
      const points = line.map(project);
      for (let i = 1; i < points.length; i++) {
        const [x, y] = points[i - 1];
        const [endX, endY] = points[i];
        const dx = endX - x;
        const dy = endY - y;
        const length = Math.hypot(dx, dy);
        if (!length) continue;
        const segment = { x, y, dx, dy, length };
        // Sample the segment along its length to index long diagonals cheaply.
        const steps = Math.ceil(length / cellSize);
        const cells = new Set();
        for (let step = 0; step <= steps; step++) {
          const cx = cell(x + dx * step / steps);
          const cy = cell(y + dy * step / steps);
          for (let a = cx - 1; a <= cx + 1; a++) {
            for (let b = cy - 1; b <= cy + 1; b++) cells.add(`${a},${b}`);
          }
        }
        for (const key of cells) {
          if (!index.has(key)) index.set(key, []);
          index.get(key).push(segment);
        }
      }
    }
  }

  const gaps = [];
  for (const road of roads) {
    for (const line of lines(road)) {
      let gap = [];
      function finishGap() {
        if (gap.length > 1) {
          gaps.push({
            type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: gap }, rate: null,
          });
        }
        gap = [];
      }

      for (let i = 1; i < line.length; i++) {
        const [lon, lat] = line[i - 1];
        const [x, y] = project(line[i - 1]);
        const [endX, endY] = project(line[i]);
        const dx = endX - x;
        const dy = endY - y;
        const length = Math.hypot(dx, dy);
        if (!length) continue;
        const steps = Math.ceil(length / 20);
        const interpolate = fraction => [lon + dx * fraction / longitudeScale, lat + dy * fraction / 111320];
        for (let step = 0; step < steps; step++) {
          const mx = x + dx * (step + 0.5) / steps;
          const my = y + dy * (step + 0.5) / steps;
          const nearby = index.get(`${cell(mx)},${cell(my)}`) ?? [];
          const hasCount = nearby.some(segment => {
            const dot = dx * segment.dx + dy * segment.dy;
            if (Math.abs(dot) < 0.85 * length * segment.length) return false;
            const along = ((mx - segment.x) * segment.dx + (my - segment.y) * segment.dy) / segment.length ** 2;
            const at = Math.max(0, Math.min(1, along));
            return Math.hypot(mx - segment.x - at * segment.dx, my - segment.y - at * segment.dy) <= tolerance;
          });
          if (hasCount) finishGap();
          else {
            if (!gap.length) gap.push(interpolate(step / steps));
            gap.push(interpolate((step + 1) / steps));
          }
        }
      }
      finishGap();
    }
  }
  return gaps;
}
