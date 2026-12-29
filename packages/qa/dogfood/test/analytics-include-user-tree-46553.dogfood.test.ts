// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#46553] A dataset that joins through a `user` or a `tree` field, through the
// real stack: saved at the metadata door, queried over HTTP, read as somebody
// who may not see everything the join reaches.
//
// Such a dataset was saved without a word and then refused by every query. Now
// it is answered, and a join through a `user` field opens `sys_user` to a
// dataset. So each answer is held against the one a `lookup` with the same ids
// to the same object gives the same reader: the same rows, and the same refusal
// for a field that reader may not read, a masked one and an internal one.
//
// Run on both strategies: the read rules reach the joined object by a different
// road on each.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, RLS } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ensurePair } from './customization-pair.js';

const APP = 'com.dogfood.include-types';
const TASK = 'inc_task';
const FOLDER = 'inc_folder';
const SYS = { context: { isSystem: true } } as const;

/** Stored values no answer to the member may hold. */
const HIDDEN = 'hidden-planted-1';
const MASKED = 'masked-planted-2';
const INTERNAL = 'internal-planted-3';
const OTHERS = 'Planted Unreadable Record';

const rowsAll = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
/** Reads the tasks they created and, by the platform's own rule, the users of their organization; one field less of each. */
const MEMBER = PermissionSetSchema.parse({
  name: 'inc_member',
  label: 'Member',
  objects: { [TASK]: rowsAll, [FOLDER]: rowsAll, sys_user: { allowRead: true } },
  fields: {
    [`${TASK}.hidden_note`]: { readable: false, editable: false },
    'sys_user.inc_hidden': { readable: false, editable: false },
  },
  rowLevelSecurity: [RLS.ownerPolicy(TASK, 'created_by')],
});

const app = defineStack({
  manifest: { id: APP, namespace: 'inc', version: '0.0.0', type: 'app', name: 'Include types fixture' },
  objects: [
    ObjectSchema.create({
      name: FOLDER, label: 'Folder', pluralLabel: 'Folders', sharingModel: 'public_read_write',
      fields: { name: Field.text({ label: 'Name', required: true }) },
    }),
    ObjectSchema.create({
      name: TASK, label: 'Task', pluralLabel: 'Tasks', sharingModel: 'public_read_write',
      fields: {
        name: Field.text({ label: 'Name', required: true }),
        hidden_note: Field.text({ label: 'Hidden note' }),
        masked_note: Field.text({ label: 'Masked note', maskingRule: { keepHead: 1, keepTail: 1 } }),
        internal_note: Field.text({ label: 'Internal note', internal: true }),
        above: { type: 'tree', label: 'Above' } as never,
        above_link: Field.lookup(TASK, { label: 'Above (lookup)' }),
        person: Field.user({ label: 'Person' }),
        person_link: Field.lookup('sys_user', { label: 'Person (lookup)' }),
        folder: Field.masterDetail(FOLDER, { label: 'Folder' }),
        folder_link: Field.lookup(FOLDER, { label: 'Folder (lookup)' }),
      },
    }),
  ],
  objectExtensions: [{
    extend: 'sys_user',
    fields: {
      inc_hidden: { type: 'text', label: 'Hidden' },
      inc_masked: { type: 'text', label: 'Masked', maskingRule: { keepHead: 1, keepTail: 1 } },
    },
  }],
} as never);

const datasetOver = (via: string, column: string, value = 'any') => ({
  name: `inc_by_${via}`,
  label: `By ${via}`,
  object: TASK,
  include: [via],
  dimensions: [
    { name: 'task', label: 'Task', field: 'name', type: 'string' },
    { name: 'joined', label: 'Joined', field: `${via}.${column}`, type: 'string' },
  ],
  measures: [
    { name: 'tasks', label: 'Tasks', aggregate: 'count' },
    { name: 'matched', label: 'Matched', aggregate: 'count', filter: { [`${via}.${column}`]: value } },
  ],
});

/** The relation, the `lookup` with the same ids, and the joined object's protected fields. */
const RELATIONS = [
  { type: 'tree', via: 'above', twin: 'above_link', hidden: 'hidden_note', masked: 'masked_note', internal: 'internal_note' },
  { type: 'user', via: 'person', twin: 'person_link', hidden: 'inc_hidden', masked: 'inc_masked', internal: 'dev_seed_credential' },
] as const;

const PATHS = {
  native: undefined,
  engine: { queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) },
};

