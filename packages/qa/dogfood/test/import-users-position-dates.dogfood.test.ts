// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46339] What a bulk user import answers for a position the person has an
 * assignment of that is not in force, or whose assignment was stored before a
 * hook failed. Over HTTP, on a real database.
 *
 * The import route answers 501 unless better-auth's `admin` plugin is on;
 * `OS_SCIM_ENABLED` is the env knob that reaches it.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const SYS = { isSystem: true } as const;
const mail = (name: string) => `${name}@import-dates.test`;

describe('#46339: a bulk user import and a position that is not simply held', () => {
  let priorScim: string | undefined;
  let stack: VerifyStack;
  const units = { east: '', plant: '' };
  const h = {
    ql: undefined as any,
    admin: '',
    async post(path: string, body: unknown) {
      const res = await stack.apiAs(h.admin, 'POST', path, body);
      const json = (await res.json().catch(() => null)) as any;
      expect([200, 201], `${path}: ${JSON.stringify(json)}`).toContain(res.status);
      return json;
    },
    async importUsers(body: Record<string, unknown>) {
      return (await h.post('/auth/admin/import-users', { passwordPolicy: 'none', format: 'json', ...body }))
        .data as { summary: any; rows: any[] };
    },
    find: (object: string, where: Record<string, unknown>): Promise<any[]> => h.ql.find(object, { where, context: SYS }),
    /** A person's positions as `[position, unit]`. */
    async held(userId: string) {
      const rows = await h.find('sys_user_position', { user_id: userId });
      return rows.map((p) => [p.position, p.business_unit_id ?? null]);
    },
  };

  beforeAll(async () => {
    priorScim = process.env.OS_SCIM_ENABLED;
    process.env.OS_SCIM_ENABLED = 'true';
    stack = await bootStack(crmStack as never);
    h.ql = await stack.kernel.getServiceAsync('objectql');
    h.admin = await stack.signIn();
    units.east = (await h.post('/data/sys_business_unit', { name: 'East', code: 'EAST' })).id;
    units.plant = (await h.post('/data/sys_business_unit', { name: 'Plant', code: 'PLANT' })).id;
  }, 300_000);
  afterAll(async () => {
    await stack?.stop?.();
    if (priorScim === undefined) delete process.env.OS_SCIM_ENABLED;
    else process.env.OS_SCIM_ENABLED = priorScim;
  });

  describe('a position the person has an assignment of that is not in force', () => {
    const position = 'crm_sales_manager';
    const past = '2020-01-01T00:00:00.000Z';
    const future = '2999-01-01T00:00:00.000Z';
    const inEast = () => ({ id: units.east, code: 'EAST', name: 'East' });
    /** A person who holds the position in `business_unit`, or with none, within the given dates. */
    const holder = async (name: string, business_unit: string | undefined, dates: Record<string, unknown>) => {
      const row = { email: mail(name), positions: position, ...(business_unit ? { business_unit } : {}) };
      const { id } = (await h.importUsers({ rows: [row] })).rows[0];
      const [assignment] = await h.find('sys_user_position', { user_id: id });
      await h.ql.update('sys_user_position', { id: assignment.id, ...dates }, { context: SYS });
      return { row, id, stored: () => h.find('sys_user_position', { user_id: id }) };
    };

    it('one that has ended is not reported as held: the row, and the count, say it ended, and nothing is written', async () => {
      for (const [name, business_unit] of [['ended-east', 'EAST'], ['ended-none', undefined]] as const) {
        const { row, stored } = await holder(name, business_unit, { valid_until: past });
        const before = await stored();
        const { rows, summary } = await h.importUsers({ mode: 'upsert', rows: [row] });
        expect(rows[0]).toMatchObject({ ok: true, action: 'updated', error: expect.stringContaining('has ended') });
        expect(rows[0].positions).toEqual([{
          position, outcome: 'refused', cause: 'position_assignment_ended', ...(business_unit ? { businessUnit: inEast() } : {}),
        }]);
        expect(summary.positions).toEqual({ assigned: 0, alreadyAssigned: 0, unresolved: 0, refused: 1 });
        expect(await stored()).toEqual(before);
      }
    });

    it('one in force, with an end date to come, is already assigned as before', async () => {
      const { row, stored } = await holder('in-force', 'EAST', { valid_from: past, valid_until: future });
      const before = await stored();
      const { rows, summary } = await h.importUsers({ mode: 'upsert', rows: [row] });
      expect(rows[0].positions).toEqual([{ position, outcome: 'already_assigned', businessUnit: inEast() }]);
      expect(rows[0].error).toBeUndefined();
      expect(summary.positions).toEqual({ assigned: 0, alreadyAssigned: 1, unresolved: 0, refused: 0 });
      expect(await stored()).toEqual(before);
    });

    it('one that starts later is not added again, and the row says it has not started', async () => {
      const { row, stored } = await holder('later', 'EAST', { valid_from: future });
      const before = await stored();
      const { rows, summary } = await h.importUsers({ mode: 'upsert', rows: [row] });
      expect(rows[0].positions).toEqual([
        { position, outcome: 'already_assigned', cause: 'position_assignment_not_started', businessUnit: inEast() },
      ]);
      expect(rows[0].error).toContain('has not started');
      expect(summary.positions).toEqual({ assigned: 0, alreadyAssigned: 1, unresolved: 0, refused: 0 });
      expect(await stored()).toEqual(before);
    });

    it('one that starts later with no department keeps the row\'s department from being added, as one in force does', async () => {
      const { row, stored } = await holder('later-wide', undefined, { valid_from: future });
      const before = await stored();
      const { rows } = await h.importUsers({ mode: 'upsert', rows: [{ ...row, business_unit: 'PLANT' }] });
      expect(rows[0].positions).toEqual([{ position, outcome: 'already_assigned', cause: 'position_assignment_not_started' }]);
      expect(rows[0].error).toContain('has not started');
      expect(await stored()).toEqual(before);
    });

    it('one that ended with no department, or in another, does not keep the person from the one the row names', async () => {
      for (const [name, business_unit] of [['ended-other', 'EAST'], ['ended-wide', undefined]] as const) {
        const { row, id } = await holder(name, business_unit, { valid_until: past });
        const { rows } = await h.importUsers({ mode: 'upsert', rows: [{ ...row, business_unit: 'PLANT' }] });
        expect(rows[0].positions).toEqual([
          { position, outcome: 'assigned', businessUnit: { id: units.plant, code: 'PLANT', name: 'Plant' } },
        ]);
        expect((await h.held(id)).sort()).toEqual([[position, business_unit ? units.east : null], [position, units.plant]].sort());
      }
    });
  });

  describe('a hook that fails after the assignment was stored', () => {
    const position = 'crm_sales_manager';
    const duplicate = () => h.ql.insert('sys_user', { name: 'Twin', email: mail('hook-taken') }, { context: SYS });
    const withHook = async (event: string, handler: () => Promise<unknown>, run: () => Promise<void>) => {
      h.ql.registerHook(event, handler, { object: 'sys_user_position', packageId: 'test-46339' });
      try { await run(); } finally { h.ql.unregisterHooksByPackage('test-46339'); }
    };

    it('the row says the person holds the position and that a later step failed', async () => {
      await h.importUsers({ rows: [{ email: mail('hook-taken') }] });
      const row = { email: mail('hook-after'), positions: position, business_unit: 'EAST' };
      const { id } = (await h.importUsers({ rows: [row] })).rows[0];
      await withHook('afterInsert', duplicate, async () => {
        const { rows, summary } = await h.importUsers({
          mode: 'upsert', rows: [{ ...row, business_unit: 'PLANT' }, { email: mail('hook-new'), positions: position }],
        });
        expect((await h.held(id)).sort()).toEqual([[position, units.east], [position, units.plant]].sort());
        expect(await h.held(rows[1].id)).toEqual([[position, null]]);
        const failed = { position, outcome: 'assigned', cause: 'later_step_failed', code: 'DUPLICATE_RECORD' };
        expect(rows[0].positions).toEqual([{ ...failed, businessUnit: { id: units.plant, code: 'PLANT', name: 'Plant' } }]);
        expect(rows[1].positions).toEqual([failed]);
        for (const r of rows) expect(r.error).toContain('a later step failed');
        expect(summary.positions).toEqual({ assigned: 2, alreadyAssigned: 0, unresolved: 0, refused: 0 });
      });
    });

    it('a refusal that stored nothing is still refused', async () => {
      await withHook('beforeInsert', duplicate, async () => {
        const { rows, summary } = await h.importUsers({ rows: [{ email: mail('hook-before'), positions: position }] });
        expect(rows[0].positions).toEqual([{ position, outcome: 'refused', code: 'DUPLICATE_RECORD' }]);
        expect(summary.positions).toMatchObject({ assigned: 0, refused: 1 });
        expect(await h.held(rows[0].id)).toEqual([]);
      });
    });
  });
});
