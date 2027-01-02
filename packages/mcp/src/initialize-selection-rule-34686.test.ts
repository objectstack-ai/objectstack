// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34686] The open server's HTTP `initialize` instructions carry the
 * metric-first selection rule (ADR-0149 D3) and the published skills install
 * line (#34659 ruling D5 = A).
 *
 * - The rule rides only where this request registers BOTH dataset tools: the
 *   same gate `registerDatasetTools` reads (`datasetToolDescriptions`), so a
 *   grant without `data:read`, a bridge without the dataset members, and a
 *   bridge that defines no description for one of the pair get no rule — each
 *   pinned beside its `tools/list` control.
 * - The install line names `@objectstack/skills` at this package's own
 *   version (one `fixed` changeset group), for every grant, and the CLI
 *   command that installs it with or without a project (#34773).
 * - Host-injected text and the runtime's configured text are whole answers
 *   their author owns: nothing is appended to either.
 */

import { createRequire } from 'node:module';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  LIST_DATASETS_TOOL_NAME,
  MCP_OAUTH_SCOPE_DATA_READ,
  MCP_OAUTH_SCOPE_DATA_WRITE,
  MCP_OAUTH_SCOPE_METADATA_WRITE,
  QUERY_DATASET_TOOL_NAME,
} from '@objectstack/spec/ai';
import { DATASET_NEXT_STEP_PRECEDENCE, getDatasetToolDefinitions } from '@objectstack/service-analytics';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import type { McpDataBridge } from './mcp-http-tools.js';
import type { McpAuthoringInjection } from './types.js';

const OWN_VERSION = (createRequire(import.meta.url)('../package.json') as { version: string }).version;

const DEFINITIONS = [
  { name: LIST_DATASETS_TOOL_NAME, description: 'list the governed datasets' },
  { name: QUERY_DATASET_TOOL_NAME, description: 'compute a governed metric' },
];

type DatasetMember = 'listDatasets' | 'queryDataset' | 'datasetToolDefinitions';

function makeBridge(
  without: readonly DatasetMember[] = [],
  definitions: ReadonlyArray<{ name: string; description: string }> = DEFINITIONS,
): McpDataBridge {
  const bridge: McpDataBridge = {
    async listObjects() { return []; },
    async describeObject() { return null; },
    async query() { return { records: [] }; },
    async get() { return null; },
    async create() { return {}; },
    async update() { return {}; },
    async remove() { return {}; },
    async listDatasets() { return { datasets: [] }; },
    async queryDataset() { return { rows: [], fields: [], rowCount: 0, truncated: false } as never; },
    datasetToolDefinitions() { return definitions; },
  };
  for (const member of without) delete bridge[member];
  return bridge;
}

interface Opts {
  grantedScopes?: string[];
  authoring?: Partial<McpAuthoringInjection>;
}

async function rpc(runtime: MCPServerRuntime, bridge: McpDataBridge, body: unknown, o: Opts = {}) {
  const res = await runtime.handleHttpRequest(
    new Request('http://localhost/api/v1/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify(body),
    }),
    {
      bridge,
      parsedBody: body,
      ...(o.grantedScopes ? { toolOptions: { grantedScopes: o.grantedScopes } } : {}),
      ...(o.authoring
        ? {
            authoring: {
              registry: { getAll: () => [], execute: async () => ({}) as never },
              principal: { userId: 'usr_1', scopes: o.grantedScopes ?? [] },
              ...o.authoring,
            } as McpAuthoringInjection,
          }
        : {}),
    },
  );
  expect(res.status).toBe(200);
  return (await res.json()) as any;
}

async function instructionsOf(runtime: MCPServerRuntime, bridge: McpDataBridge, o: Opts = {}): Promise<string> {
  const json = await rpc(runtime, bridge, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pin', version: '0' } },
  }, o);
  expect(json.error).toBeUndefined();
  expect(typeof json.result.instructions).toBe('string');
  return json.result.instructions;
}

async function datasetToolsListed(runtime: MCPServerRuntime, bridge: McpDataBridge, o: Opts = {}): Promise<string[]> {
  const json = await rpc(runtime, bridge, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, o);
  return ((json.result?.tools ?? []) as Array<{ name: string }>)
    .map((t) => t.name)
    .filter((n) => n === LIST_DATASETS_TOOL_NAME || n === QUERY_DATASET_TOOL_NAME)
    .sort();
}

