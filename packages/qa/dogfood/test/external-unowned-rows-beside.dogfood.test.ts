// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Beside the matrix in `external-unowned-rows.dogfood.test.ts`, on a real boot:
// what else decides an external member's read of a record without an owner
// (ADR-0090 D11), and what the rule leaves alone.
//
//   - a detail follows its master: no line without a row rule on the master,
//     the lines of the rule's masters with one;
//   - a lookup to a record the reader cannot open answers its id and nothing of
//     the record;
//   - an agent acting for an external member reads and writes what the person
//     does, and a flow that runs as the person reads what the person does;
//   - View All, Modify All and the `org` depth open records without an owner as
//     they open records with one, View All for reading only, and a person who
//     was given nothing holds none of them;
//   - the catalogue recipe, and how far a rule on `'*'` reaches;
//   - the access explanation answers what the read answers, and on records
//     with an owner what the edit and the delete answer;
//   - platform tables keep their own scopes: an external member still reads
//     their own rows there, and no one else's.
//
// Fixtures are synthetic. ⚠️ No test title states a value.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { PermissionSetSchema } from '@objectstack/spec/security';
import {
  addPerson, allRecordsSet, DETAIL, everyRowSet, externalUnownedSecurity, externalUnownedStack, LIST_FLOW, MASTER, MODELS, objectName,
  orgDepthSet, ORDER, OWNED, OWNED_BY_MODEL, plainSet, recipeSet, ruleSet, viewAllSet, type Person,
} from './fixtures/external-unowned-rows-fixture.js';

const SYS = { isSystem: true } as const;
type Row = Record<string, any>;
const rowsOf = (body: any): Row[] => body?.records ?? body?.data ?? (Array.isArray(body) ? body : []);

/** What an administrator would hand a portal member for the collaboration tables. */
const feedSet = PermissionSetSchema.parse({
  name: 'eur_feed',
  label: 'Comments, activity and approvals',
  objects: Object.fromEntries(['sys_comment', 'sys_activity', 'sys_approval_request'].map((o) => [o, { allowRead: true }])),
});

const OPEN_WRITES = objectName('public_read_write', 'none');
const PRIVATE = objectName('private', 'none');
const READABLE = objectName('public_read', 'none');
const RECIPE = objectName('public_read', 'org');

