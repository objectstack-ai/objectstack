// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A sharing rule and an assignment rule are titled by the label an
 * administrator typed, and their API name stays findable: it is a search
 * target and a column of one list view.
 *
 * The shipped definitions run through a real `ObjectQL` over a real
 * `SqlDriver` (better-sqlite3 `:memory:`), so the title is read off the
 * REGISTERED object (registration may designate a title of its own) and the
 * search is the engine's own expansion. The engine's `insert` and `find` are
 * the calls the data API makes; the save guards and the HTTP layer are not
 * composed here.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveRecordDisplayName } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';

import { SysAssignmentRule } from './sys-assignment-rule.object.js';
import { SysSharingRule } from './sys-sharing-rule.object.js';
import { translateDeclaredSharingRule } from '../declared-sharing-rules.js';

type Row = Record<string, unknown>;

const SYSTEM = { isSystem: true, positions: [], permissions: [] } as unknown as ExecutionContext;
const ORG = 'org_a';

const RULES = [
  {
    def: SysSharingRule,
    row: (name: string, label: string): Row => ({
      name, label, organization_id: ORG, object_name: 'ticket', criteria_json: '{"status":"open"}',
      recipient_type: 'user', recipient_id: 'u_lin', access_level: 'read',
    }),
  },
  {
    def: SysAssignmentRule,
    row: (name: string, label: string): Row => ({
      name, label, organization_id: ORG, object_name: 'ticket', recipient_type: 'queue', recipient_id: 'repair',
    }),
  },
];

const open: SqlDriver[] = [];
afterEach(async () => {
  while (open.length) await open.pop()?.disconnect?.();
});

async function boot() {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  open.push(driver);
  const ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.registerObject({
    name: 'sys_organization', label: 'Organization', isSystem: true, systemFields: { tenant: false },
    fields: { id: { type: 'text', name: 'id', label: 'Id', primary: true }, name: { type: 'text', name: 'name', label: 'Name' } },
  } as never);
  for (const { def } of RULES) ql.registerObject(def as never);
  const registered = (name: string) => ql.registry.getObject(name) as never;
  await driver.initObjects(['sys_organization', ...RULES.map((r) => r.def.name)].map(registered) as never);
  await driver.create('sys_organization', { id: ORG, name: ORG } as never);
  return { ql, registered };
}

describe.each(RULES)('$def.name is titled by its display label', ({ def, row }) => {
  it('a created rule is titled by the label, and by the new label after a relabel', async () => {
    const { ql, registered } = await boot();

    const created = (await ql.insert(def.name, row('west_region', 'West region tickets'), { context: SYSTEM } as never)) as Row;
    expect(resolveRecordDisplayName(registered(def.name), created)).toBe('West region tickets');

    await ql.update(def.name, { id: created.id, label: 'Western tickets' }, { context: SYSTEM } as never);
    const stored = (await ql.findOne(def.name, { where: { id: created.id }, context: SYSTEM } as never)) as Row;
    expect(resolveRecordDisplayName(registered(def.name), stored)).toBe('Western tickets');
  });

  it('search finds the rule by its API name and by its label', async () => {
    const { ql } = await boot();
    await ql.insert(def.name, row('west_region', 'Tickets for Lin'), { context: SYSTEM } as never);
    await ql.insert(def.name, row('east_region', 'Tickets for Mei'), { context: SYSTEM } as never);

    const search = async (term: string) =>
      ((await ql.find(def.name, { search: term, context: SYSTEM } as never)) as Row[]).map((r) => r.name);
    expect(await search('west_reg')).toEqual(['west_region']);
    expect(await search('for Mei')).toEqual(['east_region']);
  });

  it('no write leaves a rule without a title: an absent, null or emptied label is refused', async () => {
    const { ql } = await boot();
    const refusalOf = (write: Promise<unknown>) => write.then(() => null, (e: { code?: string; fields?: Array<{ field: string }> }) => e);
    const unlabelled = row('west_region', '');
    delete unlabelled.label;
    const created = (await ql.insert(def.name, row('kept', 'Kept'), { context: SYSTEM } as never)) as Row;

    for (const write of [
      ql.insert(def.name, unlabelled, { context: SYSTEM } as never),
      ql.insert(def.name, row('west_region', ''), { context: SYSTEM } as never),
      ql.update(def.name, { id: created.id, label: null }, { context: SYSTEM } as never),
    ]) {
      const refusal = await refusalOf(write);
      expect(refusal?.code).toBe('VALIDATION_FAILED');
      expect(refusal?.fields?.map((f) => f.field)).toEqual(['label']);
    }
  });

  it('every list view shows the label, and at least one shows the API name', () => {
    const views = Object.values(def.listViews ?? {}) as Array<{ columns?: unknown[] }>;
    expect(views.length).toBeGreaterThan(0);
    for (const view of views) expect(view.columns).toContain('label');
    expect(views.some((view) => view.columns?.includes('name'))).toBe(true);
  });

  it('a list card on a phone, which draws the first three highlight fields, leaves the API name out', () => {
    expect(def.highlightFields?.slice(0, 3)).toEqual(['object_name', 'recipient_type', 'recipient_id']);
  });
});

describe('a sharing rule an app declares without a label', () => {
  it('is served under its name as the label', () => {
    const answer = translateDeclaredSharingRule({
      name: 'share_west', object: 'ticket', condition: "record.status == 'open'",
      sharedWith: { type: 'user', value: 'u_lin' },
    } as never);
    expect(answer.rule?.label).toBe('share_west');
  });
});
