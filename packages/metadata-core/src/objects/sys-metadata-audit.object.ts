// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_metadata_audit — Metadata Protection Audit Log
 *
 * Append-only audit trail for every metadata write **decision** — both
 * allowed writes and refused ones. Introduced in ADR-0010 Phase 1 as
 * the compliance surface for the new `_lock` enforcement: every PUT /
 * publish / rollback / delete that targets `sys_metadata` writes one
 * row here describing the outcome and the lock state that produced it.
 *
 * Distinct from `sys_metadata_history`:
 *  - `sys_metadata_history` records the **body** of every successful
 *    write (full JSON snapshot + checksum). Used for rollback,
 *    diff, and history() reads.
 *  - `sys_metadata_audit` records the **decision** (who tried what,
 *    what code was emitted, was a lock involved). Refused writes
 *    never reach history; they DO reach audit.
 *
 * Designed as the smallest possible row that satisfies the four
 * compliance questions of metadata governance:
 *  1. Who tried to change what?         → actor + type + name
 *  2. When?                             → occurred_at
 *  3. What outcome?                     → outcome + code
 *  4. Was an override involved?         → lock_overridden + lock_state
 *
 * Indexed on `(occurred_at)` for the environment timeline query and
 * `(type, name, occurred_at)` for the per-item history tab
 * Studio surfaces on the editor page.
 */
