// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0093 D8.1] Who reads a flow's runs is a member of their organization:
 * whose runs the read grant on `sys_automation_run` serves a caller.
 *
 * Asked after the grant by every door that admits on it: the run reads behind
 * `GET /automation/:name/runs` and `GET /automation/:name/runs/:runId`, bare
 * and addressed, and the grant's half of a paused run's screen and resume
 * (`domains/automation.ts`). The grant is no membership, and it is resolved
 * for the active organization, so the grant and the run speak of one
 * organization: where the organization wall stands, these doors serve a person
 * the runs `/data/sys_automation_run` serves them. Where there is no wall
 * between organizations, the memberships decide.
 *
 * The caller's side is the shared rule over the execution context
 * (`servedOrganizations`, `@objectstack/core`), which takes the wall's own
 * verdict for the posture in force. The runs' side is the automation service's
 * own narrowed reads, `runReadsWithin` (`IAutomationService`), which takes the
 * organizations before its window, so a page is full and `hasMore` speaks of
 * what this caller may be served. A service without that member serves nobody
 * the rule bounds.
 */

import { servedOrganizations, servesOrganization, type ServedOrganizations } from '@objectstack/core';
import type { IAutomationService } from '@objectstack/spec/contracts';
import type { DomainHandlerDeps } from './domain-handler-registry.js';
import { readEffectiveTenancyPosture } from './domains/activation-gate.js';
import type { HttpProtocolContext } from './http-dispatcher.js';

/** The two run reads the doors make. */
export type RunReads = Pick<IAutomationService, 'listRunsPage' | 'getRun'>;

/**
 * The organizations whose runs the grant serves the caller of `context`,
 * `undefined` for one nothing bounds (the system, platform standing). A
 * posture that cannot be read throws (`AuthzStoreUnavailableError`).
 */
async function runOrganizationsServed(deps: DomainHandlerDeps, context: HttpProtocolContext): Promise<ServedOrganizations | undefined> {
    const ec = context?.executionContext;
    // The system costs no read.
    if (ec?.isSystem === true) return undefined;
    return servedOrganizations(ec, await readEffectiveTenancyPosture(deps, context));
}

/**
 * The run reads the caller of `context` is served through: the service's own
 * for a caller nothing bounds, the reads within the caller's organizations for
 * everyone else, and `undefined` where the service cannot make those.
 */
export async function runReadsFor(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    automation: Partial<IAutomationService>,
): Promise<RunReads | undefined> {
    const organizations = await runOrganizationsServed(deps, context);
    if (organizations === undefined) return automation;
    return typeof automation.runReadsWithin === 'function' ? automation.runReadsWithin(organizations) : undefined;
}

/**
 * Whether the grant reaches the paused run `runId` for the caller of
 * `context`; `undefined` when that cannot be read (a posture, an organization,
 * a service without the read), which admits nobody the rule bounds. Never
 * throws. An id no paused run answers to belongs to no
 * organization, so there is nothing to refuse and the door's own not-found
 * answer stands.
 */
export async function grantReachesPausedRun(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    automation: Partial<IAutomationService>,
    runId: string,
): Promise<boolean | undefined> {
    try {
        const organizations = await runOrganizationsServed(deps, context);
        if (organizations === undefined) return true;
        if (typeof automation.suspendedRunOrganization !== 'function') return undefined;
        const run = await automation.suspendedRunOrganization(runId);
        return run === null || servesOrganization(organizations, run.organizationId);
    } catch {
        return undefined;
    }
}
