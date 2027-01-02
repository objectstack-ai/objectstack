// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * IAIService - AI Engine Service Contract
 *
 * Defines the interface for AI capabilities (NLQ, chat, suggestions, embeddings)
 * in ObjectStack. Concrete implementations (OpenAI, Anthropic, Ollama, etc.)
 * should implement this interface.
 *
 * Follows Dependency Inversion Principle - plugins depend on this interface,
 * not on concrete AI/LLM provider implementations.
 *
 * Aligned with CoreServiceName 'ai' in core-services.zod.ts.
 *
 * ## Vercel AI SDK Alignment
 *
 * Message, tool-call, and streaming types are re-exported directly from the
 * Vercel AI SDK (`ai`) so that ObjectStack's wire protocol is fully aligned
 * with the ecosystem used by `@ai-sdk/react/useChat` on the frontend.
 *
 * - `ModelMessage` replaces the former custom `AIMessage`
 * - `ToolCallPart` replaces `AIToolCall`
 * - `ToolResultPart` replaces `AIToolResult`
 * - `TextStreamPart` replaces `AIStreamEvent`
 */

// ---------------------------------------------------------------------------
// Re-exports from Vercel AI SDK (canonical types)
// ---------------------------------------------------------------------------

export type {
    ModelMessage,
    SystemModelMessage,
    UserModelMessage,
    AssistantModelMessage,
    ToolModelMessage,
    ToolCallPart,
    ToolResultPart,
    TextStreamPart,
    ToolSet,
    FinishReason,
} from 'ai';

// ---------------------------------------------------------------------------
// Deprecated aliases — kept for backward compatibility
// ---------------------------------------------------------------------------

import type {
    ModelMessage,
    ToolCallPart,
    ToolResultPart,
    TextStreamPart,
    ToolSet,
} from 'ai';
import type { z } from 'zod';
import type { ExecutionContext } from '../kernel/execution-context.zod.js';
import type { EvalUser } from '../identity/eval-user.zod.js';

/**
 * @deprecated Use `ModelMessage` from `ai` instead.
 *
 * Previously a flat interface with `role`, `content: string`, `toolCalls?`,
 * and `toolCallId?`. The Vercel AI SDK uses a discriminated union where each
 * role has its own content type.
 */
export type AIMessage = ModelMessage;

/**
 * @deprecated Use `ToolCallPart` from `ai` instead.
 *
 * The Vercel type uses `toolCallId` / `toolName` / `input` rather than
 * `id` / `name` / `arguments`.
 */
export type AIToolCall = ToolCallPart;

/**
 * @deprecated Use `ToolResultPart` from `ai` instead.
 */
export type AIToolResult = ToolResultPart;

/**
 * @deprecated Use `AIMessage` directly — tool fields are now on the base type.
 */
export type AIMessageWithTools = ModelMessage;

/**
 * @deprecated Use `AIRequestOptions` directly — tool fields are now on the base type.
 */
export type AIRequestOptionsWithTools = AIRequestOptions;

/**
 * @deprecated Use `TextStreamPart<ToolSet>` from `ai` instead.
 *
 * The Vercel AI SDK uses a rich discriminated union for stream parts.
 */
export type AIStreamEvent = TextStreamPart<ToolSet>;

// ---------------------------------------------------------------------------
// ObjectStack-specific types (no Vercel equivalent)
// ---------------------------------------------------------------------------

/**
 * Options for AI completion/chat requests.
 *
 * Includes tool-related configuration so that tool calling works in both
 * streaming (`streamChat`) and non-streaming (`chat`) modes.
 */
export interface AIRequestOptions {
    /** Model identifier to use */
    model?: string;
    /** Sampling temperature (0-2) */
    temperature?: number;
    /** Maximum tokens to generate */
    maxTokens?: number;
    /** Stop sequences */
    stop?: string[];
    /** Tool definitions available to the model */
    tools?: AIToolDefinition[];
    /** How the model should use tools: 'auto', 'none', or a specific tool name */
    toolChoice?: 'auto' | 'none' | string;
}

/**
 * Result of an AI completion/chat request
 */
export interface AIResult {
    /** Generated text content */
    content: string;
    /** Model used for generation */
    model?: string;
    /** Tool calls requested by the model (present when the model invokes tools) */
    toolCalls?: ToolCallPart[];
    /** Token usage statistics */
    usage?: {
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
    };
    /**
     * Conversation id used for persistence. Echoed back when
     * `chatWithTools` auto-creates a conversation (caller omitted
     * `toolExecutionContext.conversationId` but supplied an actor).
     * Callers can use this to continue the same thread on subsequent
     * turns.
     */
    conversationId?: string;
}

// ---------------------------------------------------------------------------
// Tool Calling Protocol
// ---------------------------------------------------------------------------

/**
 * Definition of a tool that can be invoked by the AI model.
 *
 * This is an ObjectStack-specific simplified definition used by the
 * `IAIService` contract. For the full Vercel AI SDK tool definition,
 * use `Tool` from `ai`.
 */
export interface AIToolDefinition {
    /** Tool name (snake_case identifier) */
    name: string;
    /**
     * Human-readable display name. Optional for the LLM function-calling
     * path (which only needs name/description/parameters), but required
     * when the tool is registered as `tool` metadata for Studio — see
     * `ToolSchema`. Registration paths must supply a label (falling back
     * to a name-derived one) so persisted tool metadata passes validation.
     */
    label?: string;
    /** Human-readable description */
    description: string;
    /** JSON Schema describing the tool parameters */
    parameters: Record<string, unknown>;
    /**
     * Optional tool category. Carried by action-backed tools from
     * `action.ai.category` — the live source; the metadata `ToolSchema.category`
     * was removed in the #3896 close-out. Surfaced by tool-listing routes.
     * Not sent to the model.
     */
    category?: string;
    /**
     * Optional JSON Schema for the tool's return value. Action-backed tools
     * derive this from `action.ai.outputSchema` to enable downstream chaining.
     */
    outputSchema?: Record<string, unknown>;
    /** Object this tool operates on, when the tool is action-backed. */
    objectName?: string;
    /**
     * Whether invoking this tool requires human-in-the-loop confirmation.
     * Action-backed tools set this from the action's confirmation policy
     * (`action.ai.requiresConfirmation`, or the destructive-action default).
     */
    requiresConfirmation?: boolean;
}

// ---------------------------------------------------------------------------
// Action Confirmation Contract
// ---------------------------------------------------------------------------

/**
 * The member an AI-facing action call carries to state that the human in the
 * loop has confirmed it.
 *
 * ONE exported constant, because the member's SPELLING is the whole contract:
 * the door that refuses and the client that retries have to agree on it, and a
 * door hand-spelling its own `'confirm'` is precisely how two doors drift into
 * two dialects (Prime Directive #12). Every door that gates on the member reads
 * this, and the MCP `run_action` and `resume_run` tools key their REFUSAL of it
 * off this constant (below).
 *
 * It rides as a TOP-LEVEL member of the action request. The two request
 * shapes it is destined for are the MCP `run_action` tool input (`actionName`
 * / `objectName` / `recordId` / `params`, `packages/mcp/src/mcp-http-tools.ts`)
 * and the runtime action door's own request object — the `input` argument of
 * `invokeBusinessAction` (`objectName` / `recordId` / `params`,
 * `packages/runtime/src/action-execution.ts`), which the MCP bridge builds
 * that object from. Each grew the member in the change that enforced it. The
 * MCP tool input has since retired it (below). The runtime request keeps it
 * for the host door, which reads it; on the MCP bridge path the same request
 * type still accepts it but nothing reads it there (the amended contract asks
 * the person instead), and no MCP call can supply it, because the tool refuses
 * the member before the bridge is called. A third door
 * carries the same member
 * at the top level of its input: the MCP `delete_record` tool (see
 * {@link AIActionConfirmation}, "The second gate"). Two placements were
 * rejected, and the reasons are the contract:
 *
 * - NOT inside `params`. That bag is not a free surface: it is CLOSED against
 *   the action author's own declared input vocabulary. `enforceActionParams`
 *   (ADR-0104 D2, strict by default since 17.0) rejects any key that is
 *   neither a declared param nor one of the built-ins, so on an action that
 *   declares params at all a platform `confirm` riding there is REFUSED as an
 *   unknown action param — a 400 raised before the confirmation gate is ever
 *   reached, not merely a collision with a name the author might already have
 *   used. On a handler action declaring no params that check is a
 *   pass-through (a declarative `operation: 'update'` is the exception: its
 *   empty list is an empty accept set), so the same member would be silently
 *   accepted there instead: one placement,
 *   two opposite behaviours, which on its own disqualifies it for a safety
 *   member.
 * - NOT a transport header. A header is invisible to the tool schema an agent
 *   reads, so the model cannot discover the retry it is being told to make;
 *   and a header exists only at an HTTP edge, while the action door itself is
 *   a plain function handed a request object rather than a transport envelope
 *   — there is no header there for it to ride on. A free-form header would
 *   also be an OPEN channel, which is the one thing a safety member must not
 *   be.
 *
 * ## Amended: on a declared-gated action the member stops confirming
 *
 * The amended contract ({@link AI_ACTION_CONFIRMATION_CAPABILITY}) has a
 * person confirm an action declaring `ai.requiresConfirmation: true`, through
 * an elicitation or a hand-off to the app, and the member never counts on such
 * a call. The MCP `run_action` and `resume_run` tools implement it, and with
 * it the member is RETIRED from both tools' input: a call that carries it is
 * refused by the tool's closed input, before the call is resolved, on every
 * action, declared-gated or not. The refusal says that confirmation happens in
 * the app, by the person, and the caller resends without the member. A door
 * that has not implemented the amendment (a host door under the `ai` posture)
 * still gates on the member as described above and in
 * {@link AIActionConfirmation}. The MCP `delete_record` and `delete_records`
 * tools keep the member: it asks for the delete, and "The second gate" there
 * says which deletes a person confirms as well.
 */
export const AI_ACTION_CONFIRMATION_MEMBER = 'confirm';

