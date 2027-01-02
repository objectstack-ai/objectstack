// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `notify.withinRecordCompany`: which record's company the step hands the
 * messaging service, and every way it has none, where it fails and sends nothing.
 */

import { describe, expect, it } from 'vitest';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { AutomationEngine } from '../engine.js';
import { registerNotifyNode } from './notify-node.js';

const log: any = { info() {}, warn() {}, error() {}, debug() {}, child: () => log };
const cel = (source: string) => ({ dialect: 'cel', source });

const STORED: Record<string, Record<string, Record<string, unknown>>> = {
  deal: {
    east: { id: 'east', organization_id: 'org_a', owning_company_id: 'co_east', tell: 'position:head', who: 'usr_1' },
    nobody: { id: 'nobody', organization_id: 'org_a', owning_company_id: null },
    west: { id: 'west', owning_company_id: 'co_west', organization_id: 'org_b' },
  },
  note: { n1: { id: 'n1' } },
  broken: {},
};
const FIELDS: Record<string, Record<string, unknown>> = {
  deal: { organization_id: {}, owning_company_id: {}, tell: {}, who: {} }, note: { name: {} }, broken: { owning_company_id: {} },
};

async function run(config: Record<string, unknown>, context: Record<string, unknown> = {}) {
  const emitted: any[] = [];
  const reads: any[] = [];
  const data = {
    getSchema: (object: string) => (FIELDS[object] ? { name: object, fields: FIELDS[object] } : undefined),
    async findOne(object: string, query: any, options: any) {
      assertEngineFindOnePredicate(object, query);
      if (object === 'broken') throw new Error('store down');
      reads.push({ object, fields: query.fields, system: options?.context?.isSystem });
      return STORED[object]?.[query.where.id] ?? null;
    },
    async find() { return []; },
  };
  const messaging = {
    async emit(input: any) { emitted.push(input); return { notificationId: 'e1', delivered: 1, failed: 0 }; },
  };
  const engine = new AutomationEngine(log);
  registerNotifyNode(engine, {
    logger: log,
    getService: (name: string) => (name === 'messaging' ? messaging : name === 'data' || name === 'objectql' ? data : undefined),
  } as any);
  engine.registerFlow('tell', {
    name: 'tell', label: 'Tell', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'notify', type: 'notify', label: 'Notify', config: { recipients: 'position:manager', title: 'A deal', ...config } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'notify' }, { id: 'e2', source: 'notify', target: 'end' }],
  } as any);
  const result: any = await engine.execute('tell', { tenantId: 'org_a', ...context } as any);
  return { ok: result.success, error: String(result.error ?? ''), companies: emitted.map((e) => e.positionsWithinCompany), emitted, reads };
}

const onDeal = (id: string, more: Record<string, unknown> = {}) => ({
  object: 'deal', event: 'record-after-create', record: { id, ...STORED.deal[id], ...more },
});
const WITHIN = { withinRecordCompany: true };

describe('notify.withinRecordCompany', () => {
  it('hands over the company stored on the record that started the run, never the one the run carries', async () => {
    const told = await run(WITHIN, onDeal('east', { owning_company_id: 'co_forged' }));
    expect([told.ok, told.companies]).toEqual([true, [{ company: 'co_east' }]]);
    expect(told.reads).toContainEqual({ object: 'deal', fields: ['id', 'owning_company_id', 'organization_id'], system: true });
  });

  it('hands over `null` for a record marked with none, and for an object that keeps no company', async () => {
    expect((await run(WITHIN, onDeal('nobody'))).companies).toEqual([{ company: null }]);
    const note = await run(WITHIN, { object: 'note', event: 'record-after-create', record: { id: 'n1' } });
    expect([note.ok, note.companies]).toEqual([true, [{ company: null }]]);
  });

  it('takes the record the step names before the one that started the run, and also when only a link is written', async () => {
    const named = { ...WITHIN, sourceObject: 'deal', sourceId: 'east' };
    expect((await run(named, onDeal('nobody'))).companies).toEqual([{ company: 'co_east' }]);
    expect((await run(named)).companies).toEqual([{ company: 'co_east' }]);
    expect((await run({ ...WITHIN, actionUrl: '/somewhere' }, onDeal('east'))).companies).toEqual([{ company: 'co_east' }]);
  });

  it('reads the record of a run that carries no organization, which the notification then takes from it', async () => {
    const told = await run({ ...WITHIN, sourceObject: 'deal', sourceId: 'west' }, { tenantId: undefined });
    expect([told.ok, told.companies, told.emitted[0]?.organizationId]).toEqual([true, [{ company: 'co_west' }], 'org_b']);
  });

  it('says nothing of a company, and reads none, without the key or with `false`', async () => {
    for (const config of [{}, { withinRecordCompany: false }]) {
      const told = await run(config, onDeal('east'));
      expect([told.ok, 'positionsWithinCompany' in told.emitted[0], told.reads]).toEqual([true, false, []]);
    }
  });

  it.each<[string, Record<string, unknown>, Record<string, unknown>, RegExp]>([
    ['a run no record started', {}, {}, /no record started this run.*`sourceObject` and `sourceId`/],
    ['a record that is gone', {}, { object: 'deal', event: 'record-after-delete', record: { id: 'gone' } }, /'gone' of 'deal' does not exist/],
    ['a named record that does not exist', { sourceObject: 'deal', sourceId: 'gone' }, onDeal('east'), /'gone' of 'deal' does not exist/],
    ['a named record the organization does not have', { sourceObject: 'deal', sourceId: 'west' }, onDeal('east'), /'west' of 'deal' does not exist/],
    ['half a record named', { sourceObject: 'deal' }, onDeal('east'), /`sourceId` is not written/],
    ['a named id that is empty in this run', { sourceObject: 'deal', sourceId: cel('record.missing_id') }, onDeal('east', { missing_id: null }), /`sourceId` is empty in this run/],
    ['a read that fails', { sourceObject: 'broken', sourceId: 'b1' }, {}, /could not be read \(store down\)/],
  ])('fails and sends nothing for %s', async (_name, config, context, error) => {
    const told = await run({ ...WITHIN, ...config }, context);
    expect([told.ok, told.emitted]).toEqual([false, []]);
    expect(told.error).toMatch(error);
  });

  it('judges what an expression evaluates to: a position is told, anybody else fails the step', async () => {
    expect((await run({ ...WITHIN, recipients: [cel('record.tell')] }, onDeal('east'))).companies).toEqual([{ company: 'co_east' }]);
    const other = await run({ ...WITHIN, recipients: ['position:manager', cel('record.who')] }, onDeal('east'));
    expect([other.ok, other.emitted]).toEqual([false, []]);
    expect(other.error).toMatch(/evaluated to `usr_1`/);
  });
});
