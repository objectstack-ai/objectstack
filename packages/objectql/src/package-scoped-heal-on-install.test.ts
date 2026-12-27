// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38754, #33127 heal 1, ADR-0150 D4] A package-less overlay row the
 * read-side hydrator laid into the one served holder's slot while that holder
 * was the only package holding the name wears that holder's envelope: its
 * slot, the list scoped to it and its execution list answer the row as its
 * own customization. A second package that holds the name and arrives by an
 * INSTALL after the hydration (not by a re-enable, which #32820 heals) makes
 * the row a customization no holder can claim: inside the install, the entry
 * is built again for the holders served now, so each holder answers its own
 * item, as when the hydrator runs with both installed.
 *
 * FROM (origin/main db1cb3ff, measured before the fix): the heal listened to
 * package enables only, so after the late install the first holder's slot,
 * its scoped list and its execution list kept answering the environment's row
 * until the next unscoped hydration.
 *
 * The late install goes through `ObjectQL.registerApp`, the engine verb every
 * install door ends in, which announces the install
 * (`SchemaRegistry#onPackageInstalled`).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';
import type { SchemaRegistry } from './registry.js';

const A = 'com.acme.alpha';
const B = 'com.acme.beta';
const C = 'com.acme.gamma';

const KEY_OF: Record<string, string> = { email_template: 'emailTemplates', dashboard: 'dashboards', report: 'reports' };

const body = (type: string, label: string) => (type === 'email_template'
  ? { name: 'welcome', label, locale: 'en-US', subject: 's', bodyHtml: '<p>x</p>' }
  : { name: 'welcome', label });

let ql: ObjectQL;
let registry: SchemaRegistry;
let protocol: ObjectStackProtocolImplementation;
/** Stored `sys_metadata` rows the engine double answers. */
let rows: Array<Record<string, unknown>>;

/** A package body as an install door hands it to the engine; `type` omitted ships nothing of the name. */
const install = (id: string, type?: string) => ql.registerApp({
  id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()!,
  ...(type ? { [KEY_OF[type]!]: [body(type, `${id.split('.').pop()} own`)] } : {}),
} as never);

const storeEnvRow = (type: string) => rows.push({
  id: `${type}_env`, type, name: 'welcome', state: 'active', package_id: null, bundle_member: null,
  metadata: JSON.stringify(body(type, 'env row')),
});

/** The three registry readers of a holder's item, and the slot's stamp. */
const readers = async (type: string, at: string) => {
  const slot = registry.getPackageScopedItem(type, 'welcome', at) as { label?: string; _packageId?: string } | undefined;
  const scoped = ((await protocol.getMetaItems({ type, packageId: at } as never)) as { items?: Array<{ name?: string; label?: string }> })
    .items?.filter((i) => i.name === 'welcome').map((i) => i.label);
  const execution = (registry.listItems(type, at) as Array<{ name?: string; label?: string }>)
    .filter((i) => i.name === 'welcome').map((i) => i.label);
  return { slot: slot?.label, stamp: slot?._packageId, scoped, execution };
};
const own = (id: string) => {
  const label = `${id.split('.').pop()} own`;
  return { slot: label, stamp: id, scoped: [label], execution: [label] };
};

beforeEach(() => {
  rows = [];
  ql = new ObjectQL();
  registry = ql.registry;
  const matches = (row: Record<string, unknown>, where: Record<string, unknown> | undefined) =>
    Object.entries(where ?? {}).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`engine double: logical operator ${k} is not implemented`);
      if (v !== null && typeof v === 'object') {
        const ops = Object.keys(v);
        if (ops.length !== 1 || ops[0] !== '$in' || !Array.isArray((v as { $in?: unknown }).$in)) {
          throw new Error(`engine double: operator ${ops.join(', ')} is not implemented`);
        }
        return (v as { $in: unknown[] }).$in.includes(row[k]);
      }
      return (row[k] ?? null) === v;
    });
  const pick = (opts?: { where?: Record<string, unknown>; limit?: number }) => {
    const hits = rows.filter((r) => matches(r, opts?.where));
    return typeof opts?.limit === 'number' ? hits.slice(0, opts.limit) : hits;
  };
  const engine = {
    registry,
    find: vi.fn(async (_object: string, opts?: { where?: Record<string, unknown>; limit?: number }) => pick(opts)),
    findOne: vi.fn(async (object: string, opts?: { where?: Record<string, unknown> }) => {
      assertEngineFindOnePredicate(object, opts as never);
      return pick(opts)[0] ?? null;
    }),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue([]),
  };
  protocol = new ObjectStackProtocolImplementation(engine as never);
});

