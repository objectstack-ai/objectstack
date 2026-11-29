// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38363] `get_current_user`: an MCP client's model can learn who is signed
 * in — the caller's user, active organization and primary business unit with
 * its parents — through the real registration path (`handleHttpRequest`, a
 * JSON-RPC round-trip), never a list of names.
 *
 * Pinned here: the tool registers exactly where the bridge resolves its
 * caller (`currentUser`) and the grant is the read family's; it takes no
 * argument; a call answers the bridge's facts unchanged, and a member throw
 * answers the ADR-0112 envelope; the open server's `initialize` text points to
 * the tool exactly where it registers, with the same sentence for every caller
 * (no caller fact in it), and a host's own text is left whole.
 *
 * The resolver behind the member is pinned in
 * `packages/runtime/src/domains/mcp-asker-38363.test.ts`.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  MCP_OAUTH_SCOPE_ACTIONS,
  MCP_OAUTH_SCOPE_DATA_READ,
  MCP_OAUTH_SCOPE_DATA_WRITE,
  MCP_OAUTH_SCOPE_METADATA_WRITE,
} from '@objectstack/spec/ai';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import { GET_CURRENT_USER_TOOL_NAME, type McpCurrentUser, type McpDataBridge } from './mcp-http-tools.js';
import type { McpAuthoringInjection } from './types.js';

const ADA: McpCurrentUser = {
  user: { id: 'u_ada', name: 'Ada' },
  organization: { id: 'org_1', name: 'Acme Group' },
  businessUnits: [
    { id: 'bu_west', name: 'West Coast', kind: 'office' },
    { id: 'bu_group', name: 'Acme Group', kind: 'company' },
  ],
};

function makeBridge(currentUser?: () => Promise<McpCurrentUser>): McpDataBridge {
  return {
    async listObjects() { return []; },
    async describeObject() { return null; },
    async query() { return { records: [] }; },
    async get() { return null; },
    async create() { return {}; },
    async update() { return {}; },
    async remove() { return {}; },
    ...(currentUser ? { currentUser } : {}),
  };
}

interface Opts { grantedScopes?: string[]; authoring?: Partial<McpAuthoringInjection> }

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
              principal: { userId: 'u_ada', scopes: o.grantedScopes ?? [] },
              ...o.authoring,
            } as McpAuthoringInjection,
          }
        : {}),
    },
  );
  expect(res.status).toBe(200);
  return (await res.json()) as any;
}

async function listedTool(runtime: MCPServerRuntime, bridge: McpDataBridge, o: Opts = {}) {
  const json = await rpc(runtime, bridge, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, o);
  return ((json.result?.tools ?? []) as any[]).find((t) => t.name === GET_CURRENT_USER_TOOL_NAME);
}

async function instructionsOf(runtime: MCPServerRuntime, bridge: McpDataBridge, o: Opts = {}): Promise<string> {
  const json = await rpc(runtime, bridge, {
    jsonrpc: '2.0',
    id: 2,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pin', version: '0' } },
  }, o);
  expect(json.error).toBeUndefined();
  return json.result.instructions;
}

async function call(runtime: MCPServerRuntime, bridge: McpDataBridge, args: Record<string, unknown> = {}) {
  const json = await rpc(runtime, bridge, {
    jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: GET_CURRENT_USER_TOOL_NAME, arguments: args },
  });
  return json.result as { content: Array<{ type: string; text: string }>; isError?: boolean };
}

describe('[#38363] get_current_user — registration', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => { runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' }); });

  it('registers, read-only and with no argument, where the bridge resolves its caller: a key or session, a data:read token', async () => {
    for (const o of [{}, { grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ] }] as Opts[]) {
      const tool = await listedTool(runtime, makeBridge(async () => ADA), o);
      expect(tool).toBeDefined();
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(Object.keys(tool.inputSchema.properties ?? {})).toEqual([]);
      expect(tool.description).toContain('businessUnits');
    }
  });

  it('is not registered for a grant without data:read, nor on a bridge without the member', async () => {
    for (const grantedScopes of [[MCP_OAUTH_SCOPE_DATA_WRITE], [MCP_OAUTH_SCOPE_ACTIONS], [MCP_OAUTH_SCOPE_METADATA_WRITE]]) {
      expect(await listedTool(runtime, makeBridge(async () => ADA), { grantedScopes })).toBeUndefined();
    }
    expect(await listedTool(runtime, makeBridge())).toBeUndefined();
  });
});

