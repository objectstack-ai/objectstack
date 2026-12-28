// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Screen-input VALUE contract (#4477).
 *
 * A `screen` node's `config.fields` is a complete input contract — the author
 * declares the keys, their `required`-ness, and (via `visibleWhen`) when a
 * field is even asked for. Before this module the contract informed the CLIENT
 * dialog only: `POST …/runs/:runId/resume` folded whatever bag it was handed
 * straight into the flow variables, so a caller that skipped the dialog and
 * posted to `resume` directly bypassed every `required` the flow author wrote.
 * Missing required fields and undeclared keys alike completed the run.
 *
 * Screen flows are the one place where the declared field contract is the ONLY
 * contract — there is no object schema behind a screen node to catch a bad bag
 * downstream. The platform enforces the analogous contract everywhere else this
 * seam appears: action params (`validateActionParams`, ADR-0104 D2), record
 * writes (ADR-0113), approval `decisionOutputs` (#3447). This is that rule for
 * screen resume, deliberately built in the same shape — a PURE check returning
 * issues, with the disposition (reject with a 400-worthy refusal) owned by the
 * caller.
 */

import { isDeepStrictEqual } from 'node:util';

import type { ScreenFieldSpec, ScreenSpec } from '@objectstack/spec/contracts';
import type { FieldErrorCode } from '@objectstack/spec/api';
import { SCREEN_FIELD_RECORD_LINK_TYPE } from '@objectstack/spec/automation';
import { isFileIdToken } from '@objectstack/spec/data';

/** One violation of a screen's declared field contract. */
export interface ScreenInputIssue {
  /** The offending key — a declared field name, or the undeclared key sent. */
  field: string;
  /**
   * Which constraint the bag violated, from the field-level catalog
   * (ADR-0114 D2) — `required`, `invalid_type`, `invalid_value`, `min_value`,
   * `max_value` and `unknown_field`. Typed as `FieldErrorCode` rather than a local literal
   * union for the reason `ActionParamIssue` gives: a screen field, an action
   * param and a record column must not drift into three vocabularies for the
   * same conditions. ⛔ Every member here is one the catalog ALREADY declares —
   * #17306 added three conditions to this surface and no code to that catalog.
   *
   * NOT an `error.code` (ADR-0112 D1). These are FIELD-ADDRESSED validator
   * codes that ride on the refusal's `error.details.fields`, one entry per
   * issue; the refusal's own machine code is the SCREAMING
   * `INVALID_SCREEN_INPUT` the engine returns.
   */
  code: FieldErrorCode;
  message: string;
}

/**
 * Visibility verdict for one conditional field. `true`/`false` are answers;
 * `undefined` means the predicate could not be evaluated at all.
 */
export type ScreenFieldVisibility = boolean | undefined;

function isPresent(v: unknown): boolean {
  return v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '');
}

/** A finite JSON number: the one value the numeric screen-field kinds admit. */
function isFiniteNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

/** A JSON string: the one value the string screen-field kinds admit (ruling A+, #31491). */
function isString(value: unknown): boolean {
  return typeof value === 'string';
}

/**
 * The closed set of screen-field `type` members that are VALUE domains, each
 * with the predicate a present value must meet and the sentence a value that
 * fails it is refused with. Every other member names a control and constrains
 * nothing — see {@link validateScreenInputs} for why the set is closed.
 */
const SCREEN_FIELD_VALUE_DOMAINS: ReadonlyMap<string, { admits: (value: unknown) => boolean; expected: string }> =
  new Map([
    // The three numeric kinds, on one predicate: the same group the object
    // protocol names (`MEASURE_FIELD_TYPES`). `number` is ruling A′; `currency`
    // and `percent` joined it by ruling (#30178). A finite JSON number only, ⛔
    // never a numeric string read as one.
    ['number', { admits: isFiniteNumber, expected: 'a number' }],
    ['currency', { admits: isFiniteNumber, expected: 'a number' }],
    ['percent', { admits: isFiniteNumber, expected: 'a number' }],
    // [#25801] The uploaded `sys_file` id — ADR-0104 D3's stored form — judged
    // by the spec's one arbiter, the predicate the record write's claim path
    // reads too, so an id this door admits is one a later write can claim.
    ['file', { admits: isFileIdToken, expected: 'the id of an uploaded file' }],
    // [#31491, ruling A+ 2026-11-08] The five string kinds, on one predicate:
    // a present value that is not a JSON string (an object, a number, a
    // boolean, an array) is refused here, before the suspension is consumed,
    // instead of reaching the record write after it. ⛔ Shape only: an email,
    // URL or phone number is not judged for its format, and a number is
    // never read as the string it would print.
    ['text', { admits: isString, expected: 'a string' }],
    ['textarea', { admits: isString, expected: 'a string' }],
    ['email', { admits: isString, expected: 'a string' }],
    ['url', { admits: isString, expected: 'a string' }],
    ['phone', { admits: isString, expected: 'a string' }],
  ]);

