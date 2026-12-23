// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27478 · ruling B on #27055, as amended by #35597, #35889 and #41413] The
 * ONE predicate behind "is this inbound relationship a BODY TABLE of its
 * parent's record page", the one behind "may a field group place it", and the
 * one refusal a field group's `relatedList` earns when it names a relationship
 * it cannot place.
 *
 * Where a child's table sits is the PARENT's to declare, never the child FK's
 * (#41407, the maintainer's 「子表放在哪里属于布局，不应该定义在字段上」 and
 * 「这种还是应该以主动声明为准」). So:
 *
 *  - a `lookup` or `master_detail` FK whose list is not hidden
 *    (`relatedList: false`) may be placed by a field group of the parent
 *    (`ObjectFieldGroupSchema.relatedList`): it is then a BODY TABLE, drawn at
 *    that group's position; the record page's edit state carries it, and the
 *    parent's entry form inlines it at the same place (below its fields when
 *    the form's sections name no field group). `inlineEdit` takes no part in
 *    placement: it only picks the form factor of a child a group places
 *    (ADR-0035 as amended);
 *  - a list no group places is a tab of the record page;
 *  - `relatedList: false` derives no related list at all, so a group naming it
 *    is refused.
 *
 * The FK's former layout values (`relatedList: 'primary'`, a body table with
 * no group, and `relatedList: true`, a tab no group could place) are retired
 * (protocol 19, #41413): the parse refuses them with a prescription and the
 * `field-related-list-placement-removed` conversion rewrites stored sources.
 *
 * Every other relationship a group names is refused, with
 * {@link fieldGroupBodyTableRefusal}'s sentence, where the child's fields are
 * known: `defineStack` (`os validate`, `os build`) and the runtime object
 * publish door (`@objectstack/lint` `validate-related-list-refs`). A placing
 * group an object EXTENSION adds (its `fieldGroups[]`, its `place[].group`) is
 * judged the same way with the extended object as the parent, by the lint rule
 * on the CLI and at the `object_extension` save door, with
 * {@link extensionGroupNotBodyRefusal}'s sentence: the object's, opened by the
 * extension's own position.
 *
 * Readers, one judgement (no second copy anywhere):
 *  - the record page: objectui `deriveRelatedLists` (`isPrimary`, which hands
 *    {@link isBodyTableRelationship} whether a parent group names the list)
 *    and `RecordDetailView` (`isBody`), which decide which lists the
 *    synthesized page draws as body tables (`bodyTablePlacement`) and which as
 *    tabs; the parent's entry form, which inlines the lists a group places;
 *  - Studio: the field-group inspector offers only what a group may place
 *    ({@link isGroupPlaceableRelationship});
 *  - the refusal at `defineStack` and at the publish door.
 *
 * Read on either the PARSED field or a stored body: `relatedList` carries no
 * default, so an omitted key is `undefined` on both and the verdict agrees.
 */

import { fieldGroupPointerListRefusal } from './related-list-entry';

/**
 * The FK keys body-ness is decided by — a child's `lookup` / `master_detail`
 * field. `inlineEdit` stays accepted so a caller can hand over the whole field;
 * it does not change the verdict (#35597).
 */
export interface RelatedListRelationshipFields {
  readonly type?: unknown;
  readonly relatedList?: unknown;
  readonly inlineEdit?: unknown;
}

/** What else decides a body table besides the FK's own keys. */
export interface BodyTableContext {
  /**
   * True when one of the PARENT object's field groups names this relationship
   * (`fieldGroups[].relatedList`, a child object name or `object.field`).
   */
  readonly placedByGroup?: boolean;
}

/**
 * May a field group of the parent place the related list this FK produces?
 * Any `lookup` / `master_detail` FK whose list is not hidden
 * (`relatedList: false`): the group makes it a body table (#41413). A field
 * that is not a `lookup` / `master_detail`, or a hidden one, is `false`.
 */
export function isGroupPlaceableRelationship(field: RelatedListRelationshipFields | null | undefined): boolean {
  if (!field || (field.type !== 'lookup' && field.type !== 'master_detail')) return false;
  return field.relatedList !== false;
}

/**
 * Is the related list this FK field produces a BODY TABLE on its parent's
 * record page? Only when a parent field group places it
 * (`context.placedByGroup`) and a group may place it
 * ({@link isGroupPlaceableRelationship}). See the module header for the rule.
 * A field that is not a `lookup` / `master_detail` produces no related list at
 * all, so it is `false`.
 */
export function isBodyTableRelationship(
  field: RelatedListRelationshipFields | null | undefined,
  context?: BodyTableContext,
): boolean {
  return isGroupPlaceableRelationship(field) && context?.placedByGroup === true;
}

/**
 * Does one of a PARENT object's field groups name the related list `child.field`
 * (`fieldGroups[].relatedList`: a bare child object name names every FK of that
 * child, `object.field` names one)? The `placedByGroup` answer
 * {@link isBodyTableRelationship} takes, for every reader that holds the parent
 * (objectui's record page and entry form, `@objectstack/lint`). Tolerant of a
 * stored or unparsed body: a group that is not a record, or whose `relatedList`
 * is not a non-empty string, names nothing.
 */
export function fieldGroupsPlaceRelationship(
  fieldGroups: unknown,
  child: string,
  field: string,
): boolean {
  if (!Array.isArray(fieldGroups)) return false;
  return fieldGroups.some((group) => {
    const entry = group && typeof group === 'object' ? (group as { relatedList?: unknown }).relatedList : undefined;
    if (typeof entry !== 'string' || entry.length === 0) return false;
    const dot = entry.indexOf('.');
    return dot === -1 ? entry === child : entry.slice(0, dot) === child && entry.slice(dot + 1) === field;
  });
}

/** One inbound relationship a field group's `relatedList` names: the child, its FK, and the FK's keys. */
export interface NamedInboundRelationship {
  readonly child: string;
  readonly field: string;
  readonly def: RelatedListRelationshipFields;
}

/**
 * The refusal for `fieldGroups[index].relatedList` (`entry`) on `objectName`,
 * given the inbound relationships the entry names (`named`, non-empty: an entry
 * naming none is the unknown-name refusal's case). `undefined` when a group may
 * place every one of them ({@link isGroupPlaceableRelationship}). `defineStack` and `@objectstack/lint` both write
 * this sentence, so the two surfaces cannot word it apart.
 *
 * A bare child name names every FK of that child, so it is refused when ANY of
 * them cannot be placed; when one of them can, the prescription points at
 * `object.field` for it.
 */
export function fieldGroupBodyTableRefusal(
  objectName: string,
  index: number,
  entry: string,
  named: readonly NamedInboundRelationship[],
): string | undefined {
  return bodyTableRefusalAt(`Object '${objectName}' fieldGroups[${index}]`, entry, named);
}

/**
 * The body-table refusal's sentence, opened by `subject`: the group's owner and
 * its position (`Object 'lead' fieldGroups[2]`). One sentence for an object's
 * own group ({@link fieldGroupBodyTableRefusal}) and an extension's
 * ({@link extensionGroupNotBodyRefusal}).
 */
function bodyTableRefusalAt(
  subject: string,
  entry: string,
  named: readonly NamedInboundRelationship[],
): string | undefined {
  const notBody = named.filter((r) => !isGroupPlaceableRelationship(r.def));
  if (named.length === 0 || notBody.length === 0) return undefined;
  const what = notBody.map((r) => `'${r.child}.${r.field}'`).join(', ');
  const bodies = named.filter((r) => isGroupPlaceableRelationship(r.def));
  const fk = notBody.length === 1 ? 'that FK' : 'those FKs';
  const pick = bodies.length > 0
    ? `, name only a placeable list as object.field (${bodies.map((r) => `'${r.child}.${r.field}'`).join(', ')})`
    : '';
  return (
    `${subject}.relatedList '${entry}' names a related list that does not exist: ` +
    `${what} ${notBody.length === 1 ? 'declares' : 'declare'} relatedList: false, which derives no related list, ` +
    `so the record page draws nothing at the group. Remove relatedList: false from ${fk}${pick}, ` +
    `or remove the group's relatedList.`
  );
}

/** {@link extensionGroupNotBodyRefusal}'s answer: the sentence, and which of the two refusals wrote it. */
export interface ExtensionGroupNotBodyRefusal {
  readonly message: string;
  /**
   * `true` when the group names record pointer lists only
   * ({@link fieldGroupPointerListRefusal}'s case: a pointer list is never a
   * body table); `false` when it names an FK whose list is suppressed
   * ({@link fieldGroupBodyTableRefusal}'s case).
   */
  readonly pointer: boolean;
}

/**
 * [#42462] The refusal of a placing group an object EXTENSION adds
 * (`objectExtensions[].fieldGroups[i]`, `objectExtensions[].place[k].group`)
 * whose `relatedList` (`entry`) names a relationship it cannot place, judged
 * with the extended object (`target`) as the parent: the group naming record
 * pointer lists only, then the group naming an FK whose list is suppressed,
 * in the order the object's own group is judged. `position` is the group's
 * position on the extension, without `.relatedList` (`fieldGroups[0]`,
 * `place[1].group`). `undefined` when the group may place everything it names,
 * or names nothing (the unknown-name refusal's case).
 *
 * Each sentence is the object's own, word for word, opened by the extension's
 * position (`Object extension of 'x' place[1].group.relatedList '…'` where the
 * object's reads `Object 'x' fieldGroups[1].relatedList '…'`), so the object's
 * sentence and this one cannot word the verdict apart.
 */
export function extensionGroupNotBodyRefusal(
  target: string,
  position: string,
  entry: string,
  named: readonly NamedInboundRelationship[],
): ExtensionGroupNotBodyRefusal | undefined {
  const subject = `Object extension of '${target}' ${position}`;
  // The pointer sentence is written for an object's group and opens with that
  // group's subject, which is swapped for the extension's (its test pins the
  // whole relocated sentence, so a reworded opening cannot pass unnoticed).
  const pointer = fieldGroupPointerListRefusal(target, 0, entry, named);
  if (pointer !== undefined) {
    const objectSubject = `Object '${target}' fieldGroups[0]`;
    const rest = pointer.startsWith(objectSubject) ? pointer.slice(objectSubject.length) : pointer;
    return { message: subject + rest, pointer: true };
  }
  const message = bodyTableRefusalAt(subject, entry, named);
  return message === undefined ? undefined : { message, pointer: false };
}
