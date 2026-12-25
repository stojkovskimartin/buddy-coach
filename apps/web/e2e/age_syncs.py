"""Pretend an account's connected accounts last synced 7 hours earlier (run with
`uv run --project`), so the automatic sync is due (ADR-0029).

Takes the address as the argument and the database from BUDDY_DATABASE_URL; only end-to-end
databases are accepted.
"""

import asyncio
import os
import sys

import asyncpg
from age_second_factor import NAME
from sqlalchemy.engine import make_url

CONNECTIONS = (
    "UPDATE integrations_connections SET last_sync_at = last_sync_at - interval '7 hours' "
    "WHERE user_id = (SELECT id FROM identity_users WHERE email = $1)"
)
RUNS = (
    "UPDATE integrations_sync_runs SET started_at = started_at - interval '7 hours' "
    "WHERE connection_id IN (SELECT c.id FROM integrations_connections c "
    "JOIN identity_users u ON u.id = c.user_id WHERE u.email = $1)"
)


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
        await connection.execute(RUNS, email.lower())
        changed = await connection.execute(CONNECTIONS, email.lower())
    finally:
        await connection.close()
    if changed == "UPDATE 0":
        sys.exit(f"no connected account of {email}")


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
