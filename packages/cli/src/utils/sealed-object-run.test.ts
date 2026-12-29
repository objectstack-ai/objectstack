// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What `--apply` reports when a run is split between the sealed objects and
 * the rest (`./sealed-object-run.ts`): what the dry run over the whole reports.
 * The walks are the commands' own; the boots are stood in for.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/cloud-connection';
import '@objectstack/driver-sql';
import '@objectstack/driver-turso';
import '@objectstack/metadata';
import '@objectstack/metadata-protocol';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-hono-server';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/service-automation';
import '@objectstack/service-datasource';
import '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/spec/migrations';
import { assertEngineUpdateDispatch } from '@objectstack/objectql';
import { migrateOptionCodes } from '../commands/migrate/option-codes.js';
import { migrateTextScalars } from '../commands/migrate/text-scalars.js';
import { OwnBoot, QUIET, runWithSealedObjects, type SealedRunPass } from './sealed-object-run.js';

type Row = Record<string, unknown>;

/** What the write of the sealed row is refused for by the object's own rules, when a case sets it. */
let rule: string | undefined;

vi.mock('./sealed-row-rewrite.js', async (original) => ({
  ...(await original<typeof import('./sealed-row-rewrite.js')>()),
  bootForSealedObjects: async (_options: unknown, walk: (stack: unknown, engine: unknown, amender: unknown) => Promise<unknown>) => {
    const { stack, engine } = deployment();
    const amender = { isSealed: (name: string) => name === 'app_sealed', decide: async () => ({ kind: 'none' }), write: async () => {} };
    return { result: await walk(stack, engine, amender), signing: { signer: 'local' }, lostLock: null, refusedLine: () => '' };
  },
}));

const option = { type: 'select', options: [{ value: '1', label: 'One' }] };
const SCHEMAS: Record<string, { fields: Row; lifecycle?: unknown }> = {
  app_sealed: { fields: { level: option, body: { type: 'text' } }, lifecycle: { seal: {} } },
  // Nothing for either walk to read here: the one column of each kind is added by a disabled package.
  app_bare: { fields: { n: { type: 'number' } } },
};
const EXTENSION = { fields: { x_level: option, x_body: { type: 'text' } } };

function deployment() {
  const rows: Record<string, Row[]> = { app_sealed: [{ id: 'r1', level: 1, body: 1 }], app_bare: [{ id: 'b1', n: 1 }] };
  const middlewares: Array<(context: any, next: () => Promise<void>) => Promise<void>> = [];
  const find = async (object: string, query: { where?: { id?: unknown } } = {}): Promise<Row[]> =>
    rows[object].filter((row) => typeof query.where?.id !== 'string' || row.id === query.where.id).map((row) => ({ ...row }));
  const engine = {
    getConfigs: () => SCHEMAS,
    getObject: (name: string) => SCHEMAS[name],
    getDriverForObject: () => ({ find }),
    find,
    registerMiddleware: (fn: (typeof middlewares)[number]) => { middlewares.push(fn); },
    insert: async () => ({}),
    updateEach: async () => { throw new Error('the seam let a list of writes through'); },
    async update(object: string, data: Row, options?: Row) {
      assertEngineUpdateDispatch(data, options);
      const context: any = { object, operation: 'update', data };
      const settle = async (): Promise<void> => {
        if (rule) throw new Error(rule);
        const row = rows[object].find((each) => each.id === data.id)!;
        await context.postHookWriteImageCheck?.evaluate([{ ...row, ...data }]);
        Object.assign(row, data);
      };
      await middlewares.reduceRight<() => Promise<void>>((next, fn) => () => fn(context, next), settle)();
    },
    registry: {
      getStorageObject: (name: string) => (name === 'app_bare' ? { fields: { ...SCHEMAS[name].fields, ...EXTENSION.fields } } : SCHEMAS[name]),
      getObjectContributors: (name: string) => (name === 'app_bare' ? [{ ownership: 'extend', packageId: 'com.example.ext', definition: EXTENSION }] : []),
      isPackageDisabled: () => true,
    },
  };
  return { engine, stack: { kernel: { getService: () => engine }, shutdown: async () => {} } };
}

async function run(walk: (pass: SealedRunPass) => Promise<any>, apply: boolean) {
  const own = new OwnBoot();
  await own.start(async () => deployment().stack as never);
  const said: string[] = [];
  const report = await runWithSealedObjects({
    command: 'os migrate x', own, candidates: Object.keys(SCHEMAS), apply, sealerStopped: true, jsonOutput: true, databaseUrl: undefined,
    warn: (line) => said.push(line), walk,
  });
  return { report, said };
}

const WALKS: Array<[string, string, (pass: SealedRunPass) => Promise<any>]> = [
  ['option-codes', 'x_level', ({ engine, apply, objects }) => migrateOptionCodes(engine, QUIET, { apply, objects })],
  ['text-scalars', 'x_body', ({ engine, apply, objects }) => migrateTextScalars(engine, QUIET, { apply, objects })],
];

describe('runWithSealedObjects', () => {
  it.each(WALKS)('%s: --apply names the column a disabled package withholds, as the dry run does', async (_command, field, walk) => {
    const withheld = [{ object: 'app_bare', field, packageId: 'com.example.ext' }];
    expect((await run(walk, false)).report).toMatchObject({ withheldColumns: withheld, sealed: { refused: [] } });
    expect((await run(walk, true)).report).toMatchObject({ withheldColumns: withheld, rewritten: 1, sealed: { refused: [] } });
  });

  it('a walk that writes a list of rows to a sealed object is held at the seam, never let through', async () => {
    const walk = ({ engine }: SealedRunPass) => engine.updateEach('app_sealed', [{ where: { id: 'r1' }, data: { level: '1' } }]);
    await expect(run(walk, true)).rejects.toThrow('written one by one, each after its amendment');
  });

  it.each(WALKS)('%s: a sealed row the object\'s own rules refuse is a failure of the dry run too', async (_command, _field, walk) => {
    rule = 'note is required';
    try {
      const failures = [expect.objectContaining({ object: 'app_sealed', recordId: 'r1', error: rule })];
      const dry = await run(walk, false);
      expect(dry.report).toMatchObject({ failures, sealed: { amended: 0 } });
      expect(dry.said).toEqual([`Sealed row app_sealed r1 would not be written: ${rule}`]);
      expect((await run(walk, true)).report).toMatchObject({ failures });
    } finally {
      rule = undefined;
    }
  });
});
