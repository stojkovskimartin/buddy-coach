# ADR-0027: Daily movement in the targets, and a guided start

- Status: accepted
- Date: 2026-12-25
- Extends: ADR-0023 (training energy in the targets)

## Context

The day's targets are resting energy times a factor for the day outside training, plus training.
The factor was 1.3 for everyone, because nobody was asked. Someone who works on a building site got
the same base as someone at a desk. A new athlete also met one long form and then an empty page.

## Decision

**One question with four answers** in the profile (`daily_movement`), about an ordinary day outside
training. Walks, errands and the way to work belong to it.

| Answer | Factor | DGE range |
| --- | --- | --- |
| `mostly_sitting` | 1.4 | 1.4–1.5: sitting work, little or no strenuous free time |
| `partly_on_feet` | 1.6 | 1.6–1.7: sitting work with some walking and standing; students are named here |
| `mostly_on_feet` | 1.8 | 1.8–1.9: mainly walking and standing work |
| `physical_work` | 2.0 | 2.0–2.4: physically demanding work, but also competitive athletes and very active free time |
| not answered | 1.3 | our own assumption, as before |

- **Source:** the PAL values of the German Nutrition Society (DGE). They are multiples of resting
  energy, which is what Mifflin–St Jeor estimates.
- **The lower end of each range**, because the ranges describe whole groups, and too much energy
  hides a planned weight loss. This choice is ours, not the source's.
- **Training is hardly counted twice.** The DGE adds regular sport separately (0.3 for 30–60
  minutes, 4–5 times a week); we add training by ADR-0023 instead. Its highest range is not free of
  sport, as it also names athletes and very active free time. We ask for physical work only and take
  its lower end. Walks stay in the factor and are never added; a hike counts as training, and so does a way to work
  that is logged as a ride or run, which the question therefore leaves out.
- **The safe minimum, the limit of 6,000 kcal and the caps on weight change are unchanged.** A very
  heavy athlete with physical work can reach the limit without training; the training reason then
  says 0 kcal, never less.
- **The reason under the target names the answer** as a code (`movement_…`, or `movement_assumed`),
  worded in `@buddy/shared` for web and phone.
- **The answer is not sent to the AI provider.** The coach's targets tool returns the same numbers
  and leaves the answer's code out; only `movement_assumed` stays. The privacy notice says so.

Man of 28, 79 kg, 182 cm, 5 × 60 minutes planned, nothing logged, keeping his weight
(resting energy 1,792.5 kcal; 222 kcal of training in each target):

| Answer | Without training | Target | Losing 0.5% a week |
| --- | --- | --- | --- |
| not answered | 2,330 | 2,552 | 2,118 |
| mostly sitting | 2,510 | 2,732 | 2,297 |
| on your feet part of the day | 2,868 | 3,090 | 2,656 |
| on your feet most of the day | 3,226 | 3,449 | 3,014 |
| physical work | 3,585 | 3,807 | 3,373 |

**The guided start** on the web and the phone: about you, the ordinary day, the main goal, a connection. Only the
first is needed; the others can be skipped. The step shown on coming back is the first whose answer
is not stored, so the server stores no step number. After a sign-in at a provider the athlete lands on
Connections, which says how it went, and "Continue" there leads back to the last step, also when steps
before it were skipped. Only that step's number is kept for it, in the browser's tab.

**One stored flag, `setup_open`.** "Profile without daily movement" describes both a new athlete who
left after the first step and every athlete from before. Only the start itself sets the flag, with
the first save, and clears it on the way to the overview. It is false for all existing profiles and
for those made by phone apps without the start, so none of them is ever sent into it. Web and phone read
the same flag, so a start begun on one goes on on the other.

**A change sends only what was changed.** `PATCH /profile` changes the fields sent on the profile as it is
stored, under one row lock. A client that reads the whole profile and writes it back can undo a weight from
a scale, an answer given elsewhere or the end of the start.
Web and phone use it for the language, each step of the start and the profile form, which sends only the
fields that were touched. A failed save may have been stored although its answer was lost, so what it sent
counts as touched until a save succeeds, also when the old value is typed back.
The profile is created with `PUT`. A weight import takes the same lock, so a
weight and its source always belong together.

**Fields left out are kept.** `PUT /profile` also replaces the profile, but installed phone apps do not
know the two fields; without them the stored values stay. `daily_movement: null` clears the answer.

## Alternatives

- **The earlier factors of the engine (1.2, 1.3, 1.4, 1.55):** no source for them, and the DGE gives
  1.2–1.3 to people who are bedridden or can hardly move.
- **The FAO/WHO/UNU classes (1.40–1.69, 1.70–1.99, 2.00–2.40):** they describe whole lifestyles, and
  the middle example contains an hour of exercise, so training would count twice.
- **The middle of the ranges:** 90 to 360 kcal more a day in the example; the nutritionist decides.
- **1.4 for athletes who have not answered:** would raise everyone's target without asking.
- **A mark in the browser instead of `setup_open`:** lost on another device, and on a shared one it
  could send somebody else into the start.
- **A version number on the profile, refusing an older one:** the athlete would have to solve conflicts
  between fields that have nothing to do with each other.
- **Saving the profile only after the second step:** loses the first form when the athlete leaves.

## Consequences

- Every answer raises the target, "mostly sitting" by about 180 kcal in the example. The assumption
  for athletes who have not answered is therefore careful, and says that it is one.
- A person's real need can differ clearly from any such factor. Maintenance measured from intake and
  weight would correct it (backlog).
- Somebody who sits all day and walks for an hour as exercise has to choose the second answer; the
  question says that walks count here.
- The coach can say that daily movement is included, but not which answer was given.
- Around the safe minimum or the daily maximum an answer can leave the target as it was, although the
  texts say that every answer raises it.
- The phone's last step offers its own health app, with sleep and recovery as a choice of its own
  (ADR-0026); accounts are connected on the web.

## Sources

Read on 2026-12-24 through a fetch tool that summarises, so the wording should be checked at the source
in the nutritionist's review.

- DGE, *FAQ Energie* (2015): PAL ranges by kind of day and the addition for sport.
- gesundheit.gv.at, *Grundumsatz*: the same five ranges, naming the DGE among its sources. It does not
  mention the addition for sport.
- FAO/WHO/UNU, *Human energy requirements* (2001), chapter 5: the lifestyle classes above.