/**
 * The confirmation half of an AI-facing action request — a CLOSED boolean
 * member, declared once here and mixed into each door's own request shape
 * rather than restated by it.
 *
 * ## Amended: the member contract is the FROM half
 *
 * For an action declaring `ai.requiresConfirmation: true`, the contract is
 * now a person's confirmation ({@link AI_ACTION_CONFIRMATION_CAPABILITY}):
 * the server elicits it through the client, or hands the call to the host's
 * pending-confirmation service for the person to decide in the app, and the
 * caller's own `confirm` never counts. The MCP `run_action` and `resume_run`
 * tools implement the amendment and no longer accept the member at all: a call
 * that carries it is refused at the tool's input, on every action, and the
 * caller resends without it. What follows describes the member contract a
 * door enforces until it implements the amendment (a host door under the `ai`
 * posture), and the FROM half of the MCP tools' breaking note; the
 * predicate section (the DECLARED flag, never the listing heuristic) and the
 * AI service account rule carry over unchanged. The MCP `delete_record` and
 * `delete_records` tools keep the member, as "The second gate" below says.
 *
 * ## What the member means
 *
 * `confirm: true` asserts that the human in the loop has approved THIS call.
 * It is an attestation carried by the request, not a workflow: there is no
 * queue, no parking, no server-side approval record, and a refused call is
 * simply not executed. A caller acting for a person fixes the request and
 * retries; an AI service account cannot attest for itself (below).
 *
 * Absent, `false`, or any non-`true` value is NOT a confirmation. Executors
 * MUST treat only the boolean `true` as an attestation — a truthy string is a
 * transport artefact, not a decision.
 *
 * ## Which predicate gates the refusal — the DECLARED flag, never a heuristic
 *
 * An AI-facing action door MUST refuse a call when
 * `action.ai.requiresConfirmation === true` — the flag the action's AUTHOR
 * declared — and the request does not carry the confirmation member as `true`.
 *
 * One caller is refused whatever it sends (ADR-0151 D3 rule 3): an AI service
 * account (an agent principal acting for itself, with no `onBehalfOf`) does not
 * confirm an action for itself. For such a caller every action door refuses a
 * declared-gated action, REST `/actions` included, with the member and without
 * it; the member is not read, retrying cannot succeed, and a person runs the
 * action instead. Every other caller is gated by the member as below.
 *
 * The predicate is deliberately narrower than the one behind the
 * `requiresConfirmation` field of a tool/action LISTING (see
 * {@link AIToolDefinition.requiresConfirmation}). That field answers "should a
 * client ASK the human before calling?" and falls back to the runtime's
 * `actionLooksDestructive` heuristic (`packages/runtime/src/action-execution.ts`)
 * when the author declared nothing — the signals that heuristic reads are
 * named once, beside the authorable key in `ui/action.zod.ts`, and are not
 * restated here. This one answers "will the server REFUSE without an
 * attestation?", and an author who declared nothing has asked for nothing:
 * gating the refusal on the heuristic would start refusing calls that work
 * today, on a guess the author never made.
 *
 * So the two are not the same predicate and MUST NOT be collapsed:
 *
 * - listing `requiresConfirmation: true` + declared flag absent → the client
 *   is ADVISED to confirm; the door does not refuse.
 * - declared `ai.requiresConfirmation: true` → the door REFUSES without the
 *   member, and the listing reports `true` as well.
 * - declared `ai.requiresConfirmation: false` → no refusal, whatever the
 *   action looks like to that heuristic. An explicit `false` is the author
 *   asserting the action is safe unattended, and it overrides the heuristic in
 *   that direction too.
 *
 * The member is ACCEPTED on every AI-facing action call and only REQUIRED on
 * the declared-gated ones, so a client acting for a person (a person, or an
 * agent with `onBehalfOf`) that confirms with its human whenever a listing
 * says `requiresConfirmation: true` is always correct; an AI service account
 * is refused a declared-gated action whatever it sends. Inferring the opposite
 * — that a listing's `false` means no door will ever refuse — is sound only
 * because the listing's predicate is the wider of the two.
 *
 * ## The refusal
 *
 * A door that refuses answers 428 with `error.code` `ACTION_CONFIRMATION_REQUIRED`
 * (registered under `@objectstack/runtime` in `ERROR_CODE_LEDGER`) and
 * `error.details` shaped as {@link ActionConfirmationRequiredDetails}, which
 * names the action and the exact member to set. Nothing dispatches: the
 * action body does not run, no record is read or written, and the refusal
 * carries no `status`.
 *
 * ## The second gate: the MCP delete tools
 *
 * `delete_record` and `delete_records` (`packages/mcp/src/mcp-http-tools.ts`)
 * take the member for every object, with no declared flag to consult, and read
 * it in two different ways (the maintainer's decisions):
 *
 * - **Without the member as the boolean `true`** both refuse the call and
 *   delete nothing: the refusal above, whose `actionName` is the tool's own
 *   name. `delete_record` reads nothing either; `delete_records` reads the
 *   selection as the caller and answers a `preview` beside `error` (how many
 *   records match, how many one call covers, sample ids). A non-boolean member
 *   is refused first by the tool's closed input schema.
 * - **With it**, a `delete_record` of one record the recycle bin keeps runs: a
 *   request that names one record is that person's approval. For every other
 *   delete the member only asks for the delete, and a person confirms it under
 *   the amended contract ({@link AI_ACTION_CONFIRMATION_CAPABILITY}, "Deletes"):
 *   every `delete_records`, a delete the recycle bin does not keep, and single
 *   deletes past {@link SINGLE_DELETE_CONFIRMATION_WINDOW}.
 *
 * REST `DELETE /api/v1/data/...` (the human path) and the `update_record` tool
 * stay outside it, and no object is exempt.
 */
export interface AIActionConfirmation {
    /**
     * `true` when the human in the loop has approved this call. Only the
     * boolean `true` is an attestation; see the interface doc.
     */
    confirm?: boolean;
}

/**
 * The `error.details` payload of an `ACTION_CONFIRMATION_REQUIRED` refusal.
 *
 * Machine-readable on purpose, and the reason the refusal is a contract rather
 * than a message: an agent that has just been refused must be able to build
 * the retry WITHOUT re-parsing the prose it was handed. It gets back the
 * action it addressed and the member to set — so the fix is mechanical, and a
 * client never has to hard-code the member's spelling from documentation.
 */
export interface ActionConfirmationRequiredDetails {
    /**
     * The declarative action name the refused call addressed; on the MCP
     * `delete_record` and `delete_records` doors, the tool's own name.
     */
    actionName: string;
    /** The object the action operates on; omitted for object-less actions. */
    objectName?: string;
    /**
     * Always the value of {@link AI_ACTION_CONFIRMATION_MEMBER}, echoed so the
     * caller reads the member's spelling off the refusal instead of restating
     * it. What the caller does with it depends on the gate that refused:
     *
     * - A member gate (no `reason`: an MCP `delete_record` / `delete_records`
     *   call that did not carry it, or a door before the amendment): a caller
     *   acting for a person sets it to `true` and retries, once its human
     *   approves. On a delete that needs a person's confirmation the retry
     *   asks that person.
     * - A refusal under the amended contract ({@link AI_ACTION_CONFIRMATION_CAPABILITY},
     *   `reason` set): the member confers nothing, and no retry with it runs
     *   the action; `reason` says what the caller can do. At the MCP
     *   `run_action` and `resume_run` tools the echo names the member those
     *   tools REFUSE at their input: the caller never sends it there, since
     *   the person confirms, in the client when it can be asked there and in
     *   the app otherwise.
     *
     * An AI service account's refusal carries it too, but no retry of that
     * account's succeeds: a person runs the action (ADR-0151 D3 rule 3).
     */
    confirmationMember: typeof AI_ACTION_CONFIRMATION_MEMBER;
    /**
     * Which case of the amended contract refused the call; see
     * {@link ActionConfirmationRefusalReason}. Every door implementing that
     * contract sets it on a declared-gated refusal, the AI service account's
     * included on every door. The MCP `delete_record` / `delete_records` tools set
     * it on a delete a person had to confirm and did not, and on every call of
     * an AI service account acting for itself, which they refuse whatever it
     * sends (`service_account`, ADR-0151 D3 rule 3, extended to them by the
     * maintainer's decision). A refusal without it comes from a member gate: a
     * door before the implementing change, or a delete call without the member.
     */
    reason?: ActionConfirmationRefusalReason;
}

// ---------------------------------------------------------------------------
// Action Confirmation by Elicitation or Hand-off — the amended contract
// ---------------------------------------------------------------------------

