// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A roll-up names no column the platform never returns: the metadata doors,
 * over HTTP on a booted showcase.
 *
 *  - every door that stores an object refuses such a roll-up, `422
 *    INVALID_METADATA` at the key of `summaryOperations` that names the
 *    column: the live save, the draft save, the publish of one draft, the
 *    publish of a package, the rollback to a version, the revert of a package
 *    commit, and an object extension;
 *  - one that is there already (a package's own code, or a column its child
 *    withdrew later) is not computed and fails nothing: the child is written,
 *    and the parent keeps the value it held;
 *  - CONTROL: a roll-up over ordinary columns of the same objects is stored
 *    and computed.
 *
 * The engine's half is pinned column by column in
 * `rollup-readable-columns.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { AppPlugin } from '@objectstack/runtime';
import { defineStack } from '@objectstack/spec';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair, inPair } from './customization-pair.js';

const PKG = 'app.rollup-columns';
const SHOWCASE = 'com.example.showcase';
const SHIPPED = 'rcship_owner';
const DEVICE = 'rcship_device';
const SYS = { context: { isSystem: true } };
const CASE_LIMIT_MS = 60_000;

const rollUp = (object: string, operations: Record<string, unknown> = {}) => ({
  type: 'summary', label: 'N', summaryOperations: { object, function: 'count', ...operations },
});
const object = (name: string, fields: Record<string, unknown> = {}) => ({
  name, label: name, sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' }, ...fields },
});
const devices = (operations: Record<string, unknown>) => rollUp(DEVICE, { relationshipField: 'owner', ...operations });

/** A package that ships the roll-ups in its code. */
const shippingPackage = defineStack({
  manifest: { id: 'com.qa.rcship', namespace: 'rcship', name: 'qa_rcship', version: '1.0.0', type: 'app' },
  objects: [
    object(SHIPPED, {
      by_filter: devices({ filter: { mark: 'x' } }),
      by_rank: devices({ function: 'sum', field: 'rank' }),
      all: devices({}),
    }),
    object(DEVICE, {
      owner: { type: 'lookup', label: 'Owner', reference: SHIPPED },
      mark: { type: 'text', label: 'Mark', internal: true },
      rank: { type: 'number', label: 'Rank', internal: true },
    }),
  ],
} as never);

describe('dogfood: a roll-up names no column the platform never returns', () => {
  let stack: VerifyStack;
  let admin: string;
  let ql: any;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body);
    return { status: res.status, json: (await res.json().catch(() => ({}))) as any };
  };
  const save = (body: { name: string }, query = '') => call('PUT', `/meta/object/${body.name}?package=${PKG}${query}`, body);
  const saved = async (body: { name: string }, query = '') => {
    const res = await save(body, query);
    expect(res.status, JSON.stringify(res.json)).toBe(200);
  };
  const publishPackage = async () => {
    const res = await call('POST', `/packages/${PKG}/publish-drafts`, {});
    expect(res.status, JSON.stringify(res.json)).toBe(200);
    return res.json.data as { outcome: string; failed: Array<{ name: string; code: string }>; commitId?: string };
  };
  const served = async (name: string) => (await call('GET', `/meta/object/${name}`)).json?.item?.fields ?? {};
  const create = async (name: string, body: Record<string, unknown>) => {
    const res = await call('POST', `/data/${name}`, body);
    expect(res.status, JSON.stringify(res.json)).toBe(201);
    return String(res.json.data?.id ?? res.json.record?.id ?? res.json.id);
  };
  const valueOf = async (name: string, id: string) => (await ql.findOne(name, { where: { id }, ...SYS }))?.n;
  const expectRefused = (res: { status: number; json: any }, path: string, column: string) => {
    const wire = JSON.stringify(res.json);
    expect(res.status, wire).toBe(422);
    expect(wire).toContain('INVALID_METADATA');
    expect(wire).toContain(`"path":"${path}"`);
    expect(wire).toContain(`'${column}', a column the platform never returns`);
  };

  /** A child whose `mark` is an ordinary column, or one no read returns. */
  const child = (name: string, of: string, internal = false) => object(name, {
    parent: { type: 'lookup', label: 'Parent', reference: of },
    mark: { type: 'text', label: 'Code', ...(internal ? { internal: true } : {}) },
  });

  beforeAll(async () => {
    stack = await bootShowcase({ extraPlugins: [new AppPlugin(shippingPackage as never)] });
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    const created = await call('POST', '/packages', {
      manifest: { id: PKG, name: 'Roll-up columns', version: '0.1.0', type: 'app', namespace: 'rcol' },
    });
    expect(created.status, JSON.stringify(created.json)).toBe(201);
  }, 240_000);

  afterAll(async () => { await stack?.stop(); });

  for (const [title, operations, key, column] of [
    ['a filter', { filter: { $or: [{ mark: 'x' }, { name: 'x' }] } }, 'filter', `${DEVICE}.mark`],
    ['the column that names the parent', { relationshipField: 'mark' }, 'relationshipField', `${DEVICE}.mark`],
    ['the column it sums', { function: 'sum', field: 'rank' }, 'field', `${DEVICE}.rank`],
  ] as const) {
    it(`a live and a draft save are refused over ${title}, and nothing is stored`, async () => {
      const body = object('rcol_saved', { n: devices(operations) });
      for (const query of ['', '&mode=draft']) {
        expectRefused(await save(body, query), `fields.n.summaryOperations.${key}`, column);
      }
      expect((await call('GET', '/meta/object/rcol_saved')).status).toBe(404);
      expect(JSON.stringify((await call('GET', `/meta/_drafts?package=${PKG}`)).json)).not.toContain('rcol_saved');
    }, CASE_LIMIT_MS);
  }

  it('an object extension is refused', async () => {
    await ensurePair(stack, admin, SHOWCASE);
    const res = await call('PUT', inPair('/meta/object_extension/showcase_account', SHOWCASE), {
      extend: 'showcase_account', label: 'x', fields: { n__c: devices({ filter: { mark: 'x' } }) },
    });
    expectRefused(res, 'fields.n__c.summaryOperations.filter', `${DEVICE}.mark`);
  }, CASE_LIMIT_MS);

  it('the publish of one draft is refused when its child withdrew the column meanwhile', async () => {
    await saved(object('rcol_one'));
    await saved(child('rcol_one_line', 'rcol_one'));
    await saved(object('rcol_one', { n: rollUp('rcol_one_line', { filter: { mark: 'x' } }) }), '&mode=draft');
    await saved(child('rcol_one_line', 'rcol_one', true));
    const res = await call('POST', `/meta/object/rcol_one/publish?package=${PKG}`, {});
    expectRefused(res, 'fields.n.summaryOperations.filter', 'rcol_one_line.mark');
    expect(await served('rcol_one')).not.toHaveProperty('n');
    expect((await call('DELETE', `/meta/object/rcol_one?package=${PKG}&state=draft`)).status).toBeLessThan(500);
    await saved(object('rcol_one'), '&mode=draft&force=true');
    expect((await publishPackage()).outcome).toBe('published');
  }, CASE_LIMIT_MS);

  it('a package publish judges the child as the same batch writes it', async () => {
    await saved(object('rcol_batch', { n: rollUp('rcol_batch_line', { filter: { mark: 'x' } }) }), '&mode=draft');
    await saved(child('rcol_batch_line', 'rcol_batch', true), '&mode=draft');
    const refused = await publishPackage();
    expect(refused.outcome).toBe('refused');
    expect(JSON.stringify(refused.failed)).toContain("'rcol_batch_line.mark', a column the platform never returns");
    expect((await call('GET', '/meta/object/rcol_batch')).status).toBe(404);

    await saved(child('rcol_batch_line', 'rcol_batch'), '&mode=draft');
    expect((await publishPackage()).outcome).toBe('published');
    const id = await create('rcol_batch', { name: 'p' });
    await create('rcol_batch_line', { name: 'l', parent: id, mark: 'x' });
    expect(await valueOf('rcol_batch', id)).toBe(1);
  }, CASE_LIMIT_MS);

  it('a rollback and a revert to a version that holds one are refused', async () => {
    const withRollUp = object('rcol_back', { n: rollUp('rcol_back_line', { filter: { mark: 'x' } }) });
    await saved(object('rcol_back'), '&mode=draft');
    await saved(child('rcol_back_line', 'rcol_back'), '&mode=draft');
    expect((await publishPackage()).outcome).toBe('published');
    await saved(withRollUp, '&mode=draft');
    expect((await publishPackage()).outcome).toBe('published');
    const versions = (await call('GET', '/meta/object/rcol_back/history')).json.events.map((e: any) => e.version);
    await saved(object('rcol_back'), '&mode=draft&force=true');
    const dropped = await publishPackage();
    expect(dropped.outcome).toBe('published');
    await saved(child('rcol_back_line', 'rcol_back', true));

    const rolled = await call('POST', '/meta/object/rcol_back/rollback', { toVersion: Math.max(...versions) });
    expectRefused(rolled, 'fields.n.summaryOperations.filter', 'rcol_back_line.mark');
    const reverted = await call('POST', `/packages/${PKG}/commits/${dropped.commitId}/revert`, {});
    expect(JSON.stringify(reverted.json)).toContain("'rcol_back_line.mark', a column the platform never returns");
    expect(await served('rcol_back')).not.toHaveProperty('n');
  }, CASE_LIMIT_MS);

  it('a stored one whose child withdrew the column later: the child is written, the parent keeps its value', async () => {
    await saved(object('rcol_kept'));
    await saved(child('rcol_kept_line', 'rcol_kept'));
    await saved(object('rcol_kept', { n: rollUp('rcol_kept_line', { filter: { mark: 'x' } }) }));
    const id = await create('rcol_kept', { name: 'p' });
    await create('rcol_kept_line', { name: 'l1', parent: id, mark: 'x' });
    expect(await valueOf('rcol_kept', id)).toBe(1);

    await saved(child('rcol_kept_line', 'rcol_kept', true));
    await create('rcol_kept_line', { name: 'l2', parent: id, mark: 'x' });
    expect(await valueOf('rcol_kept', id)).toBe(1);
    expect(await valueOf('rcol_kept', await create('rcol_kept', { name: 'p2' })) ?? null).toBeNull();
    // Saved again as it stands, it is refused and names the column.
    expectRefused(
      await save(object('rcol_kept', { n: rollUp('rcol_kept_line', { filter: { mark: 'x' } }) })),
      'fields.n.summaryOperations.filter', 'rcol_kept_line.mark',
    );
  }, CASE_LIMIT_MS);

  it('a draft whose filter reaches an object that is itself a draft is judged at the publish', async () => {
    const person = (internal: boolean) => object('rcol_reach_person', { mark: { type: 'text', label: 'Mark', ...(internal ? { internal: true } : {}) } });
    await saved(object('rcol_reach'));
    await saved(person(true));
    await saved({ ...child('rcol_reach_line', 'rcol_reach'), fields: {
      ...child('rcol_reach_line', 'rcol_reach').fields, person: { type: 'lookup', label: 'Person', reference: 'rcol_reach_person' },
    } } as never);
    const withRollUp = object('rcol_reach', { n: rollUp('rcol_reach_line', { filter: { person: { mark: 'x' } } }) });
    expectRefused(await save(withRollUp, '&mode=draft'), 'fields.n.summaryOperations.filter', 'rcol_reach_person.mark');

    await saved(person(false), '&mode=draft');
    await saved(withRollUp, '&mode=draft');
    await saved(person(true), '&mode=draft');
    const refused = await publishPackage();
    expect(refused.outcome).toBe('refused');
    expect(JSON.stringify(refused.failed)).toContain("'rcol_reach_person.mark', a column the platform never returns");
    await saved(person(false), '&mode=draft');
    expect((await publishPackage()).outcome).toBe('published');
  }, CASE_LIMIT_MS);

  it('CONTROL: a comparison of two columns of a related object is stored and computed', async () => {
    const person = object('rcol_pair_person', { team: { type: 'text', label: 'Team' }, home_team: { type: 'text', label: 'Home team' } });
    await saved(person);
    await saved(object('rcol_pair'));
    const line = child('rcol_pair_line', 'rcol_pair');
    await saved({ ...line, fields: { ...line.fields, person: { type: 'lookup', label: 'Person', reference: 'rcol_pair_person' } } } as never);
    const filter = { person: { team: { $eq: { $field: 'home_team' } } } };
    for (const query of ['&mode=draft', '']) await saved(object('rcol_pair', { n: rollUp('rcol_pair_line', { filter }) }), query);
    const id = await create('rcol_pair', { name: 'p' });
    for (const home_team of ['red', 'blue']) {
      await create('rcol_pair_line', { name: home_team, parent: id, person: await create('rcol_pair_person', { name: home_team, team: 'red', home_team }) });
    }
    expect(await valueOf('rcol_pair', id)).toBe(1);
  }, CASE_LIMIT_MS);

  it('a package ships them: its child is written, and its other roll-up of the same child is computed', async () => {
    const id = await create(SHIPPED, { name: 'p' });
    await create(DEVICE, { name: 'd', owner: id, mark: 'x', rank: 3 });
    const row = await ql.findOne(SHIPPED, { where: { id }, ...SYS });
    expect([row.by_filter ?? null, row.by_rank ?? null, row.all]).toEqual([null, null, 1]);
  }, CASE_LIMIT_MS);
});
