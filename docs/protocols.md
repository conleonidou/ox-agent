# Protocols and wire formats

Each section is marked:
- **Upstream**: defined in `ox-agent` at `4a63ea9`. The portal must match it exactly. Source in [`reference/`](../reference/README.md).
- **Proposal**: needed by the portal but not yet defined upstream. Built here as written, flagged in [decisions](decisions.md), and must be agreed with the OX owner before any real use.

## 1. Common rules (Upstream)

- **Canonical JSON** (`canonicalJson`, `reference/ox-agent/leads/payload.ts`): object keys sorted by UTF-16 code units, no whitespace, strings escaped as `JSON.stringify` does. **Numbers are not allowed** anywhere in signed or sealed payloads.
- **Digest**: `payloadDigest` = lowercase hex SHA-256 of the UTF-8 canonical JSON bytes.
- **IDs** (partner, campaign): `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`.
- **Mailbox IDs**: `^mbx_[A-Za-z0-9_-]{22,64}$`, base64url of 16–48 random bytes, one per subscription.
- **Instants on the wire**: whole seconds UTC, `YYYY-MM-DDTHH:MM:SSZ`.
- **Base64**: standard alphabet with padding (`btoaBytes` / `atobBytes`), canonical only.

## 2. `lead.v1` (Upstream)

```json
{"campaignId":null,"createdAt":"2026-11-01T10:00:00Z","partnerId":"coffee-lab-nicosia","replyTo":"mbx_…","schema":"lead.v1","summary":"I'm a regular customer and would welcome offers."}
```

Valid when `isValidLeadPayload` holds: schema, partner ID, campaign ID or null, non-blank summary ≤ 1000 characters, mailbox ID, instant.

### 2.1 `lead.v2` (Proposal)

`lead.v1` plus `replyKey`: the customer's X25519 public key for this mailbox, raw 32 bytes in base64. Needed because upstream says replies are "sealed to your mailbox key" (plan §5.7) but `lead.v1` carries no key. Putting the key inside the sealed, digested lead means the relay can't swap it. The portal accepts both; only `v2` leads can be replied to.

## 3. Sealing (Upstream for leads)

From `LeadSealer.swift`:

| Parameter | Value |
|---|---|
| Mode | HPKE base mode (RFC 9180) |
| KEM | DHKEM(X25519, HKDF-SHA256), `0x0020` |
| KDF | HKDF-SHA256, `0x0001` |
| AEAD | ChaCha20-Poly1305, `0x0003` |
| `info` | UTF-8 `OX lead.v1` |
| AAD | UTF-8 partner ID |
| Plaintext | the exact canonical JSON bytes that were digested |
| Output | `enc` (32 bytes) and `ct` (ciphertext with 16-byte tag) |

**Opening rules in the portal (browser):**
1. Open with the partner's private lead key, `info` and the portal's own partner ID as AAD. Failure → rejected `CANNOT_OPEN`.
2. Plaintext must be UTF-8 JSON whose canonical form equals the plaintext byte-for-byte. Otherwise `NOT_CANONICAL`.
3. Must pass `isValidLeadPayload` (or the `v2` equivalent). Otherwise `INVALID_PAYLOAD`.
4. `partnerId` must equal the portal's partner ID, and `campaignId` must be null or one of the partner's catalog campaigns. Otherwise `WRONG_PARTNER` / `UNKNOWN_CAMPAIGN`.
5. Digest is computed and stored; the same digest seen twice is a duplicate.

### 3.1 Sealed envelope (Proposal)

The transport format is upstream L-4 and not yet defined. The relay and portal use:

```json
{"schema":"sealed.v1","kind":"lead","partnerId":"coffee-lab-nicosia","mailbox":"mbx_…","enc":"<base64>","ct":"<base64>","sentAt":"2026-11-01T10:00:05Z"}
```

`kind` is `lead` or `deletion`. The relay sees only these fields (plan §5.1). This envelope is JSON over HTTP, not canonical-signed.

