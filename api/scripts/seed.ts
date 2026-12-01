import type { Dish, Ingredient } from "@middagsvalet/shared";
import { db } from "../src/db";

type Row = [string, number, string, Ingredient["category"]];
function dish(
  id: string,
  title: string,
  time: number,
  rows: Row[],
  steps: string,
  allergens: string[] = [],
  protein = "vegetariskt",
): Dish {
  return {
    id: "vardag-" + id,
    title,
    timeMinutes: time,
    ingredients: rows.map(([name, amount, unit, category]) => ({
      name,
      amount,
      unit,
      category,
    })),
    instructionsShort: steps,
    allergens,
    proteinTag: protein,
    cuisineTags: ["husman"],
    tags: ["budget"],
    difficulty: "easy",
    kidFriendlyScore: 65,
  };
}
const dishes = [
  dish(
    "linsgryta",
    "Tomatgryta med röda linser och basmatiris",
    25,
    [
      ["röda linser", 120, "g", "Skafferi"],
      ["krossade tomater", 400, "g", "Skafferi"],
      ["basmatiris", 140, "g", "Skafferi"],
    ],
    "Koka riset enligt förpackningen. Skölj linserna. Sjud dem med tomaterna och 3 dl vatten i 15–20 minuter tills de är mjuka. Smaka av och servera med riset.",
  ),
  dish(
    "pasta",
    "Spaghetti med tomat och morot",
    20,
    [
      ["spaghetti", 180, "g", "Skafferi"],
      ["krossade tomater", 400, "g", "Skafferi"],
      ["morötter", 150, "g", "Frukt&Gront"],
    ],
    "Koka spaghettin. Riv morötterna grovt och sjud dem i tomaterna i tio minuter. Vänd ned pastan i såsen.",
    ["gluten", "vete"],
  ),
  dish(
    "omelett",
    "Broccoliomelett för två",
    15,
    [
      ["ägg", 4, "st", "Mejeri"],
      ["broccoli", 200, "g", "Frukt&Gront"],
    ],
    "Dela broccolin smått. Sjud i lite vatten i en nonstickpanna i fem minuter. Häll av, vispa äggen och häll över. Tillaga under lock på låg värme tills äggen har stannat.",
    ["ägg"],
  ),
  dish(
    "potatis",
    "Potatis- och morotssoppa",
    30,
    [
      ["potatis", 500, "g", "Frukt&Gront"],
      ["morötter", 200, "g", "Frukt&Gront"],
      ["röda linser", 80, "g", "Skafferi"],
    ],
    "Tärna potatis och morötter. Skölj linserna. Sjud alltsammans i 7 dl vatten cirka 20 minuter tills allt är mjukt. Mixa om ni vill och smaka av.",
  ),
  dish(
    "rispanna",
    "Rispanna med ägg och broccoli",
    25,
    [
      ["basmatiris", 140, "g", "Skafferi"],
      ["ägg", 3, "st", "Mejeri"],
      ["broccoli", 250, "g", "Frukt&Gront"],
    ],
    "Koka riset och låt små broccolibuketter sjuda med de sista fyra minuterna. Häll av. Rör ned vispade ägg i en varm nonstickpanna med riset tills de stannat.",
    ["ägg"],
  ),
];
const insert = db.prepare(`
  INSERT OR IGNORE INTO dishes (
    id, title, sourceUrl, cuisineTags, mealType, proteinTag, timeMinutes, difficulty, kidFriendlyScore,
    ingredients, instructionsShort, allergens, tags, imageUrl, createdAt
  ) VALUES (
    @id, @title, @sourceUrl, @cuisineTags, @mealType, @proteinTag, @timeMinutes, @difficulty, @kidFriendlyScore,
    @ingredients, @instructionsShort, @allergens, @tags, @imageUrl, @createdAt
  )
`);

const tx = db.transaction((entries: Dish[]) => {
  for (const dish of entries) {
    insert.run({
      ...dish,
      sourceUrl: null,
      imageUrl: null,
      cuisineTags: JSON.stringify(dish.cuisineTags),
      mealType: "main",
      ingredients: JSON.stringify(dish.ingredients),
      allergens: JSON.stringify(dish.allergens),
      tags: JSON.stringify(dish.tags),
      createdAt: new Date().toISOString(),
    });
  }
});

tx(dishes);
console.log(`Seeded ${dishes.length} dishes.`);
