// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A read of one item by name answers the same whichever package registered
 * first (ADR-0146 D8 items 1 and 2, ADR-0150 D3 and D4).
 *
 * Package `crm` ships X in code. Package `hr`, of another namespace, stores its
 * own item X. The environment stores its own customization of X, a row bound
 * to no package. The registry held hr's stored row only when that row was
 * hydrated before crm registered (`shipped last`), so a judgment counting the
 * registry's holders alone moved with the order. Since #44110 it holds that
 * row in both orders.
 *
 * ## FROM (`main` 6abe06bf over this file's composition, `dashboard` and `report`)
 *
 *  - The read, the draft read and the preview naming crm, and the list scoped
 *    to crm: the environment's row (or draft) with crm registered first; with
 *    crm registered last `409 RESOURCE_CONFLICT` naming both, the list crm's
 *    shipped body.
 *  - The draft read naming hr, where hr stores no draft: the environment's
 *    draft, or that `409`; with crm disabled `404 NO_DRAFT`, or the draft.
 *  - The draft read naming no package, hr disabled and both drafts stored:
 *    `404 NO_DRAFT` with crm registered first, the environment's draft last.
 *
 * ## TO: one answer per cell, in both orders (the tables below)
 *
 * ## The rest of the card's reads (FROM: `main` 8890abbb0 over this composition)
 *
 *  - The layered read at hr's address (naming hr, or naming no package with crm
 *    disabled): hr's stored row stood in the CODE layer too, on a `dashboard`
 *    or `report` with crm registered last only, on a `page` in both orders.
 *  - A `page` or an `app` that crm ships, with only the environment's
 *    package-less row stored: crm's item with crm registered first, that row
 *    with crm registered last, on the read, the execution read and the
 *    preview naming no package; and that row's version beside crm's item in
 *    both orders. An install of crm on the running server takes a page's or an
 *    app's row out of the registry; an agent's, a tool's, a webhook's or a
 *    picklist's stayed, and was served in place of the item crm installed.
 *
 * ## CONTROLs, the same before and after
 *
 *  - a name two packages SHIP, and a name two packages hold only as stored
 *    rows, keep `409` naming both (epic ruling 6817768147 on #32568);
 *  - a name only a disabled package holds keeps the environment's draft hidden
 *    with it (ADR-0150 D3, the 2026-11-26 note).
 *
 * ## The composition
 *
 * A REAL `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk) and the
 * REAL `ObjectStackProtocolImplementation`; the rows are laid by the store and
 * hydrated by `loadMetaFromDb`, as a boot does.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RestServer } from '@objectstack/rest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/metadata-core';
import { getMetadataCreateSeed } from '@objectstack/spec/kernel';

const CRM = 'com.qa.crm';
const HR = 'com.qa.hr';
const OPS = 'com.qa.ops';
const X = 'qa_shared_x';

type Row = Record<string, any>;
/** What a stored row is: its package (`null`: the environment's own), and its lifecycle state. */
type Stored = readonly [packageId: string | null, state: 'active' | 'draft'];

const TYPES = ['dashboard', 'report'] as const;
const KERNELS = [['environment kernel', 'env_qa'], ['no environment', undefined]] as const;
const ORDERS = ['shipped first', 'shipped last'] as const;
type Order = (typeof ORDERS)[number];

const TYPE_BODY: Record<string, Row> = { report: { dataset: 'qa_probe_dataset', values: ['qa_count'] } };
const bodyOf = (type: string, label: string): Row =>
  ({ ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), ...(TYPE_BODY[type] ?? {}), name: X, label });
const short = (packageId: string | null) => (packageId === null ? 'environment' : packageId.split('.').pop()!);
const labelOf = ([packageId, state]: Stored) => `${short(packageId)} ${state}`;
/** A stored row's checksum: what its version token is keyed on. */
const checksumOf = (stored: Stored) => `sha256:${createHash('sha256').update(labelOf(stored)).digest('hex')}`;

let cleanup: Array<() => void | Promise<void>> = [];
let warnSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
  warnSpy.mockRestore();
});

interface Cell {
  readonly type: string;
  readonly environmentId: string | undefined;
  /** The packages that ship X, each registered before or after the stored rows are hydrated. */
  readonly ships: ReadonlyArray<readonly [string, Order]>;
  readonly rows: readonly Stored[];
  readonly disabled?: readonly string[];
}

async function compose({ type, environmentId, ships, rows, disabled = [] }: Cell) {
  const dir = mkdtempSync(join(tmpdir(), 'os-43283-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  cleanup.push(() => engine.destroy());
  for (const o of objects) engine.registry.registerObject(o, 'com.objectstack.platform');
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map() as any, environmentId, 'package-author');

  for (const id of [CRM, HR, OPS]) {
    await protocol.installPackage({ manifest: { id, name: short(id), version: '1.0.0', type: 'app', namespace: short(id) } });
  }
  const ship = (order: Order) => {
    for (const [id, at] of ships) {
      if (at === order) engine.registry.registerItem(type as any, bodyOf(type, `shipped by ${short(id)}`) as any, 'name' as any, id);
    }
  };
  ship('shipped first');
  for (const stored of rows) {
    await (engine as any).insert('sys_metadata', {
      type, name: X, package_id: stored[0], state: stored[1], metadata: JSON.stringify(bodyOf(type, labelOf(stored))), version: 1, checksum: checksumOf(stored),
    }, { context: { isSystem: true } });
  }
  await protocol.loadMetaFromDb();
  ship('shipped last');
  for (const id of disabled) engine.registry.disablePackage(id);

  /** The served label, `none`, or the refusal: its code, its status and the packages it names. */
  const answer = async (run: Promise<any>): Promise<string> => {
    try {
      return (await run)?.item?.label ?? 'none';
    } catch (error: any) {
      const named = (error?.refusal?.candidates ?? []).map((c: Row) => short(c.packageId)).sort();
      return [error?.code, error?.status, ...named].join(' ');
    }
  };
  const read = (packageId?: string, extra: Row = {}) => answer(protocol.getMetaItem({ type, name: X, ...(packageId ? { packageId } : {}), ...extra }));
  return {
    engine, protocol, read,
    draft: (packageId?: string) => read(packageId, { state: 'draft' }),
    preview: (packageId?: string) => read(packageId, { previewDrafts: true }),
    list: async (packageId: string) => (await protocol.getMetaItems({ type, packageId })).items
      .filter((item: Row) => item.name === X).map((item: Row) => item.label),
    holders: () => [...(engine.registry as any).packageScopedHoldersOf(type, X, null, { includeDisabledPackages: true })].sort(),
  };
}

/** The six answers of a cell: the read, then the draft read, naming no package, crm and hr. */
type Answers = readonly [bare: string, crm: string, hr: string, bareDraft: string, crmDraft: string, hrDraft: string];
const BOTH = 'RESOURCE_CONFLICT 409 crm hr';
const NO_DRAFT = 'NO_DRAFT 404';
const ENV = 'environment active';
const ENV_DRAFT = 'environment draft';
const ACTIVE: readonly Stored[] = [[null, 'active'], [HR, 'active']];

const CELLS: ReadonlyArray<readonly [name: string, rows: readonly Stored[], byDisabled: ReadonlyArray<readonly [readonly string[], Answers]>]> = [
  ['no draft stored', ACTIVE, [
    [[], [BOTH, ENV, 'hr active', BOTH, NO_DRAFT, NO_DRAFT]],
    [[HR], [ENV, ENV, 'none', NO_DRAFT, NO_DRAFT, NO_DRAFT]],
    [[CRM], ['hr active', 'none', 'hr active', NO_DRAFT, NO_DRAFT, NO_DRAFT]],
    [[CRM, HR], ['none', 'none', 'none', NO_DRAFT, NO_DRAFT, NO_DRAFT]],
  ]],
  ['the environment\'s draft stored', [...ACTIVE, [null, 'draft']], [
    [[], [BOTH, ENV, 'hr active', BOTH, ENV_DRAFT, ENV_DRAFT]],
    [[HR], [ENV, ENV, 'none', ENV_DRAFT, ENV_DRAFT, NO_DRAFT]],
    [[CRM], ['hr active', 'none', 'hr active', ENV_DRAFT, NO_DRAFT, ENV_DRAFT]],
    [[CRM, HR], ['none', 'none', 'none', NO_DRAFT, NO_DRAFT, NO_DRAFT]],
  ]],
  ['the environment\'s draft and hr\'s stored', [...ACTIVE, [null, 'draft'], [HR, 'draft']], [
    [[], [BOTH, ENV, 'hr active', BOTH, ENV_DRAFT, 'hr draft']],
    [[HR], [ENV, ENV, 'none', ENV_DRAFT, ENV_DRAFT, NO_DRAFT]],
    [[CRM], ['hr active', 'none', 'hr active', 'hr draft', NO_DRAFT, 'hr draft']],
    [[CRM, HR], ['none', 'none', 'none', NO_DRAFT, NO_DRAFT, NO_DRAFT]],
  ]],
];

describe('[#43283] crm ships X, hr stores its own X, the environment stores its customization: one answer per address in both registration orders', () => {
  for (const type of TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const [name, rows, byDisabled] of CELLS) {
        for (const [disabled, expected] of byDisabled) {
          for (const order of ORDERS) {
            it(`${type} · ${kernel} · ${name} · disabled: ${disabled.map(short).join(' and ') || 'none'} · ${order}`, async () => {
              const p = await compose({ type, environmentId, ships: [[CRM, order]], rows, disabled });
              // [#44110] The registry holds hr's row in both orders. Until then it held it only when crm registered last.
              expect(p.holders()).toEqual([CRM, HR]);

              const addresses = [undefined, CRM, HR];
              const answers: string[] = [];
              for (const at of addresses) answers.push(await p.read(at));
              for (const at of addresses) answers.push(await p.draft(at));
              expect(answers).toEqual([...expected]);
              // The preview is the draft where the draft read serves one, the published read otherwise.
              for (const [i, at] of addresses.entries()) {
                expect(await p.preview(at), `preview at ${at ?? 'no package'}`).toBe(expected[i + 3] === NO_DRAFT ? expected[i] : expected[i + 3]);
              }
            }, 60_000);
          }
        }
      }

      for (const order of ORDERS) {
        it(`${type} · ${kernel} · ${order}: the list scoped to crm and the layered read naming crm carry the environment's row too`, async () => {
          const p = await compose({ type, environmentId, ships: [[CRM, order]], rows: [...ACTIVE, [null, 'draft']] });
          expect(await p.list(CRM)).toEqual([ENV]);
          const layered = await p.protocol.getMetaItemLayered({ type, name: X, packageId: CRM }, { withDraft: true });
          expect([layered.code?.label, layered.overlay?.label, layered.effective?.label, layered.draft?.label])
            .toEqual(['shipped by crm', ENV, ENV, ENV_DRAFT]);
        }, 60_000);
      }
    }
  }
});

