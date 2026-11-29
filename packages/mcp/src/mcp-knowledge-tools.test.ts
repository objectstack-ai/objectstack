// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0149 D2] `search_knowledge` on MCP, over a fake bridge (the executor —
 * `aiExposed` and the row-level re-check — is pinned with the knowledge
 * service, in `service-knowledge`'s `knowledge-tools.test.ts`).
 *
 * Pinned here: the tool registers only on a bridge carrying both knowledge
 * members, and only for a grant that admits `data:read`; its description and
 * argument schema are the ones the bridge's definition carries, never a copy
 * in this package; the arguments reach the bridge as sent, an undeclared one
 * is refused before the bridge is asked, and a refusal the bridge throws comes
 * back as the coded tool error; a skill binding `search_knowledge` is listed
 * in `prompts/list` where the tool is served and withheld, with a debug line
 * naming the tool, where it is not; and the stdio bridge runs each call as the
 * principal it resolves for that call.
 *
 * And over the knowledge service's REAL definition and executor (ADR-0161 K9,
 * rules 1, 2 and 4): `tools/list` over HTTP and over stdio answer the same
 * `search_knowledge` definition, byte for byte, carrying `scope`,
 * `granularity` and `groupBy` (the definition converts to the SDK's input
 * schema whole: a definition that did not would register no tool at all); and
 * a call over either door answers one hit per record, one per group with its
 * value, and only the scoped records' hits.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToolListChangedNotificationSchema, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { MCP_OAUTH_SCOPE_DATA_READ, MCP_OAUTH_SCOPE_DATA_WRITE } from '@objectstack/spec/ai';
import type { KnowledgeHit, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { IDataEngine, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import { assertEngineFindOnePredicate, type EngineFindOneQueryInput } from '@objectstack/metadata-core';
import { KnowledgeService, getKnowledgeToolDefinitions, recordToDocument } from '@objectstack/service-knowledge';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import { MCPServerPlugin } from './plugin.js';
import { SEARCH_KNOWLEDGE_TOOL_NAME, type McpDataBridge } from './mcp-http-tools.js';
import type { McpSkillBridge } from './skill-prompts.js';
import { createStdioDataBridge, type StdioKnowledgeToolsService } from './stdio-data-bridge.js';

/** A stand-in for the knowledge service's definition: distinctive, so a copy anywhere else cannot match by accident. */
const DEFINITION = {
  name: SEARCH_KNOWLEDGE_TOOL_NAME,
  description: 'DEFINED-BY-EXECUTOR search: cite the passages you used.',
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', minLength: 1 },
      sourceIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
      topK: { type: 'integer', minimum: 1, maximum: 20 },
    },
    required: ['query'],
    additionalProperties: false,
  },
};

const ANSWER = {
  hits: [{ sourceId: 'policy_clauses', documentId: 'policy_clauses:p1', snippet: 'Refunds within 30 days.', score: 0.9 }],
  sources: [{ id: 'policy_clauses', label: 'Policy clauses' }],
};

type KnowledgeMember = 'searchKnowledge' | 'knowledgeToolDefinitions';

function makeBridge(without: readonly KnowledgeMember[] = []): McpDataBridge & McpSkillBridge & { calls: unknown[]; skills: unknown[] } {
  const calls: unknown[] = [];
  const bridge: McpDataBridge & McpSkillBridge & { calls: unknown[]; skills: unknown[] } = {
    calls,
    skills: [],
    async listObjects() { return []; },
    async describeObject() { return null; },
    async query() { return { records: [] }; },
    async get() { return null; },
    async create() { return {}; },
    async update() { return {}; },
    async remove() { return {}; },
    async listSkills() { return bridge.skills; },
    async searchKnowledge(input) {
      calls.push(input);
      if ((input.sourceIds as string[] | undefined)?.includes('staff_notes')) {
        throw Object.assign(new Error('No knowledge source this tool may search is named "staff_notes".'), {
          code: 'NOT_FOUND',
          status: 404,
        });
      }
      return ANSWER;
    },
    knowledgeToolDefinitions() {
      return [DEFINITION];
    },
  };
  for (const member of without) delete bridge[member];
  return bridge;
}

