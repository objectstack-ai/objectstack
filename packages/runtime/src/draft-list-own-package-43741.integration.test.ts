// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A pending draft in a list read by package carries the package that HOLDS it
 * (ADR-0048, ADR-0150 D3), also while another package ships the same name.
 *
 * Package `aye` holds a draft of X; package `bee`, of another namespace and no
 * dependency of `aye`, ships X in code. The merge seats the draft under `aye`,
 * the by-name preview naming `aye` serves it under `aye`, and the list naming
 * `aye` is the read `POST /email/render` looks the draft's publish verdict up
 * by: a draft stamped `bee` is judged at `bee`, where another draft or none
 * stands.
 *
 * Cases titled `CONTROL` answer the same without that rule. A PUBLISHED item
 * of `aye` in such a list is not covered here.
 *
 * ## The composition
 *
 * A REAL `ObjectQL` over a REAL `SqlDriver` (better-sqlite3, on disk) and the
 * REAL `ObjectStackProtocolImplementation`; the rows are laid by the store and
 * hydrated by `loadMetaFromDb`, as a boot does.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/metadata-core';
import { getMetadataCreateSeed } from '@objectstack/spec/kernel';

const AYE = 'com.qa.aye';
const BEE = 'com.qa.bee';
const PAIR = `${AYE}.custom`;
const BEE_PAIR = `${BEE}.custom`;
const X = 'qa_shared_x';

type Row = Record<string, any>;
/** The keys a shipped item's envelope puts on a body: the package's, and its lock's. */
const ENVELOPE_KEYS = ['_packageId', '_packageVersion', '_provenance', '_lock', '_lockReason', '_lockDocsUrl', '_lockSource'];
/** A stored row of X: the package its column names (`null`: none), its state, and what its body adds. */
type Stored = readonly [packageId: string | null, state: 'active' | 'draft', extra?: Row];
/** The order the two packages are installed (and register what they ship) in. */
const ORDERS = [['bee first', [BEE, AYE]], ['bee last', [AYE, BEE]]] as const;

const TYPE_BODY: Record<string, Row> = {
  report: { dataset: 'qa_probe_dataset', values: ['qa_count'] },
  view: { object: 'qa_thing', viewKind: 'list', config: { type: 'grid', columns: ['name'] } },
  action: { objectName: 'qa_thing', type: 'script' },
  email_template: { locale: 'en-US', subject: 's', bodyHtml: '<p>x</p>' },
  doc: { content: 'x' },
};
const short = (packageId: unknown) => (typeof packageId === 'string' ? packageId.replace('com.qa.', '') : 'none');
const bodyOf = (type: string, label: string, extra: Row = {}): Row =>
  ({ ...((getMetadataCreateSeed(type) as Row | undefined) ?? {}), ...(TYPE_BODY[type] ?? {}), name: X, label, ...extra });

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
  readonly order: readonly string[];
  /** The packages that ship X in code. */
  readonly ships: readonly string[];
  readonly rows: readonly Stored[];
  /** What the shipped bodies add. */
  readonly shipped?: Row;
}

