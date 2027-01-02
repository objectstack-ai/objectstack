// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Author-time write-set check for L2 (`language:'js'`) hook bodies (#4271).
//
// An L2 body that writes a field the target object never declares —
// `ctx.input.amout = 0`, `ctx.api.object('deal').update({ stag: 'won' })` —
// runs clean in the QuickJS sandbox and reaches the write path UNFILTERED:
// `applyMutationsToInput` (runtime/src/sandbox/body-runner.ts) is a plain
// `Object.assign`, and `validateRecord` walks declared fields on insert and
// `continue`s past a key with no field def on update.
//
// [commit b003cf2e8] What happens after that used to be DRIVER-DEPENDENT, and neither
// half was acceptable — SQL failed the whole write with an untyped
// `SQLITE_ERROR` far from the authoring mistake, while schemaless drivers
// (memory, MongoDB) spread the payload and PERSISTED the stray key as a column
// nothing downstream reads. Commit b003cf2e8 closed that: the declared-field door now
// runs a second time over the payload the `before*` hooks produced, so the key
// is refused `INVALID_FIELD` / 400 identically on every driver, before any
// statement is built.
//
// [#13858] The `ctx.api` example in that first sentence answers for a
// DIFFERENT reason, and it always did since #8682/#8738: `ctx.api` is a
// ScopedContext over the running engine (`ObjectQL.buildHookApi`), so its
// payload is CALLER-supplied and the PRE-hook declared-field door refuses it —
// the same `INVALID_FIELD` / 400, before the hooks and before any statement.
// `applyMutationsToInput` above describes the `ctx.input` half only. Measured
// for all three write-set rules (this one, `validate-action-body-writes.ts`,
// `validate-flow-node-writes.ts`) through a real QuickJS sandbox, a real
// engine and both driver families: neither half reaches a driver any more, so
// no message in this family describes a driver split.
//
// ⚠️ That does NOT retire this rule — it changes what it is worth. The runtime
// refusal arrives at WRITE time, on whichever record first exercises the
// branch; this rule arrives at AUTHOR time and names the field, the object and
// the body. The mistake is still invisible where it is MADE, which is the
// #4001 family and the whole reason for a build-time check.
//
// The runtime answer is pinned by
// `runtime/src/sandbox/undeclared-field-write-driver-split.integration.test.ts`
// so this rule's wording cannot drift from what the runtime does; the same is
// documented in `content/docs/automation/hook-bodies.mdx`.
//
// The read side (`hook.condition`, ADR-0032) and the capability surface are
// statically checked; until this rule, the write side was the one blind face
// (the gap `hook-body.zod.ts` used to carry as "accepted").
//
// Scope — the literal write patterns in {@link HOOK_BODY_WRITE_PATTERNS}, and
// nothing else. The body is PARSED (TypeScript parser, never executed, never
// type-checked); each declared pattern is reconciliation-tested against the
// extractor, so a pattern cannot be declared-but-unverified (#3528's death).
// Everything statically unknowable is skipped SILENTLY, asymmetrically
// favouring missed findings over false ones — a false positive kills an
// advisory lint, a miss just leaves the gap open a little longer:
//
//   • computed keys (`ctx.input[k] = …`), spreads, non-literal payloads;
//   • dynamic object names (`ctx.api.object(name)`);
//   • `object:'*'` wildcard hooks' `ctx.input` writes (no single target);
//   • multi-target hooks where the field exists on SOME target — the body may
//     legitimately branch per object (`if (ctx.object === '…')`), so only a
//     field missing on EVERY named target is flagged;
//   • targets declared by another package (not in this stack);
//   • one-level aliasing of `ctx.input` (`const doc = ctx.input; doc.x = 1`) —
//     known miss, deliberately: v1 does no data-flow analysis.
//
// ⚠️ [#22212] `ctx.api` is the one receiver whose alias IS followed: a
// never-reassigned, singly-declared local bound to it (`const api = ctx.api`,
// `const { api } = ctx`) is read as `ctx.api` by `api-crud-literal`. Not a
// data-flow analysis — `collectCtxApiAliases` lists the bindings it accepts and
// every shape it leaves opaque — but the reach that motivated it was a whole
// app whose conventions mandate the alias, so neither hook write-set rule saw
// a single one of its writes.
//
// Severity: always `warning` (advisory, never gates). Same posture as
// `lintUnknownAuthoringKeys` (#3786) — ratchet only with field data.
//
// Wired via REFERENCE_INTEGRITY_RULES (it resolves field NAMES written in
// metadata against what the stack declares — the suite's exact membership
// test), so it runs on `os validate`, `os lint` and `os compile` at once.
// Deliberately NOT in the `defineStack` runtime path: the TypeScript parser
// has no place on kernel boot (see the lazy-load contract below).
//
// ACTION bodies run through the same `HookBodySchema` and the same sandbox, so
// they get the same treatment from a sibling rule — `validate-action-body-
// writes.ts`, which reuses this module's extractor, ledger, field index and
// implicit-field set. It carries only the pattern subset that survives the
// context change (an action's `ctx.input` is its params bag, not a record);
// the reasoning is declared as data there, not restated here.

import { createRequire } from 'node:module';
import type ts from 'typescript';
import { findClosestMatches, formatSuggestion } from '@objectstack/spec/shared';

import {
  createSourceFileChecked,
  describeParseFailure,
  PARSE_FAILURE_FIX,
  type SourceParseFailure,
} from './checked-parse.js';

import {
  SYSTEM_FIELDS,
  indexUnprovisionedAnchors,
  unprovisionedAnchorFix,
  unprovisionedAnchorVerdict,
} from './system-fields.js';
import { objectsAsServed, recordsOf } from './object-graph.js';

// The TypeScript compiler must NOT be imported at module top level: it is
// ~9 MB of CJS, and @objectstack/lint sits on the kernel boot path — while
// this gate only parses when a hook actually carries an L2 JS body. Same
// lazy-load contract as validate-react-page-props.ts (which see for the
// history, including production images pruning the package). Guarded by
// lazy-deps.test.ts.
//
// `node:module` is a Node builtin, untouched by esbuild/tsup, so the static
// `createRequire` import survives bundling; the `createRequire(...)` call is
// deferred because `import.meta.url` is rewritten to an empty stub in the CJS
// build (same pattern as driver-sqlite-wasm's knex-wasm-dialect).
let cachedTs: typeof ts | null = null;
export function loadTypeScript(): typeof ts {
  if (cachedTs) return cachedTs;
  const anchor =
    typeof import.meta !== 'undefined' && import.meta.url
      ? import.meta.url
      : typeof __filename !== 'undefined'
        ? __filename
        : process.cwd() + '/';
  try {
    cachedTs = createRequire(anchor)('typescript') as typeof ts;
  } catch (err) {
    throw new Error(
      `@objectstack/lint: checking an L2 (language:'js') hook body requires the "typescript" package, which could not ` +
        `be loaded (${err instanceof Error ? err.message : String(err)}). It is a declared dependency of ` +
        `@objectstack/lint — if this deployment prunes packages, keep "typescript" in the image; it is only loaded ` +
        `when a hook with a JS body is validated.`,
    );
  }
  return cachedTs;
}

