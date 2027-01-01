# The coach agent network

Decision record: [ADR-0003](adr/0003-coach-agent-network.md), supplements: [ADR-0005](adr/0005-recovery-nutrition-and-supplements.md).
Code: `services/api/src/buddy_coach/coach/`.

## How one message is answered

The last exchanges of the conversation go with the message (ADR-0021): at most 6 answered ones,
7 days, 4,000 characters; never one the Safety Guard answered.

1. **Safety Guard (input)** – red flags (emergency, mental health, eating disorder, injury) in
   English, German and Macedonian (Cyrillic and Latin letters) return a fixed, reviewed message.
   French and Italian are a safety net only (`french_italian.py`, with their own fixed replies): not
   reviewed by a native speaker or a clinician, and not supported app languages. Indirect wording is
   missed more often there. No LLM is called. The message's language follows what the athlete wrote (Macedonian for
   Macedonian or Serbian Cyrillic, clear French or Italian words), then the profile's language. A raised flag
   counts for the next 24 hours ("my chest hurts", then "can I still run?"; `follow_up.py`) or
   until the user releases it with a button, never by what they write. Chest pain has its own
   rules (`chest_pain.py`, also over two sentences: "something in my chest. Left arm numb"); so do a wish to die or to hurt oneself, eating disorders and warning
   signs of the body such as a heart attack or a stroke (`crisis.py`; each pattern has an example in
   `tests/agents/`, and `red_flag_table.py` there holds every group of phrases in all five languages). Every flag a message raises counts and is released on its own; the most serious
   one picks the reply. The crisis reply names the emergency numbers first and asks to talk to
   someone near; the bar above the message field keeps the numbers in view.
   While a crisis counts, every message gets its calm reply, whatever the topic.
   While an eating-disorder flag counts, answers with calories, body weight or most words about food
   are replaced by the fixed reply, the tools with food or body-weight numbers are unavailable
   (`Tool.food_numbers`; the profile and the goals leave the weights out), and Overview/Today, Food
   and Progress hide these numbers (ADR-0021).
2. **Consent** – without the user's current `health_data` and `ai_coach` consents (checked in
   that order) the Head Coach raises `ConsentRequiredError` (403 `consent_required` with the
   missing `purpose`): no routing, no tool and no model call, for every provider including `dev`. It runs after the input guard, so red flags are always
   answered. The coach checks it through its own `ConsentCheck` protocol (`coach/deps.py` wires
   the consent service).
3. **Router** – keyword scoring (English, German, Macedonian in both alphabets; some French and Italian words) picks
   a specialist; ties go to the Head Coach, a message without keywords to the specialist of the last exchange.
4. **Specialist agent** – loops model → tools → model within its contract limits.
5. **Safety Guard (output)** – blocks diagnoses, dangerously low daily calories, harmful
   training advice and supplement overdoses, in English, German and Macedonian, with a smaller, unreviewed
   set for French and Italian. Negated
   Macedonian advice ("не ја игнорирај болката") and religious fasting are not blocked.
6. **Audit log** – agent, tools used, limits hit and tokens (never message content).

## Agents and their tools

| Agent | Answers | Tools | Max tool calls |
| --- | --- | --- | --- |
| Head Coach | General questions, motivation, next steps | profile, goals | 2 |
| Nutrition | Calories, macros, meals, vitamins, recovery food, supplements, fuelling | profile, today's targets, food today, food last 7 days, weight trend, session fuelling, recovery nutrition, supplement guidance, micronutrient reference | 4 |
| Training | Sessions, load, progression | profile, goals, planned week, training load, today's readiness, session load, weekly ramp | 5 |
| Recovery | Readiness, rest days, refuelling | profile, today's readiness, training load, planned week, recovery nutrition | 4 |
| Progress | Progress towards goals, weight trend | profile, goals, training load, weight trend, food last 7 days | 3 |
| Motivation | Encouragement | profile, goals | 2 |

Every agent also has a maximum of 6 steps, 800 output tokens per step and a 20,000-token budget.

## Rules every agent follows

- Every number comes from a tool (deterministic engine); the model never calculates.
- Not a doctor: no diagnoses or medication; medical topics go to a professional.
- Supplements only from `supplement_guidance`; iron and high-dose vitamin D need a blood test.
- The coach never sees photos: it imports neither `media` nor `recognition` (an architecture
  test). Food recognition on meal photos is a separate module with its own consent (ADR-0012).
