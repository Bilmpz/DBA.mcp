import { haversineKm } from "../geo.js";
import type { Listing, ParseStrategy, SearchParams, SearchResult, SortOrder } from "../types.js";
import { fetchHtml, type HtmlFetcher } from "./client.js";
import { DBA_ORIGIN, parseSearchHtml } from "./parse.js";

export const SEARCH_PATH = "/recommerce/forsale/search";
export const MAX_PAGES = 3;
export const MAX_LIMIT = 60;
export const DEFAULT_LIMIT = 20;

/**
 * Filters that are also sent to DBA as URL parameters. Every filter is applied locally as well,
 * so switching one off here only means more rows are fetched before filtering.
 */
export const SERVER_FILTERS = {
  price: true,
  category: true,
  geo: true,
  privateOnly: true,
  newToday: true,
};

/** Builds the public search URL. Never adds a sort parameter: sorting happens locally. */
export function buildSearchUrl(params: SearchParams, page = 1): URL {
  const url = new URL(SEARCH_PATH, DBA_ORIGIN);
  url.searchParams.set("q", params.query.trim());
  if (SERVER_FILTERS.price) {
    if (params.priceMin !== undefined) url.searchParams.set("price_from", String(Math.round(params.priceMin)));
    if (params.priceMax !== undefined) url.searchParams.set("price_to", String(Math.round(params.priceMax)));
  }
  if (SERVER_FILTERS.category && params.category) url.searchParams.set("category", params.category);
  if (SERVER_FILTERS.geo && params.near) {
    url.searchParams.set("lat", params.near.lat.toFixed(5));
    url.searchParams.set("lon", params.near.lon.toFixed(5));
    url.searchParams.set("radius", String(Math.round(params.near.radiusKm * 1000)));
  }
  if (SERVER_FILTERS.privateOnly && params.privateOnly) url.searchParams.set("dealer_segment", "1");
  if (SERVER_FILTERS.newToday && params.newToday) url.searchParams.set("published", "1");
  if (page > 1) url.searchParams.set("page", String(page));
  return url;
}

const normalise = (text: string): string => text.toLocaleLowerCase("da-DK");

/** Applies every filter locally, so results are right even if DBA ignores a URL parameter. */
export function applyFilters(listings: Listing[], params: SearchParams): Listing[] {
  const words = (params.titleMustInclude ?? []).map(normalise).filter(Boolean);
  return listings
    .map((listing) => {
      const distanceKm =
        params.near && listing.lat !== null && listing.lon !== null
          ? haversineKm(params.near.lat, params.near.lon, listing.lat, listing.lon)
          : null;
      return { ...listing, distanceKm };
    })
    .filter((listing) => {
      if (params.priceMin !== undefined && (listing.priceKr === null || listing.priceKr < params.priceMin)) return false;
      if (params.priceMax !== undefined && (listing.priceKr === null || listing.priceKr > params.priceMax)) return false;
      // Ads without coordinates are kept rather than silently dropped; their distance is shown as unknown.
      if (params.near && listing.distanceKm !== null && listing.distanceKm > params.near.radiusKm) return false;
      if (params.privateOnly && listing.sellerType === "forhandler") return false;
      if (words.length > 0) {
        const title = normalise(listing.title);
        if (!words.every((word) => title.includes(word))) return false;
      }
      return true;
    });
}

const byNullableNumber =
  (pick: (listing: Listing) => number | null | undefined, direction: 1 | -1) =>
  (a: Listing, b: Listing): number => {
    const left = pick(a);
    const right = pick(b);
    if (left == null && right == null) return 0;
    if (left == null) return 1;
    if (right == null) return -1;
    return (left - right) * direction;
  };

export function sortListings(listings: Listing[], sort: SortOrder = "relevance"): Listing[] {
  const copy = [...listings];
  switch (sort) {
    case "price_asc":
      return copy.sort(byNullableNumber((l) => l.priceKr, 1));
    case "price_desc":
      return copy.sort(byNullableNumber((l) => l.priceKr, -1));
    case "newest":
      return copy.sort(byNullableNumber((l) => (l.publishedAt ? Date.parse(l.publishedAt) : null), -1));
    case "nearest":
      return copy.sort(byNullableNumber((l) => l.distanceKm, 1));
    default:
      return copy;
  }
}

const clamp = (value: number | undefined, fallback: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, Math.round(value ?? fallback)));

/** Runs a search: fetches up to `pages` result pages, then filters, sorts and trims locally. */
export async function runSearch(params: SearchParams, fetcher: HtmlFetcher = fetchHtml): Promise<SearchResult> {
  const query = params.query.trim();
  if (!query) throw new Error("Søgeteksten må ikke være tom.");
  const pages = clamp(params.pages, 1, 1, MAX_PAGES);
  const limit = clamp(params.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);

  const byId = new Map<string, Listing>();
  let totalMatches: number | null = null;
  let lastPage: number | null = null;
  let pagesFetched = 0;
  let strategy: ParseStrategy = "none";
  let semanticOnly = false;

  for (let page = 1; page <= pages; page++) {
    const parsed = parseSearchHtml(await fetcher(buildSearchUrl({ ...params, query }, page)));
    pagesFetched++;
    if (page === 1) {
      totalMatches = parsed.totalMatches;
      lastPage = parsed.lastPage;
      strategy = parsed.strategy;
      semanticOnly = parsed.semanticOnly;
    }
    const before = byId.size;
    for (const listing of parsed.listings) if (!byId.has(listing.id)) byId.set(listing.id, listing);
    if (byId.size === before) break;
    if (lastPage !== null && page >= lastPage) break;
  }

  const fetched = [...byId.values()];
  const matched = sortListings(applyFilters(fetched, params), params.sort);
  return {
    params: { ...params, query, pages, limit },
    listings: matched.slice(0, limit),
    allMatched: matched,
    totalMatches,
    lastPage,
    pagesFetched,
    fetchedCount: fetched.length,
    matchedCount: matched.length,
    strategy,
    semanticOnly,
  };
}
