// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D2, D4.7] The default visibility an administrator sets on an
 * installed app's object is judged on its own: a stored `object_extension` row
 * of the app's paired `.custom` package keeps its `sharingModel` in force
 * whatever the registry answers about the row's other keys. No field of a
 * refused row is served (the field-`type` ruling, #16319), and a value that is
 * none of the key's three serves the object `private`.
 *
 * One case per registration door that refuses an extension, at each seam that
 * registers a stored row: the boot hydration, the delete resync and the
 * write-through. The subject is the REAL registry (its doors and its fold)
 * behind the metadata protocol's own seams, so this file lives in objectql,
 * the one direction that holds both halves.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fieldsBesideApp } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from './engine.js';

const BASE = 'com.example.crm';
const PAIR = `${BASE}.custom`;
const OTHER_CUSTOM = 'com.example.other.custom';
const VENDOR = 'com.example.addon';
const DEAL = 'crm_deal';
const LINE = 'crm_deal_line';

type Model = 'private' | 'public_read' | 'public_read_write';
type Body = Record<string, unknown>;

const text = { type: 'text' };
const appManifest = (sharingModel: Model) => ({
  id: BASE, name: 'crm', version: '4.0.0', type: 'app', namespace: 'crm',
  objects: [
    { name: DEAL, label: 'Deal', sharingModel, fields: { title: text } },
    {
      name: LINE, label: 'Deal line', sharingModel: 'controlled_by_parent',
      fields: {
        deal: { type: 'master_detail', reference: DEAL, required: true },
        currency_code: text,
        unit_code: text,
        amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
        quantity: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'unit_code' } },
      },
    },
  ],
});
const bare = (id: string) => ({ id, name: id.replace(/\W/g, '_'), version: '1.0.0', type: 'app', namespace: id.replace(/\W/g, '_'), dependencies: { [BASE]: '^4' } });

const summaryOver = (field: string) => ({
  type: 'summary', summaryOperations: { object: LINE, function: 'sum', field },
});

/** One body per registration door that refuses an extension. `note__c` is a field nothing refuses. */
const DOORS: ReadonlyArray<{ door: string; keys: Body }> = [
  { door: 'a field with an unknown type', keys: { fields: { note__c: text, odd__c: { type: 'not_a_type' } } } },
  { door: 'a field with no type', keys: { fields: { note__c: text, odd__c: { label: 'Odd' } } } },
  { door: 'a default row scope', keys: { fields: { note__c: text }, defaultRowScope: 'mine' } },
  { door: 'membership keys', keys: { fields: { note__c: text }, membershipKeys: ['title'] } },
  { door: 'a roll-up over a per-record currency', keys: { fields: { note__c: text, odd__c: summaryOver('amount') } } },
  { door: 'a roll-up over a per-record unit', keys: { fields: { note__c: text, odd__c: summaryOver('quantity') } } },
];

/** The engine with the app and the pair installed, over `rows` as the store holds them. */
function environment(app: Model, bodies: ReadonlyArray<{ body: Body; packageId?: string }>) {
  const ql = new ObjectQL();
  ql.registry.logLevel = 'silent';
  ql.registerApp(appManifest(app) as never);
  for (const id of [PAIR, OTHER_CUSTOM, VENDOR]) ql.registerApp(bare(id) as never);
  const store = {
    rows: bodies.map(({ body, packageId = PAIR }, i) => ({
      id: `r_${i}`, type: 'object_extension', name: DEAL, organization_id: null, package_id: packageId,
      state: 'active', version: 1, metadata: JSON.stringify({ extend: DEAL, ...body }),
    })),
  };
  vi.spyOn(ql, 'find').mockImplementation(async (object: string, query?: { where?: Record<string, unknown> }) => (
    object === 'sys_metadata'
      ? store.rows.filter((row) => Object.entries(query?.where ?? {}).every(([k, v]) => (row as Record<string, unknown>)[k] === v))
      : []
  ) as never);
  const protocol = new ObjectStackProtocolImplementation(ql as never, () => new Map(), undefined) as any;
  const served = () => ql.registry.getObject(DEAL) as { sharingModel?: string; fields: Record<string, unknown> };
  return { ql, protocol, store, served };
}

let errorLines: string[];
let warnLines: string[];
beforeEach(() => {
  errorLines = [];
  warnLines = [];
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errorLines.push(a.map(String).join(' ')); });
  vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warnLines.push(a.map(String).join(' ')); });
});
afterEach(() => vi.restoreAllMocks());