/**
 * The MCP client capability a person's in-client confirmation travels
 * through: `elicitation`, which an MCP client advertises in the
 * `capabilities` of its `initialize` request.
 *
 * ONE exported constant for the same reason {@link AI_ACTION_CONFIRMATION_MEMBER}
 * is one: the door that reads the capability and the client that advertises
 * it have to agree on its spelling.
 *
 * ## Why the contract was amended
 *
 * Under the member contract ({@link AIActionConfirmation}) the confirmation of
 * a declared-gated action is the caller's own `confirm: true`, an
 * unverifiable claim: the gate made FORGETTING loud and did not prove a
 * person. Measured on published 18.4.0, an agent sent `confirm: true` itself
 * on an irreversible action in 2 of 6 runs, reading the person's instruction
 * as consent. The account owner ruled the fix on objectstack-ai/cloud#3826
 * (「3826 照建议（征询版）」, phase 1, card 1 of its item-6 chain) and amended
 * it on the card that carries this contract (「我开始重新接受你说的主流方案，就是推送到客户的手机端」,
 * 「比如最简单的我可以先推送到邮件」): the server asks the person, in the
 * client when the client can be asked and in the app otherwise, and the
 * caller's own answer never counts.
 *
 * ## The contract
 *
 * 1. **Which calls.** A call on an action whose author declared
 *    `ai.requiresConfirmation: true` (the DECLARED flag, never the listing
 *    heuristic; {@link AIActionConfirmation} keeps that predicate), through
 *    EVERY AI door that starts one: the MCP `run_action` tool, the MCP
 *    `resume_run` tool for the candidate action it would run, and the in-app
 *    assistant's action tools (the actions-as-tools runtime of ADR-0011). Every
 *    caller acting for a person is covered, OAuth token, API key or a session
 *    to the app, a person or an agent acting for one (`onBehalfOf`). Every
 *    door hands off to the same pending-confirmation service: rules 2 to 4
 *    below are how the MCP doors ask, and the in-app door never elicits, it
 *    hands the call off through that service, under "The in-app assistant
 *    door" below; the deciding doors of rule 4, and rules 5 and 6, bind it as
 *    written.
 * 2. **When the person is asked.** After EVERY admission gate has passed,
 *    the subject load and the caller-scope subject verdict included, so
 *    nobody is asked to confirm a call that is refused anyway, and before
 *    anything dispatches. A call refused at confirmation, or never confirmed,
 *    may therefore have READ its subject under the caller's permissions; it
 *    writes nothing.
 * 3. **How the person is asked — three steps, in order.**
 *    1. **Elicit**, when the client advertised `elicitation` at `initialize`
 *       for the session the call rides on and the door can carry a request to
 *       it while the call is open. The server sends ONE MCP
 *       `elicitation/create` request in form mode, naming the action, the
 *       object and the record it runs on (its id, and its title when the
 *       subject load read one). An empty `elicitation: {}` reads as form mode
 *       (MCP 2025-11-25). The answer is the result's `action` alone; any
 *       `content` is not read.
 *    2. **Hand off**, otherwise: the door hands the call to the host's
 *       pending-confirmation service ({@link IActionConfirmationService}, the
 *       service registered under {@link ACTION_CONFIRMATION_SERVICE}) and
 *       answers the caller with {@link ActionConfirmationPending}: a pending
 *       id and a plain message that a confirmation was sent to the person.
 *       Nothing runs then. The host shows the pending item to the person in
 *       the app and notifies them (an emailed link, for example); the person
 *       signs in and approves or rejects it there. The person who approves or
 *       rejects is the person the call ran as (its `userId`, the person an
 *       agent acts for), and nobody else: another user who can see the item
 *       cannot decide it. When a pending item lapses,
 *       and how the caller learns its outcome, are the host's to define and
 *       outside this contract.
 *    3. **Refuse**, only when the host registers no service under
 *       {@link ACTION_CONFIRMATION_SERVICE}: reason
 *       `no_confirmation_service`. The message tells the person to use a
 *       client that supports confirmation, or to perform the action in the
 *       app.
 *    A door or a client that cannot elicit is never refused for that alone:
 *    it takes step 2, or step 3 when the host has no service. No step ever
 *    falls back to the member.
 * 4. **What each answer does.**
 *    - Elicited `accept`: the call dispatches as any admitted call does,
 *      exactly once, under the caller's permissions. The confirmation covers
 *      that one call: nothing is stored, and the next call is asked again.
 *      For a `resume_run` call the accept is bound to the screen the run was
 *      parked on when the person was asked: when the run has moved on to
 *      another screen meanwhile, the resume is refused `409
 *      RESOURCE_CONFLICT`, nothing resumes, and the run stays where it is.
 *    - Elicited `decline`: the person said no. Refused, reason `declined`;
 *      nothing runs. The caller does not retry unless the person asks again.
 *    - Elicited `cancel`: the person dismissed the question without choosing.
 *      Refused, reason `cancelled`; nothing runs. An error answer to the
 *      elicitation request, or a connection that drops before an answer, is
 *      read the same way.
 *    - Elicitation timed out: no answer within the door's bound, which the
 *      implementing door names. Refused, reason `timed_out`; nothing runs,
 *      and an answer that arrives later runs nothing.
 *    - Handed off, then approved in the app: the action runs as the person
 *      who approved it, through the same admitted sequence, every gate and
 *      permission re-checked at that moment; a refusal there runs nothing and
 *      is recorded on the pending item. A handed-off `resume_run` call
 *      carries its run ({@link ActionConfirmationHandOff.run}): approving it
 *      resumes THAT parked run with the values the call carried, as the
 *      approver, who must be the run's owner as today; it never starts a new
 *      run of the flow. The approval is bound to the screen the run was
 *      parked on when the call was handed off (the run's `screenNodeId`, and
 *      its `screenVisitId` for that one showing of it): when the host passes
 *      them back and the run has moved on to another one, the resume is
 *      refused and the run stays where it is.
 *    - Handed off, then rejected in the app: nothing runs.
 *    The approve and reject doors of the pending-confirmation service take a
 *    person's signed-in session to the app and nothing else. They refuse an
 *    AI identity: an agent principal (`principalKind: 'agent'`, with or
 *    without `onBehalfOf`), and any call that arrives through an AI door. They
 *    also refuse an API key, a delegated or OAuth token and any other service
 *    credential, whoever it resolves to: a person's own API key resolves as
 *    that person, and is refused there all the same. A person decides; an
 *    agent, a script or a credential never decides for one.
 * 5. **The caller's `confirm` never counts.** On a declared-gated call the
 *    member ({@link AI_ACTION_CONFIRMATION_MEMBER}) confers nothing: not with
 *    an elicitation, not in place of one, not in place of a hand-off, and not
 *    when the host has no service. The MCP `run_action` and `resume_run`
 *    tools do not accept it at all: a call carrying it is refused at the
 *    tool's input, on every action, gated or not, because the person
 *    confirms (elicited in the client where it can be asked, in the app
 *    otherwise); the caller resends without it.
 * 6. **An AI service account: unchanged** (ADR-0151 D3 rule 3). An agent
 *    principal acting for itself, with no `onBehalfOf`, is refused whatever it
 *    sends, reason `service_account`. It is neither elicited (no person stands
 *    behind the account, and its own client could answer) nor handed off. The
 *    one admitted sequence asks this rule at every door that runs an action,
 *    so REST `/actions` and a host door carry the same `reason` on that
 *    refusal.
 *
 * Every refusal keeps the registered envelope: `428`,
 * `ACTION_CONFIRMATION_REQUIRED`, and `error.details` shaped as
 * {@link ActionConfirmationRequiredDetails}, whose `reason` says which case
 * above it is. A hand-off is not a refusal: it is the successful answer
 * {@link ActionConfirmationPending}.
 *
 * ## The in-app assistant door: the same rule, the same channel
 *
 * Ruled on #33689 (record 6893484458, 「B 同一规则，两套流程暂留」): the rule
 * binds every AI door, the in-app assistant included. Ruled on #33806 (record
 * 7237978621, option A): the in-app door's pending-action queue is merged into
 * the pending-confirmation service. Every AI door that cannot have the person
 * answer on the spot hands the call to ONE service
 * ({@link IActionConfirmationService}, registered under
 * {@link ACTION_CONFIRMATION_SERVICE}) and answers ONE pending literal
 * ({@link ActionConfirmationPending}); the doors differ only in how the person
 * is shown the item.
 *
 * The in-app assistant asks through that service: the call is handed off
 * ({@link IActionConfirmationService.submit}, with `door: 'assistant'` and the
 * conversation it was made in), the tool answers the model
 * {@link ActionConfirmationPending} (`pending_confirmation` and the item's
 * `pendingId`), and the person is shown the item as an inline pending card in
 * the conversation and in the inbox. Nothing runs until the item is decided.
 * When that channel is not wired (no service registered under
 * {@link ACTION_CONFIRMATION_SERVICE}, or the host has not turned confirmation
 * on for the assistant), the door does not offer a declared-gated action as a
 * tool at all: it is neither run unconfirmed nor offered and then refused.
 * Three points bind the in-app door, the same three that bind a hand-off from
 * any other door (rule 4):
 *
 * 1. **Who decides.** Only the person the call ran as (the conversation's
 *    user, the person an agent acts for) approves or rejects the item. Holding
 *    `ai:approve`, or any other permission, does not let another user decide
 *    it. A host that wants a second person to approve the write uses the
 *    existing `held` outcome of {@link IActionConfirmationService.approve}: the
 *    person approves, and the write waits on the approvals engine.
 * 2. **Which credential.** The approve and reject doors take a person's
 *    signed-in session to the app and nothing else, as the pending-confirmation
 *    service's doors do for every item (rule 4): an API key, a delegated
 *    or OAuth token and any other service credential are refused, whoever it
 *    resolves to, and so is an AI identity (an agent principal, with or
 *    without `onBehalfOf`, and any call that arrives through an AI door).
 * 3. **As whom it runs.** An approved item runs as that person, never as a
 *    synthetic AI principal, through the same admitted sequence as any action
 *    call, every gate and permission re-checked at the moment of approval. A
 *    refusal there runs nothing and is recorded on the item as `failed`.
 *
 * The three points bind EVERY item the in-app door hands off, whichever trigger
 * gated it: an action declaring `ai.requiresConfirmation: true`, or one the
 * destructive heuristic gates (ADR-0011's confirmation table). A pending item
 * does not record why it was gated, and the service has one decider rule; an
 * administrator who is to approve as well does so through `held`, never by
 * deciding the person's item.
 *
 * Neither the model's own confirmation nor the caller's `confirm` counts
 * (rule 5): the item waits for the person. An approval proves what an approved
 * hand-off proves, that a signed-in session to the app answered.
 *
 * ## A stored `pending_approval` answer
 *
 * Before the merge the in-app door answered the model
 * `{ status: 'pending_approval', pendingActionId }`. That answer is retired: no
 * door gives it. Conversations stored before the merge still carry it, and a
 * reader that re-draws a pending item from stored history reads it through
 * the SAME recogniser that reads {@link ActionConfirmationPending}, taking
 * `pendingActionId` as the `pendingId`; ⛔ there is no second reader of the
 * retired literal. A host that moves its queue's items into the service keeps
 * their ids, so a stored answer still names its item.
 *
 * ## Deletes
 *
 * An AI door that deletes records for a person asks that person first, by rules
 * 3, 4 and 6 above, when the delete is one of these (the maintainer's decision;
 * today the MCP `delete_record` and `delete_records` tools):
 *
 * - every `delete_records` call;
 * - a `delete_record` of a record the recycle bin does not keep;
 * - a `delete_record` past {@link SINGLE_DELETE_CONFIRMATION_WINDOW}.
 *
 * The caller's `confirm: true` only asks for such a delete; it never stands in
 * for the answer. The elicitation names the object, the count, the ids of the
 * first ten records and whether they are gone for good; `accept` deletes
 * exactly the records counted. A record the person may not delete themselves is
 * left out where the door can tell beforehand, and nobody is asked when none is
 * left. The hand-off
 * is {@link RecordDeleteConfirmationHandOff}, submitted only to a service whose
 * {@link IActionConfirmationService.accepts} lists it; any other service is
 * answered as none, `no_confirmation_service`. A selection that matches nothing
 * asks nobody.
 *
 * ## What an answer proves
 *
 * An elicited `accept` proves that the CLIENT answered, not that a person
 * did. The amendment closes the measured hole, an agent model answering for
 * the person inside a client that would have asked its user; a caller that
 * writes its own client can advertise `elicitation` and answer `accept`
 * itself, bounded by its credentials as before.
 *
 * An approval of a hand-off proves that a signed-in session to the app
 * answered, not that a person did: the approve and reject doors refuse every
 * credential but a person's session, so a caller holding only the person's
 * API key or token cannot approve its own hand-off, and one that holds the
 * person's session (their password, or a browser they are signed in to) can,
 * bounded by that session as any action in the app is. Each answer is as
 * strong as what it takes to give it; neither proves a human.
 *
 * ## Its bounds
 *
 * - The MCP `delete_record` and `delete_records` tools are not declared-gated
 *   actions: which of their calls a person confirms is under "Deletes" above.
 * - REST `/actions` stays outside the gate for a person, as before.
 * - Every AI door hands off to one pending-confirmation service
 *   ({@link IActionConfirmationService}); how the person is shown an item (an
 *   inline card in the conversation, the inbox, a notification) stays each
 *   surface's own.
 *
 * ## When it binds
 *
 * This text is the contract from the release that carries it. The doors
 * implement it in the change that enforces it, which also moves the shipped
 * prescriptions that describe the member. Until a door's change ships, it
 * still gates on the member as {@link AIActionConfirmation} describes. The
 * MCP `run_action` and `resume_run` tools ran a declared-gated action on
 * `confirm: true` until theirs, over stdio and over Streamable HTTP alike, and
 * that reading is the FROM half of their breaking note; the release that
 * ships their hand-off also retires the member from their input, so a call
 * that carries it is refused there. The in-app door likewise runs
 * ADR-0011's queue as documented until its implementing change ships: any
 * holder of `ai:approve` may decide an item, the approve and reject doors take
 * whatever credential they authenticate, and an approved item is re-dispatched
 * through the pre-registered dispatcher of ADR-0011's invocation flow. That
 * reading is the FROM half for the in-app door's three points.
 *
 * The merge of the two seams is the contract from 19.0.0. `IAIService` no
 * longer declares the pending-action queue (its `proposePendingAction`,
 * `approvePendingAction`, `rejectPendingAction` and `listPendingActions`
 * members are retired), the pending-confirmation service carries the whole
 * lifecycle (record, list, read, approve, reject), and the in-app door answers
 * `pending_confirmation`. A host whose in-app door still records on its own
 * queue and answers `pending_approval` runs the FROM half of that breaking
 * note until its implementing change ships.
 *
 * Measured at the amendment: the long-lived stdio server keeps the client's
 * `initialize` capabilities and can send a request to the client while a call
 * is open. The Streamable HTTP door (`handleHttpRequest` in
 * `packages/mcp/src/mcp-server-runtime.ts`) builds a fresh server per request,
 * issues no session id and answers in JSON, so as built it can do neither:
 * under step 2 its callers are handed off. Whether, and how, that door comes
 * to elicit is the implementing change's decision.
 */
