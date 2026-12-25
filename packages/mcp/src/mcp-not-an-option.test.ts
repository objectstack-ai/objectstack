// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45413] A choice field filtered by a value that is none of its options, such
 * as an option's label, is noted beside the answer of `query_records`,
 * `aggregate_records` and a `delete_records` preview: `notAnOption` and
 * `ifNotAnOption`. What counts as such a value is the shared reading's
 * (`filterValuesNotAnOption`, `@objectstack/core`, and its test); here is what
 * each tool hands it and what each answer keeps.
 */

import { describe, expect, it } from 'vitest';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import type { McpDataBridge } from './mcp-http-tools.js';

const OBJECT = 'crm_deal';
const stage = (won: string) => ({
  name: 'stage',
  type: 'select',
  options: [{ value: 'open', label: 'Open' }, { value: 'closed_won', label: won }],
});
const served = (won: string, fields: Record<string, unknown> = { stage: stage(won) }) => ({
  name: OBJECT,
  label: 'Deal',
  fields: { id: { name: 'id', type: 'text' }, amount: { name: 'amount', type: 'number' }, ...fields },
});

interface Case { locales?: string[]; definition?: () => unknown; localized?: () => unknown }

/** A door that answers every read, and records the filters it was handed and the definitions it was asked for. */
function rig({ locales = ['en'], definition = () => served('Closed Won'), localized = definition }: Case = {}) {
  const wheres: unknown[] = [];
  const definitions: string[] = [];
  const bridge: McpDataBridge = {
    async listObjects() { return [{ name: OBJECT }]; },
    async describeObject() { return { name: OBJECT, fields: [] }; },
    async servedObjectDefinitionOf() { definitions.push('served'); return definition() as Record<string, unknown>; },
    async localizedObjectDefinitionOf() { definitions.push('localized'); return localized() as Record<string, unknown>; },
    async userTextLocales() { return locales; },
    async query(_object, o) { wheres.push(o?.where); return { records: [{ id: 'd1', stage: 'open' }], total: 1 }; },
    async aggregate(_object, o) { wheres.push(o.where); return [{ n: 0 }]; },
    async aggregateGroups(_object, o) { wheres.push(o.where); return { rows: [{ n: 0 }], totalGroups: 1 }; },
    async callerPrincipal() { return { principalKind: 'human' as const }; },
    async get() { return null; },
    async create() { return {}; },
    async update() { return {}; },
    async remove() { return { success: true }; },
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { objectName: OBJECT, ...args } } };
    const res = await new MCPServerRuntime({ name: 't', version: '1.0.0' }).handleHttpRequest(
      new Request('http://localhost/api/v1/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify(body),
      }),
      { bridge, parsedBody: body },
    );
    return JSON.parse(((await res.json()) as any).result.content[0].text);
  };
  return { call, wheres, definitions };
}

const COUNT = [{ function: 'count', alias: 'n' }];
/** Each tool with `where`, and where its answer carries the note. */
const TOOLS: ReadonlyArray<[string, string, Record<string, unknown>, (answer: any) => any]> = [
  ['query_records', 'query_records', {}, (a) => a],
  ['aggregate_records', 'aggregate_records', { aggregations: COUNT }, (a) => a],
  ['aggregate_records with an order and a cut', 'aggregate_records', { aggregations: COUNT, orderBy: [{ field: 'n', order: 'desc' }], limit: 1 }, (a) => a],
  ['a delete_records preview', 'delete_records', {}, (a) => a.preview],
];
const NOTE = [{ field: 'stage', values: [{ value: 'Closed Won', storedValue: 'closed_won' }] }];

