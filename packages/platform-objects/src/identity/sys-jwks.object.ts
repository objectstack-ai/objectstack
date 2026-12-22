// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_jwks — JWKS (JSON Web Key Set) key pair store
 *
 * Backed by better-auth's `jwt` plugin. Each row is a single asymmetric
 * key pair used to sign and verify JWTs (id_tokens, JWT access tokens)
 * issued by this ObjectStack server when it acts as an OAuth/OIDC IdP.
 *
 * Keys rotate every 90 days. `expires_at` is when a key stops SIGNING: the next
 * signature after it mints the successor. The old key stays in `/jwks`, and
 * keeps verifying the tokens it signed, for 30 days more; its row is not
 * deleted. A key with no `expires_at`, minted before rotation was on, is given
 * one at the next start. The durations and that pass live in plugin-auth's
 * `signing-key-expiry-backfill.ts`.
 *
 * @namespace sys
 */
export const SysJwks = ObjectSchema.create({
  name: 'sys_jwks',
  label: 'JWKS Key',
  pluralLabel: 'JWKS Keys',
  icon: 'key',
  isSystem: true,
  managedBy: 'better-auth',
  // [ADR-0066 D2/④] Secure-by-default: rows are the environment's JWT SIGNING
  // KEYS (private key material). Not covered by the wildcard `'*'` grant — an
  // ordinary member gets 403 from the generic data layer. Platform admins
  // (viewAllRecords/modifyAllRecords) retain access via the posture-gated
  // superuser bypass; better-auth itself reads via its adapter (system
  // context), so token signing/verification is unaffected.
  access: { default: 'private' },
  // ADR-0010 §3.7 — managed by better-auth; tenants may not edit schema,
  // but may add overlay row-level config. Use `no-overlay` if you need to
  // forbid sys_metadata overlays entirely.
  protection: {
    lock: 'full',
    reason: 'Identity table managed by better-auth — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  description: 'Asymmetric key pairs used to sign and verify issued JWTs',
  highlightFields: ['id', 'created_at', 'expires_at'],

  // [ADR-0095 D1, 2026-10-18 note] This object's default row scope: the one policy
  // plugin-security's shipped permission sets used to spread for it, moved here
  // verbatim; the sets no longer carry a copy (#24164 ruling E′ item 3's follow-up).
  // Layer 0 is inert on this table (no organization column), so Layer 1 silence means
  // this scope, not no filter. The security plugin's row-policy collection applies it
  // when no set the caller holds carries a row policy for the object and operation —
  // so to every shipped set's holder, whose reads and explain name this scope. An
  // `extend` contribution cannot set or loosen it (refused at registration).
  defaultRowScope: {
    name: 'sys_jwks_none',
    operation: 'select',
    using: 'id == null',
  },

  fields: {
    id: Field.text({
      label: 'Key ID',
      required: true,
      readonly: true,
      description: 'JWK `kid` value',
    }),

    public_key: Field.textarea({
      label: 'Public Key',
      required: true,
      description: 'JSON-serialized JWK public key',
    }),

    // [#21197] `internal: true` — the signing key's private half is withheld
    // from every generic exit: the data path (this object also declares no API
    // door) AND the compliance ledger's CRUD mirror, which honours the same
    // flag. A stored copy of signing-key material is forgery material, so the
    // declaration, not the absence of a door, is what keeps it in.
    //
    // ⛔ Not `Field.secret`. better-auth's jwt plugin reads this column back
    // through its storage adapter, which is implemented over the engine's
    // generic read (ADR-0100 §B.4); a `sys_secret` ref there masks the key and
    // degrades signing from the first request. `internal` is read-side only:
    // storage is untouched, and the adapter gets the stored value back through
    // plugin-auth's `internal-field-readback.ts` — the readback row for this
    // column — never through the generic path.
    private_key: Field.textarea({
      label: 'Private Key',
      required: true,
      internal: true,
      description: 'JSON-serialized JWK private key (encrypted at rest)',
    }),

    // better-auth 1.7 records the key's signing algorithm and (for EdDSA/EC
    // keys) its curve alongside the key material, so tokens can advertise the
    // correct `alg`/`crv` in the JWKS response. Both are optional — legacy rows
    // minted before 1.7 leave them null and better-auth falls back to the
    // configured `keyPairConfig.alg` (default `EdDSA`).
    alg: Field.text({
      label: 'Algorithm',
      required: false,
      description: 'JWK signing algorithm, e.g. `EdDSA` (better-auth 1.7+)',
    }),

    crv: Field.text({
      label: 'Curve',
      required: false,
      description: 'JWK curve for EdDSA/EC keys, e.g. `Ed25519` (better-auth 1.7+)',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
    }),

    expires_at: Field.datetime({
      label: 'Expires At',
      required: false,
      description: 'When the key stops signing new tokens. Tokens it signed keep verifying for 30 days after that.',
    }),
  },

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: false,
    apiMethods: [],
  },
});
