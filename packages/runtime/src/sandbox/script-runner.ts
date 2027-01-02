// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # Hook & Action Body Sandbox
 *
 * Pluggable execution engine for L2 `ScriptBody` payloads coming from
 * `@objectstack/spec/data` `HookBodySchema`.
 *
 * ## Engine choice — quickjs-emscripten
 *
 * Two candidates were evaluated:
 *
 * | Property                | isolated-vm                | quickjs-emscripten        |
 * |-------------------------|----------------------------|---------------------------|
 * | True isolation          | ✅ V8 isolate               | ✅ separate JS heap        |
 * | Memory limit enforced   | ✅ hard cap                 | ⚠️ soft (engine-level)     |
 * | CPU timeout enforced    | ✅ hard kill                | ✅ interrupt handler       |
 * | Native dependency       | ❌ requires N-API build     | ✅ pure WASM               |
 * | Edge runtime support    | ❌ Cloudflare/Vercel ban    | ✅ runs on every JS host   |
 * | Cold-start cost         | ~50ms (native init)        | ~100ms (WASM init)        |
 * | Per-invocation overhead | very low                   | low–medium                |
 *
 * **Decision:** `quickjs-emscripten`.
 *
 * The single biggest constraint for ObjectStack is that `objectos` ships as a
 * pure-JS runtime so it can run on serverless edges, Cloudflare Workers,
 * Vercel Edge, Deno Deploy, plus traditional Node servers. `isolated-vm`
 * disqualifies us from every edge target because of its N-API dependency.
 * The performance penalty of QuickJS for short hook/action bodies (typically
 * <1 ms of script logic) is dominated by `ctx.api` round-trips anyway, so the
 * trade is favorable.
 *
 * The engine sits behind the `ScriptRunner` interface — if a host environment
 * can guarantee node-only deployment we can plug `isolated-vm` later without
 * touching call sites.
 */

import type { HookBody, ScriptBody, ExpressionBody, HookContext } from '@objectstack/spec/data';
import type { AgentChain } from '@objectstack/spec/kernel';
import type { ActionSession } from '@objectstack/spec/ui';

import type { ScriptBatchRecord, ScriptBatchRecordWrite } from './batch-records.js';
import type { ActorUser } from '../security/actor-user.js';

/**
 * The caller session a sandboxed body receives on `ctx.session` — the union of
 * the two DECLARED producer shapes this one seam carries (#5613).
 *
 * It is a union rather than a single type because the seam is genuinely
 * generic over both body kinds, and collapsing it to either one would be a
 * contract lie in the other direction: a hook body's session is not an
 * {@link ActionSession}, and an action body's is not a `HookContext['session']`.
 * The two agree on exactly the keys they are documented to agree on — `userId`,
 * `organizationId` and, since #5605 hook-side plus #5613 action-side,
 * `positions` — so a consumer that reads only those needs no discrimination,
 * which is the practical payoff of the rename.
 */
export type ScriptSession = ActionSession | HookContext['session'];

/**
 * The caller a sandboxed body receives on `ctx.user` — the union of the two
 * REAL producer shapes this one seam carries (#5521).
 *
 * Same construction, and for the same reason, as {@link ScriptSession}
 * (#5613/#5991) one field over: the seam is genuinely generic over both body
 * kinds, so collapsing it to either single type would be a contract lie in the
 * other direction.
 *
 *  - an ACTION body gets {@link ActorUser} — the ONE producer of the dispatch
 *    user shape (`../security/actor-user.ts`), built through the spec's
 *    `createEvalUser` factory and shared by REST `/actions`, MCP `run_action`
 *    and the AI routes since #5372. Every key is present with a defined value
 *    except `email` / `organizationId`;
 *  - a HOOK body gets `HookContext['user']` (`@objectstack/spec/data`) —
 *    ObjectQL's `buildUser()` shortcut, whose whole key set is
 *    `id` / `name` / `email` / `organizationId`, every one of them optional.
 *
 * The two do NOT converge, which is exactly why this is a union and not
 * `ActorUser`: the hook shortcut carries no `positions`, no `permissions`, no
 * `systemPermissions` and no `userId` / `displayName` alias, so declaring
 * `ActorUser` alone here would assert an authority vocabulary the hook path has
 * never produced — the "one key, two realities" defect #5613 exists to close,
 * pointed at the other field.
 *
 * ⚠️ It is NOT `EvalUser` either, and that was measured rather than assumed.
 * `EvalUser` (ADR-0068 D1) is what the issue's option 1 proposed as the
 * "minimum common denominator", but it requires `id: string` and
 * `positions: string[]`, and `buildUser()` (`packages/objectql/src/engine.ts`)
 * emits neither guarantee — no `positions` key at all. So `EvalUser` is a
 * SUPERSET of what the hook side delivers, and declaring it would have been the
 * same over-claim in a spec-shaped disguise. `ActorUser extends EvalUser`, so
 * the action arm still carries the ADR-0068 contract on the path that has it.
 *
 * No THIRD arm for a session-carried user, and there is no longer a runtime
 * expression suggesting one. Both writers in `body-runner.ts` used to spell
 * `?? …session?.user`; #5521 measured that limb unreachable — neither session
 * shape reaching this seam declares a `user` key (`HookContext['session']`,
 * `ActionSession`) and neither producer writes one (`buildSession()` in
 * objectql, `buildActionSession()` in `../action-execution.ts`) — and left it
 * alone, because typing a seam does not get to re-decide a runtime expression.
 * Commit 448ac9565 re-ran that sweep across every producer on both faces, confirmed it,
 * and deleted both limbs (the #4984 dead-limb family). So the union's arms are
 * the two REAL producer shapes and nothing else; if a session ever should
 * carry a user, DECLARE it on the session contract rather than restoring a
 * consumer-side `??` here (PD #12).
 *
 * `undefined` is a member (via `HookContext['user']`'s own optionality, exactly
 * as in {@link ScriptSession}) and it is a REAL value on this seam, not just
 * spelling: ObjectQL's `ScopedRepo.execute()` — the second `executeAction` call
 * site — passes an action context with no `user` and no `session` at all.
 */
