# ADR-0023: Training energy in the day's targets comes from the logged workouts

- Status: accepted
- Date: 2026-12-23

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
3. **Training logged:** the workouts of the day, added up, *instead of* the estimate, once they
   make up a planned session (75% of its minutes) or more energy than the estimate. Until then the
   estimate stays, so a short warm-up never lowers the target. A whole but easier session can
   lower it a little; that is the training that was done.

A training day in rule 2 is a day with at least 75% of a planned session's minutes. "Today" and a
workout's day are in the profile's time zone; a workout belongs to the day it starts. An edit or
deletion counts at once, up or down.

**Energy of one workout**, net of rest:

- The source's calories. Apple documents a workout's `totalEnergyBurned` as active energy and
  Health Connect its active calories as excluding the basal metabolic rate, so those are used as
  they are. For every other source we found no such statement, so rest (1 MET) is taken off.
- Without usable calories (none, or less than rest): (MET − 1) × 3.5 × kg × 5 / 1000 kcal a minute.
  The MET per activity is from the 2024 Adult Compendium; ski touring and "other" count like a planned
  session (6 MET). Alpine skiing (3 MET) is our own assumption, because the Compendium's value is
  for active time only and a recorded ski day is mostly lifts and breaks.
- At most twice our own estimate; more is implausible and is cut (the reason says so). The whole
  day's expenditure stops at 6,000 kcal, the range the engine already used for measured values.

**Never twice:**

- The workouts replace the estimate; they are never added to it.
- Walks are never added: the lifestyle factor stands for daily movement. A hike counts.
- Two entries are one workout when they overlap for more than half of the shorter one, or when one
  was typed in and the other came from a device, on the same day, with the same activity and
  lengths within 25% (the form starts at "now", so a typed-in time is often late). A device's entry is
  kept over a typed-in one, one with calories over one without, then the longer one.

The 75% on training energy, the safe minimum and the caps on weight change stay as they were, for
planned and logged training alike.

**Reasons are codes with numbers** (`{code, kcal, minutes}`), worded in English and Macedonian in
`@buddy/shared` for the web and the phone. The coach's tool returns the same object, so it has the
same numbers, and its description says what each code means; the model words them in the user's
language. `kcal` is what the target includes, after the 75%.

**Modules:** `nutrition` asks for the week's workouts through its `TrainingLog` protocol and gets
plain `TrainingSession` values (no ids, feedback or heart rate) from `WorkoutService.sessions`.
The router's health-data consent covers it; nothing is logged.

## Alternatives

- **Replace the estimate with whatever is logged:** ten minutes of yoga in the morning would take
  hundreds of kcal away until the evening's run.
- **Never go below the estimate:** simple, but strength training would never count as what it is.
- **Keep the estimate on rest days:** with 2 × 120 minutes a week, the rest days would add about
  890 kcal a week that the two training days already hold (79 kg).
- **Spread the energy left in the week over its days:** exact for irregular weeks too, but the
  target would move every day for reasons that are hard to explain.
- **Effort or heart rate in the estimate:** no source read gives a rule for it; a device's calories
  already reflect them.

## Consequences

- The target moves between days: training days are higher, rest days lower.
- In a week with fewer training days than planned, the days without training keep the estimate, so
  the week can hold somewhat more than was trained.
- Two typed-in workouts and one synced one of the same kind and length on a day count once.
- The training load still counts a workout recorded by two sources twice (ADR-0007).
- The progress page compares past days with today's target, which now depends on today's training
  (`docs/backlog.md`).
- The MET values were read in the Compendium's tracking guide once and not checked a second time;
  they and the assumptions above belong in the nutritionist's review.

## Sources

- 2024 Adult Compendium of Physical Activities: tracking guide (pacompendium.com) for the MET
  values; article PMC10818145 for one MET = 3.5 ml/kg/min and its caution that the values are not
  precise for an individual.
- Apple, HealthKit `HKWorkout.totalEnergyBurned`; Android, Health Connect
  `ActiveCaloriesBurnedRecord`.
