# Portal API contract v2 (usability redesign)

For the front-end rebuild. Covers every endpoint that is **new or changed** by the usability redesign (decision **B10**, owner, 25 November 2026). Endpoints not listed here behave as before (see `apps/portal-api/src/routes.ts` and `auth.ts`). Server code: `apps/portal-api/src/{routes,access,keys,redemptions,relay-sync,guard}.ts`. Browser-side helpers: `packages/portal-core` and `packages/shared`. Tests that exercise every flow below: `apps/portal-api/test/redesign.test.ts`, `packages/portal-core/test/core.test.ts`, `packages/shared/test/templates.test.ts`.

**Nothing in this document requires a change to the iPhone app.** `lead.v1/v2`, `deletion.v1`, `receipt.v1`, `reply.v1`, `sealed.v1` and the catalog formats are unchanged.

## 0. Conventions (unchanged)

- Same origin, JSON bodies, session cookie (HttpOnly, SameSite=Strict). Every non-GET call sends `x-csrf-token: <csrf>` (from sign-in or `GET /api/me`). Send `content-type: application/json` only when there is a body.
- Errors: HTTP status plus `{"error": "CODE", ...}`. `401 UNAUTHENTICATED`, `403 FORBIDDEN` (role), `403 CSRF`, `429` (rate limit) apply everywhere.
- Times are epoch **milliseconds** unless the field is an ISO string (`…At` numbers are ms; `validFrom`, `validUntil`, `expiresAt` in request bodies are ISO).
- Base64 is standard with padding unless marked **base64url** (no padding).
- Roles: **O** = Owner, **S** = Staff, **C** = Compliance.

### 0.1 The guard (changed)

Any request body (any route, including sign-in) containing one of these field names, at any depth, is refused with `400 {"error":"PLAINTEXT_NOT_ACCEPTED","field":"<name>"}`:

`privateKey`, `secretKey`, `summary`, `plaintext`, `passphrase`, `leadPrivateKey`, `receiptPrivateKey`, `accessPrivateKey`, `prfOutput`, `keyring`, and any object `prf` that has a `results` key (reported as `prf.results`).

**Front end must:** before posting a WebAuthn response to `/api/auth/register/verify` or `/api/auth/login/verify`, delete `response.clientExtensionResults.prf.results` (keep `prf.enabled` if present, or send `clientExtensionResults: {}`). `@simplewebauthn/browser` copies `getClientExtensionResults()` into the JSON as-is, so the PRF output would otherwise be sent (and refused). Keep the web app's own `SECRET_FIELDS` list in `lib/api.ts` in step with this list.

---

## 1. Summary of changes

| # | Area | Endpoints |
|---|---|---|
| 1 | Passkey unlock (no shared passphrase) | `POST /api/auth/login/options` and `/register/options` (+`prfSalt`), `GET/PUT/DELETE /api/me/access-key`, `DELETE /api/me/access-key/:credentialId`, `GET /api/me/grant`, `GET /api/team/access`, `PUT/DELETE /api/team/:userId/grant` |
| 1b | Previous inbox keys (R-8/Q15) | `PUT /api/partner/keys` (+`previousWrapped`, versioning), `GET /api/partner/keys/wrapped` (+`keyVersion`, `previous`), `DELETE /api/partner/keys/previous/:version` |
| 2 | Push instead of pull | Background relay fetch (server), `GET /api/updates`, `POST /api/relay/fetch` (unchanged shape) |
| 4 | Templates | No endpoint: `packages/shared` `CAMPAIGN_TEMPLATES`, `OFFER_TEMPLATES` |
| 5 | Redemption codes | `POST /api/leads/:id/replies` (+`redemption`), `POST /api/redemptions`, `POST /api/redemptions/check`, `POST /api/redemptions/redeem`, `GET /api/offers/stats` |
| 6 | Automatic compliance | `PATCH /api/partner/settings` (+2 settings), `POST /api/leads/:id/receipt` (+`automatic`), `GET /api/deletions/pending`, `POST /api/deletions/:id/opened|complete` (+`automatic`, Staff), `GET /api/compliance/log` |
| 7 | Restore from backup | `POST /api/partner/keys/restore/challenge`, `POST /api/partner/keys/restore` |
| 8 | Campaign timing | `GET /api/partner`, `GET /api/overview`, `GET /api/campaigns` (+`nextOxUpdate`, `goesLive`), `POST /api/dev/next-update` (dev only) |

---

## 2. Partner view (changed)

`GET /api/partner` (O S C) now returns:

