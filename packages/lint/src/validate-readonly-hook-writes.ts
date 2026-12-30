// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Build-time guardrail: an L2 hook body that writes a field the target object
// declares `readonly: true` THROUGH `ctx.api` is a SILENT NO-OP (commit 36d287803).
//
// `ctx.api` is a `ScopedContext` built over the TRIGGERING operation's
// execution context (`buildHookApi` in packages/objectql/src/engine.ts), so a
// `ctx.api.object('x').update({ ... })` issued while a user-context write is in
// flight arrives at the engine as an ordinary non-system caller. The update
// path then runs `stripReadonlyFields` under `if (!opCtx.context?.isSystem)`
// and deletes every caller-supplied `readonly` key. The engine logs
//
//     Field 'last_activity_date' is read-only - ignoring incoming change
//
// ...and the call returns success. The column stays null for the life of the
// app, and only an end-to-end read-back ever notices.
//
// --- THE ASYMMETRY THIS RULE IS BUILT AROUND -------------------------------
//
// `readonly` + a before-hook is a CORRECT and widely used pairing, and this
// rule must never touch it. `stripReadonlyFields` drops a key only when it is
// still `Object.is`-equal to what the CALLER supplied (`suppliedValues`, and
// #5591's own-value check), so a `beforeInsert`/`beforeUpdate` body stamping
// `ctx.input.<field> = ...` writes a PLATFORM value that survives the strip
// untouched. That is the intended way to maintain a `readonly` column from a
// hook, and the reference app uses it on several fields.
//
// So the judgement is keyed on the WRITE CHANNEL, not on the field:
//
//   - `ctx.input.<field> = ...` / `Object.assign(ctx.input, ...)` -> the hook's
//     own in-flight payload, a server stamp, survives the strip -> NEVER
//     flagged.
//   - `ctx.api.object('<lit>').update|updateById|insert({ <field> })` -> a
//     fresh non-elevated operation whose payload IS caller-supplied -> flagged.
//
// A blanket "readonly field in any write set" rule would fail every correct
// before-hook stamp in the corpus on day one and be switched off by the first
// author who met it. Both directions are pinned in this rule's tests.
//
// --- SCOPE - deliberately narrow, so a finding is worth gating on ----------
//
//   - `update` / `updateById` on BOTH branches, `insert` on the STATIC branch
//     only. `insert` used to be excluded because INSERT was engine-exempt from
//     the author-declared static-`readonly` strip (#3043/#3413: "a create may
//     legitimately seed read-only columns"). The maintainer ruling of
//     2026-09-03 (option C, #14147) SUPERSEDED that row: `engine.insert` runs
//     the SAME `stripReadonlyFields` under the SAME `isSystem` gate, and a hook
//     body's `ctx.api` under a non-system trigger is exactly that caller — the
//     row is created WITHOUT the column while the call returns success. So
//     since #15394 a non-system `insert` of a static-`readonly` column is the
//     same `error` an `update` of it is. The conditional half stays
//     update-only: `stripReadonlyWhenFields` needs the record being written
//     over, and `engine.ts` says at the strip that "INSERT stays exempt".
//
//     `create` is NOT a subject, for a reason that is about the SANDBOX, not
//     the engine — see {@link READONLY_HOOK_METHOD_EXCLUSIONS}. The host
//     `ObjectRepository` does alias `create()` to `insert()`, but this rule
//     reads L2 bodies, which run in QuickJS, and the VM-side `ctx.api.object()`
//     installs no `create` (`installCtx`, runtime/src/sandbox/quickjs-runner.ts) — so a
//     body's `.create()` was `TypeError: not a function` at run time: a LOUD
//     failure on the first run, not the silent no-op this rule exists to
//     report. Gating it as a silent drop would state something false, the
//     mirror of the `sudo()` hint defect below.
//
//     ⚠️ [#16249] Since that card the shape does not arrive here at all: the
//     extractor ledger no longer advertises `.create({…})` and `objectstack
//     build` refuses `.create(` at lowering, so a handler spelling it is
//     bundled and never becomes a `body.source`. The exclusion STAYS — it is
//     now the record of a withdrawn verb rather than a live declination — and
//     its reason is updated to say so.
//
//   - Only a NON-ELEVATED `ctx.api`. `ScopedContext.sudo()` returns a context
//     with `isSystem: true`, which the strip skips entirely. A `.sudo()` chain
//     is structurally invisible to the extractor (its `api-crud-literal`
//     matcher requires a `ctx.api` receiver - or, since #22212, a local bound
//     to exactly `ctx.api` - and `ctx.api.sudo()` is a CallExpression, so
//     neither `ctx.api.sudo().object(...)` nor `const api = ctx.api.sudo()`
//     yields a write), so elevated writes cannot be flagged even by accident.
//     Measured, not assumed - `validate-readonly-hook-writes.test.ts` pins it.
//
//     ⚠️ [#14010] What that exclusion must NOT become is a recommendation, and
//     until this edit both hints below made it one. This rule reads L2
//     (`language:'js'`) BODIES - `extractHookBodyWriteSet` parses
//     `hooks[i].body.source` and nothing else - and a body runs in QuickJS,
//     whose VM-side `ctx.api` carries `object()` and the transaction leaves and
//     NO `sudo` (`installCtx` in runtime/src/sandbox/quickjs-runner.ts; pinned
//     exhaustively in `quickjs-runner.test.ts`). `sudo()` is real only on the
//     HOST `ScopedContext` handed to an in-process `handler`. So the prescribed
//     remedy was a `TypeError` for 100% of this rule's population - and under a
//     hook's default `onError: 'abort'` that aborts the triggering write, which
//     is a gating rule pointing at a dead feature. The exclusion stands (an
//     elevated write is genuinely not stripped); the ADVICE does not.
//
//     [#14010] A hook now HAS a declared elevation knob: `runAs: 'system'`,
//     which the engine applies to `ctx.api` on BOTH surfaces (the in-process
//     handler and the sandboxed body). That changes this rule twice over:
//
//       - a hook declaring `runAs: 'system'` is SKIPPED entirely, because the
//         static strip skips a system context and the write genuinely lands.
//         Gating a build over a write that works would be the mirror of the
//         defect above - a rule punishing the very shape it should teach;
//       - the hint now names `runAs: 'system'` beside the own-hook stamp, and
//         still says why `sudo()` is not the answer from a body.
//
//     Issue ids stay in this comment, out of the message an author reads and
//     cannot act on.
//
//   - Only a LITERAL object name and a LITERAL payload key. A dynamic object
//     (`ctx.api.object(name)`) or a non-literal payload yields no extraction at
//     all, so nothing is guessed. The RECEIVER may be a local alias of `ctx.api`
//     (#22212) - an app whose conventions mandate `const api = ctx.api` had
//     every one of its hook writes outside this rule until then; the aliases
//     the extractor follows, and the ones it leaves opaque, are listed at
//     `collectCtxApiAliases` (validate-hook-body-writes.ts).
//
//   - Only a field the named object DECLARES. A name that resolves to no field
//     is `hook-body-write-unknown-field`'s question (a different failure with a
//     different fix), and an object this stack does not declare - or declares
//     with no fields at all (ADR-0015 `external`, datasource-introspected) -
//     cannot be judged and is skipped.
//
//   - `id` in an `update` payload is the write's ADDRESS, not a field write.
//     The engine strips it and then deliberately does NOT log it (#8141: "this
//     key is the write's address, and every claim the message makes about it is
//     false"). Reporting it here would restate exactly the false claim that
//     removed, so it is excluded on the payload-addressed method.
//
// --- SEVERITY - `error`, and why it differs from this file's neighbour -----
//
// `validate-hook-body-writes.ts` is advisory-only and says so in its type. This
// rule gates. The two ask different questions and have different epistemics:
//
//   - "Does this field exist?" can be wrong for reasons OUTSIDE the stack - a
//     package this build cannot see may declare it. Its uncertainty is about
//     whether the write is wrong AT ALL.
//   - "Is this declared-`readonly` field writable through this channel?" is
//     answered entirely from two facts THIS stack declares: the field's
//     `readonly`, and the body's literal `ctx.api` update. Both halves are
//     local and visible, which is the flow sibling's epistemic position
//     (`flow-update-readonly-field`, `error`), not the unknown-field rule's.
//
// The caveat this rule was written under, and how #14010 closed it: a hook used
// to have NO declared run identity. A flow declares `runAs`, which is what lets
// its rule call the strip a certainty; a hook inherited its context from whoever
// triggered the write, so the write was dropped whenever the triggering
// operation was non-system - the default, and the only path a user-reachable
// object can rely on - and landed on the system-triggered path. The residual
// case (a hook whose `ctx.api` write only ever runs under a system-triggered
// operation) was not a stable invariant: nothing declared or enforced it, and
// the first user-context write silently voided the stamp.
//
// Since #14010 a hook declares `runAs` too, so that residual case became a
// DECLARATION - which is why this rule now skips a `runAs: 'system'` hook
// outright (the guard beside `extractHookBodyWriteSet` below) instead of
// grading it. What stays flagged is the undeclared write, whose outcome still
// depends on who triggered it; the remedy is to declare the elevation, which
// makes it explicit instead of accidental - so the flagged code is worth
// changing under BOTH readings, which is what makes gating defensible here
// where it would not be for an existence check.
//
// Measured field data before choosing to gate: 0 findings across every example
// app in this repo (`examples/app-crm`, `app-showcase`, `app-todo`) - the
// population is recorded in the PR.
//
// Wired via REFERENCE_INTEGRITY_RULES so it runs on `os validate`, `os lint`
// and `os compile` at once - never hand-wired into individual commands, which
// is the divergence that let `os lint` PASS a flow `os validate` refused.

