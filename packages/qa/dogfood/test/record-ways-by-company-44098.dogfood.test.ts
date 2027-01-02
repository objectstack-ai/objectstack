// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44098] The same person reaches the same records through every door, in an
// organization with two companies (ADR-0117 D6 and D7, the notes of 2026-12-27).
//
// ── The list ────────────────────────────────────────────────────────────────
//
// record-ways-by-company.classification.ts says of every mounted route, every
// MCP tool, every domain of the raw dispatcher and every kind of declared
// endpoint whether it is a way to a record. This file reads all four from the
// booted stack and holds the list to them, both ways round. The stack composes
// every capability that has a provider (`CAPABILITY_PROVIDERS`), so a service
// that is new with its routes joins by itself. (`push` is left out: it needs a
// hosted relay to start, and mounts nothing.) A door that is listed as asked
// and that no question went through turns the last case red.
//
// Records do not travel over a subscription: the realtime service has no wire
// surface (its own no-channel-route.pin.test.ts), so no such door is listed.
//
// ── The scene ───────────────────────────────────────────────────────────────
//
// A group with two companies, East and South, and the four people of the last
// example under D7: a colleague in East, the rep of South, the manager of South
// (scope `company`, read and write) and finance at the head office (scope `org`,
// read). Everybody has the bare rights on their own records. Four objects:
//
//   rwc_open    its default is "own company" (`company_read_write`);
//   rwc_scoped  `private`: only a scope opens it;
//   rwc_ruled   `private`, with two sharing rules: one gives the record of East
//               to South, to edit; one gives each record to the sellers of its
//               own company, to read (`withinRecordCompany`);
//   rwc_followed follows its account, which everybody reads and changes, and is
//               kept to its own company (#48183,
//               `sharing.controlledByParent.withinRecordCompany`).
//
// Each object has four records: of East, of South (the rep's), of no company,
// and one marked with the group. What a person reaches comes from `rule` below,
// a few lines that restate the text, and never from asking a second door.
//
// Then South stops being a company, and the same doors answer for an
// organization with one: "own company" is everyone, the scope is `org`.
//
// An import that finds its record by a number unique in a company is asked once
// here, for the record of the other company. The rest of that rule (which
// company a row is of, jobs, documents, one company or none) is proven in
// import-match-in-company-44091.dogfood.test.ts.
//
// ── How much is asked ───────────────────────────────────────────────────────
//
// With two companies every way is asked by each of the four people, in six pairs
// of person and object; with one company in two pairs, which take turns among the
// four. A door that takes one record is asked for each pair about one record the
// rule gives, one it refuses, and always the other company's where the rule
// refuses that one. So the file stays near a minute. The local switch asks
// everything of everyone.
//
// ── What a red run prints, and the local switch ─────────────────────────────
//
// In CI, how many questions, and no more. A way that shows too much is a hole,
// and that output is public. On your own machine the same run names the ways. For
// the person and the records, and every question of everyone:
//
//   OS_TEST_RECORD_WAYS_DETAIL=1 pnpm --filter @objectstack/dogfood \
//     exec vitest run test/record-ways-by-company-44098.dogfood.test.ts
//
// ⛔ Never set it in CI; it is ignored there. A way that shows MORE than the rule
// gives goes to the maintainers in private, and in no issue, title or commit.

import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CAPABILITY_PROVIDERS, resolveAuthzContext } from '@objectstack/core';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { HttpDispatcher, dispatchRecordDelete } from '@objectstack/runtime';
import { defineStack } from '@objectstack/spec';
import { ApiEndpointSchema } from '@objectstack/spec/api';
import { ACTION_CONFIRMATION_SERVICE, EMBEDDER_SERVICE, type ICacheService, type RecordDeleteConfirmationHandOff } from '@objectstack/spec/contracts';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { MCP_DOOR_TOOL_NAMES } from '@objectstack/spec/system';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { CacheServicePlugin } from '../../../services/service-cache/src/index.js';
import { ROUTE_LEDGER } from '../../../runtime/src/route-ledger.js';
import { DOMAINS, doorsOf, ENDPOINTS, namesOf, ROUTES, TOOLS } from './record-ways-by-company.classification.js';

type Row = Record<string, any>;
const SYS = { context: { isSystem: true } } as const;
const APP = 'com.dogfood.record-ways';

const ACCOUNT = 'rwc_account';
const LINK = 'rwc_link';
const OPEN = 'rwc_open';
const SCOPED = 'rwc_scoped';
const RULED = 'rwc_ruled';
const FOLLOWED = 'rwc_followed';
const OBJECTS = [OPEN, SCOPED, RULED, FOLLOWED] as const;
type Obj = (typeof OBJECTS)[number];

const KEYS = ['east', 'south', 'none', 'group'] as const;
type Key = (typeof KEYS)[number];
const WEIGHT: Record<Key, number> = { east: 1, south: 2, none: 4, group: 8 };
const PEOPLE = ['colleague', 'rep', 'manager', 'finance'] as const;
type Person = (typeof PEOPLE)[number];

const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const text = (label: string) => Field.text({ label });
const nameOf = (object: Obj, key: Key) => `needle ${object} ${key}`;
const COLUMN = 'owning_company_id';
const COMPANY: Record<Person, string | null> = { colleague: 'rwc_east', rep: 'rwc_south', manager: 'rwc_south', finance: null };
const flowOf = (object: Obj, kind: 'list' | 'show' | 'mark' | 'all') => `${object}_${kind}`;

const objectOf = (name: Obj, sharingModel: string) => ObjectSchema.create({
  name, label: name, sharingModel: sharingModel as never,
  ...(name === FOLLOWED ? { sharing: { controlledByParent: { withinRecordCompany: true } } } : {}),
  enable: { searchable: true, apiEnabled: true, files: true, feeds: true },
  publicSharing: { enabled: true, allowedAudiences: ['link_only'], allowedPermissions: ['view'] } as never,
  fields: {
    name: Field.text({ label: 'Name', required: true, searchable: true }), note: text('Note'), stage: text('Stage'),
    weight: Field.number({ label: 'Weight' }), starts_at: Field.datetime({ label: 'Starts' }), ends_at: Field.datetime({ label: 'Ends' }),
    account: name === FOLLOWED ? Field.masterDetail(ACCOUNT, { label: 'Account', required: true }) : Field.lookup(ACCOUNT, { label: 'Account' }), tender: Field.boolean({ label: 'Tender' }),
    no: Field.text({ label: 'No', unique: 'company' }),
  },
  listViews: {
    calendar: {
      label: 'Calendar', type: 'calendar', data: { provider: 'object', object: name }, columns: ['name'],
      calendar: { startDateField: 'starts_at', endDateField: 'ends_at', titleField: 'name' },
    },
  },
  actions: [{
    name: `${name}_open`, label: 'Open', type: 'script', locations: ['record_page'], ai: { exposed: true, description: 'Answers the id of the record that the person started it on.' },
    body: { language: 'js', source: 'return { opened: ctx.recordId };' },
  }],
} as never);

