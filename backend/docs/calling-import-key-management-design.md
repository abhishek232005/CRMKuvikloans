# Calling import key management design

Status: design only; no key material, stored data, or schema was changed.

## Goals

- Use cryptographically independent keys for payload encryption and deterministic mobile matching.
- Version encrypted payload envelopes so keys can be rotated without guessing.
- Preserve read access to staged rows during a controlled rotation window.
- Never put key material in source control, database rows, audit events, or API responses.

## Key derivation and storage

Use a KMS-managed root secret (or two independent KMS secrets if the deployment cannot provide derivation) and HKDF-SHA-256 with fixed, distinct context labels:

- `kuvik/calling-import/aes-gcm/v1` -> 32-byte AES key.
- `kuvik/calling-import/mobile-hmac/v1` -> 32-byte HMAC key.

Do not derive both keys by reusing the current `FIELD_ENCRYPTION_KEY` directly. Keep legacy `FIELD_ENCRYPTION_KEY` reads available only as a migration compatibility path for already encrypted CRM fields; do not silently reinterpret old ciphertext.

## Ciphertext envelope

New staged payloads use a structured envelope: `{v: 1, alg: "A256GCM", kid: "calling-import-2026-01", iv, tag, ct}`. Generate a fresh 96-bit IV per encryption. Bind immutable context with GCM additional authenticated data: purpose, campaign ID, batch ID, and row number. Reject unknown versions, algorithms, key IDs, truncated fields, and authentication failures without returning plaintext or raw crypto errors.

The mobile lookup digest is a separate `HMAC-SHA-256` over a domain-separated normalized value (`calling-import-mobile:v1:<E.164>`). Store a key ID with each digest (or use a versioned digest column) so rehashing can occur during rotation. Do not log the normalized value or digest in full.

## Rotation

1. Provision v2 keys in the secret manager and deploy readers that accept v1 and v2 envelopes/digests.
2. Make v2 the active writer key.
3. Re-encrypt staged payloads in bounded batches, verifying each row before commit; recompute mobile digests with v2.
4. Compare row counts and authentication failures, then mark completion in operational audit metadata.
5. Retain v1 decrypt/lookup capability through the agreed recovery window, then retire it only after backup retention and rollback windows expire.

Rotation needs an approved additive schema change for digest key IDs if the current table cannot encode versioning safely. Do not execute this design as a migration until separately reviewed and approved.

## Tests required before implementation

- v1/v2 encrypt-decrypt round trips, tampering/AAD mismatch, unknown key ID/version, key rotation mixed reads.
- HMAC stable within one key version, different across versions, and never equal to plaintext/unencrypted hash.
- Verify logs, audit rows, API errors, and test snapshots contain no PII or key values.
