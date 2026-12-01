import express, { type Router } from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  anchor,
  availableLeftovers,
  foodName,
  cleanName,
  eligibleDish,
  emptyDay,
  keyOf,
  localDay,
  quantity,
  shelfDays,
  shiftDay,
  stores,
  usefulStock,
  type DailyState,
  type Dish,
  type Household,
  type Need,
  type Place,
  type Receipt,
  type Stock,
} from "@middagsvalet/shared";
import { db } from "./db";
import { localOffers } from "./local-prices";
import { extractReceipt } from "./receipt-file";

const label = z.string().trim().min(1).max(100);
const day = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/)
  .refine(
    (d) =>
      Number.isFinite(Date.parse(d)) &&
      new Date(d).toISOString().slice(0, 10) === d,
  );
const place = z.enum(["Kyl", "Frys", "Skafferi"]);
const unit = z.enum(["g", "ml", "st"]);
const amount = z.number().finite().min(0).max(1_000_000);
const need = z.object({ name: label, unit, amount });
const line = z.object({
  name: label,
  count: z.number().int().min(1).max(1000),
  unit,
  pack: amount.positive(),
  paid: z.number().int().positive().max(10000000),
  place,
});
const receipt = z.object({
  store: label,
  day: day.refine((v) => v <= localDay()),
  reference: z.string().trim().max(60),
  lines: z.array(line).min(1).max(250),
});
const storeIds = stores.map((s) => s.id);
const settings = z.object({
  primary: z.string().refine((id) => storeIds.includes(id)),
  stopCost: z.number().int().min(0).max(100000),
  memberships: z.array(z.enum(["willys", "hemkop", "ica", "citygross"])).max(4),
  freezerSlots: z.number().int().min(0).max(100),
});
const action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("receipt"), receipt }),
  z.object({
    type: z.literal("stock"),
    item: need,
    place,
    until: day.or(z.literal("")),
  }),
  z.object({
    type: z.literal("freeze"),
    item: need,
    from: z.enum(["Kyl", "Skafferi"]),
    until: day.or(z.literal("")),
  }),
  z.object({ type: z.literal("extra"), item: need }),
  z.object({ type: z.literal("check"), key: label, checked: z.boolean() }),
  z.object({ type: z.literal("settings"), settings }),
  z.object({ type: z.literal("choice"), dishId: label }),
  z.object({
    type: z.literal("meal"),
    kind: z.enum(["outside", "cooked", "leftover"]),
    dishId: z.string().max(100),
    extra: z.number().int().min(0).max(20),
  }),
]);
const command = z.object({
  id: z.string().uuid(),
  version: z.number().int().nonnegative(),
  action,
});
function stateFor(id: string): DailyState {
  const row = db
    .prepare("SELECT state FROM daily_households WHERE householdId=?")
    .get(id) as { state: string } | undefined;
  return row ? JSON.parse(row.state) : emptyDay();
}
export function addStock(
  state: DailyState,
  item: Need,
  place: Place,
  day: string,
  until: string,
) {
  const prev = state.stock.find(
    (s) => keyOf(s) === keyOf(item) && s.place === place && s.until === until,
  );
  if (prev) {
    prev.amount += item.amount;
    prev.updated = day;
  } else
    state.stock.push({
      ...item,
      name: cleanName(item.name),
      place,
      updated: day,
      until,
    });
}
function consume(batches: Stock[], amount: number) {
  for (const s of batches.sort((a, b) =>
    (a.until || "9999").localeCompare(b.until || "9999"),
  )) {
    const take = Math.min(s.amount, amount);
    s.amount -= take;
    amount -= take;
    if (amount <= 0) break;
  }
}
function applyPurchase(state: DailyState, receipt: Receipt) {
  for (const line of receipt.lines) {
    const item = { name: foodName(line.name), amount: line.pack * line.count, unit: line.unit };
    let alreadyCounted = false;
    for (const observation of state.anchors ?? []) {
      if (observation.day <= receipt.day || keyOf(observation) !== keyOf(item)) continue;
      // A count supersedes earlier purchases in that location. Counts of other places
      // kept a household-wide total that was still missing this late receipt.
      if (!observation.place || observation.place === line.place) {
        alreadyCounted = true;
        break;
      }
      observation.amount += item.amount;
    }
    if (alreadyCounted) continue;
    addStock(state, item, line.place, receipt.day, shiftDay(receipt.day, shelfDays(line.place)));
    state.checked = state.checked.filter((k) => k !== keyOf(item));
  }
}
function fingerprint(r: Receipt, byContents = false) {
  const rows = r.lines
    .map((l) => [cleanName(l.name), l.count, l.pack, l.unit, l.paid].join("|"))
    .sort();
  return createHash("sha256")
    .update(
      JSON.stringify([
        cleanName(r.store),
        r.day,
        !byContents && r.reference ? cleanName(r.reference) : rows,
      ]),
    )
    .digest("hex");
}
export function dailyRouter(dishes: () => Dish[]): Router {
  const router = express.Router({ mergeParams: true });
  const hid = (req: express.Request) => String(req.params.householdId);
  function view(id: string, state: DailyState) {
    const votes = db
      .prepare(
        "SELECT profileId,dishId,reaction FROM rating_events WHERE householdId=? ORDER BY id DESC LIMIT 1000",
      )
      .all(id) as { profileId: string; dishId: string; reaction: string }[];
    const p = db
      .prepare(
        "SELECT maxTimeMinutes,avoidAllergens,avoidIngredients FROM household_preferences WHERE householdId=?",
      )
      .get(id) as {
      maxTimeMinutes: number;
      avoidAllergens: string;
      avoidIngredients: string;
    };
    return {
      ...state,
      votes,
      restrictions: {
        maxTimeMinutes: p.maxTimeMinutes,
        avoidAllergens: JSON.parse(p.avoidAllergens),
        avoidIngredients: JSON.parse(p.avoidIngredients),
      },
    };
  }
  router.get("/", (req, res) => res.json(view(hid(req), stateFor(hid(req)))));
  router.get("/offers", (_req, res) => res.json(localOffers()));
  router.post(
    "/file",
    express.raw({
      type: ["image/png", "image/jpeg", "image/webp", "application/pdf"],
      limit: "8mb",
    }),
    async (req, res) => {
      try {
        res.json({
          text: await extractReceipt(req.body, req.get("content-type") ?? ""),
        });
      } catch (e) {
        res.status(422).json({ error: (e as Error).message });
      }
    },
  );
  router.post("/", (req, res) => {
    const parsed = command.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: "Kontrollera datum, mängder och obligatoriska fält." });
      return;
    }
    const { id, action: a, version } = parsed.data,
      householdId = hid(req),
      today = localDay();
    try {
      const result = db
        .transaction(() => {
          const state = stateFor(householdId);
          if (
            db
              .prepare(
                "SELECT 1 FROM daily_commands WHERE householdId=? AND commandId=?",
              )
              .get(householdId, id)
          )
            return { state, duplicate: true };
          let duplicate = false;
          if (a.type === "receipt") {
            const r = a.receipt;
            if (!db.prepare("INSERT OR IGNORE INTO daily_receipts VALUES (?,?)")
              .run(householdId, fingerprint(r)).changes)
              return { state, duplicate: true };

            // A second phone may read the same receipt without capturing its number.
            const contents = fingerprint(r, true);
            const previous = state.receipts.find((seen) =>
              (!r.reference || !seen.reference) && seen.day === r.day &&
              cleanName(seen.store) === cleanName(r.store) && fingerprint(seen, true) === contents
            );
            if (previous) {
              if (!r.reference) return { state, duplicate: true };
              previous.reference = r.reference;
              duplicate = true;
            } else {
              state.receipts.push(r);
              applyPurchase(state, r);
            }
          } else {
            if (version !== state.version)
              throw new Error(
                "Hushållet har ändrats. Kontrollera senaste uppgifter och försök igen.",
              );
            if (a.type === "stock") {
              state.stock = state.stock.filter(
                (s) => keyOf(s) !== keyOf(a.item) || s.place !== a.place,
              );
              if (a.item.amount)
                addStock(state, a.item, a.place, today, a.until);
              const total = state.stock
                .filter((s) => keyOf(s) === keyOf(a.item))
                .reduce((v, s) => v + s.amount, 0);
              (state.anchors ??= []).push({
                ...anchor(
                  state,
                  { ...a.item, name: foodName(a.item.name), amount: total },
                  today,
                ),
                place: a.place,
              });
            }
            if (a.type === "freeze") {
              const batches = state.stock.filter(
                (s) =>
                  keyOf(s) === keyOf(a.item) &&
                  s.place === a.from &&
                  usefulStock(s, today),
              );
              if (
                !a.item.amount ||
                batches.reduce((v, s) => v + s.amount, 0) < a.item.amount
              )
                throw new Error("Mängden finns inte på vald plats.");
              consume(batches, a.item.amount);
              addStock(state, a.item, "Frys", today, a.until);
            }
            if (a.type === "extra") {
              state.extras = state.extras.filter(
                (n) => keyOf(n) !== keyOf(a.item),
              );
              if (a.item.amount)
                state.extras.push({ ...a.item, name: cleanName(a.item.name) });
              state.checked = state.checked.filter((k) => k !== keyOf(a.item));
            }
            if (a.type === "check") {
              state.checked = state.checked.filter((k) => k !== a.key);
              if (a.checked) state.checked.push(a.key);
            }
            if (a.type === "settings") state.settings = a.settings;
            if (a.type === "choice" || a.type === "meal") {
              const p = db
                .prepare(
                  "SELECT maxTimeMinutes,avoidAllergens,avoidIngredients FROM household_preferences WHERE householdId=?",
                )
                .get(householdId) as {
                maxTimeMinutes: number;
                avoidAllergens: string;
                avoidIngredients: string;
              };
              const h = {
                preferences: {
                  ...p,
                  avoidAllergens: JSON.parse(p.avoidAllergens),
                  avoidIngredients: JSON.parse(p.avoidIngredients),
                },
              } as Household;
              const d = dishes().find((d) => d.id === a.dishId);
              if (
                (a.type === "choice" || a.kind !== "outside") &&
                (!d || !eligibleDish(d, h))
              )
                throw new Error(
                  "Rätten passar inte hushållets aktuella inställningar.",
                );
              if (a.type === "choice") state.choice = a.dishId;
              else {
                if (a.kind === "cooked" && d) {
                  for (const i of d.ingredients.map(quantity)) {
                    const amount = (i.amount * (2 + a.extra)) / 2;
                    consume(
                      state.stock.filter(
                        (s) => keyOf(s) === keyOf(i) && usefulStock(s, today),
                      ),
                      amount,
                    );
                    (state.used ??= []).push({ ...i, amount, day: today });
                  }
                  if (a.extra)
                    state.leftovers.push({
                      dishId: d.id,
                      day: today,
                      portions: a.extra,
                    });
                }
                if (a.kind === "leftover") {
                  const batches = availableLeftovers(state, a.dishId, today);
                  if (batches.reduce((sum, b) => sum + b.portions, 0) < 2)
                    throw new Error("Det finns inte två portioner kvar.");
                  let remaining = 2;
                  for (const batch of batches) {
                    const take = Math.min(remaining, batch.portions);
                    batch.portions -= take;
                    remaining -= take;
                    if (!remaining) break;
                  }
                }
                state.meals.push({
                  day: today,
                  dishId: a.dishId,
                  kind: a.kind,
                });
                state.choice = "";
                state.checked = [];
              }
            }
          }
          state.stock = state.stock.filter((s) => s.amount > 0.001);
          state.leftovers = state.leftovers.filter((l) => l.portions > 0);
          state.version++;
          db.prepare("INSERT INTO daily_commands VALUES (?,?)").run(
            householdId,
            id,
          );
          db.prepare(
            "INSERT INTO daily_households VALUES (?,?) ON CONFLICT(householdId) DO UPDATE SET state=excluded.state",
          ).run(householdId, JSON.stringify(state));
          return { state, duplicate };
        })
        .immediate();
      res.json({ ...result, state: view(householdId, result.state) });
    } catch (e) {
      res.status(409).json({ error: (e as Error).message });
    }
  });
  return router;
}
