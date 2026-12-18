// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41796, ADR-0168 D3.2] `PositionExtensionSchema` — the difference a
 * customer keeps on an app's position — and the stack's pair gate: only an
 * app's paired `.custom` package carries `positionExtensions`.
 *
 * The rules a body shows by itself are judged by the stack's pair gate
 * (`defineStack`, `os validate` / `os build`) and again by the item doors.
 * The rules that need the app's declaration and the installed sets are the
 * item doors' judge (`protocol-position-extension-item.ts`).
 */

import { describe, it, expect } from 'vitest';
import { PositionExtensionSchema } from './position-extension.zod';
import { ObjectStackDefinitionSchema } from '../stack.zod';

const issuesOf = (value: unknown) => {
  const result = PositionExtensionSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((i) => ({ code: i.code, path: i.path.join('.'), message: i.message }));
};

const PAIR_ID = 'com.example.crm.custom';
/** The issues a pair's stack raises at its `positionExtensions[0]` (the rules the body shows by itself). */
const rowIssuesOf = (row: unknown) => {
  const result = ObjectStackDefinitionSchema.safeParse({
    manifest: { id: PAIR_ID, name: PAIR_ID, namespace: 'crm', version: '1.0.0', type: 'app' },
    positionExtensions: [row],
  });
  return result.success ? [] : result.error.issues.map((i) => ({ code: i.code, path: i.path.join('.'), message: i.message }));
};

describe('PositionExtensionSchema — the body', () => {
  it('parses an adjustment that adds a set from a named package and removes an app set', () => {
    const body = {
      extend: 'crm_sales_rep',
      addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }, { name: 'env_reviewer' }],
      removeSets: ['crm_quote_user'],
      basedOn: '3.2.0',
    };
    expect(PositionExtensionSchema.parse(body)).toEqual(body);
  });

  it('parses a removal alone and an addition alone', () => {
    expect(issuesOf({ extend: 'crm_finance_approver', removeSets: ['crm_account_editor'] })).toEqual([]);
    expect(issuesOf({ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor' }] })).toEqual([]);
  });

  it('refuses an undeclared key (strict) — the adjustment cannot relabel the position', () => {
    const issues = issuesOf({ extend: 'crm_sales_rep', removeSets: ['crm_quote_user'], label: 'Rep' });
    expect(issues.map((i) => i.code)).toContain('unrecognized_keys');
  });

  it('refuses an added set entry with an undeclared key', () => {
    const issues = issuesOf({ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', packageVersion: '1' }] });
    expect(issues.map((i) => i.code)).toContain('unrecognized_keys');
  });

});

describe('the pair\'s `positionExtensions` entries — the rules a body shows by itself (`os validate` / `os build`)', () => {
  it('parses a pair whose entry adds and removes (control)', () => {
    expect(rowIssuesOf({ extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor' }], removeSets: ['crm_quote_user'] })).toEqual([]);
  });

  it.each(['everyone', 'guest'])('refuses a row targeting the audience anchor `%s` (ADR-0168 D5 row 2)', (anchor) => {
    const issues = rowIssuesOf({ extend: anchor, addSets: [{ name: 'showcase_contributor' }] });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'custom', path: 'positionExtensions.0.extend' });
  });

  it('refuses a row targeting a reserved built-in identity', () => {
    expect(rowIssuesOf({ extend: 'org_admin', removeSets: ['crm_quote_user'] })[0])
      .toMatchObject({ code: 'custom', path: 'positionExtensions.0.extend' });
  });

  it('refuses a set added twice, whichever package each entry names', () => {
    const issues = rowIssuesOf({
      extend: 'crm_sales_rep',
      addSets: [{ name: 'showcase_contributor', package: 'com.a' }, { name: 'showcase_contributor', package: 'com.b' }],
    });
    expect(issues).toEqual([expect.objectContaining({ code: 'custom', path: 'positionExtensions.0.addSets.1' })]);
  });

  it('refuses a set both added and removed', () => {
    const issues = rowIssuesOf({ extend: 'crm_sales_rep', addSets: [{ name: 'crm_quote_user' }], removeSets: ['crm_quote_user'] });
    expect(issues).toEqual([expect.objectContaining({ code: 'custom', path: 'positionExtensions.0.addSets.0' })]);
  });

  it.each([
    ['no lists', { extend: 'crm_sales_rep' }],
    ['two empty lists', { extend: 'crm_sales_rep', addSets: [], removeSets: [] }],
  ])('refuses an adjustment of nothing (%s): deleting the row is the restore', (_label, body) => {
    expect(rowIssuesOf(body)).toEqual([expect.objectContaining({ code: 'custom', path: 'positionExtensions.0' })]);
  });
});

const manifest = (id: string) => ({ id, name: id, namespace: 'crm', version: '1.0.0', type: 'app' as const });
const ROW = { extend: 'crm_sales_rep', addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }] };

describe('ObjectStackDefinitionSchema — only the pair carries `positionExtensions` (ADR-0168 D3)', () => {
  it('parses a `.custom` pair carrying one', () => {
    const result = ObjectStackDefinitionSchema.safeParse({ manifest: manifest('com.example.crm.custom'), positionExtensions: [ROW] });
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  });

  it('refuses an app package carrying one, at `positionExtensions`', () => {
    const result = ObjectStackDefinitionSchema.safeParse({ manifest: manifest('com.example.crm'), positionExtensions: [ROW] });
    expect(result.success).toBe(false);
    const issue = result.error!.issues.find((i) => i.path.join('.') === 'positionExtensions');
    expect(issue).toMatchObject({ code: 'custom' });
  });

  it('refuses a non-pair entry of `packages` carrying one, at its manifest', () => {
    const result = ObjectStackDefinitionSchema.safeParse({
      manifest: manifest('com.example.host'),
      packages: [{ manifest: { ...manifest('com.example.crm'), positionExtensions: [ROW] } }],
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path.join('.'))).toContain('packages.0.manifest.positionExtensions');
  });

  it('is silent for a package with no `positionExtensions` (control)', () => {
    expect(ObjectStackDefinitionSchema.safeParse({ manifest: manifest('com.example.crm') }).success).toBe(true);
  });
});
