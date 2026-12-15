// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Pays the lint root's first load at collection, never inside a clocked case.
import './__fixtures__/lint-root-preload.testkit.js';

/**
 * [ADR-0150 D5, D10] A bare read of a `hook` two code packages ship is refused
 * naming both, as every other type ADR-0150 addresses by `(package, name)`
 * answers it: `hook` joins `PACKAGE_SCOPED_READ_TYPES`.
 *
 * Driven over the real `SchemaRegistry`, the real
 * `ObjectStackProtocolImplementation` (what `GET /api/v1/meta/hook/NAME`
 * reads) and `MetadataFacade`, in both registration orders.
 *
 * BASE (`main` c0dbbccf, this fixture, both orders, each cell measured on
 * both sides by toggling the list entry):
 *  - two enabled holders: the bare protocol read (served and execution faces),
 *    the layered read, `SchemaRegistry.resolveItem` and `MetadataFacade.get`
 *    answered the FIRST registered holder's hook; the bare delete answered a
 *    no-op success; `?package=` already answered each package's own;
 *  - a hook only disabled packages hold: `resolveItem`, `MetadataFacade.get`
 *    and `getEntry` answered the disabled hook and `exists` `true`; the bare
 *    delete answered a no-op success;
 *  - a reader naming its package (`resolveItem(type, name, P)`,
 *    `MetadataFacade.get(type, name, P)`) was served the environment's own
 *    hook and a hook only a package outside P's closure holds;
 *  - a shipped hook beside another package's own stored hook of the name: the
 *    bare reads served the stored one;
 *  - one enabled and one disabled holder, the disabled one registered first:
 *    `resolveItem` served the DISABLED hook (the protocol read did not).
 *
 * NARROWING (declared on the PR): each of those now answers what every type
 * in `PACKAGE_SCOPED_READ_TYPES` answers: `409 RESOURCE_CONFLICT` naming the
 * holders, or nothing for a name only disabled packages hold. The last one is
 * a corrected answer: the enabled holder's hook. Everything else is a
 * CONTROL: the exact qualifier, the delete naming a package, the sealed save,
 * one enabled holder, the environment's own hook for a caller with no
 * package, a stored package-less row beside one or two shippers or alone,
 * and binding and dispatch, which never read a hook by name: two packages'
 * hooks of one name both bind and both run.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { Hook, HookContext } from '@objectstack/spec/data';
import { SchemaRegistry } from './registry.js';
import { MetadataFacade } from './metadata-facade.js';
import { ObjectQL } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';
import { PACKAGE_SCOPED_READ_TYPES, PackageScopedNameRefusedError } from './package-scoped-read.js';
import { assertEngineFindOnePredicate } from './engine-findone-predicate.js';

const A = 'com.acme.alpha';
const B = 'com.acme.beta';
/** A third package that declares a dependency on B, and holds no hook. */
const C = 'com.acme.gamma';
/** A fourth package that declares dependencies on A and B, and holds no hook. */
const D = 'com.acme.delta';
/** A fifth package that declares a dependency on A only, and holds no hook. */
const E = 'com.acme.epsilon';
const ORDERS = [['alpha first', [A, B]], ['beta first', [B, A]]] as const;

let registry: SchemaRegistry;
let protocol: ObjectStackProtocolImplementation;
let facade: MetadataFacade;
let engineDelete: ReturnType<typeof vi.fn>;
/** The stored `sys_metadata` rows the engine double answers: equality on each `where` key, `$in` lists, nothing else. */
let storedRows: Array<Record<string, unknown>> = [];
const storedRowsMatching = (where: Record<string, unknown> | undefined) => storedRows.filter((row) =>
  Object.entries(where ?? {}).every(([key, value]) => {
    if (value !== null && typeof value === 'object') {
      const inList = (value as { $in?: unknown }).$in;
      if (!Array.isArray(inList)) throw new Error(`engine double: operator ${Object.keys(value).join(', ')} is not implemented`);
      return inList.includes(row[key]);
    }
    return (row[key] ?? null) === value;
  }));
/** An active package-less stored hook row: the environment's own. */
const storeEnvironmentRow = (name: string) => storedRows.push({
  id: `row_env_${name}`, type: 'hook', name, state: 'active', package_id: null,
  metadata: JSON.stringify(hookBody(name, 'stored')),
});

