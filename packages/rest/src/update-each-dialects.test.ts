// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44290] `updateEach` through a real `ObjectQL` on real databases.
 *
 * Its claim is that it has no rules of its own: an entry `{ where, data }` is
 * the update `update(data, { where, multi: true })`, and only the round trips
 * differ. So this file does not restate the update's rules. It runs every case
 * TWICE from the same rows in one transaction, once as single calls in a loop
 * and once as one `updateEach`, and compares everything a caller, a hook or a
 * subscriber can see: the answer or the refusal, the stored rows, the hook
 * calls with what each was given, and the data events.
 *
 * Where the rows are read together, the stated difference is the ORDER across
 * entries: all before hooks, then the write, then all after hooks. (An object
 * whose updates are judged on other records runs one by one, with no
 * difference; see the group of tests about it.) The hook calls are therefore compared row by
 * row, and the cases where the order shows have tests of their own below the
 * comparison.
 *
 * ## The dialect axis of THIS file
 *
 * The SQLite cell always runs and takes the joined path, because the SQL driver
 * declares `supports.lockRows` on every dialect. The PostgreSQL and MySQL cells
 * run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are a named
 * skip otherwise. ⚠️ No CI job provisions those variables for this package, so
 * the live cells are red-capable and un-run in CI; the PR that landed this file
 * carries their local run. Each live cell owns its tables, dropped before and
 * after.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { installDefaultOrganization } from './default-organization.testkit.js';

const BIN = 'rest_each_bin_44290';
const LOT = 'rest_each_lot_44290';
/** Its table is made here, with a number for an id: `7` and `07` are one row of it. */
const COUNTER = 'rest_each_counter_44290';
/** Its base quantity and its home amount are converted at every write. */
const LINE = 'rest_each_line_44290';
const RATE = 'sys_exchange_rate';
/** A record of it may not come to stand under itself. */
const NODE = 'rest_each_node_44290';
/** One parcel object for each way its update reads how full its shelf is: what the entries before it left there. */
const PARCELS = {
  "a rule that reads the parent's roll-up": {
    validations: [{
      name: 'shelf_full', type: 'script' as const, severity: 'error' as const, events: ['update'] as const,
      message: 'The shelf is full.', condition: 'record.weight > previous.weight && record.shelf.load >= 100',
    }],
  },
  'a readonlyWhen that reads `parent`': { note: { readonlyWhen: 'parent.load >= 100' } },
  'a requiredWhen that reads `parent`': { note: { requiredWhen: 'parent.load >= 100' } },
  'the visibleWhen of a required field, reading `parent`': { note: { required: true, visibleWhen: 'parent.load >= 100' } },
  "a stored computed value that reads the parent's roll-up": { total: { expression: 'record.shelf.load + record.weight' } },
  "a condition on the parent's roll-up": {},
};
const parcelOf = (way: string) => `rest_each_parcel${Object.keys(PARCELS).indexOf(way)}_44290`;
const shelfOf = (way: string) => `rest_each_shelf${Object.keys(PARCELS).indexOf(way)}_44290`;
/** Adds up the weight of the crates that stand on it, and its rule reads that sum. */
const CRATE = 'rest_each_crate_44290';
/** The same, with a text column for the link: a roll-up may name one. */
const BOX = 'rest_each_box_44290';
/** Two objects that add each other up: a ring's sum is of tags, and a tag's of rings. */
const RING = 'rest_each_ring_44290';
const TAG = 'rest_each_tag_44290';
/** A chapter of a closed one is closed too. */
const CHAPTER = 'rest_each_chapter_44290';
/** Kept in a database of its own, outside the caller's transaction. */
const LEDGER = 'rest_each_ledger_44290';
/** Its entries are closed with it, and the store of an entry cannot ask the ledger's for that. */
const ENTRY = 'rest_each_entry_44290';
const UNIT = 'sys_business_unit';
/** A platform object with no reference of its own; its hook lets one layout be the standard one. */
const LAYOUT = 'sys_each_layout_44290';
const PACKAGE = 'com.objectstack.qa.update-each';

const OBJECTS = [
  { name: COUNTER, label: 'Counter', fields: { qty: { name: 'qty', type: 'number' as const } } },
  { name: NODE, label: 'Node', fields: { parent: { name: 'parent', type: 'tree' as const } } },
  { name: LAYOUT, label: 'Layout', fields: { standard: { name: 'standard', type: 'boolean' as const } } },
  { name: UNIT, label: 'Business Unit', fields: { parent_business_unit_id: { name: 'parent_business_unit_id', type: 'lookup' as const, reference: UNIT } } },
  ...Object.entries(PARCELS).flatMap(([way, { validations = [], ...over }]: [string, any]) => [
    {
      name: shelfOf(way), label: 'Shelf',
      fields: { load: { name: 'load', type: 'summary' as const, summaryOperations: { object: parcelOf(way), function: 'sum', field: 'weight' } } },
    },
    {
      name: parcelOf(way), label: 'Parcel', validations,
      fields: {
        shelf: { name: 'shelf', type: 'master_detail' as const, reference: shelfOf(way) },
        weight: { name: 'weight', type: 'number' as const },
        note: { name: 'note', type: 'text' as const, ...over.note },
        total: { name: 'total', type: 'number' as const, readonly: true, ...over.total },
      },
    },
  ]),
  {
    name: CHAPTER, label: 'Chapter', closedStates: { state: ['closed'] },
    fields: {
      of: { name: 'of', type: 'master_detail' as const, reference: CHAPTER },
      words: { name: 'words', type: 'number' as const },
      state: { name: 'state', type: 'select' as const, options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }] },
    },
  },
  {
    name: LEDGER, label: 'Ledger', datasource: 'ledger', lifecycle: { class: 'audit' as const, retention: { maxAge: '90d' } },
    closedStates: { state: ['closed'] },
    fields: {
      amount: { name: 'amount', type: 'number' as const },
      state: { name: 'state', type: 'select' as const, options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }] },
    },
  },
  {
    name: ENTRY, label: 'Entry',
    fields: { ledger: { name: 'ledger', type: 'master_detail' as const, reference: LEDGER }, amount: { name: 'amount', type: 'number' as const } },
  },
  ...[CRATE, BOX].map((name) => ({
    name, label: 'Crate',
    fields: {
      on: name === CRATE ? { name: 'on', type: 'lookup' as const, reference: CRATE } : { name: 'on', type: 'text' as const },
      weight: { name: 'weight', type: 'number' as const },
      carries: { name: 'carries', type: 'summary' as const, summaryOperations: { object: name, function: 'sum', field: 'weight', relationshipField: 'on' } },
    },
    validations: [{
      name: 'crate_full', type: 'script' as const, severity: 'error' as const, events: ['update'] as const,
      message: 'It carries too much.', condition: 'record.weight < record.carries',
    }],
  })),
  ...[[RING, TAG], [TAG, RING]].map(([name, other]) => ({
    name: name!, label: 'Ring',
    validations: name === TAG ? [] : [{
      name: 'ring_full', type: 'script' as const, severity: 'error' as const, events: ['update'] as const,
      message: 'It carries too much.', condition: 'record.weight < record.carries',
    }],
    fields: {
      on: { name: 'on', type: 'text' as const },
      weight: { name: 'weight', type: 'number' as const },
      carries: { name: 'carries', type: 'summary' as const, summaryOperations: { object: other!, function: 'sum', field: name === TAG ? 'weight' : 'carries', relationshipField: 'on' } },
    },
  })),
  {
    name: RATE, label: 'Rate',
    fields: {
      currency: { name: 'currency', type: 'text' as const }, rate: { name: 'rate', type: 'number' as const, scale: 12, precision: 24 },
      effective_date: { name: 'effective_date', type: 'date' as const },
    },
  },
  {
    name: LINE, label: 'Line',
    fields: {
      packs: { name: 'packs', type: 'number' as const, unitConfig: { unitMode: 'record', unitField: 'unit_code', baseQuantity: { field: 'pieces', factorField: 'per_pack', factorUsedField: 'factor' } } },
      unit_code: { name: 'unit_code', type: 'text' as const },
      per_pack: { name: 'per_pack', type: 'number' as const },
      pieces: { name: 'pieces', type: 'number' as const, scale: 3, readonly: true, unitConfig: { unitMode: 'fixed', unit: 'H87' } },
      factor: { name: 'factor', type: 'number' as const, scale: 12, readonly: true },
      amount: { name: 'amount', type: 'currency' as const, currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'amount_home', rateDate: 'day', rateField: 'amount_rate' } } },
      currency_code: { name: 'currency_code', type: 'text' as const, valueDomain: 'iso_4217_currency' },
      day: { name: 'day', type: 'date' as const },
      amount_home: { name: 'amount_home', type: 'currency' as const, readonly: true },
      amount_rate: { name: 'amount_rate', type: 'number' as const, scale: 12, readonly: true },
    },
  },
  {
    name: BIN, label: 'Bin',
    fields: {
      name: { name: 'name', type: 'text' as const },
      on_hand: { name: 'on_hand', type: 'summary' as const, summaryOperations: { object: LOT, function: 'sum', field: 'qty' } },
    },
  },
  {
    name: LOT, label: 'Lot', closedStates: { state: ['closed'] },
    fields: {
      name: { name: 'name', type: 'text' as const, required: true, maxLength: 20 },
      bin: { name: 'bin', type: 'master_detail' as const, reference: BIN },
      qty: { name: 'qty', type: 'number' as const, min: 0 },
      reserve: { name: 'reserve', type: 'number' as const },
      price: { name: 'price', type: 'number' as const, scale: 2 },
      serial: { name: 'serial', type: 'text' as const, unique: true },
      made: { name: 'made', type: 'date' as const },
      seen: { name: 'seen', type: 'datetime' as const },
      extra: { name: 'extra', type: 'json' as const },
      tags: { name: 'tags', type: 'multiselect' as const, options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
      frozen: { name: 'frozen', type: 'boolean' as const },
      counted: { name: 'counted', type: 'number' as const, readonlyWhen: 'record.frozen == true' },
      origin: { name: 'origin', type: 'text' as const, readonly: true },
      /** Computed when it is written, and stored. */
      free: { name: 'free', type: 'number' as const, readonly: true, expression: 'record.reserve == null ? record.qty : record.qty - record.reserve' },
      total: { name: 'total', type: 'formula' as const, returnType: 'number' as const, expression: 'record.qty * 2' },
      state: {
        name: 'state', type: 'select' as const,
        options: [{ value: 'draft', label: 'Draft' }, { value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }],
      },
    },
    validations: [
      {
        name: 'keep_reserve', type: 'script' as const, severity: 'error' as const, events: ['update'] as const,
        message: 'The reserve must stay in stock.', condition: 'record.reserve != null && record.qty < record.reserve',
      },
      {
        name: 'lot_flow', type: 'state_machine' as const, field: 'state', message: 'A lot goes from draft to open to closed.',
        transitions: { draft: ['open'], open: ['closed'], closed: [] },
      },
    ],
  },
];

