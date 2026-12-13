import { isValidCoordinate } from "../geo.js";
import type { Listing, ListingDetail, SearchPage, SellerType } from "../types.js";

export const DBA_ORIGIN = "https://www.dba.dk";
export const ITEM_PATH = "/recommerce/forsale/item/";

type Json = Record<string, unknown>;

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const TYPE_RE = /\btype\s*=\s*["']?([^"'\s>]+)/i;
const ITEM_ID_RE = /\/recommerce\/forsale\/item\/(\d+)/;
const WALK_BUDGET = 400_000;
const MAX_DECODE_DEPTH = 4;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  aelig: "æ", AElig: "Æ", oslash: "ø", Oslash: "Ø", aring: "å", Aring: "Å", eacute: "é", ouml: "ö", auml: "ä", uuml: "ü",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body.startsWith("#")) {
      const code = /^#x/i.test(body) ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

export function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const cleaned = value.replace(/[^\d,.-]/g, "");
    if (!/\d/.test(cleaned)) return null;
    // Danish notation: "12.500" or "12.500,50". A dot followed by exactly three digits is a thousands separator.
    const normalised = /,\d{1,2}$/.test(cleaned)
      ? cleaned.replace(/\./g, "").replace(",", ".")
      : cleaned.replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
    const parsed = Number(normalised);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function extractScripts(html: string): { type: string | null; body: string }[] {
  const scripts: { type: string | null; body: string }[] = [];
  for (const match of html.matchAll(SCRIPT_RE)) {
    const type = TYPE_RE.exec(match[1] ?? "")?.[1]?.toLowerCase() ?? null;
    scripts.push({ type, body: match[2] ?? "" });
  }
  return scripts;
}

function looksBase64(text: string): boolean {
  return text.length >= 64 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(text);
}

/**
 * Turns an embedded payload into a JS value. DBA has shipped its page state as plain JSON, as an
 * entity-escaped string and as base64, so every layer is tried in turn.
 */
export function decodePayload(raw: string, depth = 0): unknown {
  if (depth > MAX_DECODE_DEPTH) return undefined;
  const text = raw.trim();
  if (!text) return undefined;

  const first = text[0];
  if (first === "{" || first === "[" || first === '"') {
    for (const candidate of [text, decodeEntities(text)]) {
      try {
        const parsed: unknown = JSON.parse(candidate);
        return typeof parsed === "string" ? decodePayload(parsed, depth + 1) : parsed;
      } catch {
        // try the next representation
      }
    }
  }
  if (/^%(7B|5B)/i.test(text)) {
    try {
      return decodePayload(decodeURIComponent(text), depth + 1);
    } catch {
      return undefined;
    }
  }
  const compact = text.replace(/\s+/g, "");
  if (looksBase64(compact)) {
    const decoded = Buffer.from(compact.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    if (decoded && decoded !== text) return decodePayload(decoded, depth + 1);
  }
  return undefined;
}

/** Depth-first walk over every object in a decoded payload, unpacking nested encoded strings. */
export function* walkObjects(root: unknown): Generator<Json> {
  const stack: unknown[] = [root];
  let visited = 0;
  while (stack.length > 0 && visited++ < WALK_BUDGET) {
    const current = stack.pop();
    if (typeof current === "string") {
      if (current.length >= 200) {
        const decoded = decodePayload(current, 1);
        if (typeof decoded === "object" && decoded !== null) stack.push(decoded);
      }
      continue;
    }
    if (Array.isArray(current)) {
      for (const value of current) {
        if (typeof value === "object" ? value !== null : typeof value === "string") stack.push(value);
      }
      continue;
    }
    if (isObject(current)) {
      yield current;
      for (const value of Object.values(current)) {
        if (typeof value === "object" ? value !== null : typeof value === "string") stack.push(value);
      }
    }
  }
}

function idFromDoc(doc: Json): string | null {
  const direct = asString(doc.ad_id) ?? asString(doc.id) ?? asString(doc.adId);
  if (direct && /^\d+$/.test(direct)) return direct;
  const url = asString(doc.canonical_url) ?? asString(doc.url) ?? asString(doc["@id"]);
  return url ? (ITEM_ID_RE.exec(url)?.[1] ?? null) : null;
}

function titleFromDoc(doc: Json): string | null {
  return asString(doc.heading) ?? asString(doc.title) ?? asString(doc.name);
}

function looksLikeListing(value: unknown): value is Json {
  return isObject(value) && titleFromDoc(value) !== null && idFromDoc(value) !== null;
}

function toIso(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    if (/^\d{10,13}$/.test(value.trim())) return toIso(Number(value));
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

function priceFromDoc(doc: Json): number | null {
  const price = doc.price;
  if (isObject(price)) return asNumber(price.amount) ?? asNumber(price.value) ?? asNumber(price.price);
  if (price !== undefined) return asNumber(price);
  const offers = Array.isArray(doc.offers) ? doc.offers[0] : doc.offers;
  return isObject(offers) ? asNumber(offers.price) ?? asNumber(offers.lowPrice) : null;
}

function locationFromDoc(doc: Json): string | null {
  const location = doc.location;
  if (isObject(location)) {
    const parts = [asString(location.postalCode), asString(location.postalName) ?? asString(location.city) ?? asString(location.name)];
    const joined = parts.filter(Boolean).join(" ");
    return joined || null;
  }
  return asString(location);
}

function coordinatesFromDoc(doc: Json): { lat: number | null; lon: number | null } {
  for (const source of [doc.coordinates, doc.location, doc.geo, doc.position]) {
    if (!isObject(source)) continue;
    const lat = asNumber(source.lat ?? source.latitude);
    const lon = asNumber(source.lon ?? source.lng ?? source.longitude);
    if (isValidCoordinate(lat, lon)) return { lat, lon };
  }
  return { lat: null, lon: null };
}

function sellerFromDoc(doc: Json): SellerType | null {
  const flags = Array.isArray(doc.flags) ? doc.flags.map((f) => String(f).toLowerCase()) : [];
  const segment = (asString(doc.dealer_segment) ?? asString(doc.seller_type) ?? "").toLowerCase();
  if (flags.includes("private") || segment.includes("privat") || segment === "1") return "privat";
  if (flags.includes("retailer") || flags.includes("dealer") || segment.includes("forhandler") || segment === "3") {
    return "forhandler";
  }
  return asString(doc.organisation_name) ? "forhandler" : null;
}

function imageFromDoc(doc: Json): string | null {
  const image = doc.image;
  if (isObject(image)) return asString(image.url) ?? asString(image.contentUrl);
  if (Array.isArray(image)) return asString(image[0]);
  if (typeof image === "string") return asString(image);
  return Array.isArray(doc.image_urls) ? asString(doc.image_urls[0]) : null;
}

export function itemUrl(id: string): string {
  return `${DBA_ORIGIN}${ITEM_PATH}${id}`;
}

export function normalizeDoc(doc: Json): Listing | null {
  const id = idFromDoc(doc);
  const title = titleFromDoc(doc);
  if (!id || !title) return null;
  const { lat, lon } = coordinatesFromDoc(doc);
  const labels = Array.isArray(doc.labels)
    ? doc.labels
        .map((label) => (isObject(label) ? asString(label.text) ?? asString(label.id) : asString(label)))
        .filter((label): label is string => label !== null)
    : [];
  const brand = isObject(doc.brand) ? asString(doc.brand.name) : asString(doc.brand);
  return {
    id,
    title,
    priceKr: priceFromDoc(doc),
    location: locationFromDoc(doc),
    lat,
    lon,
    publishedAt: toIso(doc.timestamp ?? doc.published ?? doc.datePosted),
    url: itemUrl(id),
    imageUrl: imageFromDoc(doc),
    tradeType: asString(doc.trade_type),
    sellerType: sellerFromDoc(doc),
    brand,
    labels,
  };
}

function uniqueById(listings: Listing[]): Listing[] {
  const seen = new Set<string>();
  return listings.filter((listing) => (seen.has(listing.id) ? false : (seen.add(listing.id), true)));
}

interface Candidate {
  docs: Json[];
  metadata: Json | null;
  score: number;
}

function findCandidate(root: unknown): Candidate | null {
  let best: Candidate | null = null;
  for (const node of walkObjects(root)) {
    for (const [key, value] of Object.entries(node)) {
      if (!Array.isArray(value) || value.length === 0) continue;
      const docs = value.filter(looksLikeListing);
      if (docs.length === 0) continue;
      // An array literally called "docs" is the search result; other arrays (recommendations,
      // "recently viewed") only win when no such array exists.
      const score = docs.length + (key === "docs" ? 10_000 : 0);
      if (!best || score > best.score) {
        best = { docs, metadata: isObject(node.metadata) ? node.metadata : null, score };
      }
    }
  }
  return best;
}

function readMetadata(metadata: Json | null): Pick<SearchPage, "totalMatches" | "page" | "lastPage" | "semanticOnly"> {
  if (!metadata) return { totalMatches: null, page: null, lastPage: null, semanticOnly: false };
  const resultSize = isObject(metadata.result_size) ? metadata.result_size : metadata;
  const paging = isObject(metadata.paging) ? metadata.paging : {};
  return {
    totalMatches: asNumber(resultSize.match_count),
    page: asNumber(paging.current),
    lastPage: asNumber(paging.last),
    semanticOnly: asString(metadata.source)?.toLowerCase() === "semantic",
  };
}

function parseJsonLd(html: string): Listing[] {
  const listings: Listing[] = [];
  for (const script of extractScripts(html)) {
    if (script.type !== "application/ld+json") continue;
    const payload = decodePayload(script.body);
    if (payload === undefined) continue;
    for (const node of walkObjects(payload)) {
      if (!Array.isArray(node.itemListElement)) continue;
      for (const element of node.itemListElement) {
        if (!isObject(element)) continue;
        const item = isObject(element.item) ? { ...element, ...element.item } : element;
        const listing = normalizeDoc(item);
        if (listing) listings.push(listing);
      }
    }
  }
  return uniqueById(listings);
}

function parseLinks(html: string): Listing[] {
  const listings: Listing[] = [];
  const anchorRe = /<a\b[^>]*href=["']([^"']*\/recommerce\/forsale\/item\/(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorRe)) {
    const id = match[2];
    const title = stripTags(match[3] ?? "");
    if (!id || !title) continue;
    const listing = normalizeDoc({ id, heading: title });
    if (listing) listings.push(listing);
  }
  return uniqueById(listings);
}

/** Reads the double-quoted string literal that starts at `from`, or returns null. Plain scanning, so size is no issue. */
function stringLiteralAt(text: string, from: number): string | null {
  if (text[from] !== '"') return null;
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === '"') return text.slice(from, i + 1);
  }
  return null;
}

/**
 * The data payloads a script block may carry. A JSON block is its own payload; an inline script
 * can hand its state to JSON.parse("…") or end in an assigned object literal, and both are picked up.
 */
export function payloadsOf(script: { type: string | null; body: string }): unknown[] {
  if (script.type === "application/ld+json") return [];
  const body = script.body.trim();
  if (!body) return [];
  const payloads: unknown[] = [];
  const add = (text: string): void => {
    const payload = decodePayload(text);
    if (payload !== undefined) payloads.push(payload);
  };
  if (script.type?.includes("json")) {
    add(body);
    return payloads;
  }

  const call = "JSON.parse(";
  for (let at = body.indexOf(call); at !== -1; at = body.indexOf(call, at + call.length)) {
    let from = at + call.length;
    while (body[from] === " " || body[from] === "\n") from++;
    const literal = stringLiteralAt(body, from);
    if (!literal) continue;
    try {
      add(JSON.parse(literal) as string);
    } catch {
      // a JavaScript string that is not also valid JSON; skip it
    }
  }
  if (body.endsWith("}") || body.endsWith("};")) {
    const assignment = body.search(/=\s*\{/);
    if (assignment !== -1) add(body.slice(body.indexOf("{", assignment), body.lastIndexOf("}") + 1));
  }
  return payloads;
}

/** Extracts the listings from a DBA search result page. */
export function parseSearchHtml(html: string): SearchPage {
  let best: Candidate | null = null;
  for (const script of extractScripts(html)) {
    for (const payload of payloadsOf(script)) {
      const candidate = findCandidate(payload);
      if (candidate && (!best || candidate.score > best.score)) best = candidate;
    }
  }
  if (best) {
    const listings = uniqueById(best.docs.map(normalizeDoc).filter((l): l is Listing => l !== null));
    const metadata = readMetadata(best.metadata);
    return {
      ...metadata,
      listings: metadata.semanticOnly || metadata.totalMatches === 0 ? [] : listings,
      strategy: "hydration",
    };
  }

  const fromJsonLd = parseJsonLd(html);
  if (fromJsonLd.length > 0) {
    return { listings: fromJsonLd, totalMatches: null, page: null, lastPage: null, strategy: "json-ld", semanticOnly: false };
  }
  const fromLinks = parseLinks(html);
  return {
    listings: fromLinks,
    totalMatches: null,
    page: null,
    lastPage: null,
    strategy: fromLinks.length > 0 ? "links" : "none",
    semanticOnly: false,
  };
}

function metaContent(html: string, property: string): string | null {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta\\b[^>]*(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']*)["']`, "i"),
    new RegExp(`<meta\\b[^>]*content=["']([^"']*)["'][^>]*(?:property|name)=["']${escaped}["']`, "i"),
  ];
  for (const pattern of patterns) {
    const value = pattern.exec(html)?.[1];
    if (value) return decodeEntities(value).trim() || null;
  }
  return null;
}

const SCHEMA_CONDITIONS: Record<string, string> = {
  NewCondition: "ny",
  UsedCondition: "brugt",
  RefurbishedCondition: "istandsat",
  DamagedCondition: "defekt",
};

/** schema.org spells condition as e.g. "https://schema.org/UsedCondition". */
function conditionFromSchema(value: unknown): string | null {
  const name = asString(value)?.replace(/^https?:\/\/schema\.org\//, "");
  return name ? (SCHEMA_CONDITIONS[name] ?? name) : null;
}

function hasType(node: Json, type: string): boolean {
  const value = node["@type"];
  return Array.isArray(value) ? value.includes(type) : value === type;
}

function collectImages(value: unknown, into: Set<string>): void {
  if (typeof value === "string" && /^https?:\/\//.test(value)) into.add(value);
  else if (Array.isArray(value)) for (const entry of value) collectImages(entry, into);
  else if (isObject(value)) collectImages(value.url ?? value.contentUrl ?? value.uri, into);
}

function readAttributes(value: unknown, into: Record<string, string>): void {
  if (!Array.isArray(value)) return;
  for (const entry of value) {
    if (!isObject(entry)) continue;
    const label = asString(entry.label) ?? asString(entry.name) ?? asString(entry.key);
    const raw = entry.value ?? entry.text ?? entry.values;
    const text = Array.isArray(raw) ? raw.map((v) => asString(v)).filter(Boolean).join(", ") : asString(raw);
    if (label && text && label.length <= 60 && text.length <= 200) into[label] = text;
  }
}

/** Extracts what is publicly shown on a single DBA ad. Deliberately skips the seller's name and profile. */
export function parseItemHtml(html: string, id: string): ListingDetail {
  const detail: ListingDetail = {
    id,
    url: itemUrl(id),
    title: null,
    description: null,
    priceKr: null,
    condition: null,
    brand: null,
    location: null,
    publishedAt: null,
    images: [],
    attributes: {},
  };
  const images = new Set<string>();

  for (const script of extractScripts(html)) {
    const isJsonLd = script.type === "application/ld+json";
    const jsonLd = isJsonLd ? decodePayload(script.body) : undefined;
    const payloads = isJsonLd ? (jsonLd === undefined ? [] : [jsonLd]) : payloadsOf(script);
    for (const node of payloads.flatMap((payload) => [...walkObjects(payload)])) {
      if (isJsonLd) {
        if (!hasType(node, "Product") && !hasType(node, "Offer")) continue;
        detail.title ??= asString(node.name);
        detail.description ??= asString(node.description);
        detail.priceKr ??= priceFromDoc(node);
        detail.condition ??= conditionFromSchema(node.itemCondition);
        detail.brand ??= isObject(node.brand) ? asString(node.brand.name) : asString(node.brand);
        collectImages(node.image, images);
        continue;
      }
      // Page state: only trust the object that describes this exact ad.
      if (idFromDoc(node) !== id) continue;
      detail.title ??= titleFromDoc(node);
      detail.description ??= asString(node.description);
      detail.priceKr ??= priceFromDoc(node);
      detail.location ??= locationFromDoc(node);
      detail.publishedAt ??= toIso(node.timestamp ?? node.published ?? node.edited);
      detail.condition ??= asString(node.condition);
      detail.brand ??= isObject(node.brand) ? asString(node.brand.name) : asString(node.brand);
      collectImages(node.images ?? node.image ?? node.image_urls, images);
      readAttributes(node.extras ?? node.attributes ?? node.specifications, detail.attributes);
    }
  }

  detail.title ??= metaContent(html, "og:title");
  detail.description ??= metaContent(html, "og:description") ?? metaContent(html, "description");
  detail.priceKr ??= asNumber(metaContent(html, "product:price:amount"));
  const ogImage = metaContent(html, "og:image");
  if (ogImage) images.add(ogImage);
  detail.images = [...images].slice(0, 12);
  return detail;
}

/** Accepts a bare ad id or a dba.dk ad URL and returns the numeric id. */
export function parseListingId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{4,12}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    if (!/(^|\.)dba\.dk$/i.test(url.hostname)) return null;
    return ITEM_ID_RE.exec(url.pathname)?.[1] ?? /^\/(\d{4,12})\/?$/.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}
