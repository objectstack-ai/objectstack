// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0053 D-D1 items 11-18] Which criteria read a day in an organization's
 * time zone, and what that does to a declared rule's version: a rule that names
 * a day is owed one pass by the release that changed the reading, and no other
 * rule re-runs.
 */

import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { criteriaReadsADay } from './rule-criteria.js';
import { declaredRuleVersion } from './declared-rule-backfill.js';
import type { DeclaredSharingRule } from './declared-sharing-rules.js';

const DAY = '2026-12-31';

describe('criteriaReadsADay', () => {
  it.each([
    [{ due: { $lt: DAY } }],
    [{ due: { $gte: DAY, $lte: DAY } }],
    [{ due: { $between: [DAY, DAY] } }],
    [{ due: { $gt: ` ${DAY} ` } }],
    [{ $and: [{ status: 'open' }, { $or: [{ due: { $gt: DAY } }] }] }],
    [{ $not: { due: { $gt: DAY } } }],
    [['due', '>=', DAY]],
    [[['status', '=', 'open'], ['due', 'between', [DAY, DAY]]]],
    [{ due: { $lt: '{today}' } }],
    [{ due: '{today}' }],
    [JSON.stringify({ due: { $lt: DAY } })],
  ])('%j depends on the zone', (criteria) => {
    expect(criteriaReadsADay(criteria)).toBe(true);
  });

  it.each([
    [{ due: DAY }],
    [{ due: { $eq: DAY } }],
    [{ due: { $in: [DAY] } }],
    [['due', '=', DAY]],
    [{ due: { $lt: `${DAY}T00:00:00.000Z` } }],
    [{ amount: { $gt: 5 }, status: 'open' }],
    [{}],
    [null],
    ['not json'],
  ])('%j does not', (criteria) => {
    expect(criteriaReadsADay(criteria)).toBe(false);
  });
});

describe('declaredRuleVersion', () => {
  const rule = (criteria: Record<string, unknown>) => ({
    name: 'r', label: 'R', object: 'task', criteria, recipientType: 'user', recipientId: 'u1', accessLevel: 'read', active: true,
  }) as unknown as DeclaredSharingRule;
  /** The version as releases before the organization's day hashed it. */
  const before = (criteria: string) => createHash('sha256').update(
    `{"accessLevel":"read","active":true,"criteria":${criteria},"object":"task","recipientId":"u1","recipientType":"user"}`,
  ).digest('hex');

  it('moves for a rule that names a day, so its pass runs once more', () => {
    expect(declaredRuleVersion(rule({ due: { $lt: DAY } }))).not.toBe(before(`{"due":{"$lt":"${DAY}"}}`));
  });

  it('is unchanged for every other rule, so none of them re-runs', () => {
    expect(declaredRuleVersion(rule({ status: 'open' }))).toBe(before('{"status":"open"}'));
    expect(declaredRuleVersion(rule({ due: DAY }))).toBe(before(`{"due":"${DAY}"}`));
  });
});
