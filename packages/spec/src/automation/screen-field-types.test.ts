// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A screen field's `type` is a closed set: the types a screen has a control
 * for. The key was an open string, so a display label (`文本`), a typo
 * (`textt`) or an object field type no screen draws (`rating`) published and
 * drew a plain text input.
 *
 * Two directions, and the second one is the upgrade: a new word outside the
 * set is refused at every door that judges a flow, and a stored flow that
 * already carries one is healed on read instead of stopping.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { applyConversionsToFlow, applyConversionsToStoredItem } from '../conversions/index.js';
import { ScreenFieldConfigSchema } from './builtin-node-config.zod';
import { FlowSchema } from './flow.zod';
import { SCREEN_FIELD_TYPES, SCREEN_FIELD_TYPE_SYNONYMS } from './screen-field-types';

/** What a member needs beside it to parse. */
const BESIDE: Record<string, Record<string, unknown>> = {
  lookup: { reference: 'crm_account' },
  record_link: { reference: 'crm_account', defaultValue: { dialect: 'cel', source: 'account_id' } },
};

const flowWith = (field: Record<string, unknown>) => ({
  name: 'request_budget',
  label: 'Request budget',
  type: 'screen',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'ask', type: 'screen', label: 'Ask', config: { fields: [{ name: 'purpose', ...field }] } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'ask' },
    { id: 'e2', source: 'ask', target: 'end' },
  ],
});

const OUTSIDE = ['文本', 'textt', 'rating', 'multiselect', 'Number', 'text ', ''];

describe('screen field `type` — what parses', () => {
  it.each(SCREEN_FIELD_TYPES)('accepts `%s`', (type) => {
    const parsed = ScreenFieldConfigSchema.safeParse({ name: 'x', type, ...BESIDE[type] });
    expect(parsed.error?.issues ?? []).toEqual([]);
  });

  it('accepts a field with no `type`, and writes none', () => {
    const parsed = ScreenFieldConfigSchema.parse({ name: 'x' });
    expect(parsed).toEqual({ name: 'x' });
  });
});

describe('screen field `type` — what is refused', () => {
  it.each(OUTSIDE)('refuses %j at the key, quoting it and listing the types to pick from', (type) => {
    const parsed = FlowSchema.safeParse(flowWith({ type }));
    expect(parsed.success).toBe(false);
    const issue = parsed.error!.issues.find((i) => i.path.join('.') === 'nodes.1.config.fields.0.type');
    expect(issue, JSON.stringify(parsed.error!.issues)).toBeDefined();
    expect(issue!.message).toContain(JSON.stringify(type));
    for (const offered of SCREEN_FIELD_TYPES) {
      const isSynonym = (SCREEN_FIELD_TYPE_SYNONYMS as readonly string[]).includes(offered);
      expect(issue!.message.includes(`\`${offered}\``), offered).toBe(!isSynonym);
    }
    expect(issue!.message).not.toMatch(/#\d{3,5}\b/);
  });

  it('refuses a value that is not a word', () => {
    const parsed = ScreenFieldConfigSchema.safeParse({ name: 'x', type: 7 });
    expect(parsed.error!.issues.map((i) => i.path.join('.'))).toEqual(['type']);
  });
});

describe('screen field `type` — what a designer is told', () => {
  it('publishes the set, with the synonyms marked as accepted and not offered', () => {
    const schema = z.toJSONSchema(ScreenFieldConfigSchema as unknown as z.ZodType, { io: 'input' }) as unknown as {
      properties: { type: { enum: string[]; xEnumDeprecated: string[] } };
    };
    expect(schema.properties.type.enum).toEqual([...SCREEN_FIELD_TYPES]);
    expect(schema.properties.type.xEnumDeprecated).toEqual([...SCREEN_FIELD_TYPE_SYNONYMS]);
  });
});

describe('screen field `type` — a flow stored before the set closed', () => {
  it.each(OUTSIDE)('heals %j on read, and the healed flow parses', (type) => {
    const stored = flowWith({ type });
    const healed = applyConversionsToStoredItem('flow', stored);
    expect(FlowSchema.safeParse(healed).error?.issues ?? []).toEqual([]);
    // Idempotent: a second pass hands the same flow back.
    expect(applyConversionsToStoredItem('flow', healed)).toBe(healed);
  });

  it('keeps what the field drew: a case variant becomes the member, any other word leaves', () => {
    const typeOf = (field: Record<string, unknown>) => {
      const healed = applyConversionsToStoredItem('flow', flowWith(field)) as ReturnType<typeof flowWith>;
      return (healed.nodes[1]!.config!.fields[0] as { type?: string }).type;
    };
    expect(typeOf({ type: 'Number' })).toBe('number');
    expect(typeOf({ type: 'Lookup', reference: 'crm_account' })).toBe('lookup');
    // These drew a text input: a lookup needs its target, and `record_link` is matched exactly.
    expect(typeOf({ type: 'Lookup' })).toBeUndefined();
    expect(typeOf({ type: 'Lookup', reference: '  ' })).toBeUndefined();
    expect(typeOf({ type: 'Record_Link' })).toBeUndefined();
    expect(typeOf({ type: '文本' })).toBeUndefined();
  });

  it('keeps a field that drew the option picker free of a value check its options cannot pass', () => {
    const typeOf = (field: Record<string, unknown>) => {
      const healed = applyConversionsToStoredItem('flow', flowWith(field)) as ReturnType<typeof flowWith>;
      return (healed.nodes[1]!.config!.fields[0] as { type?: string }).type;
    };
    const options = [{ value: 'low', label: 'Low' }];
    expect(typeOf({ type: 'Number', options })).toBeUndefined();
    expect(typeOf({ type: 'Text', options: [{ value: 1, label: 'One' }] })).toBeUndefined();
    expect(typeOf({ type: 'Boolean', options })).toBeUndefined();
    // An empty list draws no picker.
    expect(typeOf({ type: 'Number', options: [] })).toBe('number');
    // The picker's own member, and the two kinds the console draws before it looks at `options`.
    expect(typeOf({ type: 'Select', options })).toBe('select');
    expect(typeOf({ type: 'File', options })).toBe('file');
    expect(typeOf({ type: 'Lookup', reference: 'crm_account', options })).toBe('lookup');
    expect(typeOf({ type: 'Lookup', options })).toBeUndefined();
  });

  it.each(SCREEN_FIELD_TYPES.flatMap((type) => {
    const variant = type.toUpperCase();
    return [{ type: variant }, { type: variant, reference: '  ' }, { type: variant, reference: 'crm_account' }];
  }))('heals the case variant %j into a flow that parses', (field) => {
    const healed = applyConversionsToStoredItem('flow', flowWith(field));
    expect(FlowSchema.safeParse(healed).error?.issues ?? []).toEqual([]);
  });

  it('reports each edit by the word, the field, the screen and the flow', () => {
    const notices: { from: string; to: string; path: string }[] = [];
    applyConversionsToStoredItem('flow', flowWith({ type: 'textt' }), { onNotice: (n) => notices.push(n) });
    expect(notices).toEqual([expect.objectContaining({
      from: 'type "textt" on field \'purpose\' of screen \'ask\' in flow \'request_budget\'',
      to: '(removed)',
      path: 'flows[0].nodes[1].config.fields[0].type',
    })]);
  });

  it('does not run for an author: the authoring pass leaves the word to the refusal', () => {
    const authored = flowWith({ type: '文本' });
    expect(applyConversionsToFlow(authored, { includeRetired: false })).toEqual(authored);
  });
});
