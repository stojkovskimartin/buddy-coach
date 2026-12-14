"""Pretend an account turned two-step login on 8 days ago, or started its recovery after a lost
phone 8 days ago (run with `uv run --project`).

A password reset removes two-step login turned on less than 7 days ago (ADR-0017); the test of
"a reset still asks for the app's code" needs an older one. With `recovery` as the second
argument, the account's open recovery (ADR-0018) is moved 8 days back, so its 7-day wait is over.
Takes the address as the first argument and the database from BUDDY_DATABASE_URL; only
end-to-end databases are accepted.
"""

import asyncio
import os
import re
import sys

import asyncpg
from sqlalchemy.engine import make_url

NAME = re.compile(r"^[a-z0-9_]*_e2e(_[a-z0-9]+)?$")
FACTOR = (
    "UPDATE identity_totp SET confirmed_at = now() - interval '8 days' "
    "WHERE user_id = (SELECT id FROM identity_users WHERE email = $1)"
)
RECOVERY = (
    "UPDATE identity_mfa_recoveries "
    "SET requested_at = requested_at - interval '8 days', "
    "eligible_at = eligible_at - interval '8 days' "
    "WHERE cancelled_at IS NULL AND completed_at IS NULL "
    "AND user_id = (SELECT id FROM identity_users WHERE email = $1)"
)


async def main(email: str, what: str) -> None:
    url = make_url(os.environ["BUDDY_DATABASE_URL"])
    if not NAME.match(url.database or ""):
        sys.exit(f"refusing to change {url.database}: not an end-to-end database")
    connection = await asyncpg.connect(
        user=url.username,
        password=url.password,
        host=url.host,
        port=url.port or 5432,
        database=url.database,
    )
    try:
        changed = await connection.execute(RECOVERY if what == "recovery" else FACTOR, email.lower())
    finally:
        await connection.close()
    if changed != "UPDATE 1":
        sys.exit(f"nothing to age for {email}")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "factor"))
