// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#33878] A dataset measure filtered by a field of the PARENT, over a detail
// that is `controlled_by_parent`, through the real stack: HTTP, the REST
// execution context, SecurityPlugin, the analytics bridges, the engine.
//
// A detail's read scope is derived from its parent, so the native SQL strategy
// hands every query of such a dataset to the engine, and that is where a related
// field in a measure's own `filter` used to be refused (400 INVALID_FIELD). This
// is the shape the card was restarted for: stock movement lines, told apart by
// the movement's type.
//
// The answers are read as two people under one owner rule on the parent: each may
// read the parents they created and no other, so each person's numbers hold
// their own lines only, in the measures that name the parent and in the one that
// does not. The two people hold different numbers of lines, so an unscoped
// answer matches neither.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { cbpStack, cbpSecurity } from './fixtures/cbp-fixture.js';

const NOTES = { name: 'os33878_notes', label: 'Notes', object: 'cbp_note', include: ['account'] };
const named = (kind: string) => ({
  dotted: { 'account.name': kind },
  nested: { account: { name: kind } },
});

const dataset = (spelling: 'dotted' | 'nested') => ({
  ...NOTES,
  name: `${NOTES.name}_${spelling}`,
  dimensions: [
    { name: 'body', label: 'Body', field: 'body', type: 'string' },
    { name: 'created', label: 'Created', field: 'created_at', type: 'date' },
  ],
  measures: [
    { name: 'every', label: 'Every', aggregate: 'count' },
    { name: 'issued', label: 'Issued', aggregate: 'count', filter: named('issue')[spelling] },
    { name: 'returned', label: 'Returned', aggregate: 'count', filter: named('receipt')[spelling] },
    { name: 'net', label: 'Net', derived: { op: 'difference', of: ['issued', 'returned'] } },
  ],
});
const measures = ['every', 'issued', 'returned', 'net'];

describe('dogfood: a measure filtered by its parent\'s field, over a controlled_by_parent detail', () => {
  let stack: VerifyStack;
  let admin: string;
  let member: string;

  beforeAll(async () => {
    stack = await bootStack(cbpStack as never, { security: cbpSecurity() });
    admin = await stack.signIn();
    member = await stack.signUp('measure-related-33878@verify.test');

    const create = async (token: string, object: string, record: Record<string, unknown>) => {
      const res = await stack.apiAs(token, 'POST', `/data/${object}`, record);
      expect(res.status, await res.clone().text()).toBeLessThan(300);
      const body = (await res.json()) as { id?: string; record?: { id: string } };
      return (body.id ?? body.record?.id)!;
    };
    // Each person has an `issue` and a `receipt` parent of their own.
    for (const [token, issued, returned] of [[admin, 4, 1], [member, 3, 2]] as const) {
      for (const [kind, count] of [['issue', issued], ['receipt', returned]] as const) {
        const account = await create(token, 'cbp_account', { name: kind });
        for (let i = 0; i < count; i++) await create(token, 'cbp_note', { name: `${kind}-${i}`, body: 'machine', account });
      }
    }
  }, 90_000);

  afterAll(async () => {
    await stack?.stop();
  });

  const ask = async (token: string, spelling: 'dotted' | 'nested', selection: Record<string, unknown>) => {
    const res = await stack.apiAs(token, 'POST', '/analytics/dataset/query', { dataset: dataset(spelling), selection: { measures, ...selection } });
    expect(res.status, await res.clone().text()).toBe(200);
    const { rows } = (await res.json()) as { rows: Array<Record<string, unknown>> };
    expect(rows).toHaveLength(1);
    return Object.fromEntries(measures.map((m) => [m, Number(rows[0]![m])]));
  };

  const SHAPES: Record<string, Record<string, unknown>> = {
    'a total': {},
    'grouped by a field of the detail': { dimensions: ['body'] },
    'grouped by year': { dimensions: ['created'], timeDimensions: [{ dimension: 'created', granularity: 'year' }] },
  };

  it('premise: ten lines exist, and the member reads only the five under their own parents', async () => {
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    expect(await ql.find('cbp_note', { context: { isSystem: true } })).toHaveLength(10);
    const res = await stack.apiAs(member, 'GET', '/data/cbp_note');
    const { records } = (await res.json()) as { records: unknown[] };
    expect(records).toHaveLength(5);
  });

  for (const [shape, selection] of Object.entries(SHAPES)) {
    for (const spelling of ['dotted', 'nested'] as const) {
      it(`${shape}, ${spelling}: each person counts the lines under their own parents`, async () => {
        expect(await ask(member, spelling, selection)).toEqual({ every: 5, issued: 3, returned: 2, net: 1 });
        expect(await ask(admin, spelling, selection)).toEqual({ every: 5, issued: 4, returned: 1, net: 3 });
      });
    }
  }
});
