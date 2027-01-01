// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import {
  installFileReferenceHooks,
  FileReferenceCopyError,
  FileConstraintError,
  FileFieldBulkWriteError,
  type FileReferenceEngine,
} from './file-reference-lifecycle.js';
import { assertEngineFindOnePredicate } from '@objectstack/objectql';
import { resolveThrownHttpError } from '@objectstack/types';
import { renderValidationMessage } from '@objectstack/spec/system';

const silentLogger = () => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn() });

/** Object schemas the fake registry serves. `sys_file` must be present or the
 * whole module is inert by design. */
const REGISTRY: Record<string, any> = {
  sys_file: { name: 'sys_file', fields: { id: { type: 'text' }, key: { type: 'text' } } },
  product: {
    name: 'product',
    fields: {
      id: { type: 'text' },
      name: { type: 'text' },
      image: { type: 'image' },
      gallery: { type: 'image', multiple: true },
    },
  },
  // No file-class field — every hook must exit before doing any I/O.
  tag: { name: 'tag', fields: { id: { type: 'text' }, label: { type: 'text' } } },
};

function fakeEngine(opts: {
  files?: Array<Record<string, unknown>>;
  records?: Record<string, Array<Record<string, unknown>>>;
  registry?: Record<string, any>;
} = {}) {
  const registry = opts.registry ?? REGISTRY;
  const tables: Record<string, Array<Record<string, unknown>>> = {
    sys_file: [...(opts.files ?? [])],
    ...Object.fromEntries(Object.entries(opts.records ?? {}).map(([k, v]) => [k, [...v]])),
  };
  const hooks = new Map<string, Array<(ctx: any) => Promise<void> | void>>();
  const calls: Array<{ op: string; object: string; arg: unknown }> = [];

  const matchValue = (actual: unknown, expected: unknown): boolean => {
    if (expected && typeof expected === 'object' && Array.isArray((expected as any).$in)) {
      return (expected as any).$in.some((v: unknown) => String(v) === String(actual));
    }
    return actual === expected;
  };
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
      return matchValue(row[k], v);
    });

  const engine: FileReferenceEngine & {
    tables: typeof tables;
    calls: typeof calls;
    trigger(event: string, ctx: any): Promise<void>;
  } = {
    registerHook(event, handler, opts2) {
      // Global registration — any object may declare a file-class field.
      expect(opts2?.object).toBeUndefined();
      const list = hooks.get(event) ?? [];
      list.push(handler);
      hooks.set(event, list);
    },
    getObject(name) {
      return registry[name];
    },
    async find(object, options: any) {
      calls.push({ op: 'find', object, arg: options?.where });
      const rows = (tables[object] ?? []).filter((r) => matches(r, options?.where ?? {}));
      return typeof options?.limit === 'number' ? rows.slice(0, options.limit) : rows;
    },
    async findOne(object, options: any) {
      assertEngineFindOnePredicate(object, options);
      calls.push({ op: 'findOne', object, arg: options?.where });
      return (tables[object] ?? []).find((r) => matches(r, options?.where ?? {})) ?? null;
    },
    async insert(object, data: any) {
      calls.push({ op: 'insert', object, arg: data });
      (tables[object] ??= []).push({ ...data });
      return data;
    },
    async update(object, data: any) {
      calls.push({ op: 'update', object, arg: data });
      const row = (tables[object] ?? []).find((r) => String(r.id) === String(data.id));
      if (row) Object.assign(row, data);
      return row;
    },
    tables,
    calls,
    async trigger(event, ctx) {
      for (const h of hooks.get(event) ?? []) await h(ctx);
    },
  };
  return engine;
}

function fakeStorage() {
  return {
    download: vi.fn(async () => Buffer.from('the-bytes')),
    upload: vi.fn(async () => {}),
    delete: vi.fn(async () => {}),
    exists: vi.fn(async () => true),
    getInfo: vi.fn(async () => ({ key: 'k', size: 9, contentType: 'image/png', lastModified: new Date() })),
  } as any;
}

type Engine = ReturnType<typeof fakeEngine>;

/** Drive an engine-shaped insert: beforeInsert → driver write → afterInsert,
 * with the same ctx object throughout and `input.data` as the persisted row
 * (exactly what engine.ts hands the driver). */
/**
 * [#6966] The engine's dispatch marker as a single-record write carries it.
 * A hand-built context without one already reads as "not a per-row dispatch",
 * so stating it here changes no verdict — it makes the per-row driver's marker
 * a visible difference rather than a hidden one.
 */
function recordDispatch(scope: Record<string, unknown> = {}) {
  return { mode: 'record' as const, index: 0, scope };
}

async function driveInsert(engine: Engine, object: string, data: Record<string, unknown>, id: string) {
  const ctx: any = { object, event: 'beforeInsert', input: { data }, dispatch: recordDispatch() };
  await engine.trigger('beforeInsert', ctx);
  // Explicitly typed rather than left to spread-inference: TS drops a spread
  // source's index signature when it has no KNOWN properties, so an
  // un-annotated `row` here infers as bare `{ id: string }` and every
  // `row.<dataKey>` read below is an error — the shape IS
  // `Record<string, unknown>` at runtime (the caller's `data` plus `id`), this
  // just states it so the checker agrees.
  const row: Record<string, unknown> & { id: string } = { ...(ctx.input.data as Record<string, unknown>), id };
  (engine.tables[object] ??= []).push(row);
  ctx.event = 'afterInsert';
  ctx.result = row;
  await engine.trigger('afterInsert', ctx);
  return row;
}

async function driveUpdate(engine: Engine, object: string, id: string, data: Record<string, unknown>) {
  const ctx: any = { object, event: 'beforeUpdate', input: { id, data }, dispatch: recordDispatch() };
  await engine.trigger('beforeUpdate', ctx);
  const row = (engine.tables[object] ?? []).find((r) => String(r.id) === String(id));
  if (row) Object.assign(row, ctx.input.data);
  ctx.event = 'afterUpdate';
  ctx.result = row;
  await engine.trigger('afterUpdate', ctx);
  return row;
}

/**
 * Drive an engine-shaped PREDICATE (`multi: true`) update — the per-row
 * fan-out `engine.update` actually performs (`engine.ts`, the `isPredicatePath`
 * branch).
 *
 * [#7102] Sibling of {@link driveDelete}'s predicate path, and modelled on the
 * same two engine methods:
 *
 *  - `dispatchPerRowBeforeHooks` — one `beforeUpdate` per matched row, on a
 *    single-record-shaped context carrying THAT row's `input.id` and
 *    `previous`, the SHARED batch payload as `input.data` (read fresh and
 *    written back per row, ADR-0058 Addendum II D3), the caller's `options`
 *    (`multi`/`where` still visible in the before phase), and one `scope`
 *    identity across every dispatch of both phases;
 *  - `buildPerRowAfterContexts` — one `afterUpdate` per matched row, whose
 *    `input.data` is a shallow COPY of the payload and whose `result` is
 *    `row ⊕ payload`.
 *
 * The driver write between them is ONE `SET` clause applied to every matched
 * row, which is the whole subject of #7102: the payload the driver persists is
 * batch-scoped, so whatever id it holds lands in all N rows.
 */
async function driveMultiUpdate(
  engine: Engine,
  object: string,
  where: Record<string, unknown>,
  data: Record<string, unknown>,
) {
  const rows = (engine.tables[object] ?? []).filter((r) =>
    Object.entries(where).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }),
  );
  const options = { multi: true, where };
  const scope: Record<string, unknown> = {};
  const preImages = rows.map((r) => ({ ...r }));

  // ── before phase: per row, over ONE shared payload ───────────────
  const batchInput: any = { data, options };
  for (let i = 0; i < rows.length; i++) {
    const ctx: any = {
      object,
      event: 'beforeUpdate',
      input: { id: rows[i].id, data: batchInput.data, options },
      previous: preImages[i],
      dispatch: { mode: 'per-row' as const, index: i, scope },
    };
    await engine.trigger('beforeUpdate', ctx);
    batchInput.data = ctx.input.data; // D3 accumulate half
  }

  // ── the driver write: ONE SET clause, every matched row ──────────
  for (const row of rows) Object.assign(row, batchInput.data);

  // ── after phase: per row ─────────────────────────────────────────
  for (let i = 0; i < rows.length; i++) {
    const ctx: any = {
      object,
      event: 'afterUpdate',
      input: { id: rows[i].id, data: { ...batchInput.data }, options },
      previous: preImages[i],
      result: { ...preImages[i], ...batchInput.data },
      dispatch: { mode: 'per-row' as const, index: i, scope },
    };
    await engine.trigger('afterUpdate', ctx);
  }
  return rows;
}

/**
 * Drive an engine-shaped delete.
 *
 * [#6966] A `where`-shaped delete is driven the way the engine has actually
 * driven it since #5038/#5574 — the doomed rows are matched FIRST, then
 * `beforeDelete` and `afterDelete` each fire once per matched row on a
 * single-record-shaped context carrying that row's `input.id` and the
 * `dispatch` marker, with one `scope` object shared by all of them.
 *
 * This driver used to model the pre-#5574 batch dispatch instead: ONE context
 * with no `id`, carrying only `options.where`. The engine stopped producing
 * that shape two releases ago, so the release-on-multi-delete case below was
 * passing against a dispatch that no longer exists.
 */
