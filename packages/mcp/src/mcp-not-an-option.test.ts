// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45413] A choice field filtered by a value that is none of its options, such
 * as an option's label, is noted beside the answer of `query_records`,
 * `aggregate_records` and a `delete_records` preview: `notAnOption` and
 * `ifNotAnOption`. What counts as such a value is the shared reading's
 * (`filterValuesNotAnOption`, `@objectstack/core`, and its test); here is what
 * each tool hands it and what each answer keeps.
 *
 * [#47902] So is a reference field compared with a value that is the id of no
 * record the caller can read (`referenceValuesNotRecords`, its test beside the
 * other), on the same three tools: here, which reads the tools make for it and
 * what a door that refuses or breaks leaves. Over both live doors and the real
 * security: `dataset-filter-by-record-name-47764` (dogfood).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { REFERENCE_VALUES_MAX, resolveFilterTokens } from '@objectstack/core';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import type { McpDataBridge } from './mcp-http-tools.js';
import { callAccepted } from './delete-door.testkit.js';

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
    // [#48181] A confirmed call reads the served one, for the titles and versions a person is asked about.
    expect(await asked('delete_records', { where, confirm: true })).toEqual(['served']);
  });

  it.each(TOOLS)('%s: where the door has no localized definition, the served one is read', async (_title, tool, args, noteOf) => {
    const { call, definitions } = rig({ localized: () => undefined });
    expect(noteOf(await call(tool, { ...args, where: { stage: 'Closed Won' } })).notAnOption).toEqual(NOTE);
    expect([...definitions].sort()).toEqual(['localized', 'served']);
  });
});

