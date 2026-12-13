import { REPO_URL, VERSION } from "../version.js";
import { DBA_ORIGIN } from "./parse.js";

/** The server says who it is. If DBA turns it away, the right response is to stop, not to disguise it. */
export const USER_AGENT = `dba-mcp/${VERSION} (+${REPO_URL})`;

const MIN_INTERVAL_MS = 1500;
const CACHE_TTL_MS = 120_000;
const CACHE_MAX_ENTRIES = 50;
const TIMEOUT_MS = 15_000;

/**
 * The only part of dba.dk this server reads: the public marketplace search and ad pages.
 * robots.txt leaves these open; profiles, maps, messages and the vehicle section are never fetched.
 */
const ALLOWED_PREFIX = "/recommerce/forsale/";

export class DbaError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "DbaError";
  }
}

/** Throws unless the URL is a public dba.dk marketplace page that robots.txt leaves open. */
export function assertAllowed(url: URL): void {
  if (url.origin !== DBA_ORIGIN) throw new DbaError(`Kun ${DBA_ORIGIN} er tilladt, ikke ${url.origin}.`);
  if (!url.pathname.startsWith(ALLOWED_PREFIX)) throw new DbaError(`Stien ${url.pathname} hentes ikke af dba-mcp.`);
  if (url.searchParams.has("sort")) throw new DbaError("Sortering sker lokalt; robots.txt udelukker sort-parametre.");
}

export type HtmlFetcher = (url: URL) => Promise<string>;

const cache = new Map<string, { at: number; body: string }>();
let queue: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function explainStatus(status: number): string {
  if (status === 403 || status === 429) {
    return `DBA afviste forespørgslen (HTTP ${status}). Vent lidt og prøv igen — serveren forsøger ikke at omgå blokeringer.`;
  }
  if (status === 404) return "DBA kender ikke siden (HTTP 404). Annoncen kan være solgt eller slettet.";
  return `DBA svarede med HTTP ${status}.`;
}

async function request(url: URL): Promise<string> {
  const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await sleep(wait);
  lastRequestAt = Date.now();

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/xhtml+xml",
        "accept-language": "da-DK,da;q=0.9",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new DbaError(`Kunne ikke nå dba.dk (${reason}).`);
  }
  if (!response.ok) throw new DbaError(explainStatus(response.status), response.status);
  return response.text();
}

/**
 * Fetches one public DBA page. Requests run one at a time with a pause between them, and
 * identical requests within two minutes are answered from memory.
 */
export const fetchHtml: HtmlFetcher = async (url) => {
  assertAllowed(url);
  const key = url.toString();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.body;

  const pending = queue.then(() => request(url));
  queue = pending.catch(() => undefined);
  const body = await pending;

  cache.set(key, { at: Date.now(), body });
  if (cache.size > CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return body;
};
