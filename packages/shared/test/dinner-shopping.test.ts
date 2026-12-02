import { describe, expect, it } from "vitest";
import {
  availableLeftovers,
  basket,
  dinners,
  emptyDay,
  estimatedStock,
  forecasts,
  netNeeds,
  stockUp,
  type Dish,
  type Forecast,
  type Household,
  type Offer,
  type ScoreContext,
  type Stock,
} from "../src";

const day = "2026-12-01";
const household: Household = {
  id: "h",
  name: "Test",
  profiles: [],
  preferences: {
    cuisines: [],
    proteins: [],
    avoidAllergens: [],
    avoidIngredients: [],
    maxTimeMinutes: 30,
    dinnersPerWeek: 5,
    moodTags: [],
  },
};
const context: ScoreContext = {
  likesByProfile: {},
  dislikesByProfile: {},
  recentDishIds: [],
  recentProteinTags: [],
};
function meal(id: string, name: string, amount = 500): Dish {
  return {
    id: "vardag-" + id,
    title: id,
    timeMinutes: 15,
    proteinTag: "veg",
    tags: [],
    cuisineTags: [],
    kidFriendlyScore: 50,
    difficulty: "easy",
    allergens: [],
    ingredients: [{ name, amount, unit: "g", category: "Skafferi" }],
    instructionsShort: "Koka.",
  };
}
const offer: Offer = {
  store: "2180",
  chain: "willys",
  name: "broccoli",
  brand: "Garant",
  regular: 3200,
  price: 2000,
  bundle: 1,
  pack: 500,
  unit: "g",
  limit: null,
  member: false,
  deal: true,
  uncertain: false,
  day,
  until: day,
  terms: "20 kr",
  source: "/produkt/1",
};

describe("middag från lager och tillgängliga kampanjer", () => {
  const alternatives = [meal("a", "ris"), meal("b", "broccoli")];
  it("kan välja med tom priscache och prioriterar sedan en användbar kampanj", () => {
    const state = emptyDay();
    const winner = (o: Offer[]) =>
      dinners(alternatives, household, context, state, day, o)[0];
    expect(winner([]).dish).toBe(alternatives[0]);
    expect(winner([offer]).dish).toBe(alternatives[1]);
    expect(winner([offer]).reason).toContain("broccoli");
    for (const change of [
      { member: true },
      { bundle: 2 },
      { uncertain: true },
      { limit: 0 },
      { deal: false },
      { until: "2026-11-30" },
      { unit: "ml" as const },
      { regular: 2000 },
    ])
      expect(winner([{ ...offer, ...change }]).dish).toBe(alternatives[0]);
    state.settings.memberships = ["willys"];
    expect(winner([{ ...offer, member: true }]).dish).toBe(alternatives[1]);
    const restricted = {
      ...household,
      preferences: { ...household.preferences, avoidIngredients: ["broccoli"] },
    };
    expect(
      dinners(alternatives, restricted, context, state, day, [offer])[0].dish,
    ).toBe(alternatives[0]);
  });
  it("räknar färska restportioner från flera tillagningar och prioriterar rester före rean", () => {
    const state = emptyDay();
    state.leftovers = [
      { day, dishId: alternatives[0].id, portions: 1 },
      { day: "2026-11-27", dishId: alternatives[0].id, portions: 3 },
      { day: "2026-11-30", dishId: alternatives[0].id, portions: 1 },
    ];
    const batches = availableLeftovers(state, alternatives[0].id, day);
    expect(batches.map((l) => l.day)).toEqual(["2026-11-30", day]);
    const [first] = dinners(alternatives, household, context, state, day, [
      offer,
    ]);
    expect(first.dish).toBe(alternatives[0]);
    expect(first.leftovers).toBe(true);
  });
  it("använder samma återstående mängd i middagsvalet och inköpslistan", () => {
    const batch: Stock = {
      name: "broccoli",
      unit: "g",
      amount: 500,
      place: "Kyl",
      updated: day,
      until: day,
    };
    const prediction: Forecast = {
      ...batch,
      estimate: 200,
      rate: 100,
      low: day,
      high: day,
      confidence: "",
      reason: "",
      add: 0,
    };
    const stock = [
      batch,
      { ...batch, until: "2026-12-09" },
      { ...batch, until: "2026-11-30" },
    ];
    const state = {
      ...emptyDay(),
      stock: estimatedStock(stock, [prediction], day),
    };
    expect(state.stock).toEqual([
      { ...batch, until: "2026-12-09", amount: 200 },
    ]);
    expect(netNeeds(alternatives[1], false, state, day)[0].amount).toBe(300);
    state.stock = estimatedStock(stock, [{ ...prediction, estimate: 0 }], day);
    expect(dinners(alternatives, household, context, state, day)[0].dish).toBe(
      alternatives[0],
    );
    expect(netNeeds(alternatives[1], false, state, day)[0].amount).toBe(500);
  });
  it("räknar registrerad måltid även när kvittot läggs in i efterhand utan inlärd takt", () => {
    const state = emptyDay();
    state.used = [{ name: "broccoli", unit: "g", amount: 400, day }];
    state.receipts = [{
      store: "Willys", day: "2026-11-30", reference: "",
      lines: [{ name: "broccoli", unit: "g", count: 1, pack: 1000, place: "Kyl", paid: 2990 }],
    }];
    state.stock = [{ name: "broccoli", unit: "g", amount: 1000, place: "Kyl", updated: "2026-11-30", until: "2026-12-04" }];
    const predictions = forecasts(state, day);
    expect(predictions[0]).toMatchObject({ estimate: 600, rate: 0 });
    const effective = { ...state, stock: estimatedStock(state.stock, predictions, day) };
    expect(effective.stock[0].amount).toBe(600);
    expect(netNeeds(meal("c", "broccoli", 800), false, effective, day)).toEqual([{ name: "broccoli", unit: "g", amount: 200 }]);
    expect(state.stock[0].amount).toBe(1000);
  });
});

