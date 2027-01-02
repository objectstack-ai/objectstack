// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import {
  UPGRADE_SCRIPT_SOURCE_UNPARSEABLE, UPGRADE_SCRIPT_UNKNOWN_FIELD, UPGRADE_SCRIPT_UNLISTED_OBJECT, validateUpgradeScriptFields,
} from './validate-upgrade-script-fields.js';

const field = (...names: string[]): Record<string, unknown> => Object.fromEntries(names.map((name) => [name, { type: 'text' }]));
const judge = (source: string, objects: string[] = ['crm_invoice']): string[] => validateUpgradeScriptFields({
  objects: [
    { name: 'crm_invoice', fields: field('crm_order', 'amount', 'state') },
    { name: 'crm_order', fields: field('title') },
    { name: 'crm_remote', fields: {} },
  ],
  upgradeScripts: [{ name: 'fix', objects, body: { language: 'js', source, capabilities: [] } }],
}).map(({ rule, message }) => `${rule.replace('upgrade-script-', '')} ${/'(\w+)' of '(\w+)'/.exec(message)?.slice(1).reverse().join('.') ?? /on '(\w+)'/.exec(message)?.[1] ?? ''}`.trim());

/** The example of the design, with one field it names renamed. */
const example = (owner: string): string => `
  const LIMIT = 200;
  const ownerless = { ${owner}: { $null: true } };
  const invoices = ctx.api.object('crm_invoice');
  const rows = await invoices.find({
    where: ctx.cursor ? { ...ownerless, id: { $gt: ctx.cursor } } : ownerless,
    fields: ['id', 'crm_order'], orderBy: [{ field: 'id', order: 'asc' }], limit: LIMIT,
  });
  const ownerOf = async (object, id) => (await ctx.api.object(object).findOne({ where: { id, anything: 1 } }))?.owner_id;
  const writes = [];
  for (const row of rows) {
    const owner = await ownerOf('crm_order', row.crm_order);
    if (owner) writes.push({ where: { id: row.id, ...ownerless }, data: { owner_id: owner } });
  }
  if (writes.length) await invoices.updateEach(writes);
  return { cursor: rows.at(-1)?.id ?? ctx.cursor, done: rows.length < LIMIT };`;

describe('validateUpgradeScriptFields', () => {
  it('passes the example, whose system columns no package declares', () => {
    expect(judge(example('owner_id'))).toEqual([]);
  });

  it('finds a removed field behind a local, a spread and a pushed entry, once', () => {
    expect(judge(example('old_owner'))).toEqual(['unknown-field crm_invoice.old_owner']);
    expect(judge(`const w = []; w.push({ where: { id: 1 }, data: { gone: 1 } });
      await ctx.api.object('crm_invoice').updateEach(w);`)).toEqual(['unknown-field crm_invoice.gone']);
  });

  it.each([
    ['find', "find({ where: { $or: [{ amount: 1 }, { $not: { gone: 2 } }] } })"],
    ['find', "find({ fields: ['amount', 'gone'] })"],
    ['find', "find({ orderBy: [{ field: 'gone' }] })"],
    ['find', 'find({ expand: { gone: {} } })'],
    ['count', "count({ where: { gone: 1 } })"],
    ['aggregate', "aggregate({ groupBy: ['gone'], aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }] })"],
    ['aggregate', "aggregate({ groupBy: [{ field: 'state' }], aggregations: [{ function: 'sum', field: 'gone', alias: 'total' }] })"],
    ['insert', "insert([{ amount: 1 }, { gone: 1 }])"],
    ['update', "update({ id: 'x', gone: 1 })"],
    ['update', "update({ amount: 1 }, { where: { gone: 1 }, multi: true })"],
    ['updateById', "updateById('x', { gone: null })"],
    ['delete', "delete({ where: { gone: 1 }, multi: true })"],
  ])('reads the fields of %s', (_method, call) => {
    expect(judge(`await ctx.api.object('crm_invoice').${call};`)).toEqual(['unknown-field crm_invoice.gone']);
    expect(judge(`await ctx.api.transaction(async (tx) => { await tx.object('crm_invoice').${call}; });`))
      .toEqual(['unknown-field crm_invoice.gone']);
  });

  it('counts every row with `*`, and takes the field of a path to sort by', () => {
    expect(judge(`await ctx.api.object('crm_invoice').aggregate({ aggregations: [{ function: 'count', field: '*', alias: 'n' }] });
      await ctx.api.object('crm_invoice').find({ orderBy: [{ field: 'amount.part' }] });`)).toEqual([]);
    expect(judge("await ctx.api.object('crm_invoice').find({ orderBy: [{ field: 'gone.part' }] });")).toEqual(['unknown-field crm_invoice.gone']);
  });

  it('ends on a value that refers to itself', () => {
    expect(judge(`var q = q || { where: { gone: 1 } }; await ctx.api.object('crm_invoice').find(q);
      const w = [{ data: { lost: 1 } }]; w.push(...w); await ctx.api.object('crm_invoice').updateEach(w);`))
      .toEqual(['unknown-field crm_invoice.gone', 'unknown-field crm_invoice.lost']);
  });

  it('leaves alone what it cannot know', () => {
    expect(judge(`const key = pick(); const where = {}; where.gone = 1;
      await ctx.api.object('crm_invoice').find({ where: { [key]: 1, crm_order: { gone: 1 } } });
      await ctx.api.object('crm_invoice').find({ where });
      await ctx.api.object('crm_remote').find({ where: { gone: 1 } });
      await ctx.api.object('other_thing').find({ where: { gone: 1 } });
      const h = ctx.api.object('crm_invoice'); { const h = other(); await h.find({ where: { gone: 1 } }); }`)).toEqual([]);
  });

  it('refuses a write to an object the script does not list, and lets it read one', () => {
    expect(judge("await ctx.api.object('crm_order').find({}); await ctx.api.object('crm_order').update({ id: 1, title: 'x' });"))
      .toEqual(['unlisted-object crm_order']);
    expect(judge("await ctx.api.object('other_thing').insert({ a: 1 });")).toEqual(['unlisted-object other_thing']);
    expect(judge("await ctx.api.object('crm_order').delete({ where: { id: 1 } });", ['crm_order'])).toEqual([]);
  });

  it('says so when the source is no JavaScript, and judges errors only', () => {
    expect(judge('const = 1;')).toEqual(['source-unparseable']);
    const all = validateUpgradeScriptFields({
      objects: [{ name: 'a', fields: field('x') }],
      upgradeScripts: [{ name: 's', objects: [], body: { source: "await ctx.api.object('a').insert({ y: 1 });" } }],
    });
    expect(all.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [UPGRADE_SCRIPT_UNLISTED_OBJECT, 'error', 'upgradeScripts[0]'],
      [UPGRADE_SCRIPT_UNKNOWN_FIELD, 'error', 'upgradeScripts[0]'],
    ]);
    expect(UPGRADE_SCRIPT_SOURCE_UNPARSEABLE).toBe('upgrade-script-source-unparseable');
  });
});
