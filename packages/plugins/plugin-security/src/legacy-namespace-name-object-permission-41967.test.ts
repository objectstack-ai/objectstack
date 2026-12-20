// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0129 D1] An object in the legacy `namespace__name` form is judged by
 * the authorization middleware under its NAME, the identity a permission set
 * grants, ⛔ never under its storage name. The engine resolves such an object
 * to its table (`StorageNameMapping.resolveTableName`: the namespace dropped)
 * before the middleware chain runs, so the operation context arrives carrying
 * `lna_record` for `qa_lna__lna_record`. Before, the middleware asked the
 * member's sets about `lna_record`, which no set names, and a member granted
 * the object by name was refused `PERMISSION_DENIED` on every engine door.
 *
 * The CONTROLS: a member whose sets do not grant the object is still refused
 * on the same doors, and an object whose name is its table answers exactly as
 * before.
 *
 * The same holds for the other grants a set keys by the object's name: a
 * field rule (`fields['<name>.<field>']`) and a row-level policy
 * (`rowLevelSecurity[].object`) apply on the legacy object as they apply on
 * an object whose name is its table, each beside its CONTROL there. So do
 * two rules of the same set read under that name: an explicit entry for the
 * object beats the set's `'*'` entry, and a field edit lock
 * (`fields['<name>.<field>']: { editable: false }`) holds.
 *
 * And the other direction: an entry a set keys by the legacy object's storage
 * name is not read for it. A field edit lock keyed that way does not hold,
 * beside its CONTROL keyed by the registered name.
 *
 * Real stack: `ObjectKernel`, `ObjectQLPlugin` over in-memory better-sqlite3,
 * `PlatformObjectsPlugin`, `SecurityPlugin` and `SharingServicePlugin` — the
 * fixture shape of `controlled-by-parent-legacy-master.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects';
import { SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SecurityPlugin } from './security-plugin.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';

const ORG = 'org_lna';
const READER = 'usr_lna_reader';
const STRANGER = 'usr_lna_stranger';
/** Holds a set that opens every object and keeps one field of each from being read. */
const FIELD_READER = 'usr_lna_field_reader';
/** Holds a set that opens every object and narrows its rows by a row-level policy. */
const POLICY_READER = 'usr_lna_policy_reader';
/** Holds a set whose `'*'` entry opens every write, and whose explicit entry for each of the two objects opens reads only. */
const ENTRY_READER = 'usr_lna_entry_reader';
/** Holds a set that opens every object and keeps one field of each of the two from being edited. */
const LOCK_EDITOR = 'usr_lna_lock_editor';
/** Holds a set that opens every object and keys a field edit lock by the legacy object's STORAGE name. */
const STORAGE_LOCK_EDITOR = 'usr_lna_storage_lock_editor';
const PEOPLE = [READER, STRANGER, FIELD_READER, POLICY_READER, ENTRY_READER, LOCK_EDITOR, STORAGE_LOCK_EDITOR];

/** The legacy `namespace__name` form: its table is `lna_record`, not its name. */
const LEGACY = 'qa_lna__lna_record';
/** The legacy object's storage name, which the engine hands the middleware chain. */
const LEGACY_STORAGE = 'lna_record';
/** The CONTROL: an object whose name is its table. */
const PLAIN = 'qa_lna_plain_record';

/** The one set that grants the two objects, by their names. `member_default` grants neither. */
const GRANT_SET = 'qa_lna_record_access';
/** Every object readable, and the `memo` field of the two objects not, keyed by their names. */
const FIELD_RULE_SET = 'qa_lna_memo_hidden';
/** Every object readable, and the rows of the two objects narrowed to `name == 'tagged'`, keyed by their names. */
const ROW_POLICY_SET = 'qa_lna_tagged_rows';
/** `'*'` opens every write; the explicit entries of the two objects, keyed by their names, open reads only. */
const ENTRY_OVER_WILDCARD_SET = 'qa_lna_entry_over_wildcard';
/** Every object opened by `'*'`, and the `memo` field of the two objects not editable, keyed by their names. */
const EDIT_LOCK_SET = 'qa_lna_memo_locked';
/** Every object opened by `'*'`, and the `memo` field of the legacy object not editable, keyed by its STORAGE name. */
const STORAGE_KEYED_LOCK_SET = 'qa_lna_memo_locked_by_storage_name';

const SYSTEM = { isSystem: true, tenantId: ORG } as const;
const as = (userId: string, permissions: string[]) => ({
  userId, tenantId: ORG, positions: ['user', 'org_member', 'everyone'], permissions, org_user_ids: PEOPLE,
});
const reader = () => as(READER, [GRANT_SET]);
const stranger = () => as(STRANGER, []);
const fieldReader = () => as(FIELD_READER, [FIELD_RULE_SET]);
const policyReader = () => as(POLICY_READER, [ROW_POLICY_SET]);
const entryReader = () => as(ENTRY_READER, [ENTRY_OVER_WILDCARD_SET]);
const lockEditor = () => as(LOCK_EDITOR, [EDIT_LOCK_SET]);
const storageLockEditor = () => as(STORAGE_LOCK_EDITOR, [STORAGE_KEYED_LOCK_SET]);

const recordOf = (name: string) => ({ name, label: name, sharingModel: 'private', fields: {
  name: { name: 'name', type: 'text' },
  memo: { name: 'memo', type: 'text' },
} });
const APP_OBJECTS = [recordOf(LEGACY), recordOf(PLAIN)];

const FULL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const READ_ONLY = { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false };
const permissionSets = [
  ...defaultPermissionSets,
  { name: GRANT_SET, label: 'Record access', objects: { [LEGACY]: FULL, [PLAIN]: FULL } },
  {
    name: FIELD_RULE_SET,
    label: 'Memo hidden',
    objects: { '*': { allowRead: true } },
    fields: { [`${LEGACY}.memo`]: { readable: false }, [`${PLAIN}.memo`]: { readable: false } },
  },
  {
    name: ROW_POLICY_SET,
    label: 'Tagged rows',
    objects: { '*': { allowRead: true } },
    rowLevelSecurity: [LEGACY, PLAIN].map((object) => ({
      name: `tagged_${object === LEGACY ? 'legacy' : 'plain'}`, object, operation: 'select', using: "name == 'tagged'",
    })),
  },
  {
    name: ENTRY_OVER_WILDCARD_SET,
    label: 'Entry over wildcard',
    objects: { '*': FULL, [LEGACY]: READ_ONLY, [PLAIN]: READ_ONLY },
  },
  {
    name: EDIT_LOCK_SET,
    label: 'Memo locked',
    objects: { '*': FULL },
    fields: { [`${LEGACY}.memo`]: { readable: true, editable: false }, [`${PLAIN}.memo`]: { readable: true, editable: false } },
  },
  {
    name: STORAGE_KEYED_LOCK_SET,
    label: 'Memo locked by storage name',
    objects: { '*': FULL },
    fields: { [`${LEGACY_STORAGE}.memo`]: { readable: true, editable: false } },
  },
];

function sqliteDriverPlugin(): Plugin {
  return {
    name: 'test.driver.sqlite',
    type: 'standard',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      ctx.registerService(
        'driver.default',
        new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
      );
    },
  };
}

function appPlugin(): Plugin {
  return {
    name: 'test.lna-app',
    type: 'standard',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    async init(ctx: PluginContext) {
      ctx.getService<{ register(m: unknown): unknown }>('manifest').register({
        id: 'test.lna-app',
        namespace: 'qa_lna',
        version: '1.0.0',
        type: 'plugin',
        name: 'Legacy-named record',
        objects: [SysUser, SysMember, SysOrganization, ...APP_OBJECTS],
      });
    },
  };
}

let kernel: ObjectKernel | undefined;
let ql: ObjectQL;

const sys = (object: string, row: Record<string, unknown>) => ql.insert(object, row, { context: SYSTEM } as never);
const ids = (rows: unknown) => (rows as Array<{ id: string }>).map((row) => row.id).sort();
const DENIED = { code: 'PERMISSION_DENIED', status: 403 };

beforeAll(async () => {
  kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
  await kernel.use(sqliteDriverPlugin());
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(appPlugin());
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new SecurityPlugin({ defaultPermissionSets: permissionSets as never, fallbackPermissionSet: 'member_default' }));
  await kernel.use(new SharingServicePlugin({ registerShareLinkRoutes: false }));
  await kernel.bootstrap();
  ql = kernel.getService<ObjectQL>('objectql');
  await sys('sys_organization', { id: ORG, name: 'Acme', slug: 'acme' });
  for (const userId of PEOPLE) {
    await sys('sys_user', { id: userId, name: userId, email: `${userId}@acme.test`, email_verified: true });
    await sys('sys_member', { user_id: userId, organization_id: ORG, role: 'member' });
  }
  for (const [object, p] of [[LEGACY, 'leg'], [PLAIN, 'pln']] as const) {
    await sys(object, { id: `${p}_own`, name: 'owned by the reader', owner_id: READER, organization_id: ORG });
    await sys(object, { id: `${p}_own_2`, name: 'also owned by the reader', owner_id: READER, organization_id: ORG });
    await sys(object, { id: `${p}_stranger`, name: 'owned by the stranger', owner_id: STRANGER, organization_id: ORG });
    await sys(object, { id: `${p}_memo`, name: 'with a memo', memo: 'stored memo', owner_id: FIELD_READER, organization_id: ORG });
    await sys(object, { id: `${p}_memo_2`, name: 'with another memo', memo: 'stored memo', owner_id: FIELD_READER, organization_id: ORG });
    await sys(object, { id: `${p}_tagged`, name: 'tagged', owner_id: POLICY_READER, organization_id: ORG });
    await sys(object, { id: `${p}_untagged`, name: 'untagged', owner_id: POLICY_READER, organization_id: ORG });
    await sys(object, { id: `${p}_entry`, name: 'held by the entry reader', owner_id: ENTRY_READER, organization_id: ORG });
    await sys(object, { id: `${p}_locked`, name: 'held by the lock editor', memo: 'locked memo', owner_id: LOCK_EDITOR, organization_id: ORG });
  }
  await sys(LEGACY, { id: 'leg_storage_locked', name: 'held by the storage-name lock editor', memo: 'stored memo', owner_id: STORAGE_LOCK_EDITOR, organization_id: ORG });
}, 120_000);

afterAll(async () => {
  if (kernel) await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
}, 30_000);

describe('ADR-0129 D1: a legacy namespace__name object is judged by its own name', () => {
  it('the engine hands the middleware chain the storage name, which is not the object\'s name', () => {
    // The premise the rest of this file stands on: if the engine ever hands
    // the chain the name itself, the cases below no longer exercise the seam.
    expect(ql.getSchema('lna_record')?.name).toBe(LEGACY);
  });

  it('a member granted the legacy object by name reads its own rows: find, findOne, count, aggregate', async () => {
    expect(ids(await ql.find(LEGACY, { context: reader() } as never))).toEqual(['leg_own', 'leg_own_2']);
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_own' }, context: reader() } as never)).toMatchObject({ id: 'leg_own' });
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_stranger' }, context: reader() } as never)).toBeNull();
    expect(await ql.count(LEGACY, { context: reader() } as never)).toBe(2);
    const rows = (await ql.aggregate(LEGACY, {
      groupBy: ['owner_id'],
      aggregations: [{ function: 'count', field: 'id', alias: 'n' }],
    } as never, { context: reader() } as never)) as Array<{ owner_id: string; n: number }>;
    expect(rows.map((r) => [r.owner_id, Number(r.n)])).toEqual([[READER, 2]]);
  });

  it('a member granted the legacy object by name writes it: insert, update, delete', async () => {
    await ql.insert(LEGACY, { id: 'leg_new', name: 'written by the reader', owner_id: READER, organization_id: ORG }, { context: reader() } as never);
    await ql.update(LEGACY, { id: 'leg_new', name: 'renamed by the reader' }, { context: reader() } as never);
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_new' }, context: SYSTEM } as never)).toMatchObject({ name: 'renamed by the reader' });
    await ql.delete(LEGACY, { where: { id: 'leg_new' }, context: reader() } as never);
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_new' }, context: SYSTEM } as never)).toBeNull();
  });

  it('CONTROL: a member whose sets do not grant the legacy object is still refused on every door', async () => {
    await expect(ql.find(LEGACY, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.findOne(LEGACY, { where: { id: 'leg_stranger' }, context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.count(LEGACY, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.aggregate(LEGACY, {
      groupBy: ['owner_id'],
      aggregations: [{ function: 'count', field: 'id', alias: 'n' }],
    } as never, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.insert(LEGACY, { id: 'leg_refused', name: 'x', owner_id: STRANGER, organization_id: ORG }, { context: stranger() } as never))
      .rejects.toMatchObject(DENIED);
    await expect(ql.update(LEGACY, { id: 'leg_stranger', name: 'x' }, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.delete(LEGACY, { where: { id: 'leg_stranger' }, context: stranger() } as never)).rejects.toMatchObject(DENIED);
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_stranger' }, context: SYSTEM } as never)).toMatchObject({ name: 'owned by the stranger' });
  });

  it('CONTROL: an object whose name is its table answers as before, for both members', async () => {
    expect(ids(await ql.find(PLAIN, { context: reader() } as never))).toEqual(['pln_own', 'pln_own_2']);
    expect(await ql.count(PLAIN, { context: reader() } as never)).toBe(2);
    await expect(ql.find(PLAIN, { context: stranger() } as never)).rejects.toMatchObject(DENIED);
  });

  /** `[id, name, memo]` of each row, `memo` read as `null` when it is not served. */
  const memoRows = (rows: unknown) =>
    (rows as Array<{ id: string; name: string; memo?: unknown }>).map((r) => [r.id, r.name, r.memo ?? null]).sort();

  it('a field rule keyed by the registered name applies on a legacy-named object: find and findOne', async () => {
    // The value is stored: what the member is served below is the rule's answer, not an empty column.
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_memo' }, context: SYSTEM } as never)).toMatchObject({ memo: 'stored memo' });
    expect(memoRows(await ql.find(LEGACY, { context: fieldReader() } as never)))
      .toEqual([['leg_memo', 'with a memo', null], ['leg_memo_2', 'with another memo', null]]);
    const one = (await ql.findOne(LEGACY, { where: { id: 'leg_memo' }, context: fieldReader() } as never)) as { id: string; name: string; memo?: unknown };
    expect([one.id, one.name, one.memo ?? null]).toEqual(['leg_memo', 'with a memo', null]);
  });

  it('CONTROL: the same field rule applies on an object whose name is its table', async () => {
    expect(await ql.findOne(PLAIN, { where: { id: 'pln_memo' }, context: SYSTEM } as never)).toMatchObject({ memo: 'stored memo' });
    expect(memoRows(await ql.find(PLAIN, { context: fieldReader() } as never)))
      .toEqual([['pln_memo', 'with a memo', null], ['pln_memo_2', 'with another memo', null]]);
    const one = (await ql.findOne(PLAIN, { where: { id: 'pln_memo' }, context: fieldReader() } as never)) as { id: string; name: string; memo?: unknown };
    expect([one.id, one.name, one.memo ?? null]).toEqual(['pln_memo', 'with a memo', null]);
  });

  it('a row-level policy keyed by the registered name applies on a legacy-named object: find and count', async () => {
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_untagged' }, context: SYSTEM } as never)).toMatchObject({ owner_id: POLICY_READER });
    expect(ids(await ql.find(LEGACY, { context: policyReader() } as never))).toEqual(['leg_tagged']);
    expect(await ql.count(LEGACY, { context: policyReader() } as never)).toBe(1);
  });

  it('CONTROL: the same row-level policy applies on an object whose name is its table', async () => {
    expect(ids(await ql.find(PLAIN, { context: policyReader() } as never))).toEqual(['pln_tagged']);
    expect(await ql.count(PLAIN, { context: policyReader() } as never)).toBe(1);
  });

  /**
   * The explicit entry for an object beats the same set's `'*'` entry: the
   * object is read-only for the holder although `'*'` opens every write. The
   * explicit entry is keyed by the registered name, so it applies only when
   * the object is judged under that name.
   */
  const entryOverWildcard = async (object: string, p: string) => {
    expect(ids(await ql.find(object, { context: entryReader() } as never))).toEqual([`${p}_entry`]);
    await expect(ql.insert(object, { id: `${p}_entry_new`, name: 'x', owner_id: ENTRY_READER, organization_id: ORG }, { context: entryReader() } as never))
      .rejects.toMatchObject(DENIED);
    await expect(ql.update(object, { id: `${p}_entry`, name: 'x' }, { context: entryReader() } as never)).rejects.toMatchObject(DENIED);
    await expect(ql.delete(object, { where: { id: `${p}_entry` }, context: entryReader() } as never)).rejects.toMatchObject(DENIED);
    expect(await ql.findOne(object, { where: { id: `${p}_entry_new` }, context: SYSTEM } as never)).toBeNull();
    expect(await ql.findOne(object, { where: { id: `${p}_entry` }, context: SYSTEM } as never)).toMatchObject({ name: 'held by the entry reader' });
  };

  it('an explicit entry keyed by the registered name beats the wildcard on a legacy-named object', async () => {
    await entryOverWildcard(LEGACY, 'leg');
  });

  it('CONTROL: the explicit entry beats the wildcard on an object whose name is its table', async () => {
    await entryOverWildcard(PLAIN, 'pln');
  });

  /**
   * A field edit lock keyed by the registered name holds: an update or insert
   * naming the locked field is refused and the stored value stays, while an
   * update that leaves the field alone goes through: the object itself is
   * open, by the `'*'` entry, which reads the same under either name.
   */
  const editLockHolds = async (object: string, p: string) => {
    await expect(ql.update(object, { id: `${p}_locked`, memo: 'edited memo' }, { context: lockEditor() } as never))
      .rejects.toMatchObject({ ...DENIED, details: { forbiddenFields: ['memo'] } });
    await expect(ql.insert(object, { id: `${p}_locked_new`, name: 'x', memo: 'new memo', owner_id: LOCK_EDITOR, organization_id: ORG }, { context: lockEditor() } as never))
      .rejects.toMatchObject({ ...DENIED, details: { forbiddenFields: ['memo'] } });
    expect(await ql.findOne(object, { where: { id: `${p}_locked_new` }, context: SYSTEM } as never)).toBeNull();
    await ql.update(object, { id: `${p}_locked`, name: 'renamed by the lock editor' }, { context: lockEditor() } as never);
    expect(await ql.findOne(object, { where: { id: `${p}_locked` }, context: SYSTEM } as never))
      .toMatchObject({ name: 'renamed by the lock editor', memo: 'locked memo' });
  };

  it('a field edit lock keyed by the registered name holds on a legacy-named object', async () => {
    await editLockHolds(LEGACY, 'leg');
  });

  it('CONTROL: the same field edit lock holds on an object whose name is its table', async () => {
    await editLockHolds(PLAIN, 'pln');
  });

  /**
   * The other direction of the same rule: an entry a set keys by the legacy
   * object's STORAGE name is not read for it. Here the entry is a field edit
   * lock, so the holder's write of the field goes through and the stored value
   * changes; the CONTROL is the same lock keyed by the registered name, which
   * holds on the same object.
   */
  it('a field edit lock keyed by the storage name is not read on a legacy-named object; keyed by the registered name it holds', async () => {
    await ql.update(LEGACY, { id: 'leg_storage_locked', memo: 'edited memo' }, { context: storageLockEditor() } as never);
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_storage_locked' }, context: SYSTEM } as never))
      .toMatchObject({ memo: 'edited memo' });
    // CONTROL: keyed by the registered name, the lock holds on the same object.
    await expect(ql.update(LEGACY, { id: 'leg_locked', memo: 'edited memo' }, { context: lockEditor() } as never))
      .rejects.toMatchObject({ ...DENIED, details: { forbiddenFields: ['memo'] } });
    expect(await ql.findOne(LEGACY, { where: { id: 'leg_locked' }, context: SYSTEM } as never)).toMatchObject({ memo: 'locked memo' });
  });
});
