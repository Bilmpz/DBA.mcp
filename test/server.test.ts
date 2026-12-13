import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverPath = fileURLToPath(new URL("../src/index.js", import.meta.url));
const mockFetch = new URL("./mock-fetch.js", import.meta.url).href;

let client: Client;
let home: string;

async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const result = (await client.callTool({ name, arguments: args })) as { content?: { text?: string }[]; isError?: boolean };
  return { text: (result.content ?? []).map((part) => part.text ?? "").join("\n"), isError: result.isError === true };
}

// The server runs as its own process, exactly as an MCP client starts it, with fetch replaced by canned pages.
before(async () => {
  home = await mkdtemp(join(tmpdir(), "dba-mcp-server-"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    env: { ...(process.env as Record<string, string>), DBA_MCP_HOME: home, NODE_OPTIONS: `--import ${mockFetch}` },
    stderr: "ignore",
  });
  client = new Client({ name: "dba-mcp-test", version: "0.0.0" });
  await client.connect(transport);
});
after(async () => {
  await client.close();
  await rm(home, { recursive: true, force: true });
});

test("lists its seven tools", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    ["check_watches", "get_listing", "list_watches", "price_check", "remove_watch", "search_listings", "watch_search"],
  );
  const search = tools.find((tool) => tool.name === "search_listings");
  assert.deepEqual(search?.inputSchema.required, ["query"]);
  assert.ok(Object.keys(search?.inputSchema.properties ?? {}).includes("near_lat"));
});

test("turns bad input into a readable error without asking DBA", async () => {
  assert.equal((await call("get_listing", { listing: "https://example.com/1234567" })).isError, true);
  const halfPosition = await call("search_listings", { query: "ladcykel", near_lat: 55.9 });
  assert.equal(halfPosition.isError, true);
  assert.match(halfPosition.text, /near_lat og near_lon/);
});

test("search_listings filters, sorts and shows distance", async () => {
  const { text, isError } = await call("search_listings", { query: "ladcykel", near_lat: 55.966, near_lon: 11.85, radius_km: 50, sort: "price_desc" });
  assert.equal(isError, false, text);
  assert.match(text, /^DBA-søgning: "ladcykel" · inden for 50 km\n1\.287 annoncer hos DBA · 3 hentet \(1 side af 1\) · 3 matcher filtrene · viser 3\n/);
  assert.match(text, /1\. Nihola family El-ladcykel — 12\.500 kr\. · Veksø Sjælland · 34 km væk · .+ · forhandler\n   https:\/\/www\.dba\.dk\/recommerce\/forsale\/item\/25795347/);
  assert.ok(text.indexOf("Brugt ladcykel sælges") < text.indexOf("Ladcykel Nihola —"), "5.000 kr. comes before 2.000 kr.");

  const cheap = await call("search_listings", { query: "ladcykel", price_max: 3000, private_only: true });
  assert.match(cheap.text, /viser 1\n\n1\. Ladcykel Nihola — 2\.000 kr\. · Hundested · .+ · privat/);
});

test("price_check places a price among comparable ads", async () => {
  const { text, isError } = await call("price_check", { query: "ladcykel", price: 9000 });
  assert.equal(isError, false, text);
  assert.match(text, /Grundlag: 3 sammenlignelige annoncer · 3 hentet over 1 side/);
  assert.match(text, /Udbudspriser: laveste 2\.000 kr\. · nedre kvartil 3\.500 kr\. · median 5\.000 kr\. · øvre kvartil 8\.750 kr\. · højeste 12\.500 kr\./);
  assert.match(text, /Din pris 9\.000 kr\.: dyr — over den øvre kvartil \(dyrere end 67 % af annoncerne\)/);
  assert.match(text, /under 5 annoncer er for lidt/);

  const strict = await call("price_check", { query: "nihola ladcykel" });
  assert.match(strict.text, /titel indeholder: nihola, ladcykel\nGrundlag: 2 sammenlignelige annoncer/);
});

test("get_listing reads one ad and leaves the seller out", async () => {
  const { text, isError } = await call("get_listing", { listing: "https://www.dba.dk/recommerce/forsale/item/26212052" });
  assert.equal(isError, false, text);
  assert.match(text, /^Ladcykel Nihola\nPris: 2\.000 kr\. · Stand: brugt · Mærke: Nihola\nSted: 3390 Hundested\nLink: https:\/\/www\.dba\.dk\/recommerce\/forsale\/item\/26212052\n\nBeskrivelse:\nVelholdt\.\n\nDetaljer: Stand: Brugt - men i god stand\n\nBilleder: 2 /);
  assert.ok(!text.includes("Skal ikke med"));
  const missing = await call("get_listing", { listing: "12345678" });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /HTTP 404/);
});

test("watches can be saved, checked, listed and removed", async () => {
  assert.equal((await call("list_watches")).text, "Der er ingen gemte overvågninger.");
  assert.match((await call("check_watches")).text, /ingen gemte overvågninger/);

  const saved = await call("watch_search", { name: "ladcykel billig", query: "ladcykel", price_max: 6000 });
  assert.match(saved.text, /Overvågningen "ladcykel billig" er gemt: "ladcykel" · maks\. 6\.000 kr\.\n2 nuværende annoncer/);
  assert.match((await call("list_watches")).text, /^ladcykel billig — "ladcykel" · maks\. 6\.000 kr\. · sidst tjekket 0 min\. siden$/);
  assert.match((await call("check_watches", { name: "ladcykel billig" })).text, /Ingen nye annoncer\./);

  assert.match((await call("remove_watch", { name: "ladcykel billig" })).text, /er slettet/);
  assert.match((await call("remove_watch", { name: "ladcykel billig" })).text, /findes ingen/);
  assert.equal((await call("check_watches", { name: "ladcykel billig" })).isError, true);
});

test("says so plainly when DBA turns the request away", async () => {
  const blocked = await call("search_listings", { query: "blokeret" });
  assert.equal(blocked.isError, true);
  assert.match(blocked.text, /DBA afviste forespørgslen \(HTTP 403\).+omgå blokeringer/);
});
