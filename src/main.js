import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
import { agencyRoads, bikeRoads, cycleRoute, publicRoads, sources, sourcesInView, trafficLayerOrder } from './data.js';
import { missingCoverage } from './coverage.js';
import { routeElevation, showElevation } from './elevation.js';
import { makeGpx, readGpx } from './gpx.js';
import { roadInspection } from './road-inspection.js';
import { describeCount, trafficFit } from './traffic-count.js';
import { formatRate, ratePosition, sliderRate, trafficColor, updateLegend } from './traffic-scale.js';

const $ = id => document.getElementById(id);
const icons = {
  bike: '<circle cx="5.5" cy="17" r="3.5"/><circle cx="18.5" cy="17" r="3.5"/><path d="M5.5 17 9 10h6l3.5 7M9 10l3 7H5.5M14 6h3l1.5 11M7 10h4"/>',
  moon: '<path d="M20.5 14.1A8.6 8.6 0 0 1 9.9 3.5 8.7 8.7 0 1 0 20.5 14.1Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19"/>',
  route: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h8a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h8"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  traffic: '<path d="M5 20v-5m5 5V9m5 11v-8m5 8V4"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
  locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/>',
};

function icon(name) {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}

document.querySelectorAll('[data-icon]').forEach(element => {
  element.innerHTML = icon(element.dataset.icon);
});

const defaults = {
  dark: matchMedia('(prefers-color-scheme: dark)').matches,
  base: 'street', minimum: 0, maximum: 100, snap: true, trafficScale: 2,
  pa: true, ct: true, oh: true, dvrpc: false, fhwa: true, bike: false, unknown: true,
  center: [40.075, -76.295], zoom: 13,
};
let settings = { ...defaults };
try {
  const saved = JSON.parse(localStorage.getItem('quiet-miles-settings'));
  settings = { ...settings, ...saved };
  if (saved && saved.trafficScale !== 2) {
    const oldRate = position => position <= 30 ? position / 10
      : position <= 70 ? 3 + (position - 30) / 5
      : 11 + (position - 70);
    settings.minimum = Math.round(ratePosition(oldRate(settings.minimum)));
    if (settings.maximum < 100) {
      settings.maximum = Math.max(settings.minimum + 1, Math.round(ratePosition(oldRate(settings.maximum))));
    }
    settings.trafficScale = 2;
  }
} catch {
  // The planner still works when browser storage is unavailable.
}

function save() {
  try {
    localStorage.setItem('quiet-miles-settings', JSON.stringify(settings));
  } catch {
    // Settings remain available for the current session.
  }
}

const map = L.map('map', { zoomControl: false, tapHold: false, preferCanvas: true, maxZoom: 19, minZoom: 3 })
  .setView(settings.center, settings.zoom);
const versionLabel = document.createElement('span');
versionLabel.className = 'app-version';
const version = import.meta.env.DEV ? '0' : (import.meta.env.VITE_APP_VERSION || '0');
versionLabel.textContent = `Version ${version}`;
map.attributionControl.setPrefix(versionLabel.outerHTML);
map.attributionControl.addAttribution('<a href="https://openfreemap.org/">OpenFreeMap</a> &middot; &copy; <a href="https://openmaptiles.org/">OpenMapTiles</a> &middot; &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors');
L.control.zoom({ position: 'topright' }).addTo(map);
L.control.scale({ position: 'bottomleft', imperial: true, metric: false }).addTo(map);
const home = L.control({ position: 'topright' });
home.onAdd = () => {
  const button = L.DomUtil.create('button', 'home-map leaflet-bar');
  button.type = 'button';
  button.title = 'Center on your location';
  button.setAttribute('aria-label', button.title);
  button.innerHTML = icon('locate');
  L.DomEvent.disableClickPropagation(button);
  L.DomEvent.on(button, 'click', () => {
    const status = $('location-status');
    if (!navigator.geolocation) {
      status.textContent = 'Location is unavailable in this browser. Open the app over HTTPS or on localhost.';
      return;
    }

    button.disabled = true;
    status.textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        button.disabled = false;
        status.textContent = '';
        map.setView([coords.latitude, coords.longitude], Math.max(map.getZoom(), defaults.zoom));
      },
      error => {
        button.disabled = false;
        status.textContent = error.code === 1
          ? 'Location access is blocked. Allow it in your browser settings and try again.'
          : 'Could not find your location. Try again.';
      },
      { timeout: 12000 },
    );
  });
  return button;
};
home.addTo(map);

