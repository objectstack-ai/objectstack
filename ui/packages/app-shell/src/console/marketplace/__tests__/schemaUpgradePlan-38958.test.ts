// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The schema upgrade verdict as the marketplace dialog reads it, and the
 * sentence each finding is drawn in (objectstack#38958). An answer that is not
 * a verdict is `unreadable`, never "nothing to confirm"; a kind the console has
 * no sentence for is said in the control plane's own `describe`.
 */

import { describe, it, expect } from 'vitest';
import { schemaUpgradeFindingText, schemaUpgradeReadingOf, schemaUpgradeRefusalOf } from '../schemaUpgradePlan';

const t = (key: string, opts?: Record<string, unknown>) =>
  (opts ? `${key}|${Object.entries(opts).map(([k, v]) => `${k}=${String(v)}`).join(',')}` : key);

describe('schemaUpgradeReadingOf', () => {
  it('findings at data.findings with the token at data.verdict.findingSet are a confirm', () => {
    const reading = schemaUpgradeReadingOf({
      success: true,
      data: { findings: [{ table: 'crm_account', change: 'add column' }], verdict: { findingSet: 'fs_abc' } },
    });
    expect(reading).toEqual({
      status: 'confirm',
      findingSet: 'fs_abc',
      findings: [expect.objectContaining({ facts: [['table', 'crm_account'], ['change', 'add column']] })],
    });
  });

  it('data.findings is read before the verdict’s own findings', () => {
    const reading = schemaUpgradeReadingOf({
      success: true,
      data: { findings: [], verdict: { findingSet: 's', findings: [{ kind: 'installed_record_missing' }] } },
    });
    expect(reading).toEqual({ status: 'none' });
  });

  it('a verdict carrying its own findings is read when data.findings is absent', () => {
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
    ['a finding that is not an object or a sentence', { success: true, data: { findings: [42], verdict: { findingSet: 's' } } }],
  ])('%s is unreadable', (_name, body) => {
    expect(schemaUpgradeReadingOf(body)).toEqual({ status: 'unreadable' });
  });
});

describe('schemaUpgradeRefusalOf', () => {
  const refusal = (details: unknown) => ({ code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', status: 409, details });

  it('reads error.details.findings and error.details.findingSet', () => {
    expect(schemaUpgradeRefusalOf(refusal({ findings: [{ kind: 'installed_record_missing', describe: 'x' }], findingSet: 'schema-upgrade:1' })))
      .toEqual({ status: 'confirm', findingSet: 'schema-upgrade:1', findings: [expect.objectContaining({ kind: 'installed_record_missing' })] });
  });

  it.each([
    ['another code', { code: 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED', details: { findings: [{ kind: 'x' }], findingSet: 's' } }],
    ['no details', { code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED' }],
    ['findings without a token', refusal({ findings: [{ kind: 'x' }] })],
    ['no findings', refusal({ findings: [], findingSet: 's' })],
  ])('%s is not a refusal it can confirm', (_name, error) => {
    expect(schemaUpgradeRefusalOf(error)).toBeNull();
  });
});

describe('schemaUpgradeFindingText', () => {
  it('a destructive type change on a declared rename names both keys', () => {
    expect(schemaUpgradeFindingText({
      kind: 'type_change', object: 'crm_deal', field: 'amount', from: 'currency', to: 'formula',
      category: 'destructive', renamedFrom: 'value', facts: [],
    }, t)).toBe(
      'marketplace.install.schemaUpgrade.typeChangeDestructive|name=marketplace.install.schemaUpgrade.renamedSubject|name=crm_deal.amount,renamedFrom=value,from=currency,to=formula',
    );
  });

  it('a kind the console has no sentence for is said in the control plane’s own words', () => {
    expect(schemaUpgradeFindingText({ kind: 'future_kind', describe: 'Something the plan found.', facts: [] }, t))
      .toBe('Something the plan found.');
  });

  it('a known kind missing its facts falls to the control plane’s sentence, not a half-filled one', () => {
    expect(schemaUpgradeFindingText({ kind: 'suspected_rename', object: 'crm_account', describe: 'Full sentence.', facts: [] }, t))
      .toBe('Full sentence.');
  });

  it('a finding with neither a known kind nor a sentence is said by its own entries', () => {
    expect(schemaUpgradeFindingText({ facts: [['table', 'crm_account'], ['change', 'add column']] }, t))
      .toBe('table: crm_account, change: add column');
    expect(schemaUpgradeFindingText({ facts: [] }, t)).toBe('marketplace.install.schemaUpgrade.undescribed');
  });
});
