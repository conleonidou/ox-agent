# platform:genai

Optional, advisory model access (RFC v0.4 guardrail 12). The app is fully functional without it: deterministic explanations stay authoritative, and a model can only add a plain-language summary beside them.

- `main`: `ExplanationFacts` (the only payload: one merchant's on-screen name, state, purchase counts and days since the last purchase), the `TextModel` backend interface, `ModelRouter` and `ExplanationValidator`. The router asks the audited Privacy Gate (`RELATIONSHIP_EXPLANATION` → `MODEL_PROVIDER` → `EXPLANATION_FACTS`) before every call. It returns null on denial, audit failure, timeout, backend error or invalid output. Accepted output is non-empty, at most 400 characters, has no links or addresses, and contains no number that is not in the facts.
- `debug`: `LoopbackFoundationModel` calls Apple Foundation Models (`fm serve`) at the constant `http://127.0.0.1:1976`, pinned to the on-device `system` model. A response naming any other model, such as `pcc` (Private Cloud Compute), is rejected. `ModelBackends` enables only `LOCAL_MODEL_EXPLANATION_V1`.
- `release`: no backend, no networking code and no enabled protocol.

## Running locally

```sh
fm serve
adb reverse tcp:1976 tcp:1976
```

Install the debug app, open a relationship, and the summary appears above "Why this conclusion?" once the model answers. With the server off, nothing is shown.

CI confines `java.net` and protocol enablement to `src/debug` of this module and `INTERNET` to the app's debug manifest.
