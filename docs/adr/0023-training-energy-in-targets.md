# ADR-0023: Training energy in the day's targets comes from the logged workouts

- Status: accepted
- Date: 2026-12-23
- Extended by: [ADR-0027](0027-daily-movement.md) (the lifestyle factor follows the athlete's daily movement; the examples below use 1.3, the value until it is answered)

## Context

The day's targets are resting energy × the lifestyle factor plus 75% of the training energy
([science.md](../science.md)). Training energy was always an estimate from the time the user has
available, spread evenly over the week. Workouts are logged by hand or arrive from phones, files
and accounts, with calories that mean different things and sometimes twice (ADR-0007).

## Decision

**Which energy counts today** (`nutrition/domain.py`, computed on every read, nothing stored):

1. **Nothing logged today:** the planned estimate, and the reason says it is one.
2. **Rest day:** when the six days before already hold the planned number of training days, nothing
   is added. The estimate is a weekly average, so a rest day would otherwise get energy that the
   training days have already received in full.
3. **Training logged:** the larger of the day's workouts, added up, and the estimate of rule 1 or 2.
   So the workouts replace the estimate as soon as they hold more energy, and a logged session
   never lowers the target. When the estimate is still higher, the reason says that it counts.

A training day in rule 2 is a day with at least 75% of a planned session's minutes. "Today" and a
workout's day are in the profile's time zone; a workout belongs to the day it starts. An edit or
deletion counts at once, up or down.

**With measured maintenance** (from the intake and weight of the last 28 days, `measured_maintenance`)
the usual training is already in the number, so rules 1 and 2 add nothing, and rule 3 adds only what
today's logged workouts hold beyond a usual training day: the logged training energy of the measured
days divided by their training days, again at 75% and up to 6,000 kcal. Less than the usual never
lowers the target. The usual comes from logged workouts, not from the plan: with training that was
done but not logged the target is too high rather than too low.

Added in a week, on top of the measured maintenance (man of 79 kg, runs of equal length):

| Usual week | One run (75%) | Usual week done | One run half as long again |
| --- | --- | --- | --- |
| 5 × 60 min | 516 | 0 | 207 |
| 3 × 60 min | 516 | 0 | 172 |
| 3 × 90 min | 775 | 0 | 258 |
| 2 × 120 min | 1,033 | 0 | 258 |

Comparing each run with the average over all days instead would add 738, 885, 1,328 and 1,475 kcal to
the usual week. The price: a usual session on an extra day adds nothing that day; it reaches the
target through the next measured days.

The measured maintenance replaces the formula only with enough data. A day with less energy logged
than the safe minimum of the targets counts as not logged. A value below the formula also needs
weigh-ins on 14 days, at most 7 days apart and over at least 21 days, because water moves a single
one by 1–2 kg and decides the trend of two weeks; otherwise the formula stays. It never takes the target further below the formula than the energy of
losing 1% of body weight a week. The nutritionist checks these rules (`docs/backlog.md`).

Examples (man of 28, 79 kg, 182 cm, 5 × 60 minutes planned, keeping his weight; 2,330 kcal without
training):

| Day | Target | Training in it |
| --- | --- | --- |
| Nothing logged | 2,552 | 222 planned |
| 60 min run | 2,847 | 516 logged |
| 20 min yoga, or 60 min strength (156 kcal) | 2,552 | 222 planned, still the larger |
| 60 min strength and 30 min run | 2,744 | 414 logged |
| Rest day after five training days | 2,330 | nothing |

**Energy of one workout**, net of rest:

- The source's calories. Apple documents a workout's `totalEnergyBurned` as active energy and
  Health Connect its active calories as excluding the basal metabolic rate, so those are used as
  they are. For every other source we found no such statement, so rest (1 MET) is taken off.
- Without calories, or with net calories below a quarter of our own estimate (a sensor that lost
  contact; the quarter is our own assumption), our own estimate: (MET − 1) × 3.5 × kg × 5 /
  1000 kcal a minute. The MET per activity is from the 2024 Adult Compendium; ski touring and "other" count
  like a planned session (6 MET). Alpine skiing (3 MET) is our own assumption, because the Compendium's value is
  for active time only and a recorded ski day is mostly lifts and breaks.
  The quarter holds only for activities with a MET value of their own: for the others our estimate
  is a guess, so the source's calories above rest are used however low they are.
- At most twice our own estimate; more is implausible and is cut (the reason says so). The whole
  day's expenditure stops at 6,000 kcal, the range the engine already used for measured values.

**Never twice:**

- The workouts replace the estimate; they are never added to it.
- Walks are never added: the lifestyle factor stands for daily movement. A hike counts.
- A workout recorded twice counts once:
  - Two typed-in entries are never the same workout. The form starts at "now", so workouts typed in
    one after the other overlap.
  - Two device entries are, when they overlap for more than half of the shorter one, whatever the
    activity: nobody does two at once, and devices name them differently.
  - A typed-in and a device entry are, when the activity matches (the same, or one that is easily
    named differently, such as running and trail running) and they either overlap like that or are
    of the same day with lengths within 25%, because a typed-in time is often late. An overlap also
    counts when one of them says "other". Clearly different activities both count, even when they
    overlap: the typed-in time is the likelier mistake, and dropping a workout is worse.
  - One device entry stands for one typed-in entry, so a second typed-in run still counts.
  - With a late typed-in time a workout can still count twice: one the watch split in two, or one it
    calls "other". We accept that rather than losing a workout.
- Of two such entries a clearly longer one (the other is under 75% of its length) is kept, so a
  fragment never replaces the whole workout. Otherwise a device's entry is kept over a typed-in
  one, one with calories over one without, then the longer one.

The 75% on training energy, the safe minimum and the caps on weight change stay as they were, for
planned and logged training alike.

**Reasons are codes with numbers** (`{code, kcal, minutes}`), worded in English and Macedonian in
`@buddy/shared` for the web and the phone. The coach's tool returns the same object, so it has the
same numbers, and its description says what each code means; the model words them in the user's
language. `kcal` is what the target includes, after the 75% and the 6,000 kcal limit.

**Modules:** `nutrition` asks for the week's workouts through its `TrainingLog` protocol and gets
plain `TrainingSession` values (no ids, feedback or heart rate) from `WorkoutService.sessions`.
The router's health-data consent covers it; nothing is logged.

## Alternatives

- **Replace the estimate with whatever is logged:** ten minutes of yoga in the morning would take
  hundreds of kcal away until the evening's run.
- **Replace the estimate once a planned session's minutes are logged, also when that is less:** closer
  to the training done, but one more minute could lower the target, by up to about 750 kcal.
- **Keep the estimate on rest days:** with 2 × 120 minutes a week, the rest days would add about
  890 kcal a week that the two training days already hold (79 kg).
- **Spread the energy left in the week over its days:** exact for irregular weeks too, but the
  target would move every day for reasons that are hard to explain.
- **Effort or heart rate in the estimate:** no source read gives a rule for it; a device's calories
  already reflect them.

## Consequences

- The target moves between days: training days are higher, rest days lower.
- Easy sessions count as the plan: five 60-minute strength sessions in a 5 × 60 week put about
  1,110 kcal into the week's targets where 778 were trained, five of yoga 1,110 instead of 404.
- In a week with fewer training days than planned the other days keep the estimate: with 4 of 5
  planned 60-minute runs done, the week's targets hold about 2,734 kcal of training where 2,065
  were trained. With all five done they hold what was trained.
- Both slow a planned weight loss. The default deficit at 79 kg is about 3,040 kcal a week; the
  strength week takes about 11% of it, the week with 4 of 5 runs about 22%. The owner and the
  nutritionist decide whether that is acceptable (`docs/backlog.md`).
- Logging more never lowers the target, with one exception: a second entry of the same workout can
  replace a first one that had more calories. A workout on an earlier day can complete the planned
  training days and so end today's estimate.
- A device left running for hours without calories is kept over the shorter workout inside it; the
  limit of 6,000 kcal applies.
- The training load still counts a workout recorded by two sources twice (ADR-0007).
- The progress page compares past days with today's target, which now depends on today's training
  (`docs/backlog.md`).
- `reasons` were sentences before. A browser tab left open over the update still runs the old page and
  fails on the new objects; reloading it loads the new one. API and web are deployed together, and a
  phone app needs the version that belongs to the API.
- The MET values were read in the Compendium's tracking guide once and not checked a second time;
  they and the assumptions above belong in the nutritionist's review.

## Sources

- 2024 Adult Compendium of Physical Activities: tracking guide (pacompendium.com) for the MET
  values; article PMC10818145 for one MET = 3.5 ml/kg/min and its caution that the values are not
  precise for an individual.
- Apple, HealthKit `HKWorkout.totalEnergyBurned`; Android, Health Connect
  `ActiveCaloriesBurnedRecord`.
