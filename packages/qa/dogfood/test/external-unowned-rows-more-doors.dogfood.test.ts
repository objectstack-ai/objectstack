// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// An external member reads a record without an owner only by a row rule
// (ADR-0090 D11), at the read doors that answer a record from somewhere other
// than its own list, on a real boot.
//
// `external-unowned-rows.dogfood.test.ts` holds the record's own doors (list,
// by id, query, search, export, analytics, MCP rows). This file holds the ones
// that reach a record by another way:
//
//   - by naming it: MCP `get_record` and `get_record_context`, the print door;
//   - by a relation: a related list, an analytics relationship path, a formula
//     that reads through a lookup;
//   - by a stored definition: a flow started at the trigger door, a dataset
//     (over HTTP and over MCP), an import's match;
//   - by a copy or a side record: the knowledge index, comments, attachments,
//     the activity feed, the audit ledger (which is the record's history tab),
//     inbound mail, and the notice a mention sends.
//
// Three people hold the SAME object grants: `external` has no row rule,
// `ruled` has `region == 'open'`, and `member` is the ordinary member, the
// control. ⚠️ No test title states a value.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import type { PluginContext } from '@objectstack/core';
import { defineStack } from '@objectstack/spec';
import { EMBEDDER_SERVICE } from '@objectstack/spec/contracts';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { addPerson, externalUnownedSecurity, type Person } from './fixtures/external-unowned-rows-fixture.js';

const SYS = { isSystem: true } as const;
type Row = Record<string, any>;
type Who = 'external' | 'ruled' | 'member';
type Region = 'open' | 'closed';
const WHO: readonly Who[] = ['external', 'ruled', 'member'];
const REGIONS: readonly Region[] = ['open', 'closed'];
/** The regions each person's records are in: the one answer every door below owes. */
const READS: Record<Who, Region[]> = { external: [], ruled: ['open'], member: ['closed', 'open'] };

const APP = 'com.dogfood.external-unowned-doors';
const SHELF = 'eud_shelf';
const ITEM = 'eud_item';
const REQUEST = 'eud_request';
const FLOW = 'eud_list_items';
const DATASET = 'eud_items';
const PAGE = 'eud_item_document';
const SOURCE = 'eud_item_text';

const doorsStack = defineStack({
  manifest: {
    id: APP, namespace: 'eud', version: '0.0.0', type: 'app', name: 'Records without an owner, the other doors',
    description: 'A catalogue without an owner, reached by a relation, a definition, a copy or a side record.',
  },
  requires: ['audit', 'messaging', 'mailbox', 'knowledge', 'record-context'],
  objects: [
    ObjectSchema.create({ name: SHELF, label: 'Shelf', sharingModel: 'public_read_write', fields: { name: Field.text({ label: 'Name' }) } }),
    ObjectSchema.create({
      name: ITEM, label: 'Item', sharingModel: 'public_read_write', ownership: 'none', enable: { files: true },
      fields: {
        name: Field.text({ label: 'Name', required: true }),
        region: Field.text({ label: 'Region' }),
        shelf: Field.lookup(SHELF, { label: 'Shelf' }),
      },
    }),
    // Each person owns a request for each item: they read the request, and the item only by the rule.
    ObjectSchema.create({
      name: REQUEST, label: 'Request', sharingModel: 'private',
      fields: {
        name: Field.text({ label: 'Name' }),
        item: Field.lookup(ITEM, { label: 'Item' }),
        item_region: Field.formula({ label: 'Item region', expression: 'record.item.region', returnType: 'text' } as never),
      },
    }),
  ],
  flows: [{
    name: FLOW, label: 'List items', type: 'autolaunched', runAs: 'user',
    variables: [{ name: 'found', type: 'list', isOutput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'get', type: 'get_record', label: 'Get items', config: { objectName: ITEM, limit: 50, outputVariable: 'found' } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'get' }, { id: 'e2', source: 'get', target: 'end' }],
  }],
  datasets: [{
    name: DATASET, label: 'Items', object: ITEM,
    dimensions: [{ name: 'region', label: 'Region', field: 'region', type: 'string' }],
    measures: [{ name: 'item_count', label: 'Items', aggregate: 'count' }],
  }],
  aiContexts: [{ name: 'eud_item_brief', label: 'Item', object: ITEM, fields: ['name', 'region'] }],
  pages: [{
    name: PAGE, label: 'Item', type: 'record', object: ITEM, kind: 'full', isDefault: true, print: { paperSize: 'A4' },
    regions: [{
      name: 'main',
      components: [{ type: 'record:details', properties: { sections: [{ name: 'item', label: 'Item', columns: 1, fields: ['name'] }] } }],
    }],
  }],
} as never);