/** The rule names both dataset tools; neither name appears anywhere else in the open server's text. */
const carriesRule = (text: string) => text.includes(LIST_DATASETS_TOOL_NAME) && text.includes(QUERY_DATASET_TOOL_NAME);
const namesNoDatasetTool = (text: string) => !text.includes(LIST_DATASETS_TOOL_NAME) && !text.includes(QUERY_DATASET_TOOL_NAME);

describe('[#34686] initialize instructions — the selection rule follows the dataset tools', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
  });

  it('carries the rule where both dataset tools register: an API key / session and a data:read token', async () => {
    for (const o of [{}, { grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ] }] as Opts[]) {
      expect(await datasetToolsListed(runtime, makeBridge(), o)).toEqual([LIST_DATASETS_TOOL_NAME, QUERY_DATASET_TOOL_NAME].sort());
      expect(carriesRule(await instructionsOf(runtime, makeBridge(), o))).toBe(true);
    }
  });

  it('a grant without data:read gets neither dataset sentence (and lists neither tool)', async () => {
    for (const grantedScopes of [[MCP_OAUTH_SCOPE_DATA_WRITE], [MCP_OAUTH_SCOPE_METADATA_WRITE]]) {
      expect(await datasetToolsListed(runtime, makeBridge(), { grantedScopes })).toEqual([]);
      expect(namesNoDatasetTool(await instructionsOf(runtime, makeBridge(), { grantedScopes }))).toBe(true);
    }
  });

  it('a bridge without the dataset pair gets no rule, whatever the grant', async () => {
    for (const without of [['listDatasets'], ['queryDataset'], ['datasetToolDefinitions']] as DatasetMember[][]) {
      expect(await datasetToolsListed(runtime, makeBridge(without))).toEqual([]);
      expect(namesNoDatasetTool(await instructionsOf(runtime, makeBridge(without)))).toBe(true);
    }
  });

  it('a bridge that registers only one of the pair gets no rule: the rule names both', async () => {
    const listOnly = makeBridge([], DEFINITIONS.filter((d) => d.name === LIST_DATASETS_TOOL_NAME));
    expect(await datasetToolsListed(runtime, listOnly)).toEqual([LIST_DATASETS_TOOL_NAME]);
    expect(namesNoDatasetTool(await instructionsOf(runtime, listOnly))).toBe(true);
  });
});

describe('[#34686] initialize instructions — the skills install line', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => {
    // The operator's serverInfo.version is not the skills version: a distinct value proves which one is read.
    runtime = new MCPServerRuntime({ name: 't', version: '0.0.1-operator' });
  });

  it('names @objectstack/skills at this package\'s own version, for every grant', async () => {
    expect(OWN_VERSION).toMatch(/^\d+\.\d+\.\d+/);
    for (const o of [{}, { grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ] }, { grantedScopes: [MCP_OAUTH_SCOPE_DATA_WRITE] }] as Opts[]) {
      const text = await instructionsOf(runtime, makeBridge(), o);
      expect(text).toContain(`Published skills: @objectstack/skills ${OWN_VERSION}`);
      expect(text).not.toContain('0.0.1-operator');
    }
  });

  // [#34773] The install is the CLI's own command, at that version, which needs
  // no project: a client that only connected over MCP can follow it in an empty
  // directory. The npx form is for a machine without the CLI installed.
  it('names `os skills install --version` at that version, and no project-only install', async () => {
    const text = await instructionsOf(runtime, makeBridge());
    expect(text).toContain(`os skills install --version ${OWN_VERSION}`);
    expect(text).toContain(`npx -p @objectstack/cli@${OWN_VERSION} os skills install --version ${OWN_VERSION}`);
    expect(text).not.toContain('pnpm add');
  });
});

describe('[#34686] initialize instructions — host and configured texts are left whole', () => {
  const HOST = 'Host text for a connection that can build.';
  const DATA_ONLY = 'Host text for a connection that cannot build.';
  const CONFIGURED = 'Configured server-wide instructions.';

  it('the host\'s per-request texts answer exactly as injected, with no rule or install line appended', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    expect(
      await instructionsOf(runtime, makeBridge(), {
        grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ, MCP_OAUTH_SCOPE_METADATA_WRITE],
        authoring: { instructions: HOST },
      }),
    ).toBe(HOST);
    expect(
      await instructionsOf(runtime, makeBridge(), {
        grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ],
        authoring: { dataOnlyInstructions: DATA_ONLY },
      }),
    ).toBe(DATA_ONLY);
  });

  it('a runtime configured with instructions answers them exactly, dataset tools served or not', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0', instructions: CONFIGURED });
    expect(await datasetToolsListed(runtime, makeBridge())).toHaveLength(2);
    expect(await instructionsOf(runtime, makeBridge())).toBe(CONFIGURED);
  });
});