/**
 * Whether a screen field is the read-only record link (`type: 'record_link'`):
 * it SHOWS a record by the id its `defaultValue` was served with, and takes no
 * value. Matched exactly, as the value domains are.
 */
function isRecordLinkField(field: { type?: string }): boolean {
  return field.type === SCREEN_FIELD_RECORD_LINK_TYPE;
}

/**
 * Whether a screen declares a field contract ({@link validateScreenInputs}).
 *
 * Two screens declare no fields; what they take is {@link unaskedVariableNames}'
 * question:
 *
 *  - an **object-form** screen (`kind: 'object-form'`): its `fields` is empty
 *    by construction because the CLIENT renders the object's own form, persists
 *    the record through the normal write path (which enforces the object's
 *    `required` fields itself, ADR-0113) and resumes with only the saved id
 *    bound to `idVariable`. It takes that one name;
 *  - a **message-only** screen (no fields; it pauses when `waitForInput` is
 *    `true`, or, unset, when it has a title or text on a run a person started,
 *    #43807): a confirmation step. It asks for nothing, and a resume with
 *    `values: {}` continues it.
 */
export function screenDeclaresInputContract(screen: ScreenSpec | undefined): boolean {
  if (!screen) return false;
  if (screen.kind === 'object-form') return false;
  return Array.isArray(screen.fields) && screen.fields.length > 0;
}

/**
 * The names in a resume's variables that the paused step does not ask for, at
 * a step with no field contract ({@link screenDeclaresInputContract}): every
 * name but an object-form screen's `idVariable`. `screen` is `undefined` for a
 * step that shows none (a `wait`, an `approval`), which asks for nothing.
 */
export function unaskedVariableNames(
  screen: ScreenSpec | undefined,
  variables: Readonly<Record<string, unknown>> | undefined,
): string[] {
  const asked = screen?.kind === 'object-form' ? screen.idVariable : undefined;
  return Object.keys(variables ?? {}).filter((name) => name !== asked);
}

