// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Hook, Action & Job Body Runner Factory
 *
 * Bridges the metadata-only `Hook.body` / `Action.body` discriminated union
 * (defined in `@objectstack/spec/data/hook-body.zod`) into an executable
 * handler registered on the ObjectQL engine — and, since #21489, a job's
 * `Job.body` (the same shape, L2 only) into the handler `IJobService.schedule`
 * takes ({@link jobBodyRunnerFactory}).
 *
 * The runtime owns this bridge — `objectql` itself never imports the
 * sandbox engine, so it can stay light enough to embed in tooling and
 * tests. `AppPlugin` constructs one factory per bundle bind and passes it
 * through `bindHooksToEngine({ bodyRunner })` for hooks, and walks the
 * bundle actions to register them via `engine.registerAction`.
 *
 * Per-invocation flow when a triggered hook fires:
 *   1. ObjectQL calls the wrapped handler with its native `(ctx)` arg.
 *   2. We adapt that engine-context into the sandbox `ScriptContext`
 *      shape and proxy `ctx.api.object(...)` to the running ObjectQL
 *      proxy bound to the current organization/user.
 *   3. `ScriptRunner.runScript` evaluates the body inside QuickJS with
 *      the declared capabilities + timeout.
 *   4. After settle, we write the body's change to `ctx.result` back to the
 *      host context on an `after*` event (`hook-result-carry.ts`), and two
 *      kinds of mutations to the host `ctx.input`:
 *      a. `result.mutatedInput` — a snapshot of `ctx.input` taken inside
 *         the VM, used to propagate direct property writes such as
 *         `ctx.input.account_number = 'ABC'`.
 *      b. `result.value` — if the script returned an object, it is
 *         shallow-merged on top of `mutatedInput` as an explicit patch.
 *      Writes go through `Object.assign`, which means the host engine's
 *      flat-record Proxy (installed by `wrapDeclarativeHook`) sees them
 *      via its set trap. `Object.assign` cannot express a REMOVAL, so
 *      keys the VM deleted are diffed out of the entry snapshot and
 *      deleted on the host separately (#12277) — see
 *      {@link applyMutationsToInput}.
 *      Once a body has run out of time, nothing it does counts: a run its hook
 *      no longer waits for writes back neither, and one not started yet is not
 *      started.
 *
 * The ACTION path deliberately has no step 4: its output is the script's
 * return value, and its write channel is `ctx.api.object(...)`. In particular
 * `ctx.record` is a read-only pre-fetched snapshot — writes to it are
 * discarded whether or not the field is declared (#4345). That stays true;
 * what changed is that the discard is now REPORTED
 * ({@link warnDiscardedRecordWrites}) instead of silent.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { Hook, ScriptBodyParsed } from '@objectstack/spec/data';
import { BATCH_HOOK_ABSENT_MEMBERS, HookBodySchema, batchHookMemberRefused } from '@objectstack/spec/data';
import { JobSchema } from '@objectstack/spec/system';
import type { JobHandler, JobRunOutcome } from '@objectstack/spec/contracts';
import type { ScriptRunner, ScriptContext, ScriptResult, ScriptOrigin } from './script-runner.js';
// The record-title contract, imported rather than re-derived (#11293). The
// object's `nameField` pointer, a formula title's server-side evaluation and
// the "what does this reference field point at" rule all have exactly one
// owner — `@objectstack/objectql` — and this seam is a consumer of it, not a
// second implementation. That is the whole point: the defect being closed is a
// title re-composed per hook drifting from the declaration it copies, so a
// runtime-side copy of the same rules would reproduce the defect one layer up.
import {
  batchHookRows,
  bindBatchRecordTitles,
  hookRecordState,
  isPlatformNamespaceObject,
  resolveRecordTitle,
  resolveRelatedTitleTarget,
  resolveServedRecordTitle,
  servedRecordTitle,
  standaloneActionOwnerKey,
  refuseAppAuthoredPermanentDelete,
  type FormulaServingChannel,
} from '@objectstack/objectql';
import { deriveThroughSeam, refuseStoredMetadataBodyReads, refuseStoredMetadataBodyWrites } from '../stored-metadata-reader-seam.js';
import { answerLandedWritesDespiteStaleSummary } from '../landed-write-answer.js';
import { isStoredMetadataBodyObject } from '@objectstack/spec/kernel';
import {
  isWildcardHookTarget,
  storedMetadataBodyHookBindingRefusal,
  storedMetadataBodySubjectRecordRefusal,
  storedMetadataFamilyTableList,
} from '../stored-metadata-body-boundary.js';
import {
  appAutomationOwnerOf,
  readAgentChain,
  resolveLocalizationContext,
  shippedByPackage,
  withAppAutomationOwner,
  type AppAutomationOwner,
} from '@objectstack/core';
import { mapDataError } from '@objectstack/types';
import {
  inProcessHostSurface,
  resolveActionRefusal,
  resolveHookRefusal,
  resolveInProcessHookRefusal,
  type HookRefusalI18nSource,
} from './hook-refusal-catalogue.js';
import { hookAnswerBy } from './hook-refusal-unit-names.js';
import { bodyErrorPositionFields } from './body-error-position.js';
import { actionTimeoutCodeOf, isRelayedSandboxRefusal } from './quickjs-runner.js';
import { actionCrashMessage, actionTimeoutMessage } from './action-timeout-message.js';
import { actionBodyCrashOf, isCalledByDoor, markCalledByOther } from './action-crash-mark.js';
import { isHookResultNotCarried } from './hook-result-carry.js';
import { sayWriteIsStored } from './hook-result-stored.js';
import { buildActionTextSurface, buildHookTextSurface, mayOpenTransaction } from './hook-text.js';
import { buildBodyDoors, callerScopeOf, type BodyDoorCaller, type BodyDoorTransaction } from './body-doors.js';
import { buildSettingsDoor } from './body-settings.js';
import { buildWorkCalendarDoor } from './body-work-calendar.js';
import { jobExecutionContext } from '../job-execution-context.js';
import { apiOfBodyOwner, deriveHookApi, openTransactionKind, seedHookUnreadMembership, seedHookUserGrants } from '@objectstack/objectql';

/** The {@link FactoryOptions.appId} of the runners for bodies written in the environment: no package shipped them. */
export const RUNTIME_AUTHORED_APP_ID = 'runtime-authored';

export interface FactoryOptions {
  ql: any;
  appId: string;
  logger?: any;
  /**
   * [#26170] Where a hook's declared refusal — and, #34273, an action's — is
   * translated: the `i18n` service, read at refusal time (see
   * `resolveHookRefusal`, `resolveActionRefusal`). Absent, a declared refusal
   * is answered with its declared message.
   */
  i18n?: HookRefusalI18nSource;
  /**
   * Kernel service lookup for the platform doors a body reaches
   * (`ctx.email.send`, `ctx.activity.append`, `ctx.notification.send`; `body-doors.ts`, and
   * `ctx.workCalendar.workingDays`; `body-work-calendar.ts`, and
   * `ctx.settings.read`; `body-settings.ts`), read at call time. Absent, a body that calls a door is told it is unavailable.
   */
  getService?: (name: string) => unknown;
  /**
   * The package that holds the bodies this runner binds, the first part of a
   * door's `origin`. Absent, {@link appId}: a bundle with no `packages[]` is
   * its own one package.
   */
  originPackageId?: string;
}

/**
 * Build the `['log']` capability surface for one body invocation (#7448).
 *
 * ## Why this is not `engineCtx?.logger`
 *
 * It was, at `:339` (hooks) and `:377` (actions), and that key is written by
 * nobody. `HookContextSchema` (`packages/spec/src/data/hook.zod.ts`) declares
 * no `logger`, and ObjectQL's engine — the sole producer of a HookContext —
 * builds all four of them (`engine.ts` `beforeFind` / `find` / `update` /
 * `delete` assembly sites) without one. Both action-context assembly sites
 * (`../domains/actions.ts` REST `/actions`, `../action-execution.ts` MCP
 * `run_action`) likewise write no `logger`. So `ctx.log` resolved `undefined`
 * on EVERY path, and `installCtx` (`quickjs-runner.ts`) forwards through
 * `ctx.log?.[level]?.(…)` — an optional call on an absent host seam. The
 * capability gate passes, the VM-side `ctx.log.info` exists, the body runs to
 * completion and returns normally, and the line goes nowhere. QA run #7439 saw
 * exactly that: `[BodyRunner] hook fired` at `--log-level debug` with the
 * body's own `ctx.log.info('task completed: …')` absent.
 *
 * That is the third limb of this shape removed from this file, not the first:
 * `doc` / `previousDoc` (#5906) and `session.user` (commit 448ac9565) were also keys no
 * producer ever wrote, deleted rather than left as a second de-facto contract
 * (Prime Directive #12). The remedy is the same — read the source that exists.
 * `opts.logger` is the engine's own `Logger`, handed to the factory by all four
 * construction sites in `../app-plugin.ts` (`logger: ctx.logger`), and it is
 * the very logger whose `[BodyRunner] hook fired` WAS observable in the same
 * QA run. Adding a `logger` to `HookContextSchema` instead would widen the
 * metadata contract to re-supply, per invocation, something the runner already
 * holds for the lifetime of the bind.
 *
 * ## Why absence warns rather than falling back to `console`
 *
 * A declared capability must not silently produce nothing — either it works or
 * the author is told it cannot. When the factory was constructed with no logger
 * at all, working is not on the table, so this takes the told branch. Routing
 * to `console` instead would override a decision that belongs to the host: a
 * `Logger` carries the level threshold, formatting and sinks the host chose,
 * and a host running at `warn` would start receiving body `info` lines on an
 * unfiltered second stream it never configured. No production path reaches the
 * warning — all four `../app-plugin.ts` sites pass `ctx.logger` — so it is a
 * diagnostic for embedders that construct the factory directly, and it fires
 * once per invocation rather than once per call so a chatty body cannot bury
 * the rest of the log.
 */
export function buildBodyLogSurface(
  opts: FactoryOptions,
  origin: { kind: ScriptOrigin['kind']; name: string },
): ScriptContext['log'] {
  const logger = opts.logger;
  const label = `[${origin.kind} '${origin.name}']`;

  if (!logger) {
    let warned = false;
    const warnOnce = () => {
      if (warned) return;
      warned = true;
      console.warn(
        `[BodyRunner] ${origin.kind} '${origin.name}' (app '${opts.appId}') declares the 'log' ` +
          `capability, but this BodyRunner was constructed without a logger — ctx.log output is ` +
          `discarded. Pass \`logger\` to ${origin.kind}BodyRunnerFactory({ … }): the capability writes only ` +
          `to that logger, never to \`console\`, so the host's level and sinks apply.`,
      );
    };
    // [#7661] `debug` is warned for like the other three. A member missing from
    // THIS branch is `undefined` at `ctx.log?.[level]?.(…)`, which is the same
    // `TypeError: not a function` one construction shape over.
    return { debug: warnOnce, info: warnOnce, warn: warnOnce, error: warnOnce };
  }

  // `Logger.meta` is a `Record` (`packages/spec/src/contracts/logger.ts`); a
  // body may pass anything JSON-serialisable, so non-objects are carried under
  // a `data` key rather than dropped on the floor.
  const toMeta = (data: unknown): Record<string, any> | undefined => {
    if (data === undefined || data === null) return undefined;
    if (typeof data === 'object' && !Array.isArray(data)) return data as Record<string, any>;
    return { data };
  };

  return {
    // [#7661] The fourth level. `installCtx` forwards through
    // `ctx.log?.[level]?.(…)` — an optional call — so a `debug` absent from this
    // object is not a throw but a SILENT DROP: the VM-side method exists, the
    // body runs to completion, and the line goes nowhere. That is the #7448
    // defect verbatim, which is why the pin asserts a delivered record rather
    // than the absence of a throw. `Logger.debug` is `(message, meta)` — two
    // args, like `info`/`warn` and unlike `error` below.
    debug: (msg: string, data?: unknown) => logger.debug?.(`${label} ${msg}`, toMeta(data)),
    info: (msg: string, data?: unknown) => logger.info?.(`${label} ${msg}`, toMeta(data)),
    warn: (msg: string, data?: unknown) => logger.warn?.(`${label} ${msg}`, toMeta(data)),
    // ⚠️ `Logger.error` is `(message, error, meta)` — THREE args, and the body's
    // `data` is the third. Passing it second lands a meta object in the `Error`
    // slot, where `ConsoleLogger`/`JsonLogger` read `error.message`/`error.stack`
    // as `undefined` and drop every field, leaving a bare sentence. Same trap
    // `hook-wrappers.ts` documents for `HookDiagnosticsLogger`.
    error: (msg: string, data?: unknown) => logger.error?.(`${label} ${msg}`, undefined, toMeta(data)),
  };
}

/**
 * Build the `ctx.title(field?)` seam for one hook-body invocation (#11293).
 *
 * ## The measurement this shape is answering
 *
 * A hook body could not name a record. `ctx.previous` / `ctx.input` carry
 * stored columns, a formula is computed on read, and nothing on `ctx` resolves
 * the object's `nameField` — so a body composing "Case X was closed" had to
 * re-implement the object's title inline. The exemplar app carried **five**
 * such reimplementations, and in **four of the five** the `nameField` is a
 * FORMULA (`display_title`, `full_name`); only one is a real column. So the
 * formula case is the design centre here, not an extension of the column case:
 * an accessor that only read stored columns would answer the wrong four of
 * five, and the ruling's parenthetical — *formula evaluated server-side* — is
 * load-bearing.
 *
 * What the absence actually produced was worse than duplication. The cheap
 * thing to write with no title accessor is `record.id`, the one identifier
 * always in scope, and it shipped into user-facing prose across four hooks. An
 * AI writing a hook reaches for it for the same reason. Hence the whole point
 * of this seam: put the correct answer closer to hand than the wrong one.
 *
 * ## What the two forms cost
 *
 *  - **`ctx.title()`** — this record. `hookRecordState` is the state the hook
 *    is ALREADY firing on (stored ⊕ payload, materialized over the declared
 *    fields — the very state the declarative `condition` gate evaluates), so
 *    the record is in hand. A formula title over the record's OWN columns is
 *    evaluated against it with **zero round trips** — one CEL evaluation of one
 *    expression. [#24197] A formula title that reads ONE hop through a
 *    reference (`record.book.title + ' · ' + record.reader.name`) is served the
 *    way a read serves it (`resolveServedRecordTitle` → the channel's
 *    `serveFormulaField`, the engine's own one-hop loader): **one batched read
 *    per reference field the title reads through**, following the in-flight
 *    foreign key — a `beforeUpdate` that moves `book` names the new book.
 *  - **`ctx.title('account_id')`** — a related record. A lookup column hands
 *    the body an id and nothing else, so this costs **exactly one `findOne`**,
 *    plus the one-hop reads that related record's OWN title formula makes on
 *    that read: the engine's read path materializes formula fields onto what
 *    it returns, and the title is read off that row (`servedRecordTitle`),
 *    never re-derived — a synchronous re-derivation serves no hop and threw a
 *    served one-hop title away.
 *
 * The VM-facing wire gates only the second form behind `api.read` (see
 * `installCtx`): that token gates the body's own reach for another record. The
 * first form names THIS record by its declaration, and the reads a declared
 * title formula makes are the platform's, under the body's own channel.
 *
 * ## Why every read goes through `ctx.api` and not the engine directly
 *
 * `api` is handed in per call by the installer rather than closed over, so it
 * is the transaction-scoped context whenever a body-opened
 * `ctx.api.transaction` is in flight. A title read that bypassed it — the
 * related `findOne`, or a hop of this record's title — would ask the pool for a
 * second connection — invisible on a roomy pool, a deadlock on `pool max=1`,
 * which is SQLite and therefore the default datasource for `objectstack dev`.
 * It also means the read obeys the caller's scope and field-level security
 * exactly as the body's own `ctx.api.object(...).findOne` would: the accessor
 * is a convenience over the read channel a body already has, never a
 * privilege escalation around it. A related record that channel does not
 * return leaves a title over it `undefined`, as the REST read of the same
 * record shows it no title.
 *
 * ## Two faces, one accessor (#24289)
 *
 * A hook's code runs in one of two places: a `body`, in the VM, which reaches
 * this seam through `installCtx`; and an in-process `handler` function, which
 * reaches it through {@link withInProcessHookTitle}. Both call THIS function, so
 * the two answer one question one way: there is no second title implementation
 * for a handler to drift from.
 */
function buildTitleSurface(
  engineCtx: any,
  ql: any,
  origin: { kind: 'hook' | 'action'; name: string },
): NonNullable<ScriptContext['title']> {
  const label = `ctx.title (${origin.kind} '${origin.name}')`;

  return async (field: string | undefined, api: unknown): Promise<string | undefined> => {
    const objectName = typeof engineCtx?.object === 'string' ? engineCtx.object : undefined;
    if (!objectName || !ql || typeof ql.getObject !== 'function') {
      throw new Error(`${label}: no object schema is reachable from this hook context`);
    }
    const schema = ql.getObject(objectName);
    if (!schema) {
      throw new Error(`${label}: object '${objectName}' is not registered`);
    }
    const record = hookRecordState(engineCtx);
    const source = (api ?? engineCtx?.api) as
      | { object?: (n: string) => any; serveFormulaField?: FormulaServingChannel['serveFormulaField'] }
      | undefined;

    if (field === undefined) {
      // [#24197] Served on the body's own channel, so a title formula's one hop
      // is read as the body reads, on the body's connection.
      if (source && typeof source.serveFormulaField === 'function') {
        return resolveServedRecordTitle(schema, record, source as FormulaServingChannel);
      }
      // A channel that cannot read (the unscoped api a `runAs: 'user'` hook gets
      // with no user) serves no hop: a title over the record's own columns
      // still resolves, one over a reference answers `undefined`.
      return resolveRecordTitle(schema, record, executionContextFromHook(engineCtx));
    }

    const target = resolveRelatedTitleTarget(schema, record, field, label);
    // A declared but EMPTY reference: an ordinary state, answered as absence.
    if (!target) return undefined;

    if (!source || typeof source.object !== 'function') {
      throw new Error(`${label}: no read channel is available to resolve '${field}'`);
    }
    const related = await source.object(target.object).findOne({ where: { id: target.id } });
    if (!related) return undefined;
    // [#24197] The read already served the related object's title — its one
    // hop included, under this caller's permissions — so it is read off the
    // row, never re-derived (see `servedRecordTitle`).
    return servedRecordTitle(ql.getObject(target.object), related as Record<string, unknown>);
  };
}

/**
 * [#24289] An in-process hook `handler` function, handed the same
 * `ctx.title(field?)` a hook `body` is handed.
 *
 * ## Why
 *
 * A source boot (`@objectstack/verify`'s `bootStack(config)`, `os serve` over an
 * `objectstack.config.ts`) runs a hook's inline `handler` in the host process;
 * `objectstack dev` and an artifact boot run the `body` the build lowered it to.
 * The accessor was installed only on the second path, so one hook answered on a
 * served runtime and threw `ctx.title is not a function` under the test harness
 * an app tests it with. The hook-context reference documents the body's `ctx` as
 * a subset of the in-process one, so the in-process one carries the accessor too.
 *
 * ## What the handler sees
 *
 * The {@link buildTitleSurface} answer, as the VM delivers it: the same
 * one-argument call (`undefined` or `null` names this record, any other value is
 * the reference field, as `installCtx` reads it), and `null` — never the record's
 * id — when there is no title. The read channel is the hook context's own `api`,
 * read at call time, so a `runAs` hook reads under the identity it declared, as
 * its body would.
 *
 * Two body-only rules stay body-only. No capability gates the reference form:
 * `api.read` is the sandbox's token, and an in-process handler already holds
 * `ctx.api` whole. And a stored-metadata family row is not refused: that boundary
 * binds a sandboxed body, and an in-process handler reads through `ctx.api`
 * without it.
 *
 * ## How
 *
 * The handler is called with a view of the engine's context that answers
 * `title`, `text`, `timezone` and `currency` and passes every other read, and
 * every write, to the context itself, so `ctx.input` / `ctx.result` writes land where the
 * engine reads them. The
 * engine's own context object is never touched: a fire-and-forget `after*` hook
 * still running while the next hook fires on the same context neither sees nor
 * removes another handler's accessor, and nothing serialising the context
 * finds a new key on it.
 */
export function withInProcessHookTitle(
  handler: (ctx: any) => unknown,
  ql: unknown,
  hook: string | Pick<Hook, 'name' | 'refusals' | 'texts'>,
  opts: InProcessHookOptions = {},
): (ctx: any) => Promise<unknown> {
  const hookName = typeof hook === 'string' ? hook : String(hook.name);
  // [#33214] Only a hook that declares a refusal catalogue is answered here;
  // every other handler runs exactly as before.
  const catalogued = typeof hook !== 'string' && hook.refusals !== undefined && hook.refusals !== null;
  return async function inProcessHookHandler(engineCtx: any): Promise<unknown> {
    if (engineCtx === null || typeof engineCtx !== 'object') return handler(engineCtx);
    const answerBy = hookAnswerBy(hook);
    const wait = engineCtx[HOOK_RUN_WAIT] as HookRunWait | undefined;
    const surface = buildTitleSurface(engineCtx, ql, { kind: 'hook', name: hookName });
    const readTitle = async (field?: unknown): Promise<string | null> =>
      (await surface(field === undefined || field === null ? undefined : String(field), undefined)) ?? null;
    const title = catalogued ? inProcessHostSurface(readTitle) : readTitle;
    // [#46004] A batch hook asks a record for its title, not `ctx`.
    const isBatch = batchHookRows(engineCtx) !== undefined;
    if (isBatch) {
      const ofRecord = async (row: any, field: unknown): Promise<string | null> =>
        (await buildTitleSurface(row, ql, { kind: 'hook', name: hookName })(
          field === undefined || field === null ? undefined : String(field), engineCtx.api)) ?? null;
      bindBatchRecordTitles(engineCtx, catalogued ? inProcessHostSurface(ofRecord) : ofRecord);
    }
    // [#34374] The hook's declared texts, in the organization's language — the
    // body's `ctx.text`, built by the same function.
    const readText = buildHookTextSurface(
      typeof hook === 'string' ? { name: hook } : (hook as Pick<Hook, 'name' | 'texts'>),
      engineCtx,
      { i18n: opts.i18n, getService: opts.getService, logger: opts.logger },
    );
    // [#44366] [#45099] The body's `ctx.timezone` and `ctx.currency`, by the
    // same rule. Awaited only when they have to be read, so a hook a request
    // fires starts as before.
    const read = hookLocalization(engineCtx, { ql, getService: opts.getService });
    const { timezone, currency } = read instanceof Promise ? await read : read;
    const text = catalogued ? inProcessHostSurface(readText) : readText;
    const view = new Proxy(engineCtx, {
      get: (target, prop) => {
        if (prop === 'title' && !isBatch) return title;
        if (prop === 'text') return text;
        if (prop === 'timezone') return timezone;
        if (prop === 'currency') return currency;
        const value = Reflect.get(target, prop);
        // [#33214] The host surfaces a handler calls: what they raise is the
        // platform's, never the handler's refusal.
        return catalogued && (prop === 'api' || prop === 'ql') ? inProcessHostSurface(value) : value;
      },
      has: (target, prop) => prop === 'title' || prop === 'text' || prop === 'timezone' || (prop === 'currency' && currency !== undefined)
        || Reflect.has(target, prop),
    });
    if (!catalogued) return withoutZoneWait(engineCtx, () => handler(view));
    try {
      return await withoutZoneWait(engineCtx, () => handler(view));
    } catch (err: unknown) {
      throw await resolveInProcessHookRefusal(hook as Pick<Hook, 'name' | 'refusals'>, err, engineCtx, {
        ...opts, answerBy, whileReading: refusalForTimeout(wait),
      });
    }
  };
}

/** [#33214] What the in-process seam answers a hook's refusal catalogue with. */
export interface InProcessHookOptions {
  /** The `i18n` service a declared refusal is translated through, read at refusal time. */
  i18n?: HookRefusalI18nSource;
  /**
   * [#34374] Kernel service lookup, read at call time — the `settings` and
   * `i18n` services a declared text's organization language is read from.
   * Absent: `ctx.text` answers the declared message.
   */
  getService?: (name: string) => unknown;
  logger?: { warn?: (...args: any[]) => void };
}

/**
 * The evaluation scope a formula title is computed in, derived from what the
 * hook context actually carries.
 *
 * `HookContext` declares no `ExecutionContext`, so this is the closest scope
 * reachable on this path rather than a copy of the read path's: `os.user` /
 * `os.org` resolve from the hook session, and no zone is passed, so a title
 * formula that reads `today()` answers the UTC day.
 *
 * [#44366] That is a gap of this function, no longer of the hook: the body has
 * its organization's zone as `ctx.timezone` ({@link hookLocalization}), and a title
 * could be computed in it. Until one is, a `nameField` formula reading
 * `os.user` works, and one reading the day can differ from a REST read near
 * midnight.
 */
function executionContextFromHook(engineCtx: any): any {
  const session = engineCtx?.session;
  if (!session || typeof session !== 'object') return undefined;
  return {
    userId: session.userId,
    tenantId: session.organizationId,
    positions: Array.isArray(session.positions) ? session.positions : undefined,
    isSystem: session.isSystem,
  };
}

/** What a body reads as `ctx.timezone` and `ctx.currency`. */
interface BodyLocalization {
  timezone: string;
  currency?: string;
}

/**
 * The mark on the error a hook's run ends with when its change to `ctx.result`
 * cannot be carried back, holding the hook context of that run. Read by
 * `wrapDeclarativeHook` (`packages/objectql/src/hook-wrappers.ts`), which spells
 * the same registered symbol.
 */
const HOOK_RESULT_NOT_CARRIED = Symbol.for('objectstack.hookResultNotCarried');

/**
 * Where `wrapDeclarativeHook` puts, for the synchronous start of a run, the
 * object that says whether the hook still waits for it (`{ over }`; same file,
 * same registered symbol). Absent for a hook with no `timeoutMs` of its own.
 * The time-out ends the hook with `refusal`, once the run has put one there.
 */
const HOOK_RUN_WAIT = Symbol.for('objectstack.hookRunWait');

interface HookRunWait {
  readonly over: boolean;
  refusal?: () => unknown;
}

/** Hands the hook's time-out the refusal whose units are being read; see {@link HOOK_RUN_WAIT}. */
function refusalForTimeout(wait: HookRunWait | undefined): ((answerNow: () => unknown) => void) | undefined {
  return wait && ((answerNow) => { wait.refusal = answerNow; });
}

/**
 * [#44366] [#45099] What every body reads as `ctx.timezone` and `ctx.currency`:
 * the effective time zone of the organization it runs for, always a name (`UTC`
 * when nobody set one), and its default currency, `undefined` when nobody set
 * one.
 *
 * One rule for a hook, an action and a job, one resolution for both values, and
 * no second resolver:
 *
 *  1. the value the execution context behind the body's `ctx.api` names. A
 *     signed-in request resolved both already, nothing is read, and its zone is
 *     the one `today()` is computed in there. Such a context names no currency
 *     when the organization has none; `workspaceLocale` tells it apart, which
 *     only the assembly of a request writes, out of the same answer. A context
 *     that names the zone alone (a flow's, completed by the engine) is asked
 *     for its currency;
 *  2. `UTC` and no currency for a context that names neither a user nor the
 *     system: an anonymous request stays on UTC (ADR-0053 D-D1 item 16);
 *  3. otherwise {@link resolveLocalizationContext}, what a request resolves its
 *     own with, for the body's organization: the environment's pin, the
 *     organization's setting, the deployment's. With no organization the
 *     organization's step is the one it takes for a caller that names none.
 *     Its answer is cached per engine and organization, and it never throws.
 *
 * The `timezone` of a job's schedule is not a step: it only says when the job
 * fires.
 */
export function bodyLocalization(
  opts: Pick<FactoryOptions, 'ql' | 'getService'>,
  context: any,
  organizationId: string | undefined,
  mayWait = true,
): BodyLocalization | Promise<BodyLocalization> {
  const timezone = nonEmptyString(context?.timezone);
  const currency = nonEmptyString(context?.currency);
  const named = { timezone: timezone ?? 'UTC', currency };
  if (timezone && (currency || nonEmptyString(context?.workspaceLocale))) return named;
  if (!nonEmptyString(context?.userId) && context?.isSystem !== true) return named;
  if (!mayWait || NO_ZONE_WAIT.getStore()) return named; // see `withoutZoneWait`
  let settings: unknown;
  try {
    settings = opts.getService?.('settings');
  } catch {
    settings = undefined;
  }
  return resolveLocalizationContext({ ql: opts.ql, settings, organizationId })
    .then((resolved) => ({ timezone: timezone ?? resolved.timezone, currency: currency ?? resolved.currency }));
}

/**
 * [#44366] {@link bodyLocalization} for a hook, read off the execution context
 * its engine api holds; a hook context assembled by hand has only its session.
 *
 * Only what that context names, and nothing is resolved, where the resolution
 * itself may be waiting for this hook ({@link withoutZoneWait}).
 */
function hookLocalization(
  engineCtx: any,
  opts: Pick<FactoryOptions, 'ql' | 'getService'>,
): BodyLocalization | Promise<BodyLocalization> {
  const context = engineCtx?.api?.executionContext ?? executionContextFromHook(engineCtx);
  const organizationId = nonEmptyString(context?.tenantId) ?? nonEmptyString(engineCtx?.session?.organizationId);
  return bodyLocalization(opts, context, organizationId, !firesOnPlatformRead(engineCtx));
}

/** Set while a hook runs that the localization's own resolution may be waiting for. */
const NO_ZONE_WAIT = new AsyncLocalStorage<true>();

/** Does this hook fire on a read of a platform table? */
function firesOnPlatformRead(engineCtx: any): boolean {
  return (engineCtx?.event === 'beforeFind' || engineCtx?.event === 'afterFind')
    && typeof engineCtx.object === 'string'
    && isPlatformNamespaceObject(engineCtx.object);
}

/**
 * [#44366] Run a hook so that no zone or currency is resolved under it when the resolution
 * may be waiting for the hook to end.
 *
 * The resolver reads settings through the engine, and a hook on `*` fires on
 * that read. Asked for the zone there, the hook would join the resolution that
 * waits for it, and neither would end. The resolver only reads, and only
 * platform tables, so a hook on such a read is the one place this can start;
 * every hook and action its handler then sets off runs under the same mark.
 */
function withoutZoneWait<T>(engineCtx: any, run: () => T): T {
  return firesOnPlatformRead(engineCtx) ? NO_ZONE_WAIT.run(true, run) : run();
}

/**
 * [#45011] Whether a body's organization language is read before it runs: it may
 * open a transaction, and the settings read is not one that a hook above this
 * body may be holding up ({@link withoutZoneWait}).
 */
function readsLanguageFirst(body: Parameters<typeof mayOpenTransaction>[0]): boolean {
  return mayOpenTransaction(body) && !NO_ZONE_WAIT.getStore();
}

/**
 * [#26153] The one log line for a sandboxed hook's or action's throw, written
 * by both catches below before they rethrow.
 *
 * A BUSINESS REFUSAL — a throw the HTTP doors answer in the 4xx band — is an
 * ordinary outcome: one `info` line naming the body, its declared `code` and
 * the status, and no stack. A FAULT (5xx) keeps `error` with the error and its
 * stack. The band is read off {@link mapDataError}, ADR-0112's table the doors
 * answer with, ⛔ never a second list of codes or names that could drift from
 * the status the caller saw; `body-throw-log-level.test.ts` pins that band
 * against the `/actions` door's answer for each shape reaching these catches.
 *
 * A nested body's refusal re-thrown unchanged ({@link isRelayedSandboxRefusal})
 * was already logged by the nested body's own catch, so the outer one writes
 * nothing for it: one refused action is one line. A relayed FAULT is still
 * logged at both catches, as before.
 */
function logBodyThrow(
  opts: FactoryOptions,
  origin: { kind: 'hook' | 'action'; name: string },
  err: any,
  position: ReturnType<typeof bodyErrorPositionFields>,
): void {
  const subject = { appId: opts.appId, [origin.kind]: origin.name, ...position };
  const { status } = mapDataError(err);
  if (status >= 500) {
    opts.logger?.error?.(`[BodyRunner] sandboxed ${origin.kind} threw`, err, subject);
    return;
  }
  if (isRelayedSandboxRefusal(err)) return;
  opts.logger?.info?.(`[BodyRunner] sandboxed ${origin.kind} refused`, {
    ...subject,
    code: typeof err?.code === 'string' ? err.code : undefined,
    status,
    message: typeof err?.message === 'string' ? err.message : String(err),
  });
}

/** What {@link judgeHookBody} answers for a hook whose `body` binds, and for one whose does not. */
export type HookBodyJudgement =
  | { binds: true; body: ReturnType<typeof HookBodySchema.parse> }
  | {
    binds: false;
    /**
     * Why it does not bind, for the person who installs the package: where in
     * the hook and what is expected there, never what the hook holds.
     */
    refusal: string;
    /** What the declaration refuses; empty when the body is well formed and refused for another reason. */
    issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>;
    /** Set when the bind THROWS the refusal rather than logging an invalid shape. */
    error?: Error;
  };

/**
 * The ONE judgement whether a hook's present `body` binds. Two readers, so they
 * cannot disagree: {@link hookBodyRunnerFactory} binds nothing for a hook this
 * refuses, and the install-local door refuses a package that carries one
 * (`collectHooksWithoutBody` in `../app-artifact-handlers.ts`). Before the door
 * asked, it judged only that a `body` was PRESENT, so a hook whose `body` had
 * lost its `source` installed with a 200 and never fired.
 *
 * Three refusals, in the order the bind makes them:
 *
 *  - [#21520] the hook targets a table of the stored-metadata family: the
 *    metadata protocol is the family's only writer for a body. The factory is
 *    the one point every body hook passes through to become a handler, whichever
 *    door bound it (the boot artifact, an installed artifact, a runtime-authored
 *    hook), so the refusal is made there, at registration, and never per door.
 *    Platform hooks are code, not bodies, and never reach it;
 *  - the declaration (`HookBodySchema`) refuses the `body`;
 *  - [#32004] the body is granted `email.send`: a message cannot be taken back
 *    if the write that runs the hook rolls back. The parse refuses the grant
 *    too (`HookSchema`); this is for a hook that arrives without that parse.
 *
 * Call it on a PRESENT body: a hook with none is a different fact.
 */
export function judgeHookBody(hook: { name?: unknown; object?: unknown; body?: unknown }): HookBodyJudgement {
  const bindingRefusal = storedMetadataBodyHookBindingRefusal(hook);
  if (bindingRefusal) {
    return { binds: false, refusal: 'it targets a table of stored metadata, and no hook body may run on one', issues: [], error: bindingRefusal };
  }

  const parsed = HookBodySchema.safeParse(hook.body);
  if (!parsed.success) {
    const issues = parsed.error.issues;
    const first = issues[0];
    const at = ['body', ...(first?.path ?? []).map(String)].join('.');
    // The declaration's sentence for an undeclared key quotes the key, which is the author's text.
    const why = first?.code === 'unrecognized_keys' ? 'it has a key that this body form does not declare' : first?.message;
    return { binds: false, refusal: `${at}: ${why ?? 'it is not a declared hook body'}`, issues };
  }
  const body = parsed.data;

  if (body.language === 'js' && (body.capabilities ?? []).includes('email.send')) {
    const error = Object.assign(
      new Error(
        `Hook '${String(hook.name)}' was not bound: its body is granted \`email.send\`, and a hook body cannot send mail, `
          + 'because a message cannot be taken back if the write that runs the hook rolls back. Send mail on a '
          + 'record change from an action, a job or a flow.',
      ),
      { code: 'PERMISSION_DENIED', status: 403, statusCode: 403 },
    );
    return { binds: false, refusal: 'its body is granted `email.send`, and a hook body cannot send mail', issues: [], error };
  }
  return { binds: true, body };
}

export function hookBodyRunnerFactory(
  runner: ScriptRunner,
  opts: FactoryOptions,
): (hook: Hook) => ((engineCtx: any) => Promise<void>) | undefined {
  return (hook: Hook) => {
    const raw = (hook as any).body;
    if (!raw) return undefined;

    // Whether the body binds is {@link judgeHookBody}'s answer, the one the
    // install-local door refuses a package by. A refusal that is an error is
    // thrown rather than answered `undefined`: the binder records the throw
    // against the hook and logs it at `error` (rethrows under `strict`),
    // whereas `undefined` would be reported as a missing runner.
    const judged = judgeHookBody(hook);
    if (!judged.binds) {
      if (judged.error) throw judged.error;
      opts.logger?.warn?.('[BodyRunner] invalid hook.body shape', {
        appId: opts.appId,
        hook: hook.name,
        issues: judged.issues.slice(0, 3),
      });
      return undefined;
    }
    const body = judged.body;

    // [#21520] A wildcard target names no family table, so it binds — but it
    // admits every object, the family's among them, and the boundary is that a
    // body never touches those tables. So the body is not run for a family
    // table's event (below), and the author is told once, at bind.
    if (isWildcardHookTarget((hook as any).object)) {
      opts.logger?.info?.(
        `[BodyRunner] hook '${hook.name}' targets every object ('*'); its body is never run for the stored-metadata `
          + `tables (${storedMetadataFamilyTableList()}). Change metadata through the metadata API.`,
        { appId: opts.appId, hook: hook.name },
      );
    }

    let toldUnusedResultChange = false;

    return async function boundBodyHandler(engineCtx: any): Promise<void> {
      const answerBy = hookAnswerBy(hook);
      // [#21520] The dispatch-side half of the binding refusal above: whatever
      // admitted this event (a wildcard, a global registration), a body does not
      // run on a stored-metadata table's event, so it never receives that row
      // as its input or writes it back.
      if (typeof engineCtx?.object === 'string' && isStoredMetadataBodyObject(engineCtx.object)) return;
      const wait = engineCtx?.[HOOK_RUN_WAIT] as HookRunWait | undefined;
      const text = buildHookTextSurface(hook, engineCtx, {
        i18n: opts.i18n, getService: opts.getService, logger: opts.logger,
        readLanguageFirst: readsLanguageFirst(body) && !firesOnPlatformRead(engineCtx),
      });
      const batchRows = batchHookRows(engineCtx);
      const sandboxCtx = batchRows
        ? buildBatchSandboxContext(engineCtx, batchRows, opts, hook.name, text)
        : buildSandboxContext(
          engineCtx,
          opts.ql,
          buildBodyLogSurface(opts, { kind: 'hook', name: hook.name }),
          buildTitleSurface(engineCtx, opts.ql, { kind: 'hook', name: hook.name }),
          text,
        );
      installBodyDoors(
        sandboxCtx,
        opts,
        { kind: 'hook', name: hook.name },
        hookDoorCaller(engineCtx, hook.name, opts.logger),
        engineCtx?.transaction,
        { organizationId: hookCalendarOrganization(engineCtx, batchRows), underPlatformRead: firesOnPlatformRead(engineCtx) },
      );
      // On an `after*` event the body's change to `ctx.result` is carried back,
      // as an in-process handler's change reaches the engine. An `async` hook
      // runs beside the answer, so its change has nothing left to reach: it is
      // only detected, and said once. On a `before*` event there is no result
      // yet, and the engine sets its own over whatever a handler assigned.
      const isAfterEvent = typeof engineCtx?.event === 'string' && engineCtx.event.startsWith('after');
      // [#46004] The `result` of a batch hook's records is read-only.
      const resultChange = !isAfterEvent || batchRows ? undefined : hook.async === true ? 'detect' : 'carry';
      // [#44366] After everything above has read the engine's context: awaiting
      // first would let a fire-and-forget hook read it once the engine moved on.
      Object.assign(sandboxCtx, await hookLocalization(engineCtx, opts));
      await text.languageRead;
      // Once a body has run out of time, nothing it does counts: not started here, not written back below.
      if (wait?.over) return;
      try {
        opts.logger?.debug?.('[BodyRunner] hook fired', { appId: opts.appId, hook: hook.name });
        const result = await withoutZoneWait(engineCtx, () => runner.run(body, sandboxCtx, {
          origin: {
            kind: 'hook',
            name: hook.name,
            object: typeof (hook as any).object === 'string' ? (hook as any).object : undefined,
          },
          // When the body declares no timeout, leave opts.timeoutMs unset so the
          // runner's own configurable hook default applies (QuickJSScriptRunner
          // defaults to 250ms). Hardcoding the fallback here would make that
          // constructor option dead for hooks.
          timeoutMs: (body as any).timeoutMs,
          resultChange,
        }));
        if (result.resultChange) {
          if (!wait?.over) engineCtx.result = result.resultChange.commit();
        } else if (result.resultChanged && !toldUnusedResultChange) {
          toldUnusedResultChange = true;
          opts.logger?.warn?.(
            `[BodyRunner] hook '${hook.name}' is declared 'async: true' and changed ctx.result, but the caller does not wait `
              + 'for an async hook, so the change was not used. Drop \'async: true\' to let the hook change the result.',
            { appId: opts.appId, hook: hook.name, event: engineCtx.event },
          );
        }
        if (wait?.over) return;
        if (!batchRows) applyMutationsToInput(engineCtx, result, sandboxCtx.input);
        else if (!isAfterEvent) {
          result.mutatedRecords?.forEach(({ input, keys }, at) => {
            applyMutationsToInput(batchRows[at], { value: undefined, durationMs: 0, mutatedInput: input, mutatedInputKeys: keys }, sandboxCtx.records![at]!.input);
          });
        }
      } catch (err: any) {
        // The body ran, and what it did to `ctx.result` cannot be handed on. The
        // operation fails whatever the hook's `onError` says, and the body is
        // not run again: the policy wrapper reads this mark (`hook-wrappers.ts`).
        // One that has it already is another hook's: this body made the write
        // it is about, and let its refusal leave.
        if (isHookResultNotCarried(err) && !(HOOK_RESULT_NOT_CARRIED in err)) {
          Object.defineProperty(err, HOOK_RESULT_NOT_CARRIED, { value: engineCtx, configurable: true });
          sayWriteIsStored(err, engineCtx, opts);
        }
        // [#26170] A hook that declares `refusals` refuses by code only: the
        // body's throw is answered with the declared entry in the caller's
        // locale, or refused loudly when the catalogue cannot answer it.
        // Everything else leaves exactly as thrown.
        const answered = await resolveHookRefusal(hook, err, engineCtx, {
          i18n: opts.i18n, logger: opts.logger, answerBy, whileReading: refusalForTimeout(wait),
        });
        const origin = { kind: 'hook', name: hook.name } as const;
        logBodyThrow(opts, origin, answered, bodyErrorPositionFields(err, origin, body.source));
        throw answered;
      }
    };
  };
}

/**
 * [#46004] The sandbox context of a hook with `batch: true`: what is about the
 * call as for any hook body, and the records of the insert in place of what is
 * about one record.
 */
function buildBatchSandboxContext(
  engineCtx: any,
  rows: readonly any[],
  opts: FactoryOptions,
  hookName: string,
  text: ScriptContext['text'],
): ScriptContext {
  const { object, event, session, provenance, user, api, transaction, ql } = engineCtx;
  const origin = { kind: 'hook', name: hookName } as const;
  const call = buildSandboxContext(
    { object, event, session, provenance, user, api, transaction, ql },
    opts.ql,
    buildBodyLogSurface(opts, origin),
    undefined,
    text,
  );
  return {
    ...call,
    input: undefined,
    records: rows.map((row, at) => ({
      index: typeof row.dispatch?.index === 'number' ? row.dispatch.index : at,
      input: unwrapProxyToPlain(row.input) ?? {},
      ...(event === 'afterInsert' ? { result: row.result } : {}),
    })),
    recordRefusals: Object.fromEntries(BATCH_HOOK_ABSENT_MEMBERS.map((member) => [member, batchHookMemberRefused(member)])),
    title: (field, source, at) => buildTitleSurface(rows[at!], opts.ql, origin)(field, source),
    notice: (message, at) => { rows[at!].notice?.(message); },
  };
}

/**
 * Action body runner factory.
 *
 * Returns a handler with the shape ObjectQL's `executeAction` expects:
 * `(actionCtx) => Promise<unknown>`. The action's return value bubbles up
 * to the HTTP dispatcher which JSON-serialises it back to the caller.
 *
 * This is the ONE choke point where an `action.body` becomes an executable
 * handler — both bind paths go through it (`AppPlugin`'s bundle walk over
 * `collectBundleActions`, and `engine.setDefaultActionRunner` for the
 * Studio-authored `action` metadata ObjectQLPlugin re-syncs). So the
 * `type` gate below is enforced here rather than at either call site: a
 * second copy at the collector would be a rule that can drift from this one.
 */
export function actionBodyRunnerFactory(
  runner: ScriptRunner,
  opts: FactoryOptions,
): (action: {
  name: string;
  label?: unknown;
  body?: unknown;
  object?: string;
  objectName?: string;
  type?: string;
  timeoutMs?: number;
  refusals?: unknown;
  texts?: unknown;
}, binding?: {
  /** The package whose action this one replaces, as the binder judged the override. */
  overrideOf?: string;
}) =>
  | ((actionCtx: any) => Promise<unknown>)
  | undefined {
  return (action, binding) => {
    const raw = action.body;
    if (!raw) return undefined;

    // [#4352] `body` binds a handler ONLY for `type: 'script'` — the rule the
    // spec always stated (`ActionSchema.body`: "Only used when type is
    // `script`") and the runtime never enforced. Every other type dispatches
    // on `target` (the URL, page, flow or endpoint), so a body alongside one
    // is self-contradictory metadata: two implementations, only one of which
    // the author can see running.
    //
    // Binding it anyway produced the worst-shaped bug this repo has a name
    // for — an author flips `type` from `script` to `url`, reasonably reads
    // that as "the body no longer runs", and it keeps running, reachable
    // through `ql.object(o).execute(name)` (the ObjectQL proxy calls
    // `executeAction` with no type branching of its own) and counted by the
    // ADR-0110 D5 governance inventory as a live handler.
    //
    // `?? 'script'` is the schema's own default (`ActionType.default('script')`),
    // not a tolerant fallback: the collectors walk RAW bundle objects, which
    // for a `strict: false` `defineStack` or a legacy `manifest.actions[]`
    // never went through `ActionSchema`, so an omitted `type` still has to
    // mean what the spec says it means. An action that EXPLICITLY declares
    // another type is the only one whose behavior changes.
    //
    // The publish gate rejects this shape at authoring time (`ActionSchema`'s
    // non-script-body refinement, #4438), so anything arriving here is either
    // data at rest published before that gate existed or a bundle that never
    // parsed. Refusing silently would just relocate the invisibility, so the
    // refusal is logged with the same prescription the schema gives.
    const type = action.type ?? 'script';
    if (type !== 'script') {
      opts.logger?.warn?.(
        `[BodyRunner] action '${action.name}' declares \`type: '${type}'\` and carries a \`body\` — ` +
          `no handler was bound. \`body\` only runs for \`type: 'script'\`; a '${type}' action dispatches ` +
          `on \`target\`. Set \`type: 'script'\` to run the body, or drop the \`body\`.`,
        { appId: opts.appId, action: action.name, object: action.object, type },
      );
      return undefined;
    }

    const parsed = HookBodySchema.safeParse(raw);
    if (!parsed.success) {
      opts.logger?.warn?.('[BodyRunner] invalid action.body shape', {
        appId: opts.appId,
        action: action.name,
        issues: parsed.error.issues.slice(0, 3),
      });
      return undefined;
    }
    const body = parsed.data;
    // Whose body this is: the package whose bundle this runner binds, else what
    // the server stamped on the stored action as it read its row.
    const owner = opts.originPackageId ? shippedByPackage(opts.originPackageId) : appAutomationOwnerOf(action);

    // The key both binders register this handler under.
    const handlerKey = `${standaloneActionOwnerKey(action)}:${action.name}`;

    return async function boundActionHandler(actionCtx: any): Promise<unknown> {
      const calledByDoor = isCalledByDoor(actionCtx, handlerKey); // Before the first `await`.
      // [#21594] A body is handed nothing of the stored-metadata family: an
      // action whose subject record is a family row is refused here, before
      // the body runs and before its sandbox context is built.
      const subjectRefusal = actionSubjectRecordRefusal(actionCtx, action);
      if (subjectRefusal) throw subjectRefusal;
      const doorCaller = actionDoorCaller(actionCtx);
      // [#34374 PR2] The action's declared texts, in the organization's
      // language — the hook body's `ctx.text`, built by the same core — for
      // the door caller's organization, so every action door answers alike.
      // [#47157] A text marked for the caller is in the language the action's
      // refusals are worded in.
      const languages = { organizationId: doorCaller.organizationId, callerLocale: actionCtx?.executionContext?.locale };
      const text = buildActionTextSurface(action, languages, {
        i18n: opts.i18n, getService: opts.getService, logger: opts.logger, readLanguageFirst: readsLanguageFirst(body),
      });
      const sandboxCtx = buildActionSandboxContext(
        actionCtx,
        opts.ql,
        owner,
        buildBodyLogSurface(opts, { kind: 'action', name: action.name }),
        text,
      );
      if (!calledByDoor) markCalledByOther(sandboxCtx);
      installBodyDoors(
        sandboxCtx,
        opts,
        { kind: 'action', name: action.name },
        doorCaller,
        actionCtx?.executionContext?.transaction,
        undefined,
        binding?.overrideOf,
      );
      // [#44366] Every dispatch path hands an execution context. Host code that
      // calls `engine.executeAction` with none runs the action as the system.
      Object.assign(sandboxCtx, await bodyLocalization(opts, actionCtx?.executionContext ?? { isSystem: true }, doorCaller.organizationId));
      try {
        opts.logger?.debug?.('[BodyRunner] action fired', {
          appId: opts.appId,
          action: action.name,
          object: action.object,
        });
        await text.languageRead;
        const result = await runner.run(body, sandboxCtx, {
          origin: { kind: 'action', name: action.name, object: action.object },
          // As with hooks above: no declared timeout → let the runner's
          // configurable action default (5000ms) apply.
          timeoutMs: (body as any).timeoutMs ?? action.timeoutMs,
        });
        warnDiscardedRecordWrites(result, action.name, action.object, opts);
        return result.value;
      } catch (err: any) {
        // [#34273] An action that declares `refusals` refuses by code only,
        // exactly as a hook does: the body's throw is answered with the
        // declared entry in the caller's locale, or refused loudly when the
        // catalogue cannot answer it. Everything else leaves as thrown.
        const timeout = actionTimeoutCodeOf(err);
        // [#46424] Set on the error itself, which the runner knows by identity.
        if (timeout) err.userMessage = actionTimeoutMessage(timeout, action, actionCtx?.executionContext, opts.i18n);
        // [#46713] Put on the mark, never on the error: a crash may carry a `userMessage` of the body's own.
        const crash = actionBodyCrashOf(err);
        if (crash) crash.userMessage = actionCrashMessage(crash, action, actionCtx?.executionContext, opts.i18n);
        const answered = await resolveActionRefusal(action, err, actionCtx, {
          i18n: opts.i18n, logger: opts.logger, ql: opts.ql, caller: doorCaller,
        });
        const origin = { kind: 'action', name: action.name } as const;
        logBodyThrow(opts, origin, answered, bodyErrorPositionFields(err, origin, body.source));
        throw answered;
      }
    };
  };
}

/**
 * What an action body's `ctx.api` is built from, with `owner` as the owner of
 * what the body writes: the api the door brought, and the envelope one is
 * built from where it brought none. Either may carry the caller's owner, as
 * when a flow of one package calls another package's action
 * (`app-automation-owner.ts`, `@objectstack/core`).
 */
function apiSourceOfBody(actionCtx: any, owner: AppAutomationOwner | undefined): { api?: unknown; executionContext?: unknown } {
  const { api, executionContext } = actionCtx ?? {};
  return {
    api: apiOfBodyOwner(api, owner),
    executionContext:
      executionContext && typeof executionContext === 'object'
        ? withAppAutomationOwner(executionContext, owner)
        : executionContext,
  };
}

/**
 * [#21594] The refusal for an action body about to be handed a row of the
 * stored-metadata family as its subject record, or `undefined`.
 *
 * Both action doors (REST `/actions` and MCP `run_action`) load the subject
 * record before they dispatch, through the generic data door, and stamp the
 * routed object and record id into `params` AFTER the caller's own params, so
 * `params.objectName` is the door's routed object, never the caller's. That
 * object is the subject: an action declared on a family table is routed under
 * it, and so is an object-less action a caller addresses under it
 * (`/actions/<family table>/<action>/<id>`), which no binding-time refusal
 * could see. Absent a routed object (an engine `execute` call from host code),
 * the action's declared object stands in.
 *
 * Judged here — the action body's own handler, the one point every action
 * body passes through to run, whichever door bound it — because only here is
 * the handler known to be a body: the doors dispatch body and host handlers
 * alike, and a host code handler's subject record is outside the boundary.
 * A record is "handed" when the call carries a record id or a non-empty
 * record; a family-routed call with neither hands the body nothing and runs.
 */
function actionSubjectRecordRefusal(actionCtx: any, action: { name: string; object?: string }): Error | undefined {
  const params = actionCtx?.params;
  const routed = typeof params?.objectName === 'string' && params.objectName.length > 0 ? params.objectName : undefined;
  const subject = routed ?? action.object;
  if (typeof subject !== 'string' || !isStoredMetadataBodyObject(subject)) return undefined;
  const record = actionCtx?.record;
  const handed = (typeof params?.recordId === 'string' && params.recordId.length > 0)
    || (record !== null && typeof record === 'object' && Object.keys(record).length > 0);
  return handed ? storedMetadataBodySubjectRecordRefusal(subject, action.name) : undefined;
}

/** What {@link judgeJobBody} answers for a `body` that binds, and for one that does not. */
export type JobBodyJudgement =
  | { binds: true; body: ScriptBodyParsed }
  | { binds: false; refusal: string; issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> };

/**
 * [#21585] The ONE judgement whether a job's present `body` binds — the
 * declaration's own: `raw` is parsed against `JobSchema.body` (the L2 script
 * body shape, with `body.timeoutMs` refused on a job), so this answers exactly
 * what `os validate` answers about the same slot.
 *
 * Two readers, so they cannot disagree: {@link jobBodyRunnerFactory} binds
 * nothing for a body this refuses, and the install-local door refuses a
 * package whose enabled job carries one (`collectJobsWithoutBody` in
 * `../app-artifact-handlers.ts`). Before the door asked, it judged only that a
 * `body` was PRESENT — an L1 expression body, or one carrying `timeoutMs`,
 * installed with a 200 and the job was never scheduled, with only a server
 * `warn` to say so.
 *
 * `refusal` is the declaration's first refusal sentence, prefixed with the
 * key it names — the text the author acts on. Call it on a PRESENT body: an
 * absent one is a different fact (the job has no `body`), which the slot's
 * `.optional()` would answer as binding.
 */
export function judgeJobBody(raw: unknown): JobBodyJudgement {
  const parsed = JobSchema.shape.body.safeParse(raw);
  if (parsed.success && parsed.data !== undefined) return { binds: true, body: parsed.data };
  const issues = parsed.success ? [] : parsed.error.issues;
  const first = issues[0];
  const at = first && first.path.length > 0 ? `body.${first.path.map(String).join('.')}: ` : '';
  return {
    binds: false,
    refusal: first ? `${at}${first.message}` : 'the job `body` is not a sandboxed JS body',
    issues,
  };
}

/**
 * Job body runner factory (#21489) — the ONE point a job's `body`
 * (`JobSchema.body`: the hook body shape, L2 only) becomes the `JobHandler`
 * handed to `IJobService.schedule`. Its caller is the binder's job half,
 * `scheduleAppArtifactJobs` (`../app-artifact-handlers.ts`), which every door
 * that brings an artifact in calls — the boot and install-local alike.
 *
 * ## What a job body receives
 *
 * `ctx.api`, `ctx.log` and `ctx.crypto`, each behind the capability token the
 * body declares, and nothing else: that is the surface `JobSchema.body`
 * declares, so nothing is added here. Not the job's name and not a manual
 * trigger's `data` — the in-process `JobHandlerContext` carries both, a body
 * does not until the contract declares them.
 *
 * `ctx.api` runs as SYSTEM ({@link buildJobSandboxContext}): a job has no
 * caller, so there is no envelope to elevate, and identity-less is the posture
 * #3914 measured as worse than either coherent one. What bounds a body is its
 * declared `capabilities` and the stored-metadata boundary every body's api
 * carries ({@link buildSandboxApi}).
 *
 * …as SYSTEM IN the job's organization, when the binder hands one over
 * (`job.organization` — `JobSchema.organization`, judged at bind by the
 * scheduled-work posture rule): the envelope is `{ isSystem: true, tenantId }`,
 * so a tenant-scoped write carries that organization the way a session write
 * does, and is no longer refused under the `group` / `isolated` postures for
 * want of one (ruling Q2-O1 on the connector-sync card). With none it stays
 * `{ isSystem: true }`. Either way the envelope carries the `'job'` provenance
 * mark ({@link jobExecutionContext}): a scheduled job follows the same write
 * rules as the app's other code.
 *
 * ## The time limit
 *
 * The job's own `timeoutMs` reaches the runner as `opts.timeoutMs` — the ONE
 * limit of a body job (`JobSchema.timeoutMs`). `body.timeoutMs` is refused on a
 * job by the spec, so a body carrying one never parsed; it is refused here as
 * well ({@link judgeJobBody}), rather than run under a second limit. A job with
 * no `timeoutMs` gets the runner's job default.
 *
 * ## What it resolves
 *
 * The body's return value is read as the job's `JobRunOutcome`
 * (`contracts/job-service.ts`, the only reader of a job's return value), copied
 * only in that declared shape: any other value is a plain success, exactly like
 * an in-process handler resolving `undefined`. A throw rejects — the adapters'
 * `failed`, and the retry policy's trigger.
 *
 * Returns `undefined` — after a `warn` naming why — when the body cannot be
 * bound. The binder then schedules NOTHING for the job: a present `body` wins
 * over a `handler`, so falling back to the handler here would run code the
 * author replaced.
 */
export function jobBodyRunnerFactory(
  runner: ScriptRunner,
  opts: FactoryOptions,
): (job: { name: string; body?: unknown; timeoutMs?: number; organization?: string }) => JobHandler | undefined {
  return (job) => {
    const raw = job.body;
    if (!raw) return undefined;

    const judged = judgeJobBody(raw);
    if (!judged.binds) {
      opts.logger?.warn?.(`[BodyRunner] invalid job.body shape — the job is NOT scheduled: ${judged.refusal}`, {
        appId: opts.appId,
        job: job.name,
        issues: judged.issues.slice(0, 3),
      });
      return undefined;
    }
    const body = judged.body;

    return async function boundJobHandler(): Promise<void | JobRunOutcome> {
      const sandboxCtx = buildJobSandboxContext(
        opts.ql,
        buildBodyLogSurface(opts, { kind: 'job', name: job.name }),
        job.organization,
        shippedByPackage(opts.originPackageId),
      );
      installBodyDoors(sandboxCtx, opts, { kind: 'job', name: job.name }, jobDoorCaller(job.organization));
      // [#44366] The zone and the currency of the organization the job acts in.
      Object.assign(sandboxCtx, await bodyLocalization(opts, { isSystem: true }, nonEmptyString(job.organization)));
      try {
        opts.logger?.debug?.('[BodyRunner] job fired', { appId: opts.appId, job: job.name });
        const result = await runner.run(body, sandboxCtx, {
          origin: { kind: 'job', name: job.name },
          timeoutMs: job.timeoutMs,
        });
        return jobRunOutcomeOf(result.value);
      } catch (err: any) {
        opts.logger?.error?.('[BodyRunner] sandboxed job threw', err, {
          appId: opts.appId,
          job: job.name,
          ...bodyErrorPositionFields(err, { kind: 'job', name: job.name }, body.source),
        });
        throw err;
      }
    };
  };
}

/**
 * A job body's return value, read as the declared `JobRunOutcome` and nothing
 * else (#21489): `{ outcome: 'completed' | 'degraded', reason?: string }` is
 * copied in that shape, every other value is `undefined` — a plain success.
 */
function jobRunOutcomeOf(value: unknown): JobRunOutcome | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (v.outcome !== 'completed' && v.outcome !== 'degraded') return undefined;
  return typeof v.reason === 'string' ? { outcome: v.outcome, reason: v.reason } : { outcome: v.outcome };
}

/**
 * Report `ctx.record` writes the action path discards (#4345).
 *
 * The hook path writes `ctx.input` back to the engine via
 * {@link applyMutationsToInput}; the action path has no counterpart for
 * `ctx.record`, by design — an action's output is its return value, and its
 * write channel is `ctx.api`. What was wrong was not the design but the
 * SILENCE: a body assigning to `ctx.record` got a successful action and an
 * unchanged record, with no diagnostic anywhere, and the field being correctly
 * declared changed nothing (the #4001 false-completion shape).
 *
 * Advisory, not fatal — the same reason the author-time lint warns rather than
 * gates: a body may legitimately use the snapshot as local scratch
 * (`ctx.record.total = a + b; return { total: ctx.record.total }`), which is
 * indistinguishable here from an intended persist. The message states what is
 * true of both — the writes did not leave the VM — and names the remedy.
 * Ratcheting to a throw is a decision for field data, not a default.
 */
function warnDiscardedRecordWrites(
  result: ScriptResult,
  actionName: string,
  object: string | undefined,
  opts: FactoryOptions,
): void {
  const fields = result.droppedRecordWrites;
  if (!fields || fields.length === 0) return;
  opts.logger?.warn?.(
    `[BodyRunner] action '${actionName}' wrote ${fields.length} field(s) to ctx.record, which is a read-only ` +
      `pre-fetched snapshot — the writes never left the sandbox and the stored record is unchanged. ` +
      `To persist, call ctx.api.object('${object ?? '<object>'}').update({ id: ctx.recordId, … }) ` +
      `(needs the 'api.write' capability).`,
    { appId: opts.appId, action: actionName, object, fields },
  );
}

/**
 * [#12277] Keys of the ENTRY snapshot that the VM could actually see, and
 * therefore the only keys whose absence from the exit snapshot is evidence of
 * a deletion.
 *
 * Both directions of the sandbox boundary are JSON (`safeJsonStringify` in,
 * `JSON.stringify` out), and JSON has no spelling for `undefined`, a function,
 * or a symbol. A key carrying one of those is absent from the VM's `ctx.input`
 * from the start, so it is absent from the dump too — indistinguishable, on the
 * dump alone, from a key the body deleted. Filtering the entry side through the
 * SAME lens removes that ambiguity at the source instead of guessing at it.
 *
 * Every failure mode here is deliberately conservative — a key that cannot be
 * probed is simply not deletable, so the worst outcome is the pre-#12277
 * behaviour (a delete that does not land) rather than a field destroyed on
 * evidence that was never there. One residual miss follows from that and is
 * worth naming: `safeJsonStringify` marshals a `bigint` into the VM as a
 * string, while the probe below throws on it and drops it — so a delete of a
 * bigint-valued key is still lost. Losing a delete is the recoverable
 * direction; inventing one is not.
 */
function vmVisibleEntryKeys(entryInput: unknown): string[] {
  if (!entryInput || typeof entryInput !== 'object' || Array.isArray(entryInput)) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(entryInput as Record<string, unknown>)) {
    try {
      if (JSON.stringify(v) !== undefined) out.push(k);
    } catch {
      /* unserialisable (cycle, bigint) — not deletable on this evidence */
    }
  }
  return out;
}

