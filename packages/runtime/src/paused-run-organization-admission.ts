// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0093 D8.1, as amended] Who continues a paused run of an organization,
 * or reads the screen it waits on, is a member of that organization.
 *
 * The one membership question the doors onto a paused run ask, beside the
 * question each already asks of the caller (the run's starter, or a holder of
 * the run-state read grant): `GET /automation/:name/runs/:runId/screen`,
 * `POST /automation/:name/runs/:runId/resume` (`domains/automation.ts`) and the
 * MCP `resume_run` tool with its host door (`resumeActionRun`,
 * `domains/mcp.ts`). It holds for both halves of that question: being the
 * run's starter, or holding the grant, is no membership.
 *
 * The caller's side is the shared rule over the execution context
 * (`admitsOrganizationRecord`, `@objectstack/core`). The run's side is the
 * automation service's own answer, `suspendedRunOrganization`
 * (`IAutomationService`): the organization the run is stored under. A service
 * without that member admits nobody the rule bounds: a door never admits on an
 * answer it could not read. The caller gets the door's own refusal, whatever
 * the run, so the cause goes to the server log.
 *
 * ## A store that cannot be read is no refusal
 *
 * A read that throws admits nobody either, but it is an outage and not a
 * verdict on the caller: a door that answered its refusal then would tell the
 * run's own starter that the run is not theirs. So while the store cannot be
 * read, every door onto a paused run gives one answer, to every caller and for
 * every id: {@link PAUSED_RUN_STORE_DOWN_MESSAGE} under the engine's own
 * `STORE_UNAVAILABLE` / 503. A door asks before it refuses a caller or answers
 * that there is no such run ({@link pausedRunStoreIsDown}), and before it
 * admits one ({@link pausedRunMembership}'s `down`), so an outage admits
 * nobody and the answer tells nobody anything of the run.
 *
 * ## What a caller who is no member is told: what they are told of an unknown id
 *
 * The doors tell such a caller nothing of the run, not even that it is there
 * ({@link pausedRunMembership}'s `outside`), and neither does the address: a
 * bare flow name two packages hold is settled by the run only for a caller the
 * run is served to ({@link runAddressReads}).
 */

import { admitsOrganizationRecord, isOutsideEveryOrganization, memberOrganizationsOf } from '@objectstack/core';
import type { IAutomationService } from '@objectstack/spec/contracts';
import { serviceBehindView } from './flow-slot-view.js';

/** The one level this module logs at; the dispatcher's host logger, or `console`. */
export interface AdmissionLogger {
    warn(message: string, meta?: Record<string, unknown>): void;
}

/**
 * The automation services already named in the log for having no
 * `suspendedRunOrganization`: once each, not once per request. An addressed
 * flow reaches this through a view built for the request, so the service behind
 * the view is the one kept.
 */
const namedWithoutReader = new WeakSet<object>();

/** What a caller is told in an outage, whoever they are and whatever the run: it names neither. */
export const PAUSED_RUN_STORE_DOWN_MESSAGE =
    'The store that holds paused runs is unavailable right now, so nothing was read or changed. Try again shortly.';

/**
 * The service's own answer for the paused run `runId`: the organization it is
 * stored under, or `null` when no paused run answers to the id. When it gives
 * none, the cause is told to `logger`: `unreadable` for a service that cannot
 * be asked, `down` for a read that threw. Never throws.
 */
async function pausedRunOrganizationOf(
    automation: unknown,
    runId: string,
    logger: AdmissionLogger,
): Promise<{ organizationId: string | null } | null | 'unreadable' | 'down'> {
    const read = (automation as Partial<IAutomationService> | null | undefined)?.suspendedRunOrganization;
    if (typeof read !== 'function') {
        const service = automation && typeof automation === 'object' ? serviceBehindView(automation) : undefined;
        if (service && !namedWithoutReader.has(service)) {
            namedWithoutReader.add(service);
            logger.warn(
                '[automation] the automation service does not implement suspendedRunOrganization, so nobody can be '
                    + 'shown to be a member of a paused run\'s organization: every person but a platform administrator '
                    + 'is refused at the resume and screen doors. Fix: implement '
                    + 'IAutomationService.suspendedRunOrganization on that service.',
                { runId },
            );
        }
        return 'unreadable';
    }
    try {
        return (await read.call(automation, runId)) ?? null;
    } catch (err) {
        logger.warn(
            '[automation] the organization of a paused run could not be read, so the resume and screen doors answer '
                + '503 STORE_UNAVAILABLE. Fix the read (see error); the run stays paused and can be resumed afterwards.',
            { runId, error: err instanceof Error ? err.message : String(err) },
        );
        return 'down';
    }
}

/**
 * Whether the store that holds the paused run `runId` cannot be read now: the
 * question a door onto a paused run asks before it refuses a caller, or
 * answers that there is no such run, because in an outage either would rest on
 * a read that did not happen. `false` for a service without the read: that is
 * no outage. Consumes nothing and never throws.
 */
export async function pausedRunStoreIsDown(
    automation: unknown,
    runId: string,
    logger: AdmissionLogger = console,
): Promise<boolean> {
    if (typeof (automation as Partial<IAutomationService> | null | undefined)?.suspendedRunOrganization !== 'function') return false;
    return (await pausedRunOrganizationOf(automation, runId, logger)) === 'down';
}

/**
 * What membership says of the caller `ec` and the paused run `runId`:
 *
 *  - `member`: a member of the run's organization, or a caller the rule does
 *    not bound (the system, platform standing), whose store is asked only
 *    whether it can be read. An id no paused run answers to is no organization's, so it is
 *    a `member`'s to a member of any;
 *  - `outside`: no member of it. The door answers as for an id nobody holds;
 *  - `unreadable`: the service cannot say, which admits nobody and says
 *    nothing of the run either, since every id reads so. `logger` is told why;
 *  - `down`: the read threw, whoever the caller is. Nobody is admitted, and
 *    nobody is refused either: the door answers that the store is unavailable.
 *    `logger` is told why.
 *
 * Consumes nothing and never throws.
 */
export async function pausedRunMembership(
    automation: unknown,
    runId: string,
    ec: unknown,
    logger: AdmissionLogger = console,
): Promise<'member' | 'outside' | 'unreadable' | 'down'> {
    if (memberOrganizationsOf(ec) === undefined) return await pausedRunStoreIsDown(automation, runId, logger) ? 'down' : 'member';
    const paused = await pausedRunOrganizationOf(automation, runId, logger);
    if (typeof paused === 'string') return paused;
    return admitsOrganizationRecord(ec, paused?.organizationId ?? null) ? 'member' : 'outside';
}

/**
 * The reads by which a bare run door on a flow name two packages hold finds the
 * run's own slot (`runSlotView`) for the caller `ec`: the service's own where
 * the caller is a member of the paused run's organization or nothing bounds
 * them, the service's reads within their organizations for a run that is not
 * paused, and none for any other run, so its address answers as an unknown
 * run's does. Never throws.
 */
export async function runAddressReads(
    automation: Partial<IAutomationService>,
    runId: string,
    ec: unknown,
    logger: AdmissionLogger = console,
): Promise<object> {
    const organizations = memberOrganizationsOf(ec);
    if (organizations === undefined) return automation;
    const paused = await pausedRunOrganizationOf(automation, runId, logger);
    if (typeof paused === 'string') return {};
    if (paused) return admitsOrganizationRecord(ec, paused.organizationId) ? automation : {};
    if (isOutsideEveryOrganization(ec) || typeof automation.runReadsWithin !== 'function') return {};
    return automation.runReadsWithin([...organizations, null]);
}
