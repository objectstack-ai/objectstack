// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D10] A delegated agent resumes only a run that carries its own
 * delegation. Stated once for every door that resumes a paused run on a
 * caller's request: the MCP `resume_run` tool and its host door
 * (`resumeActionRun`, `domains/mcp.ts`) and
 * `POST /automation/:name/runs/:runId/resume` (`domains/automation.ts`).
 *
 * A resumed segment runs on the context the run stored, never on the resuming
 * caller's. A run an OAuth-delegated agent started stores that delegation
 * (`flowRunPrincipal`), so its every segment is bounded by the agent's scope
 * ceiling and the delegator's own grants. A run the person started herself, a
 * run moved to a decider, a system run, or a run another agent started stores
 * something else. So a caller whose envelope carries `onBehalfOf` is admitted
 * only when the run's stored context carries the same delegator AND the same
 * agent client (`performedBy.clientId`); every other resume by such a caller
 * is refused 403 `PERMISSION_DENIED`, before the engine is asked, so nothing
 * is consumed and the run stays parked for the person.
 *
 * A caller with no `onBehalfOf` (a person, an AI service account, a system
 * context) is not judged here: each door's own rule stands for it.
 *
 * The stored delegation is read through the engine's
 * `suspendedRunDelegation` (`@objectstack/service-automation`). A service
 * without it, or a read that throws, refuses a delegated caller: a door never
 * admits on an answer it could not read.
 */

export const DELEGATED_RESUME_DENY_STATUS = 403;
export const DELEGATED_RESUME_DENY_CODE = 'PERMISSION_DENIED';

/** The refusal sentence: the rule, and what the person can do instead. */
export function delegatedResumeDenyMessage(runId: string): string {
    return (
        `Run '${runId}' cannot be resumed by this agent: an agent acting for a user resumes only a run that the same `
        + 'agent started for that same user. Ask the user to continue the run themselves.'
    );
}

interface StoredDelegation {
    onBehalfOf?: { userId?: unknown };
    clientId?: unknown;
}

/**
 * The refusal message when `ec` is an OAuth-delegated agent and the paused run
 * `runId` does not carry that agent's delegation; `undefined` when the caller
 * is not a delegated agent, or is the one that started the run for the same
 * person. Never throws.
 */
export async function delegatedResumeRefusal(
    automation: unknown,
    runId: string,
    ec: unknown,
): Promise<string | undefined> {
    const caller = ec as { onBehalfOf?: { userId?: unknown } | null; performedBy?: { clientId?: unknown } | null } | null | undefined;
    const delegator = caller?.onBehalfOf?.userId;
    if (typeof delegator !== 'string' || delegator === '') return undefined;
    const clientId = caller?.performedBy?.clientId;
    const read = (automation as { suspendedRunDelegation?: (runId: string) => Promise<StoredDelegation | null> } | null | undefined)
        ?.suspendedRunDelegation;
    if (typeof clientId !== 'string' || clientId === '' || typeof read !== 'function') {
        return delegatedResumeDenyMessage(runId);
    }
    let stored: StoredDelegation | null;
    try {
        stored = await read.call(automation, runId);
    } catch {
        return delegatedResumeDenyMessage(runId);
    }
    const admitted = stored?.onBehalfOf?.userId === delegator && stored?.clientId === clientId;
    return admitted ? undefined : delegatedResumeDenyMessage(runId);
}
