// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42818 — a refused publish as a served verdict: where each finding
 * sits on the body that was sent, and how long it describes the page.
 */

import { describe, expect, it } from 'vitest';
import { serverHoldAt } from '../metadata-admin/draftVerdict';
import type { PublishFailure } from './metadataError';
import { refusedRules, refusedSaveOf, standingRefusal } from './refusedPublishVerdict';

const REASON = 'reads a formula field the database cannot filter on';
const CONDITION = 'record.amount > 1000';

const failureAt = (name: string, ...paths: string[]): PublishFailure => ({
  type: 'any',
  name,
  error: 'refused',
  issues: paths.map((path) => ({ path, message: REASON, code: 'rule-id' })),
});

const set = (policy: Record<string, unknown> = {}) => ({
  name: 'sales_perms',
  rowLevelSecurity: [{ name: 'hot', object: 'deal', operation: 'select', using: 'record.dbl > 5', enabled: true, ...policy }],
});
const object = (rule: Record<string, unknown> = {}, field: Record<string, unknown> = {}) => ({
  name: 'order',
  fields: { amount: { type: 'number', ...field } },
  validations: [{ name: 'cap', type: 'script', message: 'Too much', condition: CONDITION, ...rule }],
});

describe('refusedSaveOf: the findings, item-relative, with the text each judged', () => {
  it.each([
    ['permissions[0].rowLevelSecurity[0].using', 'the gate, by index'],
    ['permissions.sales_perms.rowLevelSecurity[0].using', 'the gate, by name'],
    ['rowLevelSecurity.0.using', 'already item-relative'],
  ])('%s (%s) is the clause\'s own path', (path) => {
    const refused = refusedSaveOf(failureAt('sales_perms', path), set())!;
    expect(refused.verdict).toEqual({ valid: false, errors: [{ path: 'rowLevelSecurity.0.using', message: REASON, code: 'rule-id' }] });
    expect(serverHoldAt(refused.verdict, refused.judged, 'rowLevelSecurity.0.using', 'record.dbl > 5')).toHaveLength(1);
    expect(serverHoldAt(refused.verdict, refused.judged, 'rowLevelSecurity.0.using', 'record.dbl > 6')).toHaveLength(0);
  });

  it('an expression stored as an envelope is judged by its source, the text its editor shows', () => {
    const sent = object({ condition: { dialect: 'cel', source: CONDITION } });
    const refused = refusedSaveOf(failureAt('order', 'objects[0].validations[0].condition'), sent)!;
    expect(serverHoldAt(refused.verdict, refused.judged, 'validations.0.condition', CONDITION)).toHaveLength(1);
  });

  it('shows the producer\'s own sentence when it sent one', () => {
    const failure = failureAt('order', 'objects[0].validations[0].condition');
    failure.issues![0]!.userMessage = '金额可能为空';
    expect(refusedSaveOf(failure, object())!.verdict.errors![0]!.message).toBe('金额可能为空');
  });

  it('a failure with no findings judged nothing', () => {
    expect(refusedSaveOf({ type: 'permission', name: 'sales_perms', error: 'conflict' }, set())).toBeNull();
  });
});

describe('standingRefusal: a finding stands while the rule reads as the server judged it', () => {
  const policyRefused = refusedSaveOf(failureAt('sales_perms', 'permissions[0].rowLevelSecurity[0].using'), set());
  const ruleRefused = refusedSaveOf(failureAt('order', 'objects[0].validations[0].condition'), object());

  it.each([
    ['its name', { name: 'hotter' }],
    ['its switch', { enabled: false }],
    ['its other clause', { check: 'record.amount > 5' }],
  ])('a policy with %s changed: stands', (_what, patch) => {
    expect(standingRefusal(policyRefused, set(patch))).not.toBeNull();
  });
  it.each([
    ['its text', { using: 'record.amount > 5' }],
    ['its object', { object: 'lead' }],
    ['its operation', { operation: 'all' }],
  ])('a policy with %s changed: lapses', (_what, patch) => {
    expect(standingRefusal(policyRefused, set(patch))).toBeNull();
  });

  it('a validation rule reworded: stands, and is named as it now reads', () => {
    const draft = object({ message: 'Over the cap', name: 'over_the_cap' });
    const standing = standingRefusal(ruleRefused, draft);
    expect([...refusedRules(standing, draft)]).toEqual([['over_the_cap', 1]]);
  });
  it('a validation rule with its text, its type or the object\'s fields changed: lapses', () => {
    expect(standingRefusal(ruleRefused, object({ condition: 'record.amount != null' }))).toBeNull();
    expect(standingRefusal(ruleRefused, object({ type: 'cross_field' }))).toBeNull();
    expect(standingRefusal(ruleRefused, object({}, { required: true }))).toBeNull();
  });

  it('a finding on the wording itself lapses when that wording changes', () => {
    const refused = refusedSaveOf(failureAt('order', 'objects[0].validations[0].message'), object());
    expect(standingRefusal(refused, object({ priority: 5 }))).not.toBeNull();
    expect(standingRefusal(refused, object({ message: 'Over' }))).toBeNull();
  });
  it('a finding on the whole rule lapses with any edit of it', () => {
    const refused = refusedSaveOf(failureAt('order', 'objects[0].validations[0]'), object());
    expect(standingRefusal(refused, object())).not.toBeNull();
    expect(standingRefusal(refused, object({ name: 'cap_2' }))).toBeNull();
  });
  it('a finding elsewhere holds nothing here, nor does one whose rule is gone', () => {
    expect(standingRefusal(refusedSaveOf(failureAt('order', 'objects[0].fields.amount'), object()), object())).toBeNull();
    expect(standingRefusal(ruleRefused, { ...object(), validations: [] })).toBeNull();
  });
});