const ids = ['l1', 'l2', 'l3', 'l4', 'l5'] as const;
const row = (id: string, i: number) => ({
  id, name: `Lot ${i}`, bin: i < 3 ? 'b1' : 'b2', qty: 10 * i, reserve: i === 5 ? 45 : null, price: 1.25, serial: `S${i}`,
  made: '2026-01-02', seen: '2026-01-02T03:04:05.000Z', extra: { n: i }, tags: ['a'], frozen: i === 4, counted: i, state: 'draft',
});

type Entry = { where: Record<string, unknown>; data: Record<string, unknown> };
type Phase = 'before' | 'after';
interface Run { answer?: unknown; refusal?: unknown; rows: unknown; bins: unknown; hooks: Record<string, Array<{ phase: Phase }>>; events: unknown[] }

interface Case {
  title: string;
  entries: () => Entry[];
  /** The caller. A system caller where absent. */
  context?: Record<string, unknown>;
  /** Runs inside a hook call of `phase`, for the row `id`. */
  hook?: (phase: Phase, id: string, ctx: any) => unknown;
  /** What both ways must answer: the positions left unchanged, or the refusal. */
  unchanged?: number[];
  refused?: Record<string, unknown>;
}

const CASES: readonly Case[] = [
  {
    title: 'values of every kind, another set of fields in each entry',
    entries: () => [
      { where: { id: 'l1' }, data: { qty: 7, price: 0.3 } },
      { where: { id: 'l2' }, data: { name: 'Renamed', made: '2026-05-06', seen: '2026-05-06T07:08:09.010Z' } },
      { where: { id: 'l3' }, data: { extra: { deep: [1, { a: null }] }, tags: ['a', 'b'] } },
      { where: { id: 'l4' }, data: { price: null, extra: null, tags: null, made: null } },
    ],
    unchanged: [],
  },
  {
    title: 'conditions of every shape, some of which do not hold',
    entries: () => [
      { where: { id: 'l1', qty: 10 }, data: { qty: 9 } },
      { where: { id: 'l2', qty: 19 }, data: { qty: 0 } },
      { where: { id: 'l3', qty: { $gte: 30 }, state: { $in: ['draft', 'open'] } }, data: { qty: 29 } },
      { where: { id: 'l4', $or: [{ qty: 1 }, { name: 'Lot 9' }] }, data: { qty: 0 } },
      { where: { id: 'l5', reserve: { $ne: null }, bin: { $ne: 'b1' } }, data: { qty: 46 } },
    ],
    unchanged: [1, 3],
  },
  {
    title: 'a row that is not there',
    entries: () => [{ where: { id: 'gone' }, data: { qty: 1 } }, { where: { id: 'l2' }, data: { qty: 1 } }],
    unchanged: [0],
  },
  {
    title: 'a list whose every condition has stopped holding',
    entries: () => ids.map((id) => ({ where: { id, qty: -1 }, data: { qty: 1 } })),
    unchanged: [0, 1, 2, 3, 4],
  },
  {
    title: 'a condition on a value the entry changes, and an entry that changes nothing',
    entries: () => [
      { where: { id: 'l1', state: 'draft' }, data: { state: 'open' } },
      { where: { id: 'l2', qty: 20 }, data: { qty: 20 } },
      { where: { id: 'l3' }, data: {} },
    ],
    unchanged: [],
  },
  {
    title: 'two entries for one row: the second sees what the first wrote',
    entries: () => [
      { where: { id: 'l1', qty: 10 }, data: { qty: 8 } },
      { where: { id: 'l2', qty: 20 }, data: { qty: 18 } },
      { where: { id: 'l1', qty: 8 }, data: { qty: 5 } },
      { where: { id: 'l1', qty: 8 }, data: { qty: 1 } },
      { where: { id: 'l3', qty: 30 }, data: { qty: 28 } },
    ],
    unchanged: [3],
  },
  {
    title: 'a field rule refuses one entry, and all is rolled back',
    entries: () => [{ where: { id: 'l1' }, data: { qty: 9 } }, { where: { id: 'l2' }, data: { qty: -1 } }],
    refused: { code: 'VALIDATION_FAILED' },
  },
  {
    title: 'a required field set to null refuses',
    entries: () => [{ where: { id: 'l1' }, data: { qty: 9 } }, { where: { id: 'l2' }, data: { name: null } }],
    refused: { code: 'VALIDATION_FAILED' },
  },
  {
    title: 'a validation rule reads the stored row beside the new value',
    entries: () => [{ where: { id: 'l4' }, data: { qty: 44 } }, { where: { id: 'l5' }, data: { qty: 44 } }],
    refused: { code: 'VALIDATION_FAILED' },
  },
  {
    title: 'a rule refuses no entry whose condition does not hold',
    entries: () => [{ where: { id: 'l4' }, data: { qty: 44 } }, { where: { id: 'l5', qty: 1 }, data: { qty: 44 } }],
    unchanged: [1],
  },
  {
    title: 'a state machine refuses the step it does not know',
    entries: () => [{ where: { id: 'l1' }, data: { state: 'open' } }, { where: { id: 'l2' }, data: { state: 'closed' } }],
    refused: { code: 'VALIDATION_FAILED' },
  },
  {
    title: 'a unique value that is taken refuses, worded as the single call words it',
    entries: () => [{ where: { id: 'l1' }, data: { qty: 9 } }, { where: { id: 'l2' }, data: { serial: 'S5' } }, { where: { id: 'l3' }, data: { serial: 'S9' } }],
    refused: { status: 409 },
  },
  {
    title: 'a field nobody declared refuses',
    entries: () => [{ where: { id: 'l1' }, data: { qty: 9 } }, { where: { id: 'l2' }, data: { colour: 'red' } }],
    refused: {},
  },
  {
    title: 'a condition on a field nobody declared refuses',
    entries: () => [{ where: { id: 'l1' }, data: { qty: 9 } }, { where: { id: 'l2', colour: 'red' }, data: { qty: 1 } }],
    refused: {},
  },
  {
    title: 'a field locked by readonlyWhen, and a read-only field',
    entries: () => [{ where: { id: 'l3' }, data: { counted: 99 } }, { where: { id: 'l4' }, data: { counted: 99, qty: 41 } }, { where: { id: 'l1' }, data: { origin: 'x', qty: 9 } }],
    context: { userId: 'u1' },
    unchanged: [],
  },
  {
    title: "a parent's roll-up follows, with a row that moves to another parent",
    entries: () => [{ where: { id: 'l1' }, data: { bin: 'b2' } }, { where: { id: 'l2' }, data: { qty: 100 } }, { where: { id: 'l3' }, data: { qty: 1 } }],
    unchanged: [],
  },
  {
    title: "the caller's row rule hides two rows",
    entries: () => ids.map((id) => ({ where: { id }, data: { price: 5 } })),
    context: { userId: 'only-b2' },
    unchanged: [0, 1],
  },
  {
    title: "the caller's permission refuses",
    entries: () => ids.map((id) => ({ where: { id }, data: { price: 5 } })),
    context: { userId: 'nobody' },
    refused: { code: 'PERMISSION_DENIED', status: 403 },
  },
  {
    title: 'a before hook sets another field, and reads the row it changes',
    entries: () => ids.map((id, i) => ({ where: { id, qty: 10 * (i + 1) }, data: { qty: 10 * (i + 1) + 1 } })),
    hook: (phase, id, ctx) => { if (phase === 'before') ctx.input.data.name = `${id} was ${Number(ctx.previous.qty)}`; },
    unchanged: [],
  },
  {
    title: 'a before hook refuses the third entry',
    entries: () => ids.map((id) => ({ where: { id }, data: { price: 5 } })),
    hook: (phase, id) => { if (phase === 'before' && id === 'l3') throw Object.assign(new Error('not this one'), { code: 'HOOK_SAYS_NO', status: 422 }); },
    refused: { code: 'HOOK_SAYS_NO', status: 422 },
  },
  {
    title: 'an after hook refuses the third entry',
    entries: () => ids.map((id) => ({ where: { id }, data: { price: 5 } })),
    hook: (phase, id) => { if (phase === 'after' && id === 'l3') throw Object.assign(new Error('not this one'), { code: 'HOOK_SAYS_NO', status: 422 }); },
    refused: { code: 'HOOK_SAYS_NO', status: 422 },
  },
  {
    title: 'a before hook writes a LATER row of the list: that entry judges and sees the new value',
    entries: () => [{ where: { id: 'l1' }, data: { qty: 9 } }, { where: { id: 'l2', qty: 20 }, data: { qty: 19 } }, { where: { id: 'l3', qty: 33 }, data: { qty: 32 } }],
    hook: async (phase, id, ctx) => {
      if (phase !== 'before' || id !== 'l1') return;
      await ctx.api.object(LOT).update({ id: 'l2', qty: 22 });
      await ctx.api.object(LOT).update({ id: 'l3', qty: 33 });
    },
    unchanged: [1],
  },
  {
    title: 'a before hook closes a LATER row of the list: that entry is refused',
    entries: () => ['l1', 'l2'].map((id) => ({ where: { id }, data: { qty: 5 } })),
    context: { userId: 'u9' },
    hook: async (phase, id, ctx) => {
      if (phase !== 'before' || id !== 'l1') return;
      for (const state of ['open', 'closed']) await ctx.api.sudo().object(LOT).update({ id: 'l2', state });
    },
    refused: { code: 'RECORD_LOCKED' },
  },
  {
    title: 'a before hook closes a LATER row of the list, and that entry has read-only fields alone: it is refused too',
    entries: () => [{ where: { id: 'l1' }, data: { qty: 5 } }, { where: { id: 'l2' }, data: { origin: 'elsewhere' } }],
    context: { userId: 'u9' },
    hook: async (phase, id, ctx) => {
      if (phase !== 'before' || id !== 'l1') return;
      for (const state of ['open', 'closed']) await ctx.api.sudo().object(LOT).update({ id: 'l2', state });
    },
    refused: { code: 'RECORD_LOCKED' },
  },
  {
    title: 'a before hook writes the row of its own entry: a stored computed value is worked out from what it left',
    entries: () => [{ where: { id: 'l1', qty: 10 }, data: { qty: 9 } }, { where: { id: 'l2' }, data: { qty: 19 } }],
    hook: async (phase, id, ctx) => {
      if (phase === 'before' && id === 'l1' && ctx.input.data.qty !== undefined) await ctx.api.object(LOT).update({ id, reserve: 4 });
    },
    unchanged: [],
  },
  {
    title: 'a before hook writes another object',
    entries: () => ids.map((id) => ({ where: { id }, data: { price: 5 } })),
    hook: async (phase, id, ctx) => { if (phase === 'before') await ctx.api.object(BIN).update({ id: 'b1', name: `by ${id}` }); },
    unchanged: [],
  },
  {
    title: 'an after hook writes the row of its own entry once more',
    entries: () => ids.map((id) => ({ where: { id }, data: { price: 5 } })),
    hook: async (phase, id, ctx) => {
      if (phase === 'after' && Number(ctx.input.data.price) === 5) await ctx.api.object(LOT).update({ id, price: 6 });
    },
    unchanged: [],
  },
];