const hookBody = (name: string, tag: string) => ({ name, label: `${tag} hook`, object: 'task', events: ['beforeInsert'] });
/** A code package's hook, in its composite slot. */
const ship = (name: string, packageId: string) =>
  registry.registerItem('hook', hookBody(name, packageId.split('.').pop()!), 'name' as never, packageId);
const labelOf = (item: unknown) => (item as { label?: string } | undefined)?.label;

/** The refusal envelope: code, status and reason, with both packages named. */
async function refusalOf(read: () => unknown): Promise<PackageScopedNameRefusedError> {
  let thrown: unknown;
  try {
    await read();
  } catch (err) {
    thrown = err;
  }
  expect(thrown, 'the read refuses').toBeInstanceOf(PackageScopedNameRefusedError);
  return thrown as PackageScopedNameRefusedError;
}
async function expectRefusedNamingBoth(read: () => unknown, second = B) {
  const err = await refusalOf(read);
  expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'ambiguous-in-environment']);
  expect(err.message).toContain(`package "${A}"`);
  expect(err.message).toContain(`package "${second}"`);
}
/** A write's refusal: the error itself, for its envelope and sentence. */
async function writeRefusalOf(write: () => unknown): Promise<Error & { code?: string; status?: number }> {
  let thrown: unknown;
  try {
    await write();
  } catch (err) {
    thrown = err;
  }
  expect(thrown, 'the write refuses').toBeInstanceOf(Error);
  return thrown as Error & { code?: string; status?: number };
}

beforeEach(() => {
  storedRows = [];
  registry = new SchemaRegistry({ multiTenant: false });
  engineDelete = vi.fn();
  const engine = {
    registry,
    find: vi.fn(async (_object: string, opts?: { where?: Record<string, unknown> }) => storedRowsMatching(opts?.where)),
    findOne: vi.fn(async (object: string, opts?: { where?: Record<string, unknown> }) => {
      assertEngineFindOnePredicate(object, opts as never);
      return storedRowsMatching(opts?.where)[0] ?? null;
    }),
    insert: vi.fn(),
    update: vi.fn(),
    delete: engineDelete,
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue([]),
  };
  protocol = new ObjectStackProtocolImplementation(engine as never);
  facade = new MetadataFacade(registry);
  for (const id of [A, B, C, D, E]) {
    registry.installPackage({
      id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()!,
      ...(id === C ? { dependencies: { [B]: '^1.0.0' } } : id === D ? { dependencies: { [A]: '^1.0.0', [B]: '^1.0.0' } } : id === E ? { dependencies: { [A]: '^1.0.0' } } : {}),
    } as never, 'code');
  }
});

describe('hook reads by package', () => {
  it('`hook` is in PACKAGE_SCOPED_READ_TYPES, so the registry reads it by package', () => {
    expect(PACKAGE_SCOPED_READ_TYPES).toContain('hook');
    expect(registry.readsByPackage('hook')).toBe(true);
  });
});