describe.each(Object.entries(PATHS))('dogfood: a dataset joins through a user and a tree field (%s path)', (_path, options) => {
  let stack: VerifyStack;
  let admin: string;
  let member: string;

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, MEMBER], fallbackPermissionSet: MEMBER.name }),
      ...(options ? { analytics: new AnalyticsServicePlugin(options as never) } : {}),
    });
    admin = await stack.signIn();
    member = await stack.signUp('inc-member@verify.test');
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    const uid = async (email: string) => (await ql.findOne('sys_user', { where: { email }, ...SYS })).id as string;
    const [adminId, memberId] = [await uid('admin@objectos.ai'), await uid('inc-member@verify.test')];
    // A user of no organization: the member may not read them.
    const stranger = (await ql.insert('sys_user', { name: OTHERS, email: 'stranger@verify.test', inc_hidden: HIDDEN, inc_masked: MASKED }, SYS)).id as string;
    await ql.update('sys_user', { id: memberId, name: 'Member', inc_hidden: `${HIDDEN}-own`, inc_masked: `${MASKED}-own` }, SYS);
    const folder = (await ql.insert(FOLDER, { name: 'Folder', created_by: adminId }, SYS)).id;
    const notes = { hidden_note: HIDDEN, masked_note: MASKED, internal_note: INTERNAL };
    const task = async (name: string, owner: string, above: string | null, person: string) => (await ql.insert(TASK, {
      name, ...notes, above, above_link: above, person, person_link: person, folder, folder_link: folder, created_by: owner,
    }, SYS)).id as string;
    // The member's own tasks hang below one of theirs and below one they cannot read.
    const theirs = await task(OTHERS, adminId, null, adminId);
    const own = await task('own root', memberId, null, memberId);
    await task('below own', memberId, own, memberId);
    await task('below theirs', memberId, theirs, stranger);
    // The admin is held to their own tasks by the same rule, and may read all that this one joins.
    await task('admin task', adminId, theirs, stranger);
  }, 120_000);

  afterAll(async () => {
    await stack?.stop();
  });

  const query = async (token: string, dataset: string | object, selection: unknown) => {
    const named = typeof dataset === 'string' ? { datasetName: dataset } : { dataset };
    const res = await stack.apiAs(token, 'POST', '/analytics/dataset/query', { ...named, selection });
    const text = await res.text();
    const body = JSON.parse(text) as { code?: string; error?: { code?: string }; rows?: Array<Record<string, unknown>> };
    const rows = body.rows?.map((r) => JSON.stringify(r)).sort();
    return { status: res.status, code: body.code ?? body.error?.code, rows, text };
  };
  const answer = ({ status, code, rows }: Awaited<ReturnType<typeof query>>) => ({ status, code, rows });

  it('premise: the member reads neither the record above one of their tasks nor its person', async () => {
    for (const object of [TASK, 'sys_user']) {
      const { records } = (await (await stack.apiAs(member, 'GET', `/data/${object}`)).json()) as { records: Array<{ name: string }> };
      expect(records.length).toBeGreaterThan(0);
      expect(records.map((record) => record.name)).not.toContain(OTHERS);
    }
  });

  it.each(['above', 'person', 'folder', 'folder_link'])('include: [%s] is saved at the metadata door and answers its queries', async (via) => {
    const dataset = datasetOver(via, 'name');
    // Asked by name below, so it is the saved one that answers.
    const saved = await stack.apiAs(admin, 'PUT', `/meta/dataset/${dataset.name}?package=${await ensurePair(stack, admin, APP)}`, dataset);
    expect(saved.status, await saved.clone().text()).toBe(200);
    const asked = await query(admin, dataset.name, { dimensions: ['task', 'joined'], measures: ['tasks'] });
    expect(asked.status, asked.text).toBe(200);
    const rows = asked.rows!.map((row) => JSON.parse(row) as { task: string; joined: unknown });
    expect(rows.find(({ task }) => task === 'admin task')?.joined).toBe(via.startsWith('folder') ? 'Folder' : OTHERS);
  });

  describe.each(RELATIONS)('$type', ({ via, twin, hidden, masked, internal }) => {
    it('the reader sees of the joined records what a lookup shows them, and nothing of one they cannot read', async () => {
      const selection = { dimensions: ['task', 'joined'], measures: ['tasks', 'matched'] };
      const own = await query(member, datasetOver(via, 'name', OTHERS), selection);
      expect(own.status, own.text).toBe(200);
      expect(own.rows!.join()).not.toContain(OTHERS);
      expect(own.rows!.join()).toContain('below own');
      expect(answer(own)).toEqual(answer(await query(member, datasetOver(twin, 'name', OTHERS), selection)));
      // The admin does see it, so the join is what is asked here.
      expect((await query(admin, datasetOver(via, 'name', OTHERS), selection)).rows!.join()).toContain(OTHERS);
    });

    it.each([
      ['a field the reader may not read', hidden, HIDDEN],
      ['a masked field', masked, MASKED],
      ['an internal field', internal, INTERNAL],
    ])('%s is refused as a dimension, a filter of the reader and a filter of a measure, as over a lookup', async (_, column, value) => {
      for (const selection of [
        { dimensions: ['joined'], measures: ['tasks'] },
        { dimensions: ['task'], measures: ['tasks'], runtimeFilter: { joined: value } },
        { dimensions: ['task'], measures: ['matched'] },
      ]) {
        const own = await query(member, datasetOver(via, column, value), selection);
        const twins = await query(member, datasetOver(twin, column, value), selection);
        expect(answer(own)).toEqual(answer(twins));
        expect(own, own.text).toMatchObject(column === internal ? { status: 400, code: 'INVALID_FIELD' } : { status: 403, code: 'PERMISSION_DENIED' });
      }
    });
  });
});