describe.each(TOOLS)('[#45413] %s', (_title, tool, args, noteOf) => {
  it('names the field, the label sent and the stored value, and runs the filter as sent', async () => {
    const where = { stage: { $ne: 'Closed Won' } };
    const { call, wheres } = rig();
    const answer = noteOf(await call(tool, { ...args, where }));
    expect(answer.notAnOption).toEqual(NOTE);
    expect(answer.ifNotAnOption).toMatch(/^The values in notAnOption are not options of their field\./);
    expect(wheres[0]).toEqual(where);
  });

  it('reads the options and writes the sentence in the caller\'s language', async () => {
    const { call } = rig({ locales: ['zh-CN'], localized: () => served('赢单') });
    const answer = noteOf(await call(tool, { ...args, where: { stage: '赢单' } }));
    expect(answer.notAnOption).toEqual([{ field: 'stage', values: [{ value: '赢单', storedValue: 'closed_won' }] }]);
    expect(answer.ifNotAnOption).toMatch(/^notAnOption 中的值/);
  });

  it('a value no option offers is noted with the options, and the answer keeps its rows', async () => {
    const answer = await rig().call(tool, { ...args, where: { stage: 'retired' } });
    expect(noteOf(answer).notAnOption).toEqual([{
      field: 'stage',
      values: [{ value: 'retired' }],
      options: [{ value: 'open', label: 'Open' }, { value: 'closed_won', label: 'Closed Won' }],
    }]);
    const { notAnOption: _entries, ifNotAnOption: _sentence, ...rest } = noteOf(answer);
    const plain = noteOf(await rig().call(tool, { ...args, where: { stage: 'open' } }));
    // The same answer but for the value it was asked with.
    expect(JSON.parse(JSON.stringify(rest).replaceAll('retired', 'open'))).toEqual(plain);
  });

  it('a field the caller\'s definition leaves out is not named, and none of its options is listed', async () => {
    const text = JSON.stringify(await rig({ definition: () => served('Closed Won', {}) }).call(tool, { ...args, where: { stage: 'Closed Won' } }));
    expect(text).not.toContain('notAnOption');
    expect(text).not.toContain('closed_won');
  });

  it('says nothing for an option as stored, nor without a filter value', async () => {
    for (const where of [{ stage: 'closed_won' }, { stage: { $ne: null } }, {}]) {
      const text = JSON.stringify(await rig().call(tool, { ...args, where }));
      expect(text).not.toContain('otAnOption');
    }
  });

  it('a definition that cannot be read, or is malformed, leaves the answer without the note', async () => {
    const throwing = () => { throw new Error('registry down'); };
    for (const definition of [throwing, () => null, () => ({ name: OBJECT, fields: { stage: null } }), () => served('x', { stage: { type: 'select', options: [null, {}] } })]) {
      const answer = noteOf(await rig({ definition }).call(tool, { ...args, where: { stage: 'Closed Won' } }));
      expect(answer).toBeTruthy();
      expect(answer).not.toHaveProperty('notAnOption');
      expect(answer.error).toBeUndefined();
    }
  });
});

describe('[#45413] what each tool hands the reading', () => {
  it('aggregate_records reads each aggregation\'s own filter beside where, one entry per field', async () => {
    const answer = await rig().call('aggregate_records', {
      where: { stage: { $in: ['open', 'Closed Won'] } },
      aggregations: [{ function: 'count', alias: 'n', filter: { stage: 'Closed Won' } }, { function: 'count', alias: 'm', filter: { stage: 'OPEN' } }],
    });
    expect(answer.notAnOption).toEqual([{
      field: 'stage',
      values: [{ value: 'Closed Won', storedValue: 'closed_won' }, { value: 'OPEN', storedValue: 'open' }],
    }]);
  });

  it('reads no definition the tools did not read before; a delete_records preview reads one, and only for a filter', async () => {
    const asked = async (tool: string, args: Record<string, unknown>) => {
      const { call, definitions } = rig();
      await call(tool, args);
      return definitions;
    };
    const where = { stage: 'Closed Won' };
    expect(await asked('query_records', { where })).toEqual(['served', 'localized']);
    expect(await asked('aggregate_records', { where, aggregations: COUNT })).toEqual(['served', 'localized']);
    expect(await asked('delete_records', { where })).toEqual(['localized']);
    expect(await asked('delete_records', { recordIds: ['d1'] })).toEqual([]);
    expect(await asked('delete_records', { where, confirm: true })).toEqual([]);
  });

  it.each(TOOLS)('%s: where the door has no localized definition, the served one is read', async (_title, tool, args, noteOf) => {
    const { call, definitions } = rig({ localized: () => undefined });
    expect(noteOf(await call(tool, { ...args, where: { stage: 'Closed Won' } })).notAnOption).toEqual(NOTE);
    expect([...definitions].sort()).toEqual(['localized', 'served']);
  });
});
