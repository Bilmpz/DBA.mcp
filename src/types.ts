export type SellerType = "privat" | "forhandler";

export interface Listing {
  id: string;
  title: string;
  priceKr: number | null;
  location: string | null;
  lat: number | null;
  lon: number | null;
  /** ISO 8601 timestamp for when the ad was published, if DBA exposes it. */
  publishedAt: string | null;
  url: string;
  imageUrl: string | null;
  tradeType: string | null;
  sellerType: SellerType | null;
  brand: string | null;
  labels: string[];
  /** Filled in by the search layer when the caller gave a position. */
  distanceKm?: number | null;
}

/** How the listings were found in the page. "links" is a degraded fallback without prices. */
export type ParseStrategy = "hydration" | "json-ld" | "links" | "none";

export interface SearchPage {
  listings: Listing[];
  totalMatches: number | null;
  page: number | null;
  lastPage: number | null;
  strategy: ParseStrategy;
  /** True when DBA had no real matches and only returned "similar" suggestions. */
  semanticOnly: boolean;
}

export interface ListingDetail {
  id: string;
  url: string;
  title: string | null;
  description: string | null;
  priceKr: number | null;
  condition: string | null;
  brand: string | null;
  location: string | null;
  publishedAt: string | null;
  images: string[];
  attributes: Record<string, string>;
}

export type SortOrder = "relevance" | "price_asc" | "price_desc" | "newest" | "nearest";

export interface SearchParams {
  query: string;
  priceMin?: number;
  priceMax?: number;
  near?: { lat: number; lon: number; radiusKm: number };
  privateOnly?: boolean;
  category?: string;
  newToday?: boolean;
  titleMustInclude?: string[];
  sort?: SortOrder;
  limit?: number;
  pages?: number;
}

export interface SearchResult {
  params: SearchParams;
  /** The matches the caller asked for (at most `limit`). */
  listings: Listing[];
  /** Every fetched ad that passed the filters, before `limit` was applied. */
  allMatched: Listing[];
  totalMatches: number | null;
  lastPage: number | null;
  pagesFetched: number;
  fetchedCount: number;
  matchedCount: number;
  strategy: ParseStrategy;
  semanticOnly: boolean;
}
