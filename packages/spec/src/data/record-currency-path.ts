// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0144 D2 and D6, amended 2026-11-09 by #31743, ruling A recorded in
 * 6739066323] The two cross-object refusals of a child that follows its
 * parent's currency, worded once for the two doors that hold both objects:
 *
 * - `defineStack`'s cross-reference pass (`collectRecordCurrencyPathErrors`,
 *   `stack.zod.ts`), where a stack declares both;
 * - the engine registry (`SchemaRegistry.registerObject`, `@objectstack/objectql`),
 *   the door a single-object save reaches with the other end already
 *   registered.
 *
 * Kept in one module so a stack author and a single-object author read the
 * same words, and the two judgements cannot drift.
 *
 * - {@link isRecordCurrencyCodeField}: does a field hold an ISO 4217 code? A
 *   `VALUE_DOMAIN_FIELD_TYPES` field declaring
 *   `valueDomain: 'iso_4217_currency'`, the kind the amended D2 note requires
 *   segment 2 of a `PARENT_FIELD.CODE_FIELD` path to name.
 * - {@link recordCurrencyFollowedCodeError}: (a), segment 2 names no field of
 *   the parent, or a field that holds no code.
 * - {@link recordCurrencyUnfollowedRollupError}: (c), the arm of a
 *   `currencyMode: 'record'` roll-up whose child amount follows no parent.
 * - {@link storedHomeAmountSourceOf}: is a child field a stored home amount,
 *   named by a `homeAmount` that is valid where it is declared? The (d)
 *   refusal of a record-mode child reads it to name the home amount to roll up.
 * - {@link isTenantCurrencyAmount}: is a child field an amount in the
 *   organization's home (tenant) currency by declaration, a stored `currency`
 *   field in `dynamic` mode?
 * - {@link isTenantCurrencySummary}: is a child field a `sum` / `min` / `max` /
 *   `avg` summary that itself declares `currencyMode: 'dynamic'` (#39070)?
 *   {@link isTenantCurrencyRollupSource}, either one, is the test (d) reads.
 * - {@link recordCurrencyDynamicRollupNotHomeError}: (d), a
 *   `currencyMode: 'dynamic'` roll-up over a child field that is neither.
 * - {@link dynamicRollupChainDefectOf} and {@link recordCurrencyDynamicRollupChainError}:
 *   (d), a chain of `dynamic` summaries that returns to itself, or whose lower
 *   link reads no amount in the home currency.
 * - {@link homeAmountRateFromOf}: the `LOOKUP.AMOUNT` a record-mode amount's
 *   `homeAmount.rateFrom` names, split. {@link homeAmountRateFromLookupError}
 *   judges the lookup, {@link homeAmountRateFromAmountError} the amount on the
 *   object it references. The object's own parse reads both as well.
 *
 * Messages, predicates and one walk: each door decides when a pair is judged.
 */

import { VALUE_DOMAIN_FIELD_TYPES } from './field.zod';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const hasOwnKey = (value: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, key);

/**
 * Does `field` hold an ISO 4217 code: a `VALUE_DOMAIN_FIELD_TYPES` field
 * (`text` today) declaring `valueDomain: 'iso_4217_currency'`?
 */
export function isRecordCurrencyCodeField(field: unknown): boolean {
  return isRecord(field)
    && typeof field.type === 'string'
    && VALUE_DOMAIN_FIELD_TYPES.has(field.type)
    && field.valueDomain === 'iso_4217_currency';
}

/** The code fields of `fields`, as the prescription names them. */
function codeFieldCandidates(fields: Record<string, unknown>): string {
  const names = Object.keys(fields).filter((k) => isRecordCurrencyCodeField(fields[k]));
  return names.length > 0
    ? `candidates: ${names.map((n) => `'${n}'`).join(', ')}`
    : 'it has none; declare one, conventionally `currency_code: Field.text({ valueDomain: \'iso_4217_currency\' })`';
}

/** One record-mode amount following its parent through `VIA.CODE`, and the parent's field map. */
export interface RecordCurrencyFollowedCode {
  /** The object declaring the amount. */
  readonly object: string;
  /** The amount field. */
  readonly field: string;
  /** Segment 1: the amount's own `master_detail` field. */
  readonly via: string;
  /** Segment 2: the code field named on the parent. */
  readonly code: string;
  /** The object `via` references. */
  readonly parent: string;
  /** The parent's fields. */
  readonly parentFields: Record<string, unknown>;
}

/**
 * [ADR-0144 D2, amended] (a) The refusal of a record-mode amount whose
 * `currencyField` path `VIA.CODE` names, as segment 2, no field of the parent
 * or a field that holds no ISO 4217 code; `undefined` when segment 2 is a code
 * field ({@link isRecordCurrencyCodeField}). Segment 1 is the amount's own
 * object's to judge (`ObjectSchema`), and the caller has resolved it to
 * `parent`.
 */
export function recordCurrencyFollowedCodeError(input: RecordCurrencyFollowedCode): string | undefined {
  const { object, field, via, code, parent, parentFields } = input;
  const where = `Object '${object}' field '${field}' currencyConfig.currencyField`;
  const target = hasOwnKey(parentFields, code) ? parentFields[code] : undefined;
  if (!isRecord(target)) {
    return `${where}: '${via}.${code}' follows '${parent}', the object the master_detail `
      + `'${via}' references, and '${parent}' declares no field '${code}', so the amount `
      + `has no code to follow. Name the field of '${parent}' that holds its ISO 4217 code — `
      + `${codeFieldCandidates(parentFields)}.`;
  }
  if (isRecordCurrencyCodeField(target)) return undefined;
  const codeTypes = [...VALUE_DOMAIN_FIELD_TYPES].map((t) => `\`${t}\``).join(' or ');
  return `${where}: '${via}.${code}' follows '${parent}.${code}', a `
    + `'${String(target.type)}' field that does not hold an ISO 4217 code, so a write could store any value as `
    + `the currency. A followed code field is a ${codeTypes} field declaring \`valueDomain: 'iso_4217_currency'\` `
    + `on '${parent}' — ${codeFieldCandidates(parentFields)}.`;
}

/** A `summary` declaring `currencyMode: 'record'`, and the child amount it rolls up. */
export interface RecordCurrencyRecordRollup {
  /** The object declaring the summary. */
  readonly object: string;
  /** The summary field. */
  readonly field: string;
  /** `summaryOperations.function`. */
  readonly fn: string;
  /** `summaryOperations.object`. */
  readonly childObject: string;
  /** `summaryOperations.field`. */
  readonly childField: string;
}

/**
 * [ADR-0144 D6, amended] The head of every (c) refusal: a `record` roll-up
 * that is not the admitted one, followed by `why`.
 */
export function recordCurrencyRecordRollupError(rollup: RecordCurrencyRecordRollup, why: string): string {
  return `Object '${rollup.object}' field '${rollup.field}' currencyConfig: \`currencyMode: 'record'\` on a summary is admitted `
    + `only for a roll-up through a master_detail whose child amounts follow this record's currency through that `
    + `very field (\`currencyField: 'MASTER_DETAIL_FIELD.CODE_FIELD'\` on the child amount). This summary rolls up `
    + `${rollup.fn}(${rollup.childObject}.${rollup.childField}), and ${why}`;
}

/**
 * Why a child amount that follows no parent cannot be the subject of a
 * `record` roll-up, and what to declare instead.
 */
function unfollowedAmountReason(childObject: string, childField: string, def: unknown): string {
  const named = `'${childObject}.${childField}'`;
  const config = isRecord(def) && isRecord(def.currencyConfig) ? def.currencyConfig : undefined;
  if (config?.currencyMode === 'record' && typeof config.currencyField === 'string') {
    return `${named} is in each '${childObject}' record's own currency (the code in '${config.currencyField}'), so the `
      + 'roll-up would add amounts in several currencies. Make the child amount follow this record '
      + '(`currencyField: \'MASTER_DETAIL_FIELD.CODE_FIELD\'`), or roll up a stored home-currency amount of the child '
      + 'instead and declare that currency.';
  }
  if (config?.currencyMode === 'fixed' && typeof config.defaultCurrency === 'string') {
    return `${named} is fixed to ${config.defaultCurrency}, so the total is in ${config.defaultCurrency} whatever this `
      + `record's code holds. Declare \`currencyConfig: { currencyMode: 'fixed', defaultCurrency: '${config.defaultCurrency}' }\` `
      + 'on the summary instead.';
  }
  return `${named} declares no currency that follows this record, so the total is not in the currency this record's `
    + 'code holds. Delete `currencyConfig` on the summary, or declare `currencyMode: \'fixed\'` if every amount it reads '
    + 'is in one currency.';
}

/**
 * [ADR-0144 D6, amended] (c), the unfollowed arm: a `currencyMode: 'record'`
 * roll-up over a child amount `childDef` that follows no parent (its own code
 * field, a `fixed` code, or no currency at all), so the total is not in the
 * currency the summary's object holds.
 */
export function recordCurrencyUnfollowedRollupError(rollup: RecordCurrencyRecordRollup, childDef: unknown): string {
  return recordCurrencyRecordRollupError(rollup, unfollowedAmountReason(rollup.childObject, rollup.childField, childDef));
}

/** A field's `currencyConfig`, when it is an object. */
function currencyConfigOf(def: unknown): Record<string, unknown> | undefined {
  return isRecord(def) && isRecord(def.currencyConfig) ? def.currencyConfig : undefined;
}

/**
 * [ADR-0144 D5, D8 rule 5] Is `def` a field the engine alone writes a home
 * amount into: a stored `currency` field in `dynamic` mode (an absent mode is
 * `dynamic`), `readonly: true` and with no `expression`? The object door's
 * reading of a `homeAmount.field` target (`refuseDishonestHomeAmount`,
 * `data/object.zod.ts`).
 */
function isStoredHomeField(def: unknown): boolean {
  if (!isRecord(def) || def.type !== 'currency') return false;
  const mode = currencyConfigOf(def)?.currencyMode ?? 'dynamic';
  return mode === 'dynamic' && def.readonly === true && def.expression === undefined;
}

/** Does `def` declare a `homeAmount` whose `field` is `target`, where a `homeAmount` is valid: on a `record`-mode `currency` amount? */
function claimsHomeField(def: unknown, target: string): boolean {
  const config = currencyConfigOf(def);
  return isRecord(def) && def.type === 'currency' && config?.currencyMode === 'record'
    && isRecord(config.homeAmount) && config.homeAmount.field === target;
}

/**
 * [ADR-0144 D5] The amount field of `fields` whose `currencyConfig.homeAmount`
 * stores its home-currency value in `field`, or `undefined` when `field` is
 * not a stored home amount: the reading the (d) refusal of a record-mode child
 * amount uses to name the home amount to roll up instead.
 *
 * A `homeAmount` counts only where it is valid as declared, the reading the
 * object door (`refuseDishonestHomeAmount`, `data/object.zod.ts`) guarantees
 * for an authored object: it sits on a `record`-mode `currency` amount, and its
 * `field` names another field of the same map that is a stored `currency`
 * field in `dynamic` mode, `readonly: true` and with no `expression`, claimed
 * by that one amount alone. So a map the object door never parsed (an
 * object's fields merged with an extension's, or an object as a server serves
 * it) cannot make a plain number, a `fixed` amount or a writable field a home
 * amount by naming it in a `homeAmount`. The `rateDate` and `rateField`
 * pointers say nothing about which currency `field` holds, and are not read.
 */
export function storedHomeAmountSourceOf(fields: Record<string, unknown>, field: string): string | undefined {
  if (!hasOwnKey(fields, field) || !isStoredHomeField(fields[field])) return undefined;
  const claimants = Object.keys(fields).filter((name) => name !== field && claimsHomeField(fields[name], field));
  return claimants.length === 1 ? claimants[0] : undefined;
}

/**
 * [ADR-0144 D8 rule 5, seat ruling record 7000258793] Is `def` an amount in the
 * organization's home currency by declaration: a stored `currency` field in
 * `dynamic` mode (an absent `currencyConfig` or `currencyMode` is `dynamic`)?
 * One of the two child fields (d) admits ({@link isTenantCurrencyRollupSource}).
 *
 * `dynamic` means "the field has no currency of its own — amounts display in
 * the tenant default currency (the `localization.currency` setting)"
 * (`CurrencyConfigSchema.currencyMode`), the one setting ADR-0144 D4 names the
 * home currency, so every row of such a field is in that currency and a total
 * of them is too. A stored home amount ({@link storedHomeAmountSourceOf}) is
 * one such field (D8 rule 5: "the home field is a `dynamic`-mode currency
 * field"). A `record` or `fixed` amount, a plain `number`, a `formula` and a
 * `summary` are not: the first two name another currency, and the others
 * declare no `currency` amount the roll-up reads (a summary that declares
 * `dynamic` itself is {@link isTenantCurrencySummary}'s).
 */
export function isTenantCurrencyAmount(def: unknown): boolean {
  if (!isRecord(def) || def.type !== 'currency') return false;
  return (currencyConfigOf(def)?.currencyMode ?? 'dynamic') === 'dynamic';
}

/** The functions of a roll-up that reads a child amount: every `summaryOperations.function` but `count`. */
const AMOUNT_ROLLUP_FUNCTIONS: ReadonlySet<string> = new Set(['sum', 'min', 'max', 'avg']);

/**
 * [#39070, seat word 7606566574] Is `def` a `summary` that declares itself an
 * amount in the home currency: a `sum` / `min` / `max` / `avg` roll-up
 * declaring a `currencyConfig` in `dynamic` mode (an absent `currencyMode` is
 * `dynamic`, so `{}` counts)? A summary with no `currencyConfig` carries no
 * currency, and a `count` counts rows, so neither is one.
 *
 * One link only: the summary's own declaration is read and trusted, because
 * both doors judge that summary's own (d) (`defineStack` and the engine
 * registry, in both registration orders). So an ACYCLIC chain of such
 * summaries ends, link by link, at a `currency` field in `dynamic` mode, the
 * amount {@link isTenantCurrencyAmount} admits. A chain that returns to a
 * summary already on it (a summary rolling up itself through a self
 * `master_detail`, or two objects rolling up each other) has no such amount
 * behind it; the doors refuse it with {@link dynamicRollupChainDefectOf} and
 * {@link recordCurrencyDynamicRollupChainError}, not this one-link test.
 */
export function isTenantCurrencySummary(def: unknown): boolean {
  if (!isRecord(def) || def.type !== 'summary') return false;
  const ops = def.summaryOperations;
  if (!isRecord(ops) || typeof ops.function !== 'string' || !AMOUNT_ROLLUP_FUNCTIONS.has(ops.function)) return false;
  const config = currencyConfigOf(def);
  return config !== undefined && (config.currencyMode ?? 'dynamic') === 'dynamic';
}

/**
 * [ADR-0144 D8 rule 5; #39070] The test (d) reads for the child field a
 * `dynamic` summary may roll up: an amount in the home currency
 * ({@link isTenantCurrencyAmount}), or a summary that declares itself one
 * ({@link isTenantCurrencySummary}).
 */
export function isTenantCurrencyRollupSource(def: unknown): boolean {
  return isTenantCurrencyAmount(def) || isTenantCurrencySummary(def);
}

/** What ends a chain of `dynamic` summaries at no amount in the home currency ({@link dynamicRollupChainDefectOf}). */
export type DynamicRollupChainDefect =
  /** The chain returns to a summary already on it: `OBJECT.FIELD` names from that summary back to itself. */
  | { readonly cycle: readonly string[] }
  /** A lower link (`OBJECT.FIELD`) is a `dynamic` summary over a child field that is neither kind (d) admits. */
  | { readonly broken: string; readonly child: string };

/**
 * [#39070, L1 R1 and L2 on PR #40722] Walk the chain under a `dynamic` roll-up
 * whose child is a {@link isTenantCurrencySummary}, and answer what ends it at
 * no amount in the home currency, or `undefined` when nothing does.
 *
 * From `start` (an `OBJECT.FIELD` summary), each step reads the link's child
 * field through `fieldsOf`. A `currency` amount in `dynamic` mode
 * ({@link isTenantCurrencyAmount}) ends the chain well. A child that is itself
 * such a summary is the next link. A child that is already on the walk closes a
 * `cycle`: `['node.total', 'node.total']` for a summary that rolls up itself
 * through a self `master_detail`, `['a.x', 'b.y', 'a.x']` for two objects that
 * roll up each other. A child of any other kind makes that link `broken` (a
 * lower link's own (d) refusal, which a door may hold grandfathered for a
 * stored row). An object `fieldsOf` cannot resolve, or a field it does not
 * hold, is no verdict. Each step visits a new summary, so the walk ends.
 */
export function dynamicRollupChainDefectOf(
  start: { readonly object: string; readonly field: string },
  fieldsOf: (object: string) => Record<string, unknown> | undefined,
): DynamicRollupChainDefect | undefined {
  const path: string[] = [];
  let object = start.object;
  let field = start.field;
  for (;;) {
    const key = `${object}.${field}`;
    path.push(key);
    const fields = fieldsOf(object);
    const def = fields !== undefined && hasOwnKey(fields, field) ? fields[field] : undefined;
    if (!isTenantCurrencySummary(def)) return undefined;
    const ops = (def as { summaryOperations: Record<string, unknown> }).summaryOperations;
    if (typeof ops.object !== 'string' || typeof ops.field !== 'string') return undefined;
    const childKey = `${ops.object}.${ops.field}`;
    const seen = path.indexOf(childKey);
    if (seen >= 0) return { cycle: [...path.slice(seen), childKey] };
    const childFields = fieldsOf(ops.object);
    if (childFields === undefined || !hasOwnKey(childFields, ops.field)) return undefined;
    const childDef = childFields[ops.field];
    if (isTenantCurrencyAmount(childDef)) return undefined;
    if (!isTenantCurrencySummary(childDef)) return { broken: key, child: childKey };
    object = ops.object;
    field = ops.field;
  }
}

/** The fields of `fields` that {@link isTenantCurrencyAmount} admits, as the (d) prescription names them. */
function tenantCurrencyAmountsOf(fields: Record<string, unknown>): string[] {
  return Object.keys(fields).filter((name) => isTenantCurrencyAmount(fields[name]));
}

/**
 * [#39070] Why a child `summary` is not a field (d) admits, and what to
 * declare instead; `undefined` when `childDef` is no summary, or one whose
 * `fixed` declaration the general arms already word.
 */
function summaryChildReason(
  rollup: RecordCurrencyRecordRollup,
  named: string,
  childDef: unknown,
  amounts: readonly string[],
): string | undefined {
  if (!isRecord(childDef) || childDef.type !== 'summary') return undefined;
  const ops = isRecord(childDef.summaryOperations) ? childDef.summaryOperations : undefined;
  if (ops?.function === 'count') {
    return `${named} is a 'count' summary: it counts rows and is not an amount in any currency. Delete \`currencyConfig\` `
      + 'on this summary.';
  }
  const config = currencyConfigOf(childDef);
  const otherwise = `roll up an amount of '${rollup.childObject}' in the home currency`
    + `${amounts.length > 0 ? ` (${amounts.map((h) => `'${h}'`).join(', ')})` : ''}, or delete \`currencyConfig\` on this summary.`;
  if (config === undefined) {
    // A summary with no `currencyConfig` carries no currency; one that rolls
    // up an amount in the home currency says so itself.
    return `${named} is a 'summary' field with no \`currencyConfig\`, so it carries no currency. When it rolls up an amount `
      + `in the home currency, declare \`currencyConfig: { currencyMode: 'dynamic' }\` on ${named} too, and this roll-up of `
      + `it is admitted; otherwise ${otherwise}`;
  }
  if (config.currencyMode === 'record') {
    return `${named} is a summary in its own record's currency (\`currencyMode: 'record'\`), not the home currency. `
      + `Instead, ${otherwise}`;
  }
  return undefined;
}

/**
 * [ADR-0144 D6, D8 rule 5; #39070] (d): a `summary` (`sum`, `min`, `max`, `avg`)
 * declaring `currencyMode: 'dynamic'` (or a `currencyConfig` with no
 * `currencyMode`) rolls up `childDef`, a field of `childFields` that is neither
 * an amount in the home currency nor a summary declaring itself one
 * ({@link isTenantCurrencyRollupSource}), with the declaration the child field
 * does support. The faces draw a `dynamic` summary
 * in the organization's home currency, which the amounts it reads are not
 * known to be in.
 */
export function recordCurrencyDynamicRollupNotHomeError(
  rollup: RecordCurrencyRecordRollup,
  childFields: Record<string, unknown>,
  childDef: unknown,
): string {
  const named = `'${rollup.childObject}.${rollup.childField}'`;
  const config = currencyConfigOf(childDef);
  const declaredHome = isRecord(config?.homeAmount) && typeof config.homeAmount.field === 'string' ? config.homeAmount.field : undefined;
  const home = declaredHome !== undefined && storedHomeAmountSourceOf(childFields, declaredHome) === rollup.childField
    ? declaredHome
    : undefined;
  const amounts = tenantCurrencyAmountsOf(childFields);
  const kind = isRecord(childDef) && typeof childDef.type === 'string' ? `a '${childDef.type}' field` : 'not a field';
  // A `currency` child reaches this arm only with a mode that is neither
  // `dynamic` nor a well-formed `record` / `fixed`, so the words name what its
  // `currencyConfig` lacks rather than its type alone.
  const mode = config?.currencyMode;
  const defect = !isRecord(childDef) || childDef.type !== 'currency'
    ? kind
    : mode === 'fixed'
      ? 'a \'currency\' field in `fixed` mode with no `defaultCurrency` code (the currency it is fixed to is missing)'
      : `a 'currency' field whose \`currencyMode\` ${typeof mode === 'string' ? `'${mode}'` : String(mode)} is none of `
        + '`dynamic`, `fixed` and `record`';
  const why = summaryChildReason(rollup, named, childDef, amounts) ?? (config?.currencyMode === 'record'
    ? `${named} is an amount in ${typeof config.currencyField === 'string' && config.currencyField.includes('.') ? 'its parent\'s' : 'each record\'s own'} `
      + `currency (\`currencyMode: 'record'\`), not the home currency. `
      + (home !== undefined
        ? `Roll up its stored home amount '${rollup.childObject}.${home}' instead, `
        : 'Roll up a stored home amount of the child instead (declare `homeAmount` on the amount), ')
      + 'or, when the amounts follow this record through the master_detail the roll-up runs through, declare '
      + '`currencyMode: \'record\'` naming this object\'s own code field.'
    : config?.currencyMode === 'fixed' && typeof config.defaultCurrency === 'string'
      ? `${named} is fixed to ${config.defaultCurrency}. Declare \`currencyConfig: { currencyMode: 'fixed', defaultCurrency: `
        + `'${config.defaultCurrency}' }\` on the summary instead.`
      : `${named} is ${defect}, not a \`currency\` field in \`dynamic\` mode, so its rows are not known to be in the home currency. `
        + (amounts.length > 0
          ? `The amounts of '${rollup.childObject}' in the home currency are ${amounts.map((h) => `'${h}'`).join(', ')}; `
            + 'roll up one of them, '
          : `'${rollup.childObject}' has no amount in the home currency; `)
        + 'or delete `currencyConfig` on the summary, or declare `currencyMode: \'fixed\'` if every amount it reads is in '
        + 'one currency.');
  return dynamicRollupHead(rollup) + why;
}

/** The head of every (d) refusal: what a `dynamic` roll-up may read, and what this one reads. */
function dynamicRollupHead(rollup: RecordCurrencyRecordRollup): string {
  return `Object '${rollup.object}' field '${rollup.field}' currencyConfig: \`currencyMode: 'dynamic'\` on a summary is `
    + 'admitted only for a roll-up of an amount in the organization\'s home currency: a child `currency` field in '
    + '`dynamic` mode (an absent `currencyMode` is `dynamic`), a stored home amount included, whose every row is in that '
    + 'currency, or a child `sum` / `min` / `max` / `avg` summary that itself declares `currencyMode: \'dynamic\'` and '
    + 'whose own chain ends at such an amount. '
    + `This summary rolls up ${rollup.fn}(${rollup.childObject}.${rollup.childField}), and `;
}

/**
 * [#39070, L1 R1 and L2 on PR #40722] (d), the chain arm: a `dynamic` roll-up
 * over a child summary that declares `dynamic`, whose chain of such summaries
 * ends at no amount in the home currency ({@link dynamicRollupChainDefectOf}):
 * it returns to itself, or a lower link reads a field (d) does not admit.
 */
export function recordCurrencyDynamicRollupChainError(rollup: RecordCurrencyRecordRollup, defect: DynamicRollupChainDefect): string {
  if ('cycle' in defect) {
    const loop = defect.cycle.map((k) => `'${k}'`).join(' → ');
    return dynamicRollupHead(rollup)
      + (defect.cycle.length === 2
        ? `${loop}: the summary rolls up itself, `
        : `the chain of \`dynamic\` summaries ${loop} returns to where it started, `)
      + 'so no amount in the home currency is ever read and the total is in no currency. Roll up an amount in the home '
      + 'currency at one link of the chain, or delete `currencyConfig` on this summary.';
  }
  return dynamicRollupHead(rollup)
    + `its chain reaches '${defect.broken}', a \`dynamic\` summary over '${defect.child}', which is not an amount in the `
    + 'home currency, so this total is not known to be in that currency either. Make that link roll up an amount in the '
    + 'home currency first, or delete `currencyConfig` on this summary.';
}

// ── [ADR-0144 D5] `homeAmount.rateFrom` ───────────────────────────────────

/** A `homeAmount.rateFrom`, split: the lookup of the amount's own object, and the amount on the object it references. */
export interface HomeAmountRateFrom {
  readonly via: string;
  readonly amount: string;
}

/** Where a `homeAmount.rateFrom` is written, and what it names. */
export interface HomeAmountRateFromPointer extends HomeAmountRateFrom {
  /** The object declaring the amount. */
  readonly object: string;
  /** The amount field. */
  readonly field: string;
}

/** The `homeAmount` of a stored `record`-mode amount, where it names both result fields; `undefined` for any other field. */
function homeAmountOf(def: unknown): Record<string, unknown> | undefined {
  const config = currencyConfigOf(def);
  if (!isRecord(def) || def.type !== 'currency' || config?.currencyMode !== 'record') return undefined;
  const home = config.homeAmount;
  return isRecord(home) && typeof home.field === 'string' && typeof home.rateField === 'string' ? home : undefined;
}

/** The `homeAmount.rateFrom` of a stored `record`-mode amount, split; `undefined` when it declares none or it is no two-segment path. */
export function homeAmountRateFromOf(def: unknown): HomeAmountRateFrom | undefined {
  const pointer = homeAmountOf(def)?.rateFrom;
  const segments = typeof pointer === 'string' ? pointer.split('.') : [];
  return segments.length === 2 && segments[0] !== '' && segments[1] !== '' ? { via: segments[0]!, amount: segments[1]! } : undefined;
}

const rateFromHead = ({ object, field, via, amount }: HomeAmountRateFromPointer): string =>
  `Object '${object}' field '${field}' currencyConfig.homeAmount.rateFrom: '${via}.${amount}'`;

/** Can `def` carry a record to the one whose rate it takes over? */
const isRateFromLookup = (def: unknown): boolean => isRecord(def) && def.type === 'lookup' && def.multiple !== true
  && def.deleteBehavior === 'restrict' && typeof def.reference === 'string' && def.reference !== '';

/**
 * [ADR-0144 D5] The refusal of the first segment of a `homeAmount.rateFrom`,
 * against the fields of the amount's own object: it is a single-value `lookup`
 * that declares `deleteBehavior: 'restrict'`. `undefined` when it is one.
 *
 * `restrict` is written out because the default clears the lookup when the
 * named record is deleted, and a cleared lookup converts the amount again, at
 * the rate of its own document date. A `master_detail` is refused: it is always
 * filled, and it makes the record part of the one it names, not its reversal.
 */
export function homeAmountRateFromLookupError(pointer: HomeAmountRateFromPointer, fields: Record<string, unknown>): string | undefined {
  const { object, field, via, amount } = pointer;
  const def = via !== field && hasOwnKey(fields, via) ? fields[via] : undefined;
  if (isRateFromLookup(def)) return undefined;
  const names = Object.keys(fields).filter((name) => name !== field && isRateFromLookup(fields[name]));
  const remedy = `It starts at a single-value \`lookup\` field of '${object}' declaring \`deleteBehavior: 'restrict'\` — `
    + (names.length > 0
      ? `candidates: ${names.map((name) => `'${name}.${amount}'`).join(', ')}.`
      : `it has none; declare one, e.g. \`reverses: Field.lookup('${object}', { deleteBehavior: 'restrict' })\`.`);
  if (!isRecord(def)) return `${rateFromHead(pointer)} starts at '${via}', which names no other field of '${object}'. ${remedy}`;
  if (def.type !== 'lookup') {
    return `${rateFromHead(pointer)} starts at '${via}', a '${String(def.type)}' field of '${object}'`
      + `${def.type === 'master_detail' ? ', which makes the record part of the one it names' : ''}. ${remedy}`;
  }
  if (def.multiple === true) {
    return `${rateFromHead(pointer)} starts at '${via}', a lookup that holds several records, and an amount takes over one rate. ${remedy}`;
  }
  if (typeof def.reference !== 'string' || def.reference === '') {
    return `${rateFromHead(pointer)} starts at '${via}', a lookup that names no object. Give it a \`reference\`.`;
  }
  return `${rateFromHead(pointer)} starts at '${via}', a lookup that does not declare \`deleteBehavior: 'restrict'\`. Deleting the `
    + `record it names would ${def.deleteBehavior === 'cascade' ? 'delete this one with it' : 'clear it, and the amount would convert again at the rate of its own document date'}. `
    + `Add \`deleteBehavior: 'restrict'\` to '${via}'.`;
}

/**
 * [ADR-0144 D5] The refusal of the second segment of a `homeAmount.rateFrom`,
 * against the fields of `target`, the object its lookup references: it is a
 * stored `record`-mode amount that declares its own `homeAmount`, so the named
 * record stores a rate. Two amounts sharing one rate field take it over from
 * amounts that share one too. `undefined` when both hold.
 */
export function homeAmountRateFromAmountError(
  pointer: HomeAmountRateFromPointer,
  fields: Record<string, unknown>,
  target: string,
  targetFields: Record<string, unknown>,
): string | undefined {
  const { field, via, amount } = pointer;
  const rateFieldOf = (name: string): unknown => (hasOwnKey(targetFields, name) ? homeAmountOf(targetFields[name])?.rateField : undefined);
  const rate = rateFieldOf(amount);
  if (rate === undefined) {
    const names = Object.keys(targetFields).filter((name) => homeAmountOf(targetFields[name]) !== undefined);
    return `${rateFromHead(pointer)} takes the rate of '${target}.${amount}', `
      + (hasOwnKey(targetFields, amount)
        ? 'which stores none: it is not a `currency` field with `currencyMode: \'record\'` and its own `homeAmount`. '
        : `and '${target}' declares no field '${amount}'. `)
      + (names.length > 0
        ? `Name an amount of '${target}' that stores its rate — candidates: ${names.map((name) => `'${via}.${name}'`).join(', ')}.`
        : `'${target}' has no amount that stores its rate; declare \`homeAmount\` on the amount, or delete \`rateFrom\`.`);
  }
  const own = homeAmountOf(fields[field])?.rateField;
  for (const [name, def] of Object.entries(fields)) {
    if (name === field) break;
    const other = homeAmountOf(def)?.rateField === own ? homeAmountRateFromOf(def) : undefined;
    if (other?.via !== via || other.amount === amount) continue;
    const otherRate = rateFieldOf(other.amount);
    if (otherRate === undefined || otherRate === rate) continue;
    return `${rateFromHead(pointer)} takes the rate in '${target}.${String(rate)}', and '${name}', which stores its rate in the same field `
      + `'${String(own)}', takes the one in '${target}.${String(otherRate)}'. One column cannot store both: give '${field}' its own rate field.`;
  }
  return undefined;
}
