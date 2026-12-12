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
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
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
    // [S7, record 7638356194] A delete takes the row out of the store, so the removal's heal reads what remains.
    delete: vi.fn(async (_object: string, opts?: { where?: Record<string, unknown> }) => {
      assertEngineDeleteDispatch(opts as never);
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i]!, opts?.where)) rows.splice(i, 1);
    }),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue([]),
  };
  const protocol = new ObjectStackProtocolImplementation(engine as never);
  // [S4, record 7635185023] An app manifest's `translations` is no registry
  // collection (`METADATA_ARRAY_KEYS`), so a package's translation artifact
  // is laid in under the package by the registry verb itself.
  const install = (id: string, type: string) => {
    // Ahead of the app, so its install notice finds the artifact in place.
    if (!KEY_OF[type]) registry.registerItem(type, body(type, `${id.split('.').pop()} own`), 'name', id);
    ql.registerApp({
      id, name: id, version: '1.0.0', type: 'app', namespace: id.split('.').pop()!,
      ...(KEY_OF[type] ? { [KEY_OF[type]!]: [body(type, `${id.split('.').pop()} own`)] } : {}),
    } as never);
  };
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
  for (const type of ['dashboard', 'report', 'email_template', 'view', 'translation']) {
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
      // N5 (record 7635185023): a literal, so a change that moves both readings together is red.
      expect(after).toMatchObject({ label: 'bound row', _packageId: A, _provenance: 'org' });
    });

    // [#29600, L1-a 7635151645 R1] With B shipping the name too, a restart
    // declines the A-bound row's borrowed envelope (dashboard, report) or
    // skips it (view, #22057) and serves B's own item on the bare name.
    if (type !== 'email_template') it(`${type}, a row bound to A by its own column under a name B also ships: after A's uninstall the bare name serves what a restart with B installed serves (L1-a R1)`, async () => {
      const rows = [storedRow(type, 'bound row', A)];
      const p = boot(rows);
      p.install(A, type);
      p.install(B, type);
      await p.hydrate(type);
      p.registry.uninstallPackage(A);
      const restarted = await restart(rows, type, [B]);
      expect(p.bare(type)).toEqual(restarted);
      // A translation is no type whose borrowed envelope the hydrator declines:
      // the restart registers the row itself, and the equality above is the pin.
      if (type !== 'translation') expect(restarted).toMatchObject({ label: 'beta own', _packageId: B });
      else expect(restarted).toMatchObject({ label: 'bound row', _packageId: B, _provenance: 'package' }); // N8 (record 7638015610)
      await p.hydrate(type);
      expect(p.bare(type), 'a later read hydrates the same answer').toEqual(restarted);
      // B stayed installed and A came back after it: the restart installs
      // them in that order (with no bare entry, a view's bare read falls back
      // to the first package's item in install order).
      p.install(A, type);
      expect(p.bare(type), 'and a reinstall of A answers what a restart with both installed answers')
        .toEqual(await restart(rows, type, [B, A]));
    });

    // [L1-a 7636542743, R2] …and when B leaves too, the row is handed back
    // again: a restart with neither serves it, bound to A. ⛔ Not a view:
    // with B shipping the name the hydrator never lays that row (#22057), on
    // `main` as here, so no uninstall has a record of it; the next read that
    // hydrates views lays it.
    if (type === 'dashboard' || type === 'report') it(`${type}, a row bound to A under a name B also ships: A then B uninstalled, the bare name serves what a restart with neither serves (L1-a R2)`, async () => {
      const rows = [storedRow(type, 'bound row', A)];
      const p = boot(rows);
      p.install(A, type);
      p.install(B, type);
      await p.hydrate(type);
      p.registry.uninstallPackage(A);
      await p.hydrate(type);
      p.registry.uninstallPackage(B);
      const restarted = await restart(rows, type, []);
      expect(p.bare(type)).toEqual(restarted);
      expect(restarted).toMatchObject({ label: 'bound row', _packageId: A, _provenance: 'org' });
      // …and the by-name door answers the row, as a restart's does (no 404).
      const door = async (protocol: { getMetaItem(req: unknown): Promise<unknown> }) => {
        const served = await protocol.getMetaItem({ type, name: 'welcome' }) as { item?: Row } & Row;
        return { label: (served.item ?? served).label, _packageId: (served.item ?? served)._packageId };
      };
      const fresh = boot(rows);
      await fresh.hydrate(type);
      expect(await door(p.protocol as never)).toEqual(await door(fresh.protocol as never));
      expect(await door(p.protocol as never)).toEqual({ label: 'bound row', _packageId: A });
    });

    // [record 7638356194, S6] …and B installed after A left, then A again.
    if (type === 'dashboard' || type === 'report' || type === 'view') it(`${type}, a row bound to A: A uninstalled, B (shipping the name) installed, A reinstalled, each step answers a restart's (S6)`, async () => {
      const rows = [storedRow(type, 'bound row', A)];
      const p = boot(rows);
      p.install(A, type);
      await p.hydrate(type);
      p.registry.uninstallPackage(A);
      p.install(B, type);
      expect(p.bare(type), 'B installed').toEqual(await restart(rows, type, [B]));
      p.install(A, type);
      expect(p.bare(type), 'A reinstalled').toEqual(await restart(rows, type, [B, A]));
      if (type !== 'view') expect(p.bare(type)).toMatchObject({ label: 'bound row', _packageId: A, _provenance: 'package' });
    });

    // [record 7638356194, S7] A row deleted after the heal left its name to
    // B's artifact is not laid in again from memory when B leaves.
    if (type === 'dashboard' || type === 'report') it(`${type}, a row bound to A under a name B also ships: A uninstalled, the row deleted, B uninstalled, the name answers what a restart over the remaining rows answers (S7)`, async () => {
      const rows = [storedRow(type, 'bound row', A)];
      const p = boot(rows);
      p.install(A, type);
      p.install(B, type);
      await p.hydrate(type);
      p.registry.uninstallPackage(A);
      await p.protocol.deleteMetaItem({ type, name: 'welcome', package: A } as never);
      expect(rows, 'the row is gone from the store').toEqual([]);
      p.registry.uninstallPackage(B);
      const restarted = await restart(rows, type, []);
      expect(restarted).toBeUndefined();
      expect(p.bare(type)).toEqual(restarted);
    });

    // [#38754 merged] With its install heal: B installed beside A takes the
    // package-less row's envelope off (two holders), and A's uninstall then
    // leaves B the one holder, whose envelope a restart lends it.
    it(`${type}, a package-less row: B installed beside A, then A uninstalled, answers what a restart with B answers (#38754's install heal and this heal together)`, async () => {
      const rows = [storedRow(type, 'env row', null)];
      const p = boot(rows);
      p.install(A, type);
      await p.hydrate(type);
      p.install(B, type);
      expect(p.bare(type), 'B installed').toEqual(await restart(rows, type, [A, B]));
      p.registry.uninstallPackage(A);
      expect(p.bare(type)).toEqual(await restart(rows, type, [B]));
      expect(p.bare(type)).toMatchObject({ label: 'env row', _packageId: B });
    });

    it(`${type}: a list read between the uninstall and a reinstall keeps what the reinstall rebuilds (record 7635185023, N4)`, async () => {
      const rows = [storedRow(type, 'env row', null)];
      const p = boot(rows);
      p.install(A, type);
      await p.hydrate(type);
      p.registry.uninstallPackage(A);
      await p.hydrate(type);
      p.install(A, type);
      expect(p.bare(type)).toEqual(await restart(rows, type, [A]));
      expect(p.bare(type)).toMatchObject({ label: 'env row', _packageId: A });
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

  it('a kept view container: the container and a list the administrator added equal the restart; a list the app shipped is the known gap (record 7635185023, S2)', async () => {
    const grid = (label: string) => ({ label, type: 'grid', data: { provider: 'object', object: 'account' }, columns: [{ field: 'name' }] });
    const container = (tag: string, extra: Record<string, unknown> = {}) => ({ list: grid(`${tag} list`), listViews: { all_accounts: grid(`${tag} all`), ...extra } });
    const rows: Row[] = [{
      id: 'view_env', type: 'view', name: 'account', state: 'active', package_id: null, bundle_member: null,
      metadata: JSON.stringify({ name: 'account', ...container('env', { admin_added: grid('env admin') }) }),
    }];
    const bootC = () => {
      const b = boot(rows);
      const read = (n: string) => {
        const it = b.registry.getItem('view', n) as Row | undefined;
        return it && { label: (it as any).label ?? (it as any).list?.label, _packageId: it._packageId, _provenance: it._provenance };
      };
      return { ...b, read };
    };
    const p = bootC();
    p.ql.registerApp({ id: A, name: A, version: '1.0.0', type: 'app', namespace: 'alpha', views: [container('alpha own')] } as never);
    await p.hydrate('view');
    expect(p.read('account.all_accounts'), 'PREMISE').toMatchObject({ label: 'env all', _packageId: A });
    p.registry.uninstallPackage(A);
    await new Promise((r) => setTimeout(r, 20)); // the container's expansions follow asynchronously
    const restarted = bootC();
    await restarted.hydrate('view');
    for (const n of ['account', 'account.admin_added']) {
      expect(p.read(n), n).toEqual(restarted.read(n));
      expect(p.read(n)?._packageId, n).toBeUndefined();
    }
    // KNOWN GAP (changeset "Not moved"; the seat's follow-up card): a list
    // under a name the app shipped reads as the gone app's artifact to the
    // reconcile, which skips it, until the next restart.
    expect(p.read('account.all_accounts')).toMatchObject({ label: 'env all', _packageId: A });
    expect(restarted.read('account.all_accounts')).toMatchObject({ label: 'env all', _provenance: 'org' });
  });

  it('an email template with two members: the canonical row deleted (no member named), then A uninstalled, the other member answers what a restart answers (record 7640265747, S8)', async () => {
    const zh = (label: string) => ({ ...body('email_template', label), locale: 'zh-CN' });
    // The store keeps the canonical member as `null` (`overlayMemberValue`).
    const rows: Row[] = [
      { ...storedRow('email_template', 'env en', null), bundle_member: null },
      { ...storedRow('email_template', 'env zh', null), id: 'email_template_env_zh', bundle_member: 'zh-CN', metadata: JSON.stringify(zh('env zh')) },
    ];
    const installBoth = (q: ObjectQL) => q.registerApp({
      id: A, name: A, version: '1.0.0', type: 'app', namespace: 'alpha',
      emailTemplates: [body('email_template', 'alpha own'), zh('alpha own zh')],
    } as never);
    const p = boot(rows);
    installBoth(p.ql);
    await p.hydrate('email_template');
    const zhEntry = (r: ObjectQL['registry']) => r.getItem('email_template', 'welcome', undefined, 'zh-CN') as Row | undefined;
    expect(zhEntry(p.registry), 'A installed').toMatchObject({ label: 'env zh', _packageId: A, _provenance: 'package' });
    await p.protocol.deleteMetaItem({ type: 'email_template', name: 'welcome' } as never);
    expect(rows.map((r) => r.bundle_member), 'the canonical row alone is gone').toEqual(['zh-CN']);
    p.registry.uninstallPackage(A);
    const fresh = boot(rows);
    await fresh.hydrate('email_template');
    const restarted = zhEntry(fresh.registry);
    expect(restarted).toMatchObject({ label: 'env zh', _provenance: 'org' });
    expect(zhEntry(p.registry)).toEqual(restarted);
  });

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
