// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which knowledge sources a caller's search may reach — the exposure
 * decision and the field-level read rules, asked at SOURCE granularity before
 * a source is searched.
 *
 * ## Why the knowledge service owes them
 *
 * A knowledge passage is built at index time, under a system context, from
 * every `content` member of its source (plus the object's display field
 * as the title, and the source's `metadataFields`). The row re-check in `applyPermissionFilter` asks
 * only "may this caller read the row?". Every other door that serves object
 * rows outside the data routes also asks the spec's one exposure decision
 * (`canServeApiOperation`, ADR-0049) and the caller's field-level read rules —
 * the MCP record tools, the analytics door, the cross-object search — so a
 * caller who may read a row but not one of the fields its passage was built
 * from was served that field's text here, and an object the API does not serve
 * at all was served as passages. ADR-0090 D10 rule 1: "An over-privileged agent
 * prompted by an under-privileged user must not leak what the user could never
 * see."
 *
 * ## The gates, in order, per object
 *
 * 1. **Disabled package.** An object whose owning package is disabled is
 *    refused, by the registry's own predicate (`registryObjectPackageDisabled`,
 *    `@objectstack/core` — the one the data route and the analytics door ask).
 * 2. **API exposure.** `canServeApiOperation(enable, 'search')` — the decision
 *    and operation the cross-object search asks: a knowledge search is a search
 *    over the object's rows. `apiEnabled: false` refuses, and so does an
 *    `apiMethods` whitelist that does not grant `list` (search derives from
 *    `list`; `search` itself is a retired list value the parse strips) or that
 *    grants `list` beside `enable.searchable: false`.
 * 3. **System objects.** A `sys_*` object is served only when it opts into AI
 *    reads by its one reading, `isAiReadExposed` (`enable.aiReadable: true`,
 *    the stored-metadata family never) — the posture the MCP record tools take.
 *
 * Then, per source, the **field gate**: every field the source serves (each
 * `content` member, each `metadataFields` member and the title field —
 * `documentTitleField`), less the credential-class and `internal` fields the
 * index never carries, must be QUERYABLE by the caller.
 * Queryable, not merely readable: a passage carries the value the index read
 * under a system context, unmasked, and the search matches on it — a field the
 * caller is served masked is readable and not queryable, exactly the fields
 * whose unmasked text a passage would disclose. When one served field is not
 * queryable, the whole source is not searched for that caller: a passage
 * cannot be partially withheld after the fact (its text and its embedding are
 * one unit), and searching it at all would make row presence an oracle on the
 * hidden value.
 *
 * ## An index built under an earlier title rule
 *
 * A document indexed before the title became the display field carries the
 * value of a field named `title`, which the field gate no longer asks about
 * (it serves the display field, ADR-0161 K5). A complete build under the
 * current recipe rewrites every such document it walks (its `docHash` covers
 * the title), and removes the rest only when it purges: the recipe hash
 * names the title rule (ADR-0161 K7) and was first recorded by code that
 * already read the display field. So a source over which such a document
 * could be served ({@link mayServeEarlierRuleTitle}) is searched only once
 * its adapter's `indexStatus` reports the fingerprint and the recipe hash
 * the service computes now, and only where the builds that record that hash
 * purge: never for a source with `refresh.onRecordChange: false`, nor on an
 * adapter with no `listDocuments`, no `completeBuild` or no `indexStatus`
 * (`KnowledgeService.unprovenIndex`). Until then it is refused
 * `KNOWLEDGE_REBUILD_REQUIRED` (`KnowledgeService.search`), never served
 * through a gate that asks about `title`.
 *
 * The proof speaks for the index as its last complete build left it, not for
 * a document left in place by that build's purge or written after it. So each
 * hit of a proven source is also checked against its record as it reads now
 * (`KnowledgeService.dropUnverifiedHits`): it is served only when the record
 * still belongs to the source and the stored `docHash` is the one the current
 * recipe assembles from it. A check that cannot be made drops the hit, and the
 * check's read decides only whether a hit is served.
 *
 * The fields the source's `where` reads ({@link selectingFieldsOf}) are judged
 * by the same rule, at save and at search: the source selects its records by
 * them, so they are part of what the source reads of the object. None is
 * subtracted for being withheld from the index; the filter reads the field
 * whether or not a passage carries it.
 *
 * ## Where the field answer comes from
 *
 * The `security` service's `getQueryableFields`; absent that method, or when it
 * answers `undefined`, its `getReadableFields` less every field declaring a
 * `maskingRule` (the contract's fallback, `ISecurityService.getQueryableFields`).
 * With no `security` service at all, the same fallback over the object's own
 * declaration: every field is readable, and every field declaring a
 * `maskingRule` is not queryable.
 *
 * ## Fail direction
 *
 * Access-narrowing, so it fails CLOSED: a schema read, package probe or field
 * answer that throws refuses the source (the service logs it at `error`); a
 * security service that answers neither field question refuses it too. No new
 * spec key: the gates read declarations the object already carries.
 *
 * The system context bypasses every gate (the service never calls this for
 * one), as it bypasses the row re-check.
 */

import {
  FieldReferenceSchema,
  canServeApiOperation,
  isAiReadExposed,
  referenceTargetOf,
  resolveDisplayField,
  type EnableLike,
  type TitleEligibleFieldDef,
} from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { DocumentUnitVerdict } from './knowledge-search-scope.js';
import {
  collectCredentialWriteResponseFields,
  collectInternalWriteResponseFields,
} from '@objectstack/core';

/** The canonical operation a knowledge search is judged as — the cross-object search's. */
export const KNOWLEDGE_SEARCH_OPERATION = 'search';

/**
 * The slice of the `security` service the field gate reads. Both members are
 * optional here only because the service is reached duck-typed; on a
 * conforming `ISecurityService` `getReadableFields` is required.
 */
export interface KnowledgeFieldSecurity {
  getQueryableFields?(object: string, context?: ExecutionContext): Promise<string[] | undefined>;
  getReadableFields?(object: string, context?: ExecutionContext): Promise<string[] | undefined>;
}

/** Why a source is not searched for a caller. */
export type KnowledgeSourceRefusal =
  | 'object-package-disabled'
  | 'object-api-not-served'
  | 'system-object-not-ai-readable'
  | 'field-not-queryable'
  | 'field-answer-unavailable';

export type KnowledgeSourceAdmission =
  | { admitted: true }
  | {
      admitted: false;
      reason: KnowledgeSourceRefusal;
      object: string;
      field?: string;
      /** For `field-not-queryable`: how the source uses the field. Absent means it serves it. */
      use?: 'where';
    };

/** What the gates read, handed over by the service. Any member may throw: the caller refuses on a throw. */
export interface KnowledgeAdmissionDeps {
  /** The object's registered definition; `undefined` when the engine declares nothing for it. */
  readSchema(object: string): unknown;
  /** `true` only for an object whose owning package is disabled. */
  isObjectPackageDisabled(object: string): boolean;
  /** The `security` service, or `undefined` when the host registers none. */
  resolveSecurity(): KnowledgeFieldSecurity | undefined;
}

/** The field answer for one object and one caller. */
type FieldAnswer =
  /** The queryable field set the security service answered (or its read projection less masked fields). */
  | { kind: 'listed'; queryable: ReadonlySet<string> }
  /** No security service: every field is queryable except the ones declaring a `maskingRule`. */
  | { kind: 'masked-only'; masked: ReadonlySet<string> }
  /** The security service answered neither question. */
  | { kind: 'unanswered' };

/** The per-object verdict, computed once per (caller, object) per search. */
export interface ObjectAdmission {
  readonly object: string;
  readonly schema: unknown;
  readonly refused?: Exclude<KnowledgeSourceRefusal, 'field-not-queryable' | 'field-answer-unavailable'>;
  readonly fields?: FieldAnswer;
}

/** Field names an object declares (record or array form); `undefined` when the schema carries none. */
export function declaredFields(schema: unknown): Array<[string, unknown]> | undefined {
  const fields = (schema as { fields?: unknown } | null | undefined)?.fields;
  if (Array.isArray(fields)) {
    return fields
      .map((f) => [(f as { name?: unknown } | null)?.name, f] as [unknown, unknown])
      .filter((e): e is [string, unknown] => typeof e[0] === 'string' && e[0].length > 0);
  }
  if (fields && typeof fields === 'object') return Object.entries(fields as Record<string, unknown>);
  return undefined;
}

/**
 * The field a knowledge document's `title` is read from (ADR-0161 K5: the
 * title is the object's display field) — one answer for assembly
 * (`recordToDocument`) and for the field gate ({@link servedFieldsOf}), so a
 * caller is never served a title from a field the gate did not ask about.
 *
 * - **An object definition**: its display field, `resolveDisplayField`
 *   (ADR-0079: `nameField`, its deprecated alias `displayNameField`, else the
 *   derivation). A resolved field the definition does not declare, when it
 *   declares its fields, gives no title; so does a definition that resolves
 *   none.
 * - **No object definition**: a field named `title`, as assembly read it
 *   before it asked the definition.
 */
export function documentTitleField(schema: unknown): string | undefined {
  if (schema === undefined || schema === null || typeof schema !== 'object') return 'title';
  const meta = schema as { nameField?: unknown; displayNameField?: unknown };
  const declared = declaredFields(schema);
  const field = resolveDisplayField({
    nameField: typeof meta.nameField === 'string' && meta.nameField.length > 0 ? meta.nameField : undefined,
    displayNameField:
      typeof meta.displayNameField === 'string' && meta.displayNameField.length > 0 ? meta.displayNameField : undefined,
    fields: declared
      ? (Object.fromEntries(declared.map(([name, def]) => [name, (def ?? {}) as TitleEligibleFieldDef])) as Record<
          string,
          TitleEligibleFieldDef
        >)
      : undefined,
  });
  if (field === undefined) return undefined;
  if (declared && !declared.some(([name]) => name === field)) return undefined;
  return field;
}

/** Every field the object declares with a `maskingRule`. */
function maskingRuleFields(schema: unknown): Set<string> {
  const out = new Set<string>();
  for (const [name, def] of declaredFields(schema) ?? []) {
    const rule = (def as { maskingRule?: unknown } | null | undefined)?.maskingRule;
    if (rule !== undefined && rule !== null) out.add(name);
  }
  return out;
}

const isSystemObjectName = (object: string): boolean => /^sys_/i.test(object);

/**
 * The object-level gates and the caller's field answer for `object`. Throws
 * when a lookup throws or the security service is unusable; the caller refuses
 * every source over the object then.
 */
export async function admitObject(
  object: string,
  context: ExecutionContext,
  deps: KnowledgeAdmissionDeps,
): Promise<ObjectAdmission> {
  const schema = deps.readSchema(object);
  if (deps.isObjectPackageDisabled(object) === true) {
    return { object, schema, refused: 'object-package-disabled' };
  }
  const enable = (schema as { enable?: unknown } | null | undefined)?.enable as EnableLike | null | undefined;
  if (!canServeApiOperation(enable, KNOWLEDGE_SEARCH_OPERATION)) {
    return { object, schema, refused: 'object-api-not-served' };
  }
  const declaredName = (schema as { name?: unknown } | null | undefined)?.name;
  const isSystemObject = isSystemObjectName(object) || (typeof declaredName === 'string' && isSystemObjectName(declaredName));
  if (isSystemObject && !isAiReadExposed(schema)) {
    return { object, schema, refused: 'system-object-not-ai-readable' };
  }

  const security = deps.resolveSecurity();
  if (!security) {
    return { object, schema, fields: { kind: 'masked-only', masked: maskingRuleFields(schema) } };
  }
  if (typeof security.getQueryableFields === 'function') {
    const queryable = await security.getQueryableFields(object, context);
    if (queryable !== undefined) return { object, schema, fields: { kind: 'listed', queryable: new Set(queryable) } };
  }
  if (typeof security.getReadableFields !== 'function') {
    throw new Error(
      'the registered "security" service exposes neither getQueryableFields() nor getReadableFields(), so it ' +
        'cannot answer which fields the caller may read',
    );
  }
  const readable = await security.getReadableFields(object, context);
  if (readable === undefined) return { object, schema, fields: { kind: 'unanswered' } };
  const masked = maskingRuleFields(schema);
  return { object, schema, fields: { kind: 'listed', queryable: new Set(readable.filter((f) => !masked.has(f))) } };
}

/**
 * The fields a source serves in a passage, a hit's `title` or its `metadata`,
 * less the ones the index never carries (`recordToDocument`'s withheld set).
 * A source lists every field it serves (ADR-0161 K5: `content` takes no
 * wildcard), so the set never depends on what else the object declares.
 */
export function servedFieldsOf(objSource: ObjectKnowledgeSource, schema: unknown): Set<string> {
  const withheld = new Set<string>([
    ...collectCredentialWriteResponseFields(schema),
    ...collectInternalWriteResponseFields(schema),
  ]);
  const served = new Set<string>();
  for (const field of objSource.content) served.add(field);
  for (const field of objSource.metadataFields ?? []) served.add(field);
  // `recordToDocument` serves the title field's value whatever the source names.
  const titleField = documentTitleField(schema);
  if (titleField !== undefined) served.add(titleField);
  for (const field of withheld) served.delete(field);
  return served;
}

/**
 * Whether an index of `objSource` built under the earlier title rule could
 * serve a field the field gate does not ask about: the object declares a
 * field named `title` (or its fields cannot be enumerated), the index may
 * carry it (it is neither credential-class nor `internal`), and the source
 * does not serve it ({@link servedFieldsOf}). A source for which this is
 * `true` is searched for a caller only once its index is proven built under
 * the current recipe; for any other source the earlier rule served nothing
 * the gate does not ask about.
 */
export function mayServeEarlierRuleTitle(objSource: ObjectKnowledgeSource, schema: unknown): boolean {
  const declared = declaredFields(schema);
  if (declared && !declared.some(([name]) => name === 'title')) return false;
  const withheld = new Set<string>([
    ...collectCredentialWriteResponseFields(schema),
    ...collectInternalWriteResponseFields(schema),
  ]);
  if (withheld.has('title')) return false;
  return !servedFieldsOf(objSource, schema).has('title');
}

/** Logical keys of the filter grammar: never field names. */
const WHERE_LOGICAL_KEYS: ReadonlySet<string> = new Set(['$and', '$or', '$not']);

/**
 * The fields a source's `where` reads: every condition key and every
 * cross-field comparand (`FieldReferenceSchema`, `{ $field }`), each by its
 * first segment, so a dotted path is judged on the local field it starts
 * from. It is the reading the engine's own predicate guard takes of a
 * caller's filter. A key that is no logical key is a field name, so an
 * operator the grammar does not know is judged as a field: at an author's
 * save, as one the object does not define (`absentSourceReference`), and
 * otherwise as one no caller may query. Either way the source is refused:
 * the direction is closed.
 */
export function selectingFieldsOf(objSource: Pick<ObjectKnowledgeSource, 'where'>): Set<string> {
  const out = new Set<string>();
  const comparands = (operand: unknown): void => {
    if (!operand || typeof operand !== 'object') return;
    if (Array.isArray(operand)) {
      for (const member of operand) comparands(member);
      return;
    }
    const reference = FieldReferenceSchema.safeParse(operand);
    if (reference.success) out.add(reference.data.$field.split('.')[0]!);
    for (const member of Object.values(operand as Record<string, unknown>)) comparands(member);
  };
  const walk = (condition: unknown): void => {
    if (!condition || typeof condition !== 'object' || Array.isArray(condition)) return;
    for (const [key, value] of Object.entries(condition as Record<string, unknown>)) {
      if (WHERE_LOGICAL_KEYS.has(key)) {
        if (Array.isArray(value)) for (const member of value) walk(member);
        else walk(value);
        continue;
      }
      out.add(key.split('.')[0]!);
      comparands(value);
    }
  };
  walk(objSource.where);
  return out;
}

/** The field gate for one source over an object the object-level gates admitted. */
export function admitSourceFields(
  objSource: ObjectKnowledgeSource,
  admission: ObjectAdmission,
): KnowledgeSourceAdmission {
  const { object, fields } = admission;
  if (!fields || fields.kind === 'unanswered') {
    return { admitted: false, reason: 'field-answer-unavailable', object };
  }
  const served = servedFieldsOf(objSource, admission.schema);
  const selecting = selectingFieldsOf(objSource);
  const queryable =
    fields.kind === 'masked-only'
      ? (field: string) => !fields.masked.has(field)
      : (field: string) => fields.queryable.has(field);
  for (const field of served) {
    if (!queryable(field)) return { admitted: false, reason: 'field-not-queryable', object, field };
  }
  for (const field of selecting) {
    if (!queryable(field)) return { admitted: false, reason: 'field-not-queryable', object, field, use: 'where' };
  }
  return { admitted: true };
}

/**
 * [`source.documentBy`] The save-time refusal of a document unit that is not a
 * single-valued parent link of the source's object: what the field is, why it
 * cannot group a record under a parent, and the fix. `verdict` is the
 * parent-link rule's answer (`documentUnitOf`, `knowledge-search-scope.ts`), so
 * the save door and the search scope judge a parent link by one rule. Decided
 * from the object's definition alone, as the "does not exist" arm of the save
 * door is: the sentence tells a `manage_metadata` holder nothing the metadata
 * plane does not already serve them. It ends without its full stop, so the
 * door can add its own remedy before it.
 */
export function documentUnitRefusalText(
  object: string,
  field: string,
  verdict: Extract<DocumentUnitVerdict, { unit: false }>,
): string {
  const fix = `Name the lookup or master_detail field of '${object}' that points at each record's parent record, or remove \`documentBy\``;
  const named = `\`source.documentBy\` names '${field}'`;
  const typed = verdict.type === undefined ? 'a field' : `a \`${verdict.type}\` field`;
  switch (verdict.reason) {
    case 'undeclared':
      return `${named}, which object '${object}' does not declare (a system column the platform adds is no parent link), ` +
        `so it links no record to a parent. ${fix}`;
    case 'withheld':
      return `${named}, a credential or internal field of object '${object}': the index never stores such a field, so no ` +
        `passage would carry the parent to group by. ${fix}; it must be neither credential-class nor internal`;
    case 'not-a-link':
      return `${named}, ${typed} of object '${object}': the document unit is a parent record, so the field must be a ` +
        'lookup or master_detail field that points at it' +
        (verdict.type === 'user' ? ' (a user field names a person, not the document a record is part of)' : '') +
        `. ${fix}`;
    case 'no-target':
      return `${named}, ${typed} of object '${object}' whose target object cannot be read (it declares no \`reference\`), ` +
        `so the parent it holds is not known. Declare the field's \`reference\`, or ${fix.charAt(0).toLowerCase()}${fix.slice(1)}`;
    case 'multiple':
      return `${named}, ${typed} of object '${object}' declared \`multiple: true\`: a record that names several parents ` +
        `belongs to no one document. ${fix}; it must hold one parent (not \`multiple\`)`;
  }
}

/** The object each `source.affinity` caller fact is compared with: the field must point at it. */
export const AFFINITY_CALLER_TARGETS: Readonly<Record<'user' | 'business_unit', string>> = Object.freeze({
  user: 'sys_user',
  business_unit: 'sys_business_unit',
});

/**
 * [`source.affinity`, ADR-0161, the dated note of 2026-11-29 under K1] The
 * save-time refusal of an affinity entry whose `field` does not point at the
 * object its `caller` names (`sys_user` for `user`, `sys_business_unit` for
 * `business_unit`): such an entry compares a value that is never the caller's
 * id, so it would match nothing. Judged on the object's definition alone,
 * through the spec's one answer for a field's target (`referenceTargetOf`).
 * Answers `undefined` when the entry is sound, or when the object or the
 * field is not declared (the "does not exist" arm judges that). The remedy
 * it offers is one the parse admits: a `nearest` entry is pointed at a
 * `boost`, since `nearest` takes `caller: 'business_unit'` alone. The
 * sentence ends without its full stop, so the door can add its own remedy.
 */
export function affinityTargetRefusalText(
  object: string,
  schema: unknown,
  entry: { field?: unknown; caller?: unknown; mode?: unknown },
  index: number,
): string | undefined {
  const { field, caller, mode } = entry;
  if (typeof field !== 'string' || (caller !== 'user' && caller !== 'business_unit')) return undefined;
  const def = declaredFields(schema)?.find(([name]) => name === field)?.[1];
  if (def === undefined) return undefined;
  const expected = AFFINITY_CALLER_TARGETS[caller];
  let target: string | undefined;
  try {
    target = referenceTargetOf(def);
  } catch {
    target = undefined;
  }
  if (target === expected) return undefined;
  const type = (def as { type?: unknown } | null)?.type;
  const what = target === undefined
    ? `${typeof type === 'string' ? `a \`${type}\` field` : 'a field'} that points at no object`
    : `a field that points at '${target}'`;
  return `\`source.affinity[${index}]\` compares field '${field}' of object '${object}' with the caller's ` +
    `${caller === 'user' ? 'user id' : 'business units'}, but '${field}' is ${what}, so its value is never the caller's and ` +
    `the entry would match nothing. Name a field of '${object}' that points at '${expected}' ` +
    `(${caller === 'user' ? "a `user` field, or a lookup to 'sys_user'" : "a lookup to 'sys_business_unit'"}), ` +
    `also listed in \`metadataFields\`, or ${caller === 'user'
      ? "write `caller: 'business_unit'` for a field that points at 'sys_business_unit'"
      : mode === 'nearest'
        ? "write a `boost` entry with `caller: 'user'` and `places` for a field that points at 'sys_user' " +
          '(`nearest` orders by business unit only)'
        : "write `caller: 'user'` for a field that points at 'sys_user'"}`;
}

