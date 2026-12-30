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

/** The baseline and the transfer grant, and one who may change every record. Given in the test that needs them. */
const right = (name: string, more: Record<string, boolean>) => PermissionSetSchema.parse({
  name, label: name, objects: Object.fromEntries([CUSTOMER, ORDER, BOARD].map((object) => [object, { allowRead: true, allowEdit: true, allowTransfer: true, ...more }])),
});
const TRANSFER = right('ocd_transfer', {});
/** The same grant for one who does not read the owner. */
const OWNER_HIDDEN = PermissionSetSchema.parse({ ...right('ocd_owner_hidden', {}), fields: { [`${CUSTOMER}.owner_id`]: { readable: false, editable: true } } });
const MODIFY_ALL = right('ocd_modify_all', { modifyAllRecords: true });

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

  /** Who a change of the default of `object` moves, as the preview before the save answers it: `lost` and `gained` per person. */
  const preview = async (object: string, sharingModel: string) => {
    const res = await stack.apiAs(admin, 'POST', '/security/access-impact', { sharingModel: { object, sharingModel }, limit: 200 });
    const text = await res.text();
    expect(res.status, text).toBe(200);
    const said = JSON.parse(text).data as { people: Array<{ userId: string; lost: any; gained: any }> };
    return Object.fromEntries(PEOPLE.map((person) => {
      const answer = said.people.find((one) => one.userId === id[person]);
      const line = (side: any) => side?.records.map((r: any) => `${r.from}>${r.to}`).join() || null;
      return [person, { lost: line(answer?.lost), gained: line(answer?.gained) }];
    }));
  };

  beforeAll(async () => {
    stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline, TRANSFER, OWNER_HIDDEN, MODIFY_ALL], fallbackPermissionSet: baseline.name,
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
    // So the preview says "everyone" of it, to every person the same.
    for (const line of Object.values(await preview(ORDER, 'private'))) expect(line).toEqual({ lost: 'public>private', gained: null });
    for (const line of Object.values(await preview(QUOTE, 'public_read'))) expect(line).toEqual({ lost: null, gained: null });
  }, 240_000);

  // [#46791] It changed only what it changes on `private` until a person's agent followed the person.
  it('with one company an agent acting for a person changes what that person changes: every record, as under "everyone"', async () => {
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
      expect(await changed('amy', object), object).toBe(true);
      expect(await changed('ann', object), `${object}, made by the person it acts for`).toBe(true);
    }
    // Where only the owner edits, a colleague's agent is refused as the colleague is.
    for (const object of [QUOTE, NOTICE]) {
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

  it('⭐ the preview says of each person what the doors above answer them', async () => {
    const IN_A_COMPANY = ['ann', 'amy', 'sam', 'both', 'head'];
    const each = (inCompany: object, free: object) => ({ ...Object.fromEntries(IN_A_COMPANY.map((person) => [person, inCompany])), free });
    const none = { lost: null, gained: null };
    expect(await preview(CUSTOMER, 'public_read')).toEqual(each({ lost: 'read_company_write>read', gained: null }, none));
    expect(await preview(QUOTE, 'private')).toEqual(each({ lost: 'company_read>private', gained: null }, none));
    expect(await preview(QUOTE, 'public_read')).toEqual(each({ lost: null, gained: 'company_read>read' }, { lost: null, gained: 'private>read' }));
    // Fewer read and more change: one line on both sides, and for one in no company only the loss.
    expect(await preview(NOTICE, 'company_read_write')).toEqual(each(
      { lost: 'read>company_read_write', gained: 'read>company_read_write' }, { lost: 'read>private', gained: null },
    ));
    // Nothing was saved: the default is what it was.
    expect(await reads('free', NOTICE, 'ann')).toBe(true);
  }, 120_000);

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

  it('⭐ the transfer grant beside "own company" gives a colleague no change of owner, queue or company', async () => {
    for (const person of ['ann', 'amy', 'sam']) await ql.insert('sys_user_permission_set', { user_id: id[person], permission_set: TRANSFER.name }, SYS);
    await ql.insert('sys_user_permission_set', { user_id: id.free, permission_set: MODIFY_ALL.name }, SYS);
    await ql.insert('sys_queue', { name: 'ocd_triage', label: 'Triage', organization_id: organization }, SYS);
    const put = (object: string, more: Record<string, unknown>) =>
      ql.getDriverForObject(object).update(object, record[`${object} ann`]!, { owner_id: id.ann, owning_company_id: 'ocd_east', ...more });
    const ownerOf = async (object: string, recordId = record[`${object} ann`]!) => (await stored(object, recordId)).owner_id ?? null;
    /** Every door that can change the owner, and explain: what is stored afterwards is what is judged. */
    const givesAway = async (person: string, object: string, to = id.both!): Promise<boolean> => {
      const recordId = record[`${object} ann`]!;
      const context = await contextOf(person);
      const lands = async (write: () => Promise<unknown>) => {
        await put(object, {});
        await write();
        return (await ownerOf(object)) === to;
      };
      const owner_id = to;
      const doors = {
        byId: await lands(() => call(person, 'PATCH', `/data/${object}/${recordId}`, { owner_id })),
        updateMany: await lands(() => call(person, 'POST', `/data/${object}/updateMany`, { records: [{ id: recordId, data: { owner_id } }] })),
        batch: await lands(() => call(person, 'POST', `/data/${object}/batch`, { operation: 'update', records: [{ id: recordId, data: { owner_id } }], options: {} })),
        crossObject: await lands(() => call(person, 'POST', '/batch', { operations: [{ object, action: 'update', id: recordId, data: { owner_id } }] })),
        import: await lands(() => call(person, 'POST', `/data/${object}/import`, { format: 'json', writeMode: 'update', matchFields: ['id'], rows: [{ id: recordId, owner_id }] })),
        predicate: await lands(() => ql.update(object, { owner_id }, { where: { name: 'needle ann' }, multi: true, context }).catch(() => null)),
      };
      await put(object, {});
      const explain = (await call(person, 'POST', '/security/explain', { object, operation: 'transfer', recordId })).json?.record?.visible === true;
      const answers = new Set([...Object.values(doors), explain]);
      expect(answers.size, `${person} gives ${object} away: ${JSON.stringify({ ...doors, explain })}`).toBe(1);
      return explain;
    };

    for (const object of [CUSTOMER, ORDER]) {
      expect(await givesAway('amy', object), `${object}, by a colleague`).toBe(false);
      expect(await givesAway('ann', object), `${object}, by its owner`).toBe(true);
      expect(await givesAway('free', object), `${object}, by one who may change every record`).toBe(true);
      const recordId = record[`${object} ann`]!;
      const refused = await call('amy', 'PATCH', `/data/${object}/${recordId}`, { owner_id: id.amy });
      expect([refused.status, await ownerOf(object)], refused.text).toEqual([403, id.ann]);

      // An edit share is a right of the person's own, and with it the grant works as it does today.
      await ql.insert('sys_record_share', {
        object_name: object, record_id: recordId, recipient_type: 'user', recipient_id: id.amy, access_level: 'edit', source: 'manual', organization_id: organization,
      }, SYS);
      expect(await givesAway('amy', object), `${object}, by a colleague it is shared with for editing`).toBe(true);
      await ql.delete('sys_record_share', { where: { object_name: object, record_id: recordId, recipient_id: id.amy }, multi: true, ...SYS });

      // Another company asks for the same grant, and is refused the same way. A move needs both companies to be the
      // person's (#46272), so here both belong to South as well: what stops the colleague is that own company opens no move.
      const move = async (person: string) => {
        const answer = await call(person, 'POST', `/data/${object}/move-company`, { ids: [recordId], companyId: 'ocd_south' });
        return [answer.json?.updated, answer.json?.failures?.[0]?.code, (await stored(object, recordId)).owning_company_id];
      };
      const also = await Promise.all(['amy', 'ann'].map((person) =>
        ql.insert('sys_business_unit_member', { user_id: id[person], business_unit_id: 'ocd_south', is_primary: false, organization_id: organization }, SYS)));
      expect(await move('amy')).toEqual([0, 'PERMISSION_DENIED', 'ocd_east']);
      expect(await move('ann')).toEqual([1, undefined, 'ocd_south']);
      for (const member of also) await ql.delete('sys_business_unit_member', { where: { id: member.id }, ...SYS });
      await put(object, {});
      // And so does a queue, at the endpoint that changes the owner and in a plain update.
      const enqueue = async (person: string, path: string, method: string) => {
        const answer = await call(person, method, `/data/${object}/${recordId}${path}`, { queue: 'ocd_triage' });
        const queue = (await stored(object, recordId)).queue ?? null;
        await put(object, { queue: null });
        return [answer.status, queue];
      };
      for (const [method, path] of [['POST', '/change-owner'], ['PATCH', '']] as const) {
        expect(await enqueue('amy', path, method), `${method} ${path}`).toEqual([403, null]);
        expect(await enqueue('ann', path, method), `${method} ${path}`).toEqual([200, 'ocd_triage']);
      }
    }

    // The unchanged owner sent back with a form is no change; beside a changed one, each record is judged on its own.
    const mine = record[`${CUSTOMER} ann`]!;
    const saved = await call('amy', 'PATCH', `/data/${CUSTOMER}/${mine}`, { owner_id: id.ann, note: 'form' });
    expect([saved.status, (await stored(CUSTOMER, mine)).note], saved.text).toEqual([200, 'form']);
    const second = await ql.insert(CUSTOMER, { name: 'needle second', owner_id: id.both, owning_company_id: 'ocd_east' }, SYS);
    const rowsOf = (note: string) => [{ id: mine, owner_id: id.ann, note }, { id: second.id, owner_id: id.ann, note }];
    for (const [door, send] of [
      ['updateMany', (note: string) => call('amy', 'POST', `/data/${CUSTOMER}/updateMany`, { records: rowsOf(note).map(({ id: rowId, ...data }) => ({ id: rowId, data })), options: { atomic: false } })],
      ['import', (note: string) => call('amy', 'POST', `/data/${CUSTOMER}/import`, { format: 'json', writeMode: 'update', matchFields: ['id'], rows: rowsOf(note) })],
    ] as const) {
      const note = `mixed ${door}`;
      const answer = await send(note);
      expect((await stored(CUSTOMER, mine)).note, `${door}: ${answer.text}`).toBe(note);
      expect([await ownerOf(CUSTOMER, second.id), (await stored(CUSTOMER, second.id)).note === note], door).toEqual([id.both, false]);
    }
    // By condition over records of several owners the value is one owner's only: a change for the rest.
    await ql.update(CUSTOMER, { owner_id: id.ann, note: 'by condition' }, { where: { id: { $in: [mine, second.id] } }, multi: true, context: await contextOf('amy') }).catch(() => null);
    expect(await ownerOf(CUSTOMER, second.id)).toBe(id.both);

    // A record nobody owns, sent back with an empty owner.
    await put(CUSTOMER, { owner_id: null });
    const empty = await call('amy', 'PATCH', `/data/${CUSTOMER}/${mine}`, { owner_id: null, note: 'unowned' });
    expect([empty.status, (await stored(CUSTOMER, mine)).note, await ownerOf(CUSTOMER)], empty.text).toEqual([200, 'unowned', null]);
    await put(CUSTOMER, {});

    // What is sent back unchanged is the plain id, as at the owner step: nothing else is taken for it, and nothing else is stored.
    await ql.insert('sys_user_permission_set', { user_id: id.head, permission_set: OWNER_HIDDEN.name }, SYS);
    const sends = async (person: string, held: string | null, owner_id: unknown, door: string) => {
      const note = `form ${++mark}`;
      await put(CUSTOMER, { owner_id: held });
      const path = `/data/${CUSTOMER}`;
      const answer = door === 'byId' ? await call(person, 'PATCH', `${path}/${mine}`, { owner_id, note })
        : door === 'updateMany' ? await call(person, 'POST', `${path}/updateMany`, { records: [{ id: mine, data: { owner_id, note } }] })
          : door === 'batch' ? await call(person, 'POST', `${path}/batch`, { operation: 'update', records: [{ id: mine, data: { owner_id, note } }], options: {} })
            : await call(person, 'POST', `${path}/import`, { format: 'json', writeMode: 'update', matchFields: ['id'], rows: [{ id: mine, owner_id, note }] });
      const after = await stored(CUSTOMER, mine);
      const said = `${person} sends ${JSON.stringify(owner_id)} for ${held ? 'ann' : 'nobody'} by ${door}: ${answer.text}`;
      expect(answer.status, said).toBeLessThan(500);
      expect(after.owner_id ?? null, said).toBe(held);
      return after.note === note;
    };
    for (const door of ['byId', 'updateMany', 'batch', 'import']) {
      expect(await sends('amy', id.ann!, id.ann, door), `CONTROL: the plain id, by ${door}`).toBe(true);
      expect(await sends('amy', id.ann!, id.both, door), `another id, by ${door}`).toBe(false);
      expect(await sends('head', id.ann!, id.ann, door), `an owner they do not read, by ${door}`).toBe(false);
      if (door === 'import') {
        // An import reads cells: an empty one is left out, and a list of one id is that id. The owner stays, which `sends` judges.
        for (const owner of [null, '', [id.ann]]) await sends('amy', id.ann!, owner, door);
        for (const owner of [null, '']) await sends('head', id.ann!, owner, door);
        continue;
      }
      for (const owner of [null, '', ` ${id.ann}`]) expect(await sends('amy', id.ann!, owner, door), `${JSON.stringify(owner)} by ${door}`).toBe(false);
      for (const owner of [null, '']) expect(await sends('head', id.ann!, owner, door), `an owner they do not read, ${JSON.stringify(owner)} by ${door}`).toBe(false);
      for (const owner of [[id.ann], [[id.ann]], [], { toString: 'x' }]) expect(await sends('amy', id.ann!, owner, door), `${JSON.stringify(owner)} by ${door}`).toBe(false);
      expect(await sends('amy', null, [], door), `an empty list for an unowned record, by ${door}`).toBe(false);
    }
    await put(CUSTOMER, {});

    // CONTROL: with one company it answers as under "everyone" for both, for one who holds the grant and one who does not.
    await kind('ocd_south', 'division');
    for (const object of [BOARD, CUSTOMER, ORDER]) {
      expect(await givesAway('sam', object), `${object}, with one company`).toBe(true);
      expect(await givesAway('both', object, id.sam!), `${object}, without the grant`).toBe(false);
    }
    await kind('ocd_south', 'company');
    expect(await givesAway('sam', CUSTOMER)).toBe(false);
  }, 240_000);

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

describe('[#46270] a change of owner on a store that leaves out a column nobody wrote', () => {
  it('an empty owner or queue sent back is no change, another person\'s id is, and so is an owner the caller does not read', async () => {
    const stack = await bootStack(app as unknown as Parameters<typeof bootStack>[0], {
      databaseDriver: 'memory',
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, baseline, TRANSFER, OWNER_HIDDEN], fallbackPermissionSet: baseline.name,
      }),
      extraPlugins: [anyNumberOfCompanies],
    });
    try {
      const ql: any = await stack.kernel.getServiceAsync('objectql');
      const own = { organization_id: await (await stack.kernel.getServiceAsync<{ defaultOrgId(): Promise<string | null> }>('tenancy')).defaultOrgId() };
      const driver = ql.getDriverForObject(CUSTOMER);
      for (const unit of ['ocd_east', 'ocd_south']) await driver.create('sys_business_unit', { id: unit, name: unit, kind: 'company', active: true, ...own });
      for (const user_id of ['ann', 'amy', 'eve']) await driver.create('sys_business_unit_member', { user_id, business_unit_id: 'ocd_east', is_primary: true, ...own });
      await driver.create(CUSTOMER, { id: 'owned', name: 'owned', owner_id: 'ann', owning_company_id: 'ocd_east', ...own });
      await driver.create(CUSTOMER, { id: 'nobody', name: 'nobody', owning_company_id: 'ocd_east', ...own });
      const row = (recordId: string) => driver.findOne(CUSTOMER, { where: { id: recordId } });
      expect([Object.keys(await row('owned')).includes('queue'), Object.keys(await row('nobody')).includes('owner_id')], 'the premise: the columns are left out').toEqual([false, false]);

      // This driver refuses a write that names an organization, as a request of a signed-in person does: the engine is asked without one.
      const GRANT: Record<string, string> = { amy: TRANSFER.name, eve: OWNER_HIDDEN.name };
      let mark = 0;
      const saves = async (person: string, recordId: string, more: Record<string, unknown>) => {
        const [before, note] = [(await row(recordId)).owner_id ?? null, `form ${++mark}`];
        const context = { userId: person, positions: [], permissions: [baseline.name, GRANT[person]!] };
        const refusal = await ql.update(CUSTOMER, { id: recordId, ...more, note }, { context }).then(() => null, (e: any) => (['PERMISSION_DENIED', 'FORBIDDEN'].includes(e.code) ? 'refused' : String(e)));
        const after = await row(recordId);
        expect([refusal, after.owner_id || null], `${person} sends ${JSON.stringify(more)} for ${recordId}`).toEqual([after.note === note ? null : 'refused', before]);
        return after.note === note;
      };
      for (const empty of [null, '']) {
        expect(await saves('amy', 'owned', { queue: empty })).toBe(true);
        expect(await saves('amy', 'owned', { owner_id: 'ann', queue: empty })).toBe(true);
        expect(await saves('amy', 'nobody', { owner_id: empty })).toBe(true);
        expect(await saves('amy', 'owned', { owner_id: empty })).toBe(false);
        expect(await saves('eve', 'owned', { owner_id: empty })).toBe(false);
      }
      for (const recordId of ['owned', 'nobody']) expect(await saves('amy', recordId, { owner_id: 'eve' })).toBe(false);
      expect(await saves('eve', 'owned', { owner_id: 'ann' })).toBe(false);
      expect(await saves('eve', 'owned', {}), 'CONTROL: they may change the rest of it').toBe(true);
    } finally {
      await stack.stop();
    }
  }, 240_000);
});
