// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `knowledge-source-where-field-unknown`: a field a knowledge source's
 * `source.where` reads that the object does not define is refused by
 * `os validate` and at the runtime publish gate, with the save door's words
 * (`@objectstack/service-knowledge`, the "does not exist" arm of
 * `admitAuthoredSource`). The fields read are the save door's reading
 * (`selectingFieldsOf`): every condition key and every `{ $field }`
 * comparand, by its first segment, under `$and` / `$or` / `$not` too.
 */

import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN, validateKnowledgeSource } from './validate-knowledge-source.js';
import { explainRule } from './rule-explanations.js';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

const objects = [
  {
    name: 'ticket',
    fields: { title: { type: 'text' }, body: { type: 'textarea' }, status: { type: 'select' } },
  },
];

const source = (where: unknown) => ({
  name: 'support_kb',
  label: 'Support KB',
  source: { kind: 'object', object: 'ticket', content: ['title', 'body'], where },
});

const atValidate = (src: Record<string, unknown>) => {
  const stack = { objects, knowledgeSources: [src] };
  return runAuthoringRules('validate', { parsed: stack, normalized: stack }).filter((f) => /^knowledge-source-/.test(f.rule));
};

const atPublish = (src: Record<string, unknown>) =>
  runRuntimeAuthoringRules({ type: 'knowledge_source', item: src, context: { objects } });

describe('os validate judges the fields a knowledge source\'s `where` reads', () => {
  it.each([
    ['a condition key', { stauts: 'open' }],
    ['a key under $and / $or / $not', { $and: [{ status: 'open' }, { $or: [{ $not: { stauts: 'x' } }] }] }],
    ['a dotted path, by its first segment', { 'stauts.grade': 3 }],
    ['a cross-field comparand', { body: { $eq: { $field: 'stauts' } } }],
  ])('%s naming a field the object does not define prints one error, naming the field and the object', (_label, where) => {
    const findings = atValidate(source(where));
    expect(findings.map((f) => [f.rule, f.severity, f.path])).toEqual([
      [KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN, 'error', 'knowledgeSources[0].source.where'],
    ]);
    expect(findings[0]!.message).toContain("`source.where` reads field 'stauts', which object 'ticket' does not define");
    expect(findings[0]!.message).toContain('Did you mean "status"?');
    expect(findings[0]!.hint).toContain('or remove it from `where`');
  });

  it('an unknown operator is a key that is no logical key and no field: refused, not a pass', () => {
    const findings = atValidate(source({ $nor: [{ status: 'open' }] }));
    expect(findings.map((f) => [f.rule, f.severity])).toEqual([[KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN, 'error']]);
    expect(findings[0]!.message).toContain("reads field '$nor'");
    expect(findings[0]!.message).toContain('not a logical key of the filter (`$and`, `$or`, `$not`)');
  });

  it('each absent field is reported once, however often the `where` reads it', () => {
    const findings = atValidate(source({ stauts: 'open', $or: [{ stauts: 'new' }, { prio: 1 }] }));
    expect(findings.map((f) => f.message.match(/reads field '([^']+)'/)?.[1])).toEqual(['stauts', 'prio']);
  });

  it('CONTROL: declared fields, `id` and injected system columns, and a `where` that is no condition, print nothing', () => {
    expect(atValidate(source({ status: { $in: ['open'] }, id: { $ne: null }, 'owner_id.name': 'x', created_at: { $gt: { $field: 'updated_at' } } }))).toEqual([]);
    expect(atValidate(source('status = open'))).toEqual([]);
    expect(atValidate(source(undefined))).toEqual([]);
  });

  it('the runtime publish gate refuses the same source with the same finding', () => {
    const [cli] = atValidate(source({ stauts: 'open' }));
    const door = atPublish(source({ stauts: 'open' }));
    expect(door.rulesRun).toContain('validateKnowledgeSource');
    expect(door.errors.map((f) => [f.rule, f.message])).toEqual([[cli!.rule, cli!.message]]);
  });

  it('an object the stack does not define is reported once, and its `where` is not judged', () => {
    const stack = { objects, knowledgeSources: [{ ...source({ stauts: 'open' }), source: { kind: 'object', object: 'tickt', content: ['body'], where: { stauts: 'open' } } }] };
    expect(validateKnowledgeSource(stack).map((f) => f.rule)).toEqual(['knowledge-source-object-unknown']);
  });

  it('`os explain` describes the rule', () => {
    expect(explainRule(KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN)?.rule).toBe('knowledge-source-where-field-unknown');
  });
});
