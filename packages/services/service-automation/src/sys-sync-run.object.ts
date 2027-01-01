// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ObjectSchema, Field } from '@objectstack/spec/data';

/**
 * sys_sync_run — one row per pull of a `mapping`'s source (ADR-0153 D7).
 *
 * A job's `pull` drives `IAutomationService.pullConnectorSource`
 * (`./connector-pull.ts`), and every call writes one row here through
 * {@link ObjectStoreSyncRunLedger} (`./sync-run-ledger.ts`): opened `running`
 * before the mapping is read, described once the source is known, given the
 * read position at each window's end (a connector source: once, after its last
 * page), and closed `completed`, `degraded` or
 * `failed` when the pull ends.
 *
 * ## Why its own object (ADR-0153 D7)
 *
 * `sys_job_run` is deployment-level (ADR-0131 D7: no organization column),
 * readable only with `manage_platform_settings`, kept 30 days as telemetry and
 * generic to every job. A pull's run is organization data, and its committed
 * read position must outlive a telemetry window. So this object is
 * organization-owned and keeps the position:
 *
 * - **The read position.** A datasource pull commits the canon-step position it
 *   reached at each window's end (ADR-0153 D2, invariants 8 and 9) into
 *   `watermark_committed`, and the next pull of the same mapping in the same
 *   organization starts there (`full: true` excepted), or `rereadSeconds` /
 *   `rereadAmount` below it when the mapping declares one: `watermark_from` is
 *   where the read began, and the stored position never moves back. A connector pull with a
 *   `watermark` commits once, after its last page: the highest value it wrote, on a date
 *   target never past the instant the read began. A mapping is addressed
 *   by `(package, name)` (ADR-0150 D3), so the position is kept per holder
 *   package (`mapping_package`), mapping name and organization, and it is
 *   used only by a run that reads the same source object on the same field
 *   into the same target (`target_object`). A run that stops part-way (a
 *   refusal, or a server that stopped) keeps the position of its last
 *   finished window, so the next run reads that window's successors again and
 *   nothing past it is skipped; a connector pull stopped before its last page
 *   commits nothing, so the next one starts where it did.
 * - **Retention never removes the latest committed run of a mapping.** The
 *   writer keeps `holds_position` true on that one row per holder package,
 *   mapping name and organization, and the retention below exempts it, with
 *   every `running` row. That is how the sweep keeps the read position (the open point ADR-0153
 *   D7 leaves to the engine card): a declared row filter the one platform
 *   sweep applies, not a second sweeper. The window is the job ledger's, 30
 *   days, never shorter (D7).
 * - **A run left `running` by a stopped server** is closed `failed` with
 *   `failure_reason: 'interrupted'` at the next boot of the automation plugin.
 *   Its committed position stands. A run another server of a cluster still
 *   runs is left (`./interrupted-sync-runs.ts`).
 *
 * - **The job run that drove the pull.** `job_run_id` is the run-history id
 *   the job service handed the job's handler (`JobHandler`'s `runId`: on the
 *   shipped adapters, the `sys_job_run` row `DbJobAdapter` wrote for the
 *   attempt), as text, never a lookup: the job ledger is deployment-level,
 *   platform-only and swept on its own window, and a lookup would tie this
 *   organization's history to it. `trigger` is why that run started
 *   (`schedule` / `manual`). Both are written when the run opens, and both are
 *   empty for a pull no job drove, or a job service that sends neither.
 *
 * - **Deletes (ADR-0153 D3).** `marked_deleted_count` is how many rows the run
 *   stamped `_sync_deleted_at` on, `cleared_deleted_count` how many it cleared
 *   it on, `deletes` what the run did about deletes
 *   (`SyncDeletesNote`, `./sync-delete-mark.ts`): judged, through
 *   `deletedField`, ignored, or unjudged and why. A datasource run also counts
 *   the source rows whose watermark is NULL (`skipped_null_watermark`, D2
 *   invariant 11): they are in no window, and a full run that counts any marks
 *   nothing by absence.
 *
 * - **Refused rows (ADR-0153 D2).** `refused_rows` names the first rows the run
 *   refused. `open_refused_rows` names the rows refused and not written since,
 *   and sits on the one row that holds the read position: a refused row the
 *   position has passed is not asked for again, so the list must live as long as
 *   the position does. While it is not empty, a run is `degraded`.
 *
 * - **A purge writes a row too.** Removing one mapping's rows (ADR-0153 D4,
 *   `./sync-purge.ts`) is the pull's opposite, and the two must never run at
 *   once, so both open their row here first and then look for the other's:
 *   `operation` says which a row is. A purge row commits no position; it takes
 *   the position of every mapping on its target away, and the open refused
 *   rows with it (`holds_position` false on their runs), and a pull it ran
 *   beside commits a position that is recorded but not held.
 *
 * Writers: the automation plugin's pull (`./connector-pull.ts`,
 * `./datasource-pull.ts`), its purge and its boot close, under a system context.
 * Readers: the next pull of the mapping, and the run history ADR-0153 D7 has
 * Studio show.
 *
 * @namespace sys
 */