describe('[#34766] initialize instructions — the drafts line follows the authoring tools', () => {
  const DRAFTS = 'They save drafts only';
  const ONE_TOOL = { getAll: () => [{ name: 'save_metadata_draft', description: 'Save a draft.' }], execute: async () => ({}) as never };

  it('a metadata:write request whose host registry lists a tool is told authoring lands as drafts a person publishes', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const text = await instructionsOf(runtime, makeBridge(), {
      grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ, MCP_OAUTH_SCOPE_METADATA_WRITE],
      authoring: { registry: ONE_TOOL as never },
    });
    expect(text).toContain(DRAFTS);
    // The rest of the open text is still there.
    expect(carriesRule(text)).toBe(true);
    expect(text).toContain('@objectstack/skills');
  });

  it('no drafts line where no authoring tool registers: an empty registry, a grant without metadata:write, no injection', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const cases: Opts[] = [
      { grantedScopes: [MCP_OAUTH_SCOPE_METADATA_WRITE], authoring: {} },
      { grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ], authoring: { registry: ONE_TOOL as never } },
      {},
    ];
    for (const o of cases) expect(await instructionsOf(runtime, makeBridge(), o), JSON.stringify(o)).not.toContain(DRAFTS);
  });
});

/**
 * [#34919] The rule tells the client to follow `list_datasets`' `nextStep`
 * and cite `query_dataset`'s `sourceLine`, and names the precedence among
 * mixed cases in the order the service-analytics executor applies it (its
 * exported constant, so a reorder there reds here).
 */
describe('[#34919] initialize instructions — follow nextStep, cite sourceLine', () => {
  it('names both members and the executor\'s precedence, in its order', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const text = await instructionsOf(runtime, makeBridge());
    expect(text).toContain('nextStep');
    expect(text).toContain('sourceLine');
    expect(text).toContain(DATASET_NEXT_STEP_PRECEDENCE.join(', '));
  });
});

/**
 * [#35005] The ask-back is owed only for a word with a measure among its
 * candidates; a word whose candidates are all dimensions is at most a possible
 * grouping. The rule states it in the same words as `list_datasets`' own
 * description (the real one, read from the executor's package), so the two
 * doors cannot drift apart.
 */
/**
 * [ADR-0149 D3, amendment note of 2026-12-01] A word that names the field a
 * filtered measure candidate aggregates is answered from that field and not
 * asked about for that measure: both doors say it in the same words.
 */
describe('[ADR-0149 D3 note of 2026-12-01] initialize instructions — the field a word names, in the same words as list_datasets', () => {
  const FIELD_TERM =
    'A word that names the field a filtered candidate measure aggregates (it equals or is inside that field\'s '
    + 'label or name) is not asked about for that measure: the field answers it through the object query tools, '
    + 'labelled as not from a governed metric, and the measure is mentioned as a narrower declared metric.';

  it('both doors carry the sentence', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const text = await instructionsOf(runtime, makeBridge());
    const list = getDatasetToolDefinitions().find((d) => d.name === LIST_DATASETS_TOOL_NAME)!;
    expect(text).toContain(FIELD_TERM);
    expect(list.description).toContain(FIELD_TERM);
  });
});

