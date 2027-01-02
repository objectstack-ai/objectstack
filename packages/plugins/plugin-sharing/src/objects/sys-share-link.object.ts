// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_share_link — Capability-Token Public Share Links
 *
 * Each row authorises read (or write) access to ONE record of ONE
 * object via an opaque URL-safe token. Complements `sys_record_share`,
 * which models principal-based grants (share with a specific user /
 * team / role). A single record may have rows in both tables; the
 * union determines effective access.
 *
 * Lifecycle:
 *
 *   1. `IShareLinkService.createLink` validates the request against the
 *      target object's `publicSharing` whitelist and inserts a row.
 *      Token is a 24-char URL-safe random string.
 *
 *   2. `IShareLinkService.resolveToken` (called from the public
 *      `/api/v1/share-links/:token` middleware on every request)
 *      verifies the row is not revoked / not expired, applies audience
 *      / password gates, increments `use_count` + `last_used_at`, and
 *      returns the effective redaction set.
 *
 *   3. `IShareLinkService.revokeLink` stamps `revoked_at`. Rows are
 *      preserved for audit; resolveToken returns null after revocation.
 *
 * Conventions:
 *  - `object_name` is the short object name (`account`, `ai_conversation`, …)
 *  - `record_id` is the primary key of the target record within object_name
 *  - `audience` mirrors `ShareLinkAudience` in spec/contracts; the
 *    middleware enforces additional gating per audience
 *  - `redact_fields` overlays on top of the schema-default redaction
 *    set declared on `object.publicSharing.redactFields`
 *
 * managedBy: 'engine-owned' — admins inspect via the audit grid but all
 * writes flow through `IShareLinkService` so the per-object opt-in,
 * expiry caps, and audit hooks fire.
 *
 * @namespace sys
 */