export type HookBodyWriteSeverity = 'warning';

export interface HookBodyWriteFinding {
  /** v1 is advisory-only by contract — the type says so. */
  severity: HookBodyWriteSeverity;
  rule: string;
  /** Human-readable location, e.g. `hook "normalize_lead" › body`. */
  where: string;
  /** Config path, e.g. `hooks[0].body.source`. */
  path: string;
  message: string;
  hint: string;
}

// Rule id (registry entry).
export const HOOK_BODY_WRITE_UNKNOWN_FIELD = 'hook-body-write-unknown-field';

/**
 * [#10653] The body did not parse, so its write set is whatever error recovery
 * left readable.
 *
 * Reported rather than skipped for the reason this rule exists at all: a
 * mistake must be visible where it is MADE. An unparseable body reached the
 * extractor, produced fewer matches, and came back as a hook with nothing to
 * report — the same silence the undeclared write itself has at run time, this
 * time wearing the checker's badge. `warning` because the whole rule is
 * advisory and never gates (the severity type admits nothing else).
 */
export const HOOK_BODY_SOURCE_UNPARSEABLE = 'hook-body-source-unparseable';

/**
 * [commit 192213f66] The write-axis twin of `flow-template-field-unprovisioned` (#8340):
 * the body writes a field {@link IMPLICIT_FIELDS} exempts, but on THIS target
 * the platform registered that anchor without provisioning storage for it.
 *
 * A separate id at `warning` severity rather than a reclassification of
 * {@link HOOK_BODY_WRITE_UNKNOWN_FIELD}, matching #8340's precedent exactly:
 * the existence verdict is unchanged (the name IS addressable), and what is
 * added is a second, independently suppressible finding on the path where the
 * existence check stays silent.
 */
export const HOOK_BODY_WRITE_UNPROVISIONED_ANCHOR = 'hook-body-write-unprovisioned-anchor';

// ─── The write-pattern ledger ───────────────────────────────────────────────
//
// Every syntactic write shape the extractor recognizes, declared as data. The
// reconciliation test (validate-hook-body-writes.test.ts) runs the extractor
// over each entry's example and asserts it yields EXACTLY the declared writes,
// each tagged with this entry's id — so "the docs say this pattern is covered
// but nothing extracts it" cannot happen (#3528), and the answer to "which
// writes does the lint see?" is this list, not the extractor's code.

/** One syntactic write shape the extractor recognizes. */
export interface HookBodyWritePattern {
  /** Stable pattern id, carried on every extracted write. */
  readonly id: string;
  /** Author-facing syntax summary (for docs/diagnostics, not matching). */
  readonly syntax: string;
  /** Reconciliation fixture: extracting `source` must yield exactly `writes`. */
  readonly example: {
    readonly source: string;
    readonly writes: ReadonlyArray<{ field: string; object?: string }>;
  };
}

export const HOOK_BODY_WRITE_PATTERNS: readonly HookBodyWritePattern[] = [
  {
    id: 'input-property-assign',
    syntax: "ctx.input.<field> = … | ctx.input['<field>'] ⟨op⟩= …",
    example: {
      // Compound (`+=`) and logical (`??=`) assignment operators write their
      // LHS exactly like `=` does — the example pins the whole operator range.
      source: "ctx.input.total = 0; ctx.input['status'] ??= 'open'; ctx.input.retries += 1;",
      writes: [{ field: 'total' }, { field: 'status' }, { field: 'retries' }],
    },
  },
  {
    id: 'input-object-assign',
    syntax: 'Object.assign(ctx.input, { <field>: … })',
    example: {
      source: "Object.assign(ctx.input, { total: 5, 'status': 'open', discount });",
      writes: [{ field: 'total' }, { field: 'status' }, { field: 'discount' }],
    },
  },
  {
    // ACTION-only shape (the hook sandbox context has no `ctx.record` at all).
    // Declared here because this ledger is the extractor's shape inventory, not
    // any one rule's; every consumer declares which shapes it consumes.
    id: 'record-property-assign',
    syntax: "ctx.record.<field> = … | ctx.record['<field>'] ⟨op⟩= …",
    example: {
      source: "ctx.record.stage = 'won'; ctx.record['amount'] += 1;",
      writes: [{ field: 'stage' }, { field: 'amount' }],
    },
  },
  {
    // [#16249] `.create({…})` was advertised here and mapped in
    // `API_WRITE_METHODS`, and it is WITHDRAWN — the syntax line is what an
    // author reads as "this is how you write it", and this spelling cannot run:
    // see the note on `API_WRITE_METHODS` below for the sandbox reading and the
    // build-time refusal that now backs it.
    id: 'api-crud-literal',
    // [#22212] The receiver is `ctx.api` OR a local bound to it — see
    // `collectCtxApiAliases` for exactly which bindings are followed.
    syntax:
      "ctx.api.object('<object>').insert({…}) | .update({…}) | .updateById(id, {…}) — " +
      'receiver `ctx.api`, or a never-reassigned local bound to it (`const api = ctx.api`, `const { api } = ctx`)',
    example: {
      // Real ObjectRepository signatures: the record payload is argument 0 for
      // insert/update and argument 1 for updateById. (`update(data)` — NOT
      // `update(id, data)`; the id travels inside the payload/options.) The
      // last two statements are the aliased receiver, in the spelling a body
      // lowered from a TypeScript handler carries.
      source:
        "await ctx.api.object('audit_log').insert({ event: 'won' }); " +
        "await ctx.api.object('crm_deal').updateById(id, { stage: 'won' }); " +
        'const api = ctx.api as HookApi | undefined; ' +
        "await api?.object('crm_task').update({ status: 'done' });",
      writes: [
        { field: 'event', object: 'audit_log' },
        { field: 'stage', object: 'crm_deal' },
        { field: 'status', object: 'crm_task' },
      ],
    },
  },
];

/** A ledger pattern a given rule does NOT consume, and why. */
export interface BodyWritePatternExclusion {
  /** The {@link HOOK_BODY_WRITE_PATTERNS} entry id being excluded. */
  readonly id: string;
  /** Why the shape does not mean the same thing on this rule's surface. */
  readonly reason: string;
}

/**
 * The ledger shapes THIS rule consumes.
 *
 * Declared rather than implied: before the ledger carried a shape the hook
 * surface does not have, every write with no `object` was necessarily a
 * `ctx.input` write, and the rule could branch on that alone. It no longer can
 * — a `record-property-assign` write also carries no object, and would have
 * been reported as "the hook writes 'stage' to its input", which is false.
 * Each consumer declaring its own subset is what stops the next added shape
 * from silently landing in a branch that was never written for it.
 */
export const HOOK_BODY_WRITE_PATTERN_IDS: readonly string[] = [
  'input-property-assign',
  'input-object-assign',
  'api-crud-literal',
];

/** Ledger shapes this rule leaves alone, each with its reason. */
export const HOOK_BODY_WRITE_EXCLUSIONS: readonly BodyWritePatternExclusion[] = [
  {
    id: 'record-property-assign',
    reason:
      'a hook sandbox context has no `ctx.record` at all — `buildSandboxContext` never sets it (a hook’s ' +
      'record IS `ctx.input`), so the expression throws at run time rather than silently no-op’ing. A loud ' +
      'failure the author sees on the first run is not this advisory rule’s business',
  },
];

