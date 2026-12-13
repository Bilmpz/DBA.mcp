import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { HtmlFetcher } from "../src/dba/client.js";
import { addWatch, checkWatches, listWatches, removeWatch, storePath } from "../src/watch.js";
import { DOCS, METADATA, dehydratedState, pageWithScript } from "./fixtures.js";

let home: string;
let docs: unknown[] = DOCS.slice(0, 2);
const fetcher: HtmlFetcher = async () => pageWithScript(JSON.stringify(dehydratedState(docs, METADATA)));

before(async () => {
  home = await mkdtemp(join(tmpdir(), "dba-mcp-test-"));
  process.env.DBA_MCP_HOME = home;
});
after(async () => {
  await rm(home, { recursive: true, force: true });
});

test("saves a watch, finds new ads once, and deletes it again", async () => {
  const saved = await addWatch("  ladcykel   under 8000 ", { query: "ladcykel", priceMax: 20000 }, fetcher);
  assert.deepEqual(saved, { name: "ladcykel under 8000", baseline: 2 });
  assert.equal(storePath(), join(home, "watches.json"));

  assert.deepEqual((await checkWatches(undefined, fetcher)).map((c) => c.newListings.length), [0]);

  docs = DOCS;
  const [check] = await checkWatches("ladcykel under 8000", fetcher);
  assert.deepEqual(check?.newListings.map((l) => l.id), ["26300001"]);
  assert.deepEqual((await checkWatches(undefined, fetcher)).map((c) => c.newListings.length), [0]);

  const stored = JSON.parse(await readFile(storePath(), "utf8")) as { watches: Record<string, { seenIds: string[] }> };
  assert.deepEqual(stored.watches["ladcykel under 8000"]?.seenIds, ["26300001", "26212052", "25795347"]);
  assert.ok(!JSON.stringify(stored).includes("Nihola"), "only ids are stored, not the ads");

  assert.deepEqual((await listWatches()).map((w) => w.name), ["ladcykel under 8000"]);
  assert.equal(await removeWatch("ladcykel under 8000"), true);
  assert.equal(await removeWatch("ladcykel under 8000"), false);
  await assert.rejects(checkWatches("findes ikke", fetcher));
});
