const zoom = 13;
const tileSize = 256;
const worldSize = tileSize * 2 ** zoom;
const latitudeLimit = 85.0511287798;
const cachedTiles = new Map();

function terrainPixel({ lat, lon }) {
  if (Math.abs(lat) > latitudeLimit) throw new Error('Point outside terrain tile coverage');
  const worldX = Math.floor(worldSize * ((lon + 180) / 360)) % worldSize;
  const projection = Math.asinh(Math.tan(lat * Math.PI / 180));
  const worldY = Math.min(worldSize - 1, Math.max(0, Math.floor(worldSize * (1 - projection / Math.PI) / 2)));
  const x = Math.floor(worldX / tileSize);
  const y = Math.floor(worldY / tileSize);
  return { tile: `${zoom}/${x}/${y}`, pixel: (worldY % tileSize) * tileSize + worldX % tileSize };
}

async function loadTile(tile, signal) {
  signal.throwIfAborted();
  const cached = cachedTiles.get(tile);
  if (cached) {
    cachedTiles.delete(tile);
    cachedTiles.set(tile, cached);
    return cached;
  }
  const response = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${tile}.png`, { signal });
  if (!response.ok) throw new Error('Terrain tile unavailable');
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
  try {
    signal.throwIfAborted();
    if (bitmap.width !== tileSize || bitmap.height !== tileSize) throw new Error('Invalid terrain tile size');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = tileSize;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, tileSize, tileSize).data;
    if (cachedTiles.size >= 64) cachedTiles.delete(cachedTiles.keys().next().value);
    cachedTiles.set(tile, pixels);
    return pixels;
  } finally {
    bitmap.close();
  }
}

export async function terrainElevations(samples, signal) {
  const groups = new Map();
  samples.forEach((sample, index) => {
    const { tile, pixel } = terrainPixel(sample);
    if (!groups.has(tile)) groups.set(tile, []);
    groups.get(tile).push({ pixel, index });
  });
  const heights = new Array(samples.length);
  const tiles = [...groups];
  for (let offset = 0; offset < tiles.length; offset += 6) {
    await Promise.all(tiles.slice(offset, offset + 6).map(async ([tile, points]) => {
      const pixels = await loadTile(tile, signal);
      for (const { pixel, index } of points) {
        const channel = pixel * 4;
        if (pixels[channel + 3] !== 255) throw new Error('Missing terrain pixel');
        heights[index] = pixels[channel] * 256 + pixels[channel + 1] + pixels[channel + 2] / 256 - 32768;
      }
    }));
  }
  return heights;
}