export const SysMetadataAuditObject = ObjectSchema.create({
  name: 'sys_metadata_audit',
  label: 'Metadata Audit',
  pluralLabel: 'Metadata Audit',
  icon: 'shield-check',
  isSystem: true,
  managedBy: 'append-only',
  // ADR-0057: compliance ledger for metadata changes — hot 365d, then
  // archive-then-delete. Without an 'archive' datasource rows are retained
  // forever (the Reaper never hot-deletes archive-declared objects).
  lifecycle: {
    class: 'audit',
    retention: { maxAge: '365d' },
    archive: { after: '365d', to: 'archive' },
  },
  // ADR-0010 — the reference lives in the docblock above, not in the copy.
  description: 'Append-only audit trail of metadata write decisions.',

  fields: {
    /** Primary Key (UUID) */
    id: Field.text({
      label: 'ID',
      required: true,
      readonly: true,
    }),

    /** When the decision was made (ISO-8601 UTC). */
    occurred_at: Field.datetime({
      label: 'Occurred At',
      required: true,
      readonly: true,
    }),

    /** Acting principal (user id, system id, or 'system'). */
    actor: Field.text({
      label: 'Actor',
      required: true,
      readonly: true,
      maxLength: 255,
      description: 'Acting principal — user id, system id, or "system".',
    }),

    /** Code path that produced the decision (e.g. `protocol.saveMetaItem`). */
    source: Field.text({
      label: 'Source',
      required: false,
      readonly: true,
      maxLength: 128,
    }),

    /**
     * Metadata type (singular, e.g. `app`, `object`, `view`).
     *
     * [#8908] "Singular" is now ENFORCED at the writer rather than repaired by
     * it. `recordMetadataAudit` used to fold its caller's spelling through the
     * manifest-collection map — which omits the types that are not stack
     * collections, so the trail came out canonical for the 29 types that never
     * needed it and non-canonical for the handful that did. It now REFUSES a
     * non-canonical `type` (`AUDIT_TYPE_NOT_CANONICAL`) and each call site folds
     * at its own boundary. This column is therefore readable through
     * `GET /meta/:type/:name/audit`, whose `:type` segment is folded at the
     * `/meta` door — which a row filed under a plural spelling was not.
     */
    type: Field.text({
      label: 'Metadata Type',
      required: true,
      readonly: true,
      searchable: true,
      maxLength: 100,
    }),

    /** Item machine name. */
    name: Field.text({
      label: 'Name',
      required: true,
      readonly: true,
      searchable: true,
      maxLength: 255,
    }),

    /**
     * [#44363, ruling A 8095983439] The package of the item the decision
     * concerned, as `sys_metadata_history.package_id` names it: the package,
     * or the environment's mark (`sys_metadata`) for the package-less row.
     * NULL means "not known", never the environment:
     *  - every row written before a writer recorded this column (not
     *    back-filled, ruling 7517889498);
     *  - a refusal of a write that named no package, recorded before the
     *    item's package was resolved: the refusal door's rows and the lock
     *    gate's `item_locked` rows, and a delete's conflict found that early;
     *  - a draft save that named no package while its caller read the parent
     *    version itself (an in-process caller): the read that resolves the
     *    package is skipped, on the allowed row and on the conflict row;
     *  - a write that named the empty string, which is no package id (a
     *    refusal of one may hold the empty string itself: read it as NULL).
     * A NULL row is never attributed to one of two packages by guessing.
     */
    package_id: Field.text({
      label: 'Package ID',
      required: false,
      readonly: true,
      maxLength: 255,
    }),

    /** Operation kind. */
    operation: Field.select(['save', 'publish', 'rollback', 'delete', 'reset'], {
      label: 'Operation',
      required: true,
      readonly: true,
    }),

    /** Decision outcome — allowed, denied (refused), or forced (bypassed via override). */
    outcome: Field.select(['allowed', 'denied', 'forced'], {
      label: 'Outcome',
      required: true,
      readonly: true,
    }),

    /**
     * Machine-readable code for the decision:
     *  - on `allowed`: `'ok'`
     *  - on `denied`: `'not_overridable'` | `'not_creatable'` |
     *    `'item_locked'` | `'invalid_metadata'` | `'destructive_change'` |
     *    `'metadata_conflict'` | `'batch_aborted'` | `'namespace_prefix'` |
     *    `'namespace_conflict'` | `'stored_type_not_canonical'`
     *  - on `forced`: `'lock_override'` (Phase 3)
     *
     * `stored_type_not_canonical` (#8908) is the second PRE-FLIGHT refusal, and
     * the reason this list is worth reading beside `type` below: a package draft
     * stored under a non-canonical metadata type (`fields`, `seeds`,
     * `external_catalogs`, `externalCatalogs`, `translations`,
     * `email_templates` — pre-#7894 second-namespace residue) is refused before
     * anything is promoted, because publishing it would mint an ACTIVE row in a
     * namespace no registry read and no compliance query on the canonical type
     * can see. ⚠️ The row it leaves here is keyed on the CANONICAL type, with
     * the stored spelling in `note` — see `type` below.
     *
     * `namespace_prefix` (#8595) is a PRE-FLIGHT refusal of a package publish —
     * the ADR-0028 namespace rule rejecting an object draft's name before
     * anything is promoted. It is the one refusal class on that route that
     * carries the violated rule in `code` rather than a fixed value, and the
     * distinction is not arbitrary: `batch_aborted`'s cause is whatever the
     * error catalog threw (open set — see below), while the pre-flight codes
     * are minted by the publish path itself (closed set, enumerated in
     * `PreflightViolationCode` in `metadata-protocol`, whose `Record<>` map
     * fails to compile if a new gate arrives without a spelling declared here).
     * One row per violation, each keyed on the offending draft's own
     * `(type, name)` — a pre-flight refusal names N items and no single causal
     * one, so a batch-level row would have to invent an identity.
     *
     * `namespace_conflict` (ADR-0150 D6) is the third PRE-FLIGHT refusal: an
     * object draft whose name equals a namespace an installed package declares
     * (a namespace never equals an object name), or is its own package's
     * `NS_custom` (the namespace the ADR-0146 paired package takes). Same
     * shape as `namespace_prefix`: one row per offending draft.
     *
     * `batch_aborted` (#8400) is the batch publish's own refusal value:
     * `publishPackageDrafts` promotes a whole package inside ONE transaction,
     * so its refusal is "the batch rolled back and nothing landed" rather than
     * any one item's verdict, and the causal code rides in `note`. It is ONE
     * fixed value on purpose — lower-casing whatever `error.code` happened to
     * abort the batch would turn this closed set into an open one that grows
     * silently with the error catalog.
     *
     * Deliberately lowercase, and deliberately NOT the `error.code` vocabulary
     * (ADR-0112) even though the denial values are spelled the same as the
     * codes the protocol throws. This column is persisted audit history: rows
     * written before ADR-0112 carry these spellings forever, and the field also
     * holds outcomes that are not errors at all (`ok`, `lock_override`). Making
     * it follow the error catalog would mean either a data migration or a
     * column with two vocabularies mixed by write date. Leave it as its own
     * closed set; the protocol's thrown `code` is SCREAMING and the two
     * intentionally diverge.
     */
    code: Field.text({
      label: 'Code',
      required: true,
      readonly: true,
      maxLength: 64,
    }),

    /**
     * Lock state observed at the time of the decision (`none` if the
     * item carried no `_lock`). Captured even on `allowed` rows so
     * later compliance queries can see "what was the lock state when
     * this write succeeded".
     *
     * A text column, not a select: the writer stores the `MetadataLock`
     * spelling as is (`none` | `no-overlay` | `no-delete` | `full`), and a
     * select option value is a system identifier, which holds no hyphen. The
     * `Field.select([...])` shorthand used to strip the hyphen, declaring
     * `nooverlay` / `nodelete` — values no row ever held (#25013). Like `code`
     * above, the closed set lives with its writer (`MetadataLockSchema`).
     * `maxLength: 255` is the `varchar(255)` the select column was created
     * as, so an existing database reports no drift: measured with
     * `diffManagedTable` on postgres / mysql / sqlite, no `maxLength` reads as a
     * varchar → text type change and a narrower one as a destructive narrowing.
     */
    lock_state: Field.text({
      label: 'Lock State',
      required: false,
      readonly: true,
      maxLength: 255,
    }),

    /** True when the write succeeded by bypassing a lock (Phase 3). */
    lock_overridden: Field.boolean({
      label: 'Lock Overridden',
      required: false,
      readonly: true,
    }),

    /** Optional request correlation id for tracing. */
    request_id: Field.text({
      label: 'Request ID',
      required: false,
      readonly: true,
      maxLength: 128,
    }),

    /** Optional free-form context (e.g. brief diff summary). */
    note: Field.textarea({
      label: 'Note',
      required: false,
      readonly: true,
    }),
  },

  // [ADR-0131 D6/D7, C7b] Tenant-less, like the overlays it records: the
  // declared organization column is retired (ADR-0087 semantic entry
  // 18.sys-metadata-audit-organization-column-retired), and `systemFields.tenant: false`
  // keeps the engine from injecting one back. The v18 ceremony
  // (`os migrate organization-ownership --apply`) drops the physical column.
  systemFields: { tenant: false },
  // [ADR-0131 D7, the #22107 precedent] With no organization column there is
  // no tenant wall, and a walled deployment's `organization_admin` holds a
  // `'*'` grant — so without an object-level gate the generic data door would
  // serve every organization's rows of this table (the metadata-protection trail: actors, refused-write notes). D7 governs it by
  // object permission: `studio.access`, platform-scoped (no tenant
  // administrator holds it by role) and admitted by every door that serves
  // this table's trail (`/meta/:type/:name/history`, `/audit` and `/diff` admit
  // it beside `manage_metadata`; `/packages/:id/commits` admits it alone).
  // `requiredPermissions` is an AND-gate, so it names the one capability all
  // of those doors admit — and not `setup.access`, which organization admins
  // DO hold (plugin-security's `PLATFORM_ADMIN_ONLY_CAPABILITIES` excludes it
  // on purpose). [#23546] None of those doors admits `setup.access` either, so
  // the data door and the trail doors refuse an organization admin alike.
  // Platform code reads under the system context, which the gate does not stop.
  requiredPermissions: ['studio.access'],

  indexes: [
    { fields: ['occurred_at'] },
    { fields: ['type', 'name', 'occurred_at'] },
    { fields: ['actor', 'occurred_at'] },
    { fields: ['outcome'] },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: false,
    apiEnabled: true,
    apiMethods: ['get', 'list'],
  },
});
