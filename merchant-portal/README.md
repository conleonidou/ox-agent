# OX Merchant Portal

The website partner merchants use to receive OX leads, reply with offers, write campaign rules and honour deletion requests. It is the merchant side of the lead delivery designed in OX's [lead delivery plan](docs/upstream/lead-delivery-plan.md).

**Status:** working local build: web app, API, local relay and phone simulator, with real end-to-end encryption. Fictional data only. Local project on the owner's PC; nothing is pushed or published. Not for production use until the proposals and open questions in [decisions](docs/decisions.md) are settled with the OX owner and legal counsel.

## Run it locally

Needs Node 22.13+ (react-router prefers 22.22+) and Chrome for the browser tests. In the project folder:

```sh
npm install
npm run check                       # type check, 85 unit/integration tests, licence check
npm run e2e -w @ox-portal/portal-web # 15 browser tests in your installed Chrome (~50 s)
```

Start the three parts, each in its own terminal (Git Bash syntax):

```sh
# 1. Local relay (port 4100)
cd apps/relay && RELAY_ADMIN_TOKEN=choose-a-local-secret-16+ npm start
# 2. Portal API (port 4000); DEV_LOGIN=1 enables email-only sign-in for local demos
cd apps/portal-api && RELAY_ADMIN_TOKEN=choose-a-local-secret-16+ DEV_LOGIN=1 npm start
# 3. Web app (http://localhost:5173)
npm run web
```

Then either set up through the web app (sign in, follow the three setup steps), or seed the demo partner:

```sh
npm run dev:setup                  # Coffee Lab; inbox passphrase "coffee lab demo passphrase"
npm run catalog -- publish         # signs a dev catalog and hands it to the phone simulator
npm run phone -- demo              # three fictional customers send sealed leads
npm run phone -- mailbox           # what the "phones" see: verified receipts and offers
npm run phone -- unsubscribe       # sends sealed deletion requests
```

In the portal: sign in with `owner@coffeelab.example` (development sign-in), unlock with the passphrase, then **Fetch from relay**. The API also fetches from the relay by itself every `RELAY_POLL_SECONDS` (default 20; `0` = off). Set `OX_NEXT_UPDATE_DATE=YYYY-MM-DD` to show when campaigns go live. The usability redesign API (passkey unlock, codes, automatic compliance, restore) is specified in [docs/api-contract-v2.md](docs/api-contract-v2.md).

For a production-style run, `npm run build -w @ox-portal/portal-web`; the API then serves the built app on port 4000 under a strict Content Security Policy (set `PORTAL_ORIGIN=http://localhost:4000`).

Local data lives in `.data/` (git-ignored). The development catalog key is kept outside the project, in `~/.ox-portal-dev/`.

## What it is, in one paragraph

A customer of a partner merchant uses OX on their iPhone. When OX sees they are a regular, it offers a **Subscribe** button; the customer can then review and send one **lead**, a short summary they approved, sealed on the phone to the merchant's public key. The lead goes through a store-and-forward **relay** that can't read it. The merchant opens it in this portal, where the private key lives in the browser and decryption happens. The merchant never learns the customer's name or purchase history, only a pseudonymous mailbox ID. They can reply with an offer, sealed to that mailbox.

## Where to read next

| Document | What it covers |
|---|---|
| [docs/product-spec.md](docs/product-spec.md) | Users, screens, functional requirements, acceptance criteria |
| [docs/architecture.md](docs/architecture.md) | Components, trust boundaries, data flow, tech stack |
| [docs/protocols.md](docs/protocols.md) | Wire formats: `lead.v1`, `deletion.v1`, canonical JSON, HPKE, catalog, receipts, replies, relay API |
| [docs/campaign-dsl.md](docs/campaign-dsl.md) | Campaign rule format v1, limits, decoder, the portal's privacy checks |
| [docs/privacy-and-security.md](docs/privacy-and-security.md) | Guardrails adapted for the portal, key handling, GDPR |
| [docs/decisions.md](docs/decisions.md) | Decisions inherited from OX, decisions for this build, open questions |
| [docs/api-contract-v2.md](docs/api-contract-v2.md) | API for the usability redesign (B10): passkey unlock and grants, updates, redemption codes, automatic compliance, restore, campaign timing |
| [docs/upstream/](docs/upstream/) | Verbatim copies of the OX documents these specs come from |
| [reference/](reference/README.md) | Verbatim copies of the OX source code the portal must stay compatible with |

## Provenance

Copied from `conleonidou/ox-agent` at commit `4a63ea9` (11 November 2026). The upstream files are unchanged copies; everything outside `docs/upstream/` and `reference/` is written for this project.
