// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168, epic phase 2] The row-level half of the access impact: whether a
 * proposed change alters the row-level rules a person's reads of an object are
 * under: brings the first one, takes the last one away, or trades some for others.
 *
 * ## Why a set that only adds can show a person fewer records
 *
 * Object, field and app grants add up across the sets a person holds.
 * Row-level rules do not: they narrow what the grants opened (ADR-0090,
 * Consequences: "sharing only widens, RLS only narrows"). An object no
 * applicable rule names is not narrowed at all, so the FIRST read rule to
 * reach a person limits an object they read whole until then, and taking off
 * the set that carried the only rule lifts it.
 *
 * Once one applies, the rules are alternatives: a record matching any of them
 * shows. So a rule that ARRIVES beside others can only show more, and one that
 * GOES AWAY while others stay can hide the records only it matched. An
 * object's own default row scope counts as a rule here: it applies while the
 * held sets are silent, so the first set that carries a rule replaces it.
 * Two sets that carry the same predicate give one rule, not two.
 *
 * ## What it says, and what it does not
 *
 * It names the object and the sets whose rules apply. It never evaluates a
 * rule, so it cannot say which records, or how many: a person MAY see fewer.
 *
 * It says `*` in place of an object's name only where nothing but rules written
 * for every object limits the person there, before the change and after it. An
 * object with a rule of its own, its own default row scope included, is named
 * even when the rule that comes or goes is written for every object: what
 * happens there is not what happens to the others.
 *
 * It decides no access. Applicability is read as the enforcement reads it
 * (`RLSCompiler.getApplicablePolicies` and the Layer 1 gate of
 * `computeLayeredRlsFilter`, `@objectstack/plugin-security`), and
 * `access-impact-door.http.pin.test.ts` (`@objectstack/runtime`) holds the two
 * equal on the cases it lists: each compares this answer with the rows the
 * enforcement's composed read filter leaves.
 */

import { isTenancyDisabled } from '@objectstack/spec/data';
import { holdsSuperuserBypass } from './effective-object-permissions.js';

type AnyRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is AnyRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One object whose row-level rules a change alters for a person, and the sets that carry the rules involved. */
export interface RecordRuleChange {
  /** The object, or `*` where only rules written for every object limit it, before and after. */
  readonly object: string;
  readonly permissionSets: string[];
}

/**
 * Whether a row-level rule is one the reads of `object` meet: switched on,
 * written for the object (or for every object), for reads, and for a position
 * the person holds.
 */
function recordRuleMeetsReads(rule: unknown, object: string, heldPositions: readonly string[]): rule is AnyRecord {
  if (!isRecord(rule) || rule.enabled === false) return false;
  if (rule.object !== object && rule.object !== '*') return false;
  if (rule.operation !== 'select' && rule.operation !== 'all') return false;
  const domain = rule.positions;
  return !Array.isArray(domain) || domain.length === 0 || domain.some((p) => heldPositions.includes(p as string));
}

/** Whether a rule carries a `using` predicate: one that only checks what is written narrows no read. */
const hidesRecords = (rule: AnyRecord): boolean => typeof rule.using === 'string' && rule.using.trim() !== '';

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

/** Rules by predicate: the sets that carry each, and whether it is written for every object. */
type Rules = ReadonlyMap<string, { readonly sets: ReadonlySet<string>; readonly everyObject: boolean }>;

/** The row-level rules a person's reads of one object meet. */
interface Met {
  /** The rules that limit the reads, the object's own default scope (which no set carries) included. Empty: none does. */
  readonly limits: Rules;
  /** Every rule of a held set the reads meet, one that only checks writes included: any of them silences the default scope. */
  readonly held: Rules;
}

function rulesMet(sets: readonly AnyRecord[], object: string, schema: unknown, heldPositions: readonly string[]): Met {
  const none: Rules = new Map();
  if (bypassLiftsRecordRules(schema) && sets.some((s) => holdsSuperuserBypass(s, object, 'view'))) return { limits: none, held: none };
  const held = new Map<string, { sets: Set<string>; everyObject: boolean }>();
  for (const set of sets) {
    for (const rule of rulesOf(set)) {
      if (!recordRuleMeetsReads(rule, object, heldPositions)) continue;
      const using = hidesRecords(rule) ? String(rule.using).trim() : '';
      const known = held.get(using) ?? { sets: new Set<string>(), everyObject: true };
      known.sets.add(String(set.name));
      held.set(using, { sets: known.sets, everyObject: known.everyObject && rule.object === '*' });
    }
  }
  if (held.size > 0) return { limits: new Map([...held].filter(([using]) => using !== '')), held };
  // The object's own default row scope applies where the held sets are silent.
  const scope = isRecord(schema) && isRecord(schema.defaultRowScope) ? { ...schema.defaultRowScope, object } as AnyRecord : undefined;
  return scope && recordRuleMeetsReads(scope, object, heldPositions) && hidesRecords(scope)
    ? { limits: new Map([[String(scope.using).trim(), { sets: new Set<string>(), everyObject: false }]]), held }
    : { limits: none, held };
}

