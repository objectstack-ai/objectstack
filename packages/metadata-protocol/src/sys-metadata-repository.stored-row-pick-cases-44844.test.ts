// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44844, step C] Which stored row a write addresses, case by case.
 *
 * A save and a publish used to ask the store for each row by its own SQL
 * filter: the package's row, the package-less one beside it, the draft, the
 * published row under it. They now take the item's rows in one read and pick
 * in code. This table is the picks: every situation where the item has more
 * than one stored row, or a row that is not the one the caller named. It was
 * written against the SQL picks, green, before the reads were joined, and is
 * unchanged by that.
 *
 * Each case runs with the rows stored in the order written and in reverse, so
 * no answer rests on which row a store returns first, and is asked three ways:
 * `headAt` (the version a caller is served), `put` (the row really written)
 * and, for a publish, `promoteDraft` (the draft taken, the row replaced).
 */

import { describe, expect, it } from 'vitest';
import {
  assertEngineDeleteDispatch,
  assertEngineFindOnePredicate,
  assertEngineUpdateDispatch,
} from '@objectstack/metadata-core';
import { sortAsAsked, type EngineOrder } from './engine-order.testkit.js';
import { SysMetadataRepository } from './sys-metadata-repository.js';

type Row = Record<string, unknown>;

const A = 'com.example.a';
const B = 'com.example.b';

interface Stored {
  /** The row's id, which the expectations name. */
  id: string;
  state: 'active' | 'draft';
  /** The package it is bound to; omitted, none. */
  pkg?: string;
  type?: string;
  member?: string;
  body?: Row;
}

function makeEngine(stored: readonly Stored[], defaults: { type: string; name: string }, disabled: readonly string[] = []) {
  const tables: Record<string, Row[]> = {
    sys_metadata: stored.map((row) => ({
      id: row.id,
      type: row.type ?? defaults.type,
      name: defaults.name,
      state: row.state,
      package_id: row.pkg ?? null,
      bundle_member: row.member ?? null,
      metadata: JSON.stringify(row.body ?? { label: row.id }),
      checksum: `sum-${row.id}`,
      version: 1,
    })),
    sys_metadata_history: [],
  };
  let nextId = 1;
  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([key, value]) => {
      if (key.startsWith('$')) throw new Error(`fake matcher: unimplemented combinator ${key}`);
      // SQL's equality: `null` asks IS NULL, and an absent key is a NULL column.
      return (row[key] ?? null) === (value ?? null);
    });
  return {
    tables,
    registry: { isPackageDisabled: (id: string) => disabled.includes(id) },
    async find(table: string, query: { where: Row; orderBy?: EngineOrder; limit?: number }) {
      const rows = (tables[table] ?? []).filter((row) => matches(row, query.where));
      sortAsAsked(rows, query.orderBy);
      return (typeof query.limit === 'number' ? rows.slice(0, query.limit) : rows).map((row) => ({ ...row }));
    },
    async findOne(table: string, query: { where: Row }) {
      assertEngineFindOnePredicate(table, query);
      const row = (tables[table] ?? []).find((stored) => matches(stored, query.where));
      return row ? { ...row } : null;
    },
    async insert(table: string, data: Row) {
      const row = { id: `new_${nextId++}`, ...data };
      tables[table]!.push(row);
      return { id: String(row.id) };
    },
    async update(table: string, data: Row, opts: { where: Row }) {
      assertEngineUpdateDispatch(data, opts);
      const row = tables[table]!.find((stored) => matches(stored, opts.where));
      if (row) Object.assign(row, data);
      return { id: String(row?.id) };
    },
    async delete(table: string, opts: { where: Row }) {
      assertEngineDeleteDispatch(opts);
      const before = tables[table]!.length;
      tables[table] = tables[table]!.filter((row) => !matches(row, opts.where));
      return { deleted: before - tables[table]!.length };
    },
  };
}

const repoOver = (engine: ReturnType<typeof makeEngine>) =>
  new SysMetadataRepository({ engine: engine as never, orgLabel: 'env' });

/** `head`: the id of the row the write addresses, `null` for a create. `into`: the package it writes under. */
type Expected = { head: string | null; into: string | null } | { ambiguous: readonly string[]; served?: string };

