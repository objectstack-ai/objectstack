// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4] `POST /automation/_sync-purge`: remove the rows one mapping
 * wrote into a `synced` object, in the caller's current organization.
 *
 * Who may: a person who holds `setup.write`, signed in. Never a member's
 * right, and never a caller acting for someone (an agent, an OAuth token, an
 * API key): the rows are gone for good, so a person asks for it. A session is
 * asked for positively, as the `/keys` door does: a request whose credential
 * was not recorded is refused too. The gate runs
 * ahead of the service probe and of any body check, so a caller without the
 * grant learns nothing about either. A system context is not exempt: an
 * in-process caller has the service itself.
 *
 * Whose rows: the organization is the execution context's `tenantId`. The body
 * is closed and carries no organization member, so an administrator of one
 * organization has no way to name another's rows.
 *
 * What it does is the automation service's (`IAutomationService.purgeSyncedRows`).
 */

import { PurgeSyncedRowsRequestSchema } from '@objectstack/spec/api';
import type { IAutomationService, SyncPurgeStarted } from '@objectstack/spec/contracts';
import { ENVIRONMENT_ADDRESS_SEGMENT } from '@objectstack/spec/kernel';
import { unknownQueryParamRefusalMessage } from '@objectstack/rest';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpDispatcherResult, HttpProtocolContext } from '../http-dispatcher.js';
import { VALIDATION_FAILED_STATUS, fieldsFromZodIssues, validationFailure } from '../validation-failure.js';
import { capabilityUnavailable } from './unavailable.js';

/** The door's literal segment (`NAMESPACE_POSITION_LITERALS.automation`). */
const SYNC_PURGE_SEGMENT = '_sync-purge';

/** The capability a purge needs, judged in the caller's current organization. */
const SYNC_PURGE_CAPABILITY = 'setup.write';

const DENIED = { code: 'PERMISSION_DENIED' } as const;

/** Whether the request addresses the purge door. */
export function isSyncPurgeDoor(parts: readonly string[], method: string): boolean {
    return parts.length === 1 && parts[0] === SYNC_PURGE_SEGMENT && method === 'POST';
}

/**
 * The gate: `403 PERMISSION_DENIED` for a caller acting for someone
 * (`delegated`, the kind `connectorConnectionDelegatedCaller` read), for one no
 * session admitted, for one without the capability, and for one with no
 * current organization. The first two are both asked: an OAuth token's
 * admission reads `session`, and an absent admission is no named kind.
 */
export function refuseUngrantedSyncPurge(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    delegated: string | undefined,
): HttpDispatcherResult | undefined {
    const ec = context?.executionContext;
    const refuse = (message: string): HttpDispatcherResult => ({ handled: true, response: deps.error(message, 403, DENIED) });
    if (delegated) {
        return refuse(
            'Purging synced rows removes them for good, so an administrator does it from a signed-in session. '
            + 'An agent, an AI service account, an OAuth token or an API key cannot, whatever it holds.',
        );
    }
    if (context?.admission?.credential !== 'session') {
        return refuse(
            'Purging synced rows removes them for good, so an administrator does it from a signed-in session, and this request carries none. '
            + 'Sign in and take this step yourself.',
        );
    }
    if (!(ec?.systemPermissions ?? []).includes(SYNC_PURGE_CAPABILITY)) {
        return refuse(`Purging synced rows needs the \`${SYNC_PURGE_CAPABILITY}\` capability in your current organization.`);
    }
    if (!ec?.tenantId) {
        return refuse('A purge removes the rows of your current organization, and this request has none. Switch to the organization whose rows you mean.');
    }
    return undefined;
}