describe('[#38363] get_current_user — the answer', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => { runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' }); });

  it('answers the bridge\'s facts for this caller, unchanged; two callers get their own', async () => {
    const lin: McpCurrentUser = {
      user: { id: 'u_lin', name: 'Lin' },
      organization: { id: 'org_1', name: 'Acme Group' },
      businessUnits: [{ id: 'bu_fin', name: 'HQ Finance', kind: 'department' }, { id: 'bu_group', name: 'Acme Group', kind: 'company' }],
    };
    const adaMember = vi.fn(async () => ADA);
    const adaRes = await call(runtime, makeBridge(adaMember));
    const linRes = await call(runtime, makeBridge(async () => lin));
    expect(adaMember).toHaveBeenCalledTimes(1);
    expect(adaRes.isError).toBeFalsy();
    expect(JSON.parse(adaRes.content[0].text)).toEqual(ADA);
    expect(JSON.parse(linRes.content[0].text)).toEqual(lin);
  });

  it('refuses an argument rather than answer about someone else', async () => {
    const member = vi.fn(async () => ADA);
    const res = await call(runtime, makeBridge(member), { userId: 'u_lin' });
    expect(res.isError).toBe(true);
    expect(member).not.toHaveBeenCalled();
  });

  it('a member throw answers the coded envelope', async () => {
    const res = await call(runtime, makeBridge(async () => {
      throw Object.assign(new Error('Service unavailable'), { code: 'SERVICE_UNAVAILABLE', status: 503 });
    }));
    expect(res.isError).toBe(true);
    const envelope = JSON.parse(res.content[0].text);
    expect(envelope.error ?? envelope).toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });
});

describe('[#38363] initialize — the pointer to get_current_user', () => {
  let runtime: MCPServerRuntime;
  beforeEach(() => { runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' }); });

  it('the open server names the tool exactly where it registers', async () => {
    const served = await instructionsOf(runtime, makeBridge(async () => ADA));
    expect(served.split(GET_CURRENT_USER_TOOL_NAME)).toHaveLength(2);
    expect(await instructionsOf(runtime, makeBridge())).not.toContain(GET_CURRENT_USER_TOOL_NAME);
    expect(
      await instructionsOf(runtime, makeBridge(async () => ADA), { grantedScopes: [MCP_OAUTH_SCOPE_DATA_WRITE] }),
    ).not.toContain(GET_CURRENT_USER_TOOL_NAME);
  });

  it('carries no caller fact and reads none: the same text for every caller', async () => {
    const member = vi.fn(async () => ADA);
    const text = await instructionsOf(runtime, makeBridge(member));
    expect(member).not.toHaveBeenCalled();
    for (const fact of ['u_ada', 'Ada', 'Acme', 'West Coast', 'org_1']) expect(text).not.toContain(fact);
    expect(await instructionsOf(runtime, makeBridge(async () => ({ user: { id: 'u_lin', name: 'Lin' } })))).toBe(text);
  });

  it('a host\'s own initialize text and a configured one are left whole', async () => {
    const hostText = 'Host text, owned by the host.';
    expect(await instructionsOf(runtime, makeBridge(async () => ADA), {
      grantedScopes: [MCP_OAUTH_SCOPE_DATA_READ],
      authoring: { dataOnlyInstructions: hostText },
    })).toBe(hostText);
    const configured = new MCPServerRuntime({ name: 't', version: '1.0.0', instructions: 'Configured.' });
    expect(await instructionsOf(configured, makeBridge(async () => ADA))).toBe('Configured.');
  });
});
