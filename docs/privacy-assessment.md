# Data protection impact assessment (draft)

**Draft by the development team, 1 January 2027. Not legal advice and not reviewed by a lawyer.** Swiss law (revFADP,
art. 22) and the GDPR (art. 35) ask for such an assessment when processing is likely to be a high risk; health
data of many people usually is. A lawyer completes the open points (marked **open**) before other people use the app.

## 1. Who and what

| | |
| --- | --- |
| Controller | **open** (Martin or a company; name, address, contact) |
| People | Adults who train. Children are refused at sign-up (profile: adults only) |
| Purpose | Training, food and recovery diary, targets and plans calculated from it, an optional AI coach |
| Legal basis | Explicit consent per purpose: health data, AI coach, food photos, each connected account |
| Where | One server, planned in Zurich (Oracle); encrypted backups at Backblaze B2, **open:** region and contracts |

## 2. What is stored and how long

| Data | Kept | Protection |
| --- | --- | --- |
| Account: e-mail, backup e-mail, password | Until deletion; unconfirmed 7 days | Argon2id; codes and tokens hashed |
| Logins: kind of device, times | Until ended and cleaned up | No IP address in the device list |
| Profile, goals, check-ins, weights, workouts, food diary | Until deletion | Only behind login and consent |
| Sleep, HRV, resting heart rate from devices | 30 days; what you confirm stays in the check-in | As above |
| Photos of meals and profile | Meals for a set time, profile until deletion | Encrypted (AES-256-GCM) |
| Messages with the coach, red flags | 90 days, at most 500 | Encrypted |
| Access to connected accounts | Until disconnected | Encrypted |
| Server logs | 14 days | No health data, no identifiers |
| Backups | Daily 14 days, weekly 56 days | Encrypted before upload, cannot be changed for 15 days |

Everything can be downloaded and deleted in Settings. Deleted data leaves the backups when they expire, after about 8 weeks.

## 3. Who receives data

| Receiver | What | When |
| --- | --- | --- |
| Hosting (Oracle), backups (Backblaze) | Everything, backups only encrypted | Always; **open:** contracts |
| E-mail provider | Address, codes, notices | **open:** which one, contract |
| AI provider | The question, body data, numbers, goals, training; no name, e-mail or food names of the diary | Only after consent; **open:** which one, its country, no training on the data |
| Food recognition provider | The meal photo, location data removed | Only after its own consent |
| Open Food Facts | The search word or barcode, from our server | When searching |
| WHOOP, Withings, Polar | Nothing but the connection | Only when connected |

## 4. Risks

| Risk | What could happen | What we do | Left |
| --- | --- | --- | --- |
| Server or database taken over | Health data of everyone is read | Two-step login, limits on attempts, one small server, updates, encrypted photos, tokens and messages | **Medium:** most tables are not encrypted; check the disk encryption. External security test before launch |
| An account is taken over | One person's data is read | Two-step login, list of devices, notices, theft detection of sessions | Low to medium |
| Wrong advice by the coach | Injury, undereating, a missed emergency | Numbers come from fixed rules with lower limits, red flags before the AI, checked answers, no diagnosis | **Medium:** word lists miss sentences. Review by professionals before beta |
| AI provider keeps or uses data | Loss of control, transfer abroad | Consent, as little as possible, no identifiers | **open** until the provider is chosen |
| Data used for something else | Loss of trust | No ads, no sale, no analytics | Low |
| Loss of data | Diary gone | Nightly backups, restore tested in CI | Low once the restore drill was done on the real server |
| Somebody looks at the phone | Illness or eating disorder is guessed | Neutral notices, nothing sensitive on the lock screen | Low |

## 5. Rights

Access and portability: download as JSON or ZIP. Correction: in the app. Deletion: in Settings with the password.
Withdrawal: each consent in Settings, as easy as giving it. Objection and questions: **open**, needs the contact address.

## 6. Before other people use it

1. Controller and contact in the privacy notice; notice and consents checked by a lawyer, Macedonian and German by native speakers.
2. Contracts with hosting, backup, e-mail and AI provider; a list of transfers abroad.
3. Is the app a medical device? It gives no diagnosis and no treatment; a lawyer confirms it, above all for the health check.
4. Who reacts to a breach, and how fast (GDPR: 72 hours to the authority; revFADP: as soon as possible; Garmin: 24 hours).
5. Review of the coach's safety rules by a mental-health professional, of the limits by a nutritionist and a doctor.
6. An external security test.
7. Repeat this assessment when a new kind of data or receiver is added.
