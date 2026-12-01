import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";

import { forecasts, localDay, shiftDay } from "@middagsvalet/shared";

const dir = mkdtempSync(join(tmpdir(), "middagsvalet-test-")),
  file = join(dir, "test.db");
const env = { ...process.env, MIDDAGSVALET_DB: file };
process.env.MIDDAGSVALET_DB = file;
const { readOffers } = await import("../src/local-prices.ts");
let server, root;
async function call(path, token, body) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const r = await fetch(root + path, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json() };
}
before(async () => {
  const run = (script) => {
    const p = spawnSync(process.execPath, ["--import", "tsx", script], {
      env,
      encoding: "utf8",
    });
    assert.equal(p.status, 0, p.stderr);
  };
  run("scripts/migrate.ts");
  run("scripts/seed.ts");
  const old = new Database(file);
  old
    .prepare(
      "UPDATE dishes SET instructionsShort='Sparat användarrecept' WHERE id='vardag-pasta'",
    )
    .run();
  old.close();
  run("scripts/migrate.ts");
  run("scripts/seed.ts");
  const preserved = new Database(file);
  assert.equal(
    preserved
      .prepare("SELECT instructionsShort FROM dishes WHERE id='vardag-pasta'")
      .pluck()
      .get(),
    "Sparat användarrecept",
  );
  preserved.close();
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((r) => socket.close(r));
  root = "http://127.0.0.1:" + port;
  server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: { ...env, PORT: String(port) },
    stdio: "ignore",
  });
  for (let i = 0; i < 80; i++) {
    try {
      if ((await call("/health")).status === 200) return;
    } catch {}
    await delay(100);
  }
  throw Error("Testservern startade inte.");
});
after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((r) => server.once("exit", r));
    server.kill();
    await exited;
  }
  rmSync(dir, { recursive: true, force: true });
});
test("källa kräver exakt lokal fysisk butik, visar okända villkor och behåller kampanjens gräns", () => {
  const row = {
    chain: "willys",
    storeId: "2180",
    price: 22,
    regularPrice: 24.9,
    date: "2026-12-01",
    isOnline: false,
    isOffer: 1,
    validTo: "2026-12-06",
    offerText: "2 för 44,00 Max 4 st per köp",
    name: "Basmatiris",
    size: "500G",
  };
  const parse = (extra = {}) =>
    readOffers(
      {
        product: { id: 42, name: "Basmatiris" },
        currentPrices: [{ ...row, ...extra }],
      },
      42,
    );
  assert.equal(parse()[0].price, 4400);
  assert.equal(parse()[0].limit, 4);
  assert.equal(parse()[0].uncertain, false);
  assert.equal(parse({ isOnline: true }).length, 0);
  assert.equal(parse({ storeId: "999" }).length, 0);
  assert.equal(parse({ chain: "ica" }).length, 0);
  assert.equal(parse({ size: "350–500g" })[0].uncertain, true);
  assert.equal(
    parse({ offerText: "Personligt erbjudande" })[0].uncertain,
    true,
  );
});
test("två medlemmar delar inköp och måltider, utomstående avvisas, omförsök ger ett köp", async () => {
  const reg = async (i) =>
    (
      await call("/api/auth/register", null, {
        email: "person" + i + "@example.invalid",
        displayName: "Test " + i,
        password: "syntetiskt-test",
      })
    ).data.token;
  const [a, b, c] = await Promise.all([reg(1), reg(2), reg(3)]);
  const h = (
    await call("/api/households", a, {
      name: "Testhushåll",
      initialProfiles: [],
    })
  ).data;
  await call("/api/households/join", b, { shareCode: h.shareCode });
  const path = "/api/households/" + h.householdId + "/daily";
  assert.equal((await call(path, c)).status, 403);
  assert.equal((await call(path)).status, 401);
  const doAction = (token, version, action, id = randomUUID()) =>
    call(path, token, { version, action, id });
  const receipt = {
    day: localDay(),
    store: "Willys Pantarholmen",
    reference: "övning-1",
    lines: [
      { name: "ägg", pack: 12, unit: "st", count: 1, place: "Kyl", paid: 3990 },
      {
        name: "broccoli",
        pack: 1000,
        unit: "g",
        count: 1,
        place: "Kyl",
        paid: 2990,
      },
    ],
  };
  const id = randomUUID();
  const both = await Promise.all([
    doAction(a, 0, { type: "receipt", receipt }, id),
    doAction(b, 0, { type: "receipt", receipt }),
  ]);
  assert.deepEqual(
    both.map((r) => r.status),
    [200, 200],
  );
  assert.equal(both.filter((r) => r.data.duplicate).length, 1);
  assert.equal(
    (await doAction(a, 0, { type: "receipt", receipt }, id)).data.duplicate,
    true,
  );
  let s = (await call(path, b)).data;
  assert.equal(s.receipts.length, 1);
  assert.equal(s.stock.find((i) => i.name === "ägg").amount, 12);
  s = (
    await doAction(b, s.version, {
      type: "check",
      key: "ägg|st",
      checked: true,
    })
  ).data.state;
  assert.equal(s.receipts.length, 1);
  const old = s.version;
  s = (
    await doAction(a, s.version, {
      type: "meal",
      kind: "cooked",
      dishId: "vardag-omelett",
      extra: 2,
    })
  ).data.state;
  assert.equal(s.stock.find((i) => i.name === "ägg").amount, 4);
  assert.equal(s.leftovers[0].portions, 2);
  assert.equal(
    (
      await doAction(b, old, {
        type: "stock",
        item: { name: "ägg", unit: "st", amount: 100 },
        place: "Kyl",
        until: "",
      })
    ).status,
    409,
  );
  s = (
    await doAction(b, s.version, {
      type: "meal",
      kind: "leftover",
      dishId: "vardag-omelett",
      extra: 0,
    })
  ).data.state;
  assert.equal(s.leftovers.length, 0);
  assert.equal(s.stock.find((i) => i.name === "ägg").amount, 4);
  s = (
    await doAction(a, s.version, {
      type: "meal",
      kind: "outside",
      dishId: "vardag-pasta",
      extra: 0,
    })
  ).data.state;
  assert.equal(s.stock.find((i) => i.name === "ägg").amount, 4);
  assert.equal(s.meals.at(-1).kind, "outside");
  s = (
    await doAction(a, s.version, {
      type: "stock",
      item: { name: "ägg", unit: "st", amount: 0 },
      place: "Kyl",
      until: "",
    })
  ).data.state;
  assert.equal(s.anchors.at(-1).amount, 0);
  s = (
    await doAction(b, s.version, {
      type: "receipt",
      receipt: { ...receipt, reference: "övning-2" },
    })
  ).data.state;
  assert.equal(s.receipts.length, 2);
  assert.equal((await call(path, a)).data.version, s.version);
  assert.equal(
    (await doAction(c, s.version, { type: "choice", dishId: "vardag-pasta" }))
      .status,
    403,
  );
});