async function rpc(
  bridge: unknown,
  body: Record<string, unknown>,
  grantedScopes?: string[],
  logger?: { debug: (m: string) => void },
) {
  const runtime = new MCPServerRuntime({
    name: 't',
    version: '1.0.0',
    ...(logger ? { logger: { debug: logger.debug, info: () => {}, warn: () => {}, error: () => {} } as never } : {}),
  });
  const req = new Request('http://localhost/api/v1/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  });
  const res = await runtime.handleHttpRequest(req, {
    bridge: bridge as McpDataBridge,
    parsedBody: body,
    ...(grantedScopes ? { toolOptions: { grantedScopes } } : {}),
  });
  return (await res.json()) as any;
}

async function listTools(bridge: unknown, grantedScopes?: string[]) {
  const json = await rpc(bridge, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, grantedScopes);
  return (json.result?.tools ?? []) as Array<{ name: string; description?: string; inputSchema?: any; annotations?: any }>;
}

async function callTool(bridge: unknown, args: Record<string, unknown>, grantedScopes?: string[]) {
  return rpc(
    bridge,
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: SEARCH_KNOWLEDGE_TOOL_NAME, arguments: args } },
    grantedScopes,
  ) as Promise<{ result?: { content: Array<{ text: string }>; isError?: boolean }; error?: { message: string } }>;
}

type ListedTool = Awaited<ReturnType<typeof listTools>>[number];
const knowledgeTool = (tools: ListedTool[]): ListedTool | undefined => tools.find((t) => t.name === SEARCH_KNOWLEDGE_TOOL_NAME);

describe('[ADR-0149 D2] search_knowledge on MCP — registration', () => {
  it('a bridge carrying both members registers it, read-only, under the definition\'s description and schema', async () => {
    const tool = knowledgeTool(await listTools(makeBridge()));
    expect(tool?.description).toBe(DEFINITION.description);
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(Object.keys(tool!.inputSchema.properties).sort()).toEqual(['query', 'sourceIds', 'topK']);
    expect(tool!.inputSchema.required).toEqual(['query']);
    expect(tool!.inputSchema.additionalProperties).toBe(false);
  });

  it('data:read admits it', async () => {
    expect(knowledgeTool(await listTools(makeBridge(), [MCP_OAUTH_SCOPE_DATA_READ]))).toBeDefined();
  });

  it('a grant without data:read does not register it, and a call is refused without reaching the bridge', async () => {
    const bridge = makeBridge();
    expect(knowledgeTool(await listTools(bridge, [MCP_OAUTH_SCOPE_DATA_WRITE]))).toBeUndefined();
    const json = await callTool(bridge, { query: 'refund' }, [MCP_OAUTH_SCOPE_DATA_WRITE]);
    const text = json.error?.message ?? json.result?.content[0]?.text ?? '';
    expect(text).toMatch(new RegExp(`Tool ${SEARCH_KNOWLEDGE_TOOL_NAME} not found`));
    expect(bridge.calls).toEqual([]);
  });

  it.each([[['searchKnowledge']], [['knowledgeToolDefinitions']]] as Array<[KnowledgeMember[]]>)(
    'a bridge without %j (no knowledge service) registers no knowledge tool, and the rest of the surface is unchanged',
    async (without) => {
      const full = (await listTools(makeBridge())).map((t) => t.name);
      const partial = (await listTools(makeBridge(without))).map((t) => t.name);
      expect(partial).not.toContain(SEARCH_KNOWLEDGE_TOOL_NAME);
      expect(partial.sort()).toEqual(full.filter((n) => n !== SEARCH_KNOWLEDGE_TOOL_NAME).sort());
    },
  );
});

