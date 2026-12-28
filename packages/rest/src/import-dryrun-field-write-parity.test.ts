// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44848] Import dry run == real write, for a column the person may not write.
 *
 * The dry run asks `engine.validate()`, which runs no middleware, so the
 * field-write check that refuses the row on the write never judged a dry-run
 * row: every row read "ready to import", and then every row was refused.
 *
 * As in `import-dryrun-tenant-wall-parity.test.ts`, each case runs the SAME
 * rows both ways against one live stack (real `ObjectQL`, real SQLite, the
 * real `SecurityPlugin`, the real protocol and route).
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SecurityPlugin } from '@objectstack/plugin-security';
import type { PermissionSet } from '@objectstack/spec/security';
import { RestServer } from './rest-server';

const LINE = 'qa_stock_line';
const PARENT = 'qa_stock_move';

const setOf = (name: string, fields: Record<string, unknown>): PermissionSet => ({
  name,
  label: name,
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  fields,
} as unknown as PermissionSet);

/** May write everything but the cost. */
const CLERK = setOf('clerk', { [`${LINE}.unit_cost`]: { readable: true, editable: false } });
const MANAGER = setOf('manager', {});
/** May write the cost, but not of a line that is done. */
const DRAFTER = setOf('drafter', { [`${LINE}.unit_cost`]: { readable: true, editable: false, when: 'status == "done"' } });
const SETS = [CLERK, MANAGER, DRAFTER];

const SYS_CTX = { isSystem: true };
const USER_CTX = { userId: 'usr_1', tenantId: 'org_alpha', positions: [], permissions: [], posture: 'MEMBER' };

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

async function boot(person: PermissionSet, options: { secured?: boolean; onBehalfOf?: PermissionSet; moveRule?: boolean } = {}) {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }),
    true,
  );
  await engine.init();
  engine.registry.registerObject({
    name: PARENT, label: 'Move', tenancy: { enabled: false },
    fields: { id: { name: 'id', type: 'text', primaryKey: true }, state: { name: 'state', type: 'text', label: 'State' } },
  } as any);
  engine.registry.registerObject({
    name: LINE,
    label: 'Stock line',
    tenancy: { enabled: false },
    fields: {
      id: { name: 'id', type: 'text', primaryKey: true },
      item: { name: 'item', type: 'text', label: 'Item' },
      status: { name: 'status', type: 'text', label: 'Status', defaultValue: 'draft' },
      unit_cost: { name: 'unit_cost', type: 'number', label: 'Unit Cost' },
      move: { name: 'move', type: 'lookup', reference: PARENT, label: 'Move' },
    },
    // Reads one hop through `move`: the preview resolves it only for a caller its write-gate probe admits.
    ...(options.moveRule ? {
      validations: [{ name: 'move_open', type: 'script', message: 'The move is closed.', condition: 'record.move.state == "closed"' }],
    } : {}),
  } as any);
  await engine.syncSchemas();
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

  if (options.secured !== false) {
    const services: Record<string, unknown> = {
      manifest: { register: vi.fn() },
      objectql: engine,
      metadata: {
        get: async (type: string, name: string) =>
          (type === 'permission' ? SETS.find((s: any) => s?.name === name) : engine.getSchema(name)) ?? null,
        list: async () => SETS,
      },
    };
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      registerService: vi.fn(),
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    const security = new SecurityPlugin({ fallbackPermissionSet: person.name } as never);
    if (options.onBehalfOf) {
      // The one prologue both doors resolve their principals by.
      vi.spyOn(security as any, 'resolveOperationPrincipals').mockResolvedValue({
        permissionSets: [person], delegatorSets: [options.onBehalfOf], delegatorContext: { ...USER_CTX, userId: 'usr_2' },
      });
    }
    await security.init(ctx as never);
    await security.start(ctx as never);
  }
  await engine.insert(PARENT, { id: 'm1', state: 'open' }, { context: SYS_CTX } as never);
  await engine.insert(LINE, { id: 'draft1', item: 'a', status: 'draft', unit_cost: 1, move: 'm1' }, { context: SYS_CTX } as never);
  await engine.insert(LINE, { id: 'done1', item: 'b', status: 'done', unit_cost: 1, move: 'm1' }, { context: SYS_CTX } as never);

  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const rest = new RestServer(server as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ ...USER_CTX });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/import') as any;

  const imp = async (body: Record<string, unknown>) => {
    const res = makeRes();
    await route.handler({ params: { object: LINE }, body, headers: {} } as any, res);
    return res._json;
  };
  /** The SAME rows, dry run then commit. */
  const bothWays = async (rows: unknown[], how: Record<string, unknown> = {}) => ({
    dry: await imp({ format: 'json', dryRun: true, rows, ...how }),
    real: await imp({ format: 'json', rows, ...how }),
  });
  return { bothWays };
}