/** What a change does to the row-level rules of the objects a person reads before and after it. */
export interface RecordRuleComparison {
  /** No rule before, some after: they may see fewer records. */
  readonly limited: RecordRuleChange[];
  /** Some before, none after: they may see more. */
  readonly lifted: RecordRuleChange[];
  /** A rule goes away while others stay, or the object's own scope takes over: they may see fewer. */
  readonly reduced: RecordRuleChange[];
  /** A rule arrives beside others, or in place of the object's own scope: they may see more. */
  readonly widened: RecordRuleChange[];
}

const carriedBySets = (rules: Rules): boolean => [...rules.values()].some((r) => r.sets.size > 0);

/** Every rule is written for every object: no rule of one object's own, nor its own default scope. */
const allForEveryObject = (rules: Rules): boolean => [...rules.values()].every((r) => r.everyObject);

/** Changes gathered per object, the sets of each merged. */
class Changes {
  private readonly byObject = new Map<string, Set<string>>();

  /**
   * `rules` changed on `object`: names the sets that carry them, or, for the
   * object's own scope, those of `cause`. `across` is what limits the reads on
   * the other side of the change.
   */
  add(object: string, rules: Rules, cause: Rules, across: Rules): void {
    const named = [...(carriedBySets(rules) ? rules : cause).values()];
    if (named.length === 0) return;
    const key = allForEveryObject(rules) && allForEveryObject(across) ? '*' : object;
    const names = this.byObject.get(key) ?? new Set<string>();
    for (const rule of named) for (const name of rule.sets) names.add(name);
    this.byObject.set(key, names);
  }

  list(): RecordRuleChange[] {
    return [...this.byObject].map(([object, names]) => ({ object, permissionSets: [...names].sort() }))
      .sort((a, b) => (a.object < b.object ? -1 : 1));
  }
}

const without = (rules: Rules, others: Rules): Rules => new Map([...rules].filter(([using]) => !others.has(using)));

/**
 * What a change does to the row-level rules of every object a person reads
 * both before and after it. An object whose read itself opens or closes is the
 * object line's, not this one's.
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
}): RecordRuleComparison {
  const objects = new Set<string>();
  for (const set of [...input.before, ...input.after]) {
    for (const rule of rulesOf(set)) {
      if (!isRecord(rule) || typeof rule.object !== 'string') continue;
      if (rule.object !== '*') objects.add(rule.object);
      else for (const object of input.objects) if (object !== '*') objects.add(object);
    }
  }
  const limited = new Changes();
  const lifted = new Changes();
  const reduced = new Changes();
  const widened = new Changes();
  for (const object of objects) {
    if (!input.readsBefore(object) || !input.readsAfter(object)) continue;
    const schema = input.schemaOf(object);
    const was = rulesMet(input.before, object, schema, input.positions);
    const is = rulesMet(input.after, object, schema, input.positions);
    const gone = without(was.limits, is.limits);
    const come = without(is.limits, was.limits);
    if (is.limits.size > 0 && (was.limits.size === 0 || gone.size > 0)) {
      const into = was.limits.size === 0 && carriedBySets(come) ? limited : reduced;
      if (gone.size > 0) into.add(object, gone, is.held, is.limits);
      else into.add(object, come, was.held, was.limits);
    }
    if (was.limits.size > 0 && (is.limits.size === 0 || come.size > 0)) {
      const into = is.limits.size === 0 && carriedBySets(gone) ? lifted : widened;
      if (come.size > 0) into.add(object, come, was.held, was.limits);
      else into.add(object, gone, is.held, is.limits);
    }
  }
  return { limited: limited.list(), lifted: lifted.list(), reduced: reduced.list(), widened: widened.list() };
}

/** Two lists of changes as one, an object named in both once. */
export function mergeRecordRuleChanges(a: readonly RecordRuleChange[], b: readonly RecordRuleChange[]): RecordRuleChange[] {
  const byObject = new Map<string, Set<string>>();
  for (const change of [...a, ...b]) {
    byObject.set(change.object, new Set([...(byObject.get(change.object) ?? []), ...change.permissionSets]));
  }
  return [...byObject].map(([object, names]) => ({ object, permissionSets: [...names].sort() }))
    .sort((x, y) => (x.object < y.object ? -1 : 1));
}

/** What one notice per object says: how many people it reaches, and the sets whose rules do it. */
export function recordRuleNoticeParams(
  perPerson: ReadonlyArray<readonly RecordRuleChange[]>,
): Array<{ object: string; permissionSets: string[]; people: number }> {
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
    .map(([object, acc]) => ({ object, permissionSets: [...acc.sets].sort(), people: acc.people }));
}