export type ScriptUser = ActorUser | HookContext['user'];

/**
 * Identity / origin information used by the sandbox for diagnostics, capability
 * gating, and audit logs.
 */
export interface ScriptOrigin {
  /**
   * What the body is attached to: a Hook, an Action, a scheduled Job
   * (`JobSchema.body`, #21489) or a `script` step of a flow (`config.body`,
   * #47329, named `FLOW/NODE`).
   *
   * The kind decides three things in the engine and nothing else: the
   * per-invocation CPU budget a body gets when the caller states none (each
   * kind has its own default), the wrapper the source runs in (an action body
   * is `(input, ctx)`; every other body is `(ctx)` — a job has no input, and a
   * flow step's is `ctx.input`),
   * and the hook-only `ctx.input` write recorder. A job body's `ctx` is
   * `api` / `log` / `crypto`: no record, no caller, no trigger payload.
   */
  kind: 'hook' | 'action' | 'job' | 'flow';
  /** Object the hook/action targets, when applicable. A job targets none. */
  object?: string;
  /** Hook/Action/Job name, used in error messages and traces. */
  name: string;
  /**
   * What to do instead of granting `capability`, or `undefined` for one that a
   * body of this kind may be granted. Set by a caller whose bodies are never
   * granted some of them (the script of a flow step), and only read where a
   * call is denied. The runner takes it from here, not from the contract, so
   * that the worker a job runs in does not load the contract's schemas.
   */
  ungrantable?: (capability: string) => string | undefined;
}

/**
 * Context object exposed to the script. The shape mirrors `HookContext` /
 * `ActionContext` from `@objectstack/spec`. The sandbox copies a subset of
 * these into the isolated heap; capability checks gate which methods are
 * actually wired up.
 */