/**
 * Validate a submitted screen bag against the suspended node's declared fields.
 * Returns the list of issues (empty ⇒ conformant). Does NOT throw.
 *
 * Enforced, and nothing beyond it:
 *  - `required` presence for every field the caller was actually asked for;
 *  - the VALUE SHAPE of a numeric field — `type: 'number'` (#17306),
 *    `'currency'` or `'percent'` (#30178) — of a `type: 'file'` field
 *    (#25801), and of a string field — `'text'`, `'textarea'`, `'email'`,
 *    `'url'` or `'phone'` (#31491);
 *  - the declared numeric bound pair `min` / `max` (#17306);
 *  - no value at all under a `type: 'record_link'` field;
 *  - undeclared keys.
 *
 * `visibleWhen` is resolved FIRST, by the caller-supplied {@link visibility}
 * probe, because a hidden field's `required` must not fire: the client never
 * showed it, so demanding it would dead-end the run at Submit — the exact
 * failure #3528 filed. A field whose predicate cannot be evaluated is treated
 * as hidden (its `required` is not enforced) rather than visible: the client is
 * the authority on what the user was shown, and an unevaluable predicate is not
 * evidence the field was on screen. It is reported to the caller so the
 * degradation is loud rather than silent. Its KEY stays accepted either way —
 * the author declared it, so it is never "undeclared".
 *
 * Value SHAPE (`type`) is out of scope here except for one closed set, and
 * every member of it is a maintainer's ruling (`SCREEN_FIELD_VALUE_DOMAINS`):
 * a screen field's `type` names the control it draws (the closed
 * `SCREEN_FIELD_TYPES`), so no member of it constrains a value — EXCEPT the
 * numeric kinds, `'file'` and the five string kinds, whose meaning is not a
 * rendering preference but a value domain. The numeric kinds came first (ruling A′, 2026-09-13): their domain is the one
 * the bound pair beside them already assumes. Ruling A′ named
 * `'number'`; `'currency'` and `'percent'` joined it under the same rule by a
 * later ruling (#30178), so the three numeric kinds the object protocol groups
 * (`MEASURE_FIELD_TYPES`) answer one question one way. A present value for a
 * numeric field that is not a finite JSON number is refused with
 * `invalid_type`, the catalog's existing member for a value of the wrong
 * primitive type (ADR-0114 D2 — no new code, and deliberately not
 * `invalid_number`, which names a PARSE failure rather than a type mismatch).
 * It is refused, ⛔ never coerced: `"25"` is the author's client sending the
 * wrong shape, and quietly reading it as `25` would make the bound's verdict
 * depend on a coercion no part of this contract declares.
 *
 * That closes the gap the bound pass alone left open. The bound pass compares
 * numbers, so before this every non-number slipped past BOTH — under a `max`
 * of 20, `"25"` was conformant. The refusal now lands on the shape, and the
 * bound pass is left comparing numbers only, which is all it can do. Until
 * `percent` joined, the console posted it as a string, so a `percent` field's
 * bound held for no console user at all; the console now gives it the numeric
 * input `number` and `currency` have.
 *
 * ⚠️ Narrow on purpose in two directions. It keys off the numeric `type`, not
 * off the presence of a bound: a bound declared on a non-numeric field still
 * constrains nothing (`FieldSchema.min`/`.max` are unconditioned on `type`
 * too). And it is a PRESENCE-conditioned check, like the bound: an absent
 * value is `required`'s question, and a field the caller was never shown is
 * nobody's.
 *
 * `'file'` is the second closed member (#25801), and for the same reason:
 * its meaning is a value domain, not a rendering preference. The client
 * renders the platform upload widget, the upload lands as a `sys_file` no
 * record owns yet, and the resume carries that file's id — ADR-0104 D3's
 * stored form, so a later node can write it into an object's `file` field,
 * whose write claims the file. A present value that is not a file id (a URL,
 * the expanded `{ id, name, url }` read form, a number) is refused with the
 * same `invalid_type`, ⛔ never reduced to an id here: the console reduces its
 * own value before it posts, and a caller that skips the console has sent the
 * wrong shape. The id is judged by the spec's `isFileIdToken`, the one
 * predicate the claim path reads, so the two cannot disagree about what a
 * file reference is. Whether the CALLER may read that file is the claiming
 * write's question, asked there under the write's own caller (#25692) — not
 * this door's, which holds no storage service.
 *
 * The five string kinds are the third group (ruling A+, maintainer
 * 2026-11-08, #31491): `'text'`, `'textarea'`, `'email'`, `'url'` and
 * `'phone'`, on one predicate, a JSON string. Their meaning is a value domain
 * the record write downstream already holds them to: a text column refuses an
 * object, and coerces a number into the string it prints. Before this, both
 * passed the door, so the suspension was consumed first — and #13937's
 * shape-4 order consumes it before any downstream node runs — so an object
 * failed the run at the write with no pause left to resume, and a number was
 * stored as text the caller never sent. A present value that is not a string
 * is now refused with the same `invalid_type`, ⛔ never coerced, while the
 * pause is still live. Shape only: the format of an email, URL or phone number
 * stays the record write's question. A string the write refuses for another
 * reason (a length, an option, uniqueness) still ends the run; its exit is the
 * shape-4 operator restore, not this door.
 *
 * No other type is read as a value domain: the set is
 * {@link SCREEN_FIELD_VALUE_DOMAINS}, and a member joins it by ruling. A word
 * outside `SCREEN_FIELD_TYPES` (a run paused before that set was closed can
 * still carry one) constrains nothing either.
 *
 * `'record_link'` is the one member that takes NO value (ruling B on the
 * screen-flow result screen). The field shows a record — the id its
 * `defaultValue` was served with — as a link, and nothing the user does on the
 * screen changes it. So a resume that carries ANY value under its name, `null`
 * included, is refused with `invalid_value` (the catalog's member for a value
 * refused for a reason no other member names; ADR-0114 D2, no new code), ⛔
 * never dropped and ⛔ never bound: binding it would let a caller who skips the
 * console overwrite the flow variable the id came from, and dropping it would
 * answer a wrong request with success. Visibility does not matter here — a
 * hidden display field takes no value either.
 */
