import { describe, expect, it } from "vitest";
import { starterDishes } from "../../../api/scripts/starter-dishes";
import { generateWeeklyMenu, getSwapCandidates, swapMenuDish } from "../src/menu";
import type { Dish, Household, HouseholdPreferences, MenuDay, ScoreContext } from "../src/types";

const context: ScoreContext = {
  recentDishIds: [], recentProteinTags: [], likesByProfile: {}, dislikesByProfile: {},
};
const household = (overrides: Partial<HouseholdPreferences> = {}): Household => ({
  id: "familj", name: "Familjen", profiles: [],
  preferences: {
    cuisines: [], proteins: [], avoidAllergens: [], avoidIngredients: [],
    dinnersPerWeek: 5, maxTimeMinutes: 30, moodTags: [], ...overrides,
  },
});
const originalIds = ["linsgryta", "pasta", "omelett", "potatis", "rispanna"].map((id) => "vardag-" + id);
const original = starterDishes.filter((dish) => originalIds.includes(dish.id));
const day = (dayIndex: number, dish: Dish): MenuDay => ({ dayIndex, dish, score: 0, profileScores: [] });
const choices = { randomFn: () => 0 };
function checkVariation(dinners: MenuDay[]) {
  expect(new Set(dinners.map((d) => d.dish.id)).size).toBe(dinners.length);
  const proteins = new Map(dinners.map((d) => [d.dayIndex, d.dish.proteinTag]));
  for (const [index, protein] of proteins) {
    expect(proteins.get(index + 1) === protein && proteins.get(index + 2) === protein).toBe(false);
  }
}

describe("veckomenyn med de faktiska startrecepten", () => {
  it.each([3, 5, 7] as const)("fyller %i dagar med unika och varierade rätter", (dinnersPerWeek) => {
    const h = household({ dinnersPerWeek });
    for (const random of [0, 0.5, 0.999]) {
      const menu = generateWeeklyMenu(starterDishes, h, context, { randomFn: () => random });
      expect(menu.dinners).toHaveLength(dinnersPerWeek);
      expect(menu.dinners.every((day) => day.dish.servings === 2)).toBe(true);
      checkVariation(menu.dinners);
    }
  });

  it.each([3, 5, 7] as const)("lämnar luckor i en begränsad gammal katalog för %i dagar", (dinnersPerWeek) => {
    expect(original).toHaveLength(5);
    const h = household({ dinnersPerWeek });
    const menu = generateWeeklyMenu(original, h, context, choices);
    expect(menu.dinners.length).toBeGreaterThan(0);
    expect(menu.dinners.length).toBeLessThan(dinnersPerWeek);
    expect(menu.dinners.every((d) => originalIds.includes(d.dish.id))).toBe(true);
    checkVariation(menu.dinners);
  });

  it("respekterar allergier, ingredienser och maxtid även för låsta val", () => {
    const h = household({ avoidAllergens: ["VETE", "egg", "torsk"], avoidIngredients: ["potatis"] });
    const unreviewed = { ...original[0], id: "koket-import" };
    const menu = generateWeeklyMenu([...starterDishes, unreviewed], h, context, {
      ...choices, lockedDays: [day(2, original[1])],
    });
    expect(menu.dinners.map((d) => d.dish.id).sort()).toEqual(["vardag-kycklingpanna", "vardag-linsgryta"]);
    expect(generateWeeklyMenu(starterDishes, household({ ...h.preferences, maxTimeMinutes: 15 }), context, choices).dinners).toEqual([]);
    expect(generateWeeklyMenu([unreviewed], household(), context, choices).dinners[0].dish.id).toBe(unreviewed.id);
  });

  it("reserverar rätten på en senare låst dag", () => {
    const locked = day(4, original[0]);
    const menu = generateWeeklyMenu(starterDishes, household(), context, { ...choices, lockedDays: [locked] });
    expect(menu.dinners).toHaveLength(5);
    expect(menu.dinners[4]).toMatchObject({ dayIndex: 4, dish: { id: locked.dish.id }, locked: true });
    checkVariation(menu.dinners);
  });

  it("byter bara vald dag och behåller menyn när inget byte finns", () => {
    const h = household({ dinnersPerWeek: 3, avoidAllergens: ["fisk"] });
    const menu = generateWeeklyMenu(starterDishes, h, context, { ...choices, lockedDays: [day(2, original[1])] });
    const available = getSwapCandidates(menu, 0, starterDishes, h, context);
    expect(available.length).toBeGreaterThan(0);
    expect(available.every((d) => !d.dish.allergens.includes("fisk"))).toBe(true);
    const swapped = swapMenuDish(menu, 0, starterDishes, h, context, () => 0);
    expect(swapped.dinners[0].dish.id).toBe(available[0].dish.id);
    expect(swapped.dinners.slice(1)).toEqual(menu.dinners.slice(1));
    checkVariation(swapped.dinners);
    expect(getSwapCandidates(menu, 2, starterDishes, h, context)).toEqual([]);
    expect(swapMenuDish(menu, 0, menu.dinners.map((d) => d.dish), h, context)).toBe(menu);
  });
});