describe('what else decides an external member’s read of a record without an owner', () => {
  let stack: VerifyStack;
  let ql: any;
  let security: any;
  const plugin: any = externalUnownedSecurity(feedSet);
  let organization = '';
  const people: Record<string, Person> = {};
  const ids: Record<string, string> = {};

  /** As the system; `global` leaves out the organization, for a table that has none. */
  const insert = async (object: string, data: Row, global = false): Promise<string> =>
    String((await ql.insert(object, { ...(global ? {} : { organization_id: organization }), ...data }, { context: SYS })).id);
  const get = async (who: string, path: string) => {
    const res = await stack.apiAs(people[who].token, 'GET', path);
    return { status: res.status, body: (await res.json()) as any };
  };
  const names = async (object: string, context: unknown) => (await ql.find(object, { context })).map((r: Row) => r.name).sort();
  /** The execution context an agent holds when it acts for a person (ADR-0090 D10). */
  const agentFor = (who: string) => {
    const { audience, posture, tenantId } = people[who].context;
    const userId = people[who].id;
    return {
      userId, tenantId, audience, posture, principalKind: 'agent', positions: [], permissions: ['mcp_agent_data_write'],
      onBehalfOf: { userId, principalKind: 'human' },
    };
  };

  beforeAll(async () => {
    stack = await bootStack(externalUnownedStack as never, {
      security: plugin,
      automation: true,
      extraPlugins: [new AuditPlugin(), new ApprovalsServicePlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    security = await stack.kernel.getServiceAsync('security');
    organization = String((await ql.find('sys_organization', { limit: 1, context: SYS }))[0].id);
    for (const [who, role, ...sets] of [
      ['external', 'external', plainSet, feedSet],
      ['ruled', 'external', ruleSet],
      ['recipe', 'external', recipeSet],
      ['every', 'external', everyRowSet],
      ['allRecords', 'external', allRecordsSet],
      ['orgDepth', 'external', orgDepthSet],
      ['viewAll', 'external', viewAllSet],
      ['fresh', 'external'],
      ['member', 'member', plainSet],
    ] as const) people[who] = await addPerson(stack, who, role, ...sets);
    for (const object of [OPEN_WRITES, PRIVATE, READABLE, RECIPE, MASTER, OWNED]) {
      for (const region of ['open', 'closed']) ids[`${object}.${region}`] = await insert(object, { name: region, region, amount: 1 });
    }
    for (const region of ['open', 'closed']) {
      ids[`line.${region}`] = await insert(DETAIL, { name: region, catalog: ids[`${MASTER}.${region}`] });
    }
  }, 180_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  it('a detail follows its master, for reading and for writing', async () => {
    expect(await names(DETAIL, people.external.context)).toEqual([]);
    expect(await names(DETAIL, people.ruled.context)).toEqual(['open']);
    expect(await names(DETAIL, people.member.context)).toEqual(['closed', 'open']);
    const add = async (who: string, region: string) => {
      const res = await stack.apiAs(people[who].token, 'POST', `/data/${DETAIL}`, { name: 'new', catalog: ids[`${MASTER}.${region}`] });
      const body: any = await res.json();
      if (res.ok) await ql.delete(DETAIL, { where: { id: String(body.id) }, context: SYS });
      return [res.status, body.code];
    };
    expect(await add('external', 'open')).toEqual([403, 'PERMISSION_DENIED']);
    expect(await add('ruled', 'open')).toEqual([201, undefined]);
    expect(await add('ruled', 'closed')).toEqual([403, 'PERMISSION_DENIED']);
  });

  it('a lookup to a record the reader cannot open answers its id, expanded or not', async () => {
    const item = ids[`${READABLE}.closed`];
    const order = await insert(ORDER, { name: 'order', item, owner_id: people.external.id });
    expect((await get('external', `/data/${ORDER}/${order}`)).body.record.item).toBe(item);
    expect((await get('external', `/data/${ORDER}/${order}?expand=item`)).body.record.item).toBe(item);
    // CONTROL: the same expansion answers the record to a reader who may open it.
    const opened = await insert(ORDER, { name: 'order', item: ids[`${READABLE}.open`], owner_id: people.ruled.id });
    expect((await get('ruled', `/data/${ORDER}/${opened}?expand=item`)).body.record.item).toMatchObject({ name: 'open' });
  });

  it('an agent acting for the person reads and writes what the person does', async () => {
    for (const [who, expected] of [['external', []], ['ruled', ['open']], ['member', ['closed', 'open']]] as const) {
      for (const object of [OPEN_WRITES, PRIVATE, DETAIL]) {
        expect(await names(object, agentFor(who)), `${who} · ${object}`).toEqual(expected);
      }
    }
    const edit = (who: string) => ql.update(OPEN_WRITES, { id: ids[`${OPEN_WRITES}.open`], amount: 2 }, { context: agentFor(who) });
    await expect(edit('external')).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
    await expect(edit('ruled')).resolves.toBeTruthy();
    // The scope the analytics door compiles its own statement from.
    const scope = await security.getReadFilter(OPEN_WRITES, agentFor('external'));
    expect(scope.$and ?? [scope]).toContainEqual({ id: '__deny_all__' });
    expect(await security.getReadFilter(OPEN_WRITES, agentFor('ruled'))).toEqual({ region: 'open' });
  });

  it('a flow that runs as the person reads what the person does', async () => {
    const automation: any = await stack.kernel.getServiceAsync('automation');
    const found = async (who: string) => {
      const run = await automation.execute(LIST_FLOW, { ...people[who].context, params: {} });
      expect(run.success, `${who}: ${JSON.stringify(run.error)}`).toBe(true);
      return (run.output?.found ?? []).map((r: Row) => r.name).sort();
    };
    expect(await found('external')).toEqual([]);
    expect(await found('ruled')).toEqual(['open']);
    expect(await found('member')).toEqual(['closed', 'open']);
  });

  it('all-records access opens records without an owner as it opens records with one', async () => {
    for (const who of ['allRecords', 'orgDepth', 'viewAll']) {
      for (const object of [PRIVATE, READABLE, OPEN_WRITES, OWNED]) {
        expect(await names(object, people[who].context), `${who} · ${object}`).toEqual(['closed', 'open']);
      }
    }
    const edit = async (who: string) =>
      (await stack.apiAs(people[who].token, 'PATCH', `/data/${OPEN_WRITES}/${ids[`${OPEN_WRITES}.closed`]}`, { amount: 3 })).status;
    expect(await edit('allRecords')).toBe(200);
    expect(await edit('orgDepth')).toBe(200);
    // View All is a power to read: the record is there, and closed to the edit.
    expect(await edit('viewAll')).toBe(403);
    // The same through an agent, for the person it acts for.
    const asAgent = (who: string) => ql.update(OPEN_WRITES, { id: ids[`${OPEN_WRITES}.closed`], amount: 4 }, { context: agentFor(who) });
    await expect(asAgent('allRecords')).resolves.toBeTruthy();
    await expect(asAgent('viewAll')).rejects.toMatchObject({ status: 403 });
    expect(await names(OPEN_WRITES, agentFor('viewAll'))).toEqual(['closed', 'open']);
  });

  it('an external member who was given nothing holds no all-records access, and an object no set of theirs names stays closed', async () => {
    const { context } = people.fresh;
    const sets = await plugin.resolvePermissionSetsForContext(context);
    expect(sets.map((s: Row) => s.name)).toEqual(['external_default']);
    const all: string[] = [];
    for (const { name } of ql.registry.getAllObjects()) {
      for (const opClass of ['read', 'write']) {
        if (plugin.permissionEvaluator.getDeclaredScope(opClass, name, sets) === 'org') all.push(`${name} · ${opClass}`);
      }
    }
    expect(all).toEqual([]);
    // The scope a door compiles for itself, asked without the object gate.
    for (const object of [PRIVATE, READABLE, OPEN_WRITES]) {
      expect(await plugin.resolveSharingReadFilter(object, context, sets), object).toEqual({ id: '__deny_all__' });
      expect(await plugin.resolveSharingCanEdit(object, ids[`${object}.open`], context, sets), object).toBe(false);
    }
  });

  it('the catalogue recipe: a rule on one object opens that object alone, a rule on every object opens them all', async () => {
    const listed = async (who: string, object: string) => rowsOf((await get(who, `/data/${object}`)).body).map((r) => r.name).sort();
    // `public_read` with `using: '1 == 1'` on the set: every record, read only.
    expect(await listed('recipe', RECIPE)).toEqual(['closed', 'open']);
    expect(await listed('recipe', READABLE)).toEqual([]);
    const edit = (who: string, object: string) =>
      stack.apiAs(people[who].token, 'PATCH', `/data/${object}/${ids[`${object}.closed`]}`, { amount: 4 });
    expect((await edit('recipe', RECIPE)).status).toBe(403);
    // `object: '*'` reaches every object the set grants, owned ones included.
    for (const object of [RECIPE, READABLE, PRIVATE, OPEN_WRITES, MASTER, OWNED]) {
      expect(await listed('every', object), object).toEqual(['closed', 'open']);
    }
    // `public_read_write` with `allowEdit`: the rule opens the edit too.
    expect((await edit('every', OPEN_WRITES)).status).toBe(200);
  });

  it('the access explanation answers what the read and the write answer', async () => {
    const admin = await stack.signIn();
    const explain = async (who: string, object: string, operation: string) => {
      const res = await stack.apiAs(admin, 'POST', '/security/explain', {
        object, operation, userId: people[who].id, recordId: ids[`${object}.open`],
      });
      const body: any = await res.json();
      const decision = body?.data ?? body;
      const layer = (name: string) => decision.layers.find((l: Row) => l.layer === name);
      return { record: decision.record, baseline: layer('owd_baseline'), sharing: layer('sharing') };
    };
    for (const object of [OPEN_WRITES, PRIVATE, READABLE]) {
      for (const operation of ['read', 'update']) {
        const closed = await explain('external', object, operation);
        expect(closed.record, `${object} · ${operation}`).toMatchObject({ visible: false, decidedBy: 'owd_baseline' });
        expect(closed.baseline).toMatchObject({ verdict: 'narrows', owd: { effect: 'private' }, record: { outcome: 'excluded' } });
        expect(closed.sharing.verdict).toBe('not_applicable');
      }
      expect((await explain('ruled', object, 'read')).record.visible, object).toBe(true);
    }
    expect((await explain('ruled', OPEN_WRITES, 'update')).record.visible).toBe(true);
    // An agent's own question, through the service, for the person it acts for.
    const asAgent = async (who: string, operation: string) =>
      (await security.explain({ object: OPEN_WRITES, operation, recordId: ids[`${OPEN_WRITES}.open`] }, agentFor(who))).record.visible;
    for (const operation of ['read', 'update']) {
      expect(await asAgent('external', operation), operation).toBe(false);
      expect(await asAgent('ruled', operation), operation).toBe(true);
    }
  });

  it('on records with an owner, the access explanation answers what the edit and the delete answer', async () => {
    const admin = await stack.signIn();
    const answers: Row = {};
    for (const model of MODELS) {
      const object = OWNED_BY_MODEL[model];
      for (const who of ['external', 'ruled', 'member']) {
        for (const row of ['open', 'closed', 'own']) {
          const owner_id = people[row === 'own' ? who : 'fresh'].id;
          const id = await insert(object, { name: 'row', region: row === 'closed' ? 'closed' : 'open', amount: 1, owner_id });
          for (const [operation, method, data] of [['update', 'PATCH', { amount: 2 }], ['delete', 'DELETE', undefined]] as const) {
            const cell = `${model} · ${who} · ${row} · ${operation}`;
            const asked = await stack.apiAs(admin, 'POST', '/security/explain', { object, operation, userId: people[who].id, recordId: id });
            const body: any = await asked.json();
            const door = await stack.apiAs(people[who].token, method, `/data/${object}/${id}`, data);
            expect((body?.data ?? body).record.visible, cell).toBe(door.ok);
            if (door.ok && row !== 'own') answers[cell] = door.status;
          }
        }
      }
    }
    // What the doors open on someone else's record: the edit alone, on the open
    // model alone, to a member on every record and to a row rule on its own.
    expect(answers).toEqual({
      'public_read_write · ruled · open · update': 200,
      'public_read_write · member · open · update': 200,
      'public_read_write · member · closed · update': 200,
    });
    // An agent acting for the person: here its own grants are asked, and they carry no row rule.
    const id = await insert(OWNED, { name: 'row', region: 'open', amount: 1, owner_id: people.fresh.id });
    const asked = await security.explain({ object: OWNED, operation: 'update', recordId: id }, agentFor('ruled'));
    expect(asked.record.visible).toBe(false);
    await expect(ql.update(OWNED, { id, amount: 2 }, { context: agentFor('ruled') })).rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
  });

  it('platform tables keep their own scopes: an external member reads their own rows there, and no one else’s', async () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    const team = await insert('sys_team', { name: 'Team' });
    const expected: Row = {};
    for (const who of ['external', 'member']) {
      const user_id = people[who].id;
      const order = await insert(ORDER, { name: `order ${who}`, owner_id: user_id });
      const token = { client_id: 'client', user_id, scopes: '[]', expires_at: soon };
      const own = {
        sys_team_member: await insert('sys_team_member', { team_id: team, user_id }, true),
        sys_oauth_access_token: await insert('sys_oauth_access_token', { ...token, token: `access-${who}` }, true),
        sys_oauth_refresh_token: await insert('sys_oauth_refresh_token', { ...token, token: `refresh-${who}` }, true),
        sys_comment: await insert('sys_comment', { thread_id: `${ORDER}:${order}`, body: 'Note' }),
        sys_approval_request: await insert('sys_approval_request', {
          process_name: 'flow:x', object_name: ORDER, record_id: order, status: 'pending', submitter_id: user_id,
        }),
      };
      if (who === 'external') Object.assign(expected, own, { order });
      else expected.otherOrder = order;
    }
    const context = people.external.context;
    const seen = async (object: string) => (await ql.find(object, { context })).map((r: Row) => String(r.id));
    for (const object of ['sys_team_member', 'sys_oauth_access_token', 'sys_oauth_refresh_token', 'sys_comment', 'sys_approval_request']) {
      expect(await seen(object), object).toEqual([expected[object]]);
    }
    expect((await ql.find('sys_account', { context })).map((r: Row) => r.user_id)).toEqual([people.external.id]);
    const activity = (await ql.find('sys_activity', { where: { object_name: ORDER }, context })).map((r: Row) => r.record_id);
    expect(activity).toContain(expected.order);
    expect(activity).not.toContain(expected.otherOrder);
  });

  it('a pending approval step still shows its approver the record it waits on', async () => {
    const record = ids[`${PRIVATE}.closed`];
    const request = await insert('sys_approval_request', {
      process_name: 'flow:x', object_name: PRIVATE, record_id: record, status: 'pending',
      submitter_id: people.member.id, pending_approvers: people.external.id,
    });
    await insert('sys_approval_approver', { request_id: request, approver: people.external.id });
    expect((await ql.find(PRIVATE, { context: people.external.context })).map((r: Row) => String(r.id))).toEqual([record]);
  });
});
