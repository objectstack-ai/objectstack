// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// @objectstack/verify — the in-process handle on the stack `bootStack` boots.
//
// `bootStack` already boots the real kernel — ObjectQL + hooks + validation +
// SecurityPlugin middleware + sharing + automation + the REST/dispatcher route
// surfaces — in memory. Until this module the only way to DRIVE that stack was
// HTTP request-injection (`api` / `apiAs`), so an app that wanted to assert on
// what a hook, a flow, an action or a validation rule did had to either read
// it off a JSON response or rebuild the engine's semantics in a stand-in.
//
// Every method here is a thin facade over a door the kernel wired at boot.
// Nothing in this file decides anything: it resolves the caller, hands the
// call to the door that owns the semantics, and returns what that door
// returned (or rethrows what it threw). The doors, per method:
//
//   hooks.run · hooks.updateWhere · validate · seed · rows → the ObjectQL
//     engine (`insert` / `update` / `delete` / `validate` / `find`), the SAME
//     calls `@objectstack/rest`'s data ingress makes (`protocol.createData` →
//     `engine.insert(object, data, { context })`, and so on). The bound hook
//     chain, the validation pass, the SecurityPlugin middleware (object
//     grants, RLS, FLS) all live INSIDE those calls, so they run here exactly
//     as they run for a REST write. `handle.test.ts` pins that parity on the
//     same row AND the same refusal. [#22301] Every `hooks` write door also
//     takes the system principal by name (`{ system: true }` → `{ isSystem:
//     true }`, the context a system job's write carries), and
//     `hooks.updateWhere` is the engine's predicate path (`multi: true`),
//     which no REST door reaches: `handle.update-doors.test.ts` pins the
//     update half, and `handle.system-insert-delete.test.ts` pins a system
//     insert and a system delete, the user-less record trigger each fires,
//     and a delete-triggered flow reading a row the engine no longer holds.
//   flows.run / flows.resume · actions.run → the runtime's `HttpDispatcher`,
//     driven in-process (no Hono, no socket, no JSON round-trip). The REST
//     `/automation` and `/actions` routes are the only doors that carry the
//     full contract for those two surfaces — the ADR-0066 D4 permission gate,
//     the ADR-0104 param contract, the subject-record load, the trusted-body
//     context assembly, the ADR-0112 refusal envelopes — and the runtime
//     exposes no lower in-process door with the same contract. The dispatcher
//     is protocol-neutral by design (`HttpProtocolContext`), so driving it
//     directly IS the REST path minus HTTP.
//   flows.run(..., { system: true })     → the booted `automation` service's
//     own `execute(name, context)`, the call a flow's own trigger makes when
//     it fires (the schedule trigger's tick, the record-change trigger), with
//     no caller in the context. [#23255] No HTTP door starts a flow as the
//     system principal: the trigger route resolves its caller from the
//     request, and a self-triggered `runAs: 'system'` flow refuses every
//     caller there (`PERMISSION_DENIED` / `403`, the runtime's
//     `flow-start-admission.ts`). So the system start is the service itself,
//     resolved off the kernel at call time, and its result is handed back
//     unchanged. `handle.flows-system-start.test.ts` pins it.
//   the anonymous public-form door       → NOT a method here. [#22301] A
//     public form's submission is `POST /api/v1/forms/:slug/submit`, a route
//     with one owner (`@objectstack/rest`'s `registerFormEndpoints`) that
//     `bootStack` mounts on the stack's Hono app, so on a booted stack it is
//     `api('/forms/:slug/submit', …)` with no token. The dispatcher above does
//     not serve it, and a method here that handed the engine a hand-built
//     `{ publicFormGrant, … }` context would be the stand-in the design rule
//     below forbids. `handle.public-form-door.test.ts` pins the door.
//   automation.evaluateCondition         → the booted `automation` service's
//     own predicate evaluator, `AutomationEngine.evaluateCondition`: the one
//     method a flow's start gate, its edges and its `decision` branches are
//     decided by. [#22301] No route carries it, so the door is the service
//     itself, resolved off the kernel at call time, with the condition handed
//     over as given and the engine's boolean (or its throw) handed back.
//     `handle.automation-door.test.ts` pins it.
//   contextFor(token)                    → the dispatcher's own identity
//     resolution (`resolveRequestScope` → `resolveExecutionContext` →
//     `@objectstack/core`'s `resolveAuthzContext`), the exact resolver every
//     dispatcher request goes through. The handle never assembles an
//     `ExecutionContext` by hand.
//   observeWrites                        → the engine's own middleware chain
//     (`registerMiddleware`, a member of the `IObjectQLEngine` contract).
//     [#22301] One global middleware, registered on the first call and kept
//     for the life of the stack, that passes every operation straight on and,
//     while an observation is open, records each insert / update / delete it
//     sees and what the engine answered it. It changes no payload, no answer
//     and no error, so it re-derives nothing: what it can see is fixed by
//     where it sits, after the write gates the boot registered.
//     `handle.observe-writes.test.ts` pins it, and that boundary.
//   metadata                             → the engine's `SchemaRegistry`.
//   tenancy                              → the `tenancy` service AuthPlugin
//     registered at boot.
//   the lowered-body door                → NOT a method here. [#22301] What a
//     deployment runs for a hook or an action is the `body` `objectstack
//     build` lowered its function to, in the runtime's QuickJS sandbox. Which
//     of the two runs is decided by the app the boot mounts, so the door is a
//     boot option, `bootStack(config, { artifact })`: the compiled artifact is
//     mounted as the app, and every door above then runs its bodies. The
//     handle lowers nothing and runs no sandbox of its own.
//     `harness.artifact-door.test.ts` pins the door, and
//     `packages/qa/dogfood/test/lowered-body-door.dogfood.test.ts` pins a
//     handler the build's real lowering turns into a body that refuses.
//
// ⛔ Design rule (hotcrm#1579 step 5a): if a method needs a semantic the
// kernel does not expose, that is a kernel gap to FILE — never a semantic to
// re-implement here. A `ctx.api` over arrays, a hand-sorted hook dispatch, a
// copied permission check would each turn this handle into the stand-in it
// exists to retire, and would stay green when the engine changes.

