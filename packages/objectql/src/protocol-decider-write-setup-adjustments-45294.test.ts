// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45294] The save warning `flow-decider-write-ungranted` judges an installed
 * app's permission sets and positions as an administrator changed them in Setup.
 *
 * Over the real protocol and the real `ObjectQL` engine (an in-memory driver),
 * with every change written by Setup's own write (`writePermissionSetAdjustment`,
 * `writePositionAdjustment`), and with the store reads of a save counted.
 *
 * Test-path resolution: the protocol is `@objectstack/metadata-protocol`'s
 * `dist/` and the rule `@objectstack/lint`'s, so a change there is read here
 * after those packages are rebuilt.
 *
 * And the other way round: a change made in Setup answers the approval steps it
 * breaks, with the write that makes it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { createSecurityCatalogReader, positionGrantedSetsByName } from '@objectstack/core';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

const sysMetadataObject: ServiceObject = {
  name: 'sys_metadata', label: 'System Metadata',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const },
    type: { name: 'type', label: 'Type', type: 'text' as const, required: true },
    name: { name: 'name', label: 'Name', type: 'text' as const, required: true },
    organization_id: { name: 'organization_id', label: 'Org', type: 'text' as const },
    package_id: { name: 'package_id', label: 'Package', type: 'text' as const },
    bundle_member: { name: 'bundle_member', label: 'Bundle Member', type: 'text' as const, maxLength: 100 },
    metadata: { name: 'metadata', label: 'Body', type: 'textarea' as const },
    draft_changes: { name: 'draft_changes', label: 'Draft Changes', type: 'textarea' as const },
    checksum: { name: 'checksum', label: 'Checksum', type: 'text' as const, maxLength: 71 },
    state: { name: 'state', label: 'State', type: 'text' as const },
    version: { name: 'version', label: 'Version', type: 'number' as const },
    created_at: { name: 'created_at', label: 'Created', type: 'datetime' as const },
    updated_at: { name: 'updated_at', label: 'Updated', type: 'datetime' as const },
  },
};

function makeMemoryDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => { let s = stores.get(o); if (!s) { s = new Map(); stores.set(o, s); } return s; };
  let nextId = 0;
  const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k === '$and' && Array.isArray(v)) { if (!v.every((w: any) => matchesWhere(row, w))) return false; continue; }
      if (k === '$or' && Array.isArray(v)) { if (!v.some((w: any) => matchesWhere(row, w))) return false; continue; }
      if (k.startsWith('$')) continue;
      const rowVal = row[k];
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) { if (!(v as any).$in.includes(rowVal === undefined ? null : rowVal)) return false; continue; }
      const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
      if ((rowVal === undefined ? null : rowVal) !== (expected === undefined ? null : expected)) return false;
    }
    return true;
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) { const rows = Array.from(storeFor(o).values()).filter((r) => matchesWhere(r, ast?.where)); return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows; },
    async findOne(o: string, ast: any) { for (const r of storeFor(o).values()) if (matchesWhere(r, ast?.where)) return r; return null; },
    async create(o: string, data: Record<string, unknown>) { nextId += 1; const id = (data.id as string) ?? `r_${nextId}`; const row = { ...data, id }; storeFor(o).set(id, row); return row; },
    async update(o: string, id: string, data: Record<string, unknown>) { const s = storeFor(o); const cur = s.get(id); if (!cur) throw new Error(`not found ${o}/${id}`); const u = { ...cur, ...data, id }; s.set(id, u); return u; },
    async upsert(o: string, data: Record<string, unknown>) { const id = data.id as string | undefined; if (id && storeFor(o).has(id)) return this.update(o, id, data); return this.create(o, data); },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) { return (await this.find(o, ast)).length; },
    async bulkCreate(o: string, rows: Record<string, unknown>[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver, stores };
}

const RULE = 'flow-decider-write-ungranted';
const BUYING = 'com.example.buying';
const PAIR = `${BUYING}.custom`;
/** The customer's own package: its flows and sets are saved in Studio. */
const OURS = 'com.example.ours';

const READ = { allowRead: true };
const EDIT = { allowRead: true, allowEdit: true };
const set = (name: string, grant: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  name, label: name, objects: { buy_request: grant }, ...over,
});