const notRegistered = () => errorLines.filter((l) => l.includes('[metadata_extension_not_registered]'));

/** The app's value, the customer's: tighter, tighter but not owner-only, and wider. */
const VALUES: ReadonlyArray<{ app: Model; customer: Model }> = [
  { app: 'public_read_write', customer: 'private' },
  { app: 'public_read_write', customer: 'public_read' },
  { app: 'private', customer: 'public_read_write' },
];

describe.each(DOORS)('[ADR-0168 D2] the customer\'s default visibility stands beside $door', ({ keys }) => {
  it.each(VALUES)('boot: the app ships $app, the customer set $customer, and $customer is served', async ({ app, customer }) => {
    const { protocol, served } = environment(app, [{ body: { ...keys, sharingModel: customer, basedOn: '4.0.0' } }]);
    const result = await protocol.loadMetaFromDb();

    expect(result.errors).toBe(1);
    expect(served().sharingModel).toBe(customer);
    // The refused row's fields stay out, whole.
    expect(Object.keys(served().fields)).not.toContain('note__c');
    expect(Object.keys(served().fields)).not.toContain('odd__c');
    const lines = notRegistered();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`object_extension/${DEAL}`);
    expect(lines[0]).toContain(`\`${customer}\``);
  });

  it('delete resync: the remaining row\'s value is served', async () => {
    const { protocol, served } = environment('public_read_write', [{ body: { ...keys, sharingModel: 'private' } }]);
    await protocol.resyncStoredObjectExtensions(DEAL);
    expect(served().sharingModel).toBe('private');
    expect(Object.keys(served().fields)).not.toContain('note__c');
  });

  it('a value that is none of the three serves the object private', async () => {
    const { protocol, served } = environment('public_read_write', [{ body: { ...keys, sharingModel: 'team_only' } }]);
    await protocol.loadMetaFromDb();
    expect(served().sharingModel).toBe('private');
    expect(notRegistered()[0]).toContain('`private`');
  });

  it('CONTROL: a row that sets no default visibility leaves the app\'s, and the object is served as with no row', async () => {
    const without = environment('public_read_write', []).served();
    const { protocol, served } = environment('public_read_write', [{ body: keys }]);
    await protocol.loadMetaFromDb();
    expect(served().sharingModel).toBe('public_read_write');
    expect(served()).toEqual(without);
  });

  it('the row counts as not read, at the boot and after a delete resync, until it is corrected or deleted', async () => {
    for (const seam of ['loadMetaFromDb', 'resyncStoredObjectExtensions'] as const) {
      const { protocol, store, ql, served } = environment('public_read_write', [{ body: keys }]);
      const beside = () => fieldsBesideApp(ql.registry as never, BASE)(DEAL);
      expect([...beside()!.keys()]).toEqual([]);
      await protocol[seam](DEAL);
      expect(beside()).toBeUndefined();
      const refused = store.rows;
      store.rows = refused.map((row) => ({ ...row, metadata: JSON.stringify({ extend: DEAL, fields: { note__c: text } }) }));
      await protocol.resyncStoredObjectExtensions(DEAL);
      expect([...beside()!.keys()]).toEqual(['note__c']);
      expect(Object.keys(served().fields)).toContain('note__c');
      store.rows = refused;
      await protocol.resyncStoredObjectExtensions(DEAL);
      expect(beside()).toBeUndefined();
      store.rows = [];
      await protocol.resyncStoredObjectExtensions(DEAL);
      expect([...beside()!.keys()]).toEqual([]);
      expect(ql.registry.getObjectContributors(DEAL).filter((c) => c.packageId === PAIR)).toEqual([]);
    }
  });
});