import { HttpDispatcher, type ObjectKernel, type HttpProtocolContext } from '@objectstack/runtime';
import { SEED_WRITE_EXECUTION_CONTEXT, type ExecutionContext } from '@objectstack/spec/kernel';
import type { ValidateDataResponse } from '@objectstack/spec/api';
import type { AutomationResult } from '@objectstack/spec/contracts';
import type { ServiceObject } from '@objectstack/spec/data';
import { resolveEngineUpdateDispatch, type ObjectQL, type OperationContext } from '@objectstack/objectql';
import type { TenancyService } from '@objectstack/plugin-auth';
import type { AutomationEngine } from '@objectstack/service-automation';

/** Any row the engine hands back. Untyped on purpose: the engine's, not the handle's. */
export type EngineRow = Record<string, any>;

/**
 * [#22301] The condition shapes the automation engine's evaluator takes: the
 * method's own parameter type, read off it rather than re-declared here, so
 * the door accepts exactly what the engine accepts.
 */
type AutomationCondition = Parameters<AutomationEngine['evaluateCondition']>[0];

/**
 * [#22599] What the engine's `delete` answers: the method's own declared
 * return type, read off it rather than re-declared here, so the door promises
 * exactly what the engine promises. The engine declares `boolean | number`:
 * whether a by-id delete removed its row, or how many rows a predicate delete
 * removed. Every `hooks.run` delete is by id, so it answers `true` for the
 * row it removed (a row that is not there is refused before the driver
 * runs). It is never the row: a test that needs the deleted row reads it
 * before the delete.
 */
type EngineDeleteAnswer = Awaited<ReturnType<ObjectQL['delete']>>;

/**
 * [#22599] What one `hooks.run` write resolves with, keyed on its operation:
 * the row the engine answers for an `insert` or an `update`, and
 * {@link EngineDeleteAnswer} for a `delete`. Distributive, so a call whose
 * `operation` is the union type resolves with the union of the answers.
 */
type HookWriteAnswer<Op extends 'insert' | 'update' | 'delete'> = Op extends 'delete' ? EngineDeleteAnswer : EngineRow;

/**
 * The refusal a dispatcher-door method (`flows.*`, `actions.run`) throws when
 * the route answered a 4xx/5xx — the route's own ADR-0112 envelope, carried
 * whole. `code` and `status` are the assertion pair (the same pair a REST
 * client reads off the wire); `statusCode` mirrors `status` so a test can spell
 * the check the way it spells it for an engine-thrown error
 * (`PermissionDeniedError` carries `statusCode`).
 *
 * Engine-door methods (`hooks.run`, `validate`, `seed`, `rows`) do NOT wrap:
 * they rethrow the engine's error unchanged, exactly as the REST ingress would
 * have caught it.
 */
export interface VerifyRefusal extends Error {
  code: string;
  status: number;
  statusCode: number;
  details?: unknown;
  /**
   * [#34274] The envelope's `userMessage`, verbatim, when the route served
   * one: the producer-marked end-user sentence (a hook's catalogued,
   * localized refusal, ruling B′ on #24914), which `message` (the run's
   * diagnostic) does not carry. Absent when the route served none.
   */
  userMessage?: string;
}

/** `true` when `e` is a refusal a dispatcher-door method threw. */
export function isVerifyRefusal(e: unknown): e is VerifyRefusal {
  return e instanceof Error && (e as Partial<VerifyRefusal>).name === 'VerifyRefusal';
}

/** Identify the caller: a bearer token from `signIn()` / `signUp()`. */
export interface AsUser {
  /** A bearer token minted by `signIn()` / `signUp()` on the same stack. */
  as: string;
}

/**
 * [#22301] Identify the caller as the platform's own SYSTEM principal: no
 * user, no session. The write runs under `{ isSystem: true }`, the context a
 * system job, an integration or the platform's own automation writes under,
 * so it passes no permission gate, and it is still a real write: the bound
 * hooks see `session.isSystem` and no `userId`, declared validations run, and
 * the record-change trigger fires its flows with no trigger user. (`seed` is
 * the other system door, and it is not this one: it also sets `skipTriggers`
 * and `seedReplay`, because a fixture is end-state data, not an event.)
 *
 * Accepted by the `hooks` write doors: `hooks.run` (`insert`, `update` and
 * `delete`) and `hooks.updateWhere`, and [#23255] by `flows.run`, where it
 * starts the flow the way its own trigger does. Named, never defaulted: a
 * call that names no caller is refused, so a forgotten `as` can never become
 * a system write or a system start.
 */
export interface AsSystem {
  system: true;
}

/**
 * The engine's answer to a flow trigger or resume, plus the flow's name so the
 * value can be handed straight back to `flows.resume`. The `AutomationResult`
 * half is the engine's own object as the route returned it (`runId`, `status`,
 * `screen`, `success`, `output`, `summary`, …); `flowName` is the request's,
 * not the engine's.
 */
export type FlowRun = AutomationResult & { flowName: string };

/**
 * What `flows.resume` needs to address a parked run — a `FlowRun` satisfies
 * it as-is. `runId` is optional here because the engine's result carries one
 * only for a run that actually paused; `flows.resume` refuses loudly when it
 * is absent instead of making the caller narrow the type.
 */
export interface FlowRunRef {
  flowName: string;
  runId?: string;
}

/**
 * [#22301] What the engine answered one observed write: `pending` until it
 * answers, then `resolved` with the result as it left the engine's executor
 * (before the outer write gates' post-phase, such as field-level masking), or
 * `refused` with the error the engine threw, unchanged, and that error's own
 * `code` (`undefined` when it carries none: the handle names no code itself).
 */
export type ObservedWriteOutcome =
  | { status: 'pending' }
  | { status: 'resolved'; result: unknown }
  | { status: 'refused'; code: string | undefined; error: unknown };

