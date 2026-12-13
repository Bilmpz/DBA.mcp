#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { fetchHtml } from "./dba/client.js";
import { ITEM_PATH, DBA_ORIGIN, parseItemHtml, parseListingId } from "./dba/parse.js";
import { DEFAULT_LIMIT, MAX_LIMIT, MAX_PAGES, runSearch } from "./dba/search.js";
import { describeParams, formatAge, formatDetail, formatListing, formatPriceCheck, formatSearchResult } from "./format.js";
import { judgePrice, priceStats } from "./price.js";
import type { SearchParams } from "./types.js";
import { VERSION } from "./version.js";
import { addWatch, checkWatches, listWatches, removeWatch } from "./watch.js";

const DEFAULT_RADIUS_KM = 25;

const searchShape = {
  query: z.string().min(1).max(120).describe("What to search for, in Danish. Example: 'ladcykel' or 'Weber gasgrill'."),
  price_min: z.number().int().min(0).optional().describe("Lowest price in DKK."),
  price_max: z.number().int().min(0).optional().describe("Highest price in DKK."),
  near_lat: z
    .number()
    .min(54)
    .max(58)
    .optional()
    .describe("Latitude of the place the user wants to buy near. Use the approximate coordinates of the town or postal code they mention."),
  near_lon: z.number().min(7.5).max(15.5).optional().describe("Longitude belonging to near_lat."),
  radius_km: z.number().min(1).max(400).optional().describe(`Radius around near_lat/near_lon in km. Default ${DEFAULT_RADIUS_KM}.`),
  private_only: z.boolean().optional().describe("Leave out ads from dealers."),
  category: z
    .string()
    .regex(/^\d+(\.\d+)*$/)
    .optional()
    .describe("DBA category id as seen in a dba.dk search URL, e.g. '0.69'. Leave out unless the user gave one."),
  title_must_include: z
    .array(z.string().min(1).max(40))
    .max(5)
    .optional()
    .describe("Words that must all appear in the ad title. Useful for weeding out accessories."),
};

type SearchArgs = z.infer<z.ZodObject<typeof searchShape>>;

function toParams(args: SearchArgs): SearchParams {
  if ((args.near_lat === undefined) !== (args.near_lon === undefined)) {
    throw new Error("near_lat og near_lon skal angives sammen.");
  }
  if (args.price_min !== undefined && args.price_max !== undefined && args.price_min > args.price_max) {
    throw new Error("price_min må ikke være højere end price_max.");
  }
  return {
    query: args.query,
    priceMin: args.price_min,
    priceMax: args.price_max,
    near:
      args.near_lat !== undefined && args.near_lon !== undefined
        ? { lat: args.near_lat, lon: args.near_lon, radiusKm: args.radius_km ?? DEFAULT_RADIUS_KM }
        : undefined,
    privateOnly: args.private_only,
    category: args.category,
    titleMustInclude: args.title_must_include,
  };
}

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

async function respond(work: () => Promise<string>): Promise<ToolResult> {
  try {
    return { content: [{ type: "text", text: await work() }] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text", text: `Fejl: ${message}` }], isError: true };
  }
}

const queryWords = (query: string): string[] =>
  query
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length >= 2)
    .slice(0, 5);

const NOT_FOR_SALE = /købes|søges|gives væk|bortgives|byttes/i;

const server = new McpServer({ name: "dba-mcp", version: VERSION });