import {
  extractHookBodyWriteSet,
  hookBodyFindingLocation,
  type BodyWritePatternExclusion,
} from './validate-hook-body-writes.js';
import {
  buildReadonlyIndex,
  buildServedReadonlyIndex,
  buildInsertStripExemptObjects,
  READONLY_INSERT_STRIP_OUTCOME,
  READONLY_WHEN_STRIP_SCOPE,
  rollUpWriteRemedy,
  summaryFieldIndex,
} from './validate-readonly-flow-writes.js';
import { recordsOf } from './object-graph.js';

export type ReadonlyHookWriteSeverity = 'error' | 'warning';

export interface ReadonlyHookWriteFinding {
  severity: ReadonlyHookWriteSeverity;
  rule: string;
  /** Human-readable location, e.g. `hook "touch_account" > body`. */
  where: string;
  /** Config path, e.g. `hooks[0].body.source`. */
  path: string;
  message: string;
  hint: string;
}

// Rule ids (registry entries).
export const HOOK_API_UPDATE_READONLY_FIELD = 'hook-api-update-readonly-field';
export const HOOK_API_UPDATE_READONLY_WHEN_FIELD = 'hook-api-update-readonly-when-field';
/**
 * An `update` / `updateById` of a roll-up `summary` field: the engine takes it
 * from a hook whatever the hook runs as (ruling record 8225076449, objectql's
 * `app-code-roll-up.ts`). A warning, as the flow sibling's
 * `flow-update-summary-field` is. A create is not judged: a system one lands.
 */
