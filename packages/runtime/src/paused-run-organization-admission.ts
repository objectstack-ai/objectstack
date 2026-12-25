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
 * without that member, or a read that throws, admits nobody the rule bounds: a
 * door never admits on an answer it could not read. The caller gets the door's
 * own refusal, whatever the run, so the cause goes to the server log.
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

/**
 * The service's own answer for the paused run `runId`: the organization it is
 * stored under, `null` when no paused run answers to the id, and `undefined`
 * when that could not be read, with the cause told to `logger`. Never throws.
 */
async function pausedRunOrganizationOf(
    automation: unknown,
    runId: string,
    logger: AdmissionLogger,
): Promise<{ organizationId: string | null } | null | undefined> {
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
        return undefined;
    }
    try {
        return (await read.call(automation, runId)) ?? null;
    } catch (err) {
        logger.warn(
            '[automation] the organization of a paused run could not be read, so the caller was refused at the resume '
                + 'or screen door. Fix the read (see error); the run stays paused and can be resumed afterwards.',
            { runId, error: err instanceof Error ? err.message : String(err) },
        );
        return undefined;
    }
}

/**
 * What membership says of the caller `ec` and the paused run `runId`:
 *
 *  - `member`: a member of the run's organization, or a caller the rule does
 *    not bound. An id no paused run answers to is no organization's, so it is
 *    a `member`'s to a member of any;
 *  - `outside`: no member of it. The door answers as for an id nobody holds;
 *  - `unreadable`: the service could not say, which admits nobody and says
 *    nothing of the run either, since every id reads so. `logger` is told why.
 *
 * Consumes nothing and never throws.
 */
export async function pausedRunMembership(
    automation: unknown,
    runId: string,
    ec: unknown,
    logger: AdmissionLogger = console,
): Promise<'member' | 'outside' | 'unreadable'> {
    // A caller the rule does not bound (the system, platform standing) costs no read.
    if (memberOrganizationsOf(ec) === undefined) return 'member';
    const paused = await pausedRunOrganizationOf(automation, runId, logger);
    if (paused === undefined) return 'unreadable';
    return admitsOrganizationRecord(ec, paused?.organizationId ?? null) ? 'member' : 'outside';
}

/**
 * Whether the caller `ec` may continue the paused run `runId`, or read its
 * screen, as far as membership decides it: {@link pausedRunMembership}'s
 * `member`. A run whose organization cannot be read admits nobody the rule
 * bounds, and `logger` is told why.
 */
export async function admitsPausedRunOrganization(
    automation: unknown,
    runId: string,
    ec: unknown,
    logger: AdmissionLogger = console,
): Promise<boolean> {
    return (await pausedRunMembership(automation, runId, ec, logger)) === 'member';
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
    if (paused === undefined) return {};
    if (paused) return admitsOrganizationRecord(ec, paused.organizationId) ? automation : {};
    if (isOutsideEveryOrganization(ec) || typeof automation.runReadsWithin !== 'function') return {};
    return automation.runReadsWithin([...organizations, null]);
}
