// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { FormFieldSchema } from './view.zod';
import { agentForm } from '../ai/agent.metadata-form';
import { aiContextForm } from '../ai/ai-context.metadata-form';
import { AGENT_WRITE_BACK_FIELD_TYPES } from '../ai/agent.zod';
import { AI_CONTEXT_BODY_FIELD_TYPES } from '../ai/ai-context.zod';

/**
 * #41517 — a field picker row declares the field types it accepts, so Studio's
 * picker offers only the fields an agent can write its answer into (#41697).
 */
describe('FormField.acceptedFieldTypes (#41517)', () => {
  it('is an authorable key: a field-ref row declaring field types parses with nothing refused', () => {
    const parsed = FormFieldSchema.safeParse({ field: 'field', widget: 'field-ref', dependsOn: 'object', acceptedFieldTypes: ['text', 'markdown'] });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.acceptedFieldTypes).toEqual(['text', 'markdown']);
  });

  it('refuses a value that is not a field type, and an empty set', () => {
    const unknown = FormFieldSchema.safeParse({ field: 'field', widget: 'field-ref', acceptedFieldTypes: ['longtext'] });
    expect(unknown.success).toBe(false);
    expect(unknown.error?.issues.map((i) => i.path.join('.'))).toEqual(['acceptedFieldTypes.0']);
    const empty = FormFieldSchema.safeParse({ field: 'field', widget: 'field-ref', acceptedFieldTypes: [] });
    expect(empty.success).toBe(false);
    expect(empty.error?.issues.map((i) => i.path.join('.'))).toEqual(['acceptedFieldTypes']);
  });

  it('is optional: a row without it parses as before', () => {
    const parsed = FormFieldSchema.safeParse({ field: 'field', widget: 'field-ref', dependsOn: 'object' });
    expect(parsed.success).toBe(true);
    expect(parsed.success && 'acceptedFieldTypes' in parsed.data).toBe(false);
  });
});

type Row = { field: string; widget?: string; acceptedFieldTypes?: readonly string[]; fields?: Array<string | Row> };
const rowAt = (form: { sections?: Array<{ fields?: Array<string | Row> }> }, path: string[]): Row | undefined => {
  let rows: Array<string | Row> = (form.sections ?? []).flatMap((s) => s.fields ?? []);
  let found: Row | undefined;
  for (const key of path) {
    found = rows.find((r): r is Row => typeof r !== 'string' && r.field === key);
    rows = found?.fields ?? [];
  }
  return found;
};

describe('the two forms that declare it (#41517, #41697)', () => {
  it('the agent write-back field pickers accept the write-back field types', () => {
    expect(rowAt(agentForm, ['writeBack', 'field'])).toMatchObject({
      widget: 'field-ref',
      acceptedFieldTypes: [...AGENT_WRITE_BACK_FIELD_TYPES],
    });
    // #41535: each row of the `fields` repeater.
    expect(rowAt(agentForm, ['writeBack', 'fields', 'field'])).toMatchObject({
      widget: 'field-ref',
      acceptedFieldTypes: [...AGENT_WRITE_BACK_FIELD_TYPES],
    });
  });

  it('the context pack body field picker accepts the body field types', () => {
    expect(rowAt(aiContextForm, ['body', 'field'])).toMatchObject({
      widget: 'field-ref',
      acceptedFieldTypes: [...AI_CONTEXT_BODY_FIELD_TYPES],
    });
  });
});