const tiles = {
  street: L.tileLayer(import.meta.env.VITE_STREET_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    className: 'street-tiles',
  }),
  topo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxNativeZoom: 17,
    className: 'street-tiles',
    attribution: 'DEM &copy; SRTM, map style &copy; <a href="https://opentopomap.org/">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA</a>)',
  }),
  satellite: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Imagery &copy; Esri, Vantor, Earthstar Geographics and the GIS User Community',
  }),
};
let baseLayer;

function updateAppearance() {
  document.documentElement.dataset.theme = settings.dark ? 'dark' : 'light';
  const nextLayer = tiles[settings.base];
  if (nextLayer !== baseLayer) {
    baseLayer?.remove();
    baseLayer = nextLayer.addTo(map);
  }
  for (const id of Object.keys(tiles)) $(id).setAttribute('aria-pressed', settings.base === id);
  $('theme').innerHTML = icon(settings.dark ? 'sun' : 'moon');
  $('theme').setAttribute('aria-pressed', settings.dark);
}

for (const id of Object.keys(tiles)) {
  $(id).addEventListener('click', () => {
    settings.base = id;
    updateAppearance();
    save();
  });
}
$('theme').addEventListener('click', () => {
  settings.dark = !settings.dark;
  updateAppearance();
  repaintTraffic();
  save();
});
updateAppearance();

trafficLayerOrder.forEach((id, index) => {
  map.createPane(`${id}Roads`).style.zIndex = 405 + index * 5;
});
map.createPane('route').style.zIndex = 450;

const trafficLayer = L.layerGroup().addTo(map);
const routeLayer = L.layerGroup().addTo(map);
const markers = L.layerGroup().addTo(map);
let roadData = {};
let coverageGaps = [];
let trafficController;
let trafficTimer;

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const inspection = roadInspection(map);
updateLegend(document.querySelector('.legend-gradient'), document.querySelector('.legend-scale'));

const trafficNotices = new Map();

function showTrafficLimits(id) {
  const details = $('traffic-limits-details');
  details.replaceChildren();
  for (const [sourceId, notice] of trafficNotices) {
    if (id && sourceId !== id) continue;
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = sources[sourceId].name;
    const explanation = document.createElement('p');
    explanation.textContent = notice;
    section.append(heading, explanation);
    details.append(section);
  }
  $('traffic-limits-dialog').showModal();
}

$('map-traffic-limits').addEventListener('click', () => showTrafficLimits());

function filteredRoads(id, features, low, high) {
  const roads = [];
  let example;
  let lowest = Infinity;
  let highest = -Infinity;
  for (const road of features) {
    if (road.rate === null) continue;
    lowest = Math.min(lowest, road.rateBounds?.low ?? road.rate);
    highest = Math.max(highest, road.rateBounds?.high ?? road.rate);
    const fit = trafficFit(road, low, high);
    if (fit === 'inside') roads.push(road);
    if (fit === 'uncertain') example ??= road;
  }

  if (example) {
    trafficNotices.set(id, `Some counts are reported as a range or a limit, like “${describeCount(example)}.” The actual traffic might fit your filter, but the report is too broad to tell. Those roads or count sites are left off the traffic overlay until the filter covers the whole reported range.`);
  } else if (lowest !== Infinity && high < lowest) {
    trafficNotices.set(id, `The lowest count this source reports in this map view is ${formatRate(lowest)} vehicles per minute. Your maximum is lower, so this source has no confirmed matches here. Some roads might still be quiet enough. This source doesn't give us a count that can confirm it.`);
  } else if (highest !== -Infinity && low > highest) {
    trafficNotices.set(id, `The highest count this source reports in this map view is ${formatRate(highest)} vehicles per minute. Your minimum is higher, so this source has no confirmed matches here. Some roads might still fit your filter, but this source doesn't give us a count that can confirm it.`);
  }
  return roads;
}