const HOOK_APPLICABLE_IDS: ReadonlySet<string> = new Set(HOOK_BODY_WRITE_PATTERN_IDS);

/**
 * `ctx.api.object(name)` write methods → index of the record-payload argument.
 * Mirrors what a BODY's `ctx.api` actually installs — not the host
 * `ObjectRepository` class, which is a superset of it.
 *
 * Three absences, each measured, so the next reader can tell "excluded" from
 * "overlooked":
 *
 *   `upsert`, `updateMany`  no body can run either: the sandbox refuses the
 *             call, and `validate-body-unrunnable-writes.ts` refuses the body,
 *             so there is no payload to grade.
 *   `create`  [#16249] WITHDRAWN. The host `ObjectRepository` does alias
 *             `create(data)` to `insert(data)`, but this map grades L2
 *             (`language:'js'`) BODIES, which run in QuickJS, and `installCtx`
 *             (runtime/src/sandbox/quickjs-runner.ts) installs no `create`
 *             among the `ctx.api.object()` write leaves. The spec contract agrees and
 *             is the authority: `IScopedObjectRepository`
 *             (packages/spec/src/contracts/scoped-context.ts) declares `insert`
 *             and names `create` as measured-and-excluded. So a body's
 *             `.create()` is `TypeError: not a function` on its first run —
 *             grading its payload as a live write told an author the call was
 *             fine and the field was the only question, and staying silent when
 *             the field existed read as a clean bill of health for a call that
 *             cannot run. Since #16249 `objectstack build` refuses `.create(`
 *             at lowering (`FORBIDDEN_PATTERNS` in
 *             packages/cli/src/utils/extract-hook-body.ts), so the shape no
 *             longer reaches a `body.source` at all.
 *
 * ⛔ Re-adding `create` here without re-adding it to the sandbox AND to the
 * contract puts the ledger back in front of both — the defect #16249 names.
 * `validate-readonly-hook-writes.test.ts` pins the partition and reddens on it.
 */
const API_WRITE_METHODS: ReadonlyMap<string, number> = new Map([
  ['insert', 0],
  ['update', 0],
  ['updateById', 1],
]);

/**
 * Wrapper keys of the flat-input proxy (`installFlatInput` in
 * packages/objectql/src/hook-wrappers.ts). `ctx.input.data = …` replaces the
 * whole record payload and `id`/`options`/`ast` address the operation
 * envelope — none is a record-FIELD write, so none is ever flagged.
 */
const INPUT_ENVELOPE_KEYS: ReadonlySet<string> = new Set(['id', 'options', 'ast', 'data']);

/**
 * Columns always legitimately writable by automation without appearing in
 * `object.fields`: the package-shared registry-injected columns
 * (`system-fields.ts`, #4330) plus the UNION of its sibling rules' local
 * exemptions (`_id`/`name`/`space` from validate-translation-references,
 * `name`/`owner`/`record_type` from validate-flow-template-paths) — because
 * the cost asymmetry is the same everywhere: over-inclusion is at worst a
 * missed finding, under-inclusion is a false one.
 *
 * Exported for `validate-action-body-writes.ts` and
 * `validate-flow-node-writes.ts` (not re-exported from the package barrel). The
 * three rules are this same check on the three surfaces that write literal
 * field keys, so they must agree on what is implicitly writable — a second copy
 * of this extension would drift exactly the way the five hand-copied lists
 * #4330 collapsed did.
 *
 * ⛔ [commit 192213f66] This set is OBJECT-INDEPENDENT and therefore only half an answer.
 * It says a name COULD be implicitly writable somewhere; it cannot say whether
 * the platform actually provisioned storage for it on the object being written.
 * On an ADR-0015 `external` object the two diverge — the registered anchor has
 * no column behind it — so every consumer pairs this membership test with
 * {@link unprovisionedAnchorWriteVerdict}'s check rather than treating a
 * hit here as the end of the question. The pairing is why the union may stay
 * generous: over-inclusion here no longer buys silence on a federated object.
 */
export const IMPLICIT_FIELDS: ReadonlySet<string> = new Set([
  ...SYSTEM_FIELDS,
  '_id', 'name', 'space', 'owner', 'record_type',
]);

/**
 * [commit 192213f66] [#22161] The verdict every unprovisioned-anchor WRITE finding prints —
 * one wording across the three write surfaces (hook body, action body, flow
 * node): the shared one-clause {@link unprovisionedAnchorVerdict} from
 * `system-fields.ts`, then what it means for the write `write` names (`the
 * body's update(…) write`, `this update_record write`).
 *
 * Shared rather than re-typed for #8340's reason: the sentence is the finding's
 * evidentiary content, and a rule that re-words it drifts from its siblings and
 * from the runtime it reports. It is shared HERE rather than in
 * `system-fields.ts` because the consequence is specific to the write axis —
 * that module's own note reserves the per-site consequence to the site, and the
 * "site" for this family is the family, not any one of its three files.
 *
 * The consequence the finding used to spell out in full — the anchor rides the
 * registered schema PAST the write-path validator, and the remote database is
 * what rejects it — is the three ids' `os explain` text, written ONCE in
 * `rule-explanations.ts` (the paragraphs the three entries share), so the
 * three families cannot drift apart there either.
 *
 * ## Every clause of that explanation is measured, not inferred (commit 192213f66)
 *
 * The card that produced this rule asserted a structural resemblance to the
 * read-axis gap and explicitly declined to guess the runtime behaviour. Measured
 * end to end on a write-enabled (`external.allowWrites` + `external.writable`)
 * federated object bound to a real remote SQLite table:
 *
 *  - the engine's own write-path validator PASSES the anchor — it is in the
 *    registered schema, because `applySystemFields` injects it on a federated
 *    object exactly as on a local one;
 *  - a genuinely undeclared name in the same position is REFUSED upstream by
 *    that validator (`INVALID_FIELD`), on insert and on update alike, and never
 *    reaches a driver at all;
 *  - so the injected anchor is the ONLY payload key that reaches the remote
 *    database raw, where SQLite answers `SQLITE_ERROR: table … has no column
 *    named owner_id` — an untyped driver error (no ADR-0112 `code`/`status`)
 *    that aborts the WHOLE statement, taking the correctly named fields of the
 *    same payload with it. On a schemaless remote the key is persisted instead.
 *
 * That is the #4271 driver split, reached through the one door the platform's
 * own upstream refusal cannot close — which is why this is a finding and not a
 * duplicate of the unknown-field rule next to it.
 */
export function unprovisionedAnchorWriteVerdict(objectName: string, field: string, write: string): string {
  return `${unprovisionedAnchorVerdict(objectName, field)}, so ${write} can never land`;
}

/**
 * [#22161] The refusal clause every undeclared-field WRITE finding ends on —
 * one wording across the three write surfaces (hook body, action body, flow
 * node), because all three are refused by the same door: the engine's
 * declared-field door, `INVALID_FIELD` / 400. Why that door answers, and what
 * it takes down with it, is the three ids' `os explain` text
 * (`rule-explanations.ts`, written once there and shared by the three entries).
 */