describe('[#43283] the draft read beside a disabled package\'s draft gives no version: a draft save naming no package is refused there and writes neither draft', () => {
  const BESIDE: ReadonlyArray<readonly [name: string, rows: readonly Stored[]]> = [
    ['beside the environment\'s published row and hr\'s', ACTIVE],
    ['beside hr\'s published row alone', [[HR, 'active']]],
  ];
  for (const type of TYPES) {
    for (const [name, active] of BESIDE) {
      for (const order of ORDERS) {
        it(`${type} · ${name} · ${order}: version null; the draft save, pinned to it or not, is refused 409 RESOURCE_CONFLICT and both drafts stay`, async () => {
          const p = await compose({ type, environmentId: 'env_qa', ships: [[CRM, order]], rows: [...active, [null, 'draft']] });
          // Saved through the door, so the draft carries a version.
          await p.protocol.saveMetaItem({ type, name: X, packageId: HR, mode: 'draft', item: bodyOf(type, 'hr draft') });
          const hrDraft = await p.protocol.getMetaItem({ type, name: X, packageId: HR, state: 'draft' });
          expect(typeof hrDraft.version, 'hr\'s draft has a version').toBe('string');
          p.engine.registry.disablePackage(HR);

          const served = await p.protocol.getMetaItem({ type, name: X, state: 'draft' });
          expect([served.item.label, served.version]).toEqual([ENV_DRAFT, null]);
          // [#42826] The save's address is hr's draft, so the door refuses it before any version is compared.
          for (const pin of [{}, { parentVersion: served.version }, { parentVersion: hrDraft.version }]) {
            await expect(p.protocol.saveMetaItem({
              type, name: X, mode: 'draft', item: bodyOf(type, 'written over'), ...pin,
            }), JSON.stringify(pin)).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
          }

          const drafts = (await p.engine.find('sys_metadata', { where: { name: X, state: 'draft' } })) as any[];
          const labelIn = (metadata: unknown) => (typeof metadata === 'string' ? JSON.parse(metadata) : metadata as Row).label;
          expect(drafts.map((r) => [r.package_id ?? null, labelIn(r.metadata)]).sort()).toEqual([[HR, 'hr draft'], [null, ENV_DRAFT]].sort());
        }, 60_000);
      }
    }
  }
});

