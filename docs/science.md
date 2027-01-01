# Sports-science engines

Code: `services/api/src/buddy_coach/science/`. Pure functions, no I/O, fully unit-tested.
All constants are common guidance and **must be reviewed by a qualified sports nutritionist and
coach before launch**. Each module names the source family of its values.

## Nutrition (`nutrition.py`)

| Topic | Rule |
| --- | --- |
| Resting energy | Mifflin–St Jeor: 10 × kg + 6.25 × cm − 5 × age + 5 (men) / − 161 (women) |
| Maintenance | resting × factor for daily movement + 75% of the training energy, at most 6,000 kcal |
| Daily movement | outside training: mostly sitting 1.4, on your feet part of the day 1.6, most of the day 1.8, physical work 2.0 (lower ends of the DGE's PAL ranges for these kinds of day); 1.3 until answered, our own assumption ([ADR-0027](adr/0027-daily-movement.md)) |
| Training energy | the larger of the day's logged workouts (net of rest) and the estimate from the available time (6 MET); no estimate once the six days before hold the planned number of training days; never both ([ADR-0023](adr/0023-training-energy-in-targets.md)) |
| Energy of a workout | the source's calories, between a quarter (less is unusable) and twice our own estimate; else (MET − 1) × 3.5 × kg × 5 / 1000 per minute, MET by activity from the 2024 Adult Compendium; walks are part of daily movement |
| Weight change | 7,700 kcal per kg; default −0.5% / +0.25% of body weight per week, capped at −1% / +0.5% |
| Floor | never below the larger of resting energy and 1,500 kcal (men) / 1,200 kcal (women) |
| Protein | 2.0 (lose) / 1.6 (maintain) / 1.8 (gain) g per kg reference weight, max 35% of energy |
| Fat | at least 25% of energy and 0.6 g per kg reference weight |
| Reference weight | actual weight, capped at the weight for BMI 25 |
| Adaptive maintenance | intake minus weight trend × 7,700; needs 14 days, 80% logged, within ±25% of the formula. A day below the floor above counts as not logged (own rule, **for expert review**). Below the formula only with weigh-ins on 14 days, at most 7 days apart, over at least 21 days (own rule, **for expert review**), and the target at most the energy of 1% a week below the formula. Of today's training only what exceeds a usual training day of the measured days is added ([ADR-0023](adr/0023-training-energy-in-targets.md)) |
| Pregnancy, birth in the last 6 months | never a deficit, maintenance not measured from the weight; the extra energy is not added ([ADR-0035](adr/0035-health-check-and-food-habits.md)), **for expert review** |
| In-session carbs | < 60 min: 0; 60–150 min: 45 g/h; longer: 75 g/h |

## Training (`training.py`)

| Topic | Rule |
| --- | --- |
| Session load | session-RPE (minutes × effort 1–10) or Banister TRIMP from heart rate |
| Fitness / fatigue / form | 42-day and 7-day exponentially weighted load; form = yesterday's fitness − fatigue |
| Acute:chronic ratio | fatigue ÷ fitness, only once fitness ≥ 10; a warning sign above ~1.5 |
| Weekly ramp | max +10% (beginner, intermediate) or +15% (advanced, elite); restart floor after breaks |
| Readiness | sleep, soreness, mood, HRV (ln rMSSD z-score), resting HR and form → 0–100; pain caps at red. HRV and resting HR are compared within one source only ([ADR-0026](adr/0026-device-sleep-and-recovery.md)), also for the load from heart rate |

## Training plan (`planning.py`)

The plan is derived on every read, nothing is stored. The phase depends on the calendar week only.

| Topic | Rule |
| --- | --- |
| Race goal with a date | one block from the week the goal was set (at most 52 weeks) to the race: base, build with every fourth week as recovery, peak, taper (1 week, 2 from 8 weeks on) |
| Everything else | base, build, build, recovery, repeated; counted from a fixed Monday, so a new athlete can start in any of the four |
| Last taper week | the week with most of the seven days before the race; a race from Monday to Thursday gets a short taper week of its own after it |
| Around a race | race day is rest; nothing hard the day before and 7 days after; the week after is a recovery week. The 7 days are our own assumption, **for expert review** |
| Load compared | the calendar week before, without a race; after a recovery or first taper week the week before that one, multiplied by the share of the lighter week that was trained. The weekly ramp cap applies to it |
| Lighter weeks | recovery 75%; taper 60%, or 75% then 55% |
| Safe start | while a point of the health check is open: only easy (effort 4 of 10) and recovery sessions of at most 30 minutes, no strength training, at most +5% a week ([ADR-0035](adr/0035-health-check-and-food-habits.md)). Five sessions make the WHO's 150 minutes a week; the limit for one session and the 5% are our own assumptions, **for expert review** |

## Health check

The points follow the topics of the PAR-Q+ (2025), in our own words; a doctor has to review the
points, the texts and the periods (dizziness in the last 12 months, a birth in the last 6 months, both
**for expert review**). Any open point means a safe start. See
[ADR-0035](adr/0035-health-check-and-food-habits.md).

## Recovery nutrition (`recovery.py`, `micronutrients.py`, `supplements.py`)

| Topic | Rule |
| --- | --- |
| Protein per meal | 0.3 g per kg reference weight, 20–40 g, 3–6 meals |
| After training | next session < 8 h: 1.2 g carbs/kg quickly; hard or ≥ 90 min: 1.0 g/kg; moderate: 0.5 g/kg; easy: normal meals |
| Fluids | 1.5 L per kg body mass lost |
| Vitamins and minerals | D-A-CH adult reference intakes, EFSA upper limits; intake judged over ≥ 3 logged days |
| Supplements | curated catalogue with evidence grade, max daily amount, cautions, contraindications; iron and vitamin D only via a doctor |

See [ADR-0005](adr/0005-recovery-nutrition-and-supplements.md) for the reasoning.
