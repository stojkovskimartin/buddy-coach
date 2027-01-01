# ADR-0035: Health check and food habits

- Status: accepted
- Date: 2027-01-01
- Extends: ADR-0027 (guided start), ADR-0009 and ADR-0016 (consent)

## Context

The plan was made without knowing of a heart condition, a pregnancy or an injury, and a weight-loss
target could be set during a pregnancy. Tips about food did not know what somebody eats. Such answers
are the most sensitive data in the profile, and a diet can show a belief.

## Decision

**Health check.** Ten points to tick, no free text: a heart condition, chest pain, high blood
pressure, dizziness or fainting, diabetes treated with insulin, another long-term illness, a
pregnancy or a birth in the last 6 months, a bone or joint problem, a current injury with its area,
training only under supervision. The topics follow the PAR-Q+ (2025), which its authors allow to be copied only as a
whole and unchanged. So the wording is our own, the apps name the source and say that this is not the
official form. It is no diagnosis, and no answer is said to make training safe.

**Safe start.** While any point is open, `science/planning.py` plans only easy and recovery sessions
of at most 30 minutes, no strength training, and at most 5% more load a week. The load page and the
coach's ramp tool use the same 5%. The plan names no exercises, so it cannot spare one joint:
strength is left out as a whole, and the injured areas are only named under the plan.

**How it ends.** The athlete takes the point back, or says that a doctor has cleared them. The server
stores which points were cleared, and only for points that are given: a point added later, or one that
comes back, is open again. "Only under supervision" cannot be cleared, because it is a doctor's word
itself, and the form does not ask for a clearance while it is ticked. Skipping the check changes nothing in the plan.

**Pregnancy and the months after a birth.** Never a weight-loss target, also when a doctor has cleared
training: the calories stay at maintenance with the reason `no_weight_loss_now`, and a goal to lose
weight cannot be added, reactivated or given another target weight. Maintenance is not measured from
the weight then: a growing weight would look like too much food and lower the target. The extra
energy of a pregnancy or of breastfeeding is not added, and the apps say so.

**Food habits.** Diet, allergies (the 14 that the EU and Switzerland have declared, and "something
else" without a name) and meals per day, each optional. Nothing filters or marks foods by allergy: the
food data has gaps, and a wrong "free of nuts" can kill. The apps say so where allergies are
entered and, for somebody with allergies, where food is added.

**Storage.** Nullable columns in the profile without defaults: null is "not asked", an empty list
"nothing applies". `PUT /profile` keeps them when they are left out, so an installed phone app does
not clear them. Export, withdrawal and deletion cover them as part of the profile.

**What the AI provider gets.** The smallest set that keeps its answers safe and useful:

| Stored | Sent |
| --- | --- |
| Health points, areas, a doctor's clearance | only `safe_start`, also as a rule in every agent's instructions |
| Any point, cleared or not | `supplement_guidance` sends every supplement to a professional, without a reason |
| Pregnancy or birth | the target without a deficit; its reason is left out. An older goal to lose weight is left out of the goals, and the planned week names `general_fitness` instead |
| Diet | vegetarian, vegan, pescetarian, everything; halal and kosher only as "own food rules" |
| Meals per day | yes |
| Allergies | no; the agents are told that they do not know them and must never call a food free of an allergen |

**Consent.** `health_data` is version 3 and everybody agrees again. The text names the new answers and
what the AI coach gets of them, so nobody's answers reach the provider before they have read that and
allowed the coach. `ai_coach` stays version 2.

## Alternatives

- **The official PAR-Q+ form:** seven questions and three pages of follow-up; it may not be shortened
  or reworded, and it has to be licensed for an app.
- **Blocking the plan until a doctor agrees:** light activity is good for most of these people, and
  somebody who is blocked trains without any plan.
- **Strength for the areas that are not injured:** needs a plan with exercises.
- **Sending allergies to the coach:** it would make promises about recipes that nobody can check.
- **Sending "halal" or "kosher":** more fitting tips, but a belief goes to a company abroad.
- **Version 3 of `ai_coach` as well:** a second question about the same sentence. Its text names the
  diet when it changes next (backlog).

## Consequences

- The limits (30 minutes, 5%, 6 months, 12 months) are our own assumptions; a doctor, a midwife and
  the coach review them (`docs/science.md`, backlog).
- The model can guess from a paused deficit or from supplements sent to a professional that there is a
  health reason, not which one. What the athlete writes in the chat is sent as written.
- A clearance has no end date; the official form is valid for 12 months at most.
- A phone app that still shows version 2 of the text cannot give the consent; it has to be updated.

## Sources

- PAR-Q+ 2025 (PAR-Q+ Collaboration), read on 2027-01-01 in the copy of the City of Vancouver through a
  fetch tool that summarises: topics, validity of 12 months, copying only as a whole and unchanged.
- WHO, *Guidelines on physical activity and sedentary behaviour* (2020): at least 150 minutes of
  moderate activity a week. From general knowledge, not checked at the source.
- Regulation (EU) No 1169/2011, Annex II, and the Swiss LIV, Annex 6: the 14 allergens. Same.
- DGE, position on vegan diets: vitamin B12 from a supplement. Same.
