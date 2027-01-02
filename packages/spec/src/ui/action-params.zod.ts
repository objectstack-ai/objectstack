// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The action DISPATCH contract: what the platform validates on the way in, and
 * what it hands the handler on the way out.
 *
 * Two halves, one surface. **Inbound** — action-param VALUE validation
 * (ADR-0104 D2), below. **Outbound** — the runtime context an action body /
 * handler receives: {@link ActionSessionSchema} (the `ctx.session` contract,
 * #5697), {@link ActionEngineFacade}, {@link ActionHandlerContext} and
 * {@link ActionHandler}.
 *
 * ## Inbound — action-param VALUE validation (ADR-0104 D2)
 *
 * An action's declared `params[]` is a complete value contract — `type`,
 * `required`, `multiple`, `options`, `reference` — but before this it only
 * informed the client dialog: the server passed `reqBody.params` straight to
 * the handler, unvalidated (`http-dispatcher.ts`). This module is the pure
 * contract that lets the REST and MCP dispatch paths enforce that declaration
 * BEFORE the handler runs, reusing the D1 field value-shape contract
 * (`valueSchemaFor`).
 *
 * Purity: schema derivation only (Prime Directive #2). Field-backed params are
 * resolved to their effective value-shape inputs by the CALLER (the runtime,
 * which holds the object metadata registry); this module validates the already
 * resolved descriptors.
 */

import { z } from 'zod';

import {
  FILE_REFERENCE_TYPES,
  REFERENCE_VALUE_TYPES,
  valueSchemaFor,
} from '../data/field-value.zod';
import type { EngineQueryOptions } from '../data/data-engine.zod';
import type { FieldErrorCode } from '../api/errors.zod';
import { lazySchema } from '../shared/lazy-schema';

/**
 * A declared action param resolved to its effective value-shape inputs. A
 * field-backed param (`{ field: 'x' }`) is resolved by the caller through the
 * referenced object field (type/multiple/options/required inherited); an
 * inline param carries them directly.
 */
export interface ResolvedActionParam {
  /** Request-body key (inline `name`, or the resolved field name). */
  name: string;
  /** Effective field type; when unknown the value shape is left open. */
  type?: string;
  /** Array-valued when true (or an inherently-multi type). */
  multiple?: boolean;
  /** Whether a value must be present. */
  required?: boolean;
  /** Option set for select-like params (membership is enforced). */
  options?: Array<{ value: string | number } | string | number>;
  /**
   * What the param's `visibleWhen` / `requiredWhen` came to over the submitted
   * values, judged by the CALLER (`judgeActionParamConditions`,
   * `@objectstack/formula`: this package evaluates no CEL). `required` above
   * already holds the verdict; these say why, in the author's own words.
   */
  condition?: {
    /** The `visibleWhen` that is not true: the param is not asked for. */
    notAskedFor?: string;
    /** The `requiredWhen` that is true. */
    requiredBecause?: string;
    /** The `requiredWhen` that could not be evaluated, and the reason. */
    unjudged?: { source: string; reason: string };
  };
}

export interface ActionParamIssue {
  /** The offending param key. */
  param: string;
  /**
   * Which constraint the value violated, from the field-level catalog
   * (ADR-0114). Typed as `FieldErrorCode` rather than a local literal union so
   * an action param and a record field cannot drift into two vocabularies for
   * the same three conditions — `required` and `invalid_shape` were already
   * shared verbatim before the catalog existed.
   *
   * `unknown_param` folded into `unknown_field` (ADR-0114 D2): the `param` key
   * beside it already says what was addressed, so the code did not need to.
   */
  code: FieldErrorCode;
  message: string;
}

/**
 * Keys the dispatcher merges into the params bag itself (never authored by the
 * caller) — always permitted, never flagged as unknown.
 *
 * `_selectedIds` is injected by the renderer's aggregate bulk dispatch
 * (objectui#3139): a `bulkActionDefs` entry with `execution: 'aggregate'`
 * calls the action ONCE for the whole selection, carrying every selected
 * record id in this key so the handler can produce a single aggregate
 * artifact (zip of QR codes, merged PDF…). Server handlers read it from
 * `ctx.params._selectedIds`; it is never authored as a declared param.
 *
 * Rejecting a caller's near-miss spelling of one of these (`selectedIds` for
 * `_selectedIds`) names the built-in in the rejection message — see
 * {@link BUILTIN_PARAM_ORIGINS}.
 */
export const ACTION_PARAM_BUILTIN_KEYS: readonly string[] = ['recordId', 'objectName', '_selectedIds'];

/**
 * Where each built-in key actually comes from, one true sentence each — the
 * tail of the near-miss hint below, NOT a second contract. Message copy only:
 * nothing reads it to decide anything.
 *
 * Per-key rather than one generic sentence because the three built-ins have
 * three different producers, and a hint that explains the wrong one is worse
 * than no hint: `recordId` / `objectName` are merged in server-side by the
 * dispatcher (`params: { ...reqParams, recordId, objectName }` —
 * `runtime/src/domains/actions.ts` and `action-execution.ts`'s
 * `invokeBusinessAction`), while `_selectedIds` arrives from the CLIENT, in
 * the request's own `params`, put there by the renderer's aggregate bulk
 * dispatch. Telling a caller to "send `params.recordId`" would be actively
 * wrong — the dispatcher's spread overwrites whatever the bag carried under
 * that key, with `undefined` when the route and body carry no record id.
 *
 * A key reached through a custom `builtinKeys` override has no entry and gets
 * {@link GENERIC_BUILTIN_ORIGIN}, which is true of every member of that set by
 * the option's own definition (keys the dispatcher merges in, never authored).
 */
const BUILTIN_PARAM_ORIGINS: ReadonlyMap<string, string> = new Map([
  ['recordId', 'the dispatcher merges it in from the record-scoped route (or the request body\'s top-level `recordId`), and a handler reads `ctx.params.recordId`.'],
  ['objectName', 'the dispatcher merges in the name of the object the action dispatched on, and a handler reads `ctx.params.objectName`.'],
  ['_selectedIds', 'an aggregate bulk dispatch (`execution: \'aggregate\'`) injects every selected record id under it, and a handler reads `ctx.params._selectedIds`.'],
]);

/** Fallback origin sentence for a built-in supplied via `opts.builtinKeys`. */
const GENERIC_BUILTIN_ORIGIN = 'the dispatcher supplies it.';

/**
 * Whether a value counts as PRESENT for action-param purposes — the one
 * definition of "there is a value here to check".
 *
 * Exported because the AUTHORING gate on `ActionParamSchema.defaultValue`
 * (#6970) must skip exactly what this dispatch path skips. An authored default
 * of `null` or `''` never reaches {@link valueSchemaFor} at submit — it is
 * treated as no value, and `required` decides the outcome — so a parse-time
 * check that rejected `''` for not being an ISO instant would be a SECOND rule
 * set, stricter than the contract it claims to enforce. Sharing the predicate
 * makes that parity structural instead of remembered.
 */
export function isActionParamValuePresent(v: unknown): boolean {
  return v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '');
}

const isPresent = isActionParamValuePresent;

/**
 * Whether the bag carries something for a param that is not asked for. Wider
 * than `!isPresent` by the two values an untouched control holds: a switch that
 * is off and a list with nothing picked say nothing, so they are not refused.
 */
function carriesUnaskedValue(v: unknown): boolean {
  return isPresent(v) && v !== false && !(Array.isArray(v) && v.length === 0);
}

/**
 * The tail appended to an `unknown_field` message when the rejected key is one
 * leading underscore away from a built-in — `''` when it is not (an ordinary
 * typo keeps today's message, byte for byte).
 *
 * The rejection VERDICT is unchanged in both directions: the key is refused
 * before and after, and the accepted set does not move. What changes is that
 * "not declared on this action" no longer sends the reader down the one road
 * that cannot work — declaring the built-in as a param, which the platform
 * refuses by construction. #5568's reporter spent that road's full length on
 * `params.selectedIds` and concluded from the silence that REST had no legal
 * shape carrying a selection, when `params._selectedIds` was live the whole
 * time.
 *
 * Bidirectional, and exactly one byte wide: `selectedIds` → `_selectedIds`
 * and `_recordId` → `recordId`. Anything further away gets no hint, because a
 * guess that is merely nearby ("did you mean X?" for an unrelated key) trains
 * readers to ignore the line. Candidate order is fixed, so one rejected key
 * always yields one message (#5240).
 *
 * The `key.replace(...)` candidate collapses to `key` itself for a key with no
 * leading underscore. That can never produce a hint: the caller has already
 * skipped every key `allow` holds, so `allow.has(key)` is false here by the
 * loop's own guard — no identity check needed to exclude it.
 */
function builtinNearMissHint(key: string, allow: ReadonlySet<string>): string {
  const near = [`_${key}`, key.replace(/^_/, '')].find((candidate) => allow.has(candidate));
  if (!near) return '';
  const origin = BUILTIN_PARAM_ORIGINS.get(near) ?? GENERIC_BUILTIN_ORIGIN;
  return `. Did you mean the built-in "${near}"? Built-in params are never declared on an action — ${origin}`;
}

/** What a list param holds, for {@link kindToSend}. */
function listMembers(type: string): string {
  if (type === 'repeater') return 'objects';
  if (type === 'vector') return 'numbers';
  if (REFERENCE_VALUE_TYPES.has(type)) return 'record ids';
  if (FILE_REFERENCE_TYPES.has(type)) return 'file ids';
  return type === 'tags' ? 'strings' : 'option values';
}

/** Is `value` the text of a JSON list (`list: true`) or of a JSON object? */
function isJsonTextOf(list: boolean, value: unknown): boolean {
  if (typeof value !== 'string' || !value.trimStart().startsWith(list ? '[' : '{')) return false;
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * The tail appended to an `invalid_shape` message when the param takes a list
 * or an object and the value is another JSON type: which of the two to send,
 * and, when the value is a string that holds it, that the value itself is sent
 * and not its text. `''` for every other violation.
 *
 * Only the text: the verdict, the code and the detail in front of it stay
 * `valueSchemaFor`'s. The value is never parsed for the caller. An AI caller
 * that writes a list as JSON text reads here what to change.
 */
function kindToSend(type: string, schema: z.ZodType, issue: z.core.$ZodIssue | undefined, value: unknown): string {
  if (issue?.code !== 'invalid_type' || issue.path.length > 0) return '';
  const kind = schema.def.type;
  if (kind === 'array') {
    const itself = isJsonTextOf(true, value) ? ': the list itself, not its JSON text' : '';
    return `. Send a list of ${listMembers(type)}${itself}`;
  }
  if (kind === 'object' || kind === 'record') {
    const itself = isJsonTextOf(false, value) ? ': the object itself, not its JSON text' : '';
    return `. Send an object${type === 'location' ? ' with lat and lng' : ''}${itself}`;
  }
  return '';
}

/**
 * The detail of the issue for a `json` param whose value is the text of a list
 * or of an object, under `refuseJsonText`; `undefined` for any other value. The
 * wording is the list and object params' own ({@link kindToSend}).
 */
function jsonTextDetail(value: unknown): string | undefined {
  if (isJsonTextOf(true, value)) return 'Invalid input: expected array, received string. Send the list itself, not its JSON text';
  if (isJsonTextOf(false, value)) return 'Invalid input: expected object, received string. Send the object itself, not its JSON text';
  return undefined;
}

/**
 * Validate a params bag against an action's resolved param declarations.
 * Returns the list of issues (empty = conformant). Does NOT throw — this is a
 * pure check, and the disposition belongs to the caller: the dispatcher rejects
 * with a 400 by default (ADR-0104 D2, strict since 17.0), while an authoring or
 * preview surface may want to render the same issues without failing.
 *
 * Enforced: `required` presence, per-type value shape (via the D1
 * `valueSchemaFor`, so option membership / `multiple` arrays / reference-id
 * shape all ride the one contract), and unknown keys (not declared, not a
 * built-in). A param with no resolvable `type` leaves its value shape open.
 *
 * An unknown key one leading underscore away from a built-in is rejected
 * exactly as before and additionally NAMED with it — see
 * {@link builtinNearMissHint}. Message copy only; the accepted set is the
 * declared params plus `allow`, unchanged. A value of the wrong JSON type for a
 * param that takes a list or an object is told which to send, see
 * {@link kindToSend}: message copy too.
 *
 * A `json` param takes any JSON value, a string included. With `refuseJsonText`
 * a string that is the JSON text of a list or an object is refused there
 * (`invalid_shape`), saying to send the value itself; every other string stays
 * accepted. A door an agent drives sets it: an agent that writes a list as text
 * is told, instead of the action reading the text. The text is never parsed for
 * the caller.
 *
 * ## A param with a condition (objectstack#47671)
 *
 * The caller judges `visibleWhen` / `requiredWhen` and hands the verdict in
 * {@link ResolvedActionParam.condition}. A param that is not asked for takes no
 * value: one sent is refused (`invalid_value`) with the condition that decides
 * it, and nothing else about it is checked. A `requiredWhen` that could not be
 * evaluated refuses the call and names the param (`rule_violation`, ADR-0137
 * D2), whether or not a value was sent: there is no verdict to rest on.
 *
 * ## Several declarations of one name: required only when every one is
 *
 * An action may declare the same request key more than once, each declaration
 * shown under its own `visible` gate, because a param's `required` is a static
 * boolean: `sys_user.create_user` declares `email` optional while phone sign-in
 * is on and required while it is off (#28280). This check reads neither
 * `visible` nor `features`, so it cannot tell which declaration the caller saw.
 * It therefore treats the name as required only when EVERY declaration of it is
 * required, and judges the value shape by the FIRST declaration. The endpoint
 * behind the action still refuses a value it needs: Create User answers a blank
 * email with phone sign-in off with its own 400.
 */
export function validateActionParams(
  resolved: ResolvedActionParam[],
  bag: Record<string, unknown>,
  opts?: { builtinKeys?: readonly string[]; refuseJsonText?: boolean },
): ActionParamIssue[] {
  const issues: ActionParamIssue[] = [];
  const declared = new Map<string, ResolvedActionParam>();
  for (const p of resolved) {
    if (!p?.name) continue;
    const first = declared.get(p.name);
    declared.set(p.name, first ? { ...first, required: Boolean(first.required && p.required) } : p);
  }
  const allow = new Set<string>(opts?.builtinKeys ?? ACTION_PARAM_BUILTIN_KEYS);

  for (const p of declared.values()) {
    const value = bag[p.name];
    const { notAskedFor, requiredBecause, unjudged } = p.condition ?? {};
    if (notAskedFor !== undefined) {
      if (carriesUnaskedValue(value)) {
        issues.push({
          param: p.name,
          code: 'invalid_value',
          message: `Action param "${p.name}" is asked for only when \`${notAskedFor}\`, and the other params sent do not meet that. Leave it out, or change them`,
        });
      }
      continue;
    }
    if (unjudged) {
      issues.push({
        param: p.name,
        code: 'rule_violation',
        message: `Whether action param "${p.name}" is required could not be checked: its condition \`${unjudged.source}\` cannot be evaluated with these values (${unjudged.reason})`,
      });
    }
    if (!isPresent(value)) {
      if (p.required) {
        const because = requiredBecause !== undefined ? ` when \`${requiredBecause}\`` : '';
        issues.push({ param: p.name, code: 'required', message: `Action param "${p.name}" is required${because}` });
      }
      continue;
    }
    // `type ?? ''` → the value contract's open default for an unresolvable type
    // (field-backed param whose field is gone, or an inline param with no type).
    const schema = valueSchemaFor({ type: p.type ?? '', multiple: p.multiple, options: p.options }, 'stored');
    const result = schema.safeParse(value);
    const jsonText = opts?.refuseJsonText === true && p.type === 'json' ? jsonTextDetail(value) : undefined;
    if (!result.success || jsonText !== undefined) {
      const issue = result.error?.issues[0];
      const detail = jsonText ?? `${issue?.message ?? 'invalid value'}${kindToSend(p.type ?? '', schema, issue, value)}`;
      issues.push({
        param: p.name,
        code: 'invalid_shape',
        message: `Action param "${p.name}"${p.type ? ` (${p.type})` : ''}: ${detail}`,
      });
    }
  }

  for (const key of Object.keys(bag)) {
    if (declared.has(key) || allow.has(key)) continue;
    issues.push({
      param: key,
      code: 'unknown_field',
      message: `Unknown action param "${key}" — not declared on this action${builtinNearMissHint(key, allow)}`,
    });
  }

  return issues;
}

/**
 * The slim engine facade an action handler's `ctx.engine` exposes. TRUSTED —
 * context-less, RLS/FLS-bypassing by design (#2849); the boundary is enforced
 * at invoke time (`ai.exposed` + the ADR-0066 D4 capability gate), not here.
 *
 * Two members carry an argument contract the signature alone does not settle,
 * and both state it on the member: `find` takes the engine's own query
 * ENVELOPE — {@link EngineQueryOptions} minus its `context` key, the same type
 * `IDataEngine.find` takes with the one key this facade will not honour
 * subtracted (#15124, #19237) — and the bare-filter parameter shape #14175
 * chose is withdrawn (#15124); `delete` accepts a single id OR an array of them,
 * both as declared contract, served one row at a time (#15117). Read those doc
 * comments before writing a handler or a test double against either.
 */
export interface ActionEngineFacade {
  insert(object: string, data: Record<string, unknown>): Promise<{ id: string }>;
  update(object: string, id: string, data: Record<string, unknown>): Promise<void>;
  /**
   * Delete rows of `object` by id.
   *
   * ## Which convention is the contract: BOTH — one id, or an array of them
   *
   * `idOrIds` takes a SINGLE id or an ARRAY of ids, and both spellings are
   * contract, not a runtime tolerance a handler author has to discover by
   * reading `packages/runtime`. Deleting one row is `delete(object, id)`;
   * deleting a set is `delete(object, ids)` — a handler that already holds a
   * list does NOT have to unroll it into a loop to stay on the contract.
   *
   * What the array form is, exactly: a convenience over the SAME per-row path,
   * never a bulk or atomic delete. The `delete` arm of
   * `packages/runtime/src/action-execution.ts#buildActionEngineFacade`
   * normalises the argument to a list and issues one `ql.delete` per id, in
   * order, under the caller's execution context. There is no transaction
   * around the set: a failure part-way through leaves the ids before it
   * deleted and the ids after it untouched, and the rejection a caller sees is
   * the one that stopped it. An empty array deletes nothing and resolves.
   *
   * Until #15117 this slot declared `id: string` while the runtime had been
   * accepting both forms all along, described in a comment there as an
   * accident of the two handler suites that happened to use them. It was
   * neither: it is this declaration. The one first-party suite on the array
   * form (`examples/app-todo/src/actions/task.handlers.ts`) could only reach
   * it by hand-rolling a copy of this interface — the same hand-written-fake
   * pattern #14175 found on `find`, one member over — and that copy drifted,
   * exactly as a copy does. Widening the declaration is what retired it.
   *
   * Both accepted forms, and the argument types that stay refused, are pinned
   * in `action-params.test.ts`.
   */
  delete(object: string, idOrIds: string | string[]): Promise<void>;
  /**
   * Read the rows of `object` that `query` selects.
   *
   * ## One platform, one query shape
   *
   * `query` is the ENGINE's query envelope — {@link EngineQueryOptions}, the
   * very type `IDataEngine.find` and ObjectQL's own `engine.find` take, named
   * here by reference rather than restated, with exactly ONE key subtracted:
   * `context`, which this facade does not honour (the section at the bottom of
   * this comment). The filter goes under `where`, and
   * the rest of the envelope (`fields`, `orderBy`, `limit`, `offset`,
   * `expand`, `search`, …) means exactly what it means on the engine:
   *
   * ```ts
   * await ctx.engine.find('todo_task', { where: { status: 'completed' } });
   * await ctx.engine.find('todo_task', { where: { status: 'open' }, fields: ['id', 'subject'], limit: 50 });
   * await ctx.engine.find('todo_task', {});   // the unfiltered read
   * ```
   *
   * ## What changed, and why it is a WITHDRAWAL rather than a narrowing
   *
   * Until #15124 this slot took a bare `FilterCondition` — the `where`
   * half alone — and the runtime's `find` arm wrapped it
   * (`packages/runtime/src/action-execution.ts`, `:1183` on `369da918`; that
   * wrap is gone as of this card). That parameter shape differed from the
   * engine's for no reason a caller could see, and the cost was
   * silent: an author who wrote the engine's own envelope got
   * `{ where: { where: … } }`, which matches no row (no object has a field
   * named `where`) and resolves to `[]` with no error. A handler that made
   * that mistake ran to completion over zero rows for as long as it shipped,
   * and its hand-written test double — written to the same belief — passed
   * every assertion. `{}` skipped the wrap, so one unfiltered read kept
   * working under either belief and a dead handler looked partially alive.
   *
   * #14175 declared the bare filter and pinned the gap; #15124 withdraws the
   * shape instead. Closing the gap the other way would have had to assert a
   * vocabulary fact the spec declares nowhere — that no object may carry a
   * field named `where` — and that is a word taken from every customer's data
   * model to buy one parameter's compile-time check. Aligning the parameter
   * removes the ambiguity at its root: the most natural spelling is now the
   * correct one, and nothing is reserved.
   *
   * Migration is lossless and mechanical: `find(o, f)` → `find(o, { where: f })`
   * (ADR-0087 semantic migration `action-engine-facade-find-query-envelope`).
   * An unfiltered `find(o, {})` is unchanged.
   *
   * ## What the type refuses, measured
   *
   * A bare filter no longer type-checks, on BOTH paths a TYPED caller can
   * reach it by: an object literal (`{ status: 'completed' }`) fails the
   * excess-property check, because a field name is not an envelope key; and a
   * filter held in a variable typed `FilterCondition` fails TS2559 —
   * `EngineQueryOptions` is a weak type, every key optional, and a filter of
   * field names has no property in common with it. The envelope's own keys are
   * typed, so `where: 'a = b'`, `fields: 'id,subject'` and `limit: '50'` are
   * refused too.
   *
   * ## …and what refuses it for a caller the TYPE never reached
   *
   * `buildActionEngineFacade` returns `any`, so a handler in a JS config, one
   * annotated with a local copy of this context, or a `(ctx: any)` handler is
   * bound by nothing here. For those the runtime arm refuses the withdrawn
   * shape itself, before the engine, carrying the same prescription
   * (`ACTION_ENGINE_FIND_ENVELOPE_PRESCRIPTION`,
   * `packages/runtime/src/action-execution.ts`) and reading its key set off
   * THIS schema so the two channels cannot drift apart.
   *
   * ⚠️ That arm is load-bearing rather than belt-and-braces, and the reason is
   * a `null`: the engine's own unknown-option refusal (#4371) exempts a
   * `null`-VALUED key, because on an option bag a `null` is a withdrawal. On a
   * FILTER it is the "rows with no X" idiom — so `{ deleted_at: null }` passed
   * straight through would be dropped unexecuted and the read would widen to
   * EVERY row, silently, to a caller whose next line is often a delete.
   *
   * ## `context` is not on this parameter — ADR-0049 enforce-or-remove (#19237)
   *
   * The engine's envelope carries `context` because every engine option bag
   * does, and on the engine it is honoured: it is where identity and tenant
   * live. On THIS facade it is not. The facade is TRUSTED and context-less by
   * design (#2849, ADR-0096) — the runtime stamps its own elevated
   * `ExecutionContext` last (`buildActionEngineFacade`,
   * `packages/runtime/src/action-execution.ts`), so a caller-supplied
   * `context` is overridden, never honoured.
   *
   * Between #15124 and #19237 the key was therefore DECLARED here and
   * unenforced: a handler could write `context: { tenantId: … }`, type-check
   * clean, and get the facade's context instead — a read the author believes
   * is tenant-scoped, silently broader than intended. ADR-0049 admits two
   * exits for a declared-but-unenforced key, enforce or remove, and removal is
   * the one that changes no runtime behaviour: the key is subtracted from this
   * parameter with `Omit`, so writing one is a compile error at the call site
   * instead of a no-op at runtime.
   *
   * ⚠️ The RUNTIME still tolerates the key, deliberately and unchanged. The
   * facade's arm reads its legal key set off `EngineQueryOptionsSchema`, which
   * still declares `context`, so an UNTYPED caller (a handler in an
   * `objectstack.config.js` / `.mjs`, a local copy of the context type, a
   * `(ctx: any)` handler) still passes one and still has it overridden rather
   * than refused. Refusing it there would be a new runtime refusal on an
   * identity key — a behaviour change, out of this card's scope by ruling, and
   * the asymmetry is recorded rather than silently closed.
   *
   * Every clause above is pinned in `action-params.test.ts`, and the
   * pass-through — including the untyped channel's surviving tolerance — is
   * pinned against the runtime in
   * `packages/runtime/src/action-engine-facade-find-envelope.test.ts`.
   */
  find(object: string, query: Omit<EngineQueryOptions, 'context'>): Promise<Array<Record<string, unknown>>>;
}

/**
 * The caller session an action BODY / handler reads as `ctx.session`.
 *
 * This is the CONTRACT for what `packages/runtime`'s `buildActionSession()`
 * (`src/action-execution.ts`) hands an action body. It arrived in two steps of
 * #5613's contract-first ruling: phase 1 (#5697) DECLARED the shape exactly as
 * the runtime already built it, and phase 2's spec half (#5779) added the
 * canonical `positions` key and demoted `roles` to a deprecated alias of it.
 *
 * ## Two spellings, one value — the #5613 deprecation window
 *
 * `positions` and `roles` are the SAME array (`ExecutionContext.positions`)
 * under two names. `positions` is canonical — it is the ADR-0090 D3 vocabulary
 * the rest of the platform already uses — and `roles` is the alias kept alive
 * only for the length of the window, then removed on the path
 * `session.tenantId` already walked (#3280 deprecate → #3290 removed in v16).
 * The announcement a reader migrates from is the ADR-0087 semantic migration
 * `action-session-roles-to-positions`. Two live spellings is the MIGRATION,
 * not the destination; phase 1 withheld `positions` precisely so that the
 * window would open once, deliberately, with a removal path attached.
 *
 * Contract-first means the two halves land apart, and this file is the first
 * of them. The PRODUCER change — `buildActionSession()` emitting both keys —
 * is #5613's runtime half and is NOT in yet. Read that literally: a session
 * built today still carries only `roles`, so an action body cannot yet rely on
 * `positions` being PRESENT, only on its meaning being fixed. Every key here
 * is `.optional()`, which is what lets a declaration lead its producer at all
 * — and, concretely, what keeps the runtime consistency pin (below) green
 * across this change instead of red, since a non-strict parse of a session
 * without `positions` neither gains the key nor rejects the object.
 *
 * Why a declaration was worth its own change: `actionContext` is a bare `any`
 * at both dispatch sites (`domains/actions.ts`, `action-execution.ts`) and the
 * sandbox seam types `ScriptContext.session` as `unknown`, so this key set
 * reached no schema, no gate and no generated reference page. It was
 * declared-nowhere / produced-anyway — which is how the `roles` spelling below
 * survived a vocabulary ban and a sibling retirement without either being
 * noticed. A shape nothing declares is a shape nothing can catch drifting.
 *
 * ## Read the shape exactly — absent means the KEY IS ABSENT
 *
 * All four keys are optional and the builder emits them by CONDITIONAL
 * SPREAD, so a missing value means the key is **not present**:
 * `'organizationId' in ctx.session` answers `false`, not `undefined`. The hook
 * path's `input.id` on a bulk write is the OPPOSITE case — key present, value
 * `undefined`, because the engine builds it with a shorthand (#5668). The two
 * are not interchangeable; do not port an `in` test between them.
 *
 * The session as a whole is `undefined` — never `{}` — for a call carrying
 * neither `userId` nor `tenantId`, so a body can distinguish "no identity
 * envelope at all" from "an anonymous caller" the same way a hook does
 * (#3712). One consequence worth knowing: neither `positions` nor `roles` can
 * ever appear on its own, because a context with positions but no user and no
 * org yields no session at all.
 *
 * ## NOT the hook `ctx.session`
 *
 * `HookContextSchema.session` (`@objectstack/spec/data`) is a DIFFERENT object,
 * with a different key set (`actor`, `accessToken`, `isSystem`, the skip flags)
 * from a different producer (ObjectQL's `buildSession()`). The
 * `buildActionSession()` docblock still says it mirrors the hook shape; that
 * sentence stopped being true at #5050, and correcting it belongs to #5613's
 * runtime half — it is a statement about the PRODUCER, so it rides with the
 * producer change, not with this contract.
 *
 * The two sessions do now agree on one thing, which is the point of the rename
 * rather than a coincidence: `HookContext.session.positions` was declared in
 * #5605 (PR #5722) with the same ADR-0090 D3 vocabulary and the same
 * "descriptive, never an authorization input" boundary. After the window
 * closes, one platform will have one spelling for one value on both surfaces.
 *
 * ## Deliberately NOT strict
 *
 * A runtime shape the platform hands a body, never authored — same posture and
 * same reason as `HookContextSchema`: making an engine-side enrichment a
 * breaking parse for whoever parses a context they were GIVEN inverts the
 * contract. What the non-strict posture still buys is the pin in
 * `packages/runtime/src/action-session-shape-contract.test.ts`: parsing the
 * real built object must return it UNCHANGED, so any key the builder starts
 * producing without declaring here is stripped and the pin goes red.
 */
export const ActionSessionSchema = lazySchema(() => z.object({
  /**
   * The invoking user's id (`ExecutionContext.userId`, stringified). Absent for
   * a call with no user — a service/system invocation scoped only to an org.
   */
  userId: z.string().optional().describe('Invoking user id (absent when the call carries no user)'),

  /**
   * Active organization id — the blessed developer-facing name for the
   * caller's current org, the same value as the `organization_id` column and
   * `current_user.organizationId` (RLS). Sourced from
   * `ExecutionContext.tenantId`, which is the distinct driver-level isolation
   * axis and keeps its own name; the deprecated `session.tenantId` alias
   * (#3280) was removed in v16 (#3290) and must not come back.
   */
  organizationId: z.string().optional().describe('Active organization id (blessed developer-facing name; absent when the call is org-less)'),

  /**
   * Position names held by the caller — the CANONICAL spelling of this value
   * at the action boundary, and the key an action body should read. Sourced
   * verbatim from `ExecutionContext.positions` (ADR-0090 D3; that schema's own
   * comment reads "Formerly `roles`"), so the action surface now speaks the
   * same vocabulary as the execution context, the sharing service and — since
   * #5605 / PR #5722 — the hook `ctx.session`.
   *
   * Added by #5613 phase 2's spec half (#5779), which is what lifted phase 1's
   * deliberate prohibition on minting this key early. The prohibition was
   * never about the name: it was about opening a two-spelling window without a
   * closing date. This key opens it WITH one — see the deprecated `roles`
   * below and the ADR-0087 semantic migration `action-session-roles-to-positions`.
   *
   * ## Presence, during the window
   *
   * Once #5613's runtime half lands, `buildActionSession()` emits the same
   * array under both keys, so a body reading either sees identical values and
   * migrating is a change of key and nothing else. Until it lands the producer
   * still emits only `roles` — the contract leads, the producer follows — so
   * treat this key as MEANING-fixed but not yet presence-guaranteed. A reader
   * that must work across both sides of that seam reads `positions` and falls
   * back to `roles` for the window's duration only; that fallback expires with
   * the alias and must not outlive it.
   *
   * ⚠️ Never gate PRIVILEGE on this array — ask the security service, which
   * evaluates capability grants, placements and the derived posture
   * (ADR-0095), never a name-string comparison. The caution belongs to the
   * VALUE, not to the spelling, so it survives the rename intact: an author
   * who rewrites `roles.includes('admin')` as `positions.includes('admin')`
   * has migrated the defect rather than the read.
   */
  positions: z.array(z.string()).optional().describe(
    'Position names held by the caller (ADR-0090 D3 vocabulary; the value of '
    + '`ExecutionContext.positions`, whose schema comment reads "Formerly `roles`") — the CANONICAL '
    + 'spelling at this boundary and the key an action body should read. Within the '
    + 'deprecation window `buildActionSession()` emits the same array under both this key and the '
    + 'deprecated `roles`, so migrating is a change of key and nothing else; `roles` is then removed '
    + 'on the v16 session-alias removal path (deprecate → remove: one window, then gone). '
    + 'Never gate PRIVILEGE on this array — ask the security service, which evaluates capability '
    + 'grants, placements and the derived posture (ADR-0095), never a position-name string '
    + 'comparison.',
  ),

  /**
   * @deprecated Use `positions`. Deprecated ALIAS — the same array under the
   * one spelling ADR-0090 D3 forbids. Migration prescription and acceptance
   * criteria: the ADR-0087 semantic migration
   * `action-session-roles-to-positions`. Removal follows the `session.tenantId`
   * alias precedent (#3280 deprecated → #3290 removed in v16), i.e. one
   * deprecation window after #5613's runtime half lands, not before.
   *
   * Why it is still declared at all: it is what the runtime produces today,
   * and the entire point of a deprecation window is that a body reading it
   * keeps working while its author migrates. Phase 1 (#5697) declared it as
   * current reality — declaring is not endorsing — and every reason it must
   * not survive the window is unchanged: ADR-0090 D3 makes `role` a
   * reserved-forbidden word, #4839 deleted the last two
   * `roles.includes('admin')` readers, and #5050 retired the hook-side
   * `HookContext.session.roles` outright, so until this closes a body author
   * still meets two different answers to one key name on one platform.
   *
   * ⚠️ Never gate PRIVILEGE on this array — see `positions` above. The caution
   * is a property of the value, so it applies identically to both spellings.
   */
  roles: z.array(z.string()).optional().describe(
    'DEPRECATED alias of `positions` — the same caller position names under the one spelling '
    + 'ADR-0090 D3 forbids (the value is `ExecutionContext.positions`, "Formerly `roles`"). Read '
    + '`positions` instead: within the deprecation window `buildActionSession()` emits both '
    + 'keys with identical values, so migrating is a change of key and nothing else. The migration '
    + 'prescription and its acceptance criteria are the ADR-0087 semantic migration '
    + '`action-session-roles-to-positions`; removal follows the v16 session-alias removal path '
    + '(deprecated → removed). Never gate PRIVILEGE on this array — ask the '
    + 'security service, which evaluates capability grants, placements and the derived posture '
    + '(ADR-0095), never a role-name string comparison.',
  ),
}).describe('Action-body `ctx.session` — the caller identity an action body reads (runtime shape, never authored)'));

/**
 * The parsed action-body `ctx.session`. `ActionHandlerContext.session` is this
 * type, so the schema and the handler-facing type cannot drift into two shapes
 * for one object.
 */
export type ActionSession = z.input<typeof ActionSessionSchema>;

/**
 * The runtime context an action handler receives (ADR-0104 D2). `params` is
 * validated against the action's declared param contract at dispatch BEFORE
 * the handler runs, so its values conform to the declared value shapes — it is
 * typed as a bag because resolving per-name value types would require the
 * literal `params` array the registration seam does not carry (a DX nicety
 * deferred; the runtime guarantee holds regardless).
 *
 * Authoring an action handler? Annotate it with `ActionHandler` instead of an
 * inline `(ctx: any)` — that is what retires the untyped-bag pattern this
 * design targets.
 */
export interface ActionHandlerContext<
  TParams extends Record<string, unknown> = Record<string, unknown>,
  TRecord extends Record<string, unknown> = Record<string, unknown>,
> {
  /** The subject record (loaded under the caller's read scope), or `{}`. */
  record: TRecord;
  /** The validated action params (plus dispatcher-injected recordId/objectName). */
  params: TParams;
  /** The invoking principal. */
  user: { id: string; name?: string; email?: string; organizationId?: string; [k: string]: unknown };
  /**
   * Caller session — {@link ActionSessionSchema}, the declared contract for
   * what `buildActionSession()` produces. Absent entirely for a call with no
   * identity envelope.
   *
   * Previously an inline literal carrying a `[k: string]: unknown` catch-all
   * and the claim that it mirrors the hook `ctx.session`. Both are gone: the
   * shape now has ONE declaration (#5697), and it does not mirror the hook
   * session — see the schema's docblock. Dropping the catch-all narrows no
   * live call site (measured across objectstack / objectui / cloud: this
   * interface has zero importers outside its own module today); the SCHEMA
   * stays non-strict, so an extra key at runtime still parses — it just stops
   * being something the type invites an author to invent.
   */
  session?: ActionSession;
  /** Trusted engine facade for cross-object writes (see {@link ActionEngineFacade}). */
  engine: ActionEngineFacade;
}

/**
 * A typed action handler. Replaces the `(ctx: any) => any` shape at authoring
 * sites; the objectql registration seam still accepts untyped handlers, so
 * this is opt-in and non-breaking.
 */
export type ActionHandler<
  TParams extends Record<string, unknown> = Record<string, unknown>,
> = (ctx: ActionHandlerContext<TParams>) => unknown | Promise<unknown>;