export const UNDECLARED_FIELD_WRITE_REFUSAL = 'so the write is refused (INVALID_FIELD / 400)';

/**
 * [#22161] The verdict an undeclared `ctx.api` write prints on BOTH body
 * surfaces — this rule's and `validate-action-body-writes.ts`' — which judge the
 * identical `api-crud-literal` shape, so one function spells it for both.
 */
export function undeclaredApiWriteVerdict(objectName: string, method: string, field: string): string {
  return (
    `body calls ctx.api.object('${objectName}').${method}(…) writing undeclared field '${field}', ` +
    UNDECLARED_FIELD_WRITE_REFUSAL
  );
}

/**
 * [#10653] [#22161] The verdict an unparseable L2 body prints on BOTH body
 * surfaces (`hook-body-source-unparseable`, `action-body-source-unparseable`):
 * the same extractor, the same parse, so one sentence. What a partially
 * recovered tree means for the checks is their shared `os explain` text.
 */
export function bodyParseFailureVerdict(failure: SourceParseFailure): string {
  return `L2 body did not parse (${describeParseFailure(failure)}), so writes in its unread part go unchecked`;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * [#16546] `path` + message suffix for a hook write-set finding — the
 * location half shared by BOTH hook write-set rules
 * (`validateHookBodyWrites` here and `validateReadonlyHookWrites`), so `os
 * build` and `os lint` — which feed this registry the same
 * `ctx.loweredHookRefs` for the same hook (`AuthoringRuleContext`,
 * `@objectstack/lint`) — cannot report it two ways. That parity is #16095's
 * own rule restated one layer down: one implementation, not two call sites
 * that happen to agree today.
 *
 * `hooks[i].body.source` is a key this stack's `body` did not come from the
 * author for whenever `lowerCallables` minted it from an inline `handler`
 * function (`hook.handler` is then the ref string it registered that
 * function under, named in `ctx.loweredHookRefs`) — an author grepping their
 * source for `body.source` finds nothing. `hooks[i].handler` is: on a
 * lowered hook it is the STRING that replaced the function the author wrote,
 * literally the key `handler:` under which they wrote it. On a hook whose
 * `body` the author wrote directly (`ctx` absent, or the ref unmarked),
 * `hooks[i].body.source` remains the correct answer and is unchanged.
 */
export function hookBodyFindingLocation(
  hook: AnyRec,
  hookIndex: number,
  ctx: { loweredHookRefs?: ReadonlySet<string> } | undefined,
): { path: string; messageSuffix: string } {
  const loweredFromHandler = typeof hook.handler === 'string' && !!ctx?.loweredHookRefs?.has(hook.handler);
  return loweredFromHandler
    ? {
        path: `hooks[${hookIndex}].handler`,
        messageSuffix: ' (judged on the metadata body lowered from the inline handler)',
      }
    : { path: `hooks[${hookIndex}].body.source`, messageSuffix: '' };
}

/**
 * object name → its field names as the registry SERVES the object (both
 * `fields` authoring shapes).
 *
 * Exported for `validate-action-body-writes.ts` and
 * `validate-flow-node-writes.ts` (see {@link IMPLICIT_FIELDS} for why the
 * rules share rather than copy).
 *
 * [#30471] Read through the package's one extension fold
 * ({@link objectsAsServed}): a write naming a field a sibling package adds
 * through `objectExtensions` lands, as it does at runtime, and a field no body
 * declares or extends is still unknown. A tied field is a served name, so it
 * is kept: these rules ask whether the name exists, never its definition.
 * Whether the column is WRITABLE (`readonly`) is the readonly rules' question,
 * not this index's.
 *
 * Judgeability stays the declaration's ({@link judgeableFieldsOf}) for the
 * stack this is handed: an object that declares no field at all (external,
 * datasource-introspected) keeps an empty set even when an extension adds to
 * it, because the fields it does serve are still unknown here. The guard reads
 * the declaration from `stack.objects`, so a caller that hands it objects
 * already served (`{ objects: objectsAsServed(stack).objects }`, as the react
 * page rule does with the page rule's own index) bypasses it by construction.
 */
export function indexObjectFields(stack: AnyRec): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const namesOf = (obj: AnyRec | undefined): Set<string> => {
    const names = new Set<string>();
    for (const f of recordsOf(obj?.fields)) {
      if (typeof f.name === 'string' && f.name) names.add(f.name);
    }
    return names;
  };
  const declared = recordsOf(stack.objects);
  // `objectsAsServed` returns the declared objects in order, one per entry.
  objectsAsServed(stack).objects.forEach((obj, i) => {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) return;
    const own = namesOf(declared[i]);
    out.set(name, own.size > 0 ? namesOf(obj) : own);
  });
  return out;
}

/**
 * The declared field names of `objectName` — but ONLY when they are a sound
 * basis for judging "this name resolves to nothing". Otherwise `undefined`.
 *
 * Two different unknowns collapse to one answer on purpose, because every
 * caller in this family owes them the same silence:
 *
 *   • the object is not in this stack — another package declares it, and a
 *     field map we cannot see cannot be judged;
 *   • the object is here but declares NO fields at all — an external object or
 *     a datasource-introspected schema whose columns are resolved at runtime.
 *     Its field map is not empty, it is *unknown*, and an empty Set answers
 *     `has(anything) === false`, which reads as "no such field" for EVERY write
 *     to it. That is a false-positive generator, and a false positive kills an
 *     advisory lint (#4383).
 *
 * The distinction is unused today — no rule in the family wants to act on one
 * and not the other — so collapsing it here is what stops the guard from being
 * hand-copied per call site and forgotten at one of them, which is exactly how
 * it went missing from the hook and action rules while
 * `validate-searchable-fields` (skip #2) and `validate-flow-node-writes` both
 * had it. A future caller that genuinely needs to tell them apart should read
 * the index directly and say why.
 */
export function judgeableFieldsOf(
  index: ReadonlyMap<string, Set<string>>,
  objectName: string,
): Set<string> | undefined {
  const declared = index.get(objectName);
  if (!declared || declared.size === 0) return undefined;
  return declared;
}

/** One statically-extracted field write found in an L2 body. */
export interface ExtractedHookBodyWrite {
  /** Which {@link HOOK_BODY_WRITE_PATTERNS} entry matched. */
  patternId: string;
  /** Target object name; `undefined` = the hook's own target object(s). */
  object?: string;
  /** The `ctx.api` method for diagnostics (`insert`/`create`/`update`/`updateById`). */
  method?: string;
  field: string;
}

