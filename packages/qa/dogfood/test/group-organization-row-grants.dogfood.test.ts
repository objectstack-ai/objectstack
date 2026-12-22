// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D4] Under the `group` posture a row is judged by the grants held in
 * the row's own organization, whichever organization is the active one.
 *
 * `group-organization-role-bound.dogfood.test.ts` holds the refusals over the
 * record doors. This file holds the rest of the rule on one booted showcase:
 * what a grant DOES reach from another active organization, the fields a grant
 * withholds, writes that name several rows, rows that land in or move to
 * another organization, record shares, and grants that ended.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { resolveUserSecurityContext } from '@objectstack/core';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true };
const PASSWORD = 'RowGrants!Pass123';
/** The seeded administrator, declared the deployment's operator. */
const OPERATOR = 'admin@objectos.ai';

const CONTACT = 'showcase_contact';
/** Private: every member may read the object, and only the rows owned by or shared with them. */
const NOTE = 'showcase_private_note';
const PROJECT = 'showcase_project';
const ACCOUNT = 'showcase_account';

interface Person { userId: string; token: string }

const rowsOf = (r: any): any[] =>
  Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : Array.isArray(r?.data?.records) ? r.data.records : [];
const recordOf = (r: any): any => r?.record ?? r?.data?.record ?? r?.data ?? r;

const answerOf = (status: number): string =>
  status === 403 || status === 404 ? 'refused' : status >= 200 && status < 300 ? 'served' : `status ${status}`;