/**
 * [commit ee32e1cb8] The entry value as the VM could actually have seen it, or `ok:
 * false` for a host value the round-trip cannot evaluate at all.
 *
 * Leg 2 of {@link carriedInputKeys} compares an entry snapshot against the VM's
 * exit dump. The dump has been through `JSON.stringify` on the way in and
 * `JSON.parse` on the way out; the snapshot had not. Comparing them raw asks
 * whether a HOST value equals its own JSON projection, which for a `Date` is
 * always false — so an untouched caller-supplied `Date` was reported as written
 * THROUGH, carried back onto the engine's flat-input Proxy, recorded by the
 * #14088 `set` trap as hook-written, and therefore KEPT by
 * `stripReadonlyFields`. Measured end to end before this fix: a readonly
 * `datetime` field no body ever names lands the CALLER's value on the row,
 * while the same run's readonly `text` field is correctly stripped. The class
 * is wider than `Date` — it is every object-valued entry value a round-trip
 * cannot prove equal, an object carrying an `undefined` member included.
 *
 * The write-back's second harm has the same one cause: a key carried by this
 * leg is re-asserted FROM THE DUMP, so the host `Date` reached the driver as an
 * ISO string and the object lost its `undefined` member even where nothing was
 * readonly. Normalising the comparison closes both, because an untouched key is
 * no longer carried at all and the host simply keeps its own value.
 *
 * ⛔ The fail-open is NOT reversed. Commit 84199cb87 chose "anything we cannot prove
 * equal is reported as changed and therefore CARRIED" deliberately, and a value
 * that throws here — a cycle, a bigint, a `toJSON` returning `undefined` — still
 * takes exactly that path. What changes is that the fail-open stops firing on
 * values the round-trip CAN evaluate, which is where it was never needed. The
 * verdict is per KEY: one unrepresentable entry value must not decide the set.
 */