export function validateScreenInputs(
  fields: readonly ScreenFieldSpec[],
  bag: Record<string, unknown>,
  visibility: (field: ScreenFieldSpec) => ScreenFieldVisibility,
): ScreenInputIssue[] {
  const issues: ScreenInputIssue[] = [];
  const declared = new Map<string, ScreenFieldSpec>();
  for (const f of fields) if (f?.name) declared.set(f.name, f);

  for (const field of declared.values()) {
    if (field.required !== true) continue;
    if (isPresent(bag[field.name])) continue;
    // Conditional field: only a predicate that evaluates TRUE makes `required`
    // fire. `false` (hidden — not asked for) and `undefined` (unevaluable) both
    // leave it alone.
    if (field.visibleWhen != null && String(field.visibleWhen).trim() !== '') {
      if (visibility(field) !== true) continue;
    }
    issues.push({
      field: field.name,
      code: 'required',
      message: `Screen field "${field.name}" is required`,
    });
  }

  // Value shape for a value-domain `type` — the numeric kinds (`'number'`,
  // #17306 ruling A′; `'currency'` / `'percent'`, #30178), `'file'`
  // (#25801) and the string kinds (ruling A+, #31491). Its own pass, BEFORE the bound: a value that is not a
  // number cannot be compared against one, so the shape is the first thing
  // true or false about it. A caller that posts `"25"` under a `max` of 20 gets
  // one issue naming the shape, not a silent pass and not a bound verdict
  // computed on a string.
  for (const field of declared.values()) {
    const domain = typeof field.type === 'string' ? SCREEN_FIELD_VALUE_DOMAINS.get(field.type) : undefined;
    if (!domain) continue;
    const value = bag[field.name];
    // Absent is `required`'s question (see the bound pass below for the same
    // split), and a field the user was never shown is neither's.
    if (!isPresent(value)) continue;
    if (field.visibleWhen != null && String(field.visibleWhen).trim() !== '') {
      if (visibility(field) !== true) continue;
    }
    if (domain.admits(value)) continue;
    issues.push({
      field: field.name,
      code: 'invalid_type',
      message: `Screen field "${field.name}" must be ${domain.expected}`,
    });
  }

  // A read-only record link takes no value, visible or not — the key itself is
  // the error, so presence is judged on the key, not on `isPresent`.
  for (const field of declared.values()) {
    if (!isRecordLinkField(field)) continue;
    if (!Object.prototype.hasOwnProperty.call(bag, field.name)) continue;
    issues.push({
      field: field.name,
      code: 'invalid_value',
      message: `Screen field "${field.name}" shows a record and takes no value — leave it out of the resume`,
    });
  }

  // Bound pair (#17306). Separate pass from `required` on purpose: a bound
  // constrains a value that IS present, so an absent one is the `required`
  // question and never this one — an optional bounded field left empty is
  // conformant. A field the user was never shown is not bound-checked either,
  // for the reason `required` is not: the client is the authority on what was
  // on screen, and #3528's dead-end is the cost of getting that backwards.
  for (const field of declared.values()) {
    const value = bag[field.name];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    if (field.visibleWhen != null && String(field.visibleWhen).trim() !== '') {
      if (visibility(field) !== true) continue;
    }
    if (typeof field.min === 'number' && value < field.min) {
      issues.push({
        field: field.name,
        code: 'min_value',
        message: `Screen field "${field.name}" must be at least ${field.min}`,
      });
    }
    if (typeof field.max === 'number' && value > field.max) {
      issues.push({
        field: field.name,
        code: 'max_value',
        message: `Screen field "${field.name}" must be at most ${field.max}`,
      });
    }
  }

  for (const key of Object.keys(bag)) {
    if (declared.has(key)) continue;
    issues.push({
      field: key,
      code: 'unknown_field',
      message: `Unknown screen field "${key}" — not declared on this screen`,
    });
  }

  return issues;
}

/**
 * The declared field names, for an error that tells a caller what it MAY send —
 * the same courtesy `decisionOutputs` already extends (#3447), and the
 * difference between a rejection an agent can self-correct from and one it
 * can only guess at.
 */
