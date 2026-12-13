import assert from "node:assert/strict";
import { test } from "node:test";
import { assertAllowed, type HtmlFetcher } from "../src/dba/client.js";
import { parseSearchHtml } from "../src/dba/parse.js";
import { applyFilters, buildSearchUrl, runSearch, sortListings } from "../src/dba/search.js";
import { DOCS, METADATA, dehydratedState, pageWithScript } from "./fixtures.js";

const listings = parseSearchHtml(pageWithScript(JSON.stringify(dehydratedState()))).listings;
const HUNDESTED = { lat: 55.966, lon: 11.85 };

test("builds a public search URL without a sort parameter", () => {
  const url = buildSearchUrl({ query: " ladcykel ", priceMin: 1000, priceMax: 8000, near: { ...HUNDESTED, radiusKm: 30 }, privateOnly: true, newToday: true, category: "0.69", sort: "price_asc" }, 2);
  assert.equal(url.origin + url.pathname, "https://www.dba.dk/recommerce/forsale/search");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    q: "ladcykel",
    price_from: "1000",
    price_to: "8000",
    category: "0.69",
    lat: "55.96600",
    lon: "11.85000",
    radius: "30000",
    dealer_segment: "1",
    published: "1",
    page: "2",
  });
  assert.doesNotThrow(() => assertAllowed(url));
});

test("only allows public marketplace pages on dba.dk", () => {
  assert.throws(() => assertAllowed(new URL("https://example.com/recommerce/forsale/search?q=x")));
  assert.throws(() => assertAllowed(new URL("https://www.dba.dk/mobility/search/car?q=volvo")));
  assert.throws(() => assertAllowed(new URL("https://www.dba.dk/profile/ads?userId=1")));
  assert.throws(() => assertAllowed(new URL("https://www.dba.dk/recommerce/forsale/search?q=x&sort=PRICE_ASC")));
});

test("filters locally on price, distance, seller and title", () => {
  const ids = (params: Parameters<typeof applyFilters>[1]): string[] => applyFilters(listings, params).map((l) => l.id);
  assert.deepEqual(ids({ query: "x", priceMax: 5000 }), ["26212052", "26300001"]);
  assert.deepEqual(ids({ query: "x", priceMin: 5000 }), ["25795347", "26300001"]);
  assert.deepEqual(ids({ query: "x", privateOnly: true }), ["26212052", "26300001"]);
  assert.deepEqual(ids({ query: "x", titleMustInclude: ["NIHOLA"] }), ["26212052", "25795347"]);
  // Veksø is about 35 km from Hundested; the ad without coordinates is kept.
  assert.deepEqual(ids({ query: "x", near: { ...HUNDESTED, radiusKm: 10 } }), ["26212052", "26300001"]);
  const veksoe = applyFilters(listings, { query: "x", near: { ...HUNDESTED, radiusKm: 100 } })[1];
  assert.ok(veksoe?.distanceKm != null && veksoe.distanceKm > 25 && veksoe.distanceKm < 45);
});

test("sorts locally and puts unknown values last", () => {
  const order = (sort: Parameters<typeof sortListings>[1]): string[] =>
    sortListings(applyFilters(listings, { query: "x", near: { ...HUNDESTED, radiusKm: 500 } }), sort).map((l) => l.id);
  assert.deepEqual(order("price_asc"), ["26212052", "26300001", "25795347"]);
  assert.deepEqual(order("price_desc"), ["25795347", "26300001", "26212052"]);
  assert.deepEqual(order("newest"), ["26300001", "26212052", "25795347"]);
  assert.deepEqual(order("nearest"), ["26212052", "25795347", "26300001"]);
  assert.deepEqual(order("relevance"), ["26212052", "25795347", "26300001"]);
});

test("reads several pages, removes duplicates and stops at the last page", async () => {
  const requested: string[] = [];
  const extra = { ad_id: 27000001, heading: "Ladcykel Bullitt", price: { amount: 9000 }, canonical_url: "/recommerce/forsale/item/27000001" };
  const fetcher: HtmlFetcher = async (url) => {
    requested.push(url.search);
    const page = Number(url.searchParams.get("page") ?? "1");
    const docs = page === 1 ? DOCS : [DOCS[0], extra];
    return pageWithScript(JSON.stringify(dehydratedState(docs, { ...METADATA, paging: { current: page, last: 2 } })));
  };
  const result = await runSearch({ query: "ladcykel", pages: 3, limit: 2, sort: "price_desc" }, fetcher);
  assert.deepEqual(requested, ["?q=ladcykel", "?q=ladcykel&page=2"]);
  assert.equal(result.pagesFetched, 2);
  assert.equal(result.fetchedCount, 4);
  assert.equal(result.matchedCount, 4);
  assert.equal(result.totalMatches, 1287);
  assert.deepEqual(result.listings.map((l) => l.id), ["25795347", "27000001"]);
  assert.equal(result.allMatched.length, 4);
});

test("rejects an empty query before any request is made", async () => {
  await assert.rejects(runSearch({ query: "   " }, async () => assert.fail("no request expected")));
});
