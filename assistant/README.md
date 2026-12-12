# Dave workspace development preview

The workspace runs separately from the public dave.ai site. It uses a real database for accounts, sessions, tasks, plans, reminders, and explicit saved memory. The planner carries forward DayPilot's priority and deadline ordering, complete-task placement, and support for nonoverlapping availability windows.

## Run locally

Use Python 3.12 or newer. The localhost preview can use SQLite.

```sh
cd assistant
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
DAVE_DATABASE_URL=sqlite:///workspace.db DAVE_ORIGIN=http://127.0.0.1:8000 \
  uvicorn dave.app:create_app --factory --host 127.0.0.1 --port 8000
```

Open http://127.0.0.1:8000 and register a development account. Use the same origin in the browser and in `DAVE_ORIGIN`. Chat history is private to each account and can be searched by title, renamed, and deleted. The Workspace button opens the planning, memory, and reminder tools. Reminders appear in the workspace while the page is open. Supported browsers offer dictation and reading answers aloud using their speech services.

For the real OpenAI Responses adapter, supply `OPENAI_API_KEY` and `DAVE_OPENAI_MODEL` as server environment values. Choose a model that supports Responses web search. Only the question and optional, explicitly included saved memory go to the AI provider. Without credentials the endpoint returns a service-unavailable error. No provider calls are made by the automated test run.

## Test

```sh
pip install pytest
python -m pytest -q
```

To exercise PostgreSQL, set `DAVE_TEST_DATABASE_URL` to a fresh, disposable database using the `postgresql+psycopg://` scheme. Tests create accounts and grant one test account an admin role.

## DayPilot AI integrations

The assistant now includes real provider adapters and UI controls for:

- OpenAI Realtime speech-to-speech over WebRTC, with user-reviewed task, reminder, memory and Calendar tool actions. Microphone capture stops when the call ends, the user signs out, or the page closes. The UI limits each call to ten minutes.
- Google OAuth authorization-code flow with PKCE, browser-bound state, encrypted server-side refresh tokens, revocation, inbox metadata, sending mail after review, and reading/creating Calendar events.
- Resend email verification and delivery; Twilio Verify mobile verification and Twilio SMS delivery. No OTP is returned to the browser. Verification and provider requests are rate limited in the database.
- Admin campaign drafts, recipient counts, review-before-queueing, explicit email/SMS marketing opt-in, unsubscribe, delivery status, and duplicate-send prevention. Sending remains disabled unless explicitly configured.
- Browser alarm sounds, plus persistent notification jobs delivered by a scheduler or worker. Browser alarms need an open page; reliable closed-browser reminders require an always-running scheduler and persistent PostgreSQL.

Existing password authentication, private chats, task planning, saved memory, themes and web search are preserved. New tables are additive. No credentials are embedded in source.

### Environment configuration (set secrets only in Render)

| Integration | Required settings |
| --- | --- |
| Persistent workspace | `DAVE_DATABASE_URL` (PostgreSQL), `DAVE_ORIGIN` (assistant HTTPS URL), keep `DAVE_PREVIEW_INVITE` until public registration is hardened; remove `DAVE_TEMPORARY_PREVIEW` only after configuring PostgreSQL |
| Text intelligence/search | `OPENAI_API_KEY`, `DAVE_OPENAI_MODEL` |
| Conversational voice | `OPENAI_API_KEY`, `DAVE_REALTIME_MODEL` (a Realtime-capable model available to the account) |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DAVE_ENCRYPTION_KEY` (Fernet key); enable Gmail and Calendar APIs and register `https://YOUR-ASSISTANT-HOST/integrations/google/callback` |
| Email | `RESEND_API_KEY`, `DAVE_EMAIL_FROM` (verified sender) |
| Mobile OTP | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` |
| SMS notifications | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` |
| Scheduler endpoint | `DAVE_SCHEDULER_TOKEN` (at least 32 random characters); authenticated POST `/internal/notifications/run` every minute |
| Campaign activation | `DAVE_CAMPAIGNS_ENABLED=1` only after sender, consent and worker configuration are verified |

Alternatively run `python -m dave.worker` on an existing always-on worker using the same database and delivery configuration. No paid services are created by this repository. Do not connect this personal assistant to the separate bakery/GRV database.

Create the initial admin by promoting a known account in the database; there is no public self-promotion endpoint. Grant admin only after confirming the account owner. Provider acceptance is recorded as `accepted`, not as recipient delivery. Ambiguous sends become `failed_or_unknown` (or remain `sending` after a process crash) and are not retried automatically, preventing duplicate SMS. Review those records against provider logs before any manual retry.

### Release verification and remaining gates

Automated tests use provider doubles only inside tests; production adapters always call real providers or fail clearly. Offline tests do not establish that live OAuth, email, SMS or voice work. A full public launch remains blocked until provider credentials, persistent storage, scheduler uptime and live end-to-end tests are completed. Google may require OAuth app verification for external users. This release remains an invite-only preview, not a completed public SaaS launch.

## Phone answering and WhatsApp

In the mounted DayPilot service, open **Reminders** to verify email, connect Google, verify a mobile number and opt in to each channel separately. Use **Settings** for appearance and sign-out.

- Set the existing Twilio account SID, auth token and Verify service SID, plus `OPENAI_API_KEY` and `DAVE_OPENAI_MODEL`. Set `DAVE_PHONE_LINES` privately on Render to a JSON object mapping each verified mobile number to its own dedicated Twilio number. Use international E.164 format for both. Duplicate assignments fail closed.
- Configure the Twilio voice number to POST to `https://daypilot-ai-28fd.onrender.com/dave/hooks/twilio/calls`. Configure its approved WhatsApp sender to POST to `https://daypilot-ai-28fd.onrender.com/dave/hooks/twilio/whatsapp`. Use the exact public origin without query parameters. For standalone deployment omit the /dave prefix.
- A personal SIM requires carrier forwarding to the assigned line. WhatsApp requires a supported business sender. Phone verification does not grant access to a personal WhatsApp account.
- Incoming calls get a disclosure, one transcribed message and an acknowledgement. Incoming WhatsApp texts get a single AI acknowledgement. No personal workspace data or tools are passed to this model. The inbox stores sender, timestamp and message text. Before enabling, arrange consent, retention, production storage and an always-on host. Leave channels off until configured and tested with approved numbers. Provider charges can apply.
- Browser voice sessions request 500 maximum output tokens per reply. This is not an account balance or a spending cap. Voice requires separate provider access. Google OAuth on the mounted app must use `https://daypilot-ai-28fd.onrender.com/dave/integrations/google/callback`.