export const AI_ACTION_CONFIRMATION_CAPABILITY = 'elicitation';

/**
 * Why a declared-gated call was refused under the amended contract
 * ({@link AI_ACTION_CONFIRMATION_CAPABILITY}), carried as
 * {@link ActionConfirmationRequiredDetails.reason}. A CLOSED set; a hand-off is
 * not among them, because it is not a refusal:
 *
 * - `declined`: the person answered an elicitation with no.
 * - `cancelled`: the person dismissed the elicitation, the client answered it
 *   with an error, or the connection dropped first.
 * - `timed_out`: no answer to the elicitation within the door's bound.
 * - `no_confirmation_service`: the client could not be elicited and the host
 *   registers no pending-confirmation service ({@link IActionConfirmationService})
 *   under {@link ACTION_CONFIRMATION_SERVICE}.
 *   The person uses a client that supports confirmation, or performs the
 *   action in the app.
 * - `service_account`: an AI service account, which never confirms an action
 *   for itself (ADR-0151 D3 rule 3). A person runs the action.
 */
export const ACTION_CONFIRMATION_REFUSAL_REASONS = [
    'declined',
    'cancelled',
    'timed_out',
    'no_confirmation_service',
    'service_account',
] as const;

/** One member of {@link ACTION_CONFIRMATION_REFUSAL_REASONS}. */
export type ActionConfirmationRefusalReason = (typeof ACTION_CONFIRMATION_REFUSAL_REASONS)[number];

/**
 * How many records one person may have an AI door delete one by one, in any
 * stretch of `minutes`, before the next one asks them ("Deletes" of
 * {@link AI_ACTION_CONFIRMATION_CAPABILITY}): many single deletes in a row are
 * a bulk delete. Only deletes that happened without a confirmation count. One
 * constant for every door, not a setting.
 */
export const SINGLE_DELETE_CONFIRMATION_WINDOW = { deletes: 5, minutes: 10 } as const;

/**
 * The call an AI door hands to the host's pending-confirmation service (step 2
 * of {@link AI_ACTION_CONFIRMATION_CAPABILITY}): enough to show the person what
 * they are asked to approve, and to run it again, as them, once they do. The
 * action arm of {@link ConfirmationHandOff}.
 */
export interface ActionConfirmationHandOff {
    /** The arm. Absent reads as `action`. */
    kind?: 'action';
    /** The declarative action name the call addressed. */
    actionName: string;
    /** The object the action operates on; omitted for object-less actions. */
    objectName?: string;
    /** The package namespace the call qualified the action with, if any. */
    namespace?: string;
    /** The record the action runs on, when it takes one. */
    recordId?: string;
    /**
     * The action params the call carried, after the door's own checks. For an
     * in-app item, the input of the tool call it records ({@link toolName}).
     */
    params: Record<string, unknown>;
    /**
     * The AI door the call arrived through: `mcp` for the MCP `run_action` and
     * `resume_run` tools, `assistant` for the in-app assistant's tools.
     */
    door: string;
    /**
     * The tool whose call the item records, as the model called it: present on
     * an in-app item (`door: 'assistant'`), where approving it runs that tool
     * call with {@link params} as the person. Absent on an MCP hand-off, whose
     * tool is the door itself (`run_action`, or `resume_run` with {@link run}),
     * which is what the item's row names as its `tool_name`.
     */
    toolName?: string;
    /** The in-app conversation the call was made in, on an in-app item. */
    conversationId?: string;
    /** The conversation message whose tool call the item records, on an in-app item. */
    messageId?: string;
    /**
     * The parked run a `resume_run` call continues: present exactly when the
     * call is a `resume_run`, absent for `run_action`. Approval resumes this
     * run with `values`, as the approver, who must be the run's owner; it
     * never starts a new run, and `params` is then empty.
     */
    run?: {
        /** The paused run the call resumes. */
        runId: string;
        /** The screen's field values the call carried. */
        values: Record<string, unknown>;
        /**
         * The screen the run was parked on when the call was handed off: its
         * `nodeId` (`ScreenSpec.nodeId`, `./automation-service`), the screen
         * `values` were given for. Absent when the engine named no node for
         * it. A host that stores it and passes it back on approval
         * (`ActionResumeRequest.screenNodeId`, `@objectstack/runtime`) binds
         * the approval to that screen: a run that has moved on to another
         * screen (a wizard the person advanced in the app, or a second
         * approval of the same call) is refused, and nothing resumes. For a
         * run that shows no screen and only needs to be continued it is a
         * text that names none, made from the run's id, and binds the approval
         * the same way: a run that has reached a screen since is refused.
         * Such a run takes an approval bound to a screen only where that is the
         * first one the called flow showed; the values are then not used.
         */
        screenNodeId?: string;
        /**
         * The one showing of that screen the call was handed off on: its
         * `visitId` (`ScreenSpec.visitId`, `./automation-service`). Two
         * screens can have the same node id (a flow and the flow it calls, a
         * flow that comes back to its form), and {@link screenNodeId} does not
         * tell them apart. Passed back on approval
         * (`ActionResumeRequest.screenVisitId`), it holds the approval to this
         * showing: a run that now shows the screen for an answer of its own is
         * refused, and nothing resumes. So is a run that shows no screen and
         * only needs to be continued, unless the called flow showed its first
         * screen with this id, or that screen was stored without one. Absent when the run showed no screen or
         * the screen carried no `visitId`; an approval without it is held to
         * {@link screenNodeId} alone.
         */
        screenVisitId?: string;
    };
}

/** One record of a {@link RecordDeleteConfirmationHandOff}. */
export interface RecordDeleteTarget {
    /** The record's id. */
    id: string;
    /**
     * The record's `updated_at` (ISO 8601) as the asking person read it: the
     * approval deletes the record only while it still holds it, and answers
     * `changed` when it does not. Absent when the object stores none or the
     * person may not read it; the record is then deleted without the check, and
     * a surface says it could not be checked for changes.
     *
     * `changed` means no longer at the version shown, whoever wrote it. A
     * surface does not say that somebody edited the record: the batch's own
     * deletes can have written it. That happens when
     *
     * - records of the list refer to each other in a circle, so no order
     *   deletes each before the one it refers to;
     * - one refers to another through a reference the person may not read, so
     *   the order does not account for it;
     * - one holds a roll-up over another, which the other's delete recomputes.
     *
     * Such a record stays, and can be asked about again. And a driver that
     * cannot make a delete conditional has the version compared before the
     * delete only: a write landing between the two is not seen.
     */
    version?: string;
    /**
     * The record's title as the asking person read it, on the first ten records
     * at most; absent, a surface shows the id. Data, never markup. Shown to the
     * person who decides the item and to nobody else.
     */
    name?: string;
}

/**
 * A record delete an AI door hands to the host's pending-confirmation service
 * ("Deletes" of {@link AI_ACTION_CONFIRMATION_CAPABILITY}): the delete arm of
 * {@link ConfirmationHandOff}. Approving it deletes exactly {@link records}
 * through `dispatchRecordDelete` (`@objectstack/runtime`).
 */
