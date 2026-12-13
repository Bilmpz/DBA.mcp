import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAge, formatKr } from "../src/format.js";
import { judgePrice, priceStats, quantile, trimOutliers } from "../src/price.js";

const PRICES = [1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 45000];

test("computes quantiles with interpolation", () => {
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(quantile([10, 20, 30], 0.25), 15);
  assert.ok(Number.isNaN(quantile([], 0.5)));
});

test("drops outliers but leaves small samples alone", () => {
  assert.deepEqual(trimOutliers(PRICES), PRICES.slice(0, 10));
  assert.deepEqual(trimOutliers([100, 200, 90000]), [100, 200, 90000]);
});

test("summarises asking prices", () => {
  assert.deepEqual(priceStats(PRICES), { count: 11, used: 10, min: 1500, q1: 2625, median: 3750, q3: 4875, max: 6000 });
  assert.equal(priceStats([0, Number.NaN]), null);
});

test("judges a price against the comparable ads", () => {
  assert.deepEqual(judgePrice(2000, PRICES), { verdict: "billig", cheaperThanPct: 10 });
  assert.deepEqual(judgePrice(3800, PRICES), { verdict: "fair", cheaperThanPct: 50 });
  assert.deepEqual(judgePrice(5800, PRICES), { verdict: "dyr", cheaperThanPct: 90 });
  assert.equal(judgePrice(100, []), null);
});

test("formats prices and ages in Danish", () => {
  assert.equal(formatKr(12500), "12.500 kr.");
  assert.equal(formatKr(null), "pris ikke oplyst");
  const now = Date.parse("2026-12-13T12:00:00Z");
  assert.equal(formatAge("2026-12-13T11:19:00Z", now), "41 min. siden");
  assert.equal(formatAge("2026-12-13T09:00:00Z", now), "3 t. siden");
  assert.equal(formatAge("2026-12-12T10:00:00Z", now), "1 dag siden");
  assert.equal(formatAge("2026-12-01T12:00:00Z", now), "12 dage siden");
  assert.equal(formatAge(null, now), null);
});
