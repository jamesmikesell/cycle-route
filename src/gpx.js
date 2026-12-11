const gpxNamespace = 'http://www.topografix.com/GPX/1/1';
const quietMilesNamespace = 'https://jamesmikesell.github.io/cycle-route/ns/route/1';

export function makeGpx({ sections }, waypoints) {
  const track = [];
  const savedSections = sections.map(({ coordinates, straight, endIndex }) => {
    const previous = track.at(-1);
    const [lat, lon] = coordinates[0];
    const shared = previous?.[0] === lat && previous?.[1] === lon;
    const start = track.length - Number(shared);
    for (let i = Number(shared); i < coordinates.length; i++) track.push(coordinates[i]);
    return `      <qm:section start="${start}" end="${track.length - 1}" waypoint="${endIndex}" straight="${straight}"/>`;
  });
  const points = track.map(([lat, lon]) => `      <trkpt lat="${lat}" lon="${lon}"/>`);
  const savedWaypoints = waypoints.map(({ point, snap }) =>
    `      <qm:point lat="${point.lat}" lon="${point.lng}" snap="${snap}"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Quiet Miles" xmlns="${gpxNamespace}" xmlns:qm="${quietMilesNamespace}">
  <trk>
    <name>Quiet Miles ride</name>
    <extensions>
${savedWaypoints.join('\n')}
${savedSections.join('\n')}
    </extensions>
    <trkseg>
${points.join('\n')}
    </trkseg>
  </trk>
</gpx>
`;
}

function coordinate(element) {
  const lat = element.getAttribute('lat');
  const lon = element.getAttribute('lon');
  if (!lat?.trim() || !lon?.trim() || !(Math.abs(Number(lat)) <= 90 && Math.abs(Number(lon)) <= 180)) {
    throw new Error('The GPX file contains invalid coordinates.');
  }
  return [Number(lat), Number(lon)];
}

function savedRoute(trackElement, track) {
  if (!trackElement) return;
  const points = [...trackElement.getElementsByTagNameNS(quietMilesNamespace, 'point')];
  const sections = [...trackElement.getElementsByTagNameNS(quietMilesNamespace, 'section')];
  if (points.length < 2 || !sections.length) return;
  const legs = Array.from({ length: points.length - 1 }, () => []);
  let previousEnd = -1;
  let previousWaypoint = 1;
  for (const section of sections) {
    const [start, end, waypoint] = ['start', 'end', 'waypoint'].map(name => Number(section.getAttribute(name) ?? NaN));
    const straight = section.getAttribute('straight');
    if (!Number.isInteger(start) || !Number.isInteger(end) || !Number.isInteger(waypoint)
      || start < 0 || (start !== previousEnd && start !== previousEnd + 1) || end < start || end >= track.length
      || !legs[waypoint - 1] || waypoint < previousWaypoint || waypoint > previousWaypoint + 1
      || !['true', 'false'].includes(straight)) return;
    legs[waypoint - 1].push({ coordinates: track.slice(start, end + 1), straight: straight === 'true' });
    previousEnd = end;
    previousWaypoint = waypoint;
  }
  if (previousEnd !== track.length - 1 || legs.some(leg => !leg.length)) return;
  if (points.some(point => !['true', 'false'].includes(point.getAttribute('snap')))) return;
  try {
    const waypoints = points.map(point => ({ coordinates: coordinate(point), snap: point.getAttribute('snap') === 'true' }));
    return { waypoints, legs };
  } catch {
    // An unusable editing extension still leaves the standard GPX track available.
  }
}

export function readGpx(xml) {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.documentElement.localName !== 'gpx' || document.getElementsByTagName('parsererror').length) {
    throw new Error('Choose a valid GPX file.');
  }

  const trackElement = [...document.getElementsByTagNameNS('*', 'trk')]
    .find(element => element.getElementsByTagNameNS('*', 'trkpt').length >= 2);
  const routeElement = [...document.getElementsByTagNameNS('*', 'rte')]
    .find(element => element.getElementsByTagNameNS('*', 'rtept').length >= 2);
  const points = trackElement?.getElementsByTagNameNS('*', 'trkpt') ?? routeElement?.getElementsByTagNameNS('*', 'rtept');
  if (!points) throw new Error('The GPX file needs a track or route with at least two points.');

  const track = [...points].map(coordinate);
  return { track, ...savedRoute(trackElement, track) };
}
