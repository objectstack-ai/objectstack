// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field, SYS_ACTIVITY_BUILTIN_TYPES } from '@objectstack/spec/data';
import { SysMigration, SysMigrationJournal } from '@objectstack/platform-objects/system';
import * as IdentityObjects from '@objectstack/platform-objects/identity';
import { SystemObjectName } from '@objectstack/spec/system';

/** Every object the identity domain declares (users, members, organizations, sessions, keys, SCIM, …). */
const IDENTITY_OBJECT_NAMES: readonly string[] = (Object.values(IdentityObjects) as unknown[])
  .filter((value): value is { name: string; fields: object } =>
    !!value && typeof value === 'object' && typeof (value as { name?: unknown }).name === 'string'
    && typeof (value as { fields?: unknown }).fields === 'object')
  .map((object) => object.name)
  .sort();

/**
 * The platform objects whose rows the default `recent` view leaves out, even
 * when a person's session wrote them:
 *
 *  - the metadata store (published items, drafts, history, commits, the
 *    store's own audit): publishing in Studio writes these under the
 *    publisher's name;
 *  - the data-migration ledger;
 *  - the identity domain, every object `@objectstack/platform-objects/identity`
 *    declares. Measured on a fresh boot, all under a person's own id: every
 *    sign-in stamps `last_login_at` / `last_login_ip` on `sys_user`; the
 *    token-signing key in `sys_jwks` is minted under the first sign-in's
 *    session; adding a person writes a `sys_user` and a `sys_member` row, which
 *    that person can then read. The only column that tells a sign-in stamp from
 *    a profile edit is `changed_fields`, which a filter may not name for every
 *    reader (`parent-field-query-guard.ts`), so the cut is by object.
 *
 * Their writes are mirrored like any other object's, and those rows stay
 * stored and readable: the `all` view below lists them, and each one was
 * written with a compliance row for `sys_audit_log`, which the database may
 * have refused.
 *
 * Read from the definitions and the protocol's name constants where this file
 * may import them. The three metadata-store names are spelled out: an object
 * file is loaded from source on its own by `check:platform-object-tenancy-census`,
 * and `@objectstack/metadata-core` publishes its definitions only from its root
 * entry, whose graph that loader cannot evaluate.
 * `sys-activity-default-view.integration.test.ts` holds the list equal to the
 * definitions' own names, so a rename reds there. Deliberately not a name
 * prefix: `sys_*` also names objects whose rows are people's work (a file
 * someone uploads).
 */
export const ACTIVITY_FEED_EXCLUDED_OBJECTS: readonly string[] = Object.freeze([
  SystemObjectName.METADATA,
  'sys_metadata_history',
  'sys_metadata_commit',
  'sys_metadata_audit',
  SysMigration.name,
  SysMigrationJournal.name,
  ...IDENTITY_OBJECT_NAMES,
]);

/**
 * sys_activity — Lightweight Activity Stream
 *
 * Append-only "recent activity" feed shown on dashboards / overview
 * pages. Distinct from `sys_audit_log` (compliance-grade, structured
 * before/after diffs) and `feed_item` (record-scoped Chatter timeline
 * with comments/reactions/threads). Activity entries are denormalized
 * snapshots optimized for chronological "what happened lately" reads.
 *
 * Typical write sources: data triggers, plugin events, UI actions.
 * Typical readers: Studio dashboard, mobile inbox, notification jobs.
 *
 * @namespace sys
 */
