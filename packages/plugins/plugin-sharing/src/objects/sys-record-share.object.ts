// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_record_share — Per-Record Sharing Grant
 *
 * Bridges the ownership-only baseline established by `object.sharingModel`
 * with the real-world need to delegate access to a single record. Each
 * row says: "principal P has access level L on (object O, record R),
 * because of source S (manual grant or rule)."
 *
 * Enforcement lives in `@objectstack/plugin-sharing`:
 *   - For objects with `sharingModel: 'private'`, the engine middleware
 *     AND-s `{$or:[{owner_id:userId},{id:{$in:SharedRecordIds.read(object,userId)}}]}`
 *     into every `find` against that object: the share-grant leaf
 *     (ADR-0155), which the driver evaluates as a semi-join on this table,
 *     so every grant counts and none is read into memory.
 *   - For objects with `sharingModel: 'private' | 'read'`, the same
 *     middleware enforces edit/delete by checking ownership OR a share
 *     row with `access_level in ('edit','full')`. `full` is no longer
 *     authorable (#3865 — it never granted more than `edit`); the gates
 *     keep matching it so not-yet-normalised rows stay honoured.
 *
 * Conventions:
 *  - `object_name` is the short object name (e.g. `account`, `lead`).
 *  - `recipient_type` mirrors `RecordShareRecipientType` from
 *    `@objectstack/spec/contracts`. The gates read `user` rows, and a
 *    rule's rows for the two business-unit words (ADR-0170);
 *    `group`/`position` are persisted for forward-compatibility.
 *  - `source = 'manual'` rows are created by a user via the REST
 *    `POST /data/:object/:id/shares` endpoint. `source = 'rule'` rows
 *    are materialised by the sharing-rule evaluator (future); the
 *    `source_id` lets the evaluator reconcile stale grants.
 *
 * @namespace sys
 */
export const SysRecordShare = ObjectSchema.create({
  name: 'sys_record_share',
  label: 'Record Share',
  pluralLabel: 'Sharing Details',
  icon: 'share',
  color: 'purple',
  isSystem: true,
  managedBy: 'engine-owned',
  // Each row widens one record beyond the object's sharing model (its OWD
  // baseline) for one recipient; the sentence below is what Setup shows.
  description:
    'Which records are shared beyond their owner, and with whom, one row per grant. ' +
    'View only: sharing a record or a sharing rule creates the rows.',
  // [#24611] The record title is the recipient, the principal the grant is
  // for. Declared, because the registry's designate-only pass otherwise
  // derives `object_name` (the first `*_name` text field), and a record share's
  // page H1 read the shared record's object API name. The shared record itself
  // is named on the record page by the Details tab's pointer card, which heads
  // it with its object's label. No `titleFormat`: a declared, required pointer
  // outranks it on every title reader, so it would only be dead text.
  nameField: 'recipient_id',
  // Neither half of the `record_id` / `object_name` pointer pair is listed. A
  // highlight strip (on a page that places one; the default record page draws
  // none) draws a listed field as its stored text, so the type half read as an
  // API name and the id half as a raw id; the Details tab is where
  // `record_id` draws as the labelled pointer card
  // (`sharing-pointer-pairs.test.ts`).
  // [#39706] `source_id` follows `source`: a phone-width list draws each row
  // as a card of these fields, and its `sharing-rule-ref` face names the rule
  // behind a rule grant there too, as the Granted Via column does on a desktop.
  highlightFields: ['recipient_id', 'access_level', 'source', 'source_id'],

  // A list names the shared record with the pointer's id half, `record_id`:
  // the console draws it as the target record and fetches the type half
  // `object_name` for that cell without a column (objectui#13036). A view may
  // also show the type half as its own Object column, because `object_name`
  // declares the `object-ref` face: the cell draws the object's icon and label,
  // never the stored API name, so a row says which object it is about in
  // words. No view groups on the type half, since a group header draws the
  // stored API name as text (`sharing-pointer-pairs.test.ts`).
  listViews: {
    // [#21972] Declared FIRST on purpose: a route that names no view opens the
    // first declared list view, so a caller-scoped view (`granted_to_me`,
    // `granted_by_me`) is never first. Setup's `nav_record_shares` names this
    // view.
    all_shares: {
      type: 'grid',
      name: 'all_shares',
      label: 'All',
      data: { provider: 'object', object: 'sys_record_share' },
      // [#39706] `source_id` beside `source`: on a rule grant it names the
      // rule (its `sharing-rule-ref` face), so the list says WHICH rule.
      columns: ['record_id', 'object_name', 'recipient_type', 'recipient_id', 'access_level', 'source', 'source_id', 'created_at'],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 100 },
      emptyState: {
        title: 'No shared records yet',
        message:
          'Rows appear when someone shares a record or a sharing rule applies. ' +
          'Come here to see who a record is shared with, and through what.',
      },
    },
    granted_to_me: {
      type: 'grid',
      name: 'granted_to_me',
      label: 'Granted to Me',
      data: { provider: 'object', object: 'sys_record_share' },
      // [ADR-0170 D4] What reaches the reader, by name or through one of their
      // business units: the server answers their own id here with both
      // (`own-share-read.ts`). So no recipient type is named, and the recipient
      // columns say which of the two a row is.
      columns: ['record_id', 'access_level', 'recipient_type', 'recipient_id', 'source', 'granted_by', 'created_at'],
      filter: [
        { field: 'recipient_id', operator: 'equals', value: '{current_user_id}' },
      ],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
    granted_by_me: {
      type: 'grid',
      name: 'granted_by_me',
      label: 'Granted by Me',
      data: { provider: 'object', object: 'sys_record_share' },
      columns: ['record_id', 'recipient_id', 'access_level', 'source', 'created_at'],
      filter: [
        { field: 'granted_by', operator: 'equals', value: '{current_user_id}' },
      ],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
    by_object: {
      type: 'grid',
      name: 'by_object',
      label: 'By Object',
      data: { provider: 'object', object: 'sys_record_share' },
      columns: ['object_name', 'record_id', 'recipient_id', 'access_level', 'source', 'created_at'],
      // [#24611] Ordered by the shared record's object, not grouped on it: a
      // group header draws `object_name` as its stored API name, and no column
      // stores the object's label, so no grouping key could carry it. The
      // Object column comes first and draws each object's icon and label (its
      // `object-ref` face); the sort keeps one object's grants together, the
      // shape `sys_sharing_rule.by_object` ships.
      sort: [{ field: 'object_name', order: 'asc' }, { field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 100 },
    },
    manual_grants: {
      type: 'grid',
      name: 'manual_grants',
      label: 'Manual Grants',
      data: { provider: 'object', object: 'sys_record_share' },
      columns: ['record_id', 'recipient_id', 'access_level', 'granted_by', 'reason', 'created_at'],
      filter: [{ field: 'source', operator: 'equals', value: 'manual' }],
      sort: [{ field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
    rule_grants: {
      type: 'grid',
      name: 'rule_grants',
      label: 'Rule Grants',
      data: { provider: 'object', object: 'sys_record_share' },
      columns: ['record_id', 'recipient_id', 'access_level', 'source_id', 'created_at'],
      filter: [{ field: 'source', operator: 'in', value: ['rule', 'team', 'inherited'] }],
      sort: [{ field: 'source_id', order: 'asc' }, { field: 'created_at', order: 'desc' }],
      pagination: { pageSize: 50 },
    },
  },

  fields: {
    id: Field.text({
      label: 'Share ID',
      required: true,
      readonly: true,
      group: 'System',
    }),

    // ── Target (which record is being shared) ────────────────────
    object_name: Field.text({
      label: 'Object',
      required: true,
      maxLength: 100,
      description: 'Short object name of the shared record',
      // [#39439] Drawn as the object it names: the console's `object-ref`
      // face draws the object's icon and label in a list cell, the declaration
      // `sys_assignment_rule`, `sys_webhook` and `sys_notification` carry on
      // their own object-name text fields. A display hint only: the column
      // stays this text column, and no form draws the picker as an editor,
      // since the object is engine-owned and its data API is read-only.
      widget: 'object-ref',
      group: 'Target',
    }),

    record_id: Field.text({
      label: 'Record',
      required: true,
      maxLength: 100,
      description: 'ID of the shared record. Its object is the one named in Object.',
      // [#11386] The id half of this object's pointer pair (ADR-0052 §5),
      // adopting the #11339 carrier. VERIFIED for THIS object: the pair is
      // dereferenced as a real record address, not stored as a label —
      // `record-orphan-cleanup.ts` states the invariant for both tables in
      // this package ("record gone ⇒ the row cannot describe any access at
      // all") and sweeps rows by asking, per row, whether `(object_name,
      // record_id)` still exists; `sharing-service.ts` writes it from
      // `input.object` / `input.recordId` and gates management on the same
      // pair.
      //
      // Consequence of declaring, and why it matters MORE on a grant table
      // than on a log: an unresolved verbatim `record_id` did not merely fail
      // to display. It named no live record, so it enforced no access while
      // showing on Setup → Record Shares as though it did — and the orphan
      // sweep then DELETED the row for describing a record that does not
      // exist. Loud seed-time refusal replaces a grant that silently meant
      // nothing and then silently disappeared.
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

    // ── Recipient (who receives access) ──────────────────────────
    recipient_type: Field.select(
      // `guest` was removed (ADR-0138 D8): a share to the anonymous principal
      // was declared here and honoured nowhere — `grant()` refused it and no
      // gate reads such a row — since guest access flows through the guest
      // position and share links only (ADR-0090 D11). Held equal to
      // `RecordShareRecipientType` in `@objectstack/spec/contracts`.
      // Labelled options, rendered alike on `sys_sharing_rule`.
      {
        options: [
          { value: 'user', label: 'User' },
          { value: 'group', label: 'Group' },
          { value: 'position', label: 'Position' },
          { value: 'unit_and_subordinates', label: 'Business unit and subordinates' },
          // [ADR-0170 D1] That unit alone.
          { value: 'business_unit', label: 'Business unit' },
        ],
        label: 'Recipient Type',
        required: true,
        defaultValue: 'user',
        description: 'Kind of principal that holds the grant',
        group: 'Recipient',
      },
    ),

    recipient_id: Field.text({
      label: 'Recipient',
      required: true,
      maxLength: 100,
      description: 'ID of the user, group, position or business unit that receives access',
      group: 'Recipient',
      // [#24701] Drawn as the recipient it names, not as the stored id: the
      // console's `recipient-picker` face (objectui#12613) reads the kind from
      // the row's `recipient_type` and names the id by that kind's directory
      // (a `user` id by an exact-id `sys_user` read). It is the declaration
      // `sys_sharing_rule.recipient_id` carries, less `object_name`: the face
      // reads that sibling only for the `field` recipient kind, which this
      // object's `recipient_type` does not offer, and `grant()` writes `user`
      // alone (ADR-0111 D7).
      //
      // A display hint only. The column stays this text column, and no form
      // ever draws the picker as an editor: the object is engine-owned and its
      // data API is read-only (`enable.apiMethods` below), so `grant()` stays
      // the one writer of a recipient. A list that does not fetch
      // `recipient_type` gives the face no kind, and the cell draws the stored
      // id as before (`sys-record-share.recipient-face.test.ts`).
      widget: 'recipient-picker',
      dependsOn: ['recipient_type'],
    }),

    access_level: Field.select(
      // `full` ("Full Access — transfer/share/delete") was removed: no code
      // path granted any of those verbs because of it — the read and write
      // gates matched `access_level in ('edit','full')`, making it identical to
      // `edit` while claiming more (ADR-0078 declared-but-unenforced; #3865).
      // Rows persisted with `full` are normalised to `edit` (grant-time + boot
      // backfill) and stay honoured by the gates until they are.
      {
        options: [
          { value: 'read', label: 'Read' },
          { value: 'edit', label: 'Read and edit' },
        ],
        label: 'Access Level',
        required: true,
        defaultValue: 'read',
        description: 'What the recipient can do — read, or read and edit',
        group: 'Recipient',
      },
    ),

    // ── Provenance ───────────────────────────────────────────────
    source: Field.select(
      ['manual', 'rule', 'team', 'inherited'],
      {
        label: 'Source',
        required: true,
        defaultValue: 'manual',
        description: 'Why this grant exists — used by the rule evaluator to reconcile',
        group: 'Provenance',
      },
    ),

    source_id: Field.text({
      label: 'Granted Via',
      required: false,
      maxLength: 200,
      description: 'The sharing rule or team this access comes from. Empty when someone shared the record by hand.',
      group: 'Provenance',
      // [#39706] Drawn as the rule it names on a rule grant: the console's
      // `sharing-rule-ref` face reads a DECLARED rule by name (it has no row)
      // and an organization's rule by its `sys_sharing_rule` row id, and draws
      // the rule's label; a rule neither holds draws as deleted, in words. A
      // display hint only: the column stays this text column (no pointer pair,
      // `sharing-pointer-pairs.test.ts`; no stored label copy, a second source
      // of truth), and a row whose `source` is not `rule` draws the text.
      // The face reads the row's `source`, so a list fetches it even where no
      // Source column is shown (`rule_grants`), as `recipient_id` declares
      // `recipient_type`.
      widget: 'sharing-rule-ref',
      dependsOn: ['source'],
    }),

    granted_by: Field.lookup('sys_user', {
      label: 'Granted By',
      required: false,
      description: 'User that created the grant (manual only)',
      group: 'Provenance',
    }),

    reason: Field.text({
      label: 'Reason',
      required: false,
      maxLength: 500,
      description: 'Optional free-text explanation surfaced to the recipient',
      group: 'Provenance',
    }),

    // One grant is one row: a hash of what identifies the grant, unique below
    // (`share-grant-row.ts`). The sharing service alone writes it. `internal`:
    // no read answers it. A row stored before the column existed has none, and
    // the index leaves such rows apart on every driver.
    grant_key: Field.text({
      label: 'Grant Key',
      required: false,
      readonly: true,
      hidden: true,
      internal: true,
      maxLength: 64,
      description: 'Identifies the grant, so that it is stored once. Written by the sharing service.',
      group: 'System',
    }),

    // ── Lifecycle ────────────────────────────────────────────────
    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),

    updated_at: Field.datetime({
      label: 'Updated At',
      required: false,
      group: 'System',
    }),
  },

  indexes: [
    // Hot path: "all records visible to user U on object O" — the
    // share-grant leaf's semi-join (ADR-0155) reads (object_name,
    // recipient_type, recipient_id) inside every sharing-scoped statement.
    { fields: ['object_name', 'recipient_type', 'recipient_id'] },
    // "all grants on this record" — used by the share-management UI
    // and by canEdit() to look up explicit grants.
    { fields: ['object_name', 'record_id'] },
    // Reconciliation key for rule-driven shares.
    { fields: ['source', 'source_id'] },
    // Which kind of recipient a rule has rows for, from the index alone: what
    // `unit-row-upgrade.ts` asks every few minutes, however many grants there are.
    { fields: ['source', 'source_id', 'recipient_type'] },
    // One row per grant, installation-wide: a record belongs to one organization.
    { fields: ['grant_key'], unique: 'global' },
  ],

  enable: {
    // [ADR-0103] Engine-owned: materialized only by the sharing engine
    // (SYSTEM_CTX), never via the generic data API. Reads stay open.
    apiMethods: ['get', 'list'],
  },
});