const UPDATE = { writeMode: 'update', matchFields: ['id'] };
/**
 * What a row's report says of it, the two halves compared whole. Less `id` (a
 * preview creates none) and `field`: a finding names a field, the write's
 * thrown refusal carries none.
 */
const verdicts = (report: any) => report.results.map(({ id: _id, field: _field, ...said }: any) => said);
const refused = (row: number) => ({
  row, ok: false, action: 'failed', code: 'PERMISSION_DENIED',
  error: 'You do not have permission to edit “Unit Cost”. Undo those changes and try again, or contact your administrator if you need access.',
});
const accepted = (row: number, action: 'created' | 'updated') => ({ row, ok: true, action });

describe('import dry run == real write, for a column the person may not write (#44848)', () => {
  it('a created row that names it is refused by both, in the same words, and the preview names the field', async () => {
    const door = await boot(CLERK);
    const { dry, real } = await door.bothWays([{ item: 'x', unit_cost: 5 }]);

    expect(verdicts(real)).toEqual([refused(1)]);
    expect(verdicts(dry)).toEqual(verdicts(real));
    expect(dry.results[0].field).toBe('unit_cost');
  });

  it('an updated row that names it is refused by both', async () => {
    const door = await boot(CLERK);
    const { dry, real } = await door.bothWays([{ id: 'draft1', unit_cost: 5 }], UPDATE);

    expect(verdicts(real)).toEqual([refused(1)]);
    expect(verdicts(dry)).toEqual(verdicts(real));
  });

  it('the same rows without the column are accepted by both', async () => {
    const door = await boot(CLERK);
    const created = await door.bothWays([{ item: 'x' }, { item: 'y' }]);
    const updated = await door.bothWays([{ id: 'draft1', item: 'z' }], UPDATE);

    expect(verdicts(created.dry)).toEqual(verdicts(created.real));
    expect(created.real).toMatchObject({ ok: 2 });
    expect(verdicts(updated.dry)).toEqual(verdicts(updated.real));
    expect(updated.real).toMatchObject({ ok: 1 });
  });

  it('a person who may write it sees no change', async () => {
    const door = await boot(MANAGER);
    const created = await door.bothWays([{ item: 'x', unit_cost: 5 }]);
    const updated = await door.bothWays([{ id: 'draft1', unit_cost: 5 }], UPDATE);

    expect(verdicts(created.dry)).toEqual([accepted(1, 'created')]);
    expect(verdicts(created.real)).toEqual(verdicts(created.dry));
    expect(verdicts(updated.dry)).toEqual([accepted(1, 'updated')]);
    expect(verdicts(updated.real)).toEqual(verdicts(updated.dry));
  });

  it('a refused row does not change the answer for its neighbour, whose rule reads another record', async () => {
    const door = await boot(CLERK, { moveRule: true });
    const { dry, real } = await door.bothWays([{ item: 'x', move: 'm1', unit_cost: 5 }, { item: 'y', move: 'm1' }]);

    expect(verdicts(real)).toEqual([refused(1), accepted(2, 'created')]);
    expect(verdicts(dry)).toEqual(verdicts(real));
  });

  it('a permission with a condition is judged on the row: the incoming one, or the stored one', async () => {
    const door = await boot(DRAFTER);
    const created = await door.bothWays([
      { item: 'x', status: 'draft', unit_cost: 5 },
      { item: 'y', status: 'done', unit_cost: 5 },
    ]);
    const updated = await door.bothWays([{ id: 'draft1', unit_cost: 5 }, { id: 'done1', unit_cost: 5 }], UPDATE);

    expect(verdicts(created.real)).toEqual([accepted(1, 'created'), refused(2)]);
    expect(verdicts(created.dry)).toEqual(verdicts(created.real));
    expect(verdicts(updated.real)).toEqual([accepted(1, 'updated'), refused(2)]);
    expect(verdicts(updated.dry)).toEqual(verdicts(updated.real));
  });

  it('a delegator who may not write it closes it for whoever acts for them', async () => {
    const door = await boot(MANAGER, { onBehalfOf: CLERK });
    const { dry, real } = await door.bothWays([{ item: 'x', unit_cost: 5 }, { item: 'y' }]);

    expect(verdicts(real)).toEqual([refused(1), accepted(2, 'created')]);
    expect(verdicts(dry)).toEqual(verdicts(real));
  });

  it('CONTROL: with no security plugin neither refuses', async () => {
    const door = await boot(CLERK, { secured: false });
    const { dry, real } = await door.bothWays([{ item: 'x', unit_cost: 5 }]);

    expect(verdicts(dry)).toEqual([accepted(1, 'created')]);
    expect(verdicts(real)).toEqual(verdicts(dry));
  });
});