describe('[#35005] initialize instructions — the ask-back is scoped in the same words as list_datasets', () => {
  const SCOPED =
    'A word whose candidates are all dimensions is at most a possible grouping: never ask about it, and it never '
    + 'stops a matched measure.';

  it('both doors carry the scoped sentence, and the question names a measure among the candidates', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const text = await instructionsOf(runtime, makeBridge());
    const list = getDatasetToolDefinitions().find((d) => d.name === LIST_DATASETS_TOOL_NAME)!;
    expect(text).toContain(SCOPED);
    expect(list.description).toContain(SCOPED);
    expect(text).toContain('A word with no match and a measure among its candidates in the answer: ask the same way');
    // Each door says at that very question that a candidate is never picked (ADR-0149 D3).
    expect(text).toContain('listing each one\'s label, dataset label and description; do not pick one, it is no match.');
    expect(list.description).toContain('ask the same way, never pick one, and never treat a candidate as a match.');
    // The unscoped form is gone from both doors.
    expect(text).not.toContain('A word with no match but with candidates in the answer');
    expect(list.description).not.toContain('possible readings: ask the same way');
  });

  it('[#34996] both doors say the question is for the user\'s own word, and a cut or reworded one is sent again', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const text = await instructionsOf(runtime, makeBridge());
    const list = getDatasetToolDefinitions().find((d) => d.name === LIST_DATASETS_TOOL_NAME)!;
    const OWN_WORD = (tool: string) =>
      'Only the user\'s own word is asked about: one you cut out of a longer phrase of the question, or reworded, '
      + `is sent to ${tool} once more as the user wrote it instead, never the whole question.`;
    expect(text).toContain(OWN_WORD('list_datasets'));
    expect(list.description).toContain(OWN_WORD('`list_datasets`'));
    // Each follows the question it conditions, and comes before the grouping sentence.
    for (const door of [text, list.description]) {
      const at = door.indexOf('Only the user\'s own word is asked about');
      expect(door.indexOf('ask the same way')).toBeLessThan(at);
      expect(door.indexOf(SCOPED)).toBeGreaterThan(at);
    }
    // The words are asked for whole, as written.
    expect(text).toContain('with the question\'s business words, each phrase whole as the user wrote it.');
    expect(list.description).toContain('each copied whole as the user wrote it');
  });
});

/**
 * [#48225] A Chinese question puts its quantity word inside the phrase, and a
 * client that sent the noun after it alone was asked back: both doors say by
 * the same example how much is one phrase, where the words are asked for.
 */
describe('[#48225] initialize instructions — a phrase with its quantity word, in the same words as list_datasets', () => {
  const QUANTITY_PHRASE =
    'For 「公司还欠供应商多少货款？」 send 「欠供应商多少货款」, not 「货款」: keep verb and noun around 多少, not subject or 还.';

  it('both doors carry the sentence, after the one that asks for whole phrases and before what a match is', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const text = await instructionsOf(runtime, makeBridge());
    const list = getDatasetToolDefinitions().find((d) => d.name === LIST_DATASETS_TOOL_NAME)!;
    for (const door of [text, list.description]) {
      const at = door.indexOf(QUANTITY_PHRASE);
      expect(at).toBeGreaterThan(door.indexOf('whole as the user wrote it'));
      expect(door.indexOf('name, label or synonym')).toBeGreaterThan(at);
    }
  });
});

/**
 * [#47771] What a person may see is more than what is theirs: a manager who
 * asked for "my" figure was given the sum of everybody they can see. The rule
 * and each tool that computes or lists say that the question needs a filter
 * with the caller; `{"claimant":"{current_user_id}"}` on a lookup to an
 * employee answers 0, so each names the field that holds the person as a user.
 */
describe('[#47771] a question about the asker\'s own records needs a filter with {current_user_id}', () => {
  const NEEDS = ['{current_user_id}', 'the person as a user', 'other people\'s records too'];

  it('the rule says it, for a dataset selection and for an object query, only where the rule is served', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const text = await instructionsOf(runtime, makeBridge());
    for (const part of [...NEEDS, 'selection.runtimeFilter or where']) expect(text).toContain(part);
    expect(await instructionsOf(runtime, makeBridge(['queryDataset']))).not.toContain('{current_user_id}');
  });

  it('query_dataset, query_records and aggregate_records say it in their descriptions', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const bridge = Object.assign(makeBridge([], [...getDatasetToolDefinitions()]), { async aggregate() { return []; } });
    const json = await rpc(runtime, bridge, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const descriptions = new Map((json.result.tools as Array<{ name: string; description: string }>).map((t) => [t.name, t.description]));
    for (const tool of ['query_dataset', 'query_records', 'aggregate_records']) {
      for (const part of [...NEEDS, '{"employee":{"user":"{current_user_id}"}}']) expect(descriptions.get(tool), tool).toContain(part);
    }
    expect(descriptions.get('query_dataset')).toContain('selection.runtimeFilter');
  });
});

/**
 * [#34774] The authoring contract line (#34659 ruling D4 = A), where authoring
 * tools register; and the bound the longest default text stays under: a
 * client reads the first 4,096 characters of a server's instructions.
 */
