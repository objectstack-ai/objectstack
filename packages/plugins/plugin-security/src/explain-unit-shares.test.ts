// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0170 D4] The words and the effect of a grant row that names a business unit. */

import { describe, expect, it } from 'vitest';
import { unitShareRule, withUnitShareSentences, type AnsweredShare, type UnitShareAnswer } from './explain-unit-shares.js';

const direct = { recipient_type: 'business_unit', recipient_id: 'bu_east', source_id: 'rule_7', rule_name: 'east_deals' };
const tree = { ...direct, recipient_type: 'unit_and_subordinates' };
const answer = (outcome: UnitShareAnswer['outcome'], unitName?: string): UnitShareAnswer => ({ outcome, ...(unitName ? { unitName } : {}) });

describe('[ADR-0170 D4] unitShareRule', () => {
  it('says the unit and the width, and admits only through a row that reaches the person', () => {
    expect(unitShareRule(direct, answer('reaches', 'East'))).toEqual({ via: 'members of unit "East"', effect: 'admits' });
    expect(unitShareRule(tree, answer('reaches', 'East'))).toEqual({ via: 'unit "East" and below', effect: 'admits' });
    for (const outcome of ['outside', 'not_counted', 'not_by_rule', 'units_unread'] as const) {
      expect(unitShareRule(tree, answer(outcome, 'East')), outcome).toEqual({ via: 'unit "East" and below', effect: 'neutral' });
    }
  });

  it('admits nothing where share grants do not count on the object, and says nothing of a row without an answer', () => {
    expect(unitShareRule(direct, answer('reaches', 'East'), false).effect).toBe('neutral');
    expect(unitShareRule(direct, null)).toEqual({});
    expect(unitShareRule(direct, undefined)).toEqual({});
  });

  it('names the unit by its id where the asker may not read its name', () => {
    expect(unitShareRule(direct, answer('reaches')).via).toBe('members of unit "bu_east"');
  });
});

describe('[ADR-0170 D4] withUnitShareSentences', () => {
  const told = (rows: AnsweredShare[], admitting = rows) => withUnitShareSentences(admitting, rows, 'Judged.');

  it('names each rule and unit that admits the person, once', () => {
    expect(told([
      { share: direct, answer: answer('reaches', 'East') },
      { share: direct, answer: answer('reaches', 'East') },
      { share: { ...tree, rule_name: undefined }, answer: answer('reaches', 'East') },
      { share: { recipient_type: 'user', recipient_id: 'ann' }, answer: null },
    ])).toBe(
      'Judged. Sharing rule "east_deals" shares it with members of unit "East", and the person is one of them. '
        + 'Sharing rule "rule_7" shares it with unit "East" and below, and the person belongs to one of these units.',
    );
  });

  it.each([
    ['outside', 'It is shared with business units the person does not belong to: members of unit "West", unit "West" and below.'],
    ['not_by_rule', 'Rows no sharing rule wrote give a business unit nothing: members of unit "West", unit "West" and below.'],
    ['not_counted', 'Grants to a business unit do not count on this object, so these give nothing: members of unit "West", unit "West" and below.'],
    ['units_unread', "The person's business units could not be read, so these are not applied: members of unit \"West\", unit \"West\" and below."],
  ] as const)('says why rows do not admit: %s', (outcome, sentence) => {
    expect(told([direct, tree, direct].map((share) => ({ share, answer: answer(outcome, 'West') })))).toBe(`Judged. ${sentence}`);
  });

  it('counts the units past the first five, and leaves a row that admits out where it opens nothing', () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({ share: direct, answer: answer('outside', `U${index}`) }));
    expect(told(rows)).toMatch(/unit "U4" and 2 more\.$/);
    expect(told([{ share: direct, answer: answer('reaches', 'East') }], [])).toBe('Judged.');
    expect(told([])).toBe('Judged.');
  });
});
