// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0161 K4, row 4] Knowledge sources (`knowledgeSources`, the governed
 * type `knowledge_source`) that reference what the stack does not have, or an
 * object the knowledge service never searches for a caller it judges:
 * reported by `os validate` / `build` / `lint` and by the runtime publish
 * gate, with one set of rule ids and messages.
 *
 * ADR-0161 K4 states both halves: an item "is refused when the object or a
 * named field does not exist (the lint and `os validate` checks are row 4)",
 * and "a packaged item meets the gates that need no principal in `os validate`
 * and at publish (row 4)". So those findings are errors, and the publish door
 * refuses them. What each one costs differs: a missing object leaves the
 * source nothing to index, a missing field indexes no text for that member,
 * and a gated object is never searched for any caller the service judges.
 * That is the one point where this rule departs from its precedent,
 * `validateAiContext`, which only advises at publish (ADR-0160 D1: a context
 * pack still reads what resolves); K4 orders the refusal here.
 *
 * Eight verdicts:
 *
 * - `knowledge-source-object-unknown`: `source.object` names no object of the
 *   stack or of a package of its artifact (`packages[]`), or, at the publish
 *   door, of the objects the host serves. An `error` where the snapshot is
 *   enough to know: under the package closure the door states (worded for
 *   the closure with {@link closureDependencyRemedy}), at the door with no
 *   closure (the whole collection the host serves), and on the CLI for a
 *   stack whose manifest declares no dependency the artifact does not carry.
 *   A `warning` with the hedge on the CLI when the manifest declares such a
 *   dependency: the build cannot see that package's objects, and the publish
 *   door judges the source against its closure, which holds them (the
 *   `flow-trigger-unknown-object` split). On the CLI the ladder
 *   `validateObjectReferences` resolves object names by also applies: a
 *   platform object a known package registers is not judged when the stack
 *   does not carry it (its declaration is not in hand), and a
 *   platform-prefixed name no known package registers is a `warning`. Under
 *   a closure only the first holds, and only for a name the closure may
 *   drop. The closure keeps every system object the host serves
 *   (`narrowObjectsToPackageClosure` in `runtime-gate.ts`, limb 1, which asks
 *   `isSystemObject`), and by name alone that reading keeps every `sys_`
 *   object, so an absent `sys_` name, known or not, exists nowhere the host
 *   serves: an `error`, with no dependency remedy. A `cloud_` or `ai_` name
 *   is not on that arm: limb 1 keeps such an object only when its definition
 *   says `isSystem: true`, which the name does not tell, so its absence may
 *   be the closure's own; a known one is not judged, and any other is
 *   outside the closure. Against the whole collection at the door every
 *   absent name, platform or not, is absent from every package the host
 *   serves, so it is an `error`, worded for an author with no stack and no
 *   manifest (the organization's objects, or a package to install). An
 *   empty whole collection at the door is no universe, and judges nothing.
 * - `knowledge-source-field-unknown` (`error`): a `source.content` or
 *   `source.metadataFields` member names no field of the object: neither one
 *   it declares (every extension of the artifact counted, `objectsAsServed`
 *   and `withFieldsExtensionsAdd`) nor
 *   a column addressable on it without being declared
 *   ({@link injectedColumnsFor}: `id`, which the driver provisions, and the
 *   system columns the registry injects). The index reads that member off
 *   every record and finds nothing.
 * - `knowledge-source-object-not-searchable` (`error`): the object's API
 *   exposure refuses `search`: `canServeApiOperation(enable, 'search')`, the
 *   decision and operation the knowledge service's admission asks
 *   (`knowledge-source-admission.ts` in `@objectstack/service-knowledge`,
 *   gate 2). `enable.apiEnabled: false` refuses it, and so does an
 *   `enable.apiMethods` list that does not grant `list` (search derives from
 *   `list`; `search` itself is a retired list value the parse strips) or that
 *   grants `list` beside `enable.searchable: false`. With no `apiMethods`
 *   list, `searchable: false` does not refuse it.
 * - `knowledge-source-system-object-not-ai-readable` (`error`): a system
 *   object (a `sys_` name, the admission's gate 3) that does not opt into AI
 *   reads — `isAiReadExposed`, the spec's one reading of
 *   `enable.aiReadable`.
 * - `knowledge-source-field-never-indexed` (`warning`): a member names a
 *   credential-class field (`isMaskedOnReadFieldType`, the spec's
 *   declaration the service's withheld set asks) or an `internal` field. The
 *   index never carries either, even when named (ADR-0161 K5), so the author
 *   hears that the member is skipped (ADR-0078).
 * - `knowledge-source-document-by-not-parent-link` (`error`): `source.documentBy`,
 *   the source's document unit, names a member of `metadataFields` that is not a
 *   single-valued parent link of the object. The rule is the one the knowledge
 *   service's save door asks (`documentUnitOf` in
 *   `@objectstack/service-knowledge`'s `knowledge-search-scope.ts`), composed
 *   here from the same spec predicates, because this package never depends on
 *   a runtime: the field is declared, is neither credential-class nor
 *   `internal` (the reading the never-indexed verdict above takes), is a
 *   `lookup` or `master_detail`, has a target `referenceTargetOf` can read, and
 *   is not `multiple: true`. The save door judges a source written through the
 *   metadata API; this verdict judges one a package ships (an item of a
 *   stack's `knowledgeSources`), in `os validate` and the publish gate. A
 *   source registered in code is in no stack collection and meets neither, so
 *   no rule judges it. A `documentBy` that `metadataFields` does not list is
 *   left to the parse, which names that fix; a member the object does not have
 *   at all is reported once, by `knowledge-source-field-unknown`.
 * - `knowledge-source-affinity-field-not-caller-target` (`error`): a
 *   `source.affinity` entry (ADR-0161, the dated note of 2026-11-29 under K1)
 *   whose `field` does not point at the object its `caller` names: `sys_user`
 *   for `user`, `sys_business_unit` for `business_unit`, read through the
 *   spec's one answer for a field's target (`referenceTargetOf`, so a `user`
 *   field points at `sys_user`). Its value is never the caller's, so the entry
 *   matches nothing and the source is ordered as if it were absent. The rule
 *   and its sentence are the save door's (`affinityTargetRefusalText` in
 *   `@objectstack/service-knowledge`'s `knowledge-source-admission.ts`),
 *   composed here from the same spec predicate for the reason above. Like the
 *   door, it judges only a `field` that `metadataFields` lists (otherwise the
 *   parse refuses it) and that the object declares (a member no column answers
 *   to is reported once, by `knowledge-source-field-unknown`; a system column
 *   the platform adds is not judged).
 *
 * - `knowledge-source-where-field-unknown` (`error`): a field `source.where`
 *   reads is no field of the object, judged as `knowledge-source-field-unknown`
 *   judges a member (declared, `id`, or an injected system column). The fields
 *   read are the save door's reading ({@link whereFieldsOf}, the save door's
 *   `selectingFieldsOf`): every condition key and every `{ $field }` comparand,
 *   by its first segment, under `$and` / `$or` / `$not` too. A key that is no
 *   logical key is a field name, so an operator the filter grammar does not
 *   know is reported here, not passed. The save door refuses the same field
 *   with the same words.
 *
 * - `knowledge-source-follow-brings-nothing` (`error`): a `source.expand.follow`
 *   member (ADR-0161, the dated note of 2026-11-29 under K1, "Refused when it
 *   is written") the hop could bring nothing through (ADR-0078): a field that
 *   is not a `lookup` or `master_detail` field (a `user` field names a person),
 *   one whose target `referenceTargetOf` cannot read, or one whose target the
 *   record tools serve to no caller — an object the API does not serve for
 *   `get`, or a system object (a `sys_` name) without `enable.aiReadable`
 *   (`isAiReadExposed`). The rule and its sentence are the save door's
 *   (`followMemberRefusalText` in `@objectstack/service-knowledge`'s
 *   `knowledge-source-admission.ts`), composed here from the same spec
 *   predicates. Like the door, it judges only a member `metadataFields` lists
 *   (otherwise the parse refuses it) and the object declares; the target
 *   gates are judged only on a target whose definition is in hand.
 *
 * Not judged here, because they need an environment or a principal: the
 * disabled-package gate and the field-queryable gate. Both are asked at save,
 * as the authoring principal (`authoredKnowledgeSourceRefusal` in
 * `@objectstack/metadata-core`), the latter for the fields a `where` reads
 * too. The predicates are the spec's own, asked as the admission module asks
 * them: no gate is restated here.
 *
 * An object the stack does not define is reported once and its fields are not
 * judged; an object with no readable field map is not field-judged. Both gates
 * are judged on every object whose definition is in hand.
 */

import {
  FieldReferenceSchema,
  canServeApiOperation,
  isAiReadExposed,
  isMaskedOnReadFieldType,
  referenceTargetOf,
  type EnableLike,
} from '@objectstack/spec/data';
import { hasPlatformObjectPrefix, isPlatformProvidedObjectName } from '@objectstack/spec/system';
import { collectionEntries } from './collection-entries.js';
import { closureDependencyRemedy, objectsAsServed, packagesOf, recordsOf, suggestName } from './object-graph.js';
import { injectedColumnsFor } from './system-fields.js';
import { topLevelObjectsAsServed, withFieldsExtensionsAdd } from './top-level-context.js';
import { isSystemObject } from './validate-security-posture.js';

export type KnowledgeSourceSeverity = 'error' | 'warning';

export interface KnowledgeSourceFinding {
  severity: KnowledgeSourceSeverity;
  rule: string;
  /** Human-readable location, e.g. `knowledge source "support_kb"`. */
  where: string;
  /** Config path, e.g. `knowledgeSources[0].source.content[1]`. */
  path: string;
  message: string;
  hint: string;
}

export const KNOWLEDGE_SOURCE_OBJECT_UNKNOWN = 'knowledge-source-object-unknown';
export const KNOWLEDGE_SOURCE_FIELD_UNKNOWN = 'knowledge-source-field-unknown';
export const KNOWLEDGE_SOURCE_OBJECT_NOT_SEARCHABLE = 'knowledge-source-object-not-searchable';
export const KNOWLEDGE_SOURCE_SYSTEM_OBJECT_NOT_AI_READABLE = 'knowledge-source-system-object-not-ai-readable';
export const KNOWLEDGE_SOURCE_FIELD_NEVER_INDEXED = 'knowledge-source-field-never-indexed';
export const KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK = 'knowledge-source-document-by-not-parent-link';
export const KNOWLEDGE_SOURCE_AFFINITY_FIELD_NOT_CALLER_TARGET = 'knowledge-source-affinity-field-not-caller-target';
export const KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN = 'knowledge-source-where-field-unknown';
export const KNOWLEDGE_SOURCE_FOLLOW_BRINGS_NOTHING = 'knowledge-source-follow-brings-nothing';

/** The operation a knowledge search is judged as — the admission module's `KNOWLEDGE_SEARCH_OPERATION`. */
const SEARCH_OPERATION = 'search';

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * The admission module's system-object reading (gate 3): a `sys_` name, the
 * predicate the MCP record tools refuse by.
 */
const isSystemObjectName = (name: string): boolean => /^sys_/i.test(name);

/**
 * The object's declared fields as a name → definition map, or `undefined`
 * when it declares no readable map. Existence also admits the columns
 * addressable without a declaration ({@link injectedColumnsFor}), which carry
 * no credential and no `internal` flag, so they need no definition here.
 */
function declaredFieldsOf(object: AnyRec): Map<string, AnyRec> | undefined {
  const raw = object.fields;
  if (!raw || typeof raw !== 'object') return undefined;
  return new Map(recordsOf(raw).map((f) => [str(f.name), f] as const).filter(([name]) => name !== ''));
}

/** The field types that link a record to a parent record (never `user`, never `tree`). */
const PARENT_LINK_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail']);

/** Why `source.documentBy` cannot be the source's document unit. */
type DocumentUnitRefusal = 'undeclared' | 'withheld' | 'not-a-link' | 'no-target' | 'multiple';

/**
 * Why `field` cannot be the document unit of a source over `object`, or
 * `undefined` when it can: a single-valued parent link. The same answer, in
 * the same order, as the save door's `documentUnitOf`
 * (`@objectstack/service-knowledge`, `knowledge-search-scope.ts`): declared,
 * not withheld from the index, a parent-link type, a readable target, one
 * parent. `fields` is {@link declaredFieldsOf} over `object`.
 */
function documentUnitRefusal(
  field: string,
  object: AnyRec,
  fields: ReadonlyMap<string, AnyRec>,
): { reason: DocumentUnitRefusal; type?: string } | undefined {
  const def = fields.get(field);
  if (!def) return { reason: 'undeclared' };
  const type = typeof def.type === 'string' ? def.type : undefined;
  const typed = type ? { type } : {};
  if (isMaskedOnReadFieldType(def.type, object.managedBy) || def.internal === true) {
    return { reason: 'withheld', ...typed };
  }
  if (type === undefined || !PARENT_LINK_TYPES.has(type)) return { reason: 'not-a-link', ...typed };
  let target: string | undefined;
  try {
    target = referenceTargetOf(def);
  } catch {
    target = undefined;
  }
  if (target === undefined) return { reason: 'no-target', type };
  if (def.multiple === true) return { reason: 'multiple', type };
  return undefined;
}

/**
 * The finding's sentence, one per reason: the wording the save door refuses
 * with (`documentUnitRefusalText`), so an author hears one explanation at
 * either door.
 */
function documentUnitRefusalText(
  object: string,
  field: string,
  refusal: { reason: DocumentUnitRefusal; type?: string },
): { message: string; hint: string } {
  const hint =
    `Name the lookup or master_detail field of '${object}' that points at each record's parent record, ` +
    'or remove `documentBy`';
  const named = `\`source.documentBy\` names '${field}'`;
  const typed = refusal.type === undefined ? 'a field' : `a \`${refusal.type}\` field`;
  switch (refusal.reason) {
    case 'undeclared':
      return {
        message:
          `${named}, which object '${object}' does not declare (a system column the platform adds is no parent ` +
          'link), so it links no record to a parent.',
        hint,
      };
    case 'withheld':
      return {
        message:
          `${named}, a credential or internal field of object '${object}': the index never stores such a field, ` +
          'so no passage would carry the parent to group by.',
        hint: `${hint}; it must be neither credential-class nor internal`,
      };
    case 'not-a-link':
      return {
        message:
          `${named}, ${typed} of object '${object}': the document unit is a parent record, so the field must be a ` +
          'lookup or master_detail field that points at it' +
          (refusal.type === 'user' ? ' (a user field names a person, not the document a record is part of)' : '') +
          '.',
        hint,
      };
    case 'no-target':
      return {
        message:
          `${named}, ${typed} of object '${object}' whose target object cannot be read (it declares no ` +
          '`reference`), so the parent it holds is not known.',
        hint: `Declare the field's \`reference\`, or ${hint.charAt(0).toLowerCase()}${hint.slice(1)}`,
      };
    case 'multiple':
      return {
        message:
          `${named}, ${typed} of object '${object}' declared \`multiple: true\`: a record that names several ` +
          'parents belongs to no one document.',
        hint: `${hint}; it must hold one parent (not \`multiple\`)`,
      };
  }
}

/**
 * The object each `source.affinity` caller fact is compared with: the field
 * must point at it. The save door's `AFFINITY_CALLER_TARGETS`.
 */
const AFFINITY_CALLER_TARGETS: Readonly<Record<'user' | 'business_unit', string>> = Object.freeze({
  user: 'sys_user',
  business_unit: 'sys_business_unit',
});

/**
 * Why a `source.affinity` entry over `object` would match nothing, or
 * `undefined` when its `field` points at the object its `caller` names, or
 * when the entry names no `caller` the parse admits. The same answer and the
 * same words as the save door's `affinityTargetRefusalText`, split into the
 * finding's sentence and its fix. `def` is the declared definition of the
 * entry's field ({@link declaredFieldsOf}); the caller skips an undeclared one.
 */
function affinityTargetRefusal(
  object: string,
  def: AnyRec,
  entry: AnyRec,
  index: number,
): { message: string; hint: string } | undefined {
  const { field, caller, mode } = entry;
  if (typeof field !== 'string' || (caller !== 'user' && caller !== 'business_unit')) return undefined;
  const expected = AFFINITY_CALLER_TARGETS[caller];
  let target: string | undefined;
  try {
    target = referenceTargetOf(def);
  } catch {
    target = undefined;
  }
  if (target === expected) return undefined;
  const what = target === undefined
    ? `${typeof def.type === 'string' ? `a \`${def.type}\` field` : 'a field'} that points at no object`
    : `a field that points at '${target}'`;
  return {
    message:
      `\`source.affinity[${index}]\` compares field '${field}' of object '${object}' with the caller's ` +
      `${caller === 'user' ? 'user id' : 'business units'}, but '${field}' is ${what}, so its value is never the ` +
      "caller's and the entry would match nothing.",
    hint:
      `Name a field of '${object}' that points at '${expected}' ` +
      `(${caller === 'user' ? "a `user` field, or a lookup to 'sys_user'" : "a lookup to 'sys_business_unit'"}), ` +
      `also listed in \`metadataFields\`, or ${caller === 'user'
        ? "write `caller: 'business_unit'` for a field that points at 'sys_business_unit'"
        : mode === 'nearest'
          ? "write a `boost` entry with `caller: 'user'` and `places` for a field that points at 'sys_user' " +
            '(`nearest` orders by business unit only)'
          : "write `caller: 'user'` for a field that points at 'sys_user'"}`,
  };
}

/** The field types a follow member may name (the save door's `FOLLOWED_FIELD_TYPES`). */
const FOLLOWED_FIELD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail']);

/**
 * Why `source.expand.follow[index]`, naming `field` of `object`, would bring
 * nothing, or `undefined` when the hop can bring its record. The same answer
 * and the same words as the save door's `followMemberRefusalText`, split into
 * the finding's sentence and its fix. `def` is the field's declared
 * definition ({@link declaredFieldsOf}); `targetOf` answers the target's
 * definition when the stack holds it (otherwise the target gates are not
 * judged).
 */
function followMemberRefusal(
  object: string,
  field: string,
  def: AnyRec,
  index: number,
  targetOf: (name: string) => AnyRec | undefined,
): { message: string; hint: string } | undefined {
  const named = `\`source.expand.follow[${index}]\` names '${field}'`;
  const drop = `remove '${field}' from \`expand.follow\``;
  const type = typeof def.type === 'string' ? def.type : undefined;
  if (type === undefined || !FOLLOWED_FIELD_TYPES.has(type)) {
    return {
      message:
        `${named}, ${type === undefined ? 'a field' : `a \`${type}\` field`} of object '${object}': a hop brings the ` +
        'record a lookup or master_detail field points at, so the member would bring nothing' +
        (type === 'user' ? ' (a `user` field names a person, and is not followed)' : '') +
        '.',
      hint: `Name a lookup or master_detail field of '${object}', also listed in \`metadataFields\`, or ${drop}`,
    };
  }
  let target: string | undefined;
  try {
    target = referenceTargetOf(def);
  } catch {
    target = undefined;
  }
  if (target === undefined || target === '') {
    return {
      message:
        `${named}, a \`${type}\` field of object '${object}' whose target object cannot be read (it declares no ` +
        '`reference`), so the record it holds is not known and the member would bring nothing.',
      hint: `Declare the field's \`reference\`, or ${drop}`,
    };
  }
  const targetDef = targetOf(target);
  if (!targetDef) return undefined;
  const enable = (isRec(targetDef.enable) ? targetDef.enable : undefined) as EnableLike | undefined;
  if (!canServeApiOperation(enable, 'get')) {
    return {
      message:
        `${named}, a field that points at '${target}', which the API does not serve for \`get\` ` +
        '(`enable.apiEnabled` is false, or its `enable.apiMethods` list does not grant `get`), so the record tools ' +
        'serve its records to no caller and the member would bring nothing.',
      hint: `Serve '${target}' for \`get\`, or ${drop}`,
    };
  }
  const declaredName = str(targetDef.name);
  if ((isSystemObjectName(target) || isSystemObjectName(declaredName)) && !isAiReadExposed(targetDef)) {
    return {
      message:
        `${named}, a field that points at '${target}', a system object that does not opt into AI reads ` +
        '(`enable.aiReadable: true`), so the record tools serve its records to no caller and the member would ' +
        'bring nothing.',
      hint:
        'Follow a lookup to a business object, or to a system object whose definition declares ' +
        `\`enable.aiReadable: true\`; or ${drop}`,
    };
  }
  return undefined;
}

/** Logical keys of the filter grammar: never field names (the save door's `WHERE_LOGICAL_KEYS`). */
const WHERE_LOGICAL_KEYS: ReadonlySet<string> = new Set(['$and', '$or', '$not']);

/**
 * The fields a source's `where` reads, in the order it reads them: every
 * condition key that is no logical key, and every cross-field comparand
 * (`FieldReferenceSchema`, `{ $field }`), each by its first segment. The
 * reading the save door takes (`selectingFieldsOf` in
 * `@objectstack/service-knowledge`'s `knowledge-source-admission.ts`),
 * restated here because this package never depends on a runtime. A `where`
 * that is no condition object reads no field.
 */
export function whereFieldsOf(where: unknown): string[] {
  const out = new Set<string>();
  const comparands = (operand: unknown): void => {
    if (!operand || typeof operand !== 'object') return;
    if (Array.isArray(operand)) {
      for (const member of operand) comparands(member);
      return;
    }
    const reference = FieldReferenceSchema.safeParse(operand);
    if (reference.success) out.add(reference.data.$field.split('.')[0]!);
    for (const member of Object.values(operand as AnyRec)) comparands(member);
  };
  const walk = (condition: unknown): void => {
    if (!isRec(condition)) return;
    for (const [key, value] of Object.entries(condition)) {
      if (WHERE_LOGICAL_KEYS.has(key)) {
        if (Array.isArray(value)) for (const member of value) walk(member);
        else walk(value);
        continue;
      }
      out.add(key.split('.')[0]!);
      comparands(value);
    }
  };
  walk(where);
  return [...out];
}

/**
 * The ids of the packages the stack's manifest declares in `dependencies`
 * that its artifact (`packages[]`) does not carry: packages whose objects the
 * build cannot see, and the publish door's closure holds.
 */
function unseenDeclaredDependencies(stack: AnyRec): string[] {
  const manifest = stack.manifest;
  if (!isRec(manifest)) return [];
  const declared = manifest.dependencies;
  const ids = Array.isArray(declared)
    ? declared.filter((d): d is string => typeof d === 'string' && d !== '')
    : isRec(declared)
      ? Object.keys(declared)
      : [];
  if (ids.length === 0) return [];
  const carried = new Set<string>();
  for (const entry of packagesOf(stack)) {
    const id = isRec(entry.manifest) ? str(entry.manifest.id) : '';
    if (id) carried.add(id);
  }
  return ids.filter((id) => !carried.has(id) && id !== str(manifest.id));
}

/**
 * Report every knowledge source of `stack` whose object or fields the stack
 * does not have, whose object the knowledge service never searches for a
 * caller it judges, or that names a field the index never carries. Reads
 * `stack.knowledgeSources`, `stack.manifest.dependencies`, `stack.objects`
 * and the objects of `stack.packages[]`, with the fields every
 * `objectExtensions` entry adds; safe on any shape.
 *
 * @param options.packageScope The package closure the runtime publish gate
 *   narrowed `stack.objects` to (`AuthoringRuleContext.packageScope`), present
 *   only when one was in force. An unresolved object is then outside the
 *   package's reach, and the verdict says so with the closure remedy.
 * @param options.wholeCollection `true` when `stack.objects` is the whole
 *   collection a runtime host serves (a gated write that names no package),
 *   as the list-view and form members read it: an unresolved object exists
 *   nowhere, and the declared-dependency hedge does not apply.
 */
export function validateKnowledgeSource(
  stack: AnyRec,
  options: {
    packageScope?: { readonly packageId: string; readonly dependencies: readonly string[] };
    wholeCollection?: boolean;
  } = {},
): KnowledgeSourceFinding[] {
  const out: KnowledgeSourceFinding[] = [];
  if (!isRec(stack)) return out;
  const sources = collectionEntries(stack.knowledgeSources, 'knowledgeSources');
  if (sources.length === 0) return out;
  const closure = options.packageScope;
  const atDoor = !!closure || options.wholeCollection === true;

  // The stack's own objects as served, then what a package of its artifact
  // ships (ADR-0130 D4: the release artifact is the co-ownership boundary, so
  // the per-package pass of `os build` resolves a sibling's object). An object
  // only the top level declares is read as served too.
  const objects = new Map<string, AnyRec>();
  for (const o of objectsAsServed(stack).objects) if (str(o.name)) objects.set(str(o.name), o);
  for (const o of topLevelObjectsAsServed(stack)) if (str(o.name) && !objects.has(str(o.name))) objects.set(str(o.name), o);
  for (const entry of packagesOf(stack)) {
    const body = entry.manifest;
    if (!isRec(body)) continue;
    for (const o of recordsOf(body.objects)) if (str(o.name) && !objects.has(str(o.name))) objects.set(str(o.name), o);
  }
  // [#45531] And the fields an extension adds to it, from any package or the top level.
  for (const o of withFieldsExtensionsAdd(stack, [...objects.values()], injectedColumnsFor)) objects.set(str(o.name), o);
  // An empty whole collection means the host supplied no universe (a failed
  // registry read), as the list-view and form members read it: no object
  // verdict is drawn from it.
  const noUniverse = !closure && options.wholeCollection === true && objects.size === 0;
  // The whole collection the host serves holds every platform object a
  // package registers there, so an absent platform name, known or merely
  // prefixed, exists nowhere: judged as an unprefixed name is (K4).
  const whole = !closure && options.wholeCollection === true;
  const unseen = atDoor ? [] : unseenDeclaredDependencies(stack);

  for (const { rec, path } of sources) {
    const where = `knowledge source "${str(rec.name) || path}"`;
    const source = rec.source;
    if (!isRec(source)) continue;
    const objectName = str(source.object);
    if (!objectName) continue;
    const objectPath = `${path}.source.object`;
    const def = objects.get(objectName);

    if (!def) {
      if (noUniverse) continue;
      // Limb 1 of the closure keeps every system object the host serves, and
      // asked by name alone (`isSystemObject`) it keeps every `sys_` one: an
      // absent `sys_` name is as final under a closure as against the whole
      // collection. A `cloud_` / `ai_` name is kept only on its definition's
      // `isSystem: true`, which the name does not tell, so it is not here.
      const absentSystemObject = !!closure && isSystemObject({ name: objectName });
      // A platform object a known package registers: its declaration is not
      // in this stack, so neither its fields nor its gates can be read here.
      // Against the whole collection it is in hand, and its absence is final.
      if (!whole && !absentSystemObject && isPlatformProvidedObjectName(objectName)) continue;
      if (absentSystemObject) {
        out.push({
          severity: 'error',
          rule: KNOWLEDGE_SOURCE_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`source.object\` names '${objectName}', a system object the host does not serve. The closure of ` +
            `package "${closure.packageId}" holds every system object the host serves, so no dependency brings it ` +
            'in, and the source indexes nothing.' +
            suggestName(objectName, objects.keys()),
          hint: 'Name a system object the host serves (check the spelling), or another object inside that closure',
        });
      } else if (closure) {
        out.push({
          severity: 'error',
          rule: KNOWLEDGE_SOURCE_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`source.object\` names '${objectName}', which is outside the closure of package "${closure.packageId}" ` +
            '(the package, the packages its manifest declares in `dependencies`, and platform objects), so the ' +
            'source indexes nothing where the package is installed without that dependency.' +
            suggestName(objectName, objects.keys()),
          hint: closureDependencyRemedy(objectName, closure.packageId, 'name an object inside that closure'),
        });
      } else if (!whole && hasPlatformObjectPrefix(objectName)) {
        out.push({
          severity: 'warning',
          rule: KNOWLEDGE_SOURCE_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`source.object\` names '${objectName}', which has a platform prefix, but no known package registers it ` +
            'and this stack does not define it, so the source likely indexes nothing.' +
            suggestName(objectName, objects.keys()),
          hint: 'Check the spelling against the object the providing package registers, or ignore this if a third-party package provides it',
        });
      } else if (unseen.length > 0) {
        out.push({
          severity: 'warning',
          rule: KNOWLEDGE_SOURCE_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`source.object\` names '${objectName}', which this stack does not define. The manifest declares ` +
            `${unseen.map((id) => `"${id}"`).join(', ')} in \`dependencies\`, whose objects this build cannot see; ` +
            'if none of them defines it, the source indexes nothing, and the publish is refused.' +
            suggestName(objectName, objects.keys()),
          hint:
            'Ignore this if a declared dependency defines the object (the publish checks it against the package\'s ' +
            'closure); otherwise name an object the stack defines (check the spelling)',
        });
      } else if (whole) {
        // A write that names no package: its author has no stack and no
        // manifest, only the organization's objects and the packages it installs.
        out.push({
          severity: 'error',
          rule: KNOWLEDGE_SOURCE_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`source.object\` names '${objectName}', which is not an object of this organization (neither one it ` +
            'authored nor one an installed package registers), so the source indexes nothing and no search ever ' +
            'returns a hit from it.' +
            suggestName(objectName, objects.keys()),
          hint: `Name an object the organization has (check the spelling), or install the package that provides '${objectName}' first`,
        });
      } else {
        out.push({
          severity: 'error',
          rule: KNOWLEDGE_SOURCE_OBJECT_UNKNOWN,
          where,
          path: objectPath,
          message:
            `\`source.object\` names '${objectName}', which this stack does not define, so the source indexes nothing ` +
            'and no search ever returns a hit from it.' +
            suggestName(objectName, objects.keys()),
          hint:
            'Name an object the stack defines (check the spelling) or a platform object by its full name; for an ' +
            'object another package defines, declare that package in the manifest\'s `dependencies` and install it',
        });
      }
      continue;
    }

    // [ADR-0161 K4] The gates that need no principal, in the admission's order.
    const enable = (isRec(def.enable) ? def.enable : undefined) as EnableLike | undefined;
    if (!canServeApiOperation(enable, SEARCH_OPERATION)) {
      out.push({
        severity: 'error',
        rule: KNOWLEDGE_SOURCE_OBJECT_NOT_SEARCHABLE,
        where,
        path: objectPath,
        message:
          `the API does not serve object '${objectName}' for \`search\` (\`enable.apiEnabled\` is false, its ` +
          '`enable.apiMethods` list does not grant `list`, from which search derives, or it grants `list` beside ' +
          '`enable.searchable: false`), so the knowledge service never searches this source for a caller it judges.',
        hint:
          `Serve '${objectName}' for search: keep \`enable.apiEnabled\` true and, where it declares ` +
          '`enable.apiMethods`, include `list` with `enable.searchable` not false; or index another object',
      });
    }
    if (isSystemObjectName(objectName) && !isAiReadExposed(def)) {
      out.push({
        severity: 'error',
        rule: KNOWLEDGE_SOURCE_SYSTEM_OBJECT_NOT_AI_READABLE,
        where,
        path: objectPath,
        message:
          `'${objectName}' is a system object that does not opt into AI reads (\`enable.aiReadable: true\`), so ` +
          'the knowledge service never searches this source for a caller it judges.',
        hint: 'Index a business object, or a system object whose definition declares `enable.aiReadable: true`',
      });
    }

    const fields = declaredFieldsOf(def);
    if (!fields) continue;
    const addressable = injectedColumnsFor(def);
    const known = (): string[] => [...fields.keys(), ...[...addressable].filter((n) => !fields.has(n))];
    const managedBy = def.managedBy;
    const judgeMembers = (key: 'content' | 'metadataFields') => {
      const members = source[key];
      if (!Array.isArray(members)) return;
      members.forEach((member, k) => {
        if (typeof member !== 'string' || member === '') return;
        const memberPath = `${path}.source.${key}[${k}]`;
        const field = fields.get(member);
        if (!field) {
          if (addressable.has(member)) return;
          out.push({
            severity: 'error',
            rule: KNOWLEDGE_SOURCE_FIELD_UNKNOWN,
            where,
            path: memberPath,
            message:
              `\`source.${key}\` names field '${member}', which object '${objectName}' does not define, so the ` +
              'index reads nothing for it on any record.' +
              suggestName(member, known()),
            hint: `Name a field of '${objectName}' (check the spelling), or remove it from \`${key}\``,
          });
          return;
        }
        const credential = isMaskedOnReadFieldType(field.type, managedBy);
        if (credential || field.internal === true) {
          out.push({
            severity: 'warning',
            rule: KNOWLEDGE_SOURCE_FIELD_NEVER_INDEXED,
            where,
            path: memberPath,
            message:
              `\`source.${key}\` names field '${member}' of '${objectName}', which is ` +
              (credential ? `a credential-class field (\`${str(field.type)}\`)` : 'declared `internal: true`') +
              ', and the index never carries it, so the member is skipped.',
            hint: `Remove '${member}' from \`${key}\``,
          });
        }
      });
    };
    judgeMembers('content');
    judgeMembers('metadataFields');

    // [ADR-0161 K4, row 4] The fields the `where` reads exist, as the save
    // door judges them: a filter on a field no record has selects by nothing.
    for (const field of whereFieldsOf(source.where)) {
      if (fields.has(field) || addressable.has(field)) continue;
      const notLogical = field.startsWith('$')
        ? ' and which is not a logical key of the filter (`$and`, `$or`, `$not`)'
        : '';
      out.push({
        severity: 'error',
        rule: KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN,
        where,
        path: `${path}.source.where`,
        message:
          `\`source.where\` reads field '${field}', which object '${objectName}' does not define${notLogical}, so the ` +
          'source would select its records by a field no record has.' +
          suggestName(field, known()),
        hint: `Name a field of '${objectName}' (check the spelling), or remove it from \`where\``,
      });
    }

    // [ADR-0161 K4] The document unit: a single-valued parent link. Judged
    // only when `metadataFields` lists it (otherwise the parse refuses it, and
    // names that fix), and not for a member no column answers to (the
    // field-unknown verdict above already reported it).
    const documentBy = source.documentBy;
    const listed = Array.isArray(source.metadataFields) && source.metadataFields.includes(documentBy);
    const judged = typeof documentBy === 'string' && documentBy !== '' && listed;
    if (judged && (fields.has(documentBy) || addressable.has(documentBy))) {
      const refusal = documentUnitRefusal(documentBy, def, fields);
      if (refusal) {
        out.push({
          severity: 'error',
          rule: KNOWLEDGE_SOURCE_DOCUMENT_BY_NOT_PARENT_LINK,
          where,
          path: `${path}.source.documentBy`,
          ...documentUnitRefusalText(objectName, documentBy, refusal),
        });
      }
    }

    // [ADR-0161, the dated note of 2026-11-29 under K1] Each affinity entry's
    // field points at the object its caller fact names. Judged, as at the save
    // door, only on a field `metadataFields` lists (otherwise the parse
    // refuses it, and names that fix) and the object declares.
    const affinity = source.affinity;
    if (Array.isArray(affinity)) {
      const metadataFields = Array.isArray(source.metadataFields) ? source.metadataFields : [];
      affinity.forEach((entry, i) => {
        if (!isRec(entry) || typeof entry.field !== 'string' || !metadataFields.includes(entry.field)) return;
        const fieldDef = fields.get(entry.field);
        if (!fieldDef) return;
        const refusal = affinityTargetRefusal(objectName, fieldDef, entry, i);
        if (refusal) {
          out.push({
            severity: 'error',
            rule: KNOWLEDGE_SOURCE_AFFINITY_FIELD_NOT_CALLER_TARGET,
            where,
            path: `${path}.source.affinity[${i}].field`,
            ...refusal,
          });
        }
      });
    }

    // [ADR-0161, the dated note of 2026-11-29 under K1] Each follow member
    // can bring a record: a lookup or master_detail field whose target the
    // record tools serve. Judged, as at the save door, only on a member
    // `metadataFields` lists and the object declares.
    const expand = isRec(source.expand) ? source.expand : undefined;
    if (expand && Array.isArray(expand.follow)) {
      const metadataFields = Array.isArray(source.metadataFields) ? source.metadataFields : [];
      expand.follow.forEach((member, i) => {
        if (typeof member !== 'string' || !metadataFields.includes(member)) return;
        const fieldDef = fields.get(member);
        if (!fieldDef) return;
        const refusal = followMemberRefusal(objectName, member, fieldDef, i, (name) => objects.get(name));
        if (refusal) {
          out.push({
            severity: 'error',
            rule: KNOWLEDGE_SOURCE_FOLLOW_BRINGS_NOTHING,
            where,
            path: `${path}.source.expand.follow[${i}]`,
            ...refusal,
          });
        }
      });
    }
  }
  return out;
}
