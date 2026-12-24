// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A delete empties the `set_null` links that point at the record (#12597,
 * ruling record 8033782226). That clear is the engine's own write, and the
 * exemption it gets belongs to it alone:
 *
 *  - the clear itself, on a record the person may only read or not even see;
 *  - the one lookup, at the value the engine wrote: a field that stands beside
 *    it is the person's write;
 *  - no write made while the clear runs: what a hook writes through `ctx.api`
 *    is an ordinary write of the person, a delegator's ceiling included.
 *
 * The real `SecurityPlugin` middleware over a real `ObjectQL` engine on
 * SQLite, so the verdicts are the ones a delete meets.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PermissionSet } from '@objectstack/spec/security';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RECYCLE_BIN_ENTRY_FIELDS } from '@objectstack/spec/data';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { SecurityPlugin } from './security-plugin.js';
import { fieldsBesideReferentialWrite, isBareReferentialWrite } from './system-write-guard.js';

const ORG = 'org_rcr';
const PERSON = 'u_person';
const AGENT = 'u_agent';
const OTHER = 'u_other';

const object = (name: string, fields: Record<string, unknown> = {}) => ({
  name, label: name, sharingModel: 'private',
  fields: {
    id: { name: 'id', type: 'text', primaryKey: true },
    owner_id: { name: 'owner_id', type: 'text' },
    note: { name: 'note', type: 'text' },
    ...fields,
  },
});
const TARGET = object('rcr_target');
const HOLDER = object('rcr_holder', {
  target: { name: 'target', type: 'lookup', reference: 'rcr_target' },
  targets: { name: 'targets', type: 'lookup', reference: 'rcr_target', multiple: true },
});
const VAULT = object('rcr_vault');
/** A holder whose rule reads a linked record, once the link to the target is there. */
const RULED = {
  ...object('rcr_ruled', {
    target: { name: 'target', type: 'lookup', reference: 'rcr_target' },
    vault: { name: 'vault', type: 'lookup', reference: 'rcr_vault' },
  }),
  validations: [{
    name: 'rcr_open_vault_only', type: 'script', severity: 'error', message: 'The vault is closed.',
    condition: "record.target != null && record.vault.note == 'closed'",
  }],
};
/** The bin, declared as `@objectstack/platform-objects` declares it. */
const BIN = {
  name: 'sys_recycle_bin', label: 'Recycle Bin Entry', managedBy: 'engine-owned',
  fields: {
    ...RECYCLE_BIN_ENTRY_FIELDS,
    organization_id: { name: 'organization_id', type: 'lookup', reference: 'sys_organization', deleteBehavior: 'cascade' },
  },
};

const FULL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, viewAllRecords: true, modifyAllRecords: true };
const READ = { allowRead: true, viewAllRecords: true };
const OWN = { allowRead: true, allowCreate: true, allowEdit: true };
const grants = (objects: Record<string, unknown>, name = 'rcr_person') => ({ name, label: name, objects }) as unknown as PermissionSet;

const engines: ObjectQL[] = [];
afterEach(async () => { await Promise.all(engines.splice(0).map((e) => e.destroy())); });

async function boot(sets: PermissionSet[], before?: (engine: ObjectQL) => void, extraObjects: object[] = []) {
  const engine = new ObjectQL({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never });
  engines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never, true,
  );
  await engine.init();
  const objects = [SysOrganization, SysUser, SysMember, SysUserPosition, SysUserPermissionSet, TARGET, HOLDER, VAULT, ...extraObjects] as Array<{ name: string }>;
  for (const o of objects) engine.registry.registerObject(o as never, 'test');
  await engine.syncSchemas();
  const SYSTEM = { isSystem: true };
  await engine.insert('sys_organization', { id: ORG, name: 'Org', slug: 'rcr' }, { context: SYSTEM } as never);
  await engine.insert('sys_user', [PERSON, AGENT, OTHER].map((id) => ({ id, name: id, email: `${id}@rcr.test` })), { context: SYSTEM } as never);
  await engine.insert('sys_member', { user_id: PERSON, organization_id: ORG, role: 'member' }, { context: SYSTEM } as never);
  before?.(engine);
  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? sets.find((s) => s.name === name) : objects.find((o) => o.name === name)),
      list: async () => sets,
    },
  };
  const ctx: any = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ defaultPermissionSets: sets, fallbackPermissionSet: sets[0]!.name });
  await plugin.init(ctx);
  await plugin.start(ctx);

  const attempt = (work: Promise<unknown>) => work.then(() => null, (e: any) => e);
  return {
    engine,
    seed: (name: string, row: Record<string, unknown>) => engine.insert(name, { organization_id: ORG, ...row }, { context: SYSTEM } as never) as Promise<any>,
    row: (name: string, id: string) => engine.findOne(name, { where: { id }, context: SYSTEM } as never) as Promise<any>,
    rows: (name: string) => engine.find(name, { context: SYSTEM } as never) as Promise<any[]>,
    update: (name: string, data: Record<string, unknown>, context: object) => attempt(engine.update(name, data, { context } as never)),
    restore: (entryId: string, context: object) => attempt(engine.restore(entryId, { context } as never)),
    delete: (id: string, context: object) => attempt(engine.delete('rcr_target', { where: { id }, context } as never)),
    /** The holder's own `beforeUpdate` hook, on every update of a holder. */
    onHolder: (write: (ctx: any) => Promise<unknown> | void) =>
      engine.registerHook('beforeUpdate', async (c: any) => { await write(c); }, { object: 'rcr_holder' }),
  };
}