describe('[ADR-0149 D2] search_knowledge on MCP — calls', () => {
  it('hands the arguments to the bridge as sent and answers what it answered', async () => {
    const bridge = makeBridge();
    const json = await callTool(bridge, { query: 'refund window', sourceIds: ['policy_clauses'], topK: 3 });
    expect(json.result?.isError).toBeFalsy();
    expect(JSON.parse(json.result!.content[0].text)).toEqual(ANSWER);
    expect(bridge.calls).toEqual([{ query: 'refund window', sourceIds: ['policy_clauses'], topK: 3 }]);
  });

  it('refuses an undeclared argument before the bridge is asked', async () => {
    const bridge = makeBridge();
    const json = await callTool(bridge, { query: 'refund', sources: ['policy_clauses'] });
    expect(Boolean(json.error) || json.result?.isError === true).toBe(true);
    expect(bridge.calls).toEqual([]);
  });

  it('an empty sourceIds is refused before the bridge is asked, as the definition declares minItems: 1', async () => {
    const bridge = makeBridge();
    const tool = knowledgeTool(await listTools(bridge));
    expect(tool!.inputSchema.properties.sourceIds.minItems).toBe(1);
    const json = await callTool(bridge, { query: 'refund', sourceIds: [] });
    expect(Boolean(json.error) || json.result?.isError === true).toBe(true);
    expect(bridge.calls).toEqual([]);
  });

  it('a refusal the bridge throws comes back as the coded tool error', async () => {
    const json = await callTool(makeBridge(), { query: 'q', sourceIds: ['staff_notes'] });
    expect(json.result?.isError).toBe(true);
    const body = JSON.parse(json.result!.content[0].text);
    expect(body.error).toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});

describe('[ADR-0149 D2] a skill binding search_knowledge on prompts/list', () => {
  const SKILL = {
    name: 'policy_inquiry',
    instructions: 'Search the policy clauses, cite the clause, escalate when nothing applies.',
    tools: ['search_knowledge', 'query_records', 'get_record'],
  };

  it('is listed where the knowledge tool is served', async () => {
    const bridge = makeBridge();
    bridge.skills = [SKILL];
    const json = await rpc(bridge, { jsonrpc: '2.0', id: 1, method: 'prompts/list' });
    expect(json.result.prompts.map((p: { name: string }) => p.name)).toEqual(['policy_inquiry']);
  });

  it('is withheld where it is not, and the withholding is said at debug, naming the skill and the tool', async () => {
    const bridge = makeBridge(['searchKnowledge', 'knowledgeToolDefinitions']);
    bridge.skills = [SKILL];
    const debug = vi.fn();
    const json = await rpc(bridge, { jsonrpc: '2.0', id: 1, method: 'prompts/list' }, undefined, { debug });
    expect(json.result.prompts).toEqual([]);
    const lines = debug.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('is not offered on this connection'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"policy_inquiry"');
    expect(lines[0]).toContain('"search_knowledge"');
    // Only the tool this connection lacks is named.
    expect(lines[0]).not.toContain('"query_records"');
  });
});

describe('[ADR-0149 D2] search_knowledge on the stdio bridge', () => {
  it('carries both members only where the host hands the knowledge executor over, and runs each call as the principal', async () => {
    const principal = { userId: 'u_key_owner', isSystem: false };
    const searchKnowledge = vi.fn(async () => ANSWER);
    const service: StdioKnowledgeToolsService = {
      knowledgeTools: () => ({ definitions: [DEFINITION], searchKnowledge }),
    };
    const base = {
      engine: {} as never,
      metadataService: { list: async () => [], getObject: async () => undefined } as never,
      resolvePrincipal: async () => principal as never,
    };
    const without = createStdioDataBridge(base);
    expect(without.searchKnowledge).toBeUndefined();
    expect(without.knowledgeToolDefinitions).toBeUndefined();

    const bridge = createStdioDataBridge({ ...base, knowledgeTools: service });
    expect(bridge.knowledgeToolDefinitions!()).toEqual([DEFINITION]);
    expect(await bridge.searchKnowledge!({ query: 'refund' })).toBe(ANSWER);
    expect(searchKnowledge).toHaveBeenCalledWith({ query: 'refund' }, principal);
  });
});

describe('[ADR-0161 K9] search_knowledge over the real definition — every transport serves it unchanged', () => {
  type Row = Record<string, unknown> & { id: string };
  const CLAUSES: Row[] = [
    { id: 'c1', body: 'annual leave', policy: 'P_leave' },
    { id: 'c2', body: 'sick leave', policy: 'P_leave' },
    { id: 'c3', body: 'travel', policy: 'P_travel' },
  ];
  const SOURCE: KnowledgeSource = {
    name: 'clauses',
    label: 'Clauses',
    adapter: 'memory',
    source: { kind: 'object', object: 'clause', content: ['body'], metadataFields: ['policy'] } as ObjectKnowledgeSource,
  };

  function indexHit(row: Row, n: number, score: number): KnowledgeHit {
    const doc = recordToDocument(SOURCE, SOURCE.source as ObjectKnowledgeSource, row);
    return {
      chunkId: `${doc.id}#${n}`, documentId: doc.id, sourceId: SOURCE.name, sourceRecordId: row.id,
      score, snippet: `${row.body as string} (${n})`, metadata: doc.metadata, docHash: doc.docHash,
    };
  }

  /** A stdio bridge over a real knowledge service: one clause source, an adapter ranking the index's hits, an engine over CLAUSES. */
  function realBridge(): McpDataBridge {
    const corpus = [indexHit(CLAUSES[0], 0, 0.9), indexHit(CLAUSES[0], 1, 0.8), indexHit(CLAUSES[1], 0, 0.7), indexHit(CLAUSES[2], 0, 0.6)];
    const adapter = {
      id: 'memory',
      upsert: async () => undefined,
      delete: async () => undefined,
      search: async (_q: string, opts: { topK: number }) => corpus.slice(0, opts.topK),
    } as unknown as IKnowledgeAdapter;
    const matches = (row: Row, where: Record<string, unknown> = {}): boolean =>
      Object.entries(where).every(([k, v]) => {
        if (k === '$and') return (v as Record<string, unknown>[]).every((w) => matches(row, w));
        if (v !== null && typeof v === 'object') return (v as { $in: string[] }).$in.includes(row[k] as string);
        return row[k] === v;
      });
    const engine = {
      find: async (_object: string, q: { where?: Record<string, unknown>; fields?: string[]; limit?: number }) => {
        const rows = CLAUSES.filter((r) => matches(r, q.where));
        const page = typeof q.limit === 'number' ? rows.slice(0, q.limit) : rows;
        return page.map((r) => (q.fields ? Object.fromEntries(q.fields.filter((f) => f in r).map((f) => [f, r[f]])) : { ...r }));
      },
    } as unknown as IDataEngine;
    const service = new KnowledgeService({ dataEngine: engine, logger: { warn: () => undefined, debug: () => undefined } });
    service.registerAdapter('memory', adapter);
    service.registerSource(SOURCE);
    return createStdioDataBridge({
      engine: {} as never,
      metadataService: { list: async () => [], getObject: async () => undefined } as never,
      resolvePrincipal: async () => ({ userId: 'u_key_owner', isSystem: false }) as never,
      knowledgeTools: service,
    });
  }

  async function overStdio<T>(bridge: McpDataBridge, use: (client: Client) => Promise<T>): Promise<T> {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    runtime.bridgeDataTools(bridge);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await runtime.server.connect(serverSide);
    const client = new Client({ name: 't', version: '1.0.0' });
    await client.connect(clientSide);
    try {
      return await use(client);
    } finally {
      await client.close();
    }
  }

  /**
   * One JSON-RPC request over stdio, answered as the wire carries it: read off
   * the transport, not through the SDK client, whose result parse re-orders
   * an input schema's keys and would make a byte comparison read the client.
   */
  async function rawOverStdio(bridge: McpDataBridge, message: JSONRPCMessage & { id: number }) {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    runtime.bridgeDataTools(bridge);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await runtime.server.connect(serverSide);
    const reply = new Promise<any>((resolve) => {
      clientSide.onmessage = (m) => {
        if ((m as { id?: number }).id === message.id) resolve(m);
      };
    });
    await clientSide.start();
    await clientSide.send(message);
    try {
      return await reply;
    } finally {
      await clientSide.close();
    }
  }

  async function callBoth(args: Record<string, unknown>) {
    const http = (await callTool(realBridge(), args)).result!;
    const stdio = (await overStdio(realBridge(), (c) => c.callTool({ name: SEARCH_KNOWLEDGE_TOOL_NAME, arguments: args }))) as {
      content: Array<{ text: string }>;
      isError?: boolean;
    };
    expect(http.isError).toBeFalsy();
    expect(stdio.isError).toBeFalsy();
    expect(stdio.content[0].text).toBe(http.content[0].text);
    return JSON.parse(http.content[0].text) as { hits: Array<{ record?: { id: string }; groupValue?: unknown }> };
  }

  it('tools/list over HTTP and over stdio answer byte-identical definitions, carrying scope, granularity and groupBy', async () => {
    const http = knowledgeTool(await listTools(realBridge()));
    const stdio = knowledgeTool((await rawOverStdio(realBridge(), { jsonrpc: '2.0', id: 1, method: 'tools/list' })).result.tools);
    expect(http).toBeDefined();
    expect(JSON.stringify(stdio)).toBe(JSON.stringify(http));
    const [definition] = getKnowledgeToolDefinitions();
    expect(http!.description).toBe(definition.description);
    // The listed schema IS the definition's: no transport-side edit of a bound, a description or a key.
    const { $schema: _dialect, ...listed } = http!.inputSchema;
    expect(listed).toEqual(definition.parameters);
    expect(Object.keys(http!.inputSchema.properties).sort()).toEqual(['granularity', 'groupBy', 'query', 'scope', 'sourceIds', 'topK']);
    // The nested scope schema reaches the client whole, bounds included.
    expect(http!.inputSchema.properties.scope).toMatchObject({
      type: 'array', minItems: 1, maxItems: 10,
      items: { type: 'object', required: ['object', 'ids'], additionalProperties: false, properties: { ids: { maxItems: 500 } } },
    });
    expect(http!.inputSchema.properties.granularity.enum).toEqual(['chunk', 'record']);
  });

  it("granularity 'record' answers one hit per record over both doors", async () => {
    const answer = await callBoth({ query: 'leave', granularity: 'record' });
    expect(answer.hits.map((h) => h.record?.id)).toEqual(['c1', 'c2', 'c3']);
  });

  it('groupBy answers one hit per group, with its value, over both doors', async () => {
    const answer = await callBoth({ query: 'leave', groupBy: 'policy' });
    expect(answer.hits.map((h) => [h.record?.id, h.groupValue])).toEqual([['c1', 'P_leave'], ['c3', 'P_travel']]);
  });

  it('scope answers only the named records over both doors', async () => {
    const answer = await callBoth({ query: 'leave', scope: [{ object: 'clause', ids: ['c3'] }] });
    expect(answer.hits.map((h) => h.record?.id)).toEqual(['c3']);
  });

  it('a scope past its bound is refused by the schema check before the bridge is asked, with the same answer on both doors', async () => {
    const args = { query: 'q', scope: Array.from({ length: 11 }, () => ({ object: 'clause', ids: ['c1'] })) };
    const bridge = realBridge();
    const search = vi.spyOn(bridge, 'searchKnowledge');
    const http = (await callTool(bridge, args)).result!;
    const stdio = (await rawOverStdio(realBridge(), {
      jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: SEARCH_KNOWLEDGE_TOOL_NAME, arguments: args },
    })).result as { content: Array<{ text: string }>; isError?: boolean };
    expect(search).not.toHaveBeenCalled();
    // The door's schema refusal, naming the argument: a schema-stated shape never reaches the executor over
    // MCP. It carries the platform's coded refusal (#37411), VALIDATION_ERROR as the executor's own does.
    expect(http.isError).toBe(true);
    const { error } = JSON.parse(http.content[0].text);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toMatch(/ at scope$/);
    expect(stdio.isError).toBe(true);
    expect(stdio.content[0].text).toBe(http.content[0].text);
  });

  it('a shape the schema cannot state (a NUL in an id) reaches the executor and answers its coded VALIDATION_ERROR on both doors', async () => {
    const args = { query: 'q', scope: [{ object: 'clause', ids: ['c1\u0000x'] }] };
    const http = (await callTool(realBridge(), args)).result!;
    const stdio = (await rawOverStdio(realBridge(), {
      jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: SEARCH_KNOWLEDGE_TOOL_NAME, arguments: args },
    })).result as { content: Array<{ text: string }>; isError?: boolean };
    expect(http.isError).toBe(true);
    expect(JSON.parse(http.content[0].text).error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(http.content[0].text).toContain('`scope`');
    expect(stdio.isError).toBe(true);
    expect(stdio.content[0].text).toBe(http.content[0].text);
  });
});

/**
 * [ADR-0161 K8, the dated note on item 12] A knowledge service the runtime
 * composed is enabled by configuration, read at `kernel:bootstrapped`. Until
 * that reading, and while it says not enabled, the service hands out no
 * definition, so neither transport lists `search_knowledge`; enabled, both
 * do. The stdio transport registers its tools in the MCP plugin's `start()`,
 * before the reading, so it registers this one at `kernel:listening`, once
 * the reading said enabled — never listed and then withdrawn. A service a
 * host mounts serves its definition from the start, as before.
 */
describe('[ADR-0161 K8, note on item 12] search_knowledge follows the enabled reading on both transports', () => {
  const originalEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  const SOURCE: KnowledgeSource = {
    name: 'faq',
    label: 'FAQ',
    source: { kind: 'object', object: 'faq', content: ['body'] } as ObjectKnowledgeSource,
  };

  function service(opts: { runtimeComposed: boolean }): KnowledgeService {
    const svc = new KnowledgeService({
      logger: { warn: () => undefined, debug: () => undefined },
      deploymentAdapter: 'memory',
      ...(opts.runtimeComposed ? { enabledByConfiguration: true } : {}),
    });
    svc.registerAdapter('memory', { id: 'memory', upsert: async () => undefined, delete: async () => undefined, search: async () => [] });
    svc.registerSource(SOURCE);
    return svc;
  }

  const bridgeOver = (svc: KnowledgeService) =>
    createStdioDataBridge({
      engine: {} as never,
      metadataService: { list: async () => [], getObject: async () => undefined } as never,
      resolvePrincipal: async () => ({ userId: 'u_key_owner', isSystem: false }) as never,
      knowledgeTools: svc,
    });

  it('over HTTP: absent until the reading, absent when held, listed when enabled', async () => {
    const held = service({ runtimeComposed: true });
    expect(knowledgeTool(await listTools(bridgeOver(held)))).toBeUndefined();
    held.settleEnablement({ embedder: 'no provider is saved' });
    expect(knowledgeTool(await listTools(bridgeOver(held)))).toBeUndefined();

    const enabled = service({ runtimeComposed: true });
    enabled.settleEnablement(undefined);
    expect(knowledgeTool(await listTools(bridgeOver(enabled)))).toBeDefined();

    // A service a host mounts: listed from the start.
    expect(knowledgeTool(await listTools(bridgeOver(service({ runtimeComposed: false }))))).toBeDefined();
  });

  /** The MCP plugin's stdio wiring over a context holding `knowledge`; the boot hooks are fired by hand. */
  async function stdioPlugin(knowledge: KnowledgeService) {
    process.env.OS_MCP_STDIO_API_KEY = 'osk_stdio_pin';
    delete process.env.OS_MCP_SERVER_TRANSPORT;
    delete process.env.OS_MCP_STDIO_ENABLED;
    const hooks = new Map<string, Array<() => Promise<void> | void>>();
    const services = new Map<string, unknown>([
      ['knowledge', knowledge],
      ['metadata', {
        listObjects: async () => [], getObject: async () => null, get: async () => null, list: async () => [],
        exists: async () => false, getRegisteredTypes: async () => ['object'], register: () => undefined, unregister: () => undefined,
      }],
      ['objectql', {
        find: async (object: string, query?: { where?: { id?: string } }) => {
          if (object === 'sys_api_key') return [{ id: 'k1', user_id: 'usr_stdio', revoked: false }];
          if (object === 'sys_user') return query?.where?.id === 'usr_stdio' ? [{ id: 'usr_stdio' }] : [];
          return [];
        },
        findOne: async (object: string, query?: EngineFindOneQueryInput) => { assertEngineFindOnePredicate(object, query); return null; },
        count: async () => 0,
        aggregate: async () => [],
      }],
    ]);
    const ctx = {
      registerService: (name: string, svc: unknown) => services.set(name, svc),
      getService: (name: string) => {
        if (!services.has(name)) throw new Error(`Service "${name}" not found`);
        return services.get(name);
      },
      replaceService: () => undefined,
      getServices: () => services,
      hook: (name: string, fn: () => Promise<void> | void) => hooks.set(name, [...(hooks.get(name) ?? []), fn]),
      trigger: async () => undefined,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      getKernel: () => ({}),
    };
    const plugin = new MCPServerPlugin({ autoStart: true });
    await plugin.init(ctx as never);
    const runtime = services.get('mcp') as MCPServerRuntime;
    // Only the transport attach is stubbed: it would claim this process's stdin/stdout.
    vi.spyOn(runtime, 'start').mockResolvedValue(undefined);
    await plugin.start(ctx as never);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await runtime.server.connect(serverSide);
    const client = new Client({ name: 't', version: '1.0.0' });
    let listChanged = 0;
    client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
      listChanged += 1;
    });
    await client.connect(clientSide);
    const fire = async (name: string) => {
      for (const fn of hooks.get(name) ?? []) await fn();
    };
    const names = async () => (await client.listTools()).tools.map((t) => t.name);
    return { client, fire, names, listChanged: () => listChanged, ctx };
  }

  it('over stdio, held: never listed — not before the reading, not after it', async () => {
    const knowledge = service({ runtimeComposed: true });
    const { client, fire, names, listChanged } = await stdioPlugin(knowledge);
    try {
      expect(await names()).toContain('query_records');
      expect(await names()).not.toContain(SEARCH_KNOWLEDGE_TOOL_NAME);
      knowledge.settleEnablement({ embedder: 'no provider is saved' });
      await fire('kernel:bootstrapped');
      await fire('kernel:listening');
      expect(await names()).not.toContain(SEARCH_KNOWLEDGE_TOOL_NAME);
      expect(listChanged()).toBe(0);
    } finally {
      await client.close();
    }
  });

  it('over stdio, enabled: registered at kernel:listening, and a connected client is told the list changed', async () => {
    const knowledge = service({ runtimeComposed: true });
    const { client, fire, names, listChanged } = await stdioPlugin(knowledge);
    try {
      expect(await names()).not.toContain(SEARCH_KNOWLEDGE_TOOL_NAME);
      knowledge.settleEnablement(undefined);
      await fire('kernel:bootstrapped');
      await fire('kernel:listening');
      expect(await names()).toContain(SEARCH_KNOWLEDGE_TOOL_NAME);
      await vi.waitFor(() => expect(listChanged()).toBeGreaterThan(0));
      // The one definition the service hands out, as HTTP lists it.
      const listed = (await client.listTools()).tools.find((t) => t.name === SEARCH_KNOWLEDGE_TOOL_NAME);
      expect(listed?.description).toBe(getKnowledgeToolDefinitions()[0]!.description);
    } finally {
      await client.close();
    }
  });

  it('over stdio, a service a host mounts: registered with the other tools in start(), as before', async () => {
    const { client, fire, names, listChanged } = await stdioPlugin(service({ runtimeComposed: false }));
    try {
      expect(await names()).toContain(SEARCH_KNOWLEDGE_TOOL_NAME);
      await fire('kernel:listening');
      expect((await names()).filter((n) => n === SEARCH_KNOWLEDGE_TOOL_NAME)).toHaveLength(1);
      expect(listChanged()).toBe(0);
    } finally {
      await client.close();
    }
  });
});
