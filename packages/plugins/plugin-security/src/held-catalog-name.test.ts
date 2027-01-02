// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A new position or permission set starts with no holders: the metadata door
 * refuses to create one under a name stored assignments still carry
 * (`held-catalog-name.ts` counts, `protocol-held-name.ts` in
 * `@objectstack/metadata-protocol` refuses).
 *
 * The engine, the registry, the store and the protocol are the real ones, over
 * an in-memory SQLite database; the two readers are bound as
 * `SecurityPlugin.start()` binds them.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { bindCatalogNameHolderReaders, bindSecurityCatalogReader, createSecurityCatalogReader } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  SysMetadataAuditObject,
  SysMetadataCommitObject,
  SysMetadataHistoryObject,
  SysMetadataObject,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';
import { SysInvitation, SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { bindHeldCatalogNameReaders } from './held-catalog-name.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';

const PKG = 'app.sales';
/** A second package of PKG's namespace, and one of another namespace. */
const SIBLING = 'app.sales_extra';
const FOREIGN = 'app.support';
/** An installed code package that ships a position. */
const CODE_PKG = 'com.example.crm';
const SHIPPED = 'crm_rep';
const NAME = 'sales_lead';
const SYSTEM = { context: { isSystem: true } } as const;

let warnings: string[] = [];
const logger = { warn: (message: string) => { warnings.push(message); } };

async function boot() {
  const engine = new ObjectQL();
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never,
    true,
  );
  for (const o of [
    SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject,
    SysUserPosition, SysUserPermissionSet, SysInvitation, SysUser, SysMember, SysOrganization,
  ]) engine.registry.registerObject(o as never, 'test-package');
  await engine.init();
  await engine.syncSchemas();
  engine.registerApp({ id: CODE_PKG, name: 'example_crm', version: '1.0.0', namespace: 'crm', positions: [{ name: SHIPPED, label: 'Rep' }] });
  for (const [id, namespace, dependencies] of [[PKG, 'sales'], [SIBLING, 'sales', { [PKG]: '*' }], [FOREIGN, 'support']] as const) {
    engine.registry.installPackage({ id, name: id, version: '1.0.0', namespace, ...(dependencies ? { dependencies } : {}) } as never, 'authored');
  }
  const metadata = { get: () => undefined, list: () => [] };
  const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map<string, unknown>([['metadata', metadata]]));
  await protocol.loadMetaFromDb();
  bindSecurityCatalogReader(engine, createSecurityCatalogReader({ registry: engine.registry as never, metadata }));
  expect(bindHeldCatalogNameReaders(engine as never, protocol, logger)).toBe(true);
  return { engine, protocol };
}

let engine: ObjectQL;
let protocol: ObjectStackProtocolImplementation;
let seq = 0;

const assign = (organization_id: string, position = NAME) => engine.insert(
  'sys_user_position', { id: `usp_${++seq}`, user_id: `u_${seq}`, position, organization_id }, SYSTEM as never,
);
const grant = (permission_set_package: string | null) => engine.insert(
  'sys_user_permission_set', { id: `ups_${++seq}`, user_id: `u_${seq}`, permission_set: NAME, organization_id: 'org_a', permission_set_package }, SYSTEM as never,
);
const save = (type: 'position' | 'permission', name = NAME, extra: Record<string, unknown> = {}) => protocol.saveMetaItem({
  type, name, packageId: PKG, mode: 'publish',
  item: { name, label: 'Sales lead', ...(type === 'permission' ? { objects: {} } : {}) }, ...extra,
} as never);
const HELD = { code: 'RESOURCE_CONFLICT', status: 409 };
const storedRows = (name = NAME) => engine.find('sys_metadata', { where: { name }, context: SYSTEM.context } as never);

beforeEach(async () => { warnings = []; ({ engine, protocol } = await boot()); });

