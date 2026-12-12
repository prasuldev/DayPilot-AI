"""Run an always-on reminder worker with python -m dave.worker.

Use the same PostgreSQL database and delivery environment as the web service.
Do not use temporary preview storage for scheduled notifications.
"""
import asyncio
import os
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from .integrations import deliver_due
from .db import Base


async def main():
    url = os.environ['DAVE_DATABASE_URL']
    if url.startswith(('postgres://', 'postgresql://')):
        url = 'postgresql+psycopg://' + url.split('://', 1)[1]
    if not url.startswith('postgresql+psycopg://'):
        raise RuntimeError('The notification worker requires persistent PostgreSQL.')
    engine = create_engine(url, pool_pre_ping=True)
    Base.metadata.create_all(engine)
    try:
        while True:
            try:
                with Session(engine) as db:
                    result = await deliver_due(db, os.environ['DAVE_ORIGIN'])
                    if any(result.values()):
                        print(result, flush=True)
            except Exception:
                # No user content or provider credentials in worker logs.
                print('Notification cycle failed; queued items will be checked next cycle.', flush=True)
            await asyncio.sleep(30)
    finally:
        engine.dispose()


if __name__ == '__main__':
    asyncio.run(main())