export interface ScriptContext {
  /**
   * The script input. For an action body this is the action's params bag,
   * validated against the action's declared param contract at dispatch before
   * the body runs (ADR-0104 D2) — so its shape conforms to the declaration.
   * Typed `unknown` because the sandbox is a single generic seam over hooks
   * (record) and action bodies (params); the guarantee is enforced upstream,
   * not by this type.
   */
  input: unknown;
  previous?: unknown;
  /**
   * The acting caller. TWO different shapes reach this one field, for the same
   * structural reason {@link session} does — this interface is a single generic
   * seam over both body kinds:
   *
   *  - a HOOK body gets `HookContext.user` (`@objectstack/spec/data`), the
   *    engine's `session.userId` shortcut: `id` / `name` / `email` /
   *    `organizationId`, built by ObjectQL's `buildUser()`;
   *  - an ACTION body gets an {@link ActorUser} (`../security/actor-user.ts`) —
   *    the identity core (`EvalUser`, ADR-0068 D1) plus the transport aliases
   *    (`userId` / `displayName`) and the two authority channels
   *    (`permissions` = permission-SET names, `systemPermissions` =
   *    CAPABILITIES, never merged, #4705).
   *
   * Typed as {@link ScriptUser}, the union of those two REAL producer shapes,
   * since #5521. It was `unknown` because the seam's two dispatch faces had
   * never been measured against each other — and under `unknown` a fourth
   * dispatch face could hand-roll a fifth user shape here without the compiler
   * saying a word, which is precisely how #5372's three disagreeing shapes
   * lived for several versions: there was no declaration to violate. The
   * runtime shape has been correct and pin-tested since #5372
   * (`../action-ctx-user-shape.test.ts` asserts the three dispatch paths key
   * for key and value for value); this adds the compile-time half that pin
   * cannot give, because a pin can only check the producers it names.
   *
   * ⚠️ Deliberately NOT narrowed to `ActorUser` alone, and deliberately not
   * declared as the spec's `EvalUser`: the hook shortcut satisfies neither.
   * See {@link ScriptUser} for the measurement behind both refusals.
   */
  user?: ScriptUser;
  /**
   * The caller session. TWO different shapes reach this one field, because
   * this interface is a single generic seam over both body kinds:
   *
   *  - a HOOK body gets `HookContext.session` (`@objectstack/spec/data`) —
   *    `userId` / `actor` / `organizationId` / `positions` / `accessToken` /
   *    `isSystem` / the skip flags, built by ObjectQL's `buildSession()`;
   *  - an ACTION body gets `ActionSession` (`@objectstack/spec/ui`) —
   *    `userId` / `organizationId` / `positions` and, for the length of the
   *    #5613 deprecation window, its deprecated alias `roles`; built by
   *    `buildActionSession()` (`../action-execution.ts`).
   *
   * They are NOT the same object and do not converge into one: `roles` exists
   * on the action side only (deprecated there, removed hook-side at #5050),
   * and the hook side carries an `actor` / skip-flag vocabulary the action side
   * has no counterpart for. What they DO now share is the position vocabulary
   * under one spelling — `positions` on both (#5605 hook-side, #5613
   * action-side) — which is the point of #5613's rename.
   *
   * Typed as {@link ScriptSession}, the union of those two DECLARED shapes,
   * since #5613. It was `unknown` while #5697 declared the action half without
   * changing behaviour; the cost that deferral named — that narrowing forces
   * seam consumers to discriminate a body kind this type does not carry — was
   * MEASURED here rather than re-assumed: the two writers (`body-runner`'s
   * `buildSandboxContext` / `buildActionSandboxContext`) assign from an `any`
   * engine context, and the only reader (`quickjs-runner`'s `installCtx`, via
   * `setObjectJson`) takes `unknown`. So no site discriminates today, and the
   * union is what makes a future site that needs to. It is deliberately NOT
   * narrowed to `ActionSession` alone: this seam really does carry hook
   * sessions, and declaring otherwise would be the same
   * "one key, two realities" defect #5613 exists to close.
   */
  session?: ScriptSession;
  /**
   * [#44366] The effective time zone of the organization the body runs for, an
   * IANA name: the environment's pin, the organization's Localization setting,
   * the deployment's, `UTC`. Every hook, action and job body has it
   * (`bodyLocalization`, `body-runner.ts`); a plain string the body can only read:
   * nothing it assigns here leaves the VM.
   */
  timezone?: string;
  /**
   * [#45099] The default currency of that organization, an ISO 4217 code read
   * with the time zone. Absent when nobody set one.
   */
  currency?: string;
  /**
   * The engine's dispatch marker, marshalled for the HOOK face (#11552) — how
   * this hook call relates to the caller's write. `'per-row'` means one of N
   * dispatches for one predicate (`multi: true`) write; `'record'` means the
   * call stands for the caller's whole write. Mirrors
   * `HookContextSchema.dispatch` (#6966) MINUS `scope`, and the omission is
   * deliberate rather than an oversight: `scope`'s whole contract is SHARED
   * OBJECT IDENTITY across every dispatch of one write, and a JSON copy into
   * the VM heap cannot keep it — a body writing to the copy would see its
   * stash silently never arrive, which is exactly the inert-guard family this
   * key exists to close (ADR-0058 Addendum II D3: without the marker, a shipped
   * body could not scope a guard to the batch path at all).
   *
   * Read-only in effect AND in the VM: `installCtx` grafts it frozen, so a body
   * assigning `ctx.dispatch.mode` gets no local drift either. Absent on the
   * action face and on hook reads (`beforeFind`/`afterFind`) — read it as
   * `ctx.dispatch?.mode === 'per-row'`, the same back-compatible direction the
   * spec prescribes for the engine face.
   */
  dispatch?: { mode: 'record' | 'per-row'; index: number };
  /**
   * The engine's referential-cleanup marker, marshalled for the HOOK face
   * (commit 34ce8e7db) — `true` exactly when this write is the engine's own reference
   * cleanup (the `set_null` cascade UPDATE clearing, or on a `multiple: true`
   * lookup member-removing, a lookup that references a record being deleted).
   * Mirrors the declared `HookContextSchema.referentialFieldClear`
   * (`@objectstack/spec/data`), which objectql's `update()` assembly projects
   * from the operation-private `__referentialFieldClear` on the execution
   * envelope.
   *
   * Marshalled EXPLICITLY, like `dispatch`, because this is the half the
   * operation-private spelling could never offer: `buildSandboxApi` may hand a
   * body a `{ object }` shim with no `executionContext` at all, so a predicate
   * reading `ctx.api.executionContext.__referentialFieldClear` could be green
   * in a kernel rig and silently false in production — the #11552
   * declared≠observable family, and the whole point of declaring the key.
   * Absent (never `false`) on every other dispatch and on the action face;
   * read it as `ctx.referentialFieldClear === true`.
   */
  referentialFieldClear?: boolean;
  /**
   * The engine's restore marker, marshalled for the HOOK face (#48491) — the
   * restore twin of {@link referentialFieldClear}: `true` exactly when this
   * write is a recycle-bin restore putting back a reference the delete cleared,
   * or the undo of that write. Mirrors the declared
   * `HookContextSchema.referentialFieldRestore` (`@objectstack/spec/data`).
   * Absent (never `false`) on every other dispatch and on the action face; read
   * it as `ctx.referentialFieldRestore === true`.
   */
  referentialFieldRestore?: boolean;
  /**
   * The engine's cascade-delete marker, marshalled for the HOOK face (#23221)
   * — the delete twin of {@link referentialFieldClear}: `true` exactly when
   * this delete is the child delete the engine's cascade issued for a row that
   * references a record being deleted through a `cascade` relation, at any
   * depth, in both phases of that delete. Mirrors the declared
   * `HookContextSchema.referentialCascadeDelete` (`@objectstack/spec/data`),
   * which objectql's `delete()` assembly sets.
   *
   * Marshalled EXPLICITLY, and here more than anywhere: the engine keeps no
   * envelope key for this fact, so there is nothing on `ctx.api` a body could
   * read instead — this member is the body's only channel. Absent (never
   * `false`) on every other dispatch and on the action face; read it as
   * `ctx.referentialCascadeDelete === true`.
   */
  referentialCascadeDelete?: boolean;
  /**
   * The engine's write provenance, marshalled for the HOOK face (#25905) —
   * WHERE this write came from, as opposed to WHO is calling ({@link session}).
   * Mirrors the declared `HookContextSchema.provenance`
   * (`@objectstack/spec/data`), which objectql's `buildProvenance()` stamps from
   * the server-built execution context on every write assembly site.
   *
   * Projected to the declared members, each copied only in its declared
   * shape (a string) and absent otherwise; the whole key is ABSENT when none
   * survives, which is what the engine face carries on a write with no origin
   * (a plain REST write). Read it as `ctx.provenance?.flowRunId`.
   *
   * Server-stamped, never client-supplied: the engine builds it from the
   * execution context, never from the write's payload, so a payload key named
   * `provenance` stays a field on `ctx.input` and never reaches this member.
   * And read-only in the VM: `installCtx` grafts it frozen, so a body cannot
   * drift its own copy either. Not an authorization input — no security
   * middleware reads it, and neither does anything a body writes back.
   * Absent on the action face.
   */
  provenance?: {
    flowRunId?: string;
    flowRootRunId?: string;
    /**
     * The approval request whose RESTORE this write is: the approvals plugin
     * putting a record back to its values before the save that started an
     * approval which ended without being approved (ADR-0019 amendment R4).
     * Mirrors `HookContextSchema.provenance.approvalRestoreRequestId`; set only
     * from a system context, and spent on that one write. Provenance, not
     * authorization.
     */
    approvalRestoreRequestId?: string;
    /**
     * The approval's OWN flow, beside {@link approvalRestoreRequestId} and only
     * beside it: the flow the triggering save started, which the record-change
     * trigger does not start off the restore (ADR-0019 amendment R4 ▲5).
     * Mirrors `HookContextSchema.provenance.approvalRestoreFlowName`.
     */
    approvalRestoreFlowName?: string;
    attributedUserId?: string;
    performedByClientId?: string;
    performedByAgentId?: string;
    performedByConversationId?: string;
    performedByConfirmationId?: string;
    performedByRunId?: string;
    impersonatedBy?: string;
    /**
     * [ADR-0165 D6] The agent chain this write descends from. Mirrors
     * `HookContextSchema.provenance.agentChain`; projected only when it is a
     * well-formed chain (its four members, copied), and absent otherwise: a
     * malformed chain is the agent record trigger's to fail closed on, and
     * nothing a body reads or writes back carries it. Provenance, not
     * authorization.
     */
    agentChain?: AgentChain;
  };
  /**
   * The caller's options bag, PROJECTED to the two members ADR-0058's D2
   * declares visible to the `before*` phase — `multi` and `where` — for the
   * HOOK face (#11552). `installCtx` grafts it onto the VM's `ctx.input` as a
   * NON-ENUMERABLE, frozen `options` key, which buys three things at once:
   *
   *  - the declared spelling works (`ctx.input.options.multi` / `.where`),
   *    closing the D2 declared≠observable drift for shipped bodies;
   *  - enumeration stays clean — `Object.keys(ctx.input)` still lists record
   *    fields only, the same contract `installFlatInput`'s `ownKeys` trap keeps
   *    on the in-process face (and the #7254 witness pins for bodies);
   *  - the write-back channel cannot carry it: `readCtxInputJson` reads the
   *    post-run `ctx.input` via `JSON.stringify`, which walks enumerable keys
   *    only, so `applyMutationsToInput` can never smuggle a JSON-mangled copy
   *    of the bag back over the engine's live `input.options`.
   *
   * A PROJECTION, not the whole bag, on the same reasoning as the host-error
   * allowlist below (`SANDBOX_ERROR_PASSTHROUGH`): everything marshalled here
   * becomes readable by untrusted sandboxed code, and the raw bag can carry
   * the caller's execution context and driver-facing state. `multi` and
   * `where` are what D2 declares, what the platform's own guards read, and
   * what crosses; widening the projection is a declared decision, never a
   * consumer-side accretion (PD #12).
   */
  inputOptions?: { multi?: unknown; where?: unknown };
  /**
   * The lifecycle event name the hook is firing for (e.g. `beforeInsert`,
   * `afterUpdate`). Required for hooks that subscribe to multiple events
   * and dispatch on event name.
   */
  event?: string;
  /** The object the hook/action targets — surfaces from `HookContext.object`. */
  object?: string;
  /**
   * Action only: the record id passed in the action invocation URL
   * (`POST /api/v1/actions/:object/:action/:recordId`). Hooks always have
   * the record on `input` so this stays undefined for them.
   */
  recordId?: string;
  /**
   * Action only: the record loaded by the dispatcher before the action ran
   * (when the dispatcher pre-fetches it). May be undefined for actions
   * declared with `requiresRecord: false` or when no `recordId` was supplied.
   *
   * READ-ONLY in effect. `buildActionSandboxContext` passes a plain snapshot
   * (`unwrapProxyToPlain`), and `boundActionHandler` returns `result.value`
   * without writing anything back — the hook path's `applyMutationsToInput` has
   * no action-side counterpart. So `ctx.record.x = …` inside a body mutates a
   * copy that is then discarded, for DECLARED and undeclared fields alike; to
   * persist, write through `ctx.api.object(...)`. `@objectstack/lint` warns on
   * a provably dead assignment (`action-record-write-discarded`, #4345).
   *
   * The runtime reports the same thing at INVOCATION time — see
   * {@link ScriptResult.droppedRecordWrites}. That covers what a parse cannot:
   * computed keys, aliases, and bodies authored through Studio or the API,
   * which no lint ever inspects. It only reports; whether the runtime should
   * instead refuse or honour the write remains open, and logging a discard
   * prejudges neither answer.
   */
  record?: unknown;
  /**
   * Action only: `true` exactly when the dispatcher ATTEMPTED to load the
   * subject row in the CALLER's own scope and that load did not deliver it
   * (commit f19475c0a). Absent otherwise — including on every record-less / new-record
   * action, which never attempts a load — so read it as
   * `ctx.recordLoadDenied === true`, the same absence semantics as
   * {@link referentialFieldClear}.
   *
   * This is the authorization predicate {@link record} cannot be. An action
   * body runs ELEVATED (`isSystem`, #3914) and therefore has to re-establish
   * authorization itself, but `ctx.record.id` is present whether or not the
   * caller can read the row: a refused load leaves `record.id == null`, which
   * is the exact condition on which the dispatcher stamps `recordId` back on
   * (a stamp record-less actions depend on). So `if (!ctx.record?.id) …` was
   * always false and never refused anything.
   *
   * ⚠️ It says "the row did not resolve for this caller", NOT "the platform
   * saw an authorization error": an RLS-invisible row and a nonexistent id both
   * surface as `RECORD_NOT_FOUND`, deliberately (existence non-disclosure), and
   * the flag does not pretend to separate what the read path fused. For an
   * authorization decision they are one answer.
   */
  recordLoadDenied?: boolean;
  /** Engine-side `result` (only set for after* hooks). */
  result?: unknown;
  api?: unknown;
  /**
   * Host seam behind the VM's `ctx.title(field?)` — "what is this record
   * called?", answered from the object's own `nameField` declaration (#11293).
   *
   * Hook bodies only. `installCtx` (quickjs-runner.ts) is the SOLE caller and
   * supplies both arguments; a body sees a one-argument `ctx.title(field?)`.
   *
   *  - `field === undefined` → this record's title. Resolved from the record
   *    state the hook is already firing on (`hookRecordState`, the same state
   *    the declarative `condition` gate evaluates), so a title over the
   *    record's own columns performs **no I/O** — including when it is a
   *    formula, which is the majority case. [#24197] A title formula that reads
   *    one hop through a reference costs one read per reference it reads
   *    through, on `api`.
   *  - `field` names a reference column → that related record's title. This
   *    one costs a single `findOne`, which is why the VM-facing wire gates it
   *    behind `api.read` while the no-argument form needs no capability: the
   *    token gates the body's reach for another record, and the no-argument
   *    form names this record by its own declaration.
   *
   * `api` is the read channel the installer resolves AT CALL TIME — the
   * transaction-scoped context while a body-opened `ctx.api.transaction` is in
   * flight, the base `ctx.api` otherwise. It is a parameter rather than a
   * closure because the seam is built once per invocation, in `body-runner.ts`,
   * before any transaction can exist; threading it is what keeps a title's
   * reads on the transaction's own connection instead of asking the pool for a
   * second one, which on a `pool max=1` datasource (SQLite, the default for
   * `objectstack dev`) is a deadlock rather than a slow path.
   *
   * Resolves `undefined` — never the record's id — when there is no title to
   * give. See `record-title.ts` in `@objectstack/objectql` for why an id
   * fallback is refused. Inside the VM that absence arrives as `null`, which is
   * what every host value crossing this boundary becomes when it is not
   * JSON-representable; `ctx.title() ?? '…'` reads the same either way, and
   * `=== undefined` does not, so the VM-facing contract is stated as `null`.
   */
  title?: (field: string | undefined, api: unknown, at?: number) => Promise<string | undefined>;
  /**
   * [#34374, ruling 6913660232 parameter 7] `ctx.text(key, params?)` for the
   * HOOK face and (#34374 PR2) the ACTION face — a sentence the hook declared
   * under `HookSchema.texts` (or the action under `ActionSchema.texts`, read at
   * `objects.<object>._actions.<action>.texts.<key>.message` /
   * `globalActions.<action>.texts.<key>.message`), answered
   * in the ORGANIZATION's language (translated `hooks.<hook>.texts.<key>.message`
   * first, the declared message on a miss, its `{{ }}` holes filled from
   * `params` after). Built per invocation by `buildHookTextSurface`
   * (`hook-text.ts`); `installCtx` wires it onto the VM's `ctx.text` through the
   * same deferred-promise pump as `title`. A key the hook does not declare
   * rejects as a fault naming the hook and the key; an unreadable Localization
   * setting rejects too. No capability token: it reads no record.
   */
  text?: (key: string, params?: Record<string, unknown>) => Promise<string>;
  /**
   * The engine's save-notice member, marshalled for the HOOK face (#28251) —
   * `HookContextSchema.notice` (`@objectstack/spec/data`), which objectql's
   * `triggerHooks` binds from the write's own `onNotice` listener on every
   * insert / update dispatch. `installCtx` wires it onto the VM's `ctx.notice`
   * as a synchronous host function that hands the body's string over
   * unchanged, so a sandboxed body (and a `handler` the build lowers into one)
   * reaches the same listener an in-process handler does — the body's
   * `ctx.input.options` is the frozen `{ multi, where }` projection and never
   * carried it.
   *
   * No capability token: it reads nothing and writes nothing but the
   * requester's own answer. The member itself refuses a message that is not a
   * non-empty string (a `TypeError` relayed into the VM). Absent on `find` /
   * `delete` dispatches and on the action and job faces.
   */
  notice?: (message: string, at?: number) => void;
  /**
   * [#46004] The records of one insert, for a hook with `batch: true`. Its
   * `input`, `previous`, `result` and `dispatch` are then absent, reading one on
   * `ctx` throws, and {@link title} and {@link notice} are handed the position
   * of the record they are about (`batch-records.ts`).
   */
  records?: readonly ScriptBatchRecord[];
  /** [#46004] The members `ctx` does not have beside {@link records}, each with what reading it throws. */
  recordRefusals?: Readonly<Record<string, string>>;
  /**
   * Host-provided log seam for the `['log']` capability — four levels, matching
   * the four `installCtx` (quickjs-runner.ts) wires onto the VM's `ctx.log` and
   * the four the CLI's capability extractor infers `log` from.
   *
   * `debug` joined the other three in #7661. It was the `crypto.hash` shape one
   * member over — inferred by the extractor and taught by the docs table with
   * nothing installed behind it, so the one call it typed threw inside the VM.
   * Unlike hashing it was ENFORCED rather than removed (ADR-0049): a body
   * emitting debug-level diagnostics is exactly what `--log-level debug` is
   * for, and `Logger.debug(message, meta)` already existed on the contract.
   */
  log?: {
    debug: (msg: string, data?: unknown) => void;
    info: (msg: string, data?: unknown) => void;
    warn: (msg: string, data?: unknown) => void;
    error: (msg: string, data?: unknown) => void;
  };
  /**
   * Host-provided crypto seam. `randomUUID` is the only member — it is the only
   * one `installCtx` (quickjs-runner.ts) ever wired onto the VM's `ctx.crypto`.
   *
   * `hash?: (algo, data) => Promise< string >` was declared here until spec 17
   * (#4391) with no implementation behind it anywhere: this signature, the
   * `crypto.hash` capability token and the CLI's build-time inference all
   * described a function the sandbox never installed, so the one call it typed
   * threw inside the VM. Removed rather than implemented (ADR-0049) — hashing
   * in the sandbox widens its capability and security-review surface and
   * nothing pulled for it. It returns WITH an implementation, not ahead of one.
   */
  crypto?: {
    randomUUID?: () => string;
  };
  /**
   * The mail door (`body-doors.ts`): `ctx.email.send(input)`, behind the
   * `email.send` capability. Built by the host with the caller it resolved, so
   * the sending user and organization are the host's, never the body's copy of
   * `ctx.user`. Absent when the runner was built without kernel services; the
   * VM's `ctx.email.send` then refuses a call as unavailable.
   */
  email?: { send: (input: unknown) => Promise<unknown> };
  /**
   * The activity door (`body-doors.ts`): `ctx.activity.append(input)`, behind
   * the `activity.append` capability. Same provenance as {@link email}.
   */
  activity?: { append: (input: unknown) => Promise<unknown> };
  /**
   * The calendar door (`body-work-calendar.ts`):
   * `ctx.workCalendar.workingDays(input)`, behind the `calendar.read`
   * capability. The organization whose calendar is read is the host's.
   */
  workCalendar?: { workingDays: (input: unknown) => Promise<unknown> };
  /**
   * The notification door (`body-doors.ts`): `ctx.notification.send(input)`,
   * behind the `notification.send` capability. Same provenance as {@link email}.
   */
  notification?: { send: (input: unknown) => Promise<unknown> };
}

