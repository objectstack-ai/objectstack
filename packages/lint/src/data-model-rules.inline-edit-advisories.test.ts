// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * R5 `relationship/line-items-inline-edit` and R6
 * `relationship/association-inline-edit` ask one question of a relationship:
 * does the parent's form inline it at all?
 *
 * Since objectstack#35889 (maintainer ruling B, 「明细表应该改成指看分组的定义了」)
 * the answer is the PARENT's field groups: a group whose `relatedList` names the
 * child (any `lookup` / `master_detail` FK that is not `relatedList: false`,
 * #41413) inlines it,
 * and the placing group's `inlineEdit` only picks the form factor (the FK's
 * until spec 19.1.0 retired it, objectstack#41414). So R5 stays silent on a
 * placed line-item child and suggests a group otherwise, whatever `inlineEdit`
 * says; R6 warns on a placed association and is silent otherwise.
 *
 * R16 `relationship/placed-child-form-factor` asks the next question of a
 * PLACED child: which form factor? Since objectstack#41410 (ruling Q2 of
 * 7732150933 on objectstack#41407) a placed child with no `inlineEdit` is the
 * grid whatever its fields, so a child with long-text or JSON fields is asked
 * to declare `'grid'` or `'form'`. Advice only: a suggestion, never an error.
 */

import { describe, expect, it } from 'vitest';
import { ObjectFieldGroupSchema } from '@objectstack/spec/data';
import { lintDataModel, lintInlineEditBulk, RELATIONSHIP_INLINE_EDIT_NEEDS_BULK } from './data-model-rules.js';
import { runAuthoringRules } from './authoring-rules.js';

const R5 = 'relationship/line-items-inline-edit';
const R6 = 'relationship/association-inline-edit';

const INLINE_VALUES = [undefined, true, 'grid', 'form'] as const;

/**
 * A parent plus one child with a `master_detail` back to it; `placed` adds a
 * parent field group naming the child, carrying `inlineEdit` (omitted when
 * `undefined`). [#41414] The form factor is the placing group's; with no group
 * there is nowhere to write it.
 */
const stack = (child: string, inlineEdit: unknown, placed: boolean): any[] => [
  {
    name: 'order',
    fields: { name: { type: 'text' } },
    ...(placed
      ? { fieldGroups: [{ key: 'lines', relatedList: child, ...(inlineEdit === undefined ? {} : { inlineEdit }) }] }
      : {}),
  },
  {
    name: child,
    fields: {
      order: {
        type: 'master_detail',
        reference: 'order',
        required: true,
        deleteBehavior: 'cascade',
      },
    },
  },
];

const hits = (objects: any[], rule: string) => lintDataModel(objects).filter((i) => i.rule === rule);

describe('R5 relationship/line-items-inline-edit — reads the parent field group', () => {
  it.each(INLINE_VALUES)('is silent when a parent group places the line items (inlineEdit: %s)', (inlineEdit) => {
    expect(hits(stack('order_line', inlineEdit, true), R5)).toEqual([]);
  });

  it.each(INLINE_VALUES)('suggests a parent field group when none places them (inlineEdit: %s)', (inlineEdit) => {
    const [issue, ...rest] = hits(stack('order_line', inlineEdit, false), R5);
    expect(rest).toEqual([]);
    expect(issue?.severity).toBe('suggestion');
    expect(issue?.path).toBe('objects[1].fields.order');
    expect(issue?.fix).toBe("add { key: 'order_line', label: 'order_line', relatedList: 'order_line' } to order.fieldGroups");
  });

  it('the printed group parses: a parent carrying it is placed and R5 goes silent', () => {
    const [parent, child] = stack('order_line', undefined, false);
    const printed = { key: 'order_line', label: 'order_line', relatedList: 'order_line' };
    expect(ObjectFieldGroupSchema.safeParse(printed).success).toBe(true);
    // CONTROL: the snippet R5 printed before, with no label, does not parse.
    expect(ObjectFieldGroupSchema.safeParse({ key: 'order_line', relatedList: 'order_line' }).success).toBe(false);
    expect(hits([{ ...parent, fieldGroups: [printed] }, child], R5)).toEqual([]);
  });

  it('is silent on a FK declaring relatedList: false, which no group may place', () => {
    const [parent, child] = stack('order_line', undefined, false);
    const fk = { ...child.fields.order, relatedList: false };
    expect(hits([parent, { ...child, fields: { order: fk } }], R5)).toEqual([]);
  });
});

describe('R6 relationship/association-inline-edit — warns on a placed association', () => {
  it.each(INLINE_VALUES)('warns when a parent group places an association (inlineEdit: %s)', (inlineEdit) => {
    const [issue, ...rest] = hits(stack('order_comment', inlineEdit, true), R6);
    expect(rest).toEqual([]);
    expect(issue?.severity).toBe('warning');
    expect(issue?.path).toBe('objects[1].fields.order');
  });

  it.each(INLINE_VALUES)('is silent when no group places it (inlineEdit: %s)', (inlineEdit) => {
    expect(hits(stack('order_comment', inlineEdit, false), R6)).toEqual([]);
  });
});

const R16 = 'relationship/placed-child-form-factor';

/** {@link stack}, with extra fields on the child beside its FK. */
const stackWith = (child: string, inlineEdit: unknown, placed: boolean, extra: Record<string, unknown>): any[] => {
  const [parent, c] = stack(child, inlineEdit, placed);
  return [parent, { ...c, fields: { ...extra, ...c.fields } }];
};

describe('R16 relationship/placed-child-form-factor — a placed long-text / JSON child declares its form factor', () => {
  it.each([
    ['textarea', { notes: { type: 'textarea' } }],
    ['richtext', { body: { type: 'richtext' } }],
    ['markdown', { body: { type: 'markdown' } }],
    ['json', { spec: { type: 'json' } }],
  ])('suggests a declaration on a placed child with a %s field and no inlineEdit', (_type, extra) => {
    const [issue, ...rest] = hits(stackWith('order_line', undefined, true, extra), R16);
    expect(rest).toEqual([]);
    expect(issue?.severity).toBe('suggestion');
    expect(issue?.path).toBe('objects[0].fieldGroups[0].inlineEdit');
  });

  it.each(['grid', 'form'])("is silent once the placing group declares inlineEdit: '%s'", (inlineEdit) => {
    expect(hits(stackWith('order_line', inlineEdit, true, { notes: { type: 'textarea' } }), R16)).toEqual([]);
  });

  it('is silent when no parent group places the child', () => {
    expect(hits(stackWith('order_line', undefined, false, { notes: { type: 'textarea' } }), R16)).toEqual([]);
  });

  it('is silent on a placed child with no long-text or JSON field, however many fields it has', () => {
    const twelve = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}`, { type: 'text' }]));
    expect(hits(stackWith('order_line', undefined, true, { ...twelve, receipt: { type: 'file' }, photo: { type: 'image' } }), R16)).toEqual([]);
  });

  it('counts only the fields the row form draws: a hidden long-text field does not ask', () => {
    expect(hits(stackWith('order_line', undefined, true, { notes: { type: 'textarea', hidden: true } }), R16)).toEqual([]);
  });

  it('leaves a placed association to R6, which asks for no placement', () => {
    const objects = stackWith('order_comment', undefined, true, { body: { type: 'textarea' } });
    expect(hits(objects, R16)).toEqual([]);
    expect(hits(objects, R6)).toHaveLength(1);
  });

  it('is advice only: lintDataModel reports it as a suggestion, never an error or a warning', () => {
    const all = lintDataModel(stackWith('order_line', undefined, true, { notes: { type: 'textarea' } }));
    expect(all.filter((i) => i.rule === R16).map((i) => i.severity)).toEqual(['suggestion']);
  });
});

/**
 * [#41714] The parent's field groups are read as the registry SERVES them
 * (`servedFieldGroupsByObject`): a group an extension places, or a `.custom`
 * arrangement, places the child as the parent's own group does.
 */
describe('#41714 — the inline-edit rules read the parent\'s served field groups', () => {
  const PLACING_GROUP = { key: 'lines', label: 'Lines', relatedList: 'order_line' };
  const owned = (): any[] => {
    const [parent, child] = stack('order_line', undefined, false);
    return [{ ...parent, fieldGroups: [{ key: 'main', label: 'Main' }] }, child];
  };

  it('⭐ R5 goes silent when an extension of the parent places the line items', () => {
    const objects = owned();
    const objectExtensions = [{ extend: 'order', place: [{ group: PLACING_GROUP }] }];
    expect(lintDataModel(objects, { stack: { objects, objectExtensions } }).filter((i) => i.rule === R5)).toEqual([]);
    // Control: the objects alone carry no placing group, so R5 suggests one.
    expect(hits(objects, R5)).toHaveLength(1);
  });

  it('⭐ a `.custom` arrangement that drops the placing group un-places an association (R6 silent)', () => {
    const objects = stack('order_comment', undefined, true);
    const objectExtensions = [{ extend: 'order', fieldGroups: [{ key: 'main', label: 'Main' }] }];
    expect(lintDataModel(objects, { stack: { objects, objectExtensions } }).filter((i) => i.rule === R6)).toEqual([]);
    expect(hits(objects, R6)).toHaveLength(1);
  });

  it('⭐ inline-edit-needs-bulk reads a group an extension places', () => {
    const [parent, child] = owned();
    const objects = [{ ...parent, enable: { apiMethods: ['get', 'list', 'create', 'update', 'delete'] } }, child];
    const objectExtensions = [{ extend: 'order', place: [{ group: PLACING_GROUP }] }];
    const bulk = (stackOption?: unknown) =>
      lintInlineEditBulk(objects, stackOption === undefined ? {} : { stack: stackOption }).filter((i) => i.rule === RELATIONSHIP_INLINE_EDIT_NEEDS_BULK);
    expect(bulk({ objects, objectExtensions }).map((i) => i.where)).toHaveLength(1);
    expect(bulk()).toEqual([]);
    // The registry entry hands the rule the whole stack, on every command.
    const stackWith = { objects, objectExtensions };
    const viaRegistry = runAuthoringRules('validate', { normalized: stackWith, parsed: stackWith })
      .filter((f) => f.rule === RELATIONSHIP_INLINE_EDIT_NEEDS_BULK);
    expect(viaRegistry).toHaveLength(1);
  });
});