/**
 * The field types a `source.expand.follow` member may name: a link to one
 * record of another object (never `user`, which names a person). One
 * vocabulary for the save door and the reader (`knowledge-expand.ts`).
 */
export const FOLLOWED_FIELD_TYPES: ReadonlySet<string> = new Set(['lookup', 'master_detail']);

/**
 * [`source.expand.follow`, ADR-0161, the dated note of 2026-11-29 under K1,
 * "Refused when it is written"] The save-time refusal of a follow member the
 * hop could bring nothing through (ADR-0078): a field of `object` that is not
 * a `lookup` or `master_detail` field, one whose target `referenceTargetOf`
 * cannot read, or one whose target the record tools serve to no caller — an
 * object the API does not serve for `get`, or a system object without
 * `enable.aiReadable` (`isAiReadExposed`), the object gates the reader asks
 * of every caller. Judged on the definitions alone: `schema` is the indexed
 * object's, `readSchema` answers the target's (`undefined` when it is not in
 * hand, or its package is disabled, a state and not a mistake: the target
 * gates are then not judged). Answers `undefined` when the member is sound,
 * or when the object does not declare the field (the "does not exist" arm
 * judges that). The sentence ends without its full stop, so the door can add
 * its own remedy. Throws what `readSchema` throws.
 */
