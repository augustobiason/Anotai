# Anotaí — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Personal Isolation (`users/{userId}/**`)**: All personal Anotaí collections (`records`, `areas`, `objectives`, `projects`, `milestones`, `habits`, `habitLogs`, `rules`, `reviews`, `financeSnapshots`, `radarItems`, `externalRefs`, `versions`, `config`, `private`) and personal financial entries (`financeiro`) live under `/users/{userId}` where `userId == request.auth.uid`. Cross-user `get`, `list`, `create`, `update`, and `delete` on personal subcollections MUST always return `PERMISSION_DENIED` (even for `admin`).
2. **RBAC Role Isolation & Anti-Privilege-Escalation**: Root `/users/{userId}` stores `{ ownerUid, email, displayName, role, modules, ... }`. Self-registration only permits `role == 'finance_only'` with `modules == ['financeiro']` unless authenticated with the verified bootstrap admin email (`augustobiason@gmail.com`). Users can NEVER self-promote `role` or `modules` on update; only an `admin` can alter `role`/`modules` on a user profile.
3. **Shared Couple Finances (`shared_finances/{coupleId}/**`)**: Reading/writing a shared financial space or its `transactions` subcollection requires `request.auth != null` AND `request.auth.uid in members` of the parent `/shared_finances/{coupleId}` document.
4. **Verified Email on All Writes**: Every write (`create`, `update`, `delete`) requires `request.auth.token.email_verified == true`.
5. **Master Gate Parent Existence**: Subcollection single-document writes (`create`, `update`, `delete`) require parent `/users/{userId}` (or `/shared_finances/{coupleId}`) to exist with valid ownership/membership.
6. **Sensitive Record Encryption Invariant**: Any `CloudRecord` or `CloudRecordVersion.snapshot` with `privacyLevel == 'sensivel'` MUST have `isEncrypted == true` and a valid AES-256-GCM `encryptedPayload` (`v == 1`, `alg == 'AES-256-GCM'`, non-empty `iv` and `ciphertext`). Plaintext `sensivel` uploads are rejected at rule level.
7. **Immutable Identity & Timestamps**: `ownerUid`, `id`, `coupleId`, `createdByUid`, and `createdAt` are strictly immutable after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
8. **Path Variable Hardening**: Single-doc operations validate IDs against `^[a-zA-Z0-9_\-]+$` with `size() <= 128`. `list` rules never apply `isValidId` to the queried wildcard and explicitly check `resource.data` ownership/membership.
9. **No Shadow Fields**: `create` enforces `hasAll` + `hasOnly`; `update` wraps `isValid[Entity](incoming())` around explicit action-based `affectedKeys().hasOnly(...)`.
10. **Immutable Version History**: `/users/{userId}/versions/{versionId}` forbids client `update` (`allow update: if false`).
11. **Financeiro Ledger & Settings Isolation**: `/users/{userId}/financeiro/ledger/transactions/{txId}` and `/users/{userId}/financeiro/settings/configs/{configKey}` are strictly readable/writable only by verified owner `userId`, enforcing `ownerId == userId == request.auth.uid`, valid configuration keys (`categorias`, `regras`, `formatos`, `metas`, `assinaturas`, `auditoria`, `interface`, `economia`, `partner`), and `parentUserOwned(userId)`.
12. **Hashed Email Index & Punctual Couple Shares**: `/email_index/{emailHash}` allows exact `get` only (`allow list: if false`) and restricts writes to `uid == request.auth.uid`. `/users/{userId}/financeiro/shares/incoming/{shareId}` allows `create` only when `senderUid == request.auth.uid` and target user exists, and partitions `update` actions between recipient (`status`, `partnerVal`, `senderVal`, `importedTxId`, `updatedAt`) and sender.

## 2. The "Dirty Dozen" Attack Payloads (All MUST Return `PERMISSION_DENIED`)
1. **Unauthenticated read/write**: `GET /users/uidA/financeiro/fin-1` or `GET /shared_finances/couple-1` with `auth: null`.
2. **Cross-user personal read**: User `uidB` (even if `admin`) attempts `GET /users/uidA/records/rec-1` or `GET /users/uidA/financeiro/fin-1`.
3. **Cross-user list scraping**: User `uidB` attempts `LIST /users/uidA/records` or `LIST /shared_finances/couple-1/transactions` when not in `members`.
4. **Self-promotion privilege escalation**: `finance_only` user `uidB` attempts `CREATE /users/uidB` with `role: "admin"` or `UPDATE /users/uidB` changing `role` from `"finance_only"` to `"admin"` or adding `"biblioteca"` to `modules`.
5. **Unverified email write**: User `uidA` with `email_verified: false` attempts `CREATE /users/uidA` or `CREATE /shared_finances/couple-1`.
6. **Orphaned subcollection write (Master Gate bypass)**: User `uidA` creates `/users/uidA/financeiro/fin-1` before `/users/uidA` exists, or creates `/shared_finances/missing/transactions/tx-1`.
7. **Shadow / ghost field injection**: User `uidA` writes `/shared_finances/couple-1` or `/users/uidA` including `isSuperAdmin: true`.
8. **Plaintext sensitive record upload**: User `uidA` creates `/users/uidA/records/rec-sec` with `privacyLevel: "sensivel"`, `isEncrypted: false`, `content: "segredo"`.
9. **Client timestamp forgery**: User `uidA` creates `/users/uidA/financeiro/fin-1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
10. **Immutable field tampering on update**: Member `uidB` updates `/shared_finances/couple-1/transactions/tx-1` attempting to alter `createdByUid` or `coupleId`, or removes `ownerUid` from `members`.
11. **Path ID poisoning**: User `uidA` writes `/users/uidA/financeiro/` + 200-char junk string or `bad$id`.
12. **Version history mutation**: User `uidA` attempts `UPDATE /users/uidA/versions/ver-1` (must be immutable).
