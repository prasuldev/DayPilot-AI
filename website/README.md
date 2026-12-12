# dave.ai website

dave.ai is the public name for this company site. The website introduces DayPilot AI and the Dave assistant concept. It is part of the DayPilot AI repository.

## Development

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
npm run lint
npm run typecheck
npm run build
npm test
npm audit
```

The export tests read the production files in `out/`. The development server runs at http://localhost:3000.

## Render deployment

Use the existing Render Static Site with root directory `website`. The build command is `npm ci && npm run build && npm test`. The publish directory is `out`.

The site reads these optional public values at build time. Rebuild after updating them.

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Actual HTTPS public site origin for the canonical URL and sitemap. |
| `NEXT_PUBLIC_DAYPILOT_URL` | Existing public HTTPS DayPilot AI URL, if available. |
| `NEXT_PUBLIC_CONTACT_EMAIL` | Approved public address for company inquiries. |

If only a public contact email is configured, the product CTA takes visitors to Contact. Without either value, the product overview omits its CTA and Contact displays an availability message.
