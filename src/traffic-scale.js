const offset = 0.01;
const fullScale = Math.log1p(100 / offset);
const stops = [
  [0, [24, 154, 139]],
  [0.1, [52, 166, 84]],
  [1, [161, 184, 53]],
  [10, [232, 151, 55]],
  [100, [210, 65, 70]],
];

export function ratePosition(rate) {
  return 100 * Math.log1p(rate / offset) / fullScale;
}

export function sliderRate(position) {
  return offset * Math.expm1(position / 100 * fullScale);
}

export function formatRate(rate) {
  if (rate > 0 && rate < 0.001) return '<0.001';
  return Number(rate.toPrecision(3)).toString();
}

export function trafficColor(rate) {
  const position = ratePosition(rate);
  for (let i = 1; i < stops.length; i++) {
    const [end, endColor] = stops[i];
    if (rate > end) continue;
    const [start, startColor] = stops[i - 1];
    const low = ratePosition(start);
    const fraction = (position - low) / (ratePosition(end) - low);
    const channels = startColor.map((channel, j) => Math.round(channel + fraction * (endColor[j] - channel)));
    return `rgb(${channels.join(', ')})`;
  }
  return `rgb(${stops.at(-1)[1].join(', ')})`;
}

export function updateLegend(gradient, scale) {
  gradient.style.background = `linear-gradient(to right, ${stops.map(([rate, color]) =>
    `rgb(${color.join(', ')}) ${ratePosition(rate)}%`).join(', ')})`;
  for (const [rate] of stops) {
    const tick = document.createElement('span');
    tick.style.left = `${ratePosition(rate)}%`;
    tick.textContent = rate === 100 ? '100+' : String(rate);
    scale.append(tick);
  }
}