/**
 * Result returned to the caller after script execution.
 * - For hooks the `value` is typically `undefined` (mutations happen on `ctx`).
 * - For actions the `value` is the script's return value.
 */
export interface ScriptResult {
  value: unknown;
  /** [#46004] What a batch hook did to each of {@link ScriptContext.records}, in their order. */
  mutatedRecords?: readonly ScriptBatchRecordWrite[];
  /** Total wall-clock time inside the sandbox, milliseconds. */
  durationMs: number;
  /**
   * Snapshot of `ctx.input` *as observed inside the VM after the script settled*.
   *
   * Hooks frequently mutate `ctx.input.x = y` directly without returning a value.
   * The runner dumps the post-execution `ctx.input` so the host body-runner can
   * write the mutations back through to the engine's `hookContext.input` (which
   * is itself usually a flat-record Proxy).
   *
   * `undefined` if the dump failed or the script context did not expose `input`.
   */
  mutatedInput?: Record<string, unknown>;
  /**
   * [commit 84199cb87] Hook path only: the keys of {@link mutatedInput} the BODY actually
   * assigned, defined or deleted — as opposed to every key the dump can see.
   *
   * `mutatedInput` alone cannot answer that question: it is the whole
   * post-run `ctx.input`, so a body that touched nothing produces a dump
   * identical to one that rewrote every field. The host write-back re-asserts
   * whatever it is given onto the engine's flat-input proxy, and every one of
   * those assignments is recorded by the #14088 hook-write provenance
   * recorder — which is what #14099's per-row divergence refusal reads. Handing
   * it the whole dump made that refusal blind on the shipped hook-body path,
   * and blind in a way that depended on the driver's row order.
   *
   * ⚠️ `[]` and `undefined` are DIFFERENT answers, and a consumer that fuses
   * them reintroduces the defect from the other side:
   *
   *  - `[]` — the recorder was armed and the body wrote nothing. Carry back
   *    nothing.
   *  - `undefined` — this runner cannot say (no recorder installed, the runner
   *    predates this field, the read failed). Carry back the whole dump, which
   *    is the behaviour before commit 84199cb87: narrowing on a key set that cannot speak
   *    would silently drop a write the body really made.
   *
   * Keys reachable only THROUGH a value on `ctx.input` — `ctx.input.meta.x = 1`
   * — never touch a trap and so are not listed here; `applyMutationsToInput`
   * covers them from the dump instead (see its docblock).
   */
  mutatedInputKeys?: string[];
  /**
   * Keys the script wrote on `ctx.record`, in first-write order (#4345).
   *
   * `ctx.record` is a read-only snapshot (see {@link ScriptContext.record}), so
   * every one of these writes is DISCARDED. The engine records them rather than
   * dropping them in silence: an author who believed the write persisted gets a
   * host-side diagnostic naming the fields and the remedy, instead of a green
   * action and an unchanged record — the #4001 "silent no-op manufactures false
   * completion" shape.
   *
   * Recorded by a `set`/`deleteProperty`/`defineProperty` proxy installed over
   * the snapshot inside the VM — behind an accessor, so a wholesale
   * `ctx.record = {…}` is caught as well and does not swap the recorder out.
   * Being a run-time trap rather than a parse, it sees what static analysis
   * cannot: computed keys, `Object.assign`, aliased references
   * (`const r = ctx.record; r.x = 1`), and bodies authored through Studio or
   * the API, which no lint ever inspects.
   *
   * ONLY dead writes are reported. A snapshot that leaves the body as a value
   * — `update(ctx.record)`, a spread, a return, a `JSON.stringify` — may well
   * have carried the write somewhere, so the recorder goes quiet (an `ownKeys`
   * after a write marks the escape). A plain property read does not rescue it.
   * Same direction as the author-time rule: a wrong "discarded" asserts
   * something false about the stored record, which is worse than a miss.
   *
   * `undefined` when the context carried no `record` (every hook, and actions
   * with no pre-fetched record) or when the read-back failed; empty when a
   * record was present and untouched.
   */
  droppedRecordWrites?: string[];
  /**
   * Under {@link ScriptRunOptions.resultChange} `'carry'`: what the body did to
   * `ctx.result`, worked out in full and not applied yet. `commit()` replays it
   * onto the objects the context was built from, all of it or (by throwing) none
   * of it, and answers the new `ctx.result`. `undefined` when the body changed
   * nothing. A change that cannot be carried rejects the run instead.
   */
  resultChange?: { commit(): unknown };
  /** Under {@link ScriptRunOptions.resultChange} `'detect'`: did the body change `ctx.result`? */
  resultChanged?: boolean;
}

