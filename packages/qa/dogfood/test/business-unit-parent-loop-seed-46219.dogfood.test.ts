// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// An app whose seed data puts two business units under each other: the loop is
// refused while the server starts, with the sentence every other door gives.
// The rule is pinned on the engine in
// `packages/plugins/plugin-sharing/src/business-unit-parent-cycle-guard.test.ts`.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const UNIT = 'sys_business_unit';

const app = {
  manifest: { id: 'com.dogfood.unitloop', namespace: 'unitloop', version: '0.0.0', type: 'app', name: 'Unit loop' },
  objects: [],
  data: [{
    object: UNIT,
    externalId: 'code',
    records: [
      { code: 'NORTH', name: 'North', kind: 'department', active: true, parent_business_unit_id: 'SOUTH' },
      { code: 'SOUTH', name: 'South', kind: 'department', active: true, parent_business_unit_id: 'NORTH' },
      { code: 'EAST', name: 'East', kind: 'department', active: true, parent_business_unit_id: 'SOUTH' },
    ],
  }],
} as unknown as Parameters<typeof bootStack>[0];

describe('seed data that puts two business units under each other', () => {
  let stack: VerifyStack;
  let said = '';

  beforeAll(async () => {
    const keep = (chunk: unknown): boolean => { said += String(chunk); return true; };
    const spies = [vi.spyOn(process.stdout, 'write').mockImplementation(keep), vi.spyOn(process.stderr, 'write').mockImplementation(keep)];
    try {
      stack = await bootStack(app);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  }, 180_000);
  afterAll(async () => { await stack?.stop(); });

  it('the parent that closes the loop is not stored, the other units are as declared', async () => {
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    const units = (await ql.find(UNIT, { where: {}, context: { isSystem: true } })) as any[];
    const codeOf = new Map(units.map((unit) => [unit.id, unit.code]));
    expect(Object.fromEntries(units.map((unit) => [unit.code, codeOf.get(unit.parent_business_unit_id) ?? null])))
      .toEqual({ NORTH: null, SOUTH: 'NORTH', EAST: 'SOUTH' });
  });

  it('the log of the start says why, in the sentence of the guard', () => {
    expect(said).toContain('in a loop no top-level unit reaches');
  });
});
