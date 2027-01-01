// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A paused run that waits for nothing more: its pause was restored, and it
 * holds the result of the flow it called. It shows no screen, as a run parked
 * on an approval or a timer shows none, and the doors onto a paused run tell
 * the two apart here: `GET /automation/:name/runs/:runId/screen`
 * (`domains/automation.ts`) and the MCP `resume_run` tool (`domains/mcp.ts`).
 */

import type { IAutomationService } from '@objectstack/spec/contracts';

/** What the screen read tells a caller who may read the run's screen, beside `details.readyToContinue`. */
export const READY_TO_CONTINUE_MESSAGE =
    'No pending screen for run: it already has the answers it asked for and only needs to be continued. '
    + 'Resume it with an empty body. Values sent with the resume are not used.';

/**
 * `IAutomationService.isSuspendedRunReadyToContinue`, `false` for a service
 * that does not offer it. A store that cannot be read throws.
 */
export async function isRunReadyToContinue(
    automation: Partial<IAutomationService>, runId: string, screenNodeId?: string, screenVisitId?: string,
): Promise<boolean> {
    if (typeof automation.isSuspendedRunReadyToContinue !== 'function') return false;
    return automation.isSuspendedRunReadyToContinue(runId, screenNodeId, screenVisitId);
}
