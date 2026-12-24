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
import { deriveUniqueScopeCases, formatUniqueScopeReport, runUniqueScopeProofs } from './unique-scope.js';
import { formatDeleteBehaviorReport, runDeleteBehaviorProofs } from './delete-behavior.js';
import { formatReferenceShapeReport, runReferenceShapeProofs } from './reference-shape.js';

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

// Three families write their unit codes themselves, each into objects of its own.
const code = (more: Record<string, unknown> = {}, unitDimension?: string) => ({
  type: 'text', label: 'Unit', ...more, unitConfig: { unitMode: 'code', ...(unitDimension ? { unitDimension } : {}) },
});
const uom = { type: 'text', label: 'Unit', unique: true };
const lookup = (reference: string, deleteBehavior: string) => ({ type: 'lookup', label: reference, reference, deleteBehavior });
const site = { name: 'vuf_site', label: 'Site', fields: { title } };

const deleteObjects = [
  site,
  // A unique code on the record deleted, and an optional one beside a required quantity on the holder.
  { name: 'vuf_unit', label: 'Unit', fields: { unit: code({ required: true, unique: true }) } },
  { name: 'vuf_unit_use', label: 'Unit use', fields: { title, used: lookup('vuf_unit', 'restrict') } },
  {
    name: 'vuf_weighing',
    label: 'Weighing',
    fields: { at: lookup('vuf_site', 'cascade'), uom: { type: 'text', label: 'Unit' }, weight: quantity('uom', { required: true }, 'mass') },
  },
];
const uniqueObjects = [
  // Only the quantity makes `uom` a unit code. Mass has six codes, as many as two doors take.
  { name: 'vuf_batch', label: 'Batch', fields: { uom, weight: quantity('uom', {}, 'mass') } },
  { name: 'vuf_pack', label: 'Pack', fields: { uom, pieces: quantity('uom', {}, 'count') } },
  // The same three codes are enough for the one door a readonly field is probed through.
  { name: 'vuf_stamp', label: 'Stamp', fields: { title, unit: code({ readonly: true, unique: true }, 'count') } },
  // Twelve codes, of which the probes of `name` take six for the records they need.
  { name: 'vuf_box', label: 'Box', fields: { name: { type: 'text', label: 'Name', unique: true }, unit: code({ required: true, unique: true }, 'package') } },
];
const referenceObjects = [
  site,
  { name: 'vuf_tag', label: 'Tag', fields: { unit: code({ required: true, unique: true }), at: lookup('vuf_site', 'set_null') } },
];
const familyApp = (parts: object[]) =>
  defineStack({
    manifest: { id: 'com.example.verify-unit-code-families', namespace: 'vuf', version: '0.0.1', type: 'app', name: 'Unit Code Families' },
    objects: parts,
  } as unknown as Parameters<typeof defineStack>[0]);
const TOO_SMALL = /^a unit code value space is too small or too closed to give every probe a fresh value: \d+ standard code\(s\)/;

describe('the families that build their own unit codes offer valid ones', () => {
  let stack: VerifyStack;
  let token: string;

  beforeAll(async () => {
    stack = await bootStack(familyApp([...deleteObjects, ...uniqueObjects, referenceObjects[1]!]));
    token = await stack.signIn();
  }, BOOT_TIMEOUT);
  afterAll(async () => {
    await stack?.stop();
  });

  it('delete behaviour: a unique code on the record deleted, and an optional one on its holder, are both proven', async () => {
    const report = await runDeleteBehaviorProofs(stack, token, familyApp(deleteObjects));
    expect(report.results.map((r) => [r.object, r.field, r.status]), formatDeleteBehaviorReport(report)).toEqual([
      ['vuf_unit_use', 'used', 'proven'],
      ['vuf_weighing', 'at', 'proven'],
    ]);
    expect((await stack.rows('vuf_weighing')).map((r) => r.uom)).toContain('KGM');
  }, RUN_TIMEOUT);

  it('unique scope: proven with distinct codes, or named when the dimension has too few', async () => {
    const report = await runUniqueScopeProofs(stack, token, familyApp(uniqueObjects));
    expect(report.results.map((r) => [r.object, r.field, r.status]), formatUniqueScopeReport(report)).toEqual([
      ['vuf_batch', 'uom', 'proven'],
      ['vuf_pack', 'uom', 'not-derivable'],
      ['vuf_stamp', 'unit', 'proven'],
      ['vuf_box', 'name', 'proven'],
      ['vuf_box', 'unit', 'proven'],
    ]);
    expect(report.results[1]?.reason).toMatch(TOO_SMALL);
  }, RUN_TIMEOUT);

  it('unique scope: no code satisfies two dimensions, and the reason says so', () => {
    const fields = { uom, weight: quantity('uom', {}, 'mass'), size: quantity('uom', {}, 'length') };
    expect(deriveUniqueScopeCases({ objects: [{ name: 'vuf_two', fields }] })[0]?.notDerivable).toContain(': 0 standard code(s)');
  });

  // Last on this stack: an admitted wrong shape revokes its ADR-0104 attestation.
  it('reference shape: with the shape check relaxed no unit refusal takes its place, so the hole is seen', async () => {
    const app = familyApp(referenceObjects);
    const strict = await runReferenceShapeProofs(stack, token, app);
    expect(strict.results[0], formatReferenceShapeReport(strict)).toMatchObject({ object: 'vuf_tag', status: 'proven' });
    const prior = process.env.OS_ALLOW_LAX_VALUE_SHAPES;
    process.env.OS_ALLOW_LAX_VALUE_SHAPES = '1';
    try {
      const lax = await runReferenceShapeProofs(stack, token, app, { doors: ['system'] });
      const inserts = lax.results[0]!.probes.filter((p) => p.operation === 'insert');
      expect(inserts.map((p) => p.outcome), JSON.stringify(inserts)).toEqual(['admitted', 'admitted', 'admitted']);
    } finally {
      if (prior === undefined) delete process.env.OS_ALLOW_LAX_VALUE_SHAPES;
      else process.env.OS_ALLOW_LAX_VALUE_SHAPES = prior;
    }
  }, RUN_TIMEOUT);
});

describe('unique scope across two organizations, with a dimension only the first leg has codes for', () => {
  let stack: VerifyStack;
  const app = familyApp([uniqueObjects[0]!, deleteObjects[1]!]);

  beforeAll(async () => {
    stack = await bootStack(app, { multiTenant: 'posture-only' });
  }, BOOT_TIMEOUT);
  afterAll(async () => {
    await stack?.stop();
  });

  it('proves the open field on both legs, and leaves the across probes of the closed one not run, with the reason', async () => {
    const report = await runUniqueScopeProofs(stack, await stack.signIn(), app);
    const [batch, unit] = report.results;
    expect(unit, formatUniqueScopeReport(report)).toMatchObject({ object: 'vuf_unit', status: 'proven' });
    expect(unit!.probes.filter((p) => p.leg === 'across')).toHaveLength(2);
    expect(batch!.probes.map((p) => `${p.leg} ${p.outcome}`)).toEqual([
      ...Array(4).fill('within held'), ...Array(2).fill('across not-run'),
    ]);
    expect(batch!.probes[4]?.detail).toMatch(TOO_SMALL);
  }, RUN_TIMEOUT);
});