test("kvitton med och utan nummer, historiska köp och enstaka restportioner", async () => {
  const { data: { token } } = await call("/api/auth/register", null, {
    email: "avstamning@example.invalid", displayName: "Test", password: "syntetiskt-test",
  });
  const { data: { householdId } } = await call("/api/households", token, { name: "Avstämning" });
  const path = "/api/households/" + householdId + "/daily";
  let state = (await call(path, token)).data;
  const submit = async (action) => {
    const result = await call(path, token, { action, version: state.version, id: randomUUID() });
    assert.equal(result.status, 200);
    state = result.data.state;
    return result.data.duplicate;
  };
  const today = localDay();
  const rice = {name: "ris", unit: "g", amount: 50};
  const scan = {
    day: shiftDay(today, -1), store: "Butiken", reference: "",
    lines: [{name: rice.name, unit: "g", count: 1, pack: 1000, place: "Skafferi", paid: 3500}],
  };
  await submit({type: "stock", item: rice, place: "Skafferi", until: ""});
  assert.equal(await submit({type: "receipt", receipt: scan}), false);
  assert.equal(await submit({type: "receipt", receipt: {...scan, reference: "001"}}), true);
  assert.equal(await submit({type: "receipt", receipt: {...scan, reference: "002"}}), false);
  assert.equal(await submit({type: "receipt", receipt: scan}), true);
  assert.deepEqual(state.receipts.map(r => r.reference), ["001", "002"]);
  assert.equal(state.stock.find(s => s.name === "ris").amount, 50);
  const second = {...scan, day: today, reference: "003"};
  await submit({type: "receipt", receipt: second});
  assert.equal(await submit({type: "receipt", receipt: {...second, reference: ""}}), true);
  assert.equal(state.stock.filter(s => s.name === "ris").reduce((sum, s) => sum + s.amount, 0), 1050);
  const frozen = {...scan, reference: "004", lines: [{...scan.lines[0], place: "Frys"}]};
  await submit({type: "receipt", receipt: frozen});
  assert.equal(state.stock.find(s => s.place === "Frys").amount, 1000);
  assert.equal(state.anchors.at(-1).amount, 1050);
  assert.equal(forecasts(state, today).find(f => f.name === "ris").estimate, 2050);
  const meal = {type: "meal", dishId: "vardag-omelett", kind: "cooked", extra: 1};
  await submit(meal);
  await submit(meal);
  await submit({...meal, kind: "leftover", extra: 0});
  assert.equal(state.leftovers.length, 0);
});

test("prisavbrott lämnar senaste observation tillgänglig med datum", async () => {
  const { db } = await import("../src/db.ts");
  const { localOffers } = await import("../src/local-prices.ts");
  const day = localDay();
  const previous = {
    store: "2180",
    day,
    source: "https://matkollen.nu/produkt/42",
  };
  db.prepare("INSERT INTO local_prices VALUES (?,?,?)").run(
    42,
    new Date(Date.now() - 86400000).toISOString(),
    JSON.stringify([previous]),
  );
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("simulerat avbrott");
  };
  try {
    let result = localOffers();
    for (let i = 0; result.refreshing && i < 100; i++) {
      await delay(5);
      result = localOffers();
    }
    assert.equal(result.failed, true);
    assert.equal(result.refreshing, false);
    assert.deepEqual(result.offers, [previous]);
  } finally {
    globalThis.fetch = original;
  }
});
