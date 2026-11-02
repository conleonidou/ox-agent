# RN-3b implementation report: Life Graph excluded from backup

Implemented on 31 October 2026 on `claude/rn-3b-backup-exclusion`, stacked on RN-3 (PR #13). It follows slice RN-3b of the [iOS plan](../ios-architecture-plan.md), and lands before RN-6 brings real Apple Pay purchases into the Life Graph.

## Implemented

- **`mobile/modules/ox-storage`,** a local Swift Expo module (guardrail 11: native code only as Swift Expo modules). `lifeGraphDirectory()`:
  - creates `Library/Application Support/LifeGraph`, which iOS never purges, unlike Caches or tmp;
  - gives it Data Protection `completeUntilFirstUserAuthentication`;
  - sets `isExcludedFromBackup`, so the database and SQLite's WAL and journal files inside it stay out of iCloud and computer backups.

  `isExcludedFromBackup(path)` reports the flag. The module has no networking.
- **`openDeviceLifeGraph`** (`mobile/src/data/expo-sqlite.ts`) opens the database in that directory. It refuses to open if the exclusion is not in place, so personal memory is never written somewhere it could be backed up.
- **`ox-crypto` moves** to the lead-preview slice, its first consumer. The plan is updated to match.

No migration is needed: no build has stored real data in the previous default location (`Documents/SQLite`).

## Validation

- **iPhone 18 Pro simulator** (development build; temporary smoke check, not committed):
  - the database opens and writes in `Library/Application Support/LifeGraph`;
  - the module reports the directory as excluded;
  - on the host, `xattr` shows `com.apple.metadata:com_apple_backup_excludeItem: com.apple.MobileBackup` on the directory;
  - nothing was created under `Documents/SQLite`.
- `cd mobile && npm run check`: typecheck, lint and Jest; all suites pass.
- `python3 scripts/check_mobile.py` (which also scans `modules/` Swift sources for networking APIs): pass.
