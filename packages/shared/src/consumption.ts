import {
  cleanName,
  daysBetween,
  keyOf,
  quantity,
  shiftDay,
  type DailyState,
  type Need,
} from "./everyday";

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
function purchases(state: DailyState, n: Need) {
  const out = new Map<string, number>();
  for (const r of state.receipts)
    for (const l of r.lines) {
      if (foodName(l.name) !== foodName(n.name) || l.unit !== n.unit) continue;
      out.set(r.day, (out.get(r.day) ?? 0) + l.pack * l.count);
    }
  return out;
}
const same = (a: Need, b: Need) =>
  foodName(a.name) === foodName(b.name) && a.unit === b.unit;
export function anchor(state: DailyState, n: Need, day: string): Anchor {
  return {
    ...n,
    day,
    sameDayBought: purchases(state, n).get(day) ?? 0,
    sameDayUsed: (state.used ?? [])
      .filter((u) => same(u, n) && u.day === day)
      .reduce((v, u) => v + u.amount, 0),
  };
}
export function shoppingHorizon(state: DailyState) {
  const days = [...new Set(state.receipts.map((r) => r.day))].sort();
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
  horizon = shoppingHorizon(state),
): Forecast[] {
  const foods = new Map<string, Need>();
  for (const r of state.receipts)
    for (const l of r.lines) {
      const n = { name: foodName(l.name), unit: l.unit, amount: l.pack };
      foods.set(keyOf(n), n);
    }
  for (const a of state.anchors ?? []) foods.set(keyOf(a), a);
  const results: Forecast[] = [];
  for (const n of foods.values()) {
    const bought = purchases(state, n),
      dates = [...bought.keys()].filter((d) => d <= day).sort();
    const anchors = (state.anchors ?? []).filter(
      (a) => same(a, n) && a.day <= day,
    );
    const latest = anchors.at(-1);
    const used = (state.used ?? []).filter((u) => same(u, n) && u.day <= day);
    const packs = state.receipts
      .filter((r) => r.day <= day)
      .flatMap((r) =>
        r.lines
          .filter((l) => same({ ...l, amount: l.pack }, n))
          .map((l) => l.pack),
      );
    const typical = packs.length ? median(packs) : 0;
    const normal = dates.length ? median(dates.map((d) => bought.get(d)!)) : 0;
    const intervals: number[] = [];
    for (let i = 1; i < dates.length; i++) {
      const gap = daysBetween(dates[i - 1], dates[i]),
        prev = bought.get(dates[i - 1])!;
      if (
        gap >= 2 &&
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
    const recordedDays = [...new Set(used.map((u) => u.day))].sort();
    const mealRate =
      recordedDays.length >= 3 &&
      daysBetween(recordedDays[0], recordedDays.at(-1)!) >= 4
        ? used.reduce((v, u) => v + u.amount, 0) /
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
    const begin = latest?.day ?? dates[0] ?? day,
      span = daysBetween(begin, day);
    const added =
      dates.filter((d) => d >= begin).reduce((v, d) => v + bought.get(d)!, 0) -
      (latest?.sameDayBought ?? 0);
    // Replay only event days. Between events the model consumes its usual rate. On a meal
    // day a documented quantity replaces that day's baseline if it exceeds the estimate.
    const events = [
      ...new Set([begin, day, ...dates, ...used.map((u) => u.day)]),
    ]
      .filter((d) => d >= begin && d <= day)
      .sort();
    let estimate = latest?.amount ?? 0;
    for (let i = 0; i < events.length; i++) {
      const when = events[i],
        next = events[i + 1];
      estimate +=
        (bought.get(when) ?? 0) -
        (when === begin ? (latest?.sameDayBought ?? 0) : 0);
      const confirmed = Math.max(
        0,
        used.filter((u) => u.day === when).reduce((v, u) => v + u.amount, 0) -
          (when === begin ? (latest?.sameDayUsed ?? 0) : 0),
      );
      const elapsed = next ? daysBetween(when, next) : 0;
      estimate = Math.max(
        0,
        estimate -
          Math.max(confirmed, elapsed ? rate : 0) -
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
    const enabled =
      rate > 0 &&
      (span <= 180 || !!latest) &&
      (!dates.length || daysBetween(dates.at(-1)!, day) <= 90 || justEmpty);
    const add = justEmpty
      ? typical || 1
      : enabled && low <= shiftDay(day, horizon)
        ? Math.max(typical, Math.ceil(rate * (horizon + 1) - estimate))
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
export function plannedNeeds(needs: Need[], predictions: Forecast[]) {
  const result = needs.map((n) => ({ ...n }));
  for (const p of predictions.filter((p) => p.add > 0)) {
    const found = result.find((n) => same(n, p));
    if (found) found.amount = Math.max(found.amount, p.add);
    else result.push(quantity({ name: p.name, unit: p.unit, amount: p.add }));
  }
  return result;
}
