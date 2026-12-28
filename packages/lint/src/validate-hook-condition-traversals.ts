// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hook `condition` that reads THROUGH a reference field —
 * `record.parent.name` on a `lookup` named `parent`, `record.owner_id.name`
 * on the injected `owner_id`.
 *
 * ## Why it is refused
 *
 * The condition gate (`wrapDeclarativeHook`, `@objectstack/objectql`) binds
 * the record as written — the stored row overlaid with the write's payload,
 * made total over the declared fields — and `previous`, and nothing else. No
 * related record is loaded for it. A reference field there holds the related
 * record's bare id, so a read through it faults with `No such key` on every
 * write where the reference is set, and since #4775 a condition that cannot
 * evaluate ABORTS the write (`HookConditionError`). Measured on the engine
 * (stub driver, `beforeInsert` / `beforeUpdate`): a declared `lookup` and the
 * injected `owner_id` alike refused the insert that set the reference, and
 * accepted the one that left it empty — while `os validate` and both
 * publish doors (the single-item `hook` publish and a `publish-drafts` batch
 * carrying the object's draft) accepted the hook.
 *
 * The one-hop read is served at two sites only: a `validations[]` rule's
 * `condition` / `when` and a formula field's `expression` (ObjectQL's
 * `resolvePredicateRelated` / `resolveFormulaRelated`). Every other predicate
 * reads the record alone, and the field-level slots already refuse the same
 * shape at authoring (`fieldTraversalMessage` in `validate-expressions.ts`).
 * Hydrating hook conditions would be a capability of its own; until one
 * exists the condition cannot mean what it says, and `os validate` is where
 * the author should hear it rather than from the first refused write.
 *
 * ## What is judged
 *
 * Each read through a field of a `REFERENCE_VALUE_TYPES` type, on the
 * `record` and `previous` roots the gate binds, in every spelling
 * `analyzeRelationshipTraversals` recognises (`.`, `.?`, `[]`, `[?]`, inside
 * `has()` too, where the read is always `false` and the hook never runs), and
 * a second hop with its first. The reference fields are the object's declared
 * ones plus the injected system columns it does not carry as fields
 * (`owner_id`, `created_by`, `updated_by`, `organization_id`,
 * `owning_business_unit_id`, `owning_company_id`): `os build` reads objects as authored, a runtime
 * door as served, and the two must give one verdict. A read of the reference
 * as a value (`record.parent == 'acc_1'`, `record.parent != null`) is not a
 * traversal and stays accepted.
 *
 * A hook bound to the wildcard `'*'` (alone, or in a target list — the engine
 * dispatches on `targets.includes('*')`) names no single field set, but the
 * gate it runs behind is the same one, on every object. So it is judged
 * against {@link HOOK_WILDCARD_TARGET}'s entry: the injected reference columns
 * of an object that opts out of nothing (`injectedSystemColumnDefs({})`, every
 * other plan's reference columns are a subset of it). Each of them is a
 * reference on every object that carries it, so the read faults there whatever
 * the other objects declare. A wildcard hook's read through a DECLARED
 * reference is not judged: no single object's declaration speaks for all.
 *
 * A source that does not parse is left to the syntax check.
 *
 * ## The two walks that judge it
 *
 * `validateStackExpressions` judges every hook of a stack: the CLI commands
 * and a `hook` write at the publish door. [#41954] It does not walk hooks on an
 * `object` write, where a live hook can break untouched: the hook went live
 * while `x` was text, then the object makes `x` a lookup, and every write that
 * sets it aborts. {@link validateHookConditionTraversals} is the reference
 * suite's member for that write alone, over the written package's live hooks.
 */

import { analyzeRelationshipTraversals } from '@objectstack/formula';
import { injectedSystemColumnDefs, REFERENCE_VALUE_TYPES } from '@objectstack/spec/data';

import { objectsAsServed, objectsWithoutTiedFields, recordsOf } from './object-graph.js';
import type { ReferenceIntegrityFinding, ReferenceIntegrityRunOptions } from './reference-integrity-suite.js';
import type { ExprIssue } from './validate-expressions.js';
import { hookRunsOnReadEventsOnly } from './validate-hook-read-event-reads.js';

type AnyRec = Record<string, unknown>;

/** The roots a hook condition binds that hold a row: the record as written, and the prior row. */
const HOOK_ROW_ROOTS = ['record', 'previous'] as const;

/**
 * The target a hook binds to every object with — the engine's match-everything
 * sentinel. No object can carry the name (object names are snake_case), so it
 * keys the wildcard's entry in {@link buildHookConditionReferenceIndex}.
 */
export const HOOK_WILDCARD_TARGET = '*';

/** The injected reference columns of an object that opts out of nothing: field name → type. */
function wildcardReferences(): Map<string, string> {
  const refs = new Map<string, string>();
  for (const [field, def] of Object.entries(injectedSystemColumnDefs({}))) {
    const type = def.type;
    if (typeof type === 'string' && REFERENCE_VALUE_TYPES.has(type)) refs.set(field, type);
  }
  return refs;
}

/** The declared field names of an object, whichever of the two `fields` shapes it uses. */
function carriedFieldNames(obj: AnyRec): Set<string> {
  const fields = obj.fields;
  if (Array.isArray(fields)) {
    return new Set(
      (fields as AnyRec[]).flatMap((f) => (f && typeof f === 'object' && typeof f.name === 'string' ? [f.name] : [])),
    );
  }
  return new Set(fields && typeof fields === 'object' ? Object.keys(fields) : []);
}

/**
 * object name → reference field name → its type, for the hook condition
 * traversal pass: the reference fields of `fieldTypes` (the walk's own
 * declared-type index), joined with the injected reference columns each object
 * does not carry as a field; and, under {@link HOOK_WILDCARD_TARGET}, the
 * injected reference columns a wildcard hook is judged against.
 */
export function buildHookConditionReferenceIndex(
  objects: readonly AnyRec[],
  fieldTypes: ReadonlyMap<string, Readonly<Record<string, string>>>,
): Map<string, Map<string, string>> {
  const idx = new Map<string, Map<string, string>>();
  for (const obj of objects) {
    const name = typeof obj.name === 'string' ? obj.name : undefined;
    if (!name) continue;
    const refs = new Map<string, string>();
    for (const [field, type] of Object.entries(fieldTypes.get(name) ?? {})) {
      if (REFERENCE_VALUE_TYPES.has(type)) refs.set(field, type);
    }
    const carried = carriedFieldNames(obj);
    for (const [field, def] of Object.entries(injectedSystemColumnDefs(obj))) {
      const type = def.type;
      if (!carried.has(field) && typeof type === 'string' && REFERENCE_VALUE_TYPES.has(type)) refs.set(field, type);
    }
    idx.set(name, refs);
  }
  idx.set(HOOK_WILDCARD_TARGET, wildcardReferences());
  return idx;
}

function traversalMessage(
  root: (typeof HOOK_ROW_ROOTS)[number],
  field: string,
  fieldType: string,
  related: readonly string[],
  object: string,
): string {
  const named = related.map((r) => '`' + r + '`').join(', ');
  // `root` + '.' + `field` is assembled with `+` so no template literal here
  // spells a member read off a receiver name.
  const path = '`' + root + '.' + field + '`';
  const declaredBy = object === HOOK_WILDCARD_TARGET
    ? `every object this \`'*'\` hook runs on declares`
    : `'${object}' declares`;
  const repair = root === 'record'
    ? `Only a \`validations[]\` rule's \`condition\` and a formula field read one hop through a reference. ` +
      `Gate on a column ${declaredBy} (copy the related value onto it), or compare ${path} itself ` +
      `(it holds the id); to decide on the related record, drop the condition and read that record in the ` +
      `hook's handler, returning early when it does not match.`
    : `\`previous\` is the stored row and is never read through a reference, at any site. Compare ${path} ` +
      `itself (it holds the id), or read a column ${declaredBy}.`;
  return (
    `\`condition\` reads ${named} through ${path}, a \`${fieldType}\` field — but a hook condition never ` +
    `reads the related record: there ${path} holds the related record's bare id, so the read faults on ` +
    `every write where the reference is set, and a hook condition that cannot be evaluated aborts the ` +
    `write. ${repair}`
  );
}

/**
 * The findings for one hook `condition` on one target — a named object or
 * {@link HOOK_WILDCARD_TARGET} (`referenceIndex` is
 * {@link buildHookConditionReferenceIndex}'s): one per reference field read
 * through, per root.
 */
export function hookConditionTraversalIssues(
  where: string,
  source: string | undefined,
  object: string,
  referenceIndex: ReadonlyMap<string, ReadonlyMap<string, string>>,
): ExprIssue[] {
  const references = referenceIndex.get(object);
  if (!source || !references || references.size === 0) return [];
  const issues: ExprIssue[] = [];
  for (const root of HOOK_ROW_ROOTS) {
    const traversals = analyzeRelationshipTraversals(source, root)?.traversals;
    for (const [field, related] of traversals ?? []) {
      const fieldType = references.get(field);
      if (!fieldType) continue;
      issues.push({
        where,
        message: traversalMessage(root, field, fieldType, [...related].sort(), object),
        source,
        severity: 'error',
      });
    }
  }
  return issues;
}

/**
 * The type clause of a finding's sentence, which {@link traversalMessage}
 * spells between the path read through and what the condition cannot do.
 */
const FIELD_TYPE_CLAUSE = /`, a `[^`]*` field (?=— but a hook condition never reads the related record: )/;

/**
 * [#41954] A traversal finding's sentence without the field's type: its
 * identity across the runtime gate's passes. A hook already broken by a
 * `lookup` field is as broken once the field is a `user`, so an object write
 * that moves the field between reference types adds nothing to it. Any other
 * sentence is returned unchanged.
 */
export function hookConditionTraversalStableMessage(message: string): string {
  return message.replace(FIELD_TYPE_CLAUSE, '`, a (reference) field ');
}

/** A hook condition's CEL source: a bare string, or a CEL envelope's `source`. */
function conditionSource(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  if (!raw || typeof raw !== 'object') return undefined;
  const { dialect, source } = raw as AnyRec;
  if (typeof dialect === 'string' && dialect !== 'cel') return undefined;
  return typeof source === 'string' ? source : undefined;
}

/** object name → field name → declared type, over the objects a definition may be judged on. */
function declaredTypes(objects: readonly AnyRec[]): Map<string, Record<string, string>> {
  const idx = new Map<string, Record<string, string>>();
  for (const obj of objects) {
    if (typeof obj.name !== 'string') continue;
    const types: Record<string, string> = {};
    for (const field of recordsOf(obj.fields)) {
      if (typeof field.name === 'string' && typeof field.type === 'string') types[field.name] = field.type;
    }
    idx.set(obj.name, types);
  }
  return idx;
}

/**
 * [#41954] The live hooks an OBJECT write breaks: each condition of the written
 * package's hooks (`RuntimeStackContext.hooks`, carried as judged subjects)
 * that reads through a reference field, in the words and under the rule id the
 * hook's own write is refused with (`expression-invalid`).
 *
 * It judges the runtime gate's SUBJECT pass and nothing else. On every other
 * run (the CLI commands, a `hook` write) `validateStackExpressions` walks the
 * same hooks and reports the same finding, so it answers nothing there.
 *
 * The `path` is positional (`hooks[2].condition`), where the other walk spells
 * the hook in prose: the gate has to locate the finding on an entry other than
 * the written object, or a hook that was already broken would be charged to
 * every save of the object (`isLocatedOnAnotherEntry`).
 *
 * The wildcard target is not judged here. A wildcard hook is judged against the
 * injected reference columns alone, which no object write changes.
 */
export function validateHookConditionTraversals(
  stack: AnyRec,
  ctx?: ReferenceIntegrityRunOptions,
): ReferenceIntegrityFinding[] {
  if (ctx?.subjectPass !== true || !Array.isArray(stack.hooks) || stack.hooks.length === 0) return [];
  const served = objectsAsServed(stack);
  const references = buildHookConditionReferenceIndex(served.objects, declaredTypes(objectsWithoutTiedFields(served)));
  const findings: ReferenceIntegrityFinding[] = [];
  for (const [index, hook] of (stack.hooks as unknown[]).entries()) {
    if (!hook || typeof hook !== 'object') continue;
    const { name, object, events, condition } = hook as AnyRec;
    // On read events alone `record` is the read's request, not a row.
    if (hookRunsOnReadEventsOnly(events)) continue;
    const hookName = typeof name === 'string' ? name : '?';
    const targets = new Set((Array.isArray(object) ? object : [object]).filter(
      (o): o is string => typeof o === 'string' && o !== HOOK_WILDCARD_TARGET,
    ));
    for (const target of targets) {
      for (const issue of hookConditionTraversalIssues(
        `hook '${hookName}' (${target}) condition`,
        conditionSource(condition),
        target,
        references,
      )) {
        findings.push({
          severity: 'error',
          // `EXPRESSION_INVALID` of authoring-rules.ts, which imports the suite
          // this member belongs to; the test holds the two equal.
          rule: 'expression-invalid',
          where: issue.where,
          path: `hooks[${index}].condition`,
          message: `${issue.message} — source: \`${issue.source}\``,
          hint:
            `Hook '${hookName}' is live and reads the field this change makes a reference. Change the hook's ` +
            `condition and publish it first, or publish both changes together.`,
        });
      }
    }
  }
  return findings;
}
