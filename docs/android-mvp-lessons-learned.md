# Android MVP: lessons learned

The Kotlin Android app (PR-001 to PR-016) is **frozen as the reference implementation**, by the owner's decision of 31 October 2026. New platform work happens in the React Native iPhone app (see [the iOS plan](ios-architecture-plan.md)). This document records what the MVP proved, what went wrong, and what the port must keep. The per-slice details are in `docs/android/PR-0xx-plan.md` and `docs/android/PR-0xx-report.md`.

## What the MVP proved

- **Local-first personal intelligence is feasible on a phone.** The pipeline runs entirely on the device: bank notification → parsed observation → resolved merchant → relationship features → habit state → missed-purchase event → explanation. There is no server.
- **Deterministic logic is enough for the core.** Parsing, merchant resolution (0.80 threshold), relationship states, negative events, campaign eligibility and privacy decisions are all deterministic, explainable and testable. The model is never needed for correctness.
- **Provenance makes deletion trustworthy.** Every derived record has edges to its source observations. Deleting an observation cascades to relationships, negative events and even agent messages (PR-014), without bespoke cleanup code.
- **A typed, deny-by-default Privacy Gate works as the single egress authority** (PR-010). Purpose, destination and payload classes with a fixed evaluation order made the safety argument reviewable. An exhaustive matrix test over every combination is what makes it trustworthy.
- **The model works best as an advisory rephraser** (PR-013/014). With Apple Foundation Models (`fm serve`, the `system` model), summaries and answers were grounded in on-screen facts, validated (no invented numbers, no links), and always paired with the deterministic explanation.
- **Proactive but quiet agent behavior** (PR-014): at most one nudge a day, never twice for the same event, a weekly digest, one merchant per message, and clarification instead of guessing.

## Decisions that held

- **Fictional sample data in a separate store** made every feature demonstrable without real bank data. Real sources (Eurobank, Alpha Bank, Revolut, Bank of Cyprus) stayed disabled until redacted fixtures are validated.
- **Consent bound to purpose, recipient and exact payload hash.** Local preview consent can never become delivery consent.
- **Every networking or permission exception is explicit, narrow and enforced by CI.**
  - **`INTERNET`:** debug-only, loopback-only, pinned to the on-device model.
  - **`POST_NOTIFICATIONS`:** opt-in, granted at runtime.
  - **CI rules:** each was mutation-tested by deliberately breaking it.
- **Channels: on-device notifications beat external messaging.**

  | Channel | Outcome |
  | --- | --- |
  | **SMS (PR-015)** | Closed unmerged. Self-texting showed every message twice, Google Play restricts SMS permissions, the carrier reads texts, and it is impossible on iOS. |
  | **WhatsApp / iMessage** | Ruled out for now. WhatsApp needs a Business account, a webhook server and Meta reading the content. iMessage has no app API. |
  | **On-device conversation notifications with inline reply (PR-016)** | Adopted. One copy per message, private, no server, and portable to iOS. |

## Bugs and surprises worth remembering

| Area | What happened | Lesson for the port |
| --- | --- | --- |
| Numeric thresholds | Averaging eight 0.80 scores produced 0.7999999999999999, which failed the 0.80 threshold (PR-009). | Use decimal accumulation; never lower a threshold to make data pass. Add boundary tests at exactly the threshold. |
| Gate matrix | Inserting a new protocol case into a grouped `when` branch briefly mapped explanation facts to the SMS protocol (PR-015). The exhaustive matrix test caught it before commit. | Keep exhaustive combination tests; never group protocol mappings implicitly. |
| Lock screen | `VISIBILITY_PRIVATE` plus a public version only hides content when the phone's "sensitive notifications" setting is off, and it ships on (PR-016). | Test privacy behavior on a real secure lock screen; iOS Show Previews behaves similarly. |
| Self-messaging | Texting your own number echoes every message back. | Tag agent messages, and prefer channels without echo. |
| Architecture boundaries | A data module imported `androidx.room.withTransaction`, which the boundary check caught (PR-015). | Enforce core purity with lint and import rules from day one. |
| Lint and permissions | A permission check inside a helper wasn't visible to lint (`MissingPermission`) (PR-016). | Re-check permissions right before the privileged call. |
| Optional hardware | SMS permissions imply telephony, so the hardware feature had to be declared optional. A newer API constant needed a version guard. | Declare capabilities as optional and guard API levels. |
| UI tests | A new button pushed a loading label below a tiny test viewport, so "wait until gone" passed instantly (PR-014). | Wait for the content you need, not for a placeholder to disappear. |
| Device tests | UI tests failed with "No compose hierarchies" because the emulator was asleep on its lock screen after manual testing. | Wake and unlock devices before UI suites; treat environment failures separately from code failures. |
| Schema assets | Migration tests failed until the new schema JSON had been generated (KSP before test assets). | Generate schema artifacts before running migration tests in CI. |
| Local formatter | ktfmt crashed inside Gradle on the dev Mac (interrupted initializer); a standalone CLI with the same version and style was used, and CI stayed authoritative. | Keep a tool-independent formatting check path; don't trust only one local runner. |
| Matching | "Coffee Lab" also matched questions about "Coffee Lab Annex" until the most specific full-name rule was added (PR-014). | Ambiguity rules need tests with overlapping names. |
| Evidence source | Synthetic observations were correctly refused for personal memory, which made SMS tests "fail" until their fixtures used real-source evidence. | Fixtures must model the provenance of the memory they target. |

## What the port must keep (non-negotiable)

1. **One pure deterministic core**, with golden parity against this reference: gate matrix, resolver, features and states, negative events, composer.
2. **The provenance graph, cascading deletion and tombstones.**
3. **A deny-by-default typed Privacy Gate with audit.** An audit failure must deny.
4. **No hidden networking**, enforced by CI; no OTA code updates.
5. **Model output that is advisory, validated and labelled**, with deterministic fallback.
6. **Opt-in for every outward or attention-seeking channel**, and honest copy about what each channel exposes.

## What changes on iOS

- **Input** moves from bank notifications to Apple Pay via the Shortcuts Wallet automation, plus manual entry. Coverage is narrower and must be stated, never compensated for by lowering thresholds.
- **The model** runs on the iPhone itself, so the debug loopback exception disappears.
- **Notifications:** local notifications with a text-input reply. Communication notifications may need the paid developer program.
- **Background work** runs when iOS allows, so nudges may arrive later than with WorkManager.