describe('[ADR-0168 D3.1] a write follows the same rule', () => {
  const refusedKeys = DOORS[4]!.keys;
  const write = (protocol: any, body: Body) => protocol.applyRegistryWriteThrough({
    type: 'object_extension', name: DEAL, item: { extend: DEAL, ...body }, packageId: PAIR, organizationId: null,
  });

  it('the value written is served at once', async () => {
    const { protocol, served } = environment('public_read_write', []);
    await write(protocol, { ...refusedKeys, sharingModel: 'private' });
    expect(served().sharingModel).toBe('private');
    await write(protocol, { ...refusedKeys, sharingModel: 'public_read' });
    expect(served().sharingModel).toBe('public_read');
  });

  it('a write that takes the value off serves the app\'s again', async () => {
    const { protocol, served } = environment('private', []);
    await write(protocol, { ...refusedKeys, sharingModel: 'public_read_write' });
    expect(served().sharingModel).toBe('public_read_write');
    await write(protocol, refusedKeys);
    expect(served().sharingModel).toBe('private');
  });

  it('a refused write over a row that stands leaves the object served as it was, and counts as not read', async () => {
    const { protocol, served, ql } = environment('public_read_write', []);
    const beside = () => fieldsBesideApp(ql.registry as never, BASE)(DEAL);
    await write(protocol, { fields: { note__c: text }, priority: 350 });
    const before = served();
    const layer = () => ql.registry.getObjectContributors(DEAL).find((c) => c.packageId === PAIR)!;
    expect([...beside()!.keys()]).toEqual(['note__c']);
    for (let i = 0; i < 2; i++) {
      await write(protocol, refusedKeys);
      expect(served()).toEqual(before);
      expect(layer().priority).toBe(350);
      expect(beside()).toBeUndefined();
    }
    await write(protocol, { fields: { note__c: text } });
    expect([...beside()!.keys()]).toEqual(['note__c']);
  });

  it('a corrected row registers whole', async () => {
    const { protocol, served } = environment('public_read_write', []);
    await write(protocol, { ...refusedKeys, sharingModel: 'private' });
    await write(protocol, { fields: { note__c: text }, sharingModel: 'private' });
    expect(served().sharingModel).toBe('private');
    expect(Object.keys(served().fields)).toContain('note__c');
  });

  it('deleting the row serves the app\'s value again', async () => {
    const { protocol, store, served } = environment('public_read_write', [{ body: { ...refusedKeys, sharingModel: 'private' } }]);
    await protocol.loadMetaFromDb();
    expect(served().sharingModel).toBe('private');
    store.rows = [];
    await protocol.resyncStoredObjectExtensions(DEAL);
    expect(served().sharingModel).toBe('public_read_write');
  });
});

describe('CONTROLS: which rows set a default visibility is unchanged', () => {
  const refused = { ...DOORS[0]!.keys, sharingModel: 'private' };

  it.each([OTHER_CUSTOM, VENDOR])('a row of %s, which is not the app\'s pair, changes nothing', async (packageId) => {
    const { protocol, served } = environment('public_read_write', [{ body: refused, packageId }]);
    await protocol.loadMetaFromDb();
    expect(served().sharingModel).toBe('public_read_write');
  });

  it('an object that takes no adjustment is served as declared', async () => {
    const { protocol, store, ql } = environment('public_read_write', [{ body: { ...DOORS[0]!.keys, sharingModel: 'private' } }]);
    store.rows = store.rows.map((row) => ({ ...row, name: LINE, metadata: JSON.stringify({ extend: LINE, ...refused }) }));
    await protocol.loadMetaFromDb();
    expect((ql.registry.getObject(LINE) as { sharingModel?: string }).sharingModel).toBe('controlled_by_parent');
  });

  it('a row nothing refuses registers whole, with no line', async () => {
    const { protocol, served } = environment('public_read_write', [{ body: { fields: { note__c: text }, sharingModel: 'private' } }]);
    expect((await protocol.loadMetaFromDb()).errors).toBe(0);
    expect(served().sharingModel).toBe('private');
    expect(Object.keys(served().fields)).toContain('note__c');
    expect(notRegistered()).toEqual([]);
  });
});

