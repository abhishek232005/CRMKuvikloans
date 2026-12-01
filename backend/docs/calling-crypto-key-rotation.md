# Calling PII key separation and rotation

Calling PII encryption and import mobile HMAC now use separate HKDF-SHA256 subkeys, with a purpose and key-version string in each derivation. AES-GCM ciphertext is written as `v1.<version>.<nonce>.<tag>.<ciphertext>`. The mobile match hash includes a two-character hex version and a truncated HMAC so it remains exactly 64 characters for the existing `CHAR(64)` column.

For the initial rollout, keep the existing `FIELD_ENCRYPTION_KEY`, set `FIELD_ENCRYPTION_KEY_VERSION=01`, and leave the key ring empty. This produces distinct encryption and HMAC keys while retaining decryption of the existing unversioned three-part AES-GCM values.

To rotate new Calling PII writes to version `02`, keep the legacy `FIELD_ENCRYPTION_KEY` unchanged for old unversioned data, and set `FIELD_ENCRYPTION_KEY_VERSION=02` with `FIELD_ENCRYPTION_KEYRING_JSON` containing both version roots. Preserve the exact old root under `01` and add a newly generated, independently stored root under `02`. Version `01` ciphertext continues to decrypt with its ring entry; version `02` becomes the write key. Never log the JSON or key values. Do not remove old keys until every retained ciphertext using that key is re-encrypted or has expired under an approved data-retention process.

No migration is required for the version prefix because the encrypted payload columns are text and the HMAC column is already `CHAR(64)`. No key values are included in source control.
