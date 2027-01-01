// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47088] A record restored over HTTP does not name a record that is gone: the
// optional reference comes back empty, the answer names it, and restoring the
// other record afterwards links the two again. On the real SQL store, where a
// multi-valued reference and an entry's snapshot are stored text. With the
// security plugin on, a field the caller may not query is left out of the answer.
// The cases of the rule are in `@objectstack/objectql` `recycle-bin/restore.test.ts`.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
// Pays the first load at collection, never inside a clocked hook or case.
import '@objectstack/objectql';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

const stackDef = defineStack({
  manifest: {
    id: 'com.dogfood.restore-gone-reference', namespace: 'rgr', version: '0.0.0', type: 'app',
    name: 'Restore with a gone reference', description: 'A ticket that names people.',
  },
  objects: [
    ObjectSchema.create({
      name: 'rgr_person', label: 'Person', sharingModel: 'public_read_write',
      fields: { title: Field.text({ label: 'Title', required: true }) },
    } as never),
    ObjectSchema.create({
      name: 'rgr_ticket', label: 'Ticket', sharingModel: 'public_read_write',
      fields: {
        title: Field.text({ label: 'Title', required: true }),
        agent: Field.lookup('rgr_person', { label: 'Agent' } as never),
        watchers: Field.lookup('rgr_person', { label: 'Watchers', multiple: true } as never),
      },
    } as never),
  ],
  permissions: [{
    name: 'rgr_clerk', label: 'Clerk',
    objects: {
      rgr_ticket: { allowRead: true, manageRecycleBin: true },
      rgr_person: { allowRead: true },
    },
    fields: { 'rgr_ticket.agent': { readable: false, editable: false } },
  }],
} as never);

describe('a restore over HTTP of a record that names a record that is gone', () => {
  let stack: VerifyStack;
  let token: string;

  const call = async (method: string, path: string, body?: unknown, as = token) => {
    const res = await stack.apiAs(as, method, path, body);
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) as any };
  };
  const create = async (object: string, data: Record<string, unknown>): Promise<string> => {
    const made = await call('POST', `/data/${object}`, { title: object, ...data });
    expect(made.status, made.text).toBeLessThan(300);
    return (made.json.data?.record ?? made.json.record).id;
  };
  /** Deletes over the door; answers the entry the delete wrote. */
  const remove = async (object: string, id: string): Promise<string> => {
    const gone = await call('DELETE', `/data/${object}/${id}`);
    expect(gone.status, gone.text).toBe(200);
    return (gone.json.data ?? gone.json).recycleBinEntryId;
  };
  const restore = (object: string, entryId: string, as = token) => call('POST', `/data/${object}/recycle-bin/${entryId}/restore`, undefined, as);
  const ticket = async (id: string) => {
    const got = await call('GET', `/data/rgr_ticket/${id}`);
    const { agent, watchers } = got.json.data?.record ?? got.json.record;
    return { agent: agent ?? null, watchers: watchers ?? null };
  };

  beforeAll(async () => {
    stack = await bootStack(stackDef as never, {
      security: new SecurityPlugin(appSecurityPluginOptions(stackDef as never)),
    } as never);
    token = await stack.signIn();
  }, 120_000);

  afterAll(async () => { await stack?.stop(); });

  it('comes back empty and named, and is linked again when the other record is restored', async () => {
    const [p1, p2] = [await create('rgr_person', {}), await create('rgr_person', {})];
    const id = await create('rgr_ticket', { agent: p1, watchers: [p1, p2] });
    const entry = await remove('rgr_ticket', id);
    const personEntry = await remove('rgr_person', p1);

    const back = await restore('rgr_ticket', entry);
    expect(back.status, back.text).toBe(200);
    expect(back.json.data.emptied).toEqual([
      { object: 'rgr_ticket', id, field: 'agent' },
      { object: 'rgr_ticket', id, field: 'watchers' },
    ]);
    expect(await ticket(id)).toEqual({ agent: null, watchers: [p2] });

    const person = await restore('rgr_person', personEntry);
    expect(person.json.data).toMatchObject({ relinked: 2 });
    expect(person.json.data).not.toHaveProperty('emptied');
    expect(await ticket(id)).toEqual({ agent: p1, watchers: [p2, p1] });
  });

  it('is linked again when the other record was deleted first and is restored first', async () => {
    const [p1, p2] = [await create('rgr_person', {}), await create('rgr_person', {})];
    const id = await create('rgr_ticket', { agent: p1, watchers: [p1, p2] });
    const personEntry = await remove('rgr_person', p1);
    expect(await ticket(id)).toEqual({ agent: null, watchers: [p2] });
    const entry = await remove('rgr_ticket', id);

    const person = await restore('rgr_person', personEntry);
    expect(person.status, person.text).toBe(200);
    const back = await restore('rgr_ticket', entry);
    expect(back.status, back.text).toBe(200);
    expect(back.json.data).not.toHaveProperty('emptied');
    expect(await ticket(id)).toEqual({ agent: p1, watchers: [p2, p1] });
  });

  it('comes back empty when the other record was removed for good', async () => {
    const p1 = await create('rgr_person', {});
    const id = await create('rgr_ticket', { agent: p1 });
    const entry = await remove('rgr_ticket', id);
    const purged = await call('DELETE', `/data/rgr_person/recycle-bin/${await remove('rgr_person', p1)}`);
    expect(purged.status, purged.text).toBe(200);

    expect((await restore('rgr_ticket', entry)).json.data.emptied).toEqual([{ object: 'rgr_ticket', id, field: 'agent' }]);
    expect(await ticket(id)).toMatchObject({ agent: null });
  });
  it('leaves out a field the caller may not query, and empties it too', async () => {
    const SYSTEM = { context: { isSystem: true } };
    const email = 'clerk@rgr.test';
    const clerk = await stack.signUp(email);
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    const user = await ql.findOne('sys_user', { where: { email }, ...SYSTEM });
    await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: 'rgr_clerk' }, SYSTEM);

    const p1 = await create('rgr_person', {});
    const id = await create('rgr_ticket', { agent: p1, watchers: [p1] });
    const entry = await remove('rgr_ticket', id);
    await remove('rgr_person', p1);

    const back = await restore('rgr_ticket', entry, clerk);
    expect(back.status, back.text).toBe(200);
    expect(back.json.data.emptied).toEqual([{ object: 'rgr_ticket', id, field: 'watchers' }]);
    expect(back.text).not.toContain('agent');
    expect(await ticket(id)).toEqual({ agent: null, watchers: null });
  });
});
