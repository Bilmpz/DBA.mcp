import type { PriceStats, PriceVerdict } from "./price.js";
import type { Listing, ListingDetail, SearchParams, SearchResult } from "./types.js";

const number = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 0 });
const date = new Intl.DateTimeFormat("da-DK", { day: "numeric", month: "short", year: "numeric" });

export function formatKr(price: number | null): string {
  return price === null ? "pris ikke oplyst" : `${number.format(price)} kr.`;
}

export function formatAge(iso: string | null, now: number = Date.now()): string | null {
  if (!iso) return null;
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return null;
  const minutes = Math.max(0, Math.round((now - then) / 60_000));
  if (minutes < 60) return `${minutes} min. siden`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} t. siden`;
  const days = Math.round(hours / 24);
  if (days < 31) return `${days} ${days === 1 ? "dag" : "dage"} siden`;
  return date.format(new Date(then));
}

export function describeParams(params: SearchParams): string {
  const parts = [`"${params.query}"`];
  if (params.priceMin !== undefined) parts.push(`min. ${formatKr(params.priceMin)}`);
  if (params.priceMax !== undefined) parts.push(`maks. ${formatKr(params.priceMax)}`);
  if (params.near) parts.push(`inden for ${number.format(params.near.radiusKm)} km`);
  if (params.privateOnly) parts.push("kun private sælgere");
  if (params.category) parts.push(`kategori ${params.category}`);
  if (params.titleMustInclude?.length) parts.push(`titel indeholder: ${params.titleMustInclude.join(", ")}`);
  return parts.join(" · ");
}

export function formatListing(listing: Listing, index: number): string {
  const facts = [formatKr(listing.priceKr)];
  if (listing.location) facts.push(listing.location);
  if (listing.distanceKm != null) facts.push(`${number.format(listing.distanceKm)} km væk`);
  const age = formatAge(listing.publishedAt);
  if (age) facts.push(age);
  if (listing.sellerType) facts.push(listing.sellerType);
  if (listing.tradeType && !/til salg/i.test(listing.tradeType)) facts.push(listing.tradeType.toLowerCase());
  return `${index}. ${listing.title} — ${facts.join(" · ")}\n   ${listing.url}`;
}

function parseNotes(result: Pick<SearchResult, "strategy" | "semanticOnly" | "fetchedCount">): string[] {
  const notes: string[] = [];
  if (result.semanticOnly) notes.push("DBA fandt ingen præcise match på søgeteksten.");
  if (result.strategy === "links") notes.push("Bemærk: siden kunne kun læses delvist, så priser og steder mangler.");
  if (result.strategy === "none" && result.fetchedCount === 0 && !result.semanticOnly) {
    notes.push("Ingen annoncer kunne læses. Enten er der ingen, eller også har DBA ændret sideformatet.");
  }
  return notes;
}

export function formatSearchResult(result: SearchResult): string {
  const lines = [`DBA-søgning: ${describeParams(result.params)}`];
  const counts: string[] = [];
  if (result.totalMatches !== null) counts.push(`${number.format(result.totalMatches)} annoncer hos DBA`);
  counts.push(`${result.fetchedCount} hentet (${result.pagesFetched} side${result.pagesFetched === 1 ? "" : "r"}${result.lastPage ? ` af ${result.lastPage}` : ""})`);
  counts.push(`${result.matchedCount} matcher filtrene`);
  counts.push(`viser ${result.listings.length}`);
  lines.push(counts.join(" · "), "");
  result.listings.forEach((listing, i) => lines.push(formatListing(listing, i + 1)));
  if (result.listings.length === 0) lines.push("Ingen annoncer matcher.");
  const notes = parseNotes(result);
  if (notes.length > 0) lines.push("", ...notes);
  return lines.join("\n");
}

const VERDICT_TEXT: Record<PriceVerdict["verdict"], string> = {
  billig: "billig — under den nedre kvartil",
  fair: "fair — i det midterste prisfelt",
  dyr: "dyr — over den øvre kvartil",
};

export function formatPriceCheck(
  result: SearchResult,
  stats: PriceStats | null,
  price: number | undefined,
  verdict: PriceVerdict | null,
  cheapest: Listing[],
): string {
  const lines = [`Prisvurdering: ${describeParams(result.params)}`];
  if (!stats) {
    lines.push("Ingen sammenlignelige annoncer med pris blev fundet, så prisen kan ikke vurderes.", ...parseNotes(result));
    return lines.join("\n");
  }
  const dropped = stats.count - stats.used;
  lines.push(
    `Grundlag: ${stats.used} sammenlignelige annoncer${dropped > 0 ? ` (${dropped} yderpunkter frasorteret)` : ""} · ${result.fetchedCount} hentet over ${result.pagesFetched} side${result.pagesFetched === 1 ? "" : "r"}`,
    `Udbudspriser: laveste ${formatKr(stats.min)} · nedre kvartil ${formatKr(stats.q1)} · median ${formatKr(stats.median)} · øvre kvartil ${formatKr(stats.q3)} · højeste ${formatKr(stats.max)}`,
  );
  if (price !== undefined && verdict) {
    lines.push(`Din pris ${formatKr(price)}: ${VERDICT_TEXT[verdict.verdict]} (dyrere end ${verdict.cheaperThanPct} % af annoncerne)`);
  }
  if (stats.used < 5) lines.push("Forbehold: under 5 annoncer er for lidt til en sikker vurdering.");
  if (cheapest.length > 0) {
    lines.push("", "Billigste sammenlignelige:");
    cheapest.forEach((listing, i) => lines.push(formatListing(listing, i + 1)));
  }
  lines.push("", "Tallene er udbudspriser, ikke salgspriser, og stand og model varierer mellem annoncerne.");
  return lines.join("\n");
}

export function formatDetail(detail: ListingDetail): string {
  const lines = [detail.title ?? `Annonce ${detail.id}`];
  const facts = [`Pris: ${formatKr(detail.priceKr)}`];
  if (detail.condition) facts.push(`Stand: ${detail.condition}`);
  if (detail.brand) facts.push(`Mærke: ${detail.brand}`);
  lines.push(facts.join(" · "));
  if (detail.location) lines.push(`Sted: ${detail.location}`);
  const age = formatAge(detail.publishedAt);
  if (age) lines.push(`Oprettet: ${age}`);
  lines.push(`Link: ${detail.url}`);
  if (detail.description) lines.push("", "Beskrivelse:", detail.description);
  const attributes = Object.entries(detail.attributes);
  if (attributes.length > 0) lines.push("", `Detaljer: ${attributes.map(([key, value]) => `${key}: ${value}`).join(" · ")}`);
  if (detail.images.length > 0) lines.push("", `Billeder: ${detail.images.length} (første: ${detail.images[0]})`);
  if (!detail.title && !detail.description) lines.push("", "Annoncens indhold kunne ikke læses. Åbn linket for at se den.");
  return lines.join("\n");
}