describe('a new position starts with no holders', () => {
  it('a publish-mode save of a held name is refused, counting every organization, and writes nothing', async () => {
    await assign('org_a');
    await assign('org_b');
    await expect(save('position')).rejects.toMatchObject({ ...HELD, message: expect.stringContaining(': assignments still name it (sys_user_position). Remove those assignments first') });
    expect(await storedRows()).toHaveLength(0);
  });

  it('the number is told to a writer whose own read reaches every row', async () => {
    await assign('org_a');
    await assign('org_b');
    await invite();
    await expect(save('position', NAME, { actor: 'u_admin' })).rejects.toMatchObject({
      ...HELD, message: expect.stringMatching(/: 2 assignments still name it .*, and 1 pending invitation assigns it .* Remove those assignments and cancel that invitation first/),
    });
  });

  it('a writer whose own read reaches some of the rows, or fails, is told no number', async () => {
    await assign('org_a');
    await assign('org_b');
    const { aggregate } = engine;
    const own = (answer: () => unknown) => {
      engine.aggregate = ((object: string, query: unknown, options: { context?: { isSystem?: boolean } }) =>
        (options.context?.isSystem ? aggregate.call(engine, object, query as never, options as never) : answer())) as never;
    };
    const opaque = { ...HELD, message: expect.stringContaining(': assignments still name it (sys_user_position)') };
    own(async () => [{ held: 1 }]);
    await expect(save('position', NAME, { actor: 'u_admin' })).rejects.toMatchObject(opaque);
    own(async () => { throw new Error('store down'); });
    await expect(save('position', NAME, { actor: 'u_admin' })).rejects.toMatchObject(opaque);
    expect(warnings).toEqual([expect.stringContaining("'sys_user_position' rows the writer may see")]);
  });

  it('a protocol that reads another engine than the one bound is said at boot', () => {
    expect(bindHeldCatalogNameReaders(engine as never, { engine: {} }, logger)).toBe(false);
    expect(warnings).toEqual([expect.stringContaining('is NOT refused')]);
  });

  it('the metadata door shows the engine it reads, which the boot check compares', () => {
    expect((protocol as unknown as { engine?: unknown }).engine).toBe(engine);
    expect(bindHeldCatalogNameReaders(engine as never, protocol, logger)).toBe(true);
    expect(warnings).toEqual([]);
  });

  it('the save passes once the assignments are removed', async () => {
    const row = await assign('org_a') as { id: string };
    await expect(save('position')).rejects.toMatchObject(HELD);
    await engine.delete('sys_user_position', { where: { id: row.id }, ...SYSTEM } as never);
    await save('position');
    expect(await storedRows()).toHaveLength(1);
  });

  it('a name nobody holds is created, and an existing position with holders is edited', async () => {
    await assign('org_a', 'another_position');
    await save('position');
    await assign('org_a');
    await save('position', NAME, { item: { name: NAME, label: 'Renamed label' } });
  });

  it('a draft is stored, its verdict states the refusal, and publishing it is refused', async () => {
    await assign('org_a');
    await save('position', NAME, { mode: 'draft' });
    const { refusals } = await protocol.draftPublishJudgement({ type: 'position', name: NAME, packageId: PKG });
    expect(refusals).toEqual([expect.objectContaining({ rule: 'RESOURCE_CONFLICT', path: 'name', severity: 'error', message: expect.stringContaining('assignments still name it') })]);
    await expect(protocol.publishMetaItem({ type: 'position', name: NAME, packageId: PKG } as never)).rejects.toMatchObject(HELD);
    const states = (await storedRows() as Array<{ state: string }>).map((r) => r.state);
    expect(states).toEqual(['draft']);
  });

  it('the draft of an edit to a held position carries no refusal', async () => {
    await save('position');
    await assign('org_a');
    await save('position', NAME, { mode: 'draft', item: { name: NAME, label: 'Edited' } });
    expect((await protocol.draftPublishJudgement({ type: 'position', name: NAME, packageId: PKG })).refusals).toEqual([]);
    await protocol.publishMetaItem({ type: 'position', name: NAME, packageId: PKG } as never);
  });

  it('a package publish carrying the position is refused and publishes nothing', async () => {
    await assign('org_a');
    await save('position', NAME, { mode: 'draft' });
    await save('position', 'sales_clerk', { mode: 'draft' });
    const answer = await protocol.publishPackageDrafts({ packageId: PKG } as never);
    expect(answer).toMatchObject({ success: false, publishedCount: 0 });
    expect(answer.failed).toContainEqual(expect.objectContaining({ name: NAME, code: 'RESOURCE_CONFLICT' }));
    for (const name of [NAME, 'sales_clerk']) {
      expect((await storedRows(name) as Array<{ state: string }>).map((r) => r.state)).toEqual(['draft']);
    }
  });

  const invite = (over: Record<string, unknown> = {}) => engine.insert('sys_invitation', {
    id: `inv_${++seq}`, email: `i${seq}@example.com`, organization_id: 'org_a', inviter_id: 'u_admin', status: 'pending',
    expires_at: new Date(Date.now() + 86_400_000).toISOString(), business_unit_id: 'bu_1', positions: [NAME], ...over,
  }, SYSTEM as never);

  it('a live invitation into the position refuses the create, told apart from the holders', async () => {
    await invite();
    await expect(save('position')).rejects.toMatchObject({
      ...HELD, message: expect.stringMatching(/: pending invitations assign it on acceptance\. Cancel those invitations first/),
    });
    await assign('org_a');
    await expect(save('position')).rejects.toMatchObject({
      ...HELD, message: expect.stringMatching(/assignments still name it .*, and pending invitations assign it .* Remove those assignments and cancel those invitations first/),
    });
  });

  it('so does one that names no business unit', async () => {
    await invite({ business_unit_id: null });
    await expect(save('position')).rejects.toMatchObject({
      ...HELD, message: expect.stringMatching(/: pending invitations assign it on acceptance\./),
    });
  });

  it.each([
    ['canceled', { status: 'canceled' }],
    ['expired', { expires_at: new Date(Date.now() - 1000).toISOString() }],
    ['into another position', { positions: ['another_position'] }],
  ])('an invitation that is %s refuses nothing', async (_label, over) => {
    await invite(over);
    await save('position');
  });

  it.each(['position', 'permission'] as const)('a rollback that brings a deleted %s back is refused while its name is held, and passes after', async (type) => {
    await save(type);
    await protocol.deleteMetaItem({ type, name: NAME, packageId: PKG } as never);
    // The rollback names no package, so the set comes back loose: a grant with no package is the one that would read it.
    const row = await (type === 'position' ? assign('org_a') : grant(null)) as { id: string };
    const rollback = () => protocol.rollbackMetaItem({ type, name: NAME, toVersion: 1, actor: 'u_admin' } as never);
    await expect(rollback()).rejects.toMatchObject({ ...HELD, message: expect.stringContaining('1 assignment still names it') });
    expect(await storedRows()).toHaveLength(0);
    await engine.delete(type === 'position' ? 'sys_user_position' : 'sys_user_permission_set', { where: { id: row.id }, ...SYSTEM } as never);
    await rollback();
    expect(await storedRows()).toHaveLength(1);
  });

  it('a rollback of a position that is still published is an edit, whoever holds it', async () => {
    await save('position');
    await save('position', NAME, { item: { name: NAME, label: 'Second' } });
    await assign('org_a');
    await protocol.rollbackMetaItem({ type: 'position', name: NAME, toVersion: 1 } as never);
  });

  it('reverting a commit that would bring a deleted position back reports the refusal and restores nothing', async () => {
    await save('position');
    await save('position', NAME, { mode: 'draft', item: { name: NAME, label: 'Second' } });
    const published = await protocol.publishPackageDrafts({ packageId: PKG } as never) as { commitId?: string };
    await protocol.deleteMetaItem({ type: 'position', name: NAME, packageId: PKG } as never);
    await assign('org_a');
    const answer = await protocol.revertCommit({ commitId: published.commitId } as never) as { failed?: unknown[] };
    expect(answer.failed).toEqual([expect.objectContaining({ name: NAME, error: expect.stringContaining('assignments still name it') })]);
    expect(await storedRows()).toHaveLength(0);
  });

  it.each([
    [undefined, 1, { success: false, failed: [expect.objectContaining({ name: NAME, error: expect.stringContaining('Send the request again') })] }, 0, true],
    // Kept needs no restore: the judge is not asked a second time, so a name that is still held refuses nothing of it.
    ['keep', 1, { success: true, kept: [{ type: 'position', name: NAME, change: 'deleted' }] }, 0, false],
    ['replace', 1, { success: true, replaced: [{ type: 'position', name: NAME, change: 'deleted' }] }, 1, true],
    ['keep', Infinity, { success: true, failedCount: 0, failed: [], kept: [{ type: 'position', name: NAME, change: 'deleted' }] }, 0, false],
    ['replace', Infinity, { success: false, failed: [expect.objectContaining({ name: NAME, code: 'RESOURCE_CONFLICT' })] }, 0, true],
  ] as const)('a name held when a revert compares, answered %s and held for %s ask(s): freed by the item\'s turn, the item is the finding it was', async (laterEdits, heldFor, answer, rows, again) => {
    await save('position');
    await save('position', NAME, { mode: 'draft', item: { name: NAME, label: 'Second' } });
    const published = await protocol.publishPackageDrafts({ packageId: PKG } as never) as { commitId?: string };
    await protocol.deleteMetaItem({ type: 'position', name: NAME, packageId: PKG } as never);
    let asked = 0;
    const holders = async () => ({ count: asked++ < heldFor ? 1 : 0, object: 'sys_user_position' });
    bindCatalogNameHolderReaders(engine, { position: holders, permission: holders });
    const reverted = await protocol.revertCommit({ commitId: published.commitId, laterEdits } as never);
    expect(reverted).toMatchObject(answer);
    // A revert that keeps every item writes nothing and records no revert commit.
    expect([asked > 1, (await storedRows()).length, reverted.revertCommitId === undefined]).toEqual([again, rows, laterEdits === 'keep']);
  });

  it('a write that carries a definition over is not a create', async () => {
    await assign('org_a');
    await save('position', NAME, { carriesDefinitionOver: true });
  });

  it.each([
    ['position', () => assign('org_a')],
    ['permission', () => grant(null)],
  ] as const)('a package move-in carries a held loose %s over', async (type, hold) => {
    const now = new Date().toISOString();
    // A package-less item is a legacy row no door creates any more: seeded, and read by the boot's load.
    await engine.insert('sys_metadata', {
      type, name: NAME, package_id: null, scope: 'platform', state: 'active', version: 1, checksum: null,
      created_at: now, updated_at: now, metadata: JSON.stringify({ name: NAME, label: 'Loose', ...(type === 'permission' ? { objects: {} } : {}) }),
    }, SYSTEM as never);
    await protocol.loadMetaFromDb();
    await hold();
    const answer = await protocol.moveIntoPackage({ targetPackageId: PKG, items: [{ type, name: NAME }] } as never);
    expect(answer).toMatchObject({ outcome: 'moved', refused: [] });
    expect((await storedRows() as Array<{ package_id: string }>).map((r) => r.package_id)).toEqual([PKG]);
  });

  it('the upgrade ceremony writes the definition of a position that already has holders', async () => {
    await assign('org_a');
    await save('position', NAME, { packageId: undefined, packagelessCreateProvenance: 'organization-ownership-ceremony' });
  });

  it('an unmanaged app import is not judged', async () => {
    await assign('org_a');
    await save('position', NAME, { writeFace: 'package-unmanaged-import' });
  });

  it('a reader that cannot read fails the write instead of reading as unheld', async () => {
    const down = async () => { throw new Error('store down'); };
    bindCatalogNameHolderReaders(engine, { position: down, permission: down });
    await expect(save('position')).rejects.toThrow('store down');
    expect(await storedRows()).toHaveLength(0);
  });
});

