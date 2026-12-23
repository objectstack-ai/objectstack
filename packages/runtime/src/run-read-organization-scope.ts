// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0093 D8.1] Who reads a flow's runs is a member of their organization.
 *
 * The run reads behind `GET /automation/:name/runs` and
 * `GET /automation/:name/runs/:runId` (`domains/automation.ts`), bare and
 * addressed. They ask this after the grant on `sys_automation_run`, which is
 * no membership. The sibling for a run that is paused, its screen and its
 * resume, is `paused-run-organization-admission.ts`.
 *
 * The caller's side is the shared rule over the execution context
 * (`memberOrganizationsOf`, `@objectstack/core`). The runs' side is the
 * automation service's own narrowed reads, `runReadsWithin`
 * (`IAutomationService`), which takes the organizations before its window, so
 * a page is full and `hasMore` speaks of what this caller may be served. A
 * service without that member serves nobody the rule bounds.
 */

import { memberOrganizationsOf } from '@objectstack/core';
import type { IAutomationService } from '@objectstack/spec/contracts';

/** The two run reads the doors make. */
export type RunReads = Pick<IAutomationService, 'listRunsPage' | 'getRun'>;

/**
 * The run reads the caller `ec` is served through: the service's own for a
 * caller the rule does not bound (the system, platform standing), the reads
 * within the caller's organizations for everyone else, and `undefined` where
 * the service cannot make those.
 */
export function runReadsFor(automation: Partial<IAutomationService>, ec: unknown): RunReads | undefined {
    const organizations = memberOrganizationsOf(ec);
    if (organizations === undefined) return automation;
    return typeof automation.runReadsWithin === 'function' ? automation.runReadsWithin(organizations) : undefined;
}