interface WriteCase {
  title: string;
  type?: string;
  stored: readonly Stored[];
  disabled?: readonly string[];
  write: { state: 'active' | 'draft'; pkg?: string; body?: Row };
  expected: Expected;
  /** What the history says the write did; the published row under a first draft is what makes it an update. */
  op?: 'create' | 'update';
}

const action = (object: string, label = object): Row => ({ name: 'close', label, objectName: object, type: 'script' });

const WRITES: readonly WriteCase[] = [
  // ── No package named, a published row bound to one ────────────────────────
  {
    title: 'a first draft naming no package goes into the package of the published row',
    stored: [{ id: 'live-a', state: 'active', pkg: A }],
    write: { state: 'draft' },
    expected: { head: null, into: A },
    op: 'update',
  },
  {
    title: 'a package-less published row beside the package\'s is no second package',
    stored: [{ id: 'live-a', state: 'active', pkg: A }, { id: 'live-env', state: 'active' }],
    write: { state: 'draft' },
    expected: { head: null, into: A },
    op: 'update',
  },
  {
    title: 'the package\'s pending draft is the one updated',
    stored: [{ id: 'live-a', state: 'active', pkg: A }, { id: 'draft-a', state: 'draft', pkg: A }],
    write: { state: 'draft' },
    expected: { head: 'draft-a', into: A },
  },
  {
    title: 'an unbound draft of a package\'s item is adopted, never forked',
    stored: [{ id: 'live-a', state: 'active', pkg: A }, { id: 'draft-env', state: 'draft' }],
    write: { state: 'draft' },
    expected: { head: 'draft-env', into: A },
  },
  {
    title: 'the package\'s draft wins over an unbound draft beside it',
    stored: [
      { id: 'draft-env', state: 'draft' },
      { id: 'live-a', state: 'active', pkg: A },
      { id: 'draft-a', state: 'draft', pkg: A },
    ],
    write: { state: 'draft' },
    expected: { head: 'draft-a', into: A },
  },
  {
    title: 'another package\'s draft is not this item\'s',
    stored: [{ id: 'live-a', state: 'active', pkg: A }, { id: 'draft-b', state: 'draft', pkg: B }],
    write: { state: 'draft' },
    expected: { head: null, into: A },
    op: 'update',
  },
  // ── No package named, two packages ────────────────────────────────────────
  {
    title: 'two packages\' published rows are ambiguous',
    stored: [{ id: 'live-b', state: 'active', pkg: B }, { id: 'live-a', state: 'active', pkg: A }],
    write: { state: 'draft' },
    expected: { ambiguous: [A, B] },
  },
  {
    title: 'two packages\' published rows stay ambiguous beside an unbound draft',
    stored: [
      { id: 'live-b', state: 'active', pkg: B },
      { id: 'draft-env', state: 'draft' },
      { id: 'live-a', state: 'active', pkg: A },
    ],
    write: { state: 'draft' },
    // What a read is served is the unbound draft; the write is refused all the same.
    expected: { ambiguous: [A, B], served: 'draft-env' },
  },
  {
    title: 'never published: two packages\' drafts are ambiguous',
    stored: [{ id: 'draft-b', state: 'draft', pkg: B }, { id: 'draft-a', state: 'draft', pkg: A }],
    write: { state: 'draft' },
    expected: { ambiguous: [A, B] },
  },
  // ── No package named, no published row bound to one ───────────────────────
  {
    title: 'nothing stored: a new draft bound to no package',
    stored: [],
    write: { state: 'draft' },
    expected: { head: null, into: null },
    op: 'create',
  },
  {
    title: 'never published: the one package\'s draft is the address',
    stored: [{ id: 'draft-a', state: 'draft', pkg: A }],
    write: { state: 'draft' },
    expected: { head: 'draft-a', into: A },
  },
  {
    title: 'never published: the unbound draft is the address, two packages\' drafts beside it or not',
    stored: [
      { id: 'draft-b', state: 'draft', pkg: B },
      { id: 'draft-env', state: 'draft' },
      { id: 'draft-a', state: 'draft', pkg: A },
    ],
    write: { state: 'draft' },
    expected: { head: 'draft-env', into: null },
  },
  {
    title: 'the environment\'s own published row, and a package\'s draft beside it: that draft is the address',
    stored: [{ id: 'live-env', state: 'active' }, { id: 'draft-a', state: 'draft', pkg: A }],
    write: { state: 'draft' },
    expected: { head: 'draft-a', into: A },
  },
  {
    title: '...and is passed over when its package is switched off',
    stored: [{ id: 'live-env', state: 'active' }, { id: 'draft-a', state: 'draft', pkg: A }],
    disabled: [A],
    write: { state: 'draft' },
    expected: { head: null, into: null },
    op: 'update',
  },
  // ── A package named ───────────────────────────────────────────────────────
  {
    title: 'a named package\'s draft never reads another package\'s, nor the unbound one',
    stored: [
      { id: 'live-a', state: 'active', pkg: A },
      { id: 'draft-a', state: 'draft', pkg: A },
      { id: 'draft-env', state: 'draft' },
    ],
    write: { state: 'draft', pkg: B },
    expected: { head: null, into: B },
    op: 'create',
  },
  {
    title: 'a named package\'s first draft edits the package-less published row where the package has none',
    stored: [{ id: 'live-env', state: 'active' }, { id: 'live-a', state: 'active', pkg: A }],
    write: { state: 'draft', pkg: B },
    expected: { head: null, into: B },
    op: 'update',
  },
  {
    title: 'two packages: the named one\'s draft is updated',
    stored: [{ id: 'draft-b', state: 'draft', pkg: B }, { id: 'draft-a', state: 'draft', pkg: A }],
    write: { state: 'draft', pkg: A },
    expected: { head: 'draft-a', into: A },
  },
  {
    title: 'a published save naming a package replaces that package\'s row, its draft untouched',
    stored: [
      { id: 'live-b', state: 'active', pkg: B },
      { id: 'draft-a', state: 'draft', pkg: A },
      { id: 'live-env', state: 'active' },
      { id: 'live-a', state: 'active', pkg: A },
    ],
    write: { state: 'active', pkg: A },
    expected: { head: 'live-a', into: A },
  },
  {
    title: 'a published save naming no package addresses the package-less row alone',
    stored: [{ id: 'live-a', state: 'active', pkg: A }, { id: 'live-env', state: 'active' }],
    write: { state: 'active' },
    expected: { head: 'live-env', into: null },
  },
  {
    title: '...and creates it beside a package\'s row',
    stored: [{ id: 'live-a', state: 'active', pkg: A }],
    write: { state: 'active' },
    expected: { head: null, into: null },
    op: 'create',
  },
  // ── A bundled type: one row per language ──────────────────────────────────
  {
    title: 'a bundle: the draft of one language ignores the published row of another',
    type: 'email_template',
    stored: [
      { id: 'live-zh', state: 'active', pkg: A, member: 'zh-CN' },
      { id: 'draft-zh', state: 'draft', pkg: A, member: 'zh-CN' },
    ],
    write: { state: 'draft', body: { name: 'invite', subject: 'Hello' } },
    expected: { head: null, into: null },
    op: 'create',
  },
  {
    title: 'a bundle: a language\'s draft inherits the package of that language\'s row',
    type: 'email_template',
    stored: [
      { id: 'live-en', state: 'active', pkg: B },
      { id: 'live-zh', state: 'active', pkg: A, member: 'zh-CN' },
      { id: 'draft-en', state: 'draft', pkg: B },
    ],
    write: { state: 'draft', body: { name: 'invite', locale: 'zh-CN', subject: 'Hi' } },
    expected: { head: null, into: A },
    op: 'update',
  },
  {
    title: 'a bundle: the named package\'s row of the language written',
    type: 'email_template',
    stored: [
      { id: 'live-en', state: 'active', pkg: A },
      { id: 'live-zh-b', state: 'active', pkg: B, member: 'zh-CN' },
      { id: 'live-zh', state: 'active', pkg: A, member: 'zh-CN' },
    ],
    write: { state: 'active', pkg: A, body: { name: 'invite', locale: 'zh-CN', subject: 'Hi' } },
    expected: { head: 'live-zh', into: A },
  },
  // ── An action is keyed by its object too ──────────────────────────────────
  {
    title: 'an action on another object than the package\'s is the environment\'s own',
    type: 'action',
    stored: [{ id: 'live-a', state: 'active', pkg: A, body: action('case') }],
    write: { state: 'draft', body: action('lead') },
    expected: { head: null, into: null },
    op: 'create',
  },
  {
    title: 'an action on the package\'s object goes into the package',
    type: 'action',
    stored: [{ id: 'live-a', state: 'active', pkg: A, body: action('case') }],
    write: { state: 'draft', body: action('case', 'Close it') },
    expected: { head: null, into: A },
    op: 'update',
  },
  {
    title: 'an unbound action draft on another object is not adopted into the package',
    type: 'action',
    stored: [
      { id: 'live-a', state: 'active', pkg: A, body: action('case') },
      { id: 'draft-env', state: 'draft', body: action('lead') },
    ],
    write: { state: 'draft', body: action('case', 'Close it') },
    expected: { head: null, into: A },
    op: 'update',
  },
  // ── The type's other spelling ─────────────────────────────────────────────
  {
    title: 'a row stored under the other spelling of the type is no row of this address',
    stored: [
      { id: 'live-plural', state: 'active', pkg: A, type: 'views' },
      { id: 'draft-plural', state: 'draft', pkg: A, type: 'views' },
      { id: 'live-env', state: 'active' },
    ],
    write: { state: 'draft' },
    expected: { head: null, into: null },
    op: 'update',
  },
];

