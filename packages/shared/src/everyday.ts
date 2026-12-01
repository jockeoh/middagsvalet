import {
  forecasts,
  foodName,
  type Anchor,
  type Forecast,
  type Use,
} from "./consumption";
import type { Dish, Household, ScoreContext } from "./types";
import { scoreDishForHousehold } from "./scoring";
import { cleanName } from "./ingredient-normalization";
import { fitsHousehold } from "./dish-restrictions";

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
export { cleanName };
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
export function estimatedStock(
  stock: Stock[],
  predictions: Forecast[],
  day: string,
): Stock[] {
  const remaining = new Map(
    predictions.filter((p) => p.rate > 0).map((p) => [keyOf(p), p.estimate]),
  );
  // Earlier batches are consumed first. Allocate what remains to the freshest batches.
  const usable = stock
    .filter((s) => usefulStock(s, day))
    .sort(
      (a, b) =>
        (b.until || "9999").localeCompare(a.until || "9999") ||
        b.updated.localeCompare(a.updated),
    );
  return usable.flatMap((s) => {
    const key = keyOf(s);
    const limit = remaining.get(key);
    if (limit === undefined) return [s];
    const amount = Math.min(limit, s.amount);
    remaining.set(key, limit - amount);
    return amount > 0 ? [{ ...s, amount }] : [];
  });
}

