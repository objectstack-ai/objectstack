// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47112] The person who started an import job reads it without a grant on
 * `sys_import_job`.
 *
 * The job row is engine-owned: the import route writes it as the system, so a
 * person who may import into an object can start a job without holding any
 * permission on the job object. Its progress, results, cancel and undo then
 * answered 403, and the import wizard called a finished import a failure.
 *
 * So the import-job routes ask first whether the job is the caller's own, and
 * read an own job as the system. Own means both:
 *
 *  - `created_by` is the caller. The route that starts the job stamps it from
 *    the session, and nobody can write the column through the data API.
 *  - the job is in the organization the caller works in, or, when no
 *    organization is active, in one the caller is a member of. A person who has
 *    left an organization reads no job of it.
 *
 * ⛔ Every other job is read as the caller, so it answers what the caller's
 * permissions say. And this opens the job row alone: an undo still deletes and
 * restores the records under the caller's own permissions.
 */

type JobRow = Record<string, unknown>;

/** What of the caller's execution context decides whose job a row is. */
interface JobCaller {
    userId?: string;
    tenantId?: string;
    accessible_org_ids?: string[];
    isSystem?: boolean;
}

/** The organizations a caller's own jobs are looked for in. */
function organizationsOf(caller: JobCaller): string[] {
    return caller.tenantId ? [caller.tenantId] : caller.accessible_org_ids ?? [];
}

/**
 * The `created_by` of the caller's own jobs, or `undefined` for a caller who has
 * none to ask for: nobody signed in, a person of no organization, or the system
 * itself, which reads every job anyway.
 */
export function importJobStarter(context: unknown): string | undefined {
    const caller = (context ?? {}) as JobCaller;
    if (caller.isSystem === true || !caller.userId) return undefined;
    return organizationsOf(caller).length > 0 ? caller.userId : undefined;
}

/** Whether the job row is one the caller started. A row without an organization is of a deployment that keeps none on it. */
export function isOwnImportJob(row: JobRow | null | undefined, context: unknown): boolean {
    const starter = importJobStarter(context);
    if (!row || starter === undefined || row.created_by !== starter) return false;
    const organization = row.organization_id;
    return organization == null || organizationsOf(context as JobCaller).includes(String(organization));
}

/** Whether a read was refused because the caller holds no read permission on the object, and for no other reason. */
export function isReadRefusal(error: unknown): boolean {
    return (error as { code?: unknown } | null | undefined)?.code === 'PERMISSION_DENIED';
}