/** The agent's own ceiling: more than the person it acts for holds. */
const AGENT_SET = grants({ rcr_target: FULL, rcr_holder: FULL, rcr_vault: FULL }, 'rcr_agent');
/** Every right on a target of their own, no read of another's, and nothing on a holder. */
const OWN_TARGETS = {
  ...grants({ rcr_target: { ...OWN, allowDelete: true, allowRestoreOwnDeleted: true } }),
  rowLevelSecurity: [{ name: 'own_targets', object: 'rcr_target', operation: 'all', using: 'owner_id = current_user.id' }],
} as unknown as PermissionSet;
const person = { userId: PERSON, tenantId: ORG, positions: [], permissions: [] };
const agent = { userId: AGENT, tenantId: ORG, positions: [], permissions: [AGENT_SET.name], onBehalfOf: { userId: PERSON } };

describe('the clear itself needs no edit right on the holder', () => {
  it.each([
    ['the person may only read the holder', { rcr_target: FULL, rcr_holder: READ }],
    ['the person holds nothing on the holder', { rcr_target: FULL }],
  ])('%s: the link is empty, no other field moved', async (_label, objects) => {
    const h = await boot([grants(objects)]);
    const t = await h.seed('rcr_target', {});
    const holder = await h.seed('rcr_holder', { target: t.id, note: 'kept', owner_id: OTHER });

    expect(await h.update('rcr_holder', { id: holder.id, target: null }, person)).toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(await h.delete(t.id, person)).toBe(null);
    expect(await h.row('rcr_holder', holder.id)).toMatchObject({ target: null, note: 'kept', owner_id: OTHER });
  });

  it('a link that holds several records loses the deleted one, over every record that holds it', async () => {
    const h = await boot([grants({ rcr_target: FULL, rcr_holder: READ })]);
    const [gone, kept] = [await h.seed('rcr_target', {}), await h.seed('rcr_target', {})];
    const holders = [];
    for (let i = 0; i < 3; i += 1) holders.push(await h.seed('rcr_holder', { targets: [gone.id, kept.id], target: gone.id, owner_id: OTHER }));

    expect(await h.delete(gone.id, person)).toBe(null);
    for (const { id } of holders) expect(await h.row('rcr_holder', id)).toMatchObject({ targets: [kept.id], target: null });
  });

  it('an agent acting for a person: the person needs no edit right on the holder either', async () => {
    const h = await boot([grants({ rcr_target: FULL, rcr_holder: READ }), AGENT_SET]);
    const t = await h.seed('rcr_target', {});
    const holder = await h.seed('rcr_holder', { target: t.id, owner_id: OTHER });

    // The premise: the agent may edit the holder, the person it acts for may not.
    expect(await h.update('rcr_holder', { id: holder.id, note: 'x' }, agent)).toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(await h.delete(t.id, agent)).toBe(null);
    expect((await h.row('rcr_holder', holder.id)).target).toBe(null);
  });
});