describe('[ADR-0105 D4] a row is judged by the grants held in its own organization — posture `group`', () => {
  let stack: VerifyStack;
  let ql: any;
  const before: Record<string, string | undefined> = {};
  let home: string;
  let second: string;
  let operatorId: string;
  let serial = 0;

  const find = async (object: string, where: Record<string, unknown>): Promise<any[]> =>
    rowsOf(await ql.find(object, { where, limit: 50 }, { context: SYS }));

  /** A new person with a membership role in each organization. */
  const person = async (roles: { home: string; second: string }): Promise<Person> => {
    const email = `row-grants.${++serial}@example.com`;
    const token = await stack.signUp(email, PASSWORD, `Row grants ${serial}`);
    const userId = String((await find('sys_user', { email }))[0].id);
    await ql.insert('sys_member', { user_id: userId, organization_id: home, role: roles.home }, { context: SYS });
    await ql.insert('sys_member', { user_id: userId, organization_id: second, role: roles.second }, { context: SYS });
    return { userId, token };
  };
  const activate = async (who: Person, organizationId: string): Promise<void> => {
    const res = await stack.apiAs(who.token, 'POST', '/auth/organization/set-active', { organizationId });
    expect(res.status, `organization/set-active: ${await res.clone().text()}`).toBe(200);
  };
  const grant = async (who: Person, permissionSet: string, organizationId: string): Promise<string> =>
    String((await ql.insert('sys_user_permission_set', {
      user_id: who.userId, organization_id: organizationId, permission_set: permissionSet,
    }, { context: SYS })).id);
  const contact = async (organizationId: string, ownerId = operatorId): Promise<string> => {
    const name = `contact ${++serial}`;
    const row = await ql.insert(CONTACT, { name, email: 'row@example.com', organization_id: organizationId, owner_id: ownerId }, { context: SYS });
    return String(row.id);
  };
  const project = async (organizationId: string): Promise<string> => {
    const account = await ql.insert(ACCOUNT, { name: `account ${++serial}`, organization_id: organizationId, owner_id: operatorId }, { context: SYS });
    const row = await ql.insert(PROJECT, {
      name: `project ${serial}`, account: account.id, budget: 4321, organization_id: organizationId, owner_id: operatorId,
    }, { context: SYS });
    return String(row.id);
  };
  const get = async (who: Person, object: string, id: string) => {
    const res = await stack.apiAs(who.token, 'GET', `/data/${object}/${id}`);
    return { answer: answerOf(res.status), record: recordOf(await res.json().catch(() => null)) };
  };
  const listed = async (who: Person, object: string): Promise<any[]> =>
    rowsOf(await (await stack.apiAs(who.token, 'GET', `/data/${object}?limit=200`)).json());

  beforeAll(async () => {
    for (const key of ['OS_TENANCY_POSTURE', 'OS_PLATFORM_OWNER_EMAIL']) before[key] = process.env[key];
    process.env.OS_TENANCY_POSTURE = 'group';
    process.env.OS_PLATFORM_OWNER_EMAIL = OPERATOR;
    stack = await bootShowcase({ multiTenant: 'posture-only' });
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    const operator = await stack.signIn();
    operatorId = String((await find('sys_user', { email: OPERATOR }))[0].id);
    await ql.update('sys_user', { id: operatorId, email_verified: true }, { context: SYS });
    const create = async (slug: string): Promise<string> => {
      const res = await stack.apiAs(operator, 'POST', '/auth/organization/create', { name: slug, slug });
      expect(res.status, await res.clone().text()).toBe(200);
      return String(((await res.json()) as { id: string }).id);
    };
    home = await create('row-grants-home');
    second = await create('row-grants-second');
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('an administrator of both organizations administers the rows of both, whichever is active', async () => {
    const who = await person({ home: 'admin', second: 'admin' });
    for (const active of [home, second]) {
      await activate(who, active);
      for (const organizationId of [home, second]) {
        const id = await contact(organizationId);
        const update = await stack.apiAs(who.token, 'PATCH', `/data/${CONTACT}/${id}`, { name: 'changed' });
        const remove = await stack.apiAs(who.token, 'DELETE', `/data/${CONTACT}/${id}`);
        expect({ update: answerOf(update.status), remove: answerOf(remove.status) }).toEqual({ update: 'served', remove: 'served' });
      }
    }
  });

  it('a permission set granted in one organization serves its rows from the other active organization, and no other rows', async () => {
    const who = await person({ home: 'member', second: 'member' });
    await grant(who, 'showcase_manager', second);
    await activate(who, home);
    const [there, here] = [await contact(second), await contact(home)];
    const ids = (await listed(who, CONTACT)).map((r) => String(r.id));
    expect({ there: (await get(who, CONTACT, there)).answer, here: (await get(who, CONTACT, here)).answer, listsThere: ids.includes(there), listsHere: ids.includes(here) })
      .toEqual({ there: 'served', here: 'refused', listsThere: true, listsHere: false });
  });

  it.each(['expired', 'withdrawn'] as const)('a grant that was %s in one organization serves nothing there from the other active organization', async (ended) => {
    const who = await person({ home: 'member', second: 'member' });
    const grantId = await grant(who, 'showcase_manager', second);
    await activate(who, home);
    const id = await contact(second);
    expect((await get(who, CONTACT, id)).answer, 'CONTROL: the grant serves the row while it holds').toBe('served');
    if (ended === 'expired') {
      await ql.update('sys_user_permission_set', { id: grantId, valid_until: '2001-01-01T00:00:00.000Z' }, { context: SYS });
    } else {
      await ql.delete('sys_user_permission_set', { where: { id: grantId }, context: SYS });
    }
    expect((await get(who, CONTACT, id)).answer).toBe('refused');
  });

  it('an administrator of one organization grants themselves nothing in the other', async () => {
    const who = await person({ home: 'member', second: 'admin' });
    await activate(who, second);
    const res = await stack.apiAs(who.token, 'POST', '/data/sys_user_permission_set', {
      user_id: who.userId, organization_id: home, permission_set: 'showcase_manager',
    });
    const held = await find('sys_user_permission_set', { user_id: who.userId, permission_set: 'showcase_manager' });
    expect({ answer: answerOf(res.status), held: held.length }).toEqual({ answer: 'refused', held: 0 });
  });

  describe('fields', () => {
    /** Withholds the budget of a project from its holder. */
    const WITHHOLDS_BUDGET = 'showcase_client_liaison';

    it('a field withheld in one organization stays withheld in its rows with the other active, and is served in the other\'s rows', async () => {
      const who = await person({ home: 'member', second: 'member' });
      await grant(who, WITHHOLDS_BUDGET, home);
      await activate(who, second);
      const [here, there] = [await project(home), await project(second)];
      const byId = async (id: string) => (await get(who, PROJECT, id)).record;
      expect(await byId(here), 'CONTROL: the row itself is served').toMatchObject({ id: here });
      expect(await byId(here)).not.toHaveProperty('budget');
      expect(await byId(there)).toHaveProperty('budget', 4321);
      const rows = await listed(who, PROJECT);
      expect(rows.find((r) => String(r.id) === here)).not.toHaveProperty('budget');
      expect(rows.find((r) => String(r.id) === there)).toHaveProperty('budget', 4321);
    });

    it('a query naming a field one organization withholds is refused, not answered from the other\'s rows', async () => {
      const who = await person({ home: 'member', second: 'member' });
      await grant(who, WITHHOLDS_BUDGET, home);
      await activate(who, second);
      await project(home);
      const filter = encodeURIComponent(JSON.stringify({ budget: 4321 }));
      const res = await stack.apiAs(who.token, 'GET', `/data/${PROJECT}?filter=${filter}`);
      expect(res.status, await res.clone().text()).toBe(403);
    });

    it('a field that is read-only in one organization is refused in its rows with the other active', async () => {
      const who = await person({ home: 'member', second: 'admin' });
      await grant(who, 'showcase_contributor', home);
      await activate(who, second);
      const [here, there] = [await project(home), await project(second)];
      const write = async (id: string) =>
        answerOf((await stack.apiAs(who.token, 'PATCH', `/data/${PROJECT}/${id}`, { budget: 1 })).status);
      expect({ here: await write(here), there: await write(there) }).toEqual({ here: 'refused', there: 'served' });
      expect((await find(PROJECT, { id: here }))[0].budget).toBe(4321);
    });
  });

  describe('rows that land in another organization', () => {
    const row = (name: string, organizationId: string) => ({ name, email: 'row@example.com', organization_id: organizationId });
    const contextOf = (who: Person, tenantId: string) => resolveUserSecurityContext(ql, who.userId, { tenantId });

    it('an insert is judged where the row lands', async () => {
      const who = await person({ home: 'member', second: 'admin' });
      await activate(who, second);
      const create = async (organizationId: string) =>
        answerOf((await stack.apiAs(who.token, 'POST', `/data/${CONTACT}`, row(`lands ${++serial}`, organizationId))).status);
      expect({ home: await create(home), second: await create(second) }).toEqual({ home: 'refused', second: 'served' });
      await activate(who, home);
      expect({ home: await create(home), second: await create(second) }).toEqual({ home: 'refused', second: 'served' });
    });

    it('a batch insert over both organizations stores nothing when one row is refused, and every row when none is', async () => {
      const one = await person({ home: 'member', second: 'admin' });
      const both = await person({ home: 'admin', second: 'admin' });
      const insertBoth = async (who: Person, tag: string) => {
        const context = await contextOf(who, second);
        await ql.insert(CONTACT, [row(tag, second), row(tag, home)], { context }).catch((e: any) => e);
        return (await find(CONTACT, { name: tag })).map((r) => r.organization_id).sort();
      };
      expect(await insertBoth(one, `batch ${++serial}`)).toEqual([]);
      expect(await insertBoth(both, `batch ${++serial}`)).toEqual([home, second].sort());
    });

    it('a row is not moved into an organization where the caller may not create it', async () => {
      const who = await person({ home: 'member', second: 'admin' });
      const context = await contextOf(who, second);
      const id = await contact(second);
      await ql.update(CONTACT, { id, organization_id: home }, { context }).catch(() => undefined);
      await ql.update(CONTACT, { organization_id: home }, { where: { id: { $in: [id] } }, multi: true, context }).catch(() => undefined);
      expect((await find(CONTACT, { id }))[0].organization_id).toBe(second);
    });
  });

  it('a write that selects its rows by a filter changes only rows the caller may change where they are', async () => {
    const who = await person({ home: 'member', second: 'admin' });
    const context = await resolveUserSecurityContext(ql, who.userId, { tenantId: second });
    const own = await contact(home, who.userId);
    const [here, there] = [await contact(home), await contact(second)];
    const ids = { $in: [own, here, there] };
    await ql.update(CONTACT, { email: 'changed@example.com' }, { where: { id: ids }, multi: true, context }).catch((e: any) => e);
    const emailOf = async (id: string) => (await find(CONTACT, { id }))[0].email;
    expect({ here: await emailOf(here), there: await emailOf(there) }).toEqual({ here: 'row@example.com', there: 'changed@example.com' });
    await ql.delete(CONTACT, { where: { id: ids }, multi: true, context }).catch((e: any) => e);
    expect({ here: (await find(CONTACT, { id: here })).length, there: (await find(CONTACT, { id: there })).length }).toEqual({ here: 1, there: 0 });
  });

  describe('record shares', () => {
    const share = (who: Person, object: string, id: string) => ql.insert('sys_record_share', {
      object_name: object, record_id: id, recipient_type: 'user', recipient_id: who.userId,
      access_level: 'read', source: 'manual', organization_id: home, granted_by: operatorId,
    }, { context: SYS });
    const note = async (title: string): Promise<string> =>
      String((await ql.insert(NOTE, { title, organization_id: home, owner_id: operatorId }, { context: { ...SYS, tenantId: home } })).id);

    it('a record shared with a member is served with the other organization active, and no other record is', async () => {
      const who = await person({ home: 'member', second: 'member' });
      await activate(who, second);
      const [shared, other] = [await note(`note ${++serial}`), await note(`note ${++serial}`)];
      const before = (await get(who, NOTE, shared)).answer;
      await share(who, NOTE, shared);
      expect({ before, shared: (await get(who, NOTE, shared)).answer, other: (await get(who, NOTE, other)).answer })
        .toEqual({ before: 'refused', shared: 'served', other: 'refused' });
    });

    it('a sharing rule opens the records it matches in its own organization, whichever organization is active', async () => {
      const [mine, theirs] = [await person({ home: 'member', second: 'member' }), await person({ home: 'member', second: 'member' })];
      const title = `ruled ${++serial}`;
      const rule = (organizationId: string, who: Person) => ql.insert('sys_sharing_rule', {
        organization_id: organizationId, name: `row_grants_${++serial}`, label: 'Row grants', object_name: NOTE,
        criteria_json: JSON.stringify({ title }), recipient_type: 'user', recipient_id: who.userId,
        access_level: 'read', active: true, managed_by: 'admin', customized: false,
      }, { context: { ...SYS, tenantId: organizationId } });
      await rule(home, mine);
      await rule(second, theirs);
      const [matched, unmatched] = [await note(title), await note(`note ${++serial}`)];
      for (const who of [mine, theirs]) await activate(who, second);
      const seen = async (who: Person) => [(await get(who, NOTE, matched)).answer, (await get(who, NOTE, unmatched)).answer];
      expect({ mine: await seen(mine), theirs: await seen(theirs) })
        .toEqual({ mine: ['served', 'refused'], theirs: ['refused', 'refused'] });
    });

    it('an administrator of one organization manages no share of the other\'s record', async () => {
      const who = await person({ home: 'member', second: 'admin' });
      await activate(who, second);
      const colleague = await person({ home: 'member', second: 'member' });
      const manage = async (id: string) => answerOf((await stack.apiAs(who.token, 'POST', `/data/${CONTACT}/${id}/shares`, {
        recipientType: 'user', recipientId: colleague.userId, accessLevel: 'read',
      })).status);
      const [here, there] = [await contact(home), await contact(second)];
      expect({ here: await manage(here), there: await manage(there) }).toEqual({ here: 'refused', there: 'served' });
    });

    it('the list of record shares shows an administrator the organization they administer', async () => {
      const who = await person({ home: 'member', second: 'admin' });
      await activate(who, second);
      const colleague = await person({ home: 'member', second: 'member' });
      const id = await contact(home);
      await share(colleague, CONTACT, id);
      expect((await listed(who, 'sys_record_share')).filter((r) => r.record_id === id)).toEqual([]);
    });
  });
});