export interface RecordDeleteConfirmationHandOff {
    kind: 'record_delete';
    /** The tool the delete was asked through. */
    toolName: 'delete_record' | 'delete_records';
    /** The object the records belong to. */
    objectName: string;
    /**
     * The records the approval covers, at least one; the count is the list's
     * length. In the order they are deleted: a record that refers to another
     * one of the list comes before it, so deleting the second does not write
     * the first (the exceptions are on {@link RecordDeleteTarget.version}).
     * Keep the order.
     */
    records: readonly RecordDeleteTarget[];
    /**
     * `true` whenever the selection matched more records than {@link records}
     * holds: past the most one call deletes, or ones the person may not delete.
     */
    more?: true;
    /** How many records the selection matched, when {@link more} is set and the number is known. */
    matched?: number;
    /** `true`: the records are gone for good. `false`: the recycle bin keeps them. */
    permanent: boolean;
    /** The AI door the delete was asked through: `mcp` for the MCP tools. */
    door: string;
}

/** What an AI door hands to the host's pending-confirmation service: a call, or a record delete. */
export type ConfirmationHandOff = ActionConfirmationHandOff | RecordDeleteConfirmationHandOff;

/**
 * The answer an AI door gives the caller when it hands a declared-gated call
 * or a record delete off (step 2 of {@link AI_ACTION_CONFIRMATION_CAPABILITY}).
 * A success, not a refusal: the call was accepted for a person's decision, and
 * nothing has run.
 */
export interface ActionConfirmationPending {
    /** The discriminant: the call waits on a person's confirmation in the app. */
    status: 'pending_confirmation';
    /** The pending item's id in the host's pending-confirmation service. */
    pendingId: string;
    /** A plain message for the person: a confirmation was sent to them, and where to answer it. */
    message: string;
    /** The declarative action name the call addressed; on a record delete, the tool's own name. */
    actionName: string;
    /** The object the action operates on; omitted for object-less actions. */
    objectName?: string;
}

/**
 * The service slot a {@link IActionConfirmationService} is registered under
 * (step 2 of {@link AI_ACTION_CONFIRMATION_CAPABILITY}). The open build ships
 * none; with none registered, a door that cannot elicit refuses, reason
 * `no_confirmation_service` (step 3).
 */
export const ACTION_CONFIRMATION_SERVICE = 'ai.actionConfirmation';

/**
 * The host's pending-confirmation service: the ONE seam every AI door hands a
 * gated call to (the amended contract, {@link AI_ACTION_CONFIRMATION_CAPABILITY},
 * step 2, and the in-app assistant door, "The in-app assistant door" there),
 * registered under {@link ACTION_CONFIRMATION_SERVICE}. OPTIONAL — a host
 * without one refuses an MCP call it cannot elicit, reason
 * `no_confirmation_service` (step 3), and its in-app door offers no
 * declared-gated action as a tool, which is the case of a bare open-source
 * deployment.
 *
 * It carries the item's whole lifecycle, so the doors and the surfaces that
 * show an item read one contract: it records the hand-off ({@link submit}),
 * lists and reads the items ({@link list}, {@link get}), and decides them
 * ({@link approve}, {@link reject}). An item's state is its
 * {@link PendingActionStatus}, and {@link PendingActionRow} is the row
 * {@link list} and {@link get} answer, whichever door handed the item off.
 *
 * How a hand-off becomes that row, for every door:
 *
 * - `tool_name` is the tool the call was made through: on an in-app item the
 *   tool the model called ({@link ActionConfirmationHandOff.toolName}); on an
 *   MCP item the door's own tool, `run_action`, or `resume_run` when the
 *   hand-off carries a run ({@link ActionConfirmationHandOff.run}).
 * - `tool_input` is that tool call's input, serialised as JSON: on an in-app
 *   item the tool's input ({@link ActionConfirmationHandOff.params}); on a
 *   `run_action` item `actionName`, `objectName`, `namespace`, `recordId` and
 *   `params`; on a `resume_run` item the run's `runId`, `values`,
 *   `screenNodeId` and `screenVisitId`. So the record, the namespace and the run ride in
 *   `tool_input`, and the row has no column of its own for them.
 * - `object_name` is the action's object
 *   ({@link ActionConfirmationHandOff.objectName}), and the empty string for
 *   an action that runs on no object.
 * - `action_name` is {@link ActionConfirmationHandOff.actionName};
 *   `conversation_id` and `message_id` are the in-app item's
 *   {@link ActionConfirmationHandOff.conversationId} and
 *   {@link ActionConfirmationHandOff.messageId}, absent on an MCP item;
 *   `proposed_by` is the person the call ran as.
 * - The door is not on the row: the host keeps the hand-off it recorded and
 *   runs the approval from it.
 * - A record delete ({@link RecordDeleteConfirmationHandOff}): `tool_name` and
 *   `action_name` are its `toolName`, `object_name` its `objectName`, and
 *   `tool_input` its `objectName`, `records` (`id` and `version` only), `more`,
 *   `matched` and `permanent`. The records' names are never on the row, which
 *   every caller admitted to the item reads: they stay on the stored hand-off
 *   and are shown to the person who decides. A host tells a delete by the
 *   stored hand-off's `kind`, never by `tool_name`.
 *
 * The service shows the item to the person the call ran as in the app and
 * notifies them. Only that person decides the item: {@link approve} and
 * {@link reject} refuse a `context` whose user is anyone else, whatever
 * permission they hold, `ai:approve` included, and the item stays `pending`.
 * The doors that call them take a person's signed-in session and nothing else:
 * they refuse an AI identity (an agent principal, with or without
 * `onBehalfOf`, and any call through an AI door) and an API key, token or
 * other service credential, whoever it resolves to; an implementation refuses
 * a `context` that carries an AI identity whichever door called it. On
 * approval the call runs as the approving person through the same admitted
 * sequence, every gate and permission re-checked; a hand-off that carries a
 * run ({@link ActionConfirmationHandOff.run}) resumes that run instead of
 * starting one, and an in-app item runs the tool call it records
 * ({@link ActionConfirmationHandOff.toolName}). On rejection nothing runs.
 * When an item lapses, and how the caller learns its outcome, are the host's
 * to define.
 *
 * The approval leg runs through the framework's host doors, so a host keeps
 * no copy of the admission rules (`@objectstack/runtime`):
 * `dispatchAction(kernel, { …, posture: 'ai', confirm: true })` runs a
 * handed-off `run_action` as the approving person, and
 * `dispatchActionResume(kernel, { executionContext, runId, values, confirm:
 * true })` resumes the run a handed-off `resume_run` carries
 * ({@link ActionConfirmationHandOff.run}) as that person, asking every
 * `resume_run` gate again: a run no longer paused, or one another person
 * started, is refused. A wizard the first approval moved on to its next
 * screen is still paused under the same run id, so the host passes back the
 * screen the call was handed off on (`run.screenNodeId`, as `screenNodeId`,
 * and `run.screenVisitId`, as `screenVisitId`): a run no longer on that
 * showing of it is refused, `409 RESOURCE_CONFLICT`, and stays where it is.
 * Without the two, a second call with the same hand-off
 * resumes whatever screen the run is on with the values given. Deciding a
 * pending item once is the host's. `dispatchRecordDelete(kernel, {
 * executionContext, objectName, records, permanent, confirm: true })` deletes
 * the records of a handed-off delete as the approving person and answers each
 * one's outcome.
 *
 * Merged from the in-app assistant's pending-action queue, which `IAIService`
 * declared until 19.0.0 (ruled on #33806, record 7237978621): `submit` takes
 * what `proposePendingAction` recorded, and `list`, `approve` and `reject`
 * take over `listPendingActions`, `approvePendingAction` and
 * `rejectPendingAction`.
 */
export interface IActionConfirmationService {
    /**
     * What {@link submit} takes BESIDES an action. Every service takes actions,
     * so `action` is no value here; absent means nothing besides. An AI door
     * never submits a kind that is not listed: it answers as a host with no
     * service does (`no_confirmation_service`).
     */
    readonly accepts?: readonly RecordDeleteConfirmationHandOff['kind'][];

    /**
     * Record `handOff` for the person the caller acts for, notify them, and
     * return the pending item's id. Runs nothing. The item starts `pending`.
     *
     * @param handOff - The call to confirm
     * @param context - The caller's execution context: who is asked, and as
     *                whose call the item is recorded
     */
    submit(handOff: ConfirmationHandOff, context: ExecutionContext): Promise<{ pendingId: string }>;

    /**
     * The inbox read: the items matching `filter`, newest first. Reading is
     * not deciding, so none of the deciding points binds it.
     *
     * @param filter - Status, conversation, object and row-count filters; all
     *               items the caller is admitted to when omitted
     * @param context - The caller's execution context. The implementation
     *                passes it unchanged as the `context` of the engine read
     *                it makes (`BaseEngineOptions.context`), so the read runs
     *                as that caller. Whether a caller is admitted to an item
     *                depends on the stored object's access and sharing, which
     *                this contract does not declare.
     */
    list(filter: ActionConfirmationListFilter | undefined, context: ExecutionContext): Promise<PendingActionRow[]>;

    /**
     * One item's state: its row, or `null` when no item with that id is
     * visible to the caller. Reading is not deciding.
     *
     * @param pendingId - The item's id, as {@link submit} returned it
     * @param context - The caller's execution context, as {@link list} takes it
     */
    get(pendingId: string, context: ExecutionContext): Promise<PendingActionRow | null>;

    /**
     * Approve a `pending` item and run the call it records, as the person.
     *
     * The three deciding points bind it ("The in-app assistant door" of
     * {@link AI_ACTION_CONFIRMATION_CAPABILITY}, and rule 4 there):
     *
     * 1. **Who decides:** `context` must be the person the call ran as (the
     *    row's `proposed_by`). Another user is refused whatever permission
     *    they hold, `ai:approve` included, and the item stays `pending`.
     * 2. **Which credential:** the door that calls this member admits only a
     *    person's signed-in session to the app; an API key, a delegated or
     *    OAuth token, any other service credential and an AI identity are
     *    refused before it is called, whoever they resolve to.
     * 3. **As whom it runs:** the call runs as that person, through the same
     *    admitted sequence as any action call, every gate and permission
     *    re-checked at this moment. A refusal there runs nothing and the
     *    item is `failed`.
     *
     * An execution that fails, refused or crashed, answers `failed` with the
     * execution's own answer in `failure`, and the item is `failed`. The
     * approval is spent: approving the item again does not run it again.
     *
     * A host that wants a second person to approve the write does not let
     * that person decide the item: it uses `held`, below.
     *
     * `held` is the third outcome: the confirmation was accepted, and the
     * write waits on an approval outside the conversation, because a host
     * policy held it for a human approver. Nothing has been written yet,
     * so the item is `held`, never `executed`; `result` carries whatever the
     * host returned about the hold. The host that held the call moves it
     * on: when that approval resolves, it writes the item's final state
     * (`executed`, `rejected` or `failed`).
     *
     * @param pendingId - The item to approve
     * @param context - The deciding person's execution context; the call runs as them
     */
    approve(pendingId: string, context: ExecutionContext): Promise<ActionConfirmationApproveOutcome>;