export const HOOK_API_UPDATE_SUMMARY_FIELD = 'hook-api-update-summary-field';

/**
 * The `HOOK_BODY_WRITE_PATTERNS` shapes THIS rule consumes.
 *
 * Declared as data rather than implied by a branch, for the reason the sibling
 * rules declare theirs: a write with no `object` is not a single thing (both
 * `ctx.input` and `ctx.record` shapes carry none), so a future ledger addition
 * must not be able to land silently in a branch never written for it.
 */
export const READONLY_HOOK_WRITE_PATTERN_IDS: readonly string[] = ['api-crud-literal'];

/** Ledger shapes this rule leaves alone, each with its reason. */
export const READONLY_HOOK_WRITE_EXCLUSIONS: readonly BodyWritePatternExclusion[] = [
  {
    // The own-value half of the strip's discipline is #5591's fix; the id stays
    // in this comment rather than in the string below, which reaches authors.
    id: 'input-property-assign',
    reason:
      'a `ctx.input.<field> = ...` stamp is a SERVER value, not a caller-supplied one - stripReadonlyFields ' +
      'drops a key only while it is still Object.is-equal to what the caller supplied, so the stamp ' +
      'survives. readonly + a before-hook stamp is the CORRECT pairing this rule must never flag',
  },
  {
    id: 'input-object-assign',
    reason:
      'Object.assign(ctx.input, { ... }) reaches the same in-flight payload as the property form and survives ' +
      'the strip for the same reason - the channel is what decides, not the syntax',
  },
  {
    id: 'record-property-assign',
    reason:
      'a hook sandbox context has no ctx.record at all, so the expression throws at run time rather than ' +
      'silently no-op-ing - a loud failure on the first run is not this rule’s business (the action ' +
      'surface owns that shape)',
  },
];