describe('CONTROL — two holders of one kind are refused 409 naming both, in every registration order (epic ruling 6817768147 on #32568)', () => {
  const TWO_ORDERS = ORDERS.flatMap((crm) => ORDERS.map((ops) => [[CRM, crm], [OPS, ops]] as const));
  const SHIPPERS = 'RESOURCE_CONFLICT 409 crm ops';
  for (const type of TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const ships of TWO_ORDERS) {
        const named = ships.map(([id, order]) => `${short(id)} ${order}`).join(', ');
        for (const hr of [false, true]) {
          it(`${type} · ${kernel} · two shippers (${named})${hr ? ', hr storing its own X, which is not named' : ''}: the read and the draft read naming either`, async () => {
            const p = await compose({ type, environmentId, ships, rows: [[null, 'active'], ...(hr ? [[HR, 'active'] as const] : []), [null, 'draft']] });
            for (const at of [CRM, OPS]) expect([await p.read(at), await p.draft(at)], at).toEqual([SHIPPERS, SHIPPERS]);
          }, 60_000);
        }
      }

      for (const [first, second] of [[HR, OPS], [OPS, HR]] as const) {
        it(`${type} · ${kernel} · nobody ships X, hr and ops store it (${short(first)}'s row hydrated first): the read and the draft read naming no package; the read naming either serves its own`, async () => {
          const p = await compose({ type, environmentId, ships: [], rows: [[first, 'active'], [second, 'active'], [null, 'active'], [first, 'draft'], [second, 'draft']] });
          expect(await p.read()).toBe('RESOURCE_CONFLICT 409 hr ops');
          expect(await p.draft()).toBe('RESOURCE_CONFLICT 409 hr ops');
          for (const at of [HR, OPS]) expect(await p.read(at), at).toBe(`${short(at)} active`);
        }, 60_000);
      }
    }
  }
});