server.registerTool(
  "search_listings",
  {
    title: "Søg på DBA",
    description:
      "Search dba.dk (Denmark's largest marketplace for used goods) for items for sale. Returns title, price, place, distance, age and link for each ad. Results come from DBA's public search page.",
    inputSchema: {
      ...searchShape,
      sort: z
        .enum(["relevance", "price_asc", "price_desc", "newest", "nearest"])
        .optional()
        .describe("Order of the results. 'nearest' needs near_lat/near_lon. Default: relevance."),
      limit: z.number().int().min(1).max(MAX_LIMIT).optional().describe(`How many ads to return. Default ${DEFAULT_LIMIT}.`),
      pages: z
        .number()
        .int()
        .min(1)
        .max(MAX_PAGES)
        .optional()
        .describe(`How many result pages (about 50 ads each) to read before filtering and sorting. Default 1, max ${MAX_PAGES}.`),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  ({ sort, limit, pages, ...args }) =>
    respond(async () => formatSearchResult(await runSearch({ ...toParams(args), sort, limit, pages }))),
);

server.registerTool(
  "get_listing",
  {
    title: "Hent en DBA-annonce",
    description: "Read one dba.dk ad: description, price, condition, place and image links. Takes the ad id or its dba.dk URL.",
    inputSchema: {
      listing: z.string().min(4).max(300).describe("Ad id (digits) or the full dba.dk ad URL."),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  ({ listing }) =>
    respond(async () => {
      const id = parseListingId(listing);
      if (!id) throw new Error("Angiv et annonce-id eller et link til en annonce på dba.dk.");
      const html = await fetchHtml(new URL(`${ITEM_PATH}${id}`, DBA_ORIGIN));
      return formatDetail(parseItemHtml(html, id));
    }),
);

server.registerTool(
  "price_check",
  {
    title: "Er prisen fair?",
    description:
      "Judge whether a price is fair by comparing it with the asking prices of similar ads on dba.dk. Returns lowest, quartiles, median and highest, where the given price falls, and the cheapest comparable ads. Use a specific query (brand and model) for a meaningful comparison.",
    inputSchema: {
      ...searchShape,
      price: z.number().int().min(1).optional().describe("The price in DKK to judge. Leave out to just see the price level."),
      match_title: z
        .boolean()
        .optional()
        .describe("Only compare with ads whose title contains every word of the query. Default true."),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  ({ price, match_title, ...args }) =>
    respond(async () => {
      const params = toParams(args);
      if (match_title !== false) {
        params.titleMustInclude = [...new Set([...(params.titleMustInclude ?? []), ...queryWords(params.query)])];
      }
      const result = await runSearch({ ...params, sort: "price_asc", pages: MAX_PAGES, limit: MAX_LIMIT });
      const comparable = result.allMatched.filter(
        (listing) => listing.priceKr !== null && listing.priceKr > 0 && !NOT_FOR_SALE.test(listing.tradeType ?? ""),
      );
      const prices = comparable.map((listing) => listing.priceKr as number);
      const stats = priceStats(prices);
      const verdict = price !== undefined ? judgePrice(price, prices) : null;
      const cheapest = stats ? comparable.filter((listing) => (listing.priceKr as number) >= stats.min).slice(0, 5) : [];
      return formatPriceCheck(result, stats, price, verdict, cheapest);
    }),
);

server.registerTool(
  "watch_search",
  {
    title: "Overvåg en søgning",
    description:
      "Save a dba.dk search under a name so new ads can be found later with check_watches. The ads that match right now become the baseline. Nothing runs in the background: the search is only repeated when check_watches is called.",
    inputSchema: {
      name: z.string().min(1).max(60).describe("Short name for the watch, e.g. 'ladcykel under 8000'."),
      ...searchShape,
    },
    annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: true },
  },
  ({ name, ...args }) =>
    respond(async () => {
      const params = toParams(args);
      const saved = await addWatch(name, params);
      return `Overvågningen "${saved.name}" er gemt: ${describeParams(params)}\n${saved.baseline} nuværende annoncer er registreret som set. Brug check_watches for at se nye.`;
    }),
);

server.registerTool(
  "check_watches",
  {
    title: "Se nye annoncer",
    description: "Run the saved searches again and list ads that have appeared since the last check. Give a name to check one watch, or leave it out to check all.",
    inputSchema: {
      name: z.string().min(1).max(60).optional().describe("Name of one watch. Leave out to check all."),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
  },
  ({ name }) =>
    respond(async () => {
      const checks = await checkWatches(name);
      if (checks.length === 0) return "Der er ingen gemte overvågninger. Opret en med watch_search.";
      return checks
        .map((check) => {
          const header = `${check.name} — ${describeParams(check.params)} (sidst tjekket ${formatAge(check.previousCheckAt) ?? "ukendt"})`;
          if (check.newListings.length === 0) return `${header}\nIngen nye annoncer.`;
          const lines = check.newListings.map((listing, i) => formatListing(listing, i + 1));
          return `${header}\n${check.newListings.length} nye:\n${lines.join("\n")}`;
        })
        .join("\n\n");
    }),
);

server.registerTool(
  "list_watches",
  {
    title: "Vis overvågninger",
    description: "List the saved dba.dk searches.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  () =>
    respond(async () => {
      const watches = await listWatches();
      if (watches.length === 0) return "Der er ingen gemte overvågninger.";
      return watches
        .map((watch) => `${watch.name} — ${describeParams(watch.params)} · sidst tjekket ${formatAge(watch.lastCheckedAt) ?? "ukendt"}`)
        .join("\n");
    }),
);

server.registerTool(
  "remove_watch",
  {
    title: "Slet en overvågning",
    description: "Delete a saved dba.dk search by name.",
    inputSchema: {
      name: z.string().min(1).max(60).describe("Name of the watch to delete."),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  },
  ({ name }) =>
    respond(async () =>
      (await removeWatch(name)) ? `Overvågningen "${name.trim()}" er slettet.` : `Der findes ingen overvågning med navnet "${name.trim()}".`,
    ),
);

await server.connect(new StdioServerTransport());
console.error(`dba-mcp ${VERSION} kører (stdio).`);
