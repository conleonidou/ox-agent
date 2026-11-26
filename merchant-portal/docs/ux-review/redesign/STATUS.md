# Redesign status (stopped at the owner's deadline, 26 November 2026, 00:10)

Front end `apps/portal-web` rebuilt for B10. Details: [redesign-notes.md](redesign-notes.md). Nothing committed or published.

## Items 1–10

| # | Item | State |
|---|---|---|
| 1 | One sign-in (passkey + PRF unlocks; one-tap "Give access"; backup password behind "Other ways to unlock"; lock time choice + warning + Lock button) | Done. Lock time is stored per device (no API field for a business-wide value). |
| 2 | Push, not pull (25 s polling of `/api/updates`, "Up to date · checked …", Check now, counts-only notifications after a tap) | Done |
| 3 | Home to-do + Home · Customers · Offers · Settings, bottom tab bar, role-aware, old routes redirect | Done |
| 4 | Templates first (offer and campaign templates; rule builder under Advanced) | Done |
| 5 | Redemption codes (auto code in offers, Check a code, Mark as used, "1 of 2 offers used") | Done |
| 6 | Automatic receipts and deletions on unlock, calm Home notice, privacy log, switches in Settings | Done |
| 7 | Guided setup, hidden crypto, restore from backup (Settings, unlock sheet, setup) | Done |
| 8 | "Goes live with the next OX update, expected …", scheduled start | Done |
| 9 | Phone-first, 44 px targets, 320 px reflow, themes, reduced motion | Done |
| 10 | Merchant vocabulary and glossary | Done, except a final sweep: "receipt" still appears in Privacy tasks labels ("Confirm receipt automatically", log entries) and "leads" in the agreement obligations text and three builder hints. |
| + | Replace inbox key keeps previous keys readable | Done (a key-wiping bug found by the new test was fixed) |

## Not started / open
- Vocabulary sweep above (small copy change; the e2e test refers to the switch name "Confirm receipt automatically").
- Change backup password (re-wrap) UI; second-device passkey wrap; business-wide lock time (needs API).

## Tests
- `npm run typecheck`: passes (last run 23:59:56).
- `npm run check`: passed at about 23:50 — 10 test files, 85 tests, licence check 268 packages.
- `npm run e2e -w @ox-portal/portal-web`: 17/17 passed at about 23:45. The last full run (about 23:55) failed 1 test: at 320 px the "Check now" button had no accessible name, because its label was visually hidden. Fixed (explicit `aria-label`). **Final re-run at 00:00–00:02: 17/17 passed** (exit 0).
- Screenshots: `before-*` (12) and `after-*` (29) in this folder.
