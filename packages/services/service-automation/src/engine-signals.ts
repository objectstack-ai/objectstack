// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// [#38667] The signals a node or a run throws, and their refusal texts:
// `FlowSuspendSignal`, `FlowRefusalSignal`, `negotiatedServiceLocale`,
// `ChildRunRefusal` and the input-schema violation: top-level declarations of
// `engine.ts`, moved out of it whole.
//
// A MOVE, not a redesign: each declaration below is the text it had in
// `engine.ts`, in the same order, comments and docblocks included, unedited
// but for an `export` on a declaration another module now reads. `engine.ts`
// re-exports every name it exported before, so `index.ts` and every module
// that imports `./engine.js` read what they read.

import type { ScreenSpec } from '@objectstack/spec/contracts';
import { resolveBundleLocale } from '@objectstack/spec/system';

/**
 * Internal sentinel thrown by `ExtensionsModule#executeNode` when a node
 * signals `suspend`. It unwinds the synchronous DAG recursion up to
 * `execute()` / `resume()`, which converts it into a persisted continuation
 * rather than a failed run. (Not exported — callers see `status: 'paused'`.)
 *
 * NOTE: suspend is supported on the serial / main execution path. A node that
 * suspends inside a `Promise.all` parallel branch will unwind that branch, but
 * sibling parallel branches already in flight are not cancelled — durable
 * pause across parallel gateways is out of scope for ADR-0019 M1.
 */
export class FlowSuspendSignal {
    readonly __flowSuspend = true as const;
    constructor(
        readonly nodeId: string,
        readonly correlation?: string,
        readonly screen?: ScreenSpec,
        /** Registry type of the node that suspended — the resume gate's key (#3801). */
        readonly nodeType?: string,
    ) {}
}

export function isSuspendSignal(err: unknown): err is FlowSuspendSignal {
    return typeof err === 'object' && err !== null && (err as FlowSuspendSignal).__flowSuspend === true;
}

/**
 * [#15788] Internal sentinel thrown by `ExtensionsModule#executeNode`
 * when a node REFUSES (#14945 ruling 2′, lane 2). Two producers, one signal:
 * an `end` node declaring `outcome: 'refused'` (#15788), and any executor that
 * returns {@link NodeExecutionResult.refuse} — `subflow` (#18110) and `map`
 * (#18555) do, when their child run refused.
 * The twin of {@link FlowSuspendSignal}: it unwinds the synchronous DAG
 * recursion up to `execute()` / `resume()` / `executeWithoutRetry`, which
 * convert it into a TERMINAL `refused` run rather than a failed one.
 *
 * ⚠️ `refused` here is the run OUTCOME, ⛔ not this package's other `refused`.
 * Everywhere else in `service-automation` a refusal is a GUARD refusal — the
 * engine declining to execute (`guard-refusal.ts`, `refuseNode`, the resume
 * authority gate, `refuseUndeclaredSuspension`), which is a kind of FAILURE.
 * This one is the maintainer's ruling verbatim: *a refusal is a successful
 * evaluation that says no*. Nearly opposite senses of one word, so a `grep` for
 * `refused` in this package returns mostly the other family — read the sense at
 * the site, never from the name.
 *
 * Why a thrown sentinel and not a return value: an `end` node can sit anywhere
 * in the graph, including several `traverseNext` frames deep, and the run has
 * to STOP there. That is precisely what {@link FlowSuspendSignal} already
 * exists to do, so this reuses the mechanism rather than inventing a second
 * unwinding protocol. (Not exported — callers see `status: 'refused'`.)
 */
export class FlowRefusalSignal {
    readonly __flowRefused = true as const;
    constructor(
        /**
         * The node that carried the refusal — the last node the run reached.
         * The refusing `end` itself, or the `subflow` / `map` whose child run
         * refused.
         */
        readonly nodeId: string,
        /**
         * The rendered reason, already interpolated against the live variables
         * of the run that produced it — the author's `end` `message`, or the
         * child run's own `refusalMessage` passed through. `undefined`
         * when it names a value a failed step owed (`closingTextOwes`), or when
         * the refusal carried none, which `EndConfigSchema`'s refinement refuses
         * at the flow parse — recorded honestly rather than filled in with
         * invented text.
         */
        readonly message?: string,
    ) {}
}

export function isRefusalSignal(err: unknown): err is FlowRefusalSignal {
    return typeof err === 'object' && err !== null && (err as FlowRefusalSignal).__flowRefused === true;
}

/**
 * [#22450] The slice of `II18nService` (`@objectstack/spec/contracts`) a
 * flow text slot reads ({@link AutomationEngine.renderFlowTextSlot}): `t()` for
 * the translated template, and `getLocales()`, when the service offers it, to
 * negotiate the run's locale. Named for its first reader, the refusing `end`
 * node; the `screen` executor's heading and body text read it too (#22507).
 */
