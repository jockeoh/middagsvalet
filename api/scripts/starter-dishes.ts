import type { Dish, Ingredient } from "@middagsvalet/shared";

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
    servings: 2,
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
export const starterDishes = [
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
  dish(
    "kycklingpanna",
    "Kycklingpanna med morötter och ris",
    25,
    [
      ["kycklingfilé", 280, "g", "Kott/Fisk"],
      ["morötter", 200, "g", "Frukt&Gront"],
      ["basmatiris", 140, "g", "Skafferi"],
      ["rapsolja", 1, "msk", "Skafferi"],
    ],
    "Koka riset. Skär kycklingen i små jämna bitar och morötterna i tunna skivor. Bryn kycklingen i oljan, lägg till morötterna och en skvätt vatten. Låt sjuda tills kycklingen är genomstekt och morötterna mjuka. Servera med riset.",
    [],
    "kyckling",
  ),
  dish(
    "tomatfisk",
    "Torsk i tomatsås med potatis",
    25,
    [
      ["torsk", 300, "g", "Kott/Fisk"],
      ["krossade tomater", 400, "g", "Skafferi"],
      ["potatis", 450, "g", "Frukt&Gront"],
    ],
    "Tärna potatisen och koka mjuk. Koka upp tomaterna i en låg kastrull, skär fisken i portionsbitar och sjud under lock tills fisken är färdig. Servera med potatisen.",
    ["fisk"],
    "fisk",
  ),
  dish(
    "snabblax",
    "Lax med broccoli och couscous",
    15,
    [
      ["laxfilé", 280, "g", "Kott/Fisk"],
      ["broccoli", 200, "g", "Frukt&Gront"],
      ["couscous", 140, "g", "Skafferi"],
      ["rapsolja", 1, "msk", "Skafferi"],
    ],
    "Tillaga couscousen enligt förpackningen. Dela broccolin i små buketter och koka mjuk. Skär laxen i kuber och stek dem i oljan tills de är genomstekta. Servera tillsammans.",
    ["fisk", "gluten", "vete"],
    "fisk",
  ),
];