const APPLICABLE_PATTERN_IDS: ReadonlySet<string> = new Set(READONLY_HOOK_WRITE_PATTERN_IDS);

/**
 * `ctx.api` write methods whose payload this rule judges against the STATIC
 * strip. `insert` joined in #15394, once the 2026-09-03 ruling (option C,
 * #14147) put `stripReadonlyFields` on the create path under the same
 * `isSystem` gate — the header carries the full reading. Exported so the test
 * can pin the partition against {@link READONLY_HOOK_METHOD_EXCLUSIONS}.
 */
export const READONLY_HOOK_STRIP_SUBJECT_METHODS: readonly string[] = ['update', 'updateById', 'insert'];
const STRIP_SUBJECT_METHODS: ReadonlySet<string> = new Set(READONLY_HOOK_STRIP_SUBJECT_METHODS);

/**
 * The methods {@link READONLY_HOOK_STRIP_SUBJECT_METHODS} judges on the
 * CONDITIONAL branch too. A create has no prior record for a `readonlyWhen`
 * predicate to read, and the engine runs no conditional strip on INSERT
 * ("INSERT stays exempt" at the bulk strip in engine.ts), so `insert` is
 * judged on the static branch alone.
 */
const CONDITIONAL_SUBJECT_METHODS: ReadonlySet<string> = new Set(['update', 'updateById']);

/**
 * `ctx.api.object()` write verbs this rule deliberately does NOT judge, each
 * with its reason — the same discipline {@link READONLY_HOOK_WRITE_EXCLUSIONS}
 * applies to pattern shapes. ⛔ A reason here may never be "INSERT is exempt":
 * that sentence is false about the engine since the 2026-09-03 ruling.
 *
 * ⚠️ [#16249] The one entry is now a verb the shared extractor no longer
 * recognises at all, so this list is NOT a subset of `API_WRITE_METHODS`
 * (`validate-hook-body-writes.ts`) any more — it is the record of a verb
 * withdrawn from it. That is the point: the entry survives its own cause, and
 * deleting it would leave the next author free to re-add `create` to the ledger
 * with nothing on this rule's side saying why it was taken out.
 */
