import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";

test("Köket normaliserar kända portioner, behåller redaktionella recept och länkar tidigare måltider till samma rätt", () => {
  const dir = mkdtempSync(join(tmpdir(), "middagsvalet-import-"));
  const file = join(dir, "test.db");
  const fixture = join(dir, "recipes.json");
  function run(script, args = []) {
    const result = spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
      env: { ...process.env, MIDDAGSVALET_DB: file }, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  }
  function importRecipes(recipes) {
    writeFileSync(fixture, JSON.stringify(recipes));
    const reports = ["aliasReport", "unresolvedReport", "mergeCandidateReport", "reviewQueueReport", "inferredAmountReport"];
    run("scripts/import-koket.ts", ["--input=" + fixture, ...reports.map((k) => "--" + k + "=" + join(dir, k + ".json"))]);
  }
  let db;
  try {
    run("scripts/migrate.ts");
    run("scripts/seed.ts");
    db = new Database(file);
    const recipe = (id, extra) => ({
      id, sourceUrl: "https://example.invalid/" + id, title: "Tomatgryta " + id,
      ingredients: [{ raw: "400 g potatis" }], ...extra,
    });
    const known = recipe("potatis", { raw: { recipeYield: ["4", "4 portioner"] } });
    const ambiguous = recipe("linser", { recipeYield: "2–4 portioner" });
    const notPortions = recipe("bollar", { raw: { recipeYield: "12 st" } });
    const conflicting = recipe("motstridigt", { servings: 2, raw: { recipeYield: "4 portioner" } });
    const simple = recipe("tomat", { servings: 1 });
    const unknown = recipe("ris", {});
    const previous = db.prepare("SELECT * FROM dishes WHERE id='vardag-pasta'").get();
    const copy = db.prepare(`INSERT INTO dishes (id,title,sourceUrl,cuisineTags,mealType,proteinTag,timeMinutes,
      difficulty,kidFriendlyScore,ingredients,instructionsShort,allergens,tags,createdAt)
      SELECT ?,title,?,cuisineTags,mealType,proteinTag,timeMinutes,difficulty,kidFriendlyScore,
        ingredients,instructionsShort,allergens,tags,createdAt FROM dishes WHERE id='vardag-pasta'`);
    copy.run("eget-recept", null);
    copy.run("koket-1", known.sourceUrl);
    importRecipes([ambiguous, unknown, known, notPortions, simple, conflicting]);
    const read = (r) => db.prepare("SELECT * FROM dishes WHERE sourceUrl=?").get(r.sourceUrl);
    assert.deepEqual(db.prepare("SELECT * FROM dishes WHERE id='vardag-pasta'").get(), previous);
    assert.ok(db.prepare("SELECT id FROM dishes WHERE id='eget-recept'").get());
    assert.equal(read(known).id, "koket-1");
    assert.equal(read(known).servings, 2);
    assert.equal(JSON.parse(read(known).ingredients)[0].amount, 200);
    assert.equal(read(simple).servings, 2);
    assert.equal(JSON.parse(read(simple).ingredients)[0].amount, 800);
    for (const unchanged of [unknown, ambiguous, notPortions, conflicting]) {
      assert.equal(read(unchanged).servings, null);
      assert.equal(JSON.parse(read(unchanged).ingredients)[0].amount, 400);
      assert.equal(read(unchanged).mealType, "main");
    }
    const firstId = read(ambiguous).id;
    importRecipes([known, ambiguous]);
    assert.equal(read(known).id, "koket-1");
    assert.equal(read(ambiguous).id, firstId);
    assert.equal(read(unknown), undefined);
    assert.deepEqual(db.prepare("SELECT * FROM dishes WHERE id='vardag-pasta'").get(), previous);
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
