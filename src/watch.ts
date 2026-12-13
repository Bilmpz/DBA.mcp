import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { runSearch } from "./dba/search.js";
import type { HtmlFetcher } from "./dba/client.js";
import type { Listing, SearchParams } from "./types.js";

const MAX_SEEN_IDS = 2000;
const MAX_NAME_LENGTH = 60;

export interface Watch {
  params: SearchParams;
  createdAt: string;
  lastCheckedAt: string;
  /** Only ad ids are stored, never the ads themselves. */
  seenIds: string[];
}

interface Store {
  version: 1;
  watches: Record<string, Watch>;
}

export function storePath(): string {
  return join(process.env.DBA_MCP_HOME ?? join(homedir(), ".dba-mcp"), "watches.json");
}

export function normaliseName(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, " ").slice(0, MAX_NAME_LENGTH);
  if (!cleaned) throw new Error("Overvågningen skal have et navn.");
  return cleaned;
}

async function load(): Promise<Store> {
  try {
    const parsed = JSON.parse(await readFile(storePath(), "utf8")) as Partial<Store>;
    return { version: 1, watches: parsed.watches ?? {} };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, watches: {} };
    throw new Error(`Kunne ikke læse ${storePath()}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function save(store: Store): Promise<void> {
  const path = storePath();
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  await rename(temporary, path);
}

/** A watch looks at today's new ads as well as the normal first page, since results are not sorted by date. */
async function currentListings(params: SearchParams, fetcher?: HtmlFetcher): Promise<Listing[]> {
  const base: SearchParams = { ...params, sort: "newest", limit: 60, pages: 1 };
  const byId = new Map<string, Listing>();
  for (const variant of [{ ...base, newToday: true }, base]) {
    const result = await runSearch(variant, fetcher);
    for (const listing of result.listings) if (!byId.has(listing.id)) byId.set(listing.id, listing);
  }
  return [...byId.values()];
}

export async function addWatch(name: string, params: SearchParams, fetcher?: HtmlFetcher): Promise<{ name: string; baseline: number }> {
  const key = normaliseName(name);
  const listings = await currentListings(params, fetcher);
  const store = await load();
  const now = new Date().toISOString();
  store.watches[key] = { params, createdAt: now, lastCheckedAt: now, seenIds: listings.map((l) => l.id).slice(0, MAX_SEEN_IDS) };
  await save(store);
  return { name: key, baseline: listings.length };
}

export async function listWatches(): Promise<Array<{ name: string } & Watch>> {
  const store = await load();
  return Object.entries(store.watches).map(([name, watch]) => ({ name, ...watch }));
}

export async function removeWatch(name: string): Promise<boolean> {
  const key = normaliseName(name);
  const store = await load();
  if (!(key in store.watches)) return false;
  delete store.watches[key];
  await save(store);
  return true;
}

export interface WatchCheck {
  name: string;
  params: SearchParams;
  previousCheckAt: string;
  newListings: Listing[];
}

/** Checks one watch, or all of them, and remembers what has now been seen. */
export async function checkWatches(name?: string, fetcher?: HtmlFetcher): Promise<WatchCheck[]> {
  const store = await load();
  const keys = name === undefined ? Object.keys(store.watches) : [normaliseName(name)];
  const checks: WatchCheck[] = [];
  for (const key of keys) {
    const watch = store.watches[key];
    if (!watch) throw new Error(`Der findes ingen overvågning med navnet "${key}".`);
    const seen = new Set(watch.seenIds);
    const listings = await currentListings(watch.params, fetcher);
    const newListings = listings.filter((listing) => !seen.has(listing.id));
    checks.push({ name: key, params: watch.params, previousCheckAt: watch.lastCheckedAt, newListings });
    watch.seenIds = [...newListings.map((l) => l.id), ...watch.seenIds].slice(0, MAX_SEEN_IDS);
    watch.lastCheckedAt = new Date().toISOString();
  }
  if (checks.length > 0) await save(store);
  return checks;
}
