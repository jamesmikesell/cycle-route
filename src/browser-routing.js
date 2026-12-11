import { route } from 'omt-router';
import { roadTileTemplate } from './data.js';

export async function browserCycleRoute(points, signal) {
  const template = await roadTileTemplate(signal);
  signal.throwIfAborted();
  const [start, end] = points.map(({ lng, lat }) => [lng, lat]);
  const result = await route(start, end, 'bicycle', template, {
    costField: 'travelTime',
    maxAutoRadius: 2,
    signal,
  });
  signal.throwIfAborted();
  if (!result.found || result.partialGraph || result.coordinates.length < 2 || !Number.isFinite(result.cost)) {
    throw new Error('No complete bicycle route found in the downloaded tiles');
  }
  return {
    legs: [result.coordinates.map(([lng, lat]) => [lat, lng])],
    seconds: result.cost,
  };
}
