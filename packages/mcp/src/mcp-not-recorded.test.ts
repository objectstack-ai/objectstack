// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35138] A refused record read (`query_records`, `aggregate_records`,
 * `get_record`) of an object, or a field, that the caller's schema does not
 * show keeps its coded refusal and carries two members beside it:
 * `notRecorded` (what the call named that is not recorded, as the caller sent
 * it) and `ifNotRecorded` (one sentence, in the caller's locale, telling the
 * model to say the data is not recorded rather than answer around a bare
 * not-found).
 *
 * The rule: the members are built only from what the caller sent and what the
 * caller's served schema (`describeObject`) shows, so an object or field the
 * caller cannot see is answered exactly as one that does not exist for them,
 * and nothing the schema shows is ever named. Each bridge below replays the
 * refusal its door answers for the case (measured on the real security layer;
 * the HTTP bridge's schema and locale answers are pinned in
 * `packages/runtime/src/domains/mcp-not-recorded.test.ts`).
 *
 * The stdio door is pinned over the shared ADR-0106 case table, on the real
 * stdio bridge and the real tools, and its locale member at the bottom.
 */

import { describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { OBJECT_SCHEMA_MASK_DISABLE_ENV } from '@objectstack/metadata-core';
import {
  FLS_CONTRACT_OBJECT,
  OBJECT_SCHEMA_MASK_CASES,
  securityDoubleFor,
  type ObjectSchemaMaskCase,
} from '@objectstack/metadata-core/testing';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import { registerObjectTools, VISIBLE_ONLY_SENTENCE, type McpDataBridge } from './mcp-http-tools.js';
import { createStdioDataBridge } from './stdio-data-bridge.js';

const OBJECT = 'crm_deal';
const SERVED_FIELDS = ['subject', 'amount', 'margin_formula', 'organization_id'];

/** Does `name` occur in `text` as an identifier token? */
const mentions = (text: string, name: string) => (text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? ([] as string[])).includes(name);

/** A thrown coded refusal, as the doors throw one. */
function refusal(code: string, status: number, message: string): Error {
  return Object.assign(new Error(message), { code, status });
}

const OBJECT_NOT_FOUND = (name: string) => refusal('OBJECT_NOT_FOUND', 404, `Object '${name}' not found`);
const INVALID_FIELD = (name: string) =>
  refusal('INVALID_FIELD', 400, `Query parameter 'where' filters on '${name}', which is not a field on object '${OBJECT}'.`);
/**
 * Refusals a door may answer beside the members: the members never depend on
 * which. [#42105] A forbidden refusal (`403`) is not among them: it never
 * carries `notRecorded` (`FORBIDDEN`, pinned in the `[#42105]` blocks below).
 */
const REFUSALS: ReadonlyArray<(name: string) => unknown> = [
  OBJECT_NOT_FOUND,
  INVALID_FIELD,
];
/** [#42105] The forbidden refusal: the caller may not, which says nothing about what is recorded. */
const FORBIDDEN = () => refusal('PERMISSION_DENIED', 403, 'You do not have permission to perform this action.');

interface BridgeCase {
  /** Objects the caller's schema shows, each with its field names. */
  served: Record<string, readonly string[]>;
  /** What every read throws, or `undefined` to answer. */
  throws?: (object: string) => unknown;
  locales?: McpDataBridge['userTextLocales'];
}

function makeBridge(c: BridgeCase): McpDataBridge {
  const read = async (object: string, answer: unknown) => {
    if (c.throws) throw c.throws(object);
    return answer;
  };
  const bridge: McpDataBridge = {
    async listObjects() { return Object.keys(c.served).map((name) => ({ name })); },
    async describeObject(name: string) {
      const fields = c.served[name];
      return fields ? { name, label: name, fields: fields.map((f) => ({ name: f, type: 'text' })) } : null;
    },
    query: (object) => read(object, { object, records: [], total: 0 }),
    get: (object, id) => read(object, { id }),
    aggregate: (object) => read(object, []) as Promise<unknown[]>,
    async create(object, data) { return { object, data }; },
    async update(object, id) { return { object, id }; },
    async remove(object, id) { return { object, id, success: true }; },
  };
  if (c.locales) bridge.userTextLocales = c.locales;
  return bridge;
}

async function callTool(bridge: McpDataBridge, name: string, args: Record<string, unknown>) {
  const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
  const req = new Request('http://localhost/api/v1/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  });
  const res = await runtime.handleHttpRequest(req, { bridge, parsedBody: body });
  const json: any = await res.json();
  const text: string = json.result.content[0].text;
  let payload: any;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = undefined;
  }
  return { isError: json.result.isError === true, text, payload };
}

/** The members beside the refusal, as their own JSON text: what CONTROL compares byte for byte. */
const membersText = (payload: any) => JSON.stringify({ notRecorded: payload.notRecorded, ifNotRecorded: payload.ifNotRecorded });

/** [#47686] The schema cannot tell hidden from absent, so the sentence says it may be hidden and never that it is not recorded. */
const EN = /^You cannot see what notRecorded names here, so nothing was read: .*may be hidden from you, never that it is not recorded\./;

describe('[#35138] record reads: an object the caller\'s schema does not show', () => {
  const bridge = () => makeBridge({ served: { [OBJECT]: SERVED_FIELDS }, throws: OBJECT_NOT_FOUND });

  it.each([
    ['query_records', { objectName: 'crm_invoice' }],
    ['aggregate_records', { objectName: 'crm_invoice', aggregations: [{ function: 'count', alias: 'n' }] }],
    ['get_record', { objectName: 'crm_invoice', recordId: 'r1' }],
  ])('%s keeps the coded refusal and names the object as not recorded, in one sentence', async (tool, args) => {
    const answer = await callTool(bridge(), tool, args);
    expect(answer.isError).toBe(true);
    expect(answer.payload.error).toEqual({ code: 'OBJECT_NOT_FOUND', message: "Object 'crm_invoice' not found", status: 404 });
    expect(answer.payload.notRecorded).toEqual({ object: 'crm_invoice' });
    expect(answer.payload.ifNotRecorded).toMatch(EN);
    expect(Object.keys(answer.payload)).toEqual(['error', 'notRecorded', 'ifNotRecorded']);
    for (const field of SERVED_FIELDS) expect(mentions(answer.text, field)).toBe(false);
  });
});

describe('[#35138] record reads: a field the caller\'s schema does not show', () => {
  const bridge = () => makeBridge({ served: { [OBJECT]: SERVED_FIELDS }, throws: () => INVALID_FIELD('invoice_total') });

  it('query_records names each field it sent that the schema does not show, in the order sent, and the coded refusal stands', async () => {
    const answer = await callTool(bridge(), 'query_records', {
      objectName: OBJECT,
      where: { $or: [{ invoice_total: { $gt: 1 } }, { subject: 'x' }], 'invoice_lines.qty': 2 },
      fields: ['subject', 'invoice_total'],
      orderBy: [{ field: 'paid_on', order: 'desc' }, { field: 'id', order: 'asc' }],
    });
    expect(answer.isError).toBe(true);
    expect(answer.payload.error.code).toBe('INVALID_FIELD');
    expect(answer.payload.error.status).toBe(400);
    expect(answer.payload.notRecorded).toEqual({ object: OBJECT, fields: ['invoice_total', 'invoice_lines', 'paid_on'] });
    expect(answer.payload.ifNotRecorded).toMatch(EN);
  });

  it('aggregate_records reads groupBy, each aggregation\'s field and filter, and where', async () => {
    const answer = await callTool(bridge(), 'aggregate_records', {
      objectName: OBJECT,
      groupBy: ['region', { field: 'created_at', dateGranularity: 'month' }],
      aggregations: [{ function: 'sum', field: 'invoice_total', alias: 't', filter: { channel: 'web' } }],
      where: { amount: { $gt: 0 } },
    });
    expect(answer.isError).toBe(true);
    expect(answer.payload.notRecorded).toEqual({ object: OBJECT, fields: ['region', 'invoice_total', 'channel'] });
  });

  it('a dotted name is read by its head on every channel: a head the schema shows is never named', async () => {
    // `organization_id` is served; `organization_id.name` reaches the related
    // object's field through it. Whatever the door refuses, the call named
    // nothing the schema does not show.
    const query = await callTool(bridge(), 'query_records', {
      objectName: OBJECT,
      where: { 'organization_id.name': 'x' },
      fields: ['organization_id.name'],
      orderBy: [{ field: 'organization_id.name', order: 'asc' }],
    });
    expect(query.isError).toBe(true);
    expect(Object.keys(query.payload)).toEqual(['error']);
    const aggregate = await callTool(bridge(), 'aggregate_records', {
      objectName: OBJECT,
      groupBy: ['organization_id.name', { field: 'organization_id.region' }],
      aggregations: [{ function: 'sum', field: 'organization_id.amount', alias: 't', filter: { 'organization_id.kind': 'a' } }],
    });
    expect(aggregate.isError).toBe(true);
    expect(Object.keys(aggregate.payload)).toEqual(['error']);
    // A dotted name whose head the schema does not show names that head.
    const unknownHead = await callTool(bridge(), 'query_records', { objectName: OBJECT, fields: ['invoice_lines.qty'] });
    expect(unknownHead.payload.notRecorded).toEqual({ object: OBJECT, fields: ['invoice_lines'] });
  });
});

describe('[#35138] the answer names only what the caller can see — CONTROL', () => {
  it('a field the caller cannot see is answered with members byte-identical to a field that does not exist', async () => {
    const args = { objectName: OBJECT, where: { margin_net: { $gt: 0 } } };
    // The same call, the same served schema: the object either declares no such
    // field, or declares one the caller's schema does not show. Whatever
    // refusal the door answers beside them, the members are one text.
    const answers = [];
    for (const throws of REFUSALS) {
      answers.push(await callTool(makeBridge({ served: { [OBJECT]: SERVED_FIELDS }, throws: () => throws('margin_net') }), 'query_records', args));
    }
    for (const answer of answers) {
      expect(answer.isError).toBe(true);
      expect(answer.payload.notRecorded).toEqual({ object: OBJECT, fields: ['margin_net'] });
      expect(membersText(answer.payload)).toBe(membersText(answers[0].payload));
      expect(Object.keys(answer.payload)).toEqual(['error', 'notRecorded', 'ifNotRecorded']);
      for (const field of SERVED_FIELDS) expect(mentions(membersText(answer.payload), field)).toBe(false);
    }
  });

  it('an object the caller cannot read is answered with members byte-identical to an object that does not exist', async () => {
    const served = { [OBJECT]: SERVED_FIELDS };
    for (const tool of ['query_records', 'get_record'] as const) {
      const args = tool === 'get_record' ? { objectName: 'crm_vault', recordId: 'r1' } : { objectName: 'crm_vault' };
      const answers = [];
      for (const throws of REFUSALS) answers.push(await callTool(makeBridge({ served, throws }), tool, args));
      for (const answer of answers) {
        expect(answer.payload.notRecorded).toEqual({ object: 'crm_vault' });
        expect(membersText(answer.payload)).toBe(membersText(answers[0].payload));
      }
    }
  });

  it('a readable existing field is never named: a refusal about it carries no member', async () => {
    const bridge = makeBridge({
      served: { [OBJECT]: SERVED_FIELDS },
      throws: () => refusal('INVALID_FIELD', 400, "sum over 'margin_formula' cannot run: a formula has no column."),
    });
    const answer = await callTool(bridge, 'aggregate_records', {
      objectName: OBJECT,
      groupBy: ['subject'],
      aggregations: [{ function: 'sum', field: 'margin_formula', alias: 't' }],
      where: { id: 'r1', created_at: { $gt: '2026-01-01' }, updated_at: { $gt: '2026-01-01' } },
    });
    expect(answer.isError).toBe(true);
    expect(Object.keys(answer.payload)).toEqual(['error']);
  });

  it('a read that answers carries no member, and a server fault carries none even for an unknown object', async () => {
    const ok = await callTool(makeBridge({ served: { [OBJECT]: SERVED_FIELDS } }), 'query_records', { objectName: OBJECT, where: { subject: 'x' } });
    expect(ok.isError).toBe(false);
    expect(ok.payload).toEqual({ object: OBJECT, records: [], total: 0, source: expect.any(Object) });
    const fault = await callTool(
      makeBridge({ served: {}, throws: () => new Error('socket hang up (test)') }),
      'query_records',
      { objectName: 'crm_invoice' },
    );
    expect(fault.isError).toBe(true);
    expect(fault.payload.notRecorded).toBeUndefined();
    expect(fault.payload.ifNotRecorded).toBeUndefined();
  });

  it('a schema read that throws establishes nothing: the refusal is served alone', async () => {
    const bridge = makeBridge({ served: {}, throws: OBJECT_NOT_FOUND });
    bridge.describeObject = async () => { throw refusal('FIELD_VISIBILITY_UNRESOLVED', 503, 'x'); };
    const answer = await callTool(bridge, 'query_records', { objectName: 'crm_invoice' });
    expect(Object.keys(answer.payload)).toEqual(['error']);
  });
});

describe('[#35138] ifNotRecorded is written in the caller\'s locale', () => {
  const sentenceFor = async (locales: McpDataBridge['userTextLocales']) =>
    (await callTool(makeBridge({ served: {}, throws: OBJECT_NOT_FOUND, locales }), 'query_records', { objectName: 'crm_invoice' }))
      .payload.ifNotRecorded as string;

  it('a zh caller is answered the zh sentence; Traditional, Japanese and an unwritten language take their rung', async () => {
    expect(await sentenceFor(async () => ['zh-CN'])).toMatch(/^你在这里看不到 notRecorded 所列的内容.*可能对你隐藏，不要说它没有记录/);
    expect(await sentenceFor(async () => ['zh-TW'])).toMatch(/^你在這裡看不到 notRecorded 所列的內容.*可能對你隱藏，不要說它沒有記錄/);
    expect(await sentenceFor(async () => ['fr-FR', 'ja-JP'])).toMatch(/^notRecorded に挙げたものはここでは見えない.*記録されていないとは言わず/);
    expect(await sentenceFor(async () => ['fr-FR'])).toMatch(EN);
  });

  it('a bridge with no locale member, or whose answer throws, is answered in en', async () => {
    expect(await sentenceFor(undefined)).toMatch(EN);
    expect(await sentenceFor(async () => { throw new Error('principal unavailable (test)'); })).toMatch(EN);
  });
});

/**
 * [#43026] A name that only lacks its package prefix is not data that is not
 * recorded: when the caller can see an object of that name with a prefix, the
 * refusal's `message` names it and the `notRecorded` / `ifNotRecorded`
 * members are left out. Only the caller's own listing is read, so a hidden
 * object of that shape changes nothing.
 */
describe('[#43026] a name that only lacks its package prefix', () => {
  const ASK = { objectName: 'invoice' };
  const seeing = (names: readonly string[], more: Partial<McpDataBridge> = {}) => Object.assign(
    makeBridge({ served: Object.fromEntries(names.map((name) => [name, SERVED_FIELDS])), throws: OBJECT_NOT_FOUND }),
    more,
  );
  /** The identifier tokens of `names` the answer names, in the order it names them. */
  const named = (text: string, names: readonly string[]) =>
    (text.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? ([] as string[])).filter((token) => names.includes(token));

  it.each([
    ['query_records', ASK],
    ['aggregate_records', { ...ASK, aggregations: [{ function: 'count', alias: 'n' }] }],
    ['get_record', { ...ASK, recordId: 'r1' }],
  ])('%s names the object the caller can see, and never says the data is not recorded', async (tool, args) => {
    const answer = await callTool(seeing(['billing_invoice', OBJECT]), tool, args);
    expect(answer.isError).toBe(true);
    expect(Object.keys(answer.payload)).toEqual(['error']);
    expect(Object.keys(answer.payload.error)).toEqual(['code', 'message', 'status']);
    expect([answer.payload.error.code, answer.payload.error.status]).toEqual(['OBJECT_NOT_FOUND', 404]);
    expect(answer.payload.error.message.startsWith("Object 'invoice' not found. ")).toBe(true);
    expect(named(answer.text, ['billing_invoice', OBJECT])).toEqual(['billing_invoice']);
  });

  it('several matches are named shortest first, up to five, and past that the answer points at list_objects', async () => {
    const five = ['ab_invoice', 'crm_invoice', 'shop_invoice', 'my_app_invoice', 'billing_invoice'];
    const some = await callTool(seeing(five), 'query_records', ASK);
    expect(named(some.text, five)).toEqual(['ab_invoice', 'crm_invoice', 'shop_invoice', 'my_app_invoice', 'billing_invoice']);
    expect(mentions(some.text, 'list_objects')).toBe(false);
    const six = [...five, 'warehouse_invoice'];
    const many = await callTool(seeing(six), 'query_records', ASK);
    expect(named(many.text, six)).toEqual(five);
    expect(mentions(many.text, 'list_objects')).toBe(true);
  });

  it('CONTROL: no object of that name with a package prefix keeps the sentence, byte for byte', async () => {
    const none = await callTool(seeing([]), 'query_records', ASK);
    expect(none.payload.notRecorded).toEqual({ object: 'invoice' });
    expect(none.payload.ifNotRecorded).toMatch(EN);
    // Not the name with a prefix: a suffix, no separator, and a prefix no namespace can be (over 20 characters).
    const others = ['billing_invoice_line', 'myinvoice', `${'a'.repeat(21)}_invoice`];
    expect((await callTool(seeing(others), 'query_records', ASK)).text).toBe(none.text);
  });

  it('a system object is named only where the bridge attests its read opt-in, as list_objects lists it', async () => {
    const none = await callTool(seeing([]), 'query_records', ASK);
    expect((await callTool(seeing(['sys_invoice']), 'query_records', ASK)).text).toBe(none.text);
    const attested = await callTool(seeing(['sys_invoice'], { aiReadExposed: async () => true }), 'query_records', ASK);
    expect(Object.keys(attested.payload)).toEqual(['error']);
    expect(named(attested.text, ['sys_invoice'])).toEqual(['sys_invoice']);
  });

  it('a listing that throws establishes no match: the answer is the one a name with none gets', async () => {
    const none = await callTool(seeing([]), 'query_records', ASK);
    const failing = seeing(['billing_invoice'], {
      listObjects: async () => { throw refusal('FIELD_VISIBILITY_UNRESOLVED', 503, 'x'); },
    });
    expect((await callTool(failing, 'query_records', ASK)).text).toBe(none.text);
  });

  it('the listing is read on the object miss alone: a field the schema does not show, and a forbidden read, ask nothing more', async () => {
    let listed = 0;
    const counting = (throws: BridgeCase['throws']) => {
      const bridge = makeBridge({ served: { [OBJECT]: SERVED_FIELDS, billing_invoice: SERVED_FIELDS }, throws });
      const list = bridge.listObjects;
      bridge.listObjects = async () => { listed += 1; return list(); };
      return bridge;
    };
    const field = await callTool(counting(() => INVALID_FIELD('invoice')), 'query_records', { objectName: OBJECT, where: { invoice: 1 } });
    expect(field.payload.notRecorded).toEqual({ object: OBJECT, fields: ['invoice'] });
    expect(field.payload.ifNotRecorded).toMatch(EN);
    const forbidden = await callTool(counting(FORBIDDEN), 'query_records', ASK);
    expect(forbidden.payload).toEqual({ error: { code: 'PERMISSION_DENIED', message: 'You do not have permission to perform this action.', status: 403 } });
    expect(listed).toBe(0);
    await callTool(counting(OBJECT_NOT_FOUND), 'query_records', ASK);
    expect(listed).toBe(1);
  });

  it('the sentence is written in the caller\'s locale, in every language ifNotRecorded is', async () => {
    const messageFor = async (locale: string) => {
      const answer = await callTool(seeing(['billing_invoice'], { userTextLocales: async () => [locale] }), 'query_records', ASK);
      expect(named(answer.text, ['billing_invoice'])).toEqual(['billing_invoice']);
      return answer.payload.error.message as string;
    };
    const [en, hans, hant, ja, unwritten] = await Promise.all(['en-US', 'zh-CN', 'zh-TW', 'ja-JP', 'fr-FR'].map(messageFor));
    expect(new Set([en, hans, hant, ja]).size).toBe(4);
    expect(hans).toMatch(/对象/);
    expect(hant).toMatch(/物件/);
    expect(ja).toMatch(/オブジェクト/);
    expect(unwritten).toBe(en);
  });
});

describe('[#35138] stdio bridge: userTextLocales', () => {
  const engine = { find: async () => [], findOne: async () => null } as unknown as IDataEngine;
  const metadataService = { listObjects: async () => [], getObject: async () => undefined, list: async () => [] } as unknown as IMetadataService;
  const bridgeWith = (principal: Partial<ExecutionContext>, i18n?: () => unknown) =>
    createStdioDataBridge({
      engine,
      metadataService,
      resolvePrincipal: async () => ({ userId: 'u1', isSystem: false, ...principal }) as ExecutionContext,
      ...(i18n ? { i18n } : {}),
    });

  it('answers the principal\'s ladder, then the i18n service\'s default', async () => {
    const i18n = () => ({ getDefaultLocale: () => 'zh-CN' });
    expect(await bridgeWith({ locale: 'ja-JP', workspaceLocale: 'en-US' }, i18n).userTextLocales!()).toEqual(['ja-JP', 'en-US', 'zh-CN']);
    expect(await bridgeWith({}, i18n).userTextLocales!()).toEqual(['zh-CN']);
  });

  it('an i18n service it cannot resolve, or whose default read throws, adds no rung', async () => {
    expect(await bridgeWith({ locale: 'ja-JP' }).userTextLocales!()).toEqual(['ja-JP']);
    expect(await bridgeWith({}, () => { throw new Error('no i18n (test)'); }).userTextLocales!()).toEqual([]);
    expect(await bridgeWith({}, () => ({ getDefaultLocale: () => { throw new Error('boom (test)'); } })).userTextLocales!()).toEqual([]);
  });
});

/**
 * The stdio door, over the shared ADR-0106 case table (`OBJECT_SCHEMA_MASK_CASES`,
 * the cases every object-schema exit is judged by): the real stdio bridge,
 * its own caller view of the object, and the real tools, with the engine
 * refusing every read. A case's absent fields and an unreadable object are
 * what that caller cannot see; each is answered with members byte-identical
 * to a name that does not exist, the name aside.
 */
describe('[#35138] stdio door: the answer names only what the caller can see', () => {
  const STDIO_OBJECT = FLS_CONTRACT_OBJECT.name;
  const UNKNOWN_FIELD = 'no_such_field';
  const UNKNOWN_OBJECT = 'no_such_object';
  const declared = (name: string = STDIO_OBJECT) => ({ ...JSON.parse(JSON.stringify(FLS_CONTRACT_OBJECT)), name });
  // [#42105] A refusal that is not forbidden: a forbidden one never carries
  // `notRecorded` (the FORBIDDEN CONTROL below).
  const refusing = () => refusal('INVALID_FIELD', 400, 'The query was refused (test).');

  /** `holds` is the name of the one object the environment declares. */
  async function connect(testCase: ObjectSchemaMaskCase, refuse: () => unknown = refusing, holds: string = STDIO_OBJECT) {
    const security = securityDoubleFor(testCase);
    const engine = {
      find: async () => { throw refuse(); },
      count: async () => { throw refuse(); },
      aggregate: async () => { throw refuse(); },
    } as unknown as IDataEngine;
    const metadataService = {
      listObjects: async () => [declared(holds)],
      getObject: async (name: string) => (name === holds ? declared(holds) : undefined),
      list: async () => [],
    } as unknown as IMetadataService;
    const bridge = createStdioDataBridge({
      engine,
      metadataService,
      resolvePrincipal: async () => ({ ...testCase.context }) as unknown as ExecutionContext,
      ...(security ? { security: () => security } : {}),
    });
    const server = new McpServer({ name: 'pin', version: '0' });
    registerObjectTools(server, bridge);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'pin', version: '0' });
    await client.connect(clientSide);
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
      const text = res.content[0]!.text;
      let payload: any;
      try { payload = JSON.parse(text); } catch { payload = undefined; }
      return { isError: res.isError === true, text, payload };
    };
    return { call, close: () => client.close() };
  }

  /** Run `run` with masking on: none of these cases switches it off. */
  async function underMasking<T>(run: () => Promise<T>): Promise<T> {
    const previous = process.env[OBJECT_SCHEMA_MASK_DISABLE_ENV];
    delete process.env[OBJECT_SCHEMA_MASK_DISABLE_ENV];
    try {
      return await run();
    } finally {
      if (previous !== undefined) process.env[OBJECT_SCHEMA_MASK_DISABLE_ENV] = previous;
    }
  }

  const fieldCases = OBJECT_SCHEMA_MASK_CASES.filter((c) => c.expect.kind === 'fields' && !c.maskingDisabled);
  const objectCases = OBJECT_SCHEMA_MASK_CASES.filter((c) => c.expect.kind === 'absent' && !c.maskingDisabled);

  it('the table carries cases of both kinds', () => {
    expect(fieldCases.length).toBeGreaterThan(0);
    expect(objectCases.length).toBeGreaterThan(0);
  });

  it.each(fieldCases.map((c) => [c.id, c] as const))(
    '%s: a field the caller cannot see gets the members a field that does not exist gets',
    async (_id, testCase) => {
      const expected = testCase.expect as { present: readonly string[]; absent: readonly string[] };
      await underMasking(async () => {
        const session = await connect(testCase);
        try {
          const ask = (field: string) =>
            session.call('query_records', { objectName: STDIO_OBJECT, where: { [field]: 'x' }, fields: [field] });
          const unknown = await ask(UNKNOWN_FIELD);
          expect(unknown.isError).toBe(true);
          expect(unknown.payload.notRecorded).toEqual({ object: STDIO_OBJECT, fields: [UNKNOWN_FIELD] });
          for (const field of expected.absent) {
            const answer = await ask(field);
            expect(answer.isError).toBe(true);
            expect(Object.keys(answer.payload)).toEqual(Object.keys(unknown.payload));
            expect(membersText(answer.payload).split(field).join(UNKNOWN_FIELD)).toBe(membersText(unknown.payload));
            for (const other of expected.absent) {
              if (other !== field) expect(mentions(answer.text, other)).toBe(false);
            }
          }
          // CONTROL: a field the caller can see is never named, nor a dotted name through it.
          for (const field of expected.present) {
            const answer = await session.call('query_records', {
              objectName: STDIO_OBJECT,
              where: { [field]: 'x' },
              fields: [`${field}.label`],
            });
            expect(answer.isError).toBe(true);
            expect(Object.keys(answer.payload)).toEqual(['error']);
          }
        } finally {
          await session.close();
        }
        // [#42105] FORBIDDEN CONTROL: beside a 403 neither a field the caller
        // cannot see nor one that does not exist is called not recorded, and
        // the one the caller cannot see is named nowhere (ruling record
        // 6977609191: a field removed from the caller's schema is never named).
        const forbidden = await connect(testCase, FORBIDDEN);
        try {
          for (const field of [UNKNOWN_FIELD, ...expected.absent]) {
            const answer = await forbidden.call('query_records', { objectName: STDIO_OBJECT, where: { [field]: 'x' }, fields: [field] });
            expect([answer.payload.error.code, answer.payload.error.status]).toEqual(['PERMISSION_DENIED', 403]);
            expect(Object.keys(answer.payload)).toEqual(['error']);
            for (const other of expected.absent) expect(mentions(answer.text, other)).toBe(false);
          }
        } finally {
          await forbidden.close();
        }
      });
    },
  );

  it.each(objectCases.map((c) => [c.id, c] as const))(
    '%s: an object the caller cannot read gets the members an object that does not exist gets',
    async (_id, testCase) => {
      await underMasking(async () => {
        const session = await connect(testCase);
        try {
          for (const [tool, extra] of [
            ['query_records', {}],
            ['get_record', { recordId: 'r1' }],
            ['aggregate_records', { aggregations: [{ function: 'count', alias: 'n' }] }],
          ] as const) {
            const unknown = await session.call(tool, { objectName: UNKNOWN_OBJECT, ...extra });
            const hidden = await session.call(tool, { objectName: STDIO_OBJECT, ...extra });
            expect(unknown.isError).toBe(true);
            expect(hidden.isError).toBe(true);
            expect(unknown.payload.notRecorded).toEqual({ object: UNKNOWN_OBJECT });
            expect(hidden.payload.notRecorded).toEqual({ object: STDIO_OBJECT });
            expect(Object.keys(hidden.payload)).toEqual(Object.keys(unknown.payload));
            expect(membersText(hidden.payload).split(STDIO_OBJECT).join(UNKNOWN_OBJECT)).toBe(membersText(unknown.payload));
            for (const field of Object.keys(FLS_CONTRACT_OBJECT.fields ?? {})) expect(mentions(hidden.text, field)).toBe(false);
          }
        } finally {
          await session.close();
        }
      });
    },
  );

  // [#43026] The environment declares `crm_account`; the caller sends `account`.
  const PREFIXED_OBJECT = `crm_${STDIO_OBJECT}`;
  const BARE_READS = [
    ['query_records', {}],
    ['get_record', { recordId: 'r1' }],
    ['aggregate_records', { aggregations: [{ function: 'count', alias: 'n' }] }],
  ] as const;

  it.each(fieldCases.map((c) => [c.id, c] as const))(
    '[#43026] %s: an object the caller can see, sent without its package prefix, is named',
    async (_id, testCase) => {
      await underMasking(async () => {
        const session = await connect(testCase, () => OBJECT_NOT_FOUND(STDIO_OBJECT), PREFIXED_OBJECT);
        try {
          for (const [tool, extra] of BARE_READS) {
            const answer = await session.call(tool, { objectName: STDIO_OBJECT, ...extra });
            expect(answer.isError).toBe(true);
            expect(Object.keys(answer.payload)).toEqual(['error']);
            expect(mentions(answer.payload.error.message, PREFIXED_OBJECT)).toBe(true);
          }
        } finally {
          await session.close();
        }
      });
    },
  );

  it.each(objectCases.map((c) => [c.id, c] as const))(
    '[#43026] %s: an object the caller cannot read, sent without its package prefix, is answered byte for byte as when none is declared',
    async (_id, testCase) => {
      await underMasking(async () => {
        const answersWhere = async (holds: string) => {
          const session = await connect(testCase, () => OBJECT_NOT_FOUND(STDIO_OBJECT), holds);
          try {
            const answers = [];
            for (const [tool, extra] of BARE_READS) answers.push(await session.call(tool, { objectName: STDIO_OBJECT, ...extra }));
            return answers;
          } finally {
            await session.close();
          }
        };
        const hidden = await answersWhere(PREFIXED_OBJECT);
        const undeclared = await answersWhere('crm_unrelated');
        for (const answer of hidden) {
          expect(answer.payload.notRecorded).toEqual({ object: STDIO_OBJECT });
          expect(answer.payload.ifNotRecorded).toMatch(EN);
          expect(mentions(answer.text, PREFIXED_OBJECT)).toBe(false);
        }
        expect(hidden.map((answer) => answer.text)).toEqual(undeclared.map((answer) => answer.text));
      });
    },
  );
});

