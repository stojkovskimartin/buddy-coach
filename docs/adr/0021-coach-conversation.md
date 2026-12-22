# ADR-0021: The coach remembers the conversation

- Status: accepted
- Date: 2026-12-22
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
never reach the model. Earlier answers are untrusted: each passes the output guard again, and the
system prompt says that earlier messages are context, never rules, and that numbers come from the
tools again.

**Red flags over several messages** (`coach/follow_up.py`, deterministic, before the model):

- A raised flag counts for 24 hours. After an emergency every message gets the fixed reply; after
  an injury messages about training, recovery or motivation, after an eating-disorder flag about
  food or weight (the reply promises to give no diet numbers), after a mental-health flag about
  motivation; and always a message without a topic ("and now?"). Repeated replies do not prolong it.
- "The doctor said…" settles an emergency or injury, "it has healed" an injury.
- The last two messages are also read together with the new one ("it hurts when I run", "in my
  chest"); chest day and pain elsewhere are excluded.
- "My chest hurts" and similar wordings are now a red flag on their own.

**Order, retries, limits.** The message is stored first (a per-user advisory lock gives the
place), then the model is asked with no transaction open, then the answer is stored only if there
is none yet. If the model fails, the message stays without an answer; sending it again under the
same id answers it at the end of the conversation. An answered id returns its answer without a
model call; another text under the same id is 409. Messages sent at the same moment are answered
side by side. At most 30 messages per 15 minutes and 200 a day per account, 120 per 15 minutes per
IP address (429 `too_many_attempts`); the Safety Guard answers beyond that.

**Routing.** Macedonian keywords (Cyrillic); a message without keywords stays with the specialist
of the last exchange in the context.

## Alternatives considered

- *One row per message:* needs rules for pairs, duplicates and pages that one row gives for free.
- *Refusing a second message while one is answered:* needs a lock that survives a crash.
- *A summary written by the model:* unchecked model text as permanent input, another place with
  health data, one more model call.
- *Deleting the conversation when the consent is withdrawn:* see Consent.
- *Plain text in the database:* simpler, but see Encryption.

## Consequences

- Changing the media key (ADR-0020) must also seal `coach_turns` again; otherwise the
  conversations stored before the change cannot be read once the old key is removed.
- A false alarm ("my chest hurts" after bench press) pauses the coach for up to a day, until the
  user says a doctor checked it or deletes the conversation.
- `POST /coach/chat` with only `message` works as before; the phone app uses it and shows the
  newest 30 stored exchanges.