/** Everything one parse of an L2 body yields. */
export interface ExtractedHookBodyWriteSet {
  /** Every literal write the {@link HOOK_BODY_WRITE_PATTERNS} ledger declares. */
  writes: ExtractedHookBodyWrite[];
  /**
   * `ctx.record` is handed to something as a VALUE somewhere in the body — an
   * argument, an assignment RHS, a spread, a return — rather than only having
   * its properties read and written, or being truthiness/type tested.
   *
   * The action rule needs this to tell a dead snapshot write from a live one:
   * `ctx.record.stage = 'won'; await ctx.api.object('d').update(ctx.record)`
   * builds a payload and persists it, so the assignment is not a no-op. When
   * this is true, no record write in the body can be judged, and none is
   * reported. (One-level aliasing — `const r = ctx.record` — reads as an
   * escape too, which is the safe direction: it suppresses findings.)
   */
  ctxRecordEscapes: boolean;
  /**
   * [#10653] Set when the body did not parse, so `writes` is whatever error
   * recovery left readable rather than the body's actual write set.
   *
   * Absent means one of two things, and they are not the same: the body parsed,
   * or the cheap pre-filter above rejected it before any parse. The filter is a
   * raw-text scan for `ctx` / `Object`, and a body containing neither cannot
   * match any pattern however it parses — so a skipped parse claims nothing and
   * hides nothing.
   *
   * ## Whose fault an unparseable body is — asked, not assumed
   *
   * The body is parsed inside a synthesised parse enclosure (`async function
   * __body(ctx) { … }`), a function-body context like the runtime's own wrapper
   * (`hookBodyFunctionExpression` in `action-body-wrapper.ts`, which says why
   * the enclosure is not a second spelling of it). So a parse failure here could in
   * principle be the WRAPPER's fault rather than the author's, and blaming the
   * author for the checker's own bug is the failure this whole change is about.
   * It cannot be: the wrapper is a constant, and `validate-hook-body-writes.
   * test.ts` pins that it parses clean around an empty body and around every
   * example in the pattern ledger. Any diagnostic therefore comes from the
   * body — and its position is reported in the BODY's own coordinates (the
   * wrapper's line is subtracted, and the result is clamped so it can never
   * point at a line the author did not write).
   */
  parseFailure?: SourceParseFailure;
}

/**
 * Extract every literal field write the pattern ledger declares from an L2
 * body's source. Parse-only (the source is never executed), error-tolerant
 * (a body with syntax errors simply yields fewer matches), and lazy: the
 * TypeScript compiler is not loaded when no pattern can possibly match.
 *
 * Thin projection of {@link extractHookBodyWriteSet} — use that one when the
 * `ctx.record` liveness signal matters, so the body is parsed once, not twice.
 */
export function extractHookBodyWrites(source: string): ExtractedHookBodyWrite[] {
  return extractHookBodyWriteSet(source).writes;
}

