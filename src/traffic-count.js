import { formatRate } from './traffic-scale.js';

export function dailyTraffic(value) {
  const count = typeof value === 'string' ? value.trim().replaceAll(',', '').replace(/\s*(?:AADT|vehicles per day)\s*$/i, '') : value;
  const exact = Number(count);
  if ((typeof count === 'string' || typeof count === 'number') && Number.isFinite(exact) && exact > 0) return { rate: exact / 1440 };
  if (typeof count !== 'string') return { rate: null };

  const normalized = count.replace(/^(\d+(?:\.\d+)?)\s+or less$/i, '≤ $1')
    .replace(/^(\d+(?:\.\d+)?)\s+or more$/i, '≥ $1');
  const bound = normalized.match(/^(<=|>=|<|>|≤|≥)\s*(\d+(?:\.\d+)?)$/);
  const range = count.match(/^(\d+(?:\.\d+)?)\s*(?:[-–—]|to)\s*(\d+(?:\.\d+)?)$/i);
  if (bound) {
    const [, operator, rawLimit] = bound;
    const limit = Number(rawLimit) / 1440;
    const upper = ['<', '<=', '≤'].includes(operator);
    return {
      rate: limit,
      rateBounds: upper ? { low: 0, high: limit, openHigh: operator === '<' }
        : { low: limit, high: Infinity, openLow: operator === '>' },
    };
  }
  if (range && Number(range[1]) <= Number(range[2])) {
    const low = Number(range[1]) / 1440;
    const high = Number(range[2]) / 1440;
    return { rate: high, rateBounds: { low, high } };
  }
  return { rate: null };
}

export function trafficFit(road, low, high) {
  if (road.rate === null) return 'outside';
  if (!road.rateBounds) return road.rate >= low && road.rate <= high ? 'inside' : 'outside';
  const bounds = road.rateBounds;
  if (bounds.high < low || bounds.low > high ||
    (bounds.openHigh && bounds.high === low) || (bounds.openLow && bounds.low === high)) return 'outside';
  return bounds.low >= low && bounds.high <= high ? 'inside' : 'uncertain';
}

export function describeCount({ rate, rateBounds }) {
  if (!rateBounds) return `${formatRate(rate)} veh/min`;
  const { low, high, openLow, openHigh } = rateBounds;
  if (low === 0) return `${openHigh ? '<' : '≤'} ${formatRate(high)} veh/min`;
  if (high === Infinity) return `${openLow ? '>' : '≥'} ${formatRate(low)} veh/min`;
  return `${formatRate(low)}–${formatRate(high)} veh/min`;
}