function jsonSeenByVm(value: unknown): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(JSON.stringify(value)) as unknown };
  } catch {
    /* unrepresentable (cycle, bigint) — commit 84199cb87's fail-open, for this key only */
    return { ok: false };
  }
}

/**
 * [commit 84199cb87] Which keys of the exit dump the write-back should re-assert, or
 * `undefined` to assert all of them (the behaviour before commit 84199cb87).
 *
 * Two sources, unioned, and neither is sufficient alone:
 *
 *  1. `writtenKeys` — what the VM's `ctx.input` recorder saw the body assign,
 *     define or delete. Exact for everything that goes through a trap, which
 *     includes the cases a dump diff cannot see: a computed key, an
 *     `Object.assign(ctx.input, …)`, an alias, and — the one #14088 exists for
 *     — an IDEMPOTENT write, a body assigning the value already standing on the
 *     key. Keys it names that the dump does not carry are dropped: a key
 *     assigned and then deleted, or assigned `undefined`, is absent from the
 *     dump and belongs to the deletion leg, not to this merge.
 *  2. Object-valued entry keys whose dumped value no longer matches the entry
 *     snapshot **as the VM saw it** ({@link jsonSeenByVm}). A body that writes
 *     THROUGH a value it read (`ctx.input.meta.x = 1`) never trips a trap on
 *     `ctx.input`, so (1) cannot list it and dropping it would be exactly the
 *     silent loss this card exists to end. The comparison is confined to keys
 *     whose ENTRY value is an object because a primitive cannot be mutated in
 *     place — every change to one is an assignment (1) already saw — and
 *     confining it there is what keeps this leg from re-widening into the value
 *     diff #14099's ruling refused. [commit ee32e1cb8] Normalising the entry side is what
 *     makes the comparison answer "did the body write through this?" instead of
 *     "is this host value already JSON?"; without it every `Date`-valued key
 *     answered the second question, in the wrong direction, forever.
 *
 * `undefined` (no narrowing) whenever the evidence is not there: no recorder,
 * or no usable entry snapshot to read leg 2 from.
 */