describe('a link that holds several records, for a person who can read neither the holder nor the other record', () => {
  const several = async () => {
    const h = await boot([OWN_TARGETS], undefined, [BIN]);
    const mine = await h.seed('rcr_target', { owner_id: PERSON });
    const [kept, third] = [await h.seed('rcr_target', { owner_id: OTHER }), await h.seed('rcr_target', { owner_id: OTHER })];
    const holder = await h.seed('rcr_holder', { targets: [mine.id, kept.id], owner_id: OTHER });
    // The premise: of the three targets, the person reads their own.
    expect(await h.engine.find('rcr_target', { context: person } as never)).toMatchObject([{ id: mine.id }]);
    return { h, mine, kept, third, targets: async () => [...(await h.row('rcr_holder', holder.id)).targets].sort() };
  };

  it('the delete passes, and the other record stays linked', async () => {
    const { h, mine, kept, targets } = await several();
    expect(await h.delete(mine.id, person)).toBe(null);
    expect(await targets()).toEqual([kept.id]);
  });

  it('the restore passes, and both records are linked again', async () => {
    const { h, mine, kept, targets } = await several();
    expect(await h.delete(mine.id, person)).toBe(null);
    const [entry] = await h.rows('sys_recycle_bin');
    expect(await h.restore(String(entry.id), person)).toBe(null);
    expect(await targets()).toEqual([mine.id, kept.id].sort());
  });

  it('a record the link did not hold is checked, as on every update', async () => {
    const { h, mine, kept, third, targets } = await several();
    h.onHolder((c) => { c.input.data.targets = [kept.id, third.id]; });
    expect(await h.delete(mine.id, person)).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ code: 'reference_not_found', value: third.id }] });
    expect(await targets()).toEqual([mine.id, kept.id].sort());
  });
});

describe('a write a hook makes during the clearing gains nothing', () => {
  // The holder's hook writes a record of a third object as the person. The
  // same hook runs on an ordinary edit of the holder and inside the clear.
  const both = async (
    objects: Record<string, unknown>,
    write: (api: any, vaultId: string) => Promise<unknown>,
    context: object = person,
  ) => {
    const h = await boot([grants(objects), AGENT_SET]);
    const t = await h.seed('rcr_target', {});
    const holder = await h.seed('rcr_holder', { target: t.id, owner_id: PERSON });
    const vault = await h.seed('rcr_vault', { note: 'as it was', owner_id: PERSON });
    h.onHolder((c) => write(c.api, vault.id));
    const edit = await h.update('rcr_holder', { id: holder.id, note: 'edited' }, context);
    const del = await h.delete(t.id, context);
    return { edit, del, vault: await h.row('rcr_vault', vault.id), vaults: await h.rows('rcr_vault'), kept: !!(await h.row('rcr_target', t.id)) };
  };
  const EDITS_HOLDER = { rcr_target: FULL, rcr_holder: FULL };

  it.each([
    ['the person', person],
    ['an agent acting for the person', agent],
  ])('an update of a record the person may only read is refused to %s, as in an ordinary edit', async (_label, context) => {
    const r = await both({ ...EDITS_HOLDER, rcr_vault: READ }, (api, id) => api.object('rcr_vault').update({ id, note: 'rewritten' }), context);
    for (const refused of [r.edit, r.del]) {
      expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', details: { object: 'rcr_vault', operation: 'update' } });
    }
    expect(r.vault.note).toBe('as it was');
    expect(r.kept).toBe(true);
  });

  it('a record it creates for somebody else is refused, as in an ordinary edit', async () => {
    const r = await both({ ...EDITS_HOLDER, rcr_vault: OWN }, (api) => api.object('rcr_vault').insert({ organization_id: ORG, note: 'new', owner_id: OTHER }));
    for (const refused of [r.edit, r.del]) {
      expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', details: { object: 'rcr_vault', operation: 'insert' } });
    }
    expect(r.vaults).toHaveLength(1);
    expect(r.kept).toBe(true);
  });

  it('a record it creates without an owner is the person\'s', async () => {
    const r = await both({ ...EDITS_HOLDER, rcr_vault: OWN }, (api) => api.object('rcr_vault').insert({ organization_id: ORG, note: 'new' }));
    expect(r.del).toBe(null);
    expect(r.vaults.map((v) => v.owner_id)).toEqual([PERSON, PERSON, PERSON]);
  });

  it('a record it hands to somebody else is refused, as in an ordinary edit', async () => {
    const r = await both({ ...EDITS_HOLDER, rcr_vault: OWN }, (api, id) => api.object('rcr_vault').update({ id, owner_id: OTHER }));
    for (const refused of [r.edit, r.del]) expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', details: { object: 'rcr_vault' } });
    expect(r.vault.owner_id).toBe(PERSON);
  });

  it('its hooks are not told that it is the clear; the holder\'s are', async () => {
    const h = await boot([grants({ ...EDITS_HOLDER, rcr_vault: FULL })]);
    const t = await h.seed('rcr_target', {});
    await h.seed('rcr_holder', { target: t.id, owner_id: PERSON });
    const vault = await h.seed('rcr_vault', { owner_id: PERSON });
    const told: Array<[string, boolean]> = [];
    const listen = (name: string) => (['beforeUpdate', 'afterUpdate'] as const).forEach((event) =>
      h.engine.registerHook(event, async (c: any) => { told.push([name, 'referentialFieldClear' in c]); }, { object: name }));
    listen('rcr_holder');
    listen('rcr_vault');
    h.onHolder((c) => c.api.object('rcr_vault').update({ id: vault.id, note: 'touched' }));

    expect(await h.delete(t.id, person)).toBe(null);
    expect(told).toEqual([['rcr_holder', true], ['rcr_vault', false], ['rcr_vault', false], ['rcr_holder', true]]);
  });
});