describe('[#47902] a reference field compared with a value that is no record the caller can read', () => {
  const DEFS: Record<string, unknown> = {
    [OBJECT]: served('Closed Won', {
      stage: stage('Closed Won'),
      unit: { type: 'lookup', reference: 'hr_unit' },
      payer: { type: 'master_detail', reference: 'hr_unit' },
      owner: { type: 'user' },
      org: { type: 'lookup', reference: 'sys_organization' },
    }),
    hr_unit: { name: 'hr_unit', nameField: 'name', fields: { name: { type: 'text' } } },
    sys_user: { name: 'sys_user', nameField: 'name', fields: { name: { type: 'text' } } },
  };
  const UNITS = [{ id: 'u1', name: 'Sales' }, { id: 'u2', name: 'Twin' }, { id: 'u3', name: 'Twin' }];
  const LOGIN = 'usr_mei';
  /** What the engine makes of a filter: each placeholder resolved by the platform's own resolver. */
  const filled = <T>(filter: T): T => resolveFilterTokens(filter, { userId: LOGIN });
  const SPEECH = /^A field in notAnOption that refers to a record stores the id/;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  afterEach(() => { warn.mockClear(); });

  /** A door that groups {@link UNITS} as asked, and records the reads of any object but the one queried. */
  const door = (opts: { refuse?: unknown; defs?: Record<string, unknown>; aggregate?: null } = {}) => {
    const reads: Array<{ object: string; groupBy: unknown; where: any }> = [];
    const removed: string[] = [];
    const defs = { ...DEFS, ...opts.defs };
    const bridge: McpDataBridge = {
      async listObjects() { return []; },
      async describeObject() { return null; },
      async aiReadExposed(name) { return name === 'sys_user'; },
      async servedObjectDefinitionOf(name) { return (defs[name] ?? null) as Record<string, unknown> | null; },
      async callerPrincipal() { return { principalKind: 'human' as const }; },
      async query() { return { records: [{ id: 'd1' }, { id: 'd2' }], total: 2 }; },
      async get() { return null; },
      async create() { return {}; },
      async update() { return {}; },
      async remove(_object, id) { removed.push(id); return { success: true }; },
      async aggregateGroups() { return { rows: [{ n: 0 }], totalGroups: 1 }; },
      ...(opts.aggregate === null ? {} : {
        async aggregate(object, o) {
          if (object === OBJECT) return [{ n: 0 }];
          const groupBy = o.groupBy as string[];
          reads.push({ object, groupBy, where: o.where });
          if (opts.refuse !== undefined) throw opts.refuse;
          const [[column, { $in }]] = Object.entries(filled(o.where) as Record<string, { $in: unknown[] }>);
          const rows = (object === 'sys_user' ? [{ id: LOGIN, name: 'Mei' }] : UNITS).filter((row) => $in.includes(row[column as 'id']));
          const keys = [...new Set(rows.map((row) => JSON.stringify(groupBy.map((name) => row[name as 'id']))))];
          return keys.map((key) => {
            const group = rows.filter((row) => JSON.stringify(groupBy.map((name) => row[name as 'id'])) === key);
            return {
              ...Object.fromEntries(groupBy.map((name, i) => [name, JSON.parse(key)[i]])),
              // Each count under its own alias, over the records its own filter takes.
              ...Object.fromEntries(o.aggregations!.map(({ alias, filter }) => {
                const own = Object.entries(filled(filter ?? {}) as Record<string, unknown>);
                return [alias, group.filter((row) => own.every(([name, value]) => row[name as 'id'] === value)).length];
              })),
            };
          });
        },
      }),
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
    return { bridge, call, reads, removed };
  };

  it.each(TOOLS)('%s: names the field, the value, the object and the id of the one record it names', async (_title, tool, args, noteOf) => {
    const { call, reads } = door();
    const answer = noteOf(await call(tool, { ...args, where: { $or: [{ unit: { $in: ['u2', 'Sales', 'Twin'] } }, { payer: { $ne: 'nobody' } }] } }));
    expect(answer.notAnOption).toEqual([
      { field: 'unit', values: [{ value: 'Sales', storedValue: 'u1' }, { value: 'Twin' }], reference: 'hr_unit' },
      { field: 'payer', values: [{ value: 'nobody' }], reference: 'hr_unit' },
    ]);
    expect(answer.ifNotAnOption).toMatch(SPEECH);
    // One object, two fields: the ids, the names counted, the id of the one name one record has.
    expect(reads.map(({ object, groupBy }) => [object, groupBy])).toEqual([['hr_unit', ['id']], ['hr_unit', ['name']], ['hr_unit', ['id', 'name']]]);
  });

  it.each(TOOLS)('%s: reads nothing for a filter that compares no reference field with a value', async (_title, tool, args, noteOf) => {
    for (const where of [{}, { stage: 'Closed Won' }, { unit: null }, { unit: { $exists: true } }, { unit: { name: 'Sales' } }, { unit: '{today}' }, { org: '{current_org_id}' }]) {
      const { call, reads } = door();
      const answer = noteOf(await call(tool, { ...args, where }));
      expect(reads, JSON.stringify(where)).toEqual([]);
      expect(answer.ifNotAnOption ?? '', JSON.stringify(where)).not.toMatch(SPEECH);
    }
  });

  it.each(TOOLS)('[#48317] %s: {current_user_id} gets the note the login id written out gets, shown as sent', async (_title, tool, args, noteOf) => {
    const ask = async (where: Record<string, unknown>) => {
      const { call, reads } = door();
      const { notAnOption, ifNotAnOption } = noteOf(await call(tool, { ...args, where }));
      return { notAnOption, ifNotAnOption, reads: reads.map(({ object, groupBy }) => [object, groupBy]) };
    };
    for (const filterOf of [(value: string) => ({ unit: value }), (value: string) => ({ unit: { $ne: value } })]) {
      const placeholder = await ask(filterOf('{current_user_id}'));
      expect(placeholder.notAnOption).toEqual([{ field: 'unit', values: [{ value: '{current_user_id}' }], reference: 'hr_unit' }]);
      expect(placeholder.ifNotAnOption).toMatch(SPEECH);
      expect(JSON.stringify(placeholder)).toBe(JSON.stringify(await ask(filterOf(LOGIN))).replaceAll(LOGIN, '{current_user_id}'));
    }
    // On a field that does hold the login: one read, no note.
    expect(await ask({ owner: '{current_user_id}' })).toEqual({ notAnOption: undefined, ifNotAnOption: undefined, reads: [['sys_user', ['id']]] });
  });

  it('a delete_records preview says so for a negated name and deletes nothing; a right id gets no note', async () => {
    const { call, removed } = door();
    const ask = async (value: string) => call('delete_records', { where: { unit: { $ne: value } } });
    const named = await ask('Sales');
    expect(named.error.code).toBe('ACTION_CONFIRMATION_REQUIRED');
    expect([named.preview.matched, named.preview.notAnOption]).toEqual([2, [{ field: 'unit', values: [{ value: 'Sales', storedValue: 'u1' }], reference: 'hr_unit' }]]);
    expect(named.preview.ifNotAnOption).toMatch(SPEECH);
    const right = await ask('u1');
    expect(right.preview.matched).toBe(2);
    expect(JSON.stringify(right)).not.toContain('otAnOption');
    expect(removed).toEqual([]);
  });

  it('a confirmed delete_records, and a preview of an id list, read no record for a note and carry none', async () => {
    const { bridge, call, reads, removed } = door();
    const accepted = await callAccepted(bridge, 'delete_records', { objectName: OBJECT, where: { unit: { $ne: 'Sales' } }, confirm: true });
    const done = JSON.parse(accepted.content[0]!.text);
    expect(done.error).toBeUndefined();
    expect(JSON.stringify(done)).not.toContain('otAnOption');
    expect(removed).toEqual(['d1', 'd2']);
    expect(JSON.stringify(await call('delete_records', { recordIds: ['Sales'] }))).not.toContain('otAnOption');
    expect(reads).toEqual([]);
  });

  it('a right id costs one read and gets no note, and at most the first values up to the cap are asked about', async () => {
    const { call, reads } = door();
    expect(await call('query_records', { where: { unit: 'u1' } })).not.toHaveProperty('notAnOption');
    expect(reads).toHaveLength(1);
    const many = Array.from({ length: REFERENCE_VALUES_MAX + 3 }, (_, i) => `v${i}`);
    const answer = await call('query_records', { where: { unit: { $in: many } } });
    expect(answer.notAnOption[0].values).toHaveLength(REFERENCE_VALUES_MAX);
    for (const { where } of reads) expect(Object.values(where as Record<string, { $in: unknown[] }>)[0].$in.length).toBeLessThanOrEqual(REFERENCE_VALUES_MAX);
  });

  it('aggregate_records judges each aggregation\'s own filter beside where', async () => {
    const answer = await door().call('aggregate_records', { aggregations: [{ function: 'count', alias: 'n', filter: { unit: 'Sales' } }] });
    expect(answer.notAnOption).toEqual([{ field: 'unit', values: [{ value: 'Sales', storedValue: 'u1' }], reference: 'hr_unit' }]);
  });

  it('comes after a choice field\'s entry, whose words stay as they were', async () => {
    const { call } = door();
    const alone = await call('query_records', { where: { stage: 'Closed Won' } });
    const both = await call('query_records', { where: { unit: 'Sales', stage: 'Closed Won' } });
    expect(both.notAnOption).toEqual([...NOTE, { field: 'unit', values: [{ value: 'Sales', storedValue: 'u1' }], reference: 'hr_unit' }]);
    expect(both.ifNotAnOption.startsWith(alone.ifNotAnOption)).toBe(true);
  });

  it('an object the caller may not read answers one thing for every value, and is not named', async () => {
    const values = ['u1', 'Sales', 'made up', LOGIN, '{current_user_id}'];
    const note = [{ field: 'unit', values: values.map((value) => ({ value })) }];
    const where = { unit: { $in: values } };
    for (const refuse of [
      Object.assign(new Error('no'), { code: 'PERMISSION_DENIED', status: 403 }),
      Object.assign(new Error('off'), { code: 'OBJECT_API_DISABLED', status: 404 }),
      Object.assign(new Error('get only'), { code: 'OBJECT_API_METHOD_NOT_ALLOWED', status: 405 }),
    ]) expect((await door({ refuse }).call('query_records', { where })).notAnOption, refuse.message).toEqual(note);
    // Not served to this caller at all, and the read tools' own guard: neither is read.
    const unserved = door({ defs: { hr_unit: null } });
    expect((await unserved.call('query_records', { where })).notAnOption).toEqual(note);
    const guarded = door();
    expect((await guarded.call('query_records', { where: { org: 'x', owner: LOGIN } })).notAnOption).toEqual([{ field: 'org', values: [{ value: 'x' }] }]);
    expect([unserved.reads.length, guarded.reads.map(({ object }) => object)]).toEqual([0, ['sys_user']]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a name field the caller is not served, or that no read can filter by, offers no id', async () => {
    for (const hr_unit of [
      // Field-level security took the pointer and the field; what is left is not the name.
      { name: 'hr_unit', fields: { title: { type: 'text' } } },
      { name: 'hr_unit', nameField: 'name', fields: { name: { type: 'formula' } } },
    ]) {
      const { call, reads } = door({ defs: { hr_unit } });
      expect((await call('query_records', { where: { unit: 'Sales' } })).notAnOption).toEqual([{ field: 'unit', values: [{ value: 'Sales' }], reference: 'hr_unit' }]);
      expect(reads).toHaveLength(1);
    }
  });

  it('a read that breaks is reported, and costs the note alone; a door without aggregation has none', async () => {
    const answer = await door({ refuse: new Error('connection lost') }).call('query_records', { where: { unit: 'Sales', stage: 'Closed Won' } });
    expect(answer.notAnOption).toEqual(NOTE);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('connection lost'));
    expect(await door({ aggregate: null }).call('query_records', { where: { unit: 'Sales' } })).not.toHaveProperty('notAnOption');
  });
});