export const SysActivity = ObjectSchema.create({
  name: 'sys_activity',
  // Not "Activity": an app's own object is often called that (a CRM's calls
  // and meetings), and this page sat beside it under the same word.
  label: 'Activity Feed',
  pluralLabel: 'Activity Feed',
  icon: 'activity',
  isSystem: true,
  managedBy: 'append-only',
  // ADR-0057: the highest-frequency telemetry table on the platform (the
  // 260 MB dev.db regression was ~50% this table). 14 day-shards once the
  // Rotator lands; the same 14d window is age-reaped until then.
  lifecycle: {
    class: 'telemetry',
    retention: { maxAge: '14d' },
    storage: { strategy: 'rotation', shards: 14, unit: 'day' },
    reclaim: true,
  },
  description: 'What people did to records recently, newest first: who created, changed or deleted what. Entries are kept for 14 days.',
  displayNameField: 'summary',
  nameField: 'summary', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['timestamp', 'type', 'actor_name', 'summary'],

  // The list a reader lands on with no view named (Home's "view all activity"
  // and the bell's Activity tab both open the bare object route) is the FIRST
  // view declared here, so `recent` stays first.
  //
  // `recent` is the cut Home's activity card makes, as far as a query column
  // can say it: a person acted (`actor_id` set; a system write leaves it null,
  // ADR-0118 D1: a migration, a seed, a platform setting written at boot), and
  // the row is not about one of the platform objects
  // `ACTIVITY_FEED_EXCLUDED_OBJECTS` names. It names no value-bearing column
  // (`parent-field-query-guard.ts`), so every reader may run it.
  //
  // `all` is every row the reader may read, platform rows included: where an
  // administrator still finds what `recent` leaves out. Nothing is removed from
  // storage and nothing changes in what is written.
  listViews: {
    recent: {
      type: 'grid',
      name: 'recent',
      label: 'Recent activity',
      data: { provider: 'object', object: 'sys_activity' },
      columns: ['timestamp', 'actor_name', 'type', 'summary'],
      filter: [
        { field: 'actor_id', operator: 'is_not_null' },
        { field: 'object_name', operator: 'not_in', value: [...ACTIVITY_FEED_EXCLUDED_OBJECTS] },
      ],
      sort: [{ field: 'timestamp', order: 'desc' }],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No recent activity',
        message: 'Changes people make to records appear here, newest first.',
      },
    },
    all: {
      type: 'grid',
      name: 'all',
      label: 'All entries',
      data: { provider: 'object', object: 'sys_activity' },
      columns: ['timestamp', 'actor_name', 'type', 'summary'],
      sort: [{ field: 'timestamp', order: 'desc' }],
      pagination: { pageSize: 100 },
    },
  },

  fields: {
    id: Field.text({
      label: 'Activity ID',
      required: true,
      readonly: true,
      group: 'System',
    }),

    timestamp: Field.datetime({
      label: 'Timestamp',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'Event',
    }),

    /**
     * The activity kind — an OPEN, author-extensible vocabulary whose declared
     * options are the platform's BUILT-IN set. Maintainer ruling 2026-08-24,
     * executed by commit 88b9d749a (direction 4 of the four weighed), which the `description`
     * below carries into the contract; this comment carries the reasoning.
     *
     * ## Why the declaration used to lie
     *
     * A `select` over a fixed list normally means "anything else is
     * `invalid_option`". Here it never could:
     *
     *  1. Every field on this object is `readonly: true`, and `validateRecord`
     *     skips readonly fields on BOTH write branches
     *     (`objectql/src/validation/record-validator.ts`), so the option check
     *     never runs. An undeclared value is stored silently.
     *  2. ADR-0052 §5b.2 `activityMilestones[].type` is `z.string().optional()`
     *     in `object.zod.ts` and is forwarded verbatim by `audit-writers.ts`
     *     (`if (milestone.type) activityType = milestone.type`) — a shipped,
     *     documented, author-facing channel into this column.
     *  3. An app's own server-side action reached the column directly
     *     (`ctx.api.object('sys_activity').insert({ type: … })`) when this was
     *     ruled; both measured sites lived in objectstack-ai/hotcrm (#11424,
     *     read at 5eee1bd). plugin-security now refuses that insert, and the
     *     rows such code stored before keep their values.
     *
     * So an author — most often an AI writing metadata — who read the option
     * list learned "another value will be rejected", which was false in three
     * independent ways. The ruling closes that by moving the declaration, not
     * the runtime: the options are the built-in set, author-contributed values
     * are legitimate, and ADR-0052 §5b.2 STAYS a write path (turning it into a
     * rejection path was direction 3, which was NOT ruled).
     *
     * ## What that binds
     *
     *  - Do not "fix" this by enforcing the enum on system-owned writes, and do
     *    not narrow `activityMilestones[].type`. Either is direction 3; re-open
     *    the ruling (commit 88b9d749a) first.
     *  - Keep the built-in set declared and censused — open is not undeclared.
     *    The writer census lives in `sys-activity-type-vocabulary.test.ts`, and
     *    it inventories BUILT-IN values only; an author's value belongs to the
     *    app that writes it, not to this list.
     *  - Downstream, every CLOSED map over this vocabulary is now the bug: a
     *    consumer must render an unknown value, not drop the row. (objectui's
     *    feed-kind map is the known one; its pin is a card in that lane.)
     *
     * ## Where the built-in set lives (#11807)
     *
     * The options below spread `SYS_ACTIVITY_BUILTIN_TYPES` from
     * `@objectstack/spec/data` (`feed.zod.ts`) — the PUBLISHED single source,
     * readable by UI packages that cannot depend on this plugin. Do not inline
     * the list again here: hand-copies are how objectui's census drifted the
     * day #11522 added `scheduled`. Growing or shrinking the set is a spec
     * change (with a changeset) plus a census redo in
     * `sys-activity-type-vocabulary.test.ts`, in the same PR.
     */
    // `completed` declares the colour it rendered with when the renderer still
    // derived colours from values; a select option is coloured only when its
    // author declares one (objectstack#36882). The values still come from the
    // published list, never a hand-copy.
    type: Field.select(
      SYS_ACTIVITY_BUILTIN_TYPES.map((value) =>
        value === 'completed' ? { label: value, value, color: 'green' } : value),
      {
        label: 'Type',
        description:
          'Activity kind. The declared options are the platform BUILT-IN set of an open '
          + 'vocabulary, not a closed enum: metadata authors may contribute their own values '
          + '(sanctioned channel: `activityMilestones[].type`, ADR-0052 §5b.2), and an '
          + 'undeclared value is stored verbatim rather than rejected. Consumers must render '
          + 'an unknown value instead of assuming this list is exhaustive: the vocabulary is '
          + 'open by decision, not a gap awaiting enforcement.',
        required: true,
        readonly: true,
        searchable: true,
        group: 'Event',
      },
    ),

    summary: Field.text({
      label: 'Summary',
      required: true,
      readonly: true,
      maxLength: 500,
      searchable: true,
      description: 'Human-readable one-line summary',
      group: 'Event',
    }),

    // ── Actor ───────────────────────────────────────────────────
    actor_id: Field.lookup('sys_user', {
      label: 'Actor',
      required: false,
      readonly: true,
      searchable: true,
      group: 'Actor',
    }),

    actor_name: Field.text({
      label: 'Actor Name',
      required: false,
      readonly: true,
      group: 'Actor',
    }),

    actor_avatar_url: Field.url({
      label: 'Actor Avatar',
      required: false,
      readonly: true,
      group: 'Actor',
    }),

    // ── Target ───────────────────────────────────────────────────
    object_name: Field.text({
      label: 'Object',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 255,
      description: 'The object this activity is about.',
      group: 'Target',
    }),

    // [commit f64668d3c, route A] The value is a record id of the object `object_name`
    // names — written by `audit-writers.ts` (`record_id: recordId`, the id of
    // the very row the mutation touched). The bound is derived by
    // referenced-column transitivity from the id itself, never guessed:
    // `driver-sql` creates every table's primary key as
    // `table.string('id').primary()` — knex's `varchar(255)`, which the driver
    // spells out as `DEFAULT_STRING_VARCHAR_CHARS = 255` and names in its own
    // error text as "built-in `id` (a varchar(255))". No id this column can
    // receive is wider than the column the id lives in.
    //
    // The seed path cannot widen it either: an unresolvable pointer is
    // "refused loudly, never stored verbatim" (`metadata-protocol`'s
    // seed-loader), so `referenceVia` resolves a natural key to a real record
    // id BEFORE it is stored — a raw external key never lands in this column.
    //
    // 255 rather than the 100 that `plugin-sharing` and `plugin-approvals`
    // chose for their own `record_id`: those narrow below what the id column
    // itself accepts, which is safe only for their own writers. 255 is the
    // transitive ceiling, so it refuses nothing that is storable today.
    // It is also <= the 768-character utf8mb4 key ceiling, so the
    // `(object_name, record_id)` index below is expressible on MySQL — which is
    // the whole point: unbounded, this column was emitted TEXT, MySQL refused
    // the index with `ER_BLOB_KEY_WITHOUT_LENGTH`, and the object landed
    // registered-but-broken with the ActivityPointer lookup the read path
    // assumes (ADR-0052 §5) silently absent.
    record_id: Field.text({
      label: 'Record',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 255,
      // [#11339] The id half of the ActivityPointer pair (ADR-0052 §5): a
      // record id of the object `object_name` names on the same row. Declaring
      // it makes the pair seedable — a packaged app's seed writes the target's
      // natural key and the loader resolves it through `object_name`, instead
      // of storing a literal that attaches to nothing.
      referenceVia: 'object_name',
      group: 'Target',
    }),

    record_label: Field.text({
      label: 'Record Label',
      required: false,
      readonly: true,
      maxLength: 255,
      description: 'Display label of the target record at write time',
      group: 'Target',
    }),

    // ── Source pointer (ADR-0052 §5 — ActivityPointer model) ─────────
    // `object_name`/`record_id` say WHICH record this activity belongs to (the
    // "regarding" record, e.g. the contact). `source_object`/`source_id` point
    // to the RICH ENTITY this activity was derived from — the email row in
    // `sys_email`, the call/meeting in a task object, the `sys_comment` — so the
    // timeline can drill from a one-line summary to the full record. This is the
    // queryable, structured equivalent of cramming an id into `metadata`
    // (cf. Dataverse ActivityPointer → Email/PhoneCall/Appointment subtypes,
    // Salesforce ActivityTimeline → EmailMessage/Task/Event). Optional: most
    // CRUD activities have no distinct source (the record IS the source).
    source_object: Field.text({
      label: 'Source Object',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 255,
      description:
        'The object of the record this activity was made from, for example an email. Empty when the ' +
        'activity is about the target record itself.',
      group: 'Target',
    }),

    source_id: Field.text({
      label: 'Source ID',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 255,
      description:
        'ID of the record this activity was made from. Its object is the one named in Source Object. The ' +
        'timeline uses it to open the full email, call or meeting.',
      // [#11339] Second ActivityPointer pair — same seed-time resolution
      // through the sibling `source_object` column.
      referenceVia: 'source_object',
      group: 'Target',
    }),

    url: Field.url({
      label: 'URL',
      required: false,
      readonly: true,
      description: 'Optional deep-link to the activity target',
      group: 'Target',
    }),

    // ── Context ──────────────────────────────────────────────────
    environment_id: Field.lookup('sys_environment', {
      label: 'Environment',
      required: false,
      readonly: true,
      searchable: true,
      description: 'Environment context (multi-environment deployments)',
      group: 'Context',
    }),

    metadata: Field.textarea({
      label: 'Metadata',
      required: false,
      readonly: true,
      description: 'JSON-serialized additional context',
      // More than MySQL's TEXT holds (64 KB), so the column is LONGTEXT there.
      maxLength: 1_073_741_823,
      group: 'Context',
    }),

    // The activity door (`app-activity-door.ts`) stamps the app code that wrote
    // an entry here. The platform's own writers leave it empty, and so did an
    // app's insert into this object, which is refused now: a row stored before
    // that has none either.
    origin: Field.text({
      label: 'Origin',
      required: false,
      readonly: true,
      searchable: true,
      maxLength: 500,
      description:
        'The app code that added this entry: its package, what kind of code it is, and its name. Empty when ' +
        'the platform added the entry, or when app code wrote it directly.',
      group: 'Context',
    }),

    // ── Writer-stamped read-rule columns (ADR-0139 D4, E6) ───────────
    // Stamped at write time by ONE derivation (`activity-changed-fields.ts`):
    // the CRUD mirror, a before-insert hook for every other writer, and the
    // stored-row backfill (`os migrate activity-changed-fields`). The
    // withheld-row rule (`activity-field-redaction.ts`) is a predicate over
    // them; a row with `changed_fields` NULL is unstamped and is withheld from
    // every non-system reader until the backfill stamps it.
    changed_fields: {
      type: 'tags',
      label: 'Changed Fields',
      required: false,
      readonly: true,
      description:
        'The fields that changed. Only an update has them; it stays empty for everything else. The platform ' +
        'fills it in, and you see only the fields you are allowed to read. An entry with no value at all ' +
        'has not been filled in yet: run `os migrate activity-changed-fields`.',
      group: 'Context',
    },

    milestone_key: Field.text({
      label: 'Milestone Key',
      required: false,
      readonly: true,
      description:
        'For a fired activity milestone, one sorted, comma-joined key of every field the object\'s '
        + 'activityMilestones declaration watched when it fired; NULL for every other row. Stamped by the '
        + 'platform at write time and never served: the read rule compares it with the current declaration.',
      group: 'Context',
    }),
  },

  indexes: [
    { fields: ['timestamp'] },
    { fields: ['actor_id'] },
    { fields: ['object_name', 'record_id'] },
    { fields: ['type'] },
    { fields: ['environment_id'] },
  ],

  enable: {
    trackHistory: false,
    fieldHistory: false, // [#36290] keeps this object's "no history": values off in the activity stream
    searchable: true,
    apiEnabled: true,
    apiMethods: ['get', 'list'],
    clone: false,
  },
});