/** [#22301] One write the booted engine received while an observation was open. */
export interface ObservedWrite {
  /** The object written, as the engine resolved its name. */
  readonly object: string;
  /**
   * [#30237] `purge` is the recycle bin's removal verb: a permanent delete
   * (`delete(…, { permanent: true })`, whose `where` names the row), a
   * `purge(entryId)` or an `empty(object)` (neither carries a `where`).
   * `restore` writes a recycle-bin entry's rows back (`restore(entryId)`, no
   * `where`). The entry an operation acts on is not on the record; the
   * engine's answer is (`outcome`).
   */
  readonly operation: 'insert' | 'update' | 'delete' | 'purge' | 'restore';
  /**
   * The payload (one row, or the rows of a batch insert), copied when the
   * write reached the observer: what the write gates handed on, their own
   * fills (an `owner_id`) included, the field defaults and the hooks' changes
   * not yet. `undefined` for a delete, a purge and a restore.
   */
  readonly data: EngineRow | EngineRow[] | undefined;
  /** The selection an update, a delete or a permanent delete was handed (`where`); `undefined` otherwise. */
  readonly where: EngineRow | undefined;
  /** `true` for a predicate write (`multi: true`). */
  readonly multi: boolean;
  /** The execution context the write carried (`isSystem`, `userId`, …). */
  readonly context: ExecutionContext | undefined;
  /** What the engine answered, set in place when it does. */
  readonly outcome: ObservedWriteOutcome;
}

/** [#22301] The live observation `observeWrites` hands the function it runs. */
export interface WriteObservation {
  /** Every write observed so far, in the order each reached the engine. Grows while the observation is open. */
  readonly writes: readonly ObservedWrite[];
  /**
   * Resolve with the first observed write `match` accepts, once the engine
   * has answered it (`resolved` or `refused`): a write already observed, or
   * one that reaches the engine later while the observation is open. This is
   * how a test waits for an `async: true` hook's write, which reaches the
   * engine after the write that fired it has returned.
   *
   * Rejects when no write `match` accepts has been answered within
   * `timeoutMs` (default 2000), naming every write observed, and when the
   * observation closes first. A `match` that throws rejects with its error;
   * the engine's write never sees it.
   */
  settled(match: (write: ObservedWrite) => boolean, opts?: { timeoutMs?: number }): Promise<ObservedWrite>;
}

export interface VerifyHandle {
  /**
   * Resolve the execution context the platform resolves for `token` — user,
   * positions, permission sets, tenant, locale — through the dispatcher's own
   * request-identity resolver. This is the context every other method here
   * hands the engine; it is exposed so a test can drive a kernel service the
   * handle does not cover (`analytics`, `sharing`, …) as a real caller instead
   * of hand-assembling one. Throws when the token resolves to nobody.
   */
  contextFor(token: string): Promise<ExecutionContext>;

  hooks: {
    /**
     * Run one write through the real engine as `as`, and return what the engine
     * returned. The bound hook chain (`before*` → validation → the driver →
     * `after*`), the field defaults, the SecurityPlugin middleware — all of it
     * runs, in the engine's order, because this IS the engine's write door:
     * `insert(object, input, { context })`, `update(object, { ...input, id },
     * { where: { id }, context })`, `delete(object, { where: { id }, context })`
     * — the same three calls the REST data ingress makes.
     *
     * A refusal (permission, validation, a hook's throw) rejects with the
     * engine's own error: assert on its `code` (and `statusCode`), never on
     * the message alone.
     *
     * [#22599] An `insert` or an `update` resolves with the row the engine
     * answers. A `delete` resolves with what the engine's `delete` answers,
     * `true` for the row it removed, and never with the row.
     *
     * `update` and `delete` address the row by `input.id`. The caller is a
     * person (`{ as }`, this overload) or the system (`{ system: true }`,
     * the next one), never both.
     *
     * An ANONYMOUS write, a public-form submission (the write a web-to-lead
     * or web-to-case branch runs on), is not this door: it is the form's own
     * route on the stack, `api('/forms/:slug/submit', { method: 'POST',
     * body })` with no token. That route hands the engine its own guest
     * context, keeps only the fields the form collects, and answers `{ id }`.
     */
    run<Op extends 'insert' | 'update' | 'delete'>(
      object: string,
      operation: Op,
      input: EngineRow,
      opts: AsUser,
    ): Promise<HookWriteAnswer<Op>>;
    /**
     * [#22301] The same three writes as the SYSTEM principal ({@link AsSystem}):
     * the engine calls above with `context: { isSystem: true }`, the write an
     * integration or a system job makes. No permission gate. The bound hooks
     * see `session.isSystem` and no `userId`, the declared validations run,
     * and the record-change trigger fires the object's flows with no trigger
     * user, as it does for any system write.
     *
     * A system `delete` hands a `record-after-delete` flow the row's
     * pre-image (as `record` and as `previous`), and by then the engine no
     * longer holds the row: a `get_record` of it finds nothing (a
     * `record-before-delete` flow on the same delete still finds it). That
     * is the door for a delete-triggered flow over a record the engine no
     * longer holds.
     *
     * `seed` is not this door: it also sets `skipTriggers` and `seedReplay`,
     * so it fires no record-change flow. Insert through `seed` for end-state
     * fixture data, and through this door for a write the app should react to.
     */
    run<Op extends 'insert' | 'update' | 'delete'>(
      object: string,
      operation: Op,
      input: EngineRow,
      opts: AsSystem,
    ): Promise<HookWriteAnswer<Op>>;
    /**
     * [#22301] A PREDICATE update: one payload written to every row `where`
     * selects. This is the engine's own predicate path, `update(object, data,
     * { where, multi: true, context })`, and no REST door reaches it (`POST
     * /data/:object/updateMany` writes by id, one row at a time). The engine
     * dispatches the `beforeUpdate` and `afterUpdate` hooks once per matched
     * row, each bound to THAT row's pre-image as `previous` (ADR-0058's bulk
     * addendum), so the record-change trigger evaluates and fires per row.
     * Resolves with the affected-row count the engine answers.
     *
     * `where` is the engine's object-form filter (`{ name: 'x' }`, `{ stage:
     * { $ne: 'won' } }`); `{}` matches every row. The caller is a person
     * (`{ as }`) or the system (`{ system: true }`).
     *
     * Refused before the engine is touched (`INVALID_REQUEST` / `400`): a
     * `where` that is not an object, and a call the engine's own update
     * dispatch would write by id instead: a `where` that names only an `id`,
     * or an `id` in `data` beside a `where` that selects by nothing else. One
     * row by id is `hooks.run(object, 'update', { id, ...fields }, opts)`.
     * Every other refusal (permission, validation, a hook's throw, the
     * dispatch refusing an `id` in `data` beside a real predicate) is the
     * engine's own error, rethrown unchanged.
     */
    updateWhere(object: string, where: EngineRow, data: EngineRow, opts: AsUser | AsSystem): Promise<number>;
  };

