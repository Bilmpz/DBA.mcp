#!/usr/bin/env node
/**
 * Live check against dba.dk. Run with `npm run smoke -- "ladcykel"`.
 * Makes about seven requests, spaced out by the client's rate limit.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { DbaError, fetchHtml, USER_AGENT } from "./dba/client.js";
import { DBA_ORIGIN, ITEM_PATH, extractScripts, parseItemHtml, parseSearchHtml } from "./dba/parse.js";
import { buildSearchUrl, SERVER_FILTERS } from "./dba/search.js";
import { formatListing } from "./format.js";
import { haversineKm } from "./geo.js";
import { quantile } from "./price.js";
import type { SearchPage, SearchParams } from "./types.js";

const query = process.argv[2] ?? "ladcykel";
const COPENHAGEN = { lat: 55.6761, lon: 12.5683, radiusKm: 20 };

async function dump(name: string, html: string): Promise<void> {
  await mkdir(".debug", { recursive: true });
  await writeFile(`.debug/${name}`, html, "utf8");
  console.log(`  rå HTML gemt i .debug/${name}`);
}

async function page(params: SearchParams): Promise<{ parsed: SearchPage; html: string; url: URL }> {
  const url = buildSearchUrl(params);
  const html = await fetchHtml(url);
  return { parsed: parseSearchHtml(html), html, url };
}

type Verdict = "virker" | "ignoreres" | "fejler" | "uafklaret";
const verdicts: Record<string, Verdict> = {};

async function probe(name: string, params: SearchParams, judge: (parsed: SearchPage) => Verdict): Promise<void> {
  try {
    const { parsed, url } = await page(params);
    verdicts[name] = judge(parsed);
    console.log(`  ${name}: ${verdicts[name]} · ${parsed.listings.length} annoncer · i alt ${parsed.totalMatches ?? "?"} · ${url.search}`);
  } catch (error) {
    verdicts[name] = "fejler";
    console.log(`  ${name}: fejler · ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log(`dba-mcp røgtest · søgning "${query}" · ${USER_AGENT}\n`);

console.log("1. Grundsøgning");
const base = await page({ query }).catch((error: unknown) => {
  const status = error instanceof DbaError ? error.status : undefined;
  console.log(`  ${error instanceof Error ? error.message : String(error)}`);
  if (status === 403 || status === 429) {
    console.log("\nRESULTAT: BLOKERET — DBA afviser forespørgslen. Stop her; blokeringen skal ikke omgås.");
    process.exit(3);
  }
  console.log("\nRESULTAT: FEJL — dba.dk kunne ikke hentes.");
  process.exit(1);
});
const scripts = extractScripts(base.html);
console.log(`  ${base.url}`);
console.log(`  ${base.html.length} tegn · ${scripts.length} script-blokke (${scripts.filter((s) => s.type === "application/json").length} application/json)`);
console.log(`  læst med: ${base.parsed.strategy} · ${base.parsed.listings.length} annoncer · i alt ${base.parsed.totalMatches ?? "?"} · sidste side ${base.parsed.lastPage ?? "?"}`);
base.parsed.listings.slice(0, 3).forEach((listing, i) => console.log(`  ${formatListing(listing, i + 1).replace(/\n\s+/g, " · ")}`));

const listings = base.parsed.listings;
const withPrice = listings.filter((l) => l.priceKr !== null).length;
const withCoords = listings.filter((l) => l.lat !== null).length;
const withDate = listings.filter((l) => l.publishedAt !== null).length;
const withSeller = listings.filter((l) => l.sellerType !== null).length;
console.log(`  felter: pris ${withPrice}/${listings.length} · koordinater ${withCoords}/${listings.length} · dato ${withDate}/${listings.length} · sælgertype ${withSeller}/${listings.length}`);

if (base.parsed.strategy !== "hydration" || listings.length === 0) {
  await dump("search.html", base.html);
  console.log("\nRESULTAT: FEJL — søgesiden kunne ikke læses fuldt ud. Se .debug/search.html og ret src/dba/parse.ts.");
  process.exit(1);
}

console.log("\n2. Filtre sendt til DBA (alle filtre anvendes også lokalt)");
const baseTotal = base.parsed.totalMatches;
const fewer = (parsed: SearchPage): boolean => parsed.totalMatches !== null && baseTotal !== null && parsed.totalMatches < baseTotal;
const prices = listings.map((l) => l.priceKr).filter((p): p is number => p !== null && p > 0).sort((a, b) => a - b);
const priceMax = Math.max(1, Math.round(quantile(prices, 0.25)));

await probe("price", { query, priceMax }, (parsed) => {
  if (parsed.listings.length === 0) return "uafklaret";
  return parsed.listings.every((l) => l.priceKr === null || l.priceKr <= priceMax) ? "virker" : "ignoreres";
});
await probe("geo", { query, near: COPENHAGEN }, (parsed) => {
  const located = parsed.listings.filter((l) => l.lat !== null && l.lon !== null);
  if (located.length === 0) return fewer(parsed) ? "virker" : "uafklaret";
  const inside = located.filter((l) => haversineKm(COPENHAGEN.lat, COPENHAGEN.lon, l.lat as number, l.lon as number) <= COPENHAGEN.radiusKm * 1.5);
  return inside.length >= located.length * 0.9 ? "virker" : "ignoreres";
});
await probe("privateOnly", { query, privateOnly: true }, (parsed) => (fewer(parsed) ? "virker" : "uafklaret"));
await probe("newToday", { query, newToday: true }, (parsed) => (fewer(parsed) ? "virker" : "uafklaret"));

console.log("\n3. Enkelt annonce");
const first = listings[0];
let detailOk = false;
if (first) {
  try {
    const html = await fetchHtml(new URL(`${ITEM_PATH}${first.id}`, DBA_ORIGIN));
    const detail = parseItemHtml(html, first.id);
    detailOk = detail.title !== null && detail.description !== null;
    console.log(`  ${detail.url}`);
    console.log(`  titel: ${detail.title ?? "MANGLER"} · pris: ${detail.priceKr ?? "MANGLER"} · beskrivelse: ${detail.description ? `${detail.description.length} tegn` : "MANGLER"}`);
    console.log(`  sted: ${detail.location ?? "mangler"} · stand: ${detail.condition ?? "mangler"} · billeder: ${detail.images.length} · detaljer: ${Object.keys(detail.attributes).length}`);
    if (!detailOk) await dump("item.html", html);
  } catch (error) {
    console.log(`  fejler · ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log("\nOpsummering");
for (const [name, enabled] of Object.entries(SERVER_FILTERS)) {
  const verdict = verdicts[name] ?? "ikke testet";
  const advice = verdict === "fejler" || verdict === "ignoreres" ? " → sæt til false i SERVER_FILTERS" : "";
  console.log(`  SERVER_FILTERS.${name} = ${enabled} · ${verdict}${advice}`);
}
console.log(`  annonce-detaljer: ${detailOk ? "virker" : "mangler felter — se .debug/item.html og ret parseItemHtml"}`);
const failed = Object.values(verdicts).includes("fejler") || !detailOk;
console.log(`\nRESULTAT: ${failed ? "DELVIS — søgning virker, men se punkterne ovenfor" : "OK"}`);
process.exit(failed ? 2 : 0);
