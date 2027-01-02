/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * The ONE place the console interprets a flow `trigger` / `resume` response.
 *
 * This is the `/actions` story again (see {@link ./actionResponse}), on the
 * automation route: the rule lived in THREE hand-rolled copies — the flow
 * handlers in `useConsoleActionRuntime` and `RecordDetailView`, plus
 * `FlowRunner`'s resume — and only the third one was complete. The two launch
 * copies checked the transport envelope and then treated *everything else* as
 * terminal success, so a flow that failed on its first node was
 * indistinguishable from one that ran to completion: no dialog, a green
 * "completed successfully" toast, and a refresh (#2958).
 *
 * ## The response wraps once, and failure has three shapes
 *
 * ```
 * {                        ← transport envelope
 *   success: true,
 *   data: {                ← AutomationResult (spec: contracts/automation-service)
 *     success: boolean,    ← required; FALSE when the run failed
 *     status?: 'completed' | 'paused' | 'failed',
 *     runId?, screen?,     ← set when paused at a `screen` node
 *     error?, errorMessage?, successMessage?,
 *     flowLabel?           ← the flow's authored label (see below)
 *   }
 * }
 * ```
 *
 * - **transport failure** — `!res.ok`, or the outer `success: false`. The run
 *   may never have started; nothing was consumed.
 * - **flow failure** — the run started and failed. HTTP **200**, outer
 *   `success: true`, and `data.success === false` (or `status: 'failed'`).
 *   `res.ok` is TRUE, so only the inner envelope shows it. This is the one the
 *   launch handlers missed.
 * - **paused** — suspended at a `screen` node awaiting input. NOT a failure:
 *   the engine always stamps `success: true` alongside `status: 'paused'`
 *   (service-automation `engine.ts`), which is why failure can be classified
 *   before pausing without swallowing a wizard.
 * - **waiting** — the same `status: 'paused'` with no `screen`: the run waits
 *   for something other than this user's input (objectstack#44726, below).
 *
 * Callers get one more thing out of routing through here: `error` is always a
 * STRING. Handing a `{code, message}` object to `toast.error()` puts an object
 * where React expects a child and crashes the page (React #31) — the same trap
 * `actionErrorDetail` exists for.
 *
 * ## A failed run does NOT always arrive as HTTP 200 (`833c90047`)
 *
 * The three shapes above describe the route as it answers today. objectstack#8684
 * unifies the resume route onto real status codes — inheriting the objectstack-ai/objectstack#3962 ruling
 * that business failures must not ride HTTP 200 inside a double envelope — so the
 * SAME terminal node failure that answers `200 {data:{success:false}}` today will
 * answer `400` + `FLOW_FAILED` once that lands, in the ADR-0112 error envelope:
 *
 * ```
 * { success: false, error: { code, message, httpStatus, details? } }
 * ```
 *
 * That moves a terminal failure into the `!res.ok` branch, which is the
 * TRANSPORT branch — and the two are not interchangeable, because `retryable`
 * is what `FlowRunner` uses to decide whether to keep the wizard open. A
 * terminal failure classified as transport leaves the dialog open offering a
 * retry that is *guaranteed* to fail: the engine consumes the suspension before
 * running downstream nodes (resume-once), so the retry can only reach "No
 * suspended run". Hence the two non-retryable arms below, both keyed on what is
 * already on the wire rather than on which caller invoked us:
 *
 * - **400 + `FLOW_FAILED`** — the flow RAN and failed. Terminal. Only this code
 *   qualifies: the other 400s on this route (`INVALID_SIGNAL`,
 *   `INVALID_SCREEN_INPUT`) are refused by the engine *before* the signal
 *   reaches the variable map, so the suspension survives and a corrected
 *   resubmit is meaningful — they stay retryable, and that distinction is the
 *   whole point of the flag.
 * - **404** — there is no such run (or no such flow). Terminal for a different
 *   reason: not "your submission was rejected" but "there is nothing to submit
 *   to". Unlike the branch above this one is NOT dormant — the route already
 *   answers `404 No such suspended run` today (`RUN_NOT_FOUND`), and every one
 *   of those has been keeping the wizard open for a retry that can only 404
 *   again. Keyed on the STATUS alone, deliberately: a 404 from a proxy or an
 *   unmounted route carries no envelope to read a code out of, and the user's
 *   disposition must not depend on whether a body parsed. One code is reported
 *   beside it: `RECORD_NOT_FOUND` (objectstack#43185) is about a record the
 *   request names, so on a resume the run is still paused. It arrives as
 *   `recordNotFound`, and the runner decides whether its screen can be
 *   answered again.
 *
 * Landing this BEFORE the backend flip is the ruling's explicit sequencing
 * (objectstack#8684, maintainer ruling of 2026-08-15, sub-decision 3). It is
 * forward-compatible: nothing sends `400 FLOW_FAILED` on this route yet, so that
 * arm is simply dormant until it does.
 *
 * ## A terminal run is not always a COMPLETED one (objectui#7707)
 *
 * `status: 'refused'` names the run that reached an `end` node declaring
 * `outcome: 'refused'` — the maintainer ruling on objectstack#14945, whose
 * contract half is on the installed `@objectstack/spec` surface. It is a
 * successful evaluation that said no: `success` stays `true`, `successMessage`
 * is NOT set, and the authored reason is rendered per-record into
 * `refusalMessage`. Terminal exactly like `completed`, and distinct from
 * `failed` on purpose — nothing threw.
 *
 * It therefore gets its OWN kind rather than folding into either neighbour.
 * Folded into `failed` it would render as an error (destructive banner, error
 * toast) for a flow that worked; left in `done` — which is where it landed
 * before this arm existed — a runner toasts `Flow "…" completed` at a user who
 * was just told the run was refused, which is the reported defect.
 *
 * ## A run that waits off screen has not completed either (objectstack#44726)
 *
 * A run also pauses at a node that opens no screen: a `wait` (a timer or a
 * named signal), an `approval`, a connector call that is answered later, a
 * `subflow` or `map` whose child is parked on one of those, or a `map` whose
 * item is parked on a `screen`, which `map` does not pass up as `subflow` does.
 * The answer is `status: 'paused'` with no `screen`, and it used to fall into `done`: the
 * user read `Flow "…" completed`, or the flow's own success copy, while the
 * later steps had not run. It is its own kind, `waiting`: nothing to render,
 * nothing failed, and nothing for this console to resume. The host refreshes,
 * since the steps before the pause may have written, and the launch is
 * `handedOff`, so the action's post-success hop does not run.
 *
 * What the user reads is {@link flowWaitingCopy}, on a launch and on a resume.
 * The invoking ACTION's `successMessage` is spoken: its author knows what the
 * click starts, and writes it for this moment ("Submitted for approval").
 * Without one, or on a launch whose action turns the runner's success toast off
 * (`toast.showOnSuccess: false`, as every per-record bulk dispatch does),
 * `announceFlowWaiting` (`utils/flowLaunch`) says that the flow is waiting, in
 * the tone of information, naming no time and no cause, because the answer
 * carries neither. Nor does it say that the run goes on by itself: a manual
 * `wait`, an approval and a parked screen each need a person. The FLOW's own `successMessage` is never spoken here:
 * it states the end of the run.
 *
 * ⚠️ **The authorable `errorMessage` needs a slot on the wire.** A flow declares
 * `errorMessage` so the user sees its words instead of an engine string, and the
 * 200-path failure prefers it (`flowFailureMessage`). The error envelope has no
 * `data`, so the producer must carry it in `error.details` — the envelope's own
 * declared carrier for structured extras, and the only one that survives to the
 * wire (`splitSemanticCode` promotes `details.code` to `error.code` and keeps
 * the rest). That is the single location read below; there is deliberately no
 * alias chain hunting for it elsewhere (commandment #0.1 — one strict contract
 * beats N dialects). If it is absent the message degrades to the envelope's own
 * `error.message`, never to silence.
 *
 * ## A refusal met inside the run reads like the same refusal on a save (objectstack#24914)
 *
 * `message` names node ids and object API names, in English: a duplicate met
 * by a `create_record` node read `Node 'create_account' failed:
 * create_record(crm_account) failed: …`. Ruling B′ gave the run the record
 * save's two carriers — the producer-marked `userMessage` (the envelope's top
 * level on a 400, `AutomationResult.userMessage` on a 200) and `innerRefusal`
 * (`error.details` on a 400, the run's own member on a 200: the node's refusal
 * in its wire `code`, `message` already without the prefixes). Both failure
 * arms read them through {@link flowFailureMessage}, between the authored
 * `errorMessage` and `message`, and render the inner refusal by the record
 * form's rule. `message` itself is untouched on the wire.
 *
 * The `type: 'api'` action door reads the same carriers (objectstack#27487).
 * A declared `type: 'flow'` endpoint answers a run that failed with the
 * trigger door's `400 FLOW_FAILED`, details included, and a flow-backed api
 * action reached the user as that envelope's `message`, the node chain.
 * {@link apiActionFailureMessage} is that door's reading: both api handlers
 * (`useConsoleActionRuntime`'s and `RecordDetailView`'s) call it on a non-2xx.
 *
 * A refusal raised before any run — the action door's caller-scoped load of
 * the subject record answering `404 RECORD_NOT_FOUND`, a denied or locked
 * subject, a missing run on resume, a transport failure — carries no run
 * members, only the envelope's `userMessage` beside its `message`. Every such
 * arm, on both doors and on resume, reads it by the same rule, `userMessage`
 * before `message` (`refusalEnvelopeMessage`, objectstack#36390), so the toast
 * a non-English user reads is the producer's translated line.
 *
 * ## A LAUNCH is judged here too, not just interpreted (objectui#9973)
 *
 * Classifying the response was never the whole rule. The two launch handlers
 * also have to decide what happens NEXT: what the ActionRunner is told, which
 * follow-up surface opens, and whether the host's data is stale. They held two
 * hand-rolled copies of that decision, both branching on `failed` and `paused`
 * only, so a run that ended `refused` WITHOUT pausing at a screen fell into
 * their terminal-success tail. The action toasted its `successMessage`, the
 * view refreshed, and the authored refusal was never shown — the
 * objectstack#14945 ruling (Close only, no completion toast) broken on the one
 * route `FlowRunner` never sees. {@link judgeFlowLaunch} is that decision,
 * once, so the next change cannot land in only one of the two hosts.
 *
 * ## The flow's label is lifted here, once (objectui#11092)
 *
 * Every 200 that evaluated a registered flow carries `flowLabel`, the flow
 * definition's authored label (`AutomationResult.flowLabel`, objectstack#20633).
 * `FlowRunner` names the flow by it, so it has to reach the runner from both
 * launch hosts and from the runner's own resume. It is read in ONE place,
 * {@link servedFlowLabel}, and carried on the `paused`, `waiting` and `done`
 * arms, on the `screen` follow-up and on a waiting launch's judgement, typed by
 * the contract rather than by a local copy.
 * The `refused` arm does not carry it: nothing that arm opens names the flow
 * (the launch notice is titled with the action's own label).
 *
 * ## A run's success copy has ONE precedence, however the run ends (objectui#12274)
 *
 * A run that pauses on a screen completes in `FlowRunner`, whose terminal toast
 * reads the invoking action's `successMessage`, then the flow's own
 * `successMessage`, then the catalog's flow-completed sentence (objectui#12234).
 * A run that goes straight through completes HERE, and the `done` arm used to
 * hand the ActionRunner a plain success. The runner's toast has rungs for the
 * action's copy and for its own default text, and none for the flow's — so a
 * flow's `successMessage` was read only when the run happened to pause, though
 * the spec carries it on `AutomationResult` for every terminal run, not only
 * screen runs (`FlowSchema.successMessage`).
 *
 * {@link flowSuccessCopy} is that precedence, once: `FlowRunner`'s terminal
 * toast and {@link judgeFlowLaunch}'s `done` arm both call it, and neither
 * restates it. On the launch side the answer decides who SPEAKS the toast:
 *
 * - the action's copy wins — the ActionRunner speaks it, exactly as before,
 *   through its own rung (which also fills `${result.*}`). Its `outcomeMessages`
 *   rung cannot fire on a flow answer: the spec refuses `outcomeMessages` on a
 *   `type: 'flow'` action, and `AutomationResult` declares no `outcome`;
 * - the flow's copy wins — the runner has no rung for it, so the result is
 *   `silent` (the runner adds no second, generic toast) and the judgement
 *   carries the copy as `successToast`, which `launchConsoleFlow` speaks;
 * - neither — the runner speaks its default text, as before.
 *
 * Each end keeps its own default sentence: the runner's on a straight-through
 * run, the flow-completed sentence on a paused one. Only the author's copy is
 * shared. A `refused` or failed run never reaches a `done` arm, so neither
 * shows a success toast on either end.
 *
 * ## A flow action's post-success hop follows a COMPLETED run (objectstack#25800)
 *
 * The spec admits `onSuccess` beside a `type: 'flow'` action, and the
 * ActionRunner performs that hop after a success, reading `${result.*}` off the
 * result's `data`. On a launch only the `done` arm completes the action: its
 * `data` is the run's `AutomationResult`, whose `output` carries the flow's
 * `isOutput` variables, so `${result.output.VAR}` resolves. The `paused`,
 * `waiting` and `refused` arms answer success too, and the runner cannot tell
 * them apart from a completion by `silent` — that flag is about the toast, and a `done` run
 * whose copy is the flow's own is `silent` as well. So {@link judgeFlowLaunch}
 * marks those three `handedOff`, the member the runner reads to skip the hop.
 *
 * ## The flow's own toasts are drawn as served (objectstack#28054)
 *
 * The flow's `successMessage` and `errorMessage` are `{{ }}` templates the
 * engine renders over the run's variables at the run's terminal exit, so the
 * engine also translates them: it picks `flows.FLOW.successMessage` /
 * `flows.FLOW.errorMessage` in the run's locale before it fills the holes, and
 * serves the result already translated and filled. A client overlay never
 * touches a server-rendered slot (maintainer ruling A on objectstack#22507,
 * the rule a screen's heading follows), so {@link interpretFlowResponse}
 * answers both strings exactly as served; an overlay here would replace the
 * filled sentence with the bundle's template, its holes drawn raw.
 */

import { actionCopySource, actionErrorDetail, interpretActionResponse, refusalFieldErrors } from '@object-ui/core';
import type { ActionResult } from '@object-ui/core';
import { getLoadedBuiltInLocales, resolveBuiltInLanguage } from '@object-ui/i18n';
import { declaredUserMessage, delegationScopeMessage, isPermissionError } from '@object-ui/react';
import { errorCodeIs } from '@object-ui/types';
import type { AutomationResult } from '@objectstack/spec/contracts';

/**
 * The `AutomationResult` fields the console reads. Deliberately loose: this is
 * a parsed HTTP body, not a value the type system has vouched for.
 */
export interface FlowRunResult {
    success?: boolean;
    status?: 'completed' | 'paused' | 'failed' | 'refused' | string;
    runId?: string;
    screen?: unknown;
    error?: unknown;
    errorMessage?: unknown;
    successMessage?: unknown;
    /**
     * The rendered refusal — set by the engine when `status` is `'refused'`,
     * absent on every other status (`AutomationResult.refusalMessage`).
     */
    refusalMessage?: unknown;
    [key: string]: unknown;
}

/**
 * `S` is the caller's screen type (`ScreenSpec`, which lives in the views
 * layer). Generic rather than imported so this util stays a leaf.
 */
export type FlowResponseOutcome<S = unknown> =
    | {
        kind: 'refused';
        /**
         * The engine-rendered refusal, i.e. the `end` node's `message`
         * template interpolated against the run's variables — per-record text
         * ("Refused: Acme Corp is a confirmed duplicate"), not a flow-level
         * string. Read from the ONE member the contract declares for it
         * (`AutomationResult.refusalMessage`); there is deliberately no alias
         * chain hunting for it elsewhere (commandment #0.1).
         *
         * `''` when the producer sent none. The spec's `end` config refuses
         * `outcome: 'refused'` with no `message`, but the engine leaves the
         * sentence off when it names a value a failed step owed (`strategy:
         * 'continue_on_error'`, #45767): the run is still refused. The
         * disposition it selects (Close only, no completion toast) is a fact
         * about the STATUS, so it must not depend on whether the sentence
         * arrived.
         */
        message: string;
        data: FlowRunResult;
    }
    | {
        kind: 'failed';
        /** Always a string — safe to hand to `toast.error()`. */
        error: string;
        /**
         * The request failed at the transport, so the run was NOT consumed —
         * a retry of the same run is meaningful. False for a flow failure:
         * the engine consumed the suspension before running downstream nodes
         * (resume-once), so retrying only reaches "No suspended run", and a
         * runner must not offer one.
         *
         * What a runner DOES with that is the runner's own decision, and it is
         * not "close" (`c40f3b8ca`): `FlowRunner` keeps the dialog up so the
         * refusal stays beside the input that caused it, and withdraws the
         * submit affordance instead. This flag says the run is gone, nothing
         * more.
         */
        retryable: boolean;
        /**
         * [objectstack#37526] Present only on a `400 INVALID_SCREEN_INPUT`: the
         * engine refused this screen's values before consuming the pause. Each
         * entry names the screen field (`field`) and the ADR-0114 code it broke
         * (`code`), read off `error.details.fields`; `[]` when the server
         * served none. A runner places them at its fields in its own language
         * and does not show `error`, which names the screen's declared fields.
         */
        screenInput?: readonly ScreenInputFinding[];
        /**
         * [objectstack#43185] Present only on a `404 RECORD_NOT_FOUND`: the
         * request names a record the person cannot read. On a resume the run is
         * still paused, so a screen that lets them pick another record can be
         * sent again, though `retryable` is `false` for every 404.
         */
        recordNotFound?: true;
    }
    | ({ kind: 'paused'; runId?: string; screen: S; data: FlowRunResult } & Pick<AutomationResult, 'flowLabel'>)
    /** Paused with no screen to answer: the run goes on later (objectstack#44726 — see the header). */
    | ({ kind: 'waiting'; data: FlowRunResult } & Pick<AutomationResult, 'flowLabel'>)
    | ({ kind: 'done'; data: FlowRunResult | undefined; successMessage?: string } & Pick<AutomationResult, 'flowLabel'>);

/**
 * What a failed run's message is read from. On a 200 every member is the run's
 * own (`AutomationResult`); on a 400 `FLOW_FAILED` `errorMessage` and
 * `innerRefusal` are `error.details`' (`FlowFailureDetailsSchema`) and
 * `userMessage` is the envelope's top level (`ApiErrorSchema.userMessage`).
 */
interface FlowFailureCarriers {
    errorMessage?: unknown;
    /** Already read by `declaredUserMessage`, so non-empty or `null`. */
    userMessage: string | null;
    innerRefusal?: unknown;
}

/** The one subtree of a resident catalogue {@link permissionDeniedLine} reads. */
type PermissionLinePack = { form?: { noPermissionToSave?: unknown } } | undefined;

/**
 * The record form's permission line (`form.noPermissionToSave`) in `locale`,
 * read from the RESIDENT built-in catalogue of the table tag `locale` means —
 * `resolveBuiltInLanguage`, the registry's own resolution (`zh-CN` → `zh-Hans`,
 * `zh-TW` → `zh-Hant`, `fr-CA` → `fr`; the same read `LoadingScreen` makes).
 * The active language's catalogue is resident whenever the console runs in
 * it; anything else answers the resident `en` catalogue, which always is.
 * The literal is the last resort only for a registry that answers neither.
 *
 * Each read is one chain off `getLoadedBuiltInLocales()`, never a local
 * binding of its result, so `scripts/check-i18n-dead-keys.mjs` derives the
 * `en` read as a read of `form.noPermissionToSave` and the active-language
 * reads as runtime-indexed; its header bullet for this file says which leg
 * sees what.
 */
function permissionDeniedLine(locale: string | undefined): string {
    const usable = (line: unknown): string | undefined =>
        typeof line === 'string' && line.trim() ? line : undefined;
    const tag = locale ? resolveBuiltInLanguage(locale) : null;
    return (
        (tag ? usable((getLoadedBuiltInLocales()[tag] as PermissionLinePack)?.form?.noPermissionToSave) : undefined)
        ?? usable((getLoadedBuiltInLocales().en as PermissionLinePack)?.form?.noPermissionToSave)
        ?? "You don't have permission to save this record."
    );
}

/** The one subtree of a resident catalogue {@link serviceUnavailableLine} reads. */
type ServiceLinePack = { actions?: { serviceUnavailable?: unknown } } | undefined;

/**
 * [objectstack#36840] The one code a `type: 'api'` action's answer carries
 * when the service behind its target is not composed in this environment: the
 * dispatcher's `501 NOT_IMPLEMENTED`, answered by an own-door bridge whose
 * service slot is empty or lacks the door's member. Its message names a
 * package to install, which tells the person who clicked nothing they can act
 * on. Deliberately NOT read this way: a `503 SERVICE_UNAVAILABLE`, which is
 * the platform's general "not right now" (a store that could not be read, an
 * engine probe that failed) and whose sentence is the producer's own; and a
 * route miss (`ROUTE_NOT_FOUND`, `ENDPOINT_NOT_FOUND`), which is as likely a
 * misspelled action `target` whose path the author needs to see.
 */
const SERVICE_ABSENT_CODE = 'NOT_IMPLEMENTED';

/**
 * The runner's "this environment does not offer the service" line
 * (`actions.serviceUnavailable`) in `locale`, read from the resident built-in
 * catalogue exactly as {@link permissionDeniedLine} reads its line, and by the
 * same one-chain rule `scripts/check-i18n-dead-keys.mjs` derives the `en` read
 * from.
 */
function serviceUnavailableLine(locale: string | undefined): string {
    const usable = (line: unknown): string | undefined =>
        typeof line === 'string' && line.trim() ? line : undefined;
    const tag = locale ? resolveBuiltInLanguage(locale) : null;
    return (
        (tag ? usable((getLoadedBuiltInLocales()[tag] as ServiceLinePack)?.actions?.serviceUnavailable) : undefined)
        ?? usable((getLoadedBuiltInLocales().en as ServiceLinePack)?.actions?.serviceUnavailable)
        ?? 'This action needs a service that is not available in this environment. Contact your administrator.'
    );
}

/** The one subtree of a resident catalogue {@link serverFaultLine} reads. */
type ServerFaultLinePack = { actions?: { serverFault?: unknown } } | undefined;

/**
 * [objectstack#45504] What a person reads when the target of a `type: 'api'`
 * action, or the door that starts or resumes a flow, crashed and the answer
 * holds only the server's fixed phrase ("Internal server error"): the sentence
 * a crashed script action reads (`actions.serverFault`, objectstack#42846) in
 * `locale`, read from the resident catalogue as {@link serviceUnavailableLine}
 * reads its line. `undefined` for every other answer. Core's
 * `interpretActionResponse` decides which answers those are and names them by
 * `errorKey`, so every action type follows one rule; its English sentence is
 * the last resort. The phrase itself goes to the console, for a developer.
 */
function serverFaultLine(res: { status: number }, json: unknown, locale: string | undefined): string | undefined {
    // The data routes answer flat, `{ code, error: '<text>' }`: read as the envelope.
    const flat = json as { code?: unknown; error?: unknown } | null | undefined;
    const error = (typeof flat?.error === 'string' ? { code: flat.code, message: flat.error } : flat?.error) as
        { code: string; message: string } | undefined;
    const outcome = interpretActionResponse({ ok: false, status: res.status }, { error }, 'Action');
    if (outcome.errorKey === undefined || !error || refusalBodyUserMessage(json)) return undefined;
    const { code, message } = error;
    console.warn(`[action] The server answered HTTP ${res.status} ${code}: ${message}`);
    const usable = (line: unknown): string | undefined =>
        typeof line === 'string' && line.trim() ? line : undefined;
    const tag = locale ? resolveBuiltInLanguage(locale) : null;
    return (
        (tag ? usable((getLoadedBuiltInLocales()[tag] as ServerFaultLinePack)?.actions?.serverFault) : undefined)
        ?? usable((getLoadedBuiltInLocales().en as ServerFaultLinePack)?.actions?.serverFault)
        ?? outcome.error
    );
}

/**
 * A failed run's message, by the record-save rule (objectstack#24914 ruling
 * B′): the flow's authored `errorMessage`, as the engine served it (rendered
 * and translated, objectstack#28054) — then the producer-marked
 * `userMessage`, then the refusal the run's write node met (`innerRefusal`,
 * whose `message` the spec serves without the node and operation prefixes),
 * then the run's own `message`. `locale` is the host's active language, the
 * one the permission line is read in.
 *
 * The inner refusal is rendered exactly as the record form renders the same
 * refusal on a save: a permission denial (`isPermissionError`) becomes the
 * form's localized permission line instead of server prose (objectstack#3821),
 * anything else reads its own sentence. A delegated-admin scope refusal
 * (`DELEGATION_SCOPE_VIOLATION`) reads its own reason, asked before the
 * permission check exactly as the form asks it (objectstack#26059, Q3). `message` stays the last rung, so a
 * run that met no refusal still says something, never nothing.
 */
function flowFailureMessage(
    failure: FlowFailureCarriers,
    message: string,
    locale: string | undefined,
): string {
    const friendly = failure.errorMessage;
    if (typeof friendly === 'string' && friendly.length > 0) return friendly;
    if (failure.userMessage) return failure.userMessage;
    const inner = failure.innerRefusal as { code?: unknown; message?: unknown } | null | undefined;
    if (inner && typeof inner === 'object' && typeof inner.code === 'string') {
        const refusal = { code: inner.code, message: typeof inner.message === 'string' ? inner.message : '' };
        const scopeReason = delegationScopeMessage(refusal);
        if (scopeReason) return scopeReason;
        if (isPermissionError(refusal)) return permissionDeniedLine(locale);
        if (refusal.message.trim()) return refusal.message;
    }
    return message;
}

/**
 * The reason of a record a run could not create (`refusedWrites[].first`,
 * objectstack#46716), by {@link flowFailureMessage}: the producer-marked
 * `userMessage`, then the refusal as the record form renders it (a permission
 * denial reads the form's own line in `locale`), so the same refusal reads the
 * same whether the run went on or failed. `undefined` when the entry names no
 * refusal, or one without a text.
 */
export function refusedWriteReason(first: unknown, locale: string | undefined): string | undefined {
    const refusal = first as { userMessage?: unknown; message?: unknown } | null | undefined;
    if (!refusal || typeof refusal !== 'object') return undefined;
    const marked = typeof refusal.userMessage === 'string' && refusal.userMessage.trim() ? refusal.userMessage : null;
    const reason = flowFailureMessage({ userMessage: marked, innerRefusal: refusal }, '', locale);
    return reason || undefined;
}

/**
 * `error.details` out of an ADR-0112 error envelope, as the loose result shape
 * the failure-message rule reads. `{}` when there is none — this route's `error`
 * has always been able to arrive as a bare string, and a non-2xx may carry no
 * parseable body at all, so nothing here may assume an object.
 */
/**
 * The flow's authored label as the answer serves it (objectui#11092 — see the
 * header). Read from the ONE member the contract declares, with no alias chain
 * (commandment #0.1). `undefined` when the body carries no string there: a
 * backend older than objectstack#20633, or a body that is not an evaluation.
 */
function servedFlowLabel(data: FlowRunResult): AutomationResult['flowLabel'] {
    return typeof data.flowLabel === 'string' ? data.flowLabel : undefined;
}

function errorEnvelopeDetails(json: unknown): FlowRunResult {
    const envelope = (json as { error?: { details?: unknown } } | null | undefined)?.error;
    const details = envelope?.details;
    if (!details || typeof details !== 'object' || Array.isArray(details)) return {};
    return details as FlowRunResult;
}

/**
 * The message of a `400 FLOW_FAILED` error envelope, by
 * {@link flowFailureMessage}: the carriers are `error.details`' `errorMessage`
 * and `innerRefusal` and the envelope's top-level `userMessage`, and the last
 * rung is the envelope's own message (`fallback` when it has none).
 */
function flowFailedEnvelopeMessage(
    json: unknown,
    fallback: string,
    locale: string | undefined,
): string {
    const details = errorEnvelopeDetails(json);
    return flowFailureMessage(
        {
            errorMessage: details.errorMessage,
            userMessage: declaredUserMessage((json as { error?: unknown } | null | undefined)?.error),
            innerRefusal: details.innerRefusal,
        },
        actionErrorDetail(json, fallback),
        locale,
    );
}

/**
 * The message of any OTHER failed answer — a refusal the door raised before
 * the run started or the endpoint ran (the action door's caller-scoped subject
 * load answering `404 RECORD_NOT_FOUND`, a denied or locked subject, a missing
 * run, a transport failure) — by {@link flowFailureMessage} with the one
 * carrier such an envelope has: its producer-marked `userMessage`, then the
 * envelope's own message (`fallback` when it has none). `FLOW_FAILED`'s
 * `error.details` carriers are not read: they describe a run, and this answer
 * had none (objectstack#36390).
 */
function refusalEnvelopeMessage(
    json: unknown,
    fallback: string,
    locale: string | undefined,
): string {
    return flowFailureMessage(
        { userMessage: refusalBodyUserMessage(json) },
        actionErrorDetail(json, fallback),
        locale,
    );
}

/**
 * A refusal body's producer-marked `userMessage`, from the two members
 * `@objectstack/client` lifts it from: the ADR-0112 envelope's
 * `error.userMessage`, else the top level of a flat `{ code, error }` body —
 * the dialect the approvals door answers, where a decide refusal carries the
 * decider's own language (objectstack#36463). One predicate for both:
 * `declaredUserMessage`, so a blank or non-string value is no marking.
 */
function refusalBodyUserMessage(json: unknown): string | null {
    const body = json as { error?: unknown; userMessage?: unknown } | null | undefined;
    return declaredUserMessage(body?.error) ?? declaredUserMessage({ userMessage: body?.userMessage });
}

/**
 * The error a `type: 'api'` action shows for a non-2xx answer (objectstack#27487
 * — see the header). A `400 FLOW_FAILED` is a flow the endpoint ran, and reads
 * the run's refusal by the failed arm's rule; `locale` is the host's active
 * language.
 * An answer that says the target's service is absent ({@link SERVICE_ABSENT_CODE})
 * and carries no `userMessage` reads the localized
 * {@link serviceUnavailableLine} (objectstack#36840).
 * A crash that says nothing more than the server's fixed phrase reads the
 * localized {@link serverFaultLine} (objectstack#45504).
 * Every other answer reads {@link refusalEnvelopeMessage}: its `userMessage`
 * when it carries one, else its message (objectstack#36390).
 */
export function apiActionFailureMessage(
    res: { status: number },
    json: unknown,
    fallback: string,
    locale: string | undefined,
): string {
    const envelope = (json as { error?: unknown } | null | undefined)?.error;
    if (res.status === 400 && errorCodeIs(envelope, 'FLOW_FAILED')) {
        return flowFailedEnvelopeMessage(json, fallback, locale);
    }
    // [objectstack#36840] The service behind the target is absent: the
    // person who clicked reads the localized line, never the operator prose.
    // A producer-marked `userMessage` still wins, as on every other refusal.
    if (!declaredUserMessage(envelope) && errorCodeIs(envelope, SERVICE_ABSENT_CODE)) {
        return serviceUnavailableLine(locale);
    }
    return serverFaultLine(res, json, locale) ?? refusalEnvelopeMessage(json, fallback, locale);
}

/**
 * The failed `ActionResult` a `type: 'api'` action answers for a non-2xx: the
 * text {@link apiActionFailureMessage} reads, and the refusal's per-field
 * entries as `fieldErrors` when it named any (core's `refusalFieldErrors`, the
 * reader `/actions` refusals already go through). The parameter dialog marks
 * a `required` entry on the param it names (objectstack#28289), so Create
 * User left without an email reads "required" under the Email input, in the
 * user's language.
 */
export function apiActionRefusalResult(
    res: { status: number },
    json: unknown,
    fallback: string,
    locale: string | undefined,
): ActionResult {
    const fieldErrors = refusalFieldErrors(json);
    // objectstack#40210 — the producer-marked text rides beside `error`, so the
    // param dialog can tell a sentence written for the person from a
    // diagnostic and show it whole (`RefusalMessage`'s `marked`).
    // Only while it IS that text: a flow's authored `errorMessage` outranks it
    // (`flowFailureMessage`), and riding along it would be shown over the
    // author's words.
    const error = apiActionFailureMessage(res, json, fallback, locale);
    const userMessage = refusalBodyUserMessage(json);
    return {
        success: false,
        error,
        ...(fieldErrors ? { fieldErrors } : {}),
        ...(userMessage && userMessage === error ? { userMessage } : {}),
    };
}

/**
 * Classify a `POST /api/v1/automation/{flow}/trigger` or
 * `.../runs/{runId}/resume` response.
 *
 * `label` names the flow for fallback messages (e.g. `Flow "convert_lead"`).
 * `json` is the parsed body, or `null` when it could not be parsed. `locale`
 * is the host's active language, which a permission refusal's line is read
 * in. The flow's own `successMessage` / `errorMessage` are answered as served
 * — the engine renders and translates them (objectstack#28054, see the header).
 */
/** [objectstack#37526] One field a screen refusal names: the field's name and the ADR-0114 code it broke. */
export interface ScreenInputFinding {
    field: string;
    code: string;
}

/**
 * [objectstack#37526] The findings of a `400 INVALID_SCREEN_INPUT`, read off
 * `error.details.fields` (`{ field, code, message }` entries, the slot
 * `VALIDATION_FAILED` uses). Only the two members a runner keys on are kept,
 * and an entry missing either is dropped; `message` is the engine's English
 * and stays off screen.
 */
export function screenInputFindings(json: unknown): ScreenInputFinding[] {
    const fields = (errorEnvelopeDetails(json) as { fields?: unknown }).fields;
    if (!Array.isArray(fields)) return [];
    const out: ScreenInputFinding[] = [];
    for (const entry of fields) {
        if (!entry || typeof entry !== 'object') continue;
        const { field, code } = entry as { field?: unknown; code?: unknown };
        if (typeof field === 'string' && field !== '' && typeof code === 'string' && code !== '') out.push({ field, code });
    }
    return out;
}

export function interpretFlowResponse<S = unknown>(
    res: { ok: boolean; status: number },
    json: any,
    label: string,
    locale?: string,
): FlowResponseOutcome<S> {
    if (!res.ok) {
        // The flow RAN and failed — same event as the inner-envelope failure
        // below, just carried on a real status code. Terminal, and the
        // authorable `errorMessage` stays preferred for it; the envelope's own
        // `message` is the fallback. See the header note.
        if (res.status === 400 && errorCodeIs(json?.error, 'FLOW_FAILED')) {
            return {
                kind: 'failed',
                error: flowFailedEnvelopeMessage(json, `${label} failed`, locale),
                retryable: false,
            };
        }

        // Nothing to resume (or no such flow, or — on the action door — the
        // subject record the caller-scoped load could not read). A retry
        // cannot conjure the run back; status alone decides, since a proxy
        // 404 carries no envelope. A record the request names is reported beside
        // it (`recordNotFound`, objectstack#43185). Every arm below reads the
        // refusal's `userMessage` before its message (objectstack#36390).
        if (res.status === 404) {
            return {
                kind: 'failed',
                error: refusalEnvelopeMessage(json, `${label} failed (HTTP ${res.status})`, locale),
                retryable: false,
                ...(errorCodeIs(json?.error, 'RECORD_NOT_FOUND') ? { recordNotFound: true as const } : {}),
            };
        }

        // Every other non-2xx is a genuine transport failure: it did not consume
        // the suspension, so retrying the same run is meaningful. A crash that
        // says nothing more reads the localized line (objectstack#45504).
        return {
            kind: 'failed',
            error: serverFaultLine(res, json, locale) ?? refusalEnvelopeMessage(json, `${label} failed (HTTP ${res.status})`, locale),
            retryable: true,
            // The screen's own values were refused (objectstack#37526).
            ...(res.status === 400 && errorCodeIs(json?.error, 'INVALID_SCREEN_INPUT')
                ? { screenInput: screenInputFindings(json) }
                : {}),
        };
    }

    if (json && json.success === false) {
        // Outer envelope failure under a 2xx — the request was refused before
        // the run started, so nothing was consumed.
        return {
            kind: 'failed',
            error: refusalEnvelopeMessage(json, `${label} failed (HTTP ${res.status})`, locale),
            retryable: true,
        };
    }

    const data: FlowRunResult = (json?.data ?? {}) as FlowRunResult;

    // Checked BEFORE `paused` on purpose — see the header note on why a paused
    // run can never land here.
    if (data.success === false || data.status === 'failed') {
        return {
            kind: 'failed',
            error: flowFailureMessage(
                {
                    errorMessage: data.errorMessage,
                    userMessage: declaredUserMessage(data),
                    innerRefusal: data.innerRefusal,
                },
                actionErrorDetail(data, `${label} failed`),
                locale,
            ),
            retryable: false,
        };
    }

    if (data.status === 'paused') {
        // No screen: the run waits for something other than this user, and has
        // not completed (objectstack#44726 — see the header).
        if (!data.screen) return { kind: 'waiting', data, flowLabel: servedFlowLabel(data) };
        return { kind: 'paused', runId: data.runId, screen: data.screen as S, data, flowLabel: servedFlowLabel(data) };
    }

    // The run reached an `end` node declaring `outcome: 'refused'` (objectstack#14945):
    // a successful evaluation that said NO. Terminal exactly like `completed`
    // and deliberately distinct from `failed` — nothing threw, so classifying
    // it as a failure would be the opposite error — which is why it is checked
    // AFTER the two failure arms and answers with its own kind rather than
    // folding into either neighbour. Without this arm it falls through to
    // terminal success below, and a user who was just told "this is refused"
    // is told the flow completed (objectui#7707).
    if (data.status === 'refused') {
        return {
            kind: 'refused',
            message: typeof data.refusalMessage === 'string' ? data.refusalMessage : '',
            data,
        };
    }

    // Terminal success. `data` is the raw `json?.data` — `undefined` when the
    // body carried none, which is what `ActionResult.data` has always exposed.
    return {
        kind: 'done',
        data: json?.data as FlowRunResult | undefined,
        successMessage: typeof data.successMessage === 'string' ? data.successMessage : undefined,
        flowLabel: servedFlowLabel(data),
    };
}

/**
 * The success copy {@link flowSuccessCopy} picked, and whose it is. `from`
 * matters only to a launch, which must know whether the ActionRunner can speak
 * it (see the header).
 */
export interface FlowSuccessCopy {
    text: string;
    /** `'action'`: the invoking action's `successMessage`. `'flow'`: the flow's own. */
    from: 'action' | 'flow';
}

/**
 * Copy is usable as a toast only as a non-empty string. Anything else — absent,
 * blank, or an `I18nLabel` map that reached here without passing through a
 * localizer — counts as no copy: the same rule the action runner's own success
 * toast applies to a rung, so the paths cannot disagree about what "declares a
 * successMessage" means.
 */
function usableCopy(copy: unknown): copy is string {
    return typeof copy === 'string' && copy.trim() !== '';
}

/**
 * The ONE precedence a flow run's success toast follows, whichever way the run
 * ended (objectui#12274 — see the header): the invoking action's
 * `successMessage`, then the flow's own `successMessage`. `undefined` when
 * neither is usable; the caller then speaks its own default sentence.
 *
 * `actionMessage` is the action's copy exactly as it reached the host's flow
 * handler, so already localized by the surface that dispatched it. It is a
 * string or the `template` envelope (objectui#13367), read through core's
 * `actionCopySource` as the action runner reads it, so an envelope still
 * outranks the flow's own copy. The text is answered as written: on the
 * straight-through run the runner speaks it and fills its holes.
 * `flowMessage` is the flow's own `successMessage` as `interpretFlowResponse`
 * answered it — the served `AutomationResult.successMessage`, translated
 * against `flows.FLOW.successMessage` where the bundle carries one
 * (objectui#12075).
 */
export function flowSuccessCopy(actionMessage: unknown, flowMessage: unknown): FlowSuccessCopy | undefined {
    const actionText = actionCopySource(actionMessage);
    if (usableCopy(actionText)) return { text: actionText, from: 'action' };
    if (usableCopy(flowMessage)) return { text: flowMessage, from: 'flow' };
    return undefined;
}

/**
 * The author's copy for a run that waits off screen (objectstack#44726 — see
 * the header): the invoking action's `successMessage`, read by the rule of
 * {@link flowSuccessCopy}. `undefined` when it has none, and the caller then
 * speaks the waiting sentence. The flow's own copy is not a parameter: it
 * states the end of the run, which has not come.
 */
export function flowWaitingCopy(actionMessage: unknown): string | undefined {
    return flowSuccessCopy(actionMessage, undefined)?.text;
}

/**
 * The surface a launch hands off to, when it hands off to one. `S` is the
 * caller's screen type, as on {@link FlowResponseOutcome}.
 */
export type FlowLaunchFollowUp<S = unknown> =
    /**
     * Paused at a `screen` node: the host opens `FlowRunner` on this run,
     * handing it the served `flowLabel` with the screen (objectui#11092).
     */
    | ({ kind: 'screen'; runId: string; screen: S } & Pick<AutomationResult, 'flowLabel'>)
    /**
     * Ended `refused` without pausing: the host opens its Close-only refusal
     * notice. `message` is the engine-rendered sentence, `''` when the producer
     * sent none (see `FlowResponseOutcome`'s `refused` arm).
     */
    | { kind: 'refusal'; message: string };

/** What a flow-LAUNCH handler does with one trigger response. */
export interface FlowLaunchJudgement<S = unknown> {
    /** Returned to the ActionRunner as-is. */
    result: ActionResult;
    /** The follow-up surface to open, if the run handed off to one. */
    followUp?: FlowLaunchFollowUp<S>;
    /**
     * A success toast the ActionRunner cannot speak (objectui#12274 — see the
     * header). Set only on a `done` run whose copy, by {@link flowSuccessCopy},
     * is the FLOW's own `successMessage`; `result` is then `silent`.
     * `launchConsoleFlow` speaks it, so a host does nothing with it.
     */
    successToast?: string;
    /**
     * The run paused with no screen to answer and the runner has no action copy
     * to speak for it (objectstack#44726 — see the header); carries the flow's served label.
     * Set only on a `silent` result. Like `successToast` it is spoken by
     * `launchConsoleFlow` (`announceFlowWaiting`), so a host does nothing with
     * it.
     */
    waiting?: Pick<AutomationResult, 'flowLabel'>;
    /** Whether the host invalidates its data now. */
    refresh: boolean;
}

/**
 * Judge a flow LAUNCH: the one decision both console launch handlers
 * (`useConsoleActionRuntime`'s and `RecordDetailView`'s) act on, so they cannot
 * drift apart again (objectui#9973 — see the header). `refreshAfter`,
 * `actionSuccessMessage` and `showOnSuccess` are the invoking action's own
 * flag, copy and `toast.showOnSuccess`. The last is read on the `waiting` arm
 * alone: on `done` it silences the runner and must not make the flow's own copy
 * speak in place of the action's.
 *
 * Each arm also decides whether the action's post-success hop
 * (`ActionSchema.onSuccess`, objectstack#25800 — see the header) fires: only
 * the `done` arm completes the action, so it is the only one that hops.
 *
 * - `failed` — the ActionRunner's post-execution hook surfaces `error` as a
 *   toast; nothing refreshes, because nothing changed. No hop: the runner hops
 *   only after a success.
 * - `paused` — the action only OPENED the wizard, so the action-level success
 *   toast is suppressed (`silent`) and `FlowRunner` owns completion messaging
 *   and the refresh. The success is a hand-off (`handedOff`), so the runner
 *   performs no hop: navigating away would leave the screen behind, and the
 *   run has not answered with the output the hop reads. `FlowRunner` finishing
 *   the run later does not hop either.
 * - `waiting` — the run paused with no screen to answer (objectstack#44726). It
 *   started and goes on later, so the result is `handedOff` (no hop: the run
 *   has not completed) and carries `waiting`, which a bulk run counts it by
 *   (objectstack#48595). By {@link flowWaitingCopy} the runner speaks the
 *   action's `successMessage`, filled from the paused answer. Without one, or
 *   when `showOnSuccess` is `false` and the runner would say nothing, the
 *   result is `silent` and the waiting notice is spoken instead. The host refreshes as on `done`: the steps before the pause
 *   may have written.
 * - `refused` — the run ENDED, deliberately, and the answer was no
 *   (objectstack#14945). The result is the paused arm's, byte for byte:
 *   `silent`, because the ruling forbids the completion toast; `handedOff`,
 *   because the Close-only notice is the follow-up and a hop would navigate
 *   past it to a record the refusal never produced; `success: true`, because a
 *   refusal is a successful evaluation (`AutomationResult.success` stays
 *   `true`), and `success: false` would put the runner hooks' error state on
 *   it; and no `data` and no `reload`. Nothing refreshes — the run wrote
 *   nothing, and a refresh would say it did.
 * - `done` — terminal success, and the host refreshes unless the action opted
 *   out with `refreshAfter: false`. The toast follows {@link flowSuccessCopy}
 *   (objectui#12274): the runner speaks the action's copy or its own default
 *   as before, and when the copy is the flow's the result goes `silent` and
 *   carries it as `successToast` instead. Not `handedOff`, `silent` or not: the
 *   run completed, so the runner hops, reading `${result.*}` off `data`, the
 *   run's `AutomationResult` (`${result.output.VAR}` is one of its `isOutput`
 *   variables).
 */
export function judgeFlowLaunch<S = unknown>(
    outcome: FlowResponseOutcome<S>,
    refreshAfter: boolean | undefined,
    actionSuccessMessage?: unknown,
    showOnSuccess?: boolean,
): FlowLaunchJudgement<S> {
    switch (outcome.kind) {
        case 'failed':
            return {
                result: {
                    success: false,
                    error: outcome.error,
                    ...(outcome.recordNotFound ? { recordNotFound: true as const } : {}),
                },
                refresh: false,
            };
        case 'paused':
            return {
                result: { success: true, silent: true, handedOff: true },
                followUp: {
                    kind: 'screen',
                    runId: outcome.runId ?? '',
                    screen: outcome.screen,
                    flowLabel: outcome.flowLabel,
                },
                refresh: false,
            };
        case 'waiting': {
            const refresh = refreshAfter !== false;
            const result: ActionResult = { success: true, handedOff: true, waiting: true, reload: refresh };
            if (showOnSuccess !== false && flowWaitingCopy(actionSuccessMessage) !== undefined) {
                return { result: { ...result, data: outcome.data }, refresh };
            }
            return {
                result: { ...result, silent: true },
                waiting: { flowLabel: outcome.flowLabel },
                refresh,
            };
        }
        case 'refused':
            return {
                result: { success: true, silent: true, handedOff: true },
                followUp: { kind: 'refusal', message: outcome.message },
                refresh: false,
            };
        case 'done': {
            const refresh = refreshAfter !== false;
            const result: ActionResult = { success: true, data: outcome.data, reload: refresh };
            const copy = flowSuccessCopy(actionSuccessMessage, outcome.successMessage);
            if (copy?.from !== 'flow') return { result, refresh };
            return { result: { ...result, silent: true }, successToast: copy.text, refresh };
        }
    }
}