function repaintTraffic() {
  trafficLayer.clearLayers();
  trafficNotices.clear();
  const low = sliderRate(settings.minimum);
  const high = settings.maximum === 100 ? Infinity : sliderRate(settings.maximum);
  const layers = Object.entries(roadData)
    .filter(([id]) => settings[id])
    .map(([id, features]) => [id, filteredRoads(id, features, low, high)]);
  $('map-traffic-limits').hidden = trafficNotices.size === 0;
  for (const id of Object.keys(sources)) {
    $(`traffic-limits-${id}`).hidden = !trafficNotices.has(id);
  }
  if (settings.unknown) layers.push(['unknown', coverageGaps]);

  for (const [id, roads] of layers) {
    L.geoJSON(roads, {
      pane: `${id}Roads`,
      interactive: false,
      pointToLayer: (road, location) => L.circleMarker(location, {
        pane: `${id}Roads`, interactive: false,
        radius: 4, color: settings.dark ? '#20211f' :  '#fff', weight: 1.5,
        fillColor: trafficColor(road.rate), fillOpacity: 1,
      }),
      style: road => road.geometry.type === 'Point' ? {} : ({
        color: road.rate === null ? (settings.dark ? '#a4a6c4' : '#696b96') : trafficColor(road.rate),
        weight: road.rate === null ? 2.5 : id === 'pa' ? 4.5 : 3.5,
        opacity: road.rate === null ? 0.76 : 0.88,
        dashArray: road.rate === null ? '5 6' : null,
      }),
    }).addTo(trafficLayer);
  }
}

function updateRange() {
  $('minimum').value = settings.minimum;
  $('maximum').value = settings.maximum;
  const low = sliderRate(settings.minimum);
  const high = settings.maximum === 100 ? '∞' : formatRate(sliderRate(settings.maximum));
  $('minimum').setAttribute('aria-valuetext', `${formatRate(low)} vehicles per minute`);
  $('maximum').setAttribute('aria-valuetext', high === '∞' ? 'No limit' : `${high} vehicles per minute`);
  $('range-value').textContent = `${formatRate(low)}–${high} veh/min`;
  const track = document.querySelector('.range-track');
  track.style.setProperty('--low', `${settings.minimum}%`);
  track.style.setProperty('--high', `${settings.maximum}%`);
}

for (const id of ['minimum', 'maximum']) {
  $(id).addEventListener('input', () => {
    const value = Number($(id).value);
    if (id === 'minimum') {
      settings.minimum = Math.min(value, 99);
      settings.maximum = Math.max(settings.maximum, settings.minimum + 1);
    } else {
      settings.maximum = Math.max(1, value);
      settings.minimum = Math.min(settings.minimum, settings.maximum - 1);
    }
    updateRange();
    repaintTraffic();
    save();
  });
}
updateRange();

for (const [id, source] of Object.entries(sources)) {
  const row = document.createElement('div');
  row.className = 'source-row';
  const description = document.createElement('div');
  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = source.name;
  const detail = document.createElement('small');
  detail.textContent = source.description;
  const limits = document.createElement('button');
  limits.id = `traffic-limits-${id}`;
  limits.className = 'traffic-limits';
  limits.type = 'button';
  limits.textContent = 'Counts excluded · Why?';
  limits.setAttribute('aria-label', `Why counts from ${source.name} are excluded`);
  limits.hidden = true;
  limits.addEventListener('click', () => showTrafficLimits(id));
  description.append(label, detail, limits);
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.className = 'switch';
  toggle.id = id;
  row.append(description, toggle);
  $('traffic-sources').append(row);
}

