// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42678] Does the caller hold the object-level edit right a declarative
 * update needs? Asked by MCP `list_actions`, so an `operation: 'update'`
 * action `run_action` would refuse this caller is listed with the refusal.
 *
 * A declarative update writes the record under the caller's own permissions
 * (`executeDeclarativeUpdateAction`), so a caller with no edit right on the
 * object is refused `403 PERMISSION_DENIED` on every record. The author
 * declared no capability, so no gate `list_actions` read before said so: the
 * action was listed as runnable, and an agent offered it.
 *
 * ## The question, and what it does not answer
 *
 * The security service's `explain` for `update` on the object, no record
 * named: the question `run_action` itself asks when the record cannot be read
 * (`refuseUngrantedDeclarativeUpdate`), computed by the enforcement walk and
 * never re-derived here from permission sets. Of its answer only the two
 * object-level refusals count, the capability prerequisite
 * (`required_permissions`) and the edit grant (`object_crud`): each holds
 * whichever record is named. A row-level refusal, even one that hides every
 * row, is a run's to meet, because it is a verdict about records and none is
 * named here.
 *
 * ## No mark without an established refusal
 *
 * No security service, one without `explain`, a throw, or a principal the
 * service could not settle (an agent whose delegating user cannot be resolved)
 * leaves the action unmarked. The run reads a throw as a denial because it is
 * about to write; a listing that did so would state a refusal nobody
 * established.
 *
 * ## The mark's words
 *
 * The refusal is the run's own: composed by `refuseUngrantedDeclarativeUpdate`
 * from the answer already in hand, so the code and the sentence (the caller's
 * locale, the deployment's override) have one producer and the object is asked
 * about once per listing.
 *
 * Where the denial is the delegating user's half of an agent's rights, a run
 * on a record the agent can read answers the same code with the security
 * layer's own technical sentence; the mark keeps the user-facing one.
 *
 * An update that also declares `ai.requiresConfirmation: true` is marked the
 * same for a person or a delegated agent. Its run may ask for the confirmation
 * first; confirming does not make the write allowed.
 *
 * This is a mark and nothing else: nothing is hidden, and the run doors do not
 * read it.
 */

import type { ISecurityService } from '@objectstack/spec/contracts';
import * as actionExec from '../action-execution.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';

/** The refusal a listed action is marked with. */
export interface ActionEditRefusal { code: string; message: string }

/** The two layers of an access explanation that refuse the object, whichever record is named. */
const OBJECT_LEVEL_LAYERS: readonly string[] = ['required_permissions', 'object_crud'];

/**
 * The edit check of ONE listing, for one caller: each object is asked about at
 * most once, however many update actions it carries. Answers the refusal
 * `run_action` would give, or `undefined` for an action this check does not
 * speak to (not a declarative update, bound to no object) and for a caller it
 * established no refusal for.
 */
export function createActionEditGate(
    deps: actionExec.ActionExecutionDeps,
    context: HttpProtocolContext,
    ec: any,
    envId?: string,
): (action: any, objectName: string) => Promise<ActionEditRefusal | undefined> {
    const asked = new Map<string, Promise<ActionEditRefusal | undefined>>();
    return async (action, objectName) => {
        if (!actionExec.isDeclarativeUpdateAction(action) || actionExec.isObjectLessActionKey(objectName)) return undefined;
        let answer = asked.get(objectName);
        if (answer === undefined) {
            answer = objectEditRefusal(deps, context, ec, envId, objectName);
            asked.set(objectName, answer);
        }
        return answer;
    };
}

async function objectEditRefusal(
    deps: actionExec.ActionExecutionDeps,
    context: HttpProtocolContext,
    ec: any,
    envId: string | undefined,
    objectName: string,
): Promise<ActionEditRefusal | undefined> {
    try {
        const security = await deps.resolveService(context, 'security', envId) as Partial<ISecurityService> | undefined;
        if (typeof security?.explain !== 'function') return undefined;
        const decision = await security.explain({ object: objectName, operation: actionExec.DECLARATIVE_UPDATE_OPERATION }, ec);
        if (decision?.allowed !== false || !Array.isArray(decision.layers)) return undefined;
        const denying = new Set<string>(decision.layers.filter((l) => l.verdict === 'denies').map((l) => l.layer));
        if (denying.has('principal') || !OBJECT_LEVEL_LAYERS.some((layer) => denying.has(layer))) return undefined;
    } catch {
        return undefined; // could not be asked: nothing is established, and the run judges the call
    }
    return runRefusal(deps, context, ec, envId, objectName);
}

/** The refusal `run_action` composes for this denial, handed the answer already read. */
async function runRefusal(
    deps: actionExec.ActionExecutionDeps,
    context: HttpProtocolContext,
    ec: any,
    envId: string | undefined,
    objectName: string,
): Promise<ActionEditRefusal | undefined> {
    const denied = { explain: async () => ({ allowed: false }) };
    const answered: actionExec.ActionExecutionDeps = {
        resolveService: (ctx: HttpProtocolContext, name: string, environmentId?: string): any =>
            (name === 'security' ? Promise.resolve(denied) : deps.resolveService(ctx, name, environmentId)),
        getObjectQL: (ctx, environmentId) => deps.getObjectQL(ctx, environmentId),
    };
    try {
        await actionExec.refuseUngrantedDeclarativeUpdate(answered, context, objectName, ec, envId);
        return undefined;
    } catch (refusal) {
        const { code, message } = refusal as { code?: unknown; message?: unknown };
        return typeof code === 'string' && typeof message === 'string' ? { code, message } : undefined;
    }
}