const SIDE_TABLES = ['sys_comment', 'sys_attachment', 'sys_activity', 'sys_audit_log', 'sys_mail_message', 'sys_mail_association'];
const objects = {
  ...Object.fromEntries([SHELF, ITEM, REQUEST].map((o) => [o, { allowRead: true, allowCreate: true, allowEdit: true }])),
  ...Object.fromEntries(SIDE_TABLES.map((o) => [o, { allowRead: true }])),
};
const plain = PermissionSetSchema.parse({ name: 'eud_plain', label: 'Plain', objects });
const ruled = PermissionSetSchema.parse({
  name: 'eud_rule', label: 'Row rule', objects,
  rowLevelSecurity: [{ name: 'open_items', object: ITEM, operation: 'select', using: "region == 'open'" }],
});

// The print door reads the record before it asks for a browser, so an address
// nothing listens on tells "not found" from "found, and no browser".
const PRINT_ENV: Record<string, string | undefined> = {
  OS_PRINT_BROWSER_ENDPOINT: 'ws://127.0.0.1:9', OS_PRINT_CONSOLE_URL: 'http://127.0.0.1:9/_console', OS_PRINT_CHROMIUM_PATH: undefined,
};

/** The embedder the knowledge service asks for before it serves; the store below reads no vector. */
const fixedEmbedder = {
  name: 'com.dogfood.fixed-embedder',
  version: '0.0.0',
  init: async (ctx: PluginContext) =>
    ctx.registerService(EMBEDDER_SERVICE, { id: 'fixed', dimensions: 1, embed: async (texts: string[]) => texts.map(() => [1]) }),
};

/** A knowledge store that answers every passage it was given: what is left out is the service's doing. */
function everyPassageAdapter() {
  const passages = new Map<string, Row>();
  return {
    id: 'every_passage',
    upsert: async (docs: Row[]) => docs.forEach((d) => passages.set(d.id, d)),
    delete: async (gone: string[]) => gone.forEach((id) => passages.delete(id)),
    search: async () => [...passages.values()].map((d) => ({
      chunkId: `${d.id}#0`, documentId: d.id, sourceId: d.sourceId, sourceRecordId: d.sourceRecordId, sourceObject: d.sourceObject,
      title: d.title, snippet: d.content, score: 1, metadata: d.metadata, docHash: d.docHash,
    })),
    size: () => passages.size,
  };
}