for (const id of [...Object.keys(sources), 'unknown']) {
  $(id).checked = settings[id];
  $(id).addEventListener('change', () => {
    settings[id] = $(id).checked;
    save();
    if (id === 'unknown' && sourcesInView(map.getBounds().toBBoxString()).some(key => settings[key])) repaintTraffic();
    else scheduleTraffic();
  });
}

function scheduleTraffic() {
  clearTimeout(trafficTimer);
  trafficController?.abort();
  const visibleSources = sourcesInView(map.getBounds().toBBoxString());
  for (const id of Object.keys(sources)) {
    $(id).closest('.source-row').hidden = !visibleSources.includes(id);
  }
  const ids = visibleSources.filter(id => settings[id]);
  roadData = {};
  coverageGaps = [];
  inspection.rebuild(roadData, coverageGaps);
  repaintTraffic();
  const canLoad = (ids.length > 0 || settings.unknown) && map.getZoom() >= 11;
  $('traffic-loading').hidden = !canLoad;
  if (!canLoad) {
    $('traffic-status').textContent = map.getZoom() < 11 ? 'Zoom in to see road traffic.' : 'Select a traffic layer to see counts.';
    return;
  }
  $('traffic-status').textContent = 'Loading traffic for this area…';
  trafficTimer = setTimeout(() => loadTraffic(ids), 300);
}

async function loadTraffic(ids) {
  trafficController = new AbortController();
  const { signal } = trafficController;
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(40000)]);
  const bbox = map.getBounds().toBBoxString();
  const unavailable = [];
  let referenceRoads;
  const jobs = ids.map(async id => {
    try {
      const roads = await (id === 'bike' ? bikeRoads(map, requestSignal) : agencyRoads(sources[id], bbox, requestSignal));
      if (signal.aborted) return;
      roadData[id] = roads;
      inspection.rebuild(roadData, coverageGaps);
      repaintTraffic();
    } catch {
      if (!signal.aborted) unavailable.push(sources[id].name);
    }
  });
  jobs.push(publicRoads(map, requestSignal).then(roads => {
    referenceRoads = roads;
  }).catch(() => {
    if (!signal.aborted) unavailable.push('roads without counts');
  }));
  await Promise.all(jobs);
  if (signal.aborted) return;
  if (referenceRoads) {
    const counts = Object.values(roadData).flat().filter(road => road.rate !== null && road.geometry.type !== 'Point');
    coverageGaps = missingCoverage(referenceRoads, counts, map.getCenter().lat);
    inspection.rebuild(roadData, coverageGaps);
    repaintTraffic();
  }
  $('traffic-loading').hidden = true;
  $('traffic-status').textContent = unavailable.length
    ? `Unavailable here: ${unavailable.join(', ')}.`
    : coverageGaps.length || Object.values(roadData).some(roads => roads.some(road => road.rate !== null))
      ? '' : 'No traffic records in this view.';
}

map.on('moveend', () => {
  const { lat, lng } = map.getCenter();
  settings.center = [lat, lng];
  settings.zoom = map.getZoom();
  save();
  scheduleTraffic();
});
scheduleTraffic();

const waypoints = [];
let activeRoute;
let routeController;
let routeTimer;

const routedRuns = new Map();
const useBrowserRouting = import.meta.env.DEV && new URLSearchParams(location.search).get('routing') !== 'valhalla';
const initialRouteStatus = useBrowserRouting ? 'Browser routing is active' : '';

$('snap').checked = settings.snap;
$('snap').addEventListener('change', () => {
  settings.snap = $('snap').checked;
  save();
  updatePointHint();
});