const ORDERS = [
  { order: 'as written', of: <T>(rows: readonly T[]) => [...rows] },
  { order: 'reversed', of: <T>(rows: readonly T[]) => [...rows].reverse() },
];

describe.each(ORDERS)('[#44844] the row a write addresses, rows stored $order', ({ of }) => {
  for (const c of WRITES) {
    const type = c.type ?? 'view';
    const ref = { org: 'env', type: type as 'view', name: type === 'email_template' ? 'invite' : type === 'action' ? 'close' : 'case_grid' };
    const body = c.write.body ?? { label: 'written' };
    const member = type === 'email_template' ? (body.locale as string | undefined) : undefined;
    const address = { state: c.write.state, ...(c.write.pkg !== undefined ? { packageId: c.write.pkg } : {}) };

    it(c.title, async () => {
      const engine = makeEngine(of(c.stored), ref, c.disabled);
      const repo = repoOver(engine);
      const served = await repo.headAt(ref, { ...address, member, body });
      const rowsBefore = structuredClone(engine.tables.sys_metadata!);
      const put = () => repo.put(ref, body, {
        ...address, parentVersion: served.head?.hash ?? null, actor: null, draftChangesBy: 'api', intent: 'runtime-only',
      });

      if ('ambiguous' in c.expected) {
        // A read's token names no package picked by storage order; the write is refused, naming each.
        expect({ head: served.head?.hash ?? null, packageId: served.packageId })
          .toEqual({ head: c.expected.served === undefined ? null : `sum-${c.expected.served}`, packageId: null });
        const refusal = await put().then(() => undefined, (error: Error & { code?: string }) => error);
        expect(refusal).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        for (const candidate of c.expected.ambiguous) expect(refusal!.message).toContain(candidate);
        expect(engine.tables.sys_metadata).toEqual(rowsBefore);
        return;
      }

      const { head, into } = c.expected;
      expect({ head: served.head?.hash ?? null, packageId: served.packageId })
        .toEqual({ head: head === null ? null : `sum-${head}`, packageId: into });

      await put();
      const written = engine.tables.sys_metadata!.filter(
        (row) => !rowsBefore.some((before) => before.id === row.id && before.checksum === row.checksum),
      );
      expect(written.map((row) => ({ id: row.id, state: row.state, pkg: row.package_id }))).toEqual([
        { id: head ?? 'new_1', state: c.write.state, pkg: into },
      ]);
      expect(engine.tables.sys_metadata).toHaveLength(rowsBefore.length + (head === null ? 1 : 0));
      expect(engine.tables.sys_metadata_history![0]).toMatchObject({
        operation_type: c.op ?? 'update',
        previous_checksum: head === null ? null : `sum-${head}`,
      });
    });
  }
});

