# Golden fixtures

These JSON files were exported from the Kotlin Android reference by its JVM tests (the `*GoldenExport` classes), and the TypeScript core must reproduce every case in them. They are frozen data:

- **The Kotlin app is archived** at the git tag `android-mvp-final` and is no longer on `main`, so the fixtures cannot be regenerated from this branch. The `comment` inside each file describes how it was made at that tag.
- **Do not edit them** to make a test pass. A behaviour change in the TypeScript core that breaks a fixture is a change to the reference behaviour and needs its own decision.
- **To extend one** (rare): check out `android-mvp-final`, add cases to its exporter, run `OX_EXPORT_GOLDEN=1 ./gradlew test` there with JDK 17, and copy the regenerated file here.

| File | Kotlin source |
| --- | --- |
| `privacy-gate.json` | `domain:privacy` GoldenFixtureExport |
| `lead-review.json` | `domain:privacy` LeadGoldenExport |
| `merchant-resolver.json` | `domain:merchantresolver` |
| `habits.json` | `domain:habits` |
| `agent.json` | `domain:agent` |
| `storage.json` | `data:relationships` StorageGoldenExport |
| `lead-match.json` | `domain:offers` LeadMatchGoldenExport |
| `campaigns.json` | `domain:offers` CampaignGoldenExport |
