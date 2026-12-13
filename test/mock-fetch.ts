/**
 * Preloaded into the server process by server.test.ts (node --import). Replaces fetch with pages
 * shaped like dba.dk's, so the tools can be exercised end to end without a network.
 */
import { DOCS, ITEM_HTML, METADATA, dehydratedState, pageWithScript } from "./fixtures.js";

const html = (body: string): Response => new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

globalThis.fetch = async (input: string | URL | Request): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname !== "www.dba.dk") return new Response("unexpected host", { status: 500 });
  if (url.pathname === "/recommerce/forsale/item/26212052") return html(ITEM_HTML);
  if (url.pathname !== "/recommerce/forsale/search") return new Response("not found", { status: 404 });
  if (url.searchParams.get("q") === "blokeret") return new Response("forbidden", { status: 403 });

  const docs = url.searchParams.get("published") === "1" ? DOCS.slice(2) : DOCS;
  return html(pageWithScript(JSON.stringify(dehydratedState(docs, { ...METADATA, paging: { current: 1, last: 1 } }))));
};
