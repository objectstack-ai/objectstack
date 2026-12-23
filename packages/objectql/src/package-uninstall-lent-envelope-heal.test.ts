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

/**
 * One process: an engine, its protocol over the stored `rows`, and its install
 * verb. With an `environmentId`, no list read hydrates the registry: the boot's
 * own load (`loadMetaFromDb`) does.
 */
function boot(rows: Row[], environmentId?: string) {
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
  const protocol = new ObjectStackProtocolImplementation(engine as never, undefined, environmentId);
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
  const hydrate = (type: string): Promise<unknown> => (environmentId === undefined
    ? protocol.getMetaItems({ type } as never)
    : protocol.loadMetaFromDb());
  const bare = (type: string) => registry.getItem(type, 'welcome', undefined, MEMBER_OF[type]) as Row | undefined;
  return { ql, registry, engine, protocol, install, hydrate, bare };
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
      const restarted = await restart(rows, type, [B]);
      p.registry.uninstallPackage(A);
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
    // again: a restart with neither serves it, bound to A. ⛔ Not a view here:
    // with B shipping the name the hydrator never lays that row (#22057); it
    // keeps a declined record of it ([#42032] `recordDeclinedViewRow`), which
    // the container pins below hold.
    if (type === 'dashboard' || type === 'report') it(`${type}, a row bound to A under a name B also ships: A then B uninstalled, the bare name serves what a restart with neither serves (L1-a R2)`, async () => {
      const rows = [storedRow(type, 'bound row', A)];
      const p = boot(rows);
      p.install(A, type);
      p.install(B, type);
      await p.hydrate(type);
      p.registry.uninstallPackage(A);
      await p.hydrate(type);
      const restarted = await restart(rows, type, []);
      p.registry.uninstallPackage(B);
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
      const restarted = await restart(rows, type, []);
      p.registry.uninstallPackage(B);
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

  // [#41033] The container's expansions under names the app shipped (its
  // default list, its form, a named form, one of its named lists) wore the
  // gone app's envelope, which the reconcile read as the app's artifact and
  // skipped until the next restart (record 7635185023, S2).
  describe('a kept view container: every list and form it expands to equals the restart after the uninstall (#41033)', () => {
    const grid = (label: string) => ({ label, type: 'grid', data: { provider: 'object', object: 'account' }, columns: [{ field: 'name' }] });
    const form = (label: string) => ({ label, type: 'simple', data: { provider: 'object', object: 'account' }, sections: [{ fields: [{ field: 'name' }] }] });
    const container = (tag: string, extra: Record<string, unknown> = {}) => ({
      list: grid(`${tag} list`), form: form(`${tag} form`), formViews: { quick_edit: form(`${tag} quick`) },
      listViews: { all_accounts: grid(`${tag} all`), ...extra },
    });
    const SHIPPED = ['account.default', 'account.all_accounts', 'account.form', 'account.quick_edit'];
    const NAMES = ['account', ...SHIPPED, 'account.admin_added'];
    const rowsOf = (packageId: string | null): Row[] => [{
      id: 'view_env', type: 'view', name: 'account', state: 'active', package_id: packageId, bundle_member: null,
      metadata: JSON.stringify({ name: 'account', ...container('env', { admin_added: grid('env admin') }) }),
    }];
    const bootC = (rows: Row[], environmentId?: string) => {
      const b = boot(rows, environmentId);
      const installA = () => b.ql.registerApp({ id: A, name: A, version: '1.0.0', type: 'app', namespace: 'alpha', views: [container('alpha own')] } as never);
      const entry = (n: string) => b.registry.getItem('view', n) as Row | undefined;
      return { ...b, installA, entry };
    };
    const restartC = async (rows: Row[], withA: boolean) => {
      const fresh = bootC(rows);
      if (withA) fresh.installA();
      await fresh.hydrate('view');
      return fresh;
    };
    const settle = () => new Promise((r) => setTimeout(r, 20)); // the reconcile's walk awaits

    for (const packageId of [null, A]) {
      const shape = packageId === null ? 'a package-less container row' : 'a container row bound to A by its own column';
      it(`${shape}: after A's uninstall each name equals a restart without A; a reinstall equals a restart with A`, async () => {
        const rows = rowsOf(packageId);
        const p = bootC(rows);
        p.installA();
        await p.hydrate('view');
        for (const n of SHIPPED) expect(p.entry(n), `PREMISE ${n}`).toMatchObject({ _packageId: A, _provenance: 'package' });
        const restarted = await restartC(rows, false);
        p.registry.uninstallPackage(A);
        for (const n of NAMES) {
          expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(restarted.entry(n));
        }
        await settle();
        for (const n of NAMES) {
          expect(p.entry(n), n).toEqual(restarted.entry(n));
          // N5 (record 7635185023): a literal, so a change that moves both readings together is red.
          expect(p.entry(n), n).toMatchObject({ _provenance: 'org' });
          expect(p.entry(n)?._packageId, n).toBe(packageId ?? undefined);
          expect(p.entry(n)?._packageVersion, n).toBeUndefined();
        }
        await p.hydrate('view');
        for (const n of NAMES) expect(p.entry(n), `${n}: a later read hydrates the same entry`).toEqual(restarted.entry(n));
        p.installA();
        await settle();
        const withA = await restartC(rows, true);
        for (const n of NAMES) expect(p.entry(n), `${n}: A reinstalled`).toEqual(withA.entry(n));
        expect(p.entry('account.all_accounts')).toMatchObject({ _packageId: A, _provenance: 'package' });
      });
    }

    // [#41033, contract review 7845757790 S2] A view item stored under the
    // shipped list's own name (the by-name override) beside the kept
    // container: the container's hand-back leaves that name to the item's own
    // record, in either store order.
    for (const order of ['container first', 'item first'] as const) {
      it(`a stored view item named account.all_accounts beside the container, ${order}: after A's uninstall each name equals a restart without A`, async () => {
        const item: Row = {
          id: 'view_item', type: 'view', name: 'account.all_accounts', state: 'active', package_id: null, bundle_member: null,
          metadata: JSON.stringify({ name: 'account.all_accounts', object: 'account', viewKind: 'list', ...grid('env item') }),
        };
        const rows = order === 'container first' ? [...rowsOf(null), item] : [item, ...rowsOf(null)];
        // The row hydrated last holds the name, in a restart as in this process.
        const holder = order === 'container first' ? 'env item' : 'env all';
        const p = bootC(rows);
        p.installA();
        await p.hydrate('view');
        expect(p.entry('account.all_accounts'), 'PREMISE: A\'s envelope').toMatchObject({ label: holder, _packageId: A, _provenance: 'package' });
        const restarted = await restartC(rows, false);
        p.registry.uninstallPackage(A);
        expect(restarted.entry('account.all_accounts')).toMatchObject({ label: holder, _provenance: 'org' });
        for (const n of NAMES) expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(restarted.entry(n));
        await settle();
        for (const n of NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
      });
    }

    // [#41033, contract review 7848699482 S3] A view item stored under the
    // shipped list's own name, bound to B by its column and first listed with
    // B installed, keeps a record under B's envelope. A, also shipping the
    // name, installed; B's uninstall leaves the name to A (the declined arm);
    // a list read lays the container's member there under A's envelope. At
    // A's uninstall the declined record holds no entry of its own row, so the
    // container's hand-back states the name. FROM: A's envelope until the
    // next restart, in either store order. TO: no app's envelope at once.
    // Item stored first, that is the restart's entry. Container stored first,
    // [#42183] the restart's entry (the item, bound to B) is laid once the
    // uninstall's own read of the store returns, with no list read.
    for (const order of ['item first', 'container first'] as const) {
      it(`a stored view item named account.all_accounts bound to B, B then A uninstalled, ${order}: the name sheds A's envelope at A's uninstall (S3)`, async () => {
        const item: Row = {
          id: 'view_item_b', type: 'view', name: 'account.all_accounts', state: 'active', package_id: B, bundle_member: null,
          metadata: JSON.stringify({ name: 'account.all_accounts', object: 'account', viewKind: 'list', ...grid('env item b') }),
        };
        const rows = order === 'container first' ? [...rowsOf(null), item] : [item, ...rowsOf(null)];
        const p = bootC(rows);
        p.ql.registerApp({
          id: B, name: B, version: '1.0.0', type: 'app', namespace: 'beta',
          viewItems: [{ name: 'account.all_accounts', object: 'account', viewKind: 'list', ...grid('beta item') }],
        } as never);
        await p.hydrate('view');
        expect(p.entry('account.all_accounts'), 'PREMISE: the item, B\'s envelope').toMatchObject({ label: 'env item b', _packageId: B, _provenance: 'package' });
        p.installA();
        p.registry.uninstallPackage(B);
        await p.hydrate('view');
        expect(p.entry('account.all_accounts'), 'PREMISE: the container\'s member, A\'s envelope').toMatchObject({ label: 'env all', _packageId: A, _provenance: 'package' });
        const restarted = await restartC(rows, false);
        p.registry.uninstallPackage(A);
        const all = 'account.all_accounts';
        expect(p.entry(all), 'in the uninstall\'s own turn').toMatchObject({ label: 'env all', _provenance: 'org' });
        expect(p.entry(all)?._packageId).toBeUndefined();
        expect(p.entry(all)?._packageVersion).toBeUndefined();
        if (order === 'item first') expect(p.entry(all), 'in the uninstall\'s own turn').toEqual(restarted.entry(all));
        await settle();
        for (const n of NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
        await p.hydrate('view');
        for (const n of NAMES) expect(p.entry(n), `${n}, after the next list read`).toEqual(restarted.entry(n));
        expect(restarted.entry(all)).toMatchObject(order === 'item first'
          ? { label: 'env all', _provenance: 'org' }
          : { label: 'env item b', _packageId: B, _provenance: 'org' });
      });
    }

    // [#42032, contract review 7845757790 M1 and 7848699482 N6] A container
    // row bound to A by its own column, under a container name B also ships.
    // B installed before the first list read: the hydrator laid no such view
    // row (#22057) and kept no record of it. B installed after it: the row's
    // record, under A's envelope, took the declined arm at A's uninstall,
    // which ran no pre-lay. Either way the reconcile expanded it as A's.
    // FROM: the names only A shipped kept A's envelope until the next
    // restart. TO: each name answers a restart with B installed, in the
    // uninstall's own turn; a name B ships stays B's.
    const C = 'com.acme.gamma';
    const installB = (q: ObjectQL) => q.registerApp({
      id: B, name: B, version: '1.0.0', type: 'app', namespace: 'beta',
      views: [{ name: 'account', listViews: { b_only: grid('beta only') } }],
    } as never);
    const installC = (q: ObjectQL) => q.registerApp({ id: C, name: C, version: '1.0.0', type: 'app', namespace: 'gamma' } as never);
    const BOUND_NAMES = [...NAMES, 'account.b_only'];
    /** A restart over `rows` with the apps installed in the order given. */
    const restartWith = async (rows: Row[], apps: ReadonlyArray<'A' | 'B' | 'C'>, environmentId?: string) => {
      const fresh = bootC(rows, environmentId);
      for (const app of apps) {
        if (app === 'A') fresh.installA();
        else if (app === 'B') installB(fresh.ql);
        else installC(fresh.ql);
      }
      await fresh.hydrate('view');
      return fresh;
    };
    // With B installed ahead of A, the bare read of the container name answers
    // B's artifact, so it is the uninstall of the row's own package, not the
    // record's lender, that hands the row back.
    for (const order of ['B installed before the first list read', 'B installed after it', 'B installed ahead of A'] as const) {
      it(`a container row bound to A under a container name B also ships, ${order}: after A's uninstall each name equals a restart with B; a reinstall equals a restart with B and A`, async () => {
        const rows = rowsOf(A);
        const p = bootC(rows);
        if (order === 'B installed ahead of A') installB(p.ql);
        p.installA();
        if (order === 'B installed before the first list read') installB(p.ql);
        await p.hydrate('view');
        if (order === 'B installed after it') installB(p.ql);
        for (const n of SHIPPED) expect(p.entry(n), `PREMISE ${n}`).toMatchObject({ _packageId: A, _provenance: 'package' });
        const restarted = await restartWith(rows, ['B']);
        p.registry.uninstallPackage(A);
        for (const n of BOUND_NAMES) expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(restarted.entry(n));
        await settle();
        for (const n of BOUND_NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
        // A literal, so a change that moves both readings together is red.
        for (const n of SHIPPED) {
          expect(p.entry(n), n).toMatchObject({ _packageId: A, _provenance: 'org' });
          expect(p.entry(n)?._packageVersion, n).toBeUndefined();
        }
        expect(p.entry('account.b_only'), 'a name B ships stays B\'s').toMatchObject({ _packageId: B, _provenance: 'package' });
        await p.hydrate('view');
        for (const n of BOUND_NAMES) expect(p.entry(n), `${n}: a later read hydrates the same entry`).toEqual(restarted.entry(n));
        p.installA();
        await settle();
        const withBA = await restartWith(rows, ['B', 'A']);
        for (const n of BOUND_NAMES) expect(p.entry(n), `${n}: A reinstalled`).toEqual(withBA.entry(n));
        expect(p.entry('account.all_accounts')).toMatchObject({ _packageId: A, _provenance: 'package' });
      });
    }

    // [#42032, contract review 7866670986 N2] …and B, not A, uninstalled. B
    // installed ahead of A: the bare read of the container name answered B's
    // artifact, so the hydrator's record names B, and B's uninstall lays the
    // kept row at once (`main` laid it at the next list read). B installed
    // after A: the record names A's artifact, B's uninstall hands nothing back,
    // and [#42183] the row is laid once the uninstall's own read of the store
    // returns (FROM: at the next list read). Either way each name then answers
    // the restart with A.
    for (const order of ['B installed ahead of A', 'B installed after A'] as const) {
      it(`N2: a container row bound to A under a container name B also ships, ${order}: B uninstalled, ${order === 'B installed ahead of A' ? 'at once' : 'once the uninstall\'s own reads return'} each name equals a restart with A`, async () => {
        const rows = rowsOf(A);
        const p = bootC(rows);
        if (order === 'B installed ahead of A') installB(p.ql);
        p.installA();
        if (order === 'B installed after A') installB(p.ql);
        await p.hydrate('view');
        expect((p.entry('account') as { list?: { label?: unknown } } | undefined)?.list?.label, 'PREMISE: the kept row is not laid in the bare slot (#22057)').not.toBe('env list');
        const withA = await restartWith(rows, ['A']);
        p.registry.uninstallPackage(B);
        expect(withA.entry('account'), 'PREMISE: a restart with A lays the kept row').toMatchObject({ list: { label: 'env list' }, _packageId: A, _provenance: 'package' });
        if (order === 'B installed ahead of A') {
          for (const n of BOUND_NAMES) expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(withA.entry(n));
        } else {
          expect(p.entry('account'), 'in the uninstall\'s own turn: not yet laid').not.toEqual(withA.entry('account'));
        }
        await settle();
        for (const n of BOUND_NAMES) expect(p.entry(n), n).toEqual(withA.entry(n));
        await p.hydrate('view');
        for (const n of BOUND_NAMES) expect(p.entry(n), `${n}, after the next list read`).toEqual(withA.entry(n));
      });
    }

    // [#42032, contract review 7866670986 N3] …and a list name the kept view
    // and B both carry (`account.all_accounts`), B installed after the first
    // list read. [#42191] B's install takes the kept view's list off that name
    // in its own turn (FROM: it stayed, under A's envelope, until the
    // reconcile's walk after A's uninstall), as a restart with A and B leaves
    // it to the packages. The name stays B's when A leaves, and every name
    // answers the restart in the uninstall's own turn.
    it('N3: a container row bound to A under a container name B also ships, with a list name both carry, B installed after the first list read: after A\'s uninstall each name equals a restart with B', async () => {
      const installBShared = (q: ObjectQL) => q.registerApp({
        id: B, name: B, version: '1.0.0', type: 'app', namespace: 'beta',
        views: [{ name: 'account', listViews: { b_only: grid('beta only'), all_accounts: grid('beta all') } }],
      } as never);
      const rows = rowsOf(A);
      const fresh = bootC(rows);
      installBShared(fresh.ql);
      await fresh.hydrate('view');
      expect(fresh.entry('account.all_accounts'), 'PREMISE: a restart answers B\'s list').toMatchObject({ label: 'beta all', _packageId: B, _provenance: 'package' });
      const both = bootC(rows);
      both.installA();
      installBShared(both.ql);
      await both.hydrate('view');
      const p = bootC(rows);
      p.installA();
      await p.hydrate('view');
      expect(p.entry('account.all_accounts'), 'PREMISE: the kept view\'s list, A\'s envelope').toMatchObject({ label: 'env all', _packageId: A, _provenance: 'package' });
      installBShared(p.ql);
      expect(p.entry('account.all_accounts'), 'in the install\'s own turn').toEqual(both.entry('account.all_accounts'));
      p.registry.uninstallPackage(A);
      for (const n of BOUND_NAMES) expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(fresh.entry(n));
      await settle();
      for (const n of BOUND_NAMES) expect(p.entry(n), n).toEqual(fresh.entry(n));
      await p.hydrate('view');
      for (const n of BOUND_NAMES) expect(p.entry(n), `${n}, after the next list read`).toEqual(fresh.entry(n));
    });

    // [#42032, contract review 7866670986 N3] The same shape at the three
    // doors the 42032 note's FROM names: the read by name, the list, and the
    // layered read. Each answers, for every name, what it answers after a
    // restart with B.
    const summary = (x: unknown) => {
      const v = x as Row | null | undefined;
      return v ? { label: v.label, _packageId: v._packageId, _provenance: v._provenance } : null;
    };
    const doors = async (proto: ObjectStackProtocolImplementation, names: readonly string[]) => {
      const listed = await proto.getMetaItems({ type: 'view' } as never) as { items?: Row[] } | Row[];
      const items = (Array.isArray(listed) ? listed : listed.items ?? []) as Row[];
      const out: Record<string, unknown> = {};
      for (const n of names) {
        const byName = await proto.getMetaItem({ type: 'view', name: n } as never).then(
          (r) => summary((r as { item?: Row }).item ?? r),
          (e: { code?: unknown; message?: unknown }) => `refused ${String(e?.code ?? e?.message)}`,
        );
        const layered = await proto.getMetaItemLayered({ type: 'view', name: n }).then(
          (l) => ({ code: summary(l.code), overlay: summary(l.overlay), effective: summary(l.effective) }),
          (e: { code?: unknown; message?: unknown }) => `refused ${String(e?.code ?? e?.message)}`,
        );
        out[n] = { byName, list: items.filter((i) => i.name === n).map(summary), layered };
      }
      return out;
    };
    for (const order of ['B installed before the first list read', 'B installed after it', 'B installed ahead of A'] as const) {
      it(`N3, the doors: a container row bound to A under a container name B also ships, ${order}: after A's uninstall the read by name, the list and the layered read equal a restart with B`, async () => {
        const rows = rowsOf(A);
        const p = bootC(rows);
        if (order === 'B installed ahead of A') installB(p.ql);
        p.installA();
        if (order === 'B installed before the first list read') installB(p.ql);
        await p.hydrate('view');
        if (order === 'B installed after it') installB(p.ql);
        const restarted = await restartWith(rows, ['B']);
        p.registry.uninstallPackage(A);
        const read = await doors(p.protocol, BOUND_NAMES);
        expect(read).toEqual(await doors(restarted.protocol, BOUND_NAMES));
        // A literal, so a change that moves both readings together is red: the by-name door serves no provenance.
        expect((read['account.all_accounts'] as { byName: unknown }).byName).toEqual({ label: 'env all', _packageId: A, _provenance: undefined });
      });
    }

    // [#42032, contract review 7866670986 M1] …and B owns the view's object,
    // the usual arrangement for this shape (a container is named after its
    // object). While A is installed the kept row copies A's shipped container
    // and expands under the loaders' names (`account.<key>`). Once A is gone
    // the lookup of A's container answers B's (or none), so the row expands
    // under its own name on B's object (`account.account`,
    // `account.account.<key>`), as a restart with B expands it. The same holds
    // for a package-less kept row, and where B ships no container. FROM: the
    // old names kept A's envelope until the next restart, where a restart
    // answers nothing there. TO: no old name wears A's envelope at once, and
    // once the uninstall's reconcile settles every view name either registry
    // holds equals a restart with B.
    const installBOwner = (q: ObjectQL, withContainer: boolean) => q.registerApp({
      id: B, name: B, version: '1.0.0', type: 'app', namespace: 'beta',
      objects: [{ name: 'account', label: 'Account', fields: { name: { name: 'name', type: 'text', label: 'Name' } } }],
      ...(withContainer ? { views: [{ name: 'account', listViews: { b_only: grid('beta only') } }] } : {}),
    } as never);
    const viewNames = (...registries: ObjectQL['registry'][]) => [...new Set(registries.flatMap((r) => (
      r.listItems('view', undefined, { includeDisabledPackages: true }) as Row[]).map((v) => String(v.name))))].sort();
    // ⛔ Not a package-less row under the name of a container B ships too: it
    // overlays the first shipper's container, B's when B came first, and is
    // no copy of A's (the #41033 pins above hold it where B ships no object).
    for (const packageId of [A, null]) {
      for (const withContainer of packageId === null ? [false] : [true, false]) {
        for (const order of ['B installed before the first list read', 'B installed after it', 'B installed ahead of A'] as const) {
          const shape = `${packageId === null ? 'a package-less container row' : 'a container row bound to A'} on an object B owns${withContainer ? ', under a container name B ships' : ''}`;
          it(`M1: ${shape}, ${order}: after A's uninstall every view name equals a restart with B`, async () => {
            const rows = rowsOf(packageId);
            const p = bootC(rows);
            if (order === 'B installed ahead of A') installBOwner(p.ql, withContainer);
            p.installA();
            if (order === 'B installed before the first list read') installBOwner(p.ql, withContainer);
            await p.hydrate('view');
            if (order === 'B installed after it') installBOwner(p.ql, withContainer);
            for (const n of SHIPPED) expect(p.entry(n), `PREMISE ${n}`).toMatchObject({ _packageId: A, _provenance: 'package' });
            const fresh = bootC(rows);
            installBOwner(fresh.ql, withContainer);
            await fresh.hydrate('view');
            expect(fresh.entry('account.account'), 'PREMISE: a restart expands the row under its own name').toMatchObject({ label: 'env list', _provenance: 'org' });
            for (const n of SHIPPED) expect(fresh.entry(n), `PREMISE: a restart answers nothing at ${n}`).toBeUndefined();
            p.registry.uninstallPackage(A);
            for (const n of SHIPPED) {
              const sitting = p.entry(n);
              expect(sitting?._provenance === 'package' && sitting._packageId === A, `${n}, in the uninstall's own turn: no envelope of A's`).toBe(false);
            }
            // The names the row expands to now answer at once; the old names
            // are retired by the reconcile's walk once its reads return.
            for (const n of viewNames(p.registry, fresh.registry)) {
              if (n === 'account' || !NAMES.includes(n)) expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(fresh.entry(n));
            }
            await settle();
            for (const n of viewNames(p.registry, fresh.registry)) expect(p.entry(n), n).toEqual(fresh.entry(n));
            if (withContainer) expect(p.entry('account.b_only'), 'a name B ships stays B\'s').toMatchObject({ _packageId: B, _provenance: 'package' });
            await p.hydrate('view');
            for (const n of viewNames(p.registry, fresh.registry)) expect(p.entry(n), `${n}: a later read hydrates the same entry`).toEqual(fresh.entry(n));
            p.installA();
            await settle();
            const withBA = bootC(rows);
            installBOwner(withBA.ql, withContainer);
            withBA.installA();
            await withBA.hydrate('view');
            for (const n of viewNames(p.registry, withBA.registry)) expect(p.entry(n), `${n}: A reinstalled`).toEqual(withBA.entry(n));
          });
        }
      }
    }

    // [#42032, contract review 7878068717 M2] …and the shape left out above:
    // a package-less row under the name of a container B ships too, on an
    // object B owns. With A gone the row overlays B's container and expands
    // under the loaders' names (`account.<key>`) as B's customization, as a
    // restart with B expands it, and nothing under `account.account`.
    for (const order of ['B installed before the first list read', 'B installed after it', 'B installed ahead of A'] as const) {
      it(`M2: a package-less container row on an object B owns, under a container name B ships, ${order}: after A's uninstall every view name equals a restart with B`, async () => {
        const rows = rowsOf(null);
        const p = bootC(rows);
        if (order === 'B installed ahead of A') installBOwner(p.ql, true);
        p.installA();
        if (order === 'B installed before the first list read') installBOwner(p.ql, true);
        await p.hydrate('view');
        if (order === 'B installed after it') installBOwner(p.ql, true);
        const fresh = bootC(rows);
        installBOwner(fresh.ql, true);
        await fresh.hydrate('view');
        expect(fresh.entry('account.all_accounts'), 'PREMISE: a restart answers the kept list under the name A shipped, as B\'s customization').toMatchObject({ label: 'env all', _packageId: B, _provenance: 'org' });
        expect(fresh.entry('account.account'), 'PREMISE: and nothing under the row\'s own name').toBeUndefined();
        p.registry.uninstallPackage(A);
        // [#42191] B installed ahead of A included: the row overlaid B's
        // container from the first read, so A's uninstall hands no record
        // back. FROM: the names only A shipped waited for the next list read
        // of views (the 41033 note's "Not moved" line).
        for (const n of viewNames(p.registry, fresh.registry)) expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(fresh.entry(n));
        await settle();
        for (const n of viewNames(p.registry, fresh.registry)) expect(p.entry(n), n).toEqual(fresh.entry(n));
        await p.hydrate('view');
        for (const n of viewNames(p.registry, fresh.registry)) expect(p.entry(n), `${n}, after the next list read`).toEqual(fresh.entry(n));
      });
    }

    // [#42032, contract review 7866670986 S1] A view item stored under one of
    // A's list names, bound to C, beside the kept package-less container: the
    // hydrator keeps a declined record of it, which holds no entry of its own
    // row. FROM: a door that handed the record back on the declined arm
    // lifted whatever the slot held, the container's list included, so the
    // name answered A's shipped list (or nothing) until the next list read of
    // views. TO: each door answers a restart with the same apps, in its own
    // turn.
    const itemC = (): Row => ({
      id: 'view_item_c', type: 'view', name: 'account.all_accounts', state: 'active', package_id: C, bundle_member: null,
      metadata: JSON.stringify({ name: 'account.all_accounts', object: 'account', viewKind: 'list', ...grid('env item c') }),
    });
    for (const order of ['container first', 'item first'] as const) {
      const rowsS1 = () => (order === 'container first' ? [...rowsOf(null), itemC()] : [itemC(), ...rowsOf(null)]);
      it(`S1, A reinstalled: a stored view item bound to C beside the container, ${order}: A uninstalled and installed again, each name equals a restart with A`, async () => {
        const rows = rowsS1();
        const p = bootC(rows);
        p.installA();
        await p.hydrate('view');
        p.registry.uninstallPackage(A);
        await settle();
        const withA = await restartWith(rows, ['A']);
        p.installA();
        for (const n of NAMES) expect(p.entry(n), `${n}, in the install's own turn`).toEqual(withA.entry(n));
        await settle();
        for (const n of NAMES) expect(p.entry(n), n).toEqual(withA.entry(n));
      });
      it(`S1, C installed: a stored view item bound to C beside the container, ${order}: C installed after the first list read, each name equals a restart with A and C`, async () => {
        const rows = rowsS1();
        const p = bootC(rows);
        p.installA();
        await p.hydrate('view');
        const withAC = await restartWith(rows, ['A', 'C']);
        installC(p.ql);
        expect(withAC.entry('account.all_accounts'), 'PREMISE: a restart answers the container\'s list').toMatchObject({ label: 'env all', _packageId: A, _provenance: 'package' });
        for (const n of NAMES) expect(p.entry(n), `${n}, in the install's own turn`).toEqual(withAC.entry(n));
        await settle();
        for (const n of NAMES) expect(p.entry(n), n).toEqual(withAC.entry(n));
      });
      it(`S1, C uninstalled: a stored view item bound to C beside the container, ${order}: C installed first, then uninstalled, each name equals a restart with A`, async () => {
        const rows = rowsS1();
        const p = bootC(rows);
        installC(p.ql);
        p.installA();
        await p.hydrate('view');
        const withA = await restartWith(rows, ['A']);
        p.registry.uninstallPackage(C);
        expect(withA.entry('account.all_accounts'), 'PREMISE: a restart answers the container\'s list').toMatchObject({ label: 'env all', _packageId: A, _provenance: 'package' });
        for (const n of NAMES) expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(withA.entry(n));
        await settle();
        for (const n of NAMES) expect(p.entry(n), n).toEqual(withA.entry(n));
      });
    }

    // [#42032, contract review 7866670986 S2] Two stored rows of one view
    // name, one saved without a package and one bound to an app (the store
    // keeps one row per package for a name). FROM: the bound row's declined
    // record took the place of the package-less row's record, so at A's
    // uninstall the package-less row was not handed back (kept A's envelope)
    // or its entry was lifted, until the next restart or list read. TO: each
    // name answers a restart, in either store order.
    const itemOf = (packageId: string | null, tag: string): Row => ({
      id: `view_item_${packageId ?? 'env'}`, type: 'view', name: 'account.all_accounts', state: 'active', package_id: packageId, bundle_member: null,
      metadata: JSON.stringify({ name: 'account.all_accounts', object: 'account', viewKind: 'list', ...grid(tag) }),
    });
    for (const order of ['package-less first', 'bound first'] as const) {
      it(`S2: a view item named account.all_accounts saved without a package beside one bound to C, ${order}: after A's uninstall the name equals a restart without A`, async () => {
        const pair = [itemOf(null, 'env item'), itemOf(C, 'env item c')];
        const rows = order === 'package-less first' ? pair : [...pair].reverse();
        const p = bootC(rows);
        p.installA();
        await p.hydrate('view');
        expect(p.entry('account.all_accounts'), 'PREMISE: the package-less item, A\'s envelope').toMatchObject({ label: 'env item', _packageId: A, _provenance: 'package' });
        const restarted = await restartWith(rows, []);
        p.registry.uninstallPackage(A);
        const all = 'account.all_accounts';
        expect(p.entry(all), 'in the uninstall\'s own turn').toEqual(restarted.entry(all));
        await settle();
        expect(p.entry(all)).toEqual(restarted.entry(all));
        await p.hydrate('view');
        expect(p.entry(all), 'after the next list read').toEqual(restarted.entry(all));
      });
      // [#42032, contract review 7878068717 S3] …and A installed again, with
      // no list read of views between. FROM, package-less first: the bound
      // row, laid over the package-less one at the uninstall, took the place
      // of that row's record, so the reinstall handed back only the bound
      // row, which it declined, and the name answered A's shipped list until
      // the next list read of views. TO: the name answers a restart with A.
      it(`S3: a view item named account.all_accounts saved without a package beside one bound to C, ${order}: A uninstalled and installed again, the name equals a restart with A`, async () => {
        const pair = [itemOf(null, 'env item'), itemOf(C, 'env item c')];
        const rows = order === 'package-less first' ? pair : [...pair].reverse();
        const p = bootC(rows);
        p.installA();
        await p.hydrate('view');
        p.registry.uninstallPackage(A);
        await settle();
        const withA = await restartWith(rows, ['A']);
        p.installA();
        const all = 'account.all_accounts';
        expect(withA.entry(all), 'PREMISE: a restart with A answers the package-less item, A\'s envelope').toMatchObject({ label: 'env item', _packageId: A, _provenance: 'package' });
        expect(p.entry(all), 'in the install\'s own turn').toEqual(withA.entry(all));
        await settle();
        expect(p.entry(all)).toEqual(withA.entry(all));
        await p.hydrate('view');
        expect(p.entry(all), 'after the next list read').toEqual(withA.entry(all));
      });
      // [#39769] …and the same reinstall over two stored containers of one
      // name. Both expand to a list A does not ship (`account.admin_added`),
      // which the declined bound row lays too, so the row laid last holds it.
      // FROM, package-less first: the carried package-less row was laid after
      // the bound one, so the name answered the package-less list until the
      // next list read of views. TO: the name answers a restart with A.
      it(`N5: a package-less container beside a container of that name bound to C, ${order}: A uninstalled and installed again, each name equals a restart with A in the install's own turn`, async () => {
        const free = rowsOf(null)[0]!;
        const bound = { ...rowsOf(C)[0]!, id: 'view_bound', metadata: JSON.stringify({ name: 'account', ...container('bound', { admin_added: grid('bound admin') }) }) };
        const rows = order === 'package-less first' ? [free, bound] : [bound, free];
        const p = bootC(rows);
        p.installA();
        await p.hydrate('view');
        p.registry.uninstallPackage(A);
        await settle();
        p.installA();
        const inTurn = NAMES.map((n) => [n, p.entry(n)]); // read before anything awaits
        const withA = await restartWith(rows, ['A']);
        const added = 'account.admin_added';
        expect(withA.entry(added), 'PREMISE: of the list only the rows declare, the row stored last answers')
          .toMatchObject({ label: order === 'package-less first' ? 'bound admin' : 'env admin' });
        expect(inTurn).toEqual(NAMES.map((n) => [n, withA.entry(n)]));
        await settle();
        expect(p.entry(added)).toEqual(withA.entry(added));
        await p.hydrate('view');
        for (const n of NAMES) expect(p.entry(n), `${n}, after the next list read`).toEqual(withA.entry(n));
      });
      it(`S2: a package-less container beside a container of that name bound to A, under a container name B ships, ${order}: after A's uninstall each name equals a restart with B`, async () => {
        const free = rowsOf(null)[0]!;
        const bound = { ...rowsOf(A)[0]!, id: 'view_bound', metadata: JSON.stringify({ name: 'account', ...container('bound', { admin_added: grid('bound admin') }) }) };
        const rows = order === 'package-less first' ? [free, bound] : [bound, free];
        const p = bootC(rows);
        p.installA();
        installB(p.ql);
        await p.hydrate('view');
        const restarted = await restartWith(rows, ['B']);
        p.registry.uninstallPackage(A);
        for (const n of BOUND_NAMES) expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(restarted.entry(n));
        await settle();
        for (const n of BOUND_NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
        await p.hydrate('view');
        for (const n of BOUND_NAMES) expect(p.entry(n), `${n}, after the next list read`).toEqual(restarted.entry(n));
      });
    }

    // [#42032, contract review 7848699482 N7] The install door's twin of S2:
    // a view item stored under the shipped list's own name beside the kept
    // container, A uninstalled and then installed again. FROM, container
    // stored first: the container's hand-back laid its member over the item,
    // and the item's record, no longer holding the slot, was dropped, so the
    // item came back only at the next list read. TO: each name answers a
    // restart with A installed, in either store order.
    for (const packageId of [null, A]) {
      for (const order of ['container first', 'item first'] as const) {
        it(`N7: a stored view item named account.all_accounts beside the container${packageId === null ? '' : ' bound to A'}, ${order}: A uninstalled and reinstalled, each name equals a restart with A`, async () => {
          const item: Row = {
            id: 'view_item', type: 'view', name: 'account.all_accounts', state: 'active', package_id: null, bundle_member: null,
            metadata: JSON.stringify({ name: 'account.all_accounts', object: 'account', viewKind: 'list', ...grid('env item') }),
          };
          const rows = order === 'container first' ? [...rowsOf(packageId), item] : [item, ...rowsOf(packageId)];
          const p = bootC(rows);
          p.installA();
          await p.hydrate('view');
          p.registry.uninstallPackage(A);
          await settle();
          const withA = await restartWith(rows, ['A']);
          p.installA();
          // The row hydrated last holds the name, in a restart as in this process.
          expect(withA.entry('account.all_accounts')).toMatchObject({ label: order === 'container first' ? 'env item' : 'env all', _packageId: A, _provenance: 'package' });
          for (const n of NAMES) expect(p.entry(n), `${n}, in the install's own turn`).toEqual(withA.entry(n));
          await settle();
          for (const n of NAMES) expect(p.entry(n), n).toEqual(withA.entry(n));
          await p.hydrate('view');
          for (const n of NAMES) expect(p.entry(n), `${n}, after the next list read`).toEqual(withA.entry(n));
        });
      }
    }

    // [#42032, contract review 7850829343 N9] A view item stored under one of
    // the names A shipped, bound to another app that does not ship that name
    // now (C: never installed, or installed without it), beside the kept
    // package-less container. The hydrator never laid that row while A
    // shipped the name (#22057), so it kept no record. FROM: at A's uninstall
    // the name answered the container's list, where a restart with the
    // container stored first answers the stored item, until the next list
    // read of views. TO: each name answers the restart at once.
    for (const cInstalled of [false, true]) {
      for (const order of ['container first', 'item first'] as const) {
        it(`N9: a stored view item named account.all_accounts bound to C (${cInstalled ? 'installed without that name' : 'never installed'}), ${order}: after A's uninstall each name equals a restart`, async () => {
          const item: Row = {
            id: 'view_item_c', type: 'view', name: 'account.all_accounts', state: 'active', package_id: C, bundle_member: null,
            metadata: JSON.stringify({ name: 'account.all_accounts', object: 'account', viewKind: 'list', ...grid('env item c') }),
          };
          const rows = order === 'container first' ? [...rowsOf(null), item] : [item, ...rowsOf(null)];
          const p = bootC(rows);
          if (cInstalled) installC(p.ql);
          p.installA();
          await p.hydrate('view');
          expect(p.entry('account.all_accounts'), 'PREMISE: the container\'s member, A\'s envelope').toMatchObject({ label: 'env all', _packageId: A, _provenance: 'package' });
          const restarted = await restartWith(rows, cInstalled ? ['C'] : []);
          p.registry.uninstallPackage(A);
          expect(restarted.entry('account.all_accounts')).toMatchObject(order === 'container first'
            ? { label: 'env item c', _packageId: C, _provenance: 'org' }
            : { label: 'env all', _provenance: 'org' });
          for (const n of NAMES) expect(p.entry(n), `${n}, in the uninstall's own turn`).toEqual(restarted.entry(n));
          await settle();
          for (const n of NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
          await p.hydrate('view');
          for (const n of NAMES) expect(p.entry(n), `${n}, after the next list read`).toEqual(restarted.entry(n));
        });
      }
    }

    it('a name B also ships is left to B, as a restart with B installed leaves it', async () => {
      const rows = rowsOf(null);
      const p = bootC(rows);
      const installB = (q: ObjectQL) => q.registerApp({
        id: B, name: B, version: '1.0.0', type: 'app', namespace: 'beta',
        views: [{ name: 'account', listViews: { all_accounts: grid('beta all') } }],
      } as never);
      p.installA();
      installB(p.ql);
      await p.hydrate('view');
      p.registry.uninstallPackage(A);
      await settle();
      const fresh = bootC(rows);
      installB(fresh.ql);
      await fresh.hydrate('view');
      for (const n of NAMES) expect(p.entry(n), n).toEqual(fresh.entry(n));
    });

    // [#41033, zone ruling on 7840130497 (A)] The heal reads
    // `expandRuntimeViewContainer` off the host the hydrator handed
    // `recordLentEnvelope`. The heal asks it before it hands the row back,
    // and the protocol's host member calls the protocol's own method, so a
    // tenant-authored expansion of the container ahead of that hand-back is
    // the heal's, through that host. [#42032, N1] The member is required by
    // type; that a host without it is refused is pinned in
    // metadata-protocol's `protocol.register-item-call-sites.test.ts`.
    it('the host the hydrator hands the heal carries expandRuntimeViewContainer: the heal expands through it before it hands the row back', async () => {
      const p = bootC(rowsOf(null));
      p.installA();
      await p.hydrate('view');
      const proto = p.protocol as unknown as Record<string, (...a: unknown[]) => unknown>;
      const expand = vi.spyOn(proto, 'expandRuntimeViewContainer');
      const handBack = vi.spyOn(proto, 'hydrateOverlayIntoRegistry');
      const warn = vi.spyOn(console, 'warn');
      try {
        p.registry.uninstallPackage(A);
        const handedBackAt = handBack.mock.invocationCallOrder[0];
        expect(handedBackAt, 'PREMISE: the heal handed the container row back').toBeDefined();
        const healAsked = expand.mock.calls.filter((call, i) => expand.mock.invocationCallOrder[i]! < handedBackAt!
          && call[0] === 'view' && (call[1] as Row).name === 'account'
          && (call[2] as { tenantAuthored?: boolean }).tenantAuthored === true);
        expect(healAsked).toHaveLength(1);
        expect(warn.mock.calls.filter((call) => String(call[0]).includes('expandRuntimeViewContainer'))).toEqual([]);
      } finally {
        expand.mockRestore();
        handBack.mockRestore();
        warn.mockRestore();
      }
      await settle();
    });

    // [#42191] B, installed first, ships a container of the row's name too, so
    // the package-less row overlays B's container and its record names B: A's
    // uninstall and A's install hand nothing back. FROM: after A's uninstall
    // the names only A shipped answered nothing, and after A's install the
    // row's own lists stood over A's, until the next list read of views, or,
    // on a kernel with an environment (its list read hydrates nothing), until
    // the next restart. TO: each name answers a restart once the event's own
    // reads return, with no list read; the container alone, in its own turn.
    const viewItem = (name: string, packageId: string | null, label: string): Row => ({
      id: `view_item_${name}`, type: 'view', name, state: 'active', package_id: packageId, bundle_member: null,
      metadata: JSON.stringify({ name, object: 'account', viewKind: 'list', ...grid(label) }),
    });
    const all = 'account.all_accounts';
    const KERNELS = [['a kernel whose list read hydrates', undefined], ['a kernel with an environment', 'env_1']] as const;
    for (const [kernel, environmentId] of KERNELS) {
      const beside: ReadonlyArray<readonly [string, () => Row[]]> = [
        ['alone', () => rowsOf(null)],
        [`before a stored item named ${all}`, () => [...rowsOf(null), viewItem(all, null, 'env item')]],
        [`after a stored item named ${all}`, () => [viewItem(all, null, 'env item'), ...rowsOf(null)]],
        [`before a stored item named ${all} bound to C`, () => [...rowsOf(null), viewItem(all, C, 'env item c')]],
        [`after a stored item named ${all} bound to C`, () => [viewItem(all, C, 'env item c'), ...rowsOf(null)]],
      ];
      for (const [stored, rowsFor] of beside) {
        for (const door of ['uninstalled', 'installed'] as const) {
          it(`[#42191] ${kernel}, B installed first, a package-less container row stored ${stored}: A ${door}, each name equals a restart with no list read`, async () => {
            const rows = rowsFor();
            const restarted = await restartWith(rows, door === 'uninstalled' ? ['B'] : ['B', 'A'], environmentId);
            const p = bootC(rows, environmentId);
            installB(p.ql);
            if (door === 'uninstalled') p.installA();
            await p.hydrate('view');
            await settle();
            expect(p.entry(all), 'PREMISE: not yet the restart\'s').not.toEqual(restarted.entry(all));
            if (door === 'uninstalled') p.registry.uninstallPackage(A);
            else p.installA();
            if (stored === 'alone') for (const n of BOUND_NAMES) expect(p.entry(n), `${n}, in the event's own turn`).toEqual(restarted.entry(n));
            await settle();
            for (const n of BOUND_NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
            // Literals, so a change that moves both readings together is red.
            if (stored === 'alone') {
              expect(p.entry(all)).toMatchObject(door === 'uninstalled'
                ? { label: 'env all', _packageId: B, _provenance: 'org' }
                : { label: 'alpha own all', _packageId: A, _provenance: 'package' });
            }
            expect(p.entry('account.b_only'), 'a name B ships stays B\'s').toMatchObject({ _packageId: B, _provenance: 'package' });
          });
        }
      }

      // [#42183] A name two stored rows contest answers the row the store
      // returns last. FROM: the hand-back laid the rows it had on record, in
      // the order this process first read them, so another of them could hold
      // the name until the next list read (or restart, as above). TO: the
      // restart's row once the uninstall's own read of the store returns.
      it(`[#42183] ${kernel}, a stored item named account.admin_added, a name no app ships, after the container: A uninstalled, each name equals a restart with no list read`, async () => {
        const rows = [...rowsOf(null), viewItem('account.admin_added', null, 'env item')];
        const restarted = await restartWith(rows, [], environmentId);
        const p = bootC(rows, environmentId);
        p.installA();
        await p.hydrate('view');
        p.registry.uninstallPackage(A);
        await settle();
        for (const n of NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
        expect(p.entry('account.admin_added')).toMatchObject({ label: 'env item', _provenance: 'org' });
      });
      it(`[#42183] ${kernel}, the store returns the rows in another order than this process first read them: A uninstalled, each name equals a restart with no list read`, async () => {
        const rows = [...rowsOf(null), viewItem(all, null, 'env item')];
        const p = bootC(rows, environmentId);
        p.installA();
        await p.hydrate('view');
        expect(p.entry(all), 'PREMISE').toMatchObject({ label: 'env item' });
        rows.reverse();
        const restarted = await restartWith(rows, [], environmentId);
        p.registry.uninstallPackage(A);
        await settle();
        for (const n of NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
        expect(p.entry(all)).toMatchObject({ label: 'env all', _provenance: 'org' });
      });
    }

    // [#42183, contract review 7955252927 S1] No query of the store is
    // ordered. Measured on the SQL driver over SQLite: a read by type runs
    // along the overlay index, so by name, and the boot's read of every active
    // row does not. A kernel with an environment is laid by its boot alone, so
    // the relay lays the views in the order of the boot's read there.
    for (const [kernel, environmentId] of KERNELS) {
      it(`[#42183] ${kernel}, a store that returns a read by type by name and the boot's read as stored: A uninstalled, each name equals a restart with no list read`, async () => {
        const rows = [viewItem(all, null, 'env item'), ...rowsOf(null)];
        const byIndex = (b: ReturnType<typeof bootC>) => {
          const plain = b.engine.find.getMockImplementation()!;
          b.engine.find.mockImplementation(async (object, opts) => {
            const hits = await plain(object, opts);
            return opts?.where?.type === undefined ? hits : [...hits].sort((x, y) => (String(x.name) < String(y.name) ? -1 : 1));
          });
          return b;
        };
        const fresh = byIndex(bootC(rows, environmentId));
        await fresh.hydrate('view');
        expect(fresh.entry(all), 'PREMISE: the row this kernel lays last').toMatchObject({ label: environmentId === undefined ? 'env item' : 'env all' });
        const p = byIndex(bootC(rows, environmentId));
        p.installA();
        await p.hydrate('view');
        p.registry.uninstallPackage(A);
        await settle();
        for (const n of NAMES) expect(p.entry(n), n).toEqual(fresh.entry(n));
      });
    }

    // [contract review 7955252927 N1] On a kernel with an environment no later
    // read would take a wrongly laid row out again.
    it('[#42183] a view deleted while the relay reads the store does not stand again', async () => {
      const gone = viewItem('account.gone', null, 'env gone');
      const rows = [...rowsOf(null), gone];
      const p = bootC(rows, 'env_1');
      type Middleware = (ctx: { object: string; operation: string }, next: () => Promise<void>) => Promise<void>;
      const middleware: Middleware[] = [];
      Object.assign(p.engine, {
        writeEpoch: { current: 0, bump: () => 0, subscribe: () => () => {} },
        registerMiddleware: (fn: Middleware) => { middleware.push(fn); },
      });
      p.installA();
      await p.hydrate('view');
      expect(p.entry('account.gone'), 'PREMISE').toMatchObject({ label: 'env gone' });
      const plain = p.engine.find.getMockImplementation()!;
      let deleted = 0;
      p.engine.find.mockImplementation(async (object, opts) => {
        const hits = await plain(object, opts);
        if (object === 'sys_metadata' && opts?.where?.type === undefined && deleted++ === 0) {
          for (const fn of middleware) await fn({ object: 'sys_metadata', operation: 'delete' }, async () => { rows.splice(rows.indexOf(gone), 1); });
          p.registry.unregisterItem('view', 'account.gone');
        }
        return hits;
      });
      p.registry.uninstallPackage(A);
      await settle();
      expect(deleted, 'the relay read again after the write').toBe(2);
      expect(p.entry('account.gone')).toBeUndefined();
      const restarted = await restartWith(rows, [], 'env_1');
      for (const n of NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
    });

    /** Reads of the type's stored rows, the relay's own read. */
    const viewReads = (p: ReturnType<typeof boot>) => p.engine.find.mock.calls.filter(([object, opts]) => (
      object === 'sys_metadata' && opts?.where?.type === 'view' && opts.where.state === 'active' && opts.where.name === undefined)).length;

    it('[#42183] the stored views are read once for the events of one turn, and not at all where no view is on record', async () => {
      const p = bootC(rowsOf(null));
      p.installA();
      await p.hydrate('view');
      await settle();
      const before = viewReads(p);
      p.registry.uninstallPackage(A);
      installB(p.ql);
      installC(p.ql);
      await settle();
      expect(viewReads(p) - before).toBe(1);

      const none = boot([storedRow('dashboard', 'env row', null)]);
      none.install(A, 'dashboard');
      await none.hydrate('dashboard');
      none.registry.uninstallPackage(A);
      await settle();
      expect(viewReads(none)).toBe(0);
    });

    it('[#42183] a failed read leaves what the event\'s own turn laid and is said once, until a read succeeds', async () => {
      const p = bootC(rowsOf(null));
      installB(p.ql);
      p.installA();
      await p.hydrate('view');
      await settle();
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const said = () => error.mock.calls.filter((call) => String(call[0]).includes('the stored views could not be read')).length;
      const working = p.engine.find.getMockImplementation()!;
      const down = async (object: string, opts?: { where?: Record<string, unknown>; limit?: number }) => {
        if (object === 'sys_metadata') throw new Error('store down');
        return working(object, opts);
      };
      try {
        p.engine.find.mockImplementation(down);
        p.registry.uninstallPackage(A);
        const inTurn = BOUND_NAMES.map((n) => [n, p.entry(n)]);
        expect(p.entry(all)).toMatchObject({ label: 'env all', _packageId: B, _provenance: 'org' });
        await settle();
        expect(BOUND_NAMES.map((n) => [n, p.entry(n)])).toEqual(inTurn);
        expect(said()).toBe(1);
        expect(String(error.mock.calls[0]![0])).toContain('store down');
        installC(p.ql);
        await settle();
        expect(said(), 'a second failure is not said again').toBe(1);
        p.engine.find.mockImplementation(working);
        p.registry.uninstallPackage(C);
        await settle();
        p.engine.find.mockImplementation(down);
        installC(p.ql);
        await settle();
        expect(said(), 'after a read that succeeded, it is').toBe(2);
      } finally {
        error.mockRestore();
      }
    });

    it('[#42183] a stored view that cannot be read does not keep the others from the restart\'s order', async () => {
      const rows = [...rowsOf(null), viewItem('account.admin_added', null, 'env item')];
      const restarted = await restartWith(rows, []);
      const p = bootC(rows);
      p.installA();
      await p.hydrate('view');
      rows.unshift({ ...viewItem('account.broken', null, 'broken'), metadata: '{' });
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        p.registry.uninstallPackage(A);
        await settle();
        for (const n of NAMES) expect(p.entry(n), n).toEqual(restarted.entry(n));
        const said = (what: string) => error.mock.calls.filter((call) => String(call[0]).includes(what)).length;
        expect(said("the stored view 'account.broken' could not be laid")).toBe(1);
        expect(said('Repair or delete that stored view')).toBe(1);
        installC(p.ql);
        await settle();
        expect(said("the stored view 'account.broken' could not be laid"), 'the same failure is not said again').toBe(1);
        // [contract review 7955252927 N2] It does not hide another failure.
        p.engine.find.mockImplementation(async () => { throw new Error('store down'); });
        p.registry.uninstallPackage(C);
        await settle();
        expect(said('the stored views could not be read')).toBe(1);
      } finally {
        error.mockRestore();
      }
    });
  });

  // [#41033, scope note 7640279529 (S9)] A package-less row the hydrator laid
  // wearing no envelope, while a package held its name, kept no record, so a
  // later lending was not followed and the uninstall handed nothing back.
  for (const type of ['dashboard', 'report', 'email_template']) {
    it(`${type}, S9: its one holder A disabled at the first list read, then enabled, then uninstalled, answers a restart without A`, async () => {
      const rows = [storedRow(type, 'env row', null)];
      const p = boot(rows);
      p.install(A, type);
      p.registry.disablePackage(A);
      await p.hydrate(type);
      expect(p.bare(type)?._packageId, 'PREMISE: laid wearing no envelope').toBeUndefined();
      p.registry.enablePackage(A);
      expect(p.bare(type), 'A enabled lends it A\'s envelope').toMatchObject({ label: 'env row', _packageId: A, _provenance: 'package' });
      p.registry.uninstallPackage(A);
      expect(p.bare(type)).toEqual(await restart(rows, type, []));
      expect(p.bare(type)).toMatchObject({ label: 'env row', _provenance: 'org' });
    });

    // CONTROL (green before #41033 too, measured by ablation): with A
    // disabled, B's install makes B the one holder served, and the
    // sole-holder heal lends B's envelope, not A's, so A's uninstall has
    // nothing of A's to hand back.
    it(`${type}, S9 CONTROL: A disabled at the first list read, B installed, then A uninstalled, answers a restart with B`, async () => {
      const rows = [storedRow(type, 'env row', null)];
      const p = boot(rows);
      p.install(A, type);
      p.registry.disablePackage(A);
      await p.hydrate(type);
      p.install(B, type);
      const restarted = await restart(rows, type, [B]);
      p.registry.uninstallPackage(A);
      expect(p.bare(type)).toEqual(restarted);
      expect(restarted).toMatchObject({ label: 'env row', _packageId: B, _provenance: 'package' });
    });

    // [#41033, contract review 7845757790 N2] …and that arm's lender, B,
    // uninstalled: B's envelope comes off, as a restart with A installed and
    // disabled answers.
    it(`${type}, S9: A disabled at the first list read, B installed, then B uninstalled, answers a restart with A disabled`, async () => {
      const rows = [storedRow(type, 'env row', null)];
      const p = boot(rows);
      p.install(A, type);
      p.registry.disablePackage(A);
      await p.hydrate(type);
      p.install(B, type);
      expect(p.bare(type), 'PREMISE: B lends it B\'s envelope').toMatchObject({ label: 'env row', _packageId: B, _provenance: 'package' });
      p.registry.uninstallPackage(B);
      const fresh = boot(rows);
      fresh.install(A, type);
      fresh.registry.disablePackage(A);
      await fresh.hydrate(type);
      expect(p.bare(type)).toEqual(fresh.bare(type));
      expect(p.bare(type)).toMatchObject({ label: 'env row', _provenance: 'org' });
      expect(p.bare(type)?._packageId).toBeUndefined();
    });

    it(`${type}, S9: A and B both installed at the first list read, then A uninstalled, answers a restart with B`, async () => {
      const rows = [storedRow(type, 'env row', null)];
      const p = boot(rows);
      p.install(A, type);
      p.install(B, type);
      await p.hydrate(type);
      expect(p.bare(type)?._packageId, 'PREMISE: two holders, no envelope').toBeUndefined();
      const restarted = await restart(rows, type, [B]);
      p.registry.uninstallPackage(A);
      expect(p.bare(type)).toEqual(restarted);
      expect(restarted).toMatchObject({ label: 'env row', _packageId: B, _provenance: 'package' });
    });
  }

  // [#41033, contract review 7845757790 S1] The record kept for a row laid
  // wearing no envelope is a package-less row's only: a row bound to A by its
  // own column, laid wearing none (A ships no item of its name), keeps no
  // record, so B's install, shipping the name, hands nothing back and the
  // registry serves the row as `main` does until the next restart.
  for (const type of ['dashboard', 'report', 'view']) {
    it(`${type}, S1: a row bound to A that wears no envelope is not handed back at B's install`, async () => {
      const rows = [storedRow(type, 'bound row', A)];
      const p = boot(rows);
      p.ql.registerApp({ id: A, name: A, version: '1.0.0', type: 'app', namespace: 'alpha' } as never);
      await p.hydrate(type);
      const before = p.bare(type);
      expect(before, 'PREMISE: the row, bound to A, no envelope').toMatchObject({ label: 'bound row', _packageId: A, _provenance: 'org' });
      const handBack = vi.spyOn(p.protocol as unknown as Record<string, (...a: unknown[]) => unknown>, 'hydrateOverlayIntoRegistry');
      try {
        p.install(B, type);
        expect(handBack).not.toHaveBeenCalled();
      } finally {
        handBack.mockRestore();
      }
      expect(p.bare(type)).toBe(before);
    });
  }

  // [#41033, scope note 7641355937] The removal heal forgot the package-less
  // row's record with the bound row's, and laid it in again wearing no
  // envelope with no record, so B's uninstall handed nothing back.
  it('email_template, the forget shape: the A-bound row deleted beside the package-less row, then B uninstalled, answers a restart with A', async () => {
    const type = 'email_template';
    // The store keeps the canonical member as `null` (`overlayMemberValue`).
    const rows: Row[] = [{ ...storedRow(type, 'env row', null), bundle_member: null }, { ...storedRow(type, 'alpha row', A), bundle_member: null }];
    const p = boot(rows);
    p.install(A, type);
    await p.hydrate(type);
    p.install(B, type);
    expect(p.bare(type), 'PREMISE: B installed takes A\'s envelope off').toEqual(await restart(rows, type, [A, B]));
    await p.protocol.deleteMetaItem({ type, name: 'welcome', packageId: A } as never);
    expect(rows.map((r) => r.package_id), 'the A-bound row alone is gone').toEqual([null]);
    const restarted = await restart(rows, type, [A]);
    p.registry.uninstallPackage(B);
    expect(p.bare(type)).toEqual(restarted);
    expect(restarted).toMatchObject({ label: 'env row', _packageId: A, _provenance: 'package' });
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
