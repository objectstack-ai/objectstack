// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The organization rule on a person's in-app notices at the GENERIC data door
 * ([ADR-0093 D8.1, as amended]): a read of `sys_inbox_message`, or of the
 * receipts that hold its read-state, returns the rows of the organizations the
 * reader is a current member of. A notice of an organization is served to a
 * member of it, and that is judged on each request.
 *
 * ## One rule, two doors
 *
 * The inbox door (`GET /notifications`, `MessagingService.listInbox`) applies
 * the same rule with the same filter to every member. For a person who is a
 * member of none the two differ, this door being the stricter: it serves them
 * no row, and the inbox door still lists a notice that names no organization.
 * Both objects also declare
 * `enable.apiMethods: ['get', 'list']`, so the console's bell and every other
 * reader of the data door ask here. ⛔ Nothing in this module decides who is a
 * member: the set and the filter are `@objectstack/core`'s
 * (`memberOrganizationsOf`, `memberOrganizationsWhere`). Whose rows they are is
 * the row-level policy's question (`user_id`), and stays there.
 *
 * ## The narrowing
 *
 * A conjunct of `ast.where` on `find`, `findOne`, `count` and `aggregate`, so a
 * list, its `total`, a grouped count and a by-id read (a missing row, `404`)
 * answer alike, under every tenancy posture. A row that names no organization
 * is served to a member of any organization, and to nobody who is a member of
 * none (`admitsOrganizationRecord`).
 *
 * Not narrowed, as at the inbox door: the system's own reads (every read and
 * write this service makes), a caller in platform-administrator standing, and a
 * context that names no user or carries no membership set. A context-less
 * programmatic call on a bare kernel is not narrowed either, as for the sibling
 * read seams: every real transport carries a context.
 *
 * No write needs a gate: both objects are `engine-owned`, so the data door
 * refuses every write a person makes to them, and marking a notice read is the
 * inbox door's (`markRead`, bounded there).
 */

import { memberOrganizationsOf, memberOrganizationsWhere } from '@objectstack/core';
import { INBOX_OBJECT, RECEIPT_OBJECT } from './inbox-channel.js';

/** The engine reads this gate narrows. */
const GATED_READS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/** No real row matches it: what a person who is a member of no organization is served. */
const SERVE_NOTHING: Readonly<Record<string, unknown>> = Object.freeze({ id: '__inbox_row_not_served__' });

/** The engine slice the gate registers on. */
export interface InboxOrganizationReadGateEngine {
    registerMiddleware?(
        fn: (ctx: any, next: () => Promise<void>) => Promise<void>,
        options?: { object?: string },
    ): void;
}

/** The conjunct the rule adds to a read made as `context`, or `undefined` for a reader it does not bound. */
function organizationConjunct(context: unknown): Readonly<Record<string, unknown>> | undefined {
    const organizations = memberOrganizationsOf(context);
    return organizations?.length === 0 ? SERVE_NOTHING : memberOrganizationsWhere(organizations);
}

/**
 * Install the gate on the inbox rows and on their receipts. Answers whether it
 * was installed: an engine without a middleware registry cannot host it.
 */
export function installInboxOrganizationReadGate(engine: InboxOrganizationReadGateEngine | null | undefined): boolean {
    if (!engine || typeof engine.registerMiddleware !== 'function') return false;
    for (const object of [INBOX_OBJECT, RECEIPT_OBJECT]) {
        engine.registerMiddleware(
            async (ctx, next) => {
                const ast = ctx?.ast as { where?: unknown } | undefined;
                if (!GATED_READS.has(ctx?.operation) || !ast || !ctx.context) return next();
                const conjunct = organizationConjunct(ctx.context);
                if (conjunct) ast.where = ast.where ? { $and: [ast.where, conjunct] } : conjunct;
                return next();
            },
            { object },
        );
    }
    return true;
}