/** {@link extractHookBodyWrites} plus the `ctx.record` liveness signal, one parse. */
export function extractHookBodyWriteSet(source: string): ExtractedHookBodyWriteSet {
  // Every recognizable pattern begins at a `ctx` or `Object` identifier — a
  // body containing neither cannot match, and must not pay the compiler load.
  if (!/\bctx\b/.test(source) && !/\bObject\b/.test(source)) {
    return { writes: [], ctxRecordEscapes: false };
  }

  const tsc = loadTypeScript();
  // The runtime runs a hook body as the body of an async arrow
  // (`hookBodyFunctionExpression`) — a FUNCTION BODY, not a module. Parse it in
  // a function-body context so bare `return` / `await` mean what they mean at
  // run time.
  //
  // [#10653] Checked: this call cannot throw, so an unparseable body used to
  // reach the walk below as a partially recovered tree and come back as "fewer
  // matches" — indistinguishable from a body that genuinely writes nothing. The
  // walk is unchanged; the verdict on the parse now rides out with the set.
  // The wrapper adds exactly one line ahead of the author's source, which
  // `synthesizedLinesBefore` takes back off the reported position.
  const { sourceFile: sf, failure: parseFailure } = createSourceFileChecked(
    tsc,
    'hook-body.ts',
    `async function __body(ctx) {\n${source}\n}`,
    {
      target: tsc.ScriptTarget.Latest,
      setParentNodes: false,
      scriptKind: tsc.ScriptKind.TS,
      synthesizedLinesBefore: 1,
    },
  );

  const writes: ExtractedHookBodyWrite[] = [];
  /** Every `ctx.record` reference, and the subset that is only an access base. */
  const recordRefs: ts.Node[] = [];
  const consumedRecordRefs = new Set<ts.Node>();

  /** `node` is exactly `ctx.<prop>`. */
  const isCtxDot = (node: ts.Node, prop: string): boolean =>
    tsc.isPropertyAccessExpression(node) &&
    tsc.isIdentifier(node.expression) &&
    node.expression.text === 'ctx' &&
    node.name.text === prop;

  // [#22212] The `api-crud-literal` receiver: `ctx.api` itself, or a local the
  // body bound to it ({@link collectCtxApiAliases}). Type-only and non-null
  // wrappers are see-through on both — `(ctx.api as HookApi)!` is `ctx.api` at
  // run time, and a body lowered from a TypeScript handler may carry either.
  const apiAliases = collectCtxApiAliases(tsc, sf);
  const isCtxApiReceiver = (node: ts.Node): boolean => {
    const bare = unwrapTypeOnly(tsc, node);
    if (isCtxDot(bare, 'api')) return true;
    if (!tsc.isIdentifier(bare)) return false;
    const scope = apiAliases.get(bare.text);
    return scope !== undefined && bare.pos >= scope.pos && bare.end <= scope.end;
  };

  /** The literal field name of an LHS rooted at `ctx.<prop>`, if any. */
  const fieldOfCtxLhs = (lhs: ts.Expression, prop: string): string | undefined => {
    if (tsc.isPropertyAccessExpression(lhs) && tsc.isIdentifier(lhs.name) && isCtxDot(lhs.expression, prop)) {
      return lhs.name.text;
    }
    if (tsc.isElementAccessExpression(lhs) && isCtxDot(lhs.expression, prop)) {
      const arg = lhs.argumentExpression;
      if (tsc.isStringLiteral(arg) || tsc.isNoSubstitutionTemplateLiteral(arg)) return arg.text;
    }
    return undefined; // computed key / nested path — statically opaque
  };

  /** Literal keys of an object-literal expression (spreads/computed skipped). */
  const literalObjectKeys = (node: ts.Expression): string[] => {
    if (!tsc.isObjectLiteralExpression(node)) return [];
    const keys: string[] = [];
    for (const p of node.properties) {
      if (tsc.isPropertyAssignment(p)) {
        if (tsc.isIdentifier(p.name) || tsc.isStringLiteral(p.name)) keys.push(p.name.text);
      } else if (tsc.isShorthandPropertyAssignment(p)) {
        keys.push(p.name.text);
      }
      // spread / computed / method members are statically opaque — skipped
    }
    return keys;
  };

  const visit = (node: ts.Node): void => {
    // Pattern: input-property-assign. FirstAssignment..LastAssignment spans
    // `=` and every compound/logical assignment operator (`+=`, `??=`, …) —
    // each writes its LHS.
    if (
      tsc.isBinaryExpression(node) &&
      node.operatorToken.kind >= tsc.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= tsc.SyntaxKind.LastAssignment
    ) {
      const inputField = fieldOfCtxLhs(node.left, 'input');
      if (inputField !== undefined && !INPUT_ENVELOPE_KEYS.has(inputField)) {
        writes.push({ patternId: 'input-property-assign', field: inputField });
      }
      // Pattern: record-property-assign. No envelope-key filter — `ctx.record`
      // is a plain snapshot of the record, not the flat-input proxy, so it
      // carries no operation envelope to exclude.
      const recordField = fieldOfCtxLhs(node.left, 'record');
      if (recordField !== undefined) {
        writes.push({ patternId: 'record-property-assign', field: recordField });
      }
    }

    // `ctx.record` liveness, for the rule that judges whether a record write
    // can possibly matter. A reference is CONSUMED when the position it sits in
    // cannot hand the object to anything that might persist it; every other
    // position — an argument, an assignment RHS, a spread, a return — can.
    //
    //   1. the base of a property/element access: `ctx.record.id`,
    //      `ctx.record.x = 1`, `ctx.record['k']`;
    //   2. a truthiness or type test. `ctx.record && ctx.record.id` is the
    //      defensive idiom real action bodies are written with (the showcase's
    //      own `mark_done` opens with it), and reading a test as an escape
    //      would suppress the finding on most bodies that have one. A test
    //      reads the reference and yields a boolean — or, for `&&`/`||`/`??`,
    //      yields the LEFT operand only when it is falsy, which is null or
    //      undefined and persists nothing either way. Only the left operand is
    //      a test: `x || ctx.record` really does evaluate to the object.
    if (tsc.isPropertyAccessExpression(node) || tsc.isElementAccessExpression(node)) {
      if (isCtxDot(node.expression, 'record')) consumedRecordRefs.add(node.expression);
    }
    if (tsc.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        (op === tsc.SyntaxKind.AmpersandAmpersandToken ||
          op === tsc.SyntaxKind.BarBarToken ||
          op === tsc.SyntaxKind.QuestionQuestionToken) &&
        isCtxDot(node.left, 'record')
      ) {
        consumedRecordRefs.add(node.left);
      }
    }
    if (tsc.isPrefixUnaryExpression(node) && node.operator === tsc.SyntaxKind.ExclamationToken) {
      if (isCtxDot(node.operand, 'record')) consumedRecordRefs.add(node.operand);
    }
    if (tsc.isTypeOfExpression(node) && isCtxDot(node.expression, 'record')) {
      consumedRecordRefs.add(node.expression);
    }
    if (
      (tsc.isIfStatement(node) || tsc.isWhileStatement(node) || tsc.isDoStatement(node)) &&
      isCtxDot(node.expression, 'record')
    ) {
      consumedRecordRefs.add(node.expression);
    }
    if (tsc.isConditionalExpression(node) && isCtxDot(node.condition, 'record')) {
      consumedRecordRefs.add(node.condition);
    }
    if (isCtxDot(node, 'record')) recordRefs.push(node);

    if (tsc.isCallExpression(node)) {
      const callee = node.expression;

      // Pattern: input-object-assign.
      if (
        tsc.isPropertyAccessExpression(callee) &&
        tsc.isIdentifier(callee.expression) &&
        callee.expression.text === 'Object' &&
        callee.name.text === 'assign' &&
        node.arguments.length >= 2 &&
        isCtxDot(node.arguments[0], 'input')
      ) {
        // Later Object.assign sources overwrite earlier ones but never remove
        // a key, so every literal key is genuinely written regardless of the
        // non-literal arguments around it.
        for (const arg of node.arguments.slice(1)) {
          for (const field of literalObjectKeys(arg)) {
            if (!INPUT_ENVELOPE_KEYS.has(field)) {
              writes.push({ patternId: 'input-object-assign', field });
            }
          }
        }
      }

      // Pattern: api-crud-literal — ctx.api.object('<lit>').<method>(payload…),
      // the receiver spelled `ctx.api` or a local bound to it (#22212). An
      // optional chain (`api?.object(…)`) is the same node kinds, so it matches
      // here without a branch of its own.
      if (tsc.isPropertyAccessExpression(callee) && tsc.isIdentifier(callee.name)) {
        const payloadIndex = API_WRITE_METHODS.get(callee.name.text);
        const recv = callee.expression;
        if (
          payloadIndex !== undefined &&
          tsc.isCallExpression(recv) &&
          tsc.isPropertyAccessExpression(recv.expression) &&
          recv.expression.name.text === 'object' &&
          isCtxApiReceiver(recv.expression.expression) &&
          recv.arguments.length === 1
        ) {
          const objArg = recv.arguments[0];
          const objectName =
            tsc.isStringLiteral(objArg) || tsc.isNoSubstitutionTemplateLiteral(objArg)
              ? objArg.text
              : undefined; // dynamic object name — statically opaque
          const payload = node.arguments[payloadIndex];
          if (objectName && payload !== undefined) {
            for (const field of literalObjectKeys(payload)) {
              writes.push({
                patternId: 'api-crud-literal',
                object: objectName,
                method: callee.name.text,
                field,
              });
            }
          }
        }
      }
    }

    tsc.forEachChild(node, visit);
  };
  visit(sf);
  return {
    writes,
    ctxRecordEscapes: recordRefs.some((ref) => !consumedRecordRefs.has(ref)),
    ...(parseFailure ? { parseFailure } : {}),
  };
}

/**
 * `node` with every wrapper that changes nothing at run time peeled off:
 * parentheses, `as T`, `<T>x`, `x satisfies T` and the non-null `x!`. A body
 * lowered from a TypeScript handler can carry any of them around `ctx.api`.
 */
export function unwrapTypeOnly(tsc: typeof ts, node: ts.Node): ts.Node {
  let cur = node;
  for (;;) {
    if (
      tsc.isParenthesizedExpression(cur) ||
      tsc.isAsExpression(cur) ||
      tsc.isTypeAssertionExpression(cur) ||
      tsc.isSatisfiesExpression(cur) ||
      tsc.isNonNullExpression(cur)
    ) {
      cur = cur.expression;
      continue;
    }
    return cur;
  }
}

/** Source span a local binding is visible in (its declaring block or function). */
interface BindingScope {
  pos: number;
  end: number;
}

/**
 * [#22212] The local names a body binds to `ctx.api`, each with the span it is
 * visible in — the receivers `api-crud-literal` follows besides `ctx.api`.
 *
 * Measured reach, which is why this is not the "no data-flow analysis" miss the
 * module header accepts for `ctx.input`: an app whose conventions mandate
 * `const api = ctx.api as HookApi | undefined` (25 declarations, 73
 * `api.object(` writes and ZERO direct `ctx.api.object(` calls in the reporting
 * app) had every hook write invisible to both hook write-set rules, while the
 * byte-identical statement spelled `ctx.api.object(…)` fired both.
 *
 * Followed — one level, and only where the binding needs no flow analysis:
 *
 *   • `const|let|var <name> = ctx.api` — through the type-only wrappers of
 *     {@link unwrapTypeOnly} (`as HookApi | undefined`, `ctx.api!`, parens);
 *   • `const { api } = ctx` and `const { api: <name> } = ctx` — the same
 *     binding spelled as a destructure (no default, no rest).
 *
 * Opaque, deliberately — the name then means "not provably `ctx.api`", and a
 * write through it is skipped exactly like a dynamic object name:
 *
 *   • the name is declared MORE THAN ONCE anywhere in the body (a nested
 *     function's parameter, a block-local `const`, a catch binding …). Without
 *     a scope analysis a second declaration can shadow the alias at any use
 *     site, so the alias is dropped outright rather than resolved;
 *   • the name is ever an assignment target (`=`, a compound or logical
 *     assignment, `++`/`--`, a destructuring assignment, a `for…in/of` head);
 *   • the initializer is anything but `ctx.api` (`ctx.api ?? x`, `cond ? ctx.api
 *     : x`, `ctx.api.sudo()` — the elevated channel stays invisible, as the
 *     readonly rule requires);
 *   • an alias of an alias (`const b = api`).
 *
 * A reference outside the declaring block (or function, for `var`) is not
 * the alias either — with one declaration of the name in the whole body it can
 * only be a free identifier there, which throws rather than writes.
 */