### 3.2 Sealing deletion requests (Proposal)

Upstream defines `deletion.v1` (below) but not its sealing. Proposal: same suite, `info` = `OX deletion.v1`, AAD = partner ID.

## 4. `deletion.v1` (Upstream)

```json
{"createdAt":"…","leadDigest":"<64 hex>","partnerId":"coffee-lab-nicosia","replyTo":"mbx_…","schema":"deletion.v1"}
```

Valid when `isValidDeletionPayload` holds. The portal matches `leadDigest` against stored lead digests.

## 5. `catalog.v1` (Upstream) and `catalog.v2` (Proposal)

`catalog.v1`: `{schema, issuedAt, partners[]}`, each partner exactly `{id, displayName, merchantAliases, purpose, leadKey, campaigns}`. Signed envelope `{catalog, signature}`, Ed25519 over the canonical JSON, verified against OX's pinned key. Rejected whole on any deviation.

`catalog.v2` (Proposal): adds `receiptKey` (Ed25519 public key, raw 32 bytes base64) to each partner, so phones can verify receipts (§6). Otherwise identical. Locally, `catalog-tool` signs with a **development** OX key generated on this PC, never the real OX key.

## 6. `receipt.v1` (Proposal)

Upstream requires "a receipt signed by the merchant's key" (plan §5.5) but defines no format and no signing key (the catalog's `leadKey` is X25519, which can't sign).

```json
{"receipt":{"leadDigest":"<64 hex>","partnerId":"coffee-lab-nicosia","receivedAt":"…","replyTo":"mbx_…","schema":"receipt.v1"},"signature":"<base64 Ed25519 over canonical receipt>"}
```

Signed in the browser with the partner's receipt key. The relay stores it under the mailbox; the phone verifies it against `receiptKey` in the catalog.

## 7. `reply.v1` (Proposal)

```json
{"body":"…","createdAt":"…","inReplyTo":"<lead digest>","partnerId":"coffee-lab-nicosia","replyId":"rpl_…","replyTo":"mbx_…","schema":"reply.v1","title":"…","validUntil":"…"}
```

`validUntil` may be `null`. Limits: title ≤ 80, body ≤ 500 characters; no URLs, emails or phone numbers (checked in the portal; the phone should check again). Sealed in the browser: same HPKE suite, `info` = `OX reply.v1`, AAD = partner ID, recipient = the lead's `replyKey`. Sent in a `sealed.v1` envelope with `kind: "reply"`.

## 8. Relay API (Proposal, local build)

Base `http://localhost:4100/v1`. Partner calls carry `Authorization: Bearer <partner token>` issued when the partner registers with the relay. Phone calls are unauthenticated and rate-limited (D6).

| Method and path | Caller | Purpose |
|---|---|---|
| `POST /envelopes` | phone | Submit a sealed lead or deletion request |
| `GET /inbox` | partner | Fetch waiting envelopes. Each is **leased for 5 minutes**, not deleted, so a portal crash between fetch and storage can't lose a lead |
| `POST /inbox/ack` | partner | `{ids}`: the portal has stored these; the relay **deletes them now** (D5). Unacknowledged envelopes are offered again after the lease |
| `POST /mailboxes/{mbx}/receipts` | partner | Store a signed receipt |
| `POST /mailboxes/{mbx}/replies` | partner | Store a sealed reply; returns `replyId` |
| `DELETE /mailboxes/{mbx}/replies/{replyId}` | partner | Withdraw a reply |
| `GET /mailboxes/{mbx}` | phone | Fetch receipts and replies for a mailbox |
| `POST /admin/partners` | local admin | **Local build only** (`X-Relay-Admin` header): registers a partner and returns its token once. The real relay would register partners from the signed catalog |
| `GET /health` | anyone | Liveness |

Retention: unfetched envelopes and replies are deleted after 30 days. The relay logs no IP addresses; rate-limit counters only.