interface PublishCase {
  title: string;
  type?: string;
  stored: readonly Stored[];
  publish: { packageId: string | null; adoptInto?: string; member?: string };
  /** The draft taken, and the published row it replaces (`null`: a new one). */
  expected: { draft: string; replaces: string | null; into: string | null };
}

const PUBLISHES: readonly PublishCase[] = [
  {
    title: 'the named package\'s draft replaces that package\'s row, beside another package\'s pair',
    stored: [
      { id: 'live-b', state: 'active', pkg: B },
      { id: 'draft-b', state: 'draft', pkg: B },
      { id: 'live-a', state: 'active', pkg: A },
      { id: 'draft-a', state: 'draft', pkg: A },
    ],
    publish: { packageId: A },
    expected: { draft: 'draft-a', replaces: 'live-a', into: A },
  },
  {
    title: 'a package\'s first publish creates its row beside the package-less one',
    stored: [{ id: 'live-env', state: 'active' }, { id: 'draft-a', state: 'draft', pkg: A }],
    publish: { packageId: A },
    expected: { draft: 'draft-a', replaces: null, into: A },
  },
  {
    title: 'the unbound draft replaces the package-less row',
    stored: [
      { id: 'draft-a', state: 'draft', pkg: A },
      { id: 'live-a', state: 'active', pkg: A },
      { id: 'draft-env', state: 'draft' },
      { id: 'live-env', state: 'active' },
    ],
    publish: { packageId: null },
    expected: { draft: 'draft-env', replaces: 'live-env', into: null },
  },
  {
    title: 'an unbound draft adopted into a package replaces that package\'s row',
    stored: [{ id: 'live-a', state: 'active', pkg: A }, { id: 'draft-env', state: 'draft' }],
    publish: { packageId: null, adoptInto: A },
    expected: { draft: 'draft-env', replaces: 'live-a', into: A },
  },
  {
    title: 'a bundle: the draft of the language named replaces that language\'s row',
    type: 'email_template',
    stored: [
      { id: 'draft-en', state: 'draft', pkg: A, body: { name: 'invite', subject: 'Hello' } },
      { id: 'live-en', state: 'active', pkg: A, body: { name: 'invite', subject: 'Hello' } },
      { id: 'draft-zh', state: 'draft', pkg: A, member: 'zh-CN', body: { name: 'invite', locale: 'zh-CN', subject: 'Hi' } },
      { id: 'live-zh', state: 'active', pkg: A, member: 'zh-CN', body: { name: 'invite', locale: 'zh-CN', subject: 'Hey' } },
    ],
    publish: { packageId: A, member: 'zh-CN' },
    expected: { draft: 'draft-zh', replaces: 'live-zh', into: A },
  },
  {
    title: 'rows under the other spelling of the type are neither the draft nor the row replaced',
    stored: [
      { id: 'draft-plural', state: 'draft', pkg: A, type: 'views' },
      { id: 'live-plural', state: 'active', pkg: A, type: 'views' },
      { id: 'draft-a', state: 'draft', pkg: A },
    ],
    publish: { packageId: A },
    expected: { draft: 'draft-a', replaces: null, into: A },
  },
];