export function availableLeftovers(
  state: DailyState,
  dishId: string | undefined,
  day: string,
): Leftover[] {
  return state.leftovers
    .filter(
      (l) =>
        (!dishId || l.dishId === dishId) &&
        l.portions > 0 &&
        l.day <= day &&
        daysBetween(l.day, day) <= 2,
    )
    .sort((a, b) => a.day.localeCompare(b.day));
}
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
export function eligibleDish(d: Dish, h: Household) {
  return (
    (!d.id.startsWith("koket-") || d.servings === 2) && fitsHousehold(d, h)
  );
}
export function dinners(
  dishes: Dish[],
  h: Household,
  ctx: ScoreContext,
  state: DailyState,
  day: string,
  offers: Offer[] = [],
) {
  const last = state.meals.slice(-4);
  const skipped =
    last.at(-1)?.kind === "outside" ? last.at(-1)?.dishId : undefined;
  const offersByIngredient = new Map<string, Offer[]>();
  for (const o of offers) {
    if (
      !o.deal ||
      !current(o, day) ||
      o.uncertain ||
      o.pack <= 0 ||
      (o.member && !state.settings.memberships.includes(o.chain))
    )
      continue;
    const branded = { name: o.brand + " " + o.name, unit: o.unit };
    for (const key of new Set([keyOf(o), keyOf(branded)])) {
      const group = offersByIngredient.get(key);
      if (group) group.push(o);
      else offersByIngredient.set(key, [o]);
    }
  }
  const quantities = new Map<string, number>();
  const useSoon = new Map<string, Stock>();
  for (const s of state.stock) {
    if (!usefulStock(s, day) || s.amount <= 0) continue;
    const key = keyOf(s);
    quantities.set(key, (quantities.get(key) ?? 0) + s.amount);
    if (s.until && daysBetween(day, s.until) <= 3) useSoon.set(key, s);
  }
  const leftoverPortions = new Map<string, number>();
  for (const l of availableLeftovers(state, undefined, day)) {
    leftoverPortions.set(
      l.dishId,
      (leftoverPortions.get(l.dishId) ?? 0) + l.portions,
    );
  }
  return dishes
    .filter((d) => eligibleDish(d, h) && !/^dish-\d+$/.test(d.id))
    .map((d) => {
      const leftovers = (leftoverPortions.get(d.id) ?? 0) >= 2;
      const ingredients = new Map<string, Need>();
      for (const row of d.ingredients) {
        const need = quantity(row);
        const key = keyOf(need);
        need.amount += ingredients.get(key)?.amount ?? 0;
        ingredients.set(key, need);
      }
      const stockedIngredients = [...ingredients.keys()].filter((key) =>
        quantities.has(key),
      ).length;
      const soon = [...ingredients.keys()]
        .map((key) => useSoon.get(key))
        .find(Boolean);
      const deals = [...ingredients.entries()].filter(([key, ingredient]) => {
        const missing = ingredient.amount - (quantities.get(key) ?? 0);
        if (missing <= 0) return false;
        return offersByIngredient.get(key)?.some((o) => {
          const packs = Math.ceil(missing / o.pack);
          if (Math.min(packs, o.limit ?? packs) < o.bundle) return false;
          const cost = packCost(o, packs, true);
          return (
            cost !== null && (o.regular === null || cost < packs * o.regular)
          );
        });
      });
      const score =
        scoreDishForHousehold(d, h, ctx).totalScore +
        stockedIngredients * 9 +
        Math.min(deals.length, 2) * 5 +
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
          : deals.length
            ? "Lokalt erbjudande på " +
              deals[0][1].name +
              " som behövs till middagen."
            : stockedIngredients
              ? stockedIngredients +
                (stockedIngredients === 1
                  ? " ingrediens finns"
                  : " ingredienser finns") +
                " redan hemma."
              : d.timeMinutes + " minuter och passar hushållets inställningar.";
      return { dish: d, leftovers, reason, score };
    })
    .sort(
      (a, b) =>
        Number(a.dish.id === skipped) - Number(b.dish.id === skipped) ||
        Number(b.leftovers) - Number(a.leftovers) ||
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
    (foodName(o.name) === foodName(n.name) ||
      foodName(o.brand + " " + o.name) === foodName(n.name))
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
  predictions = forecasts(state, day),
  plannedItems = basket(needs, offers, state.settings, day).items,
) {
  let slots = state.settings.freezerSlots;
  const plannedStores = new Set(plannedItems.map((i) => i.offer.store));
  if (!plannedStores.size) plannedStores.add(state.settings.primary);
  const byFood = new Map<string, Offer[]>();
  for (const o of offers) {
    if (
      !o.deal ||
      !current(o, day) ||
      o.uncertain ||
      !o.pack ||
      (o.member && !state.settings.memberships.includes(o.chain))
    )
      continue;
    const key = keyOf({
      ...o,
      name: [o.brand, o.name].filter(Boolean).join(" "),
    });
    const group = byFood.get(key);
    if (group) group.push(o);
    else byFood.set(key, [o]);
  }
  function candidate(offer: Offer, forecast: Forecast) {
    const product = cleanName(
      [offer.brand, offer.name].filter(Boolean).join(" "),
    );
    const member = state.settings.memberships.includes(offer.chain);
    const history = state.receipts
      .filter((r) => r.day <= day)
      .flatMap((r) =>
        r.lines
          .filter((l) => cleanName(l.name) === product && l.unit === offer.unit)
          .map((l) => ({ ...l, day: r.day })),
      )
      .sort((a, b) => a.day.localeCompare(b.day));
    const dates = [...new Set(history.map((h) => h.day))];
    if (dates.length < 3) return;
    const span = daysBetween(dates[0], dates[dates.length - 1]);
    if (span < 2 || daysBetween(dates[dates.length - 1], day) > 60) return;
    const rates = history
      .map((h) => h.paid / (h.pack * h.count))
      .sort((a, b) => a - b);
    const ref =
      (rates[Math.floor((rates.length - 1) / 2)] +
        rates[Math.floor(rates.length / 2)]) /
      2;
    const pace = forecast.rate;
    const place = history.at(-1)!.place;
    const home = forecast.estimate;
    const now = needs
      .filter((n) => matchesNeed(offer, n))
      .reduce((v, n) => {
        const planned = plannedItems.find((i) => keyOf(i.need) === keyOf(n));
        return v + (planned ? planned.packs * planned.offer.pack : n.amount);
      }, 0);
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
    // The existing basket's discount only transfers when its packs are bought on this exact offer.
    const sameOffer = plannedItems.filter((i) => i.offer === offer);
    const basePacks = sameOffer.reduce((v, i) => v + i.packs, 0);
    const baseCost = sameOffer.reduce((v, i) => v + i.cost, 0);
    const stopCost = plannedStores.has(offer.store)
      ? 0
      : state.settings.stopCost;
    for (
      let n = 1;
      n <= max && n + basePacks <= (offer.limit ?? Infinity);
      n++
    ) {
      const total = packCost(offer, n + basePacks, member);
      if (total === null) continue;
      const gain = Math.round(
        ref * offer.pack * n - (total - baseCost) - stopCost,
      );
      if (gain > saving) {
        count = n;
        saving = gain;
      }
    }
    if (!count) return;
    const freeze = Math.max(0, count - fresh);
    return {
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
        "." +
        (stopCost
          ? " Extra stopp på " + money(stopCost) + " är medräknat."
          : ""),
    };
  }
  const advice = [];
  for (const forecast of predictions) {
    const options = byFood.get(keyOf(forecast));
    if (!options || !forecast.rate) continue;
    // One consumption budget per food, including when multiple brands have separate price histories.
    const best = options
      .flatMap((o) => candidate(o, forecast) ?? [])
      .sort((a, b) => b.saving - a.saving || a.count - b.count)[0];
    if (best) {
      advice.push(best);
      slots -= best.freeze;
    }
  }
  return advice;
}
