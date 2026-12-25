/** The guided start of a new athlete (ADR-0027), the same on web and phone. */

/** About you, the ordinary day, the main goal, a connection. */
export const START_STEPS = [1, 2, 3, 4] as const;
export type StartStep = (typeof START_STEPS)[number];

/** Where the start goes on: the first step whose answer is not stored. */
export function firstOpenStep(
  profile: { daily_movement?: string | null } | null,
  hasMainGoal: boolean,
): StartStep {
  if (!profile) return 1;
  if (!profile.daily_movement) return 2;
  return hasMainGoal ? 4 : 3;
}

/** What the server adds to a stored profile; it is never sent back. */
interface ServerFields {
  user_id: string;
  updated_at: string;
}

/** Changes fields of the profile as it is stored now, so nothing saved elsewhere since (the
 * language, a new weight) is overwritten. Null when there is no profile; nothing is saved then. */
export async function changeProfile<P extends ServerFields>(
  api: { getProfile(): Promise<P | null>; saveProfile(profile: Omit<P, keyof ServerFields>): Promise<P> },
  changes: Partial<Omit<P, keyof ServerFields>>,
): Promise<P | null> {
  const stored = await api.getProfile();
  if (!stored) return null;
  const { user_id: _user, updated_at: _updated, ...fields } = stored;
  return api.saveProfile({ ...fields, ...changes });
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