export interface ScriptRunOptions {
  origin: ScriptOrigin;
  /**
   * Hard timeout for this invocation. The smaller of body.timeoutMs and this wins.
   *
   * For a job body this is the job's own `timeoutMs` (`JobSchema.timeoutMs`,
   * the ONE limit of a body job — `body.timeoutMs` is refused on a job), so it
   * is the only explicit value and it decides the budget alone.
   */
  timeoutMs?: number;
  /**
   * How a change the script makes to `ctx.result` is treated: `'carry'` hands it
   * back ({@link ScriptResult.resultChange}), `'detect'` only says whether there
   * was one. Absent, `ctx.result` is a copy and a change to it goes nowhere.
   */
  resultChange?: 'carry' | 'detect';
  /** Optional abort signal from the surrounding kernel. */
  signal?: AbortSignal;
}

/**
 * The sandbox engine contract. Implementations live under
 * `packages/runtime/src/sandbox/engines/`.
 */
export interface ScriptRunner {
  /** Execute an L1 expression. Pure, side-effect-free. */
  evalExpression(body: ExpressionBody, ctx: ScriptContext, opts: ScriptRunOptions): Promise<ScriptResult>;

  /** Execute an L2 sandboxed JS script body. */
  runScript(body: ScriptBody, ctx: ScriptContext, opts: ScriptRunOptions): Promise<ScriptResult>;

