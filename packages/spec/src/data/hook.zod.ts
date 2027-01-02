// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { EvaluatedExpressionInputSchema } from '../shared/expression.zod';
import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { AgentChainSchema } from '../kernel/execution-context.zod';
// [#21565] The stored-metadata family's ONE membership predicate — the function
// object the runtime's bind refusal and every stored-body read exit judge by
// (`@objectstack/spec/kernel` re-exports it from this leaf). ⛔ Never restate
// its table list here. Imported from the import-free leaf, not from
// `metadata-type-redaction.ts`, whose closure (the credential derivation and the
// conversion chain) has no business in this schema's import graph.
import { STORED_METADATA_BODY_PRESCRIPTION, isStoredMetadataBodyObject } from '../kernel/stored-metadata-body-objects';
import { HookBodyCapability, HookBodySchema } from './hook-body.zod';
import { handlerFunction, handlerScriptMemoryMb, refuseHandlerFunctionContradictions } from './handler-function';
// [#25653] The save-time half of the identity-assignment refusal — the set, the
// body-source reading and the refusal text, shared with `ActionSchema`. An
// import-free leaf, so this schema's import graph is unchanged.
import {
  identityAssignmentBodyWriteRefusal,
  identityAssignmentWritesNamedIn,
} from '../identity/identity-assignment-body-writes';
// Type-only, and it must stay that way: `contracts/` already imports `data/`
// (`contracts/data-engine.ts`), so a VALUE import here would close a runtime
// cycle. `import type` is erased, leaving the edge in the type graph only.
import type { IScopedContext } from '../contracts/scoped-context';
import type { BodyObjectName } from './app-objects';
import type { HookBodyContext, HookWriteEventType } from './body-context';
// [#26170] The refusal catalogue's code spelling, the save-time reading of a
// body's literal throws and the sentence — an import-free leaf the runtime
// reads too, so this schema's import graph is unchanged.
import {
  batchHookAbsentMembersReadIn,
  batchHookMemberRefused,
  HOOK_REFUSAL_CODE_PATTERN,
  HOOK_TEXT_KEY_PATTERN,
  hookRefusalCodesThrownIn,
  hookRefusalReasonsThrownIn,
  isUndeclaredThrownReason,
  hookRefusalsWithoutSandboxedBody,
  hookTextKeysAskedIn,
  hookTextsWithoutRunnableCode,
  undeclaredHookRefusalCodeAtSave,
  undeclaredHookRefusalReasonAtSave,
  undeclaredHookTextKeyAtSave,
} from './hook-refusal-codes';
// [#34273] One entry shape for a hook's and an action's refusal catalogue, and
// for a hook's declared texts (#34374) — the shared declared-entry factory.
import { declaredRefusalEntrySchema, declaredTextEntrySchema } from './declared-entry.zod';

/*
 * ── Unknown-key strictness (#4001 data step) ────────────────────────────────
 *
 * {@link HookSchema} (the AUTHORING shape) and its `retryPolicy` block are
 * `.strict()`. `hook` is a registered metadata type — it sits in
 * BUILTIN_METADATA_TYPE_SCHEMAS, so the same shape backs `defineStack({ hooks })`
 * parsing, the `/api/v1/meta/types/hook` endpoint, and the Studio form. A key it
 * silently dropped was invisible on every one of those surfaces.
 *
 * {@link HookContextSchema} is deliberately NOT strict, and must not become so.
 * It is the RUNTIME shape the engine hands to a handler — nobody authors it.
 * Strictness there would invert the contract: adding a field to the context
 * (as `provenance` was in #3712) would turn an engine-internal enrichment into
 * a breaking change for anyone parsing a context they were handed. Same
 * reasoning as `RLSUserContextSchema` / `FlowVersionHistorySchema`.
 *
 * One near-miss key name, aliased because it is genuinely easy to cross:
 *   - hook `retryPolicy.backoffMs` vs datasource `retryPolicy.baseDelayMs`
 * The other one — hook-level `timeout` vs body-level `timeoutMs` — was closed
 * by #14478: both levels now spell `timeoutMs`, and the bare `timeout` is a
 * tombstone carrying the rename.
 */

/*
 * ── An empty target is not "no target" ──────────────────────────────────────
 *
 * `object` had no emptiness constraint, so `''`, `[]` and `['']` all parsed.
 * The binder (`normalizeObjects` in `packages/objectql/src/hook-binder.ts`)
 * then mapped the first two to `['*']` — and `'*'` is the match-everything
 * sentinel in the engine's dispatch (`targets.includes('*')`). An author who
 * left the target blank therefore got a hook registered on EVERY object in the
 * tenant, on every event listed, with no diagnostic anywhere.
 *
 * That is the #4001 failure mode pointed the wrong way: the usual silent strip
 * narrows what was written, this one WIDENS it — blank intent became the
 * broadest possible blast radius. `['']` failed the other way, registering on
 * an object named `''` that nothing matches — a hook that can never fire
 * (ADR-0078 "no silently inert metadata").
 *
 * Both are refused here, and the binder no longer escalates: a target it cannot
 * make sense of is skipped and recorded, never widened. A wildcard hook remains
 * entirely legitimate — it just has to be SPELLED `'*'`, so that it is a choice
 * a reviewer can see in the diff rather than a default someone fell into.
 */
const hookTargetError =
  'A hook `object` target must name at least one object. An empty target is not '
  + '"no target": until this shape was closed, `\'\'` and `[]` were widened to the wildcard `\'*\'`, '
  + 'registering the hook on EVERY object, and `[\'\']` registered it on an object '
  + 'name nothing matches, so it could never fire. Name the object(s) — '
  + "`object: 'account'` or `object: ['account', 'contact']` — or, if firing on "
  + "every object really is the intent, write the wildcard explicitly: `object: '*'`.";

/*
 * ── A hook body is never bound to a table of stored metadata ────────────────
 *
 * [#21565] `sys_metadata` and `sys_metadata_history` — the family
 * `isStoredMetadataBodyObject` answers for — have ONE writer for an
 * app-authored body: the metadata protocol, where a change is validated and its
 * provenance recorded (#21520, ruling A). The runtime enforces that at its
 * binding point: `hookBodyRunnerFactory` (`packages/runtime/src/sandbox/
 * body-runner.ts`) throws for a hook whose `body` targets a family table, so
 * the hook is never registered and never runs. Authoring accepted the very same
 * hook — the metadata save door answered 200 for it — and the author learned
 * otherwise only from a server log.
 *
 * So the parse refuses it as well, with the runtime's own prescription, at
 * every door that parses a hook: the metadata save door, `defineStack` /
 * `os validate`, compile, and an artifact's parse (the JSON-stage hook in
 * `stack.zod.ts` keeps this check through `safeExtend`). The refused set is
 * EXACTLY the bind's — read from `storedMetadataBodyHookBindingRefusal` in
 * `packages/runtime/src/stored-metadata-body-boundary.ts`, never widened or
 * narrowed here:
 *
 *  - a hook carrying a `body`, in any form {@link HookBodySchema} admits — the
 *    runtime refuses before it looks at the body's language;
 *  - whose `object` NAMES a family table: the string itself, or any member of
 *    the list, and one family member refuses the whole hook, as at bind;
 *  - judged by the same predicate, by exact name.
 *
 * Outside it, exactly as at bind: a hook with no `body` (a code `handler` — the
 * platform's own hooks are code, and ruling A leaves platform code out), and the
 * wildcard `'*'`, which names no family table: it binds, and the runtime never
 * runs its body for a family table's event.
 *
 * The prescription repeats the runtime's sentence word for word: it is the
 * leaf's exported `STORED_METADATA_BODY_PRESCRIPTION`, imported above, which
 * the flow write-node refusal ends on as well.
 */

/**
 * The object-level check that refuses a hook `body` bound to a stored-metadata
 * table — one issue per family table the target names, at `object` for a
 * string target and at `object[i]` for a list member. See the block above for
 * the refused set and why it is the runtime's.
 */
