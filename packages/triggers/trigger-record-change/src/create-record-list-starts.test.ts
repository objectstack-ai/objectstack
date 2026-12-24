// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow step that creates a list of records (`create_record` with a
 * `collection`) starts one record-change run per created record, once the
 * records are stored, and none for a refused record or for a group that was
 * undone and written again one by one.
 *
 * Real `ObjectQL`, `SqlDriver` and `AutomationEngine`: the records go to the
 * engine in groups, each in a transaction of its own, so this is the after
 * commit rule (`flow-after-commit.test.ts`) met from inside a flow.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine, installBuiltinNodes } from '@objectstack/service-automation';
import { RecordChangeTrigger, type RecordChangeDataEngine } from './record-change-trigger.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const silent = { info() {}, warn() {}, debug() {}, error() {}, child: () => silent };
const sys = { context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID } } as never;

const open: SqlDriver[] = [];
afterEach(async () => {
  while (open.length) await open.pop()?.disconnect();
});

async function boot(onCreated: (code: string, stored: number) => void) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  open.push(driver);
  const ql = new ObjectQL({ logger: silent } as never);
  ql.registerDriver(driver as never, true);
  ql.registry.registerObject({ name: 'task', label: 'Task', fields: { code: { name: 'code', type: 'text', unique: true } } } as never, 'test', 'test');
  await installDefaultOrganization(ql as never);
  new RecordChangeTrigger(ql as unknown as RecordChangeDataEngine, silent).start(
    { flowName: 'on_created', object: 'task', event: 'record-after-create' },
    async (ctx: AutomationContext) => {
      onCreated((ctx.record as { code: string }).code, (await ql.find('task', sys)).length);
    },
  );
  const engine = new AutomationEngine(silent as never);
  installBuiltinNodes(engine, { logger: silent, getService: (name: string) => (name === 'data' ? ql : undefined) } as never);
  engine.registerFlow('create_tasks', {
    name: 'create_tasks', label: 'Create tasks', type: 'autolaunched', runAs: 'system',
    variables: [{ name: 'codes', type: 'list', isInput: true }, { name: 'made', type: 'object', isOutput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'create', type: 'create_record', label: 'Create', config: {
        objectName: 'task', collection: { dialect: 'cel', source: 'codes' }, iteratorVariable: 'code',
        fields: { code: { dialect: 'cel', source: 'code' } }, outputVariable: 'made',
      } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'create' }, { id: 'e2', source: 'create', target: 'end' }],
  } as never);
  const run = async (codes: string[]) => {
    const answer = await engine.execute('create_tasks', { tenantId: DEFAULT_ORGANIZATION_ID, params: { codes } } as never);
    return (answer.output as { made: Record<string, unknown> }).made;
  };
  return { ql, run };
}

describe('the runs a list create starts', () => {
  it('one per created record, in list order, with the whole group stored', async () => {
    const started: Array<[string, number]> = [];
    const { run } = await boot((...seen) => { started.push(seen); });
    expect(await run(['a', 'b', 'c'])).toMatchObject({ created: 3, refused: 0 });
    expect(started).toEqual([['a', 3], ['b', 3], ['c', 3]]);
  });

  it('none for a refused record, and one, not two, for the others of its group', async () => {
    const started: string[] = [];
    const { ql, run } = await boot((code) => { started.push(code); });
    await ql.insert('task', { code: 'b' }, sys);
    started.length = 0;
    expect(await run(['a', 'b', 'c'])).toMatchObject({ created: 2, refused: 1 });
    expect(started).toEqual(['a', 'c']);
  });
});
