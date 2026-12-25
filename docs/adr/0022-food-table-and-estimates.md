# ADR-0022: Values for recognised foods come from a built-in food table

- Status: accepted
- Date: 2026-12-22
- Amends: [ADR-0012](0012-vision.md) (a recognised food can be added without a search)

## Context

Recognition names the foods on a meal photo and estimates their grams, but no nutrients: a
language model never computes numbers that deterministic code owns (AGENTS.md). Until now every
recognised food had to be searched in Open Food Facts or typed in, one by one, and generic foods
("rice", "tomato") are hard to find among products.

## Decision

- **Source:** 180 common foods from Table 9 of *Nutritive Value of Foods*, USDA Home and Garden
  Bulletin 72, October 2002: a work of the United States government, so not under copyright there;
  USDA asks to be named (`THIRD-PARTY.md`). Each row keeps the bulletin's item number, portion
  weight and printed values, and values per 100 g are computed from them, so each can be looked up.
  A trace counts as 0. Rows under 14 g are left out, because the bulletin prints whole grams.
- **Where:** `packages/shared/src/foodTable.ts`. The estimate follows every keystroke in the name
  and grams, works for search too, and needs no endpoint or table in the database. The server
  checks the result like any entry and marks it `source: food_table`.
- **Matching is exact, never "similar":** the name in English or Macedonian without neutral words
  ("cooked", "sliced", "варен", "сечкан"; "grilled" and "печен" for meat and fish only). English
  plurals follow a rule, Macedonian ones are listed in the table. Better no estimate than a
  misleading one, so these have no match and the user searches or types the values: a preparation
  that changes the values ("fried rice", "raw chicken", "roast chicken" with its skin), fried or
  tinned foods prepared another way ("grilled chicken wings", "fresh sardines"), names of several
  things ("wrap", "chili", "cream", "cheese"), a variant ("2 % milk", "cola 0") and mixed dishes.
- **The search is more forgiving than the match**, because the user sees the name and picks: beginnings of
  words, tinned and frozen foods where the row is one ("canned sardines", never "canned peaches"), grams typed
  with the food, and Latin letters read as Macedonian when they find nothing else, with or without diacritics
  and digraphs; words under five letters only as whole words, so "sole" finds no pretzels ("солени переци"). A word in brackets alone finds nothing ("water" and "Tuna (in water)"), nor does "ham" find the
  hamburger. The automatic match after a photo knows none of this.
- **The food assumed is named** when another name was typed ("As Chicken breast: about …"), and the
  entry is logged under it in the user's language, so the diary says whose values it has.
- **Shown as an estimate**, with the source; nothing is logged until the user presses "Add" or
  "Add all". Open Food Facts stays for the values of a product.
- **Names** in both languages are ours. The vision request is unchanged: no identifiers, no user text.
- **Editing an entry:** the server scales the stored nutrients by new grams / old grams and keeps
  four decimals, so a tiny portion in between loses nothing. No value per 100 g is stored, so there
  is no migration. Name and nutrients can be changed for typed-in foods only.

## Alternatives

- **FoodData Central (USDA, CC0):** newer and finer. Its download was not reachable from where this
  was built; it can replace the rows later without other changes.
- **Swiss Food Composition Database:** closest to the users, with an open-data entry, but the pages
  read name its terms of use only by a link, and it has no Macedonian names either.
- **An endpoint that values foods:** a request per keystroke or a second round trip, for numbers
  that are the same for everyone.

## Consequences

- The values are from 2002 and American: good enough beside grams estimated from a photo, not for
  a diet that needs exact numbers. A sports nutritionist reviews them with the other constants
  before launch.
- Dishes of the region (ajvar, burek, tavche gravche) are not in the source and have no values.
- An entry keeps the name it was added with when the language changes.
