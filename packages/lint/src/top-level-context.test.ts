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
import { validateMappingTargetFields } from './validate-mapping-target-fields.js';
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

/**
 * [#45531] The same three uses where a PACKAGE owns the object. `own` puts the
 * use in a package beside the owner, in that package's run; `union` is the run
 * over the whole stack, whose top level states its own extensions.
 */
describe("another package's object, read with the fields extensions add", () => {
  type From = 'its own package' | 'a third package' | 'the top level' | 'nowhere';
  const placed = (use: Rec, from: From, ext: Rec, owner: Rec = order): { own: Rec; union: Rec } => {
    const body = { id: 'com.example.desk', ...use, ...(from === 'its own package' ? { objectExtensions: [ext] } : {}) };
    const packages: Rec[] = [
      { manifest: { id: 'com.example.orders', objects: [owner, copy] } },
      { manifest: body },
      { manifest: { id: 'com.example.more', ...(from === 'a third package' ? { objectExtensions: [ext] } : {}) } },
    ];
    const top = from === 'the top level' ? { objectExtensions: [ext] } : {};
    return {
      own: { ...body, manifest: body, packages: from === 'the top level' ? [...packages, { manifest: {}, ...top }] : packages },
      union: { objects: [owner, copy], ...use, ...top, packages },
    };
  };
  const rules = (stack: Rec): string[] =>
    [...validateKnowledgeSource(stack), ...validateSourcedMapping(stack), ...validateAgentWriteBack(stack)].map((f) => f.rule);
  const both = (use: Rec, from: From, ext: Rec = extension, owner?: Rec) => {
    const { own, union } = placed(use, from, ext, owner);
    return { own: rules(own), union: rules(union) };
  };

  it.each([
    ['a knowledge source', source('note'), source('nope'), 'knowledge-source-field-unknown'],
    ['a mapping with a source', mapping('seen_at'), mapping('nope_at'), 'sourced-mapping-refused'],
    ['an agent write-back', agent('note'), agent('nope'), 'agent-write-back-field-unknown'],
  ])('%s takes a field an extension adds, and no field nobody defines', (_use, extended, missing, rule) => {
    for (const from of ['its own package', 'a third package', 'the top level'] as const) {
      expect(both(extended, from), from).toEqual({ own: [], union: [] });
      expect(both(missing, from), from).toEqual({ own: [rule], union: [rule] });
    }
    expect(both(extended, 'nowhere')).toEqual({ own: [rule], union: [rule] });
  });

  it('an object the run over the whole stack reads only in its package is read the same', () => {
    // The top level has an object of its own, so the bodies' are not folded beside it.
    const { union } = placed(source('note'), 'the top level', extension);
    expect(rules({ ...union, objects: [copy] })).toEqual([]);
    expect(rules({ ...placed(source('nope'), 'the top level', extension).union, objects: [copy] })).toEqual(['knowledge-source-field-unknown']);
  });

  it("a mapping's target takes a field the top level adds", () => {
    const target = (name: string) => placed(
      { mappings: [{ name: 'pull', targetObject: 'pp_copy', fieldMapping: [{ source: 'x', target: name }] }] },
      'the top level', { extend: 'pp_copy', fields: { note: { type: 'text' } } },
    ).union;
    expect(validateMappingTargetFields(target('note'))).toEqual([]);
    expect(validateMappingTargetFields(target('nope')).map((f) => f.rule)).toEqual(['mapping-target-field-unknown']);
    // An object that declares no field is not judged, and an extension does not change that.
    expect(validateMappingTargetFields({ ...target('nope'), objects: [{ ...copy, fields: {} }] })).toEqual([]);
  });

  // ⛔ Adding a field never refuses a stack that passed: no ruling covers
  // judging a field by a second declaration of it.
  it('a field an extension declares a second time is judged as its owner declares it', () => {
    const again = { extend: 'pp_order', fields: { seen_at: { type: 'text' }, id: { type: 'boolean' }, updated_by: { type: 'text' } } };
    const owner = { ...order, fields: { name: { type: 'text' }, seen_at: { type: 'datetime' } } };
    const near = {
      knowledgeSources: [{
        name: 'orders',
        source: {
          kind: 'object', object: 'pp_order', content: ['name'], metadataFields: ['updated_by'],
          affinity: [{ field: 'updated_by', caller: 'user', mode: 'boost' }],
        },
      }],
    };
    for (const use of [mapping('seen_at'), near]) {
      expect(both(use, 'the top level', again, owner)).toEqual({ own: [], union: [] });
      expect(both(use, 'its own package', again, owner).own).toEqual([]);
    }
  });

  it('a top-level extension the boot does not register adds no field', () => {
    // It names a picklist, and only a package's picklist lets the boot register it.
    const picked = { extend: 'pp_order', fields: { note: { type: 'select', picklist: 'pp_notes' } } };
    const unknown = ['knowledge-source-field-unknown'];
    expect(both(source('note'), 'the top level', picked)).toEqual({ own: unknown, union: unknown });
    const { union } = placed(source('note'), 'the top level', picked);
    const declaring = { manifest: { id: 'com.example.lists', picklists: [{ name: 'pp_notes', options: [] }] } };
    expect(rules({ ...union, packages: [...(union.packages as Rec[]), declaring] })).toEqual([]);
  });

  it('an extension the top level repeats from a package is one extension', () => {
    // A composed stack: the flattened copy of a body's entry stands after the
    // top level's own for the same object, and does not take its place.
    const { union } = placed(source('note'), 'the top level', extension);
    const other = { extend: 'pp_order', fields: { other: { type: 'text' } } };
    const packages = [...(union.packages as Rec[]), { manifest: { id: 'com.example.other', objectExtensions: [other] } }];
    expect(rules({ ...union, packages, objectExtensions: [extension, { ...other }] })).toEqual([]);
  });
});
