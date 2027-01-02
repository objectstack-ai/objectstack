// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48491] The declared restore marker, OBSERVED FROM INSIDE A SHIPPED BODY —
 * the sandbox face of `HookContext.referentialFieldRestore`, the twin of the
 * clear pinned in `referential-field-clear-signal.integration.test.ts`.
 *
 * A real `ObjectQL`, a real `SqlDriver` and the QuickJS runner behind
 * `hookBodyRunnerFactory`, as `AppPlugin` wires them. The body is the guard the
 * key exists for: it freezes the holder, yields to the clear and to the
 * re-link, and reports what it read. The restore's own rules (the undo, a
 * hook's nested write, a forged key) are pinned in objectql's restore suite.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RECYCLE_BIN_ENTRY_FIELDS } from '@objectstack/spec/data';
import { hookBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner } from './quickjs-runner.js';

const CONTACT = { name: 'probe_rfr_contact', fields: { name: { type: 'text' } } };
const QUOTE = {
  name: 'probe_rfr_quote',
  fields: {
    status: { type: 'text' },
    contact: { type: 'lookup', reference: 'probe_rfr_contact' },
    readers: { type: 'lookup', reference: 'probe_rfr_contact', multiple: true },
  },
};
/** The bin as `@objectstack/platform-objects` declares it, without the organization column. */
const BIN = { name: 'sys_recycle_bin', label: 'Recycle Bin Entry', managedBy: 'engine-owned', fields: RECYCLE_BIN_ENTRY_FIELDS };

const GUARD_SOURCE = `
  ctx.log.info('probe', {
    event: ctx.event,
    clear: typeof ctx.referentialFieldClear + ':' + ctx.referentialFieldClear,
    restore: typeof ctx.referentialFieldRestore + ':' + ctx.referentialFieldRestore,
    user: ctx.session ? ctx.session.userId : null,
  });
  if (ctx.event !== 'beforeUpdate' || ctx.previous.status !== 'accepted') return;
  if (ctx.referentialFieldClear === true || ctx.referentialFieldRestore === true) return;
  throw new Error('An accepted quote cannot be changed.');
`;

describe('#48491 — a shipped body observes ctx.referentialFieldRestore across the sandbox boundary', () => {
  let engine: ObjectQL | null = null;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = null;
  });

  it.each([
    { field: 'contact', holds: (id: string) => id as unknown, emptied: null as unknown },
    { field: 'readers', holds: (id: string) => ['other', id] as unknown, emptied: ['other'] as unknown },
  ])('a freeze that yields to both keys, `$field`: the restore lands, the same edit by hand is refused', async ({ field, holds, emptied }) => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.initObjects([CONTACT, QUOTE, BIN] as any);
    engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of [CONTACT, QUOTE, BIN]) engine.registry.registerObject(object as any, 'probe');

    const seen: any[] = [];
    const logger = { debug: () => {}, info: (msg: string, meta?: any) => { if (msg === 'probe') seen.push(meta); }, warn: () => {}, error: () => {} };
    engine.setDefaultBodyRunner(hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'probe', logger }));
    bindHooksToEngine(engine, [{
      name: 'probe_referential_field_restore',
      object: 'probe_rfr_quote',
      events: ['beforeUpdate', 'afterUpdate'],
      body: { language: 'js', source: GUARD_SOURCE, capabilities: ['log'] },
    } as any], { packageId: 'probe' });
    const caller = { context: { userId: 'u_probe' } } as any;
    const heard = (clear: string, restore: string) =>
      ['beforeUpdate', 'afterUpdate'].map((event) => ({ event, clear, restore, user: 'u_probe' }));

    await engine.insert('probe_rfr_contact', { id: 'other', name: 'Ben' });
    const contact = (await engine.insert('probe_rfr_contact', { name: 'Ann' })) as any;
    const quote = (await engine.insert('probe_rfr_quote', { status: 'accepted', [field]: holds(contact.id) })) as any;
    const held = async () => ((await engine!.findOne('probe_rfr_quote', { where: { id: quote.id } })) as any)[field];

    await engine.delete('probe_rfr_contact', { where: { id: contact.id }, ...caller });
    expect(seen.splice(0)).toEqual(heard('boolean:true', 'undefined:undefined'));
    expect(await held()).toEqual(emptied);

    // By hand, the same field under the same identity: neither key, so the guard refuses.
    await expect(engine.update('probe_rfr_quote', { id: quote.id, [field]: holds(contact.id) }, caller)).rejects.toThrow();
    expect(seen.splice(0)).toEqual(heard('undefined:undefined', 'undefined:undefined').slice(0, 1));

    const [entry] = (await engine.find('sys_recycle_bin', { where: { record_id: contact.id } })) as any[];
    await engine.restore(entry.id, caller);
    expect(seen.splice(0)).toEqual(heard('undefined:undefined', 'boolean:true'));
    expect(await held()).toEqual(holds(contact.id));
  }, 30000);
});
