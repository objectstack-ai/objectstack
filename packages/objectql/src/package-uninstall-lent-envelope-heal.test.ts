// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37500, ruling 7626610023 (A), ADR-0150 D4] A stored row the read-side
 * hydrator laid into the registry's bare slot wearing a package's envelope is
 * built again by the hydrator when that package is uninstalled, and again when
 * it is installed after that, so the uninstalling process answers what a
 * restart answers.
 *
 * FROM (main 776182de, measured before the fix): the uninstall kept the bare
 * entry (`orphanedOverlays`) wearing the gone package's `_packageId`,
 * `_packageVersion` and `_provenance: 'package'` until the next boot, for a
 * package-less row and a row bound to the package by its own `package_id`
 * column alike. The registry's bare-key artifact fallback took that entry for
 * the gone package's artifact, so a re-hydration in the same process lent it
 * the envelope again.
 *
 * "A restart" here is a fresh engine over the same stored rows and the same
 * installed packages, hydrated by the same list read.
 *
 * Why in `objectql`: the question is the real `SchemaRegistry`'s bare slot
 * after its own uninstall verb, and `metadata-protocol` tests cannot import
 * `@objectstack/objectql`. The harness is `package-scoped-heal-on-install`'s
 * (#38754). The protocol is `@objectstack/metadata-protocol`'s `dist/`, so a
 * change there is read here after that package is rebuilt.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

const A = 'com.acme.alpha';
const B = 'com.acme.beta';

const KEY_OF: Record<string, string> = { email_template: 'emailTemplates', dashboard: 'dashboards', report: 'reports', view: 'views' };
const MEMBER_OF: Record<string, string | undefined> = { email_template: 'en-US' };

const body = (type: string, label: string, extra: Record<string, unknown> = {}) => (type === 'email_template'
  ? { name: 'welcome', label, locale: 'en-US', subject: 's', bodyHtml: '<p>x</p>', ...extra }
  : { name: 'welcome', label, ...extra });

type Row = Record<string, unknown>;

/** One process: an engine, its protocol over the stored `rows`, and its install verb. */
function boot(rows: Row[]) {
  const ql = new ObjectQL();
  const registry = ql.registry;
  const matches = (row: Row, where: Record<string, unknown> | undefined) =>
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
  const protocol = new ObjectStackProtocolImplementation(engine as never);
  const install = (id: string, type: string) => ql.registerApp({
    id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()!,
    [KEY_OF[type]!]: [body(type, `${id.split('.').pop()} own`)],
  } as never);
  const hydrate = (type: string) => protocol.getMetaItems({ type } as never);
  const bare = (type: string) => registry.getItem(type, 'welcome', undefined, MEMBER_OF[type]) as Row | undefined;
  return { ql, registry, protocol, install, hydrate, bare };
}

const storedRow = (type: string, label: string, packageId: string | null, extra: Record<string, unknown> = {}): Row => ({
  id: `${type}_${packageId ?? 'env'}`, type, name: 'welcome', state: 'active', package_id: packageId,
  bundle_member: MEMBER_OF[type] ?? null, metadata: JSON.stringify(body(type, label, extra)),
});

/** A restart over `rows` with `installed` installed: the bare entry the boot's hydration composes. */
async function restart(rows: Row[], type: string, installed: readonly string[]) {
  const fresh = boot(rows);
  for (const id of installed) fresh.install(id, type);
  await fresh.hydrate(type);
  return fresh.bare(type);
}

describe('[#37500] an uninstall hands the row its package lent an envelope back to the hydrator', () => {
  // `translation` is not pinned: with the `translations` body this harness
  // builds, the hydrated row did not wear the app's envelope before the
  // uninstall, so the case would measure nothing.
  for (const type of ['dashboard', 'report', 'email_template', 'view']) {
    it(`${type}, a package-less row: after A's uninstall the bare entry is the restart's, an item of no package (FROM: A's envelope until the next boot)`, async () => {
      const rows = [storedRow(type, 'env row', null)];
      const p = boot(rows);
      p.install(A, type);
      await p.hydrate(type);
      expect(p.bare(type), 'A installed').toMatchObject({ label: 'env row', _packageId: A, _provenance: 'package' });
      p.registry.uninstallPackage(A);
      const after = p.bare(type);
      expect(after).toEqual(await restart(rows, type, []));
      expect(after).toMatchObject({ label: 'env row', _provenance: 'org' });
      expect(after?._packageId).toBeUndefined();
      expect(after?._packageVersion).toBeUndefined();
      await p.hydrate(type);
      expect(p.bare(type), 'a later read hydrates the same entry').toEqual(after);
    });

    // An email template's row bound to a package takes that package's overlay
    // slot, not the bare slot (#33127), so it is no entry this heal records.
    if (type !== 'email_template') it(`${type}, a row bound to A by its own column: after A's uninstall the bare entry is the restart's, still bound to A (contract review 7632514040, M1)`, async () => {
      const rows = [storedRow(type, 'bound row', A)];
      const p = boot(rows);
      p.install(A, type);
      await p.hydrate(type);
      p.registry.uninstallPackage(A);
      const after = p.bare(type);
      const restarted = await restart(rows, type, []);
      expect(after).toEqual(restarted);
      if (restarted !== undefined) expect(after).toMatchObject({ _packageId: A, _provenance: 'org' });
    });

    it(`${type}: a reinstall in the same process answers what a restart with A installed answers (S1)`, async () => {
      const rows = [storedRow(type, 'env row', null)];
      const p = boot(rows);
      p.install(A, type);
      await p.hydrate(type);
      p.registry.uninstallPackage(A);
      p.install(A, type);
      expect(p.bare(type)).toEqual(await restart(rows, type, [A]));
      expect(p.bare(type)).toMatchObject({ label: 'env row', _packageId: A });
    });
  }

  it('the row\'s own lock family is its own again, not the lock the package lent (N3)', async () => {
    const own = { _lock: 'none', _lockReason: 'the row\'s own', _lockSource: 'package' };
    const rows = [storedRow('dashboard', 'env row', null, own)];
    const p = boot(rows);
    p.ql.registerApp({
      id: A, name: A, version: '1.0.0', type: 'app', namespace: 'alpha',
      dashboards: [{ name: 'welcome', label: 'alpha own', _lock: 'full', _lockReason: 'shipped locked' }],
    } as never);
    await p.hydrate('dashboard');
    p.registry.uninstallPackage(A);
    expect(p.bare('dashboard')).toEqual(await restart(rows, 'dashboard', []));
  });

  it('CONTROL: the uninstall of a package that lent the entry nothing leaves the very entry', async () => {
    const rows = [storedRow('dashboard', 'env row', null)];
    const p = boot(rows);
    p.install(A, 'dashboard');
    p.ql.registerApp({ id: B, name: B, version: '1.0.0', type: 'app', namespace: 'beta' } as never);
    await p.hydrate('dashboard');
    const before = p.bare('dashboard');
    p.registry.uninstallPackage(B);
    expect(p.bare('dashboard')).toBe(before);
  });

  it('CONTROL: an entry a later registration replaced is not the heal\'s: the uninstall leaves it', async () => {
    const rows = [storedRow('dashboard', 'env row', null)];
    const p = boot(rows);
    p.install(A, 'dashboard');
    await p.hydrate('dashboard');
    const replacement = { name: 'welcome', label: 'written later', _provenance: 'org' };
    p.registry.registerItem('dashboard', replacement, 'name');
    const sitting = p.bare('dashboard');
    p.registry.uninstallPackage(A);
    expect(p.bare('dashboard')).toBe(sitting);
  });
});