describe('a field the holder\'s own hook sets on the clear is the app\'s, as on every update', () => {
  const NOTE_LOCKED = { 'rcr_holder.note': { readable: true, editable: false } };
  const held = async (set: object, note: string) => {
    const h = await boot([{ ...grants({ rcr_target: FULL, rcr_vault: READ }), ...set } as PermissionSet]);
    const t = await h.seed('rcr_target', {});
    const holder = await h.seed('rcr_holder', { target: t.id, note: 'as it was', owner_id: OTHER });
    const vault = await h.seed('rcr_vault', { note: 'as it was', owner_id: OTHER });
    let nested: any;
    h.onHolder(async (c) => {
      c.input.data.note = note;
      nested = await c.api.object('rcr_vault').update({ id: vault.id, note: 'rewritten' }).then(() => null, (e: any) => e);
    });
    const err = await h.delete(t.id, person);
    return { t, err, nested, holder: await h.row('rcr_holder', holder.id), vault: await h.row('rcr_vault', vault.id) };
  };
  const objects = (holder?: object) => grants({ rcr_target: FULL, rcr_vault: READ, ...(holder ? { rcr_holder: holder } : {}) });

  it.each([
    ['holds nothing on the holder', objects()],
    ['may only read the holder', objects(READ)],
    ['may only read the holder, and the field is locked', { ...objects(READ), fields: NOTE_LOCKED }],
  ])('the person %s: the hook\'s field is stored, and the hook\'s own update of another record is the person\'s', async (_label, set) => {
    const r = await held(set, 'by the app');
    expect(r.err).toBe(null);
    expect(r.holder).toMatchObject({ target: null, note: 'by the app' });
    expect(r.nested).toMatchObject({ code: 'PERMISSION_DENIED', details: { object: 'rcr_vault', operation: 'update' } });
    expect(r.vault.note).toBe('as it was');
  });

  it.each([
    ['nothing on the holder', objects()],
    ['read on the holder', objects(READ)],
  ])('a declared `check` judges the row as it is stored, the hook\'s field included (%s)', async (_label, set) => {
    const checked = {
      ...set,
      rowLevelSecurity: [{ name: 'rcr_not_sealed', object: 'rcr_holder', operation: 'update', check: "note != 'sealed'" }],
    };
    expect(await held(checked, 'by the app')).toMatchObject({ err: null, holder: { target: null, note: 'by the app' } });
    const refused = await held(checked, 'sealed');
    expect(refused.err).toMatchObject({ code: 'PERMISSION_DENIED', details: { object: 'rcr_holder' } });
    expect(refused.holder).toMatchObject({ target: refused.t.id, note: 'as it was' });
  });
});

describe('a field that stands beside the link is the person\'s write', () => {
  // A middleware in front of the authorization adds a field to the clear.
  const widened = async (holder: object, fields?: Record<string, unknown>) => {
    const set = { ...grants({ rcr_target: FULL, rcr_holder: holder }), ...(fields ? { fields } : {}) } as PermissionSet;
    const h = await boot([set], (engine) => {
      engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
        if (op.operation === 'update' && op.referentialClear) op.data = { ...op.data, note: 'beside' };
        await next();
      }, { object: 'rcr_holder' });
    });
    const t = await h.seed('rcr_target', {});
    const row = await h.seed('rcr_holder', { target: t.id, note: 'as it was', owner_id: OTHER });
    return { t, err: await h.delete(t.id, person), row: await h.row('rcr_holder', row.id) };
  };

  it('is written for a person who may edit the holder', async () => {
    const r = await widened(FULL);
    expect(r.err).toBe(null);
    expect(r.row).toMatchObject({ target: null, note: 'beside' });
  });

  it('is written though the person may not edit the link, and refused when the person may not edit the field', async () => {
    const locked = (field: string) => ({ [`rcr_holder.${field}`]: { readable: true, editable: false } });
    expect((await widened(FULL, locked('target'))).row).toMatchObject({ target: null, note: 'beside' });
    const r = await widened(FULL, locked('note'));
    expect(r.err).toMatchObject({ code: 'PERMISSION_DENIED', details: { forbiddenFields: ['note'] } });
    expect(r.row).toMatchObject({ target: r.t.id, note: 'as it was' });
  });

  it('is refused to a person who may not', async () => {
    const r = await widened(READ);
    expect(r.err).toMatchObject({ code: 'PERMISSION_DENIED', details: { object: 'rcr_holder', operation: 'update' } });
    expect(r.row).toMatchObject({ target: r.t.id, note: 'as it was' });
  });
});

