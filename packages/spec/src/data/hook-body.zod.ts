// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { strictObject } from '../shared/strict-object';

// Retired token prescription. Declared with `//` (never `/** */`) and ABOVE the
// capability enum's JSDoc on purpose — see the placement note below: build-docs
// takes the file's FIRST JSDoc as the reference page's module blurb, so a doc
// comment here would replace the whole capability-token table.
const CRYPTO_HASH_RETIRED =
  "`crypto.hash` was removed from `HookBodyCapability` in @objectstack/spec 17 "
  + '(ADR-0049 enforce-or-remove) — the sandbox never implemented it. `installCtx` wired only '
  + '`ctx.crypto.randomUUID`, so `ctx.crypto.hash(...)` threw inside the VM on every call the '
  + 'token ever "granted", while the build-time extractor inferred the token from that very '
  + 'call and let `os build` pass. Delete the capability from `capabilities` AND delete the '
  + '`ctx.crypto.hash(...)` call it was declared for — the call has never returned a value, so '
  + 'nothing that works today depends on it. There is no replacement inside the sandbox: hash '
  + 'in the host (a Connector recipe, or an engine-side hook) instead. If you need hashing in '
  + 'a body, reopen it through the capability admission process — implementation first, the '
  + 'declaration lands with the implementation. '
  + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

/**
 * Capability tokens a script body may request.
 *
 * The runtime sandbox enforces these — if a body uses a `ctx` API that requires
 * a capability it did not declare, the call throws at invocation time.
 *
 * - `api.read`   — `ctx.api.object(...).find / findOne / count / aggregate`
 * - `api.write`  — `ctx.api.object(...).insert / update / delete`
 * - `api.transaction` — `ctx.api.transaction(async () => { … })` — runs the
 *   callback's `ctx.api` writes/reads inside one driver transaction, committed
 *   on return and rolled back if the callback throws. Requires `api.write`
 *   alongside it to be useful (the transaction body still needs write access).
 * - `crypto.uuid` — `ctx.crypto.randomUUID()`
 * - `log`        — `ctx.log.info / warn / error`
 * - `email.send` — `ctx.email.send(input)`: hand a message to the mail
 *   service. The sender, the sending user and the organization are stamped by
 *   the platform (`BodyMailSendInputSchema`). An action or a job body sends
 *   mail; a hook body cannot, because a message cannot be taken back if the
 *   write that runs the hook rolls back, and `HookSchema` refuses the grant.
 * - `activity.append` — `ctx.activity.append(input)`: add one entry to a
 *   record's activity timeline. The actor, the organization and the origin are
 *   stamped by the platform (`BodyActivityAppendInputSchema`). The entry
 *   commits or rolls back with the write that runs the body.
 * - `calendar.read` — `ctx.workCalendar.workingDays(input)`: read the working
 *   days of a span on the organization's working calendar
 *   (`BodyWorkingDaysInputSchema`). The organization is stamped by the
 *   platform. It answers days, not working hours.
 * - `notification.send` — `ctx.notification.send(input)`: send one notification
 *   to the in-app inbox of people of the organization, by user id or by an audience such as
 *   `position:NAME`. The actor and the organization are stamped, and who an
 *   audience names is decided, by the platform
 *   (`BodyNotificationSendInputSchema`). It commits or rolls back with the
 *   write that runs the body.
 * - `settings.read` — `ctx.settings.read()`: read the settings the body's own
 *   package declares (`manifest.settings`), as the organization set them. The
 *   package and the organization are stamped by the platform; the call takes
 *   no argument.
 *
 * `http.fetch` is intentionally absent — outbound calls go through Connector
 * recipes (separate spec) so they remain auditable and replayable.
 *
 * `crypto.hash` was REMOVED in 17 (#4391): declared here, inferred by the CLI
 * extractor and typed on `ScriptContext`, but never installed on the VM's
 * `ctx.crypto` — so the one thing it authorised always threw. Every layer that
 * advertised it is gone in the same change; a body that still declares it is
 * rejected at parse with {@link CRYPTO_HASH_RETIRED}. It comes back only WITH
 * an implementation (ADR-0049's enforce leg), not ahead of one.
 */
export const HookBodyCapability = z.enum([
  'api.read',
  'api.write',
  'api.transaction',
  'crypto.uuid',
  'log',
  'email.send',
  'activity.append',
  'calendar.read',
  'notification.send',
  'settings.read',
], {
  // Only the value that USED to be legal gets the retirement prescription —
  // telling the author of `crypto.hsah` that their value "was removed" would
  // misinform. Everything else keeps zod's own enum message, which already
  // lists the legal tokens. (The `managedBy: 'system'` precedent, object.zod.ts.)
  error: (issue) => (issue.input === 'crypto.hash' ? CRYPTO_HASH_RETIRED : undefined),
});
export type HookBodyCapability = z.input<typeof HookBodyCapability>;

