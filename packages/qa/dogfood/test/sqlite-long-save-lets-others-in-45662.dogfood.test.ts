// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#45662] A save of 200 lines on SQLite, beside other people at work.
//
// SQLite has one connection here and answers inside the process, so the save
// used to be one block of work: a request that needs no database waited for its
// end too. Now others run while the save is open. With that a second thing must
// hold: nothing inside the save may wait for a read that a request outside it
// started, because that read waits for the connection the save holds. Such a
// pair stands still until the pool gives up after 60 seconds, so every round
// here is held to less.
//
// The first round runs on a server that has answered nothing yet, so the caches
// it fills are filled beside the save; the second finds them full. In both the
// lines are stored one by one, as in an app whose hooks keep them so (#32500);
// the third stores them with one insert, and is over before most others come.

import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const LINES = 200;
const SYS = { isSystem: true } as const;

describe('[#45662] showcase: a save of 200 lines beside other requests', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let account: string;
  let product: string;

  beforeAll(async () => {
    stack = await bootShowcase();
    ql = await stack.kernel.getServiceAsync('objectql');
    account = (await ql.insert('showcase_account', { name: 'Beside Co', status: 'active' }, { context: SYS })).id;
    product = (await ql.insert('showcase_product', { name: 'Widget' }, { context: SYS })).id;
    admin = await stack.signIn();
  }, 180_000);

  afterAll(async () => { await stack?.stop(); });

  const line = (invoice: unknown) => ({ object: 'showcase_invoice_line', action: 'create', data: { invoice, product, quantity: 1, unit_price: 2, description: 'l' } });
  const invoice = (name: string) => ({ object: 'showcase_invoice', action: 'create', data: { name, account, status: 'draft', owner: 'admin@objectos.ai', currency_code: 'USD', invoice_date: '2026-06-15' } });

  it.each([
    ['cold', 'one by one'], ['warm', 'one by one'], ['together', 'with one insert'],
  ])('answers everyone, and keeps the save whole (%s, lines stored %s)', async (round, how) => {
    const shipped = ql.rowsSavedTogether;
    if (how === 'one by one') ql.rowsSavedTogether = undefined;
    onTestFinished(() => { ql.rowsSavedTogether = shipped; });
    const answered: string[] = [];
    const refused: string[] = [];
    const send = async (label: string, method: string, path: string, body?: unknown) => {
      const res = await stack.apiAs(admin, method, path, body);
      answered.push(label);
      if (!res.ok) refused.push(`${label}: ${res.status} ${(await res.clone().text()).slice(0, 300)}`);
      return res;
    };

    const save = send('save', 'POST', '/batch', { operations: [invoice(`LONG-${round}`), ...Array.from({ length: LINES - 1 }, () => line({ $ref: 0 }))] });
    // The save is under way before the others come, and they come one after another.
    const others: Promise<unknown>[] = [];
    const come = async (label: string, method: string, path: string, body?: unknown) => {
      await new Promise<void>((resolve) => { setImmediate(resolve); });
      others.push(send(label, method, path, body));
    };
    for (let i = 0; i < 4; i++) {
      await come('health', 'GET', '/health');
      await come('list', 'GET', '/data/showcase_task?limit=20&expand=project');
      await come('permissions', 'GET', '/auth/me/permissions');
      await come('definition', 'GET', '/meta/object/showcase_invoice');
      await come('one record', 'POST', '/data/showcase_product', { name: `P-${round}-${i}` });
      await come('small save', 'POST', '/batch', { operations: [invoice(`SMALL-${round}-${i}`), line({ $ref: 0 }), line({ $ref: 0 })] });
      await come('session', 'GET', '/auth/get-session');
    }
    await Promise.all([save, ...others]);

    expect(refused).toEqual([]);
    expect(answered).toHaveLength(1 + 4 * 7);
    // What needs no database did not wait for the save.
    const during = answered.slice(0, answered.indexOf('save')).filter((label) => label === 'health').length;
    if (how === 'one by one') expect(during).toBe(4);
    else expect(during).toBeGreaterThanOrEqual(1);

    const stored = await ql.findOne('showcase_invoice', { where: { name: `LONG-${round}` }, context: SYS });
    expect(stored.total).toBe(2 * (LINES - 1));
    expect(await ql.count('showcase_invoice_line', { where: { invoice: stored.id }, context: SYS })).toBe(LINES - 1);
    expect(await ql.count('showcase_product', { where: { name: { $startsWith: `P-${round}-` } }, context: SYS })).toBe(4);
  }, 50_000);
});