describe('NARROWING — two code packages ship hook X: a read naming no package is refused naming both', () => {
  it.each(ORDERS)('[FROM the first registered TO 409] (%s): the protocol read, both faces and the layered read', async (_order, order) => {
    for (const id of order) ship('twin', id);
    await expectRefusedNamingBoth(() => protocol.getMetaItem({ type: 'hook', name: 'twin' }));
    await expectRefusedNamingBoth(() => protocol.getMetaItemForExecution({ type: 'hook', name: 'twin' }));
    await expectRefusedNamingBoth(() => protocol.getMetaItemLayered({ type: 'hook', name: 'twin' }));
  });

  it.each(ORDERS)('[FROM the first registered TO 409] (%s): the in-process reads, `resolveItem` and `MetadataFacade.get`', async (_order, order) => {
    for (const id of order) ship('twin', id);
    await expectRefusedNamingBoth(() => registry.resolveItem('hook', 'twin'));
    await expectRefusedNamingBoth(() => facade.get('hook', 'twin'));
    // `getEntry` takes no package, and now throws the same refusal, synchronously.
    await expectRefusedNamingBoth(() => facade.getEntry('hook', 'twin'));
    // Two holders are a fact, not an absence.
    expect(await facade.exists('hook', 'twin')).toBe(true);
  });

  it.each(ORDERS)('[FROM a no-op success TO 409] (%s): the delete naming no package asks for the package and removes nothing', async (_order, order) => {
    for (const id of order) ship('twin', id);
    const err = await writeRefusalOf(() => protocol.deleteMetaItem({ type: 'hook', name: 'twin' }));
    expect([err.code, err.status]).toEqual(['RESOURCE_CONFLICT', 409]);
    expect(err.message).toContain(A);
    expect(err.message).toContain(B);
    expect(err.message).toContain('Nothing was deleted');
    expect(engineDelete).not.toHaveBeenCalled();
    // Both shipped hooks are still held.
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'twin', packageId: A }))?.item)).toBe('alpha hook');
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'twin', packageId: B }))?.item)).toBe('beta hook');
  });

  it.each([['shipped first', true], ['stored first', false]] as const)('[in process, FROM the stored hook TO 409] (%s) a shipped hook beside another package\'s own stored hook of the name: the /meta read refused already; the in-process reads now refuse too, and the shipper reading as itself gets its own', async (_order, shippedFirst) => {
    const storeOwn = () => {
      storedRows.push({
        id: 'row_beta_mix', type: 'hook', name: 'mix', state: 'active', package_id: B,
        metadata: JSON.stringify({ ...hookBody('mix', 'beta own'), _packageId: B }),
      });
      registry.registerItem('hook', { ...hookBody('mix', 'beta own'), _packageId: B, _provenance: 'org' }, 'name' as never, undefined, { storedRowPackage: B } as never);
    };
    if (shippedFirst) {
      ship('mix', A);
      storeOwn();
    } else {
      storeOwn();
      ship('mix', A);
    }
    // CONTROL: `main` answered the /meta read this way already, and each address its own.
    await expectRefusedNamingBoth(() => protocol.getMetaItem({ type: 'hook', name: 'mix' }));
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'mix', packageId: A }))?.item)).toBe('alpha hook');
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'mix', packageId: B }))?.item)).toBe('beta own hook');
    // FROM B's stored hook TO 409, in process.
    await expectRefusedNamingBoth(() => registry.resolveItem('hook', 'mix'));
    await expectRefusedNamingBoth(() => facade.get('hook', 'mix'));
    await expectRefusedNamingBoth(() => facade.getEntry('hook', 'mix'));
    // FROM B's stored hook TO A's own, for the shipper reading as itself.
    expect(labelOf(registry.resolveItem('hook', 'mix', A))).toBe('alpha hook');
    expect(labelOf(await facade.get('hook', 'mix', A))).toBe('alpha hook');
  });
});

describe('NARROWING — a hook only disabled packages hold is no one\'s: nothing is served, and the bare delete is refused', () => {
  const cases = [['one holder', [B]], ['two holders', [A, B]]] as const;

  it.each(cases)('[FROM the disabled hook TO nothing] (%s): resolveItem, MetadataFacade.get and getEntry answer nothing, exists false; the protocol read served nothing already', async (_case, holders) => {
    for (const id of holders) ship('gone', id);
    for (const id of holders) registry.disablePackage(id);
    expect(registry.resolveItem('hook', 'gone')).toBeUndefined();
    expect(await facade.get('hook', 'gone')).toBeUndefined();
    expect(facade.getEntry('hook', 'gone')).toBeUndefined();
    expect(await facade.exists('hook', 'gone')).toBe(false);
    expect((await protocol.getMetaItem({ type: 'hook', name: 'gone' }))?.item ?? null).toBeNull();
    expect((await protocol.getMetaItemForExecution({ type: 'hook', name: 'gone' }))?.item ?? null).toBeNull();
  });

  it.each(cases)('[FROM a no-op success TO 409] (%s): the delete naming no package says no enabled package holds the name, and removes nothing', async (_case, holders) => {
    for (const id of holders) ship('gone', id);
    for (const id of holders) registry.disablePackage(id);
    const err = await writeRefusalOf(() => protocol.deleteMetaItem({ type: 'hook', name: 'gone' }));
    expect([err.code, err.status]).toEqual(['RESOURCE_CONFLICT', 409]);
    expect(err.message).toContain('held by no enabled package');
    expect(err.message).toContain('Nothing was deleted');
    expect(engineDelete).not.toHaveBeenCalled();
  });
});