interface Cell { id: 'sqlite' | 'pg' | 'mysql'; label: string; env: string | null; config: () => Record<string, unknown> | null }
const CELLS: readonly Cell[] = [
  { id: 'sqlite', label: 'sqlite', env: null, config: () => ({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) },
  { id: 'pg', label: 'live postgres', env: 'OS_TEST_POSTGRES_URL', config: () => (process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL } : null) },
  { id: 'mysql', label: 'live mysql', env: 'OS_TEST_MYSQL_URL', config: () => (process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL } : null) },
];

for (const cell of CELLS) {
  const config = cell.config();
  describe.skipIf(!config)(
    `[#44290] updateEach — ${cell.label}${config ? '' : ` (skipped: set ${cell.env} to run this cell)`}`,
    () => {
      let engine: ObjectQL;
      let driver: SqlDriver;
      let hook: Case['hook'];
      let ledgerHook: ((ctx: any) => Promise<void>) | undefined;
      /** How often an update of the ledger set out. */
      let ledgerUpdates = 0;
      let calls: Array<{ phase: Phase; id: string; seen: unknown }>;
      let events: unknown[];
      /** Whether the driver refuses every write of a bin, a roll-up's among them. */
      let binsRefuse = false;
      /** Driver calls on the lots, by name. */
      let sent: string[];

      const dropTables = async () => {
        if (cell.id === 'sqlite') return;
        for (const table of [LOT, BIN, COUNTER, LINE, RATE, NODE, UNIT, LAYOUT, CRATE, BOX, RING, TAG, ENTRY, CHAPTER, ...Object.keys(PARCELS).flatMap((way) => [parcelOf(way), shelfOf(way)])]) await driver.execute(`drop table if exists ${table}`).catch(() => {});
      };
      const system = { isSystem: true };
      const all = (object: string) => engine.find(object, { orderBy: [{ field: 'id', order: 'asc' }] } as never, { context: system } as never);
      /** What time and chance fill in is compared by its presence. */
      const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null, (key, v: unknown) =>
        (['updated_at', 'created_at', 'timestamp', 'eventId', 'occurredAt', 'traceId'].includes(key) ? v !== null && v !== undefined : v)) as string);

      const reset = async () => {
        hook = undefined;
        for (const object of [LOT, BIN]) await engine.delete(object, { where: { id: { $ne: '' } }, multi: true, context: system } as never);
        await engine.insert(BIN, [{ id: 'b1', name: 'Bin 1' }, { id: 'b2', name: 'Bin 2' }] as never, { context: system } as never);
        await engine.insert(LOT, ids.map((id, i) => row(id, i + 1)) as never, { context: system } as never);
        calls = []; events = []; sent = [];
      };

      const eachAlone = async (entries: Entry[], context: Record<string, unknown>) => {
        const unchanged: number[] = [];
        for (const [i, { where, data }] of entries.entries()) {
          // An id alone is the by-id update, which answers a missing row with 404; a condition on it is not.
          const condition = Object.keys(where).length > 1 ? where : { id: { $in: [where.id] } };
          if ((await engine.update(LOT, data, { where: condition, multi: true, context } as never) as unknown) !== 1) unchanged.push(i);
        }
        return { changed: entries.length - unchanged.length, unchanged };
      };
      const together = (entries: Entry[], context: Record<string, unknown>) => engine.updateEach(LOT, entries as never, { context } as never);

      const record = async (c: Case, write: typeof eachAlone): Promise<Run> => {
        await reset();
        hook = c.hook;
        const out: Partial<Run> = {};
        try {
          out.answer = await engine.transaction((tx: any) => write(c.entries(), tx), (c.context ?? system) as never);
        } catch (error) {
          const e = error as Record<string, unknown> & Error;
          out.refusal = plain({ name: e.name, message: e.message, code: e.code, status: e.status, fields: e.fields, details: e.details });
        }
        hook = undefined;
        const hooks = Object.fromEntries([...new Set(calls.map((call) => call.id))].sort()
          .map((id) => [id, calls.filter((call) => call.id === id)]));
        // The parents' events hold the roll-up of the moment, and the moments differ with the order: `bins` has the end.
        const published = (plain(events) as Array<Record<string, any>>).filter((e) => e.object === LOT)
          .map((e) => ({ ...e, payload: { ...e.payload, id: 'event' } }));
        return { ...out, hooks, events: published, rows: plain(await all(LOT)), bins: plain(await all(BIN)) };
      };

      beforeAll(async () => {
        driver = new SqlDriver(config as any);
        await dropTables();
        engine = new ObjectQL();
        engine.registerDriver(driver as never, true);
        engine.registerDriver(Object.assign(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), { name: 'ledger' }) as never);
        await engine.init();
        for (const object of OBJECTS) engine.registry.registerObject(object as any);
        await driver.execute(`create table ${COUNTER} (id integer primary key)`);
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        engine.setRealtimeService({
          publish: async (event: unknown) => { events.push(event); },
          subscribe: async () => 's', unsubscribe: async () => {},
        } as never);
        engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
          if (op.operation === 'update' && op.context?.userId === 'nobody') {
            throw Object.assign(new Error('Not allowed.'), { code: 'PERMISSION_DENIED', status: 403 });
          }
          if (op.operation === 'update' && op.context?.userId === 'only-b2') op.ast.where = { $and: [op.ast.where, { bin: 'b2' }] };
          await next();
        }, { object: LOT });
        engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
          if (op.operation === 'update') ledgerUpdates += 1;
          await next();
        }, { object: LEDGER });
        for (const phase of ['before', 'after'] as const) {
          engine.registerHook(`${phase}Update`, async (ctx: any) => {
            const id = String(ctx.input.id ?? ctx.previous?.id);
            calls.push({ phase, id, seen: plain({ data: ctx.input.data, previous: ctx.previous, result: ctx.result, session: ctx.session }) });
            await hook?.(phase, id, ctx);
          }, { object: LOT, packageId: PACKAGE });
        }
        for (const object of [LEDGER, ENTRY]) engine.registerHook('beforeUpdate', (ctx: any) => ledgerHook?.(ctx), { object, packageId: PACKAGE });
        engine.registerHook('beforeUpdate', async (ctx: any) => {
          const [taken] = ctx.input.data.standard ? await ctx.api.object(LAYOUT).find({ where: { standard: true } }) : [];
          if (taken) throw Object.assign(new Error('There is a standard layout.'), { code: 'LAYOUT_TAKEN', status: 409 });
        }, { object: LAYOUT, packageId: PACKAGE });
        // What `@objectstack/plugin-sharing` refuses on this object, for a loop of two.
        engine.registerHook('beforeUpdate', async (ctx: any) => {
          const above = ctx.input.data.parent_business_unit_id;
          const parent = above ? await ctx.api.sudo().object(UNIT).findOne({ where: { id: above } }) : null;
          if (parent?.parent_business_unit_id === ctx.previous?.id && parent) {
            throw Object.assign(new Error('A business unit cannot be moved below itself.'), { code: 'BU_PARENT_CYCLE', status: 400 });
          }
        }, { object: UNIT, packageId: PACKAGE });
        for (const name of ['find', 'updateMany', 'bulkUpdate', 'update'] as const) {
          const real = (driver as any)[name].bind(driver);
          (driver as any)[name] = (object: string, ...rest: unknown[]) => {
            if (object === LOT || object === LINE) sent?.push(name);
            if (object === BIN && name !== 'find' && binsRefuse) return Promise.reject(new Error('the bin is out of reach'));
            return real(object, ...rest);
          };
        }
      }, 60_000);

      beforeEach(reset);

      afterAll(async () => {
        await dropTables();
        try { await engine?.destroy(); } catch { /* noop */ }
      });

      describe('the same as single calls', () => {
        for (const c of CASES) {
          it(c.title, async () => {
            const alone = await record(c, eachAlone);
            const joined = await record(c, together);
            if (c.refused) {
              expect(alone.refusal).toMatchObject(c.refused);
              expect(joined.refusal).toEqual(alone.refusal);
              // The call stops at the refusal, and a before hook of a LATER entry may not have run in the loop.
              expect([joined.rows, joined.bins]).toEqual([alone.rows, alone.bins]);
              return;
            }
            expect(alone.refusal).toBeUndefined();
            expect(alone.answer).toEqual({ changed: c.entries().length - c.unchanged!.length, unchanged: c.unchanged });
            expect(joined).toEqual(alone);
            // The comparison has something to compare.
            expect(Object.values(alone.hooks).flat().some((call) => call.phase === 'after')).toBe(c.unchanged!.length < c.entries().length);
          });
        }
      });

      it('reads the rows once and writes them once', async () => {
        const entries = ids.map((id, i) => ({ where: { id, qty: 10 * (i + 1) }, data: { price: i } }));
        await engine.transaction((tx: any) => together(entries, tx), system as never);
        expect(sent).not.toContain('updateMany');
        expect(sent.filter((name) => name === 'bulkUpdate')).toHaveLength(1);
        const joinedReads = sent.filter((name) => name === 'find').length;
        await reset();
        await engine.transaction((tx: any) => together(entries.slice(0, 2), tx), system as never);
        expect(sent.filter((name) => name === 'find')).toHaveLength(joinedReads);
        // Nor does an entry that stores a computed value read its row a second time.
        await reset();
        await engine.transaction((tx: any) => together(ids.map((id) => ({ where: { id }, data: { qty: 50 } })), tx), system as never);
        expect(sent.filter((name) => name === 'find')).toHaveLength(joinedReads);
      });

      it.each([['read together', true], ['one by one', false]] as const)('entries that share one `data` object each keep their own values: %s', async (_way, lockRows) => {
        Object.defineProperty(driver, 'supports', { configurable: true, value: { ...driver.supports, lockRows } });
        try {
          hook = (phase, id, ctx) => {
            if (phase !== 'before') return;
            ctx.input.data.name ??= `Lot of ${id}`;
            ctx.input.data.extra.of.push(id);
          };
          const data = { price: 5, extra: { of: [] as string[] } };
          expect(await together(['l1', 'l2', 'l3'].map((id) => ({ where: { id }, data })), system)).toEqual({ changed: 3, unchanged: [] });
          const stored = (await all(LOT)) as Array<Record<string, unknown>>;
          expect(stored.slice(0, 3).map((r) => [r.name, r.extra])).toEqual(['l1', 'l2', 'l3'].map((id) => [`Lot of ${id}`, { of: [id] }]));
          expect(data).toEqual({ price: 5, extra: { of: [] } });
          expect(sent.filter((name) => name === 'bulkUpdate')).toHaveLength(lockRows ? 1 : 0);
        } finally {
          delete (driver as { supports?: unknown }).supports;
        }
      });

      it('a stored base quantity and a home amount are converted again for each entry, from its own row', async () => {
        engine.setHomeLocalizationResolver(async () => ({ currency: 'CNY' }));
        await engine.insert(RATE, [
          { id: 'usd', currency: 'USD', effective_date: '2026-01-01', rate: 0.125 }, { id: 'eur', currency: 'EUR', effective_date: '2026-01-01', rate: 0.1 },
        ] as never, { context: system } as never);
        const line = (id: string, per_pack: number, currency_code: string) => ({ id, packs: 1, unit_code: 'XBX', per_pack, amount: 1, currency_code, day: '2026-03-01' });
        const entries = [
          { where: { id: 'a', packs: 1 }, data: { packs: 2, amount: 5 } },
          { where: { id: 'b', packs: 1 }, data: { packs: 2, amount: 5 } },
          { where: { id: 'c', packs: 9 }, data: { packs: 2, amount: 5 } },
          { where: { id: 'd', packs: 1 }, data: { per_pack: 7 } },
        ];
        const after = async (write: () => Promise<unknown>) => {
          await engine.delete(LINE, { where: { id: { $ne: '' } }, multi: true, context: system } as never);
          await engine.insert(LINE, [line('a', 10, 'USD'), line('b', 200, 'EUR'), line('c', 30, 'USD'), line('d', 40, 'CNY')] as never, { context: system } as never);
          sent = [];
          await write();
          return ((await all(LINE)) as Array<Record<string, unknown>>)
            .map((r) => [r.id, ...['packs', 'pieces', 'factor', 'amount', 'amount_home', 'amount_rate'].map((field) => Number(r[field]))]);
        };
        const alone = await after(async () => {
          for (const { where, data } of entries) await engine.update(LINE, data, { where, multi: true, context: system } as never);
        });
        expect(alone).toEqual([
          ['a', 2, 20, 10, 5, 40, 0.125], ['b', 2, 400, 200, 5, 50, 0.1], ['c', 1, 30, 30, 1, 8, 0.125], ['d', 1, 7, 7, 1, 1, 1],
        ]);
        const joined = await after(async () => {
          expect(await engine.updateEach(LINE, entries as never, { context: system } as never)).toEqual({ changed: 3, unchanged: [2] });
        });
        expect(joined).toEqual(alone);
        expect(sent.filter((name) => name === 'bulkUpdate')).toHaveLength(1);
      });

      it('two entries cannot put two records under each other through a `tree` field', async () => {
        await engine.insert(NODE, ['a', 'b', 'c'].map((id) => ({ id })) as never, { context: system } as never);
        const under = (id: string, parent: string) => ({ where: { id }, data: { parent } });
        const parents = async () => ((await all(NODE)) as Array<Record<string, unknown>>).map((r) => r.parent ?? null);
        const list = (entries: Entry[]) => engine.updateEach(NODE, entries as never, { context: system } as never);
        await expect(list([under('a', 'b'), under('b', 'a')])).rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'parent', code: 'invalid_value' }] });
        expect(await parents()).toEqual([null, null, null]);
        expect(await list([under('a', 'b'), under('b', 'c')])).toEqual({ changed: 2, unchanged: [] });
        expect(await parents()).toEqual(['b', 'c', null]);
      });

      describe('a list whose entries are judged on what the earlier ones wrote runs one by one, and is refused as single calls are', () => {
        /** Both ways, each from the rows of `seed`; what each answered or was refused with, and the rows it left. */
        const bothWays = async (object: string, seed: () => Promise<unknown>, entries: Entry[], context: Record<string, unknown> = system) => {
          const ways = [
            async () => {
              for (const { where, data } of entries) await engine.update(object, data, { where: { $and: [where] }, multi: true, context } as never);
            },
            () => engine.updateEach(object, entries as never, { context } as never),
          ];
          const out: Array<{ refused?: unknown; rows: unknown }> = [];
          for (const way of ways) {
            await driver.execute(`delete from ${object}`);
            await seed();
            const refused = await way().then(() => undefined, (error: any) => ({ code: error.code, message: error.message }));
            out.push({ refused, rows: plain(await all(object)) });
          }
          return out as [{ refused?: unknown; rows: any[] }, { refused?: unknown; rows: any[] }];
        };
        const insert = (object: string, rows: unknown[]) => engine.insert(object, rows as never, { context: system } as never);
        const heavier = { data: { weight: 60 } };

        it.each(Object.keys(PARCELS))('%s', async (way) => {
          const parcels = async () => {
            await driver.execute(`delete from ${shelfOf(way)}`);
            await insert(shelfOf(way), [{ id: 's1' }]);
            await insert(parcelOf(way), ['p1', 'p2'].map((id) => ({ id, shelf: 's1', weight: 40, note: 'old' })));
          };
          const second = way.startsWith('a condition') ? { where: { id: 'p2', shelf: { load: { $lt: 100 } } }, ...heavier }
            : /readonlyWhen|requiredWhen|visibleWhen/.test(way) ? { where: { id: 'p2' }, data: { note: way.startsWith('a readonlyWhen') ? 'new' : null } }
              : { where: { id: 'p2' }, ...heavier };
          const [single, each] = await bothWays(parcelOf(way), parcels, [{ where: { id: 'p1' }, ...heavier }, second]);
          // The first entry fills the shelf, so the second is refused, dropped, not met or computed from the new load.
          if (/rule|requiredWhen|visibleWhen/.test(way)) expect(single.refused).toMatchObject({ code: 'VALIDATION_FAILED' });
          else expect(single.rows[1]).toMatchObject(way.startsWith('a stored') ? { total: 160 } : { weight: 40, note: 'old' });
          expect(each.refused).toEqual(single.refused);
          if (!single.refused) expect(each.rows).toEqual(single.rows);
        });

        it('a closed record above it, of the same object', async () => {
          const chapters = () => insert(CHAPTER, [{ id: 'c1', state: 'open' }]).then(() => insert(CHAPTER, [{ id: 'c2', of: 'c1', state: 'open', words: 1 }]));
          const [single, each] = await bothWays(CHAPTER, chapters, [{ where: { id: 'c1' }, data: { state: 'closed' } }, { where: { id: 'c2' }, data: { words: 2 } }], { userId: 'u9' });
          expect(single.refused).toMatchObject({ code: 'RECORD_LOCKED' });
          expect(each.refused).toEqual(single.refused);
        });

        it.each([['a reference', CRATE], ['a text column', BOX]])('a roll-up over records of the same object, through %s', async (_link, object) => {
          const crates = () => insert(object, [{ id: 'c1', weight: 5 }]).then(() => insert(object, [{ id: 'c2', weight: 1, on: 'c1' }]));
          const [single, each] = await bothWays(object, crates, [{ where: { id: 'c2' }, data: { weight: 4 } }, { where: { id: 'c1' }, data: { weight: 3 } }]);
          expect(single.refused).toMatchObject({ code: 'VALIDATION_FAILED' });
          expect(each.refused).toEqual(single.refused);
        });

        it('a roll-up that leads back to the object through a second one', async () => {
          // r2 weighs on t1, and t1 on r1: what r1 carries is what r2 weighs.
          const rings = async () => {
            await driver.execute(`delete from ${TAG}`);
            await insert(RING, [{ id: 'r1', weight: 5 }]);
            await insert(TAG, [{ id: 't1', on: 'r1' }]);
            await insert(RING, [{ id: 'r2', weight: 1, on: 't1' }]);
          };
          const [single, each] = await bothWays(RING, rings, [{ where: { id: 'r2' }, data: { weight: 4 } }, { where: { id: 'r1' }, data: { weight: 3 } }]);
          expect(single.refused).toMatchObject({ code: 'VALIDATION_FAILED' });
          expect(each.refused).toEqual(single.refused);
        });

        it('a hook of a platform object that reads its other records', async () => {
          const [single, each] = await bothWays(LAYOUT, () => insert(LAYOUT, [{ id: 'y1' }, { id: 'y2' }]), ['y1', 'y2'].map((id) => ({ where: { id }, data: { standard: true } })));
          expect(single.refused).toMatchObject({ code: 'LAYOUT_TAKEN' });
          expect(each.refused).toEqual(single.refused);
        });

        it('two business units under each other', async () => {
          const units = () => insert(UNIT, [{ id: 'u1' }, { id: 'u2' }]);
          const [single, each] = await bothWays(UNIT, units, [
            { where: { id: 'u1' }, data: { parent_business_unit_id: 'u2' } }, { where: { id: 'u2' }, data: { parent_business_unit_id: 'u1' } },
          ]);
          expect(single.refused).toMatchObject({ code: 'BU_PARENT_CYCLE' });
          expect(each.refused).toEqual(single.refused);
        });
      });

      it("an object of another datasource, which the caller's transaction does not hold: one by one", async () => {
        await engine.insert(LEDGER, [{ id: 'e1', amount: 1 }, { id: 'e2', amount: 2 }] as never, { context: system } as never);
        // What the before hook of each entry finds in the other row.
        const found: unknown[] = [];
        ledgerHook = async (ctx) => {
          const other = await ctx.api.object(LEDGER).findOne({ where: { id: ctx.previous.id === 'e1' ? 'e2' : 'e1' } });
          found.push(Number(other.amount));
        };
        const entries = ['e1', 'e2'].map((id) => ({ where: { id }, data: { amount: 10 } }));
        ledgerUpdates = 0;
        await engine.transaction((tx: any) => engine.updateEach(LEDGER, entries as never, { context: tx } as never), system as never);
        expect(found).toEqual([2, 10]);
        // Known before the first entry starts, so none starts twice.
        expect(ledgerUpdates).toBe(2);
      });

      it('a before hook closes the record above the entries, which another store holds: refused in the words of the single call', async () => {
        const refusal = async (write: (tx: any) => Promise<unknown>) => {
          ledgerHook = undefined;
          for (const object of [ENTRY, LEDGER]) await engine.delete(object, { where: { id: { $ne: '' } }, multi: true, context: system } as never);
          await engine.insert(LEDGER, { id: 'open', state: 'open' } as never, { context: system } as never);
          await engine.insert(ENTRY, ['n1', 'n2'].map((id) => ({ id, ledger: 'open', amount: 1 })) as never, { context: system } as never);
          ledgerHook = async (ctx) => {
            if (ctx.previous?.id !== 'n1') return;
            await ctx.api.sudo().object(BIN).update({ id: 'b1', name: 'Closing' });
            await ctx.api.sudo().object(LEDGER).update({ id: 'open', state: 'closed' });
          };
          return engine.transaction(write, { userId: 'u9' } as never)
            .then(() => undefined, (e: any) => plain({ message: e.message, code: e.code, status: e.status, reason: e.reason, userMessage: e.userMessage }));
        };
        const single = await refusal(async (tx) => {
          for (const id of ['n1', 'n2']) await engine.update(ENTRY, { amount: 2 }, { where: { id: { $in: [id] } }, multi: true, context: tx } as never);
        });
        expect(single).toMatchObject({ code: 'RECORD_LOCKED', reason: 'master_closed' });
        expect(await refusal((tx) => engine.updateEach(ENTRY, ['n1', 'n2'].map((id) => ({ where: { id }, data: { amount: 2 } })), { context: tx } as never))).toEqual(single);
      });

      it('writes of other callers in the meantime do not split the list', async () => {
        let go = () => {};
        const other = new Promise<void>((resolve) => { go = resolve; })
          .then(() => engine.update(BIN, { name: 'Elsewhere' }, { where: { id: 'b2' }, context: system } as never));
        hook = async (phase, id) => {
          if (phase !== 'before' || id !== 'l2') return;
          go();
          await new Promise((resolve) => { setTimeout(resolve, 20); });
        };
        const epoch = engine.writeEpoch.current;
        await together(ids.map((id) => ({ where: { id }, data: { reserve: 1 } })), system);
        await other;
        expect(engine.writeEpoch.current).toBeGreaterThan(epoch + ids.length);
        expect(sent).not.toContain('updateMany');
        expect(sent.filter((name) => name === 'bulkUpdate')).toHaveLength(1);
      });

      it("a before hook that writes an EARLIER row of the list: the entry's own condition is judged again", async () => {
        hook = async (phase, id, ctx) => {
          if (phase === 'before' && id === 'l3') await ctx.api.object(LOT).update({ id: 'l1', qty: 1 });
        };
        const answer = await together([
          { where: { id: 'l1', qty: 10 }, data: { qty: 9 } },
          { where: { id: 'l2', qty: 20 }, data: { qty: 19 } },
          { where: { id: 'l3', qty: 30 }, data: { qty: 29 } },
        ], system);
        expect(answer).toEqual({ changed: 2, unchanged: [0] });
        const stored = (await all(LOT)) as Array<Record<string, unknown>>;
        expect(stored.slice(0, 3).map((r) => Number(r.qty))).toEqual([1, 19, 29]);
        // The hook's own write has its after call; the entry that changed nothing has none.
        expect(calls.filter((c) => c.phase === 'after').map((c) => c.id)).toEqual(['l1', 'l2', 'l3']);
      });

      it("a before hook that writes an EARLIER row of the list: that entry's stored computed value agrees with its row", async () => {
        hook = async (phase, id, ctx) => {
          if (phase === 'before' && id === 'l3') await ctx.api.object(LOT).update({ id: 'l1', reserve: 4 });
        };
        await together([
          { where: { id: 'l1', qty: 10 }, data: { qty: 9 } }, { where: { id: 'l2' }, data: { qty: 19 } }, { where: { id: 'l3' }, data: { qty: 29 } },
        ], system);
        const stored = (await all(LOT)) as Array<Record<string, unknown>>;
        expect(stored.slice(0, 3).map((r) => [Number(r.qty), Number(r.free)])).toEqual([[9, 5], [19, 19], [29, 29]]);
      });

      it('an after hook sees every entry written, and one that writes a row of the list is not overwritten', async () => {
        const seen: number[][] = [];
        hook = async (phase, id, ctx) => {
          if (phase !== 'after' || ctx.input.data.price === undefined) return;
          seen.push(((await ctx.api.object(LOT).find({ orderBy: [{ field: 'id', order: 'asc' }] })) as Array<Record<string, unknown>>).map((r) => Number(r.price)));
          if (id === 'l1') await ctx.api.object(LOT).update({ id: 'l2', qty: 77 });
        };
        await together([{ where: { id: 'l1' }, data: { price: 5 } }, { where: { id: 'l2' }, data: { price: 6 } }], system);
        expect(seen).toEqual([[5, 6, 1.25, 1.25, 1.25], [5, 6, 1.25, 1.25, 1.25]]);
        expect(Number(((await all(LOT)) as Array<Record<string, unknown>>)[1]!.qty)).toBe(77);
      });

      it('opens a transaction of its own: a refusal of the last entry undoes the first', async () => {
        const before = plain(await all(LOT));
        await expect(together([{ where: { id: 'l1' }, data: { qty: 1 } }, { where: { id: 'l2' }, data: { qty: -1 } }], system))
          .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
        expect(plain(await all(LOT))).toEqual(before);
      });

      it("a parent's roll-up that cannot be recomputed stops no entry: all is stored, and the error carries the answer", async () => {
        binsRefuse = true;
        try {
          await expect(together([
            { where: { id: 'l1', qty: 10 }, data: { qty: 11 } },
            { where: { id: 'l2', qty: 0 }, data: { qty: 21 } },
            { where: { id: 'l3', qty: 30 }, data: { qty: 31 } },
          ], system)).rejects.toMatchObject({ code: 'ERR_SUMMARY_RECOMPUTE', written: { changed: 2, unchanged: [1] } });
        } finally {
          binsRefuse = false;
        }
        const stored = (await all(LOT)) as Array<Record<string, unknown>>;
        expect(stored.slice(0, 3).map((r) => Number(r.qty))).toEqual([11, 20, 31]);
        expect(calls.filter((c) => c.phase === 'after').map((c) => c.id)).toEqual(['l1', 'l3']);
      });

      it("in the caller's transaction it is undone with it", async () => {
        const before = plain(await all(LOT));
        await expect(engine.transaction(async (tx: any) => {
          await together([{ where: { id: 'l1' }, data: { qty: 1 } }, { where: { id: 'l2' }, data: { qty: 1 } }], tx);
          throw new Error('the caller changed its mind');
        }, system as never)).rejects.toThrow('changed its mind');
        expect(plain(await all(LOT))).toEqual(before);
      });

      it('writes 1,200 rows, each with its own value, and names the ones it left', async () => {
        const many = Array.from({ length: 1200 }, (_, i) => ({ id: `m${String(i).padStart(4, '0')}`, name: `M${i}`, bin: 'b1', qty: i }));
        await engine.insert(LOT, many as never, { context: system } as never);
        calls = [];
        const answer = await together(many.map(({ id, qty }) => ({ where: { id, qty: qty % 100 === 7 ? -1 : qty }, data: { qty: qty + 1 } })), system);
        const left = many.map((_, i) => i).filter((i) => i % 100 === 7);
        expect(answer).toEqual({ changed: 1200 - left.length, unchanged: left });
        const stored = (await engine.find(LOT, { where: { id: { $in: many.map((m) => m.id) } }, orderBy: [{ field: 'id', order: 'asc' }] } as never, { context: system } as never)) as Array<Record<string, unknown>>;
        expect(stored.map((r) => Number(r.qty))).toEqual(many.map(({ qty }) => (qty % 100 === 7 ? qty : qty + 1)));
        expect(calls.filter((c) => c.phase === 'after')).toHaveLength(1200 - left.length);
      }, 60_000);

      it('two spellings of one id: each entry is judged on its own condition, in list order', async () => {
        await engine.delete(COUNTER, { where: { id: { $ne: 0 } }, multi: true, context: system } as never);
        await engine.insert(COUNTER, [6, 7, 8].map((id) => ({ id, qty: 10 })) as never, { context: system } as never);
        const run = (entries: unknown[]) => engine.updateEach(COUNTER, entries as never, { context: system } as never);
        const stored = async () => ((await all(COUNTER)) as Array<Record<string, unknown>>).map((r) => Number(r.qty));
        // Only the entry spelled unlike the stored id holds. The other must not get its row.
        expect(await run([{ where: { id: '7', qty: 1 }, data: { qty: 99 } }, { where: { id: '6', qty: 10 }, data: { qty: 16 } }, { where: { id: '07', qty: 10 }, data: { qty: 17 } }]))
          .toEqual({ changed: 2, unchanged: [0] });
        expect(await stored()).toEqual([16, 17, 10]);
        // Both hold, one after the other. The list was cut before them.
        expect(await run([{ where: { id: '8' }, data: { qty: 1 } }, { where: { id: '8', qty: 1 }, data: { qty: 2 } }, { where: { id: '07', qty: 17 }, data: { qty: 18 } }, { where: { id: '7', qty: 18 }, data: { qty: 19 } }, { where: { id: '6', qty: 0 }, data: { qty: 0 } }]))
          .toEqual({ changed: 4, unchanged: [4] });
        expect(await stored()).toEqual([16, 19, 2]);
        // The second holds only once the first is written, so the read shows no row for it.
        expect(await run([{ where: { id: '7', qty: 19 }, data: { qty: 20 } }, { where: { id: '07', qty: 20 }, data: { qty: 21 } }]))
          .toEqual({ changed: 2, unchanged: [] });
        expect(await stored()).toEqual([16, 21, 2]);
        // The same in a list longer than one read, whichever read the row is in.
        const rest = Array.from({ length: 1100 }, (_, i) => ({ id: 1000 + i, qty: 5 }));
        await engine.insert(COUNTER, rest as never, { context: system } as never);
        const others = (was: number) => rest.map(({ id }) => ({ where: { id: String(id), qty: was }, data: { qty: was + 1 } }));
        expect(await run([{ where: { id: '7', qty: 21 }, data: { qty: 22 } }, ...others(5), { where: { id: '07', qty: 22 }, data: { qty: 23 } }]))
          .toEqual({ changed: 1102, unchanged: [] });
        expect(await run([{ where: { id: '7', qty: 1 }, data: { qty: 99 } }, ...others(6), { where: { id: '07', qty: 23 }, data: { qty: 24 } }]))
          .toEqual({ changed: 1101, unchanged: [0] });
        expect((await stored()).slice(0, 4)).toEqual([16, 24, 2, 7]);
      }, 60_000);

      it('two spellings of one id, neither met at the read: the documented limit, where one spelling is put in order', async () => {
        await engine.delete(COUNTER, { where: { id: { $ne: 0 } }, multi: true, context: system } as never);
        await engine.insert(COUNTER, [6, 7].map((id) => ({ id, qty: 0 })) as never, { context: system } as never);
        // The hook of the first entry makes the condition of the second one hold. `handed`: what the hooks of row 7 were given.
        let opened = true;
        let handed: number[] = [];
        engine.registerHook('beforeUpdate', async (ctx: any) => {
          if (opened) {
            if (String(ctx.previous.id) === '7') handed.push(Number(ctx.previous.qty));
            return;
          }
          opened = true;
          await engine.update(COUNTER, { qty: 1 }, { where: { id: 7 }, context: system } as never);
          handed = [];
        }, { object: COUNTER, packageId: 'spelling' } as never);
        const run = async (id: string, condition: unknown) => {
          await engine.update(COUNTER, { qty: 0 }, { where: { id: 7 }, context: system } as never);
          [opened, handed] = [false, []];
          const answer = await engine.updateEach(COUNTER, [
            { where: { id: '6' }, data: { qty: 16 } },
            { where: { id: '7', qty: 1 }, data: { qty: 2 } },
            { where: { id, qty: condition }, data: { qty: 21 } },
          ] as never, { context: system } as never);
          const [, seven] = (await all(COUNTER)) as Array<Record<string, unknown>>;
          return { ...answer, handed, stored: Number(seven!.qty) };
        };
        try {
          // The second needs what the first writes: it is left unchanged.
          expect(await run('07', 2)).toEqual({ changed: 2, unchanged: [2], handed: [1], stored: 2 });
          expect(await run('7', 2)).toEqual({ changed: 3, unchanged: [], handed: [1, 2], stored: 21 });
          // The second holds either way: it is written, after hooks that were handed the row as it was before the first wrote.
          expect(await run('07', { $gte: 1 })).toEqual({ changed: 3, unchanged: [], handed: [1, 1], stored: 21 });
          expect(await run('7', { $gte: 1 })).toEqual({ changed: 3, unchanged: [], handed: [1, 2], stored: 21 });
        } finally {
          engine.unregisterHooksByPackage('spelling');
        }
      });

      it.skipIf(cell.id === 'sqlite')('a row another connection inserts while a long list is read is judged on the condition of its own entry', async () => {
        await engine.delete(COUNTER, { where: { id: { $ne: 0 } }, multi: true, context: system } as never);
        const rest = Array.from({ length: 600 }, (_, i) => ({ id: 1000 + i, qty: 5 }));
        await engine.insert(COUNTER, rest as never, { context: system } as never);
        const find = driver.find;
        let inserted = false;
        (driver as any).find = async (object: string, query: any, options?: any) => {
          // The ids are known by now, and no row is locked yet.
          if (object === COUNTER && options?.lockRows && !inserted) {
            inserted = true;
            await driver.create(COUNTER, { id: 7, qty: 10 });
          }
          return find.call(driver, object, query, options);
        };
        try {
          const list = [{ where: { id: '7', qty: 1 }, data: { qty: 99 } }, { where: { id: '07', qty: 10 }, data: { qty: 17 } }, ...rest.map(({ id }) => ({ where: { id: String(id) }, data: { qty: 6 } }))];
          expect(await engine.updateEach(COUNTER, list as never, { context: system } as never)).toEqual({ changed: 601, unchanged: [0] });
          expect(inserted).toBe(true);
        } finally {
          driver.find = find;
        }
        expect(((await all(COUNTER)) as Array<Record<string, unknown>>).slice(0, 2).map((r) => Number(r.qty))).toEqual([17, 6]);
      }, 60_000);

      it('an empty list does nothing', async () => {
        expect(await together([], system)).toEqual({ changed: 0, unchanged: [] });
        expect(sent).toEqual([]);
      });

      const refusals: Array<[string, unknown, RegExp]> = [
        ['not a list', { where: { id: 'l1' }, data: {} }, /takes a list/],
        ['an entry that is not an object', ['l1'], /entry 0 is not/],
        ['another key in an entry', [{ where: { id: 'l1' }, data: {} }, { where: { id: 'l2' }, data: {}, multi: true }], /entry 1 has 'multi'/],
        ['no id', [{ where: { qty: 1 }, data: {} }], /entry 0 does not name one row/],
        ['an id that is a condition', [{ where: { id: { $in: ['l1', 'l2'] } }, data: {} }], /entry 0 does not name one row/],
        ['no values', [{ where: { id: 'l1' } }], /entry 0 has no `data`/],
        ['an id among the values', [{ where: { id: 'l1' }, data: { id: 'l2' } }], /entry 0 has an `id` in its `data`/],
        ['too many entries', Array.from({ length: 10_001 }, () => ({ where: { id: 'l1' }, data: {} })), /at most 10000 entries/],
      ];
      for (const [what, entries, words] of refusals) {
        it(`refuses ${what} with 400 before anything runs`, async () => {
          const refusal = await engine.updateEach(LOT, entries as never, { context: system } as never).catch((e: unknown) => e);
          expect(refusal).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, message: expect.stringMatching(words) });
          expect([sent, calls]).toEqual([[], []]);
        });
      }

      it.skipIf(cell.id === 'sqlite')('two calls that take the same 1,200 rows in opposite order both end: a list longer than one read locks in one order too', async () => {
        const many = Array.from({ length: 1200 }, (_, i) => ({ id: `${i % 2 ? 'n' : 'N'}${String(i).padStart(4, '0')}`, name: `N${i}`, bin: 'b1', qty: 5 }));
        await engine.insert(LOT, many as never, { context: system } as never);
        const list = many.map(({ id }) => ({ where: { id, qty: 5 }, data: { qty: 4 } }));
        const answers = await Promise.all([together(list, system), together([...list].reverse(), system)]);
        expect(answers.map((answer) => answer.changed).sort((a, b) => a - b)).toEqual([0, 1200]);
      }, 60_000);

      it.skipIf(cell.id === 'sqlite')('two calls that take the same rows in opposite order both end, and no change is lost', async () => {
        await engine.update(LOT, { reserve: null }, { where: { id: 'l5' }, multi: true, context: system } as never);
        const list = ids.map((id, i) => ({ where: { id, qty: 10 * (i + 1) }, data: { qty: 10 * (i + 1) - 1 } }));
        const [one, other] = await Promise.all([together(list, system), together([...list].reverse(), system)]);
        expect([one!.changed, other!.changed].sort()).toEqual([0, 5]);
        expect(((await all(LOT)) as Array<Record<string, unknown>>).map((r) => Number(r.qty))).toEqual([9, 19, 29, 39, 49]);
      });
    },
  );
}

