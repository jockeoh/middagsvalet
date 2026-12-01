import { fitsHousehold } from "./dish-restrictions";
import { rankDishes } from "./scoring";
import type { Dish, Household, MenuDay, ScoreContext, WeeklyMenu } from "./types";

interface MenuOptions {
  lockedDays?: MenuDay[];
  topK?: number;
  randomFn?: () => number;
}

interface SwapCandidateOptions {
  limit?: number;
}

function repeatsProtein(days: Map<number, MenuDay>, index: number, dish: Dish) {
  const matches = (day: number) => days.get(day)?.dish.proteinTag === dish.proteinTag;
  return (matches(index - 2) && matches(index - 1)) ||
    (matches(index - 1) && matches(index + 1)) ||
    (matches(index + 1) && matches(index + 2));
}

export const generateWeeklyMenu = (
  dishes: Dish[],
  household: Household,
  context: ScoreContext,
  options: MenuOptions = {},
): WeeklyMenu => {
  const count = household.preferences.dinnersPerWeek;
  const random = options.randomFn ?? Math.random;
  const topK = Math.max(1, options.topK ?? 8);
  const ranked = rankDishes(dishes.filter((dish) => fitsHousehold(dish, household)), household, context);
  const byId = new Map(ranked.map((row) => [row.dish.id, row]));
  const planned = new Map<number, MenuDay>();
  const used = new Set<string>();
  for (const lock of options.lockedDays ?? []) {
    const row = byId.get(lock.dish.id);
    if (!row || !Number.isInteger(lock.dayIndex) || lock.dayIndex < 0 || lock.dayIndex >= count ||
        planned.has(lock.dayIndex) || used.has(row.dish.id) || repeatsProtein(planned, lock.dayIndex, row.dish)) continue;
    planned.set(lock.dayIndex, { ...lock, dish: row.dish, locked: true });
    used.add(row.dish.id);
  }

  const open = Array.from({ length: count }, (_, index) => index).filter((index) => !planned.has(index));
  const maximum = Math.min(count, byId.size);
  let best = new Map(planned);

  function fill(position: number) {
    if (planned.size > best.size) best = new Map(planned);
    if (best.size === maximum || planned.size + open.length - position <= best.size) return;
    const dayIndex = open[position];
    const choices = ranked.filter(({ dish }) => !used.has(dish.id) && !repeatsProtein(planned, dayIndex, dish));
    if (!choices.length) {
      fill(position + 1);
      return;
    }

    const preferred = choices[Math.floor(random() * Math.min(topK, choices.length))];
    // Only the protein affects the remaining slots once this unique dish is reserved.
    const tried = new Set<string>();
    for (const row of [preferred, ...choices]) {
      if (tried.has(row.dish.proteinTag)) continue;
      tried.add(row.dish.proteinTag);
      used.add(row.dish.id);
      planned.set(dayIndex, { dayIndex, dish: row.dish, score: row.totalScore, profileScores: row.profileScores });
      fill(position + 1);
      planned.delete(dayIndex);
      used.delete(row.dish.id);
      if (best.size === maximum) return;
    }
  }
  fill(0);

  return {
    householdId: household.id,
    createdAt: new Date().toISOString(),
    dinners: [...best.values()].sort((a, b) => a.dayIndex - b.dayIndex),
  };
};

const scoreSwapCandidate = (candidate: ReturnType<typeof rankDishes>[number], targetDish: Dish): number => {
  let score = candidate.totalScore;
  if (candidate.dish.proteinTag === targetDish.proteinTag) score += 8;
  if (candidate.dish.cuisineTags.some((tag) => targetDish.cuisineTags.includes(tag))) score += 6;
  score -= Math.abs(candidate.dish.timeMinutes - targetDish.timeMinutes) * 0.35;
  return score;
};

export const getSwapCandidates = (
  currentMenu: WeeklyMenu,
  dayIndex: number,
  dishes: Dish[],
  household: Household,
  context: ScoreContext,
  options: SwapCandidateOptions = {},
): MenuDay[] => {
  const days = new Map(currentMenu.dinners.map((day) => [day.dayIndex, day]));
  const target = days.get(dayIndex);
  if (!target || target.locked) return [];
  const used = new Set(currentMenu.dinners.map((day) => day.dish.id));
  const available = dishes.filter((dish) =>
    !used.has(dish.id) && fitsHousehold(dish, household) && !repeatsProtein(days, dayIndex, dish),
  );
  return rankDishes(available, household, context)
    .map((row) => ({ row, score: scoreSwapCandidate(row, target.dish) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, options.limit ?? 5))
    .map(({ row }) => ({ dayIndex, dish: row.dish, score: row.totalScore, profileScores: row.profileScores, locked: false }));
};

export const swapMenuDish = (
  currentMenu: WeeklyMenu,
  dayIndex: number,
  dishes: Dish[],
  household: Household,
  context: ScoreContext,
  randomFn: () => number = Math.random,
): WeeklyMenu => {
  const choices = getSwapCandidates(currentMenu, dayIndex, dishes, household, context, { limit: 10 });
  if (!choices.length) return currentMenu;
  const replacement = choices[Math.floor(randomFn() * choices.length)];
  return {
    ...currentMenu,
    createdAt: new Date().toISOString(),
    dinners: currentMenu.dinners.map((day) => day.dayIndex === dayIndex ? replacement : day),
  };
};