  /**
   * The engine's validation pass for one record (or several), as `as`, without
   * writing: `ObjectQL.validate(object, data, { mode, context })`. Same field
   * defaults, same value-shape posture, same declared `validations[]` the
   * write path applies. Hooks do not run (the engine's documented contract for
   * a dry run — see `ObjectQL.validate`). `mode` defaults to `'insert'`.
   */
  validate(
    object: string,
    record: EngineRow | EngineRow[],
    opts: AsUser & { mode?: 'insert' | 'update' },
  ): Promise<ValidateDataResponse>;

  flows: {
    /**
     * Trigger a flow as `as` through the runtime's `POST
     * /automation/:name/trigger` route, driven in-process. The route builds the
     * engine's `AutomationContext` from the caller's resolved identity (so a
     * `runAs: 'user'` flow enforces RLS as `as`) and runs the flow through the
     * `automation` service registered at boot. Returns the engine's result;
     * a never-dispatched refusal (unknown flow, disabled, no start node) or a
     * run that failed rejects with the route's envelope (`VerifyRefusal`).
     *
     * A self-triggered flow declared `runAs: 'system'` (`type` `autolaunched`,
     * `record_change` or `schedule`) is refused here for every caller, the
     * platform admin included (`PERMISSION_DENIED` / `403`): it starts on its
     * own trigger. To start one in a test, name the system principal (the
     * next overload).
     */
    run(name: string, params: EngineRow | undefined, opts: AsUser): Promise<FlowRun>;
    /**
     * [#23255] Start a flow as the SYSTEM principal ({@link AsSystem}), the
     * way its own trigger starts it when it fires: the booted `automation`
     * service's `execute(name, { params, callerParamKeys: [] })`, in process,
     * the call the schedule trigger's tick makes. No HTTP door is involved,
     * so no caller is resolved and none is admitted or refused: this is how
     * a test starts an app's own scheduled (or other self-triggered) flow
     * declared `runAs: 'system'`, which the trigger door refuses to every
     * caller. The engine applies the flow's own `runAs`, exactly as it does
     * for a trigger-fired run.
     *
     * `params` are the trigger's seeds, not a caller's answers: like the
     * tick, the context names no caller-supplied keys, so a `screen` node
     * takes none of them as its submission. The context carries no `event`
     * (the run history records the engine's default), no user and no
     * organization: a schedule binding that declares an acting organization
     * runs as it on a real tick, and this start does not read the binding.
     *
     * Resolves with the engine's result, unchanged, plus `flowName`: the
     * same {@link FlowRun} the other overload returns, so a run that paused
     * goes straight back to `flows.resume`. The engine answers a run that
     * did not succeed with a result, not a throw (`success: false`; `code`
     * names a never-dispatched refusal such as `FLOW_DISABLED`; `status:
     * 'failed'` a run that failed; an unknown name answers `success: false`
     * with no `code`), and this door hands that result back as the engine
     * answered it, as the trigger's own callback receives it. So assert on
     * `success` (and `status`) before asserting on the flow's side effects.
     * A throw from the engine is rethrown unchanged; on a stack with no
     * `automation` service it is the kernel's `SERVICE_NOT_REGISTERED`.
     */
    run(name: string, params: EngineRow | undefined, opts: AsSystem): Promise<FlowRun>;
    /**
     * Continue a parked run through `POST /automation/:name/runs/:runId/resume`
     * with `input` as the screen submission. The engine's resume gate (what the
     * run is parked on, the screen's field contract) applies unchanged.
     *
     * `screenNodeId` names the screen the input answers (`run.screen?.nodeId`):
     * the engine then refuses it, 409 `RESUME_IN_PROGRESS`, where the run shows
     * another one. `screenVisitId` (`run.screen?.visitId`) names the one showing
     * of it, refused the same way. Left out, the input goes to whichever screen the run is on.
     */
    resume(run: FlowRunRef, input: EngineRow | undefined, opts: AsUser & { screenNodeId?: string; screenVisitId?: string }): Promise<FlowRun>;
  };

  actions: {
    /**
     * Invoke a declared action as `as` through `POST /actions/:object/:action`,
     * driven in-process — the one door that carries the whole action contract:
     * the ADR-0066 D4 permission gate, the ADR-0104 param contract, the
     * subject-record load under the caller's scope, and the trusted body
     * context the sandboxed body receives. Returns the handler's return value;
     * a refusal rejects with the route's envelope (`VerifyRefusal`).
     */
    run(
      object: string,
      action: string,
      opts: AsUser & { recordId?: string; params?: EngineRow },
    ): Promise<unknown>;
  };

