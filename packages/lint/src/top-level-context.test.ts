// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45158] A rule that reads an object only the TOP LEVEL declares, in a run
 * over one package, reads it with every field the running app serves on it: a
 * package's `objectExtensions` and a top-level entry's. The stacks are the
 * shape the CLI's per-package pass hands the rules; its own test
 * (`artifact-packages.test.ts`) holds that the pass builds that shape.
 */

import { describe, expect, it } from 'vitest';

import { topLevelObjectsAsServed } from './top-level-context.js';
import { validateAgentWriteBack } from './validate-agent-write-back.js';
import { validateKnowledgeSource } from './validate-knowledge-source.js';
import { validateSourcedMapping } from './validate-sourced-mapping.js';

type Rec = Record<string, unknown>;

/** A federated object, so one object takes a pull's source, a knowledge source and a write-back. */
const order = {
  name: 'pp_order', label: 'Order', datasource: 'erp',
  external: { remoteName: 'orders', columnMap: { order_no: 'id' } },
  fields: { id: { type: 'text' }, name: { type: 'text' } },
};
const copy = { name: 'pp_copy', label: 'Copy', managedBy: 'synced', fields: { key: { type: 'text' }, seen_at: { type: 'datetime' } } };
const extension = { extend: 'pp_order', fields: { note: { type: 'text' }, seen_at: { type: 'datetime' } } };

/** One package's body as the stack, its own entry and the top level's beside it. */
const run = (body: Rec, objectExtensions: unknown[] = []): Rec => ({
  ...body, manifest: body,
  packages: [{ manifest: body }, { manifest: { objects: [order, copy] }, objectExtensions }],
});
const judge = (use: Rec, from: 'package' | 'top level' | 'nowhere') => {
  const body = { id: 'com.example.desk', ...use, ...(from === 'package' ? { objectExtensions: [extension] } : {}) };
  const stack = run(body, from === 'top level' ? [extension] : []);
  return [...validateKnowledgeSource(stack), ...validateSourcedMapping(stack), ...validateAgentWriteBack(stack)]
    .map((f) => f.rule);
};

const source = (field: string): Rec => ({
  knowledgeSources: [{ name: 'orders', source: { kind: 'object', object: 'pp_order', content: [field] } }],
});
const mapping = (field: string): Rec => ({
  mappings: [{
    name: 'pull', targetObject: 'pp_copy', mode: 'upsert', upsertKey: ['key'],
    fieldMapping: [{ source: 'id', target: 'key' }, { source: field, target: 'seen_at' }],
    datasourceSource: { object: 'pp_order', watermark: { field, start: '2026-01-01T00:00:00Z' }, full: true },
  }],
});
const agent = (field: string): Rec => ({ agents: [{ name: 'triage', writeBack: { object: 'pp_order', field } }] });

describe('an object only the top level declares, read as the app serves it', () => {
  it.each([
    ['a knowledge source', source('note'), source('nope'), 'knowledge-source-field-unknown'],
    ['a mapping with a source', mapping('seen_at'), mapping('nope_at'), 'sourced-mapping-refused'],
    ['an agent write-back', agent('note'), agent('nope'), 'agent-write-back-field-unknown'],
  ])('%s takes a field an extension adds, and no field nobody defines', (_use, extended, missing, rule) => {
    for (const from of ['package', 'top level'] as const) {
      expect(judge(extended, from), from).toEqual([]);
      expect(judge(missing, from), from).toEqual([rule]);
    }
    // Control: with no extension, the same field is one nobody defines.
    expect(judge(extended, 'nowhere')).toEqual([rule]);
  });

  it('the higher priority is the one served, whichever side writes it', () => {
    const typed = (type: string, priority: number) => ({ extend: 'pp_order', priority, fields: { note: { type } } });
    const served = (body: number, top: number) => {
      const stack = run({ id: 'com.example.desk', objectExtensions: [typed('text', body)] }, [typed('number', top)]);
      const [obj] = topLevelObjectsAsServed(stack);
      return (obj!.fields as Rec[]).find((f) => f.name === 'note')!.type;
    };
    expect(served(300, 200)).toBe('text');
    expect(served(200, 300)).toBe('number');
  });

  it('is empty for a stack without that entry', () => {
    expect(topLevelObjectsAsServed({ objects: [order] })).toEqual([]);
    expect(topLevelObjectsAsServed({ packages: [{ manifest: { id: 'com.example.a', objects: [order] } }] })).toEqual([]);
  });
});
