import { describe, expect, it } from "vitest";
import {
  anchor,
  emptyDay,
  forecasts,
  plannedNeeds,
  shiftDay,
  type Receipt,
} from "../src";

const milk = { name: "mjölk", unit: "ml", amount: 1000 };
const start = "2026-01-01";
const on = (offset: number) => shiftDay(start, offset);
function receipt(day: string, count = 1): Receipt {
  return {
    day,
    store: "Testbutik",
    reference: "",
    lines: [
      {
        name: milk.name,
        unit: "ml",
        pack: 1000,
        count,
        place: "Kyl",
        paid: 1500 * count,
      },
    ],
  };
}
function regular(purchases: number, gap: number) {
  const state = emptyDay();
  state.receipts = Array.from({ length: purchases }, (_, i) =>
    receipt(on(i * gap)),
  );
  return state;
}

describe("förbrukningsprognosens tidsgränser", () => {
  it("fortsätter ge inköpsråd när hushållet har handlat regelbundet i mer än ett halvår", () => {
    const state = regular(41, 5);
    const [active] = forecasts(state, on(204));
    expect(active.rate).toBe(200);
    expect(active.estimate).toBe(200);
    expect(active.add).toBeGreaterThan(0);

    expect(forecasts(state, on(300))[0]).toMatchObject({ rate: 0, add: 0 });
    state.anchors = [anchor(state, { ...milk, amount: 300 }, on(300))];
    expect(forecasts(state, on(300))[0]).toMatchObject({
      rate: 200,
      estimate: 300,
    });
  });

  it("lär sig en daglig inköpsrytm och räknar ihop flera kvitton samma dag", () => {
    const state = regular(8, 1);
    state.receipts.push(receipt(on(7)));
    const [forecast] = forecasts(state, on(8));
    expect(forecast).toMatchObject({ rate: 1000, estimate: 1000 });
  });

  it("räknar bara användning efter en avstämning som gjorts efter dagens måltid", () => {
    const state = regular(5, 4);
    state.used = [{ ...milk, day: on(17), amount: 400 }];
    state.anchors = [anchor(state, { ...milk, amount: 600 }, on(17))];
    expect(forecasts(state, on(18))[0].estimate).toBe(600);

    state.used.push({ ...milk, day: on(17), amount: 100 });
    expect(forecasts(state, on(18))[0].estimate).toBe(500);
    expect(forecasts(state, on(19))[0].estimate).toBe(250);
  });

  it("behåller en prognos över uppehåll som förklaras av senaste storinköpet", () => {
    const state = regular(6, 14);
    state.receipts.push(receipt(on(84), 8));
    const [forecast] = forecasts(state, on(184));
    expect(forecast.rate).toBeCloseTo(1000 / 14);
    expect(forecast.estimate).toBeCloseTo(8000 - (100 * 1000) / 14);
    expect(forecast.add).toBeGreaterThan(0);
  });

  it("reserverar mjölk även till dagarna efter en stor middag och drar av lagret en gång", () => {
    const state = regular(5, 4);
    const predictions = forecasts(state, on(16), 4);
    expect(predictions[0]).toMatchObject({ rate: 250, estimate: 1000 });

    const needs = plannedNeeds(
      [milk],
      predictions,
      [{ ...milk, amount: 2, unit: "l" }],
      4,
    );
    expect(needs[0].amount).toBe(2000); // 2000 ml to cook + 4 × 250 ml - 1000 ml at home
    const smallDinner = [{ ...milk, amount: 250 }];
    expect(plannedNeeds([], predictions, smallDinner, 4)[0].amount).toBe(
      predictions[0].add,
    );

    state.receipts.push(receipt(on(16), 3));
    const stocked = forecasts(state, on(16), 4);
    expect(plannedNeeds([], stocked, [{ ...milk, amount: 2000 }], 4)).toEqual(
      [],
    );
  });
});