async function compose({ type, order, ships, rows, shipped }: Cell) {
  const dir = mkdtempSync(join(tmpdir(), 'os-43741-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
  const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
  await driver.initObjects(objects);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  cleanup.push(() => engine.destroy());
  for (const o of objects) engine.registry.registerObject(o, 'com.objectstack.platform');
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map() as any, 'env_qa', 'package-author');
  for (const id of order) {
    await protocol.installPackage({ manifest: { id, name: short(id), version: '1.0.0', type: 'app', namespace: short(id) } });
    if (ships.includes(id)) engine.registry.registerItem(type as any, bodyOf(type, `${short(id)} shipped`, shipped) as any, 'name' as any, id);
  }
  for (const [packageId, state, extra] of rows) {
    await (engine as any).insert('sys_metadata', {
      type, name: X, package_id: packageId, state, version: 1,
      metadata: JSON.stringify(bodyOf(type, `${short(packageId)} ${state}`, extra)),
    }, { context: { isSystem: true } });
  }
  await protocol.loadMetaFromDb();

  /** What a read says of the package and the lock of each item of X: every key of the envelope the item carries. */
  const envelopes = (items: readonly Row[]) => items.filter((item) => item?.name === X)
    .map((item) => Object.fromEntries(ENVELOPE_KEYS.filter((key) => key in item).map((key) => [key, item[key]])));
  /** Each item of X a read answers: its body's label, `@`, the package it is stamped with. */
  const stamps = (items: readonly Row[]) => items.filter((item) => item?.name === X)
    .map((item) => `${item.label}@${short(item._packageId)}`);
  return {
    /** Both faces of the list scoped to `packageId`, drafts previewed. */
    lists: async (packageId: string) => {
      const request = { type, packageId, previewDrafts: true };
      return {
        execution: stamps((await protocol.getMetaItemsForExecution(request)).items),
        served: stamps((await protocol.getMetaItems(request)).items),
      };
    },
    byName: async (packageId: string) => stamps([(await protocol.getMetaItem({ type, name: X, packageId, previewDrafts: true })).item]),
    /** The envelopes of X in the list scoped to `packageId`, and in the by-name preview naming it. */
    envelopesAt: async (packageId: string) => ({
      list: envelopes((await protocol.getMetaItems({ type, packageId, previewDrafts: true })).items),
      byName: envelopes([(await protocol.getMetaItem({ type, name: X, packageId, previewDrafts: true })).item]),
    }),
  };
}
const both = (...items: string[]) => ({ execution: items, served: items });

describe.each(ORDERS)('a draft of aye, X shipped by bee (%s)', (_label, order) => {
  it.each(['email_template', 'dashboard', 'report', 'view', 'doc'])(
    '%s — the list naming aye stamps the draft aye, as the by-name preview does',
    async (type) => {
      const { lists, byName } = await compose({ type, order, ships: [BEE], rows: [[AYE, 'draft']] });
      expect(await byName(AYE)).toEqual(['aye draft@aye']);
      expect(await lists(AYE)).toEqual(both('aye draft@aye'));
    },
  );

  it.each(['page', 'flow', 'action', 'permission'])('CONTROL: %s — the list and the by-name preview stamp it aye', async (type) => {
    const { lists, byName } = await compose({ type, order, ships: [BEE], rows: [[AYE, 'draft']] });
    expect(await byName(AYE)).toEqual(['aye draft@aye']);
    expect(await lists(AYE)).toEqual(both('aye draft@aye'));
  });

  it.each(['email_template', 'dashboard', 'report', 'view', 'doc'])(
    '%s — the draft wears nothing of what bee ships: no version, provenance or lock of bee, as in the by-name preview',
    async (type) => {
      const { envelopesAt } = await compose({
        type, order, ships: [BEE], shipped: { _packageVersion: '1.0.0', _lock: 'full', _lockReason: 'bee keeps it' }, rows: [[AYE, 'draft']],
      });
      expect(await envelopesAt(AYE)).toEqual({ list: [{ _packageId: AYE }], byName: [{ _packageId: AYE }] });
    },
  );

  it.each(['email_template', 'view', 'page', 'flow', 'doc'])(
    'CONTROL: %s — a draft of no package and a draft of aye\'s pair are not in aye\'s list, which holds no X',
    async (type) => {
      for (const holder of [null, PAIR]) {
        const { lists } = await compose({ type, order, ships: [BEE], rows: [[holder, 'draft']] });
        expect(await lists(AYE), short(holder)).toEqual(both());
      }
    },
  );
});

describe('a draft of bee\'s customization pair, X shipped by bee', () => {
  const order = ORDERS[0][1];
  const DECLARED = { overrides: { package: BEE, basedOn: '1.0.0' } };

  it.each(['email_template', 'dashboard', 'report', 'view', 'doc'])(
    '%s — the list naming the pair stamps the draft with the pair, as the by-name preview does, declared override or not',
    async (type) => {
      for (const extra of [{}, DECLARED]) {
        const { envelopesAt } = await compose({ type, order, ships: [BEE], rows: [[BEE_PAIR, 'draft', extra]] });
        expect(await envelopesAt(BEE_PAIR)).toEqual({ list: [{ _packageId: BEE_PAIR }], byName: [{ _packageId: BEE_PAIR }] });
      }
    },
  );

  it.each(['email_template', 'dashboard', 'report', 'view', 'doc'])(
    'CONTROL: %s — the list naming bee serves the draft of the declared override as bee\'s item', async (type) => {
      const { lists, byName } = await compose({ type, order, ships: [BEE], rows: [[BEE_PAIR, 'draft', DECLARED]] });
      expect(await byName(BEE)).toEqual(['bee.custom draft@bee']);
      expect(await lists(BEE)).toEqual(both('bee.custom draft@bee'));
    },
  );
});

describe('controls that hold in every case', () => {
  const order = ORDERS[0][1];

  it.each(['email_template', 'view', 'page', 'flow', 'doc'])(
    '%s — X published by bee as a stored row, not in code: aye\'s draft is stamped aye', async (type) => {
      const { lists } = await compose({ type, order, ships: [], rows: [[BEE, 'active'], [AYE, 'draft']] });
      expect(await lists(AYE)).toEqual(both('aye draft@aye'));
    },
  );

  it('email_template — aye and bee both ship X: the draft of aye\'s declared override previews as aye\'s item', async () => {
    const { lists } = await compose({
      type: 'email_template', order, ships: [AYE, BEE], rows: [[PAIR, 'draft', { overrides: { package: AYE, basedOn: '1.0.0' } }]],
    });
    expect(await lists(AYE)).toEqual(both('aye.custom draft@aye'));
  });
});