/** The app: finance may read a request, the editors may edit it, everybody holds the app's default set. */
const buyingApp = (finance: Record<string, unknown>) => ({
  id: BUYING, name: 'buying', version: '1.0.0', namespace: 'buy', type: 'app',
  objects: [{ name: 'buy_request', label: 'Request', sharingModel: 'private', fields: {
    title: { name: 'title', type: 'text', label: 'Title' }, status: { name: 'status', type: 'text', label: 'Status' },
  } }],
  permissions: [set('buy_member', READ, { isDefault: true }), set('buy_finance_set', finance), set('buy_editor_set', EDIT)],
  positions: [{ name: 'buy_finance', label: 'Finance', permissionSets: ['buy_finance_set'] }],
});

/** Finance approves, then a step sets the status as whoever approved. */
const approval = (over: Record<string, unknown> = {}) => ({
  name: 'our_request_approval', label: 'Request approval', version: 1, status: 'active', type: 'screen', variables: [],
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: {} },
    { id: 'ask', type: 'approval', label: 'Finance approval', config: { approvers: [{ type: 'position', value: 'buy_finance' }] } },
    { id: 'done', type: 'update_record', label: 'Set approved', config: { objectName: 'buy_request', filter: { id: 'x' }, fields: { status: 'approved' } } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'done', label: 'approve' },
    { id: 'e3', source: 'ask', target: 'end', label: 'reject' }, { id: 'e4', source: 'done', target: 'end' },
  ],
  ...over,
});

async function boot(finance: Record<string, unknown> = READ) {
  const engine = new ObjectQL();
  const { driver } = makeMemoryDriver();
  let reads = 0;
  for (const read of ['find', 'findOne']) {
    const own = driver[read].bind(driver);
    driver[read] = (...args: unknown[]) => { reads += 1; return own(...args); };
  }
  engine.registerDriver(driver, true);
  await engine.init();
  engine.registry.registerObject(sysMetadataObject, 'test-package');
  for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any, 'test-package');
  (engine.registry as { logLevel?: string }).logLevel = 'silent';
  engine.registerApp(buyingApp(finance) as any);
  // What the security plugin declares at boot: everybody holds the app's default set.
  engine.registry.registerItem('position', { name: 'everyone', label: 'Everyone', permissionSets: ['buy_member'] } as any, 'name' as any, 'com.example.platform');
  const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
  for (const [id, namespace] of [[PAIR, 'buy_custom'], [OURS, 'our']]) {
    await protocol.installPackage({ manifest: { id, name: namespace, version: '0.1.0', type: 'app', namespace, dependencies: { [BUYING]: '^1' } } });
  }
  /** Setup's write of one difference, pinned to the row it read (`null`: none). */
  const setup = async (
    type: 'permission_extension' | 'position_extension', name: string, item: Record<string, unknown> | null, over: Record<string, unknown> = {},
  ) => {
    let parentVersion: string | null = null;
    try {
      const read = await protocol.getMetaItem({ type, name, packageId: PAIR });
      parentVersion = read?.item && typeof read?.version === 'string' ? read.version : null;
    } catch { /* no row yet */ }
    const write = { name, packageId: PAIR, item, parentVersion, actor: 'usr_admin', ...over };
    return type === 'position_extension' ? protocol.writePositionAdjustment(write) : protocol.writePermissionSetAdjustment(write);
  };
  const changeSet = (name: string, cells: Record<string, unknown> | null, over?: Record<string, unknown>) =>
    setup('permission_extension', name, cells && { extend: name, package: BUYING, basedOn: '1.0.0', ...cells }, over);
  const changePosition = (difference: Record<string, unknown> | null, over?: Record<string, unknown>) =>
    setup('position_extension', 'buy_finance', difference && { extend: 'buy_finance', ...difference }, over);
  /** Save an item of the customer's own package: who the warning names, and what the save read. */
  const save = async (type: 'flow' | 'permission', item: { name: string } & Record<string, unknown>) => {
    const before = reads;
    const saved = await protocol.saveMetaItem({ type, name: item.name, item, packageId: OURS });
    const warned = (saved.advisories ?? []).filter((a: any) => a.rule === RULE);
    return { warned: warned.map((a: any) => /position "([^"]+)"/.exec(a.message)?.[1]), reads: reads - before };
  };
  return { engine, protocol, save, changeSet, changePosition };
}

const savedWritable = process.env.OS_METADATA_WRITABLE;
beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes(); });
afterEach(() => {
  vi.restoreAllMocks();
  if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE; else process.env.OS_METADATA_WRITABLE = savedWritable;
  ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes();
});