function refuseBodyOnStoredMetadataTarget(
  hook: { object: string | string[]; body?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (hook.body === undefined) return;
  const listed = Array.isArray(hook.object);
  const targets = listed ? (hook.object as string[]) : [hook.object as string];
  targets.forEach((name, index) => {
    if (!isStoredMetadataBodyObject(name)) return;
    ctx.addIssue({
      code: 'custom',
      path: listed ? ['object', index] : ['object'],
      message:
        `\`object\` names '${name}', a table of stored metadata, and this hook carries a \`body\`: an `
        + 'app-authored hook body may not be bound to a stored-metadata table, so the runtime refuses to '
        + `register the hook and it never runs. ${STORED_METADATA_BODY_PRESCRIPTION}`,
    });
  });
}

/*
 * ── A hook that runs as system does not write identity assignment ───────────
 *
 * [#25653, ruling record 6384657105 letter A] App-authored automation does not
 * use elevation to write `sys_user_position`, `sys_user_permission_set`,
 * `sys_invitation` or `sys_member`. The data middleware refuses that write at
 * run time with `PERMISSION_DENIED` (`flow-system-identity-write-refusal.ts`,
 * plugin-security), whichever way the hook came to be elevated. The parse
 * refuses the hook whose `body` says so in writing, so the author meets the
 * refusal at every door that parses a hook — the metadata save door,
 * `defineStack` / `os validate`, compile, an artifact's parse (the JSON-stage
 * hook in `stack.zod.ts` keeps this check through `safeExtend`) — instead of
 * in a failed write:
 *
 *  - a hook that declares `runAs: 'system'`, the one elevation its metadata
 *    states;
 *  - carrying a sandboxed JS (L2) `body` — an expression (L1) body performs no
 *    IO, and a code `handler` is not metadata a parse can read;
 *  - whose `source` names a write (`insert`, `update`, `updateById`,
 *    `updateEach`, `delete`, `updateMany`, `deleteMany`, `upsert`) on
 *    `ctx.api.object('<one of the four>')`, called on the handle or on a name
 *    the body bound it to. One issue per object, at `body.source`.
 *
 * Reads of the four objects stay legal, as they do at run time. The run-time
 * refusal stays the enforcement for every elevated write; this is its
 * authoring half (the #21565 precedent above).
 */

/**
 * The object-level check that refuses a `runAs: 'system'` hook whose sandboxed
 * body names a write to an identity-assignment object. See the block above.
 */
function refuseElevatedIdentityAssignmentBodyWrite(
  hook: { runAs?: string; body?: { language?: string; source?: unknown } },
  ctx: z.RefinementCtx,
): void {
  if (hook.runAs !== 'system' || hook.body?.language !== 'js' || typeof hook.body.source !== 'string') return;
  for (const object of identityAssignmentWritesNamedIn(hook.body.source)) {
    ctx.addIssue({
      code: 'custom',
      path: ['body', 'source'],
      message: identityAssignmentBodyWriteRefusal(object, 'hook'),
    });
  }
}

/*
 * ── A hook body is not granted `email.send` ──────────────────────────────────
 *
 * [#32004, ruling 6843314411] A message cannot be taken back, and the write
 * that runs a hook may still roll back, so a hook body sends no mail: mail on a
 * record change goes through an action, a job or a flow. The runtime refuses
 * to bind a hook body granted `email.send` (`hookBodyRunnerFactory`) and
 * refuses `ctx.email.send` in a hook body at every call; the parse refuses the
 * grant at every door that parses a hook — the metadata save door,
 * `defineStack` / `os validate`, compile (where the build infers the grant from
 * a handler's `ctx.email.send` call), an artifact's parse — so the author meets
 * it before the hook is deployed. One issue, at the grant. An action or a job
 * body is granted it as before.
 */

/** The object-level check that refuses a hook body granted `email.send`. See the block above. */
function refuseHookBodyMailGrant(
  hook: { body?: { language?: string; capabilities?: unknown } },
  ctx: z.RefinementCtx,
): void {
  const granted = hook.body?.language === 'js' ? hook.body.capabilities : undefined;
  if (!Array.isArray(granted)) return;
  const index = granted.indexOf('email.send');
  if (index < 0) return;
  ctx.addIssue({
    code: 'custom',
    path: ['body', 'capabilities', index],
    message:
      'A hook body cannot be granted `email.send`: a message cannot be taken back if the write that runs the hook '
      + 'rolls back. Remove the grant and the `ctx.email.send` call, and send mail on a record change from an action, '
      + 'a job or a flow.',
  });
}

/*
 * ── A hook that declares `refusals` refuses by code only ────────────────────
 *
 * [#26170, maintainer ruling 6431311681 letter A] A hook's refusal catalogue
 * names every refusal its code may throw. The runtime answers a declared code
 * with the declared message in the caller's locale; it refuses a code the
 * catalogue does not declare, loudly. Where the hook's source names the code
 * literally in a `throw` (`hookRefusalCodesThrownIn`), the save decides it
 * first: the parse refuses the hook at every door that parses one — the
 * metadata save door, `defineStack` / `os validate`, compile, an artifact's
 * parse — so the author meets the refusal before any write does. One issue per
 * code. A code that arrives any other way is the run-time refusal's. The same
 * holds for a reason under a code that declares `reasons` (#33214,
 * `hookRefusalReasonsThrownIn`); under a code that declares none, a single
 * thrown `reason` is not read at all, as before. A reason inside a `reasons`
 * list (#36877, ruling 7178348458) is read under every code: under one that
 * declares no `reasons`, every listed reason is undeclared and the save
 * refuses it (`isUndeclaredThrownReason`).
 *
 * [#33214, ruling 6879477573 letter A] The catalogue is answered on every path
 * a hook runs on: a sandboxed `js` body, and an in-process `handler` — an
 * inline function (`os build` lowers it to a `js` body; a source boot runs it
 * in-process) or the string reference the build leaves when it cannot lower
 * one. The source a save reads is the code that runs: a `js` body's `source`
 * (a body wins over a handler at bind), else an inline handler's own source,
 * which is the text the build's lowering peels. A string reference names code
 * the save cannot read, so its codes are the run-time refusal's alone. Only a
 * hook whose code cannot throw a code — an `expression` body, or neither a body
 * nor a handler — is refused at `refusals`: the catalogue would be demanded by
 * `os i18n` and served by nobody.
 *
 * A hook that declares no `refusals` is untouched: its throws are answered as
 * they always were.
 */

/** The source a save reads a hook's literal throws from, and where an issue about it points. */
function refusalSourceOf(
  hook: { body?: { language?: string; source?: unknown }; handler?: unknown },
): { source: string; at: 'body.source' | 'handler' } | undefined {
  if (hook.body?.language === 'js') {
    return typeof hook.body.source === 'string' ? { source: hook.body.source, at: 'body.source' } : undefined;
  }
  if (typeof hook.handler === 'function') {
    let source: string;
    try {
      source = Function.prototype.toString.call(hook.handler);
    } catch {
      return undefined;
    }
    return { source, at: 'handler' };
  }
  return undefined;
}

/**
 * The object-level check that refuses a catalogue nothing would answer, and a
 * code (or a reason under a code) a hook's source throws literally that its
 * `refusals` does not declare. See the block above.
 */
function refuseUndeclaredLiteralRefusalCode(
  hook: {
    refusals?: Record<string, { reasons?: Record<string, unknown> } | undefined>;
    body?: { language?: string; source?: unknown };
    handler?: unknown;
  },
  ctx: z.RefinementCtx,
): void {
  if (!hook.refusals) return;
  const hasHandler = typeof hook.handler === 'function' || (typeof hook.handler === 'string' && hook.handler.length > 0);
  const answered = hook.body === undefined ? hasHandler : hook.body.language === 'js';
  if (!answered) {
    ctx.addIssue({ code: 'custom', path: ['refusals'], message: hookRefusalsWithoutSandboxedBody(hook.body?.language) });
    return;
  }
  const read = refusalSourceOf(hook);
  if (!read) return;
  const path = read.at === 'body.source' ? ['body', 'source'] : ['handler'];
  const declared = Object.keys(hook.refusals);
  for (const code of hookRefusalCodesThrownIn(read.source)) {
    if (Object.prototype.hasOwnProperty.call(hook.refusals, code)) continue;
    ctx.addIssue({ code: 'custom', path, message: undeclaredHookRefusalCodeAtSave(code, declared, read.at) });
  }
  for (const pair of hookRefusalReasonsThrownIn(read.source)) {
    const { code, reason } = pair;
    if (!Object.prototype.hasOwnProperty.call(hook.refusals, code)) continue;
    // A single `reason` is read only under a code that declares `reasons`:
    // under any other code it is not part of the refusal, exactly as before
    // `reasons` existed, so a hook that already throws one is answered as it
    // was. A reason in a `reasons` list (#36877) is judged under every code.
    const reasons = hook.refusals[code]?.reasons;
    if (!isUndeclaredThrownReason(pair, reasons)) continue;
    ctx.addIssue({
      code: 'custom',
      path,
      message: undeclaredHookRefusalReasonAtSave(code, reason, Object.keys(reasons ?? {}), read.at),
    });
  }
}

/**
 * [#34374, ruling 6913660232 parameter 7] The object-level check that refuses
 * `texts` nothing could ask for, and a key a hook's source asks for literally
 * (`ctx.text('key')` or `ctx.text?.('key')`) that `texts` does not declare —
 * the refusal catalogue's two halves above, for the sentences a hook writes
 * into a record.
 */
function refuseUndeclaredLiteralTextKey(
  hook: {
    texts?: Record<string, unknown>;
    body?: { language?: string; source?: unknown };
    handler?: unknown;
  },
  ctx: z.RefinementCtx,
): void {
  if (!hook.texts) return;
  const hasHandler = typeof hook.handler === 'function' || (typeof hook.handler === 'string' && hook.handler.length > 0);
  const answered = hook.body === undefined ? hasHandler : hook.body.language === 'js';
  if (!answered) {
    ctx.addIssue({ code: 'custom', path: ['texts'], message: hookTextsWithoutRunnableCode(hook.body?.language) });
    return;
  }
  const read = refusalSourceOf(hook);
  if (!read) return;
  const path = read.at === 'body.source' ? ['body', 'source'] : ['handler'];
  const declared = Object.keys(hook.texts);
  for (const key of hookTextKeysAskedIn(read.source)) {
    if (Object.prototype.hasOwnProperty.call(hook.texts, key)) continue;
    ctx.addIssue({ code: 'custom', path, message: undeclaredHookTextKeyAtSave(key, declared, read.at) });
  }
}

/** The events a hook with `batch: true` may list. */
const BATCH_HOOK_EVENTS: readonly string[] = ['beforeInsert', 'afterInsert'];

/**
 * [#46004] What a hook with `batch: true` may not say. It covers the records of
 * an insert and nothing else, and it stands or falls with that insert: a run
 * in the background, a second try, or an error that is only logged would each
 * be about all its records at once. A source that names a member of `ctx` which
 * a batch hook does not have is refused here too.
 */
function refuseBatchHookContradictions(
  hook: {
    batch?: boolean;
    events: readonly string[];
    async?: boolean;
    retryPolicy?: unknown;
    onError?: string;
    body?: { language?: string; source?: unknown };
    handler?: unknown;
  },
  ctx: z.RefinementCtx,
): void {
  if (hook.batch !== true) return;
  const refuse = (path: (string | number)[], message: string): void => { ctx.addIssue({ code: 'custom', path, message }); };
  hook.events.forEach((event, index) => {
    if (BATCH_HOOK_EVENTS.includes(event)) return;
    refuse(['events', index],
      `A hook with \`batch: true\` runs on \`beforeInsert\` and \`afterInsert\` only, not on \`${event}\`. `
      + `Move \`${event}\` to a hook of its own without \`batch\`.`);
  });
  if (hook.async === true) {
    refuse(['async'], 'A hook with `batch: true` cannot be `async: true`: it runs inside the insert. Remove one of the two.');
  }
  if (hook.retryPolicy !== undefined) {
    refuse(['retryPolicy'], 'A hook with `batch: true` takes no `retryPolicy`: a second run would meet the records as the first one left them. Remove one of the two.');
  }
  if (hook.onError === 'log') {
    refuse(['onError'], "A hook with `batch: true` cannot have `onError: 'log'`: its error is about all the records at once, and refuses the insert. Remove one of the two.");
  }
  if (hook.body?.language === 'expression') {
    refuse(['body'], "A hook with `batch: true` needs code that goes through `ctx.records`, and an `expression` body has none. Write a `js` body or a `handler`.");
  }
  const read = refusalSourceOf(hook);
  if (!read) return;
  const path = read.at === 'body.source' ? ['body', 'source'] : ['handler'];
  for (const member of batchHookAbsentMembersReadIn(read.source)) refuse(path, batchHookMemberRefused(member));
}

/**
 * One entry of a hook's refusal catalogue (#26170): the sentence the user
 * reads when the hook throws this entry's code, and the status the refusal is
 * answered with. The message is translated whole through
 * `hooks.<hook>.refusals.<CODE>.message`; `reasons` and `params` (#33214,
 * ruling 6879477573) are documented on the shared factory
 * (`declared-entry.zod.ts`), which builds `ActionSchema`'s catalogue
 * entry (#34273) from the same rules, so the two cannot drift.
 */
export const HookRefusalSchema = declaredRefusalEntrySchema('hook');

export type HookRefusal = z.input<typeof HookRefusalSchema>;

/**
 * One declared text of a hook (#34374, ruling 6913660232 parameter 7): a
 * sentence the hook writes into a record for people to read, picked in the
 * ORGANIZATION's language when the hook asks for it (`ctx.text(key, params)`);
 * with `locale: 'caller'`, a sentence it only shows, in the caller's (#47157).
 *
 * The message is the source-locale sentence and the fallback; its translation
 * is `hooks.<hook>.texts.<key>.message`, picked first, its `{{ NAME }}` holes
 * filled from the call's `params` after — a declared refusal's posture
 * ({@link HookRefusalSchema}), with the organization's language in place of
 * the caller's. An entry that declares no `params` is plain text and a hole in
 * it is refused. With `params`, a hole over an undeclared name is refused at
 * parse; a hole holding logic, an unknown formatter, an empty hole and a
 * `currency` formatter with no code are refused where the text is compiled —
 * `os validate`, `compile` and the publish gate (`@objectstack/lint`
 * `validate-hook-refusal-templates.ts`, which judges `texts` beside
 * `refusals`). A translation whose holes do not render at run time is dropped
 * for this `message`, filled. Built by the shared declared-entry factory
 * (`declared-entry.zod.ts`), the refusal entry's core with no `status` or
 * `reasons`, which the action half of #34374 reuses.
 */
export const HookTextSchema = declaredTextEntrySchema('hook');

export type HookText = z.input<typeof HookTextSchema>;

/**
 * Hook Lifecycle Events
 * Defines the interception points in the ObjectQL execution pipeline.
 */

/**
 * The lifecycle events a hook can subscribe to.
 *
 * ## `after*` fires INSIDE the unit of work, not after it commits (#7477)
 *
 * `afterInsert` / `afterUpdate` / `afterDelete` mean **"the write has been
 * requested and will happen unless this unit of work is undone"** — NOT "the
 * write happened". They are dispatched before the enclosing transaction (if
 * there is one) commits, so a later refusal can roll the row back after the
 * hook has already run. Ruled on #7477 (2026-08-11) as the declared semantics,
 * not an implementation detail to be re-timed later. A blocking hook RUNS at
 * that dispatch; an `async: true` hook is dispatched there too but runs only
 * once the unit commits, and never when it rolls back (#33760, see `async`
 * below) — so for an async hook, what this section says about a hook that
 * "has already run" does not apply.
 *
 * Four ordinary ways a write ends up inside such a unit:
 *   - the write door itself, when the object has a blocking (not `async`)
 *     `after*` hook whose `onError` is `abort` (the default) — limited to an
 *     object on the default datasource whose driver declares transactions, so
 *     that hook's abort rolls the row back (#22782); see `onError` below for
 *     what `abort` means where this unit is not opened;
 *   - a by-id `delete()` whose cascade is atomic — each dependent's own
 *     `afterDelete` runs inside the wrap the parent opened (#7413);
 *   - a `batchData`/`deleteManyData` call with `atomic: true` — every member's
 *     `after*` runs inside one transaction that aborts on the first failure
 *     (#4620);
 *   - any caller that opened `engine.transaction()` / `ctx.api.transaction()`
 *     around the write itself.
 *
 * What that means for a handler:
 *   - **Effects through the same engine are safe — in a blocking hook.** A
 *     blocking (not `async`) hook's `ctx.api` / `ctx.ql` writes join the same
 *     transaction and roll back with everything else — which is exactly what
 *     makes an in-engine audit hook correct. An `async: true` hook is the
 *     exception: it runs after the unit commits and not at all if it rolls
 *     back (see `async` below), so its writes are never part of the unit.
 *   - **Effects OUTSIDE the engine are the hook's own responsibility to make
 *     rollback-tolerant** — webhooks, notifications, external index updates,
 *     file deletion, email. On a rollback the row survives and the
 *     announcement has already gone out. Make such an effect idempotent and
 *     reconcilable, or enqueue it for a worker that re-reads the row before
 *     acting rather than trusting the event alone. This is a blocking hook's
 *     burden: an `async: true` hook runs only after the commit, so it never
 *     announces a write that was rolled back.
 *
 * The `before*` events carry no such caveat: they run before the write is
 * issued, and throwing from one refuses the operation.
 *
 * ## `beforeRestore` / `afterRestore`: a recycle-bin restore (#45882)
 *
 * Restoring an entry of the recycle bin (ADR-0148) writes its records back as
 * they stood. No insert hook runs. An app's rule about a restored record goes
 * on these two events; an app that lists neither has its records restored
 * without being asked.
 *
 *   - **When.** Once for every record of the entry, each on its own object: the
 *     deleted record first, then the records its delete took along, in the
 *     order the entry keeps them. `beforeRestore` runs for all of them after
 *     the platform's own checks (an id or a unique value in use, a missing
 *     parent, a closed document) and before the first write. A throw refuses
 *     the whole restore, answered as an insert hook's refusal is, and the
 *     entry stays in the bin. `afterRestore` runs for all of them once the
 *     records and the references to them are written, before the parents'
 *     roll-up fields are recomputed and before `data.record.restored` is
 *     announced, as `afterInsert` runs on an insert. A throw undoes the restore.
 *   - **What the hook gets.** An insert hook's context, so one body may list
 *     `beforeInsert` and `beforeRestore`: `input` is the whole record as it
 *     will be written, `previous` is `null` in a `condition` and absent on
 *     `ctx`, and `result` is the stored record on `afterRestore`. `created_at`
 *     and `created_by` are the record's own; a `secret` field is empty,
 *     because the delete released it. `ctx.user` is the person who restores.
 *     `ctx.notice` is absent: call it as `ctx.notice?.(…)` in a shared body.
 *   - **`beforeRestore` cannot change the record.** A hook that leaves another
 *     value on `input` refuses the restore with `ERR_HOOK_CHANGED_RESTORED_ROW`,
 *     naming the fields. A shared body makes its change only when `ctx.event`
 *     is `beforeInsert`. To change a restored record, write it through
 *     `ctx.api` from `afterRestore`. A change to `result` there reaches nobody:
 *     a restore answers ids, not records.
 *   - **One unit of work.** The restore runs in one transaction when all its
 *     objects are on the recycle bin's datasource and that datasource has
 *     transactions. `ctx.api` reads and writes in it, and a throw rolls back
 *     what the hooks wrote too. Otherwise a throw takes back each record and
 *     reference the restore wrote, one by one, and what a hook itself wrote
 *     through `ctx.api` stays; an `async: true` `afterRestore` hook then starts
 *     at once, and may have run for a restore that a later hook undid.
 */
export const HookEvent = z.enum([
  // Read — one event per read, regardless of shape. `beforeFind`/`afterFind`
  // fire for BOTH `find` and `findOne` (the event attaches to record
  // materialization, not to the engine method — Rails' `after_find` model), so
  // a single subscription covers every read path. There is deliberately no
  // per-method read event (`findOne`/`count`/`aggregate`): read authorization
  // and row filtering are the RLS/permission middleware's job, and field
  // masking is field-level metadata — not something every author re-implements
  // as a hook. See #3195.
  'beforeFind', 'afterFind',

  // Write — before/after per mutation kind. These fire on BOTH single-id and
  // bulk (`multi: true`) writes: a bulk update/delete runs the SAME
  // `beforeUpdate`/`beforeDelete`/`afterUpdate`/`afterDelete` (there is no
  // per-cardinality `*Many` event — one write event covers one row or many,
  // Salesforce's bulk-first model). The row-scoping predicate is NOT reachable
  // from `input` on those write events: it lives on the engine-internal
  // `OperationContext.ast` (#2982) so that the filters middleware composes onto
  // it, where no handler can widen it — scope a bulk batch through
  // `options.where` at the CALLER, or work per row on the `after*` events. Full
  // per-event shapes in the `HookContextSchema.input` contract table below,
  // pinned against the real engine by
  // `packages/objectql/src/hook-input-shape-contract.test.ts`. See #3195.
  'beforeInsert', 'afterInsert',
  'beforeUpdate', 'afterUpdate',
  'beforeDelete', 'afterDelete',

  // Recycle bin — one restored record per dispatch (#45882). No insert hook
  // runs on a restore. Contract in the docblock above.
  'beforeRestore', 'afterRestore',
]);

/**
 * Hook Definition Schema
 * 
 * Hooks serve as the "Logic Layer" in ObjectStack, allowing developers to 
 * inject custom code during the data access lifecycle.
 * 
 * Use cases:
 * - Data Enrichment (Default values, Calculated fields)
 * - Validation (Complex business rules)
 * - Side Effects (Sending emails, Syncing to external systems)
 * - Security (Filtering data based on context)
 */
export const HookSchema = lazySchema(() => strictObject(
  {
    surface: 'this hook',
    aliases: {
      hookname: 'name',
      objectname: 'object',
      objects: 'object',
      event: 'events',
      fn: 'handler',
      callback: 'handler',
      order: 'priority',
      sequence: 'priority',
      background: 'async',
      isasync: 'async',
      when: 'condition',
      predicate: 'condition',
      bulk: 'batch',
      isbatch: 'batch',
      retry: 'retryPolicy',
      errorpolicy: 'onError',
      onfailure: 'onError',
      // [#14010] `run_as` / `run-as` / `RunAs` all probe-fold to this one entry.
      runas: 'runAs',
    },
    guidance: {
      enabled:
        '`enabled` is not a hook key — a hook has no on/off switch. Gate it with `condition` '
        + '(the hook is skipped when the predicate is false), or remove the hook.',
      active:
        '`active` is not a hook key — a hook has no on/off switch. Gate it with `condition`, '
        + 'or remove the hook.',
      // [#14010] The elevation near-misses. A hook's ONLY declared elevation knob
      // is `runAs`; `ctx.api.sudo()` is real on the in-process ScopedContext and
      // a TypeError in the sandbox, so every spelling that reaches for it is
      // pointed at the key that works on both surfaces.
      sudo:
        "`sudo` is not a hook key. Declare `runAs: 'system'` to run the hook's `ctx.api` "
        + 'data operations elevated (bypassing RLS and field-level write checks); '
        + "`runAs: 'user'` pins them to the triggering user; the default `'inherit'` keeps "
        + 'the context of the write that fired the hook.',
      elevate:
        "`elevate` is not a hook key. Declare `runAs: 'system'` to run the hook's `ctx.api` "
        + "data operations elevated, `runAs: 'user'` to pin them to the triggering user.",
      elevated:
        "`elevated` is not a hook key. Declare `runAs: 'system'` to run the hook's `ctx.api` "
        + "data operations elevated, `runAs: 'user'` to pin them to the triggering user.",
      isSystem:
        "`isSystem` is not a hook key — it is an ExecutionContext flag, not a declaration. "
        + "Declare `runAs: 'system'` to run the hook's `ctx.api` data operations elevated.",
    },
    history: 'Until this shape was closed, these were dropped silently — the hook still registered and ran.',
  },
  {
  /**
   * Unique identifier for the hook
   * Required for debugging and overriding.
   */
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe('Hook unique name (snake_case)'),

  /**
   * Human readable label
   */
  label: z.string().optional().describe('Description of what this hook does'),

  /**
   * Target Object(s)
   * can be:
   * - Single object: "account"
   * - List of objects: ["account", "contact"]
   * - Wildcard: "*" (All objects)
   *
   * Must name at least one object. An empty target (`''`, `[]`, `['']`) is
   * refused rather than widened to the wildcard — see {@link hookTargetError},
   * which carries the rejection text and the reason.
   */
  object: z.union([z.string(), z.array(z.string())])
    .refine(
      (v) => (Array.isArray(v)
        ? v.length > 0 && v.every((name) => name.trim().length > 0)
        : v.trim().length > 0),
      { error: hookTargetError },
    )
    .describe('Target object(s)'),

  /**
   * Events to subscribe to
   * Combinations of timing (before/after) and action (find/insert/update/delete/etc)
   */
  events: z.array(HookEvent).describe('Lifecycle events'),

  /**
   * Handler Logic — the main way to write a hook's code (#13718).
   *
   * Three accepted shapes:
   *
   *   - **Exported function**: `handler: keepStock` with {@link capabilities}
   *     beside it, where `keepStock` is a function that a file in the
   *     package's `logic/` folder (or the app's `src/logic/`) exports.
   *     `objectstack build` bundles it with what it imports into `body`, and
   *     fails when it cannot. The two keys say the form together.
   *   - **Inline function** (authoring): `handler: async (ctx) => { ... }`,
   *     without `capabilities`. The build lowers its text into `body`, infers
   *     the capabilities, and falls back to a runtime module when it cannot.
   *   - **String reference** (build artifact): `handler: 'my_fn'`.
   *     Resolved at bind time inside the hook's OWN package only: the
   *     package's `functions` map (on the artifact path, its runtime module
   *     supplies it) and the functions that same package registered on the
   *     engine. A function another package registered is never reached by
   *     name. A name the package does not hold — a typo, or another
   *     package's function — is refused at registration
   *     (`INVALID_REFERENCE`, 400) and the hook is not bound.
   *     A hook authored at runtime through the metadata API ships with no
   *     code package and holds no functions: give it a `body`. To reuse
   *     another package's function, import it from the package that owns
   *     it and declare it in this package's own `functions`.
   *
   * `objectstack build` automatically lowers inline functions of the second
   * shape to the string form (using `Hook.name` as the ref) and emits the originals
   * into a sibling `objectstack-runtime.<hash>.mjs` referenced by the
   * top-level `runtimeModule` field. The JSON artifact therefore only
   * ever contains the string form.
   */
  handler: z.union([z.string(), handlerFunction('Expected function')]).optional().describe('The code of the hook: a function exported by a file in `logic/`, with `capabilities` beside it. `os build` bundles it with its imports into `body` and fails when it cannot. Also accepted: an inline function without `capabilities` (lowered from its text, capabilities inferred), and the name of a function of the package (string, what a build leaves when it cannot lower an inline function).'),

  /**
   * What the script of a {@link handler} function may use: the same tokens, and
   * the same meaning, as `body.capabilities`, where the build puts them. The
   * build refuses a capability it sees the code use and does not find here; it
   * infers none. Its presence beside a function is what says "bundle this one",
   * so a script that uses nothing says `[]`. Refused without a function.
   */
  capabilities: z.array(HookBodyCapability).optional().describe('What the function in `handler` may use, the same tokens as `body.capabilities` (`[]` when it uses nothing). Required for a function to be bundled into `body`; refused beside `body` or a handler name. The build refuses a capability the code uses and this list does not name.'),

  /**
   * The memory limit of the bundled script of a {@link handler} function, for
   * one that needs more than the default 32 MB: the build moves it into
   * `body.memoryMb`. Refused without a function that has {@link capabilities}.
   */
  memoryMb: handlerScriptMemoryMb,

  /**
   * Hook Body (L1 expression or L2 sandboxed JS).
   *
   * What `objectstack build` writes from a {@link handler} function, and what
   * code authored at runtime (Studio, the metadata API) writes by hand. When
   * both are present, the runtime loader uses `body` and ignores `handler`; a
   * function with `capabilities` beside a `body` is refused.
   *
   * - `{ language: 'expression', source: '...' }` — pure formula (L1).
   * - `{ language: 'js', source: '...', capabilities: [...] }` — sandboxed JS (L2).
   *
   * Authoring convenience: `objectstack build` extracts inline TS handlers from
   * `*.hook.ts` files, AST-checks them, and emits the result here. See plan §6.
   *
   * A hook body cannot send mail (ruling 6843314411 on #32004): a message
   * cannot be taken back if the write that runs the hook rolls back, so a
   * `js` body granted `email.send` is refused at parse
   * (`refuseHookBodyMailGrant`). Mail on a record change goes through an
   * action, a job or a flow. A hook body may add a timeline entry
   * (`activity.append`) and send a notification (`notification.send`); each
   * commits or rolls back with the write.
   */
  body: HookBodySchema.optional().describe(
    'Hook body — expression (L1) or sandboxed JS (L2). A hook body cannot send mail: a js body granted ' +
      'email.send is refused, because a message cannot be taken back if the write that runs the hook rolls ' +
      'back; send mail on a record change from an action, a job or a flow. A hook body may add a timeline ' +
      'entry (activity.append) and send a notification (notification.send), each of which commits or rolls back with the write.',
  ),

  /**
   * Execution Order
   * Lower numbers run first.
   * - System Hooks: 0-99
   * - App Hooks: 100-999
   * - User Hooks: 1000+
   */
  priority: z.number().default(100).describe('Execution priority'),

  /**
   * Async / Background Execution
   * If true, the hook runs in the background and does not block the transaction.
   * Only applicable for 'after*' events.
   * Default: false (Blocking)
   *
   * Fired inside a unit of work (see {@link HookEvent}), an async hook starts
   * once the outermost unit commits, and is dropped without running when that
   * unit rolls back; its `ctx.api` reads then see the committed write, and its
   * writes run outside the unit, on their own connection. Outside any unit it
   * starts at once, after the write. Nothing waits for it, and its errors
   * never reach the caller.
   *
   * That waiting is for a WRITE event's hook (`afterInsert` / `afterUpdate` /
   * `afterDelete` / `afterRestore`). A rollback does not undo a read, so an async `afterFind`
   * hook starts when the read is dispatched, outside the unit, whatever the
   * unit it was read in does next.
   */
  async: z.boolean().default(false).describe('Run specifically as fire-and-forget'),

  /**
   * All records of one insert in one run (#46004).
   *
   * Without it a hook runs once per record. With it, it runs once per insert
   * and finds the records in `ctx.records`, in order: each has `input` (to be
   * changed on `beforeInsert`), `result` on `afterInsert`, `index`,
   * `title(field?)` and `notice(message)`. One record is a batch of one. A
   * `condition` is judged for each record, and one it rejects is not in
   * `ctx.records`; with none left, the hook does not run. `runAs`, `priority`
   * and `timeoutMs` are about the run.
   *
   * On an object with such a hook, the hooks of one insert run by priority: the
   * per-record hooks before it for every record, then it, then the ones after.
   */
  batch: z.boolean().optional().describe(
    'Run once with all records of one insert (ctx.records) instead of once per record. beforeInsert and afterInsert only; '
    + "refused with async, retryPolicy, onError: 'log' and an expression body. ctx.input, ctx.result, ctx.previous, ctx.dispatch, ctx.title and "
    + 'ctx.notice are not there: each record carries its own.',
  ),

  /**
   * Declarative Condition
   * Formula expression evaluated before the handler runs.
   * If provided and evaluates to FALSE, the hook is skipped entirely.
   * Useful for filtering by record data without writing handler code.
   * 
   * @example "record.status == 'closed' && record.amount != null && record.amount > 1000"
   */
  condition: EvaluatedExpressionInputSchema.optional().describe('Predicate (CEL); hook runs only when TRUE. e.g. P`record.status == "closed" && record.amount != null && record.amount > 1000`'),

  /**
   * Human-readable description
   */
  description: z.string().optional().describe('Human-readable description of what this hook does'),

  /**
   * Retry Policy
   */
  retryPolicy: strictObject(
  {
    surface: "this hook's retryPolicy",
    aliases: {
      retries: 'maxRetries',
      attempts: 'maxRetries',
      basedelayms: 'backoffMs',
      backoff: 'backoffMs',
      delayms: 'backoffMs',
    },
    history:
      'Until this shape was closed, these were dropped silently — the hook retried on the defaults rather '
      + 'than the policy that was written. Note a datasource retryPolicy spells its delay '
      + '`baseDelayMs`; a hook spells it `backoffMs`.',
  },
  {
    maxRetries: z.number().default(3).describe('Maximum retry attempts on failure'),
    backoffMs: z.number().default(1000).describe('Backoff delay between retries in milliseconds'),
  }).optional().describe('Retry policy for failed hook executions'),

  /**
   * Execution Timeout
   *
   * Renamed from `timeout` (#14478): the unit (milliseconds) lived only in the
   * description, beside a body-level `timeoutMs` and a `retryPolicy.backoffMs`
   * that spell theirs. Tombstoned rather than deleted so the rejection carries
   * the rename (a bare unknown-key error would only carry the key).
   */
  timeoutMs: z.number().optional().describe('Maximum execution time in milliseconds before the hook is aborted. Beside a `handler` function with `capabilities` it is also the time limit of the sandboxed script (1 to 30000): the build copies it into `body.timeoutMs`.'),
  timeout: retiredKey(
    '`hook.timeout` was removed in @objectstack/spec 17 — its unit (milliseconds) lived ' +
    'only in the description, beside a body-level `timeoutMs` and a `retryPolicy.backoffMs` that ' +
    'spell theirs, so the same number read as two conventions on one surface. ' +
    'Rename the key to `timeoutMs`; the value (milliseconds) is unchanged. ' +
    'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ),

  /**
   * Error Policy
   * What to do if the hook throws an exception?
   * - abort: refuse the operation. A blocking (not `async`) hook's abort rolls
   *   the write back — its row and the `ctx.api` writes the hook chain made
   *   through the engine — whenever the write runs inside a unit of work: a
   *   caller's `transaction()`, an atomic batch or cascade, or the unit the
   *   write door opens for a blocking `abort` `after*` hook (#22782). The door
   *   opens that unit only for an object on the default datasource whose
   *   driver declares transactions. Elsewhere — an object on another
   *   datasource, or a driver without transactions — an `after*` hook's abort
   *   refuses the caller while the row stays stored. A `before*` hook's abort
   *   refuses the write before it is issued, so nothing is stored either way.
   * - log: Log error and continue
   */
  onError: z.enum(['abort', 'log']).default('abort').describe(
    'Error handling strategy. abort: refuse the operation; a blocking hook\'s abort rolls the write back inside a unit of work, '
    + 'which the write door opens for an after* hook on an object on the default datasource whose driver declares transactions '
    + '(elsewhere the caller is refused and the row stays stored). log: log the error and continue',
  ),

  /**
   * The hook's refusal catalogue (#26170, maintainer ruling 6431311681
   * letter A): every refusal its code may throw, keyed by the code it throws.
   *
   *   refusals: {
   *     CLEAN_VERSION_REQUIRED: { message: 'A current clean version is required before signing.', status: 422 },
   *     VALIDATION_FAILED: {
   *       message: 'This plan cannot be submitted.',
   *       params: ['state'],
   *       reasons: { plan_locked: { message: 'The plan is {{ state }} and can no longer change.' } },
   *     },
   *   }
   *
   * The hook refuses by code only — it throws an error carrying a declared
   * `code` (and, #33214, optionally a declared `reason` and the `params` its
   * sentence names), and the runtime answers with that entry: its `message`
   * (or the reason's), translated through `hooks.<hook>.refusals.<CODE>.message`
   * (`….<CODE>.reasons.<REASON>.message`) in the caller's locale with the
   * declared sentence as the fallback, its holes filled from `params`, marked
   * as the end user's sentence, and its `status`. A code the catalogue does
   * not declare, a reason a code with `reasons` does not declare, or a throw
   * with no code, is refused loudly: at
   * save where the hook's source names it literally, otherwise when it runs,
   * as a fault naming the hook and the code. An error a host call raised and
   * the hook let through unchanged (a `ctx.api` write refused by the engine, a
   * nested hook's refusal) passes through as before, and so does a crash.
   *
   * Keyed by hook name, not by object: one hook bound to several objects, or
   * to `'*'`, owns one catalogue and one translation per code. Answered on
   * every path the hook runs on (#33214, ruling 6879477573): a sandboxed `js`
   * body, and an in-process `handler` — inline, or the string reference a
   * build leaves when it cannot lower one — through one in-process seam with
   * the same wire. Refused on a hook whose code cannot throw a code: an
   * `expression` body, or neither a body nor a handler.
   * Absent: the hook's throws are answered as they always were.
   */
  refusals: z.record(
    z.string().regex(HOOK_REFUSAL_CODE_PATTERN, {
      message: 'A refusal code is SCREAMING_SNAKE (e.g. CLEAN_VERSION_REQUIRED) — the error code the body throws',
    }),
    HookRefusalSchema,
  ).optional().describe(
    'Refusal catalogue keyed by the SCREAMING_SNAKE code the hook throws: { message, status?, reasons?, params? }. '
    + 'The hook (a js body or a handler) refuses by code only, optionally with a declared reason and params; the '
    + 'runtime answers with the declared message (translated through hooks.<hook>.refusals.<CODE>.message, or '
    + '….<CODE>.reasons.<REASON>.message, in the caller\'s locale, holes filled from params) and status. A code not '
    + 'declared here, or a reason a code with reasons does not declare, is refused loudly — at save when the hook throws '
    + 'it literally, otherwise at run time; under a code with no reasons a thrown reason is not read',
  ),

  /**
   * The hook's declared texts (#34374, ruling 6913660232 parameter 7): every
   * sentence it writes into a record for people to read, keyed by a snake_case
   * key its code asks for.
   *
   *   texts: {
   *     follow_up_subject: { message: 'Follow up with qualified lead: {{ lead }}', params: ['lead'] },
   *   }
   *
   *   await ctx.api.object('crm_task').insert({ subject: await ctx.text('follow_up_subject', { lead }) });
   *
   * `ctx.text(key, params?)` answers the sentence in the ORGANIZATION's
   * language, never the caller's (parameter 2): the Localization setting when
   * somebody set it, else the app's `i18n.defaultLocale` (parameter 3, the one
   * shared reader `resolveOrganizationLocale` the flow record write reads). It
   * picks `hooks.<hook>.texts.<key>.message` first and fills the `{{ }}` holes
   * from `params` after (parameter 1). With no translation, or no language,
   * the declared sentence is answered and the hook goes on (parameter 5). A
   * Localization setting that cannot be READ rejects the call: the
   * organization's language may exist and could not be known. A string the
   * hook builds itself is written as it is (parameter 4).
   *
   * [#47157] An entry with `locale: 'caller'` is answered in the language of
   * the person who asked (`session.locale`), as a declared refusal is, and in
   * the organization's where the session carries none. For a sentence that is
   * shown and never stored, such as a value an `afterFind` hook adds.
   *
   * A key the hook's source asks for literally that `texts` does not declare
   * — `ctx.text('key')` or `ctx.text?.('key')` — is refused at save; any
   * other undeclared key is refused when the hook runs. Served on every path a hook runs on — a sandboxed `js` body and an
   * in-process `handler` — and refused on a hook whose code cannot ask for one
   * (an `expression` body, or neither a body nor a handler). Keyed by hook
   * name, not by object. Absent: `ctx.text` has nothing to answer.
   */
  texts: z.record(
    z.string().regex(HOOK_TEXT_KEY_PATTERN, {
      message: 'A text key is snake_case (e.g. follow_up_subject) — the key the hook asks for with ctx.text',
    }),
    HookTextSchema,
  ).optional().describe(
    'Texts the hook writes into records or shows, keyed by the snake_case key its code asks for with '
    + 'ctx.text(KEY, params): { message, params?, locale? }. ctx.text answers the sentence in the organization\'s language (the Localization setting '
    + 'when somebody set it, else the app\'s i18n.defaultLocale), or in the caller\'s for an entry with locale '
    + '\'caller\', which is for a sentence that is shown and never stored; translated through '
    + 'hooks.<hook>.texts.<key>.message '
    + 'with the declared message as the fallback, its holes filled from params. A key not declared here is refused — '
    + 'at save when the hook asks for it literally, otherwise at run time',
  ),

  /**
   * Execution identity for the hook's `ctx.api` data operations (#14010;
   * ruling 2026-09-01). The value semantics of `'system'` / `'user'` are
   * FlowSchema's, word for word (`automation/flow.zod.ts` `runAs`): `system`
   * elevates (a full-access, RLS-bypassing system principal — the security
   * middleware short-circuits before every field-level and row-level gate, so
   * a column the triggering persona may not edit is writable through the
   * hook), `user` pins the operations to the triggering user, and a `user`
   * hook whose trigger resolved NO user has nothing to scope to, so its
   * `ctx.api` data operations are REFUSED (`HOOK_UNSCOPED_DATA_ACCESS`, the
   * hook-side twin of the flow engine's #3760 refusal) rather than run
   * unscoped.
   *
   * `'inherit'` is the hook-only third value and the default: the hook's
   * `ctx.api` carries the context of the write that fired it — exactly the
   * pre-`runAs` behaviour, so an existing hook changes nothing. A flow has no
   * context to inherit, which is why FlowSchema has no such value and defaults
   * to `'user'`; the default differs because the situations differ, not the
   * word. ⛔ Do not add `'inherit'` to FlowSchema.
   *
   * Elevation does not reach identity assignment (#25653, ruling record
   * 6384657105 letter A — the principle `FlowSchema.runAs` states for a
   * flow): under `'system'`, and under an inherited system context, the
   * hook's governed writes (insert, update, delete, transfer, restore, purge)
   * to `sys_user_position`, `sys_user_permission_set`, `sys_invitation` and
   * `sys_member` are refused with `PERMISSION_DENIED`, and a `'system'` hook
   * whose sandboxed `body` names such a write is refused at parse. Declare
   * `'user'` for position holdings and permission-set grants, so the ADR-0090
   * D12 delegated-administration gate judges the user the hook acts for;
   * invitations and memberships change through the organization endpoints.
   *
   * Scope, first cut: `ctx.api` data operations ONLY. `condition` evaluation,
   * the `readonly` strip on the hook's own `ctx.input` payload, `ctx.session`
   * and the `async` semantics are untouched by this key — the triggering
   * operation keeps its own context. Elevation is authorization, not
   * anonymity: a `'system'` hook's writes still stamp `updated_by` with the
   * triggering user (the engine's audit stamps read `session.userId`, never
   * `isSystem`).
   *
   * Honoured on BOTH execution surfaces — the in-process `handler` and the
   * sandboxed `body` — at the one place both are wrapped
   * (`packages/objectql/src/hook-wrappers.ts` `wrapDeclarativeHook`).
   */
  runAs: z
    .enum(['system', 'user', 'inherit'])
    .default('inherit')
    .describe(
      "Execution identity for the hook's ctx.api data operations: system = elevated (bypasses RLS), " +
        'user = the triggering user (RLS-respecting), inherit = the context of the write that fired the hook ' +
        '(the pre-runAs behaviour; the default). ' +
        'A hook with no trigger user has no identity to scope to, so under user its ctx.api data operations are REFUSED — ' +
        'declare system to make the elevation explicit. This covers any hook fired by a write that carried no user ' +
        '(an isSystem plugin/service write; a system-elevated flow node). ' +
        "Elevation does not reach identity assignment: a system hook's governed writes (insert, update, delete, " +
        'transfer, restore, purge) to sys_user_position, sys_user_permission_set, sys_invitation and sys_member ' +
        'are refused with PERMISSION_DENIED, and a system hook whose body names such a write is refused at save; ' +
        'declare user for position holdings and permission-set grants (the ADR-0090 D12 delegated-administration ' +
        'gate then judges the user the hook acts for), and change invitations and memberships through the ' +
        'organization endpoints. ' +
        "Nor does it reach a ledger: a system hook body's update, transfer, delete, purge or restore of an object " +
        "declared managedBy: 'append-only' is refused with PERMISSION_DENIED, and so is its insert into one unless the " +
        "app that owns the hook owns the object. " +
        "Nor does it lift the organization wall: a system hook has its reads and writes judged by the organization " +
        "wall of the user whose write fired it. A write whose own data names an organization outside it, or empties " +
        "a record's organization, is refused with PERMISSION_DENIED. " +
        'Where the wall denies the user (no active organization under isolated, no ' +
        "membership under group), its reads of an organization's records return none, its deletes remove none, and " +
        'its other writes are refused with PERMISSION_DENIED. A hook under a write of a flow run that began for no ' +
        'caller is not judged by it. ' +
        'Scope: ctx.api only — condition evaluation, the readonly strip on ctx.input, ctx.session and async are unchanged.',
    ),

  // ADR-0010 — runtime protection envelope (internal — set by the loader).
  // MISSING until the registered-type invariant test was written: `hook` closed
  // strict in the #4001 data step without declaring it, so the `_packageId` /
  // `_provenance` that `MetadataPlugin` stamps on every registered type were
  // REJECTED here — the same live 422 that `permission` hit on the ADR-0094
  // overlay path before Tier-A declared them (#4001 findings log, entries 2/8).
  ...MetadataProtectionFields,
  // [#21565] The object-level checks: the first pairs `object` with `body`,
  // [#25653] the second `runAs` with `body`, [#26170] the third `refusals`
  // with `body`, pairs no field-level refine can see together; [#32004] the
  // fourth refuses a body's `email.send` grant, which only the hook can judge,
  // since an action's body takes it; [#34374] the fifth pairs `texts` with
  // `body` / `handler`, as the third pairs `refusals`. A schema DERIVED from this one by overriding a key must use `.safeExtend()` (zod
  // refuses `.extend()` over a refined object), which is what keeps every
  // check on the derived schema too.
}).superRefine(refuseBodyOnStoredMetadataTarget).superRefine(refuseElevatedIdentityAssignmentBodyWrite)
  .superRefine(refuseUndeclaredLiteralRefusalCode).superRefine(refuseHookBodyMailGrant)
  .superRefine(refuseUndeclaredLiteralTextKey)
  // [#13718] The function form of `handler`: what may stand beside it.
  .superRefine(refuseHandlerFunctionContradictions('hook'))
  .superRefine(refuseBatchHookContradictions));

/**
 * Hook Runtime Context
 * Defines what is available to the hook handler during execution.
 * 
 * Best Practices:
 * - **Immutability**: `object`, `event`, `id` are immutable.
 * - **Mutability**: `input` and `result` are mutable to allow transformation.
 * - **Encapsulation**: `session` isolates auth info; `transaction` ensures atomicity.
 */
export const HookContextSchema = lazySchema(() => z.object({
  /** Tracing ID */
  id: z.string().optional().describe('Unique execution ID for tracing'),

  /** Target Object Name */
  object: z.string(),
  
  /** Current Lifecycle Event */
  event: HookEvent,

  /**
   * Input Parameters (Mutable)
   * Modify this to change the behavior of the operation.
   *
   * TWO SURFACES, and they do NOT hand a handler the same `input`. The rows
   * immediately below are the RAW ENVELOPE the engine builds — what a handler
   * registered through `engine.registerHook` receives, and only that. Every
   * DECLARATIVE hook — a metadata `Hook`, i.e. everything an app author writes
   * in `defineStack({ hooks })` — is handed a FLAT RECORD VIEW of that
   * envelope instead. If you are authoring a `Hook`, the rows you need are the
   * DECLARATIVE SURFACE block that follows the envelope rows; read the
   * envelope rows as the shape being viewed, not as what you will see.
   *
   * These shapes are exactly what the engine BUILDS — `packages/objectql`'s
   * `engine.ts` is the only producer of a `HookContext`. A key this table
   * lists but no producer sets reads back `undefined` at every call site, and
   * a contract statement is the one place that cannot be discovered as false:
   * #5273 was three such keys (`ast` on both bulk writes, `doc` on insert)
   * standing in the table long after the engine had stopped agreeing. Pinned
   * against the real engine in
   * `packages/objectql/src/hook-input-shape-contract.test.ts` — the assertions
   * live there because only objectql can execute a dispatch, and spec must not
   * depend on it.
   *
   * - find (also fires for findOne): { ast: QueryAST, options: see PHASE below }
   * - insert (one context per row, batch inserts included): { data: Record, options: see PHASE below }
   * - update (single id): { id: ID, data: Record, options: see PHASE below }
   * - update (bulk, multi:true) — before, PER MATCHED ROW: { id: ID, data: Record, options: EngineUpdateOptions }
   * - update (bulk, multi:true) — after, PER MATCHED ROW: { id: ID, data: Record, options: DriverOptions }
   * - restore (one context per restored record): { data: Record, options: { context } }, the same in both phases
   * - delete (single id): { id: ID, options: see PHASE below }
   * - delete (bulk, multi:true) — before, PER MATCHED ROW: { id: ID, options: EngineDeleteOptions }
   * - delete (bulk, multi:true) — after, PER MATCHED ROW: { id: ID, options: DriverOptions }
   *
   * WHICH RECORD `data` IS, on `beforeUpdate` (#16344, maintainer ruling,
   * decision batch #87, 2026-09-08)
   *
   * On the UPDATE verb `input.data` is **the record the engine intends to
   * persist**, not the caller's submission. A `readonly` field the caller
   * supplied a value for is stripped from it BEFORE the before phase is
   * dispatched, so no hook can derive a persisted column from a value the row
   * will never contain. What a hook that needs the caller's own words reads is
   * {@link HookContext.submitted} — the same payload as sent, diagnostics only.
   *
   * WHICH fields, exactly: the subject set is the update strip's own
   * (`stripReadonlyFields`), which is author-declared `readonly: true` AND the
   * types whose value the runtime owns end to end — `autonumber` today
   * (#5503), implicitly read-only whether or not the author wrote the flag.
   * Deliberately the same set rather than a second opinion: a pass that hid a
   * different set from the one enforced below would put the two out of step,
   * which is the whole failure this ordering exists to remove.
   *
   * ⛔ NOT `readonlyWhen`. A conditional lock is judged against the prior
   * record, per row on the predicate path, and #9107 leaves it hook-writable
   * on purpose.
   *
   * Two things this deliberately does NOT change: a hook's OWN write to a
   * read-only column still lands (#5591 / #14088 — the enforcement pass stays
   * after the hooks, where provenance is knowable), and the create-side strip
   * stays post-hook (ruling C, #14147).
   *
   * WHICH RECORD `data` IS, on `beforeInsert` (#22306)
   *
   * The same rule on the CREATE verb: `input.data` is the row the create will
   * store. A caller-supplied value for a field the create-side static
   * `readonly` strip takes is withheld before the before phase is dispatched,
   * and BEFORE the defaults run, so the hook sees exactly what an honest
   * caller's hook sees — the field's `defaultValue`, or no key — and a hook that
   * stamps an absent read-only column (`if (!data.x) data.x = …`) stamps it
   * whether or not the caller sent one. The enforcement pass does not move: the
   * caller's values are handed back after the hooks and the strip judges,
   * reports and refuses them as before. Its subject is the create strip's own
   * (`staticReadonlyInsertSubject` — `sys_` and platform-internal objects
   * keep their own guards), with two scope edges: a runtime-owned
   * `autonumber` value stays visible (#6339), and under `preserveAudit` the
   * audit timeline (`created_at` / `created_by` / `updated_at` /
   * `updated_by`) stays visible, because the historical-import channel
   * reinstates it through a `beforeInsert` hook. No second channel carries the
   * withheld values on a create: {@link HookContext.submitted} stays UPDATE-only.
   *
   * DECLARATIVE SURFACE — what an app author is actually handed
   *
   * `bindHooksToEngine` wraps every metadata `Hook` in `wrapDeclarativeHook`,
   * which calls `installFlatInput` (`packages/objectql/src/hook-wrappers.ts`)
   * for the duration of the handler call: `ctx.input` is swapped for a Proxy
   * presenting a flat record view over the envelope above, then restored in a
   * `finally`, so the engine's own downstream `input.data` read still picks up
   * whatever the handler wrote. That produces TWO shapes, not one — measured
   * (#7254) on a real kernel and the real QuickJS runner, with persisted-row
   * assertions:
   *
   * - declarative `handler` (code): `input.<field>` IS the record field. Reads
   *   of any non-wrapper key resolve against `data`; writes ALWAYS land in
   *   `data` (created if missing), which is how `input.field = value` reaches
   *   the driver — and on a bulk write that IS the one batch-scoped payload
   *   (D3 below), so the flat spelling scopes a rewrite no better than
   *   `input.data.field` did. The wrapper keys `data` / `id` / `options` / `ast` still
   *   pass THROUGH to the envelope, so `input.data.<field>` also happens to
   *   work here — redundantly, and it is the spelling that breaks on the other
   *   surface. Enumeration is flat-only: `Object.keys(input)`, spread and
   *   `for…in` list the record fields and hide the wrapper keys (the proxy's
   *   `ownKeys` trap), so a diff written as
   *   `Object.keys(input).filter(k => input[k] !== previous[k])` sees fields.
   *   What that trap reports is the payload's OWN key set, not its ENUMERABLE
   *   subset (#12578): `Object.getOwnPropertyNames(input)` and
   *   `Reflect.ownKeys(input)` answer for a key the payload holds
   *   non-enumerable — which a handler can create, since #12277 routes
   *   `Object.defineProperty` into the payload — and they answer the same way
   *   `hasOwnProperty` and `Object.getOwnPropertyDescriptor` (#12397's mirror)
   *   do. The three own-ness instruments agreeing IS the contract; the
   *   `Object.keys`/spread/`for…in` face above is unchanged by it, because
   *   those filter by `enumerable` themselves. Symbol keys reach the payload
   *   and persist but are NOT enumerated — the one remaining split, left open
   *   deliberately on #12578 because publishing them is a question about what
   *   a record payload may hold, not about the trap.
   * - declarative `body` (L2 sandboxed JS): `ctx.input` IS the flat record —
   *   a plain snapshot the runner takes as `unwrapProxyToPlain(engineCtx.input)`
   *   (`packages/runtime/src/sandbox/body-runner.ts`), i.e. `Object.entries`
   *   over that proxy, so it materialises exactly what `ownKeys` exposes and
   *   nothing else. There is NO `data` key at all: `input.data` is `undefined`,
   *   and the envelope spelling `input.data.<field>` is a **TypeError** — which
   *   ABORTS the caller's write on a hook whose `onError` is `abort` — which is
   *   this schema's DEFAULT, and what shipped showcase body hooks declare
   *   explicitly. `id` and `ast` are
   *   absent for the same reason; on `find` and `delete`, whose envelopes carry
   *   no `data`, the whole snapshot is `{}`. A body that needs the row reads
   *   `ctx.previous` — the pre-image, `id` included, bound on update and delete.
   *   `input.options` is the one wrapper key grafted BACK onto the body face
   *   (#11552, closing the D2 declared≠observable drift): a body reads
   *   `ctx.input.options.multi` / `.where` — the PROJECTION D2 names, not the
   *   whole caller bag — as a frozen, NON-ENUMERABLE property, so enumeration
   *   stays flat-only exactly as above and the post-run write-back (which walks
   *   enumerable keys) can never carry a copy of the bag back to the engine.
   *   The body face also carries the #6966 dispatch marker — see `dispatch`
   *   below.
   *   Writes the script makes to `ctx.input` are copied back onto the live proxy
   *   after it returns (`applyMutationsToInput`), so `input.field = value` still
   *   lands in `data` through the same `set` trap.
   *
   * There is therefore no single spelling that works everywhere:
   * `input.<field>` is correct on BOTH declarative surfaces, and
   * `input.data.<field>` only off the raw `registerHook` envelope. #7225 is
   * what naming just one half costs: a careful reader holding only the envelope
   * rows concluded that three shipped, working example hooks were silent
   * no-ops, and prescribed re-spelling them to `input.data` — which would have
   * converted the showcase's public web-to-lead insert into a hard refusal of
   * every submission. The two declarative shapes are pinned against a real
   * kernel in `examples/app-showcase/test/hook-body-persisted-writes.test.ts`
   * (#7258); the envelope rows stay pinned in objectql's
   * `hook-input-shape-contract.test.ts`. Whether the two surfaces should
   * CONVERGE is a separate question, deliberately not decided here (#7254) —
   * the split is stated so it cannot be mistaken for an oversight.
   *
   * PHASE — `input.options` is the one slot whose TYPE depends on when you read
   * it, on every envelope path above. The engine builds the context with the CALLER's
   * own options bag (`EngineQueryOptions` / `DataEngineInsertOptions` /
   * `EngineUpdateOptions` / `EngineDeleteOptions`) and only AFTER the `before*`
   * handlers return — before the driver call — merges the driver-facing keys
   * onto it (`buildDriverOptions` produces the driver's set — transaction,
   * tenantId, timezone, … — and `mergeDriverOptionsIntoHookView` merges that
   * set into this view). So a
   * `before*` handler reads the CALLER's bag, `where` and `multi` included; an
   * `after*` handler reads the merged view. The merge is
   * ADDITIVE — it spreads the caller's bag and adds keys, never strips one — so
   * the widening is one-way and nothing a `before*` handler saw disappears.
   * The merged view is the hooks', not the driver's: a driver is handed the
   * keys `DriverOptionsSchema` declares and nothing else.
   * #5997 corrected the two `before` envelope rows above, which had said `DriverOptions`
   * (a type that declares no `where` and no `multi`): that is not what the
   * engine builds there, and not what the two consumers named below read.
   * Measured and pinned in the same contract test as the rest of this table.
   *
   * A bulk (`multi: true`) update/delete fires the SAME `beforeUpdate`/
   * `beforeDelete` events as a single-id write; there is no separate `*Many`
   * event. Since #5574's engine half it fires them once PER MATCHED ROW, each
   * on a single-record-shaped context carrying that row's `id` and `previous`
   * — the same move #5038 made for the `after*` phase, held to the same
   * yardstick. Zero matched rows is zero dispatches. The full clause set
   * (D1–D7) with its budget ceiling is `data/bulk-write-hook-conformance.ts`
   * (ADR-0058 Addendum II).
   *
   * Two things a reader of the envelope rows above still has to know:
   *
   *  - The PAYLOAD stays BATCH-scoped (D3). Every per-row `beforeUpdate`
   *    context carries THE one payload, not a copy — `driver.updateMany` takes
   *    one SET clause for N rows — so a rewrite applies to the whole batch
   *    whichever row's dispatch made it, and rewrites accumulate in dispatch
   *    order. A rewrite CONDITIONED on the row therefore cannot scope itself:
   *    whatever one row's dispatch writes is written to every matched row.
   *    Per-row `previous` is supplied so a guard can REFUSE (throw), and —
   *    ruled on #16074 — so a `before*` hook can make a
   *    ROW-INVARIANT-IN-EFFECT rewrite: one whose written KEY SET is the same
   *    on every matched row AND is assigned IN PLACE
   *    (`ctx.input.data.customized = true`), such as a provenance stamp that
   *    writes `customized: true` on every row whose `previous.managed_by` is
   *    package-seeded. What makes that shape safe is not the hook but the
   *    engine's `MULTI_UPDATE_HOOK_KEY_DIVERGENCE` refusal (#14099): the
   *    dispatch records, per row, the payload keys that row's hook chain
   *    assigned IN PLACE, and if any two rows disagree the WHOLE batch is
   *    refused before any write — nothing is written, not the first row.
   *    In-place is the load-bearing half of that condition, not a detail of
   *    spelling: a hook that REPLACES `ctx.input.data` (assigning
   *    `ctx.input.data = { ...ctx.input.data, customized: true }`) hands the
   *    dispatch a fresh object whose keys it cannot attribute, so the
   *    recording yields nothing and the comparison is SKIPPED — the batch is
   *    not judged at all, rather than judged and passed. To an operator that
   *    refusal is an ADR-0112 envelope with `status: 400` and
   *    `code: 'MULTI_UPDATE_HOOK_KEY_DIVERGENCE'`, carrying `keys` — the sorted
   *    keys some rows' hooks wrote and other rows' did not (for the stamp above,
   *    `['customized']`) — and `rows` — how many rows the predicate matched
   *    (`2` for a two-row batch) — plus `object` naming the target and a
   *    message that says "Nothing was written" and then names the remedy. So a
   *    bulk edit over rows that ALREADY disagree on the stamp's condition (one
   *    row still package-managed, one already customized) is refused whole
   *    rather than half-stamped; that is the engine working, not the hooks
   *    misbehaving, and the remedy is the caller's: write those rows by id, or
   *    from inside the handler through `ctx.api`. Three shapes this rule does
   *    NOT admit: a rewrite whose written key set differs across rows (that IS
   *    the refusal above); a rewrite that writes the same key with a per-row
   *    VALUE — the engine judges key sets, never values (the clock-reading
   *    audit stamp must pass), so that shape clears the check and applies the
   *    LAST dispatch's value to every row; and a row-conditioned REPLACEMENT
   *    of `ctx.input.data`, which silences the recording described above, so
   *    that shape is judged by nothing at all. All three stay out of contract.
   *    The refusal's class and both rejected value-comparison variants are
   *    recorded on `packages/objectql/src/multi-update-hook-key-divergence.ts`.
   *  - `input.id` is NOT a reroute lever (D4). It used to be: on the batch
   *    dispatch `input.id` was present-but-`undefined`, and binding it moved
   *    the write onto the single-id path. A per-row context arrives with `id`
   *    already bound and the dispatch already decided, so rebinding retargets
   *    nothing — and objectql REFUSES it (`HookTargetRebindError`) rather than
   *    ignoring it, on the by-id path too. A silent no-op is the failure this
   *    family exists to abolish.
   *
   * What the change fixed, recorded because the failure direction is the
   * dangerous one: a `before*` handler on a bulk write used to have NO
   * `previous`, so a guard written as `previous?.x` passed silently on every
   * batch — fail-OPEN, and invisible.
   *
   * The row-scoping predicate a bulk write EXECUTES is not reachable from
   * `input` at all. It is the composed `ast`, which lives on the
   * engine-internal `OperationContext.ast` (#2982) so that the filters
   * middleware composes onto it — RLS write policies, the sharing plugin's
   * editable-rows filter — and binds the driver call itself, where no handler
   * can widen it. What a `before*` handler CAN read is the strictly separate
   * fact above: the caller's RAW predicate on `input.options.where` (with
   * `input.options.multi`). The two differ by exactly the middleware's
   * narrowing, and middleware only ever narrows, never widens — so treating
   * the caller's predicate as the batch's row set is an UPPER-BOUND
   * approximation. That is the safe direction for a fail-closed guard (it may
   * refuse a write that would have touched fewer rows; it can never miss one
   * that touches more) and the wrong direction for anything that needs the
   * effective set exactly, which should work per row instead — on the
   * `before*` events too, since #5574. Both of `plugin-auth`'s break-glass
   * last-admin guards (#5892 ban half, #5941 delete half) are built on that
   * upper bound, so do not narrow `input.options` on the `before*` paths
   * without re-reading both. (objectql's `isPredicateBulkWrite` read the same
   * slot to tell a batch dispatch from a per-row one; it is retired with the
   * batch dispatch — `hook-wrappers.ts` records why.)
   *
   * Since #5038 (ADR-0058's bulk-write addendum) the `after*` events on a bulk
   * write dispatch ONCE PER MATCHED ROW, each on a single-record-shaped
   * context — `input.id` names that row, `previous` is its pre-image and
   * `result` its post-state — so a handler written for a single-id write needs
   * no bulk-aware branch of its own. The `before*` events joined them in #5574,
   * with `result` absent — the before phase has no post-state. The batch-level
   * context keeps the affected COUNT as `result` and is what the call itself
   * resolves (#4639); no handler is dispatched on it any more.
   */
  input: z.record(z.string(), z.unknown()).describe('Mutable input parameters'),

  /** 
   * Operation Result (Mutable)
   * Available in 'after*' events. Modify this to transform the output.
   */
  result: z.unknown().optional().describe('Operation result (After hooks only)'),

  /**
   * Data Snapshot
   * The state of the record BEFORE the operation (for update/delete). Absent
   * on insert and on a recycle-bin restore, which have no record before them.
   */
  previous: z.record(z.string(), z.unknown()).optional().describe('Record state before operation'),

  /**
   * Caller Submission (#16344)
   *
   * What the CALLER submitted — **diagnostics only, never the persist image**.
   *
   * ## The two records a `beforeUpdate` handler now has, and why they differ
   *
   * `input.data` is **the record the engine intends to persist**. A statically
   * `readonly` field the caller supplied a value for is not in it: the engine
   * has already decided that value will not be stored, so a hook deriving a
   * column from it would derive a persisted column from a number the row will
   * never contain. That is not hypothetical — it is the measured defect this
   * key was ruled for (maintainer, decision batch #87, 2026-09-08): a KPI row
   * committed `target_value = 400` beside a hook-derived `calc_trace` reading
   * `目标 1`, with no error, no warning and a 200. A record whose own audit
   * trail cites values it does not hold.
   *
   * `submitted` is the OTHER record: the caller's payload exactly as it
   * arrived at the engine, snapshotted before any middleware or hook stamp
   * (the #5591 entry snapshot). It exists because moving the strip ahead of
   * the hooks would otherwise have DEGRADED, silently, every guard that
   * reports on what the caller sent — plugin-auth's ADR-0092 identity write
   * guard is the in-repo instance, and its 403 NAMES the non-whitelisted keys
   * it found. It reads them from here, so the message is unchanged.
   *
   * ## ⛔ Never the persist image, and the boundary is mechanical
   *
   * Assigning to this record, or to a key on it, changes NOTHING about the
   * write — the engine reads `input.data` and nothing else on the way to the
   * driver. The object is SHALLOW-frozen by the producer, so an assignment to
   * one of ITS OWN keys throws in strict mode rather than silently editing a
   * record of what a caller sent. A handler that wants to change what is
   * written writes `input.data`; a handler that wants to REFUSE a write
   * throws; a handler that wants to know what the caller asked for reads this.
   *
   * ⚠️ SHALLOW is the honest word and the depth matters. The snapshot is a
   * shallow spread of the caller's payload, so a NESTED object reached through
   * a key here is the caller's own reference and is mutable — `Object.freeze`
   * does not travel. That is not a laundering route (a nested mutation on a
   * hidden read-only key is handed back and stripped; the recorder never saw a
   * hook write), but it is not a deep guarantee either, and a handler must not
   * treat a nested read from here as tamper-proof. Deep-freezing was not
   * chosen: it costs a full walk of every payload on every update, to harden a
   * face documented as diagnostics-only.
   *
   * ⚠️ A value HERE and no matching key in `input.data` means precisely one
   * thing: the engine refused that field. It does not mean the field is
   * unknown, absent from the object, or safe to re-apply — re-applying it from
   * a hook is writing the value the engine just refused, under the hook's own
   * provenance, which is the forgery `hookWrittenKeys` (#14088) exists to
   * make impossible.
   *
   * ## Where it is bound
   *
   * The UPDATE verb, both phases, every dispatch of one caller write — the
   * batch context and every per-row context spread from it carry the SAME
   * submission, because one caller write has one submission however many rows
   * it matches. `id` is present when the caller sent one (including the REST
   * ingress fold, #6479), because this is what the caller submitted rather
   * than a payload the engine curated.
   *
   * ⛔ NOT bound on `insert` or `delete`, and that is a scope statement rather
   * than an omission. Since #22306 `beforeInsert` no longer receives a
   * caller-supplied value the create-side static `readonly` strip will take
   * (see `input` above). The one in-repo `beforeInsert` reader that needs a
   * caller's read-only value — the audit binder's `preserveAudit` branch,
   * reinstating the audit timeline — still sees it, because that timeline
   * stays visible under the flag. A consumer that needs the rest is the
   * measurement that would bind this record on insert too.
   *
   * ⛔ NOT marshalled into the sandboxed `body` face, for the same reason
   * `dispatch.scope` is not: the body surface is assembled key by key
   * (`buildSandboxContext`), and a key added there is a second published
   * contract with its own compatibility story. A `body` needing it is the
   * signal to raise that question, not to add it silently.
   *
   * OPTIONAL for the reason `api` and `dispatch` are: making it required would
   * start rejecting the partial contexts `HookContextSchema.parse` accepts
   * today. Read it as `ctx.submitted?.[field]` — an ABSENT record reads as
   * "nothing known about the submission", which is the back-compatible
   * direction and what every non-update event carries.
   */
  submitted: z.record(z.string(), z.unknown()).optional()
    .describe('What the caller submitted, as sent (update only) — diagnostics only, never the persist image'),

  /**
   * Dispatch Marker
   * How THIS hook call relates to the caller's write — and the one place a
   * handler may keep state that survives from the `before*` phase to the
   * `after*` phase of the same write.
   *
   * ## Why it exists (#6966)
   *
   * Since #5038 (`after*`) and #5574 (`before*`) a predicate (`multi: true`)
   * write dispatches ONCE PER MATCHED ROW, on a context deliberately
   * indistinguishable from the single-id shape — `input.id` names the row,
   * `previous` is its pre-image. That indistinguishability is the feature: a
   * handler written for one record needs no bulk-aware branch.
   *
   * It also erased the only signal several handlers had. Before #5574,
   * "`input.id` is empty" meant "this one call stands for N rows", and guards
   * across the platform were written on it. Every one of them silently
   * inverted: a per-row context has an id, so the guard now answers "single
   * write" for every row of a bulk write. This key restores the question as a
   * FACT the engine states, rather than an inference from the shape of
   * another key.
   *
   * ## Why the engine has to state it
   *
   * A handler cannot rebuild the answer. The verdict is the engine's dispatch
   * ladder (`isByIdWrite` / `isPredicatePath`), which also consults driver
   * capability (`updateMany`/`deleteMany` presence) — and `asScalarId` is
   * deliberately unexported to stop the plugin side from re-deriving it from
   * `options.multi` (#4434 / #4550). So the marker is produced where the
   * verdict is made, once, and never re-derived.
   *
   * ## Not the retired `isPredicateBulkWrite` (#5574, ADR-0049)
   *
   * A bulk discriminator was removed from `hook-wrappers.ts` because it had
   * neither a producer nor a reachable consumer: its whole test was "no
   * `input.id` and `options.multi`", which answered `false` everywhere once
   * every dispatch carried an id. This key is the opposite on both counts and
   * must stay that way — it is bound by the engine at EVERY write dispatch
   * site (insert, update, delete; both phases), and the platform's own
   * handlers read it. If it ever loses its readers, retire it; do not leave it
   * declared.
   *
   *  - `mode` — `'record'` when this call is the caller's whole write (a
   *    single-id update/delete, a non-batch insert); `'per-row'` when it is
   *    one of N dispatches for one caller write. A cascade delete removes a
   *    relation's children as one predicate delete per chunk of 500 (ruling
   *    6893661036), so a cascaded child is `'per-row'` with
   *    `input.options.multi` set, and within one chunk of one relation every
   *    child's `beforeDelete` runs before any of that chunk is gone (not
   *    across chunks or relations). A chunk is deleted by id instead, each
   *    child keeping `'record'`, when the caller's scope narrows it (a child
   *    the caller may not read or delete), when the child's driver has no
   *    `deleteMany` or is a floored external driver, and when the child
   *    object is the organization object; so one cascade can show both. A
   *    recycle-bin restore of more than one record is `'per-row'` too, and its
   *    `index` counts the records of one object.
   *  - `index` — 0-based position within that fan-out; always 0 when
   *    `mode` is `'record'`. `index === 0` is how a handler does batch-scoped
   *    work exactly once instead of N times.
   *  - `scope` — scratch shared by EVERY dispatch of one caller write, both
   *    phases, same object identity. Handlers used to stash on the context
   *    itself, which worked only because a single-id write reuses one
   *    `HookContext` across its before/after pair; a per-row dispatch builds a
   *    fresh context per row, so those stashes silently stopped arriving
   *    (#6966). This is that seam, named and contractual.
   *
   * OPTIONAL for the same reason `api` is: making it required would start
   * rejecting the partial contexts `HookContextSchema.parse` accepts today.
   * Read it as `ctx.dispatch?.mode === 'per-row'` — an ABSENT marker reads as
   * "not a per-row dispatch", which is the back-compatible direction.
   *
   * Reads (`beforeFind`/`afterFind`) carry no marker: a read has no fan-out.
   *
   * ## The sandboxed `body` face carries `{ mode, index }` — and not `scope`
   *
   * Since #11552 a declarative `body` (L2 sandboxed JS) observes the marker
   * too, as a FROZEN `ctx.dispatch = { mode, index }` copy — before that the
   * sandbox marshalling dropped it entirely, so ADR-0058 Addendum II D3's
   * routes 1 (batch-scoped throw) and 2 (`ctx.api` per row) were not
   * expressible from a shipped body: the guard `ctx.dispatch?.mode ===
   * 'per-row'` lowered cleanly and evaluated `false` on every production
   * dispatch. `scope` is deliberately NOT marshalled: its whole contract is
   * shared object identity across dispatches, which a JSON copy into an
   * isolated VM heap cannot keep — a body stashing on the copy would watch it
   * silently never arrive, the same inert-guard shape this key closes. A body
   * needing cross-dispatch state does batch-scoped work at `index === 0` or
   * keeps state in the record itself via `ctx.api`.
   */
  dispatch: z.object({
    mode: z.enum(['record', 'per-row']).describe("'record' = this call is the caller's whole write; 'per-row' = one of N dispatches for one write"),
    index: z.number().int().nonnegative().describe('0-based position in the per-row fan-out; always 0 when mode is "record"'),
    scope: z.record(z.string(), z.unknown()).describe('Scratch shared by every dispatch of one caller write, across both phases (same object identity)'),
  }).optional().describe('How this hook call relates to the caller\'s write (engine-produced)'),

  /**
   * Execution Session
   * Contains authentication and organization/tenancy information.
   *
   * WHO is calling. Absent when the operation carried no identity envelope at
   * all — a bare-kernel / programmatic call — which is why hooks that gate on
   * the caller (the attachment access gate, for one) skip when it is missing.
   * Write PROVENANCE deliberately lives outside it, in {@link provenance}, so
   * an identity-less writer can still be attributed without manufacturing a
   * caller that was never there (#3712).
   */
  session: z.object({
    userId: z.string().optional(),
    /**
     * Service-principal label for audit attribution when the caller is not a
     * real user (`ExecutionContext.actor`, ADR-0014 D2) — e.g. a service token
     * (`svc:<name>`) or an automation run (`svc:flow:<flowName>`, #4366).
     * `userId` takes precedence when set; this is the fallback the audit
     * writer records on `sys_audit_log.actor`. Attribution only — it grants
     * nothing and no security middleware keys on it.
     */
    actor: z.string().optional().describe('Service-principal label for audit attribution when the caller is not a real user (e.g. svc:flow:<flowName>)'),
    /**
     * Active organization ID — the developer-facing name for the caller's
     * current org. Same value everywhere a developer reads the org: the
     * `organization_id` column, `current_user.organizationId` (RLS/sharing),
     * and seed rows. `null`/`undefined` on unscoped (platform/community) calls.
     *
     * The former `session.tenantId` alias (#3280) was removed in the v16 major
     * (#3290): read the org under this single blessed name. The generic
     * driver-layer isolation knob (`ExecutionContext.tenantId`,
     * `DriverOptions.tenantId`) is a distinct, configurable axis and is
     * deliberately untouched.
     */
    organizationId: z.string().optional().describe('Active organization ID (blessed developer-facing name)'),
    accessToken: z.string().optional(),
    isSystem: z.boolean().optional().describe('True when the call was made with an elevated system context (engine self-writes)'),
    skipTriggers: z.boolean().optional().describe('True when record-change automation (flow triggers) must be suppressed for this write — e.g. package seed replay. Lifecycle hooks still run.'),
    skipAutomations: z.boolean().optional().describe('True when metadata-bound automation hooks must be suppressed for this write — e.g. a data import the system principal runs with "run automations" unchecked, or the system principal\'s import undo. Implies skipTriggers; code-registered system hooks (audit, security) still run. Only the system principal may take an app\'s declared controls off a write, and the import undo door is not an exception: an undo by any other caller runs under the object\'s hooks, record-change triggers and state machine.'),
    /**
     * Position names held by the caller (ADR-0090 D3 vocabulary — the schema
     * comment on `ExecutionContext.positions` spells it "Formerly `roles`").
     * Copied verbatim from `ExecutionContext.positions` by ObjectQL's
     * `buildSession()` (`packages/objectql/src/engine.ts`).
     *
     * ⚠️ **Descriptive, NOT an authorization input.** A hook may READ this to
     * describe the caller — tailoring a message, branching a *business* rule
     * through its own channel (`ctx.api`), logging — and nothing more. It
     * grants nothing on its own, no security middleware keys on it here, and a
     * hook must never make the access decision itself by testing it
     * (`session.positions.includes('sales_manager')` is the anti-pattern).
     *
     * The example that used to stand here — forwarding this array as the
     * sharing service's evaluation context,
     * `services.sharing.canEdit(..., { positions })` — was itself unreachable
     * and is gone (#6001). A hook context is assembled key by key by the engine
     * (`buildSession()` / `buildSandboxContext()` in
     * `packages/runtime/src/sandbox/body-runner.ts`) and carries **no
     * `services` key**, so that call is `undefined()` at run time and the
     * customary `if (!ok) throw` around it rejects every write (#5720). It was
     * a defect shape wearing a good-practice label. The sharing gates run
     * inside the engine and have already thrown `FORBIDDEN` before any hook is
     * reached, so there is nothing for a hook to forward: see
     * `content/docs/kernel/runtime-services/sharing-service.mdx`,
     * "Enforcement is automatic — do not re-check it in a hook".
     * PRIVILEGE is judged by the security service on the ExecutionContext:
     * capability grants (`permissions`), placements (`positions`) and the
     * derived posture (ADR-0095 D3). A hook that re-decides access from this
     * array is deciding, in a place with no access to the grant model,
     * something already decided — structurally the same mistake as the
     * `roles` tombstone below (#5050), one vocabulary later. That is why this
     * key is declared with the boundary written down rather than left to be
     * inferred from its name.
     *
     * Declared in #5605 (maintainer ruling A): it was PRODUCED by
     * `buildSession()` and TAUGHT by two kernel doc pages while the contract
     * omitted it — so `HookContextSchema.parse()` silently stripped it (this
     * shape is deliberately non-strict, see the header) and a handler typed
     * `(ctx: HookContext)` could not read it without TS2339. Produced-never-
     * declared, the mirror of `roles`' declared-never-produced.
     */
    positions: z.array(z.string()).optional().describe(
      'Position names held by the caller (ADR-0090 D3; formerly `roles`), copied from '
      + 'ExecutionContext.positions. For hook READS only — e.g. tailoring a message, or '
      + 'branching a business rule the hook runs through its own `ctx.api` channel. '
      + 'Authorization is decided by the security service on the ExecutionContext '
      + '(permissions / positions / derived posture); this is NOT an authorization input '
      + 'and a hook must not gate a write by testing it. A hook context carries no '
      + '`services` key, so the sharing service cannot be called from one either — the '
      + 'sharing gates already ran inside the engine before the hook chain.',
    ),
    /**
     * Historical-import audit-preservation flag (#3493). Set by
     * `buildSession()` only when the write context carries it, so a normal
     * write leaves it absent.
     *
     * Its one consumer is the built-in audit hook
     * (`packages/objectql/src/plugin.ts`, `applyToRecord`): when true, a
     * client-supplied `updated_at` / `updated_by` is PREFERRED and kept —
     * reinstating the original timeline of imported history — instead of
     * being overwritten with the import instant, symmetric with how
     * `created_at` / `created_by` behave on insert. It also whitelists the
     * audit/timestamp family through `stripReadonlyFields()`.
     *
     * Server-set and opt-in; like {@link positions} it authorizes nothing —
     * it selects a stamping policy for a write the security service has
     * already allowed.
     */
    preserveAudit: z.boolean().optional().describe(
      'True when this write is a historical import that must KEEP its caller-supplied '
      + 'updated_at/updated_by (and the readonly audit family) instead of being stamped with '
      + 'the import instant. Server-set, opt-in, absent on normal writes; read by the '
      + 'built-in audit hook. A stamping policy, not an authorization input.',
    ),
    /**
     * The caller's locale (#26170) — the write's already-resolved
     * `ExecutionContext.locale`, copied by `buildSession()`: the request's
     * `Accept-Language` first tag, else the `localization` setting. Absent on
     * a write no person asked for (a system or programmatic write).
     *
     * The sandboxed body runner reads it to answer a declared refusal
     * (`HookSchema.refusals`) in the caller's language: it negotiates it
     * against the locales the `i18n` service holds (`resolveBundleLocale`)
     * and picks `hooks.<hook>.refusals.<CODE>.message`. A hook may read it too,
     * to describe the caller; like {@link positions} it authorizes nothing.
     */
    locale: z.string().optional().describe(
      'The caller\'s locale (BCP-47), copied from ExecutionContext.locale: the request\'s Accept-Language, else '
      + 'the localization setting; absent on a write no person asked for. The body runner answers a declared refusal '
      + '(HookSchema.refusals) in it. Descriptive only — not an authorization input.',
    ),
    /**
     * [ADR-0151 D5 · O4] WHAT KIND of principal is calling — the envelope's own
     * `ExecutionContext.principalKind`, under its own name and with its own
     * five values, copied verbatim by `buildSession()` (objectql
     * `engine-execution-plumbing.ts`) once the session already exists: a kind
     * alone says what sort of caller, not who, and never turns "no caller" into
     * a session.
     *
     * One question for both kinds of agent. An OAuth client acting for a
     * person reads `'agent'` with that person in `userId` and the client in
     * `provenance.performedByClientId`; an AI service account reads `'agent'`
     * with ITSELF in `userId` and no `performedByClientId`, which it never
     * carries. Before this key a hook could recognise only the first.
     *
     * A person reads `'human'` through every door — the shared assembler
     * stamps it on each one — and a guest reads `'guest'`. Absent when the
     * envelope carries no kind (a bare-kernel or programmatic call, a system
     * self-write): the same "absent = human" the envelope itself declares, and
     * deliberately NOT defaulted here, because a derived context that lost the
     * kind would then report an agent as a person.
     *
     * ⚠️ Descriptive, like {@link positions}: privilege is decided by the
     * security service on the ExecutionContext, which already clamps an agent
     * to its ceiling before any hook runs. A hook reads this to ask "did an
     * agent do this?" — to route, hold or record — never to grant.
     */
    principalKind: z.enum(['human', 'agent', 'service', 'guest', 'system']).optional().describe(
      'What kind of principal is calling (ADR-0090 D10, ADR-0151 D5), copied verbatim from '
      + 'ExecutionContext.principalKind. A person reads `human` through every door; an agent reads `agent` — an '
      + 'OAuth client acting for the person in `userId` (with `provenance.performedByClientId` set) and an AI service '
      + 'account acting as itself (`userId` is the account, no `performedByClientId`) alike. Absent when the envelope '
      + 'carries no kind, which the envelope reads as `human`. Descriptive only — not an authorization input.',
    ),
    // `roles` REMOVED (#5050, ADR-0049 D2). It was DECLARED here, READ by two
    // dead exemption branches in plugin-approvals (the approval record lock and
    // the delegation write guard, both deleted in #4839 / PR #5049), and NEVER
    // PRODUCED on the hook path: ObjectQL's `buildSession()`
    // (`packages/objectql/src/engine.ts`) builds the session field by field —
    // `userId`, `organizationId`, `accessToken`, `isSystem`, `actor`, the skip
    // flags — and has no `roles` write, and no other producer feeds a
    // HookContext. So both readers resolved `undefined` on every real engine
    // path: an authorization decision in shape only. #5049 removed the last two
    // readers; this removes the declaration, which is what ADR-0049
    // enforce-or-remove asks for once a key has neither end.
    //
    // ⚠️ One NEIGHBOUR, deliberately not conflated (the #4865 lesson — a
    // tombstone claim disproven by a surface nobody checked): an ACTION body's
    // `ctx.session` is a DIFFERENT object, built by
    // `runtime/src/action-execution.ts` `buildActionSession()`, and it does
    // write a `roles` key today (from `ec.positions`, i.e. the ADR-0090 D3
    // vocabulary spelled in the banned name). It is untyped `any`, reaches no
    // schema, and never becomes a HookContext — so it neither refutes the
    // never-produced finding here nor is fixed by this removal. Filed as
    // #5613; do not "restore" this key on the strength of having seen
    // `session.roles` populated inside an action body.
    //
    // Tombstoned rather than deleted: `HookContextSchema` is deliberately NOT
    // `.strict()` (see the header), so a plain deletion would make Zod strip
    // the key silently — the #3733 / ADR-0104 failure, and exactly the silent
    // no-op this retirement exists to end.
    //
    // ⚠️ Keep tombstones at the BOTTOM of this shape. The generated reference
    // renders an inline object as its first four declared keys plus `…`
    // (`scripts/lib/format-type.ts`, INLINE_KEY_LIMIT), and a `z.never()` has
    // no JSON-Schema `type`, so it prints as `any` with no room for the
    // `[REMOVED]` prescription a top-level row would carry. In its original
    // position `roles` was the 4th key and `references/data/hook.mdx` began
    // advertising `roles?: any` — a retired key reading as a free-form
    // authorable slot, the ADR-0033 trap pointed at the docs. Below the live
    // keys it is elided instead, and the two real channels (tsc + the parse)
    // are untouched. The renderer gap itself is filed separately.
    //
    // The live vocabulary is unchanged and lives elsewhere on purpose: a hook
    // that gates on the caller reads `session.userId` / `session.isSystem`
    // here, and privilege itself is judged on the ExecutionContext the security
    // service resolves — capability grants (`permissions`), placements
    // (`positions`) and the derived posture (ADR-0095 D3) — never by a session
    // field named `roles` or a comparison against the string 'admin'
    // (ADR-0090 D3 bans the `role` spelling outright).
    roles: retiredKey(
      '`HookContext.session.roles` was removed in @objectstack/spec 17.0.0 (ADR-0049 D2) — '
      + 'it was declared, read by two dead exemption branches, and never '
      + 'produced: ObjectQL\'s `buildSession()` builds the session field by field and has never '
      + 'written `roles`, so every read resolved `undefined` and a guard keyed on it was dead '
      + 'code that merely LOOKED like an authorization decision. Delete the key. To gate a hook '
      + 'on the caller, read `ctx.session.userId` / `ctx.session.isSystem`; to judge PRIVILEGE, '
      + 'ask the security service, which evaluates the ADR-0095 vocabulary on the execution '
      + 'context — capability grants (`permissions`), placements (`positions`) and the derived '
      + 'posture — never a role-name string comparison (ADR-0090 D3 bans the `role` spelling '
      + 'outright). Nothing to migrate: a HookContext is built per operation by the engine and '
      + 'never stored, so no metadata source carries this key. NOTE an ACTION body\'s '
      + '`ctx.session` is a different object and still carries its own `roles` array today; '
      + 'that surface is tracked separately and is not what this key was.',
    ),
  }).optional().describe('Current session context'),

  /**
   * Write Provenance
   * WHERE this write came from, as opposed to WHO is calling ({@link session}).
   *
   * Server-stamped and never client-supplied. **Nothing here is an
   * authorization input**: no security middleware evaluates any of it, and it
   * neither widens nor narrows what the write may touch. It exists so a hook —
   * or the audit writer — can tell "the run / the person this write belongs
   * to" from "an unrelated caller".
   *
   * Marks, none authorizing, each for a different question:
   *  - `flowRunId` — WHAT produced the write (a machine origin, no person);
   *  - `attributedUserId` — WHO is CREDITED for a write the system authorized
   *    (a person, but never the subject the write was authorized as);
   *  - `performedByClientId` — WHICH AGENT performed a write authorized as the
   *    human in `session.userId` (ADR-0090 D10 rule 4's `performed_by`; the
   *    `on_behalf_of` half is that same `session.userId`, so it is not carried
   *    a second time here);
   *  - `performedByAgentId`, with `performedByConversationId` and
   *    `performedByConfirmationId`, or with `performedByRunId` — WHICH
   *    IN-PRODUCT AI performed a write for the subject in `session.userId`
   *    (the signed-in person, or for a background agent run the agent's AI
   *    service account, ADR-0165 D5), in which conversation and under which confirmation,
   *    or in which agent run (ADR-0164 D6). Rule 4's attribution from its second
   *    producer, the server-constructed in-product AI path, whose write runs as
   *    that subject (owner ruling on objectstack-ai/cloud#3826, 「3826 照建议
   *    （征询版）」, carried by #33694 and #33786); each key is copied from its
   *    `ExecutionContext.performedBy` sibling, as `performedByClientId` is from
   *    `clientId`. The record-write audit writer records the agent as
   *    `performed_by` beside `on_behalf_of`, the same key it records
   *    `performedByClientId` in; only beside the agent does it also record
   *    the conversation as `conversation_id`, the confirmation as
   *    `confirmation_id` (#33694) and the run as `agent_run_id`. What a reader can and cannot tell from
   *    such a row is stated on `ExecutionContext.performedBy`;
   *  - `impersonatedBy` — WHICH ADMINISTRATOR made a write from an
   *    impersonation session, authorized as the impersonated user in
   *    `session.userId`.
   *  - `approvalRestoreRequestId`, with `approvalRestoreFlowName` — WHICH
   *    APPROVAL's restore the write is, and that approval's own flow, which
   *    the record-change trigger does not start off it (ADR-0019 amendment
   *    R4 ▲5).
   *  - `agentChain` — WHICH CHAIN OF AGENT RUNS the write descends from,
   *    directly or through hooks and flows (ADR-0165 D6): the first run of
   *    the chain, the run nearest to this write and its agent, and how many
   *    runs the chain holds. Copied unchanged from
   *    `ExecutionContext.agentChain`; the agent record trigger reads it for
   *    the bounds it asks before it starts an agent (not the same agent
   *    again; not past the chain's cap). One object rather than four flat
   *    keys, because it is copied, carried and read as one fact.
   *
   * Kept OUT of `session` on purpose. A writer can have provenance and no
   * identity at all — a schedule-triggered flow run resolves no principal — and
   * folding the two together would have forced such a run to present an empty
   * session, silently turning "no caller" into "an anonymous caller" for every
   * hook that gates on `session` being absent (#3712). The same reasoning
   * keeps `attributedUserId` out: it names a human, but the write authorized
   * as the SYSTEM, and a hook reading `session.userId` must keep seeing the
   * truth — there was no caller (#4586).
   */
  provenance: z.object({
    flowRunId: z.string().optional().describe('Id of the automation flow run performing this write, when it originates from a flow data node. Lets a hook recognize the run that OWNS state that run itself opened — the approvals record lock exempts the run holding the pending request.'),
    flowRootRunId: z.string().optional().describe('Id of the root run of the flow-run tree `flowRunId` belongs to: the run the tree was started on, above every `subflow` child and `map` item run (equal to `flowRunId` on a run with no parent). Copied from `ExecutionContext.flowRootRunId`, which only the automation engine sets, beside `flowRunId`. Provenance, not authorization: lets a hook recognize a write by any run of one tree — the approvals plugin passes the runs of an approval through the hold it keeps between two steps on an object that declares `closedStates` (ADR-0162 D5).'),
    approvalRestoreRequestId: z.string().optional().describe('The approval request whose RESTORE this write is: the approvals plugin putting a record back to its values before the save that started an approval which ended without being approved (ADR-0019 amendment R4). Copied from `ExecutionContext.approvalRestoreRequestId`, which only the approvals plugin sets, and only from a system context: an ordinary caller\'s context naming it surfaces nothing. Provenance, not authorization: no security middleware reads it. Spent on that one write: a write a hook makes through its `ctx.api` while the restore runs does not carry it.'),
    approvalRestoreFlowName: z.string().optional().describe('The approval\'s OWN flow, beside `approvalRestoreRequestId` and only beside it: the flow the triggering save started, read off the approval\'s root run as the restore is written. The record-change trigger does not start a run of that flow off the restore (ADR-0019 amendment R4 ▲5); every other flow, hook and audit row sees an ordinary update. Copied from `ExecutionContext.approvalRestoreFlowName`. Provenance, not authorization.'),
    attributedUserId: z.string().optional().describe('The real human credited for a write whose authorization subject was the SYSTEM — e.g. the admin whose better-auth `update-member-role` call the identity adapter executes as `isSystem`. ATTRIBUTION ONLY: the audit writer records it as `sys_audit_log.user_id`; no security middleware reads it, and it never becomes the subject the write is authorized as.'),
    performedByClientId: z.string().optional().describe('[ADR-0090 D10 rule 4] The AGENT that performed this write — the OAuth client (`azp`, the `client_id` of a registered sys_oauth_application) the access token was issued to, when an AI client acted on behalf of the human in `session.userId`. Copied from `ExecutionContext.performedBy.clientId`, which only the /mcp OAuth door sets. ATTRIBUTION ONLY, exactly like `attributedUserId`: the audit writer records it in `sys_audit_log.metadata` as `performed_by` beside `on_behalf_of`; no security middleware reads it and it never becomes the subject the write is authorized as. Absent on every non-delegated write, so a hook tells the two apart by the key being there rather than by guesswork.'),
    performedByAgentId: z.string().optional().describe('The in-product AI agent that performed this write for the subject in `session.userId`, whose write it runs as (the signed-in person, or for a background agent run the agent\'s AI service account, ADR-0165 D5, which is the subject and never this id): the agent a chat runs as, or the agent an agent run ran (ADR-0164), which is not a conversation. Copied from `ExecutionContext.performedBy.agentId`, which only the server-constructed in-product AI path sets, after resolving it as the agent it actually ran. ATTRIBUTION ONLY, exactly like `performedByClientId`: the record-write audit writer records it in `sys_audit_log.metadata` as `performed_by` beside `on_behalf_of`, the key an OAuth client id is also recorded in (when `performedByClientId` is also present the row records the client instead). A value matching the `client_id` of an existing `sys_oauth_application` row is an OAuth client, and a row carrying `conversation_id`, `confirmation_id` or `agent_run_id` names an in-product agent; a row meeting none of these tells may name an agent or the client of a since-deleted application, which the row alone cannot tell apart, and the contract does not keep an agent name and a `client_id` from being the same string (where both tells apply the mark decides, and a matching value with no mark is the client unless an agent shares that string); no security middleware reads it and it never becomes the subject the write is authorized as. Absent on every write its subject made itself, including an AI service account\'s write through one of its keys.'),
    performedByConversationId: z.string().optional().describe('The AI conversation an in-product AI write was performed in. Copied from `ExecutionContext.performedBy.conversationId`, set beside `performedByAgentId`. ATTRIBUTION ONLY: the record-write audit writer records it as `sys_audit_log.metadata.conversation_id`, only when `performed_by` names the in-product agent; no security middleware reads it.'),
    performedByConfirmationId: z.string().optional().describe('The confirmation the person gave before an AI-performed write ran: the id of the pending item their approval decided. Copied from `ExecutionContext.performedBy.confirmationId`; absent when the write needed no confirmation. ATTRIBUTION ONLY: the record-write audit writer records it as `sys_audit_log.metadata.confirmation_id`, only when `performed_by` names the in-product agent; no security middleware reads it, and it is never the authorization for the write, which runs as the person with every gate re-checked.'),
    performedByRunId: z.string().optional().describe('The agent run an in-product AI write was performed in (ADR-0164 D6): the id of the run record the server opened for a run of the agent in `performedByAgentId` on a record: one the person in `session.userId` started, or a background run a record\'s save started, whose subject in `session.userId` is the agent\'s AI service account (ADR-0165 D5). Copied from `ExecutionContext.performedBy.runId`, set beside `performedByAgentId` for a run and never for a chat turn, so a hook tells a run write from a chat write by this key being there. ATTRIBUTION ONLY: the record-write audit writer records it as `sys_audit_log.metadata.agent_run_id`, only when `performed_by` names the in-product agent (not `run_id`, which an action-invocation row keeps for the paused flow run a `resume_run` continued); no security middleware reads it, and it never becomes the subject the write is authorized as.'),
    agentChain: AgentChainSchema.optional().describe('[ADR-0165 D6] The agent chain this write descends from: `rootRunId` (the first agent run of the chain), `runId` and `agentId` (the agent run nearest to this write, and the agent it ran) and `length` (how many agent runs the chain holds, that run included). Copied unchanged from `ExecutionContext.agentChain`, which an agent run stamps on every write it makes and which hooks and flows carry forward; absent on a write no agent run led to, and on every write a person\'s decision or send-back for revision resumed. The agent record trigger reads it: it does not start the agent named in `agentId`, and starts no agent once `length` has reached the cap, handing the host a refusal instead. An in-process hook may meet a value this schema would refuse: the engine copies a malformed chain through as it is, never dropping it, and the agent record trigger fails closed on it (hands nothing over) rather than read it as no chain and restart the count. A hook body lowered to the sandbox never meets one: it is handed a well-formed chain (its four members, copied) or none. Provenance, not authorization: no security middleware reads it.'),
    impersonatedBy: z.string().optional().describe('The ADMINISTRATOR (a sys_user id) who made this write from an impersonation session, while `session.userId` is the impersonated user the write is authorized as. Copied from `ExecutionContext.impersonatedBy`, which the shared request-identity resolution sets from the session read. ATTRIBUTION ONLY, exactly like `performedByClientId`: the audit writer records it as `sys_audit_log.metadata.impersonated_by` and on the sys_activity row; no security middleware reads it and it never becomes the subject the write is authorized as. Absent on every write the user made themselves.'),
  }).optional().describe('Server-stamped write provenance (never client-supplied, never an authorization input)'),

  /**
   * Referential-Cleanup Marker
   * `true` exactly when THIS write is the engine's own reference cleanup — the
   * UPDATE `cascadeDeleteRelations` issues against a row that HOLDS a
   * reference field whose `deleteBehavior` resolves to `set_null` (a `lookup`
   * or `tree` by default, or a `user` field that declares it, #29253), while
   * the record it references is being deleted (clearing the slot, or on a
   * `multiple: true` field removing the deleted member). Absent on every other
   * dispatch; read it as `ctx.referentialFieldClear === true`.
   *
   * ## Why a declared key (commit 34ce8e7db)
   *
   * The engine builds the cleanup write's context by INHERITING the caller's
   * envelope (`{ ...callerContext, transaction, __referentialFieldClear: true }`),
   * so on the path a real request takes — a REST `DELETE` carrying a `userId` —
   * `ctx.user`, `ctx.session` and `ctx.input` are IDENTICAL between the
   * engine's cascade and a user's hand-clear of the same lookup (measured on
   * 17.1.0; the shape difference earlier readings reported was a rig artifact
   * of a `DELETE` that carried no `userId`). An app guard that freezes settled
   * records therefore had NO declared way to yield to the cleanup, and a
   * frozen record could keep the person it references undeletable — a GDPR
   * erasure with no way to carry it out.
   *
   * ## Not the operation-private `__referentialFieldClear`
   *
   * The engine also stamps `__referentialFieldClear: true` on the cleanup
   * write's ExecutionContext. That key is NOT where this one comes from: the
   * engine sets this one from its own record of the write it issued, so a write
   * that merely carries the context key does not get it. The `__` prefix is the
   * platform's own "not part of the contract" convention (`packages/core/src/security/operation-private-keys.ts`),
   * which is exactly why an app must not build correctness on it. THIS key is
   * the declared, read-only statement about one write, populated at the
   * engine's update hook-context assembly for the cleanup write itself, and —
   * being declared — carried across the QuickJS sandbox boundary by contract
   * (`buildSandboxContext` / `installCtx` in `packages/runtime`), which the
   * operation-private spelling never was: `buildSandboxApi` can hand a body a
   * shim with no `executionContext` at all, so a predicate reading the `__`
   * key could be green in a kernel rig and silently false in production (the
   * #11552 declared≠observable family). This key is pinned in objectql's
   * cascade suite; its sandbox half in runtime's
   * referential-field-clear integration pin.
   *
   * ## Trust model
   *
   * Server-derived, like `session.isSystem`: the marker is set by the engine at
   * the cascade site and transports never accept an operation-private key from
   * a client, so it cannot be forged from a request. A write a hook itself
   * issues through `ctx.api` DURING a cleanup dispatch is a write of its own:
   * its hooks do not get this key, and it is authorized like any other write.
   *
   * OPTIONAL for the same reason `dispatch` is: making it required would
   * reject the partial contexts `HookContextSchema.parse` accepts today. The
   * engine writes `true` or omits it — it never writes `false`.
   */
  referentialFieldClear: z.boolean().optional().describe(
    "Engine-produced marker: true exactly when this write is the engine's own referential cleanup "
    + "(the set_null cascade UPDATE clearing — or, for multiple: true, removing the deleted member "
    + 'from — a lookup, tree or user field that references a record being deleted, where a user field '
    + 'takes part only when it declares its deleteBehavior). Absent on every other write, including a '
    + 'user hand-clearing the same field; read as `ctx.referentialFieldClear === true`. '
    + 'Set by the engine on that one write only: a write a hook issues through ctx.api while the cleanup runs '
    + 'does not carry it. Carried across the sandbox boundary by contract; server-derived and never client-supplied.',
  ),

  /**
   * Referential-Restore Marker
   * `true` exactly when THIS write is the engine putting back a reference that
   * a delete cleared: the by-id UPDATE a recycle-bin restore issues against a
   * row whose `lookup`, `tree` or `user` field named the restored record when
   * it was deleted (filling the slot, or on a `multiple: true` field adding the
   * member again). Also `true` on the undo of that update, which empties the
   * slot again when the restore fails later and no transaction takes the
   * re-link back. Present in both phases (`beforeUpdate`, `afterUpdate`).
   * Absent on every other dispatch; read it as
   * `ctx.referentialFieldRestore === true`.
   *
   * The restore twin of {@link referentialFieldClear}: that key marks the
   * clear, this one the write that takes the clear back. No write carries both.
   *
   * ## Why a declared key
   *
   * The re-link runs as the person who restores, so `ctx.user`, `ctx.session`
   * and `ctx.input` are what a hand edit filling the same empty lookup carries.
   * An app guard that freezes settled records yields to the clear by
   * `referentialFieldClear`. With no key for the re-link it refused that one,
   * and one refusal takes back the whole restore: a record deleted by mistake
   * could not come back once a frozen record had named it.
   *
   * It is a key of its own, not a wider `referentialFieldClear`: a reader of
   * that key relies on the slot being emptied.
   *
   * ## Trust model
   *
   * Server-derived: the engine sets it from its own record of the write it
   * issued, never from the caller's context or options, so no request can
   * supply it. A write a hook issues through `ctx.api` while the restore runs
   * is a write of its own and does not carry it. It is a signal to app code,
   * not an authorization input.
   *
   * It is not on the hooks of the restored record itself: no update runs
   * there, and `beforeRestore` / `afterRestore` are its events.
   *
   * Being declared, it is carried across the QuickJS sandbox boundary by
   * contract (`buildSandboxContext` / `installCtx` in `packages/runtime`).
   * OPTIONAL for the same reason `referentialFieldClear` is. The engine writes
   * `true` or omits it — it never writes `false`.
   */
  referentialFieldRestore: z.boolean().optional().describe(
    "Engine-produced marker: true exactly when this write is a recycle-bin restore putting back a reference "
    + 'that the delete cleared (the update filling — or, for multiple: true, adding the member back to — a '
    + 'lookup, tree or user field of another record), or the undo of that write when the restore fails, in '
    + 'both phases of that update. Absent on every other write, including a user filling the same field by hand; '
    + 'read as `ctx.referentialFieldRestore === true`. The restore twin of referentialFieldClear: a guard that '
    + 'yields to the clear should yield to this write too, or the deleted record cannot be restored. '
    + 'Set by the engine on that one write only: a write a hook issues through ctx.api while the restore runs '
    + 'does not carry it. Carried across the sandbox boundary by contract; server-derived and never client-supplied.',
  ),

  /**
   * Cascade-Delete Marker
   * `true` exactly when THIS delete is one the engine's cascade issued — the
   * child DELETE `cascadeDeleteRelations` performs for each row that
   * references a record being deleted through a relation whose
   * `deleteBehavior` resolves to `cascade` (a `master_detail` unless it
   * declares `restrict`; a `lookup`, `tree` or `user` field that declares
   * `cascade`, the `user` one since #29253), at any depth: a grandchild the
   * child's own cascade removes is marked too. Present in both phases of that
   * delete (`beforeDelete`, `afterDelete`). Absent on every other dispatch;
   * read it as `ctx.referentialCascadeDelete === true`.
   *
   * The delete twin of {@link referentialFieldClear}. That key marks the
   * `set_null` cleanup UPDATE; this one marks the `cascade` child DELETE. A
   * cleanup update never carries this key, and a cascade child delete never
   * carries that one.
   *
   * ## Why a declared key
   *
   * The engine deletes each child AS THE CALLER: the cascade recurses through
   * the public delete with the caller's own context, so on the path a real
   * request takes (a REST `DELETE` carrying a `userId`) `ctx.user` and
   * `ctx.session` are identical between a child the cascade removes and a
   * user's hand delete of that same child. `ctx.input` and `ctx.dispatch`
   * tell nothing apart either: a batched child carries the same
   * `{ where: { id: { $in } }, multi: true }` options and `'per-row'` mode a
   * user's own predicate delete of those rows carries, and a child deleted by
   * id the same `{ where: { id } }` and `'record'` a hand delete carries. An
   * app guard that
   * freezes settled records (a quote's lines once the quote is accepted) had
   * no declared way to refuse the hand delete while yielding to the cascade,
   * and refusing both leaves the parent, and every record whose own cascade
   * reaches it, undeletable.
   *
   * ## No operation-private spelling: this key is the only channel
   *
   * Unlike `referentialFieldClear`, this fact has no `__`-prefixed twin on the
   * ExecutionContext, and nothing on that envelope is the contract. The engine
   * recognises the delete it issued through an engine-private ambient record
   * keyed on the exact object and id (or, for a batch of children, the exact
   * id set) its cascade is deleting, claimed by that one delete. Two
   * consequences follow, and both are part of the contract:
   *
   *  - it does not ride the envelope, so a write a hook issues through
   *    `ctx.api` during a cascade dispatch is NOT marked, a delete included:
   *    that is the hook's own write, not one the cascade issued;
   *  - it changes nothing the child delete is handed: the context reaches it
   *    exactly as it did before this key existed, so no `ctx.session`,
   *    `ctx.user` or `ctx.api` reading moves because of it.
   *
   * Being declared, it is carried across the QuickJS sandbox boundary by
   * contract (`buildSandboxContext` / `installCtx` in `packages/runtime`), so a
   * lowered `*.hook.ts` body reads it exactly as an in-process handler does.
   *
   * ## Trust model
   *
   * Server-derived, like `session.isSystem`: only the engine's cascade walk
   * sets it, and nothing a request carries can reach the record it is read
   * from. It is a signal to app code, not an authorization input: each child
   * delete is still authorized as the caller, exactly as before.
   *
   * OPTIONAL for the same reason `referentialFieldClear` is: making it
   * required would reject the partial contexts `HookContextSchema.parse`
   * accepts today. The engine writes `true` or omits it — it never writes
   * `false`.
   */
  referentialCascadeDelete: z.boolean().optional().describe(
    "Engine-produced marker: true exactly when this delete is one the engine's cascade issued "
    + '(the child delete removing a row that references a record being deleted through a relation '
    + 'whose deleteBehavior resolves to cascade, at any depth), in both phases of that delete. '
    + 'Absent on every other delete, including a user hand-deleting the same child and a delete a '
    + 'hook issues through ctx.api; read as `ctx.referentialCascadeDelete === true`. The delete twin '
    + 'of referentialFieldClear, carried across the sandbox boundary by contract; server-derived, '
    + 'never client-supplied, and with no operation-private spelling to read instead.',
  ),

  /**
   * Transaction Handle
   * If the operation is part of a transaction, use this handle for side-effects.
   */
  transaction: z.unknown().optional().describe('Database transaction handle'),

  /**
   * Engine Access
   * Reference to the ObjectQL engine for performing side effects.
   */
  ql: z.unknown().describe('ObjectQL Engine Reference'),

  /**
   * Cross-Object API
   * Provides a scoped data access interface for performing CRUD operations
   * on other objects within hooks. Bound to the current execution context
   * (userId, organizationId, transaction).
   *
   * Usage in hooks — this example COMPILES, and is pinned as a compile probe
   * by `contracts/scoped-context.test.ts` so that it keeps doing so:
   *
   *   const owner = await ctx.api?.object('sys_user').findOne({
   *     where: { id: ctx.input.owner_id },
   *   });
   *
   * TYPED as {@link IScopedContext} since #5945 (maintainer ruling C), where it
   * was `z.unknown()` — which made `HookContext['api']` infer as `unknown`, so
   * the two lines this JSDoc used to show were themselves a `TS18046: 'ctx.api'
   * is of type 'unknown'`. Every document teaches `(ctx: HookContext)` plus
   * `ctx.api.object(…)`; none of it type-checked, and the one doc block already
   * under `check:skill-examples` compiled only by casting to a private
   * hand-rolled `CrossObjectApi`. The declared face is deliberately the minimum
   * the corpus is measured to CALL — see the evidence bar in
   * `contracts/scoped-context.ts` for what is excluded and how to grow it.
   *
   * The RUNTIME schema stays `z.unknown()` and the narrowing is a static cast,
   * the same idiom (and for the same reason) as `ObjectCapabilities.apiMethods`
   * in `object.zod.ts`: keep the TS type the authors' one, keep the parse the
   * permissive one. Two things force it here.
   *
   *  1. This key carries a LIVE engine object — ObjectQL's `ScopedContext`, a
   *     class instance with methods — not authored data. Validating it would
   *     mean checking a class against a JSON shape on every parse, on a schema
   *     that is deliberately the non-authored runtime context (see the header).
   *  2. `z.custom<IScopedContext>()` was the obvious spelling and is WRONG
   *     here: `custom` is unrepresentable in JSON Schema, so `gen:schema`
   *     stopped emitting `json-schema/data/HookContext.json` altogether —
   *     "1 previously published schema disappeared", which unpublishes the
   *     generated `references/data/hook.mdx` page on the next `gen:docs`
   *     (#2978). Measured, not guessed: the spec build failed on it. `unknown`
   *     keeps the schema representable, so the JSON Schema, the manifest and
   *     the reference page are all byte-identical to before.
   *
   * The change is therefore type-only: same accepted values, same JSON Schema
   * (`{}`), same generated row — only the `.describe()` text moves, which is
   * that page's only channel for saying what the value is.
   *
   * Stays OPTIONAL, though `buildHookApi` sets it at all five dispatch sites:
   * making it required would start REJECTING the partial contexts that
   * `HookContextSchema.parse` accepts today (a context built without a live
   * engine). Read it as `ctx.api?.object(…)`, or bind it once and narrow.
   */
  api: (z.unknown().optional() as unknown as z.ZodOptional<z.ZodType<IScopedContext, IScopedContext>>)
    .describe('Cross-object data access (IScopedContext — `object(name)` + `transaction(cb)`)'),

  /**
   * Save Notice (#28251)
   *
   * `ctx.notice('Sent to your manager for approval')` tells the person who
   * made THIS write what the save set in motion. It is the hook face of the
   * write's own `onNotice` listener (`WriteObservabilityOptions`), never a
   * second channel: the engine binds it from the write's options at every
   * `insert` / `update` dispatch (`before*` and `after*`, one record or each
   * row of a batch), and a call hands the message to that listener, which
   * `metadata-protocol`'s `createData` / `updateData` answer as `notice`, and
   * the cross-object `POST {basePath}/batch` as its operation's in `notices`.
   *
   * It is the one spelling every hook face can reach. An in-process handler
   * calls it like the cast `ctx.input.options` listener; a sandboxed `body`
   * (and a `handler` the build lowers into one), whose `ctx.input.options`
   * is the frozen `{ multi, where }` projection, calls it too: the body
   * runner marshals it as a host function. No capability token: it reads
   * nothing and writes nothing but the requester's own answer.
   *
   * - The message is one non-empty string; anything else is REFUSED with a
   *   `TypeError` naming the call, so a mistaken call is never a silent no-op.
   * - One message per write, the listener's rule: a later call replaces an
   *   earlier one, so the last call before the write answers wins.
   * - Present on every `insert` / `update` dispatch, whether or not anyone
   *   listens: a write no person is waiting on (a seed, an import, a flow
   *   node's write), and a per-object bulk write, passes no listener, and then
   *   the call sets nothing.
   *   Absent on `find`, `delete` and restore dispatches, whose answers carry no
   *   notice.
   * - A refused write answers its error, never a notice, even if a `before*`
   *   hook set one first. A nested write a hook or a flow makes inside this one
   *   carries its own options, so its notice never reaches this answer.
   *
   * Runtime-only, like {@link api}: a live function, so the RUNTIME schema is
   * `z.unknown()` (JSON Schema `{}`) and the type is a static cast.
   */
  notice: (z.unknown().optional() as unknown as z.ZodOptional<z.ZodType<HookNoticeSetter, HookNoticeSetter>>)
    .describe(
      'Tell the person who made THIS insert/update what the save set in motion: `ctx.notice(message)` hands one '
      + 'non-empty string to the write\'s own `onNotice` listener, answered as the create/update `notice`. Bound '
      + 'by the engine on every insert/update dispatch (a no-op when nothing listens); absent on find/delete/restore',
    ),

  /**
   * Declared Text (#34374, ruling 6913660232 parameter 7)
   *
   * `await ctx.text('follow_up_subject', { lead })` answers one of the hook's
   * declared `texts` (see `HookSchema.texts`) in the ORGANIZATION's language,
   * or the caller's for an entry with `locale: 'caller'`, translated through `hooks.<hook>.texts.<key>.message`, the declared
   * `message` as the fallback, its `{{ }}` holes filled from `params`. A key
   * the hook does not declare rejects the call, and so does a Localization
   * setting that cannot be read.
   *
   * The runtime binds it on every path a hook runs on — a sandboxed `js` body
   * and an in-process `handler` (`buildHookTextSurface`). The save-time check
   * reads the literal spellings `ctx.text('key'` and `ctx.text?.('key'`, so a
   * key asked for through an alias or a computed name is only judged when the
   * hook runs.
   *
   * Runtime-only, like {@link api} and {@link notice}: a live function, so the
   * RUNTIME schema is `z.unknown()` (JSON Schema `{}`) and the type is a static
   * cast. Optional for the same reason they are: a context parsed without the
   * runtime carries none.
   */
  text: (z.unknown().optional() as unknown as z.ZodOptional<z.ZodType<HookTextReader, HookTextReader>>)
    .describe(
      'Answer one of the hook\'s declared texts: `await ctx.text(KEY, params?)` returns the sentence in the '
      + 'organization\'s language, or in the caller\'s for a text with locale \'caller\' (translated through hooks.<hook>.texts.<key>.message, the declared message as the '
      + 'fallback, holes filled from params). Bound by the runtime on every path a hook runs on; a key the hook does '
      + 'not declare rejects the call',
    ),

  /**
   * Current User Info
   * Convenience shortcut for session.userId + additional user metadata.
   * Populated by the engine when available.
   */
  user: z.object({
    id: z.string().optional(),
    name: z.string().optional(),
    email: z.string().optional(),
    /**
     * Active organization ID of the acting user — the blessed name for
     * "the current org to filter/scope by" inside a hook. Same value as
     * `session.organizationId`, `current_user.organizationId` (RLS), and the
     * `organization_id` column, so a hook author needs zero relearning to move
     * between surfaces. Undefined for unscoped (platform/community) calls.
     */
    organizationId: z.string().optional().describe('Active organization ID of the acting user (equals session.organizationId)'),
  }).optional().describe('Current user info shortcut'),
}));

export type Hook = z.input<typeof HookSchema>;
/** Post-parse shape of {@link Hook} — defaults applied, transforms run (ADR-0122). */
export type HookParsed = z.infer<typeof HookSchema>;
export type ResolvedHook = z.output<typeof HookSchema>;
/**
 * One lifecycle event name. See {@link HookEvent} for the timing each one
 * carries — in particular that `after*` fires INSIDE the unit of work, before
 * the enclosing transaction commits (#7477).
 */
export type HookEventType = z.input<typeof HookEvent>;
/**
 * The function a hook calls as `ctx.notice(message)` (#28251) — see
 * `HookContext.notice`. Refuses (throws a `TypeError`) a message that is not
 * a non-empty string.
 */
export type HookNoticeSetter = (message: string) => void;
/**
 * The function a hook calls as `ctx.text(key, params?)` (#34374) — see
 * `HookContext.text` and `HookSchema.texts`. Resolves to the declared sentence
 * in the organization's language, or the caller's for an entry with
 * `locale: 'caller'`; rejects a key the hook does not declare.
 */
export type HookTextReader = (key: string, params?: Record<string, unknown>) => Promise<string>;
/**
 * `ctx` of a hook.
 *
 * With no parameter it is the context an in-process handler gets, untyped by
 * object. With an object name it is the context a hook BODY gets on that
 * object: `ctx.input`, `ctx.previous`, `ctx.result` and `ctx.api` read the map
 * of the app's objects that `os generate types` writes, so a wrong object,
 * field or option name is a type error.
 *
 * `E` is the event or events the hook subscribes to, by default the writes.
 * Name the after event to read `ctx.result` as what that event answers.
 *
 * ```ts
 * import type { HookContext } from '@objectstack/spec/data';
 *
 * export async function stampOwner(ctx: HookContext<'crm_lead'>) {
 *   if (!ctx.input.owner_id) ctx.input.owner_id = ctx.user?.id;
 * }
 * ```
 */
export type HookContext<
  O extends BodyObjectName | undefined = undefined,
  E extends HookEventType = HookWriteEventType,
> = [O] extends [string] ? HookBodyContext<O, E> : z.input<typeof HookContextSchema>;
/**
 * The engine's dispatch marker (#6966) — see `HookContext.dispatch`. Named so
 * a handler can bind it once (`const d = ctx.dispatch;`) and narrow, instead of
 * spelling `NonNullable<HookContext['dispatch']>` at every read site.
 */
export type HookDispatch = NonNullable<HookContext['dispatch']>;

/**
 * Type-safe factory for a lifecycle hook. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL shorthand
 * for `condition`) — preferred over a bare `: Hook` literal (#4269).
 *
 * A bare literal gets TS excess-property checking only: constraint-level rules
 * (snake_case `name`, enum values) and the #4207 alias/guidance errors surface
 * no earlier than bind time — and never for the convention-scan path
 * (`src/objects/<name>.hook.ts`), whose artifact also stays in input shape.
 * The factory closes both gaps: bad config hard-fails at import, and the
 * returned {@link ResolvedHook} has defaults materialized, so scan-path output
 * matches what `defineStack({ hooks })` binding produces.
 *
 * Deliberately a pure parse — no advisory logic here. Handler-deprecation
 * warnings stay in the binder (`bindHooksToEngine`'s `warnLegacyHandler`
 * option), one place only.
 */
export function defineHook(config: Hook): ResolvedHook {
  return HookSchema.parse(config);
}
