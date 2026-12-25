// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4, D7] Who may act on an organization's synced data: remove one
 * mapping's rows (`./automation-sync-purge.ts`), start a pull now
 * (`./automation-sync-run.ts`), or read a source to see what a pull would copy
 * (`./automation-source-trial.ts`). One gate, so the doors cannot disagree.
 *
 * A person who holds `setup.write`, signed in, in their current organization.
 * Never a member's right, and never a caller acting for someone (an agent, an
 * OAuth token, an API key). A session is asked for positively, as the `/keys`
 * door does: a request whose credential was not recorded is refused too. A
 * system context is not exempt: an in-process caller has the service itself.
 *
 * It runs ahead of the service probe and of any body check, so a caller without
 * the grant learns nothing about either.
 */

import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import type { HttpDispatcherResult, HttpProtocolContext } from '../http-dispatcher.js';

/** The capability every act needs, judged in the caller's current organization. */
const SYNC_ADMIN_CAPABILITY = 'setup.write';

/** One door's own words in the four refusals. */
export interface SyncAdminAct {
    /** What the act is and does, up to the comma: "Purging synced rows removes them for good, so". */
    readonly because: string;
    /** The act as a subject: "Purging synced rows". */
    readonly act: string;
    /** The whole refusal of a request with no current organization. */
    readonly noOrganization: string;
    /** A second capability the act needs beside `setup.write`. */
    readonly alsoNeeds?: string;
}

/**
 * `403 PERMISSION_DENIED` for a caller acting for someone (`delegated`, the
 * kind `connectorConnectionDelegatedCaller` read), for one no session admitted,
 * for one without the capability, and for one with no current organization. The
 * first two are both asked: an OAuth token's admission reads `session`, and an
 * absent admission is no named kind.
 */
export function refuseUngrantedSyncAct(
    deps: DomainHandlerDeps,
    context: HttpProtocolContext,
    delegated: string | undefined,
    words: SyncAdminAct,
): HttpDispatcherResult | undefined {
    const ec = context?.executionContext;
    const refuse = (message: string): HttpDispatcherResult =>
        ({ handled: true, response: deps.error(message, 403, { code: 'PERMISSION_DENIED' }) });
    if (delegated) {
        return refuse(
            `${words.because} an administrator does it from a signed-in session. `
            + 'An agent, an AI service account, an OAuth token or an API key cannot, whatever it holds.',
        );
    }
    if (context?.admission?.credential !== 'session') {
        return refuse(
            `${words.because} an administrator does it from a signed-in session, and this request carries none. `
            + 'Sign in and take this step yourself.',
        );
    }
    const held = ec?.systemPermissions ?? [];
    for (const needed of [SYNC_ADMIN_CAPABILITY, ...(words.alsoNeeds ? [words.alsoNeeds] : [])]) {
        if (!held.includes(needed)) return refuse(`${words.act} needs the \`${needed}\` capability in your current organization.`);
    }
    if (!ec?.tenantId) return refuse(words.noOrganization);
    return undefined;
}

/**
 * The refusals whose `details` are written for the caller, by `name`: most
 * of the classes are the automation service's, which this package does not import.
 */
const SYNC_REFUSALS: ReadonlySet<unknown> = new Set(['PullJobStartError', 'ConnectorPullError', 'SyncPurgeError', 'SourceTrialError']);

/**
 * The answer of a refused start of a pull, a purge or a test read. Its `reason`, the run in
 * the way (`runId`) and what the refusal names itself (`details`: a purge's
 * `references`) go into `error.details`: a screen says them in its reader's
 * language and opens what they name, and reads no sentence for any of them.
 * Any other error keeps the answer `errorFromThrown` gives it, which withholds
 * what a fault carries.
 */
export function syncRefusalResponse(deps: DomainHandlerDeps, error: unknown): NonNullable<HttpDispatcherResult['response']> {
    const response = deps.errorFromThrown(error, 500);
    const { name, reason, runId, details } = (error ?? {}) as { name?: unknown; reason?: unknown; runId?: unknown; details?: unknown };
    if (!SYNC_REFUSALS.has(name) || typeof reason !== 'string') return response;
    const answered = response.body.error;
    return {
        ...response,
        body: {
            ...response.body,
            error: {
                ...answered,
                details: {
                    ...answered.details,
                    ...(typeof details === 'object' ? details : {}),
                    reason,
                    ...(typeof runId === 'string' ? { runId } : {}),
                },
            },
        },
    };
}
