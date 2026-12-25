// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#45477] A view whose filter compares two fields of the record
// (`{ field: 'left_to_do', operator: 'greater_than', value: { $field: 'on_order' } }`),
// over the doors that run such a filter, on the real SecurityPlugin and the SQL
// driver:
//
//   ⭐ the rule as the view stores it answers the records it names, on the list
//      read and on the export of the list;
//   ⭐ a record where either field is empty matches no ordering;
//   ⭐ THE BOUNDARY: the second field is read as much as the first. A member who
//      may not read it is refused on every door (list, query, export, ad-hoc
//      analytics, `query_records` over MCP), and a calendar link of that member
//      serves no event. Answering would let the member find the hidden number by
//      moving the first field;
//   ⭐ control: an administrator, who may read both, is answered on each door.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { context: { isSystem: true } } as const;
const LINE = 'vtf_line';
const DAY = 86_400_000;

/** The rule of a list that shows the lines where `left_to_do` exceeds `other`. */
const exceeds = (other: string) => [{ field: 'left_to_do', operator: 'greater_than', value: { $field: other } }];
const calendarOf = (label: string, other: string) => ({
  label,
  type: 'calendar',
  data: { provider: 'object', object: LINE },
  columns: ['name'],
  filter: exceeds(other),
  calendar: { startDateField: 'due_at', titleField: 'name' },
});

const Line = ObjectSchema.create({
  name: LINE,
  label: 'Order line',
  pluralLabel: 'Order lines',
  sharingModel: 'public_read_write',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    left_to_do: Field.number({ label: 'Left to do' }),
    on_order: Field.number({ label: 'On order' }),
    ceiling: Field.number({ label: 'Ceiling' }),
    due_at: Field.datetime({ label: 'Due' }),
  },
  listViews: {
    short: { label: 'Short', type: 'grid', data: { provider: 'object', object: LINE }, columns: ['name'], filter: exceeds('on_order') },
    short_calendar: calendarOf('Short by date', 'on_order'),
    ceiling_calendar: calendarOf('Over the ceiling by date', 'ceiling'),
  },
} as never);

const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.view-filter-two-fields',
    namespace: 'vtf',
    version: '0.0.0',
    type: 'app',
    name: 'View filter over two fields',
    description: 'One object whose views compare two fields of a record.',
  },
  objects: [Line],
});

/** Reads and exports the lines, and may not read `ceiling`. */
const memberSet: PermissionSet = PermissionSetSchema.parse({
  name: 'vtf_member',
  label: 'View filter fixture: a member',
  objects: { [LINE]: { allowRead: true, allowExport: true } },
  fields: { [`${LINE}.ceiling`]: { readable: false, editable: false } },
});

