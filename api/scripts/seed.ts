import type { Dish } from "@middagsvalet/shared";
import { starterDishes } from "./starter-dishes";
import { db } from "../src/db";

const insert = db.prepare(`
  INSERT OR IGNORE INTO dishes (
    id, title, sourceUrl, cuisineTags, mealType, proteinTag, timeMinutes, difficulty, kidFriendlyScore,
    ingredients, instructionsShort, allergens, tags, imageUrl, createdAt, servings
  ) VALUES (
    @id, @title, @sourceUrl, @cuisineTags, @mealType, @proteinTag, @timeMinutes, @difficulty, @kidFriendlyScore,
    @ingredients, @instructionsShort, @allergens, @tags, @imageUrl, @createdAt, @servings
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

tx(starterDishes);
console.log(`Seeded ${starterDishes.length} dishes.`);
