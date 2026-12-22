// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec/shared';

/**
 * sys_verification — System Verification Object
 *
 * Email and phone verification token record.
 * Backed by better-auth's `verification` model with ObjectStack field conventions.
 *
 * @namespace sys
 */
export const SysVerification = ObjectSchema.create({
  name: 'sys_verification',
  label: 'Verification',
  pluralLabel: 'Verifications',
  icon: 'shield-check',
  isSystem: true,
  managedBy: 'better-auth',
  // [ADR-0066 D2/④] Secure-by-default: rows are LIVE one-time credentials
  // (email/phone verification + password-reset tokens) — reading one is
  // account takeover. Not covered by the wildcard `'*'` grant; admins retain
  // access via the superuser bypass; better-auth reads via its adapter
  // (system context), so verification flows are unaffected.
  access: { default: 'private' },
  // ADR-0010 §3.7 — managed by better-auth; tenants may not edit schema,
  // but may add overlay row-level config. Use `no-overlay` if you need to
  // forbid sys_metadata overlays entirely.
  protection: {
    lock: 'full',
    reason: 'Identity table managed by better-auth — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  description: 'Email and phone verification tokens',
  // [ADR-0079] The record title is `display_title`, a text formula. With no
  // pointer declared, the registry's designate-only pass stamped
  // `nameField: 'id'` (the first title-eligible field), so a renderer honouring
  // ADR-0079's order (an explicit `nameField` wins over `titleFormat`) drew the
  // raw id as the record page's H1. The retired `titleFormat` template beside
  // it is gone (refused at save and by `os validate`);
  // `identity-display-title.test.ts` holds the formula to the text that
  // template drew.
  //
  // [#21197] Neither the title nor the highlights may name `identifier` or
  // `value`. Both columns are `internal` (below), and the read path evaluates
  // formulas BEFORE it omits internal fields — so a title built from either
  // column would re-serve the credential through `display_title` on the very
  // path the flag closes. No other column here describes a row without being
  // a timestamp, so the title is the row's expiry instant. It was the fixed
  // word 'Verification', but a formula literal is no translatable leaf, so that
  // English word reached every locale; an ISO-8601 instant carries no words,
  // and the object's own label already says the record is a verification.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['expires_at', 'created_at'],
  
  // [ADR-0095 D1, 2026-10-18 note] This object's default row scope: the one policy
  // plugin-security's shipped permission sets used to spread for it, moved here
  // verbatim; the sets no longer carry a copy (#24164 ruling E′ item 3's follow-up).
  // Layer 0 is inert on this table (no organization column), so Layer 1 silence means
  // this scope, not no filter. The security plugin's row-policy collection applies it
  // when no set the caller holds carries a row policy for the object and operation —
  // so to every shipped set's holder, whose reads and explain name this scope. An
  // `extend` contribution cannot set or loosen it (refused at registration).
  defaultRowScope: {
    name: 'sys_verification_none',
    operation: 'select',
    using: 'id == null',
  },

  fields: {
    id: Field.text({
      label: 'Verification ID',
      required: true,
      readonly: true,
    }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column. [#21197] The expiry instant, never the
    // identifier or the token: see the note on `nameField`. `expires_at` is
    // required, so the expression needs no null guard; `datetime()` takes the
    // column as the driver returns it (a Date or ISO text) and `isoDatetime()`
    // writes it as UTC ISO-8601 text, the same bytes in every locale.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`isoDatetime(datetime(record.expires_at))`,
      description: 'Record title: when the verification expires (the identifier and token columns are internal and never titled)',
    }),
    
    created_at: Field.datetime({
      label: 'Created At',
      defaultValue: 'NOW()',
      readonly: true,
    }),
    
    updated_at: Field.datetime({
      label: 'Updated At',
      defaultValue: 'NOW()',
      readonly: true,
    }),
    
    // [#21197] `internal: true` on BOTH columns of this object that carry the
    // credential. Which one holds it depends on the flow: a password-reset row
    // keys its token into `identifier` and stores the user in `value`; an OTP
    // or magic-link row stores the code or payload in `value`; an OIDC
    // authorization-code row stores its payload in `value`. Each is a LIVE
    // one-time credential while the row exists, so the declaration keeps both
    // off every generic exit — the data path and the compliance ledger's CRUD
    // mirror alike.
    //
    // ⛔ Not `Field.secret`: `identifier` is the column every better-auth
    // verification lookup filters by, and a `sys_secret` ref destroys that
    // filter (ADR-0100 §B.4). `internal` is read-side only — storage, the index
    // and the filter are untouched. better-auth reads `value` back off the rows
    // its adapter returns (reset, OTP, magic link, OIDC code redemption), so
    // `value` has a readback row in plugin-auth's `internal-field-readback.ts`;
    // `identifier` has none, because no better-auth flow reads it back off a
    // row — it is only ever the lookup key, and a flagged column nobody reads
    // back stays stripped everywhere.
    value: Field.text({
      label: 'Verification Token',
      required: true,
      internal: true,
      // [commit 3954fb7df and #11701] Deliberately UNBOUNDED: better-auth's oauth-provider
      // writes OIDC authorization-code payloads here as a JSON blob, so no
      // bound provably admits every value it may write. That is only
      // survivable because the column carries no index — see the `indexes`
      // note below, which is what makes an unbounded TEXT column safe on
      // MySQL.
      description: 'Token or code for verification',
    }),
    
    expires_at: Field.datetime({
      label: 'Expires At',
      required: true,
    }),
    
    // [#21197] `internal: true` — see the note on `value` above.
    identifier: Field.text({
      label: 'Identifier',
      required: true,
      internal: true,
      // [commit 3954fb7df] Bound from better-auth 1.7.1's own MySQL schema: the
      // verification model declares `identifier` with `index: true`, and the
      // upstream migration emits an indexed string column as varchar(255)
      // (get-migration.mjs) — every better-auth flow that writes this table,
      // oauth-provider included, already lives inside 255 on upstream MySQL.
      // `value` deliberately declares NO bound: better-auth stores JSON blobs
      // there (see the index comment below), so no defensible bound exists.
      maxLength: 255,
      description: 'Email address or phone number',
    }),
  },
  
  indexes: [
    // [#11701] `value` carries NO index — and must not gain one.
    //
    // Removing the index it used to declare is the maintainer's 2026-08-25
    // ruling, taken on MEASURED liveness rather than on convenience:
    //
    //   • better-auth 1.7.1 keys every verification lookup on `identifier`
    //     (or on `id`, or on `expiresAt` for cleanup) — see
    //     `internal-adapter.mjs`'s `findByIdentifier` / `consumeByIdentifier`;
    //   • upstream declares the field unindexed and unbounded;
    //   • no in-repo query filters `sys_verification` by `value`.
    //
    // ⛔ It could not be indexed here even if a reader wanted it. `value` is
    // UNBOUNDABLE — better-auth's oauth-provider stores OIDC
    // authorization-code payloads in it as a JSON blob, so no defensible
    // `maxLength` exists — so on MySQL the column stays TEXT and ANY index
    // over it is refused (`ER_BLOB_KEY_WITHOUT_LENGTH`), failing the whole
    // object's schema-sync over an index nothing reads. #11627's hash-shadow
    // route cannot rescue it either: a shadow carries a UNIQUE constraint,
    // and an index over a digest accelerates no `WHERE value = ?` the planner
    // can reach. An index that silently does not exist on one dialect is the
    // worst of both worlds; removing it makes the metadata match reality,
    // which is the `declared = enforced` property this family restores.
    //
    // ⛔ A UNIQUE index here would be wrong twice over: those JSON payloads
    // legitimately repeat (they are keyed by user+client+state), and a unique
    // constraint made `/api/v1/auth/oauth2/authorize` fail (`UNIQUE
    // constraint failed: sys_verification.value`) → 503, breaking
    // cloud-as-IdP SSO entirely.
    { fields: ['identifier'], unique: false },
    { fields: ['expires_at'], unique: false },
  ],
  
  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: true,
    // #1591 — reads only: writes are refused by the identity write guard
    // (ADR-0092 D2) and owned by better-auth. HTTP answers 405 before the 403.
    apiMethods: ['get'],
  },
});
