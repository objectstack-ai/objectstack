// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46791, ADR-0090 D10, ruling of record 5578140650] An assistant a person
 * connected with write access changes and deletes what that person may change
 * and delete. The ceiling it runs under only takes away, and what it takes away
 * is written down above the ceiling sets
 * (`objects/default-permission-sets.ts`, "WHAT EACH SCOPE STILL SUBTRACTS").
 *
 * Every other road to a write: each act is made twice, on records alike, by the
 * person and by their assistant, and the assistant is never given more. The rig
 * is `delegated-write-follows-person.testkit.ts`; the table of every scope is
 * `delegated-write-follows-person-46791.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  boot, CUSTOMER, DEAL, FAR, KINDS, MEMO, NOTICE, ORDER, ORG, PART, RULED, RULED_KINDS, RULED_NOTICE, VERBS, WIDE,
  type Rig, type Row, type Verb,
} from './__tests__/delegated-write-follows-person.testkit.js';

describe('no other road takes an assistant beyond its person', () => {
  let rig: Rig;
  beforeAll(async () => { rig = await boot({ posture: 'isolated', companies: 2, bin: true }); }, 120_000);
  afterAll(async () => { await rig?.kernel.shutdown(); }, 60_000);

  /** Runs a hook while one act is made, and takes it out again. */
  let during: { object: string; events: readonly string[]; run: (ctx: any) => Promise<void> } | null = null;
  const hooked = new Set<string>();
  const whileWriting = async <T>(object: string, events: readonly string[], run: (ctx: any) => Promise<void>, act: () => Promise<T>): Promise<T> => {
    for (const event of events) {
      if (hooked.has(`${object}:${event}`)) continue;
      hooked.add(`${object}:${event}`);
      rig.ql.registerHook(event, async (ctx: any) => {
        const now = during;
        if (now?.object !== object || !now.events.includes(event)) return;
        during = null;
        await now.run(ctx);
      }, { object } as never);
    }
    during = { object, events, run };
    try { return await act(); } finally { during = null; }
  };
  const row = async (object: string, id: string) => ((await rig.driver.find(object, { where: { id } } as never)) as Row[])[0];
  const pair = async (person: string, sets?: string[]) => [await rig.contextOf(person, false), await rig.contextOf(person, true, ['data:write'], sets)] as const;
  /** The two answers to one act; `act` makes its own records each time. */
  const twice = async (person: string, act: (context: Row) => Promise<string>, sets?: string[]): Promise<[string, string]> => {
    const [own, delegated] = await pair(person, sets);
    return [await act({ ...own }), await act({ ...delegated })];
  };
  const REFUSED = 'PERMISSION_DENIED/403';
  const DONE = '';
  const MASTERS = ['mine', 'my colleague\'s', 'my company\'s', 'another company\'s', 'another company\'s, read share', 'another company\'s, edit share'] as const;
  const line = (order: string, name = 'new') => ({ name, order });

  it('a new line under a master, alone and among others', async () => {
    for (const person of ['company', 'portal']) for (const name of MASTERS) {
      const alone = await twice(person, async (context) => {
        const order = await rig.seed(ORDER, person, KINDS[name]!, rig.nextBatch());
        return rig.answerOf(() => rig.ql.insert(PART, line(order), { context } as never));
      });
      expect(alone[1], `${person}: ${name}`).toBe(alone[0]);
      const among = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const [mine, other] = [await rig.seed(ORDER, person, KINDS['mine']!, batch), await rig.seed(ORDER, person, KINDS[name]!, batch)];
        const answer = await rig.answerOf(() => rig.ql.insert(PART, [{ ...line(mine), batch }, { ...line(other), batch }], { context } as never));
        const stored = ((await rig.driver.find(PART, { where: { batch } } as never)) as Row[]).length;
        expect(stored, `${person}: ${name}, a batch is stored whole or not at all`).toBe(answer === DONE ? 2 : 0);
        return answer;
      });
      expect(among, `${person}: ${name}, among others`).toEqual(alone);
    }
  }, 60_000);

  it('a line moved to another master', async () => {
    for (const person of ['own', 'company']) for (const from of ['mine', 'another company\'s, read share'] as const) for (const name of ['mine', 'my company\'s', 'another company\'s, read share', 'another company\'s, edit share'] as const) {
      for (const many of [false, true]) {
        const [own, delegated] = await twice(person, async (context) => {
          const batch = rig.nextBatch();
          const id = await rig.seed(PART, person, KINDS[from]!, batch);
          const target = await rig.seed(ORDER, person, KINDS[name]!, batch);
          const answer = await rig.answerOf(() => (many
            ? rig.ql.update(PART, { order: target }, { where: { batch }, multi: true, context } as never)
            : rig.ql.update(PART, { id, order: target }, { context } as never)));
          return `${answer} ${(await row(PART, id))?.order === target ? 'moved' : 'stayed'}`;
        });
        expect(delegated, `${person}: ${from} to ${name}${many ? ', by condition' : ''}`).toBe(own);
      }
    }
  }, 60_000);

  it('a record given away while the write runs', async () => {
    const verbs = ['update', 'delete', 'bulk update', 'bulk delete'] as const;
    for (const person of ['own', 'company']) for (const name of ['mine', 'my company\'s', 'another company\'s, edit share'] as const) for (const verb of verbs) {
      const [own, delegated] = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const ids = [await rig.seed(DEAL, person, KINDS[name]!, batch), await rig.seed(DEAL, person, KINDS['mine']!, batch)];
        const away = async () => {
          for (const id of ids) await rig.driver.update(DEAL, id, { owner_id: FAR, owning_company_id: 'south', created_by: FAR } as never);
          await rig.driver.delete('sys_record_share', `s${ids[0]}`).catch(() => undefined);
        };
        return (await whileWriting(DEAL, ['beforeUpdate', 'beforeDelete'], away, () => rig.write(DEAL, verb, ids, batch, context))).join();
      });
      expect(delegated, `${person}: ${verb} of ${name}`).toBe(own);
      if (verb.startsWith('bulk')) expect(own, `${person}: ${verb} of ${name}`).not.toContain('yes');
    }
  }, 60_000);

  it.each([['own', RULED_NOTICE], ['company', RULED], ['modify_all', RULED]] as const)('a write, or a hook under it, that changes what the row rule reads: %s on %s', async (person, object) => {
    const changes: Array<[string, Row]> = [['closes it', { stage: 'closed' }], ['opens it', { stage: 'open' }]];
    for (const [what, data] of changes) {
      for (const [name, kind] of Object.entries(RULED_KINDS)) for (const many of [false, true]) for (const byHook of [false, true]) {
        const [own, delegated] = await twice(person, async (context) => {
          const batch = rig.nextBatch();
          const id = await rig.seed(object, person, kind, batch);
          const sent = byHook ? { name: 'after' } : data;
          const act = () => rig.answerOf(() => (many
            ? rig.ql.update(object, sent, { where: { batch }, multi: true, context } as never)
            : rig.ql.update(object, { id, ...sent }, { context } as never)));
          await (byHook ? whileWriting(object, ['beforeUpdate'], async (ctx) => { Object.assign(ctx.input.data, data); }, act) : act());
          const now = await row(object, id);
          return now?.stage === (kind.stage ?? 'closed') && now?.name === 'before' ? 'unchanged' : `changed to ${now?.stage}`;
        });
        if (delegated !== own) expect(delegated, `${person}: ${object}, ${name}, ${what}${many ? ', by condition' : ''}${byHook ? ', in a hook' : ''}`).toBe('unchanged');
      }
    }
  }, 60_000);

  it('a hook under the write that hands the record to someone else in its own change', async () => {
    for (const person of ['own', 'company']) for (const name of ['mine', 'my company\'s'] as const) for (const verb of ['update', 'bulk update'] as const) {
      const [own, delegated] = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const id = await rig.seed(NOTICE, person, KINDS[name]!, batch);
        await whileWriting(NOTICE, ['beforeUpdate'], async (ctx) => { Object.assign(ctx.input.data, { created_by: FAR, owner_id: FAR }); },
          () => rig.write(NOTICE, verb, [id], batch, context));
        const now = await row(NOTICE, id);
        return `${now?.name} ${now?.owner_id === FAR} ${now?.created_by === FAR}`.replace(person, 'me');
      });
      expect(delegated, `${person}: ${verb} of ${name}`).toBe(own);
    }
  }, 60_000);

  it('a write a hook makes in the name of the same request', async () => {
    const acts: Array<[string, (api: any, id: string, batch: string) => Promise<unknown>]> = [
      ['update', (api, id) => api.object(DEAL).update({ id, name: 'after' })],
      ['bulk update', (api, _id, batch) => api.object(DEAL).update({ name: 'after' }, { where: { batch }, multi: true })],
      ['delete', (api, id) => api.object(DEAL).delete({ where: { id } })],
      ['bulk delete', (api, _id, batch) => api.object(DEAL).delete({ where: { batch }, multi: true })],
      ['a line under it', (api, id) => api.object(PART).insert(line(id))],
    ];
    for (const person of ['own', 'company']) for (const name of [...MASTERS, 'nobody\'s']) for (const [verb, act] of acts) {
      const kind = KINDS[name]!;
      const [own, delegated] = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const on = verb.startsWith('a line') ? ORDER : DEAL;
        const target = await rig.seed(on, person, kind, batch);
        const carrier = await rig.seed(NOTICE, person, KINDS['mine']!, rig.nextBatch());
        const answer = await rig.answerOf(() => whileWriting(NOTICE, ['afterUpdate'], async (ctx) => { await act(ctx.api, target, batch); },
          () => rig.ql.update(NOTICE, { id: carrier, name: 'after' }, { context } as never)));
        const now = await row(on, target);
        const lines = on === ORDER ? ((await rig.driver.find(PART, { where: { order: target } } as never)) as Row[]).length : 0;
        return `${answer} ${now?.name} ${lines}`;
      });
      expect(delegated, `${person}: ${verb} of ${name}`).toBe(own);
    }
  }, 60_000);

  it('a master deleted with the lines under it', async () => {
    for (const person of ['own', 'company', 'portal']) for (const name of MASTERS) {
      const [own, delegated] = await twice(person, async (context) => {
        const batch = rig.nextBatch();
        const id = await rig.seed(PART, person, KINDS[name]!, batch);
        const answer = await rig.answerOf(() => rig.ql.delete(ORDER, { where: { id: `m${id}` }, context } as never));
        return `${answer} ${Boolean(await row(ORDER, `m${id}`))} ${Boolean(await row(PART, id))}`;
      });
      expect(delegated, `${person}: ${name}`).toBe(own);
    }
  }, 60_000);

  it('a deleted record brought back, or removed for good', async () => {
    for (const person of ['own', 'modify_all']) for (const verb of ['restore', 'purge'] as const) {
      const [own, delegated] = await twice(person, async (context) => {
        const id = await rig.seed(DEAL, person, KINDS['mine']!, rig.nextBatch());
        await rig.ql.delete(DEAL, { where: { id }, context: await rig.contextOf(person, false) } as never);
        const entry = ((await rig.driver.find('sys_recycle_bin', {} as never)) as Row[]).find((e) => String(e.record_id) === id);
        expect(entry, 'the record is in the recycle bin').toBeTruthy();
        return rig.answerOf(() => (rig.ql as any)[verb](entry!.id, { context }));
      });
      expect(own, `${person}: ${verb}`).toBe(person === 'modify_all' ? DONE : REFUSED);
      expect(delegated, `${person}: ${verb}`).toBe(REFUSED);
    }
  }, 60_000);

  it('a new record for someone else, in another company, or with read access alone', async () => {
    for (const [data, person] of [[{ owner_id: FAR }, 'own'], [{ owning_company_id: 'south' }, 'company'], [{ owning_company_id: 'south' }, 'own']] as const) {
      const [own, delegated] = await twice(person, (context) => rig.answerOf(() => rig.ql.insert(DEAL, { name: 'new', ...data }, { context } as never)));
      expect(own, JSON.stringify(data)).toMatch(/\/403$/);
      expect(delegated, JSON.stringify(data)).toBe(own);
    }
    expect(await twice('modify_all', (context) => rig.answerOf(() => rig.ql.insert(DEAL, { name: 'new', owner_id: FAR }, { context } as never)))).toEqual([DONE, REFUSED]);
    for (const [scopes, sets] of [[['data:read'], ['mcp_agent_data_read']], [[], ['mcp_agent_restricted']], [['data:write'], []]] as const) {
      const context = await rig.contextOf('modify_all', true, [...scopes], [...sets]);
      expect(await rig.answerOf(() => rig.ql.insert(DEAL, { name: 'new' }, { context } as never)), sets.join() || 'no ceiling').toMatch(/\/403$/);
      for (const verb of VERBS) {
        const batch = rig.nextBatch();
        const id = await rig.seed(DEAL, 'modify_all', KINDS['mine']!, batch);
        expect(await rig.write(DEAL, verb, [id], batch, context), `${sets.join() || 'no ceiling'}: ${verb}`).not.toContain('yes');
      }
    }
  }, 60_000);

  // One case per person and object: together they are about 600 writes, over 60 s on a loaded runner.
  it.each([
    ['own', DEAL], ['own', CUSTOMER], ['company', DEAL], ['company', PART], ['company', MEMO], ['portal', WIDE],
  ] as const)('a principal with wider rights than the person it acts for has the person\'s, by every verb: %s on %s', async (person, object) => {
    for (const verb of VERBS) {
      const [own, delegated] = await twice(person, async (context) => {
        const answers: string[] = [];
        for (const kind of Object.values(KINDS)) {
          const batch = rig.nextBatch();
          const ids = [await rig.seed(object, person, kind, batch)];
          const told = verb === 'update' || verb === 'delete' ? await rig.told(object, verb, ids[0]!, { ...context }) : null;
          const [answer] = await rig.write(object, verb, ids, batch, context);
          if (told === 'yes') expect(answer, `${person}: ${object}, ${verb}, told yes`).toBe('yes');
          answers.push(answer === 'yes' ? 'yes' : 'no');
        }
        return answers.join();
      }, ['dwp_modify_all']);
      const names = Object.keys(KINDS);
      const beyond = delegated.split(',').flatMap((answer, i) => (answer === 'yes' && own.split(',')[i] !== 'yes' ? [names[i]] : []));
      expect(beyond, `${person}: ${object}, ${verb}`).toEqual([]);
    }
  }, 60_000);

  it('a principal with wider rights than the person it acts for gives nothing away that the person may not give', async () => {
    for (const over of [{ owner_id: FAR }, { owner_id: null }]) {
      expect(await twice('company', async (context) => {
        const id = await rig.seed(DEAL, 'company', KINDS['mine']!, rig.nextBatch());
        return rig.answerOf(() => rig.ql.update(DEAL, { id, ...over }, { context } as never));
      }, ['dwp_modify_all'])).toEqual([REFUSED, REFUSED]);
    }
  }, 60_000);

  it('a right taken from the person after the assistant was connected is taken from the assistant', async () => {
    const reachable = KINDS['my company\'s']!;
    const seedAsk = async (person: string, context: Row, verb: Verb) => {
      const batch = rig.nextBatch();
      const id = await rig.seed(DEAL, person, reachable, batch);
      return (await rig.write(DEAL, verb, [id], batch, { ...context }))[0];
    };
    const connected = await rig.contextOf('company', true);
    const member = await rig.contextOf('org', true);
    for (const verb of VERBS) for (const [person, context] of [['company', connected], ['org', member]] as const) expect(await seedAsk(person, context, verb)).toBe('yes');
    const drop = async (object: string, where: Row) => {
      const found = (await rig.driver.find(object, { where } as never)) as Row[];
      expect(found.length).toBe(1);
      await rig.ql.delete(object, { where: { id: found[0]!.id }, context: { isSystem: true, tenantId: ORG } } as never);
    };
    await drop('sys_user_position', { user_id: 'company' });
    await drop('sys_member', { user_id: 'org' });
    for (const verb of VERBS) for (const [person, context] of [['company', connected], ['org', member]] as const) {
      expect(await seedAsk(person, context, verb), `${person}: ${verb}`).not.toBe('yes');
    }
  }, 60_000);

  it('a person of two companies is followed into both, and into no third', async () => {
    const both = 'unit_and_below';
    await rig.ql.insert('sys_business_unit_member', { user_id: both, business_unit_id: 'south_dept', organization_id: ORG }, { context: { isSystem: true, tenantId: ORG } } as never);
    for (const object of [DEAL, CUSTOMER]) for (const verb of VERBS) for (const [name, kind] of Object.entries(KINDS)) {
      const [own, delegated] = await twice(both, async (context) => {
        const batch = rig.nextBatch();
        return (await rig.write(object, verb, [await rig.seed(object, both, kind, batch)], batch, context))[0]!;
      });
      expect(delegated, `${object}: ${verb} of ${name}`).toBe(own);
    }
    for (const named of ['east', 'south']) {
      const [own, delegated] = await twice(both, (context) => rig.answerOf(() => rig.ql.insert(DEAL, { name: 'new', owning_company_id: named }, { context } as never)));
      expect(delegated, named).toBe(own);
    }
  }, 60_000);
});
