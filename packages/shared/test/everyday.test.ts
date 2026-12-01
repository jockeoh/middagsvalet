import { describe, expect, it } from "vitest";
import {
  anchor,
  basket,
  current,
  dinners,
  eachPrice,
  emptyDay,
  forecasts,
  keyOf,
  localDay,
  netNeeds,
  packCost,
  parseReceipt,
  plannedNeeds,
  quantity,
  shiftDay,
  shoppingHorizon,
  stockUp,
  type DailyState,
  type Dish,
  type Household,
  type Offer,
  type Receipt,
} from "../src";
const today = "2026-12-01";
const rice: Offer = {
  name: "Basmatiris",
  brand: "Garant EKO",
  unit: "g",
  pack: 500,
  store: "2180",
  chain: "willys",
  day: today,
  until: "2026-12-25",
  terms: "2 för 44",
  price: 4400,
  bundle: 2,
  regular: 2490,
  limit: null,
  member: false,
  deal: true,
  uncertain: false,
  source: "https://matkollen.nu/produkt/83028",
};
const need = { name: "basmatiris", amount: 625, unit: "g" };
const preferences = emptyDay().settings;
const buy = (
  day: string,
  name = "mjölk",
  pack = 1000,
  count = 1,
  unit: "ml" | "g" = "ml",
  paid = 1800,
  place: "Kyl" | "Frys" | "Skafferi" = "Kyl",
): Receipt => ({
  day,
  store: "Willys Pantarholmen",
  reference: "",
  lines: [{ name, pack, count, unit, paid, place }],
});
function regular() {
  const s = emptyDay();
  s.receipts = [3, 7, 11, 15, 19, 23].map((n) =>
    buy("2026-11-" + String(n).padStart(2, "0")),
  );
  return s;
}
const h = {
  id: "h",
  name: "h",
  profiles: [],
  preferences: {
    avoidAllergens: [],
    avoidIngredients: [],
    maxTimeMinutes: 30,
    cuisines: [],
    proteins: [],
    moodTags: [],
    dinnersPerWeek: 5,
  },
} as Household;
const ctx = {
  recentDishIds: [],
  recentProteinTags: [],
  likesByProfile: {},
  dislikesByProfile: {},
};
const dish = (id: string, food: string): Dish => ({
  id: "vardag-" + id,
  title: id,
  timeMinutes: 15,
  proteinTag: "veg",
  tags: [],
  cuisineTags: [],
  kidFriendlyScore: 50,
  difficulty: "easy",
  ingredients: [{ name: food, amount: 1, unit: "st", category: "Skafferi" }],
  allergens: [],
  instructionsShort: "Koka.",
});
describe("butikspriser", () => {
  it("räknar priset på en, två och tre förpackningar", () => {
    expect([1, 2, 3].map((n) => packCost(rice, n, false))).toEqual([
      2490, 4400, 6890,
    ]);
    expect(eachPrice(2490, 500, "g")).toBe("49,80 kr/kg");
    expect(eachPrice(2200, 500, "g")).toBe("44,00 kr/kg");
    const club = { ...rice, member: true, limit: 2 };
    expect(packCost(club, 4, false)).toBe(9960);
    expect(packCost(club, 4, true)).toBe(9380);
    expect(packCost({ ...rice, regular: null }, 1, false)).toBeNull();
    expect(packCost({ ...rice, uncertain: true }, 2, true)).toBeNull();
  });
  it("ignorerar gammalt, utgånget, saknat samt fel dimension och avrundar till hela paket", () => {
    expect(localDay(new Date("2026-11-30T23:20:00Z"))).toBe(today);
    expect(current({ ...rice, day: "2026-11-28" }, today)).toBe(false);
    expect(current({ ...rice, until: "2026-11-30" }, today)).toBe(false);
    const b = basket(
      [need, { ...need, name: "saknas" }],
      [rice, { ...rice, unit: "ml", price: 1 }],
      preferences,
      today,
    );
    expect(b.items[0].packs).toBe(2);
    expect(b.total).toBe(4400);
    expect(b.missing).toHaveLength(1);
  });
  it("rekommenderar bara vinst efter stopp för samma prissatta kasse", () => {
    const coffee = { ...rice, name: "kaffe", bundle: 1, price: 5500 };
    const milk = { ...coffee, name: "mjölk", price: 3500 };
    const needs = [
      { ...need, amount: 100, name: "kaffe" },
      { ...need, amount: 100, name: "mjölk" },
    ];
    const cheap = { ...milk, store: "4534", price: 2000 };
    expect(basket(needs, [coffee, milk, cheap], preferences, today).split).toBe(
      false,
    );
    const b = basket(
      needs,
      [coffee, milk, cheap],
      { ...preferences, stopCost: 500 },
      today,
    );
    expect(b.split).toBe(true);
    expect(b.net).toBe(1000);
    const incomplete = basket(needs, [coffee, cheap], preferences, today);
    expect(incomplete.items[0].need.name).toBe("kaffe");
    expect(incomplete.otherStores[0].need.name).toBe("mjölk");
  });
});
describe("kvittogranskning och måltider", () => {
  it("skiljer varor, vikt och svensk rabatt från betalning och pant", () => {
    const r = parseReceipt(
      "Willys Pantarholmen\n2026-12-01\nKVITTO 5432\nBasmatiris 500 g 24,90\nMorötter 0,75 kg x 20,00 kr/kg 15,00\nPant 2,00\nSumma 41,90\nKORT 41,90",
    );
    expect(r.reference).toBe("5432");
    expect(r.lines.map((l) => [l.name, l.pack, l.paid])).toEqual([
      ["basmatiris", 500, 2490],
      ["morötter", 750, 1500],
    ]);
    const multi = parseReceipt(
      "Basmatiris 500 g 2 st x 24,90 49,80\nRabatt -5,80\nSUMMA 44,00",
    );
    expect(multi.lines[0].count).toBe(2);
    expect(multi.lines[0].selected).toBe(false);
    expect(parseReceipt("Mjölk 11 14,50").lines[0].selected).toBe(false);
  });
  it("räknar kända märkesalias, rester och tids- och allergenfilter", () => {
    expect(quantity({ name: "Mjölk", unit: "l", amount: 1.5 })).toEqual({
      name: "mjölk",
      unit: "ml",
      amount: 1500,
    });
    expect(keyOf({ ...need, name: "Garant EKO Basmatiris" })).toBe(keyOf(need));
    const s = emptyDay(),
      a = dish("a", "ägg"),
      b = dish("b", "broccoli");
    s.stock = [
      {
        name: "broccoli",
        place: "Kyl",
        amount: 2,
        unit: "st",
        updated: today,
        until: today,
      },
    ];
    expect(dinners([a, b], h, ctx, s, today)[0].dish).toBe(b);
    expect(netNeeds(b, false, s, today)).toEqual([]);
    s.leftovers = [{ dishId: a.id, day: today, portions: 2 }];
    expect(dinners([a, b], h, ctx, s, today)[0].dish).toBe(a);
    expect(
      dinners(
        [a, { ...b, timeMinutes: 90 }],
        { ...h, preferences: { ...h.preferences, avoidAllergens: ["ägg"] } },
        ctx,
        s,
        today,
      ),
    ).toEqual([]);
  });
});
describe("förbrukning och inköp", () => {
  it("börjar utan gissad takt och skiljer köp av mjölk från kaffe", () => {
    const s = emptyDay();
    s.receipts = [buy(today), buy(today, "kaffe", 450, 1, "g")];
    expect(forecasts(s, today).every((p) => !p.rate && !p.add)).toBe(true);
    expect(shoppingHorizon(s)).toBe(4);
  });
  it("mäter köpintervall, föreslår restbehov och behåller kvarvarande mängd vid stor påfyllning", () => {
    const s = regular(),
      day = "2026-11-26";
    expect(shoppingHorizon(s)).toBe(4);
    const first = forecasts(s, day)[0];
    expect(first.estimate).toBe(250);
    expect(first.rate).toBe(250);
    expect(first.add).toBeGreaterThan(0);
    expect(plannedNeeds([], [first])[0].name).toBe("mjölk");
    s.receipts.push(buy(day, "mjölk", 1500, 2));
    const f = forecasts(s, day)[0];
    expect(f.estimate).toBe(3250);
    expect(f.rate).toBe(250);
    expect(f.add).toBe(0);
  });
  it("ersätter dygnets förbrukning med en större bekräftad måltid och räknar den aldrig dubbelt", () => {
    const s = regular();
    s.used = [{ name: "mjölk", unit: "ml", amount: 1000, day: "2026-11-26" }];
    expect(forecasts(s, "2026-11-26")[0].estimate).toBe(0);
    s.used = [{ name: "mjölk", unit: "ml", amount: 250, day: "2026-11-25" }];
    expect(forecasts(s, "2026-11-26")[0].estimate).toBe(250);
  });
  it("för in slut från listan och lär av två lagerankare", () => {
    const s = regular(),
      day = "2026-11-26";
    const milk = { name: "mjölk", amount: 0, unit: "ml" };
    s.anchors = [anchor(s, milk, day)];
    expect(forecasts(s, day)[0].add).toBe(1000);
    s.receipts.push(buy(day, "mjölk", 1000, 2));
    expect(forecasts(s, day)[0].estimate).toBe(2000);
    s.anchors.push(anchor(s, { ...milk, amount: 1000 }, "2026-11-30"));
    expect(forecasts(s, "2026-11-30")[0].rate).toBe(250);
  });
  it("kräver historik, verklig besparing och gemensamt frysutrymme för bunkring", () => {
    const s: DailyState = emptyDay();
    const deal = {
      ...rice,
      brand: "",
      name: "kaffe",
      pack: 500,
      price: 1000,
      bundle: 1,
    };
    expect(stockUp(s, [deal], [], today)).toEqual([]);
    s.receipts = [-12, -8, -4].flatMap((offset) =>
      ["kaffe", "bär"].map((name) =>
        buy(shiftDay(today, offset), name, 500, 1, "g", 4000, "Frys"),
      ),
    );
    expect(stockUp(s, [deal], [], today)).toEqual([]);
    s.settings.freezerSlots = 2;
    const a = stockUp(s, [deal, { ...deal, name: "bär" }], [], today);
    expect(a.length).toBeGreaterThan(0);
    expect(a.reduce((v, r) => v + r.freeze, 0)).toBe(2);
    expect(stockUp(s, [{ ...deal, price: 5000 }], [], today)).toEqual([]);
  });
});