  automation: {
    /**
     * [#22301] Evaluate a flow condition with the booted stack's own
     * evaluator: the `automation` service's `evaluateCondition(condition,
     * variables)`, the method a flow's start gate, its edges and its
     * `decision` branches are decided by. For a truth table over variable
     * shapes no write produces. Resolves with the engine's boolean,
     * unchanged; no caller is resolved, because the evaluator takes none.
     *
     * `condition` is handed to the engine as given, in any shape it takes: an
     * envelope (`{ dialect: 'cel', source }`) or a string, which the engine
     * reads as CEL — a `{var}` hole is the brace trap the engine refuses, and
     * a `template` or `flow` envelope is refused too, since the legacy
     * template dialect is deleted (#19939). The handle never rewrites it. The
     * engine's own flow sites hand it an envelope: a start node's `condition`
     * and a `decision` branch's `expression` are wrapped as
     * `{ dialect: 'cel', source }`, and an edge's condition already is one. So
     * pass the envelope to model any of them; a bare string gets the reading
     * a screen field's `visibleWhen` gets.
     *
     * `variables` is a plain object, and each own key becomes one entry of
     * the `Map` the engine takes: `{ record, previous }` binds `record` and
     * `previous`.
     *
     * A refusal is the engine's own error, rethrown unchanged: a condition
     * the engine cannot evaluate rejects, never answers `false`. On a stack
     * with no `automation` service (boot with `automation: true`, or have the
     * app declare `requires: ['automation']`) it rejects with the kernel's
     * own `SERVICE_NOT_REGISTERED` error, whose `serviceName` is
     * `'automation'` (`isServiceNotRegisteredError` from `@objectstack/core`).
     */
    evaluateCondition(condition: AutomationCondition, variables: Record<string, unknown>): Promise<boolean>;
  };

  /**
   * Write fixture rows through the real engine as the platform's own seed
   * replay does — `insert(object, rows, { context: { isSystem, seedReplay,
   * skipTriggers } })`, the context `AppPlugin` uses for a stack's `data[]`.
   * System-elevated (no permission gate), state-machine rules relaxed, record
   * triggers not fired; hooks and declared validations still run, so a fixture
   * the app itself could not write is refused rather than smuggled in. Returns
   * the engine's rows (ids assigned).
   */
  seed(object: string, rows: EngineRow[]): Promise<EngineRow[]>;

  /**
   * Read rows through the real engine: `find(object, { where }, { context })`.
   * System-scoped by default (every row); pass `as` to read as a caller, under
   * that caller's object grants and RLS.
   */
  rows(object: string, where?: EngineRow, opts?: Partial<AsUser>): Promise<EngineRow[]>;

  /**
   * [#22301] Observe the writes the booted engine receives while `fn` runs,
   * and what the engine answered each one. That includes the writes a hook
   * hands the engine through `ctx.api`, a refused one included, which leaves
   * no row for `rows` to find. Resolves, once `fn` has settled, with every
   * write observed ({@link ObservedWrite}), in the order each reached the
   * engine. `fn` is handed the live observation ({@link WriteObservation}),
   * so it can also wait for a write that lands after the call that fired it
   * has returned.
   *
   * The observer is one middleware on the engine's own chain
   * (`registerMiddleware`, a global registration), added on the first call
   * and kept for the life of the stack. It passes every operation straight
   * on: it changes no payload, no answer and no error. So what it sees is
   * fixed by where it sits, after the write gates the boot registered:
   *
   * - **Seen:** every insert, update and delete those gates let through, and
   *   [#30237] every recycle-bin `purge` (a permanent delete, `purge`,
   *   `empty`) and `restore`, from
   *   any door (`hooks.run`, `seed`, a flow, a route, a hook's `ctx.api`), and
   *   every refusal the engine raises past them, such as a declared
   *   validation rule (`VALIDATION_FAILED`), a hook's throw, or a unique
   *   conflict (`DUPLICATE_RECORD`).
   * - **Not seen:** a write a gate refuses (the permission check among them)
   *   never reaches the observer and leaves no entry. Its refusal still
   *   reaches whoever made the write: a hook that does not swallow it fails
   *   the write that fired it. Nor is a write the engine refuses before its
   *   chain (to an external datasource, or across drivers inside a
   *   transaction).
   *
   * An outcome is the engine's answer to that one call, not a statement
   * about stored rows: a write an `after*` hook refuses was refused after the
   * driver wrote, and its row can stay. Read rows back with `rows`.
   *
   * The window is time, not cause: a write the stack makes for its own
   * reasons while `fn` runs (a sign-in's key rotation, another test's write
   * on a shared stack) is observed too. Filter by `object`.
   *
   * An `async: true` hook's write reaches the engine after the write that
   * fired it has returned: wait for it inside `fn` with
   * `observation.settled(match)`. A hook that writes nothing leaves nothing
   * to observe, because the engine keeps no record of a fire-and-forget run.
   *
   * To stage a refusal of a hook's write, arrange one the engine makes
   * itself: seed the row that already holds a unique value the hook will
   * write, or set up the state a declared validation rule refuses. The handle
   * has no switch that refuses a write in the engine's place.
   *
   * A `fn` that is not a function is refused before anything is observed
   * (`INVALID_REQUEST` / `400`). A rejection of `fn` is rethrown unchanged
   * once the observation has closed.
   */
  observeWrites(fn: (observation: WriteObservation) => unknown): Promise<ObservedWrite[]>;

  /** The booted `SchemaRegistry`, read through its own accessors. */
  metadata: {
    /** One registered object (system columns injected), or `undefined`. */
    object(name: string): ServiceObject | undefined;
    /** Every registered object — the app's and the platform's. */
    objects(): ServiceObject[];
    /**
     * Every registered item of one metadata type, named as the registry names
     * it — the SINGULAR `MetadataTypeSchema` vocabulary (`'permission'` for
     * permission sets, `'flow'`, `'action'`, `'view'`, …; `types()` lists the
     * ones this boot holds). An unknown name answers `[]`, never a guess.
     */
    items<T = unknown>(type: string): T[];
    /** The metadata types the registry currently holds items for. */
    types(): string[];
  };

  /**
   * The `tenancy` service AuthPlugin registered at boot — `posture`,
   * `requestedPosture`, `isolationActive`, `degraded` — read live. What a stack
   * booted with `multiTenant` (the `--multi-tenant` option `os verify` already
   * has) reports here is the posture every posture-gated seam keys on.
   */
  tenancy(): TenancyService;
}

const API_PREFIX = '/api/v1';