export const SysSyncRun = ObjectSchema.create({
  name: 'sys_sync_run',
  label: 'Sync Run',
  pluralLabel: 'Sync Runs',
  icon: 'refresh-cw',
  isSystem: true,
  managedBy: 'engine-owned',
  // ADR-0057: run history is telemetry, aged out after the job ledger's 30
  // days (ADR-0153 D7: never shorter than `sys_job_run`'s). `onlyWhen` keeps
  // two kinds of row regardless of age: a run still `running` (never matched by
  // the status list), and the one row per holder package, mapping name and
  // organization that holds the read position the next pull starts from
  // (`holds_position: true`).
  lifecycle: {
    class: 'telemetry',
    retention: {
      maxAge: '30d',
      onlyWhen: { status: { $in: ['completed', 'degraded', 'failed'] }, holds_position: false },
    },
  },
  description: 'One row per pull of a mapping: where it read from, what it wrote, how it ended, and the read position the next pull starts from.',
  displayNameField: 'mapping',
  nameField: 'mapping', // [ADR-0079] canonical primary-title pointer (mirrors deprecated displayNameField)
  highlightFields: ['mapping', 'status', 'started_at', 'read_count', 'created_count', 'updated_count', 'refused_count', 'marked_deleted_count', 'watermark_committed'],

  fields: {
    id: Field.text({ label: 'Run ID', required: true, readonly: true, group: 'System' }),

    // [ADR-0153 D7, ADR-0131] The organization the pull ran in: the job's
    // (`context.tenantId`). A pull in no organization is written with none,
    // and under `single` the engine stamps the Default Organization on that
    // row (ADR-0131 D10): that is why the ledger reads the stored value back
    // when it opens a run and scopes the run by it. Empty only where nothing
    // stamps an organization.
    organization_id: Field.lookup('sys_organization', {
      label: 'Organization',
      required: false,
      readonly: true,
      group: 'System',
      description: 'The organization the pull ran in: the organization of the job that drove it.',
    }),

    mapping: Field.text({
      label: 'Mapping',
      required: true,
      readonly: true,
      maxLength: 255,
      searchable: true,
      group: 'Identity',
      description: "The mapping whose source was pulled, or whose rows were purged. '(no source)', which no mapping can be named, on a purge of the rows that name none.",
    }),

    // [ADR-0153 D4] What the row records. Empty on a row written before
    // purges were recorded here: a pull.
    operation: Field.select(['pull', 'purge', 'purge_without_package', 'purge_without_source'], {
      label: 'Operation',
      required: false,
      readonly: true,
      defaultValue: 'pull',
      group: 'Identity',
      description: "'pull': the rows were copied from the source; 'purge': the rows of one mapping were removed for good; 'purge_without_package': the rows of a mapping's name that say no app, written before the platform recorded which app the mapping comes from, were removed for good; 'purge_without_source': the rows that name no mapping were removed for good.",
    }),

    // [ADR-0153 D4, D7] Who asked for a purge, or started a pull. Text, not a lookup: the record of
    // the act must not change when the user does.
    requested_by: Field.text({
      label: 'Requested By',
      required: false,
      readonly: true,
      maxLength: 255,
      group: 'Identity',
      description: 'The user who asked for the purge or started the pull. Empty for a pull that ran on its schedule.',
    }),

    // [ADR-0153 D7, ADR-0150 D3] The package that holds the mapping `mapping`
    // names, as the pull resolved it: the holder, not the caller (a job's
    // package reading a dependency's mapping records the dependency). Beside
    // the name, it is the key the read position is kept by. Empty for a
    // mapping the environment authored, or one no package holds. Width: the
    // package-id class.
    mapping_package: Field.text({
      label: 'Mapping Package',
      required: false,
      readonly: true,
      maxLength: 255,
      group: 'Identity',
      description: 'The app the mapping comes from. Filled in by the platform; empty for mappings created here.',
    }),

    // [ADR-0153 D7] The mapping's `targetObject` on this run: a stored
    // position is used only by a run that writes the same target, so a
    // mapping whose target was changed starts its new target from the start.
    target_object: Field.text({
      label: 'Target Object',
      required: false,
      readonly: true,
      maxLength: 255,
      group: 'Identity',
      description: 'The object the pulled rows were written to. Empty when the pull was refused before the mapping was read.',
    }),

    source_kind: Field.select(['connector', 'datasource'], {
      label: 'Source Kind',
      required: false,
      readonly: true,
      group: 'Identity',
      description: 'Which source the mapping declares: a connector or a datasource. Empty when the pull was refused before the mapping was read.',
    }),

    source: Field.text({
      label: 'Source',
      required: false,
      readonly: true,
      maxLength: 255,
      group: 'Identity',
      description: 'Where the rows came from: the federated object a datasource source names, or the connector instance a connector source names.',
    }),

    datasource: Field.text({
      label: 'Datasource',
      required: false,
      readonly: true,
      maxLength: 255,
      group: 'Identity',
      description: 'The datasource the federated object lives on. Empty for a connector source.',
    }),

    read_path: Field.select(['builtin', 'floored'], {
      label: 'Read Path',
      required: false,
      readonly: true,
      group: 'Identity',
      // [ADR-0153 D1] The two read paths.
      description: "How a datasource source was read: 'builtin', windows read whole and paged by the key; 'floored', a plugin driver read through the platform's row cap. Empty for a connector source.",
    }),

    // [ADR-0153 D7] The job run that drove the pull: the run-history id the job
    // service handed the job's handler (on the shipped adapters, a
    // `sys_job_run` id). Text, not a lookup: the job ledger is deployment-level
    // and swept on its own window, so its retention never reaches this row.
    job_run_id: Field.text({
      label: 'Job Run',
      required: false,
      readonly: true,
      maxLength: 255,
      group: 'Identity',
      description: 'The background job run that started this pull, as the job run history names it. Empty when no job run started the pull (also when a person started the job by hand), and when the job service that ran it keeps no run history (it wrote no run row to name).',
    }),

    // [ADR-0153 D7] Why the job run that drove the pull started.
    trigger: Field.select(['schedule', 'manual'], {
      label: 'Trigger',
      required: false,
      readonly: true,
      group: 'Identity',
      description: "Why the pull started: 'schedule', on its job's schedule; 'manual', when someone started it now. Empty when no job started the pull, or the job service sent no trigger.",
    }),

    status: Field.select([
      'running',
      { label: 'completed', value: 'completed', color: 'green' },
      'degraded',
      { label: 'failed', value: 'failed', color: 'red' },
    ], {
      label: 'Status',
      required: true,
      defaultValue: 'running',
      readonly: true,
      group: 'State',
      description: "'completed': every row read was written, and no row an earlier pull refused is left; 'degraded': the pull ended, but the import runner refused some rows (see “Refused”), or rows an earlier pull refused are still not written (see “Still Not Written”), or a connector source's answer held nothing at the place the mapping names for the next page, so the source may have more records than were read; 'failed': the pull was refused or stopped (see “Failure Reason”).",
    }),

    started_at: Field.datetime({ label: 'Started At', required: true, readonly: true, group: 'State' }),
    ended_at: Field.datetime({ label: 'Ended At', required: false, readonly: true, group: 'State' }),

    read_count: Field.number({
      label: 'Read',
      required: false,
      readonly: true,
      scale: 0,
      defaultValue: 0,
      group: 'Outcome',
      description: 'Rows the source answered and the pull handed to the writer.',
    }),
    created_count: Field.number({ label: 'Created', required: false, readonly: true, scale: 0, defaultValue: 0, group: 'Outcome' }),
    updated_count: Field.number({ label: 'Updated', required: false, readonly: true, scale: 0, defaultValue: 0, group: 'Outcome' }),
    refused_count: Field.number({
      label: 'Refused',
      required: false,
      readonly: true,
      scale: 0,
      defaultValue: 0,
      group: 'Outcome',
      description: 'Rows the import runner refused (a row verdict, not a refused pull).',
    }),

    // [ADR-0153 D4] A purge's progress while it runs, and its outcome.
    purged_count: Field.number({
      label: 'Purged',
      required: false,
      readonly: true,
      scale: 0,
      group: 'Outcome',
      description: 'Rows the purge has removed so far. Empty for a pull.',
    }),

    left_count: Field.number({
      label: 'Left',
      required: false,
      readonly: true,
      scale: 0,
      group: 'Outcome',
      description: "Rows the purge left because they do not say which app the mapping comes from, and no run record does. Purge the rows without an app to remove them. Empty for a pull.",
    }),

    // [ADR-0153 D3] Delete marking.
    marked_deleted_count: Field.number({
      label: 'Marked Deleted',
      required: false,
      readonly: true,
      scale: 0,
      defaultValue: 0,
      group: 'Outcome',
      description:
        "Rows this pull marked deleted at the source: gone from a complete full read, or carrying the source's deletion mark.",
    }),

    cleared_deleted_count: Field.number({
      label: 'Marks Cleared',
      required: false,
      readonly: true,
      scale: 0,
      defaultValue: 0,
      group: 'Outcome',
      description:
        'Rows whose deleted mark this pull cleared, because it read them again and the source did not say ' +
        'they are deleted.',
    }),

    deletes: Field.text({
      label: 'Deletes',
      required: false,
      readonly: true,
      maxLength: 64,
      group: 'Outcome',
      description: "What the pull did about rows the source deleted: 'judged' (a complete full read marked every row it did not read), 'by deletedField' (an incremental pull marked the rows that carry the source's deletion mark), 'ignored' (the mapping ignores deletes), or 'unjudged, …' with the reason a full pull marked nothing by absence: 'null watermark', 'no paging declared', 'next page marker not found' (the answer held nothing at the place the mapping names for the next page: the path may be misspelt) or 'rows refused' (and 'pages not followed' on a run recorded before a connector pull read every page). 'unjudged, deletedField not seen' is any pull whose mapping names a field for the deletion mark and that read rows of which none carried it, so they all read as not deleted (a full pull that is unjudged for one of the reasons above records that reason instead): ordinary for a source that sends the flag on deleted rows only, and otherwise a sign that the source dropped the field, most of all when “Marks Cleared” is not 0. Empty when the pull failed, and for a connector pull whose target carries no provenance columns, which judges no deletes.",
    }),

    // [ADR-0153 D2 invariant 11, D3] Read with the delete judgment.
    skipped_null_watermark: Field.number({
      label: 'Skipped (NULL Watermark)',
      required: false,
      readonly: true,
      scale: 0,
      group: 'Outcome',
      description: "Source rows in the job's organization whose watermark field is NULL, which no read window holds: counted by a datasource pull, empty for a connector source. Through a plugin driver's row cap, a count above the cap is recorded as the cap plus one: more than the cap.",
    }),

    // [ADR-0153 D2] The refused rows, named (`./refused-rows.ts`). The two lists
    // hold source keys, which may be personal data, and any reader of this
    // object reads every run of the organization: so they are gated, field by
    // field, on the capability an organization administrator holds. The count
    // and the status stay readable to every reader of the run.
    refused_rows: Field.json({
      label: 'Refused Rows',
      required: false,
      readonly: true,
      requiredPermissions: ['setup.access'],
      group: 'Outcome',
      description: 'The first 50 rows this pull refused, each with its key in the source, the reason code and the field; the total is in “Refused”. A key is the value the mapping matches rows by and may be personal data, so only administrators read this. Empty when the pull refused none.',
    }),
    open_refused_rows: Field.json({
      label: 'Rows Still Not Written',
      required: false,
      readonly: true,
      requiredPermissions: ['setup.access'],
      group: 'Outcome',
      description: 'Rows this pull or an earlier one refused that no pull has written since, up to 200, each with its key in the source, the reason code, the field, and the run and time that refused it last; `more: true` says there were more. Kept only on the run that holds the read position. A row leaves when a pull writes it, or when a full pull ends without refusing it, which is also the only way for a row the source has deleted and for one with no key; a full pull from a connector that declares no paging removes only the rows it wrote. A key may be personal data, so only administrators read this.',
    }),
    open_refused_count: Field.number({
      label: 'Still Not Written',
      required: false,
      readonly: true,
      scale: 0,
      group: 'Outcome',
      description: 'How many refused rows, from this pull or an earlier one, were still not written when it ended. 200 may stand for more, and rows with no key are counted once per reason. Empty when the pull failed.',
    }),

    // [ADR-0153 D6] Whether the mapped source fields were judged.
    drift: Field.text({
      label: 'Source Columns Check',
      required: false,
      readonly: true,
      maxLength: 64,
      group: 'Outcome',
      description:
        "Whether the pull judged that the source still has every field its mapping reads: 'judged' (they are all there), or 'unjudged, …' with the reason: 'incremental pull' (a connector pull that read only what changed, from a source that declares no response shape), 'no rows read', or 'columns not readable' (neither a read nor the driver's introspection could say). A pull that can judge the source's columns judges the field that holds the deletion mark with them. Empty when the pull failed; one that found a field gone fails, and “Failure Reason” says so.",
    }),

    watermark_field: Field.text({
      label: 'Watermark Field',
      required: false,
      readonly: true,
      maxLength: 255,
      group: 'Position',
      description: "The field the read position is a value of: the datasource field the mapping names as its position, or the target field a connector's position is copied to.",
    }),

    watermark_from: Field.text({
      label: 'Read From',
      required: false,
      readonly: true,
      maxLength: 64,
      group: 'Position',
      description: "Where the pull started reading: the position the last committed run stored, less the stretch the mapping declares to read again, if any. When none is stored, a datasource pull starts at the start value the mapping gives (as does every one set to always read in full), and a connector pull reads from the source's start and leaves this empty. An ISO date-time, an ISO date or a number, or the text a connector source's target field holds.",
    }),

    watermark_committed: Field.text({
      label: 'Committed Position',
      required: false,
      readonly: true,
      maxLength: 64,
      group: 'Position',
      // [ADR-0153 D2, invariants 8 and 9] Committed only at a window's end; on
      // a connector source once, after its last page.
      description: "The read position this run committed, at its last finished window or, on a connector source, after its last page (there, on a date target, never past the moment the read began): the next pull of the same mapping in this organization starts there, less the stretch the mapping declares to read again, when it reads the same source and field into the same target. Empty when the run committed none: it wrote no row, or only rows below the position it resumed from, it is a full pull of a connector source, a connector pull stopped before its last page, or its first answer held no next-page marker.",
    }),

    committed_at: Field.datetime({
      label: 'Committed At',
      required: false,
      readonly: true,
      group: 'Position',
      description: 'When “Committed Position” was last written. The next pull reads the position of the run committed last.',
    }),

    holds_position: Field.boolean({
      label: 'Holds Read Position',
      required: false,
      readonly: true,
      defaultValue: false,
      group: 'Position',
      description: "True on the one run per mapping (its package and name) and organization whose committed position the next pull starts from. Retention never removes that row.",
    }),

    // [ADR-0153 D7] The same sentence the job run that drove the pull records.
    degraded_reason: Field.textarea({
      label: 'Degraded Reason',
      required: false,
      readonly: true,
      group: 'Outcome',
      description:
        "Why the pull ended 'degraded': how many rows it refused, how many refused rows are still not written, or the place for the next page at which the source's answer held nothing. Empty for every other status, and on a run recorded before this column existed.",
    }),

    failure_reason: Field.text({
      label: 'Failure Reason',
      required: false,
      readonly: true,
      maxLength: 64,
      group: 'Outcome',
      description:
        'Why a failed run ended: the code of the refusal if the sync was refused, `interrupted` if the ' +
        'server stopped while it was running, otherwise `failed`.',
    }),

    failure: Field.textarea({
      label: 'Failure',
      required: false,
      readonly: true,
      group: 'Outcome',
      description: "The platform's sentence for a failed run. Never a remote driver's or upstream service's own text.",
    }),

    created_at: Field.datetime({
      label: 'Created At',
      required: true,
      defaultValue: 'NOW()',
      readonly: true,
      group: 'System',
    }),

    updated_at: Field.datetime({ label: 'Updated At', required: false, group: 'System' }),
  },

  indexes: [
    // The next pull's read: the latest committed run of a mapping (package and
    // name) in an organization.
    { fields: ['mapping', 'mapping_package', 'organization_id', 'committed_at'] },
    // Run history: the newest runs of a mapping.
    { fields: ['mapping', 'started_at'] },
    // The boot close (`status = 'running'`) and the retention sweep.
    { fields: ['status', 'created_at'] },
  ],

  enable: {
    // [ADR-0103] Engine-owned: written only by the pull, the purge and the boot
    // close (system context), never through the generic data API. Reads stay open.
    apiMethods: ['get', 'list'],
  },
});
