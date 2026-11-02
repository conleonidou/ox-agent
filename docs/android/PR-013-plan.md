# PR-013 — Optional ModelRouter with a debug-only local model

Recorded before implementation. The user directed this slice ahead of PR-012 and approved the following architecture change on 29 October 2026:

- **Debug builds only** may hold `INTERNET` and cleartext HTTP, restricted to `127.0.0.1`, to reach Apple Foundation Models (`fm serve`) running on the developer's Mac. The phone reaches it via `adb reverse tcp:1976 tcp:1976`.
- **Release builds** keep no `INTERNET` permission, no networking code and no model backend.
- **First use:** a plain-language summary of one relationship, shown **alongside** the authoritative deterministic explanation, never replacing it.
- **Payload:** only the minimal facts already on screen for one merchant: display name, state, purchase counts (30/90/365 days) and whole days since the last purchase. No raw notification text, amounts, timestamps, history or other merchants.

## Design

- **`domain:privacy`:**
  - Adds purpose `RELATIONSHIP_EXPLANATION`, payload class `EXPLANATION_FACTS` (not restricted) and protocol `LOCAL_MODEL_EXPLANATION_V1`.
  - The only allowed model-provider combination is `RELATIONSHIP_EXPLANATION` → `MODEL_PROVIDER` → `EXPLANATION_FACTS`, and only with a user action and no campaign ID.
  - Restricted payloads stay denied first. `MODEL_TOOL_ACTION` stays denied. Production enables no protocol.
- **`platform:genai`:**
  - `main` (pure Kotlin): `ExplanationFacts`, the `TextModel` backend interface, `ModelRouter` and `ExplanationValidator`. The router asks the audited Privacy Gate first and calls the model only on `Allow`. It bounds the call with a timeout and validates the output. On any failure it returns no summary, and the deterministic explanation remains.
  - `debug`: `LoopbackFoundationModel`, an `HttpURLConnection` client to the constant `http://127.0.0.1:1976/v1/chat/completions`, hard-pinned to model `system`. It rejects any response that names another model (for example `pcc`, Apple Private Cloud Compute). `ModelBackends` returns this backend and enables only `LOCAL_MODEL_EXPLANATION_V1`.
  - `release`: `ModelBackends` returns no backend and no protocols.
- **Validator:** the output must be non-empty, bounded in length, free of URLs and email addresses, and contain only numbers present in the facts. Otherwise it is discarded.
- **`app`:** the debug manifest adds `INTERNET` and a network security config that permits cleartext only for `127.0.0.1`. The ViewModel requests a summary when a relationship detail opens, keyed by relationship ID and evaluation time. The detail screen shows the summary labelled as advisory model output above the unchanged deterministic explanation.

## CI checks (tightened around the approved exception)

- `INTERNET` may appear only in `app/src/debug/AndroidManifest.xml`. Every other source manifest still rejects permissions.
- The debug network security config must keep cleartext disabled by default and permit only `127.0.0.1`.
- `java.net` may be imported only under `platform/genai/src/debug/`, and that directory may contain no URL other than the pinned loopback endpoint.
- Outside `domain:privacy`, `EgressProtocol` may be referenced only in `platform/genai/src/debug/`, and only as `LOCAL_MODEL_EXPLANATION_V1`.
- Merged-manifest test: debug requests `INTERNET`, release does not.

## Tests

- Policy matrix updates for the new combination: user action required, no campaign, restricted payloads still denied, other model-provider combinations still denied, production still denies.
- Router: no backend, gate deny, audit failure, timeout, exception, invalid output → no summary, with the backend never called when denied. Valid output passes. The model receives only the facts.
- Validator: number subset, URLs, length, blank.
- Loopback client request and response parsing against a local fake server in a debug unit test: model pinned, a foreign model rejected, non-200 handled.

## Non-goals

No release networking, no Gemini Nano/AICore, no model tool use, no merchant suggestions, no remote or `pcc` model.