describe('a new permission set starts with no grants', () => {
  it.each([
    ['bound to the package the set lands in', PKG],
    ['bound to no package', null],
    ['bound to a package of the same namespace that holds no such set', SIBLING],
  ])('is refused when a stored grant is %s', async (_label, column) => {
    await grant(column);
    await expect(save('permission')).rejects.toMatchObject({ ...HELD, message: expect.stringContaining('assignments still name it (sys_user_permission_set') });
    expect(await storedRows()).toHaveLength(0);
  });

  it('is created when the only grant is bound to a package of another namespace', async () => {
    await grant(FOREIGN);
    await save('permission');
  });

  it('is created beside another package\'s set of the name, whose grants stay that set\'s', async () => {
    await save('permission', NAME, { packageId: FOREIGN });
    await grant(FOREIGN);
    await grant(null);
    await save('permission');
  });

  it('is created when only a position names it: a position may be declared before its sets', async () => {
    await save('position', 'sales_clerk', { item: { name: 'sales_clerk', label: 'Clerk', permissionSets: [NAME] } });
    await save('permission');
  });

  it('is edited while it has grants', async () => {
    await save('permission');
    await grant(PKG);
    await save('permission', NAME, { item: { name: NAME, label: 'Edited', objects: {} } });
  });
});

