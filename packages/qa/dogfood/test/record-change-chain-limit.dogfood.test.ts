// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * At the record-change chain limit, no record is stored without the flows of
 * its object, in the assembled product and for a member's own save: a flow that
 * carries a change up a tree stops at the limit, and every record it changed
 * has had the other flow of that object.
 *
 * The member holds read, create and edit on the object and no authoring grant,
 * and the save goes through the REST door.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { defineFlow, defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { context: { isSystem: true } } as const;
const LEVELS = 20;
const LIMIT = 16;

const node = ObjectSchema.create({
  name: 'tree_node', label: 'Node', pluralLabel: 'Nodes', sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name' }),
    parent: Field.lookup('tree_node', { label: 'Parent' }),
    stage: Field.text({ label: 'Stage' }),
  },
});
const seen = ObjectSchema.create({
  name: 'tree_seen', label: 'Seen', pluralLabel: 'Seen', sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name' }) },
});
const member = PermissionSetSchema.parse({
  name: 'tree_member', label: 'Member',
  objects: { tree_node: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false } },
});

const onDone = (name: string, condition: string, step: Record<string, unknown>) => defineFlow({
  name, label: name, type: 'record_change', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: 'tree_node', triggerType: 'record-after-update', condition } },
    { id: 'step', label: 'Step', ...step },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'step' }, { id: 'e2', source: 'step', target: 'end' }],
} as never);

const app = defineStack({
  manifest: { id: 'com.dogfood.tree', namespace: 'tree', version: '0.0.0', type: 'app', name: 'Tree' },
  requires: ['automation', 'triggers'],
  objects: [node, seen],
  flows: [
    onDone('tree_up', "record.parent != null && record.stage == 'done'", {
      type: 'update_record',
      config: {
        objectName: 'tree_node',
        filter: { id: { dialect: 'cel', source: 'record.parent' } },
        fields: { stage: 'done' },
      },
    }),
    onDone('tree_note', "record.stage == 'done'", {
      type: 'create_record',
      config: { objectName: 'tree_seen', fields: { name: { dialect: 'cel', source: 'record.name' } } },
    }),
  ],
} as never);

type Rows = Array<{ id: string; name: string }>;
interface Data {
  insert(object: string, row: Record<string, unknown>, options: unknown): Promise<{ id: string }>;
  find(object: string, query: Record<string, unknown>, options: unknown): Promise<Rows>;
}

describe('a chain of record-change flows that stops at its limit', () => {
  let stack: VerifyStack;
  let data: Data;

  beforeAll(async () => {
    stack = await bootStack(app, {
      automation: true,
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, member],
        fallbackPermissionSet: member.name,
      }),
      extraPlugins: [new RecordChangeTriggerPlugin()],
    } as never);
    data = stack.kernel.getService<Data>('objectql');
  }, 120_000);

  afterAll(async () => { await stack?.stop(); });

  it('leaves no changed record without the other flow of its object', async () => {
    let parent: string | null = null;
    for (let i = 0; i < LEVELS; i++) {
      parent = (await data.insert('tree_node', { name: `n${i}`, parent }, SYS)).id;
    }
    const token = await stack.signUp('member@tree.test');

    const res = await stack.apiAs(token, 'PATCH', `/data/tree_node/${parent}`, { stage: 'done' });
    expect(res.status).toBe(200);

    const names = async (object: string, where?: Record<string, unknown>) =>
      (await data.find(object, { where, limit: 100 }, SYS)).map((r) => r.name).sort();
    await vi.waitFor(async () => expect(await names('tree_seen')).toHaveLength(LIMIT), { timeout: 10_000 });
    expect(await names('tree_node', { stage: 'done' })).toEqual(await names('tree_seen'));
  }, 60_000);
});