describe('CONTROL — a name only a disabled package holds hides the environment\'s customization with it (ADR-0150 D3)', () => {
  for (const type of TYPES) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const hrFirst of [true, false]) {
        it(`${type} · ${kernel} · nobody ships X, hr disabled, ${hrFirst ? 'hr\'s' : 'the environment\'s'} row hydrated first: neither row, neither draft`, async () => {
          const rows: Stored[] = [[null, 'active'], [null, 'draft'], [HR, 'active'], [HR, 'draft']];
          const p = await compose({ type, environmentId, ships: [], rows: hrFirst ? [...rows].reverse() : rows, disabled: [HR] });
          for (const at of [undefined, HR]) expect([await p.read(at), await p.draft(at), await p.preview(at)], at ?? 'no package').toEqual(['none', NO_DRAFT, 'none']);
        }, 60_000);
      }
    }
  }
});

/** hr's own stored item is the overlay layer at hr's address, never the code layer: `code` is what an artifact ships (the read contract). */
describe('the layered read at hr\'s address reports hr\'s stored item as its overlay alone, in both registration orders', () => {
  const HELD: ReadonlyArray<readonly [name: string, rows: readonly Stored[]]> = [
    ['hr\'s row', [[HR, 'active']]],
    ['the environment\'s row and hr\'s', ACTIVE],
  ];
  for (const type of ['dashboard', 'report', 'page']) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const [name, rows] of HELD) {
        for (const disabled of [[], [CRM]]) {
          for (const order of ORDERS) {
            it(`${type} · ${kernel} · ${name} · disabled: ${disabled.map(short).join('') || 'none'} · ${order}`, async () => {
              const p = await compose({ type, environmentId, ships: [[CRM, order]], rows, disabled });
              // With crm disabled, hr is the one served holder, so the read naming no package reads its address.
              for (const at of disabled.length > 0 ? [HR, undefined] : [HR]) {
                const layered = await p.protocol.getMetaItemLayered({ type, name: X, ...(at ? { packageId: at } : {}) }, { withVersion: true });
                expect([layered.code, layered.overlay?.label, layered.effective?.label], at ?? 'no package').toEqual([null, 'hr active', 'hr active']);
                expect(layered.overlayVersion).toBe(await p.protocol.receiptVersion(checksumOf([HR, 'active'])));
              }
            }, 60_000);
          }
        }
      }
    }
  }
});