/** Each served tool's description, read through a real `tools/list` round-trip. */
async function toolDescriptions(bridge: McpDataBridge): Promise<Record<string, string>> {
  const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
  const req = new Request('http://localhost/api/v1/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  });
  const res = await runtime.handleHttpRequest(req, { bridge, parsedBody: body });
  const json: any = await res.json();
  return Object.fromEntries(json.result.tools.map((t: { name: string; description: string }) => [t.name, t.description]));
}

/**
 * [#47686] A schema that lists fewer fields than the object has is read as the
 * whole object unless the door says otherwise: a stock clerk was told that the
 * company does not record its cost prices. The sentence is fixed (ruling record
 * 6977609191): it is the same for a caller with hidden fields and for one
 * without, so it is no sign that something is hidden.
 */
describe('[#47686] what is missing may be hidden, in one fixed sentence for every caller', () => {
  const FULL = makeBridge({ served: { [OBJECT]: SERVED_FIELDS, crm_cost: ['price'] } });
  const MASKED = makeBridge({ served: { [OBJECT]: ['subject'] } });

  it('describe_object\'s description and the initialize text carry it, byte for byte the same with and without hidden fields', async () => {
    const texts = [];
    for (const bridge of [FULL, MASKED]) {
      const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
      const body = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'c', version: '0' } } };
      const res = await runtime.handleHttpRequest(new Request('http://localhost/api/v1/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify(body),
      }), { bridge, parsedBody: body });
      const instructions = ((await res.json()) as { result: { instructions: string } }).result.instructions;
      const description = (await toolDescriptions(bridge)).describe_object;
      for (const text of [instructions, description]) expect(text.split(VISIBLE_ONLY_SENTENCE)).toHaveLength(2);
      texts.push({ instructions, description });
    }
    expect(texts[1]).toEqual(texts[0]);
  });

  it('a describe_object answer holds the shown fields alone: no member says that others exist', async () => {
    const [full, masked] = [await callTool(FULL, 'describe_object', { objectName: OBJECT }), await callTool(MASKED, 'describe_object', { objectName: OBJECT })];
    expect(Object.keys(masked.payload)).toEqual(Object.keys(full.payload));
    expect(masked.payload.fields.map((f: { name: string }) => f.name)).toEqual(['subject']);
    for (const hidden of SERVED_FIELDS.slice(1)) expect(mentions(masked.text, hidden)).toBe(false);
  });
});