export interface RefusalI18nService {
    t(key: string, locale: string, params?: Record<string, unknown>): string;
    getLocales?(): string[];
    /** [#43800] Read with {@link getPackageSourceLocale}: the requested locale's own bundle. */
    getTranslations?(locale: string): Record<string, unknown>;
    /** [#43800] Whether the package that owns the flow declared its language. */
    getPackageSourceLocale?(packageId: string): string | undefined;
}

/**
 * [#22507] One user-read flow text slot {@link AutomationEngine.renderFlowTextSlot}
 * renders in the run's language.
 */
export interface FlowTextSlotTranslation {
    /**
     * The slot's key in the `flows` translation face, as `@objectstack/spec/system`
     * spells it — `flowRefusalMessageKey`, `flowScreenCopyKey`.
     */
    readonly key: string;
    /** The authored `{{ }}` template, rendered whenever no translation is picked. */
    readonly authored: unknown;
    /** Whose slot it is, for the log line — `flow 'dedupe' refused at node 'finish'`. */
    readonly subject: string;
    /** What shows the authored text in its place, for the log line — `the refusal`. */
    readonly shownAs: string;
}

/**
 * [#22450] The locale `service` can actually ANSWER in, for the locale the run
 * asked for. `AutomationContext.locale` is the door's `ExecutionContext.locale`,
 * whose header leg is the request's tag verbatim, so a bare `zh` has to reach a
 * `zh-CN` bundle the way the document translators reach it.
 *
 * ⛔ No rule of its own: `resolveBundleLocale` is the one negotiation rule, asked
 * about what `getLocales()` reports, exactly as objectql's
 * `negotiatedMessageLocale` asks it. The requested tag passes through untouched
 * whenever there is nothing to negotiate against (no `getLocales`, a throwing or
 * empty answer, no match).
 */
export function negotiatedServiceLocale(service: RefusalI18nService, requested: string): string {
    if (typeof service.getLocales !== 'function') return requested;
    let available: unknown;
    try {
        available = service.getLocales();
    } catch {
        return requested;
    }
    if (!Array.isArray(available) || available.length === 0) return requested;
    const offered: Record<string, true> = {};
    for (const code of available) {
        if (typeof code === 'string' && code.length > 0) offered[code] = true;
    }
    return resolveBundleLocale(offered, requested) ?? requested;
}

/**
 * [#18714] "The child run this frame is parked on finished `refused`" — the
 * RESUMED-leg counterpart of the synchronous `subflow` / `map` executors'
 * `refuse` result (#18110 / #18555).
 *
 * Those two executors read `child.status === 'refused'` off the value
 * `engine.execute` returned to them. A run that PAUSES first never returns
 * through that call at all: the child's outcome reaches its parent on one of
 * the two resumed legs instead — the delegated resume
 * ({@link AutomationEngine.resumeInternal}'s `subflow:` block, which drives the
 * child itself) and the up-bubble (`SubflowBubbleModule#bubbleToParent`,
 * where the child's own frame drives the parent). Neither leg had an arm for
 * `refused`, so the two failed differently and both fail-open in their own way:
 * the delegated leg read the refusal as an ordinary success and walked the
 * parent's out-edges, and the up-bubble leg never resumed the parent at all,
 * leaving it `paused` in `listSuspendedRuns()` forever.
 *
 * ⛔ Not an error and ⛔ not an error CODE. A refusal is a successful
 * evaluation that says no, so the only thing this carries is the rendered
 * reason — exactly what {@link FlowRefusalSignal} already carries, and the
 * reason both legs converge on that one signal rather than growing a second
 * terminal exit apiece.
 */
export interface ChildRunRefusal {
    /**
     * The child run's own `refusalMessage`, passed through verbatim.
     * `undefined` only when the child carried none — recorded honestly rather
     * than filled in with invented text, exactly as `FlowRefusalSignal.message`
     * is.
     */
    readonly message?: string;
}

/**
 * The definition-level input-schema guard's own throw type (#10025).
 *
 * {@link FlowCatalogModule.validateNodeInputSchemas} used to throw bare
 * `Error`s, which left `execute()`'s catch no way to tell "the definition
 * refused to dispatch" from "a node ran and failed" without a regex over the
 * message — the tolerant-consumer shape PD #12 forbids. This class is the
 * classification channel: recognised in exactly one place, the catch's
 * non-retryable short-circuit, which converts it into the never-dispatched
 * `FLOW_INPUT_SCHEMA_INVALID` exit instead of handing it to `retryExecution`.
 *
 * Not exported on purpose — callers read the ADR-0112 `code` off the result,
 * never the throw.
 */
export class InputSchemaViolationError extends Error {}

/**
 * Whether `err` is the node input-schema check's refusal
 * ({@link FlowCatalogModule.validateNodeInputSchemas}), the one a dry run
 * answers `FLOW_INPUT_SCHEMA_INVALID` for, as `execute` does.
 */
export function isInputSchemaViolation(err: unknown): boolean {
    return err instanceof InputSchemaViolationError;
}
