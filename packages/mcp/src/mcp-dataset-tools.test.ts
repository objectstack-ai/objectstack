// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0149 D2] `list_datasets` and `query_dataset` on MCP.
 *
 * Pinned here over a fake bridge (the catalogue, the matcher, the executor and
 * the four-face parity live with the service-analytics executor): the pair
 * registers only on a bridge that carries all three dataset members, and only
 * for a grant that admits `data:read`; each tool's description is the one the
 * bridge's definitions carry, never a copy in this package; the arguments reach
 * the bridge as sent, with the tool's page cap beside them; an undeclared key is
 * refused before the bridge is asked, in the spec's words; a refusal the bridge
 * throws comes back as the coded tool error; `list_datasets.candidates` comes
 * back exactly as the executor answered it (#34763); `list_datasets.nextStep`
 * and `query_dataset.sourceLine` reach the client as the executor wrote them,
 * one sentence for one caller on HTTP and on stdio (#34919).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  LIST_DATASETS_TOOL_NAME,
  ListDatasetsOutputSchema,
  MCP_OAUTH_SCOPE_DATA_READ,
  MCP_OAUTH_SCOPE_DATA_WRITE,
  QUERY_DATASET_TOOL_NAME,
  type ListDatasetsOutput,
  type QueryDatasetOutput,
} from '@objectstack/spec/ai';
import { RETIRED_KEY_UPGRADE_GUIDE_SENTENCE } from '@objectstack/spec/shared';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import { hasDatasetTools, type McpDataBridge } from './mcp-http-tools.js';
import { createStdioDataBridge, type StdioDatasetToolsService } from './stdio-data-bridge.js';
import { ASK_SECTION_HEADING, renderSkillMarkdown } from './skill-md.js';
import { AnalyticsServicePlugin, type AnalyticsService } from '@objectstack/service-analytics';

const DATASET_TOOLS = [LIST_DATASETS_TOOL_NAME, QUERY_DATASET_TOOL_NAME].sort();

/** Stand-ins for the service-analytics definitions: distinctive, so a copy anywhere else cannot match by accident. */
const DEFINITIONS = [
  { name: LIST_DATASETS_TOOL_NAME, description: 'DEFINED-BY-EXECUTOR list: one hit wins; several, ask; none, fall back.' },
  { name: QUERY_DATASET_TOOL_NAME, description: 'DEFINED-BY-EXECUTOR query: cite the provenance block.' },
];

const CATALOGUE: ListDatasetsOutput = {
  datasets: [
    {
      name: 'sales_analysis',
      label: 'Sales analysis',
      object: 'crm_opportunity',
      dimensions: [{ name: 'stage', label: 'Stage', type: 'string' }],
      measures: [{ name: 'revenue', label: 'Revenue', aggregate: 'sum', synonyms: ['营收'] }],
      matches: [{ term: '营收', member: 'measures.revenue', matchedOn: 'synonym' }],
    },
  ],
};

const ANSWER: QueryDatasetOutput = {
  rows: [{ stage: 'won', revenue: 42 }],
  fields: [
    { name: 'stage', label: 'Stage', type: 'string' },
    { name: 'revenue', label: 'Revenue', type: 'number' },
  ],
  provenance: {
    kind: 'dataset',
    dataset: { name: 'sales_analysis', label: 'Sales analysis' },
    measures: [{ name: 'revenue', label: 'Revenue' }],
    dimensions: [{ name: 'stage', label: 'Stage' }],
  },
  rowCount: 1,
  truncated: false,
} as QueryDatasetOutput;

type Call = [string, ...unknown[]];
type DatasetMember = 'listDatasets' | 'queryDataset' | 'datasetToolDefinitions';

function makeBridge(
  without: readonly DatasetMember[] = [],
  definitions: ReadonlyArray<{ name: string; description: string }> = DEFINITIONS,
): McpDataBridge & { calls: Call[] } {
  const calls: Call[] = [];
  const bridge: McpDataBridge & { calls: Call[] } = {
    calls,
    async listObjects() { return []; },
    async describeObject() { return null; },
    async query() { return { records: [] }; },
    async get() { return null; },
    async create() { return {}; },
    async update() { return {}; },
    async remove() { return {}; },
    async listDatasets(input) {
      calls.push(['listDatasets', input]);
      return CATALOGUE;
    },
    async queryDataset(input, opts) {
      calls.push(['queryDataset', input, opts]);
      if (input.datasetName === 'hidden_dataset') {
        throw Object.assign(new Error('Dataset "hidden_dataset" not found'), { code: 'NOT_FOUND', status: 404 });
      }
      return ANSWER;
    },
    datasetToolDefinitions() {
      calls.push(['datasetToolDefinitions']);
      return definitions;
    },
  };
  for (const member of without) delete bridge[member];
  return bridge;
}

async function rpc(
  runtime: MCPServerRuntime,
  bridge: unknown,
  body: unknown,
  toolOptions?: { grantedScopes?: string[]; maxQueryLimit?: number },
) {
  const req = new Request('http://localhost/api/v1/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  });
  const res = await runtime.handleHttpRequest(req, {
    bridge: bridge as McpDataBridge,
    parsedBody: body,
    ...(toolOptions ? { toolOptions } : {}),
  });
  return (await res.json()) as any;
}

async function listTools(runtime: MCPServerRuntime, bridge: unknown, grantedScopes?: string[]) {
  const json = await rpc(runtime, bridge, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, grantedScopes ? { grantedScopes } : undefined);
  return (json.result?.tools ?? []) as Array<{ name: string; description?: string; inputSchema?: any; annotations?: any }>;
}

const namesOf = (tools: Array<{ name: string }>) => tools.map((t) => t.name);
const datasetToolsIn = (tools: Array<{ name: string }>) => namesOf(tools).filter((n) => DATASET_TOOLS.includes(n)).sort();

async function callTool(
  runtime: MCPServerRuntime,
  bridge: unknown,
  name: string,
  args: Record<string, unknown>,
  toolOptions?: { grantedScopes?: string[]; maxQueryLimit?: number },
) {
  const json = await rpc(runtime, bridge, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }, toolOptions);
  return json as { result?: { content: Array<{ type: 'text'; text: string }>; isError?: boolean }; error?: { code: number; message: string } };
}

describe('[ADR-0149 D2] dataset tools on MCP — registration', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
  });

  it('a bridge carrying all three members registers both tools, read-only, for an unscoped caller', async () => {
    const tools = await listTools(runtime, makeBridge());
    expect(datasetToolsIn(tools)).toEqual(DATASET_TOOLS);
    for (const name of DATASET_TOOLS) {
      const tool = tools.find((t) => t.name === name)!;
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    }
  });

  it('each description is the one the bridge definitions carry, verbatim', async () => {
    const tools = await listTools(runtime, makeBridge());
    for (const def of DEFINITIONS) {
      expect(tools.find((t) => t.name === def.name)?.description).toBe(def.description);
    }
  });

  it('the input schemas are the spec declarations, closed against undeclared keys', async () => {
    const tools = await listTools(runtime, makeBridge());
    const list = tools.find((t) => t.name === LIST_DATASETS_TOOL_NAME)!;
    const query = tools.find((t) => t.name === QUERY_DATASET_TOOL_NAME)!;
    expect(Object.keys(list.inputSchema.properties)).toEqual(['terms']);
    expect(list.inputSchema.additionalProperties).toBe(false);
    expect(Object.keys(query.inputSchema.properties).sort()).toEqual(['datasetName', 'selection']);
    expect(query.inputSchema.required).toEqual(expect.arrayContaining(['datasetName', 'selection']));
    expect(query.inputSchema.additionalProperties).toBe(false);
  });

  it.each([
    [['listDatasets']],
    [['queryDataset']],
    [['datasetToolDefinitions']],
    [['listDatasets', 'queryDataset', 'datasetToolDefinitions']],
  ] as Array<[DatasetMember[]]>)('a bridge without %j registers no dataset tool, and the rest of the surface is unchanged', async (without) => {
    const full = namesOf(await listTools(runtime, makeBridge()));
    const partial = namesOf(await listTools(new MCPServerRuntime({ name: 't', version: '1.0.0' }), makeBridge(without)));
    expect(datasetToolsIn(partial.map((name) => ({ name })))).toEqual([]);
    expect(partial.sort()).toEqual(full.filter((n) => !DATASET_TOOLS.includes(n)).sort());
  });

  it('a tool the definitions do not describe is not registered', async () => {
    const tools = await listTools(runtime, makeBridge([], [DEFINITIONS[1]]));
    expect(datasetToolsIn(tools)).toEqual([QUERY_DATASET_TOOL_NAME]);
  });

  it('data:read admits both tools', async () => {
    const tools = await listTools(runtime, makeBridge(), [MCP_OAUTH_SCOPE_DATA_READ]);
    expect(datasetToolsIn(tools)).toEqual(DATASET_TOOLS);
  });

  it('a grant without data:read registers neither, and a call gets the unknown-tool refusal without reaching the bridge', async () => {
    const bridge = makeBridge();
    const tools = await listTools(runtime, bridge, [MCP_OAUTH_SCOPE_DATA_WRITE]);
    expect(datasetToolsIn(tools)).toEqual([]);
    // The same answer a read tool outside the grant gets (`query_records`).
    for (const name of [QUERY_DATASET_TOOL_NAME, 'query_records']) {
      const json = await callTool(
        new MCPServerRuntime({ name: 't', version: '1.0.0' }),
        bridge,
        name,
        name === 'query_records' ? { objectName: 'crm_opportunity' } : { datasetName: 'sales_analysis', selection: { measures: ['revenue'] } },
        { grantedScopes: [MCP_OAUTH_SCOPE_DATA_WRITE] },
      );
      const refused = Boolean(json.error) || json.result?.isError === true;
      expect(refused, name).toBe(true);
      const text = json.error?.message ?? json.result?.content[0]?.text ?? '';
      expect(text, name).toMatch(new RegExp(`Tool ${name} not found`));
    }
    expect(bridge.calls.filter((c) => c[0] === 'listDatasets' || c[0] === 'queryDataset')).toEqual([]);
  });
});

