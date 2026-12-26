"""Regression tests for public accounts, legacy access, and phone installation."""
import json
import struct

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from dave import ai_models, app as api, providers
from dave.integration_models import Challenge

ORIGIN = 'http://localhost:8000'
HEAD = {'origin': ORIGIN}
PASSWORD = 'long disposable test passphrase'


def account(name):
    return {'email':name + '@example.org', 'password':PASSWORD}


@pytest.fixture
def url(tmp_path,monkeypatch):
    monkeypatch.delenv('DAVE_TEMPORARY_PREVIEW',raising=False)
    monkeypatch.setenv('DAVE_PUBLIC_REGISTRATION','1')
    monkeypatch.setenv('DAVE_PREVIEW_INVITE','old-preview-code-for-tests-only')
    monkeypatch.setattr(ai_models,'configured',lambda *_:True)
    monkeypatch.setattr(providers,'configured',lambda *_:True)
    def forbidden(*args,**kwargs):
        pytest.fail('Paid provider reached from a free account')
    for mod,name in [(api,'ask_openai'),(ai_models,'ask_alternative'),(providers,'email'),
                     (providers,'request'),(providers,'require')]:
        monkeypatch.setattr(mod,name,forbidden)
    return 'sqlite:///' + str(tmp_path/'test.db')


def connect(url):
    return TestClient(api.create_app(url,origin=ORIGIN),base_url=ORIGIN,headers=HEAD)


def test_public_signup_is_restricted_even_with_previous_invite(url):
    with connect(url) as c:
        assert c.get('/preview/config').json()['invite_required'] is False
        data=dict(account('free'),invite_code='old-preview-code-for-tests-only',admin=True,free=False)
        assert c.post('/auth/register',json=data).status_code==201
        assert c.get('/workspace').json()['free_account'] is True
        status=c.get('/integrations/status').json()
        assert not any(status['available'].values()) and status['ai_providers']==[]
        for path,payload in [
            ('/verify/email/start',{}),('/verify/email/check',{}),
            ('/verify/phone/start',{}),('/verify/phone/check',{}),
            ('/voice/session',{'sdp':'opaque-test-offer'}),
            ('/integrations/google/connect',{}),('/integrations/gmail/send',{}),
            ('/integrations/calendar',{}),('/reception',{}),
            ('/admin/campaigns',{}),
        ]:
            response=c.request('PUT' if path=='/reception' else 'POST',path,json=payload)
            assert response.status_code==403,(path,response.text)
        assert c.get('/admin/analytics').status_code==403
        assert c.post('/auth/forgot-password',json={'email':data['email']}).status_code==202
        assert c.post('/intelligence/ask',json={'message':'check the news','search_web':True}).status_code==403
        for provider in ai_models.PROVIDERS:
            q={'message':'Write a long story about mountains','provider':provider,'spoken':True}
            assert c.post('/intelligence/ask',json=q).status_code==503
        conv=c.post('/conversations').json()['id']
        turn=c.post(f'/conversations/{conv}/turns',json={'message':'Write a long story about mountains'})
        assert turn.status_code==201 and turn.json()['error']
        assert c.post('/auth/register',json=data).status_code==409
        assert c.post('/auth/logout').is_success
    with Session(create_engine(url)) as db:
        assert not any(k.startswith('reset:') for k in db.scalars(select(Challenge.key)))


def test_existing_users_keep_access_free_tier_sticks_across_login_and_rollback(url,monkeypatch):
    monkeypatch.setenv('DAVE_PUBLIC_REGISTRATION','0')
    with connect(url) as c:
        assert c.post('/auth/register',json=account('legacy')).status_code==403
        assert c.post('/auth/register',json=dict(account('legacy'),invite_code='old-preview-code-for-tests-only')).status_code==201
        c.post('/tasks',json={'title':'only legacy','minutes':10}).raise_for_status()
    monkeypatch.setenv('DAVE_PUBLIC_REGISTRATION','1')
    with connect(url) as c:
        assert c.post('/auth/login',json=account('legacy')).status_code==200
        assert not c.get('/workspace').json()['free_account']
        assert c.get('/integrations/status').json()['available']['voice']
        c.post('/auth/logout')
        assert c.post('/auth/register',json=account('new')).status_code==201
        assert not c.get('/workspace').json()['tasks']
        assert c.post('/auth/forgot-password',json={'email':account('legacy')['email']}).status_code==202
        conv=c.post('/conversations').json()['id']
        t=c.post(f'/conversations/{conv}/turns',json={'message':'20 + 11'})
        assert '31' in t.json()['answer']
    monkeypatch.setenv('DAVE_PUBLIC_REGISTRATION','0')
    with connect(url) as c:
        assert c.get('/preview/config').json()['invite_required']
        assert c.post('/auth/login',json=account('new')).is_success
        assert c.get('/workspace').json()['free_account']
        assert not c.get('/integrations/status').json()['available']['voice']
        assert '31' in c.get(f'/conversations/{conv}').text
        assert c.post('/auth/login',json=account('legacy')).is_success
        assert c.get(f'/conversations/{conv}').status_code==404


