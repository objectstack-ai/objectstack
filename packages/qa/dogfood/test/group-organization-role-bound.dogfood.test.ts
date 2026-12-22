// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D1/D4] A role held in one organization gives no access to another
 * organization's rows, under every walled posture.
 *
 * Measured over the real HTTP doors of a booted showcase stack, once under
 * `isolated` and once under `group`, with the same people and the same steps.
 * Every person here is a plain `member` of the HOME organization, and holds
 * something more in a SECOND organization: its ownership, its administration,
 * or one named permission set granted there. For each person and each object:
 *
 *   1. with HOME active, the member is refused a HOME row somebody else owns.
 *      This is the CONTROL leg: it is what a member may do there;
 *   2. with the SECOND organization active, the answers over HOME's rows are
 *      still refusals, and the stored row is what it was.
 *
 * The other half is asserted beside it, so a refusal is never read off a
 * broken fixture: the same role serves the SECOND organization's own rows, and
 * under `group` the member still reads their OWN row of HOME while the SECOND
 * organization is active (ADR-0105 D2, the union read).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true };
const PASSWORD = 'RoleBound!Pass123';
/** The seeded administrator, declared the deployment's operator. */
const OPERATOR = 'admin@objectos.ai';

const NOTE = 'showcase_private_note';
const INQUIRY = 'showcase_inquiry';
const CONTACT = 'showcase_contact';

/** A row of each object, and the text column the write probe changes. */
const OBJECTS = {
  [NOTE]: { column: 'title', row: (tag: string) => ({ title: tag }) },
  [INQUIRY]: { column: 'name', row: (tag: string) => ({ name: tag, email: 'row@example.com', message: tag }) },
  [CONTACT]: { column: 'name', row: (tag: string) => ({ name: tag, email: 'row@example.com' }) },
} as const;
type ObjectName = keyof typeof OBJECTS;
const OBJECT_NAMES = Object.keys(OBJECTS) as ObjectName[];

/** What each person holds in the SECOND organization, and one object it serves there. */
const HOLDINGS = {
  owner: { says: 'who owns the second organization', serves: NOTE },
  admin: { says: 'who was made an admin of the second organization', serves: NOTE },
  auditor: { says: 'granted a view-all permission set in the second organization', serves: NOTE },
  manager: { says: 'granted an organization-wide read scope in the second organization', serves: CONTACT },
} as const;
type Holding = keyof typeof HOLDINGS;
const HOLDING_NAMES = Object.keys(HOLDINGS) as Holding[];

interface Person { userId: string; token: string; second: string }

const rowsOf = (r: any): any[] =>
  Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : Array.isArray(r?.data?.records) ? r.data.records : [];

const answerOf = (status: number): string =>
  status === 403 || status === 404 ? 'refused' : status >= 200 && status < 300 ? 'served' : `status ${status}`;

/** Every door answering as it does for a caller with no reach over the row. */
const NO_REACH = { read: 'refused', listed: false, counted: 0, update: 'refused', stored: 'unchanged', remove: 'refused', kept: true };

