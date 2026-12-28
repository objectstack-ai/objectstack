// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46270, ADR-0168 D3.1, the note of 2026-12-27] "Own company" in an object's
// default visibility, over HTTP on a real boot of one organization.
//
//   Group (division, top)          the head
//   ├─ East                        ann (owns the records), amy
//   └─ South                       sam (owns one of each)
//      both                        a member of East and of South
//      free                        a member of no unit
//
// Customer: everyone reads, own company changes. Quote: own company reads, the
// owner changes. Order: own company reads and changes. The organization starts
// with East as its only company, and "own company" reads as "everyone" there.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { assembleExecutionContext, resolveAuthzContext } from '@objectstack/core';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';

const SYS = { context: { isSystem: true } } as const;
const CUSTOMER = 'ocd_customer';
const QUOTE = 'ocd_quote';
const ORDER = 'ocd_order';
/** Everybody reads it, the owner changes it: what "everyone / owner" answers beside the new values. */
const NOTICE = 'ocd_notice';
const MODELS = {
  [CUSTOMER]: 'public_read_company_write', [QUOTE]: 'company_read', [ORDER]: 'company_read_write', [NOTICE]: 'public_read',
} as const;
/** "Everyone" for both, which is what "own company" reads as with one company. */
const BOARD = 'ocd_board';
const OBJECTS = Object.keys(MODELS) as Array<keyof typeof MODELS>;

const app = defineStack({
  manifest: { id: 'com.dogfood.own-company-default', namespace: 'ocd', version: '0.0.0', type: 'app', name: 'Own company default' },
  objects: [...OBJECTS, BOARD].map((name) => ObjectSchema.create({
    name, label: name, sharingModel: ({ ...MODELS, [BOARD]: 'public_read_write' } as const)[name as keyof typeof MODELS], enable: { searchable: true, apiEnabled: true },
    fields: { name: Field.text({ label: 'Name', required: true, searchable: true }), note: Field.text({ label: 'Note' }) },
  })),
});

const baseline = PermissionSetSchema.parse({
  name: 'ocd_baseline', label: 'Every right on own records',
  objects: Object.fromEntries([...OBJECTS, BOARD].map((name) => [name, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowExport: true }])),
});

/** The licence service a build that counts companies asks; one that does not count them asks nothing. */
const anyNumberOfCompanies = {
  name: 'com.dogfood.any-number-of-companies', version: '0.0.0', type: 'standard' as const, providesServices: ['multi-company-gate'],
  init: async (ctx: any) => { ctx.registerService('multi-company-gate', { companiesAllowed: () => ({ allowed: 'unlimited' }) }); },
};

const UNITS: Record<string, string[]> = {
  ann: ['ocd_east'], amy: ['ocd_east'], sam: ['ocd_south'], both: ['ocd_east', 'ocd_south'], head: ['ocd_group'], free: [],
};
const PEOPLE = Object.keys(UNITS);

