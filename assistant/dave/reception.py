"""Opt-in Twilio reception. No workspace contents or tools go to callers."""
import asyncio
import base64
import hashlib
import hmac
import json
import os
import re
import time
from urllib.parse import parse_qsl
from xml.etree import ElementTree as xml

from fastapi import Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import ForeignKey, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column

from . import providers
from .db import Base
from .integration_models import Preferences
from .intelligence import response_text, IntelligenceUnavailable

VOICE_LIMIT = 500


class Line(Base):
    __tablename__ = 'answering_lines'
    user_id: Mapped[int] = mapped_column(ForeignKey('users.id'), primary_key=True)
    number: Mapped[str] = mapped_column(unique=True)
    phone: Mapped[str]
    calls: Mapped[bool]
    whatsapp: Mapped[bool]


class Incoming(Base):
    __tablename__ = 'incoming_messages'
    event: Mapped[str] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey('users.id'), index=True)
    channel: Mapped[str]
    sender: Mapped[str]
    body: Mapped[str]
    created: Mapped[int]


class Options(BaseModel):
    calls: bool
    whatsapp: bool


def trial_lines():
    """One verified tester only. Never use shared trial numbers as public inboxes."""
    try:
        if json.loads(os.getenv('DAVE_PHONE_LINES', '{}')) != {}:
            return {}
        routes = json.loads(os.getenv('DAVE_TRIAL_LINES', '{}'))
        if (not isinstance(routes, dict) or 'tester' not in routes or len(routes) < 2
                or set(routes) - {'tester', 'calls', 'whatsapp'}):
            return {}
        if not all(isinstance(value, str) and re.fullmatch(r'\+[1-9]\d{7,14}', value)
                   for value in routes.values()):
            return {}
        if routes['tester'] in (routes.get('calls'), routes.get('whatsapp')):
            return {}
        return routes
    except ValueError:
        return {}


def trial_for(prefs):
    if prefs and prefs.email_verified and prefs.phone_verified and prefs.phone:
        routes = trial_lines()
        if routes.get('tester') == prefs.phone:
            return routes
    return {}


def trial_key(routes):
    # A change to either destination invalidates the prior opt-in.
    return 'trial:' + routes.get('calls', '') + '/' + routes.get('whatsapp', '')


def number_for(prefs):
    if not prefs or not (prefs.email_verified and prefs.phone_verified and prefs.phone):
        return None
    try:
        mapping = json.loads(os.getenv('DAVE_PHONE_LINES', '{}'))
        number = mapping.get(prefs.phone)
        if re.fullmatch(r'\+[1-9]\d{7,14}', number or '') and list(mapping.values()).count(number) == 1:
            return number
    except (ValueError, TypeError, AttributeError):
        pass
    return None