describe('NARROWING — a reader naming its own package resolves by ADR-0150 D3', () => {
  it('[FROM served TO 409] the environment\'s own hook, read by a package (D3 (a))', async () => {
    registry.registerItem('hook', { ...hookBody('mine', 'env'), _provenance: 'org' }, 'name' as never);
    for (const read of [() => registry.resolveItem('hook', 'mine', A), () => facade.get('hook', 'mine', A)]) {
      const err = await refusalOf(read);
      expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'outside-closure']);
    }
    // CONTROL: a caller with no package is still served it.
    expect(labelOf(registry.resolveItem('hook', 'mine'))).toBe('env hook');
  });

  it.each(ORDERS)('[FROM the first registered TO 409] (%s) two holders inside the reader\'s declared closure, the reader holding none (D3 step 2)', async (_order, order) => {
    for (const id of order) ship('twin', id);
    for (const read of [() => registry.resolveItem('hook', 'twin', D), () => facade.get('hook', 'twin', D)]) {
      const err = await refusalOf(read);
      expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'ambiguous-in-closure']);
      expect(err.message).toContain(`package "${A}"`);
      expect(err.message).toContain(`package "${B}"`);
    }
  });

  it.each([['shipped first', true], ['stored first', false]] as const)('[FROM the stored hook TO the one in reach] (%s) the one holder in the reader\'s closure ships, a package outside it stores its own hook of the name', async (_order, shippedFirst) => {
    const storeOwn = () => {
      storedRows.push({
        id: 'row_beta_reach', type: 'hook', name: 'reach_row', state: 'active', package_id: B,
        metadata: JSON.stringify({ ...hookBody('reach_row', 'beta own'), _packageId: B }),
      });
      registry.registerItem('hook', { ...hookBody('reach_row', 'beta own'), _packageId: B, _provenance: 'org' }, 'name' as never, undefined, { storedRowPackage: B } as never);
    };
    if (shippedFirst) {
      ship('reach_row', A);
      storeOwn();
    } else {
      storeOwn();
      ship('reach_row', A);
    }
    // E declares A only: `main` served B's stored hook (the stored-row tier answers before any composite).
    expect(labelOf(registry.resolveItem('hook', 'reach_row', E))).toBe('alpha hook');
    expect(labelOf(await facade.get('hook', 'reach_row', E))).toBe('alpha hook');
  });

  it('[FROM the first registered TO the one in reach] a holder outside the reader\'s closure registered first: the holder inside it is served (D3 step 2)', async () => {
    ship('reach', A);
    ship('reach', B);
    expect(labelOf(registry.resolveItem('hook', 'reach', C))).toBe('beta hook');
    expect(labelOf(await facade.get('hook', 'reach', C))).toBe('beta hook');
  });

  it('[FROM served TO 409] a hook only a package outside the reader\'s declared closure holds (D3 step 3)', async () => {
    ship('bonly', B);
    for (const read of [() => registry.resolveItem('hook', 'bonly', A), () => facade.get('hook', 'bonly', A)]) {
      const err = await refusalOf(read);
      expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'outside-closure']);
      expect(err.message).toContain(`package "${B}"`);
    }
    // CONTROL: the holder itself, and a package declaring a dependency on it, are served.
    expect(labelOf(registry.resolveItem('hook', 'bonly', B))).toBe('beta hook');
    expect(labelOf(registry.resolveItem('hook', 'bonly', C))).toBe('beta hook');
    expect(labelOf(await facade.get('hook', 'bonly', C))).toBe('beta hook');
  });
});