describe('[#46270] own company in the default visibility', () => {
  let stack: VerifyStack;
  let ql: any;
  let admin: string;
  let organization: string;
  const token: Record<string, string> = {};
  const id: Record<string, string> = {};
  /** `object owner` to the record's id. */
  const record: Record<string, string> = {};

  const call = async (person: string, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token[person]!, method, path, body);
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, text, json: json?.data ?? json };
  };
  const rows = (json: any): any[] => json?.records ?? json?.data ?? json?.items ?? json ?? [];
  const stored = (object: string, recordId: string) => ql.findOne(object, { where: { id: recordId }, ...SYS });
  const create = async (person: string, object: string) => {
    const made = await call(person, 'POST', `/data/${object}`, { name: `needle ${person}` });
    expect(made.status, made.text).toBe(201);
    record[`${object} ${person}`] = String(made.json.id ?? made.json.record.id);
  };

  /** Every door that answers with records. All are asked, and each says whether this one is in it. */
  const reads = async (person: string, object: string, owner: string): Promise<boolean> => {
    const recordId = record[`${object} ${owner}`]!;
    const where = { id: recordId };
    const one = await call(person, 'GET', `/data/${object}/${recordId}`);
    const query = await call(person, 'POST', `/data/${object}/query`, { where, fields: ['id'] });
    const grouped = await call(person, 'POST', `/data/${object}/query`, { where, groupBy: ['name'], aggregations: [{ function: 'count', alias: 'n' }] });
    const exported = await call(person, 'GET', `/data/${object}/export?format=json`);
    expect(exported.status, exported.text).toBe(200);
    const found = await call(person, 'GET', `/search?q=needle&objects=${object}`);
    const explained = await call(person, 'POST', '/security/explain', { object, operation: 'read', recordId });
    const doors = {
      byId: one.status === 200,
      list: rows((await call(person, 'GET', `/data/${object}`)).json).some((row) => row.id === recordId),
      query: rows(query.json).length === 1,
      total: Number(query.json.total ?? rows(query.json).length) === 1,
      aggregate: rows(grouped.json).reduce((sum, row) => sum + Number(row.n), 0) === 1,
      export: exported.text.includes(recordId),
      search: found.text.includes(recordId),
      explain: explained.json?.record?.visible === true,
    };
    const [answer] = [...new Set(Object.values(doors))];
    expect(new Set(Object.values(doors)).size, `${person} reads ${object} of ${owner}: ${JSON.stringify(doors)}`).toBe(1);
    if (!answer) expect(one.status).toBe(404);
    return answer!;
  };

  let mark = 0;
  /** Every door that updates one record; what is stored afterwards is what is judged. */
  const changes = async (person: string, object: string, owner: string): Promise<boolean> => {
    const recordId = record[`${object} ${owner}`]!;
    const lands = async (write: (note: string) => Promise<unknown>) => {
      const note = `n${++mark}`;
      await write(note);
      return (await stored(object, recordId)).note === note;
    };
    const context = await contextOf(person);
    const doors = {
      byId: await lands((note) => call(person, 'PATCH', `/data/${object}/${recordId}`, { note })),
      updateMany: await lands((note) => call(person, 'POST', `/data/${object}/updateMany`, { records: [{ id: recordId, data: { note } }] })),
      batch: await lands((note) => call(person, 'POST', `/data/${object}/batch`, { operation: 'update', records: [{ id: recordId, data: { note } }], options: {} })),
      crossObject: await lands((note) => call(person, 'POST', '/batch', { operations: [{ object, action: 'update', id: recordId, data: { note } }] })),
      import: await lands((note) => call(person, 'POST', `/data/${object}/import`, { format: 'json', writeMode: 'update', matchFields: ['id'], rows: [{ id: recordId, note }] })),
      // The write by predicate has no HTTP door: the engine, with the request's own context.
      predicate: await lands((note) => ql.update(object, { note }, { where: { name: `needle ${owner}` }, multi: true, context }).catch(() => null)),
      explain: (await call(person, 'POST', '/security/explain', { object, operation: 'update', recordId })).json?.record?.visible === true,
    };
    const [answer] = [...new Set(Object.values(doors))];
    expect(new Set(Object.values(doors)).size, `${person} changes ${object} of ${owner}: ${JSON.stringify(doors)}`).toBe(1);
    return answer!;
  };
  const contextOf = async (person: string) => {
    const authz = await resolveAuthzContext({
      ql, headers: {},
      getSession: async () => ({ user: { id: id[person]! }, session: { id: `ses_${person}`, userId: id[person]!, activeOrganizationId: organization } }),
    } as never);
    return assembleExecutionContext({ authz, oauth: undefined, localization: undefined, requestLocale: undefined, accessToken: undefined } as never);
  };
  const whoReads = async (object: string, owner: string) => {
    const who: string[] = [];
    for (const person of PEOPLE) if (await reads(person, object, owner)) who.push(person);
    return who;
  };
  const whoChanges = async (object: string, owner: string) => {
    const who: string[] = [];
    for (const person of PEOPLE) if (await changes(person, object, owner)) who.push(person);
    return who;
  };
  const kind = async (unit: string, value: string) => {
    const res = await stack.apiAs(admin, 'PATCH', `/data/sys_business_unit/${unit}`, { kind: value });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
  };

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline], fallbackPermissionSet: baseline.name,
      }),
      extraPlugins: [anyNumberOfCompanies],
    });
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    organization = (await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId())!;
    const own = { organization_id: organization };
    for (const [unit, parent, is] of [
      ['ocd_group', null, 'division'], ['ocd_east', 'ocd_group', 'company'], ['ocd_south', 'ocd_group', 'division'],
    ] as const) {
      await ql.insert('sys_business_unit', { id: unit, name: unit, kind: is, parent_business_unit_id: parent, active: true, ...own }, SYS);
    }
    for (const person of PEOPLE) {
      token[person] = await stack.signUp(`ocd-${person}@verify.test`);
      id[person] = (await ql.findOne('sys_user', { where: { email: `ocd-${person}@verify.test` }, ...SYS })).id;
      for (const [i, unit] of UNITS[person]!.entries()) {
        await ql.insert('sys_business_unit_member', { user_id: id[person], business_unit_id: unit, is_primary: i === 0, ...own }, SYS);
      }
    }
    for (const object of OBJECTS) await create('ann', object);
  }, 240_000);

  afterAll(async () => { await stack?.stop?.(); });

  it('with one company, "own company" answers what "everyone" answers', async () => {
    for (const object of OBJECTS) expect((await stored(object, record[`${object} ann`]!)).owning_company_id).toBe('ocd_east');
    for (const object of OBJECTS) expect(await whoReads(object, 'ann'), object).toEqual(PEOPLE);
    expect(await whoChanges(CUSTOMER, 'ann')).toEqual(PEOPLE);
    expect(await whoChanges(ORDER, 'ann')).toEqual(PEOPLE);
    expect(await whoChanges(QUOTE, 'ann')).toEqual(['ann']);
    expect(await whoChanges(NOTICE, 'ann')).toEqual(['ann']);
  }, 240_000);

  it('with one company an agent changes what it changes on `private`, not what it changes under "everyone"', async () => {
    await create('ann', BOARD);
    const agentOf = async (person: string) => ({
      ...await contextOf(person), principalKind: 'agent', permissions: [baseline.name], positions: [], permissionSetAddresses: undefined,
      onBehalfOf: { userId: id[person]!, principalKind: 'human' },
    });
    const changed = async (person: string, object: string) => {
      const note = `agent ${++mark}`;
      await ql.update(object, { id: record[`${object} ann`]!, note }, { context: await agentOf(person) }).catch(() => null);
      return (await stored(object, record[`${object} ann`]!)).note === note;
    };
    expect(await changed('amy', BOARD)).toBe(true);
    for (const object of [CUSTOMER, ORDER]) {
      expect(await changed('amy', object), object).toBe(false);
      expect(await changed('ann', object), `${object}, made by the person it acts for`).toBe(true);
    }
  }, 120_000);

  it('⭐ with two, the other company reads a customer and cannot change it, and does not see a quote or an order', async () => {
    await kind('ocd_south', 'company');
    for (const object of OBJECTS) await create('sam', object);
    expect((await stored(CUSTOMER, record[`${CUSTOMER} sam`]!)).owning_company_id).toBe('ocd_south');

    const EAST = ['ann', 'amy', 'both', 'head'];
    const SOUTH = ['sam', 'both', 'head'];
    expect(await whoReads(CUSTOMER, 'ann')).toEqual(PEOPLE);
    expect(await whoChanges(CUSTOMER, 'ann')).toEqual(EAST);
    expect(await whoChanges(CUSTOMER, 'sam')).toEqual(SOUTH);
    expect(await whoReads(QUOTE, 'ann')).toEqual(EAST);
    expect(await whoReads(QUOTE, 'sam')).toEqual(SOUTH);
    expect(await whoChanges(QUOTE, 'ann')).toEqual(['ann']);
    expect(await whoReads(ORDER, 'ann')).toEqual(EAST);
    expect(await whoChanges(ORDER, 'ann')).toEqual(EAST);
    // The values of today are what they were.
    expect(await whoReads(NOTICE, 'ann')).toEqual(PEOPLE);
    expect(await whoChanges(NOTICE, 'ann')).toEqual(['ann']);
  }, 240_000);

  it('⭐ a colleague may change the record and nothing beyond it: not delete it, not give it away, not share it', async () => {
    for (const object of [CUSTOMER, ORDER]) {
      const recordId = record[`${object} ann`]!;
      expect((await call('amy', 'DELETE', `/data/${object}/${recordId}`)).status).toBe(403);
      expect((await call('amy', 'PATCH', `/data/${object}/${recordId}`, { owner_id: id.amy })).status).toBe(403);
      expect((await call('amy', 'POST', `/data/${object}/${recordId}/shares`, { recipientType: 'user', recipientId: id.free, accessLevel: 'edit' })).status).toBe(403);
      expect((await stored(object, recordId)).owner_id).toBe(id.ann);
    }
    // Its owner shares it, and the share reaches a person of the other company beside the default.
    const quote = record[`${QUOTE} ann`]!;
    const shared = await call('ann', 'POST', `/data/${QUOTE}/${quote}/shares`, { recipientType: 'user', recipientId: id.sam, accessLevel: 'edit' });
    expect(shared.status, shared.text).toBeLessThan(300);
    expect(await reads('sam', QUOTE, 'ann')).toBe(true);
    expect(await changes('sam', QUOTE, 'ann')).toBe(true);
  }, 120_000);

  it('⭐ a colleague does not become the owner of a record nobody owns; a person it is shared with for editing does', async () => {
    for (const object of [CUSTOMER, ORDER]) {
      const recordId = record[`${object} ann`]!;
      const owner = async () => (await stored(object, recordId)).owner_id ?? null;
      const claimSaid = async () => (await call('amy', 'POST', '/security/explain', { object, operation: 'transfer', recordId })).text;
      await ql.getDriverForObject(object).update(object, recordId, { owner_id: null });
      expect(await owner()).toBeNull();
      expect((await call('amy', 'PATCH', `/data/${object}/${recordId}`, { note: 'still theirs to change' })).status).toBe(200);

      const claim = await call('amy', 'PATCH', `/data/${object}/${recordId}`, { owner_id: id.amy });
      expect(claim.status, claim.text).toBe(403);
      await expect(ql.update(object, { owner_id: id.amy }, { where: { name: 'needle ann' }, multi: true, context: await contextOf('amy') })).rejects.toThrow();
      expect(await owner()).toBeNull();
      expect(await claimSaid()).toContain('not a claim: the sharing model does not positively admit');

      // CONTROL: an edit share is a right of the person's own, and it admits the claim.
      await ql.insert('sys_record_share', {
        object_name: object, record_id: recordId, recipient_type: 'user', recipient_id: id.amy, access_level: 'edit', source: 'manual', organization_id: organization,
      }, SYS);
      expect(await claimSaid()).toContain('a claim: the record is unowned and the sharing model admits');
      expect((await call('amy', 'PATCH', `/data/${object}/${recordId}`, { owner_id: id.amy })).status).toBe(200);
      expect(await owner()).toBe(id.amy);
      await ql.delete('sys_record_share', { where: { object_name: object, record_id: recordId, recipient_id: id.amy }, multi: true, ...SYS });
      await ql.getDriverForObject(object).update(object, recordId, { owner_id: id.ann });
    }
  }, 120_000);

  it('a record of the group\'s top reaches every company, one of no company reaches its owner', async () => {
    await create('head', ORDER);
    // The head is in no company, so the record names none until it is marked with the group itself.
    expect(await whoReads(ORDER, 'head')).toEqual(['head']);
    await ql.getDriverForObject(ORDER).update(ORDER, record[`${ORDER} head`]!, { owning_company_id: 'ocd_group' });
    expect(await whoReads(ORDER, 'head')).toEqual(['ann', 'amy', 'sam', 'both', 'head']);
    await create('free', ORDER);
    expect((await stored(ORDER, record[`${ORDER} free`]!)).owning_company_id ?? null).toBeNull();
    expect(await whoReads(ORDER, 'free')).toEqual(['free']);
    expect(await whoChanges(ORDER, 'free')).toEqual(['free']);
  }, 180_000);

  it('the next request follows the units: back to one company, and "own company" is everyone again', async () => {
    await kind('ocd_south', 'division');
    expect(await reads('sam', ORDER, 'ann')).toBe(true);
    expect(await changes('free', CUSTOMER, 'ann')).toBe(true);
    await kind('ocd_south', 'company');
    expect(await reads('sam', ORDER, 'ann')).toBe(false);
    expect(await changes('free', CUSTOMER, 'ann')).toBe(false);
  }, 120_000);

  it('an object whose records name no company is not saved with one of the values', async () => {
    const save = (more: Record<string, unknown>) => stack.apiAs(admin, 'PUT', '/meta/object/ocd_region', {
      name: 'ocd_region', label: 'Region', fields: { name: { type: 'text', label: 'Name' } }, ...more,
    });
    const refused = await save({ ownership: 'org', sharingModel: 'company_read' });
    const text = await refused.text();
    expect(refused.status, text).toBeGreaterThanOrEqual(400);
    expect(refused.status, text).toBeLessThan(500);
    expect(text).toContain("writes no company on this object's records");
    // CONTROL: with a user owner this is not what stops it (there is no writable package here).
    expect(await (await save({ sharingModel: 'company_read' })).text()).not.toContain('writes no company');
  }, 60_000);
});