describe.each(ORDERS)('[#44844] the draft a publish takes and the row it replaces, rows stored $order', ({ of }) => {
  for (const c of PUBLISHES) {
    const type = c.type ?? 'view';
    const ref = { org: 'env', type: type as 'view', name: type === 'email_template' ? 'invite' : 'case_grid' };

    it(c.title, async () => {
      const engine = makeEngine(of(c.stored), ref);
      const { draft, replaces, into } = c.expected;
      const draftBody = JSON.parse(String(engine.tables.sys_metadata!.find((row) => row.id === draft)!.metadata));
      const untouched = structuredClone(engine.tables.sys_metadata!.filter((row) => row.id !== draft && row.id !== replaces));

      const result = await repoOver(engine).promoteDraft(ref, {
        actor: null, intent: 'runtime-only', expectedDraftHash: `sum-${draft}`, ...c.publish,
      });

      expect(result.packageId).toBe(into);
      expect(result.draftDrainFailed).toBeUndefined();
      const live = engine.tables.sys_metadata!.find((row) => row.id === (replaces ?? 'new_1'));
      expect(live).toMatchObject({ state: 'active', package_id: into });
      expect(JSON.parse(String(live!.metadata))).toEqual(draftBody);
      // Only the draft taken is gone, and no other row moved.
      expect(engine.tables.sys_metadata!.some((row) => row.id === draft)).toBe(false);
      expect(engine.tables.sys_metadata!.filter((row) => row !== live)).toEqual(untouched);
      expect(engine.tables.sys_metadata_history![0]).toMatchObject({
        operation_type: 'publish',
        previous_checksum: replaces === null ? null : `sum-${replaces}`,
      });
    });
  }
});