/**
 * The write context `AppPlugin` uses to replay a stack's declared `data[]` —
 * read from the kernel's own {@link SEED_WRITE_EXECUTION_CONTEXT} rather than
 * re-spelled here, so this fixture writer cannot drift from the seed posture
 * the platform actually replays with (#17178).
 */
const SEED_CONTEXT: ExecutionContext = SEED_WRITE_EXECUTION_CONTEXT;
const SYSTEM_CONTEXT: ExecutionContext = { isSystem: true } as ExecutionContext;

/**
 * [#22301] A call the handle refuses for its own SHAPE, before any caller is
 * resolved or the engine is touched. The ADR-0112 pair is the assertion
 * surface (`statusCode` mirrors `status`, as on a `VerifyRefusal`).
 */
function callShapeRefusal(message: string): Error & { code: string; status: number; statusCode: number } {
  return Object.assign(new Error(message), { code: 'INVALID_REQUEST', status: 400, statusCode: 400 });
}

/** [#22301] How long `WriteObservation.settled` waits when the caller names no `timeoutMs`. */
const SETTLED_DEFAULT_TIMEOUT_MS = 2_000;

/**
 * [#22301] The operations `observeWrites` records: every write the engine
 * dispatches, [#30237] the recycle bin's `purge` and `restore` included (the
 * engine's `WRITE_EPOCH_OPERATIONS`). Every other operation passes unrecorded.
 */
function isObservedOperation(operation: OperationContext['operation']): operation is ObservedWrite['operation'] {
  return operation === 'insert' || operation === 'update' || operation === 'delete' ||
    operation === 'purge' || operation === 'restore';
}

/** [#22301] A row copied on entry, so a later change to the engine's payload cannot rewrite the record. */
function copyRow(row: unknown): unknown {
  return row !== null && typeof row === 'object' && !Array.isArray(row) ? { ...(row as EngineRow) } : row;
}

