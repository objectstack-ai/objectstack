// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#14010] `Hook.runAs` — the declared execution identity of a hook's `ctx.api`
 * data operations (ruling 2026-09-01: `'system' | 'user' | 'inherit'`, default
 * `'inherit'`).
 *
 * ## What it repairs
 *
 * A hook's `ctx.api` is a `ScopedContext` over the context of the write that
 * fired it (`ObjectQL.buildHookApi(opCtx.context)`), so the hook runs as the
 * operator. A column an app wants COMPUTED and never hand-written is protected
 * by authoring `editable: false` for the persona — and that same field-level
 * check then refuses the hook that maintains the column: the guard and the
 * legitimate writer were the same door. The only elevation a hook had was the
 * in-process `ctx.api.sudo()`, which the sandbox does not carry (a `TypeError`
 * once the build lowers the handler into a body — closed as a trap by #14044)
 * and which rides the L3 bundle path that is being retired. `runAs` is the
 * declared knob, honoured on BOTH surfaces at the one place both are wrapped
 * (`hook-wrappers.ts` `wrapDeclarativeHook`).
 *
 * ## The three values, and why the default is not FlowSchema's
 *
 *  - `'system'` — elevate: the hook's `ctx.api` carries `isSystem: true` over
 *    the triggering context. The security middleware short-circuits on that
 *    flag before every row-level and field-level gate, so the card's symptom is
 *    fixed exactly there. Elevation is not anonymity (#5494): `userId` rides
 *    along, so `updated_by` and the audit row still name the operator.
 *  - `'user'` — pin: `isSystem: false` over the triggering context. A hook
 *    whose trigger resolved NO user has nothing to scope to, so its data
 *    operations are REFUSED ({@link HookUnscopedDataAccessError}) rather than
 *    run unscoped — the hook-side twin of service-automation's #3760 refusal,
 *    same reasoning, same remedy sentence, its own registered code.
 *  - `'inherit'` — the hook-only third value and the default: the engine-built
 *    api is handed through UNTOUCHED (same object reference), which is the
 *    pre-`runAs` behaviour. A flow establishes its run identity from nothing
 *    and so has no such value; only a hook has a context to inherit, which is
 *    why the defaults differ while `'system'` / `'user'` mean the same thing
 *    in both places.
 *
 * ## Scope fence (ruling item 5)
 *
 * `ctx.api` data operations ONLY. The `condition` gate, the `readonly` strip
 * on the hook's own `ctx.input` payload, `ctx.session`, and the `async`
 * semantics all keep reading the TRIGGERING operation's context — this module
 * never touches `opCtx.context`, only the api object the handler is handed.
 */

import type { AppAutomationOwner, TriggeringRecord } from '@objectstack/core';
import type { HookContext } from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import { batchHookRows } from './batch-hooks.js';
import { storedHookRow, storedPreImage } from './hook-stored-row.js';
import type {
  EngineTransactionInfo,
  EngineTransactionOptions,
  IScopedContext,
  IScopedObjectRepository,
} from '@objectstack/spec/contracts';

/** The declared values, in the schema's order. */
export const HOOK_RUN_AS_VALUES = ['system', 'user', 'inherit'] as const;
export type HookRunAs = (typeof HOOK_RUN_AS_VALUES)[number];

/** ADR-0112 code for the `'user'`-without-a-user refusal (ledger: `@objectstack/objectql`). */
export const HOOK_UNSCOPED_DATA_ACCESS_CODE = 'HOOK_UNSCOPED_DATA_ACCESS' as const;
/**
 * `403`: the operation is refused for lack of an identity to authorize it as,
 * which is an authorization answer, not a malformed request (`400`) — the
 * payload and the predicate are both fine; there is no principal to scope
 * them to.
 */
export const HOOK_UNSCOPED_DATA_ACCESS_STATUS = 403 as const;

/** Where a refusal happened — carried on the error so the message can name it. */
export interface HookRunAsRef {
  /** The hook whose `runAs` produced the refusal. */
  hook: string;
  /** The object the TRIGGERING operation targeted (not the object the hook tried to reach). */
  object?: string;
  /** The lifecycle event that fired the hook. */
  event?: string;
}

/**
 * Thrown from a `runAs: 'user'` hook's `ctx.api` when its trigger resolved no
 * user (#14010; wording mirrors #3760's `UnscopedRunDataAccessError` rather
 * than importing it — the flow engine is not a dependency of the query
 * engine).
 *
 * The refusal is the point: `'user'` is an access-NARROWING declaration, and
 * ADR-0049's standing rule is that failing to resolve a narrowing declaration
 * must never resolve to a grant. Deliberately NOT `{ isSystem: true }` either
 * (see #3760): the middleware's `isSystem` short-circuit precedes gates a
 * principal-less context still has to clear, so re-badging the hook as system
 * would WIDEN it.
 *
 * Thrown at the DATA DOOR (`object()` / `transaction()`), not at dispatch: a
 * `'user'` hook that never touches data still runs, exactly as a `runAs:'user'`
 * flow still runs its non-data nodes.
 */
export class HookUnscopedDataAccessError extends Error {
  override readonly name = 'HookUnscopedDataAccessError';
  readonly code = HOOK_UNSCOPED_DATA_ACCESS_CODE;
  readonly status = HOOK_UNSCOPED_DATA_ACCESS_STATUS;
  /** The same number under ADR-0112 D5's spelling — what a consumer holding the THROWN error reads (the CLI `--json` envelope). `status` stays for the HTTP doors, which read it. */
  readonly httpStatus = HOOK_UNSCOPED_DATA_ACCESS_STATUS;
  readonly hook: string;
  readonly object?: string;
  readonly event?: string;

  // The message carries ADR-0049 — customer-resolvable — and NOT the tracker ids
  // (#3760, #14010): those live in this file's header, where a reader who can
  // resolve them is already looking (`check:doc-authoring`).
  constructor(ref: HookRunAsRef) {
    const where = [
      `hook '${ref.hook}'`,
      ref.object ? `object '${ref.object}'` : undefined,
      ref.event ? `event '${ref.event}'` : undefined,
    ]
      .filter(Boolean)
      .join(', ');
    super(
      `[runAs] refusing a data operation (${where}): this hook's runAs is 'user' but no trigger user ` +
        `could be resolved, so the operation cannot be restricted to a user. Without one it would carry no principal: ` +
        `refused by the security plugin where one is composed, unscoped where none is. Declare \`runAs: 'system'\` on the hook to make the elevation ` +
        `explicit and intended, or arrange for the trigger to supply a user (a write made with a system ` +
        `context carries none). Branch on \`code === '${HOOK_UNSCOPED_DATA_ACCESS_CODE}'\` (ADR-0112) ` +
        `to detect this. (ADR-0049)`,
    );
    this.hook = ref.hook;
    if (ref.object !== undefined) this.object = ref.object;
    if (ref.event !== undefined) this.event = ref.event;
  }
}

/**
 * The `ctx.api` a `runAs: 'user'` hook is handed when its trigger resolved no
 * user: every data door refuses with {@link HookUnscopedDataAccessError}.
 *
 * It implements the same contract the engine's `ScopedContext` does
 * (`IScopedContext`: `object`, `transaction`), so a body's `ctx.api.object(…)`
 * reaches the refusal through the ordinary sandbox plumbing rather than a
 * `TypeError` about a missing member.
 */
export class UnscopedHookApi implements IScopedContext {
  constructor(private readonly ref: HookRunAsRef) {}

  object(_name: string): IScopedObjectRepository {
    throw new HookUnscopedDataAccessError(this.ref);
  }

  transaction<T>(
    _callback: (trxCtx: IScopedContext, info: EngineTransactionInfo) => Promise<T>,
    _opts?: EngineTransactionOptions,
  ): Promise<T> {
    return Promise.reject(new HookUnscopedDataAccessError(this.ref));
  }
}

/**
 * What an api must offer for a hook's `runAs` to be applied to it. The
 * engine's `ScopedContext` implements it (`engine.ts` `withRunAs`); it is
 * deliberately NOT on `IScopedContext`, the hook-author contract — a hook
 * never calls this, the wrapper does.
 */
export interface RunAsDerivableApi extends IScopedContext {
  withRunAs(runAs: Exclude<HookRunAs, 'inherit'>, ref: HookRunAsRef): IScopedContext;
}

/**
 * Read a hook's declared `runAs`. An absent key is the schema default
 * (`'inherit'`); any other non-member is refused LOUDLY here rather than
 * tolerated, so a hook bound from a source that skipped `HookSchema` cannot
 * declare an identity the engine then silently ignores (declared ≠ enforced
 * is the defect this key exists to end). Thrown from `wrapDeclarativeHook`,
 * which the binder calls per hook — under `strict` binding the boot fails,
 * otherwise the hook is skipped with the reason logged.
 */
export function hookRunAs(meta: { name?: unknown; runAs?: unknown }): HookRunAs {
  const raw = meta.runAs;
  if (raw === undefined) return 'inherit';
  if (typeof raw === 'string' && (HOOK_RUN_AS_VALUES as readonly string[]).includes(raw)) {
    return raw as HookRunAs;
  }
  throw new Error(
    `[hook] hook '${String(meta.name ?? '<unnamed>')}' declares runAs: ${JSON.stringify(raw)}, which is ` +
      `not one of ${HOOK_RUN_AS_VALUES.map((v) => `'${v}'`).join(' | ')}. HookSchema refuses this at ` +
      `authoring time; the engine refuses it here so the declaration is never silently ignored.`,
  );
}

/**
 * Derive the api a hook runs with from the engine-built one.
 *
 * `'inherit'` returns the SAME object (pinned by reference equality — that is
 * the "byte-identical to today" guarantee). Anything else requires an api that
 * can derive identities; an api that cannot is a loud error, never a silent
 * fall-through to the un-elevated context.
 */
export function deriveHookApi(api: unknown, runAs: HookRunAs, ref: HookRunAsRef): unknown {
  if (runAs === 'inherit') return api;
  const derivable = api as Partial<RunAsDerivableApi> | undefined;
  if (!derivable || typeof derivable.withRunAs !== 'function') {
    throw new Error(
      `[hook] hook '${ref.hook}' declares runAs: '${runAs}' but its ctx.api cannot derive an execution ` +
        `identity (no withRunAs). Only the engine-built ScopedContext can; a hook context assembled ` +
        `by hand must supply one or leave runAs at 'inherit'.`,
    );
  }
  return derivable.withRunAs(runAs, ref);
}

/**
 * The key the engine's `ScopedContext` carries the second half of a
 * `runAs: 'user'` derivation under (#24497): seed the user's grants, peer
 * list and email (#24639) onto the api `withRunAs('user')` derived.
 *
 * A symbol, and ⛔ deliberately NOT re-exported from the package entry, so the
 * method is no NAMEABLE member of `ScopedContext`'s published face: it is
 * reached only through {@link seedHookUserGrants}, which the entry does export,
 * by the hook wrapper and by the runtime's script-body doors (`body-runner.ts`
 * `hookDoorCaller`, which reads one record's existence in the hook's calling
 * user's scope). A public named
 * method would widen the published surface, and it would also be a derivation
 * the runtime's stored-metadata seams (`deriveThroughSeam`) do not know, so a
 * seam-served host api calling it would get back an unserved context.
 */
export const SEED_USER_GRANTS: unique symbol = Symbol('objectstack.objectql.hookSeedUserGrants');

/**
 * What the api a `runAs: 'user'` derivation produced must offer for the
 * user's grants, peer list and email to be seeded onto it (#24497). The engine's
 * `ScopedContext` implements it (`engine.ts`, under {@link SEED_USER_GRANTS});
 * the refusing {@link UnscopedHookApi} does not, and needs nothing seeded.
 */
interface UserGrantsSeedableApi {
  [SEED_USER_GRANTS](opts?: { membershipUnread?: true }): Promise<IScopedContext>;
}

/**
 * Seed the user's grants, peer list and email onto the api a `runAs: 'user'`
 * derivation produced, through the core resolver the request path uses
 * (#24497, #24639). Async, so it is a step of its own after {@link deriveHookApi}
 * rather than a change to that function's synchronous contract. An api that
 * cannot seed (the refusing {@link UnscopedHookApi}) is returned as is.
 */
export async function seedHookUserGrants(api: unknown): Promise<unknown> {
  const seedable = api as Partial<UserGrantsSeedableApi> | undefined;
  if (!seedable || typeof seedable[SEED_USER_GRANTS] !== 'function') return api;
  return seedable[SEED_USER_GRANTS]();
}

/**
 * [ADR-0093 D8.1, as amended] The api a `runAs: 'user'` derivation produced,
 * after {@link seedHookUserGrants} could not read the user's grants: nothing
 * is resolved, and a context that carries no membership set takes an empty
 * one, so the organization wall judges the hook as it judges a person who
 * holds no current membership. Narrower, never wider. An api that cannot seed
 * is returned as is.
 */
export async function seedHookUnreadMembership(api: unknown): Promise<unknown> {
  const seedable = api as Partial<UserGrantsSeedableApi> | undefined;
  if (!seedable || typeof seedable[SEED_USER_GRANTS] !== 'function') return api;
  return seedable[SEED_USER_GRANTS]({ membershipUnread: true });
}

/**
 * [#25653] The key the engine's `ScopedContext` derives an APP-AUTHORED hook's
 * api under: the api a hook bound through the hook binder (`bindHooksToEngine`,
 * the one door metadata hooks come through) is handed, whatever its `runAs`.
 *
 * "App-authored" is the line the engine already draws for `skipAutomations`:
 * a hook bound through the binder carries a metadata binding (`meta`) and is an
 * automation; a hook registered in code with `engine.registerHook` and no
 * `meta` (audit, security, every plugin's own hook) is platform code. The binder
 * says so to the wrapper (`WrapDeclarativeOptions.appAuthored`), and the wrapper
 * derives through this key.
 *
 * The derived api carries app-automation provenance in two places the refusal
 * of identity-assignment writes (plugin-security) reads:
 *  - an inherited system context with no `flowRunId` and no mark of its own
 *    gets the `'hook'` mark (`@objectstack/core`): a hook that declares no
 *    `runAs` and fires on a platform system write runs elevated, and that
 *    elevation is the hook's;
 *  - its `sudo()`, on it and on every api derived from it (`transaction`,
 *    `withRunAs`), marks the elevation it makes.
 *
 * It also carries the hook's OWNER, whatever owner the triggering write's
 * context carried: the write that fired the hook may be another package's, and
 * what the hook writes is the hook's own.
 *
 * [ADR-0148 D3, ruling A recorded in 6691358077] And every repository it and
 * the apis derived from it serve refuses a permanent delete
 * (`refuseAppAuthoredPermanentDelete`, `recycle-bin/app-authored-delete.ts`):
 * a hook's in-process `handler` is app-authored code, so its deletes enter the
 * recycle bin, under the caller and under `runAs: 'system'` alike.
 *
 * A symbol, and ⛔ not re-exported from the package entry, for the reason
 * {@link SEED_USER_GRANTS} gives.
 */
export const APP_AUTHORED_HOOK_API: unique symbol = Symbol('objectstack.objectql.appAuthoredHookApi');

interface AppAuthoredDerivableApi {
  [APP_AUTHORED_HOOK_API](owner: AppAutomationOwner | undefined, firedBy?: TriggeringRecord): IScopedContext;
}

/**
 * Derive the api an app-authored hook runs with ({@link APP_AUTHORED_HOOK_API}).
 * An api that cannot derive one (a hook context assembled by hand) is returned
 * as is. `owner` is whose hook it is (`app-automation-owner.ts`,
 * `@objectstack/core`), `undefined` where the binder could not establish it.
 * `firedBy` is the record whose write fired it ({@link recordFiringHook}).
 */
export function deriveAppAuthoredHookApi(api: unknown, owner?: AppAutomationOwner, firedBy?: TriggeringRecord): unknown {
  const derivable = api as Partial<AppAuthoredDerivableApi> | undefined;
  if (!derivable || typeof derivable[APP_AUTHORED_HOOK_API] !== 'function') return api;
  return derivable[APP_AUTHORED_HOOK_API](owner, firedBy);
}

/** The write events that name a stored record. Before an insert there is none yet. */
const FIRED_BY_STORED_RECORD: ReadonlySet<string> = new Set(['afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete']);

/**
 * [ADR-0117] The record whose write fired a hook, which a record that the hook
 * creates as the system takes its company from (`triggering-record.ts`,
 * `@objectstack/core`). `undefined` for a read, for an insert that is not
 * stored yet, for a hook with `batch: true` that runs for several records and
 * for a write by condition that names no one record: the api then keeps the
 * record its own context was derived for.
 *
 * The record as stored, never what an earlier hook left on the context
 * (`hook-stored-row.ts`). A `before*` hook of a write by condition is the one
 * exception: nothing but its context names the row it runs for.
 */
export function recordFiringHook(ctx: HookContext): TriggeringRecord | undefined {
  if (!ctx.object || !FIRED_BY_STORED_RECORD.has(ctx.event)) return undefined;
  // A batch hook's context has no record of its own; each of its records has one.
  const rows = batchHookRows(ctx);
  if (rows) return rows.length === 1 ? recordFiringHook(rows[0]!) : undefined;
  const after = ctx.event.startsWith('after') ? storedHookRow(ctx) : undefined;
  const previous = (after ? after.previous : storedPreImage(ctx, ctx.previous as Record<string, unknown>)) as Record<string, unknown> | undefined;
  const id = ctx.event === 'afterInsert'
    ? (after?.result as { id?: unknown } | null | undefined)?.id
    : previous?.id ?? (ctx.input as { id?: unknown } | undefined)?.id;
  if ((typeof id !== 'string' || id === '') && typeof id !== 'number') return undefined;
  const company = ctx.event === 'afterDelete' ? previous?.[SystemFieldName.OWNING_COMPANY_ID] : undefined;
  return { object: ctx.object, id: String(id), ...(typeof company === 'string' && company !== '' ? { deletedCompany: company } : {}) };
}
