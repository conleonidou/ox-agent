# PR-009 implementation report

Implemented locally on 27 October 2026. This slice adds the notification adapter and the user-requested merchant-lead review foundation. Live-bank parsing and delivery to real merchants remain incomplete and disabled.

## Behavior

- Optional notification access opens Android settings and refreshes on resume. The system-bound listener is non-exported and guarded by BIND_NOTIFICATION_LISTENER_SERVICE. Package filtering precedes bounded field copying; grouped/ongoing notifications are ignored. Parsing runs off the main thread, with no raw persistence or logging. Normalized purchases, provenance, resolved events and recomputation markers commit atomically. Duplicate replay and tombstone handling prevent duplicate purchases or resurrection.
- The Coffee Lab sample now offers a fictional merchant match. The user reviews and edits the exact summary, sees the recipient and purpose, and explicitly opts in. A match alone has no sharing side effect. Personal memory has no partner catalog configured yet.
- Summary ciphertext uses Android Keystore AES-GCM with the reviewed payload hash as authenticated associated data. The hash includes merchant, recipient, purpose, exact text, sample status and local-preview policy version. Loading verifies metadata integrity. Saving an edited opt-in withdraws and clears the previous summary; withdrawal clears ciphertext while retaining receipt metadata and a payload-free audit entry.
- Local preview receipts always fail the delivery gate. No network transport or INTERNET permission exists. Opt-ins cannot be automatically replayed when a future transport is added.
- Room schema v3 adds lead consent receipts, with explicit 1→3 and 2→3 migration coverage and no destructive fallback.
- An end-to-end test exposed floating-point averaging of eight 0.80 scores as 0.7999999999999999. Decimal accumulation now preserves that boundary without reducing the 0.80 matching threshold.

## Limits and next inputs

See [Cyprus source readiness](PR-009-source-support.md). Eurobank, Alpha Bank, Revolut and Bank of Cyprus require redacted real notification fixtures and source/signing validation. Debug allows fictional test banks only; release allows no packages. The in-memory listener queue may lose notifications on overflow or process death; replay covers only still-active notifications.

Actual merchant delivery needs a reviewed partner catalog, recipient service contract, fresh user-reviewed consent for delivery, and a transport/privacy-gate implementation with delivery acknowledgements. This prototype does not claim that a lead has been sent. Broad campaign evaluation remains a later slice.

Notification service configuration follows the official Android [NotificationListenerService reference](https://developer.android.com/reference/android/service/notification/NotificationListenerService).

## Verification

- 138 host test executions passed; no failures or errors.
- 31 affected API 35 device tests passed: 20 relationship/repository, 7 schema/storage, and 4 app tests, including edited lead opt-in/withdrawal and Android Keystore random-IV, binding and ciphertext-tamper checks.
- Formatting, architecture, repository scans, Android lint, debug builds and release APK build passed.
- Manually navigated onboarding → data sources → sample memory → merchant match → review. Visually inspected [lead review screenshot](screenshots/PR-009-lead-review.png); recipient, exact editable summary, local-only disclosure and opt-in button are visible without clipping.
- Reinstalled the final debug APK after instrumentation and left the lead review open on PersonalAgent_API_35, with notification access off and no opt-in recorded by the manual inspection.

No GitHub PR was created; the repository has no configured remote or initial tracked baseline. PR-009 is the local implementation slice name.
