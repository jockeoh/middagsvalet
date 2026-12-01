import { cleanName } from "./ingredient-normalization";
import type { Dish, Household } from "./types";

const allergyGroups = [
  ["mjölk", "laktos", "mjölkprotein"],
  ["gluten", "vete", "råg", "korn"],
  ["ägg", "egg"],
  ["soja", "sojabönor"],
  ["nötter", "mandel", "hasselnöt", "valnöt", "cashewnöt", "pistagenöt"],
  ["fisk", "lax", "torsk", "sej"],
];

export function fitsHousehold(dish: Dish, household: Household): boolean {
  const { avoidAllergens, avoidIngredients, maxTimeMinutes } = household.preferences;
  if (dish.timeMinutes > maxTimeMinutes) return false;

  // Only the reviewed starter recipes have verified allergen information.
  const allergens = avoidAllergens.map(cleanName).filter(Boolean);
  if (allergens.length && !dish.id.startsWith("vardag-")) return false;

  const excluded = allergens
    .flatMap((a) => allergyGroups.find((group) => group.includes(a)) ?? [a])
    .concat(avoidIngredients.map(cleanName).filter(Boolean));
  const recipe = dish.ingredients.map((ingredient) => cleanName(ingredient.name))
    .concat(dish.allergens.map(cleanName));
  return !excluded.some((word) => recipe.some((ingredient) => ingredient.includes(word)));
}