async function driveDelete(engine: Engine, object: string, input: any) {
  const where = input?.options?.where;
  const byId = input?.id != null;
  const doomed = byId
    ? (() => {
        const ids = typeof input.id === 'object' ? input.id.$in : [input.id];
        return (engine.tables[object] ?? []).filter((r) => ids.some((i: unknown) => String(i) === String(r.id)));
      })()
    : where
      ? (engine.tables[object] ?? []).filter((r) => Object.entries(where).every(([k, v]) => { if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`); return r[k] === v; }))
      : [];

  const drop = () => {
    const gone = new Set(doomed.map((r) => String(r.id)));
    engine.tables[object] = (engine.tables[object] ?? []).filter((r) => !gone.has(String(r.id)));
  };

  if (byId) {
    // Single-id path: ONE context, reused across the pair, `mode: 'record'`.
    const ctx: any = { object, event: 'beforeDelete', input, dispatch: recordDispatch() };
    await engine.trigger('beforeDelete', ctx);
    drop();
    ctx.event = 'afterDelete';
    await engine.trigger('afterDelete', ctx);
    return;
  }

  // Predicate path: per-row fan-out, one shared scope, fresh context per row.
  const scope: Record<string, unknown> = {};
  const rowCtx = (event: string, row: any, index: number) => ({
    object,
    event,
    input: { id: row.id, options: input?.options },
    previous: row,
    dispatch: { mode: 'per-row' as const, index, scope },
  });
  for (let i = 0; i < doomed.length; i++) await engine.trigger('beforeDelete', rowCtx('beforeDelete', doomed[i], i));
  drop();
  for (let i = 0; i < doomed.length; i++) await engine.trigger('afterDelete', rowCtx('afterDelete', doomed[i], i));
}

function install(engine: Engine, storage: any = fakeStorage()) {
  const logger = silentLogger();
  installFileReferenceHooks(engine, () => storage, logger);
  return { logger, storage };
}

const file = (over: Record<string, unknown> = {}) => ({
  id: 'file_a',
  key: 'user/file_a.png',
  name: 'a.png',
  mime_type: 'image/png',
  size: 10,
  scope: 'user',
  status: 'committed',
  ...over,
});

describe('File Reference Ownership (ADR-0104 D3 wave 2)', () => {
  // ── Claim ────────────────────────────────────────────────────────
  describe('claim', () => {
    it('claims a file id written into a field on insert', async () => {
      const engine = fakeEngine({ files: [file()] });
      install(engine);

      await driveInsert(engine, 'product', { name: 'Widget', image: 'file_a' }, 'p1');

      expect(engine.tables.sys_file[0]).toMatchObject({
        id: 'file_a',
        ref_object: 'product',
        ref_id: 'p1',
        ref_field: 'image',
      });
    });

    it('claims every id of a multiple:true field', async () => {
      const engine = fakeEngine({ files: [file(), file({ id: 'file_b', key: 'user/file_b.png' })] });
      install(engine);

      await driveInsert(engine, 'product', { gallery: ['file_a', 'file_b'] }, 'p1');

      expect(engine.tables.sys_file.map((f) => [f.id, f.ref_field])).toEqual([
        ['file_a', 'gallery'],
        ['file_b', 'gallery'],
      ]);
    });

    it('brings a tombstoned file back to life when it is referenced again', async () => {
      const engine = fakeEngine({
        files: [file({ status: 'deleted', deleted_at: '2026-01-01T00:00:00.000Z' })],
      });
      install(engine);

      await driveInsert(engine, 'product', { image: 'file_a' }, 'p1');

      expect(engine.tables.sys_file[0]).toMatchObject({
        status: 'committed',
        deleted_at: null,
        ref_id: 'p1',
      });
    });
  });

  // ── [#33125] The reclaim stamp of an upload made before its record ─
  describe('the reclaim stamp of an upload made before its record', () => {
    const STAMP = '2026-01-01T00:00:00.000Z';

    it('is cleared before the driver writes the record that names the file', async () => {
      const engine = fakeEngine({ files: [file({ deleted_at: STAMP })] });
      install(engine);

      // The before phase alone: the stamp is gone even if the claim after the
      // write never runs.
      await engine.trigger('beforeInsert', { object: 'product', event: 'beforeInsert', input: { data: { image: 'file_a' } }, dispatch: recordDispatch() });

      expect(engine.tables.sys_file[0]).toMatchObject({ status: 'committed', deleted_at: null });
      expect(engine.tables.sys_file[0].ref_id).toBeUndefined();
    });

    it('is cleared by the claim itself', async () => {
      const engine = fakeEngine({ files: [file({ deleted_at: STAMP })] });
      install(engine);

      // The after phase alone: a claim that was not preceded by the before hook.
      await engine.trigger('afterInsert', { object: 'product', event: 'afterInsert', result: { id: 'p1', image: 'file_a' } });

      expect(engine.tables.sys_file[0]).toMatchObject({ status: 'committed', deleted_at: null, ref_id: 'p1' });
    });

    it('is cleared on every file of a multiple:true field, through a full write', async () => {
      const engine = fakeEngine({
        files: [file({ deleted_at: STAMP }), file({ id: 'file_b', key: 'user/file_b.png', deleted_at: STAMP })],
      });
      install(engine);

      await driveInsert(engine, 'product', { gallery: ['file_a', 'file_b'] }, 'p1');

      expect(engine.tables.sys_file.map((f) => [f.id, f.ref_id, f.deleted_at])).toEqual([
        ['file_a', 'p1', null],
        ['file_b', 'p1', null],
      ]);
    });

    it('a file with no stamp is claimed with no extra write', async () => {
      const engine = fakeEngine({ files: [file()] });
      install(engine);

      await driveInsert(engine, 'product', { image: 'file_a' }, 'p1');

      const writes = engine.calls.filter((c) => c.op === 'update' && c.object === 'sys_file');
      expect(writes).toHaveLength(1);
      expect(writes[0].arg).not.toHaveProperty('deleted_at');
    });
  });

  // ── Dormancy: the pre-v17 world must cost nothing ────────────────
  describe('dormancy (dual-mode)', () => {
    it('ignores a legacy inline blob value — no sys_file access at all', async () => {
      const engine = fakeEngine({ files: [file()] });
      install(engine);

      await driveInsert(
        engine,
        'product',
        { image: { url: 'https://cdn.example.com/a.png', name: 'a.png' } },
        'p1',
      );

      expect(engine.calls.filter((c) => c.object === 'sys_file')).toHaveLength(0);
      expect(engine.tables.sys_file[0].ref_id).toBeUndefined();
    });

    it.each([
      ['https://cdn.example.com/a.png'],
      ['/api/v1/storage/files/file_a'],
      ['data:image/svg+xml,<svg/>'],
      ['blob:http://localhost/abc'],
    ])('never treats the URL-shaped value %s as a reference', async (value) => {
      const engine = fakeEngine({ files: [file()] });
      install(engine);

      await driveInsert(engine, 'product', { image: value }, 'p1');

      expect(engine.calls.filter((c) => c.object === 'sys_file')).toHaveLength(0);
    });

    it('does nothing for an object with no file-class fields', async () => {
      const engine = fakeEngine({ files: [file()] });
      install(engine);

      await driveInsert(engine, 'tag', { label: 'x' }, 't1');
      await driveDelete(engine, 'tag', { id: 't1' });

      expect(engine.calls.filter((c) => c.object === 'sys_file')).toHaveLength(0);
    });

    it('stays inert when sys_file is not registered (storage plugin absent)', async () => {
      const engine = fakeEngine({
        files: [file()],
        registry: { product: REGISTRY.product },
      });
      install(engine);

      await driveInsert(engine, 'product', { image: 'file_a' }, 'p1');

      expect(engine.calls.filter((c) => c.object === 'sys_file')).toHaveLength(0);
    });
  });

  // ── Release ──────────────────────────────────────────────────────
  describe('release', () => {
    it('releases ownership when the owning record is deleted', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      install(engine);

      await driveDelete(engine, 'product', { id: 'p1' });

      expect(engine.tables.sys_file[0]).toMatchObject({
        ref_object: null,
        ref_id: null,
        ref_field: null,
      });
    });

    it('releases every row of a where-shaped multi delete, in ONE release pass', async () => {
      const engine = fakeEngine({
        files: [
          file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' }),
          file({ id: 'file_b', ref_object: 'product', ref_id: 'p2', ref_field: 'image' }),
        ],
        records: {
          product: [
            { id: 'p1', image: 'file_a', archived: true },
            { id: 'p2', image: 'file_b', archived: true },
          ],
        },
      });
      install(engine);

      await driveDelete(engine, 'product', { options: { where: { archived: true } } });

      expect(engine.tables.sys_file.every((f) => f.ref_id === null)).toBe(true);

      // [#6966] Both rows released by ONE `sys_file` lookup over an `$in`, not
      // one lookup per row. The per-row `afterDelete` fan-out is what made the
      // naive spelling N queries; `dispatch.index === 0` plus the ids the
      // `before` phase collected onto the shared scope is what collapses it.
      const ownershipReads = engine.calls.filter((c) => c.op === 'find' && c.object === 'sys_file');
      expect(ownershipReads).toHaveLength(1);
      expect(ownershipReads[0].arg).toMatchObject({ ref_id: { $in: ['p1', 'p2'] } });

      // And nothing re-queried the deleted object to learn its ids: the engine
      // already handed them over row by row. (The pre-#6966 hook ran one
      // `engine.find(object, { where })` here.)
      expect(engine.calls.filter((c) => c.op === 'find' && c.object === 'product')).toHaveLength(0);
    });

    it('releases the old file and claims the new one when a field is swapped', async () => {
      const engine = fakeEngine({
        files: [
          file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' }),
          file({ id: 'file_b', key: 'user/file_b.png' }),
        ],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      install(engine);

      await driveUpdate(engine, 'product', 'p1', { image: 'file_b' });

      expect(engine.tables.sys_file[0]).toMatchObject({ id: 'file_a', ref_id: null });
      expect(engine.tables.sys_file[1]).toMatchObject({ id: 'file_b', ref_id: 'p1', ref_field: 'image' });
    });

    it('releases when the field is cleared', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      install(engine);

      await driveUpdate(engine, 'product', 'p1', { image: null });

      expect(engine.tables.sys_file[0]).toMatchObject({ ref_id: null });
    });

    it('leaves the file alone when a PATCH does not touch the file field', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a', name: 'old' }] },
      });
      install(engine);

      await driveUpdate(engine, 'product', 'p1', { name: 'new' });

      expect(engine.tables.sys_file[0]).toMatchObject({ ref_id: 'p1', ref_field: 'image' });
      expect(engine.calls.filter((c) => c.op === 'update' && c.object === 'sys_file')).toHaveLength(0);
    });

    it('is idempotent when an update rewrites the same value', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      const { storage } = install(engine);

      await driveUpdate(engine, 'product', 'p1', { image: 'file_a' });

      expect(engine.tables.sys_file[0]).toMatchObject({ ref_id: 'p1', ref_field: 'image' });
      expect(engine.calls.filter((c) => c.op === 'update' && c.object === 'sys_file')).toHaveLength(0);
      expect(storage.download).not.toHaveBeenCalled();
    });

    /**
     * R4 REGRESSION (updated by #3459 PR-5b). Release may tombstone ONLY on a
     * deployment whose file-as-reference migration is verified — and every way
     * of not knowing (no engine method, an unverified flag, a failing read)
     * must keep release tombstone-free, because `deleted_at` is what makes a
     * row a reap candidate. The matching half — the reap guard re-verifying
     * the ownership columns at sweep time — lives in attachment-lifecycle and
     * shipped in the same change; its own regression tests are there.
     */
    it('never tombstones on release when the engine cannot attest the migration (fail closed)', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      install(engine); // fake engine has no isFileReferencesMigrationVerified

      await driveDelete(engine, 'product', { id: 'p1' });

      const row = engine.tables.sys_file[0];
      expect(row.status).toBe('committed');
      expect(row.deleted_at).toBeUndefined();
      const writes = engine.calls.filter((c) => c.op === 'update' && c.object === 'sys_file');
      for (const w of writes) {
        expect(w.arg).not.toHaveProperty('status');
        expect(w.arg).not.toHaveProperty('deleted_at');
      }
    });

    it('never tombstones on release while the deployment is unverified', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      engine.isFileReferencesMigrationVerified = async () => false;
      install(engine);

      await driveDelete(engine, 'product', { id: 'p1' });

      expect(engine.tables.sys_file[0]).toMatchObject({ status: 'committed', ref_id: null });
      expect(engine.tables.sys_file[0].deleted_at).toBeUndefined();
    });

    it('a failing flag read keeps release tombstone-free (unreadable evidence is not permission)', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      engine.isFileReferencesMigrationVerified = async () => {
        throw new Error('sys_migration unreadable');
      };
      install(engine);

      await driveDelete(engine, 'product', { id: 'p1' });

      expect(engine.tables.sys_file[0]).toMatchObject({ status: 'committed', ref_id: null });
    });

    it('tombstones on release once the deployment has verified its migration (#3459 PR-5b)', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      engine.isFileReferencesMigrationVerified = async () => true;
      install(engine);

      await driveDelete(engine, 'product', { id: 'p1' });

      const row = engine.tables.sys_file[0];
      expect(row).toMatchObject({ ref_object: null, ref_id: null, ref_field: null, status: 'deleted' });
      expect(typeof row.deleted_at).toBe('string');
    });

    it('tombstones when an update replaces the field value, on a verified deployment', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      engine.isFileReferencesMigrationVerified = async () => true;
      install(engine);

      await driveUpdate(engine, 'product', 'p1', { image: null });

      expect(engine.tables.sys_file[0]).toMatchObject({ ref_id: null, status: 'deleted' });
    });

    it('releases a non-committed file without tombstoning it, even when verified', async () => {
      // A `pending` row already has its own never-completed reap policy;
      // tombstoning it here would hand it to the wrong lifecycle.
      const engine = fakeEngine({
        files: [file({ status: 'pending', ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      engine.isFileReferencesMigrationVerified = async () => true;
      install(engine);

      await driveDelete(engine, 'product', { id: 'p1' });

      expect(engine.tables.sys_file[0]).toMatchObject({ status: 'pending', ref_id: null });
      expect(engine.tables.sys_file[0].deleted_at).toBeUndefined();
    });
  });

  // ── Exclusive ownership / copy-on-claim ──────────────────────────
  describe('exclusive ownership', () => {
    it('copies the bytes when a second record claims an already-owned file', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      const { storage } = install(engine);

      const row = await driveInsert(engine, 'product', { image: 'file_a' }, 'p2');

      // The second record stores a DIFFERENT id — never the original.
      expect(row.image).not.toBe('file_a');
      expect(typeof row.image).toBe('string');
      expect(storage.download).toHaveBeenCalledWith('user/file_a.png');
      expect(storage.upload).toHaveBeenCalledTimes(1);

      // The original owner is untouched…
      expect(engine.tables.sys_file[0]).toMatchObject({ id: 'file_a', ref_id: 'p1' });
      // …and the copy is owned by the second record.
      const copy = engine.tables.sys_file.find((f) => f.id === row.image)!;
      expect(copy).toMatchObject({
        ref_object: 'product',
        ref_id: 'p2',
        ref_field: 'image',
        status: 'committed',
        name: 'a.png',
        mime_type: 'image/png',
      });
      expect(copy.key).not.toBe('user/file_a.png');
    });

    it('copies when an UPDATE moves an owned id into a different slot', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }, { id: 'p2' }] },
      });
      const { storage } = install(engine);

      const row = await driveUpdate(engine, 'product', 'p2', { image: 'file_a' });

      expect(row!.image).not.toBe('file_a');
      expect(storage.upload).toHaveBeenCalledTimes(1);
      expect(engine.tables.sys_file[0]).toMatchObject({ id: 'file_a', ref_id: 'p1' });
    });

    it('copies into the SAME record when a second field references its file', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      install(engine);

      const row = await driveUpdate(engine, 'product', 'p1', { gallery: ['file_a'] });

      // Ownership is per (object, record, FIELD) — a sibling field is a
      // different slot and gets its own copy.
      expect((row!.gallery as string[])[0]).not.toBe('file_a');
      expect(engine.tables.sys_file[0]).toMatchObject({ ref_field: 'image' });
    });

    it('does not copy when the same slot rewrites its own file', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      const { storage } = install(engine);

      await driveUpdate(engine, 'product', 'p1', { image: 'file_a', name: 'renamed' });

      expect(storage.download).not.toHaveBeenCalled();
      expect(engine.tables.sys_file).toHaveLength(1);
    });

    it('fails the write when the copy cannot be made', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      const storage = fakeStorage();
      storage.download = vi.fn(async () => {
        throw new Error('backend unavailable');
      });
      install(engine, storage);

      await expect(driveInsert(engine, 'product', { image: 'file_a' }, 'p2')).rejects.toThrow(
        FileReferenceCopyError,
      );
      // Nothing partially recorded: the original still owns its file and no
      // half-built copy row was left behind.
      expect(engine.tables.sys_file).toHaveLength(1);
      expect(engine.tables.sys_file[0]).toMatchObject({ id: 'file_a', ref_id: 'p1' });
    });

    it('never transfers ownership when copying is impossible (no storage service)', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }] },
      });
      const logger = silentLogger();
      installFileReferenceHooks(engine, () => null, logger);

      await driveInsert(engine, 'product', { image: 'file_a' }, 'p2');

      // The first record keeps it — a steal would silently re-home the file
      // and hand its read authorisation to a different parent record.
      expect(engine.tables.sys_file[0]).toMatchObject({ ref_id: 'p1', ref_field: 'image' });
      expect(logger.warn).toHaveBeenCalled();
    });

    // A file an attachment holds keeps that holder (`attachment-held-file.ts`).
    const withAttachments = { ...REGISTRY, sys_attachment: { name: 'sys_attachment', fields: { file_id: { type: 'text' } } } };
    const attachedFile = () => ({
      registry: withAttachments,
      files: [file({ scope: 'attachments' })],
      records: { sys_attachment: [{ id: 'att_1', file_id: 'file_a', parent_object: 'tag', parent_id: 't1' }] },
    });

    it('never takes a file an attachment holds when copying is impossible (no storage service): it stays unowned', async () => {
      const engine = fakeEngine(attachedFile());
      const logger = silentLogger();
      installFileReferenceHooks(engine, () => null, logger);

      await driveInsert(engine, 'product', { image: 'file_a' }, 'p2');

      expect(engine.tables.sys_file).toHaveLength(1);
      expect(engine.tables.sys_file[0].ref_id ?? null).toBeNull();
      expect(logger.warn).toHaveBeenCalled();

      // CONTROL: the same write, a file nothing holds, is taken.
      const free = fakeEngine({ registry: withAttachments, files: [file()] });
      installFileReferenceHooks(free, () => null, silentLogger());
      await driveInsert(free, 'product', { image: 'file_a' }, 'p2');
      expect(free.tables.sys_file[0]).toMatchObject({ ref_object: 'product', ref_id: 'p2', ref_field: 'image' });
    });

    it('a failed read of the attachment holders is not an answer: a write with no caller fails, and takes nothing', async () => {
      const engine = fakeEngine(attachedFile());
      const outage = new Error('sys_attachment read failed');
      const find = engine.find.bind(engine);
      engine.find = async (object: string, options: any) => {
        if (object === 'sys_attachment') throw outage;
        return find(object, options);
      };
      const { storage } = install(engine);

      await expect(driveInsert(engine, 'product', { image: 'file_a' }, 'p2')).rejects.toBe(outage);

      expect(storage.upload).not.toHaveBeenCalled();
      expect(engine.tables.sys_file).toHaveLength(1);
      expect(engine.tables.sys_file[0].ref_id ?? null).toBeNull();
      expect(engine.tables.product ?? []).toHaveLength(0);
    });
  });

  // ── Predicate (multi) update writing a file field — #7102 ────────
  //
  // The defect: one payload, one `SET` clause, N matched rows, so a file id
  // written through a predicate update lands in every one of them while at
  // most one record can own it. Refused in `beforeUpdate`, before the driver.
  //
  // The refusal cases assert `code` AND `status` (the ADR-0112 envelope), never
  // a bare `rejects.toThrow()`: the pre-#7102 code ALSO leaves this write in a
  // bad state without throwing anything, so "it threw" is not the fact under
  // test — "it refused with a code the REST layer can answer 400 on" is.
  describe('predicate update writing a file field (#7102)', () => {
    const threeArchived = () => ({
      files: [file({ ref_object: 'product', ref_id: 'p0', ref_field: 'image' })],
      records: {
        product: [
          { id: 'p1', archived: true },
          { id: 'p2', archived: true },
          { id: 'p3', archived: true },
        ],
      },
    });

    it('refuses with the ADR-0112 envelope (FILE_FIELD_BULK_WRITE_REFUSED / 400)', async () => {
      const engine = fakeEngine(threeArchived());
      install(engine);

      await expect(
        driveMultiUpdate(engine, 'product', { archived: true }, { image: 'file_a' }),
      ).rejects.toMatchObject({
        code: 'FILE_FIELD_BULK_WRITE_REFUSED',
        status: 400,
      });
    });

    it('is a FileFieldBulkWriteError naming the object and the offending fields', async () => {
      const engine = fakeEngine(threeArchived());
      install(engine);

      const err = await driveMultiUpdate(engine, 'product', { archived: true }, { image: 'file_a' })
        .then(() => null)
        .catch((e) => e);

      expect(err).toBeInstanceOf(FileFieldBulkWriteError);
      expect(err.object).toBe('product');
      expect(err.fields).toEqual(['image']);
      expect(err.message).toContain("'product.image'");
    });

    it('writes nothing, reads nothing and copies nothing — it refuses before the driver', async () => {
      const engine = fakeEngine(threeArchived());
      const { storage } = install(engine);

      await expect(
        driveMultiUpdate(engine, 'product', { archived: true }, { image: 'file_a' }),
      ).rejects.toMatchObject({ code: 'FILE_FIELD_BULK_WRITE_REFUSED' });

      // No record took the id — the whole point of refusing in the BEFORE
      // phase rather than reconciling afterwards.
      expect(engine.tables.product.map((r) => r.image)).toEqual([undefined, undefined, undefined]);
      // The original owner is untouched and no copy row was minted.
      expect(engine.tables.sys_file).toHaveLength(1);
      expect(engine.tables.sys_file[0]).toMatchObject({ id: 'file_a', ref_id: 'p0' });
      expect(storage.download).not.toHaveBeenCalled();
      expect(storage.upload).not.toHaveBeenCalled();
      // And it costs no I/O at all: the verdict is decided from the payload and
      // the engine's dispatch marker, so not even the `sys_file` lookup runs.
      expect(engine.calls.filter((c) => c.object === 'sys_file')).toHaveLength(0);
    });

    it('refuses on the FIRST row, so the remaining dispatches never run', async () => {
      const engine = fakeEngine(threeArchived());
      install(engine);
      const seen: unknown[] = [];
      // A second beforeUpdate handler, registered after ours, records how many
      // per-row dispatches got through. One — the refusal aborts the fan-out.
      engine.registerHook('beforeUpdate', (ctx: any) => {
        seen.push(ctx?.dispatch?.index);
      });

      await expect(
        driveMultiUpdate(engine, 'product', { archived: true }, { image: 'file_a' }),
      ).rejects.toMatchObject({ code: 'FILE_FIELD_BULK_WRITE_REFUSED' });

      expect(seen).toEqual([]);
    });

    it('refuses a multiple:true field carrying ids, and names it', async () => {
      const engine = fakeEngine(threeArchived());
      install(engine);

      const err = await driveMultiUpdate(
        engine,
        'product',
        { archived: true },
        { gallery: ['file_a', 'file_b'] },
      )
        .then(() => null)
        .catch((e) => e);

      expect(err).toMatchObject({ code: 'FILE_FIELD_BULK_WRITE_REFUSED', status: 400 });
      expect(err.fields).toEqual(['gallery']);
    });

    // ── What is deliberately NOT refused ──────────────────────────
    //
    // The refusal is scoped to an id TOKEN reaching a file-class field,
    // because that is the only shape that produces the shared id. Widening it
    // to "any write that mentions a file field" would take away three writes
    // that own nothing and are correct per row today.

    it('still clears a file field in bulk, releasing each row its OWN file', async () => {
      const engine = fakeEngine({
        files: [
          file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' }),
          file({ id: 'file_b', ref_object: 'product', ref_id: 'p2', ref_field: 'image' }),
        ],
        records: {
          product: [
            { id: 'p1', image: 'file_a', archived: true },
            { id: 'p2', image: 'file_b', archived: true },
          ],
        },
      });
      install(engine);

      await driveMultiUpdate(engine, 'product', { archived: true }, { image: null });

      // Nothing is shared here — each row released the file its own slot owned.
      expect(engine.tables.sys_file.map((f) => [f.id, f.ref_id])).toEqual([
        ['file_a', null],
        ['file_b', null],
      ]);
    });

    it('still writes a non-token value (an external URL) in bulk', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a', archived: true }] },
      });
      const { storage } = install(engine);

      await driveMultiUpdate(
        engine,
        'product',
        { archived: true },
        { image: 'https://cdn.example.com/a.png' },
      );

      expect(engine.tables.product[0].image).toBe('https://cdn.example.com/a.png');
      // The file the slot used to own is released, exactly as a single-record
      // replacement would — no ownership was ever shared.
      expect(engine.tables.sys_file[0]).toMatchObject({ id: 'file_a', ref_id: null });
      expect(storage.download).not.toHaveBeenCalled();
    });

    it('still runs a bulk update that touches no file field, at zero sys_file cost', async () => {
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a', name: 'old', archived: true }] },
      });
      install(engine);

      await driveMultiUpdate(engine, 'product', { archived: true }, { name: 'new' });

      expect(engine.tables.product[0]).toMatchObject({ name: 'new', image: 'file_a' });
      expect(engine.tables.sys_file[0]).toMatchObject({ ref_id: 'p1', ref_field: 'image' });
      expect(engine.calls.filter((c) => c.object === 'sys_file')).toHaveLength(0);
    });

    it('leaves an object with no file-class fields alone on a bulk write', async () => {
      const engine = fakeEngine({
        files: [file()],
        records: { tag: [{ id: 't1', label: 'x', archived: true }] },
      });
      install(engine);

      await driveMultiUpdate(engine, 'tag', { archived: true }, { label: 'file_a' });

      expect(engine.tables.tag[0].label).toBe('file_a');
      expect(engine.calls.filter((c) => c.object === 'sys_file')).toHaveLength(0);
    });

    it('leaves the SINGLE-record path byte-identical: the same write still copies and claims', async () => {
      // The contrast case. Same payload, same already-owned file, one record
      // instead of a predicate — this is the write the refusal must not touch.
      const engine = fakeEngine({
        files: [file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' })],
        records: { product: [{ id: 'p1', image: 'file_a' }, { id: 'p2', archived: true }] },
      });
      const { storage } = install(engine);

      const row = await driveUpdate(engine, 'product', 'p2', { image: 'file_a' });

      expect(row!.image).not.toBe('file_a');
      expect(storage.upload).toHaveBeenCalledTimes(1);
      expect(engine.tables.sys_file[0]).toMatchObject({ id: 'file_a', ref_id: 'p1' });
      const copy = engine.tables.sys_file.find((f) => f.id === row!.image)!;
      expect(copy).toMatchObject({ ref_object: 'product', ref_id: 'p2', ref_field: 'image' });
    });
  });

  // ── Declared media constraints (ADR-0104 D3 wave 2) ──────────────
  describe('accept / maxSize enforcement', () => {
    const constrained = (over: Record<string, any> = {}) => ({
      sys_file: REGISTRY.sys_file,
      product: {
        name: 'product',
        fields: {
          id: { type: 'text' },
          image: { type: 'image', accept: ['image/*'], maxSize: 1000, ...over },
          gallery: { type: 'image', multiple: true },
        },
      },
    });

    /** The refusal a caller is owed: the ADR-0112 `code` plus the 4xx
     * `status` the REST passthrough answers with, and the two named subjects
     * as members. Without `status` the same throw leaves the data door as a
     * sanitised `500 INTERNAL_ERROR` with the sentence withheld. */
    const refusal = (constraint: 'accept' | 'maxSize') => ({
      code: 'ERR_FILE_CONSTRAINT',
      status: 400,
      field: 'image',
      constraint,
    });

    it('rejects a file larger than the declared maxSize (ERR_FILE_CONSTRAINT / 400, naming field and constraint)', async () => {
      const engine = fakeEngine({
        files: [file({ size: 5000 })],
        registry: constrained(),
      });
      install(engine);

      const err = await driveInsert(engine, 'product', { image: 'file_a' }, 'p1')
        .then(() => null)
        .catch((e) => e);

      expect(err).toBeInstanceOf(FileConstraintError);
      expect(err).toMatchObject(refusal('maxSize'));
      expect(err.message).toContain("'image'");
      // The write failed before the driver: no row, and nothing was claimed.
      expect(engine.tables.product ?? []).toHaveLength(0);
      expect(engine.tables.sys_file[0].ref_id).toBeUndefined();
    });

    it('rejects a file whose MIME type is outside the declared accept list (ERR_FILE_CONSTRAINT / 400, naming field and constraint)', async () => {
      const engine = fakeEngine({
        files: [file({ mime_type: 'application/pdf', name: 'a.pdf', size: 10 })],
        registry: constrained(),
      });
      install(engine);

      const err = await driveInsert(engine, 'product', { image: 'file_a' }, 'p1')
        .then(() => null)
        .catch((e) => e);

      expect(err).toBeInstanceOf(FileConstraintError);
      expect(err).toMatchObject(refusal('accept'));
      expect(err.message).toMatch(/not permitted by the accept list/);
      expect(err.message).toContain("'image'");
      expect(engine.tables.product ?? []).toHaveLength(0);
      expect(engine.tables.sys_file[0].ref_id).toBeUndefined();
    });

    it('refuses an UPDATE onto an oversize file with the same envelope, leaving the record and both files as they were', async () => {
      const engine = fakeEngine({
        files: [
          file({ id: 'file_old', size: 10, ref_object: 'product', ref_id: 'p1', ref_field: 'image' }),
          file({ id: 'file_big', size: 5000 }),
        ],
        records: { product: [{ id: 'p1', image: 'file_old' }] },
        registry: constrained(),
      });
      install(engine);

      const err = await driveUpdate(engine, 'product', 'p1', { image: 'file_big' })
        .then(() => null)
        .catch((e) => e);

      expect(err).toBeInstanceOf(FileConstraintError);
      expect(err).toMatchObject(refusal('maxSize'));
      expect(engine.tables.product[0].image).toBe('file_old');
      expect(engine.tables.sys_file.find((f) => f.id === 'file_old')).toMatchObject({ ref_id: 'p1' });
      expect(engine.tables.sys_file.find((f) => f.id === 'file_big')!.ref_id).toBeUndefined();
    });

    it('accepts a file that satisfies both declarations', async () => {
      const engine = fakeEngine({ files: [file({ size: 10 })], registry: constrained() });
      install(engine);

      await driveInsert(engine, 'product', { image: 'file_a' }, 'p1');

      expect(engine.tables.sys_file[0].ref_id).toBe('p1');
    });

    it.each([
      [['image/png'], 'image/png', 'a.png', true],
      [['image/*'], 'image/jpeg', 'a.jpg', true],
      [['.pdf'], 'application/pdf', 'report.pdf', true],
      [['.pdf'], 'application/pdf', 'report.txt', false],
      [['image/png'], 'image/jpeg', 'a.jpg', false],
      [['*/*'], 'anything/at-all', 'x', true],
    ])('accept %j vs %s/%s → %s', async (accept, mime, name, allowed) => {
      const engine = fakeEngine({
        files: [file({ mime_type: mime, name, size: 10 })],
        registry: constrained({ accept, maxSize: undefined }),
      });
      install(engine);

      const write = driveInsert(engine, 'product', { image: 'file_a' }, 'p1');
      if (allowed) {
        await write;
        expect(engine.tables.sys_file[0].ref_id).toBe('p1');
      } else {
        await expect(write).rejects.toThrow(FileConstraintError);
      }
    });

    /**
     * Missing metadata is not evidence of a violation — a sys_file row with no
     * recorded size or MIME type must not be rejected by a constraint it
     * cannot be tested against.
     */
    it('does not reject a file whose size or MIME type is unrecorded', async () => {
      const engine = fakeEngine({
        files: [{ id: 'file_a', key: 'user/file_a', name: 'file_a', status: 'committed' }],
        registry: constrained(),
      });
      install(engine);

      await driveInsert(engine, 'product', { image: 'file_a' }, 'p1');

      expect(engine.tables.sys_file[0].ref_id).toBe('p1');
    });

    it('leaves a field with no declared constraints alone', async () => {
      const engine = fakeEngine({
        files: [file({ mime_type: 'application/pdf', size: 10_000_000 })],
        registry: constrained(),
      });
      install(engine);

      // `gallery` declares neither accept nor maxSize.
      await driveInsert(engine, 'product', { gallery: ['file_a'] }, 'p1');

      expect(engine.tables.sys_file[0].ref_field).toBe('gallery');
    });
  });

  // ── Unknown ids ──────────────────────────────────────────────────
  it('leaves an id that matches no sys_file row untouched', async () => {
    const engine = fakeEngine({ files: [file()] });
    const { storage } = install(engine);

    const row = await driveInsert(engine, 'product', { image: 'not_a_known_file' }, 'p1');

    expect(row.image).toBe('not_a_known_file');
    expect(storage.download).not.toHaveBeenCalled();
    expect(engine.calls.filter((c) => c.op === 'update' && c.object === 'sys_file')).toHaveLength(0);
  });
});

/**
 * [#25692] A write references only a file its caller may read.
 *
 * The hooks ask the read verdict the storage plugin binds (the download
 * door's own judgement) of the WRITE's caller, before copy-on-claim and
 * before the claim. Here the verdict is a stand-in that admits a fixed set of
 * file ids; `file-reference-read-verdict.integration.test.ts` pins the real
 * binding against the door. Each refusal pin below is ablated in the PR that
 * introduced it.
 *
 * [#26043] A file the verdict refuses refuses the write at the field, before
 * the driver runs; an id that names no file gets the same answer.
 */
describe('a write references only a file its caller may read', () => {
  const CALLER = { userId: 'u_writer', tenantId: 'org_1' };
  const session = { userId: CALLER.userId, organizationId: CALLER.tenantId };

  /** A verdict that admits only `readable`, recording every question asked. */
  function verdict(readable: string[]) {
    const asked: Array<{ fileId: unknown; context: any }> = [];
    const authorizeRead = vi.fn(async (f: Record<string, unknown>, context: any) => {
      asked.push({ fileId: f.id, context });
      return readable.includes(String(f.id));
    });
    return { authorizeRead, asked };
  }

  function installWith(engine: Engine, authorizeRead: any, storage: any = fakeStorage()) {
    installFileReferenceHooks(engine, () => storage, silentLogger(), authorizeRead);
    return { storage };
  }

  /** {@link driveInsert}, as a signed-in caller's write carries it: a hook
   * session plus the caller's context on the operation options. */
  async function insertAs(
    engine: Engine,
    object: string,
    data: Record<string, unknown>,
    id: string,
    caller: { session?: any; context?: any } = { session, context: CALLER },
  ) {
    const ctx: any = {
      object,
      event: 'beforeInsert',
      input: { data, options: caller.context ? { context: caller.context } : {} },
      session: caller.session,
      dispatch: recordDispatch(),
    };
    await engine.trigger('beforeInsert', ctx);
    const row: Record<string, unknown> & { id: string } = { ...(ctx.input.data as Record<string, unknown>), id };
    (engine.tables[object] ??= []).push(row);
    ctx.event = 'afterInsert';
    ctx.result = row;
    await engine.trigger('afterInsert', ctx);
    return row;
  }

  async function updateAs(engine: Engine, object: string, id: string, data: Record<string, unknown>) {
    const ctx: any = {
      object,
      event: 'beforeUpdate',
      input: { id, data, options: { context: CALLER } },
      session,
      dispatch: recordDispatch(),
    };
    await engine.trigger('beforeUpdate', ctx);
    const row = (engine.tables[object] ?? []).find((r) => String(r.id) === String(id));
    if (row) Object.assign(row, ctx.input.data);
    ctx.event = 'afterUpdate';
    ctx.result = row;
    await engine.trigger('afterUpdate', ctx);
    return row;
  }

  const ownedByP1 = () => file({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' });
  const sysFileWrites = (engine: Engine) =>
    engine.calls.filter((c) => (c.op === 'update' || c.op === 'insert') && c.object === 'sys_file');
  const refusedBy = (p: Promise<unknown>) => p.then(() => null, (e) => e);

  /** [#26043] The field refusal, as the HTTP boundary answers it: one `invalid_value` entry per refused field. */
  const expectFieldRefused = (err: unknown, fields: string[]) => {
    const answered = resolveThrownHttpError(err);
    expect({ status: answered.status, code: answered.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
    expect((answered.details?.fields as any[]).map((f) => [f.field, f.code]))
      .toEqual(fields.map((f) => [f, 'invalid_value']));
  };

  describe('a file another record owns', () => {
    it('is refused at the field for a caller the verdict refuses, and not copied', async () => {
      const engine = fakeEngine({ files: [ownedByP1()], records: { product: [{ id: 'p1', image: 'file_a' }] } });
      const { authorizeRead } = verdict([]);
      const { storage } = installWith(engine, authorizeRead);

      const err = await refusedBy(insertAs(engine, 'product', { image: 'file_a' }, 'p2'));

      expectFieldRefused(err, ['image']);
      expect((engine.tables.product ?? []).map((r) => r.id)).toEqual(['p1']);
      expect(storage.download).not.toHaveBeenCalled();
      expect(storage.upload).not.toHaveBeenCalled();
      expect(engine.tables.sys_file).toHaveLength(1);
      expect(engine.tables.sys_file[0]).toMatchObject({ id: 'file_a', ref_object: 'product', ref_id: 'p1', ref_field: 'image' });
      expect(sysFileWrites(engine)).toEqual([]);
    });

    it('is refused at the field by an update for a caller the verdict refuses, and not copied', async () => {
      const engine = fakeEngine({
        files: [ownedByP1()],
        records: { product: [{ id: 'p1', image: 'file_a' }, { id: 'p2', image: null }] },
      });
      const { authorizeRead } = verdict([]);
      const { storage } = installWith(engine, authorizeRead);

      const err = await refusedBy(updateAs(engine, 'product', 'p2', { image: 'file_a' }));

      expectFieldRefused(err, ['image']);
      expect(engine.tables.product.find((r) => r.id === 'p2')?.image).toBeNull();
      expect(storage.download).not.toHaveBeenCalled();
      expect(engine.tables.sys_file).toHaveLength(1);
      expect(engine.tables.sys_file[0]).toMatchObject({ ref_id: 'p1' });
    });

    it('CONTROL — is copied for a caller the verdict admits, exactly as before; the copy is claimed without a second question', async () => {
      const engine = fakeEngine({ files: [ownedByP1()], records: { product: [{ id: 'p1', image: 'file_a' }] } });
      const { authorizeRead, asked } = verdict(['file_a']);
      const { storage } = installWith(engine, authorizeRead);

      const row = await insertAs(engine, 'product', { image: 'file_a' }, 'p2');

      expect(row.image).not.toBe('file_a');
      expect(storage.download).toHaveBeenCalledWith('user/file_a.png');
      const copy = engine.tables.sys_file.find((f) => f.id === row.image)!;
      expect(copy).toMatchObject({ ref_object: 'product', ref_id: 'p2', ref_field: 'image' });
      expect(engine.tables.sys_file[0]).toMatchObject({ id: 'file_a', ref_id: 'p1' });
      // The verdict was asked about the SOURCE only — the stand-in admits
      // nothing else, so a claim that re-asked about the copy would have
      // left it unclaimed.
      expect(asked.map((q) => q.fileId)).toEqual(['file_a']);
    });
  });

  describe('a file no record owns', () => {
    it('is refused at the field for a caller the verdict refuses, and not claimed', async () => {
      const engine = fakeEngine({ files: [file()] });
      const { authorizeRead } = verdict([]);
      installWith(engine, authorizeRead);

      const err = await refusedBy(insertAs(engine, 'product', { image: 'file_a' }, 'p1'));

      expectFieldRefused(err, ['image']);
      expect(engine.tables.product ?? []).toEqual([]);
      expect(engine.tables.sys_file[0].ref_id ?? null).toBeNull();
      expect(sysFileWrites(engine)).toEqual([]);
    });

    it('is refused at the field by an update for a caller the verdict refuses, and not claimed', async () => {
      const engine = fakeEngine({ files: [file()], records: { product: [{ id: 'p1', image: null }] } });
      const { authorizeRead } = verdict([]);
      installWith(engine, authorizeRead);

      const err = await refusedBy(updateAs(engine, 'product', 'p1', { image: 'file_a' }));

      expectFieldRefused(err, ['image']);
      expect(engine.tables.product[0].image).toBeNull();
      expect(engine.tables.sys_file[0].ref_id ?? null).toBeNull();
      expect(sysFileWrites(engine)).toEqual([]);
    });

    it('a tombstoned file is not brought back for a caller the verdict refuses', async () => {
      const engine = fakeEngine({ files: [file({ status: 'deleted', deleted_at: '2026-01-01T00:00:00.000Z' })] });
      const { authorizeRead } = verdict([]);
      installWith(engine, authorizeRead);

      expectFieldRefused(await refusedBy(insertAs(engine, 'product', { image: 'file_a' }, 'p1')), ['image']);

      expect(engine.tables.sys_file[0]).toMatchObject({ status: 'deleted', deleted_at: '2026-01-01T00:00:00.000Z' });
      expect(engine.tables.sys_file[0].ref_id ?? null).toBeNull();
    });

    it('CONTROL — is claimed for a caller the verdict admits', async () => {
      const engine = fakeEngine({ files: [file()] });
      const { authorizeRead } = verdict(['file_a']);
      installWith(engine, authorizeRead);

      await insertAs(engine, 'product', { image: 'file_a' }, 'p1');

      expect(engine.tables.sys_file[0]).toMatchObject({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' });
    });

    it('one id of a multiple:true field the caller may not read refuses the field, and none of its ids is taken', async () => {
      const engine = fakeEngine({ files: [file(), file({ id: 'file_b', key: 'user/file_b.png' })] });
      const { authorizeRead } = verdict(['file_b']);
      installWith(engine, authorizeRead);

      expectFieldRefused(await refusedBy(insertAs(engine, 'product', { gallery: ['file_b', 'file_a'] }, 'p1')), ['gallery']);

      expect(engine.tables.sys_file.map((f) => [f.id, f.ref_id ?? null])).toEqual([
        ['file_a', null],
        ['file_b', null],
      ]);
    });
  });

  it('[#26043] an id that names no file gets the answer a file the caller may not read gets', async () => {
    const engine = fakeEngine({ files: [file()] });
    const { authorizeRead } = verdict([]);
    installWith(engine, authorizeRead);

    const unreadable = await refusedBy(insertAs(engine, 'product', { image: 'file_a' }, 'p1'));
    const nowhere = await refusedBy(insertAs(engine, 'product', { image: 'file_nowhere' }, 'p2'));

    expectFieldRefused(nowhere, ['image']);
    expect(resolveThrownHttpError(nowhere)).toEqual(resolveThrownHttpError(unreadable));
    expect(engine.tables.product ?? []).toEqual([]);
  });

  it('[#26043] every refused field is named, in one answer', async () => {
    const engine = fakeEngine({ files: [file()] });
    const { authorizeRead } = verdict([]);
    installWith(engine, authorizeRead);

    const err = await refusedBy(insertAs(engine, 'product', { image: 'file_a', gallery: ['file_nowhere'] }, 'p1'));

    expectFieldRefused(err, ['image', 'gallery']);
  });

  it('[#26043] a refused field fails the write before another field\'s file is copied', async () => {
    const engine = fakeEngine({ files: [ownedByP1()], records: { product: [{ id: 'p1', image: 'file_a' }] } });
    const { authorizeRead } = verdict(['file_a']);
    const { storage } = installWith(engine, authorizeRead);

    const err = await refusedBy(insertAs(engine, 'product', { image: 'file_a', gallery: ['file_nowhere'] }, 'p2'));

    expectFieldRefused(err, ['gallery']);
    expect(storage.download).not.toHaveBeenCalled();
    expect(engine.tables.sys_file).toHaveLength(1);
  });

  it('constraint verdicts do not run ahead of the read check', async () => {
    const engine = fakeEngine({
      files: [file({ mime_type: 'application/pdf', size: 10_000_000 })],
      registry: {
        sys_file: REGISTRY.sys_file,
        product: { name: 'product', fields: { id: { type: 'text' }, image: { type: 'image', accept: ['image/*'], maxSize: 1000 } } },
      },
    });
    const { authorizeRead } = verdict([]);
    installWith(engine, authorizeRead);

    const err = await refusedBy(insertAs(engine, 'product', { image: 'file_a' }, 'p1'));

    // The read refusal, not the constraint's `ERR_FILE_CONSTRAINT`.
    expectFieldRefused(err, ['image']);
    expect(engine.tables.sys_file[0].ref_id ?? null).toBeNull();
  });

  it('CONTROL — a file the caller may read is still judged against its field\'s declaration', async () => {
    const engine = fakeEngine({
      files: [file({ mime_type: 'application/pdf', size: 10 })],
      registry: {
        sys_file: REGISTRY.sys_file,
        product: { name: 'product', fields: { id: { type: 'text' }, image: { type: 'image', accept: ['image/*'] } } },
      },
    });
    const { authorizeRead } = verdict(['file_a']);
    installWith(engine, authorizeRead);

    const err = await insertAs(engine, 'product', { image: 'file_a' }, 'p1').then(() => null, (e) => e);

    expect(err).toBeInstanceOf(FileConstraintError);
    expect({ code: err.code, status: err.status }).toEqual({ code: 'ERR_FILE_CONSTRAINT', status: 400 });
  });

  it('asks the verdict of the write\'s caller context, taken from the operation options', async () => {
    const engine = fakeEngine({ files: [ownedByP1()], records: { product: [{ id: 'p1', image: 'file_a' }] } });
    const { authorizeRead, asked } = verdict([]);
    installWith(engine, authorizeRead);
    const context = { ...CALLER, permissions: ['member_default'], __operationPrivate: 'dropped' };

    await refusedBy(insertAs(engine, 'product', { image: 'file_a' }, 'p2', { session, context }));

    expect(asked.length).toBeGreaterThan(0);
    for (const q of asked) {
      expect(q.fileId).toBe('file_a');
      expect(q.context).toMatchObject({ userId: 'u_writer', tenantId: 'org_1', permissions: ['member_default'] });
      expect(q.context).not.toHaveProperty('__operationPrivate');
    }
  });

  it('an authorization-store outage fails the write rather than reading as either answer', async () => {
    const engine = fakeEngine({ files: [ownedByP1()], records: { product: [{ id: 'p1', image: 'file_a' }] } });
    const outage = Object.assign(new Error('authorization store unavailable'), { code: 'SERVICE_UNAVAILABLE', status: 503 });
    const authorizeRead = vi.fn(async () => { throw outage; });
    const { storage } = installWith(engine, authorizeRead);

    const err = await insertAs(engine, 'product', { image: 'file_a' }, 'p2').then(() => null, (e) => e);

    expect(err).toBe(outage);
    expect(storage.download).not.toHaveBeenCalled();
    // The before hook threw, so the driver never wrote the record.
    expect((engine.tables.product ?? []).map((r) => r.id)).toEqual(['p1']);
  });

  describe('writes with no caller to ask reference files as before', () => {
    it('a system write is not asked, and copies as before', async () => {
      const engine = fakeEngine({ files: [ownedByP1()], records: { product: [{ id: 'p1', image: 'file_a' }] } });
      const { authorizeRead } = verdict([]);
      installWith(engine, authorizeRead);

      const row = await insertAs(engine, 'product', { image: 'file_a' }, 'p2', {
        session: { ...session, isSystem: true },
        context: { ...CALLER, isSystem: true },
      });

      expect(authorizeRead).not.toHaveBeenCalled();
      expect(row.image).not.toBe('file_a');
    });

    it('a context-less programmatic write is not asked, and claims as before', async () => {
      const engine = fakeEngine({ files: [file()] });
      const { authorizeRead } = verdict([]);
      installWith(engine, authorizeRead);

      await insertAs(engine, 'product', { image: 'file_a' }, 'p1', {});

      expect(authorizeRead).not.toHaveBeenCalled();
      expect(engine.tables.sys_file[0]).toMatchObject({ ref_id: 'p1' });
    });

    it('no verdict bound (a bare kernel): nothing is asked, and files are claimed as before', async () => {
      const engine = fakeEngine({ files: [file()] });
      install(engine);

      await insertAs(engine, 'product', { image: 'file_a' }, 'p1');

      expect(engine.tables.sys_file[0]).toMatchObject({ ref_id: 'p1' });
    });
  });
});

describe('an anonymous write carries no file (#25694, ruling C at every anonymous write door)', () => {
  /** The guest principal an `authRequired: false` endpoint's write executes as (ADR-0138 D9). */
  const GUEST = { principalKind: 'guest', positions: ['guest'], isSystem: false, tenantId: 'org_1' };
  const guestSession = { organizationId: 'org_1', positions: ['guest'] };
  const SIGNED_IN = { userId: 'u_writer', tenantId: 'org_1' };

  const LABELLED: Record<string, any> = {
    sys_file: REGISTRY.sys_file,
    product: {
      name: 'product',
      fields: {
        id: { type: 'text' },
        name: { type: 'text' },
        image: { type: 'image', label: 'Photo' },
        gallery: { type: 'image', multiple: true },
        manual: { type: 'file' },
      },
    },
  };

  function installAdmitting(engine: Engine, storage: any = fakeStorage()) {
    // A verdict that admits every file: the refusal must not lean on it.
    const authorizeRead = vi.fn(async () => true);
    installFileReferenceHooks(engine, () => storage, silentLogger(), authorizeRead);
    return { storage, authorizeRead };
  }

  async function write(
    engine: Engine,
    phase: 'insert' | 'update',
    data: Record<string, unknown>,
    id: string,
    caller: { session?: any; context?: any },
  ) {
    const ctx: any = {
      object: 'product',
      event: phase === 'insert' ? 'beforeInsert' : 'beforeUpdate',
      input: { ...(phase === 'update' ? { id } : {}), data, options: caller.context ? { context: caller.context } : {} },
      session: caller.session,
      dispatch: recordDispatch(),
    };
    await engine.trigger(ctx.event, ctx);
    let row: Record<string, unknown> & { id: string };
    if (phase === 'insert') {
      row = { ...(ctx.input.data as Record<string, unknown>), id };
      (engine.tables.product ??= []).push(row);
    } else {
      row = (engine.tables.product ?? []).find((r) => String(r.id) === id) as any;
      Object.assign(row, ctx.input.data);
    }
    ctx.event = phase === 'insert' ? 'afterInsert' : 'afterUpdate';
    ctx.result = row;
    await engine.trigger(ctx.event, ctx);
    return row;
  }

  const asGuest = { session: guestSession, context: GUEST };
  const refusedBy = (p: Promise<unknown>) => p.then(() => null, (e) => e);
  const sysFileWrites = (engine: Engine) =>
    engine.calls.filter((c) => (c.op === 'update' || c.op === 'insert') && c.object === 'sys_file');

  describe('a value in a file field is refused before anything is written', () => {
    const VALUES: Array<[string, unknown]> = [
      ['an unclaimed file id', 'file_a'],
      ['a file id another record owns', 'file_b'],
      ['an external URL', 'https://example.test/x.png'],
      ['an inline file value', { url: 'https://example.test/y.png', name: 'y.png' }],
    ];
    for (const [what, value] of VALUES) {
      it(`on insert: ${what}`, async () => {
        const engine = fakeEngine({
          registry: LABELLED,
          files: [file(), file({ id: 'file_b', key: 'user/file_b.png', ref_object: 'product', ref_id: 'p0', ref_field: 'image' })],
          records: { product: [{ id: 'p0', image: 'file_b' }] },
        });
        const { storage, authorizeRead } = installAdmitting(engine);

        const err = await refusedBy(write(engine, 'insert', { name: 'n', image: value }, 'p1', asGuest));

        const answered = resolveThrownHttpError(err);
        expect({ status: answered.status, code: answered.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
        expect(err?.fields).toEqual([expect.objectContaining({ field: 'image', code: 'invalid_value', label: 'Photo' })]);
        expect(err?.fields[0].message).toContain('Photo');
        // Nothing was written: no row, no claim, no copy, and no file was looked up for it.
        expect((engine.tables.product ?? []).map((r) => r.id)).toEqual(['p0']);
        expect(sysFileWrites(engine)).toEqual([]);
        expect(storage.download).not.toHaveBeenCalled();
        expect(authorizeRead).not.toHaveBeenCalled();
      });
    }

    it('on update', async () => {
      const engine = fakeEngine({ registry: LABELLED, files: [file()], records: { product: [{ id: 'p1', image: null }] } });
      installAdmitting(engine);

      const err = await refusedBy(write(engine, 'update', { image: 'file_a' }, 'p1', asGuest));

      expect(err?.code).toBe('VALIDATION_FAILED');
      expect(err?.fields).toEqual([expect.objectContaining({ field: 'image', code: 'invalid_value' })]);
      expect(engine.tables.product[0].image).toBeNull();
      expect(engine.tables.sys_file[0].ref_id ?? null).toBeNull();
    });

    it('every file field carrying a value is named in one envelope, by its label or else its name', async () => {
      const engine = fakeEngine({ registry: LABELLED, files: [file()] });
      installAdmitting(engine);

      const err = await refusedBy(
        write(engine, 'insert', { image: 'file_a', gallery: ['file_a'], manual: 'https://example.test/m.pdf' }, 'p1', asGuest),
      );

      expect(err?.code).toBe('VALIDATION_FAILED');
      expect(err?.fields.map((f: any) => [f.field, f.code, f.label])).toEqual([
        ['image', 'invalid_value', 'Photo'],
        ['gallery', 'invalid_value', 'gallery'],
        ['manual', 'invalid_value', 'manual'],
      ]);
    });
  });

  describe('CONTROL — what the rule leaves as it was', () => {
    it('an anonymous write with every file field empty or absent is written', async () => {
      const engine = fakeEngine({ registry: LABELLED, files: [file()] });
      installAdmitting(engine);

      for (const [id, data] of [
        ['p1', { name: 'absent' }],
        ['p2', { name: 'null', image: null }],
        ['p3', { name: 'blank', image: '' }],
        ['p4', { name: 'empty set', gallery: [] }],
      ] as const) {
        await write(engine, 'insert', { ...data }, id, asGuest);
      }

      expect(engine.tables.product.map((r) => r.id)).toEqual(['p1', 'p2', 'p3', 'p4']);
      expect(engine.tables.sys_file[0].ref_id ?? null).toBeNull();
    });

    it('an anonymous update that clears a file field, or leaves it out, is written', async () => {
      const engine = fakeEngine({ registry: LABELLED, records: { product: [{ id: 'p1', name: 'a', image: null }] } });
      installAdmitting(engine);

      await write(engine, 'update', { name: 'b' }, 'p1', asGuest);
      await write(engine, 'update', { image: null }, 'p1', asGuest);

      expect(engine.tables.product[0]).toMatchObject({ name: 'b', image: null });
    });

    it('a signed-in caller\'s write still claims the file', async () => {
      const engine = fakeEngine({ registry: LABELLED, files: [file()] });
      installAdmitting(engine);

      await write(engine, 'insert', { image: 'file_a' }, 'p1', {
        session: { userId: SIGNED_IN.userId, organizationId: 'org_1' },
        context: SIGNED_IN,
      });

      expect(engine.tables.sys_file[0]).toMatchObject({ ref_object: 'product', ref_id: 'p1', ref_field: 'image' });
    });

    it('a system write and a context-less write still claim the file', async () => {
      const engine = fakeEngine({ registry: LABELLED, files: [file(), file({ id: 'file_c', key: 'user/file_c.png' })] });
      installAdmitting(engine);

      await write(engine, 'insert', { image: 'file_a' }, 'p1', { session: { isSystem: true }, context: { isSystem: true } });
      await write(engine, 'insert', { image: 'file_c' }, 'p2', {});

      expect(engine.tables.sys_file.map((f) => [f.id, f.ref_id ?? null])).toEqual([
        ['file_a', 'p1'],
        ['file_c', 'p2'],
      ]);
    });

    it('an object with no file field is not judged', async () => {
      const engine = fakeEngine({ files: [file()] });
      installAdmitting(engine);
      const ctx: any = {
        object: 'tag', event: 'beforeInsert', input: { data: { label: 'file_a' }, options: { context: GUEST } },
        session: guestSession, dispatch: recordDispatch(),
      };

      await engine.trigger('beforeInsert', ctx);

      expect(engine.calls).toEqual([]);
    });
  });
  describe('the refusal reads in the caller\'s locale (#41444)', () => {
    // The sentence was a hard-coded English string: a zh-CN caller read
    // English around the field's name. It is now worded by the validation
    // message catalog (`anonymous_write_file_refused`) in the caller's locale.
    const sentence = (locale?: string) => renderValidationMessage(
      { messageKey: 'anonymous_write_file_refused', label: 'Photo', field: 'image', params: {} },
      locale ? { locale } : {},
    );

    async function refusalFor(context: Record<string, unknown>) {
      const engine = fakeEngine({ registry: LABELLED, files: [file()] });
      installAdmitting(engine);
      const err = await refusedBy(write(engine, 'insert', { image: 'file_a' }, 'p1', { session: guestSession, context }));
      const answered = resolveThrownHttpError(err);
      expect({ status: answered.status, code: answered.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
      expect(err?.fields).toEqual([expect.objectContaining({ field: 'image', code: 'invalid_value', label: 'Photo' })]);
      return err.fields[0].message as string;
    }

    /** Shaped like the served i18n service: every locale's bundle, the fallback, the authored language. */
    const i18nOver = (bundle: Record<string, any>) => ({
      getLocales: () => Object.keys(bundle),
      getTranslations: (locale: string) => bundle[locale] ?? {},
      getFallbackLocale: () => 'en',
      getDefaultLocale: () => 'en',
    });

    async function translatedRefusalFor(bundle: Record<string, any>, locale: string) {
      const engine = fakeEngine({ registry: LABELLED, files: [file()] });
      installFileReferenceHooks(engine, () => fakeStorage(), silentLogger(), vi.fn(async () => true), () => i18nOver(bundle));
      const err = await refusedBy(write(engine, 'insert', { image: 'file_a' }, 'p1', {
        session: guestSession, context: { ...GUEST, locale },
      }));
      const answered = resolveThrownHttpError(err);
      expect({ status: answered.status, code: answered.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
      return err.fields[0] as { field: string; label: string; message: string };
    }

    it('a zh-CN caller with a zh-CN bundle reads the translated label inside the zh-CN sentence', async () => {
      const refusal = await translatedRefusalFor({
        en: { objects: { product: { label: 'Product' } } },
        'zh-CN': { objects: { product: { label: '产品', fields: { image: { label: '照片' } } } } },
      }, 'zh-CN');
      expect(refusal.field).toBe('image');
      expect(refusal.label).toBe('照片');
      expect(refusal.message).toBe(renderValidationMessage(
        { messageKey: 'anonymous_write_file_refused', label: '照片', field: 'image', params: {} },
        { locale: 'zh-CN' },
      ));
      expect(refusal.message).not.toContain('Photo');
    });

    it('CONTROL: a bundle with no label for the field leaves the authored label', async () => {
      const refusal = await translatedRefusalFor({
        en: { objects: { product: { label: 'Product' } } },
        'zh-CN': { objects: { product: { label: '产品' } } },
      }, 'zh-CN');
      expect(refusal.label).toBe('Photo');
      expect(refusal.message).toBe(sentence('zh-CN'));
    });

    it('[#43800] a caller of a third language reads the authored label unless the object\'s package declares a source language', async () => {
      const OWNER = 'com.example.shop';
      const owned = { ...LABELLED, product: { ...LABELLED.product, _packageId: OWNER } };
      const labelIn = async (locale: string, declared: Record<string, string>) => {
        const i18n = {
          ...i18nOver({ en: { objects: { product: { fields: { image: { label: 'Picture' } } } } }, 'zh-CN': {} }),
          getDefaultLocale: () => 'fr',
          getPackageSourceLocale: (id: string) => declared[id],
        };
        const engine = fakeEngine({ registry: owned, files: [file()] });
        installFileReferenceHooks(engine, () => fakeStorage(), silentLogger(), vi.fn(async () => true), () => i18n);
        const err = await refusedBy(write(engine, 'insert', { image: 'file_a' }, 'p1', { session: guestSession, context: { ...GUEST, locale } }));
        return err.fields[0].label as string;
      };
      expect(await labelIn('zh-CN', {})).toBe('Photo');
      expect(await labelIn('en', {})).toBe('Picture');
      expect(await labelIn('zh-CN', { [OWNER]: 'fr' })).toBe('Picture');
    });

    it.each([
      ['A: declares en, reads German', ['en'], 'de', 'Foto'],
      ['B: declares en and zh-Hans, reads Traditional Chinese', ['en', 'zh-Hans'], 'zh-Hant', '相片'],
      ['CONTROL: declares en and zh-Hans, reads zh-CN', ['en', 'zh-Hans'], 'zh-CN', '照片'],
    ])('[#47514] the field and the sentence in a language the project does not declare. %s', async (_case, declared, locale, label) => {
      const SIMPLIFIED = '照片';
      const packs: Record<string, string> = { en: 'Picture', 'zh-CN': SIMPLIFIED, 'zh-Hans': SIMPLIFIED, 'zh-Hant': '相片', de: 'Foto' };
      const refusedIn = async (sourceLocale?: string) => {
        const i18n = {
          ...i18nOver({}),
          getLocales: () => declared,
          getTranslations: (code: string) => (packs[code]
            ? { objects: { product: { fields: { image: { label: packs[code] } } } }, validation: { field: { anonymous_write_file_refused: packs[code] } } }
            : {}),
          t: (key: string, code: string) => (key === 'validation.field.anonymous_write_file_refused' ? (packs[code] ?? packs.en) : key),
          getPackageSourceLocale: () => sourceLocale,
        };
        const engine = fakeEngine({ registry: { ...LABELLED, product: { ...LABELLED.product, _packageId: 'com.objectstack.shop' } }, files: [file()] });
        installFileReferenceHooks(engine, () => fakeStorage(), silentLogger(), vi.fn(async () => true), () => i18n);
        const err = await refusedBy(write(engine, 'insert', { image: 'file_a' }, 'p1', { session: guestSession, context: { ...GUEST, locale } }));
        return err.fields[0] as { label: string; message: string };
      };
      expect(await refusedIn()).toMatchObject({ label, message: label });
      // A package that declares `i18n` is read in its declared languages.
      expect((await refusedIn('en')).label).toBe(declared.includes('zh-Hans') ? SIMPLIFIED : 'Picture');
    });

    it('[#45687] a field the customer renamed is named as they wrote it, an untouched one by its translation', async () => {
      const i18n = i18nOver({ en: {}, 'zh-CN': { objects: { product: { fields: { image: { label: '照片' }, manual: { label: '手册' } } } } } });
      const withLabels = (image: string) => ({
        ...LABELLED.product,
        fields: { ...LABELLED.product.fields, image: { type: 'image', label: image }, manual: { type: 'file', label: 'Manual' } },
      });
      const labelsIn = async (locale: string) => {
        const engine = Object.assign(fakeEngine({ registry: { ...LABELLED, product: withLabels('Cover picture') }, files: [file()] }), {
          registry: { getPackagedObjectBase: (name: string) => (name === 'product' ? withLabels('Photo') : undefined) },
        });
        installFileReferenceHooks(engine, () => fakeStorage(), silentLogger(), vi.fn(async () => true), () => i18n);
        const err = await refusedBy(write(engine, 'insert', { image: 'file_a', manual: 'file_a' }, 'p1', {
          session: guestSession, context: { ...GUEST, locale },
        }));
        return Object.fromEntries(err.fields.map((f: { field: string; label: string }) => [f.field, f.label]));
      };
      expect(await labelsIn('zh-CN')).toEqual({ image: 'Cover picture', manual: '手册' });
      expect(await labelsIn('en')).toEqual({ image: 'Cover picture', manual: 'Manual' });
    });

    /** The served service's `t` over a deployment's overrides: a miss echoes the key back. */
    const withOverrides = (bundle: Record<string, any>, overrides: Record<string, Record<string, string>>) => ({
      ...i18nOver(bundle),
      t: vi.fn((key: string, locale: string) => overrides[locale]?.[key] ?? key),
    });

    async function overriddenRefusalFor(i18n: ReturnType<typeof withOverrides> | (() => never), locale: string) {
      const engine = fakeEngine({ registry: LABELLED, files: [file()] });
      installFileReferenceHooks(engine, () => fakeStorage(), silentLogger(), vi.fn(async () => true),
        typeof i18n === 'function' ? i18n : () => i18n);
      const err = await refusedBy(write(engine, 'insert', { image: 'file_a' }, 'p1', {
        session: guestSession, context: { ...GUEST, locale },
      }));
      const answered = resolveThrownHttpError(err);
      expect({ status: answered.status, code: answered.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
      expect(err?.fields).toEqual([expect.objectContaining({ field: 'image', code: 'invalid_value' })]);
      return err.fields[0] as { field: string; label: string; message: string };
    }

    it('a deployment override at validation.field.anonymous_write_file_refused wins, asked in the negotiated locale', async () => {
      const i18n = withOverrides(
        { en: {}, 'zh-CN': { objects: { product: { fields: { image: { label: '照片' } } } } } },
        { 'zh-CN': { 'validation.field.anonymous_write_file_refused': '匿名提交不能带文件:{{label}}' } },
      );
      // `zh-cn` is negotiated to the offered `zh-CN` before `t` is asked, as the door and the engine do.
      const refusal = await overriddenRefusalFor(i18n, 'zh-cn');
      expect(refusal.message).toBe('匿名提交不能带文件:照片');
      expect(i18n.t).toHaveBeenCalledWith('validation.field.anonymous_write_file_refused', 'zh-CN');
    });

    it('CONTROL: a deployment with no override reads the catalog sentence', async () => {
      const i18n = withOverrides({ en: {}, 'zh-CN': {} }, {});
      const refusal = await overriddenRefusalFor(i18n, 'zh-CN');
      expect(refusal.message).toBe(sentence('zh-CN'));
      expect(i18n.t).toHaveBeenCalledWith('validation.field.anonymous_write_file_refused', 'zh-CN');
    });

    it('CONTROL: an i18n service whose t throws, or a resolver that throws, still refuses with the catalog sentence', async () => {
      const throwing = { ...i18nOver({ en: {}, 'zh-CN': {} }), t: vi.fn(() => { throw new Error('i18n down'); }) };
      expect((await overriddenRefusalFor(throwing as any, 'zh-CN')).message).toBe(sentence('zh-CN'));
      const resolverThrows = () => { throw new Error('no i18n'); };
      expect((await overriddenRefusalFor(resolverThrows, 'zh-CN')).message).toBe(sentence('zh-CN'));
    });

    describe('a failing i18n service is logged, and the refusal is still answered (#39768)', () => {
      /** Refuses `writes` guest writes behind one installation, and answers every message with the logger's calls. */
      async function refusalsBehind(getI18n: () => any, locale: string, writes = 1) {
        const logger = silentLogger();
        const engine = fakeEngine({ registry: LABELLED, files: [file()] });
        installFileReferenceHooks(engine, () => fakeStorage(), logger, vi.fn(async () => true), getI18n);
        const messages: string[] = [];
        for (let i = 0; i < writes; i += 1) {
          const err = await refusedBy(write(engine, 'insert', { image: 'file_a' }, `p${i}`, {
            session: guestSession, context: { ...GUEST, locale },
          }));
          const answered = resolveThrownHttpError(err);
          expect({ status: answered.status, code: answered.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
          expect(err?.fields).toEqual([expect.objectContaining({ field: 'image', code: 'invalid_value', label: 'Photo' })]);
          messages.push(err.fields[0].message as string);
        }
        return { messages, warn: logger.warn };
      }
      const localesDown = () => ({
        ...i18nOver({ en: {}, 'zh-CN': {} }),
        getLocales: vi.fn((): string[] => { throw new Error('locale store down'); }),
      });

      it('a getLocales() that throws: the sentence is served in the requested tag, and t is asked with it', async () => {
        const t = vi.fn((key: string) => key);
        const i18n = { ...localesDown(), t };
        // `zh-cn` is not negotiated to `zh-CN` here: the service could not say it holds one.
        const { messages } = await refusalsBehind(() => i18n, 'zh-cn');
        expect(messages).toEqual([sentence('zh-CN')]);
        expect(messages[0]).not.toBe(sentence());
        expect(t).toHaveBeenCalledWith('validation.field.anonymous_write_file_refused', 'zh-cn');
      });

      it.each([
        ['a getLocales() that throws', () => localesDown(), 'locale store down', 'could not list its locales'],
        ['a resolver that throws', () => { throw new Error('no i18n here'); }, 'no i18n here', 'the i18n service could not be read'],
        ['a getTranslations() that throws', () => ({
          ...i18nOver({ en: {}, 'zh-CN': {} }),
          getTranslations: () => { throw new Error('bundle store down'); },
        }), 'bundle store down', 'the field labels could not be translated'],
      ])('%s is warned about once however often the write is refused, with nothing of the request', async (_kind, getI18n, reason, consequence) => {
        const { messages, warn } = await refusalsBehind(getI18n, 'zh-cn', 3);
        expect(messages).toEqual([sentence('zh-CN'), sentence('zh-CN'), sentence('zh-CN')]);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain(reason);
        // Which of the three faults it was.
        expect(warn.mock.calls[0][0]).toContain(consequence);
        // Neither the visitor's language tag nor the value of the refused field.
        expect(JSON.stringify(warn.mock.calls)).not.toMatch(/zh-cn|file_a/i);
      });

      it('CONTROL: a service that answers is not warned about', async () => {
        const { warn } = await refusalsBehind(() => i18nOver({ en: {}, 'zh-CN': {} }), 'zh-CN');
        expect(warn).not.toHaveBeenCalled();
      });
    });

    it('a zh-CN caller reads the zh-CN sentence', async () => {
      const message = await refusalFor({ ...GUEST, locale: 'zh-CN' });
      expect(message).toBe(sentence('zh-CN'));
      expect(message).not.toBe(sentence());
    });

    it('CONTROL: a caller with no locale reads the catalog\'s English sentence', async () => {
      expect(await refusalFor(GUEST)).toBe(sentence());
    });
  });
});
