// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { mapDataError, resolveThrownHttpError } from '@objectstack/types';
import { checkPrimaryRecord, installWorkObjectHooks } from './hooks.js';

/**
 * The primary record of `sys_task` / `sys_note` (`object_name` + `record_id`):
 * both halves or neither, and only a record the writer can read.
 */

const MEMBER = { userId: 'u_1', organizationId: 'org_1' };

/** A hook ctx whose caller-scoped api reads exactly the `readable` records. */
function ctxFor(readable: Record<string, string[]>, session: Record<string, unknown> | undefined = MEMBER) {
  const reads: Array<{ object: string; id: unknown }> = [];
  return {
    reads,
    ctx: {
      session,
      api: {
        object: (object: string) => ({
          findOne: async ({ where }: { where: { id: unknown } }) => {
            reads.push({ object, id: where.id });
            if (!(object in readable)) throw new Error(`Object '${object}' not found`);
            return readable[object].includes(String(where.id)) ? { id: where.id } : null;
          },
        }),
      },
    },
  };
}

/** The refusal's envelope: the code, and each named field with its code. */
async function refusal(p: Promise<void>) {
  try {
    await p;
  } catch (err: any) {
    // The status both HTTP doors answer (the REST mapping and the dispatcher's).
    const rest = mapDataError(err).status;
    const dispatcher = resolveThrownHttpError(err).status;
    return {
      name: err.name,
      code: err.code,
      status: rest === dispatcher ? rest : `rest ${rest} / dispatcher ${dispatcher}`,
      fields: (err.fields ?? []).map((f: any) => `${f.field}:${f.code}`),
    };
  }
  return null;
}

describe('the primary record — both halves or neither', () => {
  it('a row with neither half is not asked anything', async () => {
    const { ctx, reads } = ctxFor({});
    await expect(checkPrimaryRecord('sys_task', 'beforeInsert', { title: 'x' }, undefined, ctx)).resolves.toBeUndefined();
    expect(reads).toEqual([]);
  });

  it('a create with one half is refused, the empty half named, on both objects', async () => {
    const { ctx } = ctxFor({ account: ['a1'] });
    for (const object of ['sys_task', 'sys_note'] as const) {
      expect(await refusal(checkPrimaryRecord(object, 'beforeInsert', { object_name: 'account' }, undefined, ctx))).toEqual({
        name: 'ValidationError',
        code: 'VALIDATION_FAILED',
        status: 400,
        fields: ['record_id:required'],
      });
      expect(await refusal(checkPrimaryRecord(object, 'beforeInsert', { record_id: 'a1' }, undefined, ctx))).toEqual({
        name: 'ValidationError',
        code: 'VALIDATION_FAILED',
        status: 400,
        fields: ['object_name:required'],
      });
    }
  });

  it('a blank half is no half: it is stored as null, and a pair of blanks is no pointer', async () => {
    const { ctx } = ctxFor({});
    const data: Record<string, unknown> = { object_name: '  ', record_id: '' };
    await checkPrimaryRecord('sys_note', 'beforeInsert', data, undefined, ctx);
    expect(data).toEqual({ object_name: null, record_id: null });
    expect(await refusal(checkPrimaryRecord('sys_note', 'beforeInsert', { object_name: 'account', record_id: ' ' }, undefined, ctx)))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:required'] });
  });

  it('an update reads the half it leaves out from the snapshot: clearing one half alone is refused, clearing both is not', async () => {
    const { ctx } = ctxFor({ account: ['a1'] });
    const previous = { object_name: 'account', record_id: 'a1' };
    expect(await refusal(checkPrimaryRecord('sys_task', 'beforeUpdate', { record_id: null }, previous, ctx)))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:required'] });
    await expect(checkPrimaryRecord('sys_task', 'beforeUpdate', { object_name: null, record_id: null }, previous, ctx)).resolves.toBeUndefined();
  });

  it('a predicate update (no snapshot) that writes one half is refused, the other half named', async () => {
    const { ctx } = ctxFor({ account: ['a1'] });
    expect(await refusal(checkPrimaryRecord('sys_task', 'beforeUpdate', { record_id: 'a1' }, undefined, ctx)))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['object_name:required'] });
  });

  it("a seed's first pass, which defers the id half by leaving its key out, is let through; a system write that blanks it is not", async () => {
    const seed = { isSystem: true, skipTriggers: true };
    const { ctx } = ctxFor({}, seed);
    await expect(checkPrimaryRecord('sys_task', 'beforeInsert', { title: 't', object_name: 'account' }, undefined, ctx)).resolves.toBeUndefined();
    // …and on its update of a row an earlier load landed with no pointer.
    await expect(checkPrimaryRecord('sys_task', 'beforeUpdate', { title: 't', object_name: 'account' }, { title: 't', object_name: null, record_id: null }, ctx)).resolves.toBeUndefined();
    expect(await refusal(checkPrimaryRecord('sys_task', 'beforeUpdate', { object_name: 'account', record_id: null }, { object_name: null, record_id: null }, ctx)))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:required'] });
    expect(await refusal(checkPrimaryRecord('sys_task', 'beforeInsert', { object_name: 'account', record_id: null }, undefined, ctx)))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:required'] });
    // An API write leaving the key out is not a seed deferral.
    const member = ctxFor({}).ctx;
    expect(await refusal(checkPrimaryRecord('sys_task', 'beforeInsert', { object_name: 'account' }, undefined, member)))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:required'] });
    expect(await refusal(checkPrimaryRecord('sys_task', 'beforeUpdate', { object_name: 'account' }, { object_name: null, record_id: null }, member)))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:required'] });
  });
});