export function declaredScreenFieldNames(fields: readonly ScreenFieldSpec[]): string[] {
  return fields.map((f) => f?.name).filter((n): n is string => typeof n === 'string' && n.length > 0);
}

/**
 * A screen field, reduced to the three keys a satisfaction verdict turns on.
 * Structurally a {@link ScreenFieldSpec} subset, so the node executor can hand
 * its parsed `config.fields` straight in.
 */
export interface ScreenFieldContract {
  name: string;
  /** Read for one member only: a `'record_link'` field is never answered by a caller. */
  type?: string;
  required?: boolean;
  visibleWhen?: string;
}

/** Why a screen was (or was not) satisfied without showing it — see {@link judgeHeadlessScreen}. */
export interface HeadlessScreenVerdict {
  /** `true` ⇒ the run may continue past this screen without suspending. */
  satisfied: boolean;
  /** Declared field names whose value this run's CALLER supplied (per `callerParamKeys`, else inferred). */
  supplied: string[];
  /** Required fields with no usable bound value — the reason a candidate was refused. */
  missing: string[];
}

const NOTHING_SUPPLIED: HeadlessScreenVerdict = { satisfied: false, supplied: [], missing: [] };

/**
 * The slice of the run's `AutomationContext` the headless verdict reads.
 * `callerParamKeys` is typed loosely on purpose: it arrives from a producer, and
 * after a durable pause from `JSON.parse`, so its shape is checked where it is
 * read rather than trusted from the type.
 */
export interface HeadlessScreenContext {
  params?: Record<string, unknown>;
  record?: Record<string, unknown>;
  object?: string;
  callerParamKeys?: unknown;
}

/**
 * Whether a screen field's value in `context.params` came from the run's
 * CALLER rather than from the subject record the dispatcher seeded.
 *
 * ## The explicit signal comes first (#19846)
 *
 * When the door that started the run stated `context.callerParamKeys`, that
 * list IS the answer, and nothing below it runs: a field is caller-supplied
 * exactly when its name is in the list and `params` holds a value for it. Both
 * doors that start a flow on a caller's behalf fill it from the caller's own
 * bag before they seed anything — `dispatchFlowAction` and
 * `buildAutomationContext` in `@objectstack/runtime` — and leave their row-id
 * keys out of it. That is what closes the class the inference below could not
 * finish: each review of #15787 found a seed construction the previous one had
 * missed, and the two it ended on (a non-default `recordIdField` with a
 * `recordIdParam` naming a key the record lacks) still skipped.
 *
 * A present value that is not an array names nothing, so the screen pauses —
 * this module's standing failure direction. ⛔ It is NOT read as absent: an
 * unreadable signal is not an older producer.
 *
 * ## Absent: the inference, kept for producers that state nothing
 *
 * A record-change, time-relative or webhook trigger, a `subflow` / `map` child
 * run, or code calling the engine directly carries no signal, and for those the
 * verdict below still infers — unchanged, and failing toward a pause. (The
 * schedule trigger has no caller and states `[]`, #19900, so its `jobId` /
 * `flowName` / `schedule` seeds never reach the inference.)
 *
 * This distinction is the whole safety story of {@link judgeHeadlessScreen},
 * because the params bag a flow action reaches the engine with is NOT the
 * caller's bag: `seedFlowActionParams` (`@objectstack/runtime`) returns
 * `{ ...record, recordId, <objectName>Id, ...params }`, so every column of the
 * subject row is in there whether the caller named it or not. Reading "the key
 * is in `params`" as "the caller supplied it" would let an INTERACTIVE console
 * run — which supplies nothing — skip a screen whose field happens to share a
 * name with a column of the record it was launched from.
 *
 * The record is one seed. **The row ID is the other**, and it is the one a
 * record leg alone cannot see: both doors put the launched row's id into
 * `params` under names that are NOT columns — `recordId` and the camelCase
 * `<object>Id` alias on the trigger door (`buildAutomationContext`, which sets
 * NO `context.record` at all), plus the action's declared `recordIdParam` on
 * the actions door (`seedFlowActionParams`). A screen field named like any of
 * them would otherwise read as caller-supplied on a run that supplied nothing,
 * and an interactive console launch would skip the screen. So those are
 * refused up front, by NAME for the two the executor can derive and by VALUE
 * (identical to the row id) for the third, whose name is action-level metadata
 * this executor cannot see.
 *
 * What remains proves caller provenance:
 *
 *  - the record has no such key at all ⇒ the record leg cannot be the source;
 *  - the record HAS the key but `params` holds a different value ⇒ the
 *    caller's bag overwrote it. The record spread copies the record's own
 *    value, so a run that supplied nothing carries the row's value here.
 *    Equality is therefore "indistinguishable", not "caller-set".
 *
 * The ambiguous case (same key, same value) resolves to NOT caller-supplied,
 * which costs a headless run a pause it might have been allowed to skip and
 * costs an interactive run nothing. That asymmetry is deliberate: every
 * uncertainty in this module must land on today's behaviour.
 *
 * **The record leg compares by VALUE, and had to (#15812).** Written as
 * `Object.is` it asked about reference identity, which is real in memory — the
 * record spread copies by reference — and is destroyed by persistence. A
 * suspended run persists its `context` as JSON (`suspended-run-store.ts`:
 * `JSON.stringify` on save, `parseJson` on load) and `resumeInternal` continues
 * the run with the parsed value; `loadSuspendedRunStrict` prefers the store
 * over the hot cache whenever one is wired, so this needs no process restart.
 * After that round trip a NON-primitive column value (an array, an object) is
 * equal but no longer identical, the record leg could not disprove it, and a
 * later all-optional screen was SKIPPED on a run that had supplied nothing —
 * measured end to end through a wired store, which is the failure #15705 exists
 * to prevent. Primitive columns were never affected (`Object.is('x','x')` is
 * true across a round trip), which is exactly why the hole was invisible to
 * every in-memory unit test.
 *
 * `isDeepStrictEqual` compares primitives with `Object.is` itself, so this is a
 * strict WIDENING of the old predicate: every pair the identity check called
 * equal it still calls equal, plus the structurally-identical non-primitives.
 * The widened set is "not caller-supplied", i.e. more pauses, so the change can
 * only move runs toward this module's standing direction. The price is that a
 * caller who genuinely re-sends a value identical to the row's is no longer
 * distinguishable from the seed and gets the screen rendered — a lost skip, not
 * a lost run, and the same trade every other leg here already makes.
 *
 * ⛔ The row-id leg above deliberately keeps `Object.is`: a row id is a scalar
 * by construction (`params.recordId` is seeded as one, `record.id` is one), so
 * serialisation cannot defeat it and there is nothing there to widen.
 */
