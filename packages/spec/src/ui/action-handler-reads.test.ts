// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#47065] `ActionSchema.handlerReads`: a field and the reason it was settled for. */

import { describe, expect, it } from 'vitest';
import { ActionSchema } from './action.zod';

const action = (handlerReads: unknown) => ({
  name: 'hold_goods',
  label: 'Hold goods',
  type: 'script',
  body: { language: 'js', source: 'return { ok: true };', capabilities: [] },
  handlerReads,
});
const located = (value: unknown) => {
  const parsed = ActionSchema.safeParse(action(value));
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
};

describe('ActionSchema.handlerReads', () => {
  it('keeps each field with its reason as written', () => {
    const reads = { last_stocktake: 'The posting routine keeps it. The answer does not name it.' };
    expect(ActionSchema.parse(action(reads)).handlerReads).toEqual(reads);
  });

  it('is absent when the author wrote none', () => {
    const { handlerReads: _none, ...unmarked } = action(undefined);
    expect(ActionSchema.parse(unmarked)).not.toHaveProperty('handlerReads');
  });

  it.each([
    ['an empty reason', ''],
    ['a blank reason', '  \n'],
    ['a flag in place of the reason', true],
    ['a reason over 500 characters', 'x'.repeat(501)],
  ])('refuses %s, at the field', (_label, reason) => {
    expect(located({ last_stocktake: reason })).toEqual(['handlerReads.last_stocktake']);
  });

  it('says what to write in place of a blank reason', () => {
    const parsed = ActionSchema.safeParse(action({ last_stocktake: '' }));
    expect(parsed.error!.issues[0]!.message).toContain('Write what the answer carries in its place, such as "The answer is a yes or no."');
  });

  it.each(['last_stocktake', '_sync_source', 'x', 'line_2'])('takes the field name %s', (field) => {
    expect(located({ [field]: 'The answer is a yes or no.' })).toEqual([]);
  });

  it.each(['warehouse.last_stocktake', 'LastStocktake', 'last-stocktake', '2nd_count', ''])('refuses the key "%s" and says to write the bare field name', (key) => {
    const parsed = ActionSchema.safeParse(action({ [key]: 'The answer is a yes or no.' }));
    expect(parsed.error!.issues.map((issue) => [issue.path, issue.message])).toEqual([
      [['handlerReads', key], expect.stringContaining('is the bare name of a field of the action\'s object')],
    ]);
  });

  it('refuses a list of names, which carries no reason', () => {
    expect(located(['last_stocktake'])).toEqual(['handlerReads']);
  });
});
