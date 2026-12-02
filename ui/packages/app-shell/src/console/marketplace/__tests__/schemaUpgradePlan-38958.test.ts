// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The schema upgrade verdict as the marketplace dialog reads it, and the
 * sentence each finding is drawn in (objectstack#38958). An answer that is not
 * a verdict is `unreadable`, never "nothing to confirm"; a kind the console has
 * no sentence for is said in the control plane's own `describe`.
 */

import { describe, it, expect } from 'vitest';
import { schemaUpgradeReadingOf } from '../schemaUpgradePlan';
import { schemaUpgradeFindingText } from '../SchemaUpgradeFindings';

const t = (key: string, opts?: Record<string, unknown>) =>
  (opts ? `${key}|${Object.entries(opts).map(([k, v]) => `${k}=${String(v)}`).join(',')}` : key);

describe('schemaUpgradeReadingOf', () => {
  it('a verdict with findings and a token is a confirm', () => {
    const reading = schemaUpgradeReadingOf({
      success: true,
      data: { verdict: { findingSet: 'schema-upgrade:ab', findings: [{ kind: 'installed_record_missing', describe: 'x' }] } },
    });
    expect(reading).toEqual({
      status: 'confirm',
      findingSet: 'schema-upgrade:ab',
      findings: [expect.objectContaining({ kind: 'installed_record_missing', describe: 'x' })],
    });
  });

  it('a verdict with no finding is nothing to confirm, whatever its token', () => {
    expect(schemaUpgradeReadingOf({ success: true, data: { verdict: { findings: [], findingSet: 'schema-upgrade:0' } } }))
      .toEqual({ status: 'none' });
  });

  it.each([
    ['no body', null],
    ['a refusal', { success: false, error: { code: 'NOT_FOUND' } }],
    ['no envelope', { verdict: { findings: [], findingSet: 's' } }],
    ['no verdict', { success: true, data: { plan: {} } }],
    ['findings not a list', { success: true, data: { verdict: { findings: {}, findingSet: 's' } } }],
    ['findings without a token', { success: true, data: { verdict: { findings: [{ kind: 'type_change' }] } } }],
    ['a finding with no kind', { success: true, data: { verdict: { findings: [{ describe: 'x' }], findingSet: 's' } } }],
  ])('%s is unreadable', (_name, body) => {
    expect(schemaUpgradeReadingOf(body)).toEqual({ status: 'unreadable' });
  });
});

describe('schemaUpgradeFindingText', () => {
  it('a destructive type change on a declared rename names both keys', () => {
    expect(schemaUpgradeFindingText({
      kind: 'type_change', object: 'crm_deal', field: 'amount', from: 'currency', to: 'formula',
      category: 'destructive', renamedFrom: 'value',
    }, t)).toBe(
      'marketplace.install.schemaUpgrade.typeChangeDestructive|name=marketplace.install.schemaUpgrade.renamedSubject|name=crm_deal.amount,renamedFrom=value,from=currency,to=formula',
    );
  });

  it('a kind the console has no sentence for is said in the control plane’s own words', () => {
    expect(schemaUpgradeFindingText({ kind: 'future_kind', describe: 'Something the plan found.' }, t))
      .toBe('Something the plan found.');
  });

  it('a known kind missing its facts falls to the control plane’s sentence, not a half-filled one', () => {
    expect(schemaUpgradeFindingText({ kind: 'suspected_rename', object: 'crm_account', describe: 'Full sentence.' }, t))
      .toBe('Full sentence.');
  });
});