function collectCtxApiAliases(tsc: typeof ts, sf: ts.SourceFile): Map<string, BindingScope> {
  const declarations = new Map<string, number>();
  const assigned = new Set<string>();
  const candidates = new Map<string, BindingScope>();
  const blockScopes: ts.Node[] = [];
  const functionScopes: ts.Node[] = [];

  const declare = (name: ts.BindingName): void => {
    if (tsc.isIdentifier(name)) {
      declarations.set(name.text, (declarations.get(name.text) ?? 0) + 1);
      return;
    }
    for (const element of name.elements) {
      if (!tsc.isOmittedExpression(element)) declare(element.name);
    }
  };
  // Over-approximates on a destructuring target (every identifier under it is
  // marked) — the safe direction: a marked name only stops being an alias.
  const markAssigned = (target: ts.Node): void => {
    const bare = unwrapTypeOnly(tsc, target);
    if (tsc.isIdentifier(bare)) {
      assigned.add(bare.text);
      return;
    }
    const collect = (n: ts.Node): void => {
      if (tsc.isIdentifier(n)) assigned.add(n.text);
      tsc.forEachChild(n, collect);
    };
    collect(bare);
  };
  const isCtx = (node: ts.Node): boolean => {
    const bare = unwrapTypeOnly(tsc, node);
    return tsc.isIdentifier(bare) && bare.text === 'ctx';
  };
  const isCtxApi = (node: ts.Node): boolean => {
    const bare = unwrapTypeOnly(tsc, node);
    return tsc.isPropertyAccessExpression(bare) && isCtx(bare.expression) && bare.name.text === 'api';
  };

  const walk = (node: ts.Node): void => {
    const opensBlock =
      tsc.isSourceFile(node) ||
      tsc.isBlock(node) ||
      tsc.isCaseBlock(node) ||
      tsc.isForStatement(node) ||
      tsc.isForInStatement(node) ||
      tsc.isForOfStatement(node);
    const opensFunction = tsc.isFunctionLike(node);
    if (opensBlock) blockScopes.push(node);
    if (opensFunction) functionScopes.push(node);

    if (tsc.isVariableDeclarationList(node)) {
      const blockScoped = (node.flags & (tsc.NodeFlags.Let | tsc.NodeFlags.Const)) !== 0;
      const scopeNode = blockScoped
        ? blockScopes[blockScopes.length - 1]
        : (functionScopes[functionScopes.length - 1] ?? sf);
      const scope = { pos: scopeNode.pos, end: scopeNode.end };
      for (const decl of node.declarations) {
        declare(decl.name);
        if (!decl.initializer) continue;
        if (tsc.isIdentifier(decl.name) && isCtxApi(decl.initializer)) {
          candidates.set(decl.name.text, scope);
        } else if (tsc.isObjectBindingPattern(decl.name) && isCtx(decl.initializer)) {
          for (const element of decl.name.elements) {
            if (element.dotDotDotToken || element.initializer || !tsc.isIdentifier(element.name)) continue;
            const key = element.propertyName ?? element.name;
            const keyText = tsc.isIdentifier(key) || tsc.isStringLiteral(key) ? key.text : undefined;
            if (keyText === 'api') candidates.set(element.name.text, scope);
          }
        }
      }
    } else if (tsc.isCatchClause(node) && node.variableDeclaration) {
      declare(node.variableDeclaration.name);
    } else if (tsc.isParameter(node)) {
      declare(node.name);
    } else if (
      (tsc.isFunctionDeclaration(node) ||
        tsc.isFunctionExpression(node) ||
        tsc.isClassDeclaration(node) ||
        tsc.isClassExpression(node)) &&
      node.name
    ) {
      declare(node.name);
    }

    if (
      tsc.isBinaryExpression(node) &&
      node.operatorToken.kind >= tsc.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= tsc.SyntaxKind.LastAssignment
    ) {
      markAssigned(node.left);
    } else if (
      (tsc.isPrefixUnaryExpression(node) || tsc.isPostfixUnaryExpression(node)) &&
      (node.operator === tsc.SyntaxKind.PlusPlusToken || node.operator === tsc.SyntaxKind.MinusMinusToken)
    ) {
      markAssigned(node.operand);
    } else if (
      (tsc.isForInStatement(node) || tsc.isForOfStatement(node)) &&
      !tsc.isVariableDeclarationList(node.initializer)
    ) {
      markAssigned(node.initializer);
    }

    tsc.forEachChild(node, walk);
    if (opensFunction) functionScopes.pop();
    if (opensBlock) blockScopes.pop();
  };
  walk(sf);

  const aliases = new Map<string, BindingScope>();
  for (const [name, scope] of candidates) {
    if (name === 'ctx' || declarations.get(name) !== 1 || assigned.has(name)) continue;
    aliases.set(name, scope);
  }
  return aliases;
}

