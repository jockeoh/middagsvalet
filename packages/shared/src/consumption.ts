import {
  cleanName,
  daysBetween,
  keyOf,
  netNeeds,
  quantity,
  shiftDay,
  type DailyState,
  type Need,
  type Place,
} from "./everyday";
import type { Dish } from "./types";

// Only remove a known retail brand from an otherwise unchanged food name.
export function foodName(name: string) {
  const n = cleanName(name);
  const known = n.match(
    /^(?:garant(?: eko)?|arla(?: ko)?|ica(?: basic| i love eco)?|eldorado|kungsörnen|zeta) (basmatiris|röda linser|krossade tomater|spaghetti|potatis|morötter|broccoli|mjölk|mellanmjölk|ägg|kaffe)$/,
  );
  return known?.[1] ?? n;
}
export interface Anchor extends Need {
  day: string;
  place?: Place;
  sameDayBought: number;
  sameDayUsed: number;
}
export interface Use extends Need {
  day: string;
}
export interface Forecast extends Need {
  estimate: number;
  low: string;
  high: string;
  rate: number;
  reason: string;
  confidence: string;
  add: number;
}
const median = (xs: number[]) => {
  const a = [...xs].sort((a, b) => a - b);
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2;
};
const same = (a: Need, b: Need) =>
  foodName(a.name) === foodName(b.name) && a.unit === b.unit;
