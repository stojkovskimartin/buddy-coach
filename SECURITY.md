# Security and data protection

## Reporting a vulnerability

Do not open a public issue. Email the maintainers (address to be set before launch) with steps to reproduce.
We acknowledge within 3 working days.

## Data we handle

Buddy Coach processes health and fitness data (body measurements, nutrition, heart rate, sleep, wellbeing check-ins).
Under the Swiss revFADP and the EU GDPR this is sensitive personal data. Rules for every contributor:

- Collect only what a feature needs; every new data field needs a stated purpose.
- Health data needs explicit, revocable consent per purpose (health processing, AI processing):
  the `consent` module records each decision; sign-up needs the health-data consent, and the
  coach calls no model without the AI consent (ADR-0009), and no meal photo goes to the vision
  model without the food-photo consent (ADR-0012).
- Never log health data, tokens, passwords, e-mailed codes, e-mail addresses or mail bodies. Logs
  carry ids, not content.
- Never send names, emails or user ids to an LLM provider; send only the minimum task context.
- Encrypt in transit (TLS) and at rest; encrypt device tokens and health-screening answers at field level.
- Users can export and delete all their data, including AI memory.
- Host in Switzerland or the EU; sign data processing agreements with every sub-processor (also
  the e-mail provider).

## Accounts

- Sign-up confirms the e-mail address with a 6-digit code and answers the same whether or not the
  address has an account; login says "not verified" only after a correct password (ADR-0011).
- Codes are stored as HMACs, valid 15 minutes and burned after 5 wrong tries, and appear only in
  the mail's body. Verifying needs the code and the password of the newest sign-up, so an address
  registered first by someone else cannot be taken over.
- A password reset revokes every refresh token; access tokens already issued stay valid until they
  expire (15 minutes at most).
- Login, sign-up, codes, password reset and account deletion have attempt limits per IP address
  and per account (429 with `Retry-After`, no lockout); the limiter stores HMACs, never IP
  addresses or e-mails. No third-party CAPTCHA.

The product is a wellness and coaching tool, not a medical device: no diagnoses, and red-flag symptoms always lead to "see a professional".