describe('[ADR-0149 D2] dataset tools on MCP — calls', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
  });

  it('list_datasets hands the terms to the bridge and answers its catalogue', async () => {
    const bridge = makeBridge();
    const json = await callTool(runtime, bridge, LIST_DATASETS_TOOL_NAME, { terms: ['营收'] });
    expect(json.result?.isError).toBeFalsy();
    expect(JSON.parse(json.result!.content[0].text)).toEqual(CATALOGUE);
    expect(bridge.calls.filter((c) => c[0] === 'listDatasets')).toEqual([['listDatasets', { terms: ['营收'] }]]);
  });

  it('query_dataset hands the input to the bridge with the default page cap, and answers rows plus provenance', async () => {
    const bridge = makeBridge();
    const input = { datasetName: 'sales_analysis', selection: { measures: ['revenue'], dimensions: ['stage'] } };
    const json = await callTool(runtime, bridge, QUERY_DATASET_TOOL_NAME, input);
    expect(json.result?.isError).toBeFalsy();
    expect(JSON.parse(json.result!.content[0].text)).toEqual(ANSWER);
    const [call] = bridge.calls.filter((c) => c[0] === 'queryDataset');
    expect(call[1]).toMatchObject(input);
    expect(call[2]).toEqual({ maxRows: 50 });
  });

  it('query_dataset carries the host page cap (maxQueryLimit), the one query_records uses', async () => {
    const bridge = makeBridge();
    await callTool(runtime, bridge, QUERY_DATASET_TOOL_NAME, { datasetName: 'sales_analysis', selection: { measures: ['revenue'] } }, { maxQueryLimit: 7 });
    expect(bridge.calls.find((c) => c[0] === 'queryDataset')?.[2]).toEqual({ maxRows: 7 });
  });

  it('an undeclared key is refused before the bridge is asked, naming the key to send', async () => {
    const bridge = makeBridge();
    const json = await callTool(runtime, bridge, QUERY_DATASET_TOOL_NAME, {
      dataset: 'sales_analysis',
      selection: { measures: ['revenue'] },
    });
    const text = json.error?.message ?? json.result?.content[0]?.text ?? '';
    expect(Boolean(json.error) || json.result?.isError === true).toBe(true);
    expect(text).toContain('datasetName');
    expect(bridge.calls.filter((c) => c[0] === 'queryDataset')).toEqual([]);
  });

  it('a refusal the bridge throws comes back as the coded tool error', async () => {
    const bridge = makeBridge();
    const json = await callTool(runtime, bridge, QUERY_DATASET_TOOL_NAME, {
      datasetName: 'hidden_dataset',
      selection: { measures: ['revenue'] },
    });
    expect(json.result?.isError).toBe(true);
    const envelope = JSON.parse(json.result!.content[0].text);
    expect(envelope.error).toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});

