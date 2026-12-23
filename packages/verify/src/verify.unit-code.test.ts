// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The records verify writes hold a unit code wherever the engine admits
// nothing else (ADR-0158 U5), read on a real stack.
//
// Two kinds of text field are judged: one declaring `unitMode: 'code'`, and
// one a quantity's `unitMode: 'record'` names in `unitField`. The sample writer
// put `verify-sample` into both, the engine refused the insert with
// `ERR_UNIT_CODE_UNKNOWN`, and `objectstack verify` failed the app over a value
// it had made up. Every object that required one of those objects was then
// skipped, and its access-rule proof with it.
//
// `derive.test.ts` holds what the writer derives, per dimension, order and
// conflict. Here the engine answers.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';

import { defineStack } from '@objectstack/spec';

import { bootStack, type VerifyStack } from './harness.js';
// Pays this dist-resolved dep's first load at collection, never inside a clocked case.
import '@objectstack/service-automation';
import { runCrudVerification, type VerifyReport } from './verify.js';
import { runRlsProofs, type RlsReport } from './rls.js';
import { runUniqueScopeProofs } from './unique-scope.js';

const BOOT_TIMEOUT = 120_000;
const RUN_TIMEOUT = 120_000;

const title = { type: 'text', label: 'Title' };
const quantity = (unitField: string, more: Record<string, unknown> = {}, unitDimension?: string) => ({
  type: 'number',
  label: 'Quantity',
  ...more,
  unitConfig: { unitMode: 'record', unitField, ...(unitDimension ? { unitDimension } : {}) },
});

const objects = [
  // Kind one, and the first text field an access-rule probe would overwrite.
  {
    name: 'vuc_item',
    label: 'Item',
    fields: { base_unit: { type: 'text', label: 'Base unit', required: true, unitConfig: { unitMode: 'code' } }, title },
  },
  // Kind two: the quantity that makes `uom` a unit field is declared after it.
  {
    name: 'vuc_line',
    label: 'Line',
    fields: {
      item: { type: 'lookup', label: 'Item', reference: 'vuc_item', required: true },
      uom: { type: 'text', label: 'Unit', required: true },
      weight: quantity('uom', { required: true }, 'mass'),
    },
  },
  {
    name: 'vuc_unit_setup',
    label: 'Unit setup',
    fields: { unit: { type: 'text', label: 'Unit', required: true, unique: true, unitConfig: { unitMode: 'code' } } },
  },
  // The one shape whose unit the writer may not fill: the app does, by a hook.
  {
    name: 'vuc_receipt',
    label: 'Receipt',
    fields: { title, received: quantity('uom'), uom: { type: 'text', label: 'Unit', readonly: true } },
  },
];

const config = defineStack({
  manifest: { id: 'com.example.verify-unit-code', namespace: 'vuc', version: '0.0.1', type: 'app', name: 'Unit Code Fixture' },
  objects,
} as unknown as Parameters<typeof defineStack>[0]);

describe('objectstack verify writes a unit code where the engine admits nothing else', () => {
  let stack: VerifyStack;
  let token: string;
  let crud: VerifyReport;
  let rls: RlsReport;

  beforeAll(async () => {
    stack = await bootStack(config);
    token = await stack.signIn();
    crud = await runCrudVerification(stack, token, config);
    rls = await runRlsProofs(stack, token, await stack.signUp('verify-unit-code@objectstack.test'), config);
  }, BOOT_TIMEOUT);
  afterAll(async () => {
    await stack?.stop();
  });

  const row = (object: string) => crud.results.find((r) => r.object === object);

  it('the engine refuses free text in both kinds of field, so a pass below is not a check that is off', async () => {
    const item = await stack.apiAs(token, 'POST', '/data/vuc_item', { base_unit: 'verify-sample' });
    expect([item.status, ((await item.json()) as { code?: string }).code]).toEqual([400, 'ERR_UNIT_CODE_UNKNOWN']);
    const [own] = await stack.seed('vuc_item', [{ base_unit: 'KGM' }]);
    const line = await stack.apiAs(token, 'POST', '/data/vuc_line', { item: own?.id, uom: 'verify-sample', weight: 7 });
    expect([line.status, ((await line.json()) as { code?: string }).code]).toEqual([400, 'ERR_UNIT_CODE_UNKNOWN']);
  });

  it('an object with a required unit code is verified, and so is one that requires it', async () => {
    expect(row('vuc_item')).toMatchObject({ status: 'verified', checked: 2 });
    expect(row('vuc_line')).toMatchObject({ status: 'verified', checked: 2 });
    expect((await stack.rows('vuc_item', { title: 'verify-sample' }))[0]?.base_unit).toBe('H87');
    expect((await stack.rows('vuc_line'))[0]?.uom).toBe('KGM');
  });

  it('a quantity whose unit only the app may fill is a fixture gap, not a failure', () => {
    expect(row('vuc_receipt')).toMatchObject({ status: 'needs-fixture', code: 400 });
    expect(row('vuc_receipt')?.detail).toContain("'uom' is blank");
    expect(crud.summary.createFailed).toBe(0);
  });

  it('the access-rule probe never overwrites a unit code: it takes another text field, or says there is none', () => {
    const of = (object: string) => rls.results.find((r) => r.object === object);
    expect(of('vuc_item')).toMatchObject({ target: 'created' });
    expect(of('vuc_unit_setup')).toMatchObject({ status: 'skipped', detail: 'no plain-text probe field' });
  });

  it('a unique unit code is offered distinct codes, so its scope is proven', async () => {
    const report = await runUniqueScopeProofs(stack, token, config);
    expect(report.results.find((r) => r.field === 'unit')).toMatchObject({ object: 'vuc_unit_setup', status: 'proven' });
  }, RUN_TIMEOUT);
});
