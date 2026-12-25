# ADR-0028: Food is added once: the entry's id comes from the client's

- Status: accepted
- Date: 2026-12-25
- Extends: [ADR-0022](0022-food-table-and-estimates.md) (the food diary)

## Context

A usual meal is logged again with one tap ("Same as yesterday", "Copy to today"), several foods at a
time. A second tap, an answer lost on the way or the same page in two tabs must not log it twice.
The same held for single foods: after a lost answer, trying again could store the food twice.

## Decision

- **The client makes an id for each request** and sends the same one when it repeats the request
  after a failure. The same request counts as a repetition for two minutes after the failure (for
  "Copy to today" also only on the same day); later it is a new wish with a new id. The primary key
  of an entry is a version 5 UUID of the user's id and that id (for a copied meal also of the entry
  copied). The same request finds its entries and answers them; two users can never meet on an id.
  No table or column is added.
- **An id is optional for single foods:** an installed phone app that sends none keeps working.
- **One lock per user** (`pg_advisory_xact_lock`, as for weights and workouts) while food is added
  with an id, so two requests at once run one after the other.
- **Two tabs have two ids**, so a copy is also refused when it is there already: "Same as yesterday"
  asks for an empty meal (`meal_not_empty`), and no copy goes to a meal that holds all of its foods
  (`foods_already_there`).
- **The client names entries, never values.** The server copies its own (name, grams, nutrients,
  source, barcode) under the rules of adding, all or none, at most 50 foods of one meal of one day.
- **A lost answer is made good at once** for "Same as yesterday": when the diary, loaded again, shows
  the foods, the client sends the same request again, which adds nothing and names the entries, so the page
  says that they were added and offers Undo.
- **Undo deletes the entries the copy answered**, by id and in one request; those gone already are
  passed over, so it can be repeated.

## Alternatives

- **A table of requests:** would also know a request whose entries are deleted, but it is one more
  table to migrate, export, erase and purge.
- **An id from what is copied** (entry, day, meal) without one from the client: the server could not
  tell a repeated request, whose entries Undo may remove, from those of another tab.

## Consequences

- A single food tried again more than two minutes after a lost answer can be stored twice. The same
  food wanted a second time within the two minutes is taken for the repetition and stored once. A
  copied meal is refused as already there in both cases.
- A request that reaches the server only after its entries were undone or deleted stores them
  again. For that, the first try must be stuck on the way for longer than the second try and the undo
  take.
- A meal copied to today, corrected, and then copied again adds its foods again, because the meal no
  longer holds all of them. The page says what was added and offers Undo.