def ready():
    return providers.configured('TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'OPENAI_API_KEY', 'DAVE_OPENAI_MODEL')


def state(db, prefs):
    line = db.get(Line, prefs.user_id)
    routes = trial_for(prefs)
    if routes:
        available = providers.configured('TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN')
        active = bool(line and line.number == trial_key(routes) and line.phone == prefs.phone)
        return dict(number=None, ready=available, trial=True,
                    channels={name: routes[name] for name in ('calls','whatsapp') if name in routes},
                    calls=active and line.calls, whatsapp=active and line.whatsapp, voice_limit=0)
    number = number_for(prefs)
    active = bool(line and number and line.number == number and line.phone == prefs.phone)
    return dict(number=number, ready=bool(number and ready()), calls=active and line.calls,
                whatsapp=active and line.whatsapp, voice_limit=VOICE_LIMIT)


async def signed_form(request, url):
    account, token = providers.require('TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN')
    if request.query_params or request.headers.get('content-type','').split(';')[0] != 'application/x-www-form-urlencoded':
        raise HTTPException(400)
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 65536:
            raise HTTPException(413)
    try:
        pairs = parse_qsl(raw.decode(), keep_blank_values=True, max_num_fields=160, errors='strict')
    except ValueError:
        raise HTTPException(400)
    fields = dict(pairs)
    signed = url + ''.join(k + v for k,v in sorted(pairs))
    expected = base64.b64encode(hmac.digest(token.encode(), signed.encode(), 'sha1'))
    if (len(fields) != len(pairs) or fields.get('AccountSid') != account or
            not hmac.compare_digest(expected, request.headers.get('X-Twilio-Signature','').encode())):
        raise HTTPException(403)
    return fields


async def reply(body):
    key, model = providers.require('OPENAI_API_KEY', 'DAVE_OPENAI_MODEL')
    result = await providers.request('POST', 'https://api.openai.com/v1/responses',
        headers={'Authorization':'Bearer ' + key}, json={
            'model': model, 'store': False, 'max_output_tokens': VOICE_LIMIT,
            'instructions': 'You are Dave, an AI receptionist. Acknowledge this saved message in one short sentence. '
                            'Never make commitments, claim to be human, request secrets, or invent information about the owner.',
            'input': body})
    return response_text(result)['answer'][:500]


def install_reception(app, database, current_user, base, limit):
    @app.put('/reception')
    def configure(data: Options, user=Depends(current_user), db=Depends(database)):
        prefs = db.get(Preferences, user.id)
        old = db.get(Line,user.id)
        if data.calls or data.whatsapp:
            routes = trial_for(prefs)
            if routes:
                if (not providers.configured('TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN')
                        or (data.calls and 'calls' not in routes) or (data.whatsapp and 'whatsapp' not in routes)):
                    raise HTTPException(403, 'This test channel has no assigned trial number.')
                number = trial_key(routes)
            elif (number := number_for(prefs)) is None or not ready():
                raise HTTPException(403,'Verify your phone and connect an assigned Twilio line first.')
            db.merge(Line(user_id=user.id, number=number, phone=prefs.phone, **data.model_dump()))
        elif old:
            db.delete(old)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, 'This line is already assigned.')
        return {'saved': True}

    @app.get('/reception')
    def inbox(user=Depends(current_user), db=Depends(database)):
        return [dict(channel=m.channel,sender=m.sender,body=m.body,created=m.created)
                for m in db.scalars(select(Incoming).where(Incoming.user_id==user.id)
                                    .order_by(Incoming.created.desc()).limit(30))]

    @app.post('/hooks/twilio/{channel}')
    async def receive(channel: str, request: Request, db=Depends(database)):
        if channel not in ('calls','whatsapp'):
            raise HTTPException(404)
        url = base + '/hooks/twilio/' + channel
        form = await signed_form(request, url)
        voice = channel == 'calls'
        to = form.get('To','')
        if voice == to.startswith('whatsapp:'):
            raise HTTPException(400)
        routes = trial_lines()
        destination = to.removeprefix('whatsapp:')
        route_key = trial_key(routes) if routes else destination
        line = db.scalar(select(Line).where(Line.number == route_key))
        prefs = db.get(Preferences,line.user_id) if line else None
        root = xml.Element('Response')
        def output():
            return Response(xml.tostring(root,encoding='utf-8'), media_type='application/xml')
        status = state(db, prefs) if prefs else {}
        permitted = status.get('ready') and status.get(channel)
        if routes:
            expected_sender = ('' if voice else 'whatsapp:') + routes['tester']
            permitted = (permitted and status.get('trial') and destination == routes.get(channel)
                         and form.get('From') == expected_sender)
        if not permitted:
            if voice:
                xml.SubElement(root,'Reject')
            return output()
        body = form.get('SpeechResult' if voice else 'Body','').strip()[:2000]
        if voice and 'SpeechResult' not in form:
            gather = xml.SubElement(root,'Gather',input='speech',action=url,method='POST',speechTimeout='auto')
            xml.SubElement(gather,'Say').text = (
                'Dave test line. Your spoken message will be transcribed and saved. Leave a message or hang up now.'
                if routes else 'Hello, I am Dave, an AI assistant. Your message will be transcribed, '
                'saved and processed by AI. Please leave a message or hang up now.')
            xml.SubElement(root,'Hangup')
            return output()
        sid = form.get('CallSid' if voice else 'MessageSid','')
        if not body or not sid or (not voice and body.upper() in {'STOP','UNSUBSCRIBE','CANCEL','END','QUIT'}):
            return output()
        event = hashlib.sha256((channel+':'+sid).encode()).hexdigest()
        if db.get(Incoming,event):
            return output()
        uid = line.user_id
        limit(db,uid,'reception',30)
        db.add(Incoming(event=event,user_id=uid,channel=channel,sender=form.get('From','')[:80],
                        body=body,created=int(time.time())))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            return output()
        if routes:
            xml.SubElement(root, 'Say' if voice else 'Message').text = 'Dave saved your test message.'
            return output()
        try:
            answer = await asyncio.wait_for(reply(body), 6)
        except (asyncio.TimeoutError, HTTPException, IntelligenceUnavailable):
            answer = 'Your message has been saved. Thank you.'
        xml.SubElement(root, 'Say' if voice else 'Message').text = ('' if voice else 'Dave (AI assistant): ') + answer
        return output()
