// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The execution context a declared job RUNS AS. One builder for all three run
 * forms: a `body`'s `ctx.api` (`sandbox/body-runner.ts`), a `handler`'s
 * `JobHandlerContext.executionContext` and a `pull`'s target read and writes
 * (`app-artifact-handlers.ts` on its schedule, `pull-job-start.ts` where a
 * person starts it now).
 *
 * A leaf: the job binder imports the body runner, and both build this context.
 */

import { appAuthoredSystemContext, type AppAutomationOwner } from '@objectstack/core';

/** The envelope of one job run: the system, in the job's organization where it has one. */
export interface JobExecutionContext {
    isSystem: true;
    tenantId?: string;
}

/**
 * The system context of one job run, carrying the job's organization as
 * `tenantId` (the field the tenancy guard reads) where it has one; with none,
 * no `tenantId` key is written at all. A job has no caller, so there is no
 * envelope to spread. Fresh per run, never a shared constant: an execution
 * envelope is a value the engine may extend (a transaction joins it).
 *
 * A job is app-authored automation, so its context comes from the one
 * constructor of app-authored code's system context
 * (`appAuthoredSystemContext`, `@objectstack/core`) and carries the `'job'`
 * provenance mark: what a job writes is judged as the app's other automation is.
 * `owner` is whose job it is, `undefined` where no one package declares it.
 */
export function jobExecutionContext(organization: string | undefined, owner: AppAutomationOwner | undefined): JobExecutionContext {
    return appAuthoredSystemContext('job', organization ? { tenantId: organization } : undefined, owner);
}
