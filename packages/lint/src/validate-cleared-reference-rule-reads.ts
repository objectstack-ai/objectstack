// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A reference a delete CLEARS, on an object with a validation rule that reads
 * through a reference: the delete of the referenced record is refused.
 *
 * ## Why
 *
 * Deleting a record clears each `set_null` reference to it with an UPDATE of the
 * referencing record, and that update runs the object's validation rules. It
 * resolves NO related record for them, on purpose (`resolvePredicateRelated`,
 * `@objectstack/objectql`: a system read there would let a rule's verdict tell
 * a deleter something about a record they cannot read). So a rule that reads
 * one hop through ANY reference meets the bare id, faults, and refuses the
 * update, and with it the delete (`referentialClearRefusal`). The person who
 * deletes reads only that other records still depend on the record, and to
 * contact their administrator; the rule, the reference and the repairs are in the
 * refusal's `developerMessage`. Both halves are in the metadata, so the author
 * hears it here, with the repairs that `developerMessage` prescribes, in its words.
 *
 * ## What is judged
 *
 * The reference: a `lookup` or `tree` whose `deleteBehavior` is `set_null`, the
 * spec's default for both, or a `user` field that declares it (one that declares
 * nothing is not cleared). ⛔ Not a `master_detail` (never cleared) and not a
 * required single-valued reference, which the engine restricts instead.
 *
 * The rule: one the clean-up update runs (`active`, `events` with `update`) and
 * that refuses a write (`severity: 'error'`; an advisory rule that faults is
 * skipped). The top-level rule's `events` and `severity` govern its branches,
 * as they do in the engine; a branch keeps its own `active`.
 *
 * Its predicates are followed as the engine follows them on that update
 * ({@link outcomesOf}): the cleared reference is `null`, a field the clean-up
 * keeps reads one value through `record` and `previous` ({@link casesOf}), a
 * plain read through a reference faults,
 * `has()` of one is `false` (the id has no such key), and a `when` picks the
 * branches it can reach. A rule none of whose reachable
 * predicates can fault is not reported. That is what leaves alone the guard the
 * refusal prescribes, and any other test that keeps the rule from the read once
 * the reference is empty. Each verdict was measured on the engine. A
 * `beforeUpdate` hook that changes another field during the clean-up is not read.
 *
 * Left to the checks that own them: a predicate that reads one reference both
 * through and as a value, or more than one hop deep, is refused on every write
 * and is an `expression-invalid` error; so is a field conditional
 * (`requiredWhen`, `readonlyWhen`, an option's `visibleWhen`) that reads
 * through a reference at all. A reference the platform injects (`owner_id` on
 * an object that does not declare it) is not reported: the author has no
 * `deleteBehavior` to change there.
 */

import { analyzeRelationshipTraversals, findTraversalConflicts, parseCelToAst } from '@objectstack/formula';
import { isMultiValueField, REFERENCE_VALUE_TYPES, referenceTargetOf } from '@objectstack/spec/data';
import { SystemFieldName } from '@objectstack/spec/system';
import { objectExtensionsByTarget, objectsAsServed, recordsOf } from './object-graph.js';
import { injectedColumnDefsFor } from './system-fields.js';
import { MAX_RULE_NESTING_DEPTH } from './validate-rule-compilability.js';

export const CLEARED_REFERENCE_RULE_READS = 'cleared-reference-rule-reads';

export interface ClearedReferenceRuleReadsFinding {
  severity: 'warning';
  rule: string;
  /** The cleared reference, e.g. `object 'crm_deal' · field 'account'`. */
  where: string;
  /** Config path of that field, at the object or the extension that adds it. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
/** The columns the platform writes on every update, a clean-up included. */
const STAMPED: ReadonlySet<string> = new Set([SystemFieldName.UPDATED_AT, SystemFieldName.UPDATED_BY]);
const nameOf = (v: AnyRec): string => (typeof v.name === 'string' && v.name ? v.name : '?');

/** What an expression can come to on the clean-up update; a value that is not a boolean counts as either. */
interface Outcomes {
  canBeTrue: boolean;
  canBeFalse: boolean;
  canFault: boolean;
}

const ANY: Outcomes = { canBeTrue: true, canBeFalse: true, canFault: false };
const only = (value: boolean): Outcomes => ({ canBeTrue: value, canBeFalse: !value, canFault: false });
const either = (list: readonly Outcomes[]): Outcomes => ({
  canBeTrue: list.some((o) => o.canBeTrue),
  canBeFalse: list.some((o) => o.canBeFalse),
  canFault: list.some((o) => o.canFault),
});
const negated = (o: Outcomes): Outcomes => ({ ...o, canBeTrue: o.canBeFalse, canBeFalse: o.canBeTrue });

/** The object's side of the question, for one cleared reference. */
interface CleanUp {
  isReference: (field: string) => boolean;
  /** The one field the update writes. */
  cleared: string;
  /** Is this a column of the object, declared or injected? The engine binds every one, a `null` one too. */
  isColumn: (field: string) => boolean;
  /** Does this column keep its stored value? Not the two the platform stamps, nor a stored computed one. */
  isKept: (field: string) => boolean;
  /** The values some kept fields are supposed to hold, in `record` and `previous` alike ({@link casesOf}). */
  supposed: ReadonlyMap<string, unknown>;
  /** The cleared reference, when it is `null` afterwards. A multi-value one keeps its other members. */
  emptied: string | undefined;
}

type Node = { op: string; args: unknown };
const isNode = (v: unknown): v is Node => isRec(v) && typeof v.op === 'string';

/**
 * The read `node` is: `a.b`, `a['b']`, or an `optional` `a.?b` / `a[?'b']`,
 * which reads a missing key as absent where the plain two fault.
 */
function memberOf(node: unknown): { receiver: unknown; name: string; optional: boolean } | undefined {
  if (!isNode(node) || !Array.isArray(node.args)) return undefined;
  const [receiver, member] = node.args as [unknown, unknown];
  const optional = node.op === '.?' || node.op === '[?]';
  const name = node.op === '.' || node.op === '.?'
    ? member
    : (node.op === '[]' || node.op === '[?]') && isNode(member) && member.op === 'value' ? member.args : undefined;
  return typeof name === 'string' ? { receiver, name, optional } : undefined;
}

const isRoot = (node: unknown, root: 'record' | 'previous'): boolean =>
  isNode(node) && node.op === 'id' && node.args === root;
const isNull = (node: unknown): boolean => isNode(node) && node.op === 'value' && node.args === null;

/** The field a plain `record.F` or `previous.F` reads. */
function columnOf(node: unknown, root: 'record' | 'previous'): string | undefined {
  const read = memberOf(node);
  return read && !read.optional && isRoot(read.receiver, root) ? read.name : undefined;
}

/** A column's test against written values, whichever way round: `record.F == 'x'`, `previous.F in ['x', 'y']`. */
function literalTestOf(node: Node): { column: unknown; values: unknown[] } | undefined {
  if (!Array.isArray(node.args)) return undefined;
  const [a, b] = node.args as [unknown, unknown];
  const isLiteral = (n: unknown): n is Node => isNode(n) && n.op === 'value';
  if (node.op === '==' || node.op === '!=') {
    const [column, literal] = isLiteral(a) ? [b, a] : [a, b];
    return isLiteral(literal) ? { column, values: [literal.args] } : undefined;
  }
  if (node.op !== 'in' || !isNode(b) || b.op !== 'list' || !Array.isArray(b.args) || !b.args.every(isLiteral)) return undefined;
  return { column: a, values: b.args.map((n) => n.args) };
}

/** A stored value that is none of the values the rule tests the field for. */
const OTHER = Symbol('other');

/** Does a column that holds `held` equal the literal? Unknown between two types, where a retry may convert one. */
function equalsLiteral(held: unknown, literal: unknown): boolean | undefined {
  if (held === OTHER || held === null || literal === null) return held === literal;
  return typeof held === typeof literal ? held === literal : undefined;
}

/**
 * Whether `a` and `b` are equal on the clean-up update, for the two tests of a
 * change that answer the same for every row: a field against its own previous
 * value, and `previous` against `null` (an update has a previous row).
 */
function equalOnCleanUp(a: unknown, b: unknown, at: CleanUp): boolean | undefined {
  if (isRoot(a, 'previous') && isNull(b)) return false;
  const field = columnOf(a, 'record');
  if (field === undefined || columnOf(b, 'previous') !== field) return undefined;
  if (field === at.cleared) return false;
  return at.isKept(field) ? true : undefined;
}

/**
 * What `node` can come to on the clean-up update. `&&` and `||` absorb a fault
 * on one side when the other side decides, whichever side it is on, as CEL does.
 */
function outcomesOf(node: unknown, at: CleanUp): Outcomes {
  if (Array.isArray(node)) return { ...ANY, canFault: node.some((n) => outcomesOf(n, at).canFault) };
  if (!isNode(node)) return ANY;
  const args = Array.isArray(node.args) ? (node.args as unknown[]) : [];
  /** What the column `n` holds, or `undefined` when that is not known. */
  const heldBy = (n: unknown): unknown => {
    const field = columnOf(n, 'record');
    if (field !== undefined && field === at.emptied) return null;
    return at.supposed.get(field ?? columnOf(n, 'previous') ?? '');
  };
  /** The read `n` is, when it is one hop through a reference. */
  const hopOf = (n: unknown) => {
    const outer = memberOf(n);
    const inner = outer && memberOf(outer.receiver);
    return inner && isRoot(inner.receiver, 'record') && at.isReference(inner.name) ? outer : undefined;
  };

  switch (node.op) {
    case 'value':
      return typeof node.args === 'boolean' ? only(node.args) : ANY;
    case '!_':
      return negated(outcomesOf(node.args, at));
    case '&&':
    case '||': {
      const and = node.op === '&&';
      const [l, r] = args.map((a) => (and ? outcomesOf(a, at) : negated(outcomesOf(a, at)))) as [Outcomes, Outcomes];
      const both: Outcomes = {
        canBeTrue: l.canBeTrue && r.canBeTrue,
        canBeFalse: l.canBeFalse || r.canBeFalse,
        canFault: (l.canFault && (r.canBeTrue || r.canFault)) || (r.canFault && (l.canBeTrue || l.canFault)),
      };
      return and ? both : negated(both);
    }
    case '?:': {
      const test = outcomesOf(args[0], at);
      return either([
        { canBeTrue: false, canBeFalse: false, canFault: test.canFault },
        ...(test.canBeTrue ? [outcomesOf(args[1], at)] : []),
        ...(test.canBeFalse ? [outcomesOf(args[2], at)] : []),
      ]);
    }
    case '==':
    case '!=':
    case 'in': {
      const test = literalTestOf(node);
      const held = test && heldBy(test.column);
      let equal: boolean | undefined;
      if (test && held !== undefined) {
        const each = test.values.map((value) => equalsLiteral(held, value));
        equal = each.includes(true) ? true : each.includes(undefined) ? undefined : false;
      } else if (node.op !== 'in') {
        equal = equalOnCleanUp(args[0], args[1], at) ?? equalOnCleanUp(args[1], args[0], at);
      }
      if (equal !== undefined) return only(equal === (node.op !== '!='));
      break;
    }
    case 'call': {
      const [fn, params] = args as [unknown, unknown];
      const param = Array.isArray(params) ? params[0] : undefined;
      if (fn === 'has') {
        if (hopOf(param)) return only(false);
        return at.isColumn(columnOf(param, 'record') ?? columnOf(param, 'previous') ?? '') ? only(true) : ANY;
      }
      if (fn === 'isBlank' && heldBy(param) === null) return only(true);
      break;
    }
    default: {
      const hop = hopOf(node);
      if (hop) return hop.optional ? ANY : { canBeTrue: false, canBeFalse: false, canFault: true };
    }
  }
  return { ...ANY, canFault: outcomesOf(Array.isArray(node.args) ? args : [node.args], at).canFault };
}

/** A predicate's CEL source: the bare string, or a CEL envelope's `source`. */
function celSourceOf(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  if (!isRec(raw) || (typeof raw.dialect === 'string' && raw.dialect !== 'cel')) return undefined;
  return typeof raw.source === 'string' ? raw.source : undefined;
}

/** The cases one rule is judged in. A field past the limit is left unsupposed, so its tests can come to either. */
const MAX_CASES = 256;

/**
 * The cases to judge `rule` in. A transition guard (`record.stage == 'won' &&
 * previous.stage != 'won'`) reads one kept field through both roots, and the
 * two reads are one value. So each such field is supposed to hold each value
 * the rule tests it for, and one that is none of them.
 */
function casesOf(rule: AnyRec, isKept: CleanUp['isKept']): ReadonlyMap<string, unknown>[] {
  const read = new Map<string, { roots: Set<string>; values: Set<unknown> }>();
  const note = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(note);
    if (!isNode(node)) return;
    const test = literalTestOf(node);
    for (const root of ['record', 'previous'] as const) {
      const field = test && columnOf(test.column, root);
      if (field === undefined || !isKept(field)) continue;
      const entry = read.get(field) ?? { roots: new Set(), values: new Set() };
      read.set(field, entry);
      entry.roots.add(root);
      for (const value of test!.values) entry.values.add(value);
    }
    note(node.args);
  };
  const visit = (r: unknown, depth: number): void => {
    if (!isRec(r) || depth > MAX_RULE_NESTING_DEPTH) return;
    for (const source of [celSourceOf(r.when), celSourceOf(r.condition)]) if (source?.trim()) note(parseCelToAst(source));
    visit(r.then, depth + 1);
    visit(r.otherwise, depth + 1);
  };
  visit(rule, 0);

  let cases: ReadonlyMap<string, unknown>[] = [new Map()];
  for (const [field, { roots, values }] of read) {
    if (roots.size < 2 || cases.length * (values.size + 1) > MAX_CASES) continue;
    cases = cases.flatMap((c) => [...values, OTHER].map((value) => new Map([...c, [field, value]])));
  }
  return cases;
}

/** A rule the clean-up update can leave without a verdict, under the name the engine's refusal gives it. */
interface FaultingRule {
  name: string;
  /** Reference field → the related fields its predicate names. */
  reads: Map<string, string[]>;
}

/** `rule` and the branches the clean-up update can reach, each that can fault there added to `out` once. */
function collectFaulting(rule: AnyRec, at: CleanUp, out: Map<AnyRec, FaultingRule>, depth = 0): void {
  if (rule.active === false || depth > MAX_RULE_NESTING_DEPTH) return;
  const conditional = rule.type === 'conditional';
  if (!conditional && rule.type !== 'script' && rule.type !== 'cross_field') return;
  const source = celSourceOf(conditional ? rule.when : rule.condition);
  const ast = source?.trim() ? parseCelToAst(source) : null;
  const analysis = ast ? analyzeRelationshipTraversals(source!) : null;
  // No parse, or a shape the engine refuses on every write: another check's error.
  if (!analysis || findTraversalConflicts(analysis, at.isReference).length > 0) return;
  const outcomes = outcomesOf(ast, at);
  if (outcomes.canFault) {
    const reads = [...analysis.traversals].filter(([field]) => at.isReference(field));
    out.set(rule, { name: nameOf(rule), reads: new Map(reads.map(([field, names]) => [field, [...names].sort()])) });
  }
  if (!conditional) return;
  if (outcomes.canBeTrue && isRec(rule.then)) collectFaulting(rule.then, at, out, depth + 1);
  if (outcomes.canBeFalse && isRec(rule.otherwise)) collectFaulting(rule.otherwise, at, out, depth + 1);
}

/** Does an update run this rule, and does its fault refuse the write? */
function refusesUpdates(rule: AnyRec): boolean {
  return (rule.severity ?? 'error') === 'error' && (!Array.isArray(rule.events) || rule.events.includes('update'));
}

/** `referenceTargetOf`, with an unreadable carrier (which the reference rules report) read as no target. */
function targetOf(field: unknown): string | undefined {
  try {
    return referenceTargetOf(field);
  } catch {
    return undefined;
  }
}

/**
 * Does an organization's delete leave `field` as it is? It never clears the
 * tenant column (the delete is refused while rows name the organization), nor a
 * reference on a row that outlives it. Which column is the tenant one is
 * `resolveTenantFieldName`'s answer, and this package does not depend on
 * `@objectstack/core`; ⛔ it is not re-derived here. Both names it can have are
 * left out, so of an object that has both, the other one is a missed warning.
 */
function keptByOrganizationDelete(obj: AnyRec, field: AnyRec): boolean {
  const tenancy = isRec(obj.tenancy) ? obj.tenancy : undefined;
  return field.name === SystemFieldName.ORGANIZATION_ID || field.name === tenancy?.tenantField ||
    obj.managedBy === 'append-only' || obj.managedBy === 'engine-owned';
}

/** The object whose record's delete clears `field` of `obj`, or `undefined` when none does. */
function clearedWith(obj: AnyRec, field: AnyRec): string | undefined {
  const behavior = field.deleteBehavior ?? (field.type === 'user' ? undefined : 'set_null');
  if (behavior !== 'set_null' || (field.type !== 'lookup' && field.type !== 'tree' && field.type !== 'user')) return undefined;
  if (field.required === true && !isMulti(field)) return undefined;
  const target = targetOf(field);
  return target === 'sys_organization' && keptByOrganizationDelete(obj, field) ? undefined : target;
}

const isMulti = (field: AnyRec): boolean =>
  isMultiValueField({ type: String(field.type), multiple: field.multiple === true });

const ticked = (names: readonly string[]): string => names.map((n) => `'${n}'`).join(', ');

export function validateClearedReferenceRuleReads(stack: AnyRec): ClearedReferenceRuleReadsFinding[] {
  const findings: ClearedReferenceRuleReadsFinding[] = [];
  if (!isRec(stack)) return findings;
  const extensions = objectExtensionsByTarget(stack);
  const { objects, tied } = objectsAsServed(stack);

  for (const obj of objects) {
    if (typeof obj.name !== 'string' || !obj.name) continue;
    const objectName = obj.name;
    const added = extensions.get(objectName) ?? [];
    // The registry's merge: a later layer's rule replaces the earlier one of its name.
    let rules = recordsOf(obj.validations);
    for (const { validations } of added) {
      const names = new Set(validations.map((r) => r.name));
      rules = [...rules.filter((r) => !names.has(r.name)), ...validations];
    }
    rules = rules.filter(refusesUpdates);
    if (rules.length === 0) continue;

    const fields = recordsOf(obj.fields).filter((f) => typeof f.name === 'string');
    const references = new Set(fields.filter((f) => targetOf(f) !== undefined).map(nameOf));
    const columns = new Set(fields.map(nameOf));
    for (const [name, def] of injectedColumnDefsFor(obj)) {
      if (!columns.has(name) && typeof def.type === 'string' && REFERENCE_VALUE_TYPES.has(def.type)) references.add(name);
      columns.add(name);
    }
    // Computed again on every update by id, before the rules run. A `formula` is `null` on both sides there.
    const recomputed = new Set(fields.filter((f) => f.type !== 'formula' && f.expression).map(nameOf));
    const isKept = (f: string): boolean => columns.has(f) && !STAMPED.has(f) && !recomputed.has(f);

    for (const field of fields) {
      const target = clearedWith(obj, field);
      const name = nameOf(field);
      // Two packages tie on the field: which definition is served is not in the stack.
      if (target === undefined || tied.get(objectName)?.has(name)) continue;
      const multi = isMulti(field);
      const found = new Map<AnyRec, FaultingRule>();
      const at: Omit<CleanUp, 'supposed'> = {
        isReference: (f) => references.has(f),
        cleared: name,
        isColumn: (f) => columns.has(f),
        isKept: (f) => f !== name && isKept(f),
        emptied: multi ? undefined : name,
      };
      for (const rule of rules) {
        for (const supposed of casesOf(rule, at.isKept)) collectFaulting(rule, { ...at, supposed }, found);
      }
      const faulting = [...found.values()];
      if (faulting.length === 0) continue;

      const site = [...added].reverse().find((e) => e.fields.some((f) => f.name === name))?.path ?? `objects.${objectName}`;
      const described = faulting.map(({ name: rule, reads }) =>
        `'${rule}' (it reads ${[...reads].map(([through, names]) => `${ticked(names)} through \`${through}\``).join(' and ')})`);
      const change =
        `\`deleteBehavior\` on ${objectName}.${name}: 'cascade' deletes those records with the ${target}, ` +
        `'restrict' refuses the delete while they exist.`;
      // The guard is the refusal's own first repair, offered where it offers it: on a rule that reads
      // through the cleared reference itself. On any other rule it would stop judging the records
      // that hold no `name`, which the rule judges today.
      const guard = !multi && faulting.every(({ reads }) => reads.has(name));
      findings.push({
        severity: 'warning',
        rule: CLEARED_REFERENCE_RULE_READS,
        where: `object '${objectName}' · field '${name}'`,
        path: `${site}.fields.${name}`,
        message:
          `deleting a ${target} ${multi ? `removes it from \`${name}\`` : `clears \`${name}\``} on the ${objectName} ` +
          `records that reference it, and a rule is given no related record while a delete clears references: ` +
          `validation rule${faulting.length > 1 ? 's' : ''} ${described.join(' and ')} cannot be evaluated on that ` +
          `write, so the delete is refused wherever ${faulting.length > 1 ? 'one of them' : 'the rule'} reaches that read`,
        hint: guard
          ? `Guard the rule on \`${name}\` being set: make it the \`then\` of a \`conditional\` rule whose \`when\` is ` +
            `\`record.${name} != null\`. Or change ${change}`
          : `Change ${change}`,
      });
    }
  }
  return findings;
}
