// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27478, ruling B on #27055] The one "is this inbound relationship a body
 * table" predicate, as a verdict table over the FK keys that decide it, and the
 * refusal sentence `defineStack` and `@objectstack/lint` both write.
 *
 * The table is the record page's verdict as it stood before this predicate was
 * extracted (objectui `isMainContentList`), with one cell moved on purpose: a
 * `master_detail` FK that sets `inlineEdit` AND declares `relatedList: true` is
 * a side card, as `relatedList`'s own description says ("write true to keep it
 * a side card"); the page used to draw it as a body table.
 *
 * #35597 moved two more cells, the rule's own change: a `master_detail` FK with
 * no `relatedList` is a body table whatever `inlineEdit` says (absent or
 * `false` used to be a side card). Every `lookup` cell, every explicit
 * `relatedList` cell and every inline-edited cell keeps its verdict.
 *
 * #35889 moved those cells again: a `master_detail` FK with no `relatedList`
 * is a TAB by default, inline-edited or not, and a body table only when a
 * parent field group places it. The set a group may place
 * (`isGroupPlaceableRelationship`) is #35597's body-table set, unchanged, so
 * the refusal still answers the same names.
 *
 * #41413 moved the rest: where a child's table sits is the parent's
 * declaration (#41407), so every `lookup` / `master_detail` FK whose list is
 * not suppressed (`relatedList: false`) may be placed, and none is a body table
 * without a group. `'primary'` and `true` are no longer FK values (the parse
 * refuses them); the predicate, reading a stored body, treats them as absent
 * keys.
 */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { ObjectFieldGroupSchema } from './object.zod';
import {
  extensionGroupNotBodyRefusal,
  fieldGroupBodyTableRefusal,
  isBodyTableRelationship,
  isGroupPlaceableRelationship,
  type NamedInboundRelationship,
} from './related-list-body-table';

describe('isBodyTableRelationship — the verdict table', () => {
  it.each([
    // type, relatedList, inlineEdit → group may place? · body with no group? · body when a group places it?
    ['lookup', undefined, undefined, true, false, true],
    ['lookup', false, undefined, false, false, false],
    ['lookup', undefined, 'grid', true, false, true],
    ['master_detail', undefined, undefined, true, false, true],
    ['master_detail', undefined, 'grid', true, false, true],
    ['master_detail', undefined, 'form', true, false, true],
    ['master_detail', false, undefined, false, false, false],
    ['master_detail', false, 'grid', false, false, false],
    // A retired value on a stored body reads as an absent key (#41413).
    ['lookup', 'primary', undefined, true, false, true],
    ['master_detail', true, undefined, true, false, true],
    ['text', undefined, undefined, false, false, false],
  ] as const)('%s · relatedList %s · inlineEdit %s → placeable %s · body %s · body when placed %s', (type, relatedList, inlineEdit, placeable, body, placedBody) => {
    const field: Record<string, unknown> = { type };
    if (relatedList !== undefined) field.relatedList = relatedList;
    if (inlineEdit !== undefined) field.inlineEdit = inlineEdit;
    expect(isGroupPlaceableRelationship(field)).toBe(placeable);
    expect(isBodyTableRelationship(field)).toBe(body);
    expect(isBodyTableRelationship(field, { placedByGroup: false })).toBe(body);
    expect(isBodyTableRelationship(field, { placedByGroup: true })).toBe(placedBody);
  });

  it('answers false for a missing field', () => {
    expect(isBodyTableRelationship(undefined)).toBe(false);
    expect(isBodyTableRelationship(null, { placedByGroup: true })).toBe(false);
    expect(isGroupPlaceableRelationship(undefined)).toBe(false);
  });
});

describe('fieldGroupBodyTableRefusal — the sentence both surfaces write', () => {
  const lookup: NamedInboundRelationship = { child: 'task', field: 'lead_id', def: { type: 'lookup' } };
  const hidden: NamedInboundRelationship = { child: 'note', field: 'lead_id', def: { type: 'lookup', relatedList: false } };
  const body: NamedInboundRelationship = { child: 'line', field: 'lead_id', def: { type: 'master_detail', inlineEdit: 'grid' } };
  const plainOwned: NamedInboundRelationship = { child: 'step', field: 'lead_id', def: { type: 'master_detail' } };

  it('is undefined when a group may place every named relationship, or none is named', () => {
    expect(fieldGroupBodyTableRefusal('lead', 0, 'line', [body])).toBeUndefined();
    expect(fieldGroupBodyTableRefusal('lead', 0, 'step', [plainOwned])).toBeUndefined();
    // #41413: a plain lookup is placeable too.
    expect(fieldGroupBodyTableRefusal('lead', 0, 'task', [lookup])).toBeUndefined();
    expect(fieldGroupBodyTableRefusal('lead', 0, 'nope', [])).toBeUndefined();
  });

  it('names the position, the entry, each FK that derives no list, and the remedy', () => {
    expect(fieldGroupBodyTableRefusal('lead', 2, 'note', [hidden])).toBe(
      "Object 'lead' fieldGroups[2].relatedList 'note' names a related list that does not exist: " +
        "'note.lead_id' declares relatedList: false, which derives no related list, so the record page draws " +
        "nothing at the group. Remove relatedList: false from that FK, or remove the group's relatedList.",
    );
  });

  it('points a mixed bare name at object.field for its placeable lists', () => {
    const msg = fieldGroupBodyTableRefusal('lead', 0, 'event', [
      { ...lookup, child: 'event', field: 'who_id' },
      { ...hidden, child: 'event', field: 'what_id' },
      { ...hidden, child: 'event', field: 'about_id' },
      { ...body, child: 'event', field: 'related_to' },
    ]);
    expect(msg).toContain("'event.what_id', 'event.about_id' declare relatedList: false");
    expect(msg).toContain("Remove relatedList: false from those FKs, name only a placeable list as object.field ('event.who_id', 'event.related_to'), or remove");
  });
});

/**
 * [#42462] A placing group an object extension adds is refused with the
 * object's sentence, opened by the extension's position, and the object's own
 * sentence does not move.
 */
describe('extensionGroupNotBodyRefusal — an extension placing group, the extended object as parent', () => {
  const hidden: NamedInboundRelationship = { child: 'note', field: 'lead_id', def: { type: 'lookup', relatedList: false } };
  const lookup: NamedInboundRelationship = { child: 'note', field: 'about_id', def: { type: 'lookup' } };
  const pointer: NamedInboundRelationship = {
    // A stored child field carries its whole record; the body-table keys are what the type names.
    child: 'memo', field: 'record_id', def: { type: 'text', referenceVia: 'object_name' } as NamedInboundRelationship['def'],
  };

  it('opens the body-table sentence with the extension and its position, at fieldGroups[i] and place[k].group', () => {
    expect(extensionGroupNotBodyRefusal('lead', 'fieldGroups[2]', 'note', [hidden])).toEqual({
      pointer: false,
      message:
        "Object extension of 'lead' fieldGroups[2].relatedList 'note' names a related list that does not exist: " +
        "'note.lead_id' declares relatedList: false, which derives no related list, so the record page draws " +
        "nothing at the group. Remove relatedList: false from that FK, or remove the group's relatedList.",
    });
    expect(extensionGroupNotBodyRefusal('lead', 'place[1].group', 'note', [lookup, hidden])?.message).toBe(
      "Object extension of 'lead' place[1].group.relatedList 'note' names a related list that does not exist: " +
        "'note.lead_id' declares relatedList: false, which derives no related list, so the record page draws " +
        "nothing at the group. Remove relatedList: false from that FK, name only a placeable list as object.field " +
        "('note.about_id'), or remove the group's relatedList.",
    );
  });

  it('opens the record pointer sentence the same way, and says which refusal wrote it', () => {
    expect(extensionGroupNotBodyRefusal('lead', 'place[0].group', 'memo', [pointer])).toEqual({
      pointer: true,
      message:
        "Object extension of 'lead' place[0].group.relatedList 'memo' names a record pointer list ('memo.record_id'), " +
        "which is never a body table: a field group's relatedList only places a body table, so the record page draws " +
        "nothing at the group. Remove the group's relatedList, and name the list in relatedLists to show it as a tab.",
    });
  });

  it('is undefined when the group may place everything it names, or names nothing (control)', () => {
    expect(extensionGroupNotBodyRefusal('lead', 'fieldGroups[0]', 'note', [lookup])).toBeUndefined();
    expect(extensionGroupNotBodyRefusal('lead', 'fieldGroups[0]', 'nope', [])).toBeUndefined();
  });

  it("is the object's sentence word for word after the opening; the object's own sentence is unchanged", () => {
    const own = fieldGroupBodyTableRefusal('lead', 2, 'note', [hidden])!;
    const ext = extensionGroupNotBodyRefusal('lead', 'fieldGroups[2]', 'note', [hidden])!.message;
    expect(own.startsWith("Object 'lead' fieldGroups[2].relatedList 'note' ")).toBe(true);
    expect(ext.slice("Object extension of 'lead' fieldGroups[2]".length))
      .toBe(own.slice("Object 'lead' fieldGroups[2]".length));
  });
});

describe('fieldGroups[i].relatedList describes the placement rule it enforces', () => {
  const root = z.toJSONSchema(ObjectFieldGroupSchema as z.ZodType, { unrepresentable: 'any', io: 'input' }) as {
    properties?: Record<string, { description?: string }>;
  };
  const text = root.properties?.relatedList?.description ?? '';

  it('says any lookup or master_detail list may be placed, and only a suppressed one is refused with the remedy', () => {
    expect(text).toContain('Any lookup or master_detail list may be placed, and placed it is a body table');
    expect(text).toContain("Where a child's table sits is the parent's declaration, never the FK's.");
    expect(text).toContain('A group naming a list its FK suppresses with relatedList: false draws nothing, so it is refused');
    expect(text).not.toContain("'primary'");
  });

  it('no longer says relatedList: false still hides a placed table', () => {
    expect(text).not.toContain('still hides the table');
  });
});