describe('[#45477] a view filter that compares two fields, on every door that runs it', () => {
  let stack: VerifyStack;
  const tok = { admin: '', member: '' };
  type Who = keyof typeof tok;

  /** The filter as the console sends a stored rule: `[field, operator, value]`. */
  const sent = (rules: ReturnType<typeof exceeds>) => rules.map((r) => [r.field, r.operator, r.value]);
  const inUrl = (rules: ReturnType<typeof exceeds>) => encodeURIComponent(JSON.stringify(sent(rules)));
  /** The status and, when answered, what matched: names, or a count. */
  type Answer = { status: number; matched: unknown; body: string };
  const read = async (res: Response, pick: (body: any) => unknown): Promise<Answer> => {
    const body = await res.text();
    return { status: res.status, matched: res.ok ? pick(JSON.parse(body)) : undefined, body };
  };
  const names = (body: any): string[] => (body.records ?? body.data?.records ?? []).map((r: any) => String(r.name)).sort();

  const doors: Record<string, (who: Who, other: string) => Promise<Answer>> = {
    'the list read': async (who, other) =>
      read(await stack.apiAs(tok[who], 'GET', `/data/${LINE}?filter=${inUrl(exceeds(other))}`), names),
    'the query body': async (who, other) =>
      read(await stack.apiAs(tok[who], 'POST', `/data/${LINE}/query`, { where: { left_to_do: { $gt: { $field: other } } } }), names),
    'the export of the list': async (who, other) => {
      const res = await stack.apiAs(tok[who], 'GET', `/data/${LINE}/export?format=csv&fields=name&header=false&filter=${inUrl(exceeds(other))}`);
      const body = await res.text();
      return { status: res.status, matched: res.ok ? body.split('\n').map((l) => l.replace(/["\r\uFEFF]/g, '')).filter(Boolean).sort() : undefined, body };
    },
    'query_records over MCP': async (who, other) => {
      const res = await stack.api('/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tok[who]}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
          name: 'query_records', arguments: { objectName: LINE, where: { left_to_do: { $gt: { $field: other } } } },
        } }),
      });
      const { result }: any = await res.json();
      const body = String(result?.content?.[0]?.text ?? '');
      const parsed = JSON.parse(body);
      return result.isError ? { status: Number(parsed.error?.status), matched: undefined, body } : { status: res.status, matched: names(parsed), body };
    },
    'an ad-hoc analytics query': async (who, other) =>
      read(await stack.apiAs(tok[who], 'POST', '/analytics/query', { cube: LINE, measures: ['count'], where: { left_to_do: { $gt: { $field: other } } } }),
        (body) => (body.data ?? body).rows.map((r: any) => Number(r.count))),
  };

  beforeAll(async () => {
    stack = await bootStack(fixture as never, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, memberSet],
        fallbackPermissionSet: memberSet.name,
      }),
      extraPlugins: [new MCPServerPlugin()],
      orgContext: true,
    });
    tok.admin = await stack.signIn();
    tok.member = await stack.signUp('vtf-member@verify.test');
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    const due_at = new Date(Date.now() + DAY).toISOString();
    for (const row of [
      { name: 'Short line', left_to_do: 5, on_order: 3, ceiling: 9 },
      { name: 'Covered line', left_to_do: 2, on_order: 3, ceiling: 1 },
      { name: 'Nothing on order', left_to_do: 2, on_order: null, ceiling: null },
      { name: 'Nothing to do', left_to_do: null, on_order: 3, ceiling: 1 },
    ]) await ql.insert(LINE, { ...row, due_at }, SYS);
  }, 240_000);

  afterAll(async () => {
    await stack?.stop();
  });

  it('the served object carries its view and the rule as it was written', async () => {
    const res = await stack.apiAs(tok.admin, 'GET', `/meta/object/${LINE}`);
    const body = await res.text();
    expect(res.status, body).toBe(200);
    expect(body).toContain(JSON.stringify(exceeds('on_order')));
  });

  it.each(Object.keys(doors))('%s answers the lines where more is left than is on order, for both', async (door) => {
    const expected = door === 'an ad-hoc analytics query' ? [1] : ['Short line'];
    for (const who of ['member', 'admin'] as const) {
      const answer = await doors[door](who, 'on_order');
      expect([who, answer.status, answer.matched], answer.body).toEqual([who, 200, expected]);
    }
  });

  it.each(Object.keys(doors))('%s refuses a member the field they may not read, and answers the administrator', async (door) => {
    const refused = await doors[door]('member', 'ceiling');
    expect(refused.status, refused.body).toBe(403);
    expect(refused.body).not.toContain('Covered line');
    const answered = await doors[door]('admin', 'ceiling');
    expect([answered.status, answered.matched], answered.body)
      .toEqual([200, door === 'an ad-hoc analytics query' ? [1] : ['Covered line']]);
  });

  it('a calendar link serves the events the rule names, and none when its owner may not read the second field', async () => {
    const feed = async (who: Who, view: string) => {
      const made = await stack.apiAs(tok[who], 'POST', '/calendar-feeds', { object: LINE, view });
      const json: any = await made.json();
      expect(made.status, JSON.stringify(json)).toBe(201);
      const res = await stack.api(String(json.data.url).replace(/^.*(?=\/calendar-feeds\/)/, ''));
      return { status: res.status, titles: (await res.text()).match(/SUMMARY:.*/g)?.map((l) => l.slice(8).trim()).sort() ?? [] };
    };
    expect(await feed('member', 'short_calendar')).toEqual({ status: 200, titles: ['Short line'] });
    expect(await feed('admin', 'ceiling_calendar')).toEqual({ status: 200, titles: ['Covered line'] });
    const hidden = await feed('member', 'ceiling_calendar');
    expect(hidden.titles).toEqual([]);
    expect(hidden.status).not.toBe(200);
  });
});