describe('[#44290] updateEach on a driver without updateMany', () => {
  /** A plugin driver, whose predicate writes the engine does not offer, or a driver that has none. */
  const engineOn = async (external: boolean) => {
    const engine = new ObjectQL();
    const written: string[] = [];
    engine.registerDriver({
      name: 'remote', version: '0.0.1', supports: { transactionsUnsupported: true },
      async connect() {}, async disconnect() {}, async syncSchema() {},
      async find() { return [{ id: 'n1', label: 'One' }]; },
      async update(_object: string, id: string) { written.push(id); return { id }; },
      ...(external ? { async updateMany() { written.push('many'); return 1; } } : {}),
    } as never);
    if (external) engine.registerDatasourceDef({ name: 'remote', driver: 'spike_remote', schemaMode: 'external', external: { allowWrites: true } } as never);
    engine.registerApp({
      id: PACKAGE, name: 'Remote',
      objects: [{
        name: 'remote_node', datasource: 'remote', fields: { label: { name: 'label', type: 'text' } },
        ...(external ? { external: { writable: true } } : {}),
      }],
    } as never);
    return { engine, written };
  };
  const refusalOf = (call: Promise<unknown>) => call.then(() => 'no refusal', (e: Error & { code?: string; status?: number }) => [e.name, e.message, e.code, e.status]);

  it.each([['an external datasource', true, /multi-row predicate update/], ['any other', false, /options\.multi=true/]] as const)(
    'refuses in the words of the single call, and writes nothing: %s', async (_which, external, words) => {
      const { engine, written } = await engineOn(external);
      const single = await refusalOf(engine.update('remote_node', { label: 'x' }, { where: { id: 'n1', label: 'One' }, multi: true, context: { isSystem: true } } as never));
      const list = await refusalOf(engine.updateEach('remote_node', [{ where: { id: 'n1', label: 'One' }, data: { label: 'x' } }], { context: { isSystem: true } } as never));
      expect(single[1]).toMatch(words);
      expect(list).toEqual(single);
      expect(written).toEqual([]);
    },
  );
});