function updatePointHint() {
  $('clear').disabled = !waypoints.length;
  $('map-hint').textContent = !waypoints.length ? 'Click or tap to set your start'
    : settings.snap ? 'Click or tap to add a road point' : 'Click or tap to add a straight leg';
}

function renderPoints() {
  markers.clearLayers();
  waypoints.forEach((waypoint, index) => {
    const isStart = index === 0;
    const isEnd = !isStart && index === waypoints.length - 1;
    const label = isStart ? 'Start point' : isEnd ? 'End point' : `Route point ${index + 1}`;
    const type = isStart ? 'start' : isEnd ? 'end' : 'via';
    const marker = L.marker(waypoint.point, {
      icon: L.divIcon({ className: `point-marker point-${type}`, html: isStart ? 'S' : isEnd ? 'E' : '', iconSize: [28, 28] }),
      draggable: true, title: label, alt: label,
    }).addTo(markers);
    marker.getElement().setAttribute('aria-label', label);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-waypoint';
    remove.textContent = 'Delete point';
    remove.addEventListener('click', () => {
      waypoints.splice(index, 1);
      updateRoute();
    });
    marker.bindPopup(remove, { closeButton: false, className: 'point-popup' });
    marker.on('popupopen dragstart', inspection.clear);
    marker.on('dragend', () => {
      waypoint.point = marker.getLatLng().wrap();
      updateRoute();
    });
  });
  updatePointHint();
}

function updateRoute() {
  $('import-status').textContent = '';
  renderPoints();
  clearTimeout(routeTimer);
  routeController?.abort();
  activeRoute = null;
  routeLayer.clearLayers();
  $('download').disabled = true;
  $('elevation').hidden = true;
  $('elevation-chart').setAttribute('hidden', '');
  $('elevation-credit').hidden = true;
  $('route-status').textContent = waypoints.length >= 2
    ? (useBrowserRouting ? 'Building your route in the browser…' : 'Building your route…')
    : initialRouteStatus;
  if (waypoints.length >= 2) routeTimer = setTimeout(drawRoute, 425);
}

function importedLeg(points, index) {
  const { point, imported } = points[index];
  if (imported?.start === points[index - 1].point && imported.end === point) return imported.sections;
}

async function buildRoute(points, signal) {
  const sections = [];
  let seconds = 0;
  let hasStraightLeg = false;
  let hasImportedLeg = false;
  for (let i = 1; i < points.length;) {
    const imported = importedLeg(points, i);
    if (imported) {
      for (const section of imported) sections.push({ ...section, endIndex: i });
      hasStraightLeg ||= imported.at(-1).straight;
      hasImportedLeg = true;
      i++;
      continue;
    }
    if (!points[i].snap) {
      const coordinates = [points[i - 1], points[i]].map(({ point }) => [point.lat, point.lng]);
      sections.push({ coordinates, straight: true, endIndex: i });
      hasStraightLeg = true;
      i++;
      continue;
    }

    let end = i + 1;
    // Valhalla batches up to ten locations. Browser routing caches each leg separately.
    while (!useBrowserRouting && end < points.length && end - i < 9 && points[end].snap && !importedLeg(points, end)) end++;
    const run = points.slice(i - 1, end).map(({ point }) => point);
    const key = JSON.stringify(run);
    let route = routedRuns.get(key);
    if (!route) {
      if (import.meta.env.DEV && useBrowserRouting) {
        const { browserCycleRoute } = await import('./browser-routing.js');
        route = await browserCycleRoute(run, signal);
      } else {
        route = await cycleRoute(run, signal);
      }
      if (routedRuns.size >= 20) routedRuns.delete(routedRuns.keys().next().value);
      routedRuns.set(key, route);
    }
    if (route.legs.length !== run.length - 1) throw new Error('Routing service returned incomplete legs');
    route.legs.forEach((coordinates, index) => sections.push({ coordinates, straight: false, endIndex: i + index }));
    seconds += route.seconds;
    i = end;
  }

  // Show the same short joins the GPX track makes at snapped endpoints.
  const connected = [];
  let meters = 0;
  for (const section of sections) {
    const previous = connected.at(-1)?.coordinates.at(-1);
    const first = section.coordinates[0];
    if (previous && map.distance(previous, first) > 0) {
      connected.push({ coordinates: [previous, first], straight: true, endIndex: section.endIndex });
      meters += map.distance(previous, first);
    }
    connected.push(section);
    for (let i = 1; i < section.coordinates.length; i++) {
      meters += map.distance(section.coordinates[i - 1], section.coordinates[i]);
    }
  }
  return { sections: connected, legs: connected.map(section => section.coordinates), miles: meters / 1609.344, seconds: hasImportedLeg ? null : seconds, hasStraightLeg };
}

