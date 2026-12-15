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
 * BASE (`main` c0dbbccf, this fixture, both orders): the bare protocol read
 * (served and execution faces), the layered read, `SchemaRegistry.resolveItem`
 * and `MetadataFacade.get` answered the FIRST registered shipper's hook; the
 * bare delete answered a no-op success; `?package=` already answered each
 * package's own; `resolveItem` served a DISABLED shipper's hook when it
 * registered first (the protocol read already served the enabled one's).
 *
 * NARROWING (declared on the PR): those bare reads, and the bare delete, now
 * answer `409 RESOURCE_CONFLICT`. Everything else is a CONTROL: the exact
 * qualifier, the delete naming a package, the sealed save, one shipper, the
 * environment's own hook, a disabled co-holder, and binding and dispatch,
 * which never read a hook by name: two packages' hooks of one name both bind
 * and both run.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import type { Hook, HookContext } from '@objectstack/spec/data';
import { SchemaRegistry } from './registry.js';
import { MetadataFacade } from './metadata-facade.js';
import { ObjectQL } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';
import { PACKAGE_SCOPED_READ_TYPES, PackageScopedNameRefusedError } from './package-scoped-read.js';

const A = 'com.acme.alpha';
const B = 'com.acme.beta';
const ORDERS = [['alpha first', [A, B]], ['beta first', [B, A]]] as const;

let registry: SchemaRegistry;
let protocol: ObjectStackProtocolImplementation;
let facade: MetadataFacade;

const hookBody = (name: string, tag: string) => ({ name, label: `${tag} hook`, object: 'task', events: ['beforeInsert'] });
/** A code package's hook, in its composite slot. */
const ship = (name: string, packageId: string) =>
  registry.registerItem('hook', hookBody(name, packageId.split('.').pop()!), 'name' as never, packageId);
const labelOf = (item: unknown) => (item as { label?: string } | undefined)?.label;

/** The refusal envelope: code, status and reason, with both packages named. */
async function expectRefusedNamingBoth(read: () => unknown) {
  let thrown: unknown;
  try {
    await read();
  } catch (err) {
    thrown = err;
  }
  expect(thrown, 'the read refuses').toBeInstanceOf(PackageScopedNameRefusedError);
  const err = thrown as PackageScopedNameRefusedError;
  expect([err.code, err.status, err.refusal.reason]).toEqual(['RESOURCE_CONFLICT', 409, 'ambiguous-in-environment']);
  expect(err.message).toContain(`package "${A}"`);
  expect(err.message).toContain(`package "${B}"`);
}

beforeEach(() => {
  registry = new SchemaRegistry({ multiTenant: false });
  const engine = {
    registry,
    find: vi.fn().mockResolvedValue([]),
    findOne: vi.fn().mockResolvedValue(null),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue([]),
  };
  protocol = new ObjectStackProtocolImplementation(engine as never);
  facade = new MetadataFacade(registry);
  for (const id of [A, B]) {
    registry.installPackage({ id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()! } as never, 'code');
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
    // Two holders are a fact, not an absence.
    expect(await facade.exists('hook', 'twin')).toBe(true);
  });

  it.each(ORDERS)('[FROM a no-op success TO 409] (%s): the delete naming no package asks for the package', async (_order, order) => {
    for (const id of order) ship('twin', id);
    let thrown: unknown;
    try {
      await protocol.deleteMetaItem({ type: 'hook', name: 'twin' });
    } catch (err) {
      thrown = err;
    }
    expect([(thrown as { code?: string })?.code, (thrown as { status?: number })?.status]).toEqual(['RESOURCE_CONFLICT', 409]);
  });
});

describe('CONTROL — what answered before answers the same', () => {
  it.each(ORDERS)('(%s): `?package=` serves each package its own hook, never the other\'s', async (_order, order) => {
    for (const id of order) ship('twin', id);
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'twin', packageId: A }))?.item)).toBe('alpha hook');
    expect(labelOf((await protocol.getMetaItem({ type: 'hook', name: 'twin', packageId: B }))?.item)).toBe('beta hook');
  });

  it.each(ORDERS)('(%s): the delete naming a package and the sealed save answer as before', async (_order, order) => {
    for (const id of order) ship('twin', id);
    expect((await protocol.deleteMetaItem({ type: 'hook', name: 'twin', packageId: A })).success).toBe(true);
    let thrown: unknown;
    try {
      await protocol.saveMetaItem({ type: 'hook', name: 'twin', item: { ...hookBody('twin', 'env'), body: { language: 'js', source: 'return;' } } });
    } catch (err) {
      thrown = err;
    }
    expect([(thrown as { code?: string })?.code, (thrown as { status?: number })?.status]).toEqual(['NOT_OVERRIDABLE', 403]);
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
