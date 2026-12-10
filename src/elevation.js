import L from 'leaflet';

const feetPerMeter = 3.28084;
const metersPerMile = 1609.344;
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

function sampleRoute(legs) {
  const track = [];
  let distance = 0;
  for (const coordinates of legs.flat()) {
    const previous = track.at(-1);
    if (previous) {
      const length = L.latLng(previous.coordinates).distanceTo(coordinates);
      if (!length) continue;
      distance += length;
    }
    track.push({ coordinates, distance });
  }
  if (track.length < 2) throw new Error('Route has no measurable length');

  const intervals = Math.min(399, Math.max(2, Math.ceil(distance / 90)));
  let segment = 1;
  return Array.from({ length: intervals + 1 }, (_, index) => {
    const at = distance * index / intervals;
    while (segment < track.length - 1 && track[segment].distance < at) segment++;
    const start = track[segment - 1];
    const end = track[segment];
    const fraction = (at - start.distance) / (end.distance - start.distance);
    const [lat, lon] = start.coordinates;
    const deltaLon = ((end.coordinates[1] - lon + 540) % 360) - 180;
    const point = L.latLng(lat + (end.coordinates[0] - lat) * fraction, lon + deltaLon * fraction).wrap();
    return { distance: at, lat: point.lat, lon: point.lng };
  });
}

export async function routeElevation(legs, signal) {
  const samples = sampleRoute(legs);
  const heights = [];
  for (let offset = 0; offset < samples.length; offset += 100) {
    const batch = samples.slice(offset, offset + 100);
    const query = new URLSearchParams({
      latitude: batch.map(({ lat }) => lat.toFixed(6)).join(','),
      longitude: batch.map(({ lon }) => lon.toFixed(6)).join(','),
    });
    const response = await fetch(`https://api.open-meteo.com/v1/elevation?${query}`, { signal });
    if (!response.ok) throw new Error('Elevation lookup failed');
    const { elevation } = await response.json();
    if (!Array.isArray(elevation) || elevation.length !== batch.length || elevation.some(value => !Number.isFinite(value))) {
      throw new Error('Incomplete elevation data');
    }
    heights.push(...elevation);
  }
  const profile = samples.map(({ distance }, i) => ({
    distance,
    // Suppress isolated DEM spikes without changing the route's endpoint elevations.
    height: i === 0 || i === heights.length - 1 ? heights[i]
      : heights.slice(i - 1, i + 2).sort((a, b) => a - b)[1],
  }));
  const ascent = profile.reduce((total, point, i) =>
    i ? total + Math.max(0, point.height - profile[i - 1].height) : total, 0);
  return { profile, ascent };
}

export function showElevation(chart, ascentLabel, { profile, ascent }) {
  const heights = profile.map(point => point.height * feetPerMeter);
  const minimum = Math.min(...heights);
  const maximum = Math.max(...heights);
  const tick = Math.max(10, 10 ** Math.floor(Math.log10(Math.max(1, maximum - minimum)) - 0.2));
  const low = Math.floor(minimum / tick) * tick;
  const high = Math.max(low + tick, Math.ceil(maximum / tick) * tick);
  const total = profile.at(-1).distance;
  const left = 60, right = 308, top = 15, bottom = 93;
  const trace = profile.map(({ distance }, index) => {
    const x = left + (right - left) * distance / total;
    const y = bottom - (bottom - top) * (heights[index] - low) / (high - low);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  const distanceLabel = `${number.format(total / metersPerMile)} mi`;
  const minLabel = `${number.format(low)} ft`;
  const maxLabel = `${number.format(high)} ft`;
  chart.setAttribute('aria-label', `Elevation profile over ${distanceLabel}, from ${number.format(minimum)} to ${number.format(maximum)} feet`);
  chart.innerHTML = `
    <path class="elevation-grid" d="M${left} ${top}H${right} M${left} ${bottom}H${right}"/>
    <polygon class="elevation-area" points="${left},${bottom} ${trace} ${right},${bottom}"/>
    <polyline class="elevation-trace" points="${trace}"/>
    <text x="${left - 7}" y="${top + 4}" text-anchor="end">${maxLabel}</text>
    <text x="${left - 7}" y="${bottom + 4}" text-anchor="end">${minLabel}</text>
    <text x="${left}" y="114">0 mi</text>
    <text x="${right}" y="114" text-anchor="end">${distanceLabel}</text>`;
  ascentLabel.textContent = `${number.format(Math.round(ascent * feetPerMeter))} ft total ascent`;
}
