// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';
import { F } from '@objectstack/spec/shared';

/**
 * sys_two_factor — System Two-Factor Object
 *
 * Two-factor authentication credentials (TOTP, backup codes).
 * Backed by better-auth's two-factor plugin.
 *
 * @namespace sys
 */
export const SysTwoFactor = ObjectSchema.create({
  name: 'sys_two_factor',
  label: 'Two Factor',
  pluralLabel: 'Two Factor Credentials',
  icon: 'smartphone',
  isSystem: true,
  managedBy: 'better-auth',
  // ADR-0010 §3.7 — managed by better-auth; tenants may not edit schema,
  // but may add overlay row-level config. Use `no-overlay` if you need to
  // forbid sys_metadata overlays entirely.
  protection: {
    lock: 'full',
    reason: 'Identity table managed by better-auth — see ADR-0010.',
    docsUrl: 'https://objectstack.ai/docs/permissions/locked-items',
  },
  description: 'Two-factor authentication credentials',
  // [ADR-0079] The record title is `display_title`, a text formula over the
  // columns `titleFormat` named. With no pointer declared, the registry's
  // designate-only pass stamped `nameField: 'id'` (the first title-eligible
  // field), so a renderer honouring ADR-0079's order (an explicit `nameField`
  // wins over `titleFormat`) drew the raw id as the record page's H1. The
  // retired `titleFormat` template beside it is gone (refused at save and by
  // `os validate`); `identity-display-title.test.ts` holds the formula to the
  // text that template drew. The formula names the PERSON, read one hop
  // through `user_id` (ADR-0079 addendum 2026-10-18), never the stored id.
  displayNameField: 'display_title',
  nameField: 'display_title', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['user_id', 'created_at'],

  listViews: {
    mine: {
      type: 'grid',
      name: 'mine',
      label: 'My Enrollment',
      data: { provider: 'object', object: 'sys_two_factor' },
      columns: ['created_at', 'updated_at'],
      filter: [{ field: 'user_id', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
    all_enrollments: {
      type: 'grid',
      name: 'all_enrollments',
      label: 'All',
      data: { provider: 'object', object: 'sys_two_factor' },
      columns: ['user_id', 'created_at', 'updated_at'],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
  },

  // Toolbar actions for self-service 2FA enrollment. Better-auth's
  // `/two-factor/enable` returns `{ totpURI, backupCodes }` — the user must
  // scan the URI into an authenticator app and save the backup codes NOW;
  // they are never recoverable afterward. The `resultDialog` field tells
  // the renderer to open a one-shot reveal dialog instead of toasting the
  // success message. Same shape used by `regenerate_backup_codes`.
  actions: [
    {
      name: 'enable_two_factor',
      label: 'Enable 2FA',
      icon: 'shield-check',
      variant: 'primary',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/two-factor/enable',
      requiresFeature: 'twoFactor',
      refreshAfter: true,
      params: [
        { name: 'password', label: 'Current Password', type: 'password', required: true },
      ],
      resultDialog: {
        title: 'Two-factor authentication enabled',
        description: 'Scan the QR code with your authenticator app, then save the backup codes somewhere safe. The backup codes are shown only once.',
        acknowledge: 'I have saved my backup codes',
        fields: [
          { path: 'totpURI', label: 'Authenticator URI', format: 'qrcode' },
          { path: 'backupCodes', label: 'Backup Codes', format: 'code-list' },
        ],
      },
      // ADR-0011 identity-actions note, bucket H: human-only, no `ai` block.
      // It takes the user's password and answers a new sign-in factor.
    },
    {
      name: 'disable_two_factor',
      label: 'Disable 2FA',
      icon: 'shield-off',
      variant: 'danger',
      locations: ['list'],
      type: 'api',
      target: '/api/v1/auth/two-factor/disable',
      requiresFeature: 'twoFactor',
      // Confirm question on `description`, not `confirmText`: this action collects
      // params, and pairing the two keys opens two dialogs for one decision
      // (#7278 ruling 2026-08-10, swept by #7309).
      description: 'Disable two-factor authentication on your account?',
      successMessage: '2FA disabled',
      refreshAfter: true,
      params: [
        { name: 'password', label: 'Current Password', type: 'password', required: true },
      ],
    },
    {
      name: 'regenerate_backup_codes',
      label: 'Regenerate Backup Codes',
      icon: 'refresh-cw',
      variant: 'secondary',
      locations: ['list', 'record_row'],
      type: 'api',
      target: '/api/v1/auth/two-factor/generate-backup-codes',
      requiresFeature: 'twoFactor',
      // Confirm question on `description` — one dialog, not two (#7278/#7309).
      description: 'Regenerate backup codes? All previous backup codes will stop working immediately.',
      refreshAfter: true,
      params: [
        { name: 'password', label: 'Current Password', type: 'password', required: true },
      ],
      resultDialog: {
        title: 'New backup codes generated',
        description: 'Previous backup codes are now invalid. Save these new codes somewhere safe — they are shown only once.',
        acknowledge: 'I have saved the new codes',
        fields: [
          { path: 'backupCodes', label: 'Backup Codes', format: 'code-list' },
        ],
      },
    },
  ],

  
  // [ADR-0095 D1, 2026-10-18 note] This object's default row scope: the one policy
  // plugin-security's shipped permission sets spread for it today (the `_self`
  // carve-outs in `default-permission-sets.ts`), moved here verbatim. Layer 0 is inert
  // on this table (no organization column), so Layer 1 silence means this scope, not no
  // filter. The security plugin's row-policy collection applies it when no set the
  // caller holds carries a row policy for the object and operation; the shipped sets
  // still carry it, so their holders read as before. An `extend` contribution cannot set
  // or loosen it (refused at registration).
  defaultRowScope: {
    name: 'sys_two_factor_self',
    operation: 'all',
    using: 'user_id == current_user.id',
  },

  fields: {
    id: Field.text({
      label: 'Two Factor ID',
      required: true,
      readonly: true,
    }),

    // [ADR-0079] The record title (`nameField` above). A formula is computed on
    // read and has no stored column. It names the PERSON, not the stored id:
    // the user's `name`, or their `email` where the name is blank, read ONE hop
    // through `user_id` (ADR-0079 addendum, 2026-10-18), as
    // `sys_business_unit_member`'s title does. The hop is read under the
    // READER's own authority: a user the reader may not read, or one that no
    // longer exists, leaves the title null, never the id. `user_id` is
    // required, and `sys_user.email` is required stored text (no second hop).
    // The person alone, with no words around them: a formula literal is no
    // translatable leaf, so an English prefix reached every locale's record
    // page, lookups and recent items; the object's own label already says the
    // record is a two-factor credential.
    display_title: Field.formula({
      label: 'Title',
      returnType: 'text',
      expression: F`isBlank(trim(record.user_id.name)) ? record.user_id.email : record.user_id.name`,
      description: 'Record title: the user the credential belongs to (computed on read)',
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
    
    user_id: Field.lookup('sys_user', {
      label: 'User',
      required: true,
    }),
    
    // [#21197] `internal: true` on the second factor's two credential columns.
    // Both are encrypted by better-auth under the deployment auth secret, so
    // the stored form is ciphertext — but a copy of ciphertext outside the row
    // is one secret away from a working second factor, and the compliance
    // ledger's CRUD mirror honours this flag exactly as the generic data path
    // does. ⛔ Not `Field.secret`: better-auth reads both columns back off the
    // rows its storage adapter returns, an adapter implemented over the
    // engine's generic read (ADR-0100 §B.4). `internal` is read-side only, and
    // both columns have readback rows in plugin-auth's
    // `internal-field-readback.ts`, so verification keeps seeing them.
    secret: Field.text({
      label: 'Secret',
      required: true,
      internal: true,
      description: 'TOTP secret key',
    }),
    
    backup_codes: Field.textarea({
      label: 'Backup Codes',
      required: false,
      internal: true,
      // NOT JSON at rest, despite what this said until #10681. better-auth's
      // `twoFactor()` defaults to `storeBackupCodes: 'encrypted'` and we pass
      // no `backupCodeOptions`, so `encodeBackupCodes` JSON-stringifies the
      // codes and then `symmetricEncrypt`s that string with the auth secret:
      // the column holds ONE opaque ciphertext, not a readable array. Reading
      // the row back therefore reveals nothing — which is why the codes have
      // to be shown at generation time (#10681) and why no re-reveal route
      // exists to add.
      description: 'Backup recovery codes, encrypted at rest (a single opaque ciphertext, not readable JSON)',
    }),

    verified: Field.boolean({
      label: 'Verified',
      defaultValue: true,
      description: 'Whether the enrollment was confirmed with a valid TOTP code (managed by better-auth)',
    }),

    // better-auth 1.7's 2FA lockout state (`failedVerificationCount` /
    // `lockedUntil`). Every wrong code guard-increments the counter and, once
    // it crosses `maxFailedAttempts`, stamps `lockedUntil`; a correct code
    // resets both. Distinct from `sys_user.failed_login_count` / `locked_until`
    // — those are ObjectStack's own password-stage counters (ADR-0069 D2) and
    // better-auth is oblivious to them. Declared `input: false, returned:
    // false` upstream, so neither crosses the API boundary. Found by the
    // parity gate in plugin-auth while closing #3624: same failure shape as
    // `team.memberCount` — an unprovisioned column better-auth writes on the
    // failure path, so a wrong 2FA code 500'd instead of being counted.
    failed_verification_count: Field.number({
      label: 'Failed Verification Count',
      required: false,
      defaultValue: 0,
      readonly: true,
      description: 'Consecutive failed 2FA verifications; reset on success. Maintained by better-auth.',
    }),

    locked_until: Field.datetime({
      label: 'Locked Until',
      required: false,
      readonly: true,
      description: 'Set when failed 2FA verifications cross the lockout threshold. Maintained by better-auth.',
    }),
  },
  
  indexes: [
    { fields: ['user_id'], unique: 'global' },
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
