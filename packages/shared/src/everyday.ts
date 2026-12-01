import { forecasts, foodName, type Anchor, type Use } from "./consumption";
import type { Dish, Household, ScoreContext } from "./types";
import { scoreDishForHousehold } from "./scoring";

export type Unit = "g" | "ml" | "st";
export type Place = "Skafferi" | "Kyl" | "Frys";
export interface Need {
  name: string;
  unit: string;
  amount: number;
}
export interface Stock extends Need {
  place: Place;
  updated: string;
  until: string;
}
export interface Purchase {
  name: string;
  count: number;
  pack: number;
  unit: Unit;
  paid: number;
  place: Place;
}
export interface Receipt {
  store: string;
  day: string;
  reference: string;
  lines: Purchase[];
}
export interface Offer {
  store: string;
  chain: string;
  name: string;
  brand: string;
  pack: number;
  unit: Unit;
  regular: number | null;
  bundle: number;
  price: number;
  member: boolean;
  limit: number | null;
  deal: boolean;
  terms: string;
  uncertain: boolean;
  day: string;
  until: string;
  source: string;
}
export interface Settings {
  primary: string;
  stopCost: number;
  memberships: string[];
  freezerSlots: number;
}
export interface Meal {
  day: string;
  dishId: string;
  kind: "cooked" | "leftover" | "outside";
}
export interface Leftover {
  dishId: string;
  day: string;
  portions: number;
}
export interface DailyState {
  anchors?: Anchor[];
  used?: Use[];
  version: number;
  stock: Stock[];
  receipts: Receipt[];
  meals: Meal[];
  leftovers: Leftover[];
  extras: Need[];
  checked: string[];
  choice: string;
  settings: Settings;
}
export const stores = [
  { id: "2180", chain: "willys", name: "Willys Pantarholmen" },
  { id: "2153", chain: "willys", name: "Willys Slottsbacken" },
  { id: "4534", chain: "hemkop", name: "Hemköp Karlskrona" },
  { id: "3219", chain: "citygross", name: "City Gross Karlskrona" },
  {
    id: "maxi-ica-stormarknad-karlskrona-1004028",
    chain: "ica",
    name: "Maxi ICA Karlskrona",
  },
];
export const storeName = (id: string) =>
  stores.find((s) => s.id === id)?.name ?? id;
export const emptyDay = (): DailyState => ({
  version: 0,
  stock: [],
  receipts: [],
  meals: [],
  leftovers: [],
  extras: [],
  checked: [],
  choice: "",
  settings: {
    primary: "2180",
    stopCost: 2500,
    memberships: [],
    freezerSlots: 0,
  },
});
export const localDay = (date = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" }).format(
    date,
  );
export const daysBetween = (a: string, b: string) =>
  (Date.parse(b) - Date.parse(a)) / 86400000;
export const shiftDay = (a: string, days: number) =>
  new Date(Date.parse(a) + days * 86400000).toISOString().slice(0, 10);
export const cleanName = (s: string) =>
  s.normalize("NFKC").trim().toLocaleLowerCase("sv").replace(/\s+/g, " ");
export const keyOf = (n: Pick<Need, "name" | "unit">) =>
  foodName(n.name) + "|" + n.unit;
