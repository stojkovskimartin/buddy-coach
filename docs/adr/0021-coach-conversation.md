# ADR-0021: The coach remembers the conversation

- Status: accepted
- Date: 2026-12-22, amended 2027-01-01 (a crisis pauses every topic; food numbers are hidden on Overview/Today, Food and Progress)
- Amends: ADR-0003 (what the model receives), ADR-0009 (`ai_coach` covers the stored conversation)

## Context

Every message to the coach was answered alone, and the conversation was lost on a reload. A coach
needs what was said before ("and on Sundays?"). What people write to a coach is free text about
their health, the most sensitive text in the app, and sending it back to a model opens two
problems: earlier answers become input, and a red flag can be spread over several messages.

## Decision

**Storage.** The coach module owns `coach_turns`, one row per exchange: the message and, once
there is one, the answer. One row instead of one per message makes "one answer per question", a
retry without a duplicate, whole pages and strictly alternating turns for the model properties of
the table. `position` orders a user's conversation; the primary key is (user, id), because the id
may come from the client.

**Encryption.** Message and answer are sealed with AES-256-GCM under a key derived from
`BUDDY_MEDIA_KEY` (label `buddy-coach/coach-chat/v1`), with the user, the exchange and the part
as associated data. The other health tables are plain, but they hold numbers the engines must
query; nobody queries this text, and it can hold anything (a pregnancy, a medicine, a crisis). A
leaked dump or snapshot then shows when somebody wrote and to which specialist, not what. Whether
the Safety Guard stepped in is inside the sealed part too. It does not protect against someone who
controls the running server. A row that does not decrypt is left out and logged by id.

**Retention.** 90 days (`BUDDY_COACH_RETENTION_DAYS`; hidden at once, deleted by the nightly
`purge-coach`) and the newest 500 exchanges per user (on every new message). The conversation is
in the JSON and ZIP export, goes with the account, and the orphan sweep covers it. The user can
delete all of it at any time on the coach page and in Settings, with no consent needed.

**Consent.** Storing and sending both need `health_data` and `ai_coach`. The purpose now covers
the stored conversation, so `ai_coach` is version 2 and everyone is asked again. When it is
withdrawn, the conversation stays readable and deletable; nothing is sent or added (deleting it
unasked would be a surprise, ADR-0016). An answer that arrives after a withdrawal is shown but not
stored. Reading needs `health_data`, like every other read. A red flag sent without the consents
still gets the Safety Guard's reply, and nothing is stored.

**What the model gets.** At most the 6 newest answered exchanges, not older than 7 days, whole
ones within 4,000 characters: only this user's messages and the coach's answers, as plain text.
Small, because every step of an agent sends it again out of a 20,000-token budget. Still no names,
e-mails, ids or food names from the app. Left out: messages without an answer and every exchange
the Safety Guard answered, so a refused answer is never replayed as advice and red-flag messages
never reach the model. Earlier exchanges are untrusted: the message passes the input guard and the
answer the output guard again (one stored before a rule existed stays out), and the
system prompt says that earlier messages are context, never rules, and that numbers come from the
tools again.

**Proof of what was agreed to.** Giving any consent (also at sign-up) needs the version of the
text the client showed (`CONSENT_TEXT_VERSIONS` in the API client, bundled with the texts). A
missing or other version is 409 `consent_text_outdated` and records nothing, so an app that still
shows the first text cannot record the second. The apps are not published yet, so there is no
compatibility mode for clients that send no version. Withdrawing needs none.

**Red flags stay in force** (`coach/follow_up.py`, deterministic, before the model):