/** [#22301] The error's own `code`, when it carries a string one; the handle names none itself. */
function ownCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** [#22301] `insert sys_x (refused VALIDATION_FAILED)`: one observed write, for a message. */
function describeWrite(write: ObservedWrite): string {
  const { outcome } = write;
  const answered =
    outcome.status === 'refused' ? `refused${outcome.code ? ` ${outcome.code}` : ''}` : outcome.status;
  return `${write.operation} ${write.object} (${answered})`;
}

/** `true` when `opts` names the system principal; refuses a call that names two callers. */
function namesSystem(opts: AsUser | AsSystem, door: string): boolean {
  const system = (opts as Partial<AsSystem> | undefined)?.system === true;
  if (system && (opts as Partial<AsUser>).as !== undefined) {
    throw callShapeRefusal(`verify: ${door} takes ONE caller: { as: token } or { system: true }, not both`);
  }
  return system;
}

function refusalFrom(status: number, body: unknown, fallback: string): VerifyRefusal {
  const b = body as any;
  const envelope = b?.error && typeof b.error === 'object' ? b.error : undefined;
  const message =
    typeof envelope?.message === 'string' ? envelope.message
      : typeof b?.error === 'string' ? b.error
        : typeof b?.message === 'string' ? b.message
          : fallback;
  const code =
    typeof envelope?.code === 'string' ? envelope.code
      : typeof b?.code === 'string' ? b.code
        : 'UNKNOWN';
  const err = new Error(message) as VerifyRefusal;
  err.name = 'VerifyRefusal';
  err.code = code;
  err.status = status;
  err.statusCode = status;
  if (envelope?.details !== undefined) err.details = envelope.details;
  const userMessage =
    typeof envelope?.userMessage === 'string' ? envelope.userMessage
      : typeof b?.userMessage === 'string' ? b.userMessage
        : undefined;
  if (userMessage !== undefined) err.userMessage = userMessage;
  return err;
}

/**
 * Build the handle over a booted kernel. Called by `bootStack` once the kernel
 * has bootstrapped; not a second boot path — it holds no state of its own
 * beyond the dispatcher it drives, and every call resolves the engine and the
 * services off `kernel` at call time.
 */
export async function createHandle(kernel: ObjectKernel, origin: string): Promise<VerifyHandle> {
  // The dispatcher class the boot mounted behind Hono, over the same kernel.
  // Its constructor registers domain handlers and nothing else (no routes
  // mounted, no services registered, no timers) — see `HttpDispatcher`.
  const dispatcher = new HttpDispatcher(kernel);
  // The slot's contract is the engine class itself: the handle reaches
  // `registry`, `validate` and the write/read doors, which `IDataEngine` does
  // not name (eslint.config.mjs, the slot-lookup rule).
  const engine = (): Promise<ObjectQL> => kernel.getServiceAsync<ObjectQL>('objectql');
  const registry = () => kernel.getService<ObjectQL>('objectql').registry;

  const requestFor = (token: string, method: string, path: string) => ({
    method,
    url: `${origin}${API_PREFIX}${path}`,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
  });

  const contextFor = async (token: string): Promise<ExecutionContext> => {
    if (typeof token !== 'string' || token.length === 0) {
      throw new Error('verify: `as` must be a bearer token from signIn()/signUp() on this stack');
    }
    const ctx: HttpProtocolContext = { request: requestFor(token, 'GET', '/data') };
    await dispatcher.resolveRequestScope(ctx, '/data');
    const ec = ctx.executionContext;
    if (!ec?.userId) {
      throw new Error(
        'verify: `as` token resolved to no signed-in user — the platform treats it as anonymous. ' +
          'Mint it with signIn()/signUp() on THIS stack; a token from another boot does not carry over.',
      );
    }
    return ec;
  };

  const dispatch = async (token: string, method: string, path: string, body: unknown): Promise<unknown> => {
    const ctx: HttpProtocolContext = { request: requestFor(token, method, path) };
    const res = await dispatcher.dispatch(method, path, body, {}, ctx);
    if (!res.handled || !res.response) {
      throw new Error(`verify: no route handled ${method} ${API_PREFIX}${path}`);
    }
    const { status, body: rb } = res.response;
    if (status >= 400) throw refusalFrom(status, rb, `${method} ${API_PREFIX}${path} answered ${status}`);
    return (rb as any)?.data;
  };

  const requireId = (input: EngineRow, operation: string): string => {
    const id = input?.id;
    if (typeof id !== 'string' || id.length === 0) {
      throw new Error(`verify: hooks.run(..., '${operation}', input) addresses the row by input.id — none given`);
    }
    return id;
  };

  // [#22301] `observeWrites`. One record per write is shared by every open
  // observation, and each observation is told when one is added or answered.
  type MutableWrite = { -readonly [K in keyof ObservedWrite]: ObservedWrite[K] };
  interface ObservationSink {
    add(write: ObservedWrite): void;
    answered(): void;
  }
  const openObservations = new Set<ObservationSink>();
  let observer: Promise<void> | undefined;

  // The one observer middleware, registered on the first observation and
  // kept: the engine has no way to take a middleware back, and with no
  // observation open it is `return next()`. Global (no `object`), so it is
  // keyed to no object and `hasObjectMiddleware` answers as before.
  const installObserver = (): Promise<void> => {
    observer ??= engine().then(
      (ql) => {
        ql.registerMiddleware(async (opCtx: OperationContext, next: () => Promise<void>) => {
          const operation = opCtx.operation;
          if (openObservations.size === 0 || !isObservedOperation(operation)) return next();
          const data = opCtx.data;
          const write: MutableWrite = {
            object: opCtx.object,
            operation,
            data: (Array.isArray(data) ? data.map(copyRow) : copyRow(data)) as ObservedWrite['data'],
            where: opCtx.options?.where === undefined ? undefined : (copyRow(opCtx.options.where) as EngineRow),
            multi: opCtx.options?.multi === true,
            context: opCtx.context,
            outcome: { status: 'pending' },
          };
          // The observations open when the write arrived are the ones told
          // about its answer, even one that closes before the engine answers.
          const told = [...openObservations];
          for (const sink of told) sink.add(write);
          try {
            await next();
            write.outcome = { status: 'resolved', result: opCtx.result };
          } catch (error) {
            write.outcome = { status: 'refused', code: ownCode(error), error };
            throw error;
          } finally {
            for (const sink of told) sink.answered();
          }
        });
      },
      (error: unknown) => {
        // Not memoised: a later call asks the kernel again.
        observer = undefined;
        throw error;
      },
    );
    return observer;
  };

  return {
    contextFor,

    hooks: {
      // Parameters annotated because the member is overloaded (an overload
      // set gives no contextual parameter types); the return type is left to
      // inference, as it was before the overload. [#22599] Inference gives
      // `Promise<any>` (the engine's `insert` declares `any`), so tsc does not
      // relate each `case` below to its overload's answer: each returns the
      // engine call unchanged, the call `HookWriteAnswer` reads its types off.
      async run(object: string, operation: 'insert' | 'update' | 'delete', input: EngineRow, opts: AsUser | AsSystem) {
        // The call's own shape is judged before anyone is resolved: a
        // malformed call is refused for its own reason, not for whatever the
        // identity resolver says about the token.
        if (operation !== 'insert' && operation !== 'update' && operation !== 'delete') {
          throw new Error(`verify: hooks.run operation must be 'insert' | 'update' | 'delete', got '${String(operation)}'`);
        }
        // The system principal is named on any of the three, and the call is
        // the same engine call either way: only the context differs.
        const system = namesSystem(opts, 'hooks.run');
        const id = operation === 'insert' ? undefined : requireId(input, operation);
        const context = system ? { ...SYSTEM_CONTEXT } : await contextFor((opts as AsUser).as);
        const ql = await engine();
        switch (operation) {
          case 'insert':
            return ql.insert(object, input, { context });
          case 'update':
            // The REST PATCH door's spelling (`protocol.updateData`): the id
            // rides in the payload AND selects the row.
            return ql.update(object, { ...input, id }, { where: { id }, context });
          case 'delete':
            return ql.delete(object, { where: { id }, context });
        }
      },

      async updateWhere(object, where, data, opts) {
        if (where === null || typeof where !== 'object' || Array.isArray(where)) {
          throw callShapeRefusal(
            'verify: hooks.updateWhere(object, where, data, opts) takes `where` as an object filter; `{}` matches every row',
          );
        }
        // The engine's OWN dispatch ladder (the one `ObjectQL.update` resolves
        // first), asked rather than re-derived: a call it would route to the
        // by-id path is not a predicate update, and answering it here would
        // hand back a row where this door promises a count.
        if (resolveEngineUpdateDispatch(data, { where, multi: true }).kind === 'by-id') {
          throw callShapeRefusal(
            "verify: hooks.updateWhere is the engine's predicate path, but this call addresses one row by id " +
              "(a `where` naming only an id, or an id in `data` beside a `where` that selects by nothing else), " +
              'which the engine writes by id. ' +
              "Update one row through hooks.run(object, 'update', { id, ...fields }, opts).",
          );
        }
        const context = namesSystem(opts, 'hooks.updateWhere') ? { ...SYSTEM_CONTEXT } : await contextFor((opts as AsUser).as);
        const ql = await engine();
        return (await ql.update(object, data, { where, multi: true, context })) as number;
      },
    },

    async validate(object, record, opts) {
      const context = await contextFor(opts.as);
      const ql = await engine();
      return ql.validate(object, record, { mode: opts.mode ?? 'insert', context });
    },

    flows: {
      // Parameters annotated because the member is overloaded (see `hooks.run`).
      async run(name: string, params: EngineRow | undefined, opts: AsUser | AsSystem): Promise<FlowRun> {
        if (namesSystem(opts, 'flows.run')) {
          // [#23255] The call a flow's own trigger makes when it fires
          // (`ExtensionsModule#activateFlowTrigger` hands each trigger a callback
          // that is `this.execute(flowName, ctx)`), with the context the
          // schedule tick builds: the seeds as `params`, and no caller-supplied
          // keys. Typed as the engine class, as `automation.evaluateCondition`
          // below is; the async accessor answers an empty slot with the
          // kernel's own `SERVICE_NOT_REGISTERED`.
          const automation = await kernel.getServiceAsync<AutomationEngine>('automation');
          // A declared system start, marked as the schedule tick marks its own.
          const result = await automation.execute(name, { params: { ...(params ?? {}) }, callerParamKeys: [], startedBySystem: true });
          return { ...result, flowName: name };
        }
        const data = (await dispatch((opts as AsUser).as, 'POST', `/automation/${encodeURIComponent(name)}/trigger`, {
          params: params ?? {},
        })) as AutomationResult;
        return { ...data, flowName: name };
      },
      async resume(run, input, opts) {
        if (typeof run.runId !== 'string' || run.runId.length === 0) {
          throw new Error(
            `verify: flows.resume needs a runId — the run passed for '${run.flowName}' carries none` +
              ('status' in run ? ` (status: ${String((run as { status?: unknown }).status)})` : '') +
              '; only a run that PAUSED can be resumed.',
          );
        }
        const data = (await dispatch(
          opts.as,
          'POST',
          `/automation/${encodeURIComponent(run.flowName)}/runs/${encodeURIComponent(run.runId)}/resume`,
          {
            inputs: input ?? {},
            ...(opts.screenNodeId !== undefined ? { screenNodeId: opts.screenNodeId } : {}),
            ...(opts.screenVisitId !== undefined ? { screenVisitId: opts.screenVisitId } : {}),
          },
        )) as AutomationResult;
        return { ...data, flowName: run.flowName };
      },
    },

    actions: {
      async run(object, action, opts) {
        return dispatch(opts.as, 'POST', `/actions/${encodeURIComponent(object)}/${encodeURIComponent(action)}`, {
          ...(opts.recordId !== undefined ? { recordId: opts.recordId } : {}),
          params: opts.params ?? {},
        });
      },
    },

    automation: {
      async evaluateCondition(condition, variables) {
        // Typed as the engine class, as `engine` above is: `evaluateCondition`
        // is the engine's method, not a member of the slot's
        // `IAutomationService` contract. The async accessor is the kernel's
        // typed answer for an empty slot (`SERVICE_NOT_REGISTERED`), and it
        // is handed back as the kernel threw it.
        const automation = await kernel.getServiceAsync<AutomationEngine>('automation');
        return automation.evaluateCondition(condition, new Map(Object.entries(variables)));
      },
    },

    async seed(object, rows) {
      if (!Array.isArray(rows)) throw new Error('verify: seed(object, rows) takes an array of rows');
      const ql = await engine();
      const written = await ql.insert(object, rows, { context: SEED_CONTEXT });
      return Array.isArray(written) ? written : [written];
    },

    async rows(object, where, opts) {
      const context = opts?.as ? await contextFor(opts.as) : SYSTEM_CONTEXT;
      const ql = await engine();
      const found = await ql.find(object, where ? { where } : {}, { context });
      return Array.isArray(found) ? found : [];
    },

    async observeWrites(fn) {
      if (typeof fn !== 'function') {
        throw callShapeRefusal('verify: observeWrites(fn) takes the function to run while the observation is open');
      }
      await installObserver();

      const writes: ObservedWrite[] = [];
      let open = true;
      // Each pending `settled` call: re-checked whenever a write is added or
      // answered, and failed when the observation closes first.
      const waiters = new Set<{ check(): void; fail(error: Error): void }>();
      const recheck = () => {
        for (const waiter of [...waiters]) waiter.check();
      };
      const sink: ObservationSink = {
        add(write) {
          writes.push(write);
          recheck();
        },
        answered: recheck,
      };

      const observation: WriteObservation = {
        writes,
        settled(match, opts) {
          const timeoutMs = opts?.timeoutMs ?? SETTLED_DEFAULT_TIMEOUT_MS;
          if (typeof match !== 'function') {
            return Promise.reject(callShapeRefusal('verify: settled(match) takes a function that picks the write to wait for'));
          }
          if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            return Promise.reject(callShapeRefusal('verify: settled(match, { timeoutMs }) takes a positive number of milliseconds'));
          }
          if (!open) {
            return Promise.reject(new Error('verify: settled() was called after its observeWrites observation closed'));
          }
          return new Promise<ObservedWrite>((resolve, reject) => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const waiter = {
              check() {
                // `match` is the caller's code, run when the engine adds or
                // answers a write: a throw from it rejects this wait and never
                // reaches the engine's write.
                let hit: ObservedWrite | undefined;
                try {
                  hit = writes.find((w) => match(w));
                } catch (error) {
                  waiter.fail(error as Error);
                  return;
                }
                if (hit && hit.outcome.status !== 'pending') {
                  done();
                  resolve(hit);
                }
              },
              fail(error: Error) {
                done();
                reject(error);
              },
            };
            const done = () => {
              if (timer !== undefined) clearTimeout(timer);
              waiters.delete(waiter);
            };
            waiters.add(waiter);
            timer = setTimeout(() => {
              const seen = writes.map(describeWrite);
              waiter.fail(
                new Error(
                  `verify: settled() found no answered write its match accepts within ${timeoutMs}ms; ` +
                    (seen.length > 0 ? `observed: ${seen.join(', ')}` : 'no write was observed'),
                ),
              );
            }, timeoutMs);
            waiter.check();
          });
        },
      };

      openObservations.add(sink);
      try {
        await fn(observation);
      } finally {
        open = false;
        openObservations.delete(sink);
        for (const waiter of [...waiters]) {
          waiter.fail(new Error('verify: the observeWrites observation closed before settled() found its write'));
        }
      }
      return [...writes];
    },

    metadata: {
      object: (name) => registry().getObject(name),
      objects: () => registry().getAllObjects(),
      items: <T = unknown>(type: string): T[] => [...registry().listItems<T>(type)],
      types: () => registry().getRegisteredTypes(),
    },

    tenancy: () => kernel.getService<TenancyService>('tenancy'),
  };
}