const units: Record<string, [Unit, number]> = {
  kg: ["g", 1000],
  g: ["g", 1],
  hg: ["g", 100],
  l: ["ml", 1000],
  dl: ["ml", 100],
  cl: ["ml", 10],
  ml: ["ml", 1],
  msk: ["ml", 15],
  tsk: ["ml", 5],
  st: ["st", 1],
  pack: ["st", 1],
};
export function quantity(n: Need): Need {
  const u = units[cleanName(n.unit)];
  return {
    name: cleanName(n.name),
    amount: u ? +(n.amount * u[1]).toFixed(3) : n.amount,
    unit: u?.[0] ?? n.unit,
  };
}
export const money = (ore: number) =>
  (ore / 100).toLocaleString("sv-SE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + " kr";
export const qty = (n: Pick<Need, "unit" | "amount">) =>
  n.amount.toLocaleString("sv-SE", { maximumFractionDigits: 2 }) + " " + n.unit;
export const eachPrice = (ore: number, pack: number, unit: Unit) =>
  money((ore / pack) * (unit === "st" ? 1 : 1000)) +
  "/" +
  { g: "kg", ml: "l", st: "st" }[unit];
export function packCost(
  o: Offer,
  count: number,
  member: boolean,
): number | null {
  if (!Number.isSafeInteger(count) || count < 1 || !o.pack || o.uncertain)
    return null;
  const eligible = o.member && !member ? 0 : Math.min(count, o.limit ?? count);
  const groups = Math.floor(eligible / o.bundle);
  const rest = count - groups * o.bundle;
  if (rest && o.regular == null) return null;
  return groups * o.price + rest * (o.regular ?? 0);
}
export const current = (o: Offer, day: string) =>
  daysBetween(o.day, day) >= 0 &&
  daysBetween(o.day, day) <= 2 &&
  (!o.until || o.until >= day);
export const usefulStock = (s: Stock, today: string) =>
  !s.until || s.until >= today;
export function netNeeds(
  dish: Dish | undefined,
  leftovers: boolean,
  state: DailyState,
  day: string,
) {
  const result = new Map<string, Need>();
  for (const row of [
    ...(dish && !leftovers ? dish.ingredients : []),
    ...state.extras,
  ]) {
    const n = quantity(row),
      k = keyOf(n);
    result.set(k, { ...n, amount: n.amount + (result.get(k)?.amount ?? 0) });
  }
  for (const s of state.stock.filter((s) => usefulStock(s, day))) {
    const n = result.get(keyOf(s));
    if (n) n.amount = Math.max(0, n.amount - s.amount);
  }
  return [...result.values()].filter((n) => n.amount > 0.001);
}
const allergyGroups = [
  ["mjölk", "laktos", "mjölkprotein"],
  ["gluten", "vete", "råg", "korn"],
  ["ägg", "egg"],
  ["soja", "sojabönor"],
  ["nötter", "mandel", "hasselnöt", "valnöt", "cashewnöt", "pistagenöt"],
  ["fisk", "lax", "torsk", "sej"],
];
export function eligibleDish(d: Dish, h: Household) {
  const words = d.ingredients
    .map((i) => cleanName(i.name))
    .concat(d.allergens.map(cleanName));
  const restricted = h.preferences.avoidAllergens
    .map(cleanName)
    .flatMap((a) => allergyGroups.find((g) => g.includes(a)) ?? [a]);
  // Imported and old demo dishes do not have verified allergen completeness.
  return (
    (!restricted.length || d.id.startsWith("vardag-")) &&
    d.timeMinutes <= h.preferences.maxTimeMinutes &&
    ![...restricted, ...h.preferences.avoidIngredients.map(cleanName)].some(
      (a) => a && words.some((w) => w.includes(a)),
    )
  );
}
export function dinners(
  dishes: Dish[],
  h: Household,
  ctx: ScoreContext,
  state: DailyState,
  day: string,
) {
  const last = state.meals.slice(-4);
  const skipped =
    last.at(-1)?.kind === "outside" ? last.at(-1)?.dishId : undefined;
  return dishes
    .filter((d) => eligibleDish(d, h) && !/^dish-\d+$/.test(d.id))
    .map((d) => {
      const leftovers = state.leftovers.some(
        (l) =>
          l.dishId === d.id && l.portions >= 2 && daysBetween(l.day, day) <= 2,
      );
      const ingredients = d.ingredients.map(quantity);
      const matches = state.stock.filter(
        (s) =>
          usefulStock(s, day) &&
          s.amount > 0 &&
          ingredients.some((i) => keyOf(i) === keyOf(s)),
      );
      const soon = matches.find(
        (s) => s.until && daysBetween(day, s.until) <= 3,
      );
      const score =
        scoreDishForHousehold(d, h, ctx).totalScore +
        matches.length * 9 +
        (soon ? 28 : 0) +
        (leftovers ? 100 : 0) -
        (last.slice(-1)[0]?.dishId === d.id ? 35 : 0) +
        Math.min(
          12,
          state.meals.filter((m) => m.dishId === d.id && m.kind !== "outside")
            .length * 2,
        );
      const reason = leftovers
        ? "Två färdiga portioner finns i kylen."
        : soon
          ? "Använd " + soon.name + " medan den finns hemma."
          : matches.length
            ? matches.length + " ingredienser finns redan hemma."
            : d.timeMinutes + " minuter och passar hushållets inställningar.";
      return { dish: d, leftovers, reason, score };
    })
    .sort(
      (a, b) =>
        Number(a.dish.id === skipped) - Number(b.dish.id === skipped) ||
        b.score - a.score ||
        a.dish.id.localeCompare(b.dish.id),
    );
}
export interface BasketItem {
  need: Need;
  offer: Offer;
  packs: number;
  cost: number;
}
function matchesNeed(o: Offer, n: Need) {
  return (
    o.unit === n.unit &&
    (foodName(o.name) === n.name ||
      cleanName(o.brand + " " + o.name) === n.name)
  );
}
export function basket(
  needs: Need[],
  offers: Offer[],
  settings: Settings,
  day: string,
) {
  const rows = needs.map((need) => ({
    need,
    options: offers
      .filter((o) => current(o, day) && matchesNeed(o, need) && o.pack > 0)
      .flatMap((offer) => {
        const packs = Math.ceil(need.amount / offer.pack);
        const cost = packCost(
          offer,
          packs,
          settings.memberships.includes(offer.chain),
        );
        return cost === null ? [] : [{ need, offer, packs, cost }];
      })
      .sort((a, b) => a.cost - b.cost),
  }));
  const priced = rows.filter((r) => r.options.length);
  const candidates = (ids: string[]) => {
    const items = priced.flatMap(
      (r) => r.options.find((i) => ids.includes(i.offer.store)) ?? [],
    );
    return { items, total: items.reduce((sum, i) => sum + i.cost, 0), ids };
  };
  const order = [
    settings.primary,
    ...stores.map((s) => s.id).filter((s) => s !== settings.primary),
  ];
  const singles = order.map((id) => candidates([id]));
  const fullest = Math.max(...singles.map((s) => s.items.length));
  const comparable = singles.find((s) => s.items.length === fullest)!;
  const sameRows = (items: BasketItem[]) =>
    items.length === fullest &&
    comparable.items.every((i) =>
      items.some((j) => keyOf(j.need) === keyOf(i.need)),
    );
  const single = singles
    .filter((s) => sameRows(s.items))
    .sort((a, b) => a.total - b.total)[0];
  // Extra stops may only win on the identical priced basket.
  const pairs = order
    .flatMap((id, i) =>
      order.slice(i + 1).map((other) => candidates([id, other])),
    )
    .filter(
      (p) =>
        single.items.length > 0 &&
        p.items.length === single.items.length &&
        single.items.every((i) =>
          p.items.some((j) => keyOf(j.need) === keyOf(i.need)),
        ) &&
        new Set(p.items.map((i) => i.offer.store)).size === 2,
    )
    .sort((a, b) => a.total - b.total);
  const pair = pairs[0],
    savings = pair ? single.total - pair.total - settings.stopCost : 0;
  const best = pair && savings > 0 ? pair : single;
  return {
    items: best.items,
    total: best.total,
    single: single.total,
    net: Math.max(0, savings),
    split: best !== single,
    otherStores: rows
      .filter(
        (r) =>
          r.options.length &&
          !best.items.some((i) => keyOf(i.need) === keyOf(r.need)),
      )
      .map((r) => r.options[0]),
    missing: rows
      .filter((r) => !best.items.some((i) => keyOf(i.need) === keyOf(r.need)))
      .map((r) => r.need),
  };
}
export function shelfDays(place: Place) {
  return place === "Frys" ? 60 : place === "Kyl" ? 4 : 60;
}
export function stockUp(
  state: DailyState,
  offers: Offer[],
  needs: Need[],
  day: string,
) {
  let slots = state.settings.freezerSlots;
  const advice: {
    offer: Offer;
    count: number;
    freeze: number;
    saving: number;
    reason: string;
  }[] = [];
  const seen = new Set<string>();
  for (const offer of offers
    .filter((o) => o.deal && current(o, day) && !o.uncertain && o.pack > 0)
    .sort(
      (a, b) => a.price / a.bundle / a.pack - b.price / b.bundle / b.pack,
    )) {
    const product = cleanName(
      [offer.brand, offer.name].filter(Boolean).join(" "),
    );
    const key = product + "|" + offer.unit;
    if (seen.has(key)) continue;
    const history = state.receipts
      .filter((r) => r.day <= day)
      .flatMap((r) =>
        r.lines
          .filter((l) => cleanName(l.name) === product && l.unit === offer.unit)
          .map((l) => ({ ...l, day: r.day })),
      )
      .sort((a, b) => a.day.localeCompare(b.day));
    const dates = [...new Set(history.map((h) => h.day))];
    if (dates.length < 3) continue;
    const span = daysBetween(dates[0], dates[dates.length - 1]);
    if (span < 2 || daysBetween(dates[dates.length - 1], day) > 60) continue;
    const rates = history
      .map((h) => h.paid / (h.pack * h.count))
      .sort((a, b) => a - b);
    const ref =
      (rates[Math.floor((rates.length - 1) / 2)] +
        rates[Math.floor(rates.length / 2)]) /
      2;
    const forecast = forecasts(state, day).find(
      (f) => f.unit === offer.unit && f.name === foodName(product),
    );
    if (!forecast?.rate) continue;
    const pace = forecast.rate;
    const place = history.at(-1)!.place;
    const home = forecast.estimate;
    const now = needs
      .filter((n) => matchesNeed(offer, n))
      .reduce((v, n) => v + n.amount, 0);
    // Freezing suitability must be demonstrated by a previous purchase stored frozen.
    const freezable = history.some((h) => h.place === "Frys");
    const fresh = Math.max(
      0,
      Math.floor(
        (pace * (place === "Skafferi" ? 30 : place === "Frys" ? 0 : 4) -
          home -
          now) /
          offer.pack,
      ),
    );
    const capacity = freezable ? slots : 0;
    const max = Math.min(
      40,
      offer.limit ?? 40,
      fresh + capacity,
      Math.floor((pace * 30 - home - now) / offer.pack),
    );
    let count = 0,
      saving = 0;
    const basePacks = Math.ceil(now / offer.pack),
      member = state.settings.memberships.includes(offer.chain);
    const baseCost = basePacks ? packCost(offer, basePacks, member) : 0;
    if (baseCost === null) continue;
    for (
      let n = 1;
      n <= max && n + basePacks <= (offer.limit ?? Infinity);
      n++
    ) {
      const total = packCost(offer, n + basePacks, member);
      if (total === null) continue;
      const gain = Math.round(ref * offer.pack * n - (total - baseCost));
      if (gain > saving) {
        count = n;
        saving = gain;
      }
    }
    if (!count) continue;
    const freeze = Math.max(0, count - fresh);
    slots -= freeze;
    seen.add(key);
    advice.push({
      offer,
      count,
      freeze,
      saving,
      reason:
        dates.length +
        " köpdagar, median " +
        eachPrice(ref * offer.pack, offer.pack, offer.unit) +
        ", uppskattad åtgång " +
        qty({ amount: pace, unit: offer.unit }) +
        "/dag, hemma " +
        qty({ amount: home, unit: offer.unit }) +
        ".",
    });
  }
  return advice;
}