def test_provider_quota_does_not_stop_voice_and_saved_calculations(url,monkeypatch):
    monkeypatch.setenv('DAVE_PUBLIC_REGISTRATION','0')
    monkeypatch.delenv('DAVE_PREVIEW_INVITE')
    with connect(url) as c:
        c.post('/auth/register',json=account('repeat')).raise_for_status()
        conv=c.post('/conversations').json()['id']
        def metered(db,user_id,action,*args,**kwargs):
            assert action=='ai'
            raise api.HTTPException(429,'Allowance reached')
        monkeypatch.setattr(api,'limit',metered)
        for path in ('/intelligence/ask',f'/conversations/{conv}/turns'):
            assert c.post(path,json={'message':'Write a story about Europe'}).status_code==429
            assert '42' in c.post(path,json={'message':'6 * 7','spoken':True}).json()['answer']
        for _ in range(65):
            assert '10' in c.post('/intelligence/ask',json={'message':'5 + 5','spoken':True}).json()['answer']


def test_signup_throttle_does_not_block_returning_users(url):
    with connect(url) as c:
        c.post('/auth/register',json=account('first')).raise_for_status()
        for _ in range(7):
            c.post('/auth/register',json=account('first'))
        assert c.post('/auth/register',json=account('other')).status_code==429
        assert c.post('/auth/login',json=account('first')).status_code==200


def test_public_host_default_is_narrow_and_reversible(url,monkeypatch):
    monkeypatch.delenv('DAVE_PUBLIC_REGISTRATION')
    monkeypatch.setenv('DAVE_PREVIEW_INVITE','invite-for-another-deployment-only')
    # Only inspect the public configuration endpoint, never connect to a live database.
    engine=create_engine(url)
    monkeypatch.setattr(api,'create_engine',lambda *args,**kwargs:engine)
    host='https://daypilot-ai-28fd.onrender.com'
    def public(origin,mount='/dave'):
        with TestClient(api.create_app('postgresql://localhost/test',origin=origin,mount_path=mount)) as c:
            return c.get('/preview/config').json().get('public_registration',False)
    assert public(host)
    assert not public(host,'')
    assert not public('https://example.org')
    monkeypatch.setenv('DAVE_PUBLIC_REGISTRATION','0')
    assert not public(host)


def test_free_write_burst_keeps_read_and_calculation_access(url):
    with connect(url) as c:
        c.post('/auth/register',json=account('changes')).raise_for_status()
        for _ in range(120):
            assert c.post('/conversations').status_code==201
        assert c.post('/conversations').status_code==429
        assert c.get('/workspace').is_success
        assert '36' in c.post('/intelligence/ask',json={'message':'What is 15% of 240?'}).json()['answer']
        assert c.post('/auth/register',json=account('separate')).status_code==201
        assert c.post('/conversations').status_code==201


def test_phone_install_scoped_to_mounted_app(url):
    workspace=api.create_app(url,origin=ORIGIN,mount_path='/dave')
    app=FastAPI(lifespan=lambda _:workspace.router.lifespan_context(workspace))
    app.mount('/dave',workspace)
    with TestClient(app,base_url=ORIGIN) as c:
        assert './manifest.webmanifest' in c.get('/dave/').text
        manifest=c.get('/dave/manifest.webmanifest')
        assert 'manifest+json' in manifest.headers['content-type']
        meta=json.loads(manifest.text)
        assert meta['scope']==meta['start_url']==meta['id']=='./'
        assert meta['display']=='standalone'
        for size in (180,192,512):
            img=c.get(f'/dave/assets/dave-{size}.png')
            assert struct.unpack('>II',img.content[16:24])==(size,size)
        worker=c.get('/dave/install-worker.js')
        assert worker.status_code==200 and 'javascript' in worker.headers['content-type']
        assert 'caches.' not in worker.text and 'no-store' in worker.text
        assert c.get('/install-worker.js').status_code==404
        download=c.get('/dave/assets/voice-pack.js').headers['content-security-policy']
        local=c.get('/dave/assets/local-asr.js').headers['content-security-policy']
        assert 'https://huggingface.co' in download and 'https://cdn.jsdelivr.net' in download
        assert "default-src 'none'" in local and "connect-src blob:;" in local
        assert "worker-src 'none'" in local and 'https:' not in local
        assert 'wasm-unsafe-eval' not in c.get('/dave/?voice=talk').headers['content-security-policy']