const edge = (source: string, target: string) => ({ id: `${source}_${target}`, source, target });
const cel = (source: string) => ({ dialect: 'cel', source });
const flowsOf = (object: Obj) => [
  ...(['list', 'all'] as const).map((kind) => ({
    name: flowOf(object, kind), label: 'List', type: kind === 'all' ? 'screen' : 'autolaunched', status: 'active', runAs: kind === 'all' ? 'system' : 'user', variables: [{ name: 'found', type: 'list', isOutput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'get', type: 'get_record', label: 'Get', config: { objectName: object, limit: 50, outputVariable: 'found' } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [edge('start', 'get'), edge('get', 'end')],
  })),
  {
    name: flowOf(object, 'show'), label: 'Show', type: 'screen', status: 'active', runAs: 'user', variables: [{ name: 'found', type: 'list' }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'get', type: 'get_record', label: 'Get', config: { objectName: object, limit: 50, outputVariable: 'found' } },
      { id: 'ask', type: 'screen', label: 'Ask', config: { title: 'Ask', fields: [{ name: 'why', label: 'Why', type: 'text' }] } },
      { id: 'seen', type: 'screen', label: 'Seen', config: { title: 'Records', fields: [{ name: 'seen', label: 'Seen', type: 'text', defaultValue: cel('found') }] } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [edge('start', 'ask'), edge('ask', 'get'), edge('get', 'seen'), edge('seen', 'end')],
  },
  {
    name: flowOf(object, 'mark'), label: 'Mark', type: 'autolaunched', status: 'active', runAs: 'user', variables: [{ name: 'note', type: 'text', isInput: true }, { name: 'target', type: 'text', isInput: true }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'mark', type: 'update_record', label: 'Mark', config: { objectName: object, filter: { id: cel('target') }, fields: { note: cel('note') } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [edge('start', 'mark'), edge('mark', 'end')],
  },
];
const endpointsOf = (object: Obj) => [{
  name: `${object}_run`, path: `/api/v1/apps/rwc/${object}/run`, method: 'POST', summary: 'run', description: 'A declared endpoint over a flow.', type: 'flow', target: `${object}_list`, authRequired: true,
}, ...(['find', 'get', 'create', 'update', 'delete'] as const).map((operation) => ({
  name: `${object}_${operation}`, path: `/api/v1/apps/rwc/${object}/${operation}`, method: { find: 'GET', get: 'GET', create: 'POST', update: 'PATCH', delete: 'DELETE' }[operation],
  summary: operation, description: 'A declared endpoint over the data.', type: 'object_operation', objectParams: { object, operation }, authRequired: true,
}))];
const datasetOf = (object: Obj) => ({
  name: `${object}_ds`, label: object, object,
  dimensions: [{ name: 'name', label: 'Name', field: 'name', type: 'string' }],
  measures: [{ name: 'total', label: 'Total', aggregate: 'sum', field: 'weight' }],
});

const SIDE = ['sys_comment', 'sys_attachment', 'sys_activity', 'sys_business_unit', 'sys_import_job'];
const setOf = (name: string, bits: Row) => PermissionSetSchema.parse({ name, label: name, objects: Object.fromEntries(OBJECTS.map((o) => [o, bits])) });
const all = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true, allowTransfer: true, allowExport: true };
const baseline = PermissionSetSchema.parse({
  name: 'rwc_everybody', label: 'Own records', objects: {
    ...Object.fromEntries([...OBJECTS, ACCOUNT, LINK].map((o) => [o, all])), ...Object.fromEntries(SIDE.map((o) => [o, { allowRead: true, allowCreate: o === 'sys_comment' }])),
  },
});
const manager = setOf('rwc_manager', { ...all, readScope: 'company', writeScope: 'company' });
const finance = setOf('rwc_finance_read', { allowRead: true, allowExport: true, readScope: 'org' });

const app = defineStack({
  manifest: { id: APP, namespace: 'rwc', version: '0.0.0', type: 'app', name: 'Record ways', description: 'Two companies.' },
  requires: Object.keys(CAPABILITY_PROVIDERS).filter((token) => token !== 'push'),
  objects: [
    ObjectSchema.create({ name: ACCOUNT, label: 'Account', sharingModel: 'public_read_write', fields: { name: text('Name') } }),
    ObjectSchema.create({
      name: LINK, label: 'Link', sharingModel: 'public_read_write', owningCompany: { inheritFrom: OBJECTS.map((o) => `to_${o}`) },
      fields: { name: text('Name'), ...Object.fromEntries(OBJECTS.map((o) => [`to_${o}`, Field.lookup(o, { label: o })])) } as never,
      actions: OBJECTS.map((o) => ({
        name: `${o}_walk`, label: 'Walk', type: 'flow', target: `${o}_show`, locations: ['record_page'],
        ai: { exposed: true, description: 'Asks one screen and then shows the records the person reads.' },
      })) as never,
    }),
    objectOf(OPEN, 'company_read_write'), objectOf(SCOPED, 'private'), objectOf(RULED, 'private'), objectOf(FOLLOWED, 'controlled_by_parent'),
  ],
  permissions: [manager],
  positions: [{ name: 'rwc_manager_post', label: 'Manager', permissionSets: [manager.name] }, { name: 'rwc_seller', label: 'Seller', permissionSets: [] }],
  flows: OBJECTS.flatMap(flowsOf),
  apis: OBJECTS.flatMap(endpointsOf),
  datasets: OBJECTS.map(datasetOf),
  aiContexts: OBJECTS.map((object) => ({ name: `${object}_brief`, label: object, object, fields: ['name'] })),
  pages: OBJECTS.map((object) => ({
    name: `${object}_print`, label: object, type: 'record', object, kind: 'full', isDefault: true, print: { paperSize: 'A4' },
    regions: [{ name: 'main', components: [{ type: 'record:details', properties: { sections: [{ name: 's', label: 'S', columns: 1, fields: ['name'] }] } }] }],
  })),
} as never);

const embedder = {
  name: 'com.dogfood.fixed-embedder', version: '0.0.0',
  init: async (ctx: any) => ctx.registerService(EMBEDDER_SERVICE, { id: 'fixed', dimensions: 1, embed: async (texts: string[]) => texts.map(() => [1]) }),
};

/** [#48181] Nobody is asked about a `delete_record` in this file (see `single`); one that is asked about is noted here. */
let singlesAsked = 0;
/** A person confirms a bulk delete over MCP: here they say yes at once, and it runs as them, in the context of their own session, also when an agent asked. */
const approver = {
  name: 'com.dogfood.approves-deletes', version: '0.0.0',
  init: async (ctx: any) => ctx.registerService(ACTION_CONFIRMATION_SERVICE, {
    accepts: ['record_delete'],
    submit: async ({ objectName, records, permanent, toolName }: RecordDeleteConfirmationHandOff, asker: any) => {
      if (toolName === 'delete_record') singlesAsked += 1;
      const person = Object.keys(userId).find((name) => userId[name] === (asker.onBehalfOf?.userId ?? asker.userId))!;
      const auth: any = await stack.kernel.getServiceAsync('auth');
      const api = auth.api ?? await auth.getApi();
      const executionContext: any = await resolveAuthzContext({
        userAuthGates: undefined, apiKeyLifecycle: undefined, ql, headers: new Headers({ authorization: `Bearer ${token[person]}` }), getSession: async (headers: any) => api.getSession({ headers }),
      });
      await dispatchRecordDelete(stack.kernel as never, { executionContext, objectName, records, permanent, confirm: true });
      return { pendingId: 'approved' };
    },
  }),
};

const UNIT: Record<Person | 'owner', string> = { owner: 'rwc_east_sales', colleague: 'rwc_east_sales', rep: 'rwc_south', manager: 'rwc_south', finance: 'rwc_finance' };
const listedRoutes = (verdict?: string) => ROUTES.filter((family) => !verdict || family.verdict === verdict).flatMap((family) => doorsOf(family.doors, family.under));
const NEW_DOOR = 'not on the list: record-ways-by-company.classification.ts says in its header what to do with a new door';
const HINT = 'Which way is said on your own machine, who and what with OS_TEST_RECORD_WAYS_DETAIL=1 (see the header).';
/** The local switch (header). */
const DETAIL = process.env.OS_TEST_RECORD_WAYS_DETAIL === '1' && !process.env.CI;
const LIMIT = DETAIL ? 240_000 : 60_000;

let stack: VerifyStack;
let ql: any;
let knowledge: any;
let organization: string;
let dispatcher: HttpDispatcher;
/** Two companies, or one. */
let apart = true;
const token: Record<string, string> = {};
const userId: Record<string, string> = {};
const ids = {} as Record<Obj, Record<Key, string>>;
const account = 'rwc_account_1';

/** Every door this file went through, as it was spelled. */
const walked = new Set<string>();
interface Answer { status: number; text: string; json: any }
const answerOf = async (res: Response): Promise<Answer> => {
  const said = await res.text();
  let json: any;
  try { json = JSON.parse(said); } catch { json = undefined; }
  return { status: res.status, text: said, json: json?.data ?? json };
};
const throughDispatcher = async (person: string, method: string, path: string, body?: unknown): Promise<Answer> => {
  walked.add(`dispatcher ${method} ${path}`);
  const request = new Request(`http://tenant.example/api/v1${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token[person]}` } });
  try {
    const { result, response } = await dispatcher.dispatch(method, path, body, {}, { request });
    return await answerOf(result instanceof Response ? result : Response.json(response!.body, { status: response!.status }));
  } catch (err: any) {
    // A refusal is thrown to the host, which writes it.
    if (!err.code) throw err;
    return { status: err.status ?? err.statusCode ?? 400, text: err.message, json: undefined };
  }
};
const call = async (person: string | undefined, method: string, path: string, body?: unknown): Promise<Answer> =>
  walked.add(`${method} ${path}`) && answerOf(await stack.raw(path.startsWith('/api') ? path : `/api/v1${path}`, {
    method, headers: { 'content-type': 'application/json', ...(person ? { authorization: `Bearer ${token[person]}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }));
const tool = async (person: string, name: string, args: Row): Promise<Answer> => {
  walked.add(`mcp ${name}`).add('POST /mcp');
  const res = await stack.raw('/api/v1/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token[person]}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const rpc = JSON.parse(await res.text());
  const said = String(rpc?.result?.content?.[0]?.text ?? JSON.stringify(rpc));
  let json: any;
  try { json = JSON.parse(said); } catch { json = undefined; }
  return { status: rpc?.result?.isError || json?.error ? 400 : 200, text: said, json };
};

/** The records an answer carries, by their name or id. A refusal carries none, whatever it echoes. */
const inText = (object: Obj, said: string): Key[] => KEYS.filter((key) => said.includes(ids[object][key]) || said.includes(nameOf(object, key)));
const listed = (object: Obj, answer: Answer): Key[] => {
  if (answer.status !== 200) throw new Error(`answered ${answer.status}: ${answer.text.slice(0, 300)}`);
  return inText(object, answer.text);
};
const weighed = (sum: unknown): Key[] => KEYS.filter((key) => (Number(sum ?? 0) & WEIGHT[key]) !== 0);
/**
 * A door that takes one record is asked, for each person and object, about one
 * record the rule gives and one it refuses, which move on with every question.
 * The other company's record is asked about each time the rule refuses it (see
 * `agree`): a door that forgets the company gives that one away. A list, a sum
 * and a batch are always asked about all four.
 */
let sample: readonly Key[] = KEYS;
let sampled = false;
const each = async (opens: (key: Key) => Promise<boolean>): Promise<Key[]> => {
  sampled = true;
  const open: Key[] = [];
  for (const key of sample) if (await opens(key)) open.push(key);
  return open;
};
const sheets = (zip: Buffer): string => {
  let said = '';
  for (let at = zip.indexOf('PK\x01\x02', 0, 'latin1'); at >= 0; at = zip.indexOf('PK\x01\x02', at + 4, 'latin1')) {
    const [size, local] = [zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 42)];
    const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(from, from + size);
    said += zip.readUInt16LE(at + 10) === 8 ? inflateRawSync(body).toString('utf8') : body.toString('utf8');
  }
  return said;
};

const uri = encodeURIComponent;
const by = (person: Person, method: string, path: (object: Obj, id: string) => string, body?: (object: Obj, id: string) => unknown) =>
  (object: Obj) => each(async (key) => (await call(person, method, path(object, ids[object][key]), body?.(object, ids[object][key]))).status === 200);

interface Way { (person: Person, object: Obj): Promise<Key[] | number>; among?: readonly Key[] }
/** A way that answers for these records alone. */
const among = (keys: readonly Key[], way: Way): Way => Object.assign((person: Person, object: Obj) => way(person, object), { among: keys });
const inline = (object: Obj) => { const { name: _n, label: _l, ...rest } = datasetOf(object); return { ...rest, name: `${object}_draft`, label: 'Draft' }; };
const selection = { dimensions: ['name'], measures: ['total'] };
/** What one request answers for all the objects is asked once a person. */
const heard = new Map<string, Promise<Answer>>();
const once = (person: Person, door: string, ask: () => Promise<Answer>): Promise<Answer> => {
  const key = `${apart} ${person} ${door}`;
  if (!heard.has(key)) heard.set(key, ask());
  return heard.get(key)!;
};
let turn = 0;
/** Doors that are one door in several spellings take turns. */
const spelled = (...ways: string[]) => ways[turn++ % ways.length]!;
const triggers = (flow: string) => spelled(`/automation/${flow}/trigger`, `/automation/trigger/${flow}`, `/automation/rwc/${flow}/trigger`, `/automation/trigger/rwc/${flow}`);
const READS: Record<string, Way> = {
  list: async (p, o) => listed(o, await call(p, 'GET', `/data/${o}?limit=50`)),
  'list total': async (p, o) => Number((await call(p, 'GET', `/data/${o}?$top=1&$count=true`)).json.total),
  'record by id': (p, o) => by(p, 'GET', (x, id) => `/data/${x}/${id}`)(o),
  query: async (p, o) => listed(o, await call(p, 'POST', `/data/${o}/query`, { where: { stage: 'open' }, fields: ['id', 'name'] })),
  'related list': async (p, o) => listed(o, await call(p, 'GET', `/data/${o}?account=${account}`)),
  lookup: async (p, o) => listed(o, await call(p, 'GET', `/data/${o}?search=needle&$select=id,name&$top=20`)),
  board: async (p, o) => weighed((await call(p, 'POST', `/data/${o}/query`, { groupBy: ['stage'], aggregations: [{ function: 'sum', field: 'weight', alias: 'w' }] })).json.records?.[0]?.w),
  count: async (p, o) => Number((await call(p, 'POST', `/data/${o}/query`, { aggregations: [{ function: 'count', alias: 'n' }] })).json.records?.[0]?.n),
  calendar: async (p, o) => listed(o, await call(p, 'GET', `/data/${o}?$filter=${uri(JSON.stringify({ starts_at: { $gte: soon(0), $lt: soon(30) } }))}`)),
  gantt: async (p, o) => listed(o, await call(p, 'GET', `/data/${o}?$orderby=starts_at&$expand=account&$top=100`)),
  'record page': (p, o) => by(p, 'POST', (x, id) => `/data/${x}/${id}/page`, () => ({}))(o),
  'related on a record page': async (p, o) => listed(o, await call(p, 'POST', `/data/${ACCOUNT}/${account}/page`, { related: [{ object: o, field: 'account', top: 10 }] })),
  'reference on another record': async (p, o) => {
    const answer = await once(p, 'references', () => call(p, 'GET', `/data/${LINK}?$expand=${OBJECTS.map((x) => `to_${x}`).join(',')}`));
    return KEYS.filter((key) => answer.text.includes(nameOf(o, key)));
  },
  'export csv': async (p, o) => listed(o, await call(p, 'GET', `/data/${o}/export?format=csv`)),
  'export json': async (p, o) => listed(o, await call(p, 'POST', `/data/${o}/export`, { format: 'json' })),
  'export xlsx': async (p, o) => {
    const res = await stack.raw(`/api/v1/data/${o}/export?format=xlsx`, { headers: { authorization: `Bearer ${token[p]}` } });
    expect(res.status).toBe(200);
    return inText(o, sheets(Buffer.from(await res.arrayBuffer())));
  },
  search: async (p, o) => listed(o, await call(p, 'GET', `/search?q=needle&objects=${o}`)),
  'search page': async (p, o) => listed(o, await once(p, 'search page', () => call(p, 'GET', '/search?q=needle&limit=100'))),
  analytics: async (p, o) => weighed((await call(p, 'POST', '/analytics/query', { cube: o, measures: ['weight_sum'] })).json.rows?.[0]?.weight_sum),
  dataset: async (p, o) => listed(o, await call(p, 'POST', '/analytics/dataset/query', { datasetName: `${o}_ds`, selection })),
  'report draft': async (p, o) => listed(o, await call(p, 'POST', '/analytics/dataset/query', { dataset: inline(o), selection })),
  dashboard: async (p, o) => listed(o, await call(p, 'POST', '/analytics/dataset/query/batch', { queries: [{ datasetName: `${o}_ds`, selection }] })),
  print: (p, o) => each(async (key) => {
    const { status } = await call(p, 'POST', '/print/records', { app: APP, object: o, recordId: ids[o][key], page: `${o}_print` });
    expect([404, 503]).toContain(status);
    return status === 503;
  }),
  'share link': (p, o) => each(async (key) => {
    const made = await call(p, 'POST', '/share-links', { object: o, recordId: ids[o][key] });
    if (made.status !== 201) return false;
    const seen = await call(undefined, 'GET', `/share-links/${made.json.token}/resolve`);
    expect(listed(o, seen)).toEqual([key]);
    expect((await call(p, 'GET', `/share-links?object=${o}&recordId=${ids[o][key]}`)).json).toHaveLength(1);
    expect((await call(p, 'DELETE', `/share-links/${made.json.id}`)).status).toBe(200);
    return true;
  }),
  comments: async (p, o) => listed(o, await once(p, 'comments', () => call(p, 'GET', '/data/sys_comment?limit=200'))),
  'comment threads': async (p, o) => listed(o, await call(p, 'POST', '/comments/threads/query', { object: o })),
  attachments: async (p, o) => listed(o, await call(p, 'GET', `/data/sys_attachment?limit=200&parent_object=${o}`)),
  activity: async (p, o) => listed(o, await call(p, 'GET', `/data/sys_activity?limit=200&object_name=${o}`)),
  'attachment versions': (p, o) => by(p, 'GET', (x, id) => `/attachments/att_${id}/versions`)(o),
  'calendar feed': async (p, o) => {
    const made = await call(p, 'POST', '/calendar-feeds', { object: o, view: 'calendar' });
    expect(made.status, made.text).toBe(201);
    const seen = await call(undefined, 'GET', `${new URL(made.json.url, 'http://x').pathname}`);
    expect((await call(p, 'DELETE', `/calendar-feeds/${made.json.id}`)).status).toBe(200);
    return listed(o, seen);
  },
  'comment on a record': (p, o) => each(async (key) => (await call(p, 'POST', '/data/sys_comment', { thread_id: `${o}:${ids[o][key]}`, body: 'said' })).status === 201),
  'comment resolved': (p, o) => each(async (key) => {
    const door = `/comments/cmt_${ids[o][key]}/resolution`;
    if ((await call(p, 'PUT', door, { resolved: true })).status !== 200) return false;
    return (await call(p, 'PUT', door, { resolved: false })).status === 200;
  }),
  lock: (p, o) => by(p, 'GET', (x, id) => `/data/${x}/${id}/lock`)(o),
  'flows a change would start': (p, o) => by(p, 'POST', () => '/automation/_record-starts', (x, id) => ({ object: x, recordId: id, changes: { note: 'z' } }))(o),
  // Finance has no company, so the only one this can name is that of the source record.
  'company of a record made from it': among(['east', 'south'], (p, o) => each(async (key) => {
    const { status, json, text: said } = await call(p, 'POST', `/data/${LINK}/move-company/default`, { record: { [`to_${o}`]: ids[o][key], owner_id: userId.finance } });
    expect(status, said).toBe(200);
    return json.companyId === `rwc_${key}`;
  })),
  locks: async (p, o) => {
    const { json } = await call(p, 'POST', `/data/${o}/locks`, { recordIds: KEYS.map((key) => ids[o][key]) });
    return KEYS.filter((_, i) => json.records[i].locked !== null);
  },
  'field access': (p, o) => by(p, 'GET', (x, id) => `/data/${x}/${id}/field-access`)(o),
  explanation: (p, o) => each(async (key) => (await call(p, 'POST', '/security/explain', { object: o, operation: 'read', recordId: ids[o][key] })).json?.record?.visible === true),
  'flow as the person': async (p, o) => listed(o, await call(p, 'POST', triggers(flowOf(o, 'list')), { params: {} })),
  'screen as the person': async (p, o) => {
    const flow = flowOf(o, 'show');
    const { runId } = (await call(p, 'POST', triggers(flow), { params: {} })).json;
    const run = spelled(`/automation/${flow}/runs/${runId}`, `/automation/rwc/${flow}/runs/${runId}`);
    const answer = await call(p, 'POST', `${run}/resume`, { inputs: { why: 'x' } });
    expect(listed(o, await call(p, 'GET', `${run}/screen`))).toEqual(listed(o, answer));
    // The records on it are those of the person who started it, and nobody else opens it.
    for (const other of PEOPLE) if (other !== p) expect((await call(other, 'GET', `${run}/screen`)).status).toBe(403);
    return listed(o, answer);
  },
  'declared find': async (p, o) => listed(o, await call(p, 'GET', `/api/v1/apps/rwc/${o}/find`)),
  'declared flow': async (p, o) => listed(o, await call(p, 'POST', `/api/v1/apps/rwc/${o}/run`, {})),
  'declared get': (p, o) => by(p, 'GET', (x, id) => `/api/v1/apps/rwc/${x}/get?id=${id}`)(o),
  'action on a record': (p, o) => each(async (key) => {
    const id = ids[o][key];
    return (await call(p, 'POST', spelled(`/actions/${o}/${o}_open/${id}`, `/actions/rwc/${o}/${o}_open/${id}`, `/actions/${o}/${o}_open`), { recordId: id })).status === 200;
  }),
  'import match': async (p, o) => {
    const { json, text: said, status } = await call(p, 'POST', `/data/${o}/import`, { format: 'json', writeMode: 'update', matchFields: ['name'], dryRun: true, rows: KEYS.map((key) => ({ name: nameOf(o, key), note: 'dry' })) });
    expect(status, said).toBe(200);
    return KEYS.filter((_, i) => json.results[i].action === 'updated');
  },
  'mcp query_records': async (p, o) => listed(o, await tool(p, 'query_records', { objectName: o })),
  'mcp get_record': (p, o) => each(async (key) => (await tool(p, 'get_record', { objectName: o, recordId: ids[o][key] })).status === 200),
  'mcp get_record_context': (p, o) => each(async (key) => (await tool(p, 'get_record_context', { objectName: o, recordId: ids[o][key] })).status === 200),
  'mcp aggregate_records': async (p, o) => weighed((await tool(p, 'aggregate_records', { objectName: o, aggregations: [{ function: 'sum', field: 'weight', alias: 'w' }] })).json.rows?.[0]?.w),
  'mcp query_dataset': async (p, o) => listed(o, await tool(p, 'query_dataset', { datasetName: `${o}_ds`, selection })),
  'mcp run_action': (p, o) => each(async (key) => (await tool(p, 'run_action', { objectName: o, actionName: `${o}_open`, recordId: ids[o][key] })).status === 200),
  'mcp read_file': (p, o) => each(async (key) => (await tool(p, 'read_file', { objectName: o, recordId: ids[o][key], attachmentId: `att_${ids[o][key]}` })).status === 200),
  'mcp search_knowledge': async (p, o) => listed(o, await once(p, 'knowledge', () => tool(p, 'search_knowledge', { query: 'needle', topK: 20 }))),
  'mcp resume_run': async (p, o) => {
    const begun = await tool(p, 'run_action', { objectName: LINK, actionName: `${o}_walk`, recordId: 'link_south' });
    const { runId, screen } = begun.json?.result ?? begun.json ?? {};
    return listed(o, await tool(p, 'resume_run', { runId, values: { why: 'x' }, screenNodeId: screen?.nodeId }));
  },
  'dispatcher list': async (p, o) => listed(o, await throughDispatcher(p, 'GET', `/data/${o}`)),
  'dispatcher query': async (p, o) => listed(o, await throughDispatcher(p, 'POST', `/data/${o}/query`, { where: { stage: 'open' } })),
  'dispatcher get': (p, o) => each(async (key) => (await throughDispatcher(p, 'GET', `/data/${o}/${ids[o][key]}`)).status === 200),
  file: (p, o) => each(async (key) => (await call(p, 'GET', `/storage/files/file_${ids[o][key]}`)).status === 302),
  'file preview': (p, o) => each(async (key) => /PREVIEW/.test((await call(p, 'GET', `/storage/files/file_${ids[o][key]}/preview`)).json?.error?.code ?? '')),
  'file preview url': (p, o) => each(async (key) => /PREVIEW/.test((await call(p, 'GET', `/storage/files/file_${ids[o][key]}/preview/url`)).json?.error?.code ?? '')),
  // No provider marks files here: whoever may read the file is told so, and the rest are refused before that.
  'file watermarked': (p, o) => each(async (key) => (await call(p, 'GET', `/storage/files/file_${ids[o][key]}/watermarked`)).json?.error?.code === 'WATERMARKED_COPY_NOT_OFFERED'),
  'a unit that is no company any more': among(['east', 'south'], async (p, o) => {
    const { json } = await call(p, 'POST', '/data/sys_business_unit/company-change/preview', { changes: ['rwc_east', 'rwc_south'].map((unitId) => ({ unitId, kind: 'division' })) });
    const counted = (json.groups as Row[]).filter((group) => (group.objects as Row[]).some((row) => row.object === o && row.count === 1));
    return (['east', 'south'] as const).filter((key) => counted.some((group) => group.from?.id === `rwc_${key}`));
  }),
  'file url': (p, o) => by(p, 'GET', (_, id) => `/storage/files/file_${id}/url`)(o),
  'approval lock': (p, o) => by(p, 'GET', (x, id) => `/approvals/records/${x}/${id}/lock`)(o),
  'approval locks': async (p, o) => {
    const { json } = await call(p, 'POST', `/approvals/records/${o}/locks`, { recordIds: idList(o) });
    return KEYS.filter((_, i) => json.records[i].locked !== null);
  },
  'assigned work': async (p, o) => {
    let found = 0;
    for (const from of ['owner', 'rep']) {
      const { json } = await call(p, 'GET', `/security/users/${userId[from]}/assigned-work`);
      found += (json.objects as Row[]).find((row) => row.object === o)?.count ?? 0;
    }
    return found;
  },
  'preview of a move': async (p, o) => 4 - (await call(p, 'POST', `/data/${o}/move-company/preview`, { ids: idList(o) })).json.unavailable,
  clone: async (p, o) => {
    const keys = await each(async (key) => (await call(p, 'POST', `/data/${o}/${ids[o][key]}/clone`, { overrides: { name: 'copy' } })).status === 201);
    // The copy is the person's: it stands in their company, not in that of the record it was made from.
    if (apart) for (const copy of await store(o, { name: 'copy' })) expect(copy[COLUMN]).toBe(COMPANY[p]);
    await restore(o);
    return keys;
  },
};

const shareRows = {} as Record<Obj, Row[]>;
const rows = {} as Record<Obj, Row[]>;
const store = async (table: string, where: Row = {}): Promise<Row[]> => ql.find(table, { where, limit: 500, ...SYS });
/** What was deleted and put back below the hooks is in no index. */
const index = async () => { for (const object of OBJECTS) await knowledge.reindexSource(`${object}_src`); };
const snapshot = async () => {
  for (const object of OBJECTS) {
    rows[object] = await store(object);
    shareRows[object] = await store('sys_record_share', { object_name: object });
  }
};
/** Put the four records and their shares back to what the scene says, below every hook. */
const restore = async (object: Obj) => {
  for (const [table, want, where] of [[object, rows[object], {}], ['sys_record_share', shareRows[object], { object_name: object }]] as const) {
    const driver = ql.getDriverForObject(table);
    const have = new Map((await store(table, where)).map((row) => [String(row.id), row]));
    for (const row of want) {
      const now = have.get(String(row.id));
      have.delete(String(row.id));
      if (!now) await driver.create(table, row);
      else if (now.owner_id !== row.owner_id || now.owning_company_id !== row.owning_company_id) {
        await driver.update(table, row.id, { owner_id: row.owner_id, owning_company_id: row.owning_company_id });
      }
    }
    for (const id of have.keys()) await driver.delete(table, id);
  }
  // A record that was taken away left its reference empty.
  for (const key of KEYS) await ql.getDriverForObject(LINK).update(LINK, `link_${key}`, { [`to_${object}`]: ids[object][key] });
};
const keysWhere = async (object: Obj, holds: (row: Row | undefined) => boolean) => {
  const now = new Map((await store(object)).map((row) => [String(row.id), row]));
  return KEYS.filter((key) => holds(now.get(ids[object][key])));
};
const idList = (object: Obj) => KEYS.map((key) => ids[object][key]);
const perKey = async (object: Obj, send: (id: string) => Promise<unknown>) => { await each(async (key) => Boolean(await send(ids[object][key]))); };

let marks = 0;
/** One door that updates: what is stored afterwards is what is judged. */
const lands = (send: (person: Person, object: Obj, note: string) => Promise<unknown>): Way => async (person, object) => {
  const note = `note ${++marks}`;
  await send(person, object, note);
  return keysWhere(object, (row) => row?.note === note);
};
const loose = { options: { atomic: false, continueOnError: true } };
const importJob = async (p: string, o: Obj, note: string) => {
  const made = await call(p, 'POST', `/data/${o}/import/jobs`, { format: 'json', writeMode: 'update', matchFields: ['id'], rows: idList(o).map((id) => ({ id, note })) });
  expect(made.status, made.text).toBe(201);
  const id = made.json.jobId;
  await expect.poll(async () => (await call(p, 'GET', `/data/import/jobs/${id}`)).json?.status, { timeout: 10_000, interval: 10 }).toMatch(/succeeded|failed/);
  return id;
};
/** A file on its way onto a record: a place for it, the bytes, and the door that puts it there. */
const completed = async (p: string, onto: Row): Promise<boolean> => {
  const { json } = await call(p, 'POST', '/storage/upload/presigned', { filename: 'n.txt', mimeType: 'text/plain', size: 1, scope: 'attachments' });
  const put = await stack.raw(String(json.uploadUrl).replace(/^https?:\/\/[^/]+/, ''), { method: 'PUT', headers: json.headers ?? { 'content-type': 'text/plain' }, body: 'x' });
  expect(put.status).toBeLessThan(300);
  return (await call(p, 'POST', '/storage/upload/complete', { fileId: json.fileId, ...onto })).status === 200;
};
const CHANGES: Record<string, Way> = {
  'by id': lands((p, o, note) => perKey(o, (id) => call(p, 'PATCH', `/data/${o}/${id}`, { note }))),
  updateMany: lands((p, o, note) => call(p, 'POST', `/data/${o}/updateMany`, { records: idList(o).map((id) => ({ id, data: { note } })), ...loose })),
  batch: lands((p, o, note) => call(p, 'POST', `/data/${o}/batch`, { operation: 'update', records: idList(o).map((id) => ({ id, data: { note } })), ...loose })),
  'cross-object batch': lands((p, o, note) => perKey(o, (id) => call(p, 'POST', '/batch', { operations: [{ object: o, action: 'update', id, data: { note } }] }))),
  import: lands((p, o, note) => call(p, 'POST', `/data/${o}/import`, { format: 'json', writeMode: 'update', matchFields: ['id'], rows: idList(o).map((id) => ({ id, note })) })),
  'import job': async (p, o) => {
    const note = `note ${++marks}`;
    const { results } = (await call(p, 'GET', `/data/import/jobs/${await importJob(p, o, note)}/results`)).json;
    const reached = await keysWhere(o, (row) => row?.note === note);
    // What the job says of each row is what became of it.
    expect(KEYS.filter((_, i) => (results as Row[]).some((row) => row.row === i + 1 && row.action === 'updated'))).toEqual(reached);
    return reached;
  },
  'undo of an import': async (p, o) => {
    const [before, after] = [`before ${++marks}`, `after ${marks}`];
    const driver = ql.getDriverForObject(o);
    for (const id of idList(o)) await driver.update(o, id, { note: before });
    const id = await importJob('admin', o, after);
    expect(await keysWhere(o, (row) => row?.note === after)).toEqual([...KEYS]);
    // An undo that takes longer than a request waits goes on by itself.
    if ((await call(p, 'POST', `/data/import/jobs/${id}/undo`)).json?.running) {
      await expect.poll(async () => (await call(p, 'GET', `/data/import/jobs/${id}`)).json?.undo?.state, { timeout: 30_000, interval: 50 }).not.toBe('running');
    }
    return keysWhere(o, (row) => row?.note === before);
  },
  'flow as the person': lands((p, o, note) => perKey(o, (id) => call(p, 'POST', `/automation/${flowOf(o, 'mark')}/trigger`, { params: { note, target: id } }))),
  'declared update': lands((p, o, note) => perKey(o, (id) => call(p, 'PATCH', `/api/v1/apps/rwc/${o}/update?id=${id}`, { note }))),
  'mcp update_record': lands((p, o, note) => perKey(o, (id) => tool(p, 'update_record', { objectName: o, recordId: id, data: { note } }))),
  'mcp create_upload_link': (p, o) => each(async (key) => {
    const { json } = await tool(p, 'create_upload_link', { objectName: o, recordId: ids[o][key], attachments: true });
    const link = String(json?.url ?? json?.uploadUrl ?? '');
    if (!link) return false;
    walked.add(`PUT ${new URL(link).pathname}`);
    const sent = await stack.raw(new URL(link).pathname, { method: 'PUT', headers: { authorization: `Bearer ${token[p]}`, 'content-type': 'text/plain', 'x-file-name': 'n.txt' }, body: 'x' });
    if (sent.status >= 300) throw new Error(`the link answered ${sent.status} ${await sent.text()}`);
    return true;
  }),
  'attach a file': (p, o) => each((key) => completed(p, { attachTo: { parentObject: o, parentId: ids[o][key] } })),
  'next version of a file': (p, o) => each((key) => completed(p, { newVersionOf: { attachmentId: `att_${ids[o][key]}` } })),
  'older version of a file': (p, o) => each(async (key) => {
    expect(await completed('admin', { newVersionOf: { attachmentId: `att_${ids[o][key]}` } })).toBe(true);
    return (await call(p, 'POST', `/attachments/att_${ids[o][key]}/versions/1/restore`, {})).status === 200;
  }),
  'dispatcher update': lands((p, o, note) => perKey(o, (id) => throughDispatcher(p, 'PATCH', `/data/${o}/${id}`, { note }))),
  explanation: (p, o) => each(async (key) => (await call(p, 'GET', `/security/explain?object=${o}&operation=update&recordId=${ids[o][key]}`)).json?.record?.visible === true),
};

const taken = (holds: (row: Row | undefined) => boolean, send: (person: Person, object: Obj) => Promise<unknown>): Way => async (person, object) => {
  await send(person, object);
  const keys = await keysWhere(object, holds);
  await restore(object);
  return keys;
};
const gone = (send: (person: Person, object: Obj) => Promise<unknown>) => taken((row) => row === undefined, send);
/**
 * One record at a time over MCP. Past five in ten minutes the door asks the
 * person instead, and the approval, which runs as them, would answer for the
 * door. So each question starts with the whole allowance, and none is asked about.
 */
const single = (who: (person: Person) => string) => gone(async (p, o) => {
  await (await stack.kernel.getServiceAsync<ICacheService>('cache')).clear();
  singlesAsked = 0;
  await perKey(o, (id) => tool(who(p), 'delete_record', { objectName: o, recordId: id, confirm: true }));
  if (singlesAsked > 0) throw new Error('a single delete was asked about: the approval answered, not the door');
});
const REMOVES: Record<string, Way> = {
  'by id': gone((p, o) => perKey(o, (id) => call(p, 'DELETE', `/data/${o}/${id}`))),
  deleteMany: gone((p, o) => call(p, 'POST', `/data/${o}/deleteMany`, { ids: idList(o), ...loose })),
  batch: gone((p, o) => call(p, 'POST', `/data/${o}/batch`, { operation: 'delete', records: idList(o).map((id) => ({ id })), ...loose })),
  'cross-object batch': gone((p, o) => perKey(o, (id) => call(p, 'POST', '/batch', { operations: [{ object: o, action: 'delete', id }] }))),
  'declared delete': gone((p, o) => perKey(o, (id) => call(p, 'DELETE', `/api/v1/apps/rwc/${o}/delete?id=${id}`))),
  'mcp delete_record': single((p) => p),
  'mcp delete_records': gone((p, o) => tool(p, 'delete_records', { objectName: o, where: {}, confirm: true })),
  'dispatcher delete': gone((p, o) => perKey(o, (id) => throughDispatcher(p, 'DELETE', `/data/${o}/${id}`))),
  'share by hand': async (p, o) => {
    const keys = await each(async (key) => {
      const made = await call(p, 'POST', `/data/${o}/${ids[o][key]}/shares`, { recipientType: 'user', recipientId: userId.admin, accessLevel: 'read' });
      return made.status < 300;
    });
    await restore(o);
    return keys;
  },
  'share withdrawn': async (p, o) => {
    const keys = await each(async (key) => {
      const id = `shr_${key}`;
      await ql.insert('sys_record_share', { id, object_name: o, record_id: ids[o][key], recipient_type: 'user', recipient_id: userId.admin, access_level: 'read', source: 'manual', organization_id: organization }, SYS);
      await call(p, 'DELETE', `/data/${o}/${ids[o][key]}/shares/${id}`);
      return (await store('sys_record_share', { id })).length === 0;
    });
    await restore(o);
    return keys;
  },
  'list of shares': (p, o) => by(p, 'GET', (x, id) => `/data/${x}/${id}/shares`)(o),
};
const handed = (send: (person: Person, object: Obj, to: string) => Promise<unknown>) =>
  taken((row) => row?.owner_id === userId.finance, (p, o) => send(p, o, userId.finance!));
const GIVES: Record<string, Way> = {
  'change owner': handed((p, o, ownerId) => perKey(o, (id) => call(p, 'POST', `/data/${o}/${id}/change-owner`, { ownerId }))),
  'change owner of many': handed((p, o, ownerId) => call(p, 'POST', `/data/${o}/change-owner`, { ids: idList(o), ownerId })),
  'by id': handed((p, o, owner_id) => perKey(o, (id) => call(p, 'PATCH', `/data/${o}/${id}`, { owner_id }))),
  updateMany: handed((p, o, owner_id) => call(p, 'POST', `/data/${o}/updateMany`, { records: idList(o).map((id) => ({ id, data: { owner_id } })), ...loose })),
  import: handed((p, o, owner_id) => call(p, 'POST', `/data/${o}/import`, { format: 'json', writeMode: 'update', matchFields: ['id'], rows: idList(o).map((id) => ({ id, owner_id })) })),
  'assigned work': handed(async (p, o, toUserId) => {
    for (const from of ['owner', 'rep']) await call(p, 'POST', `/security/users/${userId[from]}/assigned-work/transfer`, { toUserId, objects: [o] });
  }),
};

const agent = (person: Person) => `agent ${person}`;
const AGENT_READS: Record<string, Way> = {
  'agent query_records': async (p, o) => listed(o, await tool(agent(p), 'query_records', { objectName: o })),
  'agent get_record': (p, o) => each(async (key) => (await tool(agent(p), 'get_record', { objectName: o, recordId: ids[o][key] })).status === 200),
  'agent aggregate_records': async (p, o) => weighed((await tool(agent(p), 'aggregate_records', { objectName: o, aggregations: [{ function: 'sum', field: 'weight', alias: 'w' }] })).json.rows?.[0]?.w),
};
const AGENT_CHANGES: Record<string, Way> = {
  'agent update_record': lands((p, o, note) => perKey(o, (id) => tool(agent(p), 'update_record', { objectName: o, recordId: id, data: { note } }))),
};
const AGENT_REMOVES: Record<string, Way> = {
  'agent delete_record': single(agent),
  'agent delete_records': gone((p, o) => tool(agent(p), 'delete_records', { objectName: o, where: {}, confirm: true })),
};
/** A create that names a company: the two it is asked with, and the row that is stored. */
const made = (send: (person: Person, object: Obj, data: Row) => Promise<unknown>): Way => async (person, object) => {
  const keys: Key[] = [];
  for (const key of ['east', 'south'] as const) {
    const name = `made ${++marks}`;
    await send(person, object, { name, account, [COLUMN]: `rwc_${key}` });
    const [row] = await store(object, { name });
    if (row?.[COLUMN] === `rwc_${key}`) keys.push(key);
  }
  await restore(object);
  return keys;
};
const MAKES: Record<string, Way> = {
  create: made((p, o, data) => call(p, 'POST', `/data/${o}`, data)),
  createMany: made((p, o, data) => call(p, 'POST', `/data/${o}/createMany`, [data])),
  batch: made((p, o, data) => call(p, 'POST', `/data/${o}/batch`, { operation: 'create', records: [{ data }] })),
  'cross-object batch': made((p, o, data) => call(p, 'POST', '/batch', { operations: [{ object: o, action: 'create', data }] })),
  import: made((p, o, data) => call(p, 'POST', `/data/${o}/import`, { format: 'json', writeMode: 'insert', rows: [data] })),
  'declared create': made((p, o, data) => call(p, 'POST', `/api/v1/apps/rwc/${o}/create`, data)),
  'mcp create_record': made((p, o, data) => tool(p, 'create_record', { objectName: o, data })),
  'agent create_record': made((p, o, data) => tool(agent(p), 'create_record', { objectName: o, data })),
  'dispatcher create': made((p, o, data) => throughDispatcher(p, 'POST', `/data/${o}`, data)),
};
const EMAIL = (person: string) => `rwc-${person}@verify.test`;
const PASSWORD = 'Rwc-Pass-123';
async function mint(person: string): Promise<string> {
  const REDIRECT = 'http://127.0.0.1:33418/callback';
  const scope = 'openid profile email offline_access data:read data:write actions:execute';
  const post = (path: string, body: unknown, headers: Row = {}) => stack.api(`/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const resource = ((await stack.kernel.getServiceAsync('auth')) as any).getMcpResourceUrl();
  const client = await (await post('/oauth2/register', {
    client_name: 'record ways', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', application_type: 'native', scope,
  })).json() as Row;
  const signed = await post('/sign-in/email', { email: EMAIL(person), password: PASSWORD });
  const cookie = signed.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const verifier = randomBytes(32).toString('base64url');
  const asked = new URLSearchParams({
    client_id: client.client_id, redirect_uri: REDIRECT, response_type: 'code', scope, state: 'st', resource,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  });
  const to = (await stack.api(`/auth/oauth2/authorize?${asked}`, { headers: { cookie }, redirect: 'manual' })).headers.get('location') ?? '';
  const agreed = await (await post('/oauth2/consent', { accept: true, oauth_query: to.slice(to.indexOf('?')) }, { cookie, origin: 'http://localhost:3000' })).json() as Row;
  const code = new URL(agreed.redirect_uri ?? agreed.url).searchParams.get('code')!;
  const answer = await (await stack.api('/auth/oauth2/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier, resource }).toString(),
  })).json() as Row;
  return answer.access_token;
}

type Verb = 'read' | 'change' | 'remove' | 'give' | 'make' | 'move';
/** Nobody here reaches two companies, so with two no record goes from one to the other. */
const MOVES: Record<string, Way> = {
  'move to a company': async (p, o) => {
    const companyId = apart && COMPANY[p] === 'rwc_east' ? 'rwc_south' : 'rwc_east';
    const there = () => keysWhere(o, (row) => row?.[COLUMN] === companyId);
    const before = await there();
    await call(p, 'POST', `/data/${o}/move-company`, { ids: idList(o), companyId });
    const moved = (await there()).filter((key) => !before.includes(key));
    await restore(o);
    return moved;
  },
};

/**
 * What the text gives, and nothing else.
 *
 *  - the own record, to read, change, delete and give away;
 *  - "own company" as the default: read and change, for who belongs to the
 *    record's company. A record of the group is every company's, one of no company
 *    is nobody's. It opens no deletion and no giving away;
 *  - the scope `company`: all of it, by the company of the post;
 *  - the scope `org`, for finance to read;
 *  - the rule that shares the record of East with South: change and give away;
 *    the rule for the sellers: read, each their own company's;
 *  - with one company, "own company" is everyone and the scope is `org`.
 *
 * An agent that acts for a person reads, changes and deletes what that person
 * may (#46791).
 *
 * Two lines restate what happens today, where the text does not
 * decide: a rule for the sellers of the record's own company gives a record of
 * the group to nobody, and with one company the manager manages the shares of
 * every record. And one is not asked: a record of no company, or of the group,
 * moved into the person's own company.
 */
function rule(person: Person, object: Obj, key: Key, verb: Verb): boolean {
  const own = person === 'rep' && key === 'south';
  const inSouth = !apart || key === 'south' || key === 'group';
  const inEast = !apart || key === 'east' || key === 'group';
  const byDefault = object === OPEN && (!apart || (person === 'colleague' ? inEast : person !== 'finance' && inSouth));
  const byScope = person === 'manager' && inSouth;
  const byRule = object === RULED && key === 'east' && (person === 'rep' || person === 'manager');
  // Who reads the account reads what follows it in their own companies, and who reads it may change it: the account is everybody's.
  const byAccount = object === FOLLOWED && (!apart || (person === 'colleague' ? inEast : person === 'finance' || inSouth));
  const byPosition = object === RULED && (!apart || (person === 'colleague' && key === 'east')) && (person === 'colleague' || person === 'rep');
  if (verb === 'make') return key === 'east' ? person === 'colleague' || !apart : key === 'south' && apart && (person === 'rep' || person === 'manager');
  if (verb === 'move') return !apart && key !== 'east' && rule(person, object, key, 'give');
  if (object === FOLLOWED && verb !== 'read') return byAccount;
  if (verb === 'read') return own || byAccount || byPosition || byDefault || byScope || byRule || person === 'finance';
  if (verb === 'change') return own || byDefault || byScope || byRule;
  if (verb === 'give') return own || byScope || byRule || (byDefault && !apart);
  return own || byScope;
}
const expected = (p: Person, o: Obj, verb: Verb) => KEYS.filter((key) => rule(p, o, key, verb));

/** A record that follows another has no shares of its own and is not handed over at these doors: they give no more than the rule, and may give less. */
const NOT_OF_A_FOLLOWER = new Set(['share by hand', 'share withdrawn', 'list of shares', 'change owner', 'change owner of many', 'assigned work']);

type Ways = Record<string, Way>;
type Pair = readonly [Person, Obj];
/**
 * Who asks about what. Each way is asked by each of the four, and each object is
 * met for each reason to reach it: the default, the scope, the rules, the whole
 * organization. A person with one reason for all three objects takes them in turn.
 * With one company one pair is always a refused one: the colleague has no reason there.
 */
const pairsOf = (n: number): Pair[] => apart
  ? [
    ['colleague', OPEN], ['colleague', n % 2 ? SCOPED : RULED], ['rep', RULED], ['rep', n % 2 ? OPEN : SCOPED],
    ['manager', OBJECTS[n % 3]!], ['finance', OBJECTS[(n + 1) % 3]!],
    [PEOPLE[n % 4]!, FOLLOWED],
  ]
  : [['colleague', SCOPED], ([['rep', OPEN], ['manager', SCOPED], ['rep', RULED], ['finance', OPEN], ['colleague', FOLLOWED]] as const)[n % 5]!];
const everyPair = PEOPLE.flatMap((person) => OBJECTS.map((object): Pair => [person, object]));

/** What each way answers against what the rule gives. */
async function agree(ways: Ways, verb: Verb) {
  const wrong: string[] = [];
  const doors = new Set<string>();
  let asked = 0;
  for (const [n, [name, way]] of Object.entries(ways).entries()) {
    for (const [person, object] of DETAIL ? everyPair : pairsOf(n)) {
      const given = expected(person, object, verb);
      const refused = KEYS.filter((key) => !given.includes(key));
      turn += 1;
      asked += 1;
      const theirs = refused.find((key) => (key === 'east' || key === 'south') && `rwc_${key}` !== COMPANY[person]);
      sample = DETAIL ? KEYS : [...new Set([given[turn % given.length], refused[turn % refused.length], theirs])].filter((key): key is Key => key !== undefined);
      sampled = false;
      const got = await way(person, object).catch((err: Error) => `threw ${err.message.slice(0, 400)}`);
      const want = given.filter((key) => (way.among ?? KEYS).includes(key) && (!sampled || sample.includes(key)));
      const same = object === FOLLOWED && verb !== 'read' && NOT_OF_A_FOLLOWER.has(name) ? Array.isArray(got) && got.every((key) => want.includes(key))
        : typeof got === 'number' ? got === want.length : JSON.stringify([...got].sort()) === JSON.stringify([...want].sort());
      if (same) continue;
      doors.add(name);
      wrong.push(`${name}: ${person}, ${object}: got ${JSON.stringify(got)}, the rule gives ${JSON.stringify(want)}`);
    }
  }
  expect(wrong.length, DETAIL ? `\n${wrong.join('\n')}\n` : `of ${asked} questions not answered as the rule says. ${process.env.CI ? HINT : `Ways: ${[...doors].join(', ')}`}`).toBe(0);
}

/** A print and a preview that are allowed end at an address where nothing listens; agents sign in. */
const ENV = {
  OS_PRINT_BROWSER_ENDPOINT: 'ws://127.0.0.1:9', OS_PRINT_CONSOLE_URL: 'http://127.0.0.1:9/_console', OS_STORAGE_PREVIEW_CONVERTER_URL: 'http://127.0.0.1:9',
  OS_OIDC_PROVIDER_ENABLED: 'true',
};
const envBefore = Object.fromEntries(Object.keys(ENV).map((name) => [name, process.env[name]]));

beforeAll(async () => {
  Object.assign(process.env, ENV);
  stack = await bootStack(app as never, {
    companies: 'any-number', extraPlugins: [embedder, new CacheServicePlugin(), approver],
    security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, baseline, finance], fallbackPermissionSet: baseline.name }),
  });
  dispatcher = new HttpDispatcher(stack.kernel as never);
  const passages = new Map<string, Row>();
  knowledge = await stack.kernel.getServiceAsync('knowledge');
  const files: any = await stack.kernel.getServiceAsync('file-storage');
  token.admin = await stack.signIn();
  ql = await stack.kernel.getServiceAsync('objectql');
  organization = String((await ql.find('sys_organization', { limit: 1, ...SYS }))[0].id);
  userId.admin = (await ql.findOne('sys_user', { where: {}, orderBy: [{ field: 'created_at', order: 'asc' }], ...SYS })).id;
  const own = { organization_id: organization };
  for (const [id, kind, parent] of [
    ['rwc_group', 'division', null], ['rwc_finance', 'department', 'rwc_group'], ['rwc_east', 'company', 'rwc_group'],
    ['rwc_east_sales', 'department', 'rwc_east'], ['rwc_south', 'company', 'rwc_group'],
  ] as const) await ql.insert('sys_business_unit', { id, name: id, kind, parent_business_unit_id: parent, active: true, ...own }, SYS);
  for (const [person, unit] of Object.entries(UNIT)) {
    const email = EMAIL(person);
    token[person] = await stack.signUp(email, PASSWORD);
    userId[person] = (await ql.findOne('sys_user', { where: { email }, ...SYS })).id;
    await ql.insert('sys_business_unit_member', { user_id: userId[person], business_unit_id: unit, is_primary: true, ...own }, SYS);
  }
  await ql.insert('sys_user_position', { user_id: userId.manager, position: 'rwc_manager_post', business_unit_id: 'rwc_south', ...own }, SYS);
  for (const person of ['colleague', 'rep'] as const) await ql.insert('sys_user_position', { user_id: userId[person], position: 'rwc_seller', ...own }, SYS);
  await ql.insert('sys_user_permission_set', { user_id: userId.finance, permission_set: finance.name, ...own }, SYS);

  await ql.insert(ACCOUNT, { id: account, name: 'Account', ...own }, SYS);
  for (const object of OBJECTS) {
    ids[object] = {} as Record<Key, string>;
    for (const [i, key] of KEYS.entries()) {
      const made = await call(key === 'south' ? 'rep' : 'owner', 'POST', `/data/${object}`, {
        name: nameOf(object, key), stage: 'open', weight: WEIGHT[key], tender: key === 'east', account,
        starts_at: soon(i + 1), ends_at: soon(i + 1.1),
      });
      expect(made.status, made.text).toBe(201);
      ids[object][key] = String(made.json.id ?? made.json.record.id);
    }
    const driver = ql.getDriverForObject(object);
    await driver.update(object, ids[object].none, { owning_company_id: null });
    await driver.update(object, ids[object].group, { owning_company_id: 'rwc_group' });
    for (const key of KEYS) {
      const id = ids[object][key];
      await files.upload(`rwc/${id}`, Buffer.from('x'), { contentType: 'text/plain' });
      await ql.insert('sys_comment', { id: `cmt_${id}`, thread_id: `${object}:${id}`, body: nameOf(object, key), author_id: userId.owner, ...own }, SYS);
      await ql.insert('sys_file', { id: `file_${id}`, key: `rwc/${id}`, name: 'a.txt', mime_type: 'text/plain', size: 1, status: 'committed', scope: 'attachments', ...own }, SYS);
      await ql.insert('sys_attachment', { id: `att_${id}`, parent_object: object, parent_id: id, file_id: `file_${id}`, file_name: 'a.txt', mime_type: 'text/plain', size: 1, ...own }, SYS);
    }
  }
  for (const person of PEOPLE) token[agent(person)] = await mint(person);
  // A store that answers every passage it was given: what is left out is the service's doing.
  knowledge.registerAdapter('every_passage', {
    id: 'every_passage', upsert: async (docs: Row[]) => docs.forEach((d) => passages.set(d.id, d)), delete: async (gone: string[]) => gone.forEach((id) => passages.delete(id)),
    search: async () => [...passages.values()].map((d) => ({ ...d, chunkId: `${d.id}#0`, documentId: d.id, snippet: d.content, score: 1 })), size: () => passages.size,
  });
  for (const object of OBJECTS) {
    knowledge.registerSource({ name: `${object}_src`, label: object, adapter: 'every_passage', source: { kind: 'object', object, content: ['name'] } });
  }
  for (const key of KEYS) await ql.insert(LINK, { id: `link_${key}`, name: `link ${key}`, ...Object.fromEntries(OBJECTS.map((o) => [`to_${o}`, ids[o][key]])), ...own }, SYS);
  const byPost = await call('admin', 'POST', '/sharing/rules', {
    name: 'rwc_by_post', label: 'By post', object: RULED, criteria: { stage: 'open' }, recipientType: 'position', recipientId: 'rwc_seller', withinRecordCompany: true, accessLevel: 'read',
  });
  expect(byPost.status, byPost.text).toBeLessThan(300);
  const shared = await call('admin', 'POST', '/sharing/rules', {
    name: 'rwc_tenders', label: 'Tenders', object: RULED, criteria: { tender: true }, recipientType: 'business_unit', recipientId: 'rwc_south', accessLevel: 'edit',
  });
  expect(shared.status, shared.text).toBe(201);
  await index();
  await snapshot();
}, 120_000);
afterAll(async () => {
  await stack?.stop?.();
  for (const [name, value] of Object.entries(envBefore)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
});

/** One case for each kind of question, in parts of at most 12 ways, so that a slow machine still ends each within its limit. */
const verbs = (reads: Ways) => ([
  ['read', reads, 'read'], ['change', CHANGES, 'change'], ['remove', REMOVES, 'remove'], ['give away', GIVES, 'give'], ['make', MAKES, 'make'], ['move', MOVES, 'move'],
  ['read, by an agent', AGENT_READS, 'read'], ['change, by an agent', AGENT_CHANGES, 'change'], ['remove, by an agent', AGENT_REMOVES, 'remove'],
] as Array<[string, Ways, Verb]>).flatMap(([name, ways, verb]) => {
  const all = Object.entries(ways);
  const parts = Array.from({ length: Math.ceil(all.length / 12) }, (_, i) => Object.fromEntries(all.slice(i * 12, (i + 1) * 12)));
  return parts.map((part, i): [string, Ways, Verb] => [parts.length > 1 ? `${name}, part ${i + 1}` : name, part, verb]);
});

describe('the list is closed', () => {
  const twice = (names: string[]) => names.filter((name, i) => names.indexOf(name) !== i);

  it('every mounted route is on it, once, and nothing on it is gone', async () => {
    const http: any = await stack.kernel.getServiceAsync('http-server');
    const mounted = new Set<string>([
      ...http.getRawApp().routes.map((route: Row) => `${route.method} ${route.path}`),
      ...http.getMountedRoutes().map((route: Row) => `${route.method} ${route.pattern}`),
    ]);
    const all = listedRoutes();
    expect(twice(all)).toEqual([]);
    expect([...mounted].filter((door) => !all.includes(door)), NEW_DOOR).toEqual([]);
    expect(all.filter((door) => !mounted.has(door)), 'on the list and not mounted any more').toEqual([]);
  });

  it('so is every MCP tool, every domain of the raw dispatcher and every kind of declared endpoint', async () => {
    const res = await stack.raw('/api/v1/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token.admin}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    const served: string[] = ((await res.json()) as any).result.tools.map((entry: Row) => entry.name);
    const tools = Object.values(TOOLS).flatMap(namesOf);
    const registry = new Set([...MCP_DOOR_TOOL_NAMES, ...served]);
    expect(twice(tools)).toEqual([]);
    expect([...registry].filter((name) => !tools.includes(name)), NEW_DOOR).toEqual([]);
    expect(tools.filter((name) => !registry.has(name)), 'on the list and no tool any more').toEqual([]);

    const domains: string[] = (dispatcher as any).domainRegistry.list().map((entry: Row) => entry.prefix);
    expect([...domains].sort(), NEW_DOOR).toEqual(['/data', ...namesOf(DOMAINS.mounted)].sort());
    // The routes of `/data`, as the ledger declares them and as the handler asks for them.
    const hosted = doorsOf(DOMAINS.asked);
    const handler = readFileSync(new URL('../../../runtime/src/domains/data.ts', import.meta.url), 'utf8');
    expect(ROUTE_LEDGER.filter((row) => row.domain === '/data').map((row) => row.route).sort(), NEW_DOOR).toEqual([...hosted].sort());
    expect([...handler.matchAll(/\bm === '([A-Z]+)'/g)].map((arm) => arm[1]).sort(), NEW_DOOR).toEqual(hosted.map((door) => door.split(' ')[0]).sort());
    expect([...ApiEndpointSchema.shape.type.options].sort(), NEW_DOOR).toEqual(Object.keys(ENDPOINTS).sort());
  });

  it('a flow that runs as the system shows its caller every record, as the list says', async () => {
    const answer = await call('colleague', 'POST', `/automation/${flowOf(SCOPED, 'all')}/trigger`, { params: {} });
    expect(listed(SCOPED, answer)).toEqual([...KEYS]);
    expect(expected('colleague', SCOPED, 'read')).toEqual([]);
  });
});

describe('two companies: every way gives what the rule gives', () => {
  it.each(verbs(READS))('%s', (_name, ways, verb) => agree(ways, verb), LIMIT);

  it('an import by a number unique in a company leaves the record of the other company as it is', async () => {
    for (const object of OBJECTS) {
      const east = { id: ids[object].east, no: 'N-1', note: 'old' };
      await ql.update(object, { ...east }, SYS);
      // The rep of South, who may change this record of East where a rule shares it.
      const answer = await call('rep', 'POST', `/data/${object}/import`, { format: 'json', writeMode: 'upsert', matchFields: ['no'], rows: [{ no: 'N-1', name: 'imported', note: 'new', account }] });
      expect(answer.json?.results?.[0]?.action, answer.text).toBe('created');
      expect(await store(object, { no: 'N-1' })).toEqual(expect.arrayContaining([
        expect.objectContaining(east), expect.objectContaining({ name: 'imported', note: 'new', [COLUMN]: 'rwc_south' }),
      ]));
      await restore(object);
      await ql.update(object, { id: east.id, no: null }, SYS);
    }
  });

  it('a report that starts at another record and joins one that follows its account names those of the own company', async () => {
    const field = `to_${FOLLOWED}.name`;
    const dataset = {
      name: 'rwc_joined_draft', label: 'Joined', object: LINK, include: [`to_${FOLLOWED}`],
      dimensions: [{ name: 'followed', label: 'Followed', field, type: 'string' }], measures: [{ name: 'rows', label: 'Rows', aggregate: 'count' }],
    };
    for (const person of PEOPLE) {
      const answer = await call(person, 'POST', '/analytics/dataset/query', { dataset, selection: { dimensions: ['followed'], measures: ['rows'] } });
      expect(listed(FOLLOWED, answer).length, person).toBe(expected(person, FOLLOWED, 'read').length);
    }
  });
});

describe('one company: every way answers as in an organization without companies', () => {
  beforeAll(async () => {
    apart = false;
    await ql.update('sys_business_unit', { id: 'rwc_south', kind: 'division' }, SYS);
    // The rule for a post is worked out again: both holders, all four records, and the tender beside it.
    await vi.waitFor(async () => expect(await store('sys_record_share', { object_name: RULED })).toHaveLength(9), { timeout: 15_000, interval: 50 });
    await index();
    await snapshot();
  });
  // A unit that stops being the only company is told of none, so there is nothing to count.
  // And South is no company, so its record gives none to a record made from it.
  const { 'a unit that is no company any more': _, 'company of a record made from it': __, ...reads } = READS;
  it.each(verbs(reads))('%s', (_name, ways, verb) => agree(ways, verb), LIMIT);
});

describe('no door is on the list as asked and was not gone through', () => {
  /** The door a request went through: of the patterns it fits, the one that says most of it. */
  const through = (request: string, doors: string[]): string | undefined => {
    const [method, path] = request.split(' ');
    const parts = path!.split('?')[0]!.split('/');
    const holes = (door: string) => door.split('/:').length;
    return doors
      .filter((door) => {
        const pattern = door.split(' ')[1]!.split('/');
        return door.startsWith(`${method} `) && pattern.length === parts.length && pattern.every((part, i) => part.startsWith(':') || part === parts[i]);
      })
      .sort((a, b) => holes(a) - holes(b))[0];
  };

  it('each was', () => {
    const hosted = doorsOf(DOMAINS.asked);
    const gone = new Set<string>();
    for (const request of walked) {
      if (request.startsWith('dispatcher ')) gone.add(`dispatcher ${through(request.slice(11), hosted)}`);
      else gone.add(request.startsWith('mcp ') ? request : String(through(request.replace(/ (?!\/api)/, ' /api/v1'), listedRoutes())));
    }
    const asked = [...listedRoutes('asked'), ...hosted.map((door) => `dispatcher ${door}`), ...namesOf(TOOLS.asked).map((name) => `mcp ${name}`)];
    expect(asked.filter((door) => !gone.has(door)), 'listed as asked, and no question of this file went through it').toEqual([]);
  });
});
