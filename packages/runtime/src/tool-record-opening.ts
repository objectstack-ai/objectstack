// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * "Opened by record": the tool-record door's derivation, as the action door's
 * admission reads it (ADR-0109 amendment A10, A9 G-b and G-c).
 *
 * The action door asks every call under its `ai` posture whether the author
 * opted the action into the AI surface (`actionAiExposureError`, which reads
 * `actionIsAiExposed`, `ai.exposed` alone). A tool record is a second way to
 * make that opt-in (A1: "the record is the opt-in"), and A9 G-c keeps the
 * predicate as it is: no record ever makes `actionIsAiExposed` true. So the
 * record's opt-in is honoured at the admission only when the tool-record door
 * (`./tool-record-door.ts`) hands it a {@link ToolRecordOpening} it ISSUED
 * itself, after it resolved the record, checked the target is in the record's
 * reach and checked the guards. A10, "How it forwards an action": the
 * derivation is an argument only this repository's door can set; no request
 * member carries it.
 *
 * That is why an opening is a token, never a value: {@link issueToolRecordOpening}
 * registers each object it builds in a module-private set, and
 * {@link toolRecordOpeningOf} answers `undefined` for anything else, so an
 * object literal of the same shape, built by any other caller of
 * `runResolvedAction`, opens nothing. Nothing outside this package can build a
 * resolved call at all (`runResolvedAction` is not a published export); the
 * token holds the line inside it too.
 *
 * What an opening changes at the admission, and nothing else:
 *
 *  - the exposure question (`actionAiExposureError`) is answered by the
 *    door's derivation instead of the action's own `ai.exposed`;
 *  - the confirmation gate asks {@link toolRecordConfirmationRefusal}: the
 *    action's own `ai.requiresConfirmation` first, unchanged (A9 G-a: a
 *    vendor rule that cannot be dropped; "Policy fields": inherited, never
 *    lowered), then G-b for a customer-opened tool, then the record's own
 *    `requiresConfirmation` ("Policy fields": it only tightens).
 *
 * Every other rule of the `ai` posture runs as it always has: the `sys_*`
 * gate (an action on a system object still needs its own `ai.exposed`,
 * whoever's record binds it), the capability gate, the deployment gate (A7),
 * the activation consult, the type and invokability checks, the param
 * contract and the subject load.
 */

import { AI_ACTION_CONFIRMATION_MEMBER, type AIActionConfirmation, type ActionConfirmationRequiredDetails } from '@objectstack/spec/contracts';
import {
    ACTION_CONFIRMATION_REQUIRED_CODE,
    ACTION_CONFIRMATION_REQUIRED_STATUS,
    actionConfirmationRefusal,
    actionIsAiExposed,
    isAiServiceAccountCaller,
    type ActionConfirmationRefusal,
    type ActionExecutionDeps,
} from './action-execution.js';

/** What the tool-record door derived about one call, handed to the action door's admission. */
export interface ToolRecordOpening {
    /** The tool record's name. */
    readonly toolName: string;
    /** The package that holds the record, read off the stored row (G-c). */
    readonly recordPackageId: string;
    /**
     * The target is declared by the base app of the record's pair, reached
     * through the pair relation (A9, `isPairOf`), not by the record's own
     * package. Such a target the base app did not expose to AI makes the
     * record a customer-opened tool (G-b), judged on the live declaration at
     * the confirmation gate ({@link isCustomerOpenedCall}).
     */
    readonly throughPair: boolean;
    /**
     * The record's own `requiresConfirmation` ("Policy fields",
     * `./tool-record-binding.ts#toolRecordPolicyOf`): every call waits for the
     * asking person's confirmation, on top of what the action asks.
     */
    readonly requiresConfirmation: boolean;
}

/** Every opening {@link issueToolRecordOpening} built: the only ones the admission honours. */
const ISSUED = new WeakSet<object>();

/**
 * Build the derivation the admission honours. Called by the tool-record door
 * alone, once it has resolved the record and checked its reach and guards.
 */
export function issueToolRecordOpening(opening: ToolRecordOpening): ToolRecordOpening {
    const issued = Object.freeze({
        toolName: opening.toolName,
        recordPackageId: opening.recordPackageId,
        throughPair: opening.throughPair,
        requiresConfirmation: opening.requiresConfirmation,
    });
    ISSUED.add(issued);
    return issued;
}

/** The opening a resolved call carries, when the tool-record door issued it; `undefined` for anything else. */
export function toolRecordOpeningOf(candidate: unknown): ToolRecordOpening | undefined {
    return candidate !== null && typeof candidate === 'object' && ISSUED.has(candidate) ? (candidate as ToolRecordOpening) : undefined;
}

/**
 * [A9 G-b] Is this call of a customer-opened tool: a pair record on a target
 * of the base app that the base app did not expose to AI? Read on the live
 * declaration the admission holds, never on what the door saw earlier. On a
 * target the base app did expose, the confirmation is the inherited one.
 */
export function isCustomerOpenedCall(opening: ToolRecordOpening, actionDef: unknown): boolean {
    return opening.throughPair && !actionIsAiExposed(actionDef);
}

/**
 * The confirmation gate of a call the tool-record door opened, in the order
 * the rules stack:
 *
 *  1. the action's own `ai.requiresConfirmation` (`actionConfirmationRefusal`,
 *     unchanged): a vendor rule the record cannot drop (A9 G-a), and the
 *     confirmation a record inherits ("Policy fields");
 *  2. G-b: a customer-opened tool ({@link isCustomerOpenedCall}) needs the
 *     asking person's confirmation on every call, whatever the target
 *     declares;
 *  3. the record's own `requiresConfirmation` ("Policy fields"): it tightens,
 *     on any target, the base app's exposed ones included (G-b: "may only be
 *     tightened").
 *
 * Where 2 or 3 asks, an AI service account cannot use the tool at all
 * (ADR-0151 D3 rule 3: an account never confirms for itself).
 *
 * The refusal is the action door's own registered shape (`428
 * ACTION_CONFIRMATION_REQUIRED`, `details` with the confirmation member), so a
 * host that turns that refusal into a question for the person, and retries
 * with the member once the person approves, does the same here.
 */
export function toolRecordConfirmationRefusal(
    deps: ActionExecutionDeps,
    opening: ToolRecordOpening,
    actionDef: any,
    request: AIActionConfirmation | undefined,
    objectName: string | undefined,
    caller: unknown,
): ActionConfirmationRefusal | undefined {
    const own = actionConfirmationRefusal(deps, actionDef, request, objectName, caller);
    if (own) return own;
    const customerOpened = isCustomerOpenedCall(opening, actionDef);
    if (!customerOpened && !opening.requiresConfirmation) return undefined;
    const actionName = String(actionDef?.name ?? '');
    const on = objectName ? ` on '${objectName}'` : '';
    const lead = customerOpened
        ? `Tool '${opening.toolName}' runs action '${actionName}'${on}, which its base app does not expose to AI; `
            + 'a customization opened it, so every call waits for the asking person\'s confirmation — nothing was run. '
        : `Tool '${opening.toolName}' runs action '${actionName}'${on} and declares \`requiresConfirmation: true\`, `
            + 'so every call waits for the asking person\'s confirmation — nothing was run. ';
    if (isAiServiceAccountCaller(caller)) {
        return confirmationRefusal(actionName, objectName, lead + (customerOpened
            ? 'An AI service account cannot use a tool a customization opened: a person runs this action.'
            : 'An AI service account cannot confirm for itself: a person runs this action.'), 'service_account');
    }
    if (request?.[AI_ACTION_CONFIRMATION_MEMBER] === true) return undefined;
    return confirmationRefusal(actionName, objectName,
        lead + `Confirm with the person, then retry this call with '${AI_ACTION_CONFIRMATION_MEMBER}': true on the request.`);
}

/** What the confirmation rule of a flow-bound call reads ("Policy fields", A9). */
export interface FlowToolConfirmationInputs {
    /** The record's `effect`, read failing closed (`./tool-record-binding.ts#toolRecordPolicyOf`). */
    readonly effect: 'read' | 'write';
    /** The record's own `requiresConfirmation`. */
    readonly requiresConfirmation: boolean;
    /** The flow is the base app's, reached through the record's pair (A9). */
    readonly throughPair: boolean;
}

/**
 * The confirmation gate of a flow-bound tool record ("Policy fields"). A flow
 * declares no AI opt-in and no effect of its own, so the record's `effect` is
 * the rule's only input: a `write` call (and a record without `effect`, read
 * as `write`) runs only once the asking person confirms it, and a `read` call
 * runs without asking. `read` skips that rule and nothing else:
 *
 *  - a base app's flow is never exposed (A9, "A base app's flow is never
 *    exposed"), so a pair record on one is a customer-opened tool, confirmed
 *    on every call whatever its `effect` (G-b);
 *  - the record's own `requiresConfirmation: true` confirms every call.
 *
 * Where any of the three asks, an AI service account cannot use the tool (it
 * never confirms for itself, ADR-0151 D3 rule 3); where none asks, it may.
 *
 * `details.actionName` is the tool's own name: a flow is no action, and the
 * shape names the thing a refused caller retries, as the MCP delete doors do.
 */
export function flowToolConfirmationRefusal(
    toolName: string,
    flowName: string,
    inputs: FlowToolConfirmationInputs,
    request: AIActionConfirmation | undefined,
    caller: unknown,
): ActionConfirmationRefusal | undefined {
    if (!inputs.throughPair && !inputs.requiresConfirmation && inputs.effect === 'read') return undefined;
    const why = inputs.throughPair
        ? `Tool '${toolName}' starts flow '${flowName}' of its base app, which a customization opened`
        : inputs.requiresConfirmation
            ? `Tool '${toolName}' starts flow '${flowName}' and declares \`requiresConfirmation: true\``
            : `Tool '${toolName}' starts flow '${flowName}', which can change records (its \`effect\` is not \`read\`)`;
    const subject = `${why}; every call waits for the asking person's confirmation — nothing was run. `;
    if (isAiServiceAccountCaller(caller)) {
        return confirmationRefusal(toolName, undefined, subject + 'An AI service account cannot confirm for itself: a person runs this tool.', 'service_account');
    }
    if (request?.[AI_ACTION_CONFIRMATION_MEMBER] === true) return undefined;
    return confirmationRefusal(toolName, undefined,
        subject + `Confirm with the person, then retry this call with '${AI_ACTION_CONFIRMATION_MEMBER}': true on the request.`);
}

/** The registered `ACTION_CONFIRMATION_REQUIRED` envelope, `reason` only for an account (the member gate's shape otherwise). */
function confirmationRefusal(
    actionName: string,
    objectName: string | undefined,
    message: string,
    reason?: 'service_account',
): ActionConfirmationRefusal {
    const details: ActionConfirmationRequiredDetails = {
        actionName,
        ...(objectName ? { objectName } : {}),
        confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
        ...(reason !== undefined ? { reason } : {}),
    };
    return { code: ACTION_CONFIRMATION_REQUIRED_CODE, status: ACTION_CONFIRMATION_REQUIRED_STATUS, message, details };
}