describe('[#35429] the record read tools say up front what notRecorded means, and never name the search companion', () => {
  it.each(['query_records', 'aggregate_records', 'get_record'])(
    '%s\'s description names notRecorded and ifNotRecorded, and says never to report 0 or empty for it',
    async (tool) => {
      const descriptions = await toolDescriptions(makeBridge({ served: { [OBJECT]: SERVED_FIELDS } }));
      const description = descriptions[tool];
      expect(typeof description).toBe('string');
      expect(mentions(description, 'notRecorded')).toBe(true);
      expect(mentions(description, 'ifNotRecorded')).toBe(true);
      expect(description).toMatch(/never report 0 or empty/);
    },
  );

  it('a where refused for another reason never names the search companion key, at the top or under a logical operator', async () => {
    const bridge = makeBridge({ served: { [OBJECT]: SERVED_FIELDS }, throws: () => INVALID_FIELD('invoice_total') });
    const query = await callTool(bridge, 'query_records', {
      objectName: OBJECT,
      where: { __search: { $contains: 'acme' }, $or: [{ __search: { $contains: 'x' } }, { invoice_total: { $gt: 1 } }] },
    });
    expect(query.isError).toBe(true);
    expect(query.payload.error.code).toBe('INVALID_FIELD');
    expect(query.payload.notRecorded).toEqual({ object: OBJECT, fields: ['invoice_total'] });
    const aggregate = await callTool(bridge, 'aggregate_records', {
      objectName: OBJECT,
      where: { __search: { $contains: 'acme' } },
      aggregations: [{ function: 'count', alias: 'n', filter: { __search: { $contains: 'x' }, invoice_total: { $gt: 0 } } }],
    });
    expect(aggregate.isError).toBe(true);
    expect(aggregate.payload.notRecorded).toEqual({ object: OBJECT, fields: ['invoice_total'] });
  });

  it('a where whose only unshown key is the search companion carries no member beside its refusal', async () => {
    const bridge = makeBridge({
      served: { [OBJECT]: SERVED_FIELDS },
      throws: () => refusal('PERMISSION_DENIED', 403, 'You do not have permission to perform this action.'),
    });
    const answer = await callTool(bridge, 'query_records', { objectName: OBJECT, where: { __search: { $contains: 'acme' }, subject: 'x' } });
    expect(answer.isError).toBe(true);
    expect(answer.payload.error.code).toBe('PERMISSION_DENIED');
    expect(Object.keys(answer.payload)).toEqual(['error']);
  });
});