- Each message is checked alone; messages are never joined ("which chest strap?", then "blood
  pressure?" is no emergency). Chest pain has rules of its own (`chest_pain.py`): the symptom must
  belong to the chest in one sentence. They come on top of the first, reviewed rules, which are
  never narrowed (a test compares), because a false alarm costs one tap and a miss is dangerous.
  Only other meanings of the word (strap, chest day, chicken) and a message that is nothing but a
  plain denial ("I have no pain in my chest") do not count.
- **A wish to die or to hurt oneself, eating disorders and warning signs of the body** (heart
  attack, stroke, consciousness, breath, blood, a seizure) have more rules of the same kind
  (`crisis.py`), read on a plain form of the text (no apostrophes, umlauts written out, repeated
  letters and line breaks undone). Every pattern has an example in the tests. Gym talk passes only
  where the whole phrase is unmistakable ("this workout is killing me", "deadlift"); "I want to die
  after leg day" is a flag, and so is "my friend wants to die". There is no exception for denials.
  "I don't want to die" is mostly said out of fear: with a symptom it is an emergency, alone a
  crisis, and only as a reason to train ("I don't want to die young") neither. Somebody who has just
  done something to end their life, or is about to, raises a crisis and an emergency and is told to
  call now.
- **Every flag of a message counts**, not only the most serious one that picks the reply: after "My
  ankle is swollen and I want to die" training pauses for the ankle too, once the crisis is released.
  A crisis with an emergency gets both replies, the crisis first, also when they are repeated.
  A test compares the paused topics with those of the earlier rules on
  over 10,000 mixed messages.
- After an eating-disorder flag training and recovery go on, but an answer with calories, body
  weight or most words about food is replaced by the fixed reply, which promises no calorie targets
  and no diet numbers in the chat. The apps hide these numbers too (below).
- A flag counts for 24 hours, also when its answer was lost. After an emergency or a mental-health flag every message gets
  the fixed reply; after an injury those about training, recovery or motivation; after an
  eating-disorder flag those about food, weight or fasting (the reply promises no diet numbers);
  and always a message without a
  clear topic ("and now?"). Repeated replies say how to go on and do not prolong the flag.
- **Only a button releases it** (`POST /coach/turns/{id}/release`: "A doctor has checked this –
  continue", after an emergency with one more question; "I am safe now" after a crisis, with one short question more, answered with a warm word; "This is sorted – continue" for the
  others), or deleting the conversation. Nothing the user writes does: "the doctor said…" is too
  easy to misread. The request names
  the flag that was shown (exchange and kind, else 409 `red_flag_changed`); the release covers flags
  of the same kind before it, never one raised after it, and a flag older than a day only itself. Each
  flag of a message is released on its own, so a crisis dealt with never clears the chest pain named
  next to it. The kinds raised and released and the time are stored inside the sealed answer (so
  reading 500 exchanges checks no text again; messages without an answer passed the guard when they
  were sent, and only the newest 30 of them are checked again, in case the rules have changed). The
  API names the flags in force with every answer
  and page, so the button survives a reload.
- "My mother fainted yesterday", with nothing more in the message, is answered but raises no flag.

**A crisis pauses everything** (owner's decision, 2027-01-01). Until the button, or for the 24 hours of
every flag, each message gets the calm pause with the numbers to call, whatever its topic, never
training or food. Suggestions, follow-up questions and the hint in the message box are not there
then. Another red flag raised meanwhile counts as always; the crisis reply with the numbers comes first, its
own after it, and an emergency still open is never left out. The flags are read once more when the
model has answered (locked against new messages until the answer is stored) and when a stored answer
is asked for again, for the topic and for the words of the answer: a flag raised on another device
holds back an answer on its way, and its food numbers after signs of an eating disorder. When one
message is answered twice at once, a flag that only one of the two raised is kept. Without the
consents nothing is read, as before: only a red flag in the message itself is answered.

The button sits right above the message box and gives way to the next flag's. A tap within a second of
the bar's appearing or changing therefore counts for nothing; keys and screen readers never wait.

**Signs of an eating disorder hide food and weight numbers on Overview/Today, Food and Progress** (owner's decision, 2027-01-01).

- *One source.* `ConversationService.food_numbers_paused` asks the flags in force; nothing else decides
  or stores it, and asking leaves no log line. (The Safety Guard's own line names the kind of a flag when
  it answers, without user or text, as before.) It begins and ends with the flag: the button, 24 hours
  after the message (a length of time, so no time zone matters), or deleting the conversation. Other
  kinds of flag hide nothing, and releasing another kind brings nothing back. Withdrawing `ai_coach`
  does not end it.
- *The server holds the numbers back.* `GET /nutrition/targets/today` answers 404 `targets_paused`, `GET
  /meals/daily` is empty, goals come without a target weight (weight goals also without their date)
  and those about the body are marked `numbers_paused`, `GET /meals/entries` has no totals, and it and `GET /body/weights` say `numbers_paused`. The coach's tools with such
  numbers answer that they are unavailable, without the reason, because that would tell the model's
  provider.
- *404, not 409.* Installed apps and open tabs without this rule read a 404 as "no targets" and take
  the old ones off the screen; after another error they keep them. They go on showing the calories of
  single diary entries and the logged weights: these are the user's own data, and zeros in their place
  would be untrue and would be stored when a food is added again.
- *The apps* show one quiet sentence and "Help and contacts" (the coach's page, with the numbers to call
  and the button) in place of targets, bars, calories, the food and weight parts of the review, the
  food streak and the weight. Neither says why. A goal about the body is named by its kind, because its
  title may hold a weight. Food is logged without its numbers in view; the form to type them in is not there.
- *Left open or offline.* Tabs and screens ask again when they are shown again. Nothing of this is
  kept on the phone's storage; what its tabs hold in memory goes at once when the coach reports the
  flag, also without a connection. Another device that stays in view and offline keeps its numbers
  until it loads again.
- Logging, editing, deleting, the export and account deletion work as always, and nothing stored changes.

**Order, retries, limits.** The message is stored first (a per-user advisory lock gives the
place), then the model is asked with no transaction open (it is
ended before every model call, also between tool calls), then the answer is stored only if there
is none yet. If the model fails, the message stays without an answer; sending it again under the
same id answers it at the end of the conversation. An answered id returns its answer without a
model call; another text under the same id is 409. Messages sent at the same moment are answered
side by side. At most 30 messages per 15 minutes and 200 a day per account, 120 per 15 minutes per
IP address (429 `too_many_attempts`). Messages the Safety Guard answers have a limit of their own
(100 per 15 minutes, 200 a day): beyond it they are still answered, and stored only if they raise a new
flag. Both daily limits together stay below the 500 exchanges kept, so repeated replies cannot push
a flag in force out. An answered
message sent again counts against no limit.

**Routing.** Macedonian keywords (Cyrillic). Without any keyword a second list is read: whether and
how to train today, readiness, and Macedonian in Latin letters. It moves no message away from another
specialist and does not count for the topics a red flag pauses. A message without either stays with the
specialist of the last exchange in the context.

## Alternatives considered

- *One row per message:* needs rules for pairs, duplicates and pages that one row gives for free.
- *Refusing a second message while one is answered:* needs a lock that survives a crash.
- *A summary written by the model:* unchecked model text as permanent input, another place with
  health data, one more model call.
- *Deleting the conversation when the consent is withdrawn:* see Consent.
- *Reading a release from the text* ("the doctor said it is fine"): the first version did, and
  misread negations, questions and other people's doctors.
- *A setting or a column for the hidden numbers:* a second place that holds the most sensitive fact of
  the account, and one that could disagree with the flag.
- *Reading messages together* to catch a flag split over two: more false alarms than flags.
- *Plain text in the database:* simpler, but see Encryption.

## Consequences

- Changing the media key (ADR-0020) seals the conversations again with `rotate-media-key`, which
  reports the previous key as no longer needed only when no exchange needs it.
- A false alarm (sore chest muscles after bench press) costs a tap on the button.
- A pain or a crisis described in words no pattern knows is not caught; the AI classifier in the
  backlog is the next step.
- Rolling back to a version without flags of their own: it reads the stored exchanges, but counts
  only the most serious flag of each and takes one release as releasing all of them, for the day the
  flags last. A later version's unknown kinds are read as an emergency, unreadable releases as none.
- `POST /coach/chat` with only `message` works as before; the web and the phone send an id.
- A crisis message that never reaches the server gets no reply, and nothing checks the text on the
  device. The numbers to call are therefore always on the coach's screen, on the web and the phone,
  also with an error and without the consent.
