import json
from urllib.parse import urlparse, parse_qs
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from cryptography.fernet import Fernet
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from dave.app import create_app
from dave import providers
from dave.integration_models import Preferences, Challenge, GoogleConnection, Delivery
from dave.integrations import preferences, limit
from dave.db import Reminder, User

ORIGIN = 'http://localhost:8000'
HEADERS = {'Origin': ORIGIN}

@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv('DAVE_ENCRYPTION_KEY', Fernet.generate_key().decode())
    monkeypatch.setenv('DAVE_SCHEDULER_TOKEN', 's' * 40)
    for name in ['RESEND_API_KEY', 'DAVE_EMAIL_FROM', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
                 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_VERIFY_SERVICE_SID', 'TWILIO_FROM_NUMBER']:
        monkeypatch.setenv(name, 'test-provider-credential')
    url = f'sqlite:///{tmp_path / "db.sqlite"}'
    engine = create_engine(url)
    with TestClient(create_app(url, origin=ORIGIN), base_url=ORIGIN) as client:
        client.post('/auth/register', headers=HEADERS, json={'email':'one@example.org','password':'a very strong test password'})
        yield client, engine
    engine.dispose()

def mark_verified(engine, admin=False):
    with Session(engine) as db:
        user = db.scalar(select(User).where(User.email == 'one@example.org'))
        prefs = preferences(db, user)
        prefs.email_verified = True
        user.admin = admin
        db.commit()


def test_verification_and_explicit_consent(env, monkeypatch):
    client, engine = env
    assert client.put('/preferences', headers=HEADERS, json={'email_marketing':True}).status_code == 403
    mail=[]
    async def send(*args): mail.append(args); return 'message-id'
    monkeypatch.setattr(providers,'email',send)
    assert client.post('/verify/email/start',headers=HEADERS).status_code == 200
    code = mail[0][2].split(' is ')[1].split('.')[0]
    assert client.post('/verify/email/check',headers=HEADERS,json={'code':'0000'}).status_code == 400
    assert client.post('/verify/email/check',headers=HEADERS,json={'code':code}).status_code == 200
    assert client.post('/verify/email/check',headers=HEADERS,json={'code':code}).status_code == 400
    assert client.put('/preferences',headers=HEADERS,json={'email_marketing':True,'reminder_channel':'email'}).status_code == 200
    assert client.get('/integrations/status').json()['email_verified']


def test_mobile_requires_provider_approval(env, monkeypatch):
    client,engine=env
    mark_verified(engine)
    calls=[]
    async def verify(phone,code=None):
        calls.append((phone,code))
        return {'status':'approved' if code=='123456' else 'pending'}
    monkeypatch.setattr(providers,'verify_phone',verify)
    assert not client.get('/integrations/status').json()['phone_verification_pending']
    assert client.post('/verify/phone/start',headers=HEADERS,json={'phone':'+971501234567'}).status_code == 200
    assert client.get('/integrations/status').json()['phone_verification_pending']
    assert client.post('/verify/phone/check',headers=HEADERS,json={'code':'111111'}).status_code == 400
    assert client.get('/integrations/status').json()['phone_verification_pending']
    assert not client.get('/integrations/status').json()['phone_verified']
    assert client.post('/verify/phone/check',headers=HEADERS,json={'code':'123456'}).status_code == 200
    assert client.get('/integrations/status').json()['phone_verified']
    assert not client.get('/integrations/status').json()['phone_verification_pending']
    assert calls[-1] == ('+971501234567','123456')


def test_google_oauth_binding_encryption_and_replay(env,monkeypatch):
    client,engine=env
    mark_verified(engine)
    url=client.post('/integrations/google/connect',headers=HEADERS).json()['url']
    params=parse_qs(urlparse(url).query)
    assert params['code_challenge_method']==['S256']
    state=params['state'][0]
    assert client.get('/integrations/google/callback?state=wrong&code=a').status_code==403
    async def exchange(method,url,**kwargs):
        assert kwargs['data']['code_verifier']
        return {'access_token':'private-access','refresh_token':'private-refresh','expires_in':3600,'scope':params['scope'][0]}
    monkeypatch.setattr(providers,'request',exchange)
    result=client.get('/integrations/google/callback',params={'state':state,'code':'valid-code'},follow_redirects=False)
    assert result.status_code==303
    with Session(engine) as db:
        token=db.scalar(select(GoogleConnection)).encrypted_token
        assert 'private' not in token
    assert client.get('/integrations/google/callback',params={'state':state,'code':'valid-code'}).status_code==403
    assert client.get('/integrations/status').json()['google_connected']
    client.post('/auth/logout',headers=HEADERS)
    client.post('/auth/register',headers=HEADERS,json={'email':'two@example.org','password':'another strong password'})
    assert not client.get('/integrations/status').json()['google_connected']
    assert client.get('/integrations/gmail').status_code==409


def test_mounted_google_and_mobile_setup(tmp_path, monkeypatch):
    """Exercise Dave under the same /dave prefix used by DayPilot on Render."""
    for name in ('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'DAVE_ENCRYPTION_KEY',
                 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_VERIFY_SERVICE_SID'):
        monkeypatch.delenv(name, raising=False)
    url = f'sqlite:///{tmp_path / "mounted.sqlite"}'
    root = FastAPI()
    app = create_app(url, origin=ORIGIN, mount_path='/dave')
    root.mount('/dave', app)
    root.router.lifespan_context = app.router.lifespan_context
    with TestClient(root, base_url=ORIGIN) as client:
        user = {'email': 'one@example.org', 'password': 'a very strong test password'}
        client.post('/dave/auth/register', headers=HEADERS, json=user).raise_for_status()
        engine = create_engine(url)
        try:
            mark_verified(engine)
        finally:
            engine.dispose()
        status = client.get('/dave/integrations/status').json()
        assert status['email_verified']
        assert not status['available']['google'] and not status['available']['otp']
        assert client.post('/dave/integrations/google/connect', headers=HEADERS).status_code == 503
        assert client.post('/dave/verify/phone/start', headers=HEADERS,
                           json={'phone': '+12025550123'}).status_code == 503

        monkeypatch.setenv('GOOGLE_CLIENT_ID', 'example-client')
        monkeypatch.setenv('GOOGLE_CLIENT_SECRET', 'example-secret')
        monkeypatch.setenv('DAVE_ENCRYPTION_KEY', Fernet.generate_key().decode())
        auth = client.post('/dave/integrations/google/connect', headers=HEADERS).json()
        params = parse_qs(urlparse(auth['url']).query)
        callback = '/dave/integrations/google/callback'
        assert params['redirect_uri'] == [ORIGIN + callback]
        assert 'example-secret' not in auth['url']

        async def provider(method, endpoint, **kwargs):
            if endpoint == 'https://oauth2.googleapis.com/token':
                assert method == 'POST' and kwargs['data']['redirect_uri'] == ORIGIN + callback
                return {'access_token': 'access', 'refresh_token': 'refresh',
                        'expires_in': 3600, 'scope': params['scope'][0]}
            assert method == 'GET' and kwargs['headers']['Authorization'] == 'Bearer access'
            if endpoint == 'https://www.googleapis.com/gmail/v1/users/me/messages':
                return {'messages': []}
            assert endpoint == 'https://www.googleapis.com/calendar/v3/calendars/primary/events'
            return {'items': []}

        monkeypatch.setattr(providers, 'request', provider)
        redirect = client.get(callback, params={'state': params['state'][0], 'code': 'test'},
                              follow_redirects=False)
        assert redirect.status_code == 303 and redirect.headers['location'] == '/dave/?google=connected'
        assert client.get('/dave/integrations/status').json()['google_connected']
        assert client.get('/dave/integrations/gmail').json() == []
        assert client.get('/dave/integrations/calendar').json() == []


def test_campaign_permissions_consent_and_duplicate_prevention(env,monkeypatch):
    client,engine=env
    body={'channel':'email','subject':'News','body':'Hello'}
    assert client.post('/admin/campaigns',headers=HEADERS,json=body).status_code==403
    mark_verified(engine,admin=True)
    campaign=client.post('/admin/campaigns',headers=HEADERS,json=body).json()['id']
    assert client.get(f'/admin/campaigns/{campaign}/preview').json()['eligible_recipients']==0
    client.put('/preferences',headers=HEADERS,json={'email_marketing':True})
    assert client.get(f'/admin/campaigns/{campaign}/preview').json()['eligible_recipients']==1
    assert client.post(f'/admin/campaigns/{campaign}/send',headers=HEADERS).status_code==503
    monkeypatch.setenv('DAVE_CAMPAIGNS_ENABLED','1')
    assert client.post(f'/admin/campaigns/{campaign}/send',headers=HEADERS).status_code==200
    assert client.post(f'/admin/campaigns/{campaign}/send',headers=HEADERS).status_code==409
    # Withdrawal after queueing must still prevent the send.
    client.put('/preferences',headers=HEADERS,json={'email_marketing':False})
    async def should_not_send(*args): raise AssertionError('Unsubscribed user contacted')
    monkeypatch.setattr(providers,'email',should_not_send)
    result=client.post('/internal/notifications/run',headers={'Authorization':'Bearer '+'s'*40})
    assert result.json()['skipped']==1


def test_due_delivery_authorization_and_no_duplicates(env,monkeypatch):
    client,engine=env
    mark_verified(engine)
    client.put('/preferences',headers=HEADERS,json={'reminder_channel':'email'})
    client.post('/reminders',headers=HEADERS,json={'title':'Wake up','due_at':'2020-01-01T00:00:00Z'})
    sent=[]
    async def send(*args): sent.append(args); return 'provider-123'
    monkeypatch.setattr(providers,'email',send)
    assert client.post('/internal/notifications/run').status_code==403
    headers={'Authorization':'Bearer '+'s'*40}
    assert client.post('/internal/notifications/run',headers=headers).json()['accepted']==1
    assert client.post('/internal/notifications/run',headers=headers).json()['accepted']==0
    assert len(sent)==1


def test_provider_failure_never_reports_success(env,monkeypatch):
    client,engine=env
    mark_verified(engine)
    client.put('/preferences',headers=HEADERS,json={'reminder_channel':'email'})
    client.post('/reminders',headers=HEADERS,json={'title':'Failure case','due_at':'2020-01-01T00:00:00Z'})
    async def fail(*args): raise HTTPException(502,'Unavailable')
    monkeypatch.setattr(providers,'email',fail)
    result=client.post('/internal/notifications/run',headers={'Authorization':'Bearer '+'s'*40})
    assert result.json()=={'accepted':0,'failed':1,'skipped':0}
    with Session(engine) as db:
        assert db.scalar(select(Delivery)).status=='failed_or_unknown'
    row = client.get('/workspace').json()['reminders'][0]
    assert row['delivery'] == {'channel': 'email', 'status': 'failed_or_unknown'}


def test_reminder_batch_can_move_past_old_browser_and_processed_items(env, monkeypatch):
    client, engine = env
    mark_verified(engine)
    client.put('/preferences', headers=HEADERS, json={'reminder_channel': 'email'}).raise_for_status()
    with Session(engine) as db:
        user = db.scalar(select(User))
        other = User(email='other@example.org', password_hash='unused')
        db.add(other)
        db.flush()
        preferences(db, other)
        def old(owner):
            return Reminder(user_id=owner.id, title='old', due_at='2020-01-01T00:00:00.000000+00:00')
        db.add_all(old(other) for _ in range(501))
        sent = [old(user) for _ in range(501)]
        db.add_all(sent)
        db.flush()
        db.add_all(Delivery(key=f'reminder:{r.id}', user_id=user.id, channel='email', status='accepted',
                            subject='old', body='old', created_at=1) for r in sent)
        db.commit()
    new = client.post('/reminders', headers=HEADERS,
                      json={'title': 'Next', 'due_at': '2021-01-01T00:00:00Z'}).json()
    calls = []
    async def send(*args):
        calls.append(args)
        return 'private-provider-reference'
    monkeypatch.setattr(providers, 'email', send)
    headers = {'Authorization': 'Bearer ' + 's' * 40}
    assert client.post('/internal/notifications/run', headers=headers).json()['accepted'] == 1
    assert client.post('/internal/notifications/run', headers=headers).json()['accepted'] == 0
    assert len(calls) == 1 and calls[0][2] == 'Next'
    row = client.get('/workspace').json()['reminders'][0]
    assert row['id'] == new['id'] and row['delivery'] == {'channel': 'email', 'status': 'accepted'}
    assert 'private-provider-reference' not in str(row)


def test_queued_reminder_rechecks_owner_and_current_channel(env, monkeypatch):
    client, engine = env
    mark_verified(engine)
    client.put('/preferences', headers=HEADERS, json={'reminder_channel': 'email'}).raise_for_status()
    with Session(engine) as db:
        user = db.scalar(select(User))
        other = User(email='another@example.org', password_hash='unused')
        db.add(other)
        db.flush()
        item = Reminder(user_id=other.id, title='private', due_at='2020-01-01T00:00:00Z')
        db.add(item)
        db.flush()
        db.add(Delivery(key=f'reminder:{item.id}', user_id=user.id, channel='email',
                        subject='old', body='private', created_at=1))
        db.commit()
    async def forbidden(*args):
        raise AssertionError('Wrong account contacted')
    monkeypatch.setattr(providers, 'email', forbidden)
    assert client.post('/internal/notifications/run', headers={'Authorization': 'Bearer ' + 's'*40}).json()['skipped'] == 1


def test_persistent_quota_and_csrf(env):
    client,engine=env
    assert client.post('/verify/email/start').status_code==403
    with Session(engine) as db:
        limit(db,1,'test',2)
        limit(db,1,'test',2)
    with Session(engine) as db, pytest.raises(HTTPException) as error:
        limit(db,1,'test',2)
    assert error.value.status_code==429


def test_voice_requires_verified_account_and_provider(env,monkeypatch):
    client,engine=env
    body={'sdp':'v=0\r\n'+'test'*10}
    assert client.post('/voice/session',headers=HEADERS,json=body).status_code==403
    mark_verified(engine)
    monkeypatch.delenv('DAVE_REALTIME_MODEL',raising=False)
    assert client.post('/voice/session',headers=HEADERS,json=body).status_code==503


def test_calendar_popup_is_explicit_private_and_idempotent(env, monkeypatch):
    client, engine = env
    calls = []
    async def mock_google(db, user, method, path, **options):
        calls.append((method, path, options))
        return options['json']
    monkeypatch.setattr('dave.integrations.google', mock_google)
    def add(when):
        row = client.post('/reminders', headers=HEADERS, json={'title':'Test', 'due_at':when}).json()
        return '/reminders/' + str(row['id']) + '/calendar-alert'
    route = add('2099-01-12T10:00:00+04:00')
    assert not calls
    assert client.post(route, headers=HEADERS).status_code == 403
    mark_verified(engine)
    assert client.post(route, headers=HEADERS).status_code == 409
    with Session(engine) as db:
        db.add(GoogleConnection(user_id=db.scalar(select(User.id)), encrypted_token='fixture', scopes='calendar'))
        db.commit()
    assert client.post(add('2020-01-01T12:00:00Z'), headers=HEADERS).status_code == 409
    closed = add('2099-01-12T10:00:01Z')
    client.post(closed.replace('calendar-alert','acknowledge'),headers=HEADERS).raise_for_status()
    assert client.post(closed,headers=HEADERS).status_code == 409
    assert not calls
    for _ in range(2):
        assert client.post(route,headers=HEADERS).json() == {'scheduled': True}
    assert len(calls) == 1
    method, path, options = calls[0]
    assert method == 'POST' and path == 'calendar/v3/calendars/primary/events'
    event = options['json']
    assert options['params'] == {'sendUpdates':'none'} and 'attendees' not in event
    assert event['visibility'] == 'private' and event['transparency'] == 'transparent'
    assert event['start']['dateTime'] == '2099-01-12T06:00:00+00:00'
    assert event['end']['dateTime'] == '2099-01-12T06:05:00+00:00'
    assert event['reminders'] == {'useDefault':False, 'overrides':[{'method':'popup','minutes':0}]}
    assert sum(r['calendar_alert'] for r in client.get('/workspace').json()['reminders']) == 1
    client.post('/auth/logout',headers=HEADERS)
    client.post('/auth/register',headers=HEADERS,json={'email':'two@example.org','password':'another strong password'})
    with Session(engine) as db:
        other = db.scalar(select(User).where(User.email=='two@example.org'))
        preferences(db,other).email_verified=True
        db.commit()
    assert client.post(route,headers=HEADERS).status_code == 404
    assert len(calls) == 1


def test_calendar_popup_confirms_uncertain_provider_result_before_success(env, monkeypatch):
    client, engine = env
    mark_verified(engine)
    with Session(engine) as db:
        db.add(GoogleConnection(user_id=db.scalar(select(User.id)), encrypted_token='fixture', scopes='calendar'))
        db.commit()
    saved=[]
    async def uncertain(db, user, method, path, **options):
        if method == 'POST':
            saved.append(options['json'])
            raise HTTPException(502)
        assert path.endswith('/'+saved[0]['id'])
        return saved[0] if len(saved)>1 else {'id':saved[0]['id']}
    monkeypatch.setattr('dave.integrations.google', uncertain)
    row=client.post('/reminders',headers=HEADERS,json={'title':'Test','due_at':'2099-01-12T10:00:00Z'}).json()
    path=f"/reminders/{row['id']}/calendar-alert"
    assert client.post(path,headers=HEADERS).status_code == 502
    assert client.get('/workspace').json()['reminders'][0]['calendar_alert'] is False
    assert client.post(path,headers=HEADERS).json() == {'scheduled':True}
    assert saved[0] == saved[1]


def test_invalid_calendar_range_rejected_before_provider(env):
    client,engine=env
    mark_verified(engine)
    assert client.post('/integrations/calendar',headers=HEADERS,json={'title':'Invalid','start':'2030-01-02T12:00:00Z','end':'2030-01-02T11:00:00Z'}).status_code==422


def test_trial_reception_requires_one_approved_tester_and_no_ai(env, monkeypatch):
    import base64, hmac
    from dave import reception
    client, engine = env
    mark_verified(engine)
    phone, voice, chat = '+12025550111', '+12025550112', '+12025550113'
    routes = dict(tester=phone, calls=voice, whatsapp=chat)
    monkeypatch.delenv('DAVE_PHONE_LINES', raising=False)
    monkeypatch.delenv('OPENAI_API_KEY', raising=False)
    monkeypatch.setenv('DAVE_TRIAL_LINES', json.dumps(routes))
    async def forbidden(*args):
        raise AssertionError('Trial data must stay out of the AI provider')
    monkeypatch.setattr(reception, 'reply', forbidden)
    def state():
        return client.get('/integrations/status').json()['reception']
    def save(calls=True, whatsapp=True):
        return client.put('/reception', headers=HEADERS, json=dict(calls=calls, whatsapp=whatsapp))
    def send(channel, sender, destination, **fields):
        path = '/hooks/twilio/' + channel
        prefix = 'whatsapp:' if channel == 'whatsapp' else ''
        body = {'From':prefix+sender, 'To':prefix+destination, 'AccountSid':'test-provider-credential', **fields}
        signed = ORIGIN + path + ''.join(k+v for k,v in sorted(body.items()))
        signature = base64.b64encode(hmac.digest(b'test-provider-credential', signed.encode(), 'sha1')).decode()
        return client.post(path, data=body, headers={'X-Twilio-Signature':signature}).text
    assert save().status_code == 403
    assert voice not in str(state())
    with Session(engine) as db:
        prefs = db.scalar(select(Preferences))
        prefs.phone, prefs.phone_verified = phone, True
        db.commit()
    assert state()['channels'] == dict(calls=voice, whatsapp=chat)
    assert 'Reject' in send('calls', phone, voice, CallSid='C0')
    save().raise_for_status()
    assert 'Reject' in send('calls', '+12025550114', voice, CallSid='C1')
    assert 'Reject' in send('calls', phone, chat, CallSid='C2')
    assert 'Gather' in send('calls', phone, voice, CallSid='C3')
    assert 'saved' in send('calls', phone, voice, CallSid='C3', SpeechResult='hello')
    message = dict(MessageSid='M1', Body='test')
    assert '<Message>' not in send('whatsapp', '+12025550114', chat, **message)
    assert '<Message>' not in send('whatsapp', phone, voice, **message)
    assert 'saved' in send('whatsapp', phone, chat, **message)
    assert '<Message>' not in send('whatsapp', phone, chat, **message)
    assert len(client.get('/reception').json()) == 2
    monkeypatch.setenv('DAVE_TRIAL_LINES', json.dumps(dict(tester=phone, calls=voice)))
    assert not state()['calls'] and 'Reject' in send('calls', phone, voice, CallSid='C4')
    assert save().status_code == 403
    save(whatsapp=False).raise_for_status()
    assert 'Gather' in send('calls', phone, voice, CallSid='C5')
    save(False, False).raise_for_status()
    assert 'Reject' in send('calls', phone, voice, CallSid='C6')


def test_trial_routes_fail_closed_on_invalid_or_production_mappings(monkeypatch):
    from dave.reception import trial_lines
    monkeypatch.delenv('DAVE_PHONE_LINES', raising=False)
    phone = '+12025550111'
    for invalid in ['{}','bad','null','[]',json.dumps({'tester':phone,'calls':phone}),
                    json.dumps({'tester':phone,'whatsapp':'not a number'}),
                    json.dumps({'tester':phone,'unapproved':'+12025550112'})]:
        monkeypatch.setenv('DAVE_TRIAL_LINES', invalid)
        assert trial_lines() == {}
    monkeypatch.setenv('DAVE_TRIAL_LINES',json.dumps({'tester':phone,'calls':'+12025550112'}))
    monkeypatch.setenv('DAVE_PHONE_LINES',json.dumps({phone:'+12025550113'}))
    assert trial_lines() == {}


def test_reception_signed_opt_in_and_isolation(env,monkeypatch):
    import hmac,base64
    from dave import reception
    client,engine=env
    mark_verified(engine)
    phone='+971500000001'
    line='+12025550128'
    monkeypatch.setenv('DAVE_PHONE_LINES', json.dumps({phone:line}))
    monkeypatch.setenv('OPENAI_API_KEY','testing')
    monkeypatch.setenv('DAVE_OPENAI_MODEL','testing')
    choices={'calls':True,'whatsapp':True}
    def save(values):
        return client.put('/reception',headers=HEADERS,json=values)
    assert save(choices).status_code==403
    with Session(engine) as db:
        prefs=db.scalar(select(Preferences))
        prefs.phone=phone
        prefs.phone_verified=True
        db.commit()
    assert client.get('/integrations/status').json()['reception']['voice_limit']==500
    def send(channel,**fields):
        path='/hooks/twilio/'+channel
        data={'AccountSid':'test-provider-credential','From':phone,'To':line,**fields}
        signed=ORIGIN+path+''.join(k+v for k,v in sorted(data.items()))
        sig=base64.b64encode(hmac.digest(b'test-provider-credential', signed.encode(),'sha1')).decode()
        return client.post(path,data=data,headers={'X-Twilio-Signature':sig})
    assert 'Reject' in send('calls',CallSid='CA1').text
    assert save(choices).status_code==200
    assert client.post('/hooks/twilio/calls',data={'To':line}).status_code==403
    assert 'Gather' in send('calls',CallSid='CA1').text
    async def answer(body):
        return 'Thanks & goodbye'
    monkeypatch.setattr(reception,'reply',answer)
    assert 'Thanks &amp; goodbye' in send('calls',CallSid='CA1',SpeechResult='Call me').text
    msg=dict(To='whatsapp:'+line,MessageSid='SM1',Body='Hello')
    assert '<Message>' in send('whatsapp',**msg).text
    assert '<Message>' not in send('whatsapp',**msg).text
    assert len(client.get('/reception').json())==2
    assert save(dict(calls=False,whatsapp=False)).status_code==200
    assert 'Reject' in send('calls',CallSid='CA2').text
    client.post('/auth/register',headers=HEADERS,json={'email':'two@example.org','password':'another good test password'})
    assert client.get('/reception').json()==[]