describe("merkostnad när hushållet bunkrar", () => {
  const single: Offer = {
    ...offer,
    brand: "",
    regular: 1500,
    price: 1500,
    deal: false,
  };
  const bundle: Offer = {
    ...offer,
    brand: "",
    store: "4534",
    chain: "hemkop",
    source: "/produkt/2",
    price: 4000,
    bundle: 2,
    limit: 2,
  };
  const needs = [{ name: "broccoli", amount: 500, unit: "g" }];
  it("kräver att även baspaketet faktiskt har planerats för att räkna flerköpsrabatt", () => {
    const state = emptyDay();
    state.settings.freezerSlots = 1;
    state.settings.stopCost = 500;
    state.receipts = ["2026-11-15", "2026-11-19", "2026-11-23"].map(
      (purchaseDay) => ({
        store: "Willys",
        day: purchaseDay,
        reference: "",
        lines: [
          {
            name: "broccoli",
            count: 1,
            pack: 500,
            unit: "g",
            paid: 3000,
            place: "Frys",
          },
        ],
      }),
    );
    const prediction = forecasts(state, day);
    const offers = [single, bundle];
    const baseline = basket(needs, offers, state.settings, day);
    expect(baseline.items[0].offer.store).toBe(single.store);
    expect(
      stockUp(state, offers, needs, day, prediction, baseline.items),
    ).toEqual([]);
    state.settings.freezerSlots = 2;
    expect(
      stockUp(state, offers, needs, day, prediction, baseline.items)[0],
    ).toMatchObject({ count: 2, saving: 1500 });
    const onlyB = basket(needs, [bundle], state.settings, day);
    expect(
      stockUp(state, [bundle], needs, day, prediction, onlyB.items)[0],
    ).toMatchObject({ count: 1, saving: 2200 });
  });
});

it("delar en förbrukningsprognos och ett bunkringsutrymme mellan två kaffemärken", () => {
  const state = emptyDay();
  state.receipts = ["2026-11-15", "2026-11-19", "2026-11-23"].map(
    (purchaseDay) => ({
      store: "Butik",
      day: purchaseDay,
      reference: "",
      lines: ["Garant Kaffe", "ICA Kaffe"].map((name) => ({
        name,
        count: 1,
        pack: 500,
        unit: "g",
        paid: 3000,
        place: "Skafferi",
      })),
    }),
  );
  const cheaper = { ...offer, name: "Kaffe", price: 1500, brand: "ICA" };
  const choices = [{ ...offer, name: "Kaffe" }, cheaper];
  const result = stockUp(state, choices, [], day);
  expect(result).toHaveLength(1);
  expect(result[0].offer).toBe(cheaper);
  const [forecast] = forecasts(state, day);
  expect(result[0].count * result[0].offer.pack).toBeLessThanOrEqual(
    forecast.rate * 30 - forecast.estimate,
  );
});

it("använder bara importer med känd mängd för två i vardagens middagar", () => {
  const imported = { ...meal("pasta", "broccoli"), id: "koket-42" };
  expect(
    dinners([imported], household, context, emptyDay(), day, [offer]),
  ).toEqual([]);
  expect(
    dinners(
      [{ ...imported, servings: 2 }],
      household,
      context,
      emptyDay(),
      day,
    )[0].dish.id,
  ).toBe("koket-42");
});
