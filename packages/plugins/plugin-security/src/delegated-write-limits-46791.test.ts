// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46791, ADR-0090 D10, ruling of record 5578140650] An assistant a person
 * connected with write access changes and deletes what that person may change
 * and delete. The ceiling it runs under only takes away, and what it takes away
 * is written down above the ceiling sets
 * (`objects/default-permission-sets.ts`, "WHAT EACH SCOPE STILL SUBTRACTS").
 *
 * One test for each thing that stays closed, or that the assistant's own half
 * decides, on one record at a time. The rig is
 * `delegated-write-follows-person.testkit.ts`; the table of every scope is
 * `delegated-write-follows-person-46791.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MOVE_OWNING_COMPANY } from '@objectstack/core';
import {
  boot, CUSTOMER, DEAL, ELSEWHERE, FAR, KINDS, kindsOf, LOOSE_PART, MEMO, NEARBY, NOTICE, ORDER, ORG, OWNED_PART, PART, QUOTE, RULED,
  RULED_NOTICE, SETTING, VAULT, VERBS, WIDE, type Kind, type Rig, type Row,
} from './__tests__/delegated-write-follows-person.testkit.js';

describe('one assistant, one record at a time', () => {
  let rig: Rig;
  let kinds: typeof KINDS;
  beforeAll(async () => { rig = await boot({ posture: 'isolated', companies: 2 }); kinds = KINDS; }, 120_000);
  afterAll(async () => { await rig?.kernel.shutdown(); }, 60_000);

  const REFUSED = 'PERMISSION_DENIED/403';
  const NOT_THERE = 'RECORD_NOT_FOUND/404';
  /** A by-id write of a new record of `kind`, by the person's assistant unless `assistant` is false. */
  const ask = async (object: string, person: string, verb: 'update' | 'delete', kind: Kind, over: { assistant?: boolean; context?: Row; organization?: string } = {}) => {
    const batch = rig.nextBatch();
    const id = await rig.seed(object, person, kind, batch, over.organization);
    const context = over.context ?? await rig.contextOf(person, over.assistant ?? true);
    return (await rig.write(object, verb, [id], batch, context))[0];
  };
  const sent = async (object: string, person: string, kind: Kind, data: Row, assistant = true) => {
    const id = await rig.seed(object, person, kind, rig.nextBatch());
    return rig.answerOf(() => rig.contextOf(person, assistant).then((context) => rig.ql.update(object, { id, ...data }, { context } as never)));
  };

  it('the write scope `company` reaches a colleague\'s record of the company, and none of another company', async () => {
    for (const verb of ['update', 'delete'] as const) {
      expect(await ask(DEAL, 'company', verb, kinds['my company\'s']!), verb).toBe('yes');
      expect(await ask(NOTICE, 'company', verb, kinds['another company\'s']!), verb).toBe(REFUSED);
    }
  });

  it('a share for editing opens the change and never the delete (ADR-0111 D3)', async () => {
    const shared = kinds['another company\'s, edit share']!;
    expect(await ask(DEAL, 'own', 'update', shared)).toBe('yes');
    expect(await ask(DEAL, 'own', 'delete', shared)).toBe(REFUSED);
    expect(await ask(DEAL, 'own', 'delete', shared, { assistant: false })).toBe(REFUSED);
  });

  it('a record the person may not change is refused with the code and status the person gets', async () => {
    for (const verb of ['update', 'delete'] as const) {
      for (const [object, kind, answer] of [[NOTICE, 'my company\'s', REFUSED], [DEAL, 'another company\'s, read share', REFUSED], [DEAL, 'another company\'s', NOT_THERE]] as const) {
        expect(await ask(object, 'own', verb, kinds[kind]!, { assistant: false }), `${verb} ${kind}, the person`).toBe(answer);
        expect(await ask(object, 'own', verb, kinds[kind]!), `${verb} ${kind}, the assistant`).toBe(answer);
      }
    }
  });

  it('managing shares stays refused, on the person\'s own record too', async () => {
    const id = await rig.seed(DEAL, 'modify_all', KINDS['mine']!, rig.nextBatch());
    const [person, assistant] = [await rig.contextOf('modify_all', false), await rig.contextOf('modify_all', true)];
    const bypass = rig.security as unknown as { hasWriteBypass: (o: string, c: unknown) => Promise<boolean> };
    expect(await rig.sharing.canManageShares!(DEAL, id, person as never)).toBe(true);
    expect(await bypass.hasWriteBypass(DEAL, person)).toBe(true);
    expect(await bypass.hasWriteBypass(DEAL, assistant)).toBe(false);
    const manager = await rig.contextOf('company', true);
    expect(await rig.security.resolveWriteScope!(DEAL, manager as never)).toBe('own');
    expect(await rig.security.resolveWriteDepth!(DEAL, manager as never)).toEqual({ scope: 'own' });
    const colleagues = await rig.seed(DEAL, 'unit', KINDS['my colleague\'s']!, rig.nextBatch());
    expect(await rig.sharing.canManageShares!(DEAL, colleagues, await rig.contextOf('unit', false) as never)).toBe(true);
    expect(await rig.sharing.canManageShares!(DEAL, colleagues, await rig.contextOf('unit', true) as never)).toBe(false);
  });

  it('giving a record to someone else stays refused, by the ceiling alone', async () => {
    expect(await sent(DEAL, 'modify_all', kinds['mine']!, { owner_id: NEARBY }, false)).toBe('');
    expect(await sent(DEAL, 'modify_all', kinds['mine']!, { owner_id: NEARBY })).toBe(REFUSED);
    expect(await sent(DEAL, 'modify_all', kinds['my company\'s']!, { owner_id: 'modify_all' })).toBe(REFUSED);
    // Moving it to another company takes the same grant.
    for (const assistant of [false, true]) {
      const id = await rig.seed(DEAL, 'modify_all', KINDS['mine']!, rig.nextBatch());
      const context = await rig.contextOf('modify_all', assistant);
      const move = { context, [MOVE_OWNING_COMPANY]: true };
      expect(await rig.answerOf(() => rig.ql.update(DEAL, { id, owning_company_id: 'south' }, move as never))).toBe(assistant ? REFUSED : '');
    }
  });

  it('taking a record nobody owns is the person\'s own right to take it (ADR-0142 D4)', async () => {
    const shared: Kind = { owner: null, creator: FAR, share: 'edit' };
    for (const assistant of [false, true]) {
      expect(await sent(DEAL, 'own', shared, { owner_id: 'own' }, assistant), 'a claim under a share').toBe('');
      expect(await sent(NOTICE, 'own', { owner: null, creator: FAR }, { owner_id: 'own' }, assistant), 'a claim nothing opens').toBe(REFUSED);
    }
  });

  it('the access explanation calls taking a record nobody owns a claim only where both may take it', async () => {
    // Acting with an account of its own, which holds the edit share; the person it acts for reads the record and no more.
    const own = await rig.contextOf('own', true);
    const account = { ...own, userId: NEARBY };
    for (const [person, answer] of [['read', 'neutral'], ['edit', 'admits']] as const) {
      const id = await rig.seed(DEAL, 'own', { owner: null, creator: FAR, share: person }, rig.nextBatch());
      await rig.driver.create('sys_record_share', {
        id: `t${id}`, grant_key: `t${id}`, object_name: DEAL, record_id: id, access_level: 'edit', recipient_type: 'user', recipient_id: NEARBY, source: 'manual', organization_id: ORG,
      } as never);
      const decision = await rig.security.explain({ object: DEAL, operation: 'transfer', recordId: id }, account as never);
      const claim = decision.layers.flatMap((layer) => layer.record?.rules ?? []).find((rule) => rule.kind === 'queue_claim');
      expect(claim?.effect, `the person holds a share for ${person}`).toBe(answer);
      expect(await rig.answerOf(() => rig.ql.update(DEAL, { id, owner_id: NEARBY }, { context: account } as never))).toBe(answer === 'admits' ? '' : REFUSED);
    }
  });

  it('the access explanation names the companies for neither when each asks about themselves, and an assistant asks about nobody else', async () => {
    const id = await rig.seed(DEAL, 'company', kinds['my company\'s']!, rig.nextBatch());
    for (const assistant of [false, true]) {
      const decision = await rig.security.explain({ object: DEAL, operation: 'update', recordId: id }, await rig.contextOf('company', assistant) as never);
      expect(decision.record).toEqual({ recordId: id, visible: true, decidedBy: 'sharing' });
      expect(decision).not.toHaveProperty('companies');
    }
    const other = { object: DEAL, operation: 'update', recordId: id, userId: NEARBY } as const;
    expect(await rig.answerOf(async () => rig.security.explain(other, await rig.contextOf('modify_all', true) as never))).toBe(REFUSED);
  });

  it('user and sign-in data stay read-only', async () => {
    const context = await rig.contextOf('modify_all', true);
    for (const [object, id] of [['sys_user', NEARBY], ['sys_user', 'modify_all'], ['sys_organization', ORG]] as const) {
      expect(await rig.answerOf(() => rig.ql.update(object, { id, name: 'after' }, { context } as never)), object).toBe(REFUSED);
      expect(await rig.answerOf(() => rig.ql.delete(object, { where: { id }, context } as never)), object).toBe(REFUSED);
    }
  });

  it('read access writes nothing, and neither does an assistant with no data access', async () => {
    for (const [scopes, set] of [[['data:read'], 'mcp_agent_data_read'], [[], 'mcp_agent_restricted']] as const) {
      const context = await rig.contextOf('modify_all', true, [...scopes], [set]);
      for (const verb of ['update', 'delete'] as const) expect(await ask(DEAL, 'modify_all', verb, kinds['mine']!, { context }), `${set} ${verb}`).toBe(REFUSED);
    }
  });

  it('a private object follows the person, and read access does not write it', async () => {
    const reading = await rig.contextOf('org', true, ['data:read'], ['mcp_agent_data_read']);
    for (const verb of ['update', 'delete'] as const) {
      expect(await ask(VAULT, 'org', verb, kinds['mine']!, { assistant: false }), verb).toBe('yes');
      expect(await ask(VAULT, 'org', verb, kinds['mine']!), verb).toBe('yes');
      expect(await ask(VAULT, 'org', verb, kinds['mine']!, { context: reading }), verb).toBe(REFUSED);
    }
  });

  it('a field the person may not change stays refused, on a record they may', async () => {
    for (const assistant of [false, true]) {
      expect(await sent(DEAL, 'company', kinds['my company\'s']!, { sealed: 'after' }, assistant)).toMatch(/\/403$/);
    }
  });

  it('a record of another organization is not there, for either', async () => {
    for (const assistant of [false, true]) for (const verb of ['update', 'delete'] as const) {
      expect(await ask(NOTICE, 'modify_all', verb, kinds['mine']!, { assistant, organization: ELSEWHERE }), verb).toBe(NOT_THERE);
    }
  });

  it('an external member\'s floor stays: everybody\'s records are not theirs, by their own hand or their assistant\'s', async () => {
    for (const assistant of [false, true]) {
      expect(await ask(WIDE, 'own', 'update', kinds['another company\'s']!, { assistant }), 'an internal member').toBe('yes');
      expect(await ask(WIDE, 'portal', 'update', kinds['another company\'s']!, { assistant }), 'an external member').not.toBe('yes');
    }
  });

  it.each([WIDE, SETTING, MEMO, RULED, RULED_NOTICE])('what an external member does not see of %s stays as it is, by their own hand or their assistant\'s', async (object) => {
    const member = await rig.contextOf('portal', false);
    const writers = {
      'the member': member,
      'the assistant': await rig.contextOf('portal', true),
      'an assistant whose own sets reach every record': await rig.contextOf('portal', true, ['data:write'], ['dwp_org', 'dwp_modify_all']),
    };
    for (const [who, context] of Object.entries(writers)) {
      const batch = rig.nextBatch();
      const ids: string[] = [];
      for (const kind of Object.values(kindsOf(object))) ids.push(await rig.seed(object, 'portal', kind, batch));
      const seen = new Set((await rig.ql.find(object, { where: { batch }, context: { ...member } } as never) as Row[]).map((row) => row.id));
      const hidden = ids.filter((id) => !seen.has(id));
      expect(hidden.length, 'records the member does not see').toBeGreaterThan(0);
      const stored = async () => (await rig.driver.find(object, { where: { batch } } as never) as Row[]).filter((row) => hidden.includes(row.id));
      const before = await stored();
      expect(before).toHaveLength(hidden.length);
      for (const verb of VERBS) {
        // By id each hidden record; by condition all of them, where the ones the member sees are written.
        const many = verb.startsWith('bulk');
        const answers = await rig.write(object, verb, many ? ids : hidden, batch, { ...context });
        expect(await stored(), `${verb}, ${who}: ${answers}`).toEqual(before);
        expect(answers.includes('yes'), `${verb}, ${who}: ${answers}`).toBe(many && seen.size > 0);
      }
    }
  }, 30_000);

  it('a person who is gone, or has no part in the organization, writes nothing', async () => {
    const context = await rig.contextOf('org', true);
    const gone = { ...context, onBehalfOf: { ...context.onBehalfOf, userId: 'nobody_here' } };
    const elsewhere = { ...context, tenantId: ELSEWHERE };
    for (const verb of ['update', 'delete'] as const) {
      expect(await ask(DEAL, 'org', verb, kinds['my company\'s']!, { context: gone }), verb).not.toBe('yes');
      expect(await ask(DEAL, 'org', verb, kinds['my company\'s']!, { context: elsewhere, organization: ELSEWHERE }), verb).not.toBe('yes');
    }
  });

  it('the owner of a detail who only reads its parent changes it by hand, not through an assistant (ADR-0055, 2026-10-26)', async () => {
    const line = async (assistant: boolean) => {
      const batch = rig.nextBatch();
      const order = await rig.seed(ORDER, 'own', kinds['another company\'s, read share']!, batch);
      const id = `line_${order}`;
      await rig.driver.create(OWNED_PART, { id, name: 'before', batch, stage: 'closed', order, owner_id: 'own', created_by: 'own', organization_id: ORG, owning_company_id: 'east' } as never);
      return (await rig.write(OWNED_PART, 'update', [id], batch, await rig.contextOf('own', assistant)))[0];
    };
    expect(await line(false)).toBe('yes');
    expect(await line(true)).toBe(REFUSED);
  });

  it('what a new record says is still held to the person\'s own check', async () => {
    // An authored rule stands in for the check of the record as it will be stored.
    const kind: Kind = { owner: null, creator: 'me', stage: 'open' };
    for (const assistant of [false, true]) {
      const id = await rig.seed(RULED_NOTICE, 'own', kind, rig.nextBatch());
      const context = await rig.contextOf('own', assistant);
      const answer = await rig.answerOf(() => rig.ql.update(RULED_NOTICE, { id, stage: 'closed', created_by: FAR }, { context } as never));
      expect((await rig.driver.find(RULED_NOTICE, { where: { id } } as never) as Row[])[0]?.created_by, answer).toBe('own');
    }
  });

  it('a line under no order that is somebody else\'s is changed by hand under Modify All, not through an assistant', async () => {
    const line = async (owner: string, verb: 'update' | 'delete' | 'bulk update' | 'bulk delete', assistant: boolean) => {
      const batch = rig.nextBatch();
      const id = `loose_${batch}`;
      await rig.driver.create(LOOSE_PART, { id, name: 'before', batch, stage: 'closed', order: null, owner_id: owner, created_by: owner, organization_id: ORG, owning_company_id: 'east' } as never);
      return (await rig.write(LOOSE_PART, verb, [id], batch, await rig.contextOf('modify_all', assistant)))[0];
    };
    for (const verb of ['update', 'delete', 'bulk update', 'bulk delete'] as const) {
      expect(await line(NEARBY, verb, false), `${verb}, the person`).toBe('yes');
      // It does not see the line either: View All on the detail opens it, and no ceiling carries that.
      expect(await line(NEARBY, verb, true), `${verb}, the assistant`).toBe(verb.startsWith('bulk') ? 'skipped' : NOT_THERE);
      expect(await line('modify_all', verb, true), `${verb}, the assistant on the person's own`).toBe('yes');
    }
  });

  it('a bulk write over a line only the person sees: refused whole to the person, the line left out by the assistant', async () => {
    for (const verb of ['bulk update', 'bulk delete'] as const) {
      const both = async (assistant: boolean) => {
        const batch = rig.nextBatch();
        const ids = ['viewer', NEARBY].map((owner) => `loose_${owner}_${batch}`);
        for (const [i, owner] of ['viewer', NEARBY].entries()) {
          await rig.driver.create(LOOSE_PART, { id: ids[i], name: 'before', batch, stage: 'closed', order: null, owner_id: owner, created_by: owner, organization_id: ORG, owning_company_id: 'east' } as never);
        }
        return rig.write(LOOSE_PART, verb, ids, batch, await rig.contextOf('viewer', assistant));
      };
      expect(await both(false), `${verb}, the person`).toEqual([REFUSED, REFUSED]);
      expect(await both(true), `${verb}, the assistant`).toEqual(['yes', 'skipped']);
    }
  });

  it('a bulk write that sets the owner keeps the default visibility', async () => {
    const own = await rig.contextOf('giver', false);
    // A caller who may give records away and created the row, acting for the person: an assistant is never given that right.
    const caller = { ...await rig.contextOf('modify_all', false), onBehalfOf: { userId: 'giver', principalKind: 'human' } };
    for (const [who, context] of [['the person', own], ['a caller acting for the person', caller]] as const) {
      for (const object of [CUSTOMER, QUOTE]) {
        const send = async (data: Row, many: boolean) => {
          const batch = rig.nextBatch();
          const id = await rig.seed(object, 'giver', { owner: null, creator: 'modify_all' }, batch);
          const answer = await rig.answerOf(() => (many
            ? rig.ql.update(object, data, { where: { batch }, multi: true, context: { ...context } } as never)
            : rig.ql.update(object, { id, ...data }, { context: { ...context } } as never)));
          const now = ((await rig.driver.find(object, { where: { id } } as never)) as Row[])[0]!;
          return `${answer} ${now.owner_id ?? 'nobody'} ${now.name}`;
        };
        expect(await send({ owner_id: 'giver' }, true), `${who}, ${object}, by condition`).toBe(' nobody before');
        expect(await send({ owner_id: 'giver' }, false), `${who}, ${object}, by id`).toMatch(/\/403 nobody before$/);
        expect(await send({ name: 'after' }, true), `${who}, ${object}, no change of owner`).toBe(' nobody after');
        const id = await rig.seed(object, 'giver', { owner: null, creator: 'modify_all' }, rig.nextBatch());
        const decision = await rig.security.explain({ object, operation: 'transfer', recordId: id }, { ...context } as never);
        expect(decision.record?.visible, `${who}, ${object}, the access explanation`).toBe(false);
      }
    }
  });

  it('a check the assistant\'s own sets carry holds beside the person\'s, in a bulk write too', async () => {
    const context = await rig.contextOf('company', true, ['data:write'], ['dwp_ceiling_checks']);
    for (const many of [false, true]) for (const [stage, stored] of [['open', 'open'], ['sealed', 'closed']] as const) {
      const batch = rig.nextBatch();
      const id = await rig.seed(DEAL, 'company', kinds['my company\'s']!, batch);
      const answer = await rig.answerOf(() => (many
        ? rig.ql.update(DEAL, { stage }, { where: { batch }, multi: true, context: { ...context } } as never)
        : rig.ql.update(DEAL, { id, stage }, { context: { ...context } } as never)));
      expect(((await rig.driver.find(DEAL, { where: { id } } as never)) as Row[])[0]?.stage, `${stage}${many ? ', by condition' : ''}: ${answer}`).toBe(stored);
    }
  });

  it('a line that only one of the two was asked about is left alone by a bulk write', async () => {
    // The caller may edit every order; the person only reads this one. The line
    // leaves the selection while the person is asked, and is back for the write.
    const context = await rig.contextOf('own', true, ['data:write'], ['dwp_modify_all']);
    const batch = rig.nextBatch();
    const mine = await rig.seed(PART, 'own', kinds['mine']!, batch);
    const other = await rig.seed(PART, 'own', kinds['another company\'s, read share']!, batch);
    const find = rig.ql.find.bind(rig.ql);
    let selections = 0;
    const spy = vi.spyOn(rig.ql, 'find').mockImplementation((async (object: string, query: any) => {
      const selects = object === PART && query?.context?.onBehalfOf && query.where?.batch === batch;
      const nth = selects ? ++selections : 0;
      if (nth === 2) await rig.driver.update(PART, other, { batch: 'elsewhere' } as never);
      const rows = await find(object, query);
      if (nth === 2) await rig.driver.update(PART, other, { batch } as never);
      return rows;
    }) as never);
    try {
      expect(await rig.write(PART, 'bulk update', [mine, other], batch, context)).toEqual(['yes', 'skipped']);
    } finally { spy.mockRestore(); }
    expect(selections).toBeGreaterThanOrEqual(2);
  });
});