function carriedInputKeys(
  mutated: Record<string, unknown>,
  writtenKeys: readonly string[] | undefined,
  entryInput: unknown,
): string[] | undefined {
  if (!writtenKeys) return undefined;
  if (!entryInput || typeof entryInput !== 'object' || Array.isArray(entryInput)) return undefined;
  const entry = entryInput as Record<string, unknown>;
  const carried = new Set<string>();
  for (const key of writtenKeys) {
    if (Object.prototype.hasOwnProperty.call(mutated, key)) carried.add(key);
  }
  for (const [key, before] of Object.entries(entry)) {
    if (carried.has(key)) continue;
    if (!before || typeof before !== 'object') continue;
    if (!Object.prototype.hasOwnProperty.call(mutated, key)) continue;
    const seen = jsonSeenByVm(before);
    if (!seen.ok || !sameJsonValue(seen.value, mutated[key])) carried.add(key);
  }
  return [...carried];
}

/**
 * Structural equality under JSON semantics, used only to answer "did the body
 * write through this object-valued key?".
 *
 * Key ORDER is deliberately not significant: a JSON round-trip through the VM
 * preserves insertion order for string keys but reorders integer-like ones, and
 * a reorder is not a write.
 *
 * [commit ee32e1cb8] BOTH sides are JSON values by the time they reach here: `b` is the
 * VM's exit dump, and `a` is the entry snapshot already put through
 * {@link jsonSeenByVm}. So this compares like for like, and it no longer stands
 * in for the round-trip itself. It used to: an unequal verdict meant either
 * "the body wrote this" or "JSON cannot represent this host value", and the
 * caller could not tell the two apart — which is how an untouched `Date` was
 * read as a write. Distinguishing them is now {@link jsonSeenByVm}'s job, and
 * the fail-open direction lives there with it, unchanged.
 *
 * Terminates: both sides are JSON-parsed and therefore finite.
 */
function sameJsonValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((v, i) => sameJsonValue(v, other[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  return leftKeys.every(
    (k) => Object.prototype.hasOwnProperty.call(right, k) && sameJsonValue(left[k], right[k]),
  );
}

/**
 * Write one settled body's mutations back onto the host `ctx.input`.
 *
 * ## [#12277] Why a key diff, and not `Object.assign` alone
 *
 * `Object.assign` copies own enumerable properties, and **has no way to
 * represent a deletion**: a key the VM removed simply is not in `mutatedInput`,
 * and the original stays. So `delete ctx.input.internal_notes` in a sandboxed
 * body was lost on the way home — and lost in the worst possible shape,
 * because INSIDE the VM the delete is real. Measured on the pre-fix code, with
 * the host row alongside:
 *
 * ```
 * delete ctx.input.internal_notes    ->  true
 * 'internal_notes' in ctx.input      ->  false      // the VM agrees
 * Object.keys(ctx.input)             ->  ['subject'] // …and so does this
 * host ctx.input after write-back    ->  { subject: 'HELP',
 *                                          internal_notes: 'STAFF-ONLY' }
 * ```
 *
 * Every instrument reachable from inside the body confirms the removal, an
 * assignment made in the same call lands, and the field is stored anyway.
 * There is no diagnostic to notice and nothing to notice it with.
 *
 * The sibling half of the same defect was the engine's flat-input Proxy
 * missing its `deleteProperty` trap (`installFlatInput`,
 * `packages/objectql/src/hook-wrappers.ts`); the two are unrelated mechanisms
 * with one author-visible outcome. They are fixed together on purpose: closing
 * one alone would make the same authored `delete` behave differently depending
 * on whether the body runs in-process or in QuickJS, which is a worse contract
 * than the symmetric silence it replaces.
 *
 * Deletions apply BEFORE both merges, so a body that deletes a key and then
 * returns it (`delete ctx.input.x; return { x: 1 };`) keeps the explicit patch
 * — the return value is the later, more deliberate statement of the two.
 *
 * ## [commit 84199cb87] Why the merge is a KEY SET and no longer the whole dump
 *
 * `mutatedInput` is the whole post-run `ctx.input`, so `Object.assign(target,
 * mutated)` re-asserted every key a body could see, touched or not. `target` is
 * the engine's flat-input Proxy, whose `set` trap the #14088 hook-write
 * provenance recorder watches — so the write-back was TELLING the engine that a
 * body which touched nothing had written every payload key.
 *
 * #14099's per-row divergence refusal reads exactly that recording: per row,
 * the key set the hook chain assigned, refusing a `multi: true` batch when two
 * rows disagree. Under D3 all rows share ONE payload, so the noise was
 * order-dependent — measured on `origin/main` with #14099's own fixture driven
 * through a QuickJS body, one open row and one already-done row:
 *
 * ```
 * already -> open   row1 {status}              row2 {status,completed_at}  refused
 * open -> already   row1 {status,completed_at} row2 {status,completed_at}  NOT refused
 * ```
 *
 * In the second order the already-done row inherits `completed_at` from the
 * transitioning row's write onto the shared payload, the blanket write-back
 * re-asserts it as that row's own write, the windows match — and #14099's
 * corruption lands on a row that never transitioned. So the carry-back is now
 * the body's own key set ({@link ScriptResult.mutatedInputKeys}).
 *
 * Three properties of the narrowing, each load-bearing:
 *
 *  - **Deletion is untouched.** It was never expressed by the merge: the loop
 *    above reads it from the ENTRY snapshot as absence-from-dump, and a key the
 *    body never touched is present in the dump and so is never deleted. A
 *    narrowing that had also filtered the deletion leg would have dropped a leg
 *    that works.
 *  - **A key set that cannot speak is not narrowed on.** `mutatedInputKeys`
 *    `undefined` — a runner with no recorder, a read that failed, a body that
 *    replaced `ctx.input` with a non-object — falls back to the full
 *    `Object.assign` verbatim. `[]` is a real answer and does narrow.
 *  - **Writes made THROUGH a value are still carried.** `ctx.input.meta.x = 1`
 *    mutates an object the body reached from `ctx.input`; no trap on `ctx.input`
 *    itself ever fires, so the recorder cannot list `meta`. The dump is the only
 *    witness for those, and {@link carriedInputKeys} reads it the narrowest way
 *    available: an OBJECT-valued entry key whose dumped value no longer matches
 *    the entry snapshot — [commit ee32e1cb8] as {@link jsonSeenByVm} shows it to the VM —
 *    was written through, and is carried. Primitives need no such leg: a
 *    primitive cannot be mutated in place, so every change to one is an
 *    assignment the recorder saw.
 */
function applyMutationsToInput(
  engineCtx: any,
  result: ScriptResult,
  // `unknown`, not `Record<string, unknown>`: that is what `ScriptContext.input`
  // declares, and narrowing is {@link vmVisibleEntryKeys}'s job. Widening the
  // declared type here to make the call site typecheck would move the guard to
  // the producer's word rather than this consumer's own check.
  entryInput?: unknown,
): void {
  const target = engineCtx?.input;
  if (!target || typeof target !== 'object') return;
  if (result.mutatedInput && typeof result.mutatedInput === 'object') {
    const mutated = result.mutatedInput;
    for (const key of vmVisibleEntryKeys(entryInput)) {
      if (!(key in mutated)) delete (target as Record<string, unknown>)[key];
    }
    const carried = carriedInputKeys(mutated, result.mutatedInputKeys, entryInput);
    if (carried === undefined) {
      // The recorder could not speak — the behaviour before commit 84199cb87, verbatim.
      Object.assign(target, mutated);
    } else {
      for (const key of carried) {
        (target as Record<string, unknown>)[key] = mutated[key];
      }
    }
  }
  if (
    result.value &&
    typeof result.value === 'object' &&
    !Array.isArray(result.value)
  ) {
    Object.assign(target, result.value);
  }
}

/**
 * Last-resort repository surface proxying to the raw engine, used only when
 * the host context carried no `api` and the engine exposes no `.object()`.
 *
 * `context` is the ExecutionContext every call is threaded with. It is NOT
 * optional in spirit: proxying context-less is what #3914 was — the write
 * reaches plugin-sharing's gate with no `userId` to own the record and no
 * `isSystem` to bypass, so it is denied FORBIDDEN even for an admin. A caller
 * that has no context to give gets the same identity-less behavior as before,
 * which is why the action path now always supplies one.
 *
 * No `upsert`, `updateMany` or `deleteMany`: the engine has no such call, so a
 * body that names one is refused with the form that works (`quickjs-runner.ts`,
 * `UNRUNNABLE_WRITE_FORMS`), here as over the engine's own repository. An
 * `upsert` answered by `insert` would store a second record or fail on the id.
 */
function buildEngineRepoFacade(ql: any, objectName: string, context?: any) {
  const withCtx = (opts?: any) =>
    context ? { ...(opts && typeof opts === 'object' ? opts : {}), context } : opts;
  return {
    async find(opts?: any) { return ql.find(objectName, withCtx(opts)); },
    async findOne(opts?: any) {
      const rows = await ql.find(objectName, withCtx(opts));
      return Array.isArray(rows) ? rows[0] ?? null : null;
    },
    async count(opts?: any) {
      if (typeof ql.count === 'function') return ql.count(objectName, withCtx(opts));
      const rows = await ql.find(objectName, withCtx(opts));
      return Array.isArray(rows) ? rows.length : 0;
    },
    async insert(data: any) { return ql.insert(objectName, data, withCtx(undefined)); },
    async update(data: any, opts?: any) { return ql.update(objectName, data, withCtx(opts)); },
    async delete(opts?: any) { return ql.delete(objectName, withCtx(opts)); },
  };
}

/**
 * The `ctx.api` a sandboxed body (hook, action or job) reads and writes through.
 *
 * For an app-authored body, the stored-metadata family is reached through the
 * metadata API only, so this API refuses every touch of a family table before
 * it runs, whatever the body's elevation, with `PERMISSION_DENIED` / 403 and a
 * prescription naming the metadata API:
 *
 * - [#21594] a READ (`find`, `findOne`, `count`, `aggregate`, and every filter,
 *   sort, grouping or search one can carry): the body is served nothing of the
 *   family, neither the stored row nor a projection of it, so it can copy
 *   nothing of it either;
 * - [#21520] a WRITE (every write verb, and any verb not known to be a read).
 *
 * This is the one place every body face gets its API, so the hook face, the
 * action face, the job face and every fallback below are refused alike.
 * Applied HERE and nowhere else: a host code handler's `ctx.api` is not a
 * body's, and is served by the reader-context seam
 * (`serveStoredMetadataReadsThrough`) with its writes kept (deployer code,
 * outside the boundary).
 *
 * [#28861] Beneath both refusals, every body face's write that the engine
 * stored, whose parent roll-up could not be recomputed after it, answers the
 * write's success in the VM (`landed-write-answer.ts`), whatever source below
 * the API is built from: the body runs on to its own result. An action's
 * host-built `api` already answers so (`buildActionApi`); the layer is
 * idempotent.
 *
 * [ADR-0148 D3, ruling A recorded in 6691358077] Above every layer, a body's
 * `delete` that asks for `permanent` is refused
 * ({@link refuseBodyPermanentDeletes}): app-authored code cannot purge, so its
 * deletes enter the recycle bin, whatever envelope the body runs under.
 */
/**
 * Install the platform doors (`body-doors.ts`, `body-work-calendar.ts`,
 * `body-settings.ts`) on a body's sandbox context, built with the caller the
 * HOST resolved for this invocation. `reads` is what a hook says of its own; an
 * action and a job read the calendar and the settings of the caller's
 * organization.
 */
function installBodyDoors(
  sandboxCtx: ScriptContext,
  opts: FactoryOptions,
  origin: { kind: 'hook' | 'action' | 'job'; name: string },
  caller: BodyDoorCaller,
  threadedTransaction?: unknown,
  reads: { organizationId: string | undefined; underPlatformRead: boolean } = {
    organizationId: caller.organizationId,
    underPlatformRead: false,
  },
  /** The package whose action the body replaces: its settings are the ones the body reads. */
  overrideOf?: string,
): void {
  // Read at call time: the transaction the write that runs this body stands
  // in, the engine's ambient one or the handle the write's context carries.
  const openTransaction = (): BodyDoorTransaction => {
    const kind = openTransactionKind(opts.ql, threadedTransaction);
    return kind === 'separate' ? { kind, handle: threadedTransaction } : { kind };
  };
  const doors = buildBodyDoors({
    ql: opts.ql,
    getService: opts.getService,
    packageId: opts.originPackageId ?? opts.appId,
    ...(opts.originPackageId ? { callerPackageId: opts.originPackageId } : {}),
    origin,
    caller,
    openTransaction,
  });
  sandboxCtx.email = doors.email;
  sandboxCtx.activity = doors.activity;
  sandboxCtx.notification = doors.notification;
  const reading = {
    getService: opts.getService,
    organizationId: reads.organizationId,
    openTransaction,
    // A body that a hook on such a read set off holds that read up as well.
    underPlatformRead: reads.underPlatformRead || NO_ZONE_WAIT.getStore() === true,
  };
  sandboxCtx.workCalendar = buildWorkCalendarDoor(reading);
  sandboxCtx.settings = buildSettingsDoor({
    ...reading,
    packageId: overrideOf ?? opts.originPackageId ?? (opts.appId === RUNTIME_AUTHORED_APP_ID ? undefined : opts.appId),
  });
}

/**
 * The organization whose working calendar and settings a hook body reads: the record's own
 * (ADR-0157 open point 4), never one a body can write.
 *
 * `previous` is the stored record as the engine read it, and no body writes to
 * it. Where there is none the write's organization is the record's: an insert
 * is stored under it. A write with no organization of its own (the system's)
 * stores the one the record names, so only then is it read off the record. A
 * batch hook runs once for all its records: their one organization, or none
 * when they belong to several, which the calendar service then refuses.
 */
function hookCalendarOrganization(engineCtx: any, batchRows: readonly unknown[] | undefined): string | undefined {
  const session = nonEmptyString(engineCtx?.session?.organizationId);
  const organizationOf = (row: any): string | undefined =>
    nonEmptyString(row?.previous?.organization_id)
    ?? session
    ?? nonEmptyString(row?.result?.organization_id)
    ?? nonEmptyString(row?.input?.data?.organization_id);
  if (!batchRows) return organizationOf(engineCtx);
  const organizations = new Set(batchRows.map(organizationOf));
  return organizations.size === 1 ? [...organizations][0] : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * A hook body's caller: the user of the write that fired it, read in that
 * user's own scope.
 *
 * The scope is built from the write's whole execution context, which only the
 * engine's hook api holds (`ctx.session` is a projection of it), by the two
 * steps a `runAs: 'user'` hook takes (`hook-run-as.ts`, `@objectstack/objectql`):
 * the context as the user, never as the system, whatever elevation the write
 * or the hook's own `runAs` carried; then the user's grants, seeded where the
 * context carries none. Built once per invocation, at the first record a door
 * reads, so a body that never calls a door costs nothing.
 *
 * A write with no calling user stamps no user, and a door reads only what the
 * body's own api reads. A host whose hook api cannot derive a scope (a hook
 * context assembled by hand) reads with the session's user and organization
 * and no elevation.
 */
function hookDoorCaller(engineCtx: any, hookName: string, logger?: FactoryOptions['logger']): BodyDoorCaller {
  const session = engineCtx?.session;
  const userId = nonEmptyString(session?.userId);
  const organizationId = nonEmptyString(session?.organizationId);
  const api = engineCtx?.api;
  const derivable = !!api && typeof api.object === 'function' && (!userId || typeof api.withRunAs === 'function');
  if (!derivable) {
    return {
      userId,
      organizationId,
      readContext: userId ? { userId, ...(organizationId ? { tenantId: organizationId } : {}) } : {},
    };
  }
  let scoped: Promise<any> | undefined;
  const callerApi = (): Promise<any> =>
    (scoped ??= (async () => {
      if (!userId) return api;
      const asUser = deriveHookApi(api, 'user', {
        hook: hookName,
        object: typeof engineCtx?.object === 'string' ? engineCtx.object : undefined,
        event: engineCtx?.event,
      });
      try {
        return await seedHookUserGrants(asUser);
      } catch (err) {
        // The hook wrapper's fail-safe for the same step (`installRunAsApi`,
        // `@objectstack/objectql`): the user's grants could not be read, so the
        // read runs on the context's own grants and an empty membership set.
        // It sees less, never more, so a record may answer as not found.
        logger?.warn?.(
          `[BodyRunner] hook '${hookName}': the calling user's grants could not be resolved for a door's record read, ` +
            'so it reads with the triggering context\'s own grants and no membership; a record the user reads through ' +
            'a permission set may answer as not found',
          { hook: hookName, error: (err as { message?: unknown } | undefined)?.message },
        );
        return seedHookUnreadMembership(asUser);
      }
    })());
  return {
    userId,
    organizationId,
    readRecord: async (object, id) => (await callerApi()).object(object).findOne({ where: { id }, fields: ['id'] }),
  };
}

/**
 * An action body's caller: the action door's caller envelope, which the body's
 * own engine context carries elevated (`buildActionExecutionContext`), with the
 * elevation taken off ({@link callerScopeOf}). An action called from host code
 * with no caller reads as the system.
 */
function actionDoorCaller(actionCtx: any): BodyDoorCaller {
  const ec = actionCtx?.executionContext;
  const userId = nonEmptyString(ec?.userId) ?? nonEmptyString(actionCtx?.user?.id);
  const organizationId = nonEmptyString(ec?.tenantId) ?? nonEmptyString(actionCtx?.session?.organizationId);
  const readContext =
    ec && typeof ec === 'object'
      ? callerScopeOf(ec)
      : userId
        ? { userId, ...(organizationId ? { tenantId: organizationId } : {}) }
        : { isSystem: true };
  return { userId, organizationId, readContext };
}

/** A job body has no calling user: it acts in its declared organization. */
function jobDoorCaller(organization: string | undefined): BodyDoorCaller {
  const organizationId = nonEmptyString(organization);
  return {
    userId: undefined,
    organizationId,
    readContext: { isSystem: true, ...(organizationId ? { tenantId: organizationId } : {}) },
  };
}

function buildSandboxApi(engineCtx: any, ql: any, errLabel: string) {
  return refuseBodyPermanentDeletes(
    refuseStoredMetadataBodyWrites(
      refuseStoredMetadataBodyReads(
        answerLandedWritesDespiteStaleSummary(buildSandboxApiSource(engineCtx, ql, errLabel), errLabel),
        ql,
      ),
    ),
    errLabel,
  );
}

/** Marks a scoped API whose permanent deletes are already refused for a body. */
const BODY_PERMANENT_DELETES_REFUSED = Symbol.for('objectstack.runtime.bodyPermanentDeletesRefused');

/**
 * [ADR-0148 D3, ruling A recorded in 6691358077] The scoped API a sandboxed
 * BODY (a hook, action or job body) holds, with the permanent delete refused:
 * app-authored code cannot purge a record, so its deletes always enter the
 * recycle bin. A job body runs under a fresh `{ isSystem: true, tenantId }`
 * envelope and the system is never refused the engine's `purge` verb, so the
 * rule is held here, at the one place every body face gets its API, and not by
 * the engine's `delete`, whose `delete(…, { permanent: true })` stays open to
 * every caller that is not app-authored. Every context the API derives
 * (`object(name)`, `sudo()`, `withRunAs(...)`, a transaction's context) is
 * refused the same way. Idempotent.
 *
 * The refusal itself is objectql's `refuseAppAuthoredPermanentDelete`, the
 * same one the engine's `ScopedContext.object()` applies to an app-authored
 * hook's api, so a hook's in-process `handler` and every body are refused with
 * one code and one sentence.
 */
function refuseBodyPermanentDeletes<T>(api: T, errLabel: string): T {
  return deriveThroughSeam(api, BODY_PERMANENT_DELETES_REFUSED, (name, repo) =>
    refuseAppAuthoredPermanentDelete(name, repo, errLabel),
  );
}

function buildSandboxApiSource(engineCtx: any, ql: any, errLabel: string) {
  const engineApi = engineCtx?.api;
  if (engineApi && typeof engineApi.object === 'function') return engineApi;
  // [#3914] The host's own execution envelope, when it supplied one: a job's
  // ({@link buildJobSandboxContext}), and an action's that host code dispatched
  // without an api. Hooks, and actions through the platform's doors, bring one.
  //
  // [#44521] The engine's scoped context itself, never its `object()` alone:
  // it also carries `beginTransaction` and its two closes, the seam
  // `ctx.api.transaction` opens a transaction through. One context for the run,
  // because it remembers the transactions it joined.
  const execCtx = engineCtx?.executionContext;
  if (typeof ql?.createContext === 'function' && execCtx) {
    try { return ql.createContext(execCtx); } catch { /* fall through */ }
  }
  return {
    object: (objectName: string) => {
      if (!ql) throw new Error(`ObjectQL engine unavailable to ${errLabel}`);
      // Prefer the engine's own `.object()` when present; otherwise synthesize
      // a minimal repo facade against the engine's CRUD primitives (so the body
      // can call .insert/.find/etc).
      if (typeof ql.object === 'function') {
        try { return ql.object(objectName); } catch { /* fall through */ }
      }
      return buildEngineRepoFacade(ql, objectName, execCtx);
    },
  };
}

function buildSandboxContext(
  engineCtx: any,
  ql: any,
  log: ScriptContext['log'],
  title?: ScriptContext['title'],
  text?: ScriptContext['text'],
): ScriptContext {
  // `input` and `previous` are the engine's own spellings, and the only ones:
  // `HookContextSchema` (`packages/spec/src/data/hook.zod.ts`) declares neither a
  // top-level `doc` nor a `previousDoc`, and objectql's `engine.ts` — the sole
  // producer of a HookContext — builds neither. Alias limbs for both sat here for
  // producers that never existed; removed in #5906 (same family as #5671) rather
  // than left as a second de-facto contract (PD #12).
  const inputSnapshot = unwrapProxyToPlain(engineCtx?.input);
  const previousRaw = engineCtx?.previous;

  // [#11552] The per-row dispatch signal, and the D2 options visibility, both
  // of which the snapshot above DROPS by construction: `unwrapProxyToPlain`
  // materialises the own ENUMERABLE STRING subset of what `installFlatInput`'s
  // `ownKeys` enumerates (the payload fields), and `dispatch` was never
  // marshalled at all. Both words carry weight since #12578 widened that trap
  // to the payload's whole own-key set: `options` is still dropped because it
  // is a WRAPPER key and never enumerated at all, while a payload key held
  // non-enumerable is now listed by `ownKeys` and still dropped here — by the
  // `Object.entries` filter, through the descriptor trap. The marshalled set
  // is byte-for-byte what it was before that card, which is what let the trap
  // be repaired without touching this contract. ADR-0058
  // Addendum II D3 names three routes for row-specific work, and routes 1
  // (scoped throw) and 2 (`ctx.api` per row) both require the handler to KNOW
  // it is on the per-row path — a guard written `ctx.dispatch?.mode ===
  // 'per-row'` in a shipped body lowered cleanly and evaluated `false` on
  // every dispatch in production (maintainer ruling on #11552: close the
  // declared≠observable gap; the D3 contract itself is untouched).
  //
  // Copy `{ mode, index }` only when the engine marker carries its declared
  // shape — an unrecognised shape is left ABSENT, never guessed at, so
  // `ctx.dispatch?.mode` reads "not a per-row dispatch" exactly as the spec's
  // back-compat rule prescribes. `scope` is deliberately not copied (see
  // {@link ScriptContext.dispatch}).
  const dispatchRaw = engineCtx?.dispatch;
  const dispatch =
    dispatchRaw &&
    typeof dispatchRaw === 'object' &&
    (dispatchRaw.mode === 'record' || dispatchRaw.mode === 'per-row') &&
    typeof dispatchRaw.index === 'number'
      ? { mode: dispatchRaw.mode as 'record' | 'per-row', index: dispatchRaw.index as number }
      : undefined;

  // [#11552] The caller's bag, read THROUGH the flat proxy's get trap (wrapper
  // keys pass through even though `ownKeys` hides them), projected to the two
  // members D2 declares `before*`-visible. `{}` when a bag exists but carries
  // neither — presence mirrors the engine face; absence stays absence.
  const optionsRaw =
    engineCtx?.input && typeof engineCtx.input === 'object'
      ? (engineCtx.input as { options?: unknown }).options
      : undefined;
  let inputOptions: ScriptContext['inputOptions'];
  if (optionsRaw && typeof optionsRaw === 'object') {
    const bag = optionsRaw as Record<string, unknown>;
    inputOptions = {};
    if ('multi' in bag) inputOptions.multi = bag.multi;
    if ('where' in bag) inputOptions.where = bag.where;
  }

  // [#25905] The declared write provenance (`HookContextSchema.provenance`),
  // carried across the sandbox boundary BY CONTRACT, so a lowered body can tell
  // a flow data node's write (`flowRunId`) from a user's own write exactly as an
  // in-process handler does. Projected member by member, each in its declared
  // shape (a string) only — the same unrecognised-shape rule as `dispatch`
  // above — and the whole key left ABSENT when nothing survives, which is what
  // the engine face carries on a write with no origin. The source is the
  // engine's own `buildProvenance()` output, read off the execution context and
  // never off the payload, so nothing a request submits reaches it.
  // [ADR-0165 D6] The agent chain, in its declared shape only (a well-formed
  // chain, copied): a malformed one stays off the body's face, where nothing
  // reads it for a bound, and the agent record trigger fails closed on it.
  const provenanceRaw = engineCtx?.provenance;
  const chainReading = readAgentChain(provenanceRaw?.agentChain);
  const provenance = declaredStringMarks({
    flowRunId: provenanceRaw?.flowRunId,
    flowRootRunId: provenanceRaw?.flowRootRunId,
    approvalRestoreRequestId: provenanceRaw?.approvalRestoreRequestId,
    approvalRestoreFlowName: provenanceRaw?.approvalRestoreFlowName,
    attributedUserId: provenanceRaw?.attributedUserId,
    performedByClientId: provenanceRaw?.performedByClientId,
    performedByAgentId: provenanceRaw?.performedByAgentId,
    performedByConversationId: provenanceRaw?.performedByConversationId,
    performedByConfirmationId: provenanceRaw?.performedByConfirmationId,
    performedByRunId: provenanceRaw?.performedByRunId,
    impersonatedBy: provenanceRaw?.impersonatedBy,
  }, {
    agentChain: chainReading.kind === 'chain' ? chainReading.chain : undefined,
  });

  return {
    input: inputSnapshot ?? {},
    // Preserve `undefined` for `previous` on insert events so hooks can
    // reliably distinguish create (`!ctx.previous`) from update/delete.
    previous: unwrapProxyToPlain(previousRaw),
    // `engineCtx.user` is the ONLY source, and the `?? engineCtx?.session?.user`
    // limb that used to follow it was removed in commit 448ac9565 (same family as #5906
    // above, and as #4984): `HookContext['session']` declares no `user` key
    // (`packages/spec/src/data/hook.zod.ts`) and its sole producer —
    // ObjectQL's `buildSession()` (`packages/objectql/src/engine.ts`), which
    // every HookContext assembly site in the engine calls — builds the session
    // field by field and writes none. The limb resolved `undefined` on every
    // real path, so deleting it changes no behaviour; what it changed was the
    // reading, which advertised a second data source that has never existed.
    // Keep it deleted: a `session.user` that some future engine "might" set is
    // a contract to DECLARE on `HookContextSchema.session`, not to anticipate
    // with consumer-side tolerance here (PD #12).
    user: engineCtx?.user,
    session: engineCtx?.session,
    event: typeof engineCtx?.event === 'string' ? engineCtx.event : undefined,
    object: typeof engineCtx?.object === 'string' ? engineCtx.object : undefined,
    result: engineCtx?.result,
    api: buildSandboxApi(engineCtx, ql, 'hook body'),
    // [#7448] NOT `engineCtx?.logger` — a key no HookContext producer writes and
    // `HookContextSchema` never declared, so the `['log']` capability resolved
    // `undefined` and every body log line vanished. See {@link buildBodyLogSurface}.
    log,
    // [#11293] Hook face only. The action face has its own record shape
    // (`ctx.record`, a pre-fetched read-only snapshot) and its own dispatch
    // sites; widening the accessor to it is a separate capability call and is
    // deliberately not taken here — the ruling names hook bodies.
    title,
    // [#34374] The hook's declared texts (the action face carries its own,
    // #34374 PR2, `buildActionSandboxContext`), answered in the
    // organization's language (`hook-text.ts`).
    ...(text ? { text } : {}),
    // [#11552] Hook face only, both of them: an action is never one of N
    // dispatches for one write, and its params bag has no caller options.
    dispatch,
    inputOptions,
    // [#28251] Hook face only: the engine's `ctx.notice`, bound from the
    // write's own `onNotice` listener on insert / update dispatches. Handed
    // over as the engine's function, so the body reaches the one listener and
    // the member's own refusal of a non-string message — never a copy here.
    ...(typeof engineCtx?.notice === 'function' ? { notice: engineCtx.notice as (message: string) => void } : {}),
    // [commit 34ce8e7db] The declared referential-cleanup marker, carried across the
    // sandbox boundary BY CONTRACT — copied only in its declared shape
    // (`true`), the same unrecognised-shape rule as `dispatch` above: anything
    // else is left ABSENT, so `ctx.referentialFieldClear === true` reads "not
    // a referential cleanup" exactly as the spec prescribes.
    ...(engineCtx?.referentialFieldClear === true ? { referentialFieldClear: true } : {}),
    // [#23221] Its delete twin, the declared cascade-delete marker — carried the
    // same way, in its declared shape only (`true`), absent otherwise, so a
    // body's `ctx.referentialCascadeDelete === true` reads exactly what an
    // in-process handler reads. A body has no other way to learn it: the engine
    // keeps no envelope key for this fact at all, so `ctx.api` carries nothing
    // a body could sniff instead.
    ...(engineCtx?.referentialCascadeDelete === true ? { referentialCascadeDelete: true } : {}),
    provenance,
    crypto: globalThis.crypto,
  };
}

/**
 * The string-valued members of `marks`, and the present members of
 * `structured` (each already projected to its declared shape by the caller),
 * or `undefined` when none survives — so a member in any other shape is left
 * absent rather than guessed at, and an all-absent envelope is no envelope at
 * all.
 */
function declaredStringMarks<K extends string, S extends Record<string, unknown>>(
  marks: Record<K, unknown>,
  structured?: S,
): (Partial<Record<K, string>> & Partial<S>) | undefined {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(marks) as K[]) {
    const value = marks[key];
    if (typeof value === 'string') out[key] = value;
  }
  // A structured member arrives already projected to its declared shape, or
  // `undefined`; only a present one is copied.
  for (const [key, value] of Object.entries(structured ?? {})) {
    if (value !== undefined) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out as Partial<Record<K, string>> & Partial<S> : undefined;
}

function buildActionSandboxContext(
  actionCtx: any,
  ql: any,
  owner: AppAutomationOwner | undefined,
  log: ScriptContext['log'],
  text?: ScriptContext['text'],
): ScriptContext {
  // Action ctx convention (mirrors http-dispatcher.ts):
  //   { record, params, recordId, user, session, engine, services, ... }
  // The script signature is `(input, ctx)` — input gets `params`, ctx gets
  // the full action context.
  const recordId =
    typeof actionCtx?.recordId === 'string'
      ? actionCtx.recordId
      : typeof actionCtx?.record?.id === 'string'
        ? actionCtx.record.id
        : undefined;
  return {
    input: unwrapProxyToPlain(actionCtx?.params ?? {}),
    previous: undefined,
    // Same removal as the hook face above (commit 448ac9565), measured on this face's own
    // shapes: `ActionSession` (`packages/spec/src/ui/action-params.zod.ts`)
    // declares `userId` / `organizationId` / `positions` / `roles` and no
    // `user`, and its sole producer `buildActionSession()`
    // (`../action-execution.ts`) writes exactly those four — for both action ctx
    // assembly sites (`action-execution.ts` MCP `run_action`, `domains/actions.ts`
    // REST `/actions`). The third `executeAction` caller, ObjectQL's
    // `ScopedRepo.execute()`, passes neither `user` nor `session`, so `ctx.user`
    // stays `undefined` there — unchanged by this removal, and the correct
    // semantics: that path carries no caller identity.
    user: actionCtx?.user,
    session: actionCtx?.session,
    object: typeof actionCtx?.object === 'string' ? actionCtx.object : undefined,
    recordId,
    // A snapshot by construction, and read-only by contract (#4345): nothing
    // downstream writes it back. `warnDiscardedRecordWrites` reports the writes
    // a body makes to it rather than letting them vanish.
    record: unwrapProxyToPlain(actionCtx?.record),
    // [commit f19475c0a] The caller-scope load's verdict, marshalled EXPLICITLY for the
    // same reason `dispatch` / `referentialFieldClear` are on the hook face: a
    // body cannot reach the dispatcher's locals, and `ctx.record.id` is stamped
    // even when the caller cannot read the row, so without this key an action
    // body has no way at all to tell the two apart. Both assembly sites
    // (`../action-execution.ts`, `../domains/actions.ts`) write it, and only
    // in its declared shape — absent, never `false`, when nothing was refused.
    ...(actionCtx?.recordLoadDenied === true ? { recordLoadDenied: true } : {}),
    api: buildSandboxApi(apiSourceOfBody(actionCtx, owner), ql, 'action body'),
    // [#7448] Same removal as the hook face: neither action-context assembly
    // site (`../domains/actions.ts`, `../action-execution.ts`) writes `logger`.
    log,
    // [#34374 PR2] The action's declared texts, answered in the
    // organization's language (`hook-text.ts` `buildActionTextSurface`).
    ...(text ? { text } : {}),
    crypto: globalThis.crypto,
  };
}

/**
 * The sandbox context of one job-body run (#21489): `api`, `log`, `crypto` —
 * the surface `JobSchema.body` declares — and no input, caller or record.
 *
 * `ctx.api` is served through {@link buildSandboxApi} like every body's, under
 * the job's own system envelope ({@link jobExecutionContext}, the builder the
 * `handler` and `pull` forms run as too). A job has no caller to spread first
 * (an action body spreads its caller's, `buildActionExecutionContext`), and the
 * system envelope is what an action body with no caller gets, what a hook
 * body's engine api falls back to, and what a `handler` job is handed as its
 * `executionContext`. Identity-less instead would be #3914's posture: plugin-sharing
 * refuses an owner-scoped write that has neither a `userId` to own it nor
 * `isSystem` to bypass. Fresh per run, never a shared constant, because an
 * execution envelope is a value the engine may extend (a transaction joins it).
 *
 * `organization` — the job's declared one, which the binder resolved — joins
 * the envelope as `tenantId`, the field the tenancy guard reads
 * (`resolveSystemWriteOrganization`'s remedy: "pass it on the execution
 * context").
 */
function buildJobSandboxContext(
  ql: any,
  log: ScriptContext['log'],
  organization: string | undefined,
  owner: AppAutomationOwner | undefined,
): ScriptContext {
  return {
    input: undefined,
    api: buildSandboxApi({ executionContext: jobExecutionContext(organization, owner) }, ql, 'job body'),
    log,
    crypto: globalThis.crypto,
  };
}

/**
 * Convert a Proxy-wrapped record into a plain object so it round-trips through
 * JSON cleanly. `Object.fromEntries(Object.entries(p))` triggers the proxy's
 * ownKeys + get traps, materialising every visible field.
 *
 * "Visible" is `Object.entries`'s own definition and not `ownKeys`'s (#12578):
 * it walks the own-key list and then keeps the STRING keys whose descriptor —
 * the proxy's descriptor trap, mirroring the payload since #12397 — says
 * `enumerable`. So a payload key a handler defined non-enumerable, and a key
 * held under a symbol, are deliberately not marshalled into the VM even though
 * the flat-input proxy now lists the former through `ownKeys`. A body sees the
 * fields, exactly as it did before that card.
 */
function unwrapProxyToPlain(v: unknown): Record<string, unknown> | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object') return undefined;
  if (Array.isArray(v)) return undefined;
  try {
    return Object.fromEntries(Object.entries(v as Record<string, unknown>));
  } catch {
    return undefined;
  }
}
