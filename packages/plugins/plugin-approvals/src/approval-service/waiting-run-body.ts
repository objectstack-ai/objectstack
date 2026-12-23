// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The flow body a request's step line is drawn from ({@link stepLineBody}):
// the waiting run's own, else the body armed now. A leaf module: it imports
// nothing from `../approval-service.ts`, which imports what it reads from here.

/** The one engine read this module needs. Optional: absent, the armed body is all a reader has. */
export interface WaitingRunBodyReader {
  /** The body the run suspended under `runId` resumes on; `undefined` when none is suspended there. */
  suspendedRunFlow?(runId: string): Promise<any | undefined>;
}

/**
 * The body a request's route and steps are drawn from: while its run waits,
 * the body that run resumes on, so the steps ahead of it carry the names and
 * the order the run will take them in; otherwise `armed`, the body armed now.
 *
 * A run started before a publish changed its flow goes on with the body it
 * started on, and only the engine knows which that is. Display-only: with no
 * run, no such engine read, no suspension, or a read that throws, the answer
 * is `armed`.
 */
export async function stepLineBody(
  automation: WaitingRunBodyReader | undefined,
  runId: string | null | undefined,
  armed: any,
): Promise<any> {
  if (!runId || typeof automation?.suspendedRunFlow !== 'function') return armed;
  try {
    const own = await automation.suspendedRunFlow(runId);
    return own?.nodes?.length ? own : armed;
  } catch {
    return armed;
  }
}