describe('[ADR-0149 D3] the SKILL.md teaches the selection rule where the pair registers', () => {
  it('renders both tools and the ask-data data loop for a host whose bridge carries them', () => {
    const md = renderSkillMarkdown({ datasetTools: true });
    for (const name of DATASET_TOOLS) expect(md).toContain(`**${name}(`);
    expect(md).toContain(`\n${ASK_SECTION_HEADING}\n`);
  });

  // [#34686] The data loop's words (the selection rule, the fallback, and a
  // question the data cannot answer) are the published ask-data skill's, and
  // skill-single-source-34686.test.ts pins the served section byte-equal to
  // it. What stays here is where the section sits and when it is absent.
  it('renders the data loop after the tool entries, and not without the pair', () => {
    const md = renderSkillMarkdown({ datasetTools: true });
    const section = md.indexOf(`\n${ASK_SECTION_HEADING}\n`);
    expect(section).toBeGreaterThan(md.indexOf('**query_dataset('));
    expect(section).toBeLessThan(md.indexOf('\n## Conventions & gotchas'));
    expect(renderSkillMarkdown({})).not.toContain(ASK_SECTION_HEADING);
  });

  it('renders them for a data:read grant, and not without one or without the pair', () => {
    expect(renderSkillMarkdown({ datasetTools: true, grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ] })).toContain('list_datasets');
    expect(renderSkillMarkdown({ datasetTools: true, grantedScopes: [MCP_OAUTH_SCOPE_DATA_WRITE] })).not.toContain('list_datasets');
    expect(renderSkillMarkdown({})).not.toContain('list_datasets');
  });
});