/**
 * Validate L2 hook-body writes against target-object field declarations.
 * Pure `(stack) => Finding[]` (ADR-0019); safe on pre- or post-parse stacks.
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
export function validateHookBodyWrites(
  stack: AnyRec,
  ctx?: { loweredHookRefs?: ReadonlySet<string> },
): HookBodyWriteFinding[] {
  const findings: HookBodyWriteFinding[] = [];
  const hooks = recordsOf(stack.hooks);
  if (hooks.length === 0) return findings;

  // Built lazily: a stack whose hooks are all L1/handler-based never pays it.
  let objectFields: Map<string, Set<string>> | null = null;
  // [commit 192213f66] `objectName -> its unprovisioned injected anchors`. Empty for every
  // ordinary stack (only an ADR-0015 `external` object contributes an entry), so
  // the lookup below doubles as the "nothing to say here" fast path.
  let anchors: ReadonlyMap<string, ReadonlySet<string>> | null = null;

  hooks.forEach((hook, hookIndex) => {
    const body = hook.body;
    if (!isRec(body) || body.language !== 'js') return;
    const source = body.source;
    if (typeof source !== 'string' || source.trim() === '') return;

    // [#10653] The SET, not the thin projection: the parse verdict rides with it,
    // and it must be read BEFORE the `writes.length === 0` return below — an
    // unparseable body is the one case where an empty write set means "not
    // read" rather than "nothing written".
    const extracted = extractHookBodyWriteSet(source);
    const hookName = typeof hook.name === 'string' && hook.name ? hook.name : `#${hookIndex}`;
    const loc = hookBodyFindingLocation(hook, hookIndex, ctx);
    if (extracted.parseFailure) {
      findings.push({
        severity: 'warning',
        rule: HOOK_BODY_SOURCE_UNPARSEABLE,
        where: `hook "${hookName}" › body`,
        path: loc.path,
        // [#22161] One verdict sentence; what a partially recovered tree means
        // for the checks is `os explain hook-body-source-unparseable`.
        message: `${bodyParseFailureVerdict(extracted.parseFailure)}${loc.messageSuffix}`,
        hint: PARSE_FAILURE_FIX,
      });
    }

    const writes = extracted.writes.filter((w) => HOOK_APPLICABLE_IDS.has(w.patternId));
    if (writes.length === 0) return;

    objectFields ??= indexObjectFields(stack);
    anchors ??= indexUnprovisionedAnchors(stack);

    // The hook's own target set, for `ctx.input` writes. A wildcard target has
    // no single object to check against; a target whose fields cannot be judged
    // ({@link judgeableFieldsOf} — cross-package, or declaring no fields at all)
    // gives nothing to resolve against — either way `ctx.input` writes are
    // skipped, not guessed.
    const targets = (Array.isArray(hook.object) ? hook.object : [hook.object]).filter(
      (o): o is string => typeof o === 'string' && o.trim() !== '',
    );
    const targetSets = targets.map((t) => judgeableFieldsOf(objectFields!, t));
    // ALL targets must be judgeable, not just one: the finding below fires only
    // when a field is missing from EVERY target, and an unjudgeable target is
    // one the field might well exist on. One opaque target therefore makes the
    // whole "missing everywhere" claim unsound, not merely narrower (#4383).
    const inputJudgeable =
      targets.length > 0 && !targets.includes('*') && targetSets.every((s) => s !== undefined);

    const where = `hook "${hookName}" › body`;
    const path = loc.path;
    const reported = new Set<string>();

    for (const w of writes) {
      const dedupeKey = `${w.object ?? ''}\u0000${w.field}`;
      if (reported.has(dedupeKey)) continue;

      if (w.object === undefined) {
        // ctx.input write → the hook's own object(s). Flag only a field
        // missing on EVERY named target (a multi-target body may branch per
        // object, so a partial miss is not statically wrong).
        if (!inputJudgeable) continue;
        if (IMPLICIT_FIELDS.has(w.field)) {
          // [commit 192213f66] The membership test above answered "addressable somewhere",
          // not "provisioned HERE". Ask the second question before going silent.
          //
          // EVERY target must be unprovisioned, mirroring the everywhere-miss
          // rule this branch already applies to the existence finding: a
          // multi-target body may branch per object (`if (ctx.object === …)`),
          // so an anchor that is real on one target is a legitimate write there
          // and the claim "this can never land" would be false.
          if (!targets.every((t) => anchors!.get(t)?.has(w.field))) continue;
          reported.add(dedupeKey);
          const anchorObj = targets.length === 1 ? targets[0] : targets.join(', ');
          findings.push({
            severity: 'warning',
            rule: HOOK_BODY_WRITE_UNPROVISIONED_ANCHOR,
            where,
            path,
            message:
              unprovisionedAnchorWriteVerdict(anchorObj, w.field, `the body's write to its input`) +
              loc.messageSuffix,
            hint: unprovisionedAnchorFix(anchorObj, w.field),
          });
          continue;
        }
        if (targetSets.some((s) => s!.has(w.field))) continue;

        reported.add(dedupeKey);
        const objDesc =
          targets.length === 1
            ? `object '${targets[0]}'`
            : `none of its target objects (${targets.join(', ')})`;
        const declares = targets.length === 1 ? 'declares no such field' : 'declare that field';
        findings.push({
          severity: 'warning',
          rule: HOOK_BODY_WRITE_UNKNOWN_FIELD,
          where,
          path,
          message:
            // The post-hook declared-field door (commit b003cf2e8) is what refuses it; the
            // id stays in this comment rather than in the string, which reaches
            // authors and operators who cannot resolve a tracker number. [#22161]
            // How the value reaches that door is `os explain hook-body-write-unknown-field`.
            `body writes '${w.field}' to its input, but ${objDesc} ${declares}, ` +
            UNDECLARED_FIELD_WRITE_REFUSAL +
            loc.messageSuffix,
          hint: fixHint(w.field, unionCandidates(targetSets)),
        });
      } else {
        // ctx.api write → the named object.
        const known = judgeableFieldsOf(objectFields!, w.object);
        if (!known) continue; // cross-package, or no declared fields — cannot judge
        // An AUTHOR-declared column wins outright: on a federated object it maps
        // a remote column the author vouches for (#7859's direction), so it is
        // never an unprovisioned anchor and never either finding.
        if (known.has(w.field)) continue;
        if (IMPLICIT_FIELDS.has(w.field)) {
          if (!anchors!.get(w.object)?.has(w.field)) continue;
          reported.add(dedupeKey);
          findings.push({
            severity: 'warning',
            rule: HOOK_BODY_WRITE_UNPROVISIONED_ANCHOR,
            where,
            path,
            message:
              unprovisionedAnchorWriteVerdict(w.object, w.field, `the body's ${w.method ?? 'update'}(…) write`) +
              loc.messageSuffix,
            hint: unprovisionedAnchorFix(w.object, w.field),
          });
          continue;
        }

        reported.add(dedupeKey);
        findings.push({
          severity: 'warning',
          rule: HOOK_BODY_WRITE_UNKNOWN_FIELD,
          where,
          path,
          // [#13858] ctx.api is a ScopedContext over the running engine
          // (`ObjectQL.buildHookApi`), so this payload is CALLER-supplied and
          // the declared-field door (#8682 insert, #8738 update) is what
          // refuses it. Measured on both families; the ids stay in comments
          // rather than in the string, which reaches authors and operators
          // who cannot resolve a tracker number. [#22161] That reasoning is
          // `os explain hook-body-write-unknown-field`; the verdict names the
          // refusal.
          message: undeclaredApiWriteVerdict(w.object, w.method ?? 'update', w.field) + loc.messageSuffix,
          hint: fixHint(w.field, [...known]),
        });
      }
    }
  });

  return findings;
}

/** Every field name declared across the (all-known) target sets, deduplicated. */
function unionCandidates(targetSets: ReadonlyArray<Set<string> | undefined>): string[] {
  const out = new Set<string>();
  for (const s of targetSets) for (const f of s ?? []) out.add(f);
  return [...out];
}

/** Did-you-mean (declared + system columns as candidates) plus the fix. */
function fixHint(field: string, declared: string[]): string {
  const suggestion = formatSuggestion(findClosestMatches(field, [...declared, ...IMPLICIT_FIELDS]));
  // [#22161] One remedy line; which write shapes are checked, and that the
  // warning never blocks a build, are `os explain hook-body-write-unknown-field`.
  return `${suggestion ? `${suggestion} ` : ''}Fix the field name, or declare '${field}' on the object`;
}