describe('a position or permission set that people hold is not deleted', () => {
  const remove = (type: 'position' | 'permission', extra: Record<string, unknown> = {}) =>
    protocol.deleteMetaItem({ type, name: NAME, packageId: PKG, ...extra } as never);
  const refused = (message: string) => ({ ...HELD, message: expect.stringContaining(message) });

  it.each([
    ['position', () => assign('org_b')],
    ['permission', () => grant(PKG)],
  ] as const)('the delete of a held %s is refused, points to deactivation, and passes once nothing holds it', async (type, hold) => {
    await save(type);
    const row = await hold() as { id: string };
    await expect(remove(type)).rejects.toMatchObject(refused('assignments still name it'));
    await expect(remove(type, { actor: 'u_admin' })).rejects.toMatchObject(refused('Remove that assignment first, or deactivate the'));
    expect(await storedRows()).toHaveLength(1);
    await engine.delete(type === 'position' ? 'sys_user_position' : 'sys_user_permission_set', { where: { id: row.id }, ...SYSTEM } as never);
    await remove(type);
    expect(await storedRows()).toHaveLength(0);
  });

  it('a live invitation into the position holds it', async () => {
    await save('position');
    await engine.insert('sys_invitation', {
      id: 'inv_delete', email: 'd@example.com', organization_id: 'org_a', inviter_id: 'u_admin', status: 'pending',
      expires_at: new Date(Date.now() + 86_400_000).toISOString(), business_unit_id: 'bu_1', positions: [NAME],
    }, SYSTEM as never);
    await expect(remove('position')).rejects.toMatchObject(refused('Cancel those invitations first'));
  });

  describe('its rename stands', () => {
    const NEW = 'field_rep';
    const invite = () => engine.insert('sys_invitation', {
      id: 'inv_rename', email: 'r@example.com', organization_id: 'org_a', inviter_id: 'u_admin', status: 'pending',
      expires_at: new Date(Date.now() + 86_400_000).toISOString(), business_unit_id: 'bu_1', positions: [NAME],
    }, SYSTEM as never);
    const rename = (packageId = PKG) =>
      save('position', NEW, { packageId, item: { name: NEW, label: 'New', renamedFrom: [NAME] } });

    it('the delete passes and announces the renamed position, which takes the holders', async () => {
      await save('position');
      await assign('org_a');
      await expect(remove('position')).rejects.toMatchObject(refused('To rename it, first publish the new position'));
      await rename();
      const announced: string[] = [];
      protocol.onMetaItemPublished((event) => { announced.push(event.name); });
      await remove('position');
      expect(announced).toEqual([NEW]);
    });

    it.each<[string, () => Promise<unknown>, string]>([
      ['a person who holds both', () => engine.insert('sys_user_position', { id: 'usp_both', user_id: `u_${seq}`, position: NEW, organization_id: 'org_a' }, SYSTEM as never), PKG],
      ['a pending invitation', invite, PKG],
      ['a rename another package declares', async () => undefined, SIBLING],
    ])('%s would be left behind: still refused, naming the rename', async (_title, leave, packageId) => {
      await save('position');
      await assign('org_a');
      await rename(packageId);
      await leave();
      await expect(remove('position')).rejects.toMatchObject(refused(`Its rename to "${NEW}" would not take all of them along.`));
    });
  });

  it('a permission set a position hands out is refused, naming the position', async () => {
    await save('permission');
    await save('position', 'sales_clerk', { item: { name: 'sales_clerk', label: 'Clerk', permissionSets: [NAME] } });
    await expect(remove('permission')).rejects.toMatchObject(refused(': the position "sales_clerk" hands it out. Take it out of that position first'));
    await save('position', 'sales_clerk', { item: { name: 'sales_clerk', label: 'Clerk', permissionSets: [] } });
    await remove('permission');
  });

  it('another package\'s set of the name keeps its own grants and positions out of the count', async () => {
    await save('permission');
    await save('permission', NAME, { packageId: FOREIGN });
    await grant(FOREIGN);
    await save('position', 'support_clerk', { packageId: FOREIGN, item: { name: 'support_clerk', label: 'Clerk', permissionSets: [NAME] } });
    await remove('permission');
    await expect(remove('permission', { packageId: FOREIGN })).rejects.toMatchObject(refused('assignments still name it'));
  });

  it('discarding a draft of a held position is not a delete', async () => {
    await save('position');
    await assign('org_a');
    await save('position', NAME, { mode: 'draft', item: { name: NAME, label: 'Draft' } });
    await remove('position', { state: 'draft' });
    expect((await storedRows() as Array<{ state: string }>).map((r) => r.state)).toEqual(['active']);
  });

  it('reverting the commit that created a held position reports the refusal and keeps it', async () => {
    await save('position', NAME, { mode: 'draft' });
    const published = await protocol.publishPackageDrafts({ packageId: PKG } as never) as { commitId?: string };
    await assign('org_a');
    const answer = await protocol.revertCommit({ commitId: published.commitId } as never) as { failed?: unknown[] };
    expect(answer.failed).toEqual([expect.objectContaining({ name: NAME, code: 'RESOURCE_CONFLICT', error: expect.stringContaining('Cannot delete the position') })]);
    expect(await storedRows()).toHaveLength(1);
  });

  it('[#47784] reverting the commit that created a permission set and the position that hands it out removes both', async () => {
    // The walk goes backwards, so the set is asked first, while the position still names it.
    await save('position', 'sales_clerk', { mode: 'draft', item: { name: 'sales_clerk', label: 'Clerk', permissionSets: [NAME] } });
    await save('permission', NAME, { mode: 'draft' });
    const published = await protocol.publishPackageDrafts({ packageId: PKG } as never) as { commitId?: string; published: Array<{ name: string }> };
    expect(published.published.map(({ name }) => name)).toEqual(['sales_clerk', NAME]);
    expect(await protocol.revertCommit({ commitId: published.commitId } as never)).toMatchObject({ success: true, failed: [] });
    expect([...await storedRows(), ...await storedRows('sales_clerk')]).toHaveLength(0);
  });

  it('uninstalling the package is not judged', async () => {
    await save('position');
    await assign('org_a');
    expect(await protocol.deletePackage({ packageId: PKG } as never)).toMatchObject({ failed: [] });
    expect(await storedRows()).toHaveLength(0);
  });
});
