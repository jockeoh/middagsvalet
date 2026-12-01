import test from "node:test";
import assert from "node:assert/strict";
import { packCost } from "@middagsvalet/shared";

process.env.MIDDAGSVALET_DB = ":memory:";
const { readOffers } = await import("../src/local-prices.ts");

function offers(offerText, extra = {}) {
  return readOffers(
    {
      product: { id: 42, name: "Basmatiris", size: "500 g" },
      currentPrices: [
        {
          chain: "willys",
          storeId: "2180",
          date: "2026-12-01",
          isOnline: false,
          isOffer: true,
          price: 25,
          regularPrice: 30,
          offerText,
          validTo: "2026-12-06",
          ...extra,
        },
      ],
    },
    42,
  );
}

test("flerköp och köpgräns kan räknas när de har en nivå var", () => {
  const [offer] = offers("Medlemspris 2 för 50 kr, max 2 st per köp");
  assert.equal(offer.uncertain, false);
  assert.equal(packCost(offer, 3, true), 8000);
  assert.equal(packCost(offer, 3, false), 9000);
  assert.equal(offers("25 kr/st")[0].uncertain, false);
  assert.equal(offers("2 för 50 kr (25 kr/st)")[0].uncertain, false);
});

test("flera prisnivåer eller köpgränser visas utan att prissätta kassen", () => {
  for (const terms of [
    "2 för 50, 3 för 60",
    "2 för 50 kr, max 4 st per köp, max 2 st",
    "25 kr/st, 20 kr/st",
    "20 kr/st",
    "2 för 50 kr, 20 kr/st",
  ]) {
    const [offer] = offers(terms);
    assert.equal(offer.terms, terms);
    assert.equal(offer.uncertain, true);
    assert.equal(packCost(offer, 3, true), null);
  }
});

test("ett ogiltigt datum kan inte göra ett erbjudande aktuellt", () => {
  assert.deepEqual(offers("2 för 50", { date: "2026-11-31" }), []);
  for (const validTo of ["tills vidare", "2026-12-32"]) {
    const [offer] = offers("2 för 50", { validTo });
    assert.equal(offer.uncertain, true);
    assert.equal(packCost(offer, 2, true), null);
  }
});
