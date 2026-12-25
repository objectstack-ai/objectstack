// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A roll-up names no column the platform never returns.
 *
 * On a real engine over the SQL driver: which roll-ups are not computed and
 * which still are, that a stored one that is not computed fails no write of
 * its child and takes no other roll-up with it, what the parent then holds,
 * and what the log says, once, without a stored value in it.
 */

import { afterEach, describe, expect, it } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import type { Logger } from '@objectstack/spec/contracts';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import { installDefaultOrganization } from './default-organization.testkit.js';

const PKG = 'qa.rollup.columns';
const SYS = { context: { isSystem: true } };
/** The value of the column no read returns; it must reach no log line. */
const HELD = 'held-value-7f3a';

class RecordingLogger implements Logger {
  readonly lines: Array<{ level: string; text: string }> = [];
  private put(level: string, args: unknown[]) {
    this.lines.push({ level, text: args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ') });
  }
  debug(...args: unknown[]): void { this.put('debug', args); }
  info(...args: unknown[]): void { this.put('info', args); }
  warn(...args: unknown[]): void { this.put('warn', args); }
  error(...args: unknown[]): void { this.put('error', args); }
  refusals(): string[] { return this.lines.filter((l) => l.level === 'error' && l.text.startsWith('[summary-index]')).map((l) => l.text); }
}

const child = {
  name: 'qa_line',
  label: 'Line',
  fields: {
    id: { name: 'id', type: 'text' },
    order: { name: 'order', type: 'lookup', reference: 'qa_order' },
    owner_ref: { name: 'owner_ref', type: 'lookup', reference: 'qa_person' },
    amount: { name: 'amount', type: 'number' },
    mark: { name: 'mark', type: 'text', internal: true },
    rank: { name: 'rank', type: 'number', internal: true },
    hidden_order: { name: 'hidden_order', type: 'text', internal: true },
    pin: { name: 'pin', type: 'password' },
  },
} as unknown as ServiceObject;

const person = {
  name: 'qa_person',
  label: 'Person',
  fields: {
    id: { name: 'id', type: 'text' },
    team: { name: 'team', type: 'text' },
    home_team: { name: 'home_team', type: 'text' },
    // Ordinary here, `internal: true` on the child.
    hidden_order: { name: 'hidden_order', type: 'text' },
    mark: { name: 'mark', type: 'text', internal: true },
    pin: { name: 'pin', type: 'password' },
  },
} as unknown as ServiceObject;

const rollUp = (summaryOperations: Record<string, unknown>) => ({
  type: 'summary', label: 'N', summaryOperations: { object: 'qa_line', function: 'count', ...summaryOperations },
});
const parent = (fields: Record<string, unknown>) => ({
  name: 'qa_order',
  label: 'Order',
  fields: { id: { name: 'id', type: 'text' }, title: { name: 'title', type: 'text' }, ...fields },
}) as unknown as ServiceObject;

let engine: ObjectQL | undefined;
afterEach(async () => { await engine?.destroy?.(); engine = undefined; });

async function boot(fields: Record<string, unknown>) {
  const logger = new RecordingLogger();
  const ql = new ObjectQL({ logger });
  engine = ql;
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  ql.registerDriver(driver as never, true);
  for (const object of [person, child, parent(fields)]) ql.registry.registerObject(object, PKG);
  await ql.init();
  for (const name of ['qa_person', 'qa_line', 'qa_order']) await ql.syncObjectSchema(name);
  await installDefaultOrganization(ql);
  return { ql, logger };
}

const REFUSED: Array<[string, Record<string, unknown>, string, string]> = [
  ['a filter on an internal column', { filter: { mark: HELD } }, 'filter', 'qa_line.mark'],
  ['a filter on one inside $or', { filter: { $or: [{ amount: 1 }, { mark: { $startsWith: 'h' } }] } }, 'filter', 'qa_line.mark'],
  ['a filter on one under $not', { filter: { $not: { mark: HELD } } }, 'filter', 'qa_line.mark'],
  ['whether an internal column holds a value', { filter: { mark: { $exists: true } } }, 'filter', 'qa_line.mark'],
  ['a comparison with an internal column', { filter: { order: { $eq: { $field: 'mark' } } } }, 'filter', 'qa_line.mark'],
  ['a filter on a password field', { filter: { pin: { $startsWith: 'h' } } }, 'filter', 'qa_line.pin'],
  ['a condition on a related object\'s internal column', { filter: { owner_ref: { mark: HELD } } }, 'filter', 'qa_person.mark'],
  ['a condition on a related object\'s password field', { filter: { $or: [{ owner_ref: { pin: HELD } }] } }, 'filter', 'qa_person.pin'],
  ['an internal column as the one that names the parent', { relationshipField: 'hidden_order' }, 'relationshipField', 'qa_line.hidden_order'],
  ['a password field as the one that names the parent', { relationshipField: 'pin' }, 'relationshipField', 'qa_line.pin'],
  ['the sum of an internal column', { function: 'sum', field: 'rank' }, 'field', 'qa_line.rank'],
  ['the sum of a column no field declares', { function: 'sum', field: 'absent' }, 'field', 'qa_line.absent'],
  ['a filter on a column no field declares', { filter: { absent: 'x' } }, 'filter', 'qa_line.absent'],
  ['a condition on a related object on a column no field declares', { filter: { owner_ref: { absent: 'x' } } }, 'filter', 'qa_person.absent'],
  ['a comparison on a related object with a column only the child declares', { filter: { owner_ref: { team: { $eq: { $field: 'order' } } } } }, 'filter', 'qa_person.order'],
  ['the sum of an empty name', { function: 'sum', field: '' }, 'field', 'qa_line.'],
  ['a comparison with a column no field declares', { filter: { order: { $eq: { $field: 'absent' } } } }, 'filter', 'qa_line.absent'],
  ['a column no field declares as the one that names the parent', { relationshipField: 'absent' }, 'relationshipField', 'qa_line.absent'],
  ['the minimum of an internal column', { function: 'min', field: 'rank' }, 'field', 'qa_line.rank'],
];

const COMPUTED: Array<[string, Record<string, unknown>, number]> = [
  ['no filter', {}, 1],
  ['a filter on an ordinary column', { filter: { amount: { $gt: 1 } } }, 1],
  ['a condition on a related object\'s ordinary column', { filter: { owner_ref: { team: 'red' } } }, 1],
  ['a comparison of two columns of a related object', { filter: { owner_ref: { team: { $eq: { $field: 'home_team' } } } } }, 1],
  ['a comparison with a column of the related object that shares the name of the child\'s internal one', { filter: { owner_ref: { team: { $eq: { $field: 'hidden_order' } } } } }, 1],
  ['whether a password field holds a value', { filter: { pin: { $null: false } } }, 1],
  ['a count beside a field it does not read', { field: 'rank' }, 1],
  ['the sum of an ordinary column', { function: 'sum', field: 'amount' }, 5],
];

const LINE = { mark: HELD, rank: 9, pin: HELD, hidden_order: 'o1', amount: 5, order: 'o1', owner_ref: 'p1' };

describe('a roll-up names no column the platform never returns', () => {
  for (const [title, operations, key, column] of REFUSED) {
    it(`does not compute ${title}, and the child's writes succeed`, async () => {
      const { ql, logger } = await boot({ n: rollUp(operations), total: rollUp({ function: 'sum', field: 'amount' }) });
      await ql.insert('qa_person', { id: 'p1', team: 'red', mark: HELD, pin: HELD }, SYS);
      await ql.insert('qa_order', { id: 'o1', title: 'One' }, SYS);
      await ql.insert('qa_line', { id: 'l1', ...LINE }, SYS);
      await ql.update('qa_line', { id: 'l1', amount: 6 }, SYS);
      await ql.insert('qa_line', { id: 'l2', ...LINE }, SYS);
      await ql.delete('qa_line', { where: { id: 'l2' }, ...SYS });

      const order = await ql.findOne('qa_order', { where: { id: 'o1' }, ...SYS });
      expect(order).toMatchObject({ n: null, total: 6 });
      expect(ql.summaryReadRefusal('qa_order', 'n', rollUp(operations).summaryOperations)).toMatchObject({
        key, object: column.split('.')[0], field: column.split('.')[1],
      });

      const said = logger.refusals();
      expect(said).toHaveLength(1);
      expect(said[0]).toContain(`qa_order.n is NOT computed. Roll-up 'qa_order.n'`);
      expect(said[0]).toContain(`'${column}'`);
      expect(JSON.stringify(logger.lines)).not.toContain(HELD);
    });
  }

  for (const [title, operations, value] of COMPUTED) {
    it(`CONTROL: still computes ${title}`, async () => {
      const { ql, logger } = await boot({ n: rollUp(operations) });
      await ql.insert('qa_person', { id: 'p1', team: 'red', home_team: 'red', hidden_order: 'red' }, SYS);
      await ql.insert('qa_order', { id: 'o1', title: 'One' }, SYS);
      await ql.insert('qa_line', { id: 'l1', ...LINE }, SYS);
      expect(await ql.findOne('qa_order', { where: { id: 'o1' }, ...SYS })).toMatchObject({ n: value });
      expect(logger.refusals()).toEqual([]);
    });
  }

  it('says it once over every later metadata change, and again when corrected and broken again', async () => {
    const { ql, logger } = await boot({ n: rollUp({ filter: { mark: 'x' } }) });
    const write = (id: string) => ql.insert('qa_line', { id, ...LINE, order: null, hidden_order: null }, SYS);
    await write('l1');
    ql.registry.registerObject({ name: 'qa_other', label: 'Other', fields: { id: { type: 'text' } } } as unknown as ServiceObject, PKG);
    await write('l2');
    expect(logger.refusals()).toHaveLength(1);

    ql.registry.registerObject(parent({ n: rollUp({}) }), PKG);
    await write('l3');
    expect(logger.refusals()).toHaveLength(1);
    ql.registry.registerObject(parent({ n: rollUp({ filter: { mark: 'x' } }) }), PKG);
    await write('l4');
    expect(logger.refusals()).toHaveLength(2);
  });

  it('keeps a value stored before, and computes it again once the roll-up is corrected', async () => {
    const { ql } = await boot({ n: rollUp({}) });
    await ql.insert('qa_order', { id: 'o1', title: 'One' }, SYS);
    await ql.insert('qa_line', { id: 'l1', order: 'o1', amount: 1 }, SYS);
    const n = async () => (await ql.findOne('qa_order', { where: { id: 'o1' }, ...SYS }))!.n;
    expect(await n()).toBe(1);

    ql.registry.registerObject(parent({ n: rollUp({ filter: { mark: { $ne: 'x' } } }) }), PKG);
    await ql.insert('qa_line', { id: 'l2', order: 'o1', amount: 1, mark: 'y' }, SYS);
    expect(await n()).toBe(1);

    ql.registry.registerObject(parent({ n: rollUp({}) }), PKG);
    await ql.insert('qa_line', { id: 'l3', order: 'o1', amount: 1 }, SYS);
    expect(await n()).toBe(3);
  });

  it('refuses a roll-up it cannot judge, and still computes the others', async () => {
    const { ql, logger } = await boot({ n: rollUp({ filter: { bad: { team: 'red' } } }), total: rollUp({ function: 'sum', field: 'amount' }) });
    ql.registry.registerObject({
      ...child, fields: { ...child.fields, bad: { name: 'bad', type: 'lookup', reference: { object: 'qa_person' } } },
    } as unknown as ServiceObject, PKG);
    await ql.insert('qa_order', { id: 'o1', title: 'One' }, SYS);
    await ql.insert('qa_line', { id: 'l1', order: 'o1', amount: 4 }, SYS);
    expect(await ql.findOne('qa_order', { where: { id: 'o1' }, ...SYS })).toMatchObject({ n: null, total: 4 });
    expect(logger.refusals()).toEqual([expect.stringContaining('cannot be told')]);
  });
});
