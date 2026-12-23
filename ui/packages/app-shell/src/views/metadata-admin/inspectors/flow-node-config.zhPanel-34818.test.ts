// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#34818 item 5 — the decision and approval panels read no English
 * in zh-CN: every label, help, option and prose placeholder the inspector
 * draws for them goes through the zh table, and the approval words
 * `quorum` / `per_group` are said in Chinese. Example literals (a CEL
 * expression, a number, a field name) stay as written. en-US is the control:
 * the table is a no-op there.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApprovalNodeConfigSchema, DecisionConfigSchema, SCREEN_FIELD_TYPES, SCREEN_FIELD_TYPE_SYNONYMS, ScreenFieldConfigSchema } from '@objectstack/spec/automation';
import { fieldsForNodeType, localizeFlowFields, type FlowConfigColumn, type FlowConfigField } from './flow-node-config.js';
import { jsonSchemaToFlowFields } from './json-schema-to-fields.js';

const CJK = /[㐀-鿿]/;

/** Placeholders that are example literals, not prose: left as written on purpose. */
const LITERAL_PLACEHOLDERS = new Set(['expiring_deals.length > 0', 'amount > 10000', '1', '3', '24', 'approval_status']);

/** Every visible string of a field, with where it sits. */
function strings(field: FlowConfigField): Array<[string, string]> {
  const out: Array<[string, string]> = [[`${field.id}.label`, field.label]];
  if (field.help) out.push([`${field.id}.help`, field.help]);
  if (field.placeholder && !LITERAL_PLACEHOLDERS.has(field.placeholder)) out.push([`${field.id}.placeholder`, field.placeholder]);
  for (const o of field.options ?? []) out.push([`${field.id}.opt.${o.value}`, o.label]);
  for (const c of field.columns ?? []) {
    out.push([`${field.id}.col.${c.key}.label`, c.label]);
    if (c.help) out.push([`${field.id}.col.${c.key}.help`, c.help]);
    if (c.placeholder && !LITERAL_PLACEHOLDERS.has(c.placeholder)) out.push([`${field.id}.col.${c.key}.placeholder`, c.placeholder]);
    for (const o of c.options ?? []) out.push([`${field.id}.col.${c.key}.opt.${o.value}`, o.label]);
  }
  return out;
}

describe('zh-CN decision and approval panels (objectstack#34818 item 5)', () => {
  it.each(['decision', 'approval'])('every %s string reads Chinese', (type) => {
    const english = strings(fieldsForNodeType(type)[0]!).length; // the table is non-empty
    expect(english).toBeGreaterThan(0);
    const leftEnglish = localizeFlowFields(type, fieldsForNodeType(type), 'zh-CN')
      .flatMap(strings)
      .filter(([, text]) => !CJK.test(text));
    expect(leftEnglish).toEqual([]);
  });

  // The fields as the engine publishes them online: the installed contract's
  // own JSON Schema, whose descriptions are the help (the live panel drew
  // `excludeSubmitter`, `fallbackApprovers` and the approver columns' help in
  // English before this pin).
  it.each([
    ['approval', ApprovalNodeConfigSchema],
    ['decision', DecisionConfigSchema],
  ] as const)('every served %s string reads Chinese', (type, schema) => {
    const served = jsonSchemaToFlowFields(z.toJSONSchema(schema, { io: 'input' }))!;
    expect(served.length).toBeGreaterThan(0);
    const leftEnglish = localizeFlowFields(type, served, 'zh-CN')
      .flatMap(strings)
      .filter(([, text]) => !CJK.test(text));
    expect(leftEnglish).toEqual([]);
  });

  it('the approval words are said in Chinese, not as `quorum` / `per_group`', () => {
    const all = localizeFlowFields('approval', fieldsForNodeType('approval'), 'zh-CN').flatMap(strings);
    expect(all.filter(([, text]) => /quorum|per_group/.test(text))).toEqual([]);
  });

  it('the approvers help says the node comes with both connections', () => {
    const [approvers] = localizeFlowFields('approval', fieldsForNodeType('approval'), 'zh-CN');
    expect(approvers!.help).toContain('自带「通过」和「驳回」两条连线');
    const [en] = fieldsForNodeType('approval');
    expect(en!.help).toContain('comes with an "approve" and a "reject" connection');
    expect(en!.help).not.toMatch(/Wire the node/);
  });

  it('control: en-US draws the English table unchanged', () => {
    const en = fieldsForNodeType('approval');
    expect(localizeFlowFields('approval', en, 'en-US')).toBe(en);
    const mode = fieldsForNodeType('decision').find((f) => f.id === 'mode')!;
    expect(mode.label).toBe('Branch mode');
  });
});

