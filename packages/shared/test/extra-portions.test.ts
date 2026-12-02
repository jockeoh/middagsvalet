import { expect, it } from "vitest";
import { basket, dinnerShoppingNeeds, emptyDay, type Dish, type Forecast, type Offer } from "../src";

const day = "2026-12-01";
const dish: Dish = {
  id: "vardag-omelett", title: "Omelett", timeMinutes: 15,
  proteinTag: "veg", tags: [], cuisineTags: [], kidFriendlyScore: 50,
  difficulty: "easy", allergens: [],
  ingredients: [{ name: "ägg", amount: 4, unit: "st", category: "Skafferi" }],
  instructionsShort: "Stek.",
};
const offer: Offer = {
  store: "2180", chain: "willys", name: "ägg", brand: "", pack: 4,
  unit: "st", regular: 1000, bundle: 1, price: 1000,
  member: false, limit: null, deal: false, terms: "", uncertain: false,
  day, until: day, source: "/egg",
};

it("räknar extra portioner i inköpslistan och butikskassen, men skalar inte vardagsvaror", () => {
  const state = emptyDay();
  state.extras.push({ name: "kaffe", amount: 500, unit: "g" });
  expect(dinnerShoppingNeeds(dish, false, state, day, [], 4)[0].amount).toBe(4);
  const needs = dinnerShoppingNeeds(dish, false, state, day, [], 4, 2);
  expect(needs).toEqual([{ name: "ägg", amount: 8, unit: "st" }, { name: "kaffe", amount: 500, unit: "g" }]);
  expect(basket(needs, [offer], state.settings, day).items[0]).toMatchObject({ packs: 2, cost: 2000 });
  expect(dish.ingredients[0].amount).toBe(4);
  expect(dinnerShoppingNeeds(dish, true, state, day, [], 4, 2)).toEqual(state.extras);
});

it("reserverar hela måltiden inklusive extra portioner före prognosens vardagsbehov", () => {
  const state = emptyDay();
  state.stock.push({ name: "ägg", unit: "st", amount: 10, place: "Kyl", updated: day, until: day });
  const forecast: Forecast = {
    name: "ägg", unit: "st", amount: 0, estimate: 10, rate: 3,
    low: day, high: day, confidence: "", reason: "", add: 1,
  };
  expect(dinnerShoppingNeeds(dish, false, state, day, [forecast], 2, 2)).toEqual([
    { name: "ägg", amount: 4, unit: "st" },
  ]);
});