export function followMemberRefusalText(
  object: string,
  schema: unknown,
  field: string,
  index: number,
  readSchema: (object: string) => unknown,
): string | undefined {
  const def = declaredFields(schema)?.find(([name]) => name === field)?.[1];
  if (def === undefined) return undefined;
  const type = (def as { type?: unknown } | null)?.type;
  const named = `\`source.expand.follow[${index}]\` names '${field}'`;
  const drop = `remove '${field}' from \`expand.follow\``;
  if (typeof type !== 'string' || !FOLLOWED_FIELD_TYPES.has(type)) {
    return `${named}, ${typeof type === 'string' ? `a \`${type}\` field` : 'a field'} of object '${object}': a hop ` +
      'brings the record a lookup or master_detail field points at, so the member would bring nothing' +
      (type === 'user' ? ' (a `user` field names a person, and is not followed)' : '') +
      `. Name a lookup or master_detail field of '${object}', also listed in \`metadataFields\`, or ${drop}`;
  }
  let target: string | undefined;
  try {
    target = referenceTargetOf(def);
  } catch {
    target = undefined;
  }
  if (target === undefined || target === '') {
    return `${named}, a \`${type}\` field of object '${object}' whose target object cannot be read (it declares no ` +
      '`reference`), so the record it holds is not known and the member would bring nothing. ' +
      `Declare the field's \`reference\`, or ${drop}`;
  }
  const targetSchema = readSchema(target);
  if (targetSchema === undefined || targetSchema === null) return undefined;
  const enable = (targetSchema as { enable?: unknown }).enable as EnableLike | null | undefined;
  if (!canServeApiOperation(enable, 'get')) {
    return `${named}, a field that points at '${target}', which the API does not serve for \`get\` ` +
      '(`enable.apiEnabled` is false, or its `enable.apiMethods` list does not grant `get`), so the record tools ' +
      `serve its records to no caller and the member would bring nothing. Serve '${target}' for \`get\`, or ${drop}`;
  }
  const declaredName = (targetSchema as { name?: unknown }).name;
  const isSystemObject = isSystemObjectName(target) || (typeof declaredName === 'string' && isSystemObjectName(declaredName));
  if (isSystemObject && !isAiReadExposed(targetSchema)) {
    return `${named}, a field that points at '${target}', a system object that does not opt into AI reads ` +
      '(`enable.aiReadable: true`), so the record tools serve its records to no caller and the member would bring ' +
      `nothing. Follow a lookup to a business object, or to a system object whose definition declares ` +
      `\`enable.aiReadable: true\`; or ${drop}`;
  }
  return undefined;
}
