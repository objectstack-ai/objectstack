// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168, epic phase 2] The row-level half of the access impact: whether a
 * proposed change brings a person's reads of an object under a row-level rule
 * they are not under today, or takes the last such rule away.
 *
 * ## Why a set that only adds can show a person fewer records
 *
 * Object, field and app grants add up across the sets a person holds.
 * Row-level rules do not: they narrow what the grants opened (ADR-0090,
 * Consequences: "sharing only widens, RLS only narrows"). An object no
 * applicable rule names is not narrowed at all, so the FIRST read rule to
 * reach a person limits an object they read whole until then. Once one
 * applies, further rules are alternatives (a record matching any of them
 * shows), so a second rule takes nothing. The reverse holds too: taking off
 * the set that carried the only rule lifts it.
 *
 * ## What it says, and what it does not
 *
 * It names the object and the sets whose rules apply. It never evaluates a
 * rule, so it cannot say which records, or how many: a person MAY see fewer.
 *
 * It decides no access. Applicability is read as the enforcement reads it
 * (`RLSCompiler.getApplicablePolicies` and the Layer 1 gate of
 * `computeLayeredRlsFilter`, `@objectstack/plugin-security`), and
 * `access-impact-door.http.pin.test.ts` (`@objectstack/runtime`) holds the two
 * equal: each case compares this answer with the explain door's `rls` layer.
 */

import { isTenancyDisabled } from '@objectstack/spec/data';
import { holdsSuperuserBypass } from './effective-object-permissions.js';

type AnyRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is AnyRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One object a change newly limits (or stops limiting) by row-level rule, and the sets whose rules do it. */
export interface RecordRuleChange {
  /** The object, or `*` where the rule is written for every object. */
  readonly object: string;
  readonly permissionSets: string[];
}

/**
 * Whether a row-level rule limits which records of `object` its holder READS:
 * switched on, written for the object (or for every object), for reads, for a
 * position the person holds, and with a `using` predicate (a rule that only
 * checks what is written narrows no read).
 */
export function recordRuleLimitsReads(rule: unknown, object: string, heldPositions: readonly string[]): boolean {
  if (!isRecord(rule) || rule.enabled === false) return false;
  if (rule.object !== object && rule.object !== '*') return false;
  if (rule.operation !== 'select' && rule.operation !== 'all') return false;
  if (typeof rule.using !== 'string' || rule.using.trim() === '') return false;
  const domain = rule.positions;
  return !Array.isArray(domain) || domain.length === 0 || domain.some((p) => heldPositions.includes(p as string));
}

/**
 * Whether a View All or Modify All holder reads past the row-level rules of
 * this object: only on a private, deployment-level or auth-managed one. On any
 * other object the rules bind that holder too.
 */
export function bypassLiftsRecordRules(schema: unknown): boolean {
  if (!isRecord(schema)) return false;
  return (isRecord(schema.access) && schema.access.default === 'private')
    || isTenancyDisabled(schema)
    || (isRecord(schema.systemFields) && schema.systemFields.tenant === false)
    || schema.managedBy === 'better-auth';
}

const rulesOf = (set: AnyRecord): unknown[] => (Array.isArray(set.rowLevelSecurity) ? set.rowLevelSecurity : []);

/** The rules that limit the reads of `object` for a holder of `sets`; `undefined`: none does. */
function limitsOn(
  sets: readonly AnyRecord[],
  object: string,
  schema: unknown,
  heldPositions: readonly string[],
): { permissionSets: string[]; everyObject: boolean } | undefined {
  if (bypassLiftsRecordRules(schema) && sets.some((s) => holdsSuperuserBypass(s, object, 'view'))) return undefined;
  const permissionSets: string[] = [];
  let everyObject = true;
  for (const set of sets) {
    const rules = rulesOf(set).filter((r) => recordRuleLimitsReads(r, object, heldPositions));
    if (rules.length === 0) continue;
    if (rules.some((r) => (r as AnyRecord).object === object)) everyObject = false;
    const name = String(set.name);
    if (!permissionSets.includes(name)) permissionSets.push(name);
  }
  if (permissionSets.length > 0) return { permissionSets: permissionSets.sort(), everyObject };
  // The object's own default row scope applies where the held sets are silent.
  const scope = isRecord(schema) ? schema.defaultRowScope : undefined;
  return isRecord(scope) && recordRuleLimitsReads({ ...scope, object }, object, heldPositions)
    ? { permissionSets: [], everyObject: false }
    : undefined;
}

/**
 * The objects a person reads both before and after the change whose records a
 * row-level rule limits only after it (`limited`) or only before it
 * (`lifted`). An object whose read itself opens or closes is the object
 * line's, not this one's.
 */
export function compareRecordRules(input: {
  readonly before: readonly AnyRecord[];
  readonly after: readonly AnyRecord[];
  readonly positions: readonly string[];
  /** Every object the person's sets reach by name, for a rule written for every object. */
  readonly objects: readonly string[];
  readonly schemaOf: (object: string) => unknown;
  readonly readsBefore: (object: string) => boolean;
  readonly readsAfter: (object: string) => boolean;
}): { limited: RecordRuleChange[]; lifted: RecordRuleChange[] } {
  const named = new Set<string>();
  for (const set of [...input.before, ...input.after]) {
    for (const rule of rulesOf(set)) {
      if (!isRecord(rule) || typeof rule.object !== 'string') continue;
      if (rule.object !== '*') named.add(rule.object);
      else for (const object of input.objects) if (object !== '*') named.add(object);
    }
  }
  const limited = new Map<string, Set<string>>();
  const lifted = new Map<string, Set<string>>();
  for (const object of named) {
    if (!input.readsBefore(object) || !input.readsAfter(object)) continue;
    const schema = input.schemaOf(object);
    const was = limitsOn(input.before, object, schema, input.positions);
    const is = limitsOn(input.after, object, schema, input.positions);
    if ((was === undefined) === (is === undefined)) continue;
    const [into, rules] = is ? [limited, is] : [lifted, was!];
    // The object's own default scope took over or gave way: no held set's rule is the cause.
    if (rules.permissionSets.length === 0) continue;
    const key = rules.everyObject ? '*' : object;
    const names = into.get(key) ?? new Set<string>();
    for (const name of rules.permissionSets) names.add(name);
    into.set(key, names);
  }
  const listed = (from: Map<string, Set<string>>): RecordRuleChange[] =>
    [...from].map(([object, names]) => ({ object, permissionSets: [...names].sort() })).sort((a, b) => (a.object < b.object ? -1 : 1));
  return { limited: listed(limited), lifted: listed(lifted) };
}

/** One notice per object, with how many people it reaches and the sets whose rules do it. */
export function recordRuleNotices<C extends string>(
  code: C,
  perPerson: ReadonlyArray<readonly RecordRuleChange[]>,
): Array<{ code: C; params: { object: string; permissionSets: string[]; people: number } }> {
  const byObject = new Map<string, { sets: Set<string>; people: number }>();
  for (const changes of perPerson) {
    for (const change of changes) {
      const acc = byObject.get(change.object) ?? { sets: new Set<string>(), people: 0 };
      for (const name of change.permissionSets) acc.sets.add(name);
      acc.people += 1;
      byObject.set(change.object, acc);
    }
  }
  return [...byObject].sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([object, acc]) => ({ code, params: { object, permissionSets: [...acc.sets].sort(), people: acc.people } }));
}
