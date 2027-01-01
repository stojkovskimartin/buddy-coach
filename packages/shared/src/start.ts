/** The guided start of a new athlete (ADR-0027), the same on web and phone. */

import { foodAnswered, healthAnswered, type FoodHabits, type HealthAnswers } from "./health";

/** About you, the ordinary day, the health check, how you eat, the main goal, a connection. */
export const START_STEPS = [1, 2, 3, 4, 5, 6] as const;
export type StartStep = (typeof START_STEPS)[number];

/** The step that ends the start. */
export const LAST_STEP = 6 satisfies StartStep;

/** Where the start goes on: the first step whose answer is not stored. */
export function firstOpenStep(
  profile: ({ daily_movement?: string | null } & HealthAnswers & FoodHabits) | null,
  hasMainGoal: boolean,
): StartStep {
  if (!profile) return 1;
  if (!profile.daily_movement) return 2;
  if (!healthAnswered(profile)) return 3;
  if (!foodAnswered(profile)) return 4;
  return hasMainGoal ? LAST_STEP : 5;
}

/** What a profile form changes: the fields of `profile` whose text differs from what the form
 * showed at first. Only these are sent, so nothing saved elsewhere meanwhile is overwritten. */
export function touchedFields<P extends object>(profile: P, shown: object, now: object): Partial<P> {
  const before = shown as Record<string, unknown>;
  const after = now as Record<string, unknown>;
  return Object.fromEntries(Object.entries(profile).filter(([field]) => before[field] !== after[field])) as Partial<P>;
}

/** `shown` without the fields a failed save has sent. The server may have stored them all the same, so
 * `touchedFields` counts them until a save succeeds, also when the old text is typed back. */
export function unsureFields<S extends object>(shown: Partial<S>, sent: object): Partial<S> {
  return Object.fromEntries(Object.entries(shown).filter(([field]) => !(field in sent))) as Partial<S>;
}

/** The wording of the start and of its question, which the profile form asks too. */
export const START_TEXT = {
  step: (n: number, of: number) => `Step ${n} of ${of}`,
  back: "Back",
  skip: "Skip this step",
  goOn: "Continue",
  movementTitle: "Your ordinary day",
  movementText:
    "How much you move outside training changes how much energy you need. Walks and errands count here, and so " +
    "does the way to work, unless you log it as training. Training is added on its own.",
  movementQuestion: "What fits an ordinary day best?",
  movementSkip:
    "You can also answer later in your profile. Until you answer, your targets use a careful low value; every " +
    "answer gives a higher target.",
  dailyMovement: "An ordinary day outside training",
  notAnswered: "Not answered yet",
  sayMovement: "Say how much you move on an ordinary day",
  goalTitle: "Your main goal",
  goalText: "Your targets and your coach follow this goal. You can change it or add others later.",
  firstTitle: "First: how are you today?",
  firstText:
    "Three short questions about your sleep, your muscles and your mood. Your answers show how ready you are today.",
  firstButton: "Start the check-in",
};