describe('CONTROL — what answered before answers the same', () => {
  it.each(ORDERS)('(%s): `?package=` serves each package its own hook, never the other\'s', async (_order, order) => {
    for (const id of order) ship('twin', id);
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'twin', packageId: A }))?.item)).toBe('alpha hook');
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'twin', packageId: B }))?.item)).toBe('beta hook');
  });

  it.each(ORDERS)('(%s): the delete naming a package answers as before, removing no shipped hook', async (_order, order) => {
    for (const id of order) ship('twin', id);
    expect((await protocol.deleteMetaItem({ type: 'hook', name: 'twin', packageId: A })).success).toBe(true);
    expect(engineDelete).not.toHaveBeenCalled();
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'twin', packageId: A }))?.item)).toBe('alpha hook');
  });

  it.each(ORDERS)('(%s): the save naming no package is the seal\'s refusal, as before', async (_order, order) => {
    for (const id of order) ship('twin', id);
    const err = await writeRefusalOf(() => protocol.saveMetaItem({ type: 'hook', name: 'twin', item: { ...hookBody('twin', 'env'), body: { language: 'js', source: 'return;' } } }));
    expect([err.code, err.status]).toEqual(['NOT_OVERRIDABLE', 403]);
  });

  it('one shipper: served to a read naming no package, at every reader', async () => {
    ship('solo', A);
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'solo' }))?.item)).toBe('alpha hook');
    expect(labelOf(registry.resolveItem('hook', 'solo'))).toBe('alpha hook');
    expect(labelOf(await facade.get('hook', 'solo'))).toBe('alpha hook');
  });

  it('the environment\'s own hook alone: served to a read naming no package', async () => {
    registry.registerItem('hook', { ...hookBody('mine', 'env'), _provenance: 'org' }, 'name' as never);
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'mine' }))?.item)).toBe('env hook');
    expect(labelOf(registry.resolveItem('hook', 'mine'))).toBe('env hook');
  });

  it('a name nothing holds stays not-found, never a refusal', async () => {
    expect(registry.resolveItem('hook', 'nobody')).toBeUndefined();
    expect(await facade.get('hook', 'nobody')).toBeUndefined();
  });

  // [a fix, FROM the disabled body TO the enabled one's, in process only] With
  // the disabled shipper registered first, `main`'s `resolveItem` and
  // `MetadataFacade.get` served its body; the protocol read already did not.
  it.each(ORDERS)('(%s) one enabled and one disabled shipper: the enabled one\'s is served; re-enabled, refused naming both', async (_order, order) => {
    for (const id of order) ship('twin', id);
    registry.disablePackage(B);
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'twin' }))?.item)).toBe('alpha hook');
    expect(labelOf(registry.resolveItem('hook', 'twin'))).toBe('alpha hook');
    expect(labelOf(await facade.get('hook', 'twin'))).toBe('alpha hook');
    registry.enablePackage(B);
    await expectRefusedNamingBoth(() => protocol.getMetaItem({ type: 'hook', name: 'twin' }));
  });
});

describe('CONTROL — a stored package-less hook row (judgesPackageLessRows is now true for hook) answers as before', () => {
  it('beside one shipper: the row is declined; the bare read and `?package=` serve the shipper, the environment address refuses', async () => {
    ship('one', A);
    storeEnvironmentRow('one');
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'one' }))?.item)).toBe('alpha hook');
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'one', packageId: A }))?.item)).toBe('alpha hook');
    const env = await refusalOf(() => protocol.admitEnvironmentQualifier({ type: 'hook', name: 'one' }));
    expect([env.code, env.status, env.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier']);
  });

  it.each(ORDERS)('beside two shippers (%s): the row is declined; the bare read answers as without it (the narrowing above), each package\'s address its own, the environment address refuses', async (_order, order) => {
    for (const id of order) ship('two', id);
    storeEnvironmentRow('two');
    await expectRefusedNamingBoth(() => protocol.getMetaItem({ type: 'hook', name: 'two' }));
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'two', packageId: A }))?.item)).toBe('alpha hook');
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'two', packageId: B }))?.item)).toBe('beta hook');
    const env = await refusalOf(() => protocol.admitEnvironmentQualifier({ type: 'hook', name: 'two' }));
    expect([env.code, env.status, env.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'not-held-by-qualifier']);
  });

  it('alone: the environment\'s row is served to a read naming no package', async () => {
    storeEnvironmentRow('solo');
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'solo' }))?.item)).toBe('stored hook');
  });
});

describe('CONTROL — binding and dispatch never read a hook by name: both packages\' hooks of one name bind and run', () => {
  const quiet = () => {
    const logger: any = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), fatal: vi.fn() };
    logger.child = () => logger;
    return logger;
  };
  const hookOf = (handler: string): Hook => ({ name: 'twin', object: 'task', events: ['beforeInsert'], priority: 100, handler });

  it.each(ORDERS)('(%s): each package\'s hook binds and runs its own function, while the bare read refuses', async (_order, order) => {
    const engine = new ObjectQL({ logger: quiet() });
    const ran: string[] = [];
    for (const id of order) {
      const tag = id.split('.').pop()!;
      engine.registry.registerItem('hook', hookBody('twin', tag), 'name' as never, id);
      const bound = bindHooksToEngine(engine, [hookOf(`${tag}_stamp`)], {
        packageId: `app:${id}`,
        functions: { [`${tag}_stamp`]: async () => { ran.push(tag); } },
      });
      expect([bound.registered, bound.errors]).toEqual([1, []]);
    }
    await engine.triggerHooks('beforeInsert', { object: 'task', event: 'beforeInsert', input: { data: {} }, ql: undefined } as unknown as HookContext);
    expect([...ran].sort()).toEqual(['alpha', 'beta']);
    await expectRefusedNamingBoth(() => engine.registry.resolveItem('hook', 'twin'));
  });
});
