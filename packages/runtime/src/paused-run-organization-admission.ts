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
 * door never admits on an answer it could not read.
 */

import { admitsOrganizationRecord, memberOrganizationsOf } from '@objectstack/core';
import type { IAutomationService } from '@objectstack/spec/contracts';

/**
 * Whether the caller `ec` may continue the paused run `runId`, or read its
 * screen, as far as membership decides it. Consumes nothing and never throws:
 * a run whose organization cannot be read admits nobody the rule bounds.
 */
export async function admitsPausedRunOrganization(automation: unknown, runId: string, ec: unknown): Promise<boolean> {
    // A caller the rule does not bound (the system, platform standing) costs no read.
    if (memberOrganizationsOf(ec) === undefined) return true;
    const read = (automation as Partial<IAutomationService> | null | undefined)?.suspendedRunOrganization;
    if (typeof read !== 'function') return false;
    try {
        return admitsOrganizationRecord(ec, (await read.call(automation, runId))?.organizationId ?? null);
    } catch {
        return false;
    }
}
