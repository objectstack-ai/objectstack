// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether a flow run ran the body of its flow armed now: the witness a
 * decided request's `flow_route.outcome.ended` stands on
 * (`ApprovalService.attachFlowRoute`; the contract is `ApprovalRequestRow`'s
 * `flow_route` in `@objectstack/spec/contracts`).
 *
 * "Ended" reads the body armed now (does it hold a `subflow` or `map` node?),
 * so it may only be served for a run that ran that body. The witness is the
 * body's CONTENT: the checksum the run recorded of the body it ran
 * (`AutomationEngine.getRunFlowChecksum`, kept on the run's durable row)
 * against the checksum of the body armed now
 * (`AutomationEngine.getFlowBodyChecksum`). Both are `hashSpec(body, 'flow')`,
 * the identity the metadata history keys a stored flow's versions by, so:
 *
 *  - a restart, or a re-registration of the same content (a package reload,
 *    a save that changed nothing), keeps the answer: the content is the same;
 *  - an edit, a rollback, or a body this process received later or earlier
 *    than the process that ran the run, changes the content, so the run is
 *    not judged by the body armed now, however the registrations are timed.
 *
 * It replaces a witness built on this process's registration history (the
 * newest registration, registered before the run started), which every
 * restart and re-registration defeated, and which a rollback undone after the
 * run started, or a replica that registered an edit before another replica
 * started the run on the older body, could satisfy for a body the run did not
 * run.
 *
 * Fail-closed: no answer, a missing reader, a run that recorded no checksum
 * (one that finished before runs kept it), a body that has none, or a read
 * that throws, is "not known", never a guess.
 */

/** The two engine reads the witness needs. Both optional: absent, nothing is witnessed. */
export interface RunBodyWitnessReader {
  /** The content checksum of the body run `runId` ran, as its durable row records it. */
  getRunFlowChecksum?(runId: string): Promise<string | undefined>;
  /** The content checksum of `flow`, a body the engine holds. */
  getFlowBodyChecksum?(flow: unknown): string | undefined;
}

/** Whether run `runId` provably ran `flow`, a body the engine holds now. */
export async function ranArmedBody(
  automation: RunBodyWitnessReader | undefined,
  runId: string,
  flow: unknown,
): Promise<boolean> {
  if (typeof automation?.getRunFlowChecksum !== 'function' || typeof automation.getFlowBodyChecksum !== 'function') {
    return false;
  }
  try {
    const armed = automation.getFlowBodyChecksum(flow);
    if (typeof armed !== 'string' || armed === '') return false;
    const ran = await automation.getRunFlowChecksum(runId);
    return ran === armed;
  } catch {
    return false;
  }
}