export const READONLY_HOOK_METHOD_EXCLUSIONS: readonly { method: string; reason: string }[] = [
  {
    method: 'create',
    // ⚠️ [#16249] The REASON changed, the exclusion did not. Until #16249 the
    // reason was "a body's .create() throws, and reporting a silent drop about
    // a call that throws would be false" — correct then, because the shape
    // reached this rule: the extractor ledger advertised `.create({…})` as
    // legal `api-crud-literal` syntax and mapped it in `API_WRITE_METHODS`, so
    // this rule had to decline a subject it could actually see.
    //
    // #16249 closed that at the source: `create` is withdrawn from the ledger,
    // and `objectstack build` refuses `.create(` at lowering
    // (`FORBIDDEN_PATTERNS`, packages/cli/src/utils/extract-hook-body.ts), so a
    // handler spelling it is bundled and never becomes a `body.source`. This
    // rule opens on `body.language === 'js'` and parses `body.source`, so the
    // shape cannot arrive here at all. "It throws, so do not report it" has
    // become "it can no longer get here" — a stronger fact, and a different
    // one. ⛔ Do not restore the old sentence: it would describe a route the
    // build has closed.
    reason:
      'the shape can no longer reach this rule: `objectstack build` refuses `.create(` at ' +
      'lowering, so a handler spelling it is bundled and never becomes a body.source this rule can parse, ' +
      'and the shared extractor no longer recognises the verb either. What that refusal encodes: this rule ' +
      'reads L2 bodies, which run in QuickJS, and the VM-side ctx.api.object() installs no `create` leaf ' +
      '(installCtx in runtime/src/sandbox/quickjs-runner.ts; a body writes with insert / update / updateById / ' +
      'delete), while the spec contract IScopedObjectRepository declares insert and names ' +
      'create as measured-and-excluded - so a body calling .create() was `TypeError: not a function` on ' +
      'its first run, a LOUD failure, never the silent no-op this rule reports. The host ObjectRepository ' +
      'does alias create() to insert(), but no body reaches the host repository. A fact about the ' +
      'SANDBOX, not about INSERT: the same payload spelled .insert() IS judged',
  },
];

/**
 * Methods whose payload carries the row ADDRESS rather than only field data.
 * `ObjectRepository.update(data)` takes no separate id - it travels inside the
 * payload - while `updateById(id, data)` addresses the row in argument 0.
 */
const PAYLOAD_ADDRESSED_METHODS: ReadonlySet<string> = new Set(['update']);

/** The address key excluded on {@link PAYLOAD_ADDRESSED_METHODS} (#8141). */
const ADDRESS_KEY = 'id';

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Validate L2 hook-body `ctx.api` writes against target-object readonly
 * declarations. Pure `(stack) => Finding[]` (ADR-0019); safe on pre- or
 * post-parse stacks.
 *
 * ## Which intakes reach a hook authored as an inline `handler` (#16095)
 *
 * This rule opens on `body.language === 'js'`. A hook written as
 * `handler: async (ctx) => { … }` carries no `body`, so whether it is judged
 * is a property of the DOOR — what each caller hands this function — not of
 * the rule. Measured (`packages/cli/test/lint-hook-rules-reach-handler-hooks*`):
 *
 * Every leg below was measured with the body-authored control beside it, so a
 * silent leg is a reading about that door and never about this rule. The doors
 * are the call sites of `runAuthoringRules`, enumerated — not the three `os *`
 * commands, which are fewer than the doors:
 *
 *   `os build` union        `compile.ts` lowers every inline handler to a
 *                           metadata body BEFORE its parse (`lowerCallables`)
 *                           and judges the parsed result — REACHED, always was.
 *   `os build` per-package  same lowered `result.data`, re-entered one package
 *                           manifest at a time — REACHED, always was.
 *   `os lint`               hands the registry's `parsed` tier that same
 *                           lowered view — REACHED since #16095.
 *   scaffold validate       `runScaffoldAuthoringRules` (`os init` / `dev` over
 *                           a rendered template) lowers before it parses too —
 *                           REACHED, always was, and pinned since #16095.
 *   `os validate`           lowers before it parses since #16544 — the same
 *                           `lowerCallables` call, between its pre-parse
 *                           unknown-key lints and its parse — REACHED since
 *                           #16544. Measured NOT reached under #16095, when it
 *                           parsed the normalized stack without lowering while
 *                           the body-authored control fired; closing it was
 *                           its own accept/reject decision, taken on #16544.
 *   direct call             judges exactly the stack it is given — NOT reached
 *                           unless the caller lowers first; measured both ways.
 *
 * A handler the extractor refuses (forbidden token, free identifier,
 * unparseable) is left with no `body` on every door, so this rule stays silent
 * on it; the refusal itself is reported by `os lint`'s `hook-body/*` rules and
 * by `os build`'s warn-and-bundle line, never guessed at here.
 */
