// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * R5 `relationship/line-items-inline-edit` and R6
 * `relationship/association-inline-edit` ask one question of a relationship:
 * does the parent's form inline it at all?
 *
 * Since objectstack#35889 (maintainer ruling B, 「明细表应该改成指看分组的定义了」)
 * the answer is the PARENT's field groups: a group whose `relatedList` names the
 * child (a plain `master_detail`, or a `relatedList: 'primary'` FK) inlines it,
 * and the FK's `inlineEdit` only picks the form factor. So R5 stays silent on a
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
import { lintDataModel } from './data-model-rules.js';

const R5 = 'relationship/line-items-inline-edit';
const R6 = 'relationship/association-inline-edit';

const INLINE_VALUES = [undefined, true, 'grid', 'form'] as const;

/**
 * A parent plus one child whose `master_detail` back to it carries `inlineEdit`
 * (omitted when `undefined`); `placed` adds a parent field group naming the child.
 */
const stack = (child: string, inlineEdit: unknown, placed: boolean): any[] => [
  {
    name: 'order',
    fields: { name: { type: 'text' } },
    ...(placed ? { fieldGroups: [{ key: 'lines', relatedList: child }] } : {}),
  },
  {
    name: child,
    fields: {
      order: {
        type: 'master_detail',
        reference: 'order',
        required: true,
        deleteBehavior: 'cascade',
        ...(inlineEdit === undefined ? {} : { inlineEdit }),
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

  it.each([true, false])('is silent on a FK declaring relatedList: %s, which no group may place', (relatedList) => {
    const [parent, child] = stack('order_line', undefined, false);
    const fk = { ...child.fields.order, relatedList };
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
    expect(issue?.path).toBe('objects[1].fields.order.inlineEdit');
  });

  it.each(['grid', 'form'])("is silent once the FK declares inlineEdit: '%s'", (inlineEdit) => {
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
