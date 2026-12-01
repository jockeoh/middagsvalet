import { db } from "./db";
import {
  localDay,
  quantity,
  stores,
  type Offer,
  type Unit,
} from "@middagsvalet/shared";

const base = "https://matkollen.nu";
type Json = Record<string, unknown>;
const ore = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n > 0
    ? Math.round(n * 100)
    : null;
function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value))
    return false;
  const date = new Date(value);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}
export function readOffers(
  data: { product?: Json; currentPrices?: Json[] },
  id: number,
): Offer[] {
  const p = data.product;
  if (!p || p.id !== id || !Array.isArray(data.currentPrices))
    throw new Error("Ogiltigt källsvar");
  if (
    /hygien|skönhet|blommor|hushållsartiklar|djurmat|tandvård/i.test(
      String(p.category),
    )
  )
    return [];
  return data.currentPrices.flatMap((r) => {
    const store = stores.find(
      (s) => s.chain === r.chain && s.id === String(r.storeId),
    );
    if (
      !store ||
      r.isOnline !== false ||
      !ore(r.price) ||
      !isDay(r.date)
    )
      return [];
    const name = String(r.name ?? p.name ?? "").trim(),
      brand = String(p.brand ?? "");
    const size = String(r.size ?? p.size ?? "")
      .trim()
      .toLowerCase();
    const parsed = size.match(
      /^(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|hg|l|dl|cl|ml|st)(?:yck)?$/i,
    );
    const pack = parsed
      ? quantity({
          name,
          amount: Number(parsed[1] ?? 1) * Number(parsed[2].replace(",", ".")),
          unit: parsed[3],
        })
      : null;
    const terms = String(r.offerText ?? "").trim();
    const bundleClause =
      /(\d+)\s*(?:st\s*)?för\s*(\d+(?:[.,]\d{1,2})?)\s*(?:kr)?/i;
    const limitClause = /max\s*(\d+)\s*(?:st|förp)\s*(?:per köp|\/köp)?/i;
    const priceClause = /(\d+(?:[.,]\d{1,2})?)\s*(?:kr\s*\/\s*st|kr|:-)/i;
    const multi = terms.match(bundleClause);
    const limit = terms.match(limitClause);
    const withoutBundle = terms.replace(bundleClause, "");
    const explicitPrice = withoutBundle.match(priceClause);
    const member = /medlem|klubbpris|willys plus|stammis/i.test(terms);
    const deal = r.isOffer === 1 || r.isOffer === true;
    // Consume only the price and limit levels this model can represent.
    const residue = withoutBundle
      .replace(/välj\s*&\s*blanda!?/gi, "")
      .replace(priceClause, "")
      .replace(/medlemspris|klubbpris|willys plus|stammispris/gi, "")
      .replace(limitClause, "")
      .replace(/[\s().,!:-]+/g, "");
    const count = multi ? Number(multi[1]) : 1;
    const price = multi
      ? Math.round(Number(multi[2].replace(",", ".")) * 100)
      : ore(r.price)!;
    const stated = explicitPrice
      ? Math.round(Number(explicitPrice[1].replace(",", ".")) * 100)
      : null;
    const regular = deal ? ore(r.regularPrice) : ore(r.price);
    const conflictingPrice =
      stated !== null && stated !== Math.round(price / count) &&
      !(multi && stated === regular);
    return [
      {
        store: store.id,
        chain: store.chain,
        name,
        brand,
        pack: pack?.amount ?? 0,
        unit: (pack?.unit ?? "st") as Unit,
        regular,
        price,
        bundle: count,
        limit: limit ? Number(limit[1]) : null,
        member,
        deal,
        terms,
        uncertain:
          !pack ||
          !!residue ||
          conflictingPrice ||
          count < 1 ||
          price <= 0 ||
          (deal && (!terms || !isDay(r.validTo))),
        day: r.date,
        until: String(r.validTo ?? ""),
        source: base + "/produkt/" + id,
      },
    ];
  });
}
const rowCache = () =>
  db
    .prepare("SELECT offers,fetched FROM local_prices ORDER BY fetched DESC")
    .all() as { offers: string; fetched: string }[];
let pending: Promise<void> | undefined;
let attempted = 0;
let failures = 0;
async function get(path: string) {
  const r = await fetch(base + path, {
    signal: AbortSignal.timeout(11000),
    headers: {
      "User-Agent": "Middagsvalet/1.0 (Karlskrona local grocery planner)",
    },
  });
  if (!r.ok) throw new Error("Källan svarade " + r.status);
  return r;
}
async function pool<T>(rows: T[], job: (t: T) => Promise<void>) {
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(4, rows.length) }, async () => {
      while (index < rows.length) {
        const item = rows[index++];
        try {
          await job(item);
        } catch {
          failures++;
        }
      }
    }),
  );
}
async function refresh() {
  failures = 0;
  const ids = new Set([83028]);
  await pool(stores, async (s) => {
    const html = await (await get("/butik/" + s.chain + "/" + s.id)).text();
    const rows = [
      ...html.matchAll(/href="\/produkt\/(\d+)[^"]*"[^>]*>([^<]*)/g),
    ];
    if (!rows.length) throw new Error("Källans format ändrat");
    const food = rows.filter((m) =>
      /potatis|broccoli|tomat|köttbull|färs|pasta|spagetti|linser|ris\b|ägg|morot|mjölk|ostbricka|kyckling|apelsin|havre|bönor/i.test(
        m[2],
      ),
    );
    for (const m of [...food.slice(0, 5), ...rows.slice(0, 2)])
      ids.add(Number(m[1]));
  });
  // Common dinner ingredients are discovered via product search, never via a national minimum price.
  await pool(
    [
      "spaghetti",
      "röda linser",
      "krossade tomater",
      "potatis",
      "morötter",
      "ägg",
    ],
    async (term) => {
      const data = await (
        await get("/products/search?q=" + encodeURIComponent(term) + "&limit=2")
      ).json();
      const rows = Array.isArray(data) ? data : (data.products ?? data.results);
      if (!Array.isArray(rows)) throw new Error("Okänt söksvar");
      for (const p of rows.slice(0, 2))
        if (Number.isSafeInteger(p.id)) ids.add(p.id);
    },
  );
  const put = db.prepare(
    "INSERT INTO local_prices VALUES (?,?,?) ON CONFLICT(productId) DO UPDATE SET fetched=excluded.fetched,offers=excluded.offers",
  );
  await pool([...ids].slice(0, 48), async (id) => {
    const data = await (await get("/products/" + id)).json();
    put.run(id, new Date().toISOString(), JSON.stringify(readOffers(data, id)));
  });
}
export function localOffers() {
  const cached = rowCache();
  const newest = cached[0]?.fetched;
  if (
    !pending &&
    Date.now() - attempted > 600_000 &&
    (!newest || Date.now() - Date.parse(newest) > 6 * 3600000 || failures > 0)
  ) {
    attempted = Date.now();
    pending = refresh()
      .catch(() => {
        failures++;
      })
      .finally(() => {
        pending = undefined;
      });
  }
  return {
    offers: cached
      .flatMap((row) => JSON.parse(row.offers) as Offer[])
      .filter(
        (o) =>
          o.day >=
          new Date(Date.now() - 14 * 86400000).toISOString().slice(0, 10),
      ),
    fetched: newest ?? null,
    refreshing: !!pending,
    failed: failures > 0,
    day: localDay(),
  };
}
