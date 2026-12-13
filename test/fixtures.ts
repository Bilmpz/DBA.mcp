/** Rows shaped like the ones DBA embeds in its search page. */
export const DOCS = [
  {
    type: "bap",
    id: "26212052",
    ad_id: 26212052,
    heading: "Ladcykel Nihola",
    location: "Hundested",
    image: { url: "https://images.example/nihola.jpg" },
    flags: ["private"],
    timestamp: 1765620000000,
    coordinates: { lat: 55.966, lon: 11.85 },
    canonical_url: "https://www.dba.dk/recommerce/forsale/item/26212052",
    price: { amount: 2000, currency_code: "DKK", price_unit: "kr." },
    trade_type: "Til salg",
    labels: [{ id: "fiks_faerdig", text: "Fiks færdig", type: "PRIMARY" }],
    brand: "Nihola",
  },
  {
    type: "bap",
    ad_id: 25795347,
    heading: "Nihola family El-ladcykel",
    location: "Veksø Sjælland",
    timestamp: 1760340000000,
    coordinates: { lat: 55.75, lon: 12.24 },
    canonical_url: "/recommerce/forsale/item/25795347",
    price: { amount: 12500, currency_code: "DKK" },
    trade_type: "Til salg",
    organisation_name: "Cykelhandleren ApS",
  },
  {
    type: "bap",
    ad_id: 26300001,
    heading: "Brugt ladcykel sælges",
    location: "Fredericia",
    timestamp: 1765625000000,
    canonical_url: "https://www.dba.dk/recommerce/forsale/item/26300001",
    price: { amount: 5000, currency_code: "DKK" },
    trade_type: "Til salg",
    flags: ["private"],
  },
];

export const METADATA = {
  result_size: { match_count: 1287, group_count: 1287 },
  paging: { param: "page", current: 1, last: 25 },
};

export function dehydratedState(docs: unknown[] = DOCS, metadata: unknown = METADATA): unknown {
  return {
    mutations: [],
    queries: [
      { queryKey: ["user"], state: { data: { loggedIn: false } } },
      { queryKey: ["search", "ladcykel"], state: { data: { docs, metadata } } },
    ],
  };
}

export function pageWithScript(body: string, type = "application/json"): string {
  return `<!doctype html><html><head><title>DBA</title></head><body><div id="app"></div><script type="${type}" data-state>${body}</script></body></html>`;
}

export const base64 = (value: unknown): string => Buffer.from(JSON.stringify(value), "utf8").toString("base64");

const PRODUCT = {
  "@context": "https://schema.org",
  "@type": "Product",
  name: "Ladcykel Nihola",
  description: "Velholdt.",
  image: ["https://images.example/1.jpg"],
  itemCondition: "https://schema.org/UsedCondition",
  brand: { name: "Nihola" },
  offers: { "@type": "Offer", price: "2000", priceCurrency: "DKK" },
};

const ITEM_STATE = {
  ad: {
    ad_id: 26212052,
    heading: "Ladcykel Nihola",
    location: { postalCode: "3390", postalName: "Hundested" },
    extras: [{ label: "Stand", value: "Brugt - men i god stand" }],
    seller: { name: "Skal ikke med" },
  },
  other: { ad_id: 99999999, heading: "Anden annonce", description: "Forkert annonce" },
};

/** An ad page: public facts as JSON-LD, the rest in the page state, next to an unrelated ad. */
export const ITEM_HTML = `<html><head><meta property="og:image" content="https://images.example/og.jpg"></head><body><script type="application/ld+json">${JSON.stringify(PRODUCT)}</script><script type="application/json">${JSON.stringify(ITEM_STATE)}</script></body></html>`;
