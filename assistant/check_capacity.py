"""Loopback-only burst test. Run from assistant with python check_capacity.py.

Creates fresh synthetic session rows, never calls an AI service, and does not
measure sign-in, external integrations, audio, or hosted database performance.
"""
import asyncio
import json
import math
import os
import secrets
import socket
import sys
import threading
import time
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx
import uvicorn
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from dave.app import COOKIE, create_app, token_digest
from dave.db import Base, FreeAccount, LoginSession, Memory, User


async def exercise(folder, sizes):
    url = 'sqlite:///' + str(Path(folder) / 'bench.db')
    engine = create_engine(url)
    Base.metadata.create_all(engine)
    accounts = [(i, secrets.token_urlsafe(28)) for i in range(1, max(sizes)+1)]
    with Session(engine) as db:
        db.add_all(User(id=i, email=f'test-{i}@example.org', password_hash='disabled', free=FreeAccount())
                   for i, _ in accounts)
        db.flush()
        for i, token in accounts:
            db.add(LoginSession(token_hash=token_digest(token), user_id=i, expires=int(time.time()) + 3600))
            db.add(Memory(user_id=i, text=f'private fixture {i}'))
        db.commit()
    engine.dispose()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        origin = f'http://127.0.0.1:{sock.getsockname()[1]}'
        server = uvicorn.Server(uvicorn.Config(
            create_app(url, origin=origin), log_level='error', access_log=False, backlog=2048))
        # Run the web server separately so client scheduling never stalls accept().
        serving = threading.Thread(target=lambda: asyncio.run(server.serve(sockets=[sock])))
        serving.start()
        try:
            while not server.started:
                if not serving.is_alive():
                    raise RuntimeError('test server could not start')
                await asyncio.sleep(0.02)
            limits = httpx.Limits(max_connections=max(sizes), max_keepalive_connections=0)
            async with httpx.AsyncClient(base_url=origin, trust_env=False, timeout=90, limits=limits) as client:
                for count in sizes:
                    gate = asyncio.Event()
                    async def visit(i, token):
                        await gate.wait()
                        headers = {'Origin':origin, 'Cookie':f'{COOKIE}={token}', 'X-Dave-Workspace':str(i)}
                        start = time.perf_counter()
                        try:
                            if i%2:
                                resp = await client.get('/workspace', headers=headers)
                                resp.raise_for_status()
                                data = resp.json()
                                if not data['free_account'] or data['workspace_id'] != str(i) or [m['text'] for m in data['memories']] != [f'private fixture {i}']:
                                    raise AssertionError('cross-account data')
                            else:
                                resp = await client.post('/intelligence/ask', headers=headers, json={
                                    'message':f'{i} + 7', 'spoken': True, 'tools_only':True})
                                resp.raise_for_status()
                                if str(i+7) not in resp.json()['answer'].replace(',',''):
                                    raise AssertionError('calculation')
                            result='ok'
                        except httpx.HTTPStatusError as exc:
                            result=str(exc.response.status_code)
                        except httpx.HTTPError as exc:
                            result=f'{type(exc).__name__}: {str(exc)[:110]}'
                        return result,round((time.perf_counter()-start)*1000)
                    jobs=[asyncio.create_task(visit(i, token)) for i,token in accounts[:count]]
                    await asyncio.sleep(0)
                    start=time.perf_counter()
                    gate.set()
                    rows=await asyncio.gather(*jobs)
                    duration=time.perf_counter()-start
                    totals={}
                    for state,_ in rows:
                        totals[state]=totals.get(state,0)+1
                    latency=sorted(ms for state,ms in rows if state=='ok')
                    print(json.dumps(dict(concurrent=count,results=totals,elapsed_s=round(duration,2),
                        p95_ms=latency[math.ceil(.95*len(latency))-1] if latency else None)),flush=True)
                    if len(latency)!=count:
                        raise SystemExit(1)
        finally:
            server.should_exit=True
            serving.join()


if __name__=='__main__':
    sizes=[int(x) for x in sys.argv[1:]] or [10,100,1000]
    if min(sizes)<2 or max(sizes)>1000:
        raise SystemExit('Choose burst sizes from 2 through 1000.')
    for key in ('DAVE_TEST_DATABASE_URL','DAVE_DATABASE_URL','DAVE_TEMPORARY_PREVIEW','DAVE_PREVIEW_INVITE'):
        os.environ.pop(key,None)
    with TemporaryDirectory(prefix='dave-capacity-') as tmp:
        asyncio.run(exercise(tmp, sizes))
