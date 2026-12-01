# Middagsvalet

En mobilanpassad svensk app för två personer som handlar i Karlskrona. Öppna hushållet för att se dagens middag. Under **Handla** finns en gemensam nettolista, lokala fynd och kostnaden för ett eventuellt extra stopp. Ranking och veckomeny finns under hushållets inställningar.

## Prova lokalt

Med Node 20.19+ eller senare LTS, npm och systemets byggverktyg för SQLite:

```sh
npm ci
npm run seed
npm run dev:api
# I en annan terminal i samma katalog
npm run dev:web
```

Öppna http://localhost:5173. Skapa ett konto och ett hushåll. Den andra personen kan ansluta med hushållets delningskod från sitt eget konto. För testdata kan du sätta `MIDDAGSVALET_DB` till en absolut sökväg i en befintlig katalog. Migrering och seed går att köra flera gånger. Redaktionella tvåportionsrecept läggs till om de saknas. Befintliga recept och hushåll behålls.

## Vardagsflöden

- **Idag** tillämpar tid, allergener och undvikna ingredienser, prioriterar färdiga rester och råvaror nära planeringsdatum och väger även in hushållets måltider, röster och aktuella lokala kampanjer på ingredienser som behöver köpas. Vid angivna allergener används de genomgångna startrecepten. Anteckna extra portioner när ni lagar mat. Om ni åt ute dras inga planerade råvaror av.
- **Handla** visar middagsbehov efter ungefärligt lager samt väntade vardagsköp. Kvitton och frivilliga rättelser ger en prognos för när något kan ta slut. Inköpshorisonten är fyra dagar tills återkommande besök ger underlag. En bock på listan registrerar ingen lagerökning. Mängder kan rättas direkt från listan.
- **Priser** kommer från ett begränsat urval hos [Matkollen](https://matkollen.nu/llms.txt). Prisadaptern kräver exakt lokal butik och fysisk försäljning i produktens prisobservation. Begränsad parallellitet, timeout och SQLite-cache gör att resten av appen kan användas när källan är otillgänglig. Se avläsningsdag, villkor och källänk i appen. Enstaka egna köp kan visas som daterade uppskattningar. Fullständigt sortiment, lagerevidens och personliga priser saknas.
- **Kvitto** tar emot text, PNG/JPEG/WebP och textbaserad PDF. För bild/PDF behövs `tesseract` och `pdftotext` på API-serverns sökväg (Debian/Ubuntu: `tesseract-ocr tesseract-ocr-swe poppler-utils`). Ange `RECEIPT_OCR_LANG=swe+eng` om båda språkpaketen finns. Standard är engelska. Redigera storlek, antal, förvaring och betalt radbelopp innan du bekräftar. Text och bilder avläses lokalt hos API-servern. Endast godkända varurader, butik, datum och valfritt kvittonummer sparas. Två verkliga köp med annars identiska uppgifter kan skiljas med olika kvittonummer.
- **Delning** använder en installerad webbapps delningsmottagare på kompatibla plattformar och kräver HTTPS eller localhost. Öppna källappens delningsmeny och välj Middagsvalet. Den delade filen mellanlagras i webbläsaren för granskning. Uppladdning och inklistring finns alltid. Ingen privat Kivra-/butikssynk eller betald tjänst ingår.
- **Bunkring** jämför egna daterade radpriser på samma vara och dimension. Pris, uppskattad åtgång, tillgängligt lager, planeringshorisont och ledigt frysutrymme begränsar extra antal. För frostvaror behövs dokumenterad frysförvaring samt en uppskattning av lediga förpackningsplatser. Övriga rekommendationer kan användas med tomt lager.

## Kontroll

```sh
npm run build
npm test
```

Testerna omfattar beräkning av måltider, jämförbara kassar, medlemspris/flerköp, varuförbrukning, delade inköp, hushållens åtkomst och SQLite-migrering. API-testet startar en kortlivad HTTP-server med egen databas. Matkollen, OCR och telefonens delningsmeny används inte av de deterministiska testerna.

## Arkitektur
- `apps/web`: React + Vite + TypeScript (mobil-first UI)
- `api`: Node + Express + TypeScript + SQLite (`better-sqlite3`)
- `packages/shared`: gemensamma typer + scoring + menygenerator + inköpslista

## Datamodeller (kärna)
- `UserAccount`: användare med email/displayName
- `Session`: bearer-token för auth
- `Household`: hushåll med profiler + preferenser
- `HouseholdMembership`: relation användare ↔ hushåll (`owner`/`member`)
- `Profile`: `id`, `name`, `type(adult|child)`, `pickyLevel`, `weight`
- `Dish`: `id`, `title`, `sourceUrl?`, `cuisineTags[]`, `proteinTag`, `timeMinutes`, `difficulty`, `kidFriendlyScore`, `ingredients[]`, `instructionsShort`, `allergens[]`, `tags[]`, `imageUrl`
- `RatingEvent`: like/dislike/skip per profil + hushåll
- `WeeklyMenu`: lista av `MenuDay` med score per profil och total
- `ShoppingList`: summerade ingredienser per kategori

## Scoring (V1 utan ML-träning)
- Plus: matchande kök/protein/tid/moodtags
- Minus: allergener och undvik-ingredienser
- Barn: kid-friendly vägs in extra (default child boost 1.2)
- Variation: straff för nyligen ätet/protein nyligen använt
- Historik: bonus för likes, straff för dislikes
- Aggregat: viktat snitt per profil
- Menyval: random inom top-k för variation

## Regler i menygenerator
- Antal middagar: 3-7
- Ingen allergen-matchning mot hushållets undviklista
- Ingen upprepning av samma rätt under veckan
- Huvudprotein får inte upprepas 3 dagar i rad
- I menyvyn finns `Byt rätt` (instant) och `Recept`-länk när `sourceUrl` finns

## Seeddata
- `api/scripts/seed.ts` lägger till fem startrecept för två portioner.
- Fält enligt krav + tags `comfort`, `fresh`, `spicy`, `budget`.

## API-endpoints
- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `POST /api/households` (auth)
- `POST /api/households/join` (auth + shareCode)
- `GET /api/households` (auth)
- `GET /api/households/:householdId` (auth)
- `PUT /api/households/:householdId/config` (auth)
- `GET /api/bootstrap`
- `POST /api/rate`
- `GET /api/history/:householdId`
- `POST /api/menu/generate`
- `POST /api/menu/swap`
- `POST /api/menu/swap-options`
- `POST /api/shopping-list`
- `GET /api/review/pending` (auth, osäkra recept i väntkö)
- `POST /api/review/:dishId/approve` (auth, flytta till `main`)
- `POST /api/review/:dishId/approve-with-edits` (auth, uppdatera ingrediensrader och flytta till `main`)

## Dataimport (Köket-samples)
Förväntad default-fil är `api/data/koket-samples.json`.

```bash
npm run import:koket --workspace api
```

Med explicit filväg:

```bash
npm run import:koket --workspace api -- --input=C:/path/to/koket-samples.json --replace=true
```

Normalisering vid import:
- deterministisk parser för mängd/enhet/rånamn
- canonical mapping via ingredienskatalog
- fuzzy-match med confidence score
- fallback till unresolved-queue för låg säkerhet
- metadata-rader som `Till servering`/`Topping` filtreras bort
- vid känt portionsantal räknas ingrediensmängder om till två portioner. Importer med okänt portionsantal finns kvar i tidigare vyer
- recept med osäkra nyckelmått (t.ex. `pasta 1 st`) flyttas till `pending_review` och visas inte i menyflödet

Rapporter:
- aliasdiagnostik: `api/data/ingredient_alias_report.json`
- unresolved queue: `api/data/unresolved_ingredients.json`
- merge-kandidater f\u00f6r manuell/AI-klumpning: `api/data/ingredient_merge_candidates.json`
- recept-v\u00e4nth\u00f6g: `api/data/recipe_review_queue.json`
- auto-infererade m\u00e4ngdjusteringar: `api/data/ingredient_inferred_amounts.json`