    /**
     * Reject a `pending` item. The item becomes `rejected` and the optional
     * `reason` is stored, so the conversation that handed it off can surface
     * it. Nothing runs.
     *
     * The deciding points bind it as they bind {@link approve}: `context` must
     * be the person the call ran as (the row's `proposed_by`), whatever
     * permission another user holds, `ai:approve` included; and the door that
     * calls this member admits only that person's signed-in session to the
     * app, never an API key, token or AI identity.
     *
     * @param pendingId - The item to reject
     * @param context - The deciding person's execution context
     * @param reason - Why the person rejected it, if they said
     */
    reject(pendingId: string, context: ExecutionContext, reason?: string): Promise<void>;
}

/** The filter {@link IActionConfirmationService.list} takes. */
export interface ActionConfirmationListFilter {
    /** One status, or any of several. */
    status?: PendingActionStatus | PendingActionStatus[];
    /** The in-app conversation the items were handed off from. */
    conversationId?: string;
    /** The object the items' calls operate on. */
    objectName?: string;
    /** The most rows to answer. */
    limit?: number;
}

/**
 * What {@link IActionConfirmationService.approve} answers.
 *
 * `executed` and `held` are the route's 2xx answer
 * (`ApproveAiPendingActionResponseSchema`, `@objectstack/spec/api`). `failed`
 * is not: the approve route answers it with the execution's own HTTP status
 * and error envelope (failures speak HTTP, ruled on #32603, record
 * 6837307082), so the failed outcome carries that answer in `failure`, and
 * the route never derives a status from the `error` sentence.
 */
export type ActionConfirmationApproveOutcome =
    | {
        /** `executed`, or `held` for an approval outside the conversation (nothing written yet). */
        status: 'executed' | 'held';
        /** The call's result when executed; what the host returned about the hold when held. */
        result?: unknown;
    }
    | {
        /** The item was approved, the call ran, and it failed. The item is now `failed`. */
        status: 'failed';
        /** Why the call failed: the sentence stored on the item's `error`. */
        error: string;
        /** The execution's own answer, which the approve route relays. */
        failure: ActionConfirmationFailure;
    };

/**
 * The execution's own refusal or crash. A refused write is a `4xx`, a crash a
 * `5xx`. The approve route answers `httpStatus` with an envelope whose
 * `details` are these `details` plus `pendingAction`
 * (`ApproveAiPendingActionFailureDetailsSchema`).
 *
 * Where it comes from, by how the execution ended:
 *
 * - **The action door answered** (`dispatchAction` / `dispatchActionResume`,
 *   `@objectstack/runtime`, answered a status other than `200`): its status
 *   and its envelope's `code`, `message`, `userMessage` and `details`. Other
 *   envelope members are not carried, and `details` that are not an object
 *   are left out.
 * - **The execution threw, with no door answer** (an in-app item whose tool
 *   call throws before or outside the door, say): a throw that declares its
 *   own status and code keeps them, the rule `resolveThrownHttpError`
 *   (`@objectstack/types`) implements; only a throw that declares none is
 *   `500` `INTERNAL_ERROR`.
 *
 * ⛔ Never a status read out of the `error` sentence.
 */
export interface ActionConfirmationFailure {
    /** The execution's HTTP status: `4xx` for a refused write, `5xx` for a crash. */
    httpStatus: number;
    /** The execution's semantic error code (ADR-0112). */
    code: string;
    /** The execution's message. */
    message: string;
    /** The producer-marked user-facing sentence, when the execution carried one. */
    userMessage?: string;
    /** The execution's `error.details`, when they are an object. */
    details?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// The AI-route caller — `req.user` on an AI route handler
// ---------------------------------------------------------------------------

/**
 * Which credential admitted the caller of an AI route, as
 * {@link AIRouteUser.credential} carries it. One vocabulary: the runtime's
 * environment-membership gate and its api-action forward read the same three
 * values.
 *
 * - `session`: a person's signed-in session to the app, whichever carrier
 *   brought its token: the session cookie, or an `Authorization: Bearer`
 *   header (the same session, read by the same session read; a client on a
 *   split-origin deployment, where the cookie does not flow, sends it that
 *   way). Ruled on #34184 (record 6942875153), Q1 A.
 * - `api_key`: an API key, in any spelling the key header accepts.
 * - `oauth`: an OAuth access token (honoured on the MCP endpoint alone), or
 *   the credential the server mints to forward an OAuth-connected agent's call
 *   in process; both resolve to an agent principal carrying the token's
 *   scopes.
 */
export type AIRouteCredentialKind = 'session' | 'api_key' | 'oauth';

/**
 * The caller an AI route handler receives as `req.user`: the route table the
 * AI service registers (`buildAIRoutes`) is dispatched with
 * `{ body, params, query, headers, user }`, and `user` is this shape, or
 * absent for an anonymous caller (reachable only on a route that declares
 * `auth: false`).
 *
 * The identity core is an `EvalUser` (ADR-0068 D1), extended with the keys
 * every dispatch path that hands a user to customer code publishes: the
 * id and display-name aliases and the two authority channels, which are never
 * merged. Four facts are the AI route's own, so that a door reserved to the
 * person (an approval only the person the call ran as may give) can tell who
 * is acting and how they came in, without reading request headers:
 * {@link AIRouteUser.impersonatedBy}, {@link AIRouteUser.credential},
 * {@link AIRouteUser.principalKind} and {@link AIRouteUser.onBehalfOf}.
 */
export interface AIRouteUser extends EvalUser {
    /** The acting user's id (`sys_user.id`). */
    id: string;
    /** Alias of {@link AIRouteUser.id}. */
    userId: string;
    /** The display name (`sys_user.name`); the id when none resolves. */
    name: string;
    /** Alias of {@link AIRouteUser.name}. */
    displayName: string;
    /** ADR-0090 position names held by the caller. */
    positions: string[];
    /** Permission-SET names (`admin_full_access`, `ai_seat`, …). */
    permissions: string[];
    /** CAPABILITIES (`manage_metadata`, `studio.access`, …): a separate channel. */
    systemPermissions: string[];
    /**
     * The administrator (a `sys_user` id) who started the impersonation session
     * this request runs in: `ExecutionContext.impersonatedBy`, carried as is.
     * Absent on every other request; absence means the user in
     * {@link AIRouteUser.id} is acting themselves. {@link AIRouteUser.id} stays
     * the impersonated user.
     *
     * A fact a door may use to refuse an act reserved to the person (ruled on
     * #34184, record 6942875153, Q2 A). It is never the authorization subject, and no platform
     * middleware reads it; what it decides is the consuming door's.
     */
    impersonatedBy?: string;
    /**
     * Which credential admitted this caller; see {@link AIRouteCredentialKind}.
     * Absent when the request recorded none (a host that hands the dispatcher
     * an execution context without running its identity step). A door reserved
     * to a person's signed-in session reads anything but `'session'`, absence
     * included, as not that session.
     */
    credential?: AIRouteCredentialKind;
    /**
     * What KIND of principal is calling: `ExecutionContext.principalKind`,
     * carried as is, in the same words and value set as the tool execution
     * context's `principalKind`. A person is `'human'`; an AI service account
     * (ADR-0151) acting for itself is `'agent'` with no
     * {@link AIRouteUser.onBehalfOf}; an agent acting for a person is
     * `'agent'` with {@link AIRouteUser.onBehalfOf} naming that person.
     *
     * The kind describes the caller, not {@link AIRouteUser.id}:
     * {@link AIRouteUser.id} stays the subject the call is authorized as. For
     * an agent acting for a person (an OAuth-connected agent) that subject is
     * the person, so `id` and `onBehalfOf.userId` name the same user while
     * the kind is `'agent'`.
     *
     * The value a host's AI route copies onto the tool execution context when
     * it builds the tool actor from this user, so the kind has one spelling
     * from the identity step to the tool door and no route re-derives it from
     * the credential or the user record. Absent when the request's execution
     * context stated none; a consumer whose rule depends on the kind treats
     * that as unknown, never as a person. That reading of absence is this
     * member's (and the tool context's), stricter than the defaulting
     * `ExecutionContext` itself describes: the value is carried as is, the
     * meaning of its absence is not.
     */
    principalKind?: ExecutionContext['principalKind'];
    /**
     * The principal an agent caller acts for — the ADR-0090 D10 delegation
     * link: `ExecutionContext.onBehalfOf`, carried as is, in
     * the same shape as the tool execution context's `onBehalfOf`. Absent when
     * the caller acts for itself.
     */
    onBehalfOf?: ExecutionContext['onBehalfOf'];
}

// ---------------------------------------------------------------------------
// IAIService
// ---------------------------------------------------------------------------

export interface IAIService {
    /**
     * Generate a chat completion from a conversation.
     *
     * Accepts Vercel AI SDK `ModelMessage[]` for full ecosystem alignment.
     *
     * @param messages - Array of conversation messages (Vercel `ModelMessage`)
     * @param options - Optional request configuration
     * @returns AI-generated response
     */
    chat(messages: ModelMessage[], options?: AIRequestOptions): Promise<AIResult>;

    /**
     * Generate a text completion from a prompt
     * @param prompt - Input prompt string
     * @param options - Optional request configuration
     * @returns AI-generated response
     */
    complete(prompt: string, options?: AIRequestOptions): Promise<AIResult>;

    /**
     * Generate embeddings for a text input
     * @param input - Text or array of texts to embed
     * @param model - Optional embedding model identifier
     * @returns Array of embedding vectors
     */
    embed?(input: string | string[], model?: string): Promise<number[][]>;

    /**
     * List available models
     * @returns Array of model identifiers
     */
    listModels?(): Promise<string[]>;

    /**
     * Stream a chat completion as an async iterable of Vercel AI SDK stream parts.
     *
     * @param messages - Array of conversation messages (Vercel `ModelMessage`)
     * @param options - Optional request configuration (supports tool definitions)
     * @returns Async iterable of `TextStreamPart` events
     */
    streamChat?(messages: ModelMessage[], options?: AIRequestOptions): AsyncIterable<TextStreamPart<ToolSet>>;

