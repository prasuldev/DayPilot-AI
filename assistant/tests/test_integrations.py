import json
from urllib.parse import urlparse, parse_qs
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from cryptography.fernet import Fernet
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from dave.app import create_app
from dave import providers
from dave.integration_models import Preferences, Challenge, GoogleConnection, Delivery
from dave.integrations import preferences, limit
from dave.db import User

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
    assert client.post('/verify/phone/start',headers=HEADERS,json={'phone':'+971501234567'}).status_code == 200
    assert client.post('/verify/phone/check',headers=HEADERS,json={'code':'111111'}).status_code == 400
    assert not client.get('/integrations/status').json()['phone_verified']
    assert client.post('/verify/phone/check',headers=HEADERS,json={'code':'123456'}).status_code == 200
    assert client.get('/integrations/status').json()['phone_verified']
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
