// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44110, #44111] A package's own published email template, dashboard or report
// holds its name beside a package that ships that name in code (ADR-0150 D1).
//
// Two installed packages: `com.acme.sales` ships an item in code, and
// `com.acme.desk`, which has nothing to do with it, publishes one of its own of
// the same name. Both are items. So a list has both, each under its package; a
// send names the package it speaks for and gets that package's template; and a
// caller that names none is refused with both packages named, on a serving
// environment and after a restart, whichever package came up first. Before, the
// own row was hidden behind the shipped item wherever that one was registered
// first: `desk`'s flows could not send `desk`'s template, and a list read for
// `desk` gave its item `sales`' package.
//
// The counter cases are the rows that are NOT an item of their own: a row of no
// package, a row that declares what it customizes, the row of `sales`'
// `.custom` pair, and the row of a package in `sales`' own namespace. They keep
// layering on the shipped item. A dependent of `sales` keeps getting `sales`'
// template for a name it holds no item of.
//
// The engine, the store (SQLite) and the metadata protocol are the real ones,
// and the mail service reads its templates through the loader the plugin wires.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/platform-objects/metadata';
import { EmailService } from './email-service.js';
import { createRegistryEmailTemplateLoader } from './template-loader.js';

const SALES = 'com.acme.sales';
const DESK = 'com.acme.desk';
const OTHER = 'com.acme.other';
const PAIR = `${SALES}.custom`;
const NAME = 'shared_welcome';
type Row = Record<string, any>;

const BOTH_REFUSED = `409 RESOURCE_CONFLICT ${DESK}+${SALES}`;
const TYPES = ['email_template', 'dashboard', 'report'] as const;
type ItemType = (typeof TYPES)[number] | 'page';
const COLLECTION: Record<ItemType, string> = { email_template: 'emailTemplates', dashboard: 'dashboards', report: 'reports', page: 'pages' };
const BODY: Record<ItemType, (label: string) => Row> = {
  email_template: (label) => ({ subject: label, bodyHtml: `<p>${label}</p>`, locale: 'en-US', active: true }),
  dashboard: () => ({ widgets: [] }),
  report: () => ({ type: 'summary', dataset: 'sales_facts', rows: ['title'], values: ['count'] }),
  page: () => ({ type: 'app', regions: [] }),
};
const body = (type: ItemType, label: string, extra: Row = {}): Row => ({ name: NAME, label, ...BODY[type](label), ...extra });

const cleanup: Array<() => void | Promise<void>> = [];
beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(async () => { while (cleanup.length > 0) await cleanup.pop()!(); vi.restoreAllMocks(); });

interface App { engine: ObjectQL; protocol: any; email: EmailService }
/** `namespace: null` puts it in the registry declaring none, which the install door never does: it derives one from the id. */
interface Package { id: string; namespace?: string | null; dependencies?: Row }
const DESK_PACKAGE: Package = { id: DESK, namespace: 'desk' };
const ORDERS = ['the shipper first', 'the shipper last'] as const;
type Order = (typeof ORDERS)[number];

interface Setup {
  type: ItemType;
  order: Order;
  /** The packages beside the shipper; the desk one unless named. */
  packages?: Package[];
  /** The stored rows, published through the save door; one from an earlier version, which that door refuses now, is written to the store. */
  rows?: Array<{ packageId: string | null; body: Row; earlier?: boolean }>;
  /** What the shipper ships of the name. */
  ships?: Row[];
}

async function boot(file: string): Promise<App> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  cleanup.push(() => engine.destroy());
  for (const object of objects) engine.registry.registerObject(object, 'com.objectstack.platform');
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map() as any, 'env_qa', 'package-author');
  const email = new EmailService({ transport: { send: async () => ({ messageId: 'm1' }) } as any, defaultFrom: { address: 'no-reply@acme.test' } } as any);
  email.setTemplateLoader(createRegistryEmailTemplateLoader({ protocol, registry: engine.registry as any }));
  return { engine, protocol, email };
}