describe('[ADR-0149 D2] the stdio bridge\'s dataset members', () => {
  const PRINCIPAL = { userId: 'u_key', tenantId: 'org_1' };
  const SAVED = [{ name: 'sales_analysis', object: 'crm_opportunity' }];

  function stdioHarness(protocolItems: unknown[] | undefined) {
    const bound: any[] = [];
    const executor = {
      definitions: DEFINITIONS,
      listDatasets: vi.fn(async () => CATALOGUE),
      queryDataset: vi.fn(async () => ANSWER),
    };
    const service: StdioDatasetToolsService = { datasetTools: vi.fn((d) => { bound.push(d); return executor; }) };
    const metadataService = { list: vi.fn(async () => SAVED) } as any;
    const protocol = protocolItems === undefined
      ? undefined
      : () => ({ getMetaItems: vi.fn(async () => ({ items: protocolItems })) });
    const deps = {
      engine: {} as any,
      metadataService,
      ...(protocol ? { protocol } : {}),
      resolvePrincipal: async () => PRINCIPAL as any,
    };
    return { deps, service, executor, bound, metadataService };
  }

  it('a bridge built without the analytics executor carries no dataset member', () => {
    const { deps } = stdioHarness([]);
    const bridge = createStdioDataBridge(deps);
    expect(hasDatasetTools(bridge)).toBe(false);
    expect(bridge.listDatasets).toBeUndefined();
  });

  it('runs both tools as the stdio principal, with the page cap, over the merged dataset read', async () => {
    const { deps, service, executor, bound } = stdioHarness(SAVED);
    const bridge = createStdioDataBridge({ ...deps, datasetTools: service });
    expect(hasDatasetTools(bridge)).toBe(true);
    expect(bridge.datasetToolDefinitions!()).toBe(DEFINITIONS);
    await bridge.listDatasets!({ terms: ['营收'] });
    expect(executor.listDatasets).toHaveBeenCalledWith({ terms: ['营收'] }, PRINCIPAL);
    const input = { datasetName: 'sales_analysis', selection: { measures: ['revenue'] } };
    await bridge.queryDataset!(input, { maxRows: 9 });
    expect(executor.queryDataset).toHaveBeenCalledWith(input, PRINCIPAL);
    expect(bound.at(-1).maxQueryLimit).toBe(9);
    expect(await bound[0].loadDatasets(PRINCIPAL)).toEqual(SAVED);
    expect(await bound[0].loadDatasetsAsWritten(PRINCIPAL)).toEqual(SAVED);
  });

  it('reads the metadata service on a host with no merged read', async () => {
    const { deps, service, bound, metadataService } = stdioHarness(undefined);
    createStdioDataBridge({ ...deps, datasetTools: service }).datasetToolDefinitions!();
    expect(await bound[0].loadDatasets(PRINCIPAL)).toEqual(SAVED);
    expect(await bound[0].loadDatasetsAsWritten(PRINCIPAL)).toEqual(SAVED);
    expect(metadataService.list).toHaveBeenCalledWith('dataset');
  });
});