```json
{
  "partner": {
    "id": "coffee-lab-nicosia", "displayName": "Coffee Lab", "purpose": "…", "merchantAliases": ["COFFEE LAB"],
    "leadKey": "<b64 32>", "receiptKey": "<b64 32>", "hasKeys": true, "keyCreatedAt": 1764061200000,
    "keyVersion": 2,
    "previousKeyVersions": [{ "version": 1, "replacedAt": 1764061200000, "retireAfter": null }],
    "agreementAcceptedAt": 1764061200000, "catalogStatus": "SUBMITTED",
    "autoReceipt": true,
    "autoConfirmReceipts": true,
    "autoApplyDeletions": true,
    "relayConnected": true
  },
  "nextOxUpdate": { "date": "2026-12-15", "source": "CONFIG" }
}
```

- `autoReceipt` is deprecated (same value as `autoConfirmReceipts`), kept so the current web app compiles.
- `previousKeyVersions`: replaced key versions not yet retired. `retireAfter` is `null` until the catalog with the new key ships, then that time + 30 days.
- `nextOxUpdate`: `null` if unknown; `source` is `CONFIG` (env `OX_NEXT_UPDATE_DATE`) or `DEV_OVERRIDE`.

The same `partner` object is returned by `POST /api/partner`, `/agreement`, `/submit`, `PATCH /settings`, `PUT /keys`, `POST /keys/restore`.

---

## 3. Per-person passkey unlock

### 3.1 Concepts

| Thing | Where it lives | What it is |
|---|---|---|
| **PRF salt** | Server (`settings.prf_salt`), base64url 32 bytes, one per portal | Input to the WebAuthn `prf` extension (`eval.first`). Not secret. |
| **PRF output** | Browser memory only | 32 bytes the authenticator returns for (passkey, salt). Never sent. |
| **Access key** | Public half on server; private half wrapped per passkey | Personal X25519 key pair, made in the browser (`createAccessKey()`). |
| **Wrapped access key** | Server (`access_key_wraps`) | `prf-wrapped.v1`: private half under AES-256-GCM, key = HKDF-SHA256(PRF output, random 16-byte salt, info `"OX portal access key v1"`); AAD = the info string. |
| **Grant** | Server (`grants`) | `grant.v1`: the partner's private keys (current + every non-retired previous version) sealed with HPKE (same suite as leads) to the member's access public key; `info` `"OX portal grant v1"`, AAD `"<partnerId>\n<userId>"`. Made only in an Owner's unlocked browser. |

The passphrase stays as a fallback: browsers or authenticators without PRF, development email sign-in (no passkey), and recovery.

**Deviation from the brief (deliberate):** the PRF salt is portal-wide, not per user. Sign-in is username-less (discoverable passkeys), so the server can't know whose salt to send before the passkey is used; a per-user salt would need a second passkey prompt or would expose credential IDs to anyone who asks. A shared salt loses nothing: the PRF output is already unique per passkey, and each wrap has its own random HKDF salt. Each wrap stores the `prfSalt` it was made with, so the salt could be changed later.

### 3.2 Endpoints

#### `POST /api/auth/login/options` (public), `POST /api/auth/register/options` (public)
Response gains `prfSalt` (base64url): `{ "challengeId": "…", "options": { … }, "prfSalt": "Xy…" }`.
The browser adds `extensions: { prf: { eval: { first: base64urlToBytes(prfSalt) } } }` to the WebAuthn options before calling `startAuthentication` / `startRegistration` (or `navigator.credentials.*`). `@simplewebauthn/browser` passes `extensions` through unchanged, so give it an `ArrayBuffer`/`Uint8Array`, not the string.

#### `GET /api/me/access-key` (O S C)
```json
{
  "accessKey": null | {
    "publicKey": "<b64 32>", "createdAt": 1764061200000,
    "wraps": [{ "credentialId": "<base64url credential id>", "prfSalt": "<base64url>", "wrapped": { "schema": "prf-wrapped.v1", "kdf": "HKDF-SHA256", "info": "OX portal access key v1", "salt": "<b64 16>", "iv": "<b64 12>", "data": "<b64 48>" }, "createdAt": 1764061200000 }]
  },
  "prfSalt": "<base64url, the portal salt to use for new wraps>"
}
```

#### `PUT /api/me/access-key` (O S C)
Request: `{ "publicKey": "<b64 32>", "credentialId": "<id of one of MY passkeys>", "prfSalt": "<base64url ≥16 bytes>", "wrapped": <prf-wrapped.v1> }`
- Same `publicKey` as stored: adds/replaces the wrap for that passkey (second device, re-wrap).
- Different `publicKey`: replaces the access key, **deletes all old wraps and my grant** (it was sealed to the old key).

Response: `{ "accessKey": <as GET>, "status": "NO_ACCESS_KEY|WAITING|GRANTED|NEEDS_UPDATE", "grantRemoved": false }`
Errors (400): `INVALID_ACCESS_KEY`, `INVALID_PRF_SALT`, `INVALID_WRAPPED_KEY` (must be exactly the six fields above, `data` 48 bytes), `UNKNOWN_PASSKEY` (credential is not the caller's; development sign-in users have no passkey and can't set an access key).

