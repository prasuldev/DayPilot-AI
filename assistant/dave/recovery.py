"""Email password recovery. Keep raw tokens out of storage and request URLs."""
import asyncio
import httpx
import hashlib
import logging
import secrets
import time

from fastapi import BackgroundTasks, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import providers
from .db import LoginSession, User
from .integration_models import Challenge
from .integrations import limit


class Address(BaseModel):
    email: EmailStr


class Reset(BaseModel):
    token: str = Field(pattern=r'^[A-Za-z0-9_-]{43}$')
    password: str = Field(min_length=12, max_length=128)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def install_recovery(app, engine, database, base_url, passwords, throttle, password_slots, session_user):
    async def deliver(address):
        with Session(engine) as db:
            user = db.scalar(select(User).where(User.email == address))
            if user is None or user.free:
                return
            token = secrets.token_urlsafe(32)
            key = f'reset:{user.id}'
            db.merge(Challenge(key=key, value=digest(token), expires=int(time.time()) + 900))
            db.commit()
        delivery_key = 'reset-' + secrets.token_hex(16)
        async def send():
            await providers.email(address, 'Reset your Dave password',
                f'Use this link within 15 minutes to choose a new password.\n\n'
                f'{base_url}/#reset={token}\n\n'
                'If you did not request this, you can ignore this email.',
                delivery_key)

        for attempt in range(2):
            try:
                await send()
                return
            except (HTTPException, KeyError) as error:
                cause = error.__cause__
                status = cause.response.status_code if isinstance(cause, httpx.HTTPStatusError) else None
                transient = isinstance(cause, httpx.TransportError) or (status or 0) >= 500
                if transient and attempt == 0:
                    await asyncio.sleep(1)
                    continue
                logging.getLogger(__name__).warning(
                    'Password recovery email delivery failed (status=%s)', status or 'unknown')
                return


    @app.post('/auth/forgot-password', status_code=202)
    def forgot(data: Address, request: Request, tasks: BackgroundTasks, db: Session = Depends(database)):
        if not providers.configured('RESEND_API_KEY', 'DAVE_EMAIL_FROM'):
            raise HTTPException(503, 'Password reset email is unavailable. The email sender is not connected yet.')
        address = data.email.casefold()
        throttle(request, 'recovery', address)
        caller = session_user(request, db)
        if caller is not None and caller.free:
            return {'accepted': True}
        limit(db, digest(address)[:32], 'recovery', 3)
        tasks.add_task(deliver, address)
        return {'accepted': True}

    @app.post('/auth/reset-password')
    def reset(data: Reset, request: Request, db: Session = Depends(database)):
        throttle(request, 'reset', data.token)
        key = db.scalar(delete(Challenge).where(
            Challenge.key.like('reset:%'), Challenge.value == digest(data.token),
            Challenge.expires > int(time.time())
        ).returning(Challenge.key))
        if not key:
            raise HTTPException(400, 'This link is invalid or expired. Request a new reset email.')
        user = db.get(User, int(key.split(':')[1]))
        if not user:
            raise HTTPException(400, 'Request a new reset email.')
        with password_slots:
            user.password_hash = passwords.hash(data.password)
        db.execute(delete(LoginSession).where(LoginSession.user_id == user.id))
        db.commit()
        return {'changed': True}