// CONTROL for the `strictToolInput` opt-out: the dataset pair's input is the
// spec's own `strictObject` schema, which can carry a retirement kit like any
// published spec schema, so its unknown-key refusal keeps the upgrade-guide
// sentence the other MCP tools no longer print.
describe('[ADR-0149 D2] dataset tools on MCP — the spec refusal is kept whole', () => {
  it('list_datasets with an unknown top-level key is refused with the upgrade-guide sentence', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const bridge = makeBridge();
    const json = await callTool(runtime, bridge, LIST_DATASETS_TOOL_NAME, { terms: ['营收'], zzUndeclaredProbeKey: 'x' });
    const text = json.error?.message ?? json.result?.content[0]?.text ?? '';
    expect(Boolean(json.error) || json.result?.isError === true).toBe(true);
    const { error } = JSON.parse(text);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toContain('`zzUndeclaredProbeKey`');
    expect(error.message).toContain(RETIRED_KEY_UPGRADE_GUIDE_SENTENCE);
    expect(bridge.calls.filter((c) => c[0] === 'listDatasets')).toEqual([]);
  });
});

/**
 * [#34763, ADR-0149 D3 amendment note] `list_datasets.candidates` reaches an
 * MCP client exactly as the executor answered it. The members offered for a
 * term that matched nothing are chosen by the service-analytics executor
 * (`findDatasetTermCandidates`, pinned there); the MCP tool layer holds no copy
 * of that rule and must neither drop the key, reorder its entries nor add one.
 */
describe('[#34763] list_datasets candidates pass through MCP unchanged', () => {
  const WITH_CANDIDATES: ListDatasetsOutput = {
    datasets: [
      {
        name: 'showcase_invoice_metrics',
        label: 'Invoice Metrics',
        object: 'showcase_invoice',
        dimensions: [{ name: 'status', label: 'Status', type: 'string' }],
        measures: [
          { name: 'invoice_count', label: 'Invoices', aggregate: 'count' },
          { name: 'paid_count', label: 'Paid Invoices', aggregate: 'count' },
        ],
        matches: [],
      },
    ],
    candidates: [
      { term: 'invoice', dataset: 'showcase_invoice_metrics', member: 'measures.invoice_count' },
      { term: 'invoice', dataset: 'showcase_invoice_metrics', member: 'measures.paid_count' },
    ],
  };
  const WITHOUT_CANDIDATES: ListDatasetsOutput = {
    datasets: [{
      ...WITH_CANDIDATES.datasets[0],
      matches: [{ term: 'invoices', member: 'measures.invoice_count', matchedOn: 'label' }],
    }],
  };

  function bridgeAnswering(answer: ListDatasetsOutput) {
    const bridge = makeBridge();
    bridge.listDatasets = async (input) => {
      bridge.calls.push(['listDatasets', input]);
      return answer;
    };
    return bridge;
  }

  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
  });

  it('the fixtures are answers the spec accepts', () => {
    expect(ListDatasetsOutputSchema.safeParse(WITH_CANDIDATES).success).toBe(true);
    expect(ListDatasetsOutputSchema.safeParse(WITHOUT_CANDIDATES).success).toBe(true);
  });

  it('passes the executor\'s candidates through unchanged: same entries, same order, nothing added', async () => {
    const bridge = bridgeAnswering(WITH_CANDIDATES);
    const json = await callTool(runtime, bridge, LIST_DATASETS_TOOL_NAME, { terms: ['invoice'] });
    expect(json.result?.isError).toBeFalsy();
    const answer = JSON.parse(json.result!.content[0].text) as ListDatasetsOutput;
    expect(answer).toEqual(WITH_CANDIDATES);
    expect(answer.candidates).toEqual(WITH_CANDIDATES.candidates);
    expect(bridge.calls.filter((c) => c[0] === 'listDatasets')).toEqual([['listDatasets', { terms: ['invoice'] }]]);
  });

  it('an answer without candidates comes back without the key', async () => {
    const json = await callTool(runtime, bridgeAnswering(WITHOUT_CANDIDATES), LIST_DATASETS_TOOL_NAME, { terms: ['invoices'] });
    expect(json.result?.isError).toBeFalsy();
    const answer = JSON.parse(json.result!.content[0].text) as ListDatasetsOutput;
    expect(answer).toEqual(WITHOUT_CANDIDATES);
    expect('candidates' in answer).toBe(false);
  });
});