/** The environment as it serves right after the publish, and again after a restart on the same store. */
async function serve({ type, order, packages = [DESK_PACKAGE], rows = [{ packageId: DESK, body: body(type, 'Desk') }], ships = [body(type, 'Sales')] }: Setup) {
  const dir = mkdtempSync(join(tmpdir(), 'os-44110-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'data.sqlite');
  const ship = (app: App) => app.engine.registerApp({
    id: SALES, name: 'sales', type: 'app', version: '1.0.0', namespace: 'sales',
    objects: [{ name: 'sales_thing', label: 'Thing', fields: { name: { type: 'text', label: 'Name' } } }],
    [COLLECTION[type]]: ships,
  });
  const install = async (app: App) => {
    for (const { id, ...rest } of packages) {
      if (rest.namespace === null) {
        (app.engine.registry as any).installPackage({ id, name: id, version: '1.0.0', type: 'app' }, 'authored');
        continue;
      }
      await app.protocol.installPackage({ manifest: { id, name: id.split('.').pop(), version: '1.0.0', type: 'app', ...rest } });
    }
  };
  const publish = async (app: App) => {
    for (const row of rows) {
      if (row.earlier) {
        await app.engine.insert('sys_metadata', {
          type, name: NAME, package_id: row.packageId, state: 'active', version: 1, metadata: JSON.stringify(row.body),
        }, { context: { isSystem: true } } as any);
        await app.protocol.loadMetaFromDb();
        continue;
      }
      await app.protocol.saveMetaItem({ type, name: NAME, item: row.body, ...(row.packageId ? { packageId: row.packageId } : {}), mode: 'publish' });
    }
  };
  // A package that depends on the shipper is installed after it.
  const needsShipper = packages.some((p) => p.dependencies?.[SALES] !== undefined);

  const live = await boot(file);
  // A boot reads its store once, which is what lets a publish write through to the registry.
  await live.protocol.loadMetaFromDb();
  if (order === 'the shipper first' || needsShipper) { ship(live); await install(live); await publish(live); }
  else { await install(live); await publish(live); ship(live); }

  const restarted = await boot(file);
  if (needsShipper) { ship(restarted); await install(restarted); await restarted.protocol.loadMetaFromDb(); }
  else if (order === 'the shipper first') { ship(restarted); await install(restarted); await restarted.protocol.loadMetaFromDb(); }
  else { await install(restarted); await restarted.protocol.loadMetaFromDb(); ship(restarted); }
  return { live, restarted };
}

const refused = (error: any): string => {
  if (typeof error?.status !== 'number' && typeof error?.code !== 'string') throw error;
  const holders = (error.refusal?.candidates ?? error.candidates ?? []).map((c: Row) => c.packageId).sort().join('+');
  return [error.status, error.code, holders].filter((part) => part !== undefined && part !== '').join(' ');
};
const answer = async (read: () => Promise<string>): Promise<string> => { try { return await read(); } catch (error) { return refused(error); } };
const shown = (item: any): string => (item ? `${item.label} of ${item._packageId ?? 'no package'}` : 'none');
const scope = (packageId?: string) => (packageId ? { packageId } : {});

const itemOf = ({ protocol }: App, type: ItemType, packageId?: string) =>
  answer(async () => shown((await protocol.getMetaItem({ type, name: NAME, ...scope(packageId) }))?.item));
const listOf = async ({ protocol }: App, type: ItemType, packageId?: string, door = 'getMetaItems') =>
  ((await protocol[door]({ type, ...scope(packageId) })).items as Row[]).filter((i) => i.name === NAME).map(shown).sort();
const sent = ({ email }: App, callerPackageId?: string, locale?: string) =>
  answer(async () => (await email.renderTemplate({ template: NAME, data: {}, ...(callerPackageId ? { callerPackageId } : {}), ...(locale ? { locale } : {}) } as any)).subject);

const states = ({ live, restarted }: { live: App; restarted: App }) => [['serving', live], ['restarted', restarted]] as const;

describe.each(ORDERS)("a package's own item beside a shipped one of its name, %s (#44110)", (order) => {
  it.each([...TYPES, 'page' as const])('%s: the lists hold both, and each package reads its own', async (type) => {
    for (const [state, app] of states(await serve({ type, order }))) {
      for (const door of ['getMetaItems', 'getMetaItemsForExecution']) {
        expect(await listOf(app, type, undefined, door), `${state} ${door}, no package`).toEqual([`Desk of ${DESK}`, `Sales of ${SALES}`]);
        expect(await listOf(app, type, DESK, door), `${state} ${door}, desk`).toContain(`Desk of ${DESK}`);
        expect(await listOf(app, type, SALES, door), `${state} ${door}, sales`).toContain(`Sales of ${SALES}`);
      }
      expect({
        desk: await itemOf(app, type, DESK), sales: await itemOf(app, type, SALES), none: await itemOf(app, type),
      }, state).toEqual({ desk: `Desk of ${DESK}`, sales: `Sales of ${SALES}`, none: BOTH_REFUSED });
    }
  }, 60_000);

  it.each(TYPES)('%s: the lists give the shipped item first, for a reader that takes the first of a name', async (type) => {
    for (const [state, app] of states(await serve({ type, order }))) {
      for (const door of ['getMetaItems', 'getMetaItemsForExecution']) {
        const holders = ((await app.protocol[door]({ type })).items as Row[]).filter((i) => i.name === NAME).map((i) => i._packageId);
        expect(holders, `${state} ${door}`).toEqual([SALES, DESK]);
      }
    }
  }, 60_000);

  it('a send gets the template of the package it names, and with none is refused naming both', async () => {
    const packages = [
      { ...DESK_PACKAGE },
      { id: OTHER, namespace: 'other' },
    ];
    for (const [state, app] of states(await serve({ type: 'email_template', order, packages }))) {
      expect({
        desk: await sent(app, DESK), sales: await sent(app, SALES), none: await sent(app), unrelated: await sent(app, OTHER),
      }, state).toEqual({ desk: 'Desk', sales: 'Sales', none: BOTH_REFUSED, unrelated: BOTH_REFUSED });
    }
  }, 60_000);

  it('a send in a language a package has no template in falls back inside that package', async () => {
    const served = await serve({
      type: 'email_template', order,
      ships: [body('email_template', 'Sales'), body('email_template', 'Sales zh', { locale: 'zh-CN' })],
    });
    for (const [state, app] of states(served)) {
      expect({ desk: await sent(app, DESK, 'zh-CN'), sales: await sent(app, SALES, 'zh-CN'), none: await sent(app, undefined, 'zh-CN') }, state)
        .toEqual({ desk: 'Desk', sales: 'Sales zh', none: BOTH_REFUSED });
    }
  }, 60_000);

  it('a package that keeps its template in one language sends it, whatever language the shipped one has', async () => {
    const served = await serve({
      type: 'email_template', order, rows: [{ packageId: DESK, body: body('email_template', 'Desk zh', { locale: 'zh-CN' }) }],
    });
    for (const [state, app] of states(served)) {
      expect({ desk: await sent(app, DESK, 'zh-CN'), sales: await sent(app, SALES) }, state).toEqual({ desk: 'Desk zh', sales: 'Sales' });
    }
  }, 60_000);

  it('the shipper disabled: its template is out of reach, and the own one is the only one', async () => {
    for (const [state, app] of states(await serve({ type: 'email_template', order }))) {
      app.engine.registry.disablePackage(SALES);
      expect({ desk: await sent(app, DESK), none: await sent(app), list: await listOf(app, 'email_template') }, state)
        .toEqual({ desk: 'Desk', none: 'Desk', list: [`Desk of ${DESK}`] });
    }
  }, 60_000);

  it('the own package disabled: the shipped template answers a send that names none', async () => {
    for (const [state, app] of states(await serve({ type: 'email_template', order }))) {
      app.engine.registry.disablePackage(DESK);
      expect({ sales: await sent(app, SALES), none: await sent(app), list: await listOf(app, 'email_template') }, state)
        .toEqual({ sales: 'Sales', none: 'Sales', list: [`Sales of ${SALES}`] });
    }
  }, 60_000);

  it('the shipper uninstalled: the own template stays, and is what every send gets', async () => {
    const { live } = await serve({ type: 'email_template', order });
    await live.protocol.deletePackage({ packageId: SALES });
    expect({ desk: await sent(live, DESK), none: await sent(live), list: await listOf(live, 'email_template') })
      .toEqual({ desk: 'Desk', none: 'Desk', list: [`Desk of ${DESK}`] });
    // A caller still naming the package that is gone does not get the other's.
    expect(await sent(live, SALES)).toBe(`409 RESOURCE_CONFLICT ${DESK}`);
  }, 60_000);

  it.each(TYPES)('%s: the shipper uninstalled: a read still naming it is refused, naming the package that holds the item', async (type) => {
    const { live } = await serve({ type, order });
    await live.protocol.deletePackage({ packageId: SALES });
    expect({ desk: await itemOf(live, type, DESK), none: await itemOf(live, type), sales: await itemOf(live, type, SALES) })
      .toEqual({ desk: `Desk of ${DESK}`, none: `Desk of ${DESK}`, sales: `409 RESOURCE_CONFLICT ${DESK}` });
  }, 60_000);

  it('an edit changes the own item alone, and a delete leaves the shipped one', async () => {
    const { live } = await serve({ type: 'email_template', order });
    await live.protocol.saveMetaItem({ type: 'email_template', name: NAME, item: body('email_template', 'Desk 2'), packageId: DESK, mode: 'publish' });
    expect({ desk: await sent(live, DESK), sales: await sent(live, SALES), none: await sent(live) })
      .toEqual({ desk: 'Desk 2', sales: 'Sales', none: BOTH_REFUSED });
    await live.protocol.deleteMetaItem({ type: 'email_template', name: NAME, packageId: DESK });
    expect({ sales: await sent(live, SALES), none: await sent(live), list: await listOf(live, 'email_template') })
      .toEqual({ sales: 'Sales', none: 'Sales', list: [`Sales of ${SALES}`] });
  }, 60_000);
});

describe('what is not an item of its own keeps layering on the shipped one (#44110)', () => {
  const declared = { overrides: { package: SALES, basedOn: '1.0.0' } };
  const COUNTER: Array<[string, Omit<Setup, 'type' | 'order'>, Row]> = [
    ["a row of no package, the environment's",
      { rows: [{ packageId: null, body: body('email_template', 'Environment'), earlier: true }] },
      { none: 'Environment', sales: 'Environment', list: [`Environment of ${SALES}`] }],
    ['a row of an unrelated package that claims to customize it, which no read serves',
      { rows: [{ packageId: DESK, body: body('email_template', 'Customized', declared), earlier: true }] },
      { none: 'Sales', sales: 'Sales', list: [`Sales of ${SALES}`] }],
    ["the row of the shipper's customization pair",
      { packages: [{ id: PAIR, namespace: 'sales_custom', dependencies: { [SALES]: '^1.0.0' } }], rows: [{ packageId: PAIR, body: body('email_template', 'Pair', declared) }] },
      { none: 'Pair', sales: 'Pair', pair: 'Pair', list: [`Pair of ${SALES}`] }],
    ['a row of a package that declares no namespace, whose names may be the shipper\'s',
      { packages: [{ id: DESK, namespace: null }], rows: [{ packageId: DESK, body: body('email_template', 'Desk'), earlier: true }] },
      { none: 'Sales', sales: 'Sales', list: [`Sales of ${SALES}`] }],
    ['a row of a package that is not installed',
      { packages: [], rows: [{ packageId: DESK, body: body('email_template', 'Desk'), earlier: true }] },
      { none: 'Sales', sales: 'Sales', list: [`Sales of ${SALES}`] }],
  ];
  it.each(COUNTER)('%s', async (_case, setup, expected) => {
    for (const [state, app] of states(await serve({ type: 'email_template', order: 'the shipper first', ...setup }))) {
      expect({
        none: await sent(app), sales: await sent(app, SALES), ...('pair' in expected ? { pair: await sent(app, PAIR) } : {}),
        list: await listOf(app, 'email_template'),
      }, state).toEqual(expected);
    }
  }, 60_000);

  it.each(ORDERS)("beside an own item, the environment's row still changes the shipped one alone, %s", async (order) => {
    const served = await serve({
      type: 'email_template', order,
      rows: [{ packageId: null, body: body('email_template', 'Environment'), earlier: true }, { packageId: DESK, body: body('email_template', 'Desk') }],
    });
    for (const [state, app] of states(served)) {
      expect({ desk: await sent(app, DESK), sales: await sent(app, SALES), none: await sent(app), list: await listOf(app, 'email_template') }, state)
        .toEqual({ desk: 'Desk', sales: 'Environment', none: BOTH_REFUSED, list: [`Desk of ${DESK}`, `Environment of ${SALES}`] });
    }
  }, 60_000);

  it.each(ORDERS)("a dependent of the shipper gets the shipper's template until it has its own, %s", async (order) => {
    const dependent = { ...DESK_PACKAGE, dependencies: { [SALES]: '^1.0.0' } };
    const without = await serve({ type: 'email_template', order, packages: [dependent], rows: [] });
    for (const [state, app] of states(without)) expect(await sent(app, DESK), state).toBe('Sales');
  }, 60_000);
});