    /**
     * Generate a strongly-typed object that conforms to a Zod schema.
     *
     * Implementations should leverage native structured-output features
     * (OpenAI JSON mode / Responses API, Anthropic tool use, Gemini schema)
     * when available. The result `object` is guaranteed to validate against
     * the schema.
     *
     * Optional — adapters that do not support structured output should
     * either throw or omit this method.
     *
     * @example
     * ```ts
     * const Schema = z.object({ name: z.string(), priority: z.number().int() });
     * const { object } = await ai.generateObject(messages, Schema);
     * // object is typed as { name: string; priority: number }
     * ```
     */
    generateObject?<T>(
        messages: ModelMessage[],
        schema: z.ZodType<T>,
        options?: GenerateObjectOptions,
    ): Promise<AIObjectResult<T>>;

    /**
     * Chat with automatic tool call resolution.
     *
     * Sends messages to the LLM with tool definitions, automatically
     * executes any returned tool calls, feeds the results back, and
     * repeats until the model returns a final text response or the
     * maximum number of iterations is reached.
     *
     * @param messages - Conversation messages (Vercel `ModelMessage`)
     * @param options  - Request options (tools are auto-injected from the registry)
     * @returns Final AI result after all tool calls have been resolved
     */
    chatWithTools?(messages: ModelMessage[], options?: ChatWithToolsOptions): Promise<AIResult>;
}

/**
 * Lifecycle of a pending item of the pending-confirmation service
 * ({@link IActionConfirmationService}), whichever AI door handed it off.
 *
 * `held`: the confirmation was accepted, and the write waits on an approval
 * outside the conversation. It is not a final state; the host that held it
 * writes `executed`, `rejected` or `failed` when that approval resolves
 * (see {@link IActionConfirmationService.approve}). When an item lapses, and
 * how a lapse is recorded, are the host's to define.
 */
export type PendingActionStatus = 'pending' | 'approved' | 'held' | 'executed' | 'failed' | 'rejected';

/**
 * A pending item as the pending-confirmation service stores and answers it
 * ({@link IActionConfirmationService.list} and
 * {@link IActionConfirmationService.get}): the persisted row, snake_case
 * because that is the wire shape the inbox routes serialise.
 */
export interface PendingActionRow {
    id: string;
    object_name: string;
    action_name: string;
    tool_name: string;
    tool_input: string;
    status: PendingActionStatus;
    result?: string;
    error?: string;
    rejection_reason?: string;
    conversation_id?: string;
    message_id?: string;
    /** The person the call ran as: the one person who decides the item. */
    proposed_by?: string;
    decided_by?: string;
    proposed_at: string;
    decided_at?: string;
}

/**
 * Options for the `chatWithTools()` tool call loop.
 */
export interface ChatWithToolsOptions extends AIRequestOptions {
    /** Maximum number of tool call loop iterations (default: 10) */
    maxIterations?: number;
    /**
     * Optional callback invoked when a tool execution fails.
     *
     * Receives the tool call that failed and the error message.
     * Return `'continue'` (default) to feed the error back to the model,
     * or `'abort'` to immediately stop the tool call loop.
     */
    onToolError?: (toolCall: ToolCallPart, error: string) => 'continue' | 'abort';
    /**
     * Per-call execution context threaded into every tool handler the
     * loop dispatches. The HTTP route MUST populate this from
     * `req.user` (and any conversation/environment headers) so that
     * built-in data tools forward the actor into ObjectQL's
     * `ExecutionContext` and row-level security automatically scopes
     * what the LLM can see or change.
     *
     * Optional at the type level only — a missing context is NOT a
     * grant of authority (#2991). When omitted, executors MUST run
     * data-touching tools as an unauthenticated (RLS-on, sees-nothing)
     * principal, exactly as if an empty context had been passed; they
     * MUST NOT fall back to system-level behaviour. Trusted internal
     * callers (cron, migrations, server jobs) that genuinely need full
     * authority opt in explicitly via
     * {@link ToolExecutionContext.isSystem}.
     */
    toolExecutionContext?: ToolExecutionContext;
}

/**
 * Per-call execution context threaded into every tool handler invoked
 * by {@link ChatWithToolsOptions}. Mirrors {@link ExecutionContext}
 * but is tailored to the AI tool boundary (no transaction handle, no
 * raw access token — those live on the engine call site).
 *
 * ## Identity semantics (fail-closed, #2991)
 *
 * "No identity" is never a grant of authority. Executors MUST derive
 * the ObjectQL `ExecutionContext` for data-touching tools as:
 *
 * - `actor` present → that user's context (RLS scopes reads/writes).
 * - `isSystem: true` → system context (RLS bypass) — an explicit,
 *   greppable elevation, same convention as `IDataEngine` /
 *   `IKnowledgeService`.
 * - neither → an anonymous, unauthenticated context (RLS on, sees
 *   nothing). NEVER system.
 */
export interface ToolExecutionContext {
    /**
     * Authenticated end user on whose behalf the LLM is acting.
     * Built-in tools promote this into the ObjectQL `ExecutionContext`
     * so RLS engages.
     *
     * A missing actor means an UNAUTHENTICATED caller (#2991):
     * executors MUST run data-touching tools with an anonymous
     * (RLS-on, sees-nothing) context — never as system. System
     * execution is only ever the explicit {@link isSystem} opt-in,
     * not the consequence of a forgotten field.
     */
    actor?: {
        id: string;
        name?: string;
        positions?: string[];
        permissions?: string[];
    };
    /**
     * What KIND of principal {@link actor} is: a person (`'human'`), an
     * agent (`'agent'`) and the rest of the ADR-0090 D10 taxonomy, in the
     * same words and value set as `ExecutionContext.principalKind`. An AI
     * service account (ADR-0151) acting for itself is `'agent'` with no
     * {@link onBehalfOf}; an agent acting for a person is `'agent'` with
     * {@link onBehalfOf} naming that person.
     *
     * A producer that sets {@link actor} from an `ExecutionContext` writes
     * this member beside it, for a person too: on this context the kind is
     * stated, never inferred from its absence. A consumer that decides
     * anything by who is acting — a rule that holds for a person and not
     * for an agent acting for itself (ADR-0151 D3) — reads it here and does
     * not re-derive it from {@link actor}'s id. Absent with an actor present
     * means the producer did not say; a consumer whose rule depends on the
     * kind treats that as unknown, never as a person.
     */
    principalKind?: ExecutionContext['principalKind'];
    /**
     * The person (or other principal) an agent {@link actor} acts for — the
     * ADR-0090 D10 delegation link, in the same words and shape as
     * `ExecutionContext.onBehalfOf`. Written by the same producer, on the
     * same branch, as {@link principalKind}; absent when the actor acts for
     * itself.
     */
    onBehalfOf?: ExecutionContext['onBehalfOf'];
    /**
     * Explicit, deliberate elevation: run tool handlers with a
     * system-level (RLS-bypassing) `ExecutionContext` — the same
     * convention as `IDataEngine` / `IKnowledgeService`
     * (`isSystem: true`). Reserved for trusted server-side invocations
     * (cron, migrations, internal jobs); MUST be set by trusted server
     * code only, never derived from request input, and ignored when an
     * {@link actor} is present. This flag is the ONLY way to obtain
     * system behaviour from the tool loop — a merely absent actor
     * fails closed to anonymous instead (#2991).
     */
    isSystem?: boolean;
    /** Conversation id for trace/HITL correlation. */
    conversationId?: string;
    /**
     * Stable per-user-turn idempotency key (ADR-0013 D1). Supplied by the
     * client and constant across a Retry of the same turn. The service dedups
     * the inbound user message by `(conversationId, turnId)` and short-circuits
     * the stored reply when the turn already completed. Omit for
     * internal/system invocations that have no user-facing turn.
     */
    turnId?: string;
    /** Assistant message id that produced the tool call. */
    messageId?: string;
    /** Active environment (multi-tenant project) id, if known. */
    environmentId?: string;
    /**
     * The agent this chat runs as (e.g. the `:agentName` from
     * `/api/v1/ai/agents/:agentName/chat`). Stamped onto an auto-created
     * conversation's `agent_id` so downstream analytics / per-agent metering can
     * attribute usage to the right agent instead of leaving it null.
     */
    agentId?: string;
    /**
     * Object the user is currently viewing in the UI (e.g. the list/detail
     * page they have open). Built-in data tools use this as a fallback target
     * when the user refers to "this object" / "the current object" and the
     * free-text request doesn't name one explicitly — so a question phrased in
     * any language still resolves to the right object without a keyword match.
     */
    currentObjectName?: string;
    /** View the user is currently viewing, if known. */
    currentViewName?: string;
    /**
     * cloud#1610 — what the user is currently DISCUSSING, derived by the UI
     * from its route and selection, sent fresh on every turn. Strictly richer
     * than `currentObjectName`/`currentViewName` (which stay as their own
     * fields for back-compat): the Studio pillar the user is on, the selected
     * artifact WITH its type discriminator (an interfaces nav leaf may be a
     * page, object view, dashboard or report — the type is what makes "改这个"
     * unambiguous), an optional finer selection inside it, and the canvas mode.
     * Consumers treat every field as optional and advisory: grounding for the
     * agents ("当前正在讨论…"), default targets for authoring tools — never an
     * access decision.
     */
    surfaceContext?: {
        /** Studio pillar / console area, e.g. 'data' | 'automations' | 'interfaces' | 'access'. */
        pillar?: string;
        /** The artifact under discussion, with its metadata type (e.g. {type:'dashboard', name:'sales_overview'}). */
        artifact?: { type: string; name: string };
        /** Finer selection inside the artifact (e.g. {kind:'field', id:'priority'}). */
        selection?: { kind: string; id: string };
        /** Canvas mode where applicable: 'design' | 'run'. */
        mode?: string;
    };
    /**
     * The record(s) the conversation is about — the conversation's FOCUS,
     * as the client reports it on every turn (`context.focus` in the chat
     * request body), beside the page in view ({@link surfaceContext}). Until
     * the conversation's first send, its focus is the record on the page
     * unless the user removed it; the first send fixes it. Unlike the
     * surface, a focus then does not follow navigation: it stays until the
     * user removes it, so "this policy" keeps meaning the focused record
     * while they browse elsewhere.
     *
     * Client-reported and advisory, exactly like {@link surfaceContext}:
     * NEVER an access decision. A consumer that reads the record re-reads it
     * as the caller ({@link actor}), so field- and row-level rules hold, and a
     * record the caller cannot read is simply not there. The request body is
     * the authority on every turn; whatever a host stores on the conversation
     * only restores its display.
     *
     * At most one entry in phase 1. The name is `focus` because `scope`
     * already means the conversation cache key on the client. A client sends
     * it only to an agent whose catalog row declares
     * `capabilities.focus: true` (`AiAgentCapabilitiesSchema`).
     */
    focus?: {
        /** The object's machine name (e.g. `'account'`). */
        object: string;
        /** The record id. */
        id: string;
    }[];
    /**
     * Text of the latest user message (neutral context, like currentObjectName).
     * Forwarded so a tool can detect intent — e.g. an explicit confirm/approval —
     * without re-deriving it from the transcript. Consumers own any semantics.
     * Populated by whichever layer owns the agent route (cloud, post-cloud ADR-0025).
     */
    userMessageText?: string;
    /**
     * Blueprint-identity digest stamped on a CONFIRM REPLAY of an already
     * approved proposal — the consent record saying *this exact blueprint* is
     * the one the user approved, carried onto the turn that replays it.
     * Populated by whichever layer owns the agent route (cloud, post-cloud
     * ADR-0025) — the same provenance {@link userMessageText} carries — and set
     * only by in-process server code on that route. ⛔ NEVER derived from a
     * request body, a tool argument or the transcript: anything the caller can
     * write is not a confirmation.
     *
     * `undefined` means "no confirmed identity on this turn" and authorizes
     * NOTHING — the same fail-closed reading as {@link actor} and
     * {@link isSystem} (#2991). A handler MUST NOT read consent out of a
     * missing field.
     *
     * Declared here because a published handler already AUTHORIZES on it:
     * cloud's `apply_blueprint` gate makes a matching identity one clause of
     * the decision to build a whole app (cloud#1954, cloud PR #2005). A field a
     * handler authorizes on belongs in the declared contract, not in a
     * consumer's structural cast.
     */
    confirmedBlueprintIdentity?: string;
    /** Distributed-trace id for cross-service correlation. */
    traceId?: string;
    /**
     * Emit a progress event WHILE a long-running tool executes, surfaced to the
     * client mid-stream (before the tool returns). Set only on the streaming
     * path (`streamChatWithTools`); `undefined` for non-streaming/system calls,
     * so handlers must call it optionally (`ctx.onProgress?.(…)`).
     *
     * `type` is a Vercel UI-message-stream custom data-part name (must start
     * with `data-`). Pass a stable `id` to RECONCILE (replace) the part across
     * emits — ideal for a single progress object that updates in place; omit
     * `id` for append-only events. `data` is the payload.
     */
    onProgress?: (part: { type: string; id?: string; data?: unknown }) => void;
}

/**
 * Options for {@link IAIService.generateObject}.
 */
export interface GenerateObjectOptions extends AIRequestOptions {
    /** Optional schema name to send to the provider (improves prompt clarity). */
    schemaName?: string;
    /** Optional schema description (sent to the provider). */
    schemaDescription?: string;
}

/**
 * Result of a {@link IAIService.generateObject} call.
 */
export interface AIObjectResult<T> {
    /** The validated, strongly-typed object. */
    object: T;
    /** Model used for generation. */
    model?: string;
    /** Token usage statistics. */
    usage?: {
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
    };
}

// ---------------------------------------------------------------------------
// Conversation Management
// ---------------------------------------------------------------------------

/**
 * One message of a persisted conversation: a Vercel `ModelMessage` plus the
 * turn it belongs to, the `turnId` it was written under
 * ({@link IAIConversationService.addMessage}). Absent or null on a message
 * stored with no turn. The wire shape is `AiConversationMessageSchema` (`api/protocol.zod.ts`).
 */
export type AIConversationMessage = ModelMessage & {
    /** The turn the message was written under; absent or null when it had none. */
    turnId?: string | null;
};

/**
 * A persistent AI conversation with message history
 */
export interface AIConversation {
    /** Conversation ID */
    id: string;
    /** Title / summary */
    title?: string;
    /** Associated agent ID */
    agentId?: string;
    /** User who owns the conversation */
    userId?: string;
    /**
     * Package id of the app the conversation was started in, absent (never
     * null) when none was recorded. The wire row states the same key
     * (`AiConversationSchema.packageId`): it labels the owner's own
     * conversations for the per-app list and grants no access.
     */
    packageId?: string;
    /** Messages in the conversation, each with the turn it was written under */
    messages: AIConversationMessage[];
    /** Creation timestamp (ISO 8601) */
    createdAt: string;
    /** Last update timestamp (ISO 8601) */
    updatedAt: string;
    /** Conversation metadata */
    metadata?: Record<string, unknown>;
}

/**
 * Optional per-message observability metadata passed by the AI service
 * when persisting a message that was produced (or consumed) by an LLM
 * call. Lets the conversation store record token usage, latency, and
 * model id alongside each message so analytics surfaces (cost per turn,
 * latency histograms, A/B comparisons) can read a single table.
 *
 * All fields are optional — user-authored messages typically pass none.
 * Conversation services SHOULD persist supplied fields verbatim and
 * SHOULD tolerate missing fields gracefully (older callers, in-flight
 * upgrades).
 */
export interface MessageObservability {
    /** Model id reported by the adapter (e.g. `gpt-4o-mini-2024-07-18`). */
    model?: string;
    /** Tokens consumed by the prompt portion of the call. */
    promptTokens?: number;
    /** Tokens generated in the completion. */
    completionTokens?: number;
    /** prompt + completion. */
    totalTokens?: number;
    /** Wall-clock duration of the LLM call that produced this message. */
    latencyMs?: number;
}

/**
 * IAIConversationService - Manages persistent AI conversations
 *
 * Provides CRUD operations for conversations and their messages.
 *
 * ## The caller's execution context on reads (ADR-0096 D5)
 *
 * {@link IAIConversationService.get} and {@link IAIConversationService.list}
 * take an optional trailing `context`: the caller's {@link ExecutionContext},
 * the type and position the other store contracts use (`ISharingService`,
 * `IApprovalService`, `IShareLinkService`, `IAnalyticsService`).
 *
 * - **Supplied:** the implementation passes it unchanged as the `context` of
 *   every engine read the method makes (`BaseEngineOptions.context` on
 *   `IDataEngine.find` / `findOne`), so the read runs as that caller. Under
 *   ADR-0096 D5 strict mode an engine read with no principal is refused with
 *   403, so without a caller an implementation can only read as system.
 * - **Omitted:** the read is the one the implementation made before this
 *   parameter existed, and a caller written against the shorter signature
 *   keeps compiling.
 *
 * Whether a caller is admitted to the rows depends on the stored objects'
 * access and sharing, which this contract does not declare.
 */
export interface IAIConversationService {
    /**
     * Create a new conversation
     * @param options - Initial conversation properties. `packageId` is recorded
     *                as given: the caller has already checked that it names an
     *                app the user can see, and omits it for no app.
     * @returns The created conversation
     */
    create(options?: {
        title?: string;
        agentId?: string;
        userId?: string;
        metadata?: Record<string, unknown>;
        packageId?: string;
    }): Promise<AIConversation>;

