export interface PriceStats {
  /** Number of prices before outliers were removed. */
  count: number;
  /** Number of prices the figures below are based on. */
  used: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
}

export type Verdict = "billig" | "fair" | "dyr";

export interface PriceVerdict {
  verdict: Verdict;
  /** Share of the comparable ads that are cheaper than the given price, 0-100. */
  cheaperThanPct: number;
}

/** Linear-interpolated quantile of an ascending array. */
export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const a = sorted[lower] ?? Number.NaN;
  const b = sorted[upper] ?? a;
  return a + (b - a) * (position - lower);
}

/** Drops prices outside 1.5 × IQR, the usual fence for "this is a different kind of item". */
export function trimOutliers(sorted: number[]): number[] {
  if (sorted.length < 8) return sorted;
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  const fence = 1.5 * (q3 - q1);
  return sorted.filter((price) => price >= q1 - fence && price <= q3 + fence);
}

export function priceStats(prices: number[]): PriceStats | null {
  const sorted = prices.filter((price) => Number.isFinite(price) && price > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const used = trimOutliers(sorted);
  return {
    count: sorted.length,
    used: used.length,
    min: used[0] ?? Number.NaN,
    q1: Math.round(quantile(used, 0.25)),
    median: Math.round(quantile(used, 0.5)),
    q3: Math.round(quantile(used, 0.75)),
    max: used[used.length - 1] ?? Number.NaN,
  };
}

/** Places a price among the comparable asking prices. Below the lower quartile is cheap, above the upper is expensive. */
export function judgePrice(price: number, prices: number[]): PriceVerdict | null {
  const sorted = trimOutliers(prices.filter((p) => Number.isFinite(p) && p > 0).sort((a, b) => a - b));
  if (sorted.length === 0) return null;
  const cheaper = sorted.filter((p) => p < price).length;
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  const verdict: Verdict = price < q1 ? "billig" : price > q3 ? "dyr" : "fair";
  return { verdict, cheaperThanPct: Math.round((cheaper / sorted.length) * 100) };
}