/*
 * ── Unknown-key strictness (#4001 data step) ────────────────────────────────
 *
 * Both body shapes are `.strict()`. A hook body is the one place where a
 * silently-stripped key is worst-understood by the author: the body still
 * parses, still runs, and the thing they configured simply is not in effect.
 *
 * The two concrete traps this closes:
 *   - `capabilities` misspelt on an L2 body strips to the `[]` default, and the
 *     sandbox then throws at INVOCATION time on the first `ctx.api` call — far
 *     from the typo, and only on the code path that happens to use it.
 *   - `timeoutMs` / `memoryMb` misspelt strip to undefined, so the body runs
 *     under the enclosing hook's limits instead of the tighter ones the author
 *     wrote. Nothing reports the downgrade.
 *
 * The L1 schema additionally PRESCRIBES the L2-only keys rather than guessing a
 * rename: `capabilities` on an `expression` body is not a typo, it is a
 * misunderstanding of which level owns the key.
 *
 * Placement note: this block sits AFTER `HookBodyCapability` on purpose.
 * build-docs.ts takes the file's FIRST JSDoc as the reference page's module
 * blurb, so a `/** … *\/` comment above the capability enum silently replaced
 * the whole capability-token table in content/docs/references/data/hook-body.mdx.
 * Keep declarations that carry JSDoc below the first exported symbol here.
 */

const L2_ONLY_ON_L1 =
  'is an L2 key — it only applies to `language: "js"`. An expression body is a pure '
  + 'formula: it performs no IO, so it has nothing to grant and no sandbox to bound.';

/*
 * The refusal an L1 body gets where ONLY the L2 body is accepted.
 *
 * Unreachable through `HookBodySchema`: that union routes `language:
 * 'expression'` to `ExpressionBodySchema` by its discriminator, so this
 * literal's error never fires for a hook or an action body. It fires only where
 * `ScriptBodySchema` is used on its own — a job's `body`
 * (`system/job.zod.ts`), the one slot that admits no expression body because an
 * expression has nothing to do there. Without this message the author gets
 * zod's bare `expected "js"`, which names the fix and not the reason.
 */
const L1_WHERE_ONLY_L2 =
  '`language: "expression"` is an L1 expression body, and this slot accepts only a sandboxed '
  + 'JS (L2) body — write `language: "js"`. An expression body is a pure formula: it performs no '
  + 'IO, so its only effect is the value it returns, and that means something only where a reader '
  + "consumes the value (a hook's patch, an action's result). Where only the L2 body is accepted "
  + "— a job's `body` — the body runs for its effects: nothing reads what a job returns except an "
  + '`{ outcome }` report about work, and an expression can do no work to report on. Put the work '
  + 'in `source`, with the `capabilities` it uses.';

/**
 * L1 — Pure expression body.
 *
 * Evaluated by the formula engine. No IO, no mutation. Used for predicates
 * (`condition`-style) and simple computed values.
 *
 * @example
 * ```json
 * { "language": "expression", "source": "input.amount > 1000 && input.status == 'open'" }
 * ```
 */
export const ExpressionBodySchema = strictObject(
  {
    surface: 'this expression (L1) hook body',
    aliases: { expression: 'source', formula: 'source', code: 'source', script: 'source' },
    guidance: {
      capabilities: `\`capabilities\` ${L2_ONLY_ON_L1}`,
      timeoutMs: `\`timeoutMs\` ${L2_ONLY_ON_L1}`,
      memoryMb: `\`memoryMb\` ${L2_ONLY_ON_L1}`,
    },
    history: 'Until this shape was closed, these were dropped silently.',
  },
  {
  language: z.literal('expression'),
  /** Formula-engine expression. Pure, side-effect-free. */
  source: z.string().min(1).describe('Formula expression source'),
}).describe('L1 expression body — pure formula, no IO');
export type ExpressionBody = z.input<typeof ExpressionBodySchema>;