describe('[#38754, #33127 heal 1] a late install of a second holder: the package-less overlay row the hydrator laid into the first holder\'s slot leaves it', () => {
  for (const type of ['email_template', 'dashboard', 'report']) {
    it(`${type}: A alone holds the name while the hydrator runs, then B is installed: A's slot, A's scoped list and A's execution list answer A's own, B's answer B's (FROM: the environment's row as A's own until the next unscoped hydration)`, async () => {
      install(A, type);
      storeEnvRow(type);
      await protocol.getMetaItems({ type } as never);
      // A is the one holder: the row is its customization.
      expect(await readers(type, A), 'A alone').toMatchObject({ slot: 'env row', stamp: A, scoped: ['env row'] });
      install(B, type);
      expect(await readers(type, A), 'B installed').toEqual(own(A));
      expect(await readers(type, B), 'B installed').toEqual(own(B));
    });
  }

  it('CONTROL — the slot after the heal is the one the hydrator builds with both holders installed', async () => {
    install(A, 'email_template');
    storeEnvRow('email_template');
    await protocol.getMetaItems({ type: 'email_template' } as never);
    install(B, 'email_template');
    const healed = await readers('email_template', A);
    const bare = registry.getItem('email_template', 'welcome', undefined, 'en-US');
    await protocol.getMetaItems({ type: 'email_template' } as never);
    expect(await readers('email_template', A)).toEqual(healed);
    expect(registry.getItem('email_template', 'welcome', undefined, 'en-US')).toEqual(bare);
  });

  it('a late install refused by a later member of its run, then installed again: the refusal puts A\'s customization back, and the retried install still builds the entry for both', async () => {
    install(A, 'dashboard');
    storeEnvRow('dashboard');
    await protocol.getMetaItems({ type: 'dashboard' } as never);
    const before = await readers('dashboard', A);
    expect([before.slot, before.stamp]).toEqual(['env row', A]);
    const slotBefore = registry.getPackageScopedItem('dashboard', 'welcome', A);
    const bareBefore = registry.getItem('dashboard', 'welcome');
    // An artifact's run: B registers and announces, then a later member is refused.
    expect(() => registry.restoringOnRefusal(() => {
      install(B, 'dashboard');
      throw new Error('a later member of the artifact is refused');
    })).toThrow('a later member of the artifact is refused');
    expect(registry.getPackage(B), 'the refused run took B back').toBeUndefined();
    expect(await readers('dashboard', A), 'refused: A alone again').toEqual(before);
    // The slot holds the very entry it held before the run, not a copy (L2 N4).
    expect(registry.getPackageScopedItem('dashboard', 'welcome', A), 'refused: A\'s slot, same entry').toBe(slotBefore);
    expect(registry.getItem('dashboard', 'welcome'), 'refused: the bare slot, same entry').toBe(bareBefore);
    install(B, 'dashboard');
    expect(await readers('dashboard', A), 'installed again').toEqual(own(A));
    expect(await readers('dashboard', B), 'installed again').toEqual(own(B));
  });

  it('CONTROL — an install of a package that does not hold the name keeps the row as A\'s customization', async () => {
    install(A, 'email_template');
    storeEnvRow('email_template');
    await protocol.getMetaItems({ type: 'email_template' } as never);
    const before = await readers('email_template', A);
    expect([before.slot, before.stamp]).toEqual(['env row', A]);
    install(C);
    expect(await readers('email_template', A)).toEqual(before);
  });
});

describe('[ADR-0146 D9, ADR-0150 D4] a declared `action` customization read before its base is installed', () => {
  const PAIR = `${A}.custom`;
  const shipped = (label = 'alpha own') => ({ name: 'welcome', label, objectName: 'alpha_a', type: 'url', target: 'https://example.com/a' });
  const installBase = () => ql.registerApp({
    id: A, name: A, version: '1.0.0', type: 'app', namespace: 'alpha',
    objects: [{ name: 'alpha_a', label: 'A', fields: {} }], actions: [shipped()],
  } as never);
  const storeCustomization = () => rows.push({
    id: 'action_custom', type: 'action', name: 'welcome', state: 'active', package_id: PAIR, bundle_member: null,
    metadata: JSON.stringify({ ...shipped('customized'), overrides: { package: A, basedOn: '1.0.0' } }),
  });
  /** What the registry holds the name as: its holders, and the item and object the package's readers get. */
  const held = () => {
    const item = registry.getItem('action', 'welcome') as { label?: string; _packageId?: string } | undefined;
    return {
      item: item && [item.label, item._packageId],
      slot: (registry.getPackageScopedItem('action', 'welcome', A) as { label?: string } | undefined)?.label,
      object: (registry.getObject('alpha_a') as { actions?: Array<{ label?: string }> } | undefined)?.actions?.map(({ label }) => label),
    };
  };
  const IN_FORCE = { item: ['customized', A], slot: 'customized', object: ['customized'] };
  const read = () => protocol.getMetaItems({ type: 'action' } as never);

  it('is served as the base\'s action from the install on, as when it is read after it', async () => {
    storeCustomization();
    await read();
    expect(held().item).toEqual(['customized', PAIR]);
    install(C);
    expect(held().item, 'another package').toEqual(['customized', PAIR]);
    installBase();
    expect(held()).toEqual(IN_FORCE);
    await read();
    expect(held(), 'read again').toEqual(IN_FORCE);
  });

  it('an install a later member of its run refuses puts it back, and the install tried again serves it', async () => {
    storeCustomization();
    await read();
    expect(() => registry.restoringOnRefusal(() => {
      installBase();
      expect(held()).toEqual(IN_FORCE);
      throw new Error('a later member of the artifact is refused');
    })).toThrow('a later member of the artifact is refused');
    expect(held().item).toEqual(['customized', PAIR]);
    installBase();
    expect(held()).toEqual(IN_FORCE);
  });

  it('deleted before the base arrives, it does not come back with it', async () => {
    storeCustomization();
    await read();
    rows.pop();
    registry.removePackageOverlaySlots('action', 'welcome', undefined, (id) => id === PAIR);
    installBase();
    expect(held()).toEqual({ item: ['alpha own', A], slot: 'alpha own', object: ['alpha own'] });
  });
});