  /** Convenience dispatch on the discriminated union. */
  run(body: HookBody, ctx: ScriptContext, opts: ScriptRunOptions): Promise<ScriptResult>;

  /** Release any underlying VM resources. */
  dispose(): Promise<void>;
}

/**
 * Default no-op runner — throws on every call. The real engine is injected
 * during runtime bootstrap once `quickjs-emscripten` is wired in. This stub
 * lets the rest of the pipeline (loader, dispatcher, type plumbing) compile
 * and be unit-tested ahead of the engine landing.
 */
export class UnimplementedScriptRunner implements ScriptRunner {
  evalExpression(_body: ExpressionBody, _ctx: ScriptContext, _opts: ScriptRunOptions): Promise<ScriptResult> {
    return Promise.reject(new Error('ScriptRunner not configured: install a quickjs engine first.'));
  }
  runScript(_body: ScriptBody, _ctx: ScriptContext, _opts: ScriptRunOptions): Promise<ScriptResult> {
    return Promise.reject(new Error('ScriptRunner not configured: install a quickjs engine first.'));
  }
  run(body: HookBody, ctx: ScriptContext, opts: ScriptRunOptions): Promise<ScriptResult> {
    return body.language === 'expression'
      ? this.evalExpression(body, ctx, opts)
      : this.runScript(body, ctx, opts);
  }
  dispose(): Promise<void> {
    return Promise.resolve();
  }
}