describe('a restore: a rule that reads a linked record is judged with the rights of the person who restores', () => {
  const restored = async (set: object, note: string | null) => {
    const h = await boot([set as PermissionSet], undefined, [BIN, RULED]);
    const t = await h.seed('rcr_target', {});
    const vault = await h.seed('rcr_vault', { note: 'open', owner_id: OTHER });
    const holder = await h.seed('rcr_ruled', { target: t.id, vault: vault.id, owner_id: OTHER });
    expect(await h.delete(t.id, person)).toBe(null);
    expect((await h.row('rcr_ruled', holder.id)).target).toBe(null);
    await h.engine.update('rcr_vault', { id: vault.id, note }, { context: { isSystem: true } } as never);
    const [entry] = await h.rows('sys_recycle_bin');
    const err = await h.restore(String(entry.id), person);
    return { err, linked: (await h.row('rcr_ruled', holder.id)).target === t.id, back: !!(await h.row('rcr_target', t.id)) };
  };
  const EVERYTHING = grants({ rcr_target: FULL, rcr_ruled: FULL, rcr_vault: FULL });
  const READS_VAULT = grants({ rcr_target: FULL, rcr_vault: READ });
  const NEITHER = grants({ rcr_target: FULL });

  it.each([
    ['every right', EVERYTHING, 'open'],
    ['every right, the field the rule reads is empty', EVERYTHING, null],
    ['read on the linked record, nothing on the holder', READS_VAULT, 'open'],
  ])('%s: the record and its link are back', async (_label, set, note) => {
    expect(await restored(set, note)).toEqual({ err: null, linked: true, back: true });
  });

  it.each([
    ['every right', EVERYTHING],
    ['read on the linked record, nothing on the holder', READS_VAULT],
  ])('%s: the rule refuses what it is written to refuse', async (_label, set) => {
    expect(await restored(set, 'closed')).toMatchObject({
      err: { code: 'VALIDATION_FAILED', message: 'The vault is closed.' }, linked: false, back: false,
    });
  });

  it.each([
    ['nothing on the linked record', NEITHER],
    ['read on the linked record without the field', { ...READS_VAULT, fields: { 'rcr_vault.note': { readable: false, editable: false } } }],
  ])('%s: the rule has no verdict, and the restore is refused with one answer', async (_label, set) => {
    const answers = [];
    for (const note of ['open', 'closed', null]) {
      const { err, linked, back } = await restored(set, note);
      expect(err).toMatchObject({ code: 'VALIDATION_FAILED' });
      answers.push({ message: err.message, fields: err.fields, linked, back });
    }
    expect(answers[0]).toMatchObject({ linked: false, back: false });
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
  });
});

describe('what counts as the engine\'s referential write', () => {
  const mark = { kind: 'clear', id: 'h1', field: 'target', value: null } as const;
  it.each([
    ['the lookup alone', 'update', { id: 'h1', target: null }, {}],
    ['the lookup alone, addressed elsewhere', 'update', { target: null }, {}],
    ['a field beside it', 'update', { id: 'h1', target: null, note: 'x' }, { note: 'x' }],
    ['the lookup at another value', 'update', { id: 'h1', target: 't2' }, undefined],
    ['another row', 'update', { id: 'h2', target: null }, undefined],
    ['another field', 'update', { id: 'h1', note: null }, undefined],
    ['several rows', 'update', [{ id: 'h1', target: null }], undefined],
    ['an insert', 'insert', { id: 'h1', target: null }, undefined],
    ['a delete', 'delete', { id: 'h1', target: null }, undefined],
  ])('%s', (_label, operation, data, beside) => {
    expect(fieldsBesideReferentialWrite(operation, mark, data)).toEqual(beside);
    expect(isBareReferentialWrite(operation, mark, data)).toBe(beside !== undefined && Object.keys(beside).length === 0);
    expect(fieldsBesideReferentialWrite(operation, undefined, data)).toBe(undefined);
  });
});