/**
 * L2 — Sandboxed JavaScript source.
 *
 * The `source` is the **function body only** (not a full module). The runtime
 * runs it as the body of an async arrow, `(async (ctx) => { source })` for
 * hooks and jobs, or `(async (input, ctx) => { source })` for actions (the one
 * spelling of each lives in `@objectstack/lint`'s `action-body-wrapper.ts`),
 * inside an isolated VM.
 *
 * Forbidden inside `source` (CLI build will reject):
 * - `import` / `require` / dynamic `import()`
 * - `process`, `globalThis`, `eval`, `new Function`
 * - any identifier resolved from a value-only top-level import
 *
 * **Write-set lint — author-time, advisory (#4271).**
 * The fields the body writes are statically checked by
 * `validateHookBodyWrites` in `@objectstack/lint` (run by `os validate` /
 * `os lint` / `os build`): the literal write patterns its
 * `HOOK_BODY_WRITE_PATTERNS` ledger declares (`ctx.input.x = …`,
 * `Object.assign(ctx.input, { x })`, `ctx.api.object('y').update({ x })`)
 * are resolved against the target object's declared + system fields, and an
 * unknown field warns with a did-you-mean. Nothing downstream catches what the
 * lint misses: the payload reaches the driver unfiltered, so a SQL driver
 * fails the WHOLE write with a driver-level error far from the authoring site,
 * while a schemaless driver (memory, MongoDB) persists the stray key.
 * Statically unknowable writes — computed keys, spreads, aliased `ctx.input`,
 * dynamic object names, wildcard-target hooks — remain opaque and are skipped
 * silently, so the warning's absence is not proof of correctness. When the
 * write set is fixed, still prefer a flow `update_record` node:
 * `validateFlowNodeWrites` resolves its `config.fields` keys with no parser in
 * between, so that surface gates (`flow-node-write-unknown-field`, `error`)
 * where this one advises.
 *
 * An **action** body carrying this same schema is checked by the sibling rule
 * `validateActionBodyWrites`, over the subset of that ledger which survives the
 * context change — `ctx.api.object('y').insert|create|update|updateById({ x })`
 * and nothing else. An action's `ctx.input` is its PARAMS bag, not a record, so
 * it is never resolved against object fields.
 *
 * `ctx.record` is not a write surface at all: the runner passes a snapshot and
 * never writes it back, so an assignment to it is discarded whether or not the
 * field is declared. That gets its own warning
 * (`action-record-write-discarded`, #4345), reported only when `ctx.record`
 * never leaves the body as a value — mutating the snapshot and then handing it
 * to an API write is a payload under construction, and is not flagged.
 *
 * @example
 * ```json
 * {
 *   "language": "js",
 *   "source": "if (ctx.input.email) ctx.input.email = ctx.input.email.toLowerCase();",
 *   "capabilities": [],
 *   "timeoutMs": 250
 * }
 * ```
 */
export const ScriptBodySchema = strictObject(
  {
    surface: 'this sandboxed JS (L2) hook body',
    aliases: {
      capability: 'capabilities',
      caps: 'capabilities',
      permissions: 'capabilities',
      timeout: 'timeoutMs',
      timeoutms: 'timeoutMs',
      memory: 'memoryMb',
      memorymb: 'memoryMb',
      code: 'source',
      script: 'source',
      body: 'source',
    },
    history:
      'Until this shape was closed, these were dropped silently — the body still ran, just not under the '
      + 'limits or grants that were written.',
  },
  {
  // Only the value an author plausibly meant gets the prescription; every
  // other mismatch keeps zod's own message (the `crypto.hash` precedent above).
  language: z.literal('js', {
    error: (issue) => (issue.input === 'expression' ? L1_WHERE_ONLY_L2 : undefined),
  }),
  /** Function body source (NOT a full module — no top-level imports). */
  source: z.string().min(1).describe('Function body source'),
  /**
   * Capability tokens the body is allowed to use. Default: `[]`.
   * The sandbox throws if the body calls a `ctx` API not covered by these.
   */
  capabilities: z.array(HookBodyCapability).default([]).describe('Granted capability tokens'),
  /**
   * Per-invocation hard timeout in milliseconds.
   * Sandbox kills the script if it exceeds this; smaller of this and the
   * enclosing hook/action `timeout` wins.
   */
  timeoutMs: z.number().int().positive().max(30_000).optional().describe('Per-invocation timeout (ms)'),
  /**
   * Per-invocation memory cap in MB. Default: 32.
   * It covers all the memory the body keeps, what is handed to it included. A
   * body that goes over it ends with an out-of-memory error.
   */
  memoryMb: z.number().int().positive().max(256).optional().describe('Per-invocation memory cap (MB)'),
}).describe('L2 sandboxed JS body — runs inside an isolated VM with declared capabilities');
export type ScriptBody = z.input<typeof ScriptBodySchema>;
/** Post-parse shape of {@link ScriptBody} — defaults applied, transforms run (ADR-0122). */
export type ScriptBodyParsed = z.infer<typeof ScriptBodySchema>;

/**
 * Hook / Action body — discriminated by `language`.
 *
 * Two and only two forms are accepted:
 * - `expression` — L1, pure formula evaluated by the formula engine.
 * - `js`         — L2, sandboxed JavaScript source string.
 *
 * The compiled-module path (`.mjs` envelope) is intentionally **not** part of
 * this union. All bodies are pure metadata and travel inside the project
 * artifact JSON — no separate runtime module is required.
 */
export const HookBodySchema = z.discriminatedUnion('language', [
  ExpressionBodySchema,
  ScriptBodySchema,
]).describe('Hook/Action body — expression (L1) or sandboxed JS (L2)');
export type HookBody = z.input<typeof HookBodySchema>;
/** Post-parse shape of {@link HookBody} — defaults applied, transforms run (ADR-0122). */
export type HookBodyParsed = z.infer<typeof HookBodySchema>;