describe('zh-CN screen field editor (objectstack#43580)', () => {
  /** Every visible string of a column and of the columns nested in it. */
  const columnStrings = (columns: FlowConfigColumn[] = [], at = 'fields'): Array<[string, string]> =>
    columns.flatMap((c): Array<[string, string]> => [
      [`${at}.${c.key}.label`, c.label],
      ...(c.help ? [[`${at}.${c.key}.help`, c.help] as [string, string]] : []),
      ...(c.options ?? []).map((o): [string, string] => [`${at}.${c.key}.opt.${o.value}`, o.label]),
      ...columnStrings(c.columns, `${at}.${c.key}`),
    ]);

  const screenFields = (fields: FlowConfigField[]) =>
    localizeFlowFields('screen', fields, 'zh-CN').find((f) => f.id === 'fields')!;

  /**
   * The repeater as the engine serves it: one column per key the contract
   * declares, titled and described in English. The descriptor itself lives in
   * the automation service, whose own test holds its keys equal to the contract's.
   */
  const served = jsonSchemaToFlowFields({
    type: 'object',
    properties: {
      fields: {
        type: 'array',
        items: {
          type: 'object',
          properties: Object.fromEntries(
            Object.keys((ScreenFieldConfigSchema as unknown as { shape: object }).shape).map((key) => [key, {
              title: `English ${key}`,
              description: `English help for ${key}.`,
              type: 'string',
              ...(key === 'type' ? { enum: [...SCREEN_FIELD_TYPES], xEnumDeprecated: [...SCREEN_FIELD_TYPE_SYNONYMS] } : {}),
              ...(key === 'options'
                ? { type: 'array', items: { type: 'object', properties: { value: { title: 'Value', description: 'Stored value.' }, label: { type: 'string', title: 'Label' } } } }
                : {}),
            }]),
          ),
        },
      },
    },
  })!;

  /** Keys the served form describes in no words of its own, so the table needs no help for them. */
  const NO_SERVED_HELP = new Set(['name', 'label', 'required', 'placeholder', 'visibleWhen'].map((k) => `fields.${k}.help`));

  it('every column, option and nested column of the served form reads Chinese', () => {
    const all = columnStrings(screenFields(served).columns);
    expect(all.some(([at]) => at === 'fields.options.value.label')).toBe(true);
    expect(all.filter(([at, text]) => !CJK.test(text) && !NO_SERVED_HELP.has(at))).toEqual([]);
  });

  it('the offline form offers the same types in the same words, none of them a second name', () => {
    const typeOf = (field: FlowConfigField) => field.columns!.find((c) => c.key === 'type')!;
    const offline = typeOf(screenFields(fieldsForNodeType('screen')));
    expect(offline.kind).toBe('select');
    expect(offline.options).toEqual(typeOf(screenFields(served)).options);
    expect(offline.options!.map((o) => o.value)).toEqual(
      SCREEN_FIELD_TYPES.filter((t) => !(SCREEN_FIELD_TYPE_SYNONYMS as readonly string[]).includes(t)),
    );
    expect(offline.help).toMatch(CJK);
  });
});