    /**
     * Get a conversation by ID, including its full message history.
     *
     * For paginated or filtered reads of `ai_messages`, use the generic
     * ObjectQL data endpoint directly — that's the canonical query layer.
     *
     * @param conversationId - Conversation identifier
     * @param context - The caller's execution context, passed to every
     *                engine read this method makes (see the interface doc)
     * @returns The conversation, or null if not found
     */
    get(conversationId: string, context?: ExecutionContext): Promise<AIConversation | null>;

    /**
     * List conversations with optional filters
     * @param options - Filter and pagination options. `userId` filters on
     *                the conversation's owner; it is not the caller's
     *                identity and does not stand in for `context`.
     *                `packageId` keeps only the conversations started in that
     *                app; without it, every conversation is listed, those with
     *                no app included.
     * @param context - The caller's execution context, passed to every
     *                engine read this method makes (see the interface doc)
     * @returns Array of matching conversations
     */
    list(
        options?: {
            userId?: string;
            agentId?: string;
            limit?: number;
            cursor?: string;
            packageId?: string;
        },
        context?: ExecutionContext,
    ): Promise<AIConversation[]>;

    /**
     * Add a message to a conversation
     * @param conversationId - Target conversation ID
     * @param message - Message to append (Vercel `ModelMessage`)
     * @param extras - Optional per-message observability metadata. When
     *                supplied, the conversation service persists token
     *                usage, latency, and model id alongside the message
     *                so each `ai_messages` row can be analysed without
     *                joining `ai_traces` by timestamp.
     * @param turnId - Optional stable per-user-turn idempotency key
     *                (ADR-0013 D1). Persisted as `turn_id` so the turn's
     *                messages can be deduped and reconciled on Retry.
     * @returns The updated conversation
     */
    addMessage(
        conversationId: string,
        message: ModelMessage,
        extras?: MessageObservability,
        turnId?: string,
    ): Promise<AIConversation>;

    /**
     * Reconcile the state of a single user turn (ADR-0013 D1).
     *
     * Lets the tool loop make a turn idempotent: dedup the inbound user
     * message and short-circuit a turn that already completed instead of
     * re-running tools / re-planning.
     *
     * @param conversationId - Conversation the turn belongs to
     * @param turnId - The turn's stable idempotency key
     * @returns `userExists` — whether a `user` message was already recorded
     *          for this turn; `reply` — the turn's final assistant text reply
     *          (an assistant message with no pending tool calls), or null if
     *          the turn never completed.
     */
    getTurnState(
        conversationId: string,
        turnId: string,
    ): Promise<{ userExists: boolean; reply: AIResult | null }>;

    /**
     * Update mutable conversation fields (title, metadata).
     * @param conversationId - Conversation to update
     * @param patch - Fields to change. Only provided keys are written.
     * @returns The updated conversation
     */
    update(
        conversationId: string,
        patch: { title?: string; metadata?: Record<string, unknown> },
    ): Promise<AIConversation>;

    /**
     * Delete a conversation
     * @param conversationId - Conversation to delete
     */
    delete(conversationId: string): Promise<void>;
}