describe('[ADR-0168 D4.7] the not-read mark reaches exactly the rule: a customization package the registry refuses', () => {
  // A refused row that sets no default visibility — the no-key arm, where the mark is left.
  const noKeyRefused = { ...DOORS[0]!.keys };
  const markedNotRead = (ql: ReturnType<typeof environment>['ql'], packageId: string) =>
    ql.registry.getObjectContributors(DEAL).some((c) => c.packageId === packageId && (c.definition as { _unreadableBody?: unknown } | undefined)?._unreadableBody === true);

  it('the gate\'s pass side: a customization package (the app\'s pair) counts the row as not read', async () => {
    const { protocol, ql } = environment('public_read_write', [{ body: noKeyRefused }]); // PAIR, a `.custom` package
    await protocol.loadMetaFromDb();
    expect(fieldsBesideApp(ql.registry as never, BASE)(DEAL)).toBeUndefined();
    expect(markedNotRead(ql, PAIR)).toBe(true);
  });

  it('the gate\'s early-return side: a non-customization package leaves no mark', async () => {
    const { protocol, ql } = environment('public_read_write', [{ body: noKeyRefused, packageId: VENDOR }]); // not a `.custom` package
    await protocol.loadMetaFromDb();
    // The vendor row IS refused — so the early return is about a refused row, not an
    // accepted one: its reach of the gate does not rest on the boot loop alone.
    expect(notRegistered()).toHaveLength(1);
    expect(notRegistered()[0]).toContain(`object_extension/${DEAL}`);
    // `isCustomizationPackage` returns early for a vendor package: no layer of the
    // object carries the mark, and the app's fields stand beside it (nothing is not read).
    expect(ql.registry.getObjectContributors(DEAL).some((c) => (c.definition as { _unreadableBody?: unknown } | undefined)?._unreadableBody === true)).toBe(false);
    expect(fieldsBesideApp(ql.registry as never, BASE)(DEAL)).not.toBeUndefined();
  });

  // N4 — through the real seam, with an equal-priority peer beside the pair's layer,
  // so the in-place mark is told apart from a re-registration (which would move the
  // layer after its peer, changing the fold's tie-winner). The refused door is the
  // roll-up (DOORS[4]), which the strict write parse refuses whole.
  it('marks the pair\'s layer where it stands beside an equal-priority peer, not after it', async () => {
    const { protocol, ql } = environment('public_read_write', []);
    const write = (packageId: string, body: Body) => protocol.applyRegistryWriteThrough({
      type: 'object_extension', name: DEAL, item: { extend: DEAL, ...body }, packageId, organizationId: null,
    });
    const extendOrder = () => ql.registry.getObjectContributors(DEAL).filter((c) => c.ownership === 'extend').map((c) => c.packageId);

    await write(PAIR, { fields: { note__c: text }, priority: 200 }); // the pair's layer, first
    await write(VENDOR, { fields: { v__c: text }, priority: 200 }); // a peer of equal priority, second
    expect(extendOrder()).toEqual([PAIR, VENDOR]); // the tie-winner is the pair (registration order)

    await write(PAIR, DOORS[4]!.keys); // a refused update to the pair's row → the no-key arm marks it
    expect(markedNotRead(ql, PAIR)).toBe(true); // the pair's standing layer carries the mark
    expect(extendOrder()).toEqual([PAIR, VENDOR]); // STILL first — a re-registration would have put the pair after the peer
  });

  // N6 — the delete resync's use of the key fix, driven through the protocol seam in
  // the two-key arrangement (a name that is itself a key AND an ambiguous short name of
  // a key registered earlier). The resync passes the raw target name to
  // `withdrawObjectExtension`, which must read the registration key (`pdeal`), not
  // `resolveObjectKey`'s first match (`vnd__pdeal`), or the deleted row's layer stays.
  it('delete resync withdraws the pair\'s layer under the registration key in the two-key arrangement', async () => {
    const ql = new ObjectQL();
    ql.registry.logLevel = 'silent';
    ql.registry.registerObject({ name: 'vnd__pdeal', label: 'V', fields: { name: text } } as never); // short name `pdeal`, FIRST
    ql.registry.registerObject({ name: 'pdeal', label: 'P', fields: { name: text } } as never); // `pdeal` itself a key, SECOND
    ql.registry.registerObjectExtension({ extend: 'pdeal', fields: { note__c: text }, _provenance: 'org' } as never, PAIR); // filed under `pdeal`
    expect((ql.registry as any).resolveObjectKey('pdeal')).toBe('vnd__pdeal'); // resolveObjectKey points at the other key
    expect(ql.registry.getObjectContributors('pdeal').filter((c) => c.ownership === 'extend' && c.packageId === PAIR)).toHaveLength(1);

    vi.spyOn(ql, 'find').mockImplementation(async () => [] as never); // the store holds no row for pdeal — it was deleted
    const protocol = new ObjectStackProtocolImplementation(ql as never, () => new Map(), undefined) as any;
    await protocol.resyncStoredObjectExtensions('pdeal');

    expect(ql.registry.getObjectContributors('pdeal').filter((c) => c.ownership === 'extend')).toEqual([]); // withdrawn under `pdeal`, not missed under `vnd__pdeal`
  });
});