/** The `GET /meta/:type/:name` door over a composition's protocol. */
function httpRead(p: { protocol: any; engine: any }) {
  const nothing = () => {};
  const server = { get: nothing, post: nothing, put: nothing, delete: nothing, patch: nothing, use: nothing, listen: async () => {}, close: async () => {} };
  const rest: any = new RestServer(server as any, p.protocol, { api: { requireAuth: false } } as any, undefined, undefined, undefined, undefined, (async () => p.engine) as any);
  rest.resolveExecCtx = async () => ({ userId: 'u', isSystem: true, permissions: [], systemPermissions: ['studio.access', 'manage_metadata'], positions: [], roles: [] });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name');
  return async (type: string, query: Row = {}) => {
    const res: any = { statusCode: 200, body: undefined, header: () => res, setHeader: nothing, write: nothing, end: nothing, send: nothing };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (body: unknown) => { res.body = JSON.parse(JSON.stringify(body)); return res; };
    await route.handler({ method: 'GET', path: `/api/v1/meta/${type}/${X}`, params: { type, name: X }, query, body: {}, headers: {} }, res);
    const answered = res.body?.data ?? res.body;
    return { status: res.statusCode as number, label: (answered?.item ?? answered)?.label, version: answered?.version };
  };
}

describe('a sealed type\'s package-less row customizes nothing: the read naming no package serves the shipped item, version null, in both registration orders (epic ruling 6817768147 on #32568)', () => {
  const SHIPPED = 'shipped by crm';
  const STORED: ReadonlyArray<readonly [name: string, rows: readonly Stored[], preview: Record<string, string>]> = [
    ['the environment\'s row', [[null, 'active']], { none: SHIPPED, hr: SHIPPED }],
    ['the environment\'s row and its draft', [[null, 'active'], [null, 'draft']], { none: ENV_DRAFT, hr: ENV_DRAFT }],
    ['the environment\'s row and hr\'s draft', [[null, 'active'], [HR, 'draft']], { none: 'hr draft', hr: SHIPPED }],
  ];
  const kernelsOf = (type: string) => (type === 'page' || type === 'app' ? KERNELS : KERNELS.slice(0, 1));
  for (const type of ['page', 'app', 'dataset', 'tool']) {
    for (const [kernel, environmentId] of kernelsOf(type)) {
      for (const [name, rows, preview] of STORED) {
        for (const disabled of [[], [HR]]) {
          for (const order of ORDERS) {
            it(`${type} · ${kernel} · ${name} · disabled: ${disabled.map(short).join('') || 'none'} · ${order}`, async () => {
              const p = await compose({ type, environmentId, ships: [[CRM, order]], rows, disabled });
              const served = await p.protocol.getMetaItem({ type, name: X });
              expect([served.item.label, served.item._packageId, served.version]).toEqual([SHIPPED, CRM, null]);
              expect((await p.protocol.getMetaItemForExecution({ type, name: X })).item.label).toBe(SHIPPED);
              const previewed = preview[disabled.length > 0 ? 'hr' : 'none'];
              expect(await p.preview()).toBe(previewed);
              // Over HTTP: the same item, and no version of the declined row (the cached branch publishes none).
              const http = httpRead(p);
              const read = await http(type);
              expect([read.status, read.label, read.version ?? null]).toEqual([200, SHIPPED, null]);
              expect((await http(type, { preview: 'draft' })).label).toBe(previewed);
              // The row the answer leaves out is still removable, and a save is refused as it was.
              await expect(p.protocol.saveMetaItem({ type, name: X, mode: 'publish', item: bodyOf(type, 'saved'), parentVersion: served.version }))
                .rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
              await p.protocol.deleteMetaItem({ type, name: X });
              expect(await p.engine.find('sys_metadata', { where: { name: X, state: 'active' } })).toEqual([]);
            }, 60_000);
          }
        }
      }
    }
  }

  // The door a person takes: crm is installed on a running server that already loaded the row.
  const COLLECTION: Record<string, string> = {
    page: 'pages', app: 'apps', agent: 'agents', tool: 'tools', webhook: 'webhooks', picklist: 'picklists',
    mapping: 'mappings', book: 'books', hook: 'hooks', api: 'apis', ai_context: 'aiContexts',
  };
  for (const [type, collection] of Object.entries(COLLECTION)) {
    for (const [kernel, environmentId] of KERNELS) {
      it(`${type} · ${kernel} · crm installed after the environment's row was loaded`, async () => {
        const p = await compose({ type, environmentId, ships: [], rows: [[null, 'active']] });
        expect(await p.read(), 'before the install').toBe(ENV);
        await (p.engine as any).registerApp({
          id: CRM, name: 'crm', version: '1.0.1', type: 'app', namespace: 'crm', [collection]: [bodyOf(type, SHIPPED)],
        });
        const served = await p.protocol.getMetaItem({ type, name: X });
        expect([served.item.label, served.version, await p.preview()]).toEqual([SHIPPED, null, SHIPPED]);
      }, 60_000);
    }
  }

  // The other types the environment may not override, one row each.
  for (const type of ['mapping', 'book', 'hook', 'api', 'ai_context']) {
    for (const order of ORDERS) {
      it(`${type} · environment kernel · the environment's row · ${order}`, async () => {
        const p = await compose({ type, environmentId: 'env_qa', ships: [[CRM, order]], rows: [[null, 'active']] });
        const served = await p.protocol.getMetaItem({ type, name: X });
        const executed = await p.protocol.getMetaItemForExecution({ type, name: X });
        expect([served.item.label, served.item._packageId, served.version, executed.item.label, await p.preview()]).toEqual([SHIPPED, CRM, null, SHIPPED, SHIPPED]);
      }, 60_000);
    }
  }

  for (const type of ['page', 'app']) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const order of ORDERS) {
        it(`CONTROL ${type} · ${kernel} · crm disabled · ${order}: the name is withheld, never the environment's row`, async () => {
          const p = await compose({ type, environmentId, ships: [[CRM, order]], rows: [[null, 'active']], disabled: [CRM] });
          expect([await p.read(), await p.preview()]).toEqual(['none', 'none']);
        }, 60_000);

        it(`CONTROL ${type} · ${kernel} · crm stores a row of its own beside the environment's · ${order}: that row, with its version`, async () => {
          const p = await compose({ type, environmentId, ships: [[CRM, order]], rows: [[null, 'active'], [CRM, 'active']] });
          const served = await p.protocol.getMetaItem({ type, name: X });
          expect([served.item.label, served.version]).toEqual(['crm active', await p.protocol.receiptVersion(checksumOf([CRM, 'active']))]);
        }, 60_000);

        for (const opsOrder of ORDERS) {
          it(`CONTROL ${type} · ${kernel} · crm (${order}) and ops (${opsOrder}) ship it: 409 naming both; one disabled, the other's`, async () => {
            const p = await compose({ type, environmentId, ships: [[CRM, order], [OPS, opsOrder]], rows: [[null, 'active']] });
            expect(await p.read()).toBe('RESOURCE_CONFLICT 409 crm ops');
            p.engine.registry.disablePackage(OPS);
            const served = await p.protocol.getMetaItem({ type, name: X });
            expect([served.item.label, served.version]).toEqual([SHIPPED, null]);
          }, 60_000);
        }
      }
    }
  }

  for (const order of ORDERS) {
    it(`CONTROL dashboard · ${order}: an overlay type's package-less row stays the shipper's customization, with its version`, async () => {
      const p = await compose({ type: 'dashboard', environmentId: 'env_qa', ships: [[CRM, order]], rows: [[null, 'active']] });
      const served = await p.protocol.getMetaItem({ type: 'dashboard', name: X });
      expect([served.item.label, served.version]).toEqual([ENV, await p.protocol.receiptVersion(checksumOf([null, 'active']))]);
    }, 60_000);
  }
});