async function drawRoute() {
  routeController = new AbortController();
  const { signal } = routeController;
  try {
    const route = await buildRoute([...waypoints], AbortSignal.any([signal, AbortSignal.timeout(20000)]));
    if (signal.aborted) return;
    activeRoute = route;
    for (const { coordinates, straight, endIndex } of route.sections) {
      L.polyline(coordinates, { pane: 'route', color: '#fff9fc', weight: 8, interactive: false }).addTo(routeLayer);
      L.polyline(coordinates, {
        pane: 'route', color: '#7044ca', weight: 5, dashArray: straight ? '7 7' : null, interactive: false,
      }).addTo(routeLayer);
      const hitArea = L.polyline(coordinates, {
        pane: 'route', weight: 19, opacity: 0, bubblingMouseEvents: false,
      }).addTo(routeLayer);
      hitArea.on('click', event => {
        if (!inspection.wasLongPress()) insertPoint(coordinates, event.layerPoint, endIndex);
      });
    }
    const minutes = Math.max(1, Math.round(route.seconds / 60));
    const duration = minutes >= 60 ? `${Math.floor(minutes / 60)} hr ${minutes % 60} min` : `${minutes} min`;
    const distance = `${number.format(route.miles)} mi`;
    $('route-status').textContent = route.hasStraightLeg ? `${distance} · includes straight legs` :
      route.seconds === null ? distance : `${distance} · about ${duration}`;
    $('download').disabled = false;
    loadElevation(route, signal);
  } catch {
    if (!signal.aborted) {
      $('route-status').textContent = useBrowserRouting
        ? 'Browser routing could not connect these points. Try points closer to roads or add an intermediate point.'
        : 'Could not create a route. Move a point and try again.';
    }
  }
}

async function loadElevation(route, signal) {
  $('elevation').hidden = false;
  $('route-ascent').textContent = 'Loading elevation…';
  try {
    const result = await routeElevation(route.legs, AbortSignal.any([signal, AbortSignal.timeout(15000)]));
    if (signal.aborted) return;
    showElevation($('elevation-chart'), $('route-ascent'), result);
    $('elevation-chart').removeAttribute('hidden');
    $('elevation-credit').hidden = false;
  } catch {
    if (!signal.aborted) $('route-ascent').textContent = 'Elevation unavailable';
  }
}

function insertPoint(coordinates, click, endIndex) {
  const projected = coordinates.map(point => map.latLngToLayerPoint(point));
  let nearest;
  let distance = Infinity;
  for (let i = 1; i < projected.length; i++) {
    const point = L.LineUtil.closestPointOnSegment(click, projected[i - 1], projected[i]);
    const offset = point.distanceTo(click);
    if (offset < distance) {
      nearest = point;
      distance = offset;
    }
  }
  if (!nearest) return;
  inspection.clear();
  waypoints.splice(endIndex, 0, {
    point: map.layerPointToLatLng(nearest).wrap(),
    snap: waypoints[endIndex].snap,
  });
  updateRoute();
}

function addPoint(point) {
  inspection.clear();
  waypoints.push({ point: point.wrap(), snap: settings.snap });
  updateRoute();
}

