// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [ADR-0170 D4] The words and the effect of a grant row that names a business unit. */

import { describe, expect, it } from 'vitest';
import { unitShareRule, withUnitShareSentences, type UnitShareAnswer } from './explain-unit-shares.js';

const direct = { recipient_type: 'business_unit', recipient_id: 'bu_east', source_id: 'rule_7', rule_name: 'east_deals' };
const tree = { ...direct, recipient_type: 'unit_and_subordinates' };
const answer = (outcome: UnitShareAnswer['outcome'], unitName?: string): UnitShareAnswer => ({ outcome, ...(unitName ? { unitName } : {}) });

describe('[ADR-0170 D4] unitShareRule', () => {
  it('admits through a row that reaches the person, and says the unit and the width', () => {
    expect(unitShareRule(direct, answer('reaches', 'East'))).toEqual({ via: 'members of business unit "East"', effect: 'admits' });
    expect(unitShareRule(tree, answer('reaches', 'East'))).toEqual({ via: 'business unit "East" and every unit below it', effect: 'admits' });
  });

  it.each([
    [direct, 'outside', 'members of business unit "East" (does not apply: the person is not a member)'],
    [tree, 'outside', 'business unit "East" and every unit below it (does not apply: the person is in none of them)'],
    [direct, 'not_by_rule', 'members of business unit "East" (gives nothing: no sharing rule wrote this row)'],
    [tree, 'units_unread', 'business unit "East" and every unit below it (not applied: the person\'s business units could not be read)'],
  ] as const)('is neutral for a row that does not, and says why: %#', (share, outcome, via) => {
    expect(unitShareRule(share, answer(outcome, 'East'))).toEqual({ via, effect: 'neutral' });
  });

  it('admits nothing where share grants do not count on the object, and says nothing of a row without an answer', () => {
    expect(unitShareRule(direct, answer('reaches', 'East'), false).effect).toBe('neutral');
    expect(unitShareRule(direct, null)).toEqual({});
    expect(unitShareRule(direct, undefined)).toEqual({});
  });

  it('names the unit by its id where the asker may not read its name', () => {
    expect(unitShareRule(direct, answer('reaches')).via).toBe('members of business unit "bu_east"');
  });
});

describe('[ADR-0170 D4] withUnitShareSentences', () => {
  it('names each rule and unit that admits the person, once, and no other row', () => {
    expect(withUnitShareSentences([
      { share: direct, answer: answer('reaches', 'East') },
      { share: direct, answer: answer('reaches', 'East') },
      { share: { ...tree, rule_name: undefined }, answer: answer('reaches', 'East') },
      { share: direct, answer: answer('outside', 'West') },
      { share: { recipient_type: 'user', recipient_id: 'ann' }, answer: null },
    ], 'Granted.')).toBe(
      'Granted. Sharing rule "east_deals" shares it with the members of business unit "East", and the person is one of them. '
        + 'Sharing rule "rule_7" shares it with business unit "East" and every unit below it, and the person is a member of one of them.',
    );
    expect(withUnitShareSentences([], 'Granted.')).toBe('Granted.');
  });
});
