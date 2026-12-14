"""Pretend an account turned two-step login on 8 days ago (run with `uv run --project`).

A password reset removes two-step login turned on less than 7 days ago (ADR-0017); the test of
"a reset still asks for the app's code" needs an older one. Takes the address as the only
argument and the database from BUDDY_DATABASE_URL; only end-to-end databases are accepted.
"""

import asyncio
import os
import re
import sys

import asyncpg
from sqlalchemy.engine import make_url

NAME = re.compile(r"^[a-z0-9_]*_e2e(_[a-z0-9]+)?$")


async def main(email: str) -> None:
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
        changed = await connection.execute(
            "UPDATE identity_totp SET confirmed_at = now() - interval '8 days' "
            "WHERE user_id = (SELECT id FROM identity_users WHERE email = $1)",
            email.lower(),
        )
    finally:
        await connection.close()
    if changed != "UPDATE 1":
        sys.exit(f"no two-step login for {email}")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