export const SysShareLink = ObjectSchema.create({
  name: 'sys_share_link',
  label: 'Share Link',
  pluralLabel: 'Share Links',
  icon: 'link-2',
  isSystem: true,
  managedBy: 'engine-owned',
  description: 'Opaque capability token granting access to a single record. Notion/Figma-style public link sharing.',
  // [#24611] The record title is the link's own label, the free text its
  // creator gave it. Declared rather than left to the registry's designation,
  // which derives the same field today. The retired `titleFormat` template that
  // titled a link created without a label (what it grants and to whom) is gone
  // (refused at save and by `os validate`). The title never names the shared
  // record's object; the Details tab's pointer card names it by its label.
  nameField: 'label',
  // Neither half of the pointer pair is listed, as on `sys_record_share`: the
  // strip would draw the type half as an API name and the id half as a raw id,
  // and would hide `record_id` from the Details tab, where it draws as the
  // labelled pointer card (`sharing-pointer-pairs.test.ts`).
  highlightFields: ['permission', 'audience', 'expires_at', 'revoked_at'],

  // Lists name the target as `sys_record_share`'s do: the id half alone, the
  // type half fetched for its cell without a column (`sharing-pointer-pairs.test.ts`).
  listViews: {
    active_links: {
      type: 'grid',
      name: 'active_links',
      label: 'Active',
      data: { provider: 'object', object: 'sys_share_link' },
      columns: ['record_id', 'permission', 'audience', 'expires_at', 'use_count', 'last_used_at'],
      filter: [{ field: 'revoked_at', operator: 'is_null' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 100 },
    },
    by_me: {
      type: 'grid',
      name: 'by_me',
      label: 'Created by Me',
      data: { provider: 'object', object: 'sys_share_link' },
      columns: ['record_id', 'permission', 'audience', 'expires_at', 'revoked_at'],
      filter: [{ field: 'created_by', operator: 'equals', value: '{current_user_id}' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 100 },
    },
    revoked: {
      type: 'grid',
      name: 'revoked',
      label: 'Revoked',
      data: { provider: 'object', object: 'sys_share_link' },
      columns: ['record_id', 'revoked_at', 'created_by'],
      filter: [{ field: 'revoked_at', operator: 'is_not_null' }],
      sort: [{ field: 'revoked_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
    all_links: {
      type: 'grid',
      name: 'all_links',
      label: 'All',
      data: { provider: 'object', object: 'sys_share_link' },
      columns: ['record_id', 'permission', 'audience', 'expires_at', 'revoked_at', 'created_at'],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 200 },
    },
  },

  fields: {
    id: Field.text({
      label: 'Link ID',
      required: true,
      readonly: true,
      group: 'System',
    }),

    // ── Token (the secret) ───────────────────────────────────────
    //
    // [#21197] `internal: true` on this object's two credential columns: the
    // capability token below and `password_hash` further down. The generic
    // data path's get/list doors and the compliance ledger's CRUD mirror both
    // honour the flag, so neither column leaves through them. Storage, the
    // unique index and the `where: { token }` lookup are untouched. This
    // plugin's own routes read both back through the engine's privileged
    // accessor (`readShareLinkInternalColumn` in `share-link-service.ts`):
    // redemption verifies the password against the recovered hash, and the
    // creator's own link list gets its tokens back to build each URL.
    token: Field.text({
      label: 'Token',
      required: true,
      internal: true,
      maxLength: 64,
      description: 'Opaque URL-safe random token (≥ 22 chars). The only secret in this row.',
      group: 'Token',
    }),

    // ── Target ───────────────────────────────────────────────────
    object_name: Field.text({
      label: 'Object',
      required: true,
      maxLength: 100,
      description: 'The object the shared record belongs to.',
      group: 'Target',
    }),

    record_id: Field.text({
      label: 'Record',
      required: true,
      maxLength: 100,
      description: 'ID of the shared record. Its object is the one named in Object.',
      // [#11386] The id half of this object's pointer pair (ADR-0052 §5),
      // adopting the #11339 carrier. VERIFIED for THIS object separately from
      // its `sys_record_share` sibling, because the consuming code path is a
      // different one: `share-link-routes.ts` calls
      // `engine.find(link.object_name, …)` with `record_id` as the address,
      // and `share-link-service.ts` resolves a token through a FAIL-CLOSED
      // existence gate — `if (!(await this.recordStillExists(row.object_name,
      // row.record_id))) return null`.
      //
      // That gate is what makes the declaration worth more here than
      // anywhere else in this family: a seeded link whose `record_id` stayed a
      // verbatim natural key was a permanently DEAD token, and dead in the
      // most misleading way available — the gate deliberately returns the same
      // `null` as revoked/expired (so the endpoint leaks nothing), so the
      // failure is silent at seed time and indistinguishable from a
      // revocation at use time. Declared, the seed is refused loudly instead.
      group: 'Target',
      //
      // ⚠️ ORDERING CONSTRAINT — this id half is `required: true`, and that
      // makes it ORDER-DEPENDENT in seeds even though a pointer pair
      // contributes no static ordering edge (commit 1cba33f16, measured against the real
      // engine in `packages/objectql/src/engine-seed-required-deferral.test.ts`):
      // the seed loader defers an unresolvable reference by DELETING the column
      // from the pass-1 insert, required-validation rejects that row, and pass 2
      // is then left with no row to back-fill. So the pass-2 healing that makes
      // an OPTIONAL id half order-independent (`sys_audit_log`) does not reach
      // this one. ⇒ SEED THE TARGET DATASET FIRST. The failure if you do not is
      // loud in three places — a write error naming this column, a
      // dropped-deferral error, and `success: false` — and since commit 1cba33f16 the
      // loader also WARNS at load time, before the engine rejects the row.
      referenceVia: 'object_name',
    }),

    // ── Access Policy ────────────────────────────────────────────
    permission: Field.select(
      [
        { label: 'View',    value: 'view' },
        { label: 'Comment', value: 'comment' },
        { label: 'Edit',    value: 'edit' },
      ],
      {
        label: 'Permission',
        required: true,
        defaultValue: 'view',
        description: 'What the link holder can do with the record',
        group: 'Access Policy',
      },
    ),

    audience: Field.select(
      [
        { label: 'Public (indexable)', value: 'public' },
        { label: 'Anyone with the link', value: 'link_only' },
        { label: 'Signed-in users', value: 'signed_in' },
        { label: 'Specific emails', value: 'email' },
      ],
      {
        label: 'Audience',
        required: true,
        defaultValue: 'link_only',
        description: 'Gating layer applied on top of the token check',
        group: 'Access Policy',
      },
    ),

    expires_at: Field.datetime({
      label: 'Expires At',
      description: 'From this time on, the link no longer works. Empty means it does not expire.',
      group: 'Access Policy',
    }),

    email_allowlist: Field.json({
      label: 'Email Allowlist',
      description: 'Only for the “Specific emails” audience: the addresses this link works for.',
      group: 'Access Policy',
    }),

    // [#21197] `internal: true` — see the note on `token` above.
    password_hash: Field.text({
      label: 'Password Hash',
      internal: true,
      maxLength: 256,
      description: 'Argon2/bcrypt hash. When set, the UI prompts for a password before rendering.',
      group: 'Access Policy',
    }),

    redact_fields: Field.json({
      label: 'Per-Link Redactions',
      description: 'Extra fields stripped from the response, on top of the object-default set',
      group: 'Access Policy',
    }),

    label: Field.text({
      label: 'Label',
      maxLength: 200,
      description: 'Free-text shown in the share dialog (e.g. "ACME Q3 contract")',
      group: 'Metadata',
    }),

    // ── Lifecycle ────────────────────────────────────────────────
    revoked_at: Field.datetime({
      label: 'Revoked At',
      readonly: true,
      description: 'When set, the link is permanently disabled',
      group: 'Lifecycle',
    }),

    created_by: Field.lookup('sys_user', {
      label: 'Created By',
      readonly: true,
      description: 'Issuer of the link',
      group: 'Lifecycle',
    }),

    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'Lifecycle',
    }),

    last_used_at: Field.datetime({
      label: 'Last Used At',
      readonly: true,
      description: 'When the shared content was last viewed through this link. Empty if the link was never used.',
      group: 'Lifecycle',
    }),

    use_count: Field.number({
      label: 'Use Count',
      defaultValue: 0,
      readonly: true,
      description: 'How many times the shared content was viewed through this link.',
      group: 'Lifecycle',
    }),
  },

  indexes: [
    // Hot path: resolveToken — one row lookup per public request.
    { fields: ['token'], unique: 'global' },
    // Management UI: "all links for this record".
    { fields: ['object_name', 'record_id'] },
    // "Active links I issued".
    { fields: ['created_by', 'revoked_at'] },
    // Reaper for expired rows (background sweep).
    { fields: ['expires_at'] },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: true,
    // The /api/v1/share-links endpoints are the authoritative surface;
    // the generic data API is exposed read-only for the admin grid.
    apiMethods: ['get', 'list'],
    clone: false,
  },
});