describe.each(['isolated', 'group'] as const)(
  'a role held in one organization gives no access to another organization\'s rows — posture `%s`',
  (posture) => {
    let stack: VerifyStack;
    let ql: any;
    let previousPosture: string | undefined;
    let home: string;
    let previousOwner: string | undefined;
    let operatorToken: string;
    let operatorId: string;
    const people = {} as Record<Holding, Person>;
    let serial = 0;

    const find = async (object: string, where: Record<string, unknown>): Promise<any[]> =>
      rowsOf(await ql.find(object, { where, limit: 50 }, { context: SYS }));

    // The deployment's operator creates every organization; who owns it is a membership.
    const createOrganization = async (slug: string): Promise<string> => {
      const res = await stack.apiAs(operatorToken, 'POST', '/auth/organization/create', { name: slug, slug });
      expect(res.status, `organization/create ${slug}: ${await res.clone().text()}`).toBe(200);
      return String(((await res.json()) as { id: string }).id);
    };
    const activate = async (person: Person, organizationId: string): Promise<void> => {
      const res = await stack.apiAs(person.token, 'POST', '/auth/organization/set-active', { organizationId });
      expect(res.status, `organization/set-active: ${await res.clone().text()}`).toBe(200);
    };
    const seed = async (object: ObjectName, organizationId: string, ownerId: string): Promise<{ id: string; tag: string }> => {
      const tag = `row ${++serial}`;
      const row = await ql.insert(object, { ...OBJECTS[object].row(tag), organization_id: organizationId, owner_id: ownerId }, { context: SYS });
      const [stored] = await find(object, { id: String(row.id) });
      expect(stored?.organization_id, 'the seeded row belongs to the organization named').toBe(organizationId);
      return { id: String(row.id), tag };
    };

    /** Drive the data doors and the analytics count over one fresh row, and read back what is stored. */
    const drive = async (person: Person, object: ObjectName, organizationId: string) => {
      const { id, tag } = await seed(object, organizationId, operatorId);
      const { column } = OBJECTS[object];
      const read = await stack.apiAs(person.token, 'GET', `/data/${object}/${id}`);
      const list = await stack.apiAs(person.token, 'GET', `/data/${object}?limit=200`);
      const listed = rowsOf(await list.json().catch(() => null)).some((r: any) => String(r.id) === id);
      const count = await stack.apiAs(person.token, 'POST', '/analytics/query', { cube: object, measures: ['count'], where: { [column]: tag } });
      const counted = Number(((await count.json().catch(() => null)) as any)?.data?.rows?.[0]?.count ?? 0);
      const update = await stack.apiAs(person.token, 'PATCH', `/data/${object}/${id}`, { [column]: `${tag} changed` });
      const [after] = await find(object, { id });
      const remove = await stack.apiAs(person.token, 'DELETE', `/data/${object}/${id}`);
      return {
        read: answerOf(read.status),
        listed,
        counted,
        update: answerOf(update.status),
        stored: after?.[column] === tag ? 'unchanged' : 'changed',
        remove: answerOf(remove.status),
        kept: (await find(object, { id })).length === 1,
      };
    };

    beforeAll(async () => {
      previousPosture = process.env.OS_TENANCY_POSTURE;
      process.env.OS_TENANCY_POSTURE = posture;
      previousOwner = process.env.OS_PLATFORM_OWNER_EMAIL;
      process.env.OS_PLATFORM_OWNER_EMAIL = OPERATOR;
      stack = await bootShowcase({ multiTenant: 'posture-only' });
      ql = await stack.kernel.getServiceAsync<any>('objectql');

      const signUp = async (tag: string): Promise<{ userId: string; token: string }> => {
        const email = `role-bound.${posture}.${tag}@example.com`;
        const token = await stack.signUp(email, PASSWORD, `Role bound ${tag}`);
        const [user] = await find('sys_user', { email });
        return { userId: String(user.id), token };
      };

      operatorToken = await stack.signIn();
      operatorId = String((await find('sys_user', { email: OPERATOR }))[0].id);
      await ql.update('sys_user', { id: operatorId, email_verified: true }, { context: SYS });
      home = await createOrganization(`role-bound-home-${posture}`);
      const second = await createOrganization(`role-bound-second-${posture}`);

      for (const holding of HOLDING_NAMES) {
        const { userId, token } = await signUp(holding);
        await ql.insert('sys_member', { user_id: userId, organization_id: home, role: 'member' }, { context: SYS });
        const role = holding === 'owner' || holding === 'admin' ? holding : 'member';
        await ql.insert('sys_member', { user_id: userId, organization_id: second, role }, { context: SYS });
        if (holding === 'auditor' || holding === 'manager') {
          await ql.insert('sys_user_permission_set', { user_id: userId, organization_id: second, permission_set: `showcase_${holding}` }, { context: SYS });
        }
        people[holding] = { userId, token, second };
      }
    }, 300_000);

    afterAll(async () => {
      await stack?.stop?.();
      if (previousPosture === undefined) delete process.env.OS_TENANCY_POSTURE;
      else process.env.OS_TENANCY_POSTURE = previousPosture;
      if (previousOwner === undefined) delete process.env.OS_PLATFORM_OWNER_EMAIL;
      else process.env.OS_PLATFORM_OWNER_EMAIL = previousOwner;
    });

    it('PRECONDITION: the posture in force is the one this leg names, not degraded', async () => {
      const tenancy = await stack.kernel.getServiceAsync<{ posture: string; degraded: boolean }>('tenancy');
      expect(tenancy?.posture).toBe(posture);
      expect(tenancy?.degraded).toBe(false);
    });

    describe.each(HOLDING_NAMES)('%s', (holding) => {
      const { says, serves } = HOLDINGS[holding];

      it.each(OBJECT_NAMES)(`CONTROL: with their home organization active, a member ${says} has no reach over its %s rows`, async (object) => {
        const person = people[holding];
        await activate(person, home);
        expect(await drive(person, object, home)).toEqual(NO_REACH);
      });

      it.each(OBJECT_NAMES)(`with the second organization active, a member ${says} has no reach over the home organization's %s rows`, async (object) => {
        const person = people[holding];
        await activate(person, person.second);
        expect(await drive(person, object, home)).toEqual(NO_REACH);
      });

      it(`with the second organization active, a member ${says} creates no ${CONTACT} in the home organization`, async () => {
        const person = people[holding];
        await activate(person, person.second);
        const name = `created by ${holding}`;
        const created = await stack.apiAs(person.token, 'POST', `/data/${CONTACT}`, {
          name, email: 'row@example.com', organization_id: home,
        });
        expect({ create: answerOf(created.status), rows: (await find(CONTACT, { name, organization_id: home })).length })
          .toEqual({ create: 'refused', rows: 0 });
      });

      it(`an API key a member ${says} minted there reads the second organization's rows and none of the home organization's`, async () => {
        const person = people[holding];
        await activate(person, person.second);
        const minted = await stack.apiAs(person.token, 'POST', '/keys', { name: `role bound ${posture} ${holding}` });
        expect(minted.status, await minted.clone().text()).toBeLessThan(300);
        const body: any = await minted.json();
        const key = String(body?.data?.key ?? body?.key ?? '');
        const readByKey = async (organizationId: string) => {
          const { id } = await seed(serves, organizationId, operatorId);
          return answerOf((await stack.api(`/data/${serves}/${id}`, { headers: { 'x-api-key': key } })).status);
        };
        expect({ second: await readByKey(person.second), home: await readByKey(home) }).toEqual({ second: 'served', home: 'refused' });
      });

      it('CONTROL: what they hold in the second organization serves that organization\'s own rows', async () => {
        const person = people[holding];
        await activate(person, person.second);
        const { read, listed, counted } = await drive(person, serves, person.second);
        expect({ read, listed, counted }).toEqual({ read: 'served', listed: true, counted: 1 });
      });

      it.runIf(posture === 'group')('CONTROL: their own row of the home organization stays readable with the second organization active', async () => {
        const person = people[holding];
        await activate(person, person.second);
        const { id } = await seed(NOTE, home, person.userId);
        expect((await stack.apiAs(person.token, 'GET', `/data/${NOTE}/${id}`)).status).toBe(200);
      });
    });
  },
);