describe('the primary record — only a record the writer can read', () => {
  it("is asked with the writer's caller-scoped read, by id, in the named object", async () => {
    const { ctx, reads } = ctxFor({ account: ['a1'] });
    await expect(checkPrimaryRecord('sys_task', 'beforeInsert', { object_name: 'account', record_id: 'a1' }, undefined, ctx)).resolves.toBeUndefined();
    expect(reads).toEqual([{ object: 'account', id: 'a1' }]);
  });

  it('a record the writer cannot read, a missing record and an unknown object are one refusal, at record_id', async () => {
    const { ctx } = ctxFor({ account: ['a1'] });
    for (const data of [
      { object_name: 'account', record_id: 'a_hidden' },
      { object_name: 'no_such_object', record_id: 'a1' },
    ]) {
      expect(await refusal(checkPrimaryRecord('sys_note', 'beforeInsert', { ...data }, undefined, ctx))).toEqual({
        name: 'ValidationError',
        code: 'VALIDATION_FAILED',
        status: 400,
        fields: ['record_id:reference_not_found'],
      });
    }
  });

  it('a write that does not change the pointer is not asked again: a deleted record leaves the pointer, and the task stays editable', async () => {
    const { ctx, reads } = ctxFor({ account: [] });
    const previous = { object_name: 'account', record_id: 'a_deleted' };
    await expect(checkPrimaryRecord('sys_task', 'beforeUpdate', { title: 'renamed' }, previous, ctx)).resolves.toBeUndefined();
    await expect(checkPrimaryRecord('sys_task', 'beforeUpdate', { object_name: 'account', record_id: 'a_deleted' }, previous, ctx)).resolves.toBeUndefined();
    expect(reads).toEqual([]);
    expect(await refusal(checkPrimaryRecord('sys_task', 'beforeUpdate', { record_id: 'a_other' }, previous, ctx)))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:reference_not_found'] });
  });

  it('a system write and a context-less call are not asked the read question', async () => {
    for (const session of [{ isSystem: true }, undefined]) {
      const { ctx, reads } = ctxFor({}, session);
      if (!session) delete (ctx as { session?: unknown }).session;
      await expect(checkPrimaryRecord('sys_task', 'beforeInsert', { object_name: 'account', record_id: 'a1' }, undefined, ctx)).resolves.toBeUndefined();
      expect(reads).toEqual([]);
    }
  });

  it('a writer with no hook api is refused, not admitted', async () => {
    expect(await refusal(checkPrimaryRecord('sys_task', 'beforeInsert', { object_name: 'account', record_id: 'a1' }, undefined, { session: MEMBER })))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:reference_not_found'] });
  });
});

// [#40895] The offboarding hand-over moves a task or note by writing ONE user
// field (`owner_id` or `assignee_id`) under the administrator's context. The
// pointer is not re-asked on that write, so a pointer the new holder cannot
// read neither refuses the row nor is cleared: it stays as it is, granting
// nothing on the record it names, as after a hand edit of the assignee.
describe('the primary record — a work hand-over leaves it as it is', () => {
  it('a write of the owner or assignee alone is not asked the read question, and does not touch the pair', async () => {
    const { ctx, reads } = ctxFor({ account: [] });
    const previous = { object_name: 'account', record_id: 'a_private', owner_id: 'u_gone', assignee_id: 'u_gone' };
    for (const [object, field] of [['sys_task', 'owner_id'], ['sys_task', 'assignee_id'], ['sys_note', 'owner_id']] as const) {
      const data: Record<string, unknown> = { [field]: 'u_next' };
      await expect(checkPrimaryRecord(object, 'beforeUpdate', data, previous, ctx)).resolves.toBeUndefined();
      expect(data).toEqual({ [field]: 'u_next' });
    }
    expect(reads).toEqual([]);
  });
});

describe('installWorkObjectHooks — the primary-record check', () => {
  it('runs on every row of a write, on sys_task and sys_note, reading the snapshot from ctx.previous', async () => {
    const hooks: Array<{ event: string; object?: string; handler: (ctx: any) => Promise<void> | void }> = [];
    installWorkObjectHooks({ registerHook: (event, handler, options) => hooks.push({ event, object: options?.object, handler }) }, 'pkg.work');
    const fire = async (event: string, object: string, ctx: any) => {
      for (const h of hooks) if (h.event === event && h.object === object) await h.handler(ctx);
    };
    const { ctx } = ctxFor({ account: ['a1'] });
    expect(await refusal(fire('beforeInsert', 'sys_note', { ...ctx, input: { data: [{ object_name: 'account', record_id: 'a1' }, { object_name: 'account' }] } })))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:required'] });
    expect(await refusal(fire('beforeUpdate', 'sys_task', { ...ctx, input: { id: 't1', data: { record_id: null } }, previous: { object_name: 'account', record_id: 'a1' } })))
      .toMatchObject({ code: 'VALIDATION_FAILED', status: 400, fields: ['record_id:required'] });
  });
});
