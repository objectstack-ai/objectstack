/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * One expression `defaultValue`, worked out as the insert stores it
 * (objectstack#44589). The stored shapes are objectql's
 * (`normalizeExpressionDefault`); what the form cannot know is `unknown`,
 * never a guess, and what the server cannot evaluate either is a `fault`.
 */
import { describe, it, expect } from 'vitest';
import { evaluateExpressionDefault, type ExpressionDefaultScope } from '../expressionDefault';

const cel = (source: string) => ({ dialect: 'cel', source });
// 23:30 on 24 December in UTC: already the 25th in Shanghai, still the 24th in New York.
const NOW = new Date('2026-12-24T23:30:00.000Z');
const evaluate = (source: string, scope: Partial<ExpressionDefaultScope> = {}) =>
  evaluateExpressionDefault(cel(source), { record: {}, now: NOW, timeZone: 'UTC', ...scope });
const value = (v: unknown) => ({ status: 'value', value: v });

describe('evaluateExpressionDefault — the stored shape', () => {
  it.each([
    ['date', '2026-12-25'],
    ['datetime', '2026-12-25T00:00:00.000Z'],
    ['time', '00:00:00'],
    ['text', '2026-12-25T00:00:00.000Z'],
  ])('a day in a `%s` field is %s', (fieldType, stored) => {
    expect(evaluate('daysFromNow(1)', { fieldType })).toEqual(value(stored));
  });

  it('passes text, numbers, booleans and lists of them through', () => {
    expect(evaluate("'A-' + record.code", { record: { code: 'X' } })).toEqual(value('A-X'));
    expect(evaluate('record.qty * 2.0', { record: { qty: 3 } })).toEqual(value(6));
    expect(evaluate('record.qty > 1.0', { record: { qty: 3 } })).toEqual(value(true));
    expect(evaluate("['a', 'b']")).toEqual(value(['a', 'b']));
  });
});

describe('evaluateExpressionDefault — the day is the organization\'s', () => {
  it.each([
    ['Asia/Shanghai', '2026-12-25'],
    ['America/New_York', '2026-12-24'],
  ])('today() in %s is %s', (timeZone, day) => {
    expect(evaluate('today()', { timeZone, fieldType: 'date' })).toEqual(value(day));
  });

  it('is unknown while the zone is not known, and only for a default that reads the day', () => {
    expect(evaluate('daysAgo(3)', { timeZone: undefined, fieldType: 'date' })).toEqual({ status: 'unknown' });
    expect(evaluate('addDays(record.d, 1)', { timeZone: undefined, fieldType: 'date', record: { d: '2026-01-31' } })).toEqual(value('2026-02-01'));
  });
});

describe('evaluateExpressionDefault — what only the server knows', () => {
  const user = { current_user: { id: 'u1', positions: ['sales'], name: 'Not bound by the server' } };

  it.each([
    'now()',
    '[1].exists(x, now() > date(\'2020-01-01\'))',
    "current_user.can('crm_lead', 'create')",
    "current_user.hasCapability('manage_users')",
    "label(record.status)",
    'addWorkingDays(today(), 3)',
    'os.org.id',
    "has(os.org) ? 'a' : 'b'",
    'size(record) > 0',
    "{'a': 1}",
  ])('%s is unknown', (source) => {
    expect(evaluate(source, { scope: user, record: { status: 'a' } })).toEqual({ status: 'unknown' });
  });

  it('is unknown for a dialect the form does not evaluate', () => {
    expect(evaluateExpressionDefault({ dialect: 'template', source: '{x}' }, { record: {} })).toEqual({ status: 'unknown' });
  });

  it('is unknown when it reads a field the caller cannot know, however it is spelled', () => {
    const unknownField = (name: string) => name === 'secret';
    for (const source of ['record.secret', "record['secret']", "has(record.secret) ? 'y' : 'n'"]) {
      expect(evaluate(source, { unknownField })).toEqual({ status: 'unknown' });
    }
  });

  it('binds the acting user as the server does: id and positions, and nothing else', () => {
    expect(evaluate('current_user.id', { scope: user })).toEqual(value('u1'));
    expect(evaluate('os.user.id', { scope: user })).toEqual(value('u1'));
    expect(evaluate("'sales' in current_user.positions", { scope: user })).toEqual(value(true));
    expect(evaluate('current_user.name', { scope: user })).toEqual({ status: 'fault' });
    expect(evaluate('current_user.id', { scope: { current_user: { id: null } } })).toEqual({ status: 'unknown' });
  });
});

describe('evaluateExpressionDefault — a fault the server shares', () => {
  it.each(['record.missing', 'record.', 'nope()', "date('not a day')"])('%s answers no value', (source) => {
    expect(evaluate(source).status).not.toBe('value');
  });

  it('a missing key is a fault, so a default reading it sees no key either', () => {
    expect(evaluate('record.missing')).toEqual({ status: 'fault' });
  });
});
