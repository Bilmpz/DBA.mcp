import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeDoc, parseItemHtml, parseListingId, parseSearchHtml } from "../src/dba/parse.js";
import { DOCS, ITEM_HTML, METADATA, base64, dehydratedState, pageWithScript } from "./fixtures.js";

test("reads listings and paging from plain JSON page state", () => {
  const page = parseSearchHtml(pageWithScript(JSON.stringify(dehydratedState())));
  assert.equal(page.strategy, "hydration");
  assert.equal(page.listings.length, 3);
  assert.equal(page.totalMatches, 1287);
  assert.equal(page.page, 1);
  assert.equal(page.lastPage, 25);

  const first = page.listings[0];
  assert.deepEqual(
    { id: first?.id, title: first?.title, priceKr: first?.priceKr, location: first?.location, sellerType: first?.sellerType },
    { id: "26212052", title: "Ladcykel Nihola", priceKr: 2000, location: "Hundested", sellerType: "privat" },
  );
  assert.equal(first?.url, "https://www.dba.dk/recommerce/forsale/item/26212052");
  assert.equal(first?.publishedAt, new Date(1765620000000).toISOString());
  assert.deepEqual(first?.labels, ["Fiks færdig"]);
  assert.equal(page.listings[1]?.sellerType, "forhandler");
  assert.equal(page.listings[2]?.lat, null);
});

test("reads base64-encoded page state", () => {
  const page = parseSearchHtml(pageWithScript(base64(dehydratedState())));
  assert.equal(page.strategy, "hydration");
  assert.equal(page.listings.length, 3);
  assert.equal(page.totalMatches, 1287);
});

test("reads page state that is nested as an encoded string", () => {
  const wrapped = JSON.stringify({ props: { dehydratedState: base64(dehydratedState()) } });
  assert.equal(parseSearchHtml(pageWithScript(wrapped)).listings.length, 3);
  const escaped = JSON.stringify(dehydratedState()).replace(/"/g, "&quot;");
  assert.equal(parseSearchHtml(pageWithScript(escaped)).listings.length, 3);
});

test("reads page state handed over by an inline script", () => {
  const literal = JSON.stringify(JSON.stringify(dehydratedState()));
  const viaParse = pageWithScript(`window.__state = JSON.parse(${literal});`, "text/javascript");
  assert.equal(parseSearchHtml(viaParse).listings.length, 3);
  const assigned = `<script>window.__state = ${JSON.stringify(dehydratedState())};</script>`;
  assert.equal(parseSearchHtml(assigned).totalMatches, 1287);
  assert.equal(parseSearchHtml("<script>console.log(JSON.parse(\"{}\")); var a = {b: 1};</script>").strategy, "none");
});

test("is not slowed down by large unrelated scripts", () => {
  const bundle = `<script>${"var a={b:1};function f(x){return x=x+1}".repeat(60_000)}</script>`;
  const started = Date.now();
  const page = parseSearchHtml(bundle + pageWithScript(JSON.stringify(dehydratedState())));
  assert.equal(page.listings.length, 3);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test("prefers the search result over other listing-like arrays", () => {
  const state = {
    recommendations: { items: [...DOCS, { ad_id: 1111111, heading: "Noget andet" }, { ad_id: 2222222, heading: "Mere andet" }] },
    search: { docs: DOCS.slice(0, 2), metadata: METADATA },
  };
  const page = parseSearchHtml(pageWithScript(JSON.stringify(state)));
  assert.equal(page.listings.length, 2);
  assert.equal(page.totalMatches, 1287);
});

test("returns nothing when DBA only has similar suggestions", () => {
  const state = dehydratedState(DOCS.slice(0, 1), { source: "semantic", result_size: { match_count: 0 }, paging: { current: 1, last: 1 } });
  const page = parseSearchHtml(pageWithScript(JSON.stringify(state)));
  assert.equal(page.semanticOnly, true);
  assert.equal(page.listings.length, 0);
});

test("falls back to JSON-LD, then to plain links", () => {
  const jsonLd = {
    "@type": "ItemList",
    itemListElement: [
      { "@type": "ListItem", position: 1, item: { "@type": "Product", name: "Ladcykel", url: "https://www.dba.dk/recommerce/forsale/item/123456", offers: { price: "4.500", priceCurrency: "DKK" } } },
    ],
  };
  const fromJsonLd = parseSearchHtml(pageWithScript(JSON.stringify(jsonLd), "application/ld+json"));
  assert.equal(fromJsonLd.strategy, "json-ld");
  assert.equal(fromJsonLd.listings[0]?.priceKr, 4500);

  const fromLinks = parseSearchHtml('<a class="x" href="/recommerce/forsale/item/987654"><h2>B&oslash;rnecykel &amp; l&#229;s</h2>&nbsp;</a>');
  assert.equal(fromLinks.strategy, "links");
  assert.deepEqual(fromLinks.listings.map((l) => [l.id, l.title, l.priceKr]), [["987654", "Børnecykel & lås", null]]);

  assert.equal(parseSearchHtml("<html><body>Ingen annoncer</body></html>").strategy, "none");
});

test("understands Danish price notation", () => {
  const price = (value: unknown): number | null | undefined => normalizeDoc({ ad_id: 1234567, heading: "x", price: value })?.priceKr;
  assert.equal(price("12.500 kr."), 12500);
  assert.equal(price("1.250,50"), 1250.5);
  assert.equal(price({ amount: 0 }), 0);
  assert.equal(price("Gives væk"), null);
});

test("reads a single ad from JSON-LD and page state", () => {
  const detail = parseItemHtml(ITEM_HTML, "26212052");
  assert.equal(detail.title, "Ladcykel Nihola");
  assert.equal(detail.description, "Velholdt.");
  assert.equal(detail.priceKr, 2000);
  assert.equal(detail.condition, "brugt");
  assert.equal(detail.brand, "Nihola");
  assert.equal(detail.location, "3390 Hundested");
  assert.deepEqual(detail.attributes, { Stand: "Brugt - men i god stand" });
  assert.deepEqual(detail.images, ["https://images.example/1.jpg", "https://images.example/og.jpg"]);
  assert.ok(!JSON.stringify(detail).includes("Skal ikke med"));
});

test("accepts ad ids and dba.dk links only", () => {
  assert.equal(parseListingId("26212052"), "26212052");
  assert.equal(parseListingId("https://www.dba.dk/recommerce/forsale/item/26212052?ci=1"), "26212052");
  assert.equal(parseListingId("https://www.dba.dk/24169526"), "24169526");
  assert.equal(parseListingId("https://example.com/recommerce/forsale/item/26212052"), null);
  assert.equal(parseListingId("ladcykel"), null);
});