export function validateReadonlyHookWrites(
  stack: AnyRec,
  ctx?: { loweredHookRefs?: ReadonlySet<string> },
): ReadonlyHookWriteFinding[] {
  const findings: ReadonlyHookWriteFinding[] = [];
  const hooks = recordsOf(stack.hooks);
  if (hooks.length === 0) return findings;

  // Built lazily: a stack whose hooks are all L1/handler-based never pays it.
  let roIndex: ReturnType<typeof buildReadonlyIndex> | null = null;
  let insertStripExempt: Set<string> | null = null;
  let summaryIndex: ReturnType<typeof summaryFieldIndex> | null = null;

  hooks.forEach((hook, hookIndex) => {
    const body = hook.body;
    if (!isRec(body) || body.language !== 'js') return;
    const source = body.source;
    if (typeof source !== 'string' || source.trim() === '') return;

    // [#14010] A hook that DECLARES elevation is not writing through a
    // caller-shaped payload at all: `runAs: 'system'` gives its `ctx.api` a
    // system context, and the static-`readonly` strip skips a system context
    // entirely (`stripReadonlyFields` — the same exemption an action body has
    // always had). So the write this rule exists to catch — the one that is
    // silently dropped — does not happen, and reporting it would fail a build
    // over working code. Only `'system'` is exempt: `'user'` and `'inherit'`
    // both reach the strip as an ordinary caller payload. The one write
    // elevation does not land is an update of a roll-up, judged below.
    const elevated = hook.runAs === 'system';

    const extracted = extractHookBodyWriteSet(source);
    // A body that did not parse yields whatever error recovery left readable,
    // and this rule GATES - so a mis-extraction here would break a build over a
    // write the author may never have made. The author is not left in silence:
    // `validate-hook-body-writes.ts` reports the unparseable body itself
    // (`hook-body-source-unparseable`), which is the finding that actually
    // describes the problem. Skip rather than guess at error severity.
    if (extracted.parseFailure) return;

    const writes = extracted.writes.filter(
      (w) =>
        APPLICABLE_PATTERN_IDS.has(w.patternId) &&
        typeof w.object === 'string' &&
        w.method !== undefined &&
        STRIP_SUBJECT_METHODS.has(w.method),
    );
    if (writes.length === 0) return;

    // [#30471] The readonly index reads the objects as served
    // (`buildServedReadonlyIndex`). The insert-strip exemption is object-level
    // and stays on the declared objects.
    roIndex ??= buildServedReadonlyIndex(stack);
    insertStripExempt ??= buildInsertStripExemptObjects(recordsOf(stack.objects));
    summaryIndex ??= summaryFieldIndex(stack);

    const hookName = typeof hook.name === 'string' && hook.name ? hook.name : `#${hookIndex}`;
    const where = `hook "${hookName}" > body`;
    const loc = hookBodyFindingLocation(hook, hookIndex, ctx);
    const path = loc.path;
    const reported = new Set<string>();

    for (const w of writes) {
      const objectName = w.object as string;
      const method = w.method as string;

      // The write's address, not a field write (#8141).
      if (w.field === ADDRESS_KEY && PAYLOAD_ADDRESSED_METHODS.has(method)) continue;

      // An object this stack does not declare - or one that declares no fields
      // at all - cannot be judged; an empty field map answers "no such field"
      // for EVERY key, which is a false-positive generator (#4383).
      const fieldMap = roIndex.get(objectName);
      if (!fieldMap || fieldMap.size === 0) continue;

      // A field the object does not declare is `hook-body-write-unknown-field`'s
      // question, never this one - the two must not double-report one key.
      const meta = fieldMap.get(w.field);
      if (!meta) continue;

      const dedupeKey = `${objectName} ${w.field}`;
      if (reported.has(dedupeKey)) continue;

      const call = `ctx.api.object('${objectName}').${method}(...)`;
      // The static branch judges every subject method; the conditional one
      // only those with a prior record to lock on.
      const isCreate = !CONDITIONAL_SUBJECT_METHODS.has(method);
      // A platform object is outside the create-side strip entirely (see
      // `buildInsertStripExemptObjects`); an update of it is still judged.
      if (isCreate && insertStripExempt.has(objectName)) continue;

      const updatesRollUp = !isCreate && summaryIndex.get(objectName)?.has(w.field) === true;

      if (meta.readonly && !elevated) {
        reported.add(dedupeKey);
        findings.push({
          severity: 'error',
          rule: HOOK_API_UPDATE_READONLY_FIELD,
          where,
          path,
          // The static-`readonly` write-path strip is #2948 on UPDATE and, since
          // the 2026-09-03 ruling, #14147 on INSERT; the ids stay here, out of
          // the message an author reads and cannot resolve. [#22161] One
          // verdict sentence; why a hook's ctx.api write is a caller's, and
          // that the call still returns success, is
          // `os explain hook-api-update-readonly-field`.
          message:
            `body's ${call} writes readonly field '${w.field}', silently stripped on a non-system trigger` +
            (isCreate ? `, ${READONLY_INSERT_STRIP_OUTCOME}` : '') +
            loc.messageSuffix,
          // [#22161] One remedy line per verb: the two routes and the
          // refusal of sudo(). Why runAs: 'system' lands the write, why the
          // own-hook stamp survives, why sudo() is a TypeError from a body,
          // and the drop-the-field / drop-readonly alternatives are
          // `os explain hook-api-update-readonly-field`.
          // [#47162] A roll-up is taken from an elevated update too.
          hint: updatesRollUp
            ? rollUpWriteRemedy(w.field, 'this call')
            : isCreate
            ? `Declare runAs: 'system' on this hook, or stamp it in the beforeInsert hook of '${objectName}' ` +
              `(ctx.input.${w.field} = ...); ctx.api.sudo() is no option from a body`
            : `Stamp it on the record's OWN hook (ctx.input.${w.field} = ... in beforeInsert/beforeUpdate), or ` +
              `declare runAs: 'system' on this hook; ctx.api.sudo() is no option from a body`,
        });
      } else if (updatesRollUp) {
        reported.add(dedupeKey);
        findings.push({
          severity: 'warning',
          rule: HOOK_API_UPDATE_SUMMARY_FIELD,
          where,
          path,
          message:
            `body's ${call} writes roll-up summary field '${w.field}', which the engine computes and drops from a ` +
            `hook's update, runAs: 'system' included` +
            loc.messageSuffix,
          hint: rollUpWriteRemedy(w.field, 'this call'),
        });
      } else if (meta.readonlyWhen && !isCreate && !elevated) {
        reported.add(dedupeKey);
        findings.push({
          severity: 'warning',
          rule: HOOK_API_UPDATE_READONLY_WHEN_FIELD,
          where,
          path,
          // The conditional strip is #3042. #9107 REMOVED its one over-reach:
          // the strip now judges the CALLER's entry snapshot, so a value a
          // beforeUpdate hook derives is no longer deleted. Both ids stay here.
          // [#22161] One verdict sentence; the reasoning is
          // `os explain hook-api-update-readonly-when-field`.
          message:
            `body's ${call} writes readonlyWhen field '${w.field}', silently stripped ${READONLY_WHEN_STRIP_SCOPE}` +
            loc.messageSuffix,
          // [#22161] One remedy line: the two routes, and the refusal of
          // elevation. Why a derived value lands on a locked record, why no
          // system context waives the lock, why sudo() is a TypeError from a
          // body, and the drop-the-field alternative are
          // `os explain hook-api-update-readonly-when-field`.
          hint:
            `Derive '${w.field}' in a beforeUpdate hook on '${objectName}', or target only records whose ` +
            `readonlyWhen predicate is FALSE; runAs: 'system' and sudo() do not waive this lock`,
        });
      }
    }
  });

  return findings;
}