/** What the answer says in words: that it cannot be undone, what stays, and what fills the object again. */
function startedMessage(started: SyncPurgeStarted): string {
    const { mapping, object, rows } = started;
    const holder = started.package === null ? ' with no package'
        : started.package === ENVIRONMENT_ADDRESS_SEGMENT ? ' of the environment' : ` of ${started.package}`;
    const said = [
        mapping === null
            ? `Removing the ${rows} row(s) of '${object}' that name no mapping. This cannot be undone. Rows a script or another system write created on '${object}' are among them: `
                + 'nothing tells them from rows pulled before the platform recorded the mapping. A pull brings back only what its source still sends.'
            : `Removing ${rows} row(s) of mapping '${mapping}'${holder} from '${object}'. This cannot be undone.`,
        `${mapping === null ? 'The next pull of every mapping into the object' : 'The next pull'} reads from the start. How the purge goes is on sys_sync_run ${started.runId}.`,
    ];
    if (started.left > 0) {
        said.push(
            `${started.left} older row(s) stay: they name the mapping but no package, and no run record says which one wrote them. `
            + `To remove them too, whichever package's mapping '${mapping}' wrote them, send { "object": "${object}", "mapping": "${mapping}", "withoutPackage": true }.`,
        );
    }
    if (started.withoutSource > 0) {
        said.push(
            `${started.withoutSource} row(s) of '${object}' that name no mapping stay as well. To remove them, send { "object": "${object}", "withoutSource": true }.`,
        );
    }
    if (started.jobs.length > 0) {
        said.push(
            `${started.jobs.length} job(s) still pull ${mapping === null ? 'into this object' : started.package === null ? 'a mapping of this name' : 'this mapping'} and will write ${mapping === null ? 'to it' : 'its rows'} again: `
            + `${started.jobs.map((job) => (job.packageId ? `${job.packageId}/${job.name}` : job.name)).join(', ')}. Disable them first if the rows must stay gone.`,
        );
    }
    return said.join(' ');
}

/** The slice of the `audit` slot the door hands a started purge to (`@objectstack/plugin-audit`). */
interface SyncPurgeAuditSurface {
    recordSyncPurge(event: {
        context: HttpProtocolContext['executionContext'];
        objectName: string;
        mapping: string | null;
        package: string | null;
        runId: string;
        rows: number;
        left: number;
    }): Promise<void>;
}

/** Hand the started purge to the `audit` slot. Never throws: the writer reports its own lost rows. */
async function recordSyncPurge(deps: DomainHandlerDeps, context: HttpProtocolContext, started: SyncPurgeStarted): Promise<void> {
    try {
        const sink = await deps.resolveService(context, 'audit', context.environmentId) as Partial<SyncPurgeAuditSurface> | undefined;
        await sink?.recordSyncPurge?.({
            context: context.executionContext,
            objectName: started.object,
            mapping: started.mapping,
            package: started.package,
            runId: started.runId,
            rows: started.rows,
            left: started.left,
        });
    } catch {
        // No audit slot on this kernel, or a host's own sink that throws: the purge has started either way.
    }
}

/** Serve the door, past {@link refuseUngrantedSyncPurge}. */
export async function respondToSyncPurge(
    deps: DomainHandlerDeps,
    automationService: unknown,
    body: unknown,
    query: unknown,
    context: HttpProtocolContext,
): Promise<HttpDispatcherResult> {
    const queryRefusal = unknownQueryParamRefusalMessage(query, []);
    if (queryRefusal !== undefined) return { handled: true, response: deps.error(queryRefusal, 400, { code: 'VALIDATION_ERROR' }) };
    const parsed = PurgeSyncedRowsRequestSchema.safeParse(body);
    if (!parsed.success) {
        const fields = fieldsFromZodIssues(parsed.error.issues, body);
        const message = `Invalid purge request: ${fields.map((f) => `${f.field}: ${f.message}`).join('; ')}`;
        return { handled: true, response: deps.errorFromThrown(validationFailure(message, fields), VALIDATION_FAILED_STATUS) };
    }
    const service = automationService as Pick<IAutomationService, 'purgeSyncedRows'>;
    if (typeof service.purgeSyncedRows !== 'function') return capabilityUnavailable(deps, context, 'automation');
    let started: SyncPurgeStarted;
    try {
        started = await service.purgeSyncedRows({
            ...parsed.data,
            organizationId: context.executionContext?.tenantId,
            ...(context.executionContext?.userId ? { userId: context.executionContext.userId } : {}),
        });
    } catch (error) {
        return { handled: true, response: deps.errorFromThrown(error, 500) };
    }
    await recordSyncPurge(deps, context, started);
    const answer = deps.success({ ...started, message: startedMessage(started) });
    return { handled: true, response: { ...answer, status: 202 } };
}