describe('saving a flow, after a right was given in Setup', () => {
  it('warns while the app ships the approver without it', async () => {
    const { save } = await boot();
    expect((await save('flow', approval())).warned).toEqual(['buy_finance']);
  });

  it('is silent once the approver\'s set may edit, and warns again when that change is undone', async () => {
    const { save, changeSet } = await boot();
    await changeSet('buy_finance_set', { objects: { buy_request: { allowEdit: true } } });
    expect((await save('flow', approval())).warned).toEqual([]);
    await changeSet('buy_finance_set', null);
    expect((await save('flow', approval({ label: 'Renamed' }))).warned).toEqual(['buy_finance']);
  });

  it('is silent once the position gives a set that may edit', async () => {
    const { save, changePosition } = await boot();
    await changePosition({ addSets: [{ name: 'buy_editor_set', package: BUYING }] });
    expect((await save('flow', approval())).warned).toEqual([]);
  });

  it('is silent once the app\'s default set may edit', async () => {
    const { save, changeSet } = await boot();
    await changeSet('buy_member', { objects: { buy_request: { allowEdit: true } } });
    expect((await save('flow', approval())).warned).toEqual([]);
  });
});

describe('saving a flow, after a right was taken away in Setup', () => {
  it('is silent while the app ships the approver with it', async () => {
    const { save } = await boot(EDIT);
    expect((await save('flow', approval())).warned).toEqual([]);
  });

  it('warns once the approver\'s set may not edit', async () => {
    const { save, changeSet } = await boot(EDIT);
    await changeSet('buy_finance_set', { objects: { buy_request: { allowEdit: false } } });
    expect((await save('flow', approval())).warned).toEqual(['buy_finance']);
  });

  it('warns once the position no longer gives its only set', async () => {
    const { save, changePosition } = await boot(EDIT);
    await changePosition({ removeSets: ['buy_finance_set'] });
    expect((await save('flow', approval())).warned).toEqual(['buy_finance']);
  });

  it('warns when the stored change cannot be read, as the run then grants nothing', async () => {
    const { engine, save } = await boot(EDIT);
    engine.registry.registerItem('permission_extension', {
      name: 'buy_finance_set', extend: 'buy_finance_set', package: BUYING, objects: { buy_request: { allowFly: true } },
    } as any, 'name' as any, PAIR);
    expect((await save('flow', approval())).warned).toEqual(['buy_finance']);
  });
});

describe('saving a permission set of the customer\'s own package', () => {
  /** The approver holds the app's set and ours; only ours may edit. */
  const sharedPosition = { addSets: [{ name: 'our_finance_set', package: OURS }] };

  it('warns when it takes away the right only it still gave, after Setup took the app\'s away', async () => {
    const { save, changeSet, changePosition } = await boot(EDIT);
    await save('permission', set('our_finance_set', EDIT));
    await changePosition(sharedPosition);
    await save('flow', approval());
    // The app still gives the right, so ours is not needed.
    expect((await save('permission', set('our_finance_set', READ))).warned).toEqual([]);

    await save('permission', set('our_finance_set', EDIT));
    await changeSet('buy_finance_set', { objects: { buy_request: { allowEdit: false } } });
    expect((await save('permission', set('our_finance_set', READ))).warned).toEqual(['buy_finance']);
  });

  it('is silent about what Setup had already broken, and refuses nothing', async () => {
    const { save, changeSet, changePosition } = await boot(EDIT);
    await save('permission', set('our_finance_set', READ));
    await changePosition(sharedPosition);
    await save('flow', approval());
    await changeSet('buy_finance_set', { objects: { buy_request: { allowEdit: false } } });
    expect((await save('permission', { ...set('our_finance_set', READ), label: 'Renamed' })).warned).toEqual([]);
  });
});