export function anchor(state: DailyState, n: Need, day: string): Anchor {
  return {
    ...n,
    day,
    sameDayBought: state.receipts
      .filter((r) => r.day === day)
      .flatMap((r) => r.lines)
      .filter((l) => keyOf(l) === keyOf(n))
      .reduce((sum, l) => sum + l.pack * l.count, 0),
    sameDayUsed: (state.used ?? [])
      .filter((u) => same(u, n) && u.day === day)
      .reduce((v, u) => v + u.amount, 0),
  };
}
export function shoppingHorizon(state: DailyState, asOf?: string) {
  const days = [...new Set(state.receipts.map((r) => r.day))]
    .filter((day) => !asOf || day <= asOf)
    .sort();
  const gaps = days
    .slice(1)
    .map((d, i) => daysBetween(days[i], d))
    .filter((g) => g >= 1 && g <= 21)
    .slice(-8);
  return gaps.length < 3
    ? 4
    : Math.max(1, Math.min(14, Math.round(median(gaps))));
}
export function forecasts(
  state: DailyState,
  day: string,
  horizon = shoppingHorizon(state, day),
): Forecast[] {
  type History = {
    item: Need;
    bought: Map<string, number>;
    used: Map<string, number>;
    packs: number[];
    anchors: Anchor[];
  };
  const foods = new Map<string, History>();
  function history(item: Need) {
    const key = keyOf(item);
    let value = foods.get(key);
    if (!value) {
      value = {
        item: { ...item, name: foodName(item.name) },
        bought: new Map(),
        used: new Map(),
        packs: [],
        anchors: [],
      };
      foods.set(key, value);
    }
    return value;
  }
  for (const receipt of state.receipts) {
    if (receipt.day > day) continue;
    for (const line of receipt.lines) {
      const { bought, packs } = history({
        name: line.name,
        unit: line.unit,
        amount: line.pack,
      });
      bought.set(
        receipt.day,
        (bought.get(receipt.day) ?? 0) + line.pack * line.count,
      );
      packs.push(line.pack);
    }
  }
  for (const a of state.anchors ?? [])
    if (a.day <= day) history(a).anchors.push(a);
  for (const event of state.used ?? []) {
    const entry = foods.get(keyOf(event));
    if (entry && event.day <= day)
      entry.used.set(
        event.day,
        (entry.used.get(event.day) ?? 0) + event.amount,
      );
  }
  const results: Forecast[] = [];
  for (const { item: n, bought, used, packs, anchors } of foods.values()) {
    const dates = [...bought.keys()].sort();
    anchors.sort((a, b) => a.day.localeCompare(b.day));
    const latest = anchors.at(-1);
    const typical = packs.length ? median(packs) : 0;
    const normal = dates.length ? median(dates.map((d) => bought.get(d)!)) : 0;
    const intervals: number[] = [];
    for (let i = 1; i < dates.length; i++) {
      const gap = daysBetween(dates[i - 1], dates[i]),
        prev = bought.get(dates[i - 1])!;
      if (
        gap >= 1 &&
        gap <= 60 &&
        prev >= normal * 0.65 &&
        prev <= normal * 1.5
      )
        intervals.push(prev / gap);
    }
    const measured: number[] = [];
    for (let i = 1; i < anchors.length; i++) {
      const start = anchors[i - 1],
        end = anchors[i],
        gap = daysBetween(start.day, end.day);
      if (gap < 3 || gap > 90) continue;
      const added =
        dates
          .filter((d) => d >= start.day && d < end.day)
          .reduce((v, d) => v + bought.get(d)!, 0) -
        start.sameDayBought +
        end.sameDayBought;
      const consumed = start.amount + added - end.amount;
      if (consumed >= 0) measured.push(consumed / gap);
    }
    const recordedDays = [...used.keys()].sort();
    const mealRate =
      recordedDays.length >= 3 &&
      daysBetween(recordedDays[0], recordedDays.at(-1)!) >= 4
        ? [...used.values()].reduce((sum, amount) => sum + amount, 0) /
          (daysBetween(recordedDays[0], recordedDays.at(-1)!) + 1)
        : 0;
    const sample = measured.length ? measured : intervals;
    const center = sample.length ? median(sample) : 0;
    const stable = sample.filter((v) => v >= center * 0.6 && v <= center * 1.6);
    const rate = measured.length
      ? center
      : stable.length >= 2 && stable.length >= sample.length * 0.65
        ? median(stable)
        : mealRate;
    const confident = measured.length > 0 || stable.length >= 3;
    const begin = latest?.day ?? dates[0] ?? day;
    const added =
      dates.filter((d) => d >= begin).reduce((v, d) => v + bought.get(d)!, 0) -
      (latest?.sameDayBought ?? 0);
    // Replay only event days. Between events the model consumes its usual rate. On a meal
    // day a documented quantity replaces that day's baseline if it exceeds the estimate.
    const events = [...new Set([begin, day, ...dates, ...recordedDays])]
      .filter((d) => d >= begin && d <= day)
      .sort();
    let estimate = latest?.amount ?? 0;
    const lastObserved = [
      begin,
      dates.at(-1) ?? begin,
      recordedDays.at(-1) ?? begin,
    ]
      .sort()
      .at(-1)!;
    let lastObservedAmount = 0;
    for (let i = 0; i < events.length; i++) {
      const when = events[i],
        next = events[i + 1];
      estimate +=
        (bought.get(when) ?? 0) -
        (when === begin ? (latest?.sameDayBought ?? 0) : 0);
      const usedBeforeCount = when === begin ? (latest?.sameDayUsed ?? 0) : 0;
      const confirmed = Math.max(0, (used.get(when) ?? 0) - usedBeforeCount);
      if (when === lastObserved)
        lastObservedAmount = Math.max(0, estimate - confirmed);
      const elapsed = next ? daysBetween(when, next) : 0;
      const remainingBaseline = elapsed
        ? Math.max(0, rate - usedBeforeCount)
        : 0;
      estimate = Math.max(
        0,
        estimate -
          Math.max(confirmed, remainingBaseline) -
          Math.max(0, elapsed - 1) * rate,
      );
    }
    const justEmpty = !!latest && latest.amount === 0 && added === 0;
    const low = rate
      ? shiftDay(day, Math.min(730, Math.floor(estimate / (rate * 1.35))))
      : day;
    const high = rate
      ? shiftDay(day, Math.min(730, Math.ceil(estimate / (rate * 0.7))))
      : day;
    // A large purchase can legitimately cover more than the usual inactivity window.
    const observationAge = daysBetween(lastObserved, day);
    const enabled =
      rate > 0 &&
      (justEmpty ||
        observationAge <=
          Math.max(90, Math.ceil(lastObservedAmount / rate) + horizon));
    const add = justEmpty
      ? typical || 1
      : enabled && low <= shiftDay(day, horizon)
        ? Math.max(
            typical,
            Math.ceil(
              rate * horizon +
                Math.max(0, rate - (used.get(day) ?? 0)) -
                estimate,
            ),
          )
        : 0;
    results.push({
      ...n,
      estimate,
      rate: enabled ? rate : 0,
      low,
      high,
      confidence: measured.length
        ? "Avstämt lager"
        : confident
          ? "Återkommande köp"
          : "Försiktig uppskattning",
      reason: justEmpty
        ? "Ni har markerat slut."
        : measured.length
          ? "Beräknat mellan två lageravstämningar."
          : enabled
            ? mealRate && !stable.length
              ? "Beräknat från registrerade måltider."
              : "Beräknat från " + dates.length + " köpdagar."
            : "Fler jämförbara inköp behövs.",
      add,
    });
  }
  return results;
}
export function plannedNeeds(
  needs: Need[],
  predictions: Forecast[],
  mealIngredients: Need[] = [],
  horizon = 4,
) {
  const result = needs.map((n) => ({ ...n }));
  const dinner = new Map<string, number>();
  for (const ingredient of mealIngredients) {
    const item = quantity(ingredient);
    const key = keyOf(item);
    dinner.set(key, (dinner.get(key) ?? 0) + item.amount);
  }
  for (const p of predictions) {
    const found = result.find((n) => same(n, p));
    const meal = dinner.get(keyOf(p)) ?? 0;
    let amount = p.add;
    if (p.rate > 0 && meal > 0) {
      // Dinner replaces today's usual consumption. Reserve the following days separately.
      const dinnerShortfall = meal - p.estimate;
      const netToday = found
        ? Math.max(found.amount, dinnerShortfall)
        : dinnerShortfall;
      amount = Math.max(amount, Math.ceil(netToday + p.rate * horizon));
    }
    if (amount <= 0) continue;
    if (found) found.amount = Math.max(found.amount, amount);
    else result.push(quantity({ name: p.name, unit: p.unit, amount }));
  }
  return result;
}

export function dinnerShoppingNeeds(
  dish: Dish | undefined,
  leftovers: boolean,
  state: DailyState,
  day: string,
  predictions: Forecast[],
  horizon: number,
  extra = 0,
) {
  const meal = dish && !leftovers
    ? {
        ...dish,
        ingredients: dish.ingredients.map((i) => ({
          ...i,
          amount: (i.amount * (2 + extra)) / 2,
        })),
      }
    : undefined;
  return plannedNeeds(
    netNeeds(meal, leftovers, state, day),
    predictions,
    meal?.ingredients ?? [],
    horizon,
  );
}