map.on('click', event => {
  if (!inspection.wasLongPress()) addPoint(event.latlng);
});
$('map').addEventListener('keydown', event => {
  if (event.target === $('map') && event.key === 'Enter') {
    event.preventDefault();
    addPoint(map.getCenter());
  }
});
$('clear').addEventListener('click', () => {
  waypoints.length = 0;
  updateRoute();
});
$('download').addEventListener('click', () => {
  if (!activeRoute) return;
  const url = URL.createObjectURL(new Blob([makeGpx(activeRoute, waypoints)], { type: 'application/gpx+xml' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'quiet-miles.gpx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function makeImportedWaypoints({ track, waypoints: savedWaypoints, legs }) {
  if (!savedWaypoints) {
    const projected = track.map((coordinates, index) => {
      const point = map.project(coordinates, 16);
      point.trackIndex = index;
      return point;
    });
    let tolerance = 8;
    let controls = L.LineUtil.simplify(projected, tolerance);
    while (controls.length > 100) {
      tolerance *= 2;
      controls = L.LineUtil.simplify(projected, tolerance);
    }
    savedWaypoints = controls.map(({ trackIndex }) => ({ coordinates: track[trackIndex], snap: false }));
    legs = controls.slice(1).map(({ trackIndex }, index) => [
      { coordinates: track.slice(controls[index].trackIndex, trackIndex + 1), straight: false },
    ]);
  }
  const points = savedWaypoints.map(({ coordinates, snap }) => ({ point: L.latLng(coordinates), snap }));
  legs.forEach((sections, index) => {
    const end = points[index + 1];
    // The route builder reconnects adjacent legs, including after an edit.
    end.imported = { start: points[index].point, end: end.point, sections: sections.slice(-1) };
  });
  return points;
}

async function importGpx(file) {
  if ($('upload').disabled) return;
  $('upload').disabled = true;
  try {
    const route = readGpx(await file.text());
    const points = makeImportedWaypoints(route);
    inspection.clear();
    waypoints.length = 0;
    for (const point of points) waypoints.push(point);
    updateRoute();
    const bounds = L.latLngBounds(route.track);
    for (const { point } of points) bounds.extend(point);
    map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 });
    if (!route.waypoints) {
      $('import-status').textContent = 'Editing points were added along the track. Edited legs use straight lines.';
    }
  } catch (error) {
    $('import-status').textContent = error.message || 'Could not open the GPX file.';
  } finally {
    $('upload').disabled = false;
  }
}

$('upload').addEventListener('click', () => $('gpx-file').click());
$('gpx-file').addEventListener('change', event => {
  const input = event.currentTarget;
  const file = input.files[0];
  input.value = '';
  if (file) importGpx(file);
});

const dropHint = $('gpx-drop-hint');
let fileDragDepth = 0;
const isFileDrag = event => event.dataTransfer?.types.includes('Files');

function hideDropHint() {
  fileDragDepth = 0;
  dropHint.hidden = true;
}

window.addEventListener('dragenter', event => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  fileDragDepth++;
  dropHint.hidden = false;
}, true);

window.addEventListener('dragover', event => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = $('upload').disabled ? 'none' : 'copy';
}, true);

window.addEventListener('dragleave', event => {
  if (isFileDrag(event) && --fileDragDepth <= 0) hideDropHint();
}, true);

window.addEventListener('drop', event => {
  const files = event.dataTransfer?.files;
  hideDropHint();
  if (!isFileDrag(event) && !files?.length) return;
  event.preventDefault();
  if ($('upload').disabled) return;
  const file = files[0];
  if (files.length !== 1 || !(/\.gpx$/i.test(file.name) || file.type === 'application/gpx+xml')) {
    $('import-status').textContent = 'Drop one GPX file at a time.';
    return;
  }
  importGpx(file);
}, true);

renderPoints();
$('route-status').textContent = initialRouteStatus;
new ResizeObserver(() => map.invalidateSize({ pan: false })).observe($('map'));