describe('what the save costs, and what it survives', () => {
  it('reads the store no more often for a change made in Setup', async () => {
    const plain = await boot();
    const changed = await boot();
    for (const rig of [plain, changed]) {
      await rig.changeSet('buy_finance_set', { objects: { buy_request: { allowEdit: true } } });
      await rig.changePosition({ addSets: [{ name: 'buy_editor_set', package: BUYING }] });
    }
    // The same writes on both, so what a process reads once is behind both.
    await plain.changeSet('buy_finance_set', null);
    await plain.changePosition(null);
    for (const [type, item] of [['flow', approval()], ['permission', set('our_finance_set', READ)]] as const) {
      const cost = (await plain.save(type, item)).reads;
      expect(cost, type).toBeGreaterThan(0);
      expect((await changed.save(type, item)).reads, type).toBe(cost);
    }
  });

  it('saves the flow, judged by the rights as shipped, when the changes cannot be listed', async () => {
    const { engine, save, changeSet } = await boot();
    await changeSet('buy_finance_set', { objects: { buy_request: { allowEdit: true } } });
    const listItems = engine.registry.listItems.bind(engine.registry) as (...args: any[]) => any[];
    vi.spyOn(engine.registry as any, 'listItems').mockImplementation((...args: any[]) => {
      if (args[0] === 'permission_extension') throw new Error('registry is rebuilding');
      return listItems(...args);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await save('flow', approval())).warned).toEqual(['buy_finance']);
    expect(warn.mock.calls.flat().join(' ')).toContain('could not read what was changed in Setup');
  });
});