#### `DELETE /api/me/access-key` (O S C)
Removes my access key, all wraps and my grant. `{ "ok": true }`.

#### `DELETE /api/me/access-key/:credentialId` (O S C)
Removes one passkey's wrap; removing the last one also removes the access key and grant. `{ "accessKey": …|null, "status": … }`, `404 NOT_FOUND`.

#### `GET /api/me/grant` (O S C)
```json
{ "grant": null | { "schema": "grant.v1", "accessKey": "<b64>", "enc": "<b64 32>", "ct": "<b64>", "keyVersions": [2, 1] },
  "grantedAt": 1764061200000 | null, "status": "WAITING", "currentKeyVersion": 2 | null }
```

#### `GET /api/team/access` (O)
```json
{
  "currentKeyVersion": 2,
  "requiredKeyVersions": [2, 1],
  "members": [{
    "userId": "…", "email": "…", "displayName": "…", "role": "STAFF",
    "accessKey": null | { "publicKey": "<b64>", "createdAt": 0 },
    "grant": null | { "grantedAt": 0, "grantedBy": "<userId>", "keyVersions": [2, 1], "accessKeyMatches": true },
    "status": "NO_ACCESS_KEY | WAITING | GRANTED | NEEDS_UPDATE"
  }]
}
```
Status meaning: `NO_ACCESS_KEY` (hasn't turned on passkey unlock; can still use the passphrase), `WAITING` (has an access key, no grant: show "Waiting for access" to the member and a "Give access" button to the Owner), `GRANTED`, `NEEDS_UPDATE` (grant made before a key change or to an old access key: re-grant).

#### `PUT /api/team/:userId/grant` (O)
Request: `{ "grant": <grant.v1 from sealGrant()> }`. Ciphertext only.
Checks: `keyVersions[0]` must equal the current key version; `accessKey` must equal the member's current access public key; `enc` 32 bytes; `ct` 17–8192 bytes; versions distinct integers ≥ 1.
Response `{ "status": "GRANTED" }`. Errors: `409 NO_KEYS` (partner has no keys), `404 NOT_FOUND`, `409 NO_ACCESS_KEY`, `400 INVALID_GRANT`, `409 ACCESS_KEY_CHANGED`, `409 STALE_KEYS {currentKeyVersion}`. The Owner may grant themselves. Logged `GRANT_ISSUED`.

#### `DELETE /api/team/:userId/grant` (O)
Response `{ "status": "WAITING", "replaceKeyRecommended": true }`; `404 NOT_FOUND`. Logged `GRANT_REVOKED`.
**Show the Owner:** "Access removed. If this person might have kept a copy of the inbox key on their device (for example a former employee), also use **Replace inbox key**: removing access can't erase keys a device already unlocked." Removing a team member (`DELETE /api/team/:id`) also removes their access key and grant.

### 3.3 Browser flows, step by step

Helpers are in `@ox-portal/portal-core`: `createAccessKey`, `wrapAccessKey`, `unwrapAccessKey`, `sealGrant`, `openGrant`, `unlockKeyring`, `rotateKeyring`, `wrapPreviousKeys`.

**A. Turn on passkey unlock (any member, signed in with a passkey)**
1. Get the PRF output for one of my passkeys: either at registration (`create()` with `prf.eval.first` = salt; Chrome returns `prf.results.first` at create time; if only `prf.enabled === true` comes back, do step 1 with `get()` below), or with `navigator.credentials.get({ publicKey: { challenge: <32 random bytes made locally>, rpId, allowCredentials: [{ type: 'public-key', id: <credentialId bytes> }], userVerification: 'required', extensions: { prf: { eval: { first: salt } } } } })`. This assertion is **not sent to the server**; it is used only to get the PRF output. If `getClientExtensionResults().prf?.results?.first` is missing, PRF is not supported: keep the passphrase.
2. `const access = createAccessKey()`; `const wrapped = await wrapAccessKey(access.privateKey, prfOutput)`.
3. `PUT /api/me/access-key { publicKey: access.publicKey, credentialId, prfSalt, wrapped }`.
4. If the user is the Owner and the inbox is unlocked (e.g. right after creating the inbox key at setup): `PUT /api/team/<myId>/grant { grant: await sealGrant(keys, { userId: myId, accessPublicKey: access.publicKey }) }`. Otherwise show "Waiting for the Owner to give you access."
5. Zero `prfOutput` and `access.privateKey` (`fill(0)`) when done, or keep the access private key in memory only.

**B. Sign in and unlock in one passkey prompt**
1. `POST /api/auth/login/options` → add `extensions.prf.eval.first = bytes(prfSalt)` → `startAuthentication`.
2. Take `prfOutput = clientExtensionResults.prf.results.first`, then **delete `prf.results`** from the response and `POST /api/auth/login/verify`.
3. `GET /api/me/access-key`; pick the wrap whose `credentialId === response.id` (if its `prfSalt` differs from the one used, run the `get()` in A.1 with that salt).
4. `access = await unwrapAccessKey(wrap.wrapped, prfOutput, accessKey.publicKey)` (null → treat as no passkey unlock; offer passphrase).
5. `GET /api/me/grant`; `GET /api/partner` for `leadKey`/`receiptKey`.
6. `keys = await openGrant(grant, access, { partnerId, userId: me.id, published: { leadKey, receiptKey } })`. Null → grant is stale/wrong: show passphrase unlock and "Ask the Owner to give you access again."
7. Inbox unlocked: `keys` (with `keys.previous`) go wherever the passphrase-unlocked keys went before. Then run the automatic jobs (§7.3).

**C. Re-unlock after a reload or auto-lock (session still valid)**: same as B.3–B.6, getting the PRF output with the local `get()` from A.1 (`allowCredentials` = the user's wrap credential IDs). No server round trip for the assertion.

**D. Owner grants access to a waiting member**: inbox unlocked; `GET /api/team/access`; for each `WAITING`/`NEEDS_UPDATE` member with an access key: `PUT /api/team/<userId>/grant { grant: await sealGrant(keys, { userId, accessPublicKey: member.accessKey.publicKey }) }`. Recommended: do this automatically for `NEEDS_UPDATE` whenever an Owner unlocks, and ask the Owner (one click) for `WAITING` (new people should be approved).

**E. Passphrase fallback**: `GET /api/partner/keys/wrapped` → `keys = await unlockKeyring(partnerId, response, passphrase)` (replaces `unlockPartnerKeys`; it also opens previous key versions; `keys.unopenedPrevious` lists versions wrapped under an older passphrase).

### 3.4 Playwright: virtual authenticator with PRF

Checked on 25 November 2026 with the installed Chrome 157.0.8103.79 via CDP: `WebAuthn.addVirtualAuthenticator` accepts **`hasPrf: true`** (with `protocol: 'ctap2'`, `transport: 'internal'`, `hasResidentKey: true`, `hasUserVerification: true`, `isUserVerified: true`). `create()` returns `prf.enabled: true` **and** `prf.results.first` (32 bytes); `get()` with the same salt returns the same 32 bytes every time. So e2e tests can cover passkey unlock end to end. Probe script used: a `chromium.launch({ channel: 'chrome' })` page on `http://localhost`, `newCDPSession`, `WebAuthn.enable`, `addVirtualAuthenticator` as above.

---

## 4. Inbox keys and versions

#### `PUT /api/partner/keys` (O) (changed)
Request: `{ "leadKey", "receiptKey", "wrappedKeys": {lead, receipt: wrapped.v1}, "previousWrapped"?: [{ "version": 1, "wrappedKeys": {…} }] }`
- First time: version 1. Same public keys again: re-wrap only (e.g. passphrase change), version unchanged.
- Different public keys = **Replace inbox key**: the old version moves to `previousKeyVersions` (still wrapped under the passphrase it had), the new keys get `keyVersion + 1`, catalog status `CHANGE_REQUESTED`. Every grant becomes `NEEDS_UPDATE`.
- `previousWrapped`: re-wrapped earlier versions (`wrapPreviousKeys(keys, newPassphrase)`), so one passphrase opens all. Unknown or retired version → `400 UNKNOWN_KEY_VERSION`.

Response: `{ "partner": …, "rotation": true, "keyVersion": 2 }`. Errors: `409 NOT_SET_UP`, `400 INVALID_KEYS`.

**Front end, Replace inbox key:** with the inbox unlocked (`old`): `made = createPartnerKeys()`; `ring = rotateKeyring(old, made, partner.keyVersion + 1)`; PUT with `wrappedKeys: await wrapPartnerKeys(made, pass)` and `previousWrapped: await wrapPreviousKeys(ring, pass)`; then re-seal grants for everyone with an access key (§3.3 D) using `ring`; save a new recovery file (`recoveryKit(…, { leadKey, receiptKey, keyVersion, previous })`). Leads sealed to the old key during the overlap open automatically (`openLead` tries previous keys).

#### `GET /api/partner/keys/wrapped` (O S C) (changed)
```json
{ "wrappedKeys": {…}, "leadKey": "…", "receiptKey": "…", "keyVersion": 2,
  "previous": [{ "version": 1, "leadKey": "…", "receiptKey": "…", "wrappedKeys": {…} | null, "replacedAt": 0, "retireAfter": 0 | null }] }
```
`404 NO_KEYS`. Versions past `retireAfter` are retired on read (wrapped copy deleted, logged `KEY_VERSION_RETIRED`, actor `system`).

#### `DELETE /api/partner/keys/previous/:version` (O, signed in within 5 minutes)
Retires a previous version now. `{ "ok": true }`, `403 REAUTHENTICATE`, `404 NOT_FOUND`.

`POST /api/dev/catalog-shipped` (dev only) now also starts the 30-day overlap (`retireAfter = now + 30 days`) for replaced versions.

---

## 5. Push instead of pull

- The API fetches from the relay **by itself**: once at start, then every `RELAY_POLL_SECONDS` (default **20**; `0` turns it off). Same logic as `POST /api/relay/fetch` (`relay-sync.ts`): ciphertext is committed to the database before the relay is acknowledged (B8 lease/ack). Concurrent runs share one fetch.
- `POST /api/relay/fetch` (O S C) is unchanged: `{ leads, deletions, dropped }`; errors `409 RELAY_NOT_CONNECTED`, `502 RELAY_UNAVAILABLE`, `502 RELAY_ACK_FAILED {leads, deletions, dropped}`. Keep it for a "Check now" link and tests; the main UI no longer needs a fetch button.

#### `GET /api/updates?since=<ms>` (O S C)
```json
{ "newLeads": 2, "newDeletionRequests": 0, "latest": 1764061200000, "now": 1764061260000,
  "lastRelayCheck": { "at": 1764061250000, "ok": true, "error": null } }
```
- `newLeads`: leads stored after `since` (`null` for Compliance). `newDeletionRequests`: open requests received after `since` (`null` for Staff). `latest`: newest stored time among what the role can see (or `null`). Counts only, no content. `since` defaults to 0; invalid → `400 INVALID_SINCE`.
- `lastRelayCheck.error`: `RELAY_UNAVAILABLE` | `RELAY_ACK_FAILED` | `null`.

**Front end:** poll every 20–30 s while the tab is open (`since` = the `latest` you last saw, initially the page-load time). On a non-zero count: refresh the lists, and if the page is hidden and `Notification.permission === 'granted'`, show a notification with **counts only** ("2 new leads", "1 deletion request"): no names, campaign IDs or summary text. Ask for notification permission from a user gesture (a "Turn on notifications" button), never on load. Show `lastRelayCheck` as "Last checked 1 minute ago" and a calm warning when `ok` is false. No email notifications (future option, see decisions).

`GET /api/overview` also gains `nextOxUpdate` and `lastRelayCheck`.

---

## 6. Redemption codes

### 6.1 Design (and why)

- The **browser** makes the code: `newRedemptionCode(codePrefix(partner.displayName))` → e.g. `CL-7K2Q-9M3X`. Prefix = business initials (not secret); random part = 8 Crockford base32 characters = **40 bits** from `crypto.getRandomValues`. Codes that the offer checks would mistake for a phone number are redrawn automatically.
- The code goes **inside the sealed offer text** (no change to `reply.v1`).
- The **API never stores the code**: it receives it once (TLS, same request as the offer) and stores `HMAC-SHA256(pepper, normalised code)`, where `pepper` is 32 random bytes per partner kept in the database (production: move it to Azure Key Vault). A typed code is checked by recomputing the HMAC.
- Why not hash in the browser: verifying needs the server to compute the same hash; a browser-side hash would need the pepper in every browser (then a leaked database plus any staff laptop gives an offline 40-bit search) or an unpeppered hash (offline-searchable from a leaked database). Sending the code once and keeping only a peppered HMAC is the safest workable choice.
- The copy of the offer text the API keeps (`replies.body`, shown in the Replies page) has the code replaced by the literal **`{code}`**. The API refuses an offer whose stored title/body contains the code.
- Normalisation (`normaliseRedemptionCode`): case-insensitive; spaces, `-`, `_`, `.` ignored; in the random part `O`→`0`, `I`/`L`→`1`; `U` is invalid. Canonical form `CL-7K2Q9M3X`; display form `CL-7K2Q-9M3X` (`displayRedemptionCode`).
- Brute force: per person, at most **10 failed** checks/redeems (unknown or malformed code) per 10 minutes; for the whole business at most **50**. Then `429 TOO_MANY_ATTEMPTS {retryAfterSeconds}` plus a `Retry-After` header. With 40 bits that makes guessing hopeless.

### 6.2 Endpoints

#### `POST /api/leads/:id/replies` (O S) (changed)
Request adds optional `redemption`:
```json
{ "envelope": <sealed.v1 reply>, "title": "A treat from Coffee Lab",
  "body": "Thank you for being part of Coffee Lab. … Show code {code} at the counter before 31 December 2026.",
  "validUntil": "2026-12-31T23:59:59Z",
  "redemption": { "code": "CL-7K2Q-9M3X", "expiresAt"?: "ISO", "campaignId"?: "welcome-back-dec" | null } }
```
- `body`/`title` = exactly the sealed text, except the code → `{code}`.
- `expiresAt` default: `validUntil`, else 366 days after sending. Must be in the future and ≤ 366 days.
- `campaignId`: the campaign the lead named (from the opened lead), for per-campaign statistics; must be one of the partner's campaigns. Optional; omit for leads without a campaign.

Code-related errors (400, checked **before** anything is sent to the relay): `INVALID_CODE`, `CODE_PLACEHOLDER_MISSING`, `CODE_IN_CLEAR`, `INVALID_EXPIRY`, `UNKNOWN_CAMPAIGN`, `DUPLICATE_CODE`. Response `reply` gains `"redemption": { "expiresAt": 0, "redeemedAt": null } | null` (also in `GET /api/replies`).

#### `POST /api/redemptions` (O S)
Registers a code for a reply already sent (retry path). `{ "replyId", "code", "expiresAt"?, "campaignId"? }` → `{ "ok": true, "expiresAt": 0 }`. Errors: `404 NOT_FOUND` (no such reply in window), `409 ALREADY_REGISTERED`, plus the 400 codes above.

#### `POST /api/redemptions/check` (O S)
`{ "code": "cl 7k2q 9m3x" }` →
```json
{ "status": "VALID | ALREADY_USED | EXPIRED | WITHDRAWN | UNKNOWN",
  "offer": { "title": "A treat from Coffee Lab", "issuedAt": 0, "expiresAt": 0 } | null,
  "redeemedAt": 0 | null, "redeemedBy": "Eleni" | null }
```
Always 200 except `429 TOO_MANY_ATTEMPTS` / `403`. No customer data. `WITHDRAWN` = the offer was withdrawn. `UNKNOWN` also covers malformed input and codes erased by a deletion request.

#### `POST /api/redemptions/redeem` (O S)
`{ "code" }` → same shape; `status` `REDEEMED` (with `repeat: false`) on success, records time and the signed-in user. **Idempotent**: the same person redeeming the same code again within 10 minutes gets `REDEEMED` with `repeat: true` (safe to retry after a network error); anyone else, or later, gets `ALREADY_USED` with `redeemedAt`/`redeemedBy`. Not-valid codes return their status unchanged. Compliance: 403.

#### `GET /api/offers/stats` (O S)
```json
{ "offers": [{ "title": "A treat from Coffee Lab", "issued": 12, "redeemed": 5, "open": 6, "lastIssuedAt": 0 }],
  "campaigns": [{ "campaignId": "welcome-back-dec" | null, "issued": 12, "redeemed": 5 }],
  "totals": { "issued": 12, "redeemed": 5 } }
```
Grouped by offer title (use the offer templates' titles for consistent grouping). Counts survive deletion requests.

### 6.3 Front-end flow
1. Offer dialog: start from an offer template (`OFFER_TEMPLATES`, §8), fill `{business}` and `{expiry}` (`fillOfferTemplate`). Format `{expiry}` **in words** ("31 December 2026"): an all-digit date such as `2026-12-31` is read as a phone number by `checkOffer` and refused.
2. `code = newRedemptionCode(codePrefix(partner.displayName))`; sealed text = template with `code`; stored text = template with `{code}` left in (`fillOfferTemplate(text, { business, expiry })`). Run `checkOffer` on the sealed text.
3. `sealReply(lead, { title, body: sealedBody, validUntil }, keys, now)` → POST with `body: storedBody` and `redemption: { code, campaignId: lead.campaignId }`.
4. Counter screen (Owner/Staff): one input, "Check" then "Mark as used". Show title, expiry, status in plain words; on 429 show "Too many wrong codes. Try again in N minutes."

---

## 7. Automatic compliance

#### `PATCH /api/partner/settings` (O) (changed)
Any subset of `{ "autoConfirmReceipts": bool, "autoApplyDeletions": bool }` (legacy `autoReceipt` = `autoConfirmReceipts`). `400 INVALID_SETTING` if none or not boolean. Changes are logged (`AUTO_RECEIPTS_ON|OFF`, `AUTO_DELETIONS_ON|OFF`). Both default to **on** for new portals (an existing database keeps its stored receipt setting).

#### `POST /api/leads/:id/receipt` (O S) (changed)
Body may add `"automatic": true` → logged as actor `automatic`. While `autoConfirmReceipts` is off: `409 AUTOMATIC_OFF`.

#### `GET /api/deletions/pending` (O C always; S only while `autoApplyDeletions` is on, else 403)
```json
{ "autoApplyDeletions": true,
  "deletions": [{ "id": "…", "enc": "…", "ct": "…", "mailbox": "mbx_…", "leadDigest": null, "status": "SEALED", "receivedAt": 0, "dueAt": 0 }] }
```

#### `POST /api/deletions/:id/opened` (O C; S only with `automatic: true` while on) (changed)
As before (`{status:"OPEN", leadDigest}` or `{status:"REJECTED"}`), plus optional `"automatic": true`. Staff without `automatic` → 403; `automatic` while off → `409 AUTOMATIC_OFF`.

#### `POST /api/deletions/:id/complete` (O C; S only with `automatic: true` while on) (changed)
- A person: `{ "copiesRemoved": true }` as before.
- Automatic: `{ "automatic": true }` (no `copiesRemoved`; the person never saw the request). Deletion view gains `"completedBy": "user" | "automatic" | null`.
- Also erases redemption-code links for that mailbox (§6).

**Front end, on every unlock** (passkey or passphrase), in the background, quietly:
1. If `autoConfirmReceipts`: for each lead you open that is `OPEN` without `receiptSignedAt`, `POST /api/leads/:id/receipt { ...signReceipt(lead, keys, now), automatic: true }`.
2. If `autoApplyDeletions`: `GET /api/deletions/pending`; for each: `openDeletion` → `POST …/opened { status: 'OPEN', leadDigest, automatic: true }` (or `{status:'REJECTED', automatic: true}`), then `POST …/complete { automatic: true }`; remove any cached plaintext of that mailbox from memory.
3. Tell people afterwards in plain words ("1 customer asked to be forgotten. Their details were deleted automatically."), with a reminder to delete any copy they made outside the portal.

#### `GET /api/compliance/log?limit=100` (O C)
```json
{ "entries": [{ "id": 42, "at": 0, "actor": "user | automatic | system", "userId": "…" | null, "userName": "Eleni" | null, "action": "DELETION_COMPLETED", "subject": "<deletion id>" }] }
```
Newest first, `limit` 1–500. `userId` for `automatic` = whose signed-in browser did it. Actions: `RECEIPT_CONFIRMED`, `DELETION_COMPLETED`, `DELETION_REJECTED`, `AUTO_RECEIPTS_ON|OFF`, `AUTO_DELETIONS_ON|OFF`, `ACCESS_KEY_SET|REPLACED|REMOVED`, `GRANT_ISSUED|REVOKED`, `KEYS_CREATED|REWRAPPED|REPLACED|RESTORED`, `KEY_VERSION_RETIRED`. Subjects are IDs (lead, deletion, user, key version), never content.

Q11 is unchanged: matching a deletion request still needs the inbox key (it is sealed to the lead key). Compliance members unlock with their own grant or the passphrase.

---

## 8. Templates (no endpoint)

From `@ox-portal/shared`:
- `CAMPAIGN_TEMPLATES` (6): `welcome-new-regular`, `win-back`, `thank-loyal`, `missed-usual-visit`, `welcome-back`, `long-time-no-see`. Each: `title`, `description`, `suggestedOffer`, `params: [{ key, question, options: [{value, label}], defaultValue }]`.
- `CAMPAIGN_DURATIONS`: 1, 3, 6, 12 months.
- `draftFromTemplate(t, { id, merchantId, choices, startMillis, durationDays })` → `CampaignDraft`; then `campaignJson(draft)` → `POST /api/campaigns { campaign: JSON.parse(...) }` as today. `startMillis` is the **scheduled start** (`validFrom`).
- `templateChoices(t)`: every allowed combination. Tests prove every template × choice × duration decodes upstream and has no privacy issues.
- `OFFER_TEMPLATES` (5) with `{business}`, `{expiry}`, `{code}`; `fillOfferTemplate`.

---

## 9. Restore from the recovery file

Recovery file (`ox-portal-recovery.v1`, unchanged schema) may now also hold `keyVersion` and `previous: [{version, leadKey, receiptKey, wrappedKeys}]`. Parse with `parseRecoveryFile(text, partnerId)` → `{ok, kit}` or `{ok:false, problem}` (`NOT_JSON`, `NOT_A_RECOVERY_FILE`, `INVALID_PARTNER`, `INVALID_KEYS`, `INVALID_WRAPPING`, `WRONG_PARTNER`).

Flow (Owner):
1. Read the file; `parseRecoveryFile`; ask for the passphrase; `keys = await unlockKeyring(partnerId, kitAsWrapped(kit), passphrase)` (null → wrong passphrase).
2. `POST /api/partner/keys/restore/challenge { leadKey: kit.leadKey }` → `{ challengeId, nonce, leadChallenge: {enc, ct}, expiresAt }` (5 minutes, single use).
3. `proof = await restoreProof(challenge, keys)` → `{ signature, leadProof }` (signs `"OX portal restore v1\n<partnerId>\n<nonce>"` with the receipt key; opens the secret sealed to the lead key).
4. `POST /api/partner/keys/restore { challengeId, kit, signature, leadProof, replaceCurrent? }` → `{ restored: "NEW" | "SAME_KEYS" | "REPLACED_CURRENT", keyVersion, partner }`.

Rules: no keys on the server → restored (`NEW`). Server has keys → the Owner must have signed in within **5 minutes** (`403 REAUTHENTICATE`: run the passkey sign-in again); same keys → wrapped copy replaced (`SAME_KEYS`, e.g. to undo a mistaken re-wrap); different keys → `409 KEYS_DIFFER` unless `replaceCurrent: true`, which counts as a key change (`CHANGE_REQUESTED`, old keys kept as a previous version). Other errors: `400 INVALID_RECOVERY_FILE`, `400 WRONG_PARTNER`, `400 CHALLENGE_EXPIRED`, `400 PROOF_FAILED`, `409 NOT_SET_UP` (if the whole database was lost, set up the business again with the **same business ID** first, then restore). After a restore, re-grant access (§3.3 D).

---

## 10. Campaign timing

- `nextOxUpdate: { date: "YYYY-MM-DD", source: "CONFIG" | "DEV_OVERRIDE" } | null` in `GET /api/partner`, `GET /api/overview`, `GET /api/campaigns`. Config: env `OX_NEXT_UPDATE_DATE`.
- `POST /api/dev/next-update { "date": "2026-12-15" | null }` (O, development sign-in only) → `{ nextOxUpdate }`; `400 INVALID_DATE`.
- Every campaign in `GET/POST /api/campaigns` and transitions gains `goesLive: { expected: "YYYY-MM-DD" | null, reason: "NEXT_OX_UPDATE" | "SCHEDULED_START" | null }`: for drafts/submitted/resuming, the later of the next OX update and the campaign's own start (`validFrom`); for live campaigns with a future start, that start; otherwise null. UI copy: "Goes live with the next OX update, expected 15 Dec" / "Starts 1 Jan" / "Goes live with the next OX update" (date unknown).
- Scheduled start = the campaign's existing `validFrom` (upstream field); no new field, no format change.

---

## 11. Environment variables (API)

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_POLL_SECONDS` | `20` | Background relay fetch interval; `0` = off |
| `OX_NEXT_UPDATE_DATE` | unset | Expected next OX update, `YYYY-MM-DD` |
| (existing) `API_PORT`, `PORTAL_ORIGIN`, `RELAY_URL`, `RELAY_ADMIN_TOKEN`, `DEV_LOGIN`, `PORTAL_DB`, `WEB_DIST` | | unchanged |

`buildApi` options for tests: `relayPollSeconds` (default 0 = off), `nextOxUpdate`, `redemptionLimits`.

---

## 12. What the front-end agent must do (checklist)

1. **Sign-in/registration:** add `prf.eval.first` from `prfSalt`; capture the PRF output; strip `prf.results` before posting. Offer "Unlock with your passkey" set-up after sign-in (§3.3 A); keep passphrase unlock as "Use passphrase instead".
2. **Setup:** after creating the inbox key, if PRF worked: make the Owner's access key and self-grant (§3.3 A.4). Save the recovery file with `keyVersion`/`previous`.
3. **Unlock:** prefer the grant (§3.3 B/C); fall back to `unlockKeyring` with the passphrase. Replace `unlockPartnerKeys` with `unlockKeyring` everywhere so previous keys open.
4. **Team page (Owner):** use `GET /api/team/access`; "Give access" for `WAITING`; auto re-grant `NEEDS_UPDATE` on unlock; "Remove access" with the Replace-key advice.
5. **Replace inbox key:** `rotateKeyring` + `previousWrapped` + re-grant everyone + new recovery file (§4).
6. **Restore from backup:** Settings → Keys, Owner only (§9); handle `REAUTHENTICATE` by re-running passkey sign-in.
7. **No fetch button:** poll `GET /api/updates`; browser notifications with counts only; "Check now" may call `POST /api/relay/fetch`.
8. **Automatic compliance:** two switches in Settings (both default on); background jobs on unlock (§7); compliance log page for Owner/Compliance.
9. **Templates:** campaign builder starts from `CAMPAIGN_TEMPLATES` (rule JSON hidden); offer dialog from `OFFER_TEMPLATES`.
10. **Codes:** generate, embed, send `redemption` with the reply (§6.3); counter screen (check/redeem); offer stats page.
11. **Campaign timing:** show `goesLive` and `nextOxUpdate`; let the merchant choose a start date (→ `validFrom`).
12. **Update e2e tests** (they are the web app's): the current suite assumes receipts are confirmed by hand and the auto-receipt switch starts off; both are now on by default (see the e2e note in the hand-over report). Use the CDP virtual authenticator with `hasPrf: true` to test passkey unlock.
