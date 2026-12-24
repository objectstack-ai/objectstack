// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D10] The delegation a paused run carries, read for the doors that
 * resume a run on a caller's request: a delegated agent resumes only a run
 * that carries its own delegation.
 *
 * A resumed segment runs on the context the run stored when it paused, never
 * on the resuming caller's. So a door that admits an OAuth-delegated agent's
 * resume asks what that stored context is first: the delegator it acts for
 * (`onBehalfOf`) and the agent client that started it (`performedBy.clientId`,
 * set by the launch door beside the delegation). A run that carries neither
 * acts for nobody but its own user, and the agent is not that user.
 *
 * Read-only: it reads the suspension and consumes nothing. It reads the store
 * strictly, as {@link AutomationEngine.hasSuspendedRun} does, so an outage
 * throws and a door never admits on an unknown answer.
 */

import type { SuspendedRun } from './engine-resume.js';
import { runOnBehalfOf, type RunDelegation } from './runtime-identity.js';

/** What a paused run's stored context says about who it runs for. */
export interface SuspendedRunDelegation {
    /** The person the run acts for, when an OAuth-delegated agent started it. */
    onBehalfOf?: RunDelegation;
    /** The OAuth client of the agent that started it, beside {@link onBehalfOf}. */
    clientId?: string;
}

/**
 * The delegation the suspension behind `runId` carries, `{}` when it carries
 * none, or `null` when no run is suspended under that id.
 */
export async function suspendedRunDelegation(
    load: (runId: string) => Promise<SuspendedRun | null>,
    runId: string,
): Promise<SuspendedRunDelegation | null> {
    const run = await load(runId);
    if (!run) return null;
    const onBehalfOf = runOnBehalfOf(run.context);
    if (!onBehalfOf) return {};
    const clientId = (run.context as { performedBy?: { clientId?: unknown } } | undefined)?.performedBy?.clientId;
    return typeof clientId === 'string' && clientId !== '' ? { onBehalfOf, clientId } : { onBehalfOf };
}

/** Which organization a paused run belongs to; `null` when it names none. */
export interface SuspendedRunOrganization {
    organizationId: string | null;
}

/**
 * [ADR-0093 D8.1, as amended] The organization the suspension behind `runId`
 * belongs to, or `null` when no run is suspended under that id: what the doors
 * that continue a paused run, or read its screen, check the caller's
 * membership against (who continues a run of an organization is a member of
 * it).
 *
 * `organizationOf` is the answer the store stamps on the run's own row (the
 * organization of the record the run is about, then the acting tenant), so
 * the door and the row name one organization. Read-only and strict, as
 * {@link suspendedRunDelegation}: an outage throws, and a door admits nobody
 * on it.
 */
export async function suspendedRunOrganization(
    load: (runId: string) => Promise<SuspendedRun | null>,
    organizationOf: ((run: SuspendedRun) => string | null) | undefined,
    runId: string,
): Promise<SuspendedRunOrganization | null> {
    const run = await load(runId);
    if (!run) return null;
    const named = organizationOf ? organizationOf(run) : run.context?.tenantId;
    return { organizationId: typeof named === 'string' && named !== '' ? named : null };
}