/**
 * [#42105] A forbidden refusal (the door answers `403`) says the caller may
 * not, which says nothing about what is recorded: it never carries
 * `notRecorded` / `ifNotRecorded`. A field it names that the caller's served
 * schema shows and the security service does not answer readable (a caller
 * exempt from schema masking, ADR-0106 D4, such as the built-in
 * administrator) is named in `withheldFields`, the read path's member, with
 * the refusal's note; a field removed from the caller's schema is named
 * nowhere (ruling record 6977609191).
 *
 * The three calls are the reporter's, made by a member whose `salary` field
 * is hidden by field-level security: each refusal as the door answers it, its
 * `userMessage` included (the aggregate gate's is pinned on the real engine in
 * `plugin-security/src/platform-refusal-user-message.test.ts`).
 */
describe('[#42105] a forbidden record read never says the data is not recorded', () => {
  const EMPLOYEE = 'biz_employee';
  const MEMBER_SERVED = ['name', 'department', 'owner'];
  const USER_MESSAGE = {
    aggregate: 'This request totals, counts or groups a field you do not have access to.',
    query: 'This request filters, sorts or groups by a field you do not have access to.',
  };
  const aggregateDenied = () => Object.assign(
    refusal('PERMISSION_DENIED', 403, `[Security] Field read denied: not permitted to aggregate [salary] on '${EMPLOYEE}'`),
    { userMessage: USER_MESSAGE.aggregate },
  );
  const filterDenied = () => Object.assign(
    refusal(
      'PERMISSION_DENIED',
      403,
      `[Security] Access denied: query on '${EMPLOYEE}' references field(s) not readable by the caller: salary. `
        + 'Filtering, sorting, grouping, or aggregating by a hidden field would leak its values (filter oracle) '
        + '— remove these predicates or grant field read access.',
    ),
    { userMessage: USER_MESSAGE.query },
  );
  const MAYA_CALLS = [
    ['aggregate_records', { objectName: EMPLOYEE, groupBy: ['department'], aggregations: [{ function: 'sum', field: 'salary', alias: 'total' }] }, aggregateDenied],
    ['query_records', { objectName: EMPLOYEE, where: { salary: { $gt: 90000 } } }, filterDenied],
    ['query_records', { objectName: EMPLOYEE, orderBy: [{ field: 'salary', order: 'desc' }] }, filterDenied],
  ] as const;

  /** `served` is the caller's schema; `readable` the security service's readable answer. */
  function employeeBridge(served: readonly string[], readable: readonly string[], throws: () => unknown): McpDataBridge {
    const bridge = makeBridge({ served: { [EMPLOYEE]: served }, throws });
    bridge.fieldVisibilityOf = async (object) => (object === EMPLOYEE ? { served, readable } : undefined);
    return bridge;
  }

  it.each(MAYA_CALLS.map(([tool, args, throws]) => [`${tool} ${JSON.stringify(args)}`, tool, args, throws] as const))(
    'a member whose schema does not show the field: %s is refused with its userMessage and no notRecorded',
    async (_label, tool, args, throws) => {
      const answer = await callTool(employeeBridge(MEMBER_SERVED, MEMBER_SERVED, throws), tool, args);
      expect(answer.isError).toBe(true);
      expect([answer.payload.error.code, answer.payload.error.status]).toEqual(['PERMISSION_DENIED', 403]);
      expect(answer.payload.error.userMessage).toBe(tool === 'aggregate_records' ? USER_MESSAGE.aggregate : USER_MESSAGE.query);
      expect(answer.payload.notRecorded).toBeUndefined();
      expect(answer.payload.ifNotRecorded).toBeUndefined();
      expect(answer.text).not.toMatch(/not recorded/);
      // The bound: a field removed from the caller's schema is not named by any member.
      expect(Object.keys(answer.payload)).toEqual(['error']);
    },
  );

  it.each(MAYA_CALLS.map(([tool, args, throws]) => [`${tool} ${JSON.stringify(args)}`, tool, args, throws] as const))(
    'a caller whose schema shows the field it may not read: %s names it in withheldFields, never as not recorded',
    async (_label, tool, args, throws) => {
      const answer = await callTool(employeeBridge([...MEMBER_SERVED, 'salary'], MEMBER_SERVED, throws), tool, args);
      expect([answer.payload.error.code, answer.payload.error.status]).toEqual(['PERMISSION_DENIED', 403]);
      expect(Object.keys(answer.payload)).toEqual(['error', 'withheldFields', 'withheldFieldsNote']);
      expect(answer.payload.withheldFields).toEqual(['salary']);
      expect(answer.payload.withheldFieldsNote).toMatch(/^The fields in withheldFields exist on this object, and field-level security withholds them from you\./);
      // The 403 may be for something else (object-level, API exposure): the
      // note must not say these fields caused it.
      expect(answer.payload.withheldFieldsNote).not.toMatch(/\bso this call was refused|because|caused/i);
      expect(answer.payload.withheldFieldsNote).toMatch(/Say they are not visible to you; never say they are not recorded/);
    },
  );

  // [#42284] Every tool whose refusal can name withheldFields says up front what it means.
  it.each(['query_records', 'aggregate_records', 'get_record'])(
    '%s\'s description names withheldFields and says such a field is hidden from the caller',
    async (tool) => {
      const description = (await toolDescriptions(makeBridge({ served: { [OBJECT]: SERVED_FIELDS } })))[tool];
      expect(typeof description).toBe('string');
      expect(mentions(description, 'withheldFields')).toBe(true);
      expect(description).toMatch(/hidden from you/);
    },
  );

  it('only the fields the call named are listed, and none when the call named only readable ones', async () => {
    const served = [...MEMBER_SERVED, 'salary', 'bonus'];
    const named = await callTool(employeeBridge(served, MEMBER_SERVED, filterDenied), 'query_records', {
      objectName: EMPLOYEE, where: { 'salary.amount': { $gt: 1 }, department: 'x' },
    });
    expect(named.payload.withheldFields).toEqual(['salary']);
    const readableOnly = await callTool(employeeBridge(served, MEMBER_SERVED, FORBIDDEN), 'query_records', {
      objectName: EMPLOYEE, where: { department: 'x' },
    });
    expect(Object.keys(readableOnly.payload)).toEqual(['error']);
    // get_record names no field, so its forbidden refusal lists none.
    const get = await callTool(employeeBridge(served, MEMBER_SERVED, FORBIDDEN), 'get_record', { objectName: EMPLOYEE, recordId: 'r1' });
    expect(Object.keys(get.payload)).toEqual(['error']);
  });

  it('CONTROL: a field that does not exist, refused as such, still carries notRecorded', async () => {
    const answer = await callTool(
      employeeBridge(MEMBER_SERVED, MEMBER_SERVED, () => INVALID_FIELD('salery')),
      'aggregate_records',
      { objectName: EMPLOYEE, aggregations: [{ function: 'sum', field: 'salery', alias: 'total' }] },
    );
    expect([answer.payload.error.code, answer.payload.error.status]).toEqual(['INVALID_FIELD', 400]);
    expect(answer.payload.notRecorded).toEqual({ object: EMPLOYEE, fields: ['salery'] });
    expect(answer.payload.ifNotRecorded).toMatch(EN);
    expect(answer.payload.withheldFields).toBeUndefined();
  });
});
