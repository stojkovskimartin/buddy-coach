# Watches, scales and health apps: what connects how

Read on the web on 1 January 2027. Terms change: read them again before applying, and let a lawyer check
what matters to you. "Press" means we did not find it on the company's own page.

## The short answer

Nearly every watch, scale and app arrives for free through **Apple Health** (iPhone) or **Health Connect**
(Android). Direct accounts are for what these do not bring, or for people who use only the website.
No paid aggregator (ADR-0033).

| Device or app | Today | Direct account | Cost and limit | AI rule |
| --- | --- | --- | --- | --- |
| Apple Watch and apps that write to Apple Health | Phone app | – | Free | Our consent |
| Samsung, Pixel/Fitbit, Xiaomi and others with Health Connect | Phone app | – | Free | Our consent |
| WHOOP | Direct and phone app | Built | Free; a member's own subscription | No training on it; see `hosting.md`, step 14 |
| Withings scales, sleep | Direct and phone app | Built | Free; 10 users until their review | Never to a model without their agreement; whether targets calculated from such a weight may is an open question (`hosting.md`, step 14) |
| Polar | Direct and phone app | Built | Free | Our consent |
| **Garmin** | Phone app, `.fit` files | **Apply now** (below) | No fee now, 30 days' notice before one (10.1); "limited" users, 1,000 according to the press | Not in the public agreement: ask |
| Suunto | Phone app, files | Application, judged by fit | Free according to Suunto; for companies and services, not personal use | Not published: ask |
| COROS | Phone app, files | Application; for established platforms according to the press | Not published | Ask |
| Huawei | iPhone only (Apple Health), files | Application | Not checked again | Ask |
| Oura | Phone app | Not built | Free now, a fee is possible (3(h)); above 10 users their approval, according to others | API data not to a language model; only through Oura's own AI server (4(d)) |
| Fitbit/Google without the phone app | – | Not built | No API fee, but above 100 users a verification and a yearly security assessment of about USD 500–4,500 | Google's limited-use rules |
| Strava | Files | Not possible | – | Its terms forbid use with AI |

## Apply to Garmin

What the agreement with Garmin International asks (form FRM-0952 Rev. B, read through a summary, so read it
yourself; the version for the reopened programme is shown only after approval and may differ):

- A person of legal age accepts it, for themselves or for a company (preamble); New York law (16.12). Garmin's
  page names individual developers and startups, the press "commercial entities": say openly who applies.
- No fee now, 30 days' notice before one (10.1). Garmin may end it with 30 days' notice (9.2).
- It does not mention AI. The version of Garmin China asks for an AI transparency statement and explicit
  consent, and the press reports a ban on training models for the new programme. We train nothing, have the
  consents, and ask Garmin about the coach: **until Garmin answers, Garmin data does not go to it** (as Withings).
- The licence can't be passed on (4.1), and users' data goes to others only with Garmin's approval (5.2(o)).
- Consent, easy withdrawal and answers to users' requests are our duty (15.4).
- Weaknesses and breaches are reported to Garmin within 24 hours (5.1(g), (h)).
- The API may not be used to compete with Garmin (5.2(t)). Garmin has a coach of its own: describe the app
  honestly and let Garmin decide.

Before you apply you need: the public address of the website with the privacy notice (Garmin will look at it),
a contact e-mail of your domain, and the decision who signs, you or a company.

Steps: open <https://developer.garmin.com/gc-developer-program/overview/>, "Starter Access", "Request now".
Text to paste, adapt what is in brackets:

> **Application:** Buddy Coach, [https://your-domain]
>
> **What it does:** Buddy Coach is a personal training and nutrition companion for endurance athletes, in
> English, German and Macedonian. Athletes log training, food and recovery in one place and see their training
> load, daily energy needs and a weekly plan.
>
> **APIs requested:** Activity API (completed activities) and Health API (sleep, resting heart rate, HRV,
> body weight). Read only. We do not need Courses or Women's Health.
>
> **Why:** our athletes wear Garmin watches and today have to export files by hand.
>
> **Data protection:** the athlete connects the account with OAuth, chooses which kinds of data to import, and
> can disconnect, export or delete everything at any time. Tokens are encrypted, data is stored on a server in
> [Switzerland], nothing is sold, shared or used for advertising.
>
> **AI:** an optional coach uses a language model, only after separate explicit consent. Garmin data is not sent
> to it. We do not train models on user data. We would like to know whether you would approve sending summaries
> of a user's own activities to an AI provider for that user's own answers.
>
> **Users:** [10] testers at first, below [500] in the first year.

After the approval Garmin gives access to its API documents. Then the connection is built like WHOOP's:
client, webhook receiver (Garmin pushes, it has no history), a switch per kind of data.

## Later, if athletes ask

- **Suunto:** <https://apizone.suunto.com>, "Apply for API access". Apply with a public website, like Garmin.
- **COROS:** application form and api@coros.com; likely only once there are users.
- **Oura:** not worth it now: what it sends could not reach the coach, and the phone app brings most of it.
- **Google Health:** only when people with Fitbit and an iPhone ask, because of the yearly assessment.
