"""Real provider adapters. No successful fallback when a provider is unavailable."""
import os
import httpx
from fastapi import HTTPException
from cryptography.fernet import Fernet


def configured(*names):
    return all(os.getenv(name) for name in names)


def require(*names):
    if not configured(*names):
        raise HTTPException(503, 'This connection is not configured yet. Contact the administrator.')
    return [os.environ[name] for name in names]


def cipher():
    return Fernet(require('DAVE_ENCRYPTION_KEY')[0].encode())


async def request(method, url, **kwargs):
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.request(method, url, **kwargs)
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(502, 'The connected provider could not complete this request. Please try again.') from error


async def email(to, subject, body, key):
    api_key, sender = require('RESEND_API_KEY', 'DAVE_EMAIL_FROM')
    result = await request('POST', 'https://api.resend.com/emails',
        headers={'Authorization': f'Bearer {api_key}', 'Idempotency-Key': key},
        json={'from': sender, 'to': [to], 'subject': subject, 'text': body})
    return result['id']


async def sms(to, body):
    account, token, sender = require('TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER')
    result = await request('POST', f'https://api.twilio.com/2010-04-01/Accounts/{account}/Messages.json',
        auth=(account, token), data={'From': sender, 'To': to, 'Body': body})
    return result['sid']


async def verify_phone(phone, code=None):
    account, token, service = require('TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_VERIFY_SERVICE_SID')
    path = 'VerificationCheck' if code else 'Verifications'
    data = {'To': phone, 'Code': code} if code else {'To': phone, 'Channel': 'sms'}
    return await request('POST', f'https://verify.twilio.com/v2/Services/{service}/{path}',
                         auth=(account, token), data=data)
