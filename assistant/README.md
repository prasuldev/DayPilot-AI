# Dave workspace

The workspace runs separately from the public dave.ai site. It uses a real database for accounts, sessions, tasks, plans, reminders, and explicit saved memory. The planner carries forward DayPilot's priority and deadline ordering, complete-task placement, and support for nonoverlapping availability windows.

## Free public access

The mounted workspace at [Dave](https://daypilot-ai-28fd.onrender.com/dave/) allows public sign-up on persistent storage. Set `DAVE_PUBLIC_REGISTRATION=1` to opt in on another deployment. Temporary hosted previews still require an invite. To close new public sign-ups, keep a strong private `DAVE_PREVIEW_INVITE` of at least 24 characters, set `DAVE_PUBLIC_REGISTRATION=0` and restart. Keep this version's access checks and the `dave_free_accounts` table when reverting other changes. Older versions cannot enforce the free plan.

Every public sign-up creates its free account marker in the same transaction, even if an invite is supplied. Returning accounts keep their original access. Free accounts can save chats, manage tasks and reminders, plan time, use memory, run calculations and speak in supported browsers. The browser's speech service may process audio. An explicit Wikipedia lookup sends the topic to Wikipedia. Free accounts have no access to operator-funded AI, Realtime, Google connections, calls, email or SMS. Save your password securely because email recovery is unavailable for these accounts.

Built-in tools have no daily allowance. Sign-up and authentication have short abuse limits. Each process permits 120 write requests per minute per free user. Public registration also has a shared limit of 100 attempts per hour. Wikipedia and cloud AI use separate hourly counters. Metered provider limits still apply to connected accounts.

Use **Install Dave** on the sign-in page or in **Settings → General**. On iPhone open the site in Safari and choose **Share → Add to Home Screen**. On Android use the Chrome installation menu. Dave requires a connection and foreground voice support. The worker only handles navigation to the app start page and never caches personal data.

From the assistant directory, run `python check_capacity.py 10 100 1000` for a local burst test. This uses separate synthetic signed-in accounts, checks private data isolation and calculations, and reports failures and the 95th percentile response time. It does not measure Render capacity, simultaneous sign-ins, streaming audio or AI providers.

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

On the existing DayPilot Render hostname, the mounted server uses `gpt-5.4-mini` for chat and `gpt-realtime-2.1-mini` for Realtime when the operator adds `OPENAI_API_KEY`. Both services are metered. Set the corresponding model variable to override it, or explicitly set it to an empty string to disable that service. Other deployments require explicit model names.

Choose **Settings → Apps → AI provider** for chat and browser voice. The [provider setup guide](AI-PROVIDERS.md) covers API keys, model selection, privacy and testing. Existing OpenAI users keep their selection. Dave adds a chat_turn_providers table at startup so recent turns from one provider are excluded from another provider’s context.

For the OpenAI Responses adapter, supply `OPENAI_API_KEY` and `DAVE_OPENAI_MODEL` as server environment values. Choose a model that supports Responses web search. Questions can include recent exchanges and explicitly enabled saved memory. Configured credentials do not guarantee a balance or model access. Automated tests use provider fixtures.

## Basic tools and memory controls

Turn on **Settings → Apps → Basic tools only** to skip OpenAI for chat and browser voice on this device. Dave uses the existing signed-in server for calculations and workspace data. Basic answers stay in the current tab. A typed follow-up can use the preceding calculation. Browser voice can use up to six temporary exchanges. Speech recognition may still use the browser provider. Wikipedia is optional and sends the selected topic to Wikipedia. General reasoning and live web search require a working provider. This setting does not control separate incoming phone or WhatsApp services.

Try “Add a task called Read”, “Remind me to stretch in 15 minutes” or “Remind me to read tomorrow at nine”. For the last example, reply “AM”, then “Review”. Check the proposed time and press the save button. Task and reminder requests in chat and browser voice use the same review step.

Type “Remember that I like early meetings” to prepare an editable note. Browser voice offers a confirmation dialog. Turn on **Settings → Personalization → Suggest memories** for simple statements such as “I prefer morning meetings”. This setting starts off and applies per account on this browser. No note is saved until you approve it. Keep credentials and sensitive information out of messages and notes.

“What do you remember about meetings?” searches the signed-in account and shows up to three matches without asking a language model. **Saved memory** lists recent notes and lets you load older notes and forget individual entries. Forgetting a note does not erase existing chat messages. The separate Memory switch shares up to ten matching notes with AI or uses recent notes when no words match. Ranking uses shared words and recency across up to 500 notes. Realtime starts with the most recent ten notes when enabled.

The worker selects verified email and SMS destinations before applying its batch limit. It checks ownership and consent again before sending. **Reminders** shows the last recorded provider status when refreshed. Provider acceptance does not guarantee delivery. Scheduling still requires the existing worker or an authorized scheduler. Browser alarm sound needs an open page.

## Planning around meetings

Open **Daily plan**, choose one to twelve nonoverlapping windows in the displayed local time zone, and optionally select **Plan around my primary Google Calendar**. Use **Reminders** to connect Google after email verification. The browser rejects skipped local times and uses the earlier occurrence of a repeated time. API clients can specify either occurrence using an explicit offset.

`POST /plans` accepts `use_calendar` as a boolean. It defaults to `false`, so existing requests stay manual. When enabled, Dave uses the signed-in user's existing Google authorization to list recurring instances and ordinary events across the entire range. Only event timing, status, transparency, the calendar time zone and pagination data are requested. The planner skips cancelled and transparent events, reads no Gmail and never writes Google events.

If the full read fails, Dave keeps the previous plan. Retry or explicitly choose **Build without Calendar**. The returned and saved `calendar_checked` flag describes the check at build time. Later calendar edits require a new plan. Older plans without the flag display as unchecked. No schema migration is required.

## Conversational voice

Under **Settings → Voice → Call mode**, select **Browser voice** for basic commands when Realtime is unavailable. This choice is per account and browser. Speech recognition may use your browser’s provider. It can read lists, prepare a reminder for review and handle simple calculations without an OpenAI call. General AI questions still use the configured text provider. Choose **OpenAI Realtime** to resume live conversations. **Preview live** always uses the metered provider.

When OpenAI reports an exhausted balance, check the API organization that pays for the key before retrying. A rate limit, a spending limit and an exhausted credit balance have distinct messages. DayPilot never automatically retries a paid request. During startup only, it retries temporary connection or gateway failures for the configuration and workspace reads.

**Talk to Dave** uses realtime voice when configured and the account is verified. Otherwise it uses browser speech recognition and an installed voice. Recognition can use a browser provider. Browser speech commands currently use English. The **Interrupt** control stops a pending answer or playback and lets you ask another question. With realtime voice you can also speak over a reply. **Type instead** ends the call and focuses the composer. Leaving the tab stops voice.

Browser voice questions use the configured Responses model or an already available on-device language model. The last six completed general exchanges, capped at 8,000 characters in total, can accompany the next question in that call. Local task lists and reminder drafts stay out of this context. Search and memory sharing require the existing controls. Changing either selection resets the context used by the next AI request. Realtime uses the memory selection when the call starts and has no web search tool. Voice exchanges do not create saved chat turns. Ending voice discards temporary context.

Try “What is a business plan?” and “Give me an example.” In browser mode, “Repeat that” replays the last answer locally. For a reminder, try “Remind me to read tomorrow at nine”, “Actually, make it ten”, “AM”, then “Review it”. The review requires a separate button press to save. Without an AI model, browser voice can still handle local clocks, workspace lists and supported reminder or task requests.

### Microphone and speaker checks

Open **Profile and settings → Voice**. Choose **Check microphone** and speak normally when the input meter appears. The six-second check measures the microphone locally. It never records, uploads or plays your input. Leaving Voice, closing Settings or hiding the tab stops the check. A positive reading verifies an input signal only. Speech recognition also needs a working browser speech service or an installed local language pack.

Choose an installed English voice under **Dave’s voice**, then select **Preview voice**. Soft starts at 0.94× with natural pitch and full app volume. Natural starts at 1.00× and Bright at 1.06×. Changing delivery resets the speed slider to its preset. Adjust speed and volume independently. Browser chat and read-aloud use those choices. Selecting the optional neural voice downloads about 120 MB on first use. For a softer, youthful sound, choose **Neural · Young Dave** and Soft delivery. Try 90% speed and 80% volume. Read-aloud uses Fenrir with a pitch lift, compensated pace and softened treble. Realtime uses Verse for Young Dave, Cedar for other Dave choices and Marin for Andria. It receives the chosen delivery and speed at call start. Live calls can sound different from the on-device preview. With Realtime configured and email verified, **Preview live** requests a short, metered AI greeting through the call endpoint. It uses a receive-only audio connection, excludes saved memory, and counts toward the voice session limit. Closing voice settings stops it. Actual audio depends on the speaker, operating system and browser.

## Settings

Open your profile at the bottom of the sidebar. Search by feature or use the category selector on small screens.

- **General** controls the theme, accent color, chat text size, motion and Enter key. The theme follows the existing browser-wide preference. Other device preferences are keyed to the signed-in account in this browser.
- **Personalization** saves a display name, response style, chat language and optional instructions in the account's personalization table. Dave creates the new table on startup. The name stays in the interface. Enabled instructions are included as user context for AI chat and browser voice questions. They never enable tools, memory or web search. Chat language applies to typed messages.
- **Notifications** shares the reminder delivery and marketing preferences used by Reminders. Save explicitly to change them. Browser alarm sound lasts for the current page session.
- **Apps** links to existing connection controls. **Data controls** lets you manage saved notes, search chats, choose memory for the current session, reset local preferences and export private workspace data. The JSON export includes the saved profile, chats, tasks, plans, reminders and memory. Store it privately.
- **Security** counts active sessions and lets you revoke other sessions after confirmation. **Account** shows your identity and device time zone and lets you sign out.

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
- Browser alarms need an open page. Email and SMS alerts need a running scheduler or worker and persistent PostgreSQL.
- For optional background alerts, open Reminders and select **Add Calendar alert** on an upcoming reminder. Review the title and due time, then confirm. This adds a separate private, five-minute event marked free on the connected primary Google Calendar, with a popup at its start. Enable notifications in Calendar on the target device. Acknowledging in Dave leaves the Calendar copy alone. Manage that copy in Calendar. No invitations are sent. If a response is lost, retrying the same reminder uses the same event ID.

Existing password authentication, private chats, task planning, saved memory, themes and web search are preserved. New tables are additive. No credentials are embedded in source.

### Environment configuration (set secrets only in Render)

| Integration | Required settings |
| --- | --- |
| Persistent workspace | `DAVE_DATABASE_URL` (PostgreSQL), `DAVE_ORIGIN` (assistant HTTPS origin), `DAVE_PUBLIC_REGISTRATION` as above. Keep `DAVE_PREVIEW_INVITE` for private deployments. Remove `DAVE_TEMPORARY_PREVIEW` only after configuring PostgreSQL. |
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

Automated tests simulate external providers. Live OAuth, email, SMS, cloud voice and scheduler uptime require separate end-to-end checks on connected accounts. Google may require OAuth app verification for external users.

## Phone answering and WhatsApp

### Optional single-tester mode

Keep `DAVE_PHONE_LINES` unset for trial use. Once the operator has verified the channel numbers and account permissions, `DAVE_TRIAL_LINES` can hold a private JSON object with a verified `tester` number and either or both of `calls` and `whatsapp` for the assigned inbound destinations. Use full international numbers with a leading plus sign. Never commit this value. Public answering lines take precedence. Leave both mappings unset to disable reception.

After configuring the exact webhook URLs below, the tester must enable each channel in Dave. Only a Twilio-signed request matching the assigned tester, channel and destination is accepted. A destination change requires fresh opt-in. Trial mode saves the inbound message and returns a fixed acknowledgement without calling OpenAI. Twilio can still count these exchanges against trial units. An inbound caller number does not authenticate a user for access to any workspace data.

### Dedicated lines

In the mounted DayPilot service, open **Reminders** to verify email, connect Google, verify a mobile number and opt in to each channel separately. **Settings → Apps** also opens the connection controls.

- Set the existing Twilio account SID, auth token and Verify service SID, plus `OPENAI_API_KEY` and `DAVE_OPENAI_MODEL`. Set `DAVE_PHONE_LINES` privately on Render to a JSON object mapping each verified mobile number to its own dedicated Twilio number. Use international E.164 format for both. Duplicate assignments fail closed.
- Configure the Twilio voice number to POST to `https://daypilot-ai-28fd.onrender.com/dave/hooks/twilio/calls`. Configure its approved WhatsApp sender to POST to `https://daypilot-ai-28fd.onrender.com/dave/hooks/twilio/whatsapp`. Use the exact public origin without query parameters. For standalone deployment omit the /dave prefix.
- A personal SIM requires carrier forwarding to the assigned line. WhatsApp requires a supported business sender. Phone verification does not grant access to a personal WhatsApp account.
- Incoming calls get a disclosure, one transcribed message and an acknowledgement. Incoming WhatsApp texts get a single AI acknowledgement. No personal workspace data or tools are passed to this model. The inbox stores sender, timestamp and message text. Before enabling, arrange consent, retention, production storage and an always-on host. Leave channels off until configured and tested with approved numbers. Provider charges can apply.
- Realtime voice sessions request at most 500 output tokens per reply. Browser voice requests to the Responses model allow up to 800. These limits do not cap total spending. Voice requires separate provider access. Google OAuth on the mounted app must use `https://daypilot-ai-28fd.onrender.com/dave/integrations/google/callback`.
