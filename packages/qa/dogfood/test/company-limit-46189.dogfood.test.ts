// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0117 D9] The open framework allows one company in an organization. The
// same refusal, code and sentence at every door a business unit comes in by:
// the app's seed data at boot, create, a list of creates, a change of kind, a
// move, import and an installed package. Which writes count is pinned on the
// engine in `packages/plugins/plugin-sharing/src/company-limit-guard.test.ts`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const UNIT = 'sys_business_unit';
const PKG = 'app.companylimit';
const SENTENCE = 'This edition allows one company in an organization. Adding a company needs an Enterprise licence. The companies you have are not affected.';

const app = {
  manifest: { id: 'com.dogfood.companylimit', namespace: 'climit', version: '0.0.0', type: 'app', name: 'Company limit' },
  objects: [],
  data: [{
    object: UNIT,
    externalId: 'code',
    records: [
      { code: 'GROUP', name: 'Group', kind: 'company', active: true },
      { code: 'ACME', name: 'Acme', kind: 'company', active: true, parent_business_unit_id: 'GROUP' },
      { code: 'SEEDED', name: 'Seeded', kind: 'company', active: true, parent_business_unit_id: 'GROUP' },
      { code: 'SALES', name: 'Sales', kind: 'department', active: true, parent_business_unit_id: 'GROUP' },
    ],
  }],
} as unknown as Parameters<typeof bootStack>[0];

type Answer = { status: number; json: any };

describe('one company in an organization, at every door', () => {
  let stack: VerifyStack;
  let admin: string;

  const call = async (method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(admin, method, path, body);
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };
  const units = async (): Promise<any[]> => {
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    return ql.find(UNIT, { where: {}, context: { isSystem: true } });
  };
  const codes = async () => (await units()).map((unit) => unit.code).sort();
  const idOf = async (code: string) => String((await units()).find((unit) => unit.code === code).id);
  const expectRefused = ({ status, json }: Answer): void => {
    expect(status, JSON.stringify(json)).toBe(403);
    expect(json).toMatchObject({ code: 'COMPANY_LIMIT_REACHED', error: SENTENCE, details: { reason: 'company_limit', allowed: 1, current: 1 } });
  };

  beforeAll(async () => {
    stack = await bootStack(app);
    admin = await stack.signIn();
  }, 180_000);
  afterAll(async () => { await stack?.stop(); });

  it('seed data at boot: the group, its first company and the department are there, the second company is not', async () => {
    expect(await codes()).toEqual(['ACME', 'GROUP', 'SALES']);
  });

  it('create, below the group and at the top', async () => {
    expectRefused(await call('POST', `/data/${UNIT}`, { code: 'GLOBEX', name: 'Globex', kind: 'company', parent_business_unit_id: await idOf('GROUP') }));
    expectRefused(await call('POST', `/data/${UNIT}`, { code: 'GLOBEX', name: 'Globex', kind: 'company' }));
  });

  it('a list of creates', async () => {
    const { status, json } = await call('POST', `/data/${UNIT}/createMany`, [{ code: 'GLOBEX', name: 'Globex', kind: 'company' }]);
    expect(JSON.stringify(json), String(status)).toContain('COMPANY_LIMIT_REACHED');
  });

  it('a change of kind, and a move that makes a second company', async () => {
    expectRefused(await call('PATCH', `/data/${UNIT}/${await idOf('SALES')}`, { kind: 'company' }));
    expectRefused(await call('PATCH', `/data/${UNIT}/${await idOf('ACME')}`, { parent_business_unit_id: null }));
  });

  it('import: the company is refused with the sentence, the department beside it is stored', async () => {
    const { status, json } = await call('POST', `/data/${UNIT}/import`, {
      format: 'json', rows: [{ code: 'GLOBEX', name: 'Globex', kind: 'company' }, { code: 'LAB', name: 'Lab', kind: 'department' }],
    });
    expect(status, JSON.stringify(json)).toBe(200);
    expect(json.results.map((row: any) => row.ok), JSON.stringify(json)).toEqual([false, true]);
    expect(JSON.stringify(json.results[0])).toContain(SENTENCE);
  });

  it('an installed package', async () => {
    expect((await call('POST', '/packages', { manifest: { id: PKG, name: 'Units', version: '0.1.0', type: 'app', namespace: 'climitpkg' } })).status).toBe(201);
    const saved = await call('PUT', `/meta/seed/units?mode=draft&package=${PKG}`, {
      object: UNIT, externalId: 'code',
      records: [{ code: 'GLOBEX', name: 'Globex', kind: 'company' }, { code: 'OFFICE', name: 'Office', kind: 'office' }],
    });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    const published = await call('POST', `/packages/${PKG}/publish-drafts`, {});
    expect(JSON.stringify(published.json), String(published.status)).toContain(SENTENCE);
  });

  it('after all of that, the organization has the one company it had', async () => {
    expect(await codes()).toEqual(['ACME', 'GROUP', 'LAB', 'OFFICE', 'SALES']);
  });

  it('what is there can be renamed and switched off', async () => {
    const acme = await idOf('ACME');
    expect((await call('PATCH', `/data/${UNIT}/${acme}`, { name: 'Acme Ltd', active: false })).status).toBe(200);
    expect((await call('PATCH', `/data/${UNIT}/${acme}`, { active: true })).status).toBe(200);
  });

  it('a deleted company is not kept in the recycle bin, so none comes back from there', async () => {
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    const acme = await idOf('ACME');
    expect((await call('DELETE', `/data/${UNIT}/${acme}`)).status).toBe(200);
    expect(await ql.find('sys_recycle_bin', { where: {}, context: { isSystem: true } })).toEqual([]);
    expect((await call('GET', `/data/${UNIT}/recycle-bin`)).status, 'no unit is ever there').toBe(400);
    // The place it left may be taken.
    expect((await call('POST', `/data/${UNIT}`, { code: 'GLOBEX', name: 'Globex', kind: 'company', parent_business_unit_id: await idOf('GROUP') })).status).toBe(201);
  });
});

describe('a stack that says its organization has several companies', () => {
  it('has them all, those of the seed data too', async () => {
    const stack = await bootStack(app, { companies: 'any-number' });
    try {
      const ql: any = await stack.kernel.getServiceAsync('objectql');
      const stored = (await ql.find(UNIT, { where: {}, context: { isSystem: true } })) as any[];
      expect(stored.map((unit) => unit.code).sort()).toEqual(['ACME', 'GROUP', 'SALES', 'SEEDED']);
      const admin = await stack.signIn();
      const created = await stack.apiAs(admin, 'POST', `/data/${UNIT}`, { code: 'GLOBEX', name: 'Globex', kind: 'company' });
      expect([200, 201], await created.clone().text()).toContain(created.status);
    } finally {
      await stack.stop();
    }
  }, 180_000);
});
