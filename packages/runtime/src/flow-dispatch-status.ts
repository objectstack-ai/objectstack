// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The #9378 status table for a flow dispatched through
 * `IAutomationService.execute` — ONE definition, read by every door.
 *
 * | engine exit              | reality          | answer                              |
 * |--------------------------|------------------|-------------------------------------|
 * | flow not found           | never dispatched | `404`                               |
 * | flow disabled            | never dispatched | `409` `FLOW_DISABLED`               |
 * | flow has no start node   | never dispatched | `422` `FLOW_NO_START_NODE`          |
 * | node config violates its | never dispatched | `422` `FLOW_INPUT_SCHEMA_INVALID`   |
 * | declared `inputSchema`   |                  | (#10025 — non-retryable)            |
 * | ran and failed           | ran, rejected    | `400` `FLOW_FAILED`                 |
 * | ran and PAUSED           | ran, suspended   | not a refusal — see below           |
 *
 * The `FLOW_INPUT_SCHEMA_INVALID` row TRANSCRIBES the #10025 ruling's
 * spec-recorded contract (registered by the spec seat via commit f90e82024 — see
 * `ERROR_CODE_LEDGER['@objectstack/runtime']` and `AutomationResult.code`):
 * the definition-level guard's verdict is a pure function of the flow
 * definition, so the engine refuses ONCE, never enters its retry loop, and
 * stamps the code with NO `status` — the #9378 never-dispatched class. `422`
 * exactly as `FLOW_NO_START_NODE` (understood request, existing flow,
 * unexecutable definition), and deliberately distinct from it: that one says
 * the definition has nothing to dispatch, this one says a node's config
 * contradicts the schema the definition itself declares.
 *
 * ## The PAUSED row is NON-TERMINAL, and it is written down on purpose (#9510)
 *
 * A run that reaches a pausing node suspends: its continuation is persisted
 * (ADR-0019), it answers `{ success: true, status: 'paused', runId }`, and it
 * finishes later through `resume()`. It is neither a refusal nor a completed
 * run, and it is served as it always has been — the engine result on a `200`,
 * carrying the `runId` (and `screen`) a caller continues it with.
 *
 * It earns a row because it stopped being a single-producer answer. Until #9510
 * only `execute()`'s own catch could pause a triggered run; `executeWithoutRetry`
 * had no suspend arm, so a pause on a RETRY attempt was reported as a failed run
 * with its continuation silently dropped. With that arm restored the same
 * `paused` result now also arrives through `retryExecution` — same shape, second
 * producer. A third state reaching a reader that knows two is how one defect
 * becomes another, so every reader of this table is TOLD the state exists
 * instead of discovering it by falling off the end of
 * {@link classifyFlowRefusal}.
 *
 * ## Why the table is a module and not a mapper inside one route
 *
 * Three doors dispatch a flow through that one service method — the two
 * `trigger` routes (`domains/automation.ts`), the `/actions` route plus the
 * MCP `run_action` bridge (`action-execution.ts`), and declared endpoints
 * (`endpoint-executor.ts`) — and each answered from its own reading of the
 * result. That is how one engine exit got three answers: a DISABLED flow was
 * `409 FLOW_DISABLED` at the trigger door and `400 FLOW_FAILED` at `/actions`
 * — "the flow ran and rejected", a false statement about a dispatch that never
 * happened — while the endpoint door served every outcome as `200`.
 *
 * The maintainer ruled (2026-08-18, verbatim 「同意」 to the triage
 * recommendation on #9446) that this table is a property of the flow-dispatch
 * CONTRACT rather than of the trigger route, converged in stages. A second
 * copy of it is therefore a defect by construction, and each stage is a door
 * deleting its own copy in favour of this one — which is also why this file is
 * a module in `src/` rather than an export of either door: a rule two doors
 * must agree on cannot live inside one of them.
 *
 * ## What this table does NOT answer, and why each door still owns it
 *
 * **The envelope.** The trigger door RETURNS a built response and carries
 * `errorMessage` / `summary` in `error.details` on its 400 arm; `/actions`
 * THROWS, and a throw's structured context is only what
 * `resolveThrownHttpError` (`@objectstack/types`) reads off the thrown value —
 * a closed list that deliberately drops a thrown `.details` (#8016 / #9106).
 * [#9585] The ran-and-failed row is the ruled exception: `/actions` throws the
 * typed `FlowActionRefusal` carrier (`action-execution.ts`) that its handler
 * recognises ahead of the generic catch, so BOTH doors now ship those two
 * fields on `400 FLOW_FAILED` — but the mechanism stays each door's own, and
 * the shared resolver stays untouched. Status and code are the contract the
 * #9378 ruling settled; the payload beside them is #9585's, bounded to that
 * one row at those two doors.
 *
 * **What an UNCLASSIFIED `success: false` means.** {@link classifyFlowRefusal}
 * returns `undefined` for a refusal the producer did not classify, and the two
 * doors answer that differently on purpose: the trigger door leaves it at
 * today's `200` (it never PROMOTES an exit it was not told about), while
 * `/actions` refuses it, because `200 {success:true,data:{success:false}}` is
 * exactly the double envelope #3962 ruled out for that route. Both readings
 * are stated at their door.
 *
 * ## Read the producer's verdict — never sniff (PD #12)
 *
 * `code` says WHY a dispatch was refused; `status: 'failed'` says how a run
 * that started ended. Those two fields are the whole input. `summary`,
 * `durationMs` and the message text are never consulted — a refused dispatch
 * that happens to carry a failed run's incidental fields is still a refused
 * dispatch, and a regex over the engine's prose is the tolerant-consumer shape
 * the platform forbids.
 *
 * ⚠️ **Ordering: the never-dispatched arms come FIRST.** They are exclusive of
 * the `status: 'failed'` arm today (a refused dispatch has no lifecycle
 * verdict), so the order is not load-bearing for correctness — but it states
 * the intended precedence, and it keeps a future producer that stamped both by
 * mistake from being reported as a run that failed, which is the wrong of the
 * two answers.
 */

import type { AutomationResult } from '@objectstack/spec/contracts';
import type { FlowFailureDetails } from '@objectstack/spec/api';
import { INTERNAL_ERROR_MESSAGE, carriesHookFault, declaredUserMessage } from '@objectstack/types';

/**
 * The codes this table answers with. All four are ADR-0112 registered under
 * `@objectstack/runtime` in `ERROR_CODE_LEDGER` — ⛔ nothing here mints one,
 * and a fifth row would be a spec-seat widening, never a call-site decision
 * (the #9384 ruling). `FLOW_INPUT_SCHEMA_INVALID` is the worked example:
 * registered by the spec seat first (commit f90e82024, under the #10025 ruling), and
 * only then transcribed here.
 */
export type FlowRefusalCode = 'FLOW_DISABLED' | 'FLOW_NO_START_NODE' | 'FLOW_INPUT_SCHEMA_INVALID' | 'FLOW_FAILED';

/** One row of the table, resolved against a real result. */
export interface FlowRefusal {
    /** The HTTP status this row answers with. */
    readonly status: 400 | 409 | 422;
    /** The ADR-0112 `error.code` this row answers with. */
    readonly code: FlowRefusalCode;
    /**
     * The producer's own words when it wrote any, else this row's default.
     * The engine names the flow in its disabled message and does not in its
     * start-node one, so the defaults name it for both — an operator reading a
     * refusal needs to know WHICH flow was refused.
     */
    readonly message: string;
}

/**
 * The table's first row. Answered by a registry probe rather than by reading a
 * result, because the engine's not-found exit carries neither a `code` nor a
 * `status` — telling it apart from any other unclassified refusal would take a
 * regex over its message, which is the one thing this table refuses to do.
 */
export const FLOW_NOT_FOUND_STATUS = 404;

/** The 404 row's message. Named, so the caller knows WHICH name failed to resolve. */
export function flowNotFoundMessage(flowName: string): string {
    return `Flow '${flowName}' not found`;
}

/**
 * Whether this automation service can be asked about `flowName` and answers
 * that it holds no such flow — the SAME optional `getFlow` probe
 * `POST /:name/toggle` (#7535) and `GET /:name` use, so no two doors can
 * disagree about which flows exist.
 *
 * `getFlow` is optional on `IAutomationService`. An implementation that omits
 * it cannot be asked, so this answers `false` — "no evidence of absence" — and
 * the caller dispatches as before rather than inventing a 404 it has no
 * grounds for.
 */
export async function flowIsUnknown(automation: unknown, flowName: string): Promise<boolean> {
    const svc = automation as { getFlow?: (name: string) => Promise<unknown> } | null | undefined;
    if (typeof svc?.getFlow !== 'function') return false;
    return !(await svc.getFlow(flowName));
}

/**
 * The table's NON-TERMINAL row: a run that dispatched and then SUSPENDED at a
 * pausing node (ADR-0019 durable pause) — `{ success: true, status: 'paused',
 * runId }`, with the continuation persisted under that `runId` (#9510).
 *
 * Read by a door that wants to answer the third state deliberately instead of
 * letting it fall through a terminal-shaped branch. It reads the producer's own
 * lifecycle verdict — the same field {@link classifyFlowRefusal} reads and the
 * same one the engine writes to the run log — never `runId` / `screen` / the
 * message, which are incidental to the state.
 *
 * ⚠️ The ANSWER for a paused run stays each door's own, exactly as the envelope
 * is: both trigger doors serve it as today's `200` plus the engine result. What
 * is shared, and what this predicate is for, is the QUESTION — so no door can
 * read a live pause as a terminal outcome while believing it implements this
 * table.
 */
export function isPausedRun(result: AutomationResult | null | undefined): boolean {
    return !!result && typeof result === 'object' && result.status === 'paused';
}

/**
 * The four result-borne REFUSAL rows: which HTTP answer this engine result
 * declares, or `undefined` when the producer classified nothing (see the module
 * note on why that is deliberately not a row) — and `undefined` for a PAUSED
 * run too, which is not a refusal at all (#9510).
 *
 * `flowName` is used ONLY to fill a row's default message when the producer
 * wrote none; it never affects the classification.
 */
export function classifyFlowRefusal(
    flowName: string,
    result: AutomationResult | null | undefined,
): FlowRefusal | undefined {
    if (!result || typeof result !== 'object') return undefined;
    // [#9510] A live suspended run is never a refusal, said by naming the state
    // rather than by relying on a paused result also being `success: true`.
    // ⚠️ Honest about its own weight: this changes no answer today — the
    // `success` line below already returns `undefined` for it. What it buys is
    // that the non-terminal state is NAMED in the one function every door reads
    // the table through, so a future row for unclassified `success: false`
    // refusals cannot capture a paused run on its way past.
    if (isPausedRun(result)) return undefined;
    if (result.success !== false) return undefined;
    const message = typeof result.error === 'string' && result.error ? result.error : undefined;

    // ── never dispatched: the producer says WHICH refusal (#9415, #10025) ──
    if (result.code === 'FLOW_DISABLED') {
        return {
            status: 409,
            code: 'FLOW_DISABLED',
            message: message ?? `Flow '${flowName}' is disabled`,
        };
    }
    if (result.code === 'FLOW_NO_START_NODE') {
        return {
            status: 422,
            code: 'FLOW_NO_START_NODE',
            message: message ?? `Flow '${flowName}' has no start node`,
        };
    }
    if (result.code === 'FLOW_INPUT_SCHEMA_INVALID') {
        // [#10025] The engine's guard message names the offending NODE and
        // parameter, so the producer's own words are always the better answer;
        // the default names the flow, as this table's other defaults do.
        return {
            status: 422,
            code: 'FLOW_INPUT_SCHEMA_INVALID',
            message: message ?? `Flow '${flowName}' has a node whose config violates its declared inputSchema`,
        };
    }

    // ── dispatched and rejected: the producer's lifecycle verdict (#9378) ──
    if (result.status === 'failed') {
        return { status: 400, code: 'FLOW_FAILED', message: flowFailureMessage(result) };
    }

    return undefined;
}

/**
 * The message of a door's `400 FLOW_FAILED` arm: the run's own error, as
 * `describe` words it for the door.
 *
 * [#44709] A run stopped by a hook that crashed answers what a plain write
 * answers for the same crash, with nothing of the door's around it. The engine
 * marks that failure (`HOOK_FAULT_MARK`); its text stays in the log and in the
 * stored run.
 */
export function flowFailureMessage(
    result: AutomationResult,
    describe: (error: string | undefined) => string = (error) => error || 'Flow run failed',
): string {
    return carriesHookFault(result) ? INTERNAL_ERROR_MESSAGE : describe(result.error);
}

/**
 * The `error.details` of a door's `400 FLOW_FAILED` arm, built from the engine
 * result — ONE builder for the four doors (trigger, resume, `/actions`,
 * declared endpoint), typed as the declaration it emits:
 * `FlowFailureDetailsSchema` (`@objectstack/spec/api`, #24996), so a key the
 * spec does not declare cannot be added here without failing the build.
 *
 * Each member is the result's own, copied verbatim and present only when the
 * producer set it — the author's `errorMessage`, the run's `summary`, and,
 * since ruling B′ on #24914, the `innerRefusal` a node's data call met — so a
 * run that produced none of them answers no invented empty. Before this, each
 * door spelled the first two by hand (#9414, #9585, #9462); one builder is
 * what makes "the four doors emit one shape" a construction rather than four
 * copies agreeing.
 *
 * Read only on the ran-and-failed row: a never-dispatched refusal has no run
 * artefacts, and the doors keep that gate where it is.
 *
 * ⛔ Reads only the producer's fields — never the message text (PD #12).
 */
export function flowFailureDetails(result: AutomationResult): FlowFailureDetails {
    return {
        ...(result.errorMessage !== undefined ? { errorMessage: result.errorMessage } : {}),
        ...(result.summary !== undefined ? { summary: result.summary } : {}),
        ...(result.innerRefusal !== undefined ? { innerRefusal: result.innerRefusal } : {}),
    };
}

/**
 * The envelope's top-level `userMessage` for a door's `400 FLOW_FAILED` arm —
 * the `extra` argument of `DomainHandlerDeps.error`, or `undefined` when the
 * run carries none (ruling B′ on #24914).
 *
 * `AutomationResult.userMessage` is the producer-marked end-user text of the
 * refusal a node met, with `ApiErrorSchema.userMessage`'s semantics: presence
 * IS the marking. So it is relayed at the top level of the error, the channel
 * a record save's refusal already uses, and ⛔ never as a details key and
 * never in place of `message`. Read through `declaredUserMessage`
 * (`@objectstack/types`), the one read every boundary applies, so a blank
 * value is not a marking here either.
 */
export function flowFailureEnvelope(result: AutomationResult): { userMessage: string } | undefined {
    const userMessage = declaredUserMessage(result);
    return userMessage !== undefined ? { userMessage } : undefined;
}