/**
 * [#34919, ADR-0149 M1 note] `list_datasets.nextStep` and
 * `query_dataset.sourceLine` are written by the service-analytics executor
 * (`dataset-next-step.ts`, pinned there); the MCP door holds no copy of either
 * sentence. Here the REAL executor, over a service `AnalyticsServicePlugin`
 * wires, answers one caller through the HTTP tool layer and through the stdio
 * bridge: both doors serve the executor's answer unchanged, so the caller reads
 * the same decision and the same sentence, in its locale, on either transport.
 */
describe('[#34919] nextStep and sourceLine reach the client unchanged, one sentence on HTTP and stdio', () => {
  const PRINCIPAL = { userId: 'u_key', tenantId: 'org_1', locale: 'zh-CN' };
  const OBJECTS: Record<string, { fields: Record<string, { type: string }> }> = {
    crm_opportunity: { fields: { id: { type: 'text' }, stage: { type: 'text' }, amount: { type: 'number' } } },
    hr_expense: { fields: { id: { type: 'text' }, kind: { type: 'text' }, cost: { type: 'number' } } },
  };
  /** A dataset the terms below lead to nothing in. */
  const EXPENSES = {
    name: 'expense_metrics',
    label: 'Expense Metrics',
    description: 'What people claimed.',
    object: 'hr_expense',
    dimensions: [{ name: 'kind', label: 'Kind', field: 'kind', type: 'string' }],
    measures: [{ name: 'total_cost', label: 'Total Cost', aggregate: 'sum', field: 'cost' }],
  };
  const METRICS = {
    name: 'crm_opportunity_metrics',
    label: 'Opportunity Metrics',
    object: 'crm_opportunity',
    dimensions: [{ name: 'stage', label: 'Stage', field: 'stage', type: 'string', synonyms: ['销售阶段'] }],
    measures: [
      { name: 'opp_count', label: 'Opportunities', aggregate: 'count', synonyms: ['商机数'] },
      { name: 'total_amount', label: 'Total Amount', aggregate: 'sum', field: 'amount', synonyms: ['商机金额'] },
    ],
  };

  async function wiredService(): Promise<AnalyticsService> {
    const registered: Record<string, unknown> = {};
    const engine = {
      execute: async () => ({ rows: [{ stage: 'won', opp_count: 3 }] }),
      hasObjectMiddleware: () => false,
      getObject: (name: string) => OBJECTS[name],
      resolveEffectiveDatasource: () => undefined,
    };
    const allFields = async (object: string) => Object.keys(OBJECTS[object]?.fields ?? {});
    const security = { getReadFilter: async () => undefined, canReadObject: () => true, getReadableFields: allFields, getQueryableFields: allFields };
    const ctx = {
      getService: (name: string) => (name === 'security' ? security : name === 'data' ? engine : registered[name]),
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
    };
    await new AnalyticsServicePlugin({ queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }) })
      .init(ctx as never);
    return registered.analytics as AnalyticsService;
  }

  /** The HTTP door's bridge members over the executor, as the runtime binds them to the request's principal. */
  function httpBridge(service: AnalyticsService, saved: unknown[] = [METRICS]): McpDataBridge {
    const executor = () => service.datasetTools({ loadDatasets: async () => saved });
    const bridge = makeBridge();
    bridge.listDatasets = (input) => executor().listDatasets(input, PRINCIPAL as never);
    bridge.queryDataset = (input) => executor().queryDataset(input, PRINCIPAL as never);
    bridge.datasetToolDefinitions = () => executor().definitions;
    return bridge;
  }

  function stdioBridge(service: AnalyticsService, saved: unknown[] = [METRICS]) {
    return createStdioDataBridge({
      engine: {} as any,
      metadataService: { list: async () => [] } as any,
      protocol: () => ({ getMetaItems: async () => ({ items: saved }) }) as any,
      resolvePrincipal: async () => PRINCIPAL as any,
      datasetTools: service as unknown as StdioDatasetToolsService,
    });
  }

  it('list_datasets: the same nextStep on both doors, the executor\'s answer unchanged', async () => {
    const service = await wiredService();
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const input = { terms: ['商机金额', '销售阶段'] };
    const direct = await service.datasetTools({ loadDatasets: async () => [METRICS] }).listDatasets(input, PRINCIPAL as never);
    const json = await callTool(runtime, httpBridge(service), LIST_DATASETS_TOOL_NAME, input);
    expect(json.result?.isError).toBeFalsy();
    const viaHttp = JSON.parse(json.result!.content[0].text) as ListDatasetsOutput;
    const viaStdio = await stdioBridge(service).listDatasets!(input);
    expect(viaHttp).toEqual(direct);
    expect(direct.nextStep).toMatchObject({ decision: 'one_measure', terms: ['商机金额'] });
    expect(viaStdio.nextStep).toEqual(viaHttp.nextStep);
    expect(ListDatasetsOutputSchema.safeParse(viaHttp).success).toBe(true);
  });

  it('list_datasets: a dataset the terms lead to nothing in is short on both doors, and whole again without terms', async () => {
    const service = await wiredService();
    const saved = [METRICS, EXPENSES];
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const input = { terms: ['商机金额'] };
    const json = await callTool(runtime, httpBridge(service, saved), LIST_DATASETS_TOOL_NAME, input);
    const viaHttp = JSON.parse(json.result!.content[0].text) as ListDatasetsOutput;
    const viaStdio = await stdioBridge(service, saved).listDatasets!(input);
    const [reached, other] = viaHttp.datasets;
    expect(reached.short).toBeUndefined();
    expect(reached.measures.map((m) => m.name)).toEqual(['opp_count', 'total_amount']);
    expect(other).toEqual({
      name: 'expense_metrics', label: 'Expense Metrics', object: 'hr_expense',
      short: { measures: ['Total Cost'] }, dimensions: [], measures: [], matches: [],
    });
    expect(viaHttp.shortNote).toEqual(expect.any(String));
    expect(viaStdio).toEqual(viaHttp);
    expect(ListDatasetsOutputSchema.safeParse(viaHttp).success).toBe(true);

    for (const whole of [
      JSON.parse((await callTool(runtime, httpBridge(service, saved), LIST_DATASETS_TOOL_NAME, {})).result!.content[0].text) as ListDatasetsOutput,
      await stdioBridge(service, saved).listDatasets!({}),
    ]) {
      expect(whole.shortNote).toBeUndefined();
      expect(whole.datasets[1]).toMatchObject({ description: 'What people claimed.', measures: [{ name: 'total_cost' }] });
      expect(whole.datasets[1].short).toBeUndefined();
    }
  });

  it('query_dataset: the same sourceLine on both doors, the executor\'s answer unchanged', async () => {
    const service = await wiredService();
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const input = { datasetName: 'crm_opportunity_metrics', selection: { measures: ['opp_count'], dimensions: ['stage'] } };
    const json = await callTool(runtime, httpBridge(service), QUERY_DATASET_TOOL_NAME, input);
    expect(json.result?.isError).toBeFalsy();
    const viaHttp = JSON.parse(json.result!.content[0].text) as QueryDatasetOutput;
    const viaStdio = await stdioBridge(service).queryDataset!(input, { maxRows: 50 });
    expect(viaHttp.sourceLine).toEqual(expect.any(String));
    for (const label of ['Opportunities', 'Opportunity Metrics', 'Stage']) expect(viaHttp.sourceLine).toContain(label);
    expect(viaStdio.sourceLine).toBe(viaHttp.sourceLine);
  });
});
