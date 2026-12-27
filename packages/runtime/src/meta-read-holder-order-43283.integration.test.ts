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
 * ## The save of what the read serves (FROM: `main` 854e8cb6 over this composition)
 *
 * With hr switched off and the environment's customization of crm's item
 * stored: the read naming no package served it beside the version of hr's row
 * with crm registered first, and beside `null` with crm registered last. A
 * save sending that version back was refused `409 METADATA_CONFLICT` in the
 * first order, and in the second it created a second row, bound to crm. The
 * draft read answered a version for a draft the draft save was refused at.
 *
 * ## The same doors beside hr's hidden rows (FROM: `main` b3d02b5c51)
 *
 * [#43184] The draft read gave `null` beside hr's row or draft, and the draft
 * save was refused `409 RESOURCE_CONFLICT`. Now they answer as with hr's rows
 * not stored. The save beside hr's row alone creates a row bound to crm, before
 * and after (epic ruling 6781691009): never one of no package. The draft save
 * there binds its draft to crm too, one stored under no package included.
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
  /** The packages are switched off before the stored rows are hydrated, as at a restart. */
  readonly restarted?: boolean;
}

async function compose({ type, environmentId, ships, rows, disabled = [], restarted = false }: Cell) {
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
  if (restarted) for (const id of disabled) engine.registry.disablePackage(id);
  await protocol.loadMetaFromDb();
  ship('shipped last');
  if (!restarted) for (const id of disabled) engine.registry.disablePackage(id);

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

describe('[#43283, #43184] the draft read beside a disabled package\'s draft gives the served draft\'s version, and the draft save naming no package that sends it writes that draft alone', () => {
  const BESIDE: ReadonlyArray<readonly [name: string, rows: readonly Stored[]]> = [
    ['beside the environment\'s published row and hr\'s', ACTIVE],
    ['beside hr\'s published row alone', [[HR, 'active']]],
  ];
  for (const type of TYPES) {
    for (const [name, active] of BESIDE) {
      for (const order of ORDERS) {
        it(`${type} · ${name} · ${order}: the disabled package's version is refused 409 METADATA_CONFLICT; the version read, and none, save the environment's draft`, async () => {
          const p = await compose({ type, environmentId: 'env_qa', ships: [[CRM, order]], rows: [...active, [null, 'draft']] });
          // Saved through the door, so the draft carries a version.
          await p.protocol.saveMetaItem({ type, name: X, packageId: HR, mode: 'draft', item: bodyOf(type, 'hr draft') });
          const hrDraft = await p.protocol.getMetaItem({ type, name: X, packageId: HR, state: 'draft' });
          expect(typeof hrDraft.version, 'hr\'s draft has a version').toBe('string');
          p.engine.registry.disablePackage(HR);

          const served = await p.protocol.getMetaItem({ type, name: X, state: 'draft' });
          expect([served.item.label, served.version]).toEqual([ENV_DRAFT, await p.protocol.receiptVersion(checksumOf([null, 'draft']))]);
          const save = (label: string, pin: Row = {}) => p.protocol.saveMetaItem({ type, name: X, mode: 'draft', item: bodyOf(type, label), ...pin });
          // [#43184] The save's address is the draft the read serves: hr's draft counts for neither while hr is off.
          await expect(save('written over', { parentVersion: hrDraft.version })).rejects.toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
          await save('pinned', { parentVersion: served.version });
          await save('edited');
          // Beside hr's published row alone the save binds that draft to crm, which ships X (epic ruling 6781691009).

          const drafts = (await p.engine.find('sys_metadata', { where: { name: X, state: 'draft' } })) as any[];
          const labelIn = (metadata: unknown) => (typeof metadata === 'string' ? JSON.parse(metadata) : metadata as Row).label;
          expect(drafts.map((r) => [r.package_id ?? null, labelIn(r.metadata)]).sort()).toEqual([[HR, 'hr draft'], [active.length === 1 ? CRM : null, 'edited']].sort());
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

/** The `GET` and `PUT /meta/:type/:name` doors over a composition's protocol. */
function httpDoors(p: { protocol: any; engine: any }) {
  const nothing = () => {};
  const server = { get: nothing, post: nothing, put: nothing, delete: nothing, patch: nothing, use: nothing, listen: async () => {}, close: async () => {} };
  const rest: any = new RestServer(server as any, p.protocol, { api: { requireAuth: false } } as any, undefined, undefined, undefined, undefined, (async () => p.engine) as any);
  rest.resolveExecCtx = async () => ({ userId: 'u', isSystem: true, permissions: [], systemPermissions: ['studio.access', 'manage_metadata'], positions: [], roles: [] });
  rest.registerRoutes();
  return async (method: 'GET' | 'PUT', type: string, asked: { query?: Row; headers?: Row; body?: Row } = {}) => {
    const route = rest.getRoutes().find((r: any) => r.method === method && r.path === '/api/v1/meta/:type/:name');
    const res: any = { statusCode: 200, body: undefined, header: () => res, setHeader: nothing, write: nothing, end: nothing, send: nothing };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (body: unknown) => { res.body = JSON.parse(JSON.stringify(body)); return res; };
    await route.handler({ method, path: `/api/v1/meta/${type}/${X}`, params: { type, name: X }, query: asked.query ?? {}, body: asked.body ?? {}, headers: asked.headers ?? {} }, res);
    return { status: res.statusCode as number, body: res.body?.data ?? res.body };
  };
}
function httpRead(p: { protocol: any; engine: any }) {
  const door = httpDoors(p);
  return async (type: string, query: Row = {}) => {
    const { status, body } = await door('GET', type, { query });
    return { status, label: (body?.item ?? body)?.label, version: body?.version };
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

describe('hr switched off: the read naming no package gives the version of the row it serves, and the save sending it back writes that row, in both registration orders (ADR-0146 D8 item 1, ADR-0150 D3)', () => {
  const HR_ROW: Stored = [HR, 'active'];
  const CRM_ROW: Stored = [CRM, 'active'];
  const EDITED = 'edited';
  /** `served`: the stored row the read serves (`undefined`: crm's shipped item). `writes`: the row the save writes. */
  const CELLS_OFF: ReadonlyArray<readonly [name: string, rows: readonly Stored[], served: Stored | undefined, writes: Stored]> = [
    ['the environment\'s row and hr\'s', ACTIVE, [null, 'active'], [null, 'active']],
    ['the environment\'s row and hr\'s row and draft', [...ACTIVE, [HR, 'draft']], [null, 'active'], [null, 'active']],
    ['hr\'s row alone', [HR_ROW], undefined, CRM_ROW],
    ['crm\'s own row and hr\'s', [CRM_ROW, HR_ROW], CRM_ROW, CRM_ROW],
    ['crm\'s own row, the environment\'s and hr\'s', [CRM_ROW, ...ACTIVE], CRM_ROW, CRM_ROW],
  ];
  const labelIn = (metadata: unknown) => (typeof metadata === 'string' ? JSON.parse(metadata) : metadata as Row).label;
  const rowsOf = async (p: { engine: any }, state: 'active' | 'draft') => ((await p.engine.find('sys_metadata', { where: { name: X, state } })) as any[])
    .map((r) => `${short(r.package_id ?? null)}: ${labelIn(r.metadata)}`).sort();
  /** The stored rows once `written` holds `label`. */
  const after = (rows: readonly Stored[], written: Stored, label: string) => [
    ...rows.filter((r) => r[1] === 'active' && r[0] !== written[0]).map((r) => `${short(r[0])}: ${labelOf(r)}`), `${short(written[0])}: ${label}`,
  ].sort();

  for (const type of [...TYPES, 'email_template']) {
    for (const [kernel, environmentId] of KERNELS) {
      for (const [name, rows, served, writes] of CELLS_OFF) {
        for (const order of ORDERS) {
          for (const restarted of [false, true]) {
            it(`${type} · ${kernel} · ${name} · ${order}${restarted ? ' · hr off at the restart' : ''}`, async () => {
              const p = await compose({ type, environmentId, ships: [[CRM, order]], rows, disabled: [HR], restarted });
              const version = served === undefined ? null : await p.protocol.receiptVersion(checksumOf(served));
              const layers = () => p.protocol.getMetaItemLayered({ type, name: X }, { withVersion: true });
              const save = (label: string, pin: Row) => p.protocol.saveMetaItem({ type, name: X, mode: 'publish', item: bodyOf(type, label), ...pin });

              const read = await p.protocol.getMetaItem({ type, name: X });
              expect([read.item.label, read.version]).toEqual([served === undefined ? 'shipped by crm' : labelOf(served), version]);
              const layered = await layers();
              expect([layered.overlay?.label, layered.overlayVersion]).toEqual([served === undefined ? undefined : labelOf(served), version]);
              expect(layered.effective.label).toBe(read.item.label);

              // Saved with the version read, twice: the second save sends what the read answers after the first.
              const receipt = await save(EDITED, { parentVersion: read.version });
              expect(await rowsOf(p, 'active')).toEqual(after(rows, writes, EDITED));
              const reread = await p.protocol.getMetaItem({ type, name: X });
              expect([reread.item.label, reread.version, (await layers()).overlayVersion]).toEqual([EDITED, receipt.version, receipt.version]);
              await save('edited again', { parentVersion: reread.version });
              expect(await rowsOf(p, 'active')).toEqual(after(rows, writes, 'edited again'));

              // The version still guards the row: the one read first names it no more.
              await expect(save('stale', { parentVersion: read.version })).rejects.toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
              expect(await rowsOf(p, 'active')).toEqual(after(rows, writes, 'edited again'));
            }, 60_000);
          }
        }
      }

      if (type === 'dashboard') for (const order of ORDERS) {
        it(`${type} · ${kernel} · ${order} · two packages switched off, each storing its own X: the environment's row is read, with its version, and saved`, async () => {
          const rows: readonly Stored[] = [...ACTIVE, [OPS, 'active']];
          const p = await compose({ type, environmentId, ships: [[CRM, order]], rows, disabled: [HR, OPS] });
          const read = await p.protocol.getMetaItem({ type, name: X });
          expect([read.item.label, read.version]).toEqual([ENV, await p.protocol.receiptVersion(checksumOf([null, 'active']))]);
          await p.protocol.saveMetaItem({ type, name: X, mode: 'publish', item: bodyOf(type, EDITED), parentVersion: read.version });
          expect(await rowsOf(p, 'active')).toEqual(after(rows, [null, 'active'], EDITED));
        }, 60_000);

        it(`${type} · ${kernel} · ${order} · a draft save naming no package writes the environment's draft, before the save and after it, and one naming crm writes crm's`, async () => {
          const p = await compose({ type, environmentId, ships: [[CRM, order]], rows: ACTIVE, disabled: [HR] });
          const save = (mode: 'draft' | 'publish', at: Row = {}) => p.protocol.saveMetaItem({ type, name: X, mode, item: bodyOf(type, EDITED), ...at });
          await save('draft');
          expect(await rowsOf(p, 'draft')).toEqual([`environment: ${EDITED}`]);
          await save('publish');
          await save('draft');
          expect(await rowsOf(p, 'draft')).toEqual([`environment: ${EDITED}`]);
          await save('draft', { packageId: CRM });
          expect(await rowsOf(p, 'draft')).toEqual([`crm: ${EDITED}`, `environment: ${EDITED}`]);
          expect(await rowsOf(p, 'active')).toEqual([`environment: ${EDITED}`, 'hr: hr active']);
        }, 60_000);

        // A first write: `parentVersion: null` is `If-None-Match: *` over REST.
        for (const [pin, first] of [['parentVersion: null', { parentVersion: null }], ['createOnly', { createOnly: true }]] as const) {
          it(`${type} · ${kernel} · ${order} · a first write (${pin}) is refused over the environment's row, and accepted where none is stored`, async () => {
            const cell = { type, environmentId, ships: [[CRM, order]], disabled: [HR] } as const;
            const save = (p: Awaited<ReturnType<typeof compose>>) => p.protocol.saveMetaItem({ type, name: X, mode: 'publish', item: bodyOf(type, EDITED), ...first });
            const customized = await compose({ ...cell, rows: ACTIVE });
            const stored = await rowsOf(customized, 'active');
            await expect(save(customized)).rejects.toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
            expect(await rowsOf(customized, 'active')).toEqual(stored);
            const plain = await compose({ ...cell, rows: [HR_ROW] });
            await save(plain);
            expect(await rowsOf(plain, 'active')).toEqual(after([HR_ROW], CRM_ROW, EDITED));
          }, 60_000);
        }
      }

      for (const order of ORDERS) {
        it(`${type} · ${kernel} · ${order}: the save naming no version, the save sending the layered read's, and the delete sending the read's act on the served row`, async () => {
          const cell = { type, environmentId, ships: [[CRM, order]], rows: ACTIVE, disabled: [HR] } as const;
          const item = bodyOf(type, EDITED);
          const unpinned = await compose(cell);
          await unpinned.protocol.saveMetaItem({ type, name: X, mode: 'publish', item });
          expect(await rowsOf(unpinned, 'active')).toEqual([`environment: ${EDITED}`, 'hr: hr active']);

          const fromLayers = await compose(cell);
          const { overlayVersion } = await fromLayers.protocol.getMetaItemLayered({ type, name: X }, { withVersion: true });
          await fromLayers.protocol.saveMetaItem({ type, name: X, mode: 'publish', item, parentVersion: overlayVersion });
          expect(await rowsOf(fromLayers, 'active')).toEqual([`environment: ${EDITED}`, 'hr: hr active']);

          const removed = await compose(cell);
          await removed.protocol.deleteMetaItem({ type, name: X, parentVersion: (await removed.protocol.getMetaItem({ type, name: X })).version });
          expect(await rowsOf(removed, 'active')).toEqual(['hr: hr active']);
        }, 60_000);

        it(`${type} · ${kernel} · ${order} · over HTTP: the version of ?layers=true${type === 'dashboard' ? ', and of the plain read' : ''}, sent as If-Match, saves the served row`, async () => {
          // The plain read of a report or an email template publishes no version over HTTP (its cached branch).
          for (const query of type === 'dashboard' ? [{ layers: 'true' }, {}] : [{ layers: 'true' }]) {
            const p = await compose({ type, environmentId, ships: [[CRM, order]], rows: ACTIVE, disabled: [HR] });
            const door = httpDoors(p);
            const { status, body } = await door('GET', type, { query });
            const version = 'overlayVersion' in body ? body.overlayVersion : body.version;
            expect([status, version]).toEqual([200, await p.protocol.receiptVersion(checksumOf([null, 'active']))]);
            const saved = await door('PUT', type, { headers: { 'if-match': `"${version}"` }, body: bodyOf(type, EDITED) });
            expect(saved.status, JSON.stringify(saved.body)).toBe(200);
            expect(await rowsOf(p, 'active')).toEqual([`environment: ${EDITED}`, 'hr: hr active']);
          }
        }, 60_000);

        for (const [name, rows] of [['hr\'s row', [HR_ROW]], ['the environment\'s row and hr\'s', ACTIVE]] as const) {
          it(`${type} · ${kernel} · ${order} · the environment's draft beside ${name}: its version, which the draft save and the discard naming no package accept`, async () => {
            const p = await compose({ type, environmentId, ships: [[CRM, order]], rows: [...rows, [null, 'draft']], disabled: [HR] });
            const draft = await p.protocol.getMetaItem({ type, name: X, state: 'draft' });
            expect([draft.item.label, draft.version]).toEqual([ENV_DRAFT, await p.protocol.receiptVersion(checksumOf([null, 'draft']))]);
            const receipt = await p.protocol.saveMetaItem({ type, name: X, mode: 'draft', item: bodyOf(type, EDITED), parentVersion: draft.version });
            // Beside hr's row alone the draft is crm's customization, so the save binds it to crm (epic ruling 6781691009).
            expect(await rowsOf(p, 'draft')).toEqual([`${rows.length === 1 ? 'crm' : 'environment'}: ${EDITED}`]);
            await p.protocol.deleteMetaItem({ type, name: X, state: 'draft', parentVersion: receipt.version });
            expect([await rowsOf(p, 'draft'), await rowsOf(p, 'active')]).toEqual([[], rows.map((r) => `${short(r[0])}: ${labelOf(r)}`).sort()]);
          }, 60_000);
        }

        it(`CONTROL ${type} · ${kernel} · ${order} · hr stores no published row: the environment's draft keeps its version and its save`, async () => {
          const p = await compose({ type, environmentId, ships: [[CRM, order]], rows: [[null, 'active'], [null, 'draft']], disabled: [HR] });
          const draft = await p.protocol.getMetaItem({ type, name: X, state: 'draft' });
          expect(draft.version).toBe(await p.protocol.receiptVersion(checksumOf([null, 'draft'])));
          await p.protocol.saveMetaItem({ type, name: X, mode: 'draft', item: bodyOf(type, EDITED), parentVersion: draft.version });
          expect(await rowsOf(p, 'draft')).toEqual([`environment: ${EDITED}`]);
        }, 60_000);

        it(`CONTROL ${type} · ${kernel} · ${order} · hr on: the read and the save are refused 409 naming both, and nothing is written`, async () => {
          const p = await compose({ type, environmentId, ships: [[CRM, order]], rows: ACTIVE });
          expect(await p.read()).toBe(BOTH);
          await expect(p.protocol.saveMetaItem({ type, name: X, mode: 'publish', item: bodyOf(type, EDITED) })).rejects.toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
          expect(await rowsOf(p, 'active')).toEqual(['environment: environment active', 'hr: hr active']);
        }, 60_000);
      }
    }
  }
});