describe('[#34774] initialize instructions — the authoring contract line, and the 4,096-character bound', () => {
  const SPEC_VERSION = (createRequire(import.meta.url)('@objectstack/spec/package.json') as { version: string }).version;
  const LINE = `Authoring contract: @objectstack/spec ${SPEC_VERSION}.`;
  const READER = { getAll: () => [{ name: 'get_metadata_item', description: 'Read one item.' }], execute: async () => ({}) as never };
  const runtime = new MCPServerRuntime({ name: 't', version: '0.0.1-operator' });

  it('is the second paragraph where authoring tools register, and absent everywhere else', async () => {
    for (const grantedScopes of [[MCP_OAUTH_SCOPE_METADATA_WRITE], [MCP_OAUTH_SCOPE_DATA_READ, MCP_OAUTH_SCOPE_METADATA_WRITE]]) {
      const text = await instructionsOf(runtime, makeBridge(), { grantedScopes, authoring: { registry: READER as never } });
      expect(text.split('\n\n')[1]).toBe(LINE);
    }
    for (const o of [{}, { grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ], authoring: { registry: READER as never } }, { grantedScopes: [MCP_OAUTH_SCOPE_METADATA_WRITE], authoring: {} }] as Opts[]) {
      expect(await instructionsOf(runtime, makeBridge(), o), JSON.stringify(o)).not.toContain('Authoring contract');
    }
  });

  it('the longest default text (every conditional paragraph on) stays under 4,096 characters', async () => {
    const docs = Object.assign(makeBridge(), { async searchPackageDocs() { return {} as never; }, async readPackageDoc() { return null as never; } });
    const text = await instructionsOf(runtime, docs, {
      grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ, MCP_OAUTH_SCOPE_METADATA_WRITE],
      authoring: { registry: READER as never },
    });
    for (const part of [LINE, 'search_package_docs', 'They save drafts only', 'Published skills']) expect(text).toContain(part);
    expect(carriesRule(text)).toBe(true);
    expect(text.length).toBeLessThan(4096);
  });
});

/**
 * [#35778] The default text says where the usage guide is served: the teaching
 * prose moved out of the tool descriptions into the served SKILL.md, so a
 * client that never fetches it is pointed there. The route is anonymous and
 * mounted beside the MCP endpoint, so the sentence rides every grant's default
 * answer; a host's or the configured text stays whole (pinned above).
 */
describe('[#35778] initialize instructions — the default text points at the served SKILL.md', () => {
  const POINTER = 'Usage guide (SKILL.md): GET this endpoint\'s path plus /skill (by default /api/v1/mcp/skill).';
  const runtime = new MCPServerRuntime({ name: 't', version: '0.0.1-operator' });

  it('is in the first paragraph for every grant, with and without an authoring registry', async () => {
    for (const o of [
      {},
      { grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ] },
      { grantedScopes: [MCP_OAUTH_SCOPE_DATA_WRITE] },
      { grantedScopes: [MCP_OAUTH_SCOPE_METADATA_WRITE], authoring: {} },
      { grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ], authoring: {} },
    ] as Opts[]) {
      const text = await instructionsOf(runtime, makeBridge(), o);
      expect(text.split('\n\n')[0], JSON.stringify(o)).toContain(POINTER);
    }
  });
});

/**
 * [ADR-0149 D3, the grouping note of 2026-12-03] A word with a measure among
 * its candidates is not asked about when no dimension of those candidates'
 * datasets carries the grouping the question asks for: both doors say it in
 * the same words, after the question it conditions.
 */
describe('[ADR-0149 D3 grouping note] initialize instructions — a grouping no candidate\'s dataset carries, in the same words as list_datasets', () => {
  const GROUPING_TERM =
    'A word with a measure among its candidates is not asked about when the question breaks the number down or '
    + 'ranks it and no one of those candidates\' datasets carries all it is split or ranked by: the object query tools answer it, '
    + 'labelled as not from a governed metric, and the candidate is mentioned as a declared metric that cannot be '
    + 'split that way.';

  it('both doors carry the sentence, after the question and the own-word sentence', async () => {
    const runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    const text = await instructionsOf(runtime, makeBridge());
    const list = getDatasetToolDefinitions().find((d) => d.name === LIST_DATASETS_TOOL_NAME)!;
    for (const door of [text, list.description]) {
      const at = door.indexOf(GROUPING_TERM);
      expect(at).toBeGreaterThan(door.indexOf('Only the user\'s own word is asked about'));
      expect(door.indexOf('A word whose candidates are all dimensions is at most a possible grouping')).toBeGreaterThan(at);
    }
  });
});