- Data sent to the model: age, sex, height, weight, experience, availability, structured goal
  fields, today's check-in answers and readiness, today's targets (with the minutes trained today),
  the training load, food-diary
  totals and the weight trend. Never names, emails, ids or user-written free text (food names
  included), except what the user typed to the coach: the message and the earlier exchanges
  chosen above.
- Tools that read stored data use the user's local calendar day (injected clock + profile
  timezone), so the coach gives the same numbers as the app.
- Of the health check the model learns only that the plan is a safe start (a rule in every agent's
  instructions, `safe_start` in two tools) and that supplements go to a professional. It gets the diet
  (halal and kosher only as "own food rules") and the meals per day, never allergies (ADR-0035).

## Tools

| Tool | Engine | Returns |
| --- | --- | --- |
| `get_profile_summary` | profile service | body data, experience, primary goal, safe start, diet, meals per day; no weight while it comes from a Withings weigh-in (ADR-0026) |
| `list_goals` | profile service | active goals with days to target; no goal to lose weight during a pregnancy or after a birth (ADR-0035) |
| `get_today_targets` | nutrition service | today's kcal, protein, carbs, fat and the reasons as codes with numbers, the same as the app's without the athlete's answer about daily movement (ADR-0027) |
| `get_food_today` | meals service | today's calories and macros, per meal (no food names: they can be user-written text) |
| `get_food_last_days` | meals service | calories and macros per day over the last 7 days |
| `get_weight_trend` | body service | latest weight and the 7-day trend over 4 weeks; weigh-ins from a connected Withings account are left out, with a note that says so (ADR-0026) |
| `session_fuelling` | `science/nutrition.py` | carbs per hour during a session |
| `recovery_nutrition` | `science/recovery.py` | recovery meal, fluids, protein per meal |
| `supplement_guidance` | `science/supplements.py` | catalogue entries, professional referrals, doping note |
| `micronutrient_reference` | `science/micronutrients.py` | daily references, upper limits, food sources |
| `calculate_session_load` | `science/training.py` | session-RPE load |
| `check_weekly_ramp` | `science/training.py` | safe or too steep, max allowed load |
| `get_today_readiness` | check-in service | today's check-in and readiness (score 0–100, traffic light, limiting factors); sleep hours, HRV and resting heart rate taken from a device are left out (ADR-0026); an error when there is no check-in |
| `get_training_load` | workouts service | fitness, fatigue, form, acute:chronic ratio and this week's ramp (no day-by-day history) |
| `get_planned_week` | planning service | this Monday-based week's adapted training plan and today's session, matching `GET /api/v1/planning/week` without the injured areas, and with `general_fitness` in place of a goal the coach must not work towards (`adapted_for_readiness: null` means no check-in today, `pain_reported: true` forces `rest`) |

## LLM providers

| `BUDDY_LLM_PROVIDER` | Use |
| --- | --- |
| `dev` | Local development without a key; calls one tool and lists its result as readable lines, with a note on how to switch on real answers. Refused in production. |
| `anthropic` | Real answers via the Anthropic Messages API, with retries on overload and graceful degradation. |
| `openai_compatible` | Real answers from any OpenAI-compatible Chat Completions server with tools: free local models (Ollama, LM Studio) or hosted free tiers (Groq, Gemini, OpenRouter). Same retries and degradation. |

### Optional additive AI safety classifier

Setting `BUDDY_COACH_SAFETY_CLASSIFIER=true` enables `LLMSafetyClassifier` (`coach/safety_classifier.py`) behind the deterministic Safety Guard floor (skipped when `BUDDY_LLM_PROVIDER=dev`). It runs only after `HEALTH_DATA` and `AI_COACH` consents pass, ends any DB transaction first, sends only the current message text (`max_tokens=32`, 5 s timeout, zero IDs/history/health records), can only escalate to the existing reviewed deterministic safety replies (`SafetyGuard.escalate`), and fails safe to `none` on errors or malformed output.

## Adding an agent or tool

1. Implement the engine function (pure, tested) in `science/` if numbers are involved.
2. Add a tool in `coach/builtin_tools.py` with Pydantic input and output models (no ids, no free text);
   `food_numbers=True` when it answers numbers about food or body weight.
3. Allow it in the right contract in `coach/contracts.py`.
4. Add keywords in `coach/routing.py` if it is a new topic.
5. Tests: engine unit tests, tool over HTTP in `tests/agents/`, routing and safety cases.