function callerSupplied(name: string, context: HeadlessScreenContext | undefined): boolean {
  const params = context?.params;
  if (!params || params[name] === undefined) return false;
  // [#19846] The door said which keys its caller supplied — read that, and
  // never the inference below. Anything but an array names nothing (pause).
  const declared = context?.callerParamKeys;
  if (declared !== undefined) return Array.isArray(declared) && declared.includes(name);
  // ── No signal: an older producer, so provenance is inferred ────────────
  // Row-id seeds first: neither leg below can disprove them, because the
  // trigger door sets no record and none of these names is a column.
  const objectName = typeof context?.object === 'string' ? context.object.trim() : '';
  // The camelCase alias both doors seed, derived the same way they derive it.
  const aliasKey = objectName
    ? `${objectName.replace(/_([a-z])/g, (_m: string, c: string) => c.toUpperCase())}Id`
    : undefined;
  if (name === 'recordId' || (aliasKey !== undefined && name === aliasKey)) return false;

  const record = context?.record;
  const value = params[name];
  // The action's declared `recordIdParam` seeds a THIRD name this executor
  // cannot know — action-level metadata is not on the context — so its VALUE
  // is what refuses it. The dispatcher seeds the SAME row id under every id
  // key it knows, which makes the id recoverable from the bag itself:
  //
  //  - `params.recordId`, always seeded, and the only candidate that survives
  //    a NON-DEFAULT `recordIdField`. That case is why this leg exists: with
  //    `recordIdField: 'token'` the row id is `record.token`, so comparing
  //    against `record.id` alone missed it and the screen was SKIPPED, not
  //    paused — measured, then pinned.
  //  - the camelCase alias's value, seeded the same way, as a second reading
  //    of the same id for the case where a record column shadows `recordId`;
  //  - `record.id`, which covers the record-bearing doors directly.
  //
  // A caller who genuinely sends the row id as a screen value only loses the
  // skip, which is this module's standing failure direction.
  const seededRowIds: unknown[] = [params.recordId, record?.id];
  if (aliasKey !== undefined) seededRowIds.push(params[aliasKey]);
  if (seededRowIds.some((id) => id !== undefined && Object.is(value, id))) return false;

  if (!record || !Object.prototype.hasOwnProperty.call(record, name)) return true;
  // BY VALUE, not by identity (#15812) — see the note above. `Object.is` here
  // read as "the caller overwrote the column" for any non-primitive value that
  // had been through the durable store's JSON round trip.
  return !isDeepStrictEqual(value, record[name]);
}

