// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The refusal every pull throws — a connector source's (`./connector-pull.ts`)
 * and a datasource source's (`./datasource-pull.ts`, reading through
 * `./datasource-window-read.ts`, ADR-0153 D1/D2) alike — so a caller of
 * `IAutomationService.pullConnectorSource` branches on one type, one `code` +
 * `status` pair and one `reason` union, whichever source the mapping names.
 */

/** Which part of the binding a refused pull failed on. */
export type ConnectorPullRefusalReason =
    | 'mapping_not_found'
    /**
     * [ADR-0150 D3, #32071] The mapping's name resolves to no one item for the
     * caller: two packages hold it in the caller's reach (for a caller with no
     * package, the whole environment), only a package outside the caller's
     * closure holds it, or, for a package caller, only the environment holds
     * it (D3 (a)). The message names every candidate.
     */
    | 'mapping_name_refused'
    | 'no_connector_source'
    /**
     * [ADR-0150 D9, #31699] The mapping's `connectorSource.connector`
     * resolves, from the mapping's package, to no single connector instance:
     * two holders in the package's closure, or, for a mapping no package
     * holds, two packages' instances of the name. The message names every
     * candidate.
     */
    | 'connector_name_refused'
    | 'connector_not_registered'
    | 'connector_plugin_origin'
    | 'connector_degraded'
    | 'connector_provider_unsupported'
    | 'connector_action_unknown'
    | 'upsert_key_empty'
    /**
     * [ADR-0153 D4] The mapping writes in a mode this source cannot be pulled
     * in: a source that reads the same rows again writes in `upsert` only.
     */
    | 'write_mode_unhonourable'
    | 'unsupported_transform'
    | 'watermark_field_unmapped'
    | 'input_query_not_object'
    | 'input_schema_mismatch'
    | 'mapping_target_refused'
    | 'upstream_not_ok'
    | 'records_not_array'
    | 'record_not_object'
    | 'mapping_apply_refused'
    // [ADR-0153 D2] The connector source's page reader (`./connector-page-read.ts`).
    /**
     * A stored `paging` block the mapping's parse would refuse, or one whose
     * `param` is `watermark.param` too; judged before the first call.
     */
    | 'paging_unhonourable'
    /** The source answered a next cursor the pull had already been given, so the read would never end. */
    | 'paging_cursor_repeated'
    /** The value at `paging.nextPath` is neither text nor a number, so it cannot be sent as the next cursor. */
    | 'paging_cursor_invalid'
    /**
     * The source does not move on: it answered the records of an earlier page
     * again, or (`page` / `offset`) no records while `nextPath` says there are more.
     */
    | 'paging_not_advancing'
    /**
     * [ADR-0153 D6] A record of an incremental connector pull has no value at
     * `watermark.field`. Refused before the page that carries it is written and
     * before the read position moves.
     */
    | 'source_watermark_missing'
    /**
     * [ADR-0153 D6] A source field the mapping reads is gone from the source
     * (`./source-drift.ts`). The whole pull is refused before its first write.
     */
    | 'source_column_missing'
    // [ADR-0153 D2] The datasource source's windowed read (`./datasource-window-read.ts`).
    | 'sync_window_unsplittable'
    | 'sync_bounds_not_pushed'
    | 'source_key_not_exact'
    | 'watermark_not_exact'
    | 'watermark_start_invalid'
    /**
     * [ADR-0153 D2] A `watermark` whose `rereadSeconds` / `rereadAmount` no pull
     * could honour, of either source: both at once, one beside `full: true`, a
     * value that is no positive whole number, or the one the type of the read
     * position does not take. Refused before anything is read, with the
     * sentence the build refuses it with.
     */
    | 'reread_unhonourable'
    // [ADR-0153 D1, D2, D8] The datasource source's binding, judged before the
    // first read (`./datasource-pull.ts`): the build's tokens where it has one.
    // `job_organization_missing` is a connector source's too, under a walled
    // posture (`./sync-organization-wall.ts`).
    | 'source_key_missing'
    | 'source_binding_invalid'
    | 'source_organization_scope_unstated'
    | 'job_organization_missing'
    /**
     * [ADR-0153 D3] An incremental source (a connector source with a
     * `watermark`, a datasource source without `full: true`) under
     * `deletePolicy` absent or `'mark'` with no `deletedField`: it never sees
     * a row the source deleted, so the policy could mark nothing. Refused
     * before anything is read, with the sentence its parse refuses it with.
     * Also a stored `deletePolicy` outside `'mark'` / `'ignore'`, which the
     * parse refuses as well.
     */
    | 'delete_policy_unhonourable'
    /**
     * [ADR-0153 D4] A purge is removing the mapping's rows (`./sync-purge.ts`).
     * Refused before anything is read: a row the pull writes now could be
     * removed by the purge, past the position the pull commits.
     */
    | 'sync_purge_running'
    /**
     * [ADR-0153 D2] Another pull of the mapping in the organization is running
     * (`./sync-lease.ts`). Refused before anything is read, and no run record is
     * written: {@link ConnectorPullError.runId} names the run that is.
     */
    | 'pull_running'
    /**
     * [ADR-0153 D2] The lock that keeps two runs apart did not answer, so the
     * pull did not start; or it was lost or stayed busy while the pull ran, so
     * the pull stopped before its next batch.
     */
    | 'sync_lease_unavailable'
    /**
     * [ADR-0153 D7] The run record (`sys_sync_run`) failed the pull, in one of
     * four places. Before any read, so nothing was read: the run row could not
     * be opened (before the mapping is read), could not be told what the pull
     * reads, or the position the last run committed could not be read. Or at a
     * window's end, or after a connector source's last page: the position
     * reached could not be stored, so the rows written before stay written and
     * the next run reads again from the last position stored, or from the
     * start where none is held.
     */
    | 'run_record_unavailable';

/**
 * A refused pull. `code` + `status` are the ADR-0112 pair a door would put on
 * the wire; `reason` is the machine discriminator a caller branches on; the
 * message names the mapping and says what to change.
 */
export class ConnectorPullError extends Error {
    readonly code: string;
    readonly status: number;
    readonly reason: ConnectorPullRefusalReason;
    readonly mapping: string;
    /** `pull_running` / `sync_purge_running`: the `sys_sync_run` id of the run in the way, where its row is known. */
    readonly runId?: string;

    constructor(
        init: { code: string; status: number; reason: ConnectorPullRefusalReason; mapping: string; runId?: string },
        message: string,
    ) {
        super(message);
        this.name = 'ConnectorPullError';
        this.code = init.code;
        this.status = init.status;
        this.reason = init.reason;
        this.mapping = init.mapping;
        if (init.runId !== undefined) this.runId = init.runId;
    }
}