describe('changing a right in Setup', () => {
  const NO_EDIT = { objects: { buy_request: { allowEdit: false } } };
  const MAY_EDIT = { objects: { buy_request: { allowEdit: true } } };
  const rules = (answer: any) => (answer.advisories ?? []).map((a: any) => a.rule);

  it('answers the approval step a permission set change breaks, as the flow\'s own save words it', async () => {
    const { protocol, save, changeSet } = await boot(EDIT);
    await save('flow', approval());
    const answer = await changeSet('buy_finance_set', NO_EDIT, { userTextLocales: ['zh-CN'] });
    const next = await protocol.saveMetaItem({
      type: 'flow', name: 'our_request_approval', item: approval({ label: 'Request approval' }), packageId: OURS, userTextLocales: ['zh-CN'],
    });
    const [expected] = next.advisories.filter((a: any) => a.rule === RULE);
    expect(expected.userMessage).toMatch(/[\u4e00-\u9fff]/);
    // The flow is named: the caller never saw the list it is an entry of.
    expect(answer).toEqual({ published: 'written', advisories: [{ ...expected, path: 'flows.our_request_approval.nodes[2]' }] });
  });

  it('answers the step a position change breaks, and the step restoring the position breaks', async () => {
    const taken = await boot(EDIT);
    await taken.save('flow', approval());
    const removed = await taken.changePosition({ removeSets: ['buy_finance_set'] }, { userTextLocales: ['zh-CN'] });
    expect(rules(removed)).toEqual([RULE]);
    expect(removed.advisories[0].userMessage).toMatch(/[\u4e00-\u9fff]/);

    const given = await boot();
    await given.changePosition({ addSets: [{ name: 'buy_editor_set', package: BUYING }] });
    await given.save('flow', approval());
    const restored = await given.changePosition(null);
    expect(restored.published).toBe('deleted');
    expect(rules(restored)).toEqual([RULE]);
  });

  it('answers the step restoring a permission set breaks', async () => {
    const { save, changeSet } = await boot();
    await changeSet('buy_finance_set', MAY_EDIT);
    await save('flow', approval());
    const restored = await changeSet('buy_finance_set', null);
    expect(restored.published).toBe('deleted');
    expect(rules(restored)).toEqual([RULE]);
  });

  it('judges the flows of every package, the app\'s own included', async () => {
    const { engine, save, changeSet } = await boot(EDIT);
    await save('flow', approval());
    engine.registry.registerItem('flow', approval({ name: 'buy_request_approval' }) as any, 'name' as any, BUYING);
    const { advisories } = await changeSet('buy_finance_set', NO_EDIT);
    expect(advisories.map((a: any) => a.path).sort()).toEqual([
      'flows.buy_request_approval.nodes[2]', 'flows.our_request_approval.nodes[2]',
    ]);
  });

  it('says nothing of a step the change repairs, leaves alone, or finds broken already', async () => {
    const { save, changeSet, changePosition } = await boot();
    await save('flow', approval());
    expect(await changeSet('buy_editor_set', NO_EDIT)).toEqual({ published: 'written' });
    expect(await changePosition({ removeSets: ['buy_finance_set'] })).toEqual({ published: 'written' });
    expect(await changePosition(null)).toEqual({ published: 'deleted' });
    expect(await changeSet('buy_finance_set', MAY_EDIT)).toEqual({ published: 'written' });
  });

  it('says nothing of a step everybody failed at before, when it is named for one position afterwards', async () => {
    const CREATE = { allowRead: true, allowCreate: true };
    const { save, changeSet } = await boot(CREATE);
    await changeSet('buy_member', { objects: { buy_request: { allowCreate: true } } });
    const started = approval({
      type: 'autolaunched',
      nodes: approval().nodes.map((node) => (node.id === 'start'
        ? { ...node, config: { objectName: 'buy_request', triggerType: 'record-after-create' } } : node)),
      edges: [{ id: 'e1', source: 'start', target: 'done' }, { id: 'e2', source: 'done', target: 'ask' },
        { id: 'e3', source: 'ask', target: 'end', label: 'approve' }, { id: 'e4', source: 'ask', target: 'end', label: 'reject' }],
    });
    expect((await save('flow', started)).warned).toEqual(['everyone']);
    // Creating a request is taken from everybody: finance still may, and could not edit one before either.
    expect(await changeSet('buy_member', null)).not.toHaveProperty('advisories');
    expect((await save('flow', { ...started, label: 'Renamed' })).warned).toEqual(['buy_finance']);
  });

  it('answers none when the change is only judged and nothing is written', async () => {
    const { protocol, save, changeSet } = await boot(EDIT);
    await save('flow', approval());
    const item = { extend: 'buy_finance_set', package: BUYING, basedOn: '1.0.0', ...NO_EDIT };
    expect(await protocol.judgePermissionSetAdjustment({ name: 'buy_finance_set', packageId: PAIR, item })).toBeUndefined();
    // CONTROL: the write of the same row is the one that answers them.
    expect(await changeSet('buy_finance_set', NO_EDIT)).toMatchObject({ published: 'written', advisories: [expect.anything()] });
  });

  it('is saved all the same when the flows cannot be judged, and the log says so once', async () => {
    const { engine, protocol, save, changeSet, changePosition } = await boot(EDIT);
    await save('flow', approval());
    const listItems = engine.registry.listItems.bind(engine.registry) as (...args: any[]) => any[];
    vi.spyOn(engine.registry as any, 'listItems').mockImplementation((...args: any[]) => {
      if (args[0] === 'flow') throw new Error('registry is rebuilding');
      return listItems(...args);
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const unjudged = () => warn.mock.calls.flat().filter((line) => String(line).includes('could not be judged'));
    expect(await changeSet('buy_finance_set', NO_EDIT)).toEqual({ published: 'written' });
    expect(unjudged()).toEqual([expect.stringContaining(`permission set 'buy_finance_set'`)]);
    const stored = await protocol.getMetaItem({ type: 'permission_extension', name: 'buy_finance_set', packageId: PAIR });
    expect(stored.item.objects).toEqual(NO_EDIT.objects);
    expect(await changePosition({ removeSets: ['buy_finance_set'] })).toEqual({ published: 'written' });
    expect(unjudged()).toHaveLength(2);
  });
});

describe('two packages hold a permission set of one name (#45788)', () => {
  /** The customer's own package holds a set named as the app's finance set. */
  const withNamesake = async (finance: Record<string, unknown>, ours: Record<string, unknown>) => {
    const booted = await boot(finance);
    const saved = await booted.save('permission', set('buy_finance_set', ours));
    return { ...booted, savedNamesake: saved.warned };
  };

  it('judges the app\'s position by the app\'s own set, not by the customer\'s', async () => {
    const { save } = await withNamesake(EDIT, READ);
    expect((await save('flow', approval())).warned).toEqual([]);
  });

  it('warns when only the customer\'s set may edit', async () => {
    const { save } = await withNamesake(READ, EDIT);
    expect((await save('flow', approval())).warned).toEqual(['buy_finance']);
  });

  it('answers the same with one set of the name', async () => {
    expect((await (await boot(READ)).save('flow', approval())).warned).toEqual(['buy_finance']);
    expect((await (await boot(EDIT)).save('flow', approval())).warned).toEqual([]);
  });

  it('does not blame the customer\'s set for a right it never gave, first saved or saved again', async () => {
    const { save } = await boot(EDIT);
    await save('flow', approval());
    expect((await save('permission', set('buy_finance_set', EDIT))).warned).toEqual([]);
    expect((await save('permission', set('buy_finance_set', READ))).warned).toEqual([]);
  });

  it('reads the app\'s set as it is in force when the customer saves a set of its name', async () => {
    const { save, changeSet } = await boot(READ);
    await changeSet('buy_finance_set', { objects: { buy_request: { allowEdit: true } } });
    await save('flow', approval());
    expect((await save('permission', set('buy_finance_set', READ))).warned).toEqual([]);
  });

  it.each([
    ['the customer\'s, which may edit', READ, EDIT, OURS, []],
    ['the customer\'s, which may not', EDIT, READ, OURS, ['buy_finance']],
    ['the app\'s, which may edit', EDIT, READ, BUYING, []],
    ['the app\'s, which may not', READ, EDIT, BUYING, ['buy_finance']],
  ])('reads a set added in Setup by name and package: %s', async (_which, finance, ours, added, warned) => {
    const { engine, save, changePosition } = await withNamesake(finance, ours);
    // The position names no set of the app's, so the added one decides.
    engine.registry.registerItem('position', { name: 'buy_finance', label: 'Finance', permissionSets: ['buy_member'] } as any, 'name' as any, BUYING);
    await changePosition({ addSets: [{ name: 'buy_finance_set', package: added }] });
    expect((await save('flow', approval())).warned).toEqual(warned);
  });

  it('answers the same when Setup makes the change', async () => {
    const { engine, save, changePosition } = await withNamesake(EDIT, READ);
    engine.registry.registerItem('position', { name: 'buy_finance', label: 'Finance', permissionSets: ['buy_editor_set'] } as any, 'name' as any, BUYING);
    await save('flow', approval());
    const added = (package_: string) => changePosition({ removeSets: ['buy_editor_set'], addSets: [{ name: 'buy_finance_set', package: package_ }] });
    expect(((await added(OURS)).advisories ?? []).map((a: any) => a.rule)).toEqual([RULE]);
    expect((await added(BUYING)).advisories ?? []).toEqual([]);
  });

  it('finds the set the run\'s own catalog finds', async () => {
    const { engine, changePosition, save } = await boot(READ);
    // Added with no package while one package held the name.
    engine.registry.registerItem('position', { name: 'buy_finance', label: 'Finance', permissionSets: ['buy_member'] } as any, 'name' as any, BUYING);
    await changePosition({ addSets: [{ name: 'buy_finance_set' }] });
    const catalog = createSecurityCatalogReader({
      registry: engine.registry as never,
      metadata: { get: async () => undefined, list: async () => [] } as never,
    });
    const runGives = async () => {
      const { granted } = (await positionGrantedSetsByName(catalog, 'buy_finance'))!;
      return Promise.all(granted.sets.map(async ({ name, scope }) => (await catalog.resolve('permission', name, scope))?.packageId));
    };
    expect(await runGives()).toEqual([BUYING, BUYING]);
    expect((await save('flow', approval())).warned).toEqual(['buy_finance']);
    // A save of a second holder is refused now. Where one is there all the same, the run
    // refuses the name, and the save of the flow does not guess.
    engine.registry.registerItem('permission', set('buy_finance_set', READ) as any, 'name' as any, OURS);
    expect(await runGives()).toEqual([BUYING, undefined]);
    expect((await save('flow', approval({ label: 'Second' }))).warned).toEqual([]);
    // Each holder by its package, and the app's own set for the app's own position.
    for (const holder of [OURS, BUYING]) {
      await changePosition({ addSets: [{ name: 'buy_finance_set', package: holder }] });
      expect(await runGives()).toEqual([BUYING, holder]);
      expect((await save('flow', approval({ label: holder }))).warned).toEqual(['buy_finance']);
    }
    engine.registry.registerItem('position', { name: 'buy_finance', label: 'Finance', permissionSets: ['buy_finance_set'] } as any, 'name' as any, BUYING);
    await changePosition(null);
    expect(await runGives()).toEqual([BUYING]);
  });

  it('judges "Publish all" of the customer\'s package by the app\'s own set', async () => {
    const published = async (finance: Record<string, unknown>, ours: Record<string, unknown>) => {
      const { protocol } = await boot(finance);
      for (const [type, item] of [['permission', set('buy_finance_set', ours)], ['flow', approval()]] as const) {
        await protocol.saveMetaItem({ type, name: item.name, item, packageId: OURS, mode: 'draft' });
      }
      const answer = await protocol.publishPackageDrafts({ packageId: OURS });
      expect(answer.published).toHaveLength(2);
      return answer.published.flatMap((p: any) => p.advisories ?? []).filter((a: any) => a.rule === RULE).map((a: any) => a.path);
    };
    expect(await published(EDIT, READ)).toEqual([]);
    expect(await published(READ, EDIT)).toEqual(['flows[0].nodes[2]']);
  });
});