/**
 * Can this screen be treated as already answered, and the run continued,
 * without suspending to show it? (#15705)
 *
 * The defect this answers: an `ai.exposed` action whose target is a screen
 * flow could be STARTED over MCP and never finished. `run_action` seeds the
 * flow's `isInput` variables from the caller's `params` — correctly — and the
 * screen node then suspended anyway, because the only inputs to that decision
 * were "does the node declare fields" and the author's `waitForInput` flag.
 * The MCP tool set has no resume verb, so the run parked forever.
 *
 * ⛔ NOT a general "skip screens" switch. Three conditions must ALL hold, and
 * the verdict is `false` the moment any of them is unproven:
 *
 *  1. **The caller supplied at least one of THIS screen's declared fields**
 *     ({@link callerSupplied}) — read off the door's `callerParamKeys` when
 *     the run carries it, inferred otherwise; either way the row-id keys both
 *     dispatch doors seed are not the caller speaking, so a launch that
 *     carried only a `recordId` has supplied nothing. Without this leg a screen whose fields are all
 *     optional would be vacuously "satisfied" and would stop rendering for
 *     everyone — the loudest way to break the interactive path. A run that
 *     named none of this screen's fields is not driving it, so it pauses.
 *  2. **Every `required` field has a usable value bound** in the live flow
 *     variables — judged by {@link validateScreenInputs}, the same function
 *     the resume door enforces the same contract with, so "present" cannot
 *     drift into two meanings (an empty string is absent on both).
 *  3. Only caller-supplied names enter the bag, so a required field bound
 *     from the record, from a prior node or from a declared `defaultValue`
 *     does NOT count as answered. Optional fields are free to come from
 *     anywhere — they constrain nothing.
 *
 * **`visibleWhen` is enforced here, the OPPOSITE of the resume door**, and the
 * asymmetry is the point rather than an oversight. On resume, an unevaluable
 * predicate must not fire `required`: the client is the authority on what the
 * user was shown, and demanding a hidden field dead-ends a run at Submit
 * (#3528). Here the server has no client and no collected values, so it cannot
 * evaluate the predicate either — but refusing costs nothing except a pause,
 * which is exactly what this screen does today. So a conditional required field
 * the caller did not name keeps the screen interactive.
 */
export function judgeHeadlessScreen(
  fields: readonly ScreenFieldContract[],
  variables: ReadonlyMap<string, unknown>,
  context: HeadlessScreenContext | undefined,
): HeadlessScreenVerdict {
  const declared = fields.filter((f) => typeof f?.name === 'string' && f.name.length > 0);
  if (declared.length === 0) return NOTHING_SUPPLIED;

  const supplied: string[] = [];
  const bag: Record<string, unknown> = {};
  for (const field of declared) {
    // A read-only record link takes no value, so no caller can answer it: a
    // param that happens to share its name does not drive this screen.
    if (isRecordLinkField(field)) continue;
    if (!callerSupplied(field.name, context)) continue;
    supplied.push(field.name);
    bag[field.name] = variables.get(field.name);
  }
  // Condition 1 — nobody drove this screen, so it stays interactive.
  if (supplied.length === 0) return NOTHING_SUPPLIED;

  // Condition 2/3 — `unknown_field` cannot fire: every bag key is a declared
  // field by construction, so every issue returned here is a missing `required`
  // or a supplied value of the wrong shape for a value-domain kind (a numeric,
  // `file` or, since #31491, string field) — one the resume door would refuse
  // too, so the screen stays interactive rather than continuing on it.
  const issues = validateScreenInputs(declared, bag, () => true);
  return { satisfied: issues.length === 0, supplied, missing: issues.map((i) => i.field) };
}