describe('an external member and a record without an owner: the doors that reach it another way', () => {
  let stack: VerifyStack;
  let ql: any;
  let organization = '';
  let shelf = '';
  const people = {} as Record<Who, Person>;
  const items = {} as Record<Region, string>;
  const savedEnv: Record<string, string | undefined> = {};

  const insert = async (object: string, data: Row): Promise<string> =>
    String((await ql.insert(object, { organization_id: organization, ...data }, { context: SYS })).id);
  const regionOf = (id: unknown) => REGIONS.find((region) => items[region] === id);

  async function door(who: Who, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
    const res = await stack.apiAs(people[who].token, method, path, body as never);
    return { status: res.status, body: await res.json() };
  }
  async function served(who: Who, method: string, path: string, body?: unknown): Promise<any> {
    const answer = await door(who, method, path, body);
    expect(answer.status, `${who} · ${path}: ${JSON.stringify(answer.body)}`).toBe(200);
    return answer.body;
  }
  async function mcp(who: Who, name: string, args: Row): Promise<any> {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${people[who].token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    return JSON.parse(((await res.json()) as any).result.content[0].text);
  }
  /** The regions one door answers each person, beside the ones it owes them. */
  async function expectRegions(regions: (who: Who) => Promise<Array<Region | undefined>>): Promise<void> {
    const seen: Row = {};
    for (const who of WHO) seen[who] = [...(await regions(who))].sort();
    expect(seen).toEqual(READS);
  }
  /** The same question of a door that takes one record: which of the two does it open? */
  const opened = async (opens: (region: Region) => Promise<boolean>): Promise<Region[]> => {
    const open: Region[] = [];
    for (const region of REGIONS) if (await opens(region)) open.push(region);
    return open;
  };

  beforeAll(async () => {
    for (const [key, value] of Object.entries(PRINT_ENV)) {
      savedEnv[key] = process.env[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    stack = await bootStack(doorsStack as never, {
      security: externalUnownedSecurity(plain, ruled), automation: true, extraPlugins: [fixedEmbedder, new MCPServerPlugin()],
    });
    ql = await stack.kernel.getServiceAsync('objectql');
    organization = String((await ql.find('sys_organization', { limit: 1, context: SYS }))[0].id);
    people.external = await addPerson(stack, 'external', 'external', plain);
    people.ruled = await addPerson(stack, 'ruled', 'external', ruled);
    people.member = await addPerson(stack, 'member', 'member', plain);
    shelf = await insert(SHELF, { name: 'shelf' });
    const mailbox = await insert('sys_mailbox', { name: 'Support', address: 'support@verify.test' });
    for (const region of REGIONS) {
      const id = (items[region] = await insert(ITEM, { name: `item ${region}`, region, shelf }));
      for (const who of WHO) await insert(REQUEST, { name: region, item: id, owner_id: people[who].id });
      await insert('sys_comment', { thread_id: `${ITEM}:${id}`, body: region, author_id: people.member.id });
      const file = await insert('sys_file', { key: `eud/${region}`, name: region, mime_type: 'text/plain', size: 1, status: 'committed' });
      await insert('sys_attachment', { parent_object: ITEM, parent_id: id, file_id: file, file_name: region, mime_type: 'text/plain', size: 1 });
      const mail = await insert('sys_mail_message', {
        mailbox_id: mailbox, subject: region, received_at: '2026-01-05T09:00:00.000Z', association_state: 'associated', dedupe_key: region,
      });
      await insert('sys_mail_association', {
        mail_message_id: mail, object_name: ITEM, record_id: id, matched_address: 'a@verify.test', matched_field: 'name', matched_by: 'ingest',
      });
    }
  }, 180_000);

  afterAll(async () => {
    await stack?.stop?.();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('CONTROL: the item has no owner column, and each person reads their own requests', async () => {
    expect('owner_id' in ql.getSchema(ITEM).fields).toBe(false);
    for (const who of WHO) expect((await served(who, 'GET', `/data/${REQUEST}`)).total, who).toBe(2);
  });

  it('MCP: one record by id, and its context pack', async () => {
    for (const tool of ['get_record', 'get_record_context']) {
      await expectRegions((who) => opened(async (region) => {
        const answer = await mcp(who, tool, { objectName: ITEM, recordId: items[region] });
        if (answer.error) expect(answer.error, tool).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
        else expect(JSON.stringify(answer), tool).toContain(`item ${region}`);
        return !answer.error;
      }));
    }
  });

  it('print: a record the person cannot open is not found, before any browser is asked', async () => {
    await expectRegions((who) => opened(async (region) => {
      const { status, body } = await door(who, 'POST', '/print/records', { app: APP, object: ITEM, recordId: items[region], page: PAGE });
      expect([[404, 'RECORD_NOT_FOUND'], [503, 'SERVICE_UNAVAILABLE']]).toContainEqual([status, body.error.code]);
      return status === 503;
    }));
  }, 30_000);

  it('a related list: rows and total', async () => {
    await expectRegions(async (who) => {
      const { records, total } = await served(who, 'GET', `/data/${ITEM}?shelf=${shelf}`);
      expect(total, who).toBe(records.length);
      return records.map((r: Row) => r.region);
    });
  });

  it('a relationship path: analytics groups, and a formula through the lookup', async () => {
    // Each person reads both of their requests; one whose item they may not read counts in a group that names no region.
    const groups: Row = {};
    for (const who of WHO) {
      const { data } = await served(who, 'POST', '/analytics/query', { cube: REQUEST, measures: ['count'], dimensions: ['item.region'] });
      groups[who] = Object.fromEntries(data.rows.map((r: Row) => [r['item.region'], Number(r.count)]));
    }
    expect(groups).toEqual({ external: { '(restricted)': 2 }, ruled: { '(restricted)': 1, open: 1 }, member: { closed: 1, open: 1 } });
    await expectRegions(async (who) =>
      (await served(who, 'GET', `/data/${REQUEST}`)).records.map((r: Row) => r.item_region).filter(Boolean));
  });

  it('a flow started at the trigger door reads as the person who starts it', async () => {
    await expectRegions(async (who) => {
      const { data } = await served(who, 'POST', `/automation/${FLOW}/trigger`, { params: {} });
      expect(data.success, JSON.stringify(data)).toBe(true);
      return data.output.found.map((r: Row) => r.region);
    });
  });

  it('a dataset, over HTTP and over MCP', async () => {
    const question = { datasetName: DATASET, selection: { measures: ['item_count'], dimensions: ['region'] } };
    await expectRegions(async (who) => (await served(who, 'POST', '/analytics/dataset/query', question)).rows.map((r: Row) => r.region));
    await expectRegions(async (who) => {
      const answer = await mcp(who, 'query_dataset', question);
      expect(answer.rows, JSON.stringify(answer)).toBeInstanceOf(Array);
      return answer.rows.map((r: Row) => r.region);
    });
  });

  it('an import matches only records the person reads', async () => {
    const rows = REGIONS.map((region) => ({ name: `item ${region}` }));
    await expectRegions(async (who) => {
      const { results } = await served(who, 'POST', `/data/${ITEM}/import`, {
        format: 'json', rows, writeMode: 'update', matchFields: ['name'], dryRun: true,
      });
      return results.filter((r: Row) => r.action === 'updated').map((r: Row) => regionOf(r.id));
    });
  });

  it('the knowledge index: a passage is served only with its record', async () => {
    const knowledge: any = await stack.kernel.getServiceAsync('knowledge');
    const adapter = everyPassageAdapter();
    knowledge.registerAdapter(adapter.id, adapter);
    knowledge.registerSource({ name: SOURCE, label: 'Items', adapter: adapter.id, source: { kind: 'object', object: ITEM, content: ['name', 'region'] } });
    await knowledge.reindexSource(SOURCE);
    expect(adapter.size(), 'both records are indexed').toBe(2);
    await expectRegions(async (who) =>
      (await knowledge.search('item', { sourceIds: [SOURCE], executionContext: people[who].context })).map((h: Row) => regionOf(h.sourceRecordId)));
    // The same question at the door an AI client asks it.
    await expectRegions(async (who) => {
      const answer = JSON.stringify(await mcp(who, 'search_knowledge', { query: 'item' }));
      expect(answer).toContain('hits');
      return REGIONS.filter((region) => answer.includes(`item ${region}`));
    });
  });

  it('what is kept beside the record: comments, files, activity, history and mail', async () => {
    const about: Array<[table: string, filter: string, region: (r: Row) => Region | undefined]> = [
      ['sys_comment', '', (r) => r.body],
      ['sys_attachment', `&parent_object=${ITEM}`, (r) => regionOf(r.parent_id)],
      ['sys_activity', `&object_name=${ITEM}`, (r) => regionOf(r.record_id)],
      ['sys_audit_log', `&object_name=${ITEM}`, (r) => regionOf(r.record_id)],
      ['sys_mail_message', '', (r) => r.subject],
      ['sys_mail_association', '', (r) => regionOf(r.record_id)],
    ];
    const seen: Row = {};
    const expected: Row = {};
    for (const [table, filter, region] of about) {
      for (const who of WHO) {
        const { records, total } = await served(who, 'GET', `/data/${table}?limit=200${filter}`);
        seen[`${table} · ${who}`] = { regions: records.map(region).sort(), total };
        expected[`${table} · ${who}`] = { regions: READS[who], total: READS[who].length };
      }
    }
    expect(seen).toEqual(expected);
  });

  it('a mention notifies only a person who reads the record', async () => {
    const mentioned: Row = Object.fromEntries(WHO.map((who) => [who, []]));
    for (const region of REGIONS) {
      const author = await stack.signIn();
      const res = await stack.apiAs(author, 'POST', '/data/sys_comment', {
        thread_id: `${ITEM}:${items[region]}`, body: `look at ${region}`, mentions: JSON.stringify(WHO.map((who) => people[who].id)),
      });
      expect(res.status, await res.clone().text()).toBe(201);
    }
    // The member reads both records, so their second notice marks the end of the writer's work.
    const notices = async () => (await ql.find('sys_notification', { where: { topic: 'collab.mention' }, context: SYS }))
      .filter((n: Row) => n.payload?.url);
    await expect.poll(async () => (await notices()).filter((n: Row) => n.dedup_key.endsWith(people.member.id)).length, { timeout: 10_000 }).toBe(2);
    for (const notice of await notices()) {
      const who = WHO.find((w) => notice.dedup_key.endsWith(people[w].id))!;
      mentioned[who].push(regionOf(notice.source_id));
    }
    expect(Object.fromEntries(WHO.map((who) => [who, mentioned[who].sort()]))).toEqual(READS);
  }, 30_000);
});
