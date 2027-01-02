// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34766] The open MCP draft door's admission, its three read tools, its two
 * draft writes, and the publish verdict a save and each listed draft answer with.
 *
 * The effective right is the intersection of the token's consent
 * (`metadata:write`) and the HUMAN's own `manage_metadata` (seat ruling D1 A).
 * The four cells of that intersection are pinned through the real `/mcp`
 * domain (`handleMcpRequest`), with the OAuth envelopes resolved by the real
 * identity door (`resolveExecutionContext`), never written by hand: what an
 * agent's envelope carries is that door's derivation, and it carries no system
 * permission under a `metadata:write`-only grant. The MCP service is a double
 * that records what `handleHttpRequest` is handed; the MCP package's own pins
 * (`mcp-server-runtime.authoring-scope.test.ts`) hold that an injected
 * registry's `getAll()` is exactly what `tools/list` serves under
 * `metadata:write`, and nothing under any other grant.
 *
 * Fail closed: an envelope with no user is injected nothing, and a grant
 * resolution that throws admits nothing.
 *
 * [#37944] The last group pins the in-process entry
 * (`createInProcessAuthoringRegistry`) against this door: the same tool
 * definitions, the same refusal shape for a person without `manage_metadata`,
 * the same writer, and saves stamped `copilot` where this door stamps `mcp`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ObjectAccess } from '@objectstack/spec/contracts';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataObject,
  SysMetadataHistoryObject,
  SysMetadataAuditObject,
  SysMetadataCommitObject,
} from '@objectstack/metadata-core';
// The `/mcp` domain reaches the dispatcher, which loads this package lazily;
// paid here, during collection, never inside a clocked case.
import { MetadataManager } from '@objectstack/metadata';
import { translateMetaList } from '@objectstack/rest';
import { canonicalMetaUrlType } from '@objectstack/spec/shared';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataCreateSeed, getMetadataTypeSchema, MetadataProtectionFields, SEMVER_2_0_0_VERSION_PATTERN } from '@objectstack/spec/kernel';
import { z } from 'zod';
import { PLATFORM_PROVIDED_TOOL_NAMES, PLATFORM_TOOL_FAMILY_PREFIXES } from '@objectstack/spec/system';
import { handleMcpRequest } from './mcp.js';
import {
  CONTRACT_REPLY_BYTE_CAP,
  OPEN_AUTHORING_READ_TOOL_NAMES,
  OPEN_AUTHORING_WRITE_TOOL_NAMES,
  contractReplyBytes,
  createOpenAuthoringRegistry,
  resolveOpenAuthoringInjection,
  type OpenAuthoringInjection,
  type OpenAuthoringProtocol,
  type OpenAuthoringReadGateSources,
  type OpenAuthoringWriter,
} from './mcp-authoring.js';
import { createInProcessAuthoringRegistry } from '../in-process-authoring.js';
// [ADR-0161 K8, note on item 12] The platform's service, read as not enabled, for the draft save's held refusal.
import { KnowledgeService } from '@objectstack/service-knowledge';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { resolveExecutionContext } from '../security/resolve-execution-context.js';
import { bindCatalogFromTables } from '../security/security-catalog.testkit.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A data engine whose user `u1` holds one permission set carrying `systemPermissions`. */
function userQl(systemPermissions: string[]) {
  const reads: string[] = [];
  const tables: Record<string, any[]> = {
    sys_member: [{ user_id: 'u1', organization_id: 'orgA', role: 'owner' }],
    sys_organization: [{ id: 'org_default', slug: 'default' }],
    sys_user_permission_set: [{ id: 'ups1', user_id: 'u1', permission_set_id: 'ps_admin', permission_set: 'admin_full_access', organization_id: 'org_default' }],
    sys_permission_set: [{ id: 'ps_admin', name: 'admin_full_access', system_permissions: JSON.stringify(systemPermissions), object_permissions: '{}' }],
    sys_position: [], sys_position_permission_set: [], sys_user_position: [],
  };
  const ql = bindCatalogFromTables({
    async find(object: string, opts: any) {
      reads.push(object);
      const rows = (tables[object] ?? []).filter((row) =>
        Object.entries(opts?.where ?? {}).every(([k, v]) =>
          v !== null && typeof v === 'object'
            ? (Array.isArray((v as any).$in) ? (v as any).$in.includes(row[k]) : true)
            : (v ?? null) === (row[k] ?? null),
        ),
      );
      return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
    },
  }, tables);
  return { ql, reads };
}

/** The envelope the real `/mcp` identity door resolves for an OAuth token with these scopes. */
async function oauthEnvelope(scopes: string[], systemPermissions: string[]) {
  return resolveExecutionContext({
    acceptOAuthAccessToken: true,
    getService: async (name: string) =>
      name === 'auth' ? { verifyMcpAccessToken: async () => ({ userId: 'u1', scopes, clientId: 'c1' }) } : undefined,
    getQl: async () => userQl(systemPermissions).ql,
    request: { headers: { authorization: 'Bearer a.b.c' } },
  } as never);
}

const ADMIN = ['manage_metadata', 'manage_users'];

/** One publish finding, every member the publish 422 carries. */
const UNROUTABLE_ISSUE = {
  rule: 'flow-trigger-unroutable',
  path: 'flows[0].nodes[0].config.triggerType',
  where: 'flow "lead_intake" › start node',
  message: 'declares type: \'record_change\' but its start node has no triggerType at all',
  hint: 'Set triggerType to record-{before,after}-{create,update,delete,write}',
  severity: 'error' as const,
};
const NOT_AN_AUTHOR = ['manage_users'];

/**
 * `store` serves the gated types' items by type (a list read, and a by-name
 * read of one of them); every other type answers the flow fixtures. Both reads
 * FOLD the requested type first, as the real protocol's reads do
 * (`canonicalizeMetaRequestType`, over `canonicalMetaUrlType`), so a plural
 * reads the gated type here as it does there; `calls` records the request as
 * the door handed it, unfolded.
 */
function fakeProtocol(store: Record<string, any[]> = {}, opts: { listThrows?: string } = {}) {
  const calls: unknown[] = [];
  const protocol: OpenAuthoringProtocol = {
    // The live type set the unknown-type refusal reads: without it the refusal
    // cannot disprove a type and lets it through.
    async getMetaTypes() {
      return { types: ['object', 'flow', 'view', 'dashboard', 'book', 'doc', 'datasource'] } as any;
    },
    async getMetaItems(handed: any) {
      calls.push(['getMetaItems', handed]);
      const request = { ...handed, type: canonicalMetaUrlType(handed.type) };
      if (opts.listThrows === request.type) throw new Error(`the ${request.type} list read failed`);
      if (store[request.type]) return { type: request.type, items: store[request.type] };
      return {
        type: request.type,
        items: [
          { name: 'lead_intake', label: 'Lead intake', _packageId: 'com.acme.crm', _draft: true, nodes: [] },
          { name: 'close_won', label: 'Close won', nodes: [] },
        ],
      };
    },
    async getMetaItem(handed: any) {
      calls.push(['getMetaItem', handed]);
      const request = { ...handed, type: canonicalMetaUrlType(handed.type) };
      if (store[request.type]) {
        const item = store[request.type].find((it) => it.name === request.name);
        return { type: request.type, name: request.name, item };
      }
      if (request.name === 'missing') return { type: request.type, name: request.name, item: undefined };
      return { type: request.type, name: request.name, version: 'v7', item: { name: request.name, label: 'Lead intake', _draft: true } };
    },
    async listDrafts(request: any) {
      calls.push(['listDrafts', request]);
      return { drafts: [{ type: 'flow', name: 'lead_intake', label: 'Lead intake', packageId: 'com.acme.crm', updatedAt: null }] } as any;
    },
    async saveMetaItem(request: any) {
      calls.push(['saveMetaItem', request]);
      return { success: true, version: 'v8', seq: 1, state: 'draft' } as any;
    },
    async deleteMetaItem(request: any) {
      calls.push(['deleteMetaItem', request]);
      return { success: true } as any;
    },
    async draftPublishJudgement(draft: any) {
      calls.push(['draftPublishJudgement', draft]);
      return { refusals: [UNROUTABLE_ISSUE], advisories: [] };
    },
  };
  return { protocol, calls };
}

interface Served {
  status: number;
  authoring: OpenAuthoringInjection | undefined;
  /** Whether `handleHttpRequest` was handed an `authoring` member at all. */
  carried: boolean;
  grantReads: string[];
  protocolCalls: unknown[];
  warnings: unknown[][];
  /** [#36856] The scope id each `automation` resolution was asked with. */
  automationAsks: unknown[];
}

/**
 * One `/mcp` request through the real domain. `qlThrows` makes the grant
 * resolution's data-engine lookup throw.
 */
async function serve(
  executionContext: unknown,
  opts: {
    systemPermissions?: string[]; qlThrows?: boolean; store?: Record<string, any[]>; listThrows?: string;
    /** A protocol to serve in place of the recording double (the real one, for the end-to-end pin). */
    protocol?: OpenAuthoringProtocol;
    /** The `tenancy` service the walled refusal reads its posture from. */
    tenancy?: { posture: string };
    /** [#36856] The automation service the door resolves for a flow's switch. */
    automation?: unknown;
    /** [ADR-0161 K4] The knowledge service the save asks to admit a source for its author. */
    knowledge?: unknown;
    /** The rejection the classified lookup raises for `knowledge`: registered, and not resolvable. */
    knowledgeFault?: Error;
    /** [#47682] The app's i18n service, whose default language answers a request that names none. */
    i18n?: unknown;
  } = {},
): Promise<Served> {
  const { ql, reads } = userQl(opts.systemPermissions ?? ADMIN);
  const fake = fakeProtocol(opts.store, { listThrows: opts.listThrows });
  const protocol = opts.protocol ?? fake.protocol;
  const calls = fake.calls;
  // The holdings the docs audience reads: the permission sets on the caller the
  // gate is handed, so a set the human does not hold is not held.
  const security = { resolvePermissionSetNames: async (ctx: any) => (Array.isArray(ctx?.permissions) ? ctx.permissions : []) };
  const warnings: unknown[][] = [];
  let handed: any;
  const mcp = {
    async handleHttpRequest(_request: Request, handedOpts: any) {
      handed = handedOpts;
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    },
  };
  const automationAsks: unknown[] = [];
  const deps = {
    resolveService: async (_ctx: unknown, name: string, scopeId?: unknown) => {
      if (name === 'automation') {
        automationAsks.push(scopeId);
        return opts.automation;
      }
      return name === 'mcp' ? mcp : name === 'protocol' ? protocol : name === 'security' ? security : name === 'i18n' ? opts.i18n : undefined;
    },
    // The classified lookup: `tenancy`, and the knowledge service the draft
    // save asks. A `knowledgeFault` is a registered service that cannot be
    // resolved, which this lookup re-raises and the quiet probe would absorb.
    resolveServiceOrLoud: async (_ctx: unknown, name: string) => {
      if (name === 'knowledge') {
        if (opts.knowledgeFault) throw opts.knowledgeFault;
        return opts.knowledge;
      }
      return name === 'tenancy' ? opts.tenancy : undefined;
    },
    getObjectQL: async () => {
      if (opts.qlThrows) throw new Error('engine lookup failed');
      return ql;
    },
    error: (message: string, status: number) => ({ status, body: { success: false, error: { message } } }),
    errorFromThrown: (e: any, status: number) => ({ status, body: { success: false, error: { message: String(e?.message ?? e) } } }),
    logger: { warn: (...args: unknown[]) => { warnings.push(args); }, debug: () => {}, info: () => {}, error: () => {} },
  };
  const context = {
    environmentId: 'env_1',
    executionContext,
    request: { method: 'POST', url: '/api/v1/mcp', headers: { 'content-type': 'application/json' } },
  };
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
  const result: any = await handleMcpRequest(deps as never, body, context as never);
  // The grant reads the door itself made (the envelope above was resolved elsewhere).
  return {
    status: result.response.status,
    authoring: handed?.authoring,
    carried: handed !== undefined && 'authoring' in handed,
    grantReads: reads,
    protocolCalls: calls,
    warnings,
    automationAsks,
  };
}

const CONTEXT = { door: 'mcp' as const, principal: { userId: 'u1' }, environmentId: 'env_1' };

/**
 * The read gates' ports for a registry built by hand: an author caller, no
 * security service, the protocol's own list read. The door builds its own from
 * the human's grants (pinned below, through the real domain).
 */
const AUTHOR_READ_GATE: OpenAuthoringReadGateSources = (protocol) => ({
  resolveCaller: async () => ({ userId: 'u1', systemPermissions: ADMIN, mayWriteItem: true }),
  resolveSecurityService: async () => undefined,
  listMetaItems: (type) => protocol.getMetaItems?.({ type }),
  serviceProbe: () => null,
  navPruneLogged: new Set<string>(),
});

/** The author as a reader of packages too: `studio.access` is what `GET /packages` asks. */
const PACKAGE_READER_GATE: OpenAuthoringReadGateSources = (protocol) => ({
  ...AUTHOR_READ_GATE(protocol),
  resolveCaller: async () => ({ userId: 'u1', systemPermissions: [...ADMIN, 'studio.access'], mayWriteItem: true }),
});

async function call(authoring: OpenAuthoringInjection, toolName: string, input: unknown, context: any = CONTEXT) {
  const result = await authoring.registry.execute({ toolCallId: `t-${toolName}`, toolName, input }, context);
  return { isError: result.isError === true, body: JSON.parse(result.output.value) };
}

// ---------------------------------------------------------------------------
// The four cells
// ---------------------------------------------------------------------------

describe('the open draft door is served only where the token consents AND the user holds manage_metadata', () => {
  it('a token without metadata:write is handed no authoring registry, and the user\'s grant is never read', async () => {
    const ec = await oauthEnvelope(['data:read', 'data:write'], ADMIN);
    expect(ec.oauthScopes).toEqual(['data:read', 'data:write']);
    const served = await serve(ec);
    expect(served.status).toBe(200);
    expect(served.carried).toBe(false);
    expect(served.grantReads).toEqual([]);
  });

  it('a metadata:write token whose user lacks manage_metadata lists no tool, and a call is refused 403 before any read', async () => {
    const ec = await oauthEnvelope(['metadata:write'], NOT_AN_AUTHOR);
    const served = await serve(ec, { systemPermissions: NOT_AN_AUTHOR });
    expect(served.status).toBe(200);
    expect(served.authoring).toBeDefined();
    // The MCP runtime registers exactly `getAll()`: nothing, so `tools/list` omits the family.
    expect(served.authoring!.registry.getAll()).toEqual([]);
    const refused = await call(served.authoring!, 'list_metadata_items', { type: 'flow' });
    expect(refused.isError).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(served.protocolCalls).toEqual([]);
  });

  // [#36856] The shipping assembly of the switch port, through the real domain:
  // the door resolves the automation service for the request's environment.
  it('the door resolves the automation service for this environment, and a flow read carries its switch', async () => {
    const ec = await oauthEnvelope(['metadata:write'], ADMIN);
    const automation = { getFlowRuntimeStates: () => [{ name: 'opportunity_approval', enabled: false, bound: true }] };
    const served = await serve(ec, {
      store: { flow: [{ name: 'opportunity_approval', label: 'Opportunity approval', status: 'active', nodes: [] }] },
      automation,
    });
    const read = await call(served.authoring!, 'get_metadata_item', { type: 'flow', name: 'opportunity_approval' });
    expect(read.isError).toBe(false);
    expect(read.body.runtimeState).toEqual({ enabled: false });
    expect(served.automationAsks).toEqual(['env_1']);
  });

  it('a metadata:write token whose user holds manage_metadata lists the six tools, and a read is served', async () => {
    const ec = await oauthEnvelope(['metadata:write'], ADMIN);
    // The envelope itself carries no capability: the door read the human's grant.
    expect(ec.systemPermissions).toEqual([]);
    const served = await serve(ec);
    expect(served.grantReads.length).toBeGreaterThan(0);
    const authoring = served.authoring!;
    expect(authoring.registry.getAll().map((t) => t.name)).toEqual([...OPEN_AUTHORING_READ_TOOL_NAMES, ...OPEN_AUTHORING_WRITE_TOOL_NAMES]);
    expect(authoring.principal).toMatchObject({ userId: 'u1', clientId: 'c1', scopes: ['metadata:write'] });
    expect(authoring.environmentId).toBe('env_1');

    const listed = await call(authoring, 'list_metadata_items', { type: 'flow' });
    expect(listed.isError).toBe(false);
    expect(listed.body).toEqual({
      type: 'flow',
      count: 2,
      items: [
        { name: 'lead_intake', label: 'Lead intake', packageId: 'com.acme.crm', draft: true },
        { name: 'close_won', label: 'Close won', packageId: null, draft: false },
      ],
    });
    expect(served.protocolCalls).toEqual([['getMetaItems', { type: 'flow', previewDrafts: true }]]);
  });

  it('an API key is handed no authoring registry', async () => {
    // An API key's envelope carries no grant (`oauthScopes` undefined); the
    // capability on it changes nothing, since the family needs the token's consent.
    const served = await serve({ userId: 'u1', principalKind: 'human', systemPermissions: ADMIN });
    expect(served.status).toBe(200);
    expect(served.carried).toBe(false);
    expect(served.grantReads).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Fail closed
// ---------------------------------------------------------------------------

describe('the open draft door fails closed', () => {
  it('an envelope with no user is injected nothing, and no grant is read', async () => {
    let lookedUp = false;
    const deps = {
      resolveService: async () => undefined,
      getObjectQL: async () => { lookedUp = true; return userQl(ADMIN).ql; },
    };
    const injection = await resolveOpenAuthoringInjection(
      deps as never,
      { environmentId: 'env_1', executionContext: { oauthScopes: ['metadata:write'], systemPermissions: ADMIN } } as never,
      ['metadata:write'],
    );
    expect(injection).toBeUndefined();
    expect(lookedUp).toBe(false);
  });

  it('a grant resolution that throws admits nothing: no tool is listed, a call is refused, and the request is still served', async () => {
    const ec = await oauthEnvelope(['metadata:write'], ADMIN);
    const served = await serve(ec, { qlThrows: true });
    expect(served.status).toBe(200);
    expect(served.authoring!.registry.getAll()).toEqual([]);
    const refused = await call(served.authoring!, 'get_metadata_item', { type: 'flow', name: 'lead_intake' });
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(served.protocolCalls).toEqual([]);
    expect(served.warnings.length).toBe(1);
  });

  it('a call stamped with another user than the one admitted is refused', async () => {
    const { protocol, calls } = fakeProtocol();
    const registry = createOpenAuthoringRegistry({ admitted: true, userId: 'u1', getProtocol: async () => protocol });
    const result = await registry.execute(
      { toolCallId: 't', toolName: 'list_drafts', input: {} },
      { door: 'mcp', principal: { userId: 'u2' } },
    );
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.output.value).error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(calls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The read tools
// ---------------------------------------------------------------------------

describe('the read tools answer from the metadata protocol\'s public reads', () => {
  const admitted = () => {
    const { protocol, calls } = fakeProtocol();
    const authoring: OpenAuthoringInjection = {
      registry: createOpenAuthoringRegistry({ admitted: true, userId: 'u1', getProtocol: async () => protocol, readGate: AUTHOR_READ_GATE }),
      principal: { userId: 'u1', scopes: ['metadata:write'] },
    };
    return { authoring, calls };
  };

  it('list_metadata_items with state active reads the published items only; with state draft keeps the drafts only', async () => {
    const { authoring, calls } = admitted();
    await call(authoring, 'list_metadata_items', { type: 'flow', state: 'active' });
    const drafts = await call(authoring, 'list_metadata_items', { type: 'flow', state: 'draft' });
    expect(calls).toEqual([
      ['getMetaItems', { type: 'flow' }],
      ['getMetaItems', { type: 'flow', previewDrafts: true }],
    ]);
    expect(drafts.body.items.map((i: any) => i.name)).toEqual(['lead_intake']);
  });

  it('list_metadata_items refuses a type the platform does not declare, as the /meta list does', async () => {
    const { authoring } = admitted();
    const refused = await call(authoring, 'list_metadata_items', { type: 'no_such_type' });
    expect(refused.isError).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
  });

  // [#35120] An inherited member's name is an unknown type: the fold looks a
  // spelling up among its own keys only, so it answers the string sent, and the
  // list refuses it as it refuses `no_such_type`, before any protocol read.
  // The item read hands that string to the protocol, whose read refuses it.
  it('an inherited member\'s name is refused by the list as an unknown type; the item read hands the protocol the string sent', async () => {
    const { authoring, calls } = admitted();
    for (const type of ['constructor', 'toString', '__proto__']) {
      const refused = await call(authoring, 'list_metadata_items', { type, state: 'active' });
      expect(refused.isError, type).toBe(true);
      expect(refused.body.error, type).toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    }
    await call(authoring, 'get_metadata_item', { type: 'toString', name: 'lead_intake', state: 'active' });
    expect(calls).toEqual([
      ['getMetaItem', { type: 'toString', name: 'lead_intake' }],
    ]);
  });

  it('get_metadata_item reads a draft in place of the published version by default, and the draft only on state draft', async () => {
    const { authoring, calls } = admitted();
    const read = await call(authoring, 'get_metadata_item', { type: 'flow', name: 'lead_intake' });
    expect(read.body).toEqual({
      type: 'flow', name: 'lead_intake', draft: true, version: 'v7',
      item: { name: 'lead_intake', label: 'Lead intake', _draft: true },
    });
    await call(authoring, 'get_metadata_item', { type: 'flow', name: 'lead_intake', state: 'draft' });
    await call(authoring, 'get_metadata_item', { type: 'flow', name: 'lead_intake', state: 'active' });
    expect(calls).toEqual([
      // [#38982] The read without `state` reads the pending draft's token first,
      // then the item it serves.
      ['getMetaItem', { type: 'flow', name: 'lead_intake', state: 'draft' }],
      ['getMetaItem', { type: 'flow', name: 'lead_intake', previewDrafts: true }],
      ['getMetaItem', { type: 'flow', name: 'lead_intake', state: 'draft' }],
      ['getMetaItem', { type: 'flow', name: 'lead_intake' }],
    ]);
  });

  it('get_metadata_item answers 404 for an item the protocol does not have', async () => {
    const { authoring } = admitted();
    const missing = await call(authoring, 'get_metadata_item', { type: 'flow', name: 'missing' });
    expect(missing.body.error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
  });

  // [#36856] An admin's switch leaves the definition (`status` included) as
  // it was; the engine's reading rides beside the item so the agent can say a
  // switched-off flow does not run.
  describe('get_metadata_item carries a flow\'s switch from the engine\'s reading', () => {
    const withAutomation = (rows: unknown) => {
      const { protocol } = fakeProtocol({
        flow: [{ name: 'opportunity_approval', label: 'Opportunity approval', status: 'active', nodes: [] }],
        object: [{ name: 'opportunity', label: 'Opportunity', fields: {} }],
      });
      let reads = 0;
      const automation = { getFlowRuntimeStates: () => { reads++; return rows; } };
      const authoring: OpenAuthoringInjection = {
        registry: createOpenAuthoringRegistry({
          admitted: true, userId: 'u1', getProtocol: async () => protocol, readGate: AUTHOR_READ_GATE,
          getAutomation: async () => automation,
        }),
        principal: { userId: 'u1', scopes: ['metadata:write'] },
      };
      return { authoring, reads: () => reads };
    };

    it('a switched-off flow answers runtimeState.enabled false beside its status: active item, ahead of the item', async () => {
      const { authoring } = withAutomation([{ name: 'opportunity_approval', enabled: false, bound: true, status: 'active' }]);
      const read = await call(authoring, 'get_metadata_item', { type: 'flow', name: 'opportunity_approval', state: 'active' });
      expect(read.isError).toBe(false);
      expect(read.body.runtimeState).toEqual({ enabled: false });
      expect(read.body.item.status).toBe('active');
      expect(Object.keys(read.body)).toEqual(['type', 'name', 'draft', 'runtimeState', 'item']);
    });

    it('a flow switched on answers enabled true; the plural type spelling reads the same switch', async () => {
      const { authoring } = withAutomation([{ name: 'opportunity_approval', enabled: true, bound: true }]);
      const read = await call(authoring, 'get_metadata_item', { type: 'flows', name: 'opportunity_approval' });
      expect(read.body.runtimeState).toEqual({ enabled: true });
    });

    it('no single row for the name (none, or two holders) answers no runtimeState: unknown, never enabled', async () => {
      const none = withAutomation([{ name: 'other_flow', enabled: false, bound: true }]);
      const two = withAutomation([
        { name: 'opportunity_approval', enabled: false, bound: true },
        { name: 'opportunity_approval', enabled: true, bound: true },
      ]);
      for (const { authoring } of [none, two]) {
        const read = await call(authoring, 'get_metadata_item', { type: 'flow', name: 'opportunity_approval' });
        expect(read.isError).toBe(false);
        expect('runtimeState' in read.body).toBe(false);
      }
    });

    it('a non-flow item and a missing flow never read the engine', async () => {
      const { authoring, reads } = withAutomation([{ name: 'opportunity', enabled: false, bound: true }]);
      const object = await call(authoring, 'get_metadata_item', { type: 'object', name: 'opportunity' });
      expect('runtimeState' in object.body).toBe(false);
      const missing = await call(authoring, 'get_metadata_item', { type: 'flow', name: 'missing' });
      expect(missing.body.error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
      expect(reads()).toBe(0);
    });

    it('a registry handed no automation service answers the flow without runtimeState', async () => {
      const { authoring } = admitted();
      const read = await call(authoring, 'get_metadata_item', { type: 'flow', name: 'lead_intake' });
      expect('runtimeState' in read.body).toBe(false);
    });
  });

  it('list_drafts passes the package through as the protocol\'s packageId', async () => {
    const { authoring, calls } = admitted();
    const listed = await call(authoring, 'list_drafts', { package: 'com.acme.crm' });
    await call(authoring, 'list_drafts', {});
    expect(listed.body.count).toBe(1);
    expect(calls.filter((c: any) => c[0] === 'listDrafts')).toEqual([['listDrafts', { packageId: 'com.acme.crm' }], ['listDrafts', {}]]);
  });

  it('a coded protocol refusal keeps its code; an uncoded throw is a fault answered without its text', async () => {
    const coded = Object.assign(new Error('No pending draft for flow lead_intake.'), { code: 'RESOURCE_NOT_FOUND', status: 404 });
    const registry = (thrown: unknown) => createOpenAuthoringRegistry({
      admitted: true,
      userId: 'u1',
      getProtocol: async () => ({ getMetaItem: async () => { throw thrown; } }),
      readGate: AUTHOR_READ_GATE,
      logger: { warn: () => {} },
    });
    const run = async (thrown: unknown) => JSON.parse((await registry(thrown).execute(
      { toolCallId: 't', toolName: 'get_metadata_item', input: { type: 'flow', name: 'lead_intake', state: 'draft' } },
      CONTEXT,
    )).output.value).error;
    expect(await run(coded)).toEqual({ code: 'RESOURCE_NOT_FOUND', status: 404, message: 'No pending draft for flow lead_intake.' });
    expect(await run(new Error('connection reset by peer'))).toEqual({ code: 'INTERNAL_ERROR', status: 500, message: 'Reading the metadata failed.' });
  });
});

// ---------------------------------------------------------------------------
// The /meta read gates, with the human as the caller
// ---------------------------------------------------------------------------

describe('the read tools withhold what every /meta door withholds from this human (not whole-for-author)', () => {
  // The human holds `manage_metadata` and `manage_users` through the set
  // `admin_full_access`, and not `crm_admin` nor `finance.access`.
  const STORE = {
    dashboard: [
      { name: 'finance_board', label: 'Finance', requiredPermissions: ['finance.access'], widgets: [] },
      // Held by the human and by no envelope: served only if the gate read the human.
      { name: 'people_board', label: 'People', requiredPermissions: ['manage_users'], widgets: [] },
    ],
    book: [
      { name: 'admin_guide', label: 'Admin Guide', audience: { permissionSet: 'crm_admin' }, groups: [{ key: 'admin', label: 'Admin', include: 'crm_admin_*' }] },
      { name: 'help_center', label: 'Help Centre', audience: 'org', groups: [{ key: 'start', label: 'Start', include: 'crm_intro' }] },
    ],
    doc: [
      { name: 'crm_intro', label: 'Getting started', content: 'Welcome aboard.' },
      { name: 'crm_admin_runbook', label: 'Admin runbook', content: 'Rotate the signing keys.' },
    ],
  };
  const author = async (opts: { listThrows?: string } = {}) => {
    const ec = await oauthEnvelope(['metadata:write'], ADMIN);
    expect(ec.systemPermissions).toEqual([]);
    const served = await serve(ec, { store: STORE, ...opts });
    return served.authoring!;
  };

  it('a dashboard whose requiredPermissions the human lacks is refused 403 and not listed; one they hold is served', async () => {
    const authoring = await author();
    const refused = await call(authoring, 'get_metadata_item', { type: 'dashboard', name: 'finance_board' });
    expect(refused.isError).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(JSON.stringify(refused.body)).not.toContain('finance.access');

    const allowed = await call(authoring, 'get_metadata_item', { type: 'dashboard', name: 'people_board' });
    expect(allowed.isError).toBe(false);
    expect(allowed.body.item).toMatchObject({ name: 'people_board' });

    const listed = await call(authoring, 'list_metadata_items', { type: 'dashboard' });
    expect(listed.body.items.map((i: any) => i.name)).toEqual(['people_board']);
  });

  it('a doc outside the human\'s audience is refused 403 and not listed; an org doc is served', async () => {
    const authoring = await author();
    const refused = await call(authoring, 'get_metadata_item', { type: 'doc', name: 'crm_admin_runbook' });
    expect(refused.isError).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(JSON.stringify(refused.body)).not.toContain('Rotate the signing keys.');

    const allowed = await call(authoring, 'get_metadata_item', { type: 'doc', name: 'crm_intro' });
    expect(allowed.isError).toBe(false);
    expect(allowed.body.item).toMatchObject({ name: 'crm_intro', content: 'Welcome aboard.' });

    const listed = await call(authoring, 'list_metadata_items', { type: 'doc' });
    expect(listed.body.items.map((i: any) => i.name)).toEqual(['crm_intro']);
  });

  it('[#45077] a refused manual is worded in the language of the request, which the human\'s grants do not carry', async () => {
    const ec = await oauthEnvelope(['metadata:write'], ADMIN);
    const refusedIn = async (locale: string | undefined) => {
      const { authoring } = await serve({ ...ec, locale }, { store: STORE });
      return (await call(authoring!, 'get_metadata_item', { type: 'doc', name: 'crm_admin_runbook' })).body.error;
    };
    expect(await refusedIn('zh-CN')).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, message: '只有拥有指定权限集的人才能阅读这份文档，您没有该权限集。' });
    expect(await refusedIn(undefined)).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, message: 'This documentation is limited to holders of a permission set you do not have' });
  });

  it('a plural spelling is folded at the door: `dashboards` and `docs` are refused on the item read and left out of the list', async () => {
    const authoring = await author();
    for (const [type, name, secret] of [
      ['dashboards', 'finance_board', 'finance.access'],
      ['docs', 'crm_admin_runbook', 'Rotate the signing keys.'],
    ] as const) {
      const refused = await call(authoring, 'get_metadata_item', { type, name });
      expect(refused.isError, type).toBe(true);
      expect(refused.body.error, type).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(JSON.stringify(refused.body), type).not.toContain(secret);
    }
    // Served under the plural too, so the refusals above are the gates' verdicts, not a miss.
    const allowed = await call(authoring, 'get_metadata_item', { type: 'dashboards', name: 'people_board' });
    expect(allowed.body).toMatchObject({ type: 'dashboard', item: { name: 'people_board' } });

    const dashboards = await call(authoring, 'list_metadata_items', { type: 'dashboards' });
    expect(dashboards.body).toMatchObject({ type: 'dashboard', items: [{ name: 'people_board' }] });
    expect(dashboards.body.count).toBe(1);
    const docs = await call(authoring, 'list_metadata_items', { type: 'docs' });
    expect(docs.body.items.map((i: any) => i.name)).toEqual(['crm_intro']);
  });

  it('the door hands the protocol the folded type, the one the gates judged', async () => {
    const ec = await oauthEnvelope(['metadata:write'], ADMIN);
    const served = await serve(ec, { store: STORE });
    await call(served.authoring!, 'list_metadata_items', { type: 'docs', state: 'active' });
    await call(served.authoring!, 'get_metadata_item', { type: 'dashboards', name: 'people_board', state: 'active' });
    expect(served.protocolCalls).toEqual(expect.arrayContaining([
      ['getMetaItems', { type: 'doc' }],
      ['getMetaItem', { type: 'dashboard', name: 'people_board' }],
    ]));
    expect(served.protocolCalls.some((c: any) => c[1]?.type === 'docs' || c[1]?.type === 'dashboards')).toBe(false);
  });

  it('a type the caller may not read is refused on item and list reads, on every state, before any protocol read', async () => {
    const store = { ...STORE, datasource: [{ name: 'warehouse', label: 'Warehouse', driver: 'postgres' }] };
    const ec = await oauthEnvelope(['metadata:write'], ADMIN);
    const served = await serve(ec, { store });
    const authoring = served.authoring!;
    for (const state of [undefined, 'active', 'draft'] as const) {
      for (const [toolName, input] of [
        ['get_metadata_item', { type: 'datasource', name: 'warehouse' }],
        ['get_metadata_item', { type: 'datasources', name: 'warehouse' }],
        ['get_metadata_item', { type: 'datasource', name: 'missing' }],
        ['list_metadata_items', { type: 'datasource' }],
      ] as const) {
        const refused = await call(authoring, toolName, { ...input, ...(state ? { state } : {}) });
        const label = `${toolName} ${JSON.stringify(input)} ${state ?? '(default)'}`;
        expect(refused.isError, label).toBe(true);
        expect(refused.body.error, label).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
        expect(JSON.stringify(refused.body), label).not.toContain('postgres');
      }
    }
    expect(served.protocolCalls).toEqual([]);

    // The control: a human who holds the type's capability is served the same reads.
    const holder = [...ADMIN, 'manage_platform_settings'];
    const allowed = (await serve(await oauthEnvelope(['metadata:write'], holder), { store, systemPermissions: holder })).authoring!;
    expect((await call(allowed, 'get_metadata_item', { type: 'datasource', name: 'warehouse' })).body.item).toMatchObject({ name: 'warehouse' });
    expect((await call(allowed, 'list_metadata_items', { type: 'datasources' })).body.items.map((i: any) => i.name)).toEqual(['warehouse']);
  });

  it('a gate that cannot evaluate refuses: a books read that throws serves no doc', async () => {
    const authoring = await author({ listThrows: 'book' });
    const refused = await call(authoring, 'get_metadata_item', { type: 'doc', name: 'crm_intro' });
    expect(refused.isError).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
    expect(JSON.stringify(refused.body)).not.toContain('Welcome aboard.');
  });

  it('a registry handed no read gate reads nothing', async () => {
    const { protocol, calls } = fakeProtocol();
    const registry = createOpenAuthoringRegistry({ admitted: true, userId: 'u1', getProtocol: async () => protocol });
    const result = await registry.execute({ toolCallId: 't', toolName: 'get_metadata_item', input: { type: 'flow', name: 'lead_intake' } }, CONTEXT);
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.output.value).error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(calls).toEqual([]);
  });
});

describe('the tools\' names', () => {
  it('collide with no hosted platform tool (seat ruling D3: not list_metadata)', () => {
    for (const name of [...OPEN_AUTHORING_READ_TOOL_NAMES, ...OPEN_AUTHORING_WRITE_TOOL_NAMES]) {
      expect(PLATFORM_PROVIDED_TOOL_NAMES.has(name), name).toBe(false);
      expect(PLATFORM_TOOL_FAMILY_PREFIXES.some((prefix) => name.startsWith(prefix)), name).toBe(false);
    }
    expect(PLATFORM_PROVIDED_TOOL_NAMES.has('list_metadata')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// [#35761] The type's contract, on list_metadata_items behind `contract: true`
// ---------------------------------------------------------------------------

describe('[#35761] list_metadata_items with contract: true answers the type\'s contract from the /meta/types entry', () => {
  const FLOW_SCHEMA = { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] };
  /** The recording double, whose type listing carries entries: flow with a schema and a seed, `job` with neither. */
  async function withEntries(systemPermissions = ADMIN) {
    const { protocol, calls } = fakeProtocol();
    protocol.getMetaTypes = async () => {
      calls.push(['getMetaTypes']);
      return {
        types: ['object', 'flow', 'job', 'datasource'],
        entries: [{ type: 'flow', schema: FLOW_SCHEMA, createSeed: { name: 'new_flow' } }, { type: 'job', schema: undefined }],
      } as any;
    };
    const served = await serve(await oauthEnvelope(['metadata:write'], systemPermissions), { protocol, systemPermissions });
    return { authoring: served.authoring!, calls };
  }

  it('answers the entry\'s schema and seed beside the list; without the flag the reply is unchanged', async () => {
    const { authoring } = await withEntries();
    const plain = await call(authoring, 'list_metadata_items', { type: 'flow' });
    expect(Object.keys(plain.body)).toEqual(['type', 'count', 'items']);
    const read = await call(authoring, 'list_metadata_items', { type: 'flows', contract: true });
    expect(read.isError).toBe(false);
    expect(read.body.items).toEqual(plain.body.items);
    // The default is the lean form, a projection of the entry's schema; the root pointer drills to it whole.
    expect(read.body.contract).toEqual({
      form: 'lean',
      schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      createSeed: { name: 'new_flow' },
    });
    const whole = await call(authoring, 'list_metadata_items', { type: 'flow', contract: true, contractPath: '' });
    expect(whole.body.contract).toEqual({ form: 'full', path: '', schema: FLOW_SCHEMA });
  });

  it('a drilled part is answered alone: no item listing is sent, and none is read', async () => {
    const { authoring, calls } = await withEntries();
    calls.length = 0;
    const drilled = await call(authoring, 'list_metadata_items', { type: 'flow', contract: true, contractPath: '/properties/name' });
    expect(drilled.isError).toBe(false);
    expect(drilled.body).toEqual({ type: 'flow', contract: { form: 'full', path: '/properties/name', schema: { type: 'string' } } });
    expect(calls.map((c) => (c as [string])[0])).not.toContain('getMetaItems');
  });

  it('an answer is written without indentation', async () => {
    const { authoring } = await withEntries();
    const read = await authoring.registry.execute({ toolCallId: 't', toolName: 'list_metadata_items', input: { type: 'flow', contract: true } }, CONTEXT);
    const text = read.output.value;
    expect(text).toBe(JSON.stringify(JSON.parse(text)));
  });

  it('contractPath is refused without contract: true, as a non-pointer, and on a type with no schema, before any listing is read', async () => {
    const { authoring, calls } = await withEntries();
    for (const input of [
      { type: 'flow', contractPath: '/properties/name' },
      { type: 'flow', contract: false, contractPath: '/properties/name' },
      { type: 'flow', contract: true, contractPath: 'properties/name' },
      { type: 'flow', contract: true, contractPath: 7 },
    ]) {
      calls.length = 0;
      const refused = await call(authoring, 'list_metadata_items', input);
      expect(refused.body.error, JSON.stringify(input)).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(refused.body.error.message, JSON.stringify(input)).toContain('contractPath');
      expect(calls, JSON.stringify(input)).toEqual([]);
    }
    const noSchema = await call(authoring, 'list_metadata_items', { type: 'job', contract: true, contractPath: '/properties/name' });
    expect(noSchema.body.error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(noSchema.body.error.message).toContain('/properties/name');
    expect(noSchema.body.contract).toBeUndefined();
  });

  it('no contract reply exceeds the cap: descriptions go first, then the lean form says it is over and names a narrower path', async () => {
    const wide = (count: number) => ({
      type: 'object',
      properties: Object.fromEntries(Array.from({ length: count }, (_, i) => [`key_${i}`, { type: 'string', description: 'd'.repeat(150) }])),
    });
    for (const [count, expected] of [[300, 'omitted'], [3000, 'null']] as const) {
      const { protocol } = fakeProtocol();
      protocol.getMetaTypes = async () => ({ types: ['flow'], entries: [{ type: 'flow', schema: wide(count) }] }) as any;
      const served = await serve(await oauthEnvelope(['metadata:write'], ADMIN), { protocol, systemPermissions: ADMIN });
      const { contract } = (await call(served.authoring!, 'list_metadata_items', { type: 'flow', contract: true })).body;
      expect(contractReplyBytes(contract), `${count} keys`).toBeLessThanOrEqual(CONTRACT_REPLY_BYTE_CAP);
      if (expected === 'omitted') {
        expect(contract).toMatchObject({ form: 'lean', truncated: true });
        expect(contract.schema.properties.key_0).toEqual({ type: 'string' });
      } else {
        expect(contract).toEqual({ schema: null, reason: expect.stringContaining('over the reply cap') });
      }
    }
  });

  it('a type with no schema is answered schema: null with the reason, never {}', async () => {
    const { authoring } = await withEntries();
    const noSchema = (await call(authoring, 'list_metadata_items', { type: 'job', contract: true })).body.contract;
    expect(noSchema).toEqual({ schema: null, reason: expect.stringContaining('no JSON Schema') });
    const unlisted = (await call(authoring, 'list_metadata_items', { type: 'object', contract: true })).body.contract;
    expect(unlisted).toEqual({ schema: null, reason: expect.stringContaining('no entry') });
  });

  it('an unknown type is refused as the list refuses it; a type the caller may not read is refused before any read', async () => {
    const { authoring, calls } = await withEntries();
    const unknown = await call(authoring, 'list_metadata_items', { type: 'no_such_type', contract: true });
    expect(unknown.body.error).toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
    expect(unknown.body.contract).toBeUndefined();
    calls.length = 0;
    const refused = await call(authoring, 'list_metadata_items', { type: 'datasource', contract: true });
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(calls).toEqual([]);
  });

  it('is behind the same gate: a user without manage_metadata lists nothing and is refused before the listing is read', async () => {
    const { authoring, calls } = await withEntries(NOT_AN_AUTHOR);
    expect(authoring.registry.getAll()).toEqual([]);
    const refused = await call(authoring, 'list_metadata_items', { type: 'flow', contract: true });
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(calls).toEqual([]);
    // A data-only token and an API key are handed no registry at all (the door's four cells, above).
    expect((await serve(await oauthEnvelope(['data:read'], ADMIN))).carried).toBe(false);
    expect((await serve({ userId: 'u1', principalKind: 'human', systemPermissions: ADMIN })).carried).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The draft writes, and the publish verdict each answers with
// ---------------------------------------------------------------------------

const FLOW_DRAFT = { name: 'lead_intake', label: 'Lead intake', type: 'record_change', nodes: [], edges: [] };

/**
 * An admitted author's injection through the real domain, over `protocol` (the
 * recording double by default). The fixture's user holds `admin_full_access`,
 * which a single-posture resolution anchors as the platform operator; `posture`
 * replaces that rung, as a walled deployment's resolution would not grant it.
 */
async function authorThroughDomain(opts: Parameters<typeof serve>[1] & { posture?: string } = {}) {
  const resolved = await oauthEnvelope(['metadata:write'], ADMIN);
  const ec = opts.posture ? { ...resolved, posture: opts.posture } : resolved;
  const served = await serve(ec, opts);
  return { authoring: served.authoring!, served };
}

describe('save_metadata_draft saves a draft and answers with its publish verdict', () => {
  it('[#47682] the verdict is worded in the language the door answers in, ahead of the envelope\'s placeholder', async () => {
    const ec = await oauthEnvelope(['metadata:write'], ADMIN);
    const served = await serve(ec, { i18n: { getDefaultLocale: () => 'zh-CN' } });
    await call(served.authoring!, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' });
    const judged = served.protocolCalls.find((c: any) => c[0] === 'draftPublishJudgement') as any[];
    expect(judged[1].userTextLocales).toEqual(['zh-CN', 'en-US']);
  });

  it('saves through saveMetaItem as an mcp draft by the token\'s client, and the reply carries the verdict whole and the Studio routes', async () => {
    const { authoring, served } = await authorThroughDomain();
    const saved = await call(authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm', ifMatch: 'v7' });

    expect(saved.isError).toBe(false);
    const save = served.protocolCalls.find((c: any) => c[0] === 'saveMetaItem') as any[];
    expect(save[1]).toEqual({
      type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, packageId: 'com.acme.crm',
      mode: 'draft', surface: 'mcp', client: { id: 'c1' }, writeFace: 'meta-dispatch',
      // The languages the real envelope states (`userTextLocalesOf`).
      parentVersion: 'v7', actor: 'u1', userTextLocales: ['en-US', 'en-US'],
    });
    // The verdict is the protocol's judgement of the STORED draft at the saved address.
    expect(served.protocolCalls.find((c: any) => c[0] === 'draftPublishJudgement')).toEqual(
      ['draftPublishJudgement', { type: 'flow', name: 'lead_intake', packageId: 'com.acme.crm', userTextLocales: ['en-US', 'en-US'] }],
    );
    expect(saved.body).toEqual({
      saved: { type: 'flow', name: 'lead_intake', package: 'com.acme.crm', state: 'draft', version: 'v8' },
      verdict: { publishable: false, refusals: [UNROUTABLE_ISSUE], advisories: [] },
      review: {
        changes: '/studio/com.acme.crm/data?changes=review',
        item: '/studio/com.acme.crm/metadata/flow/lead_intake?review=1',
        note: expect.any(String),
      },
    });
  });

  it('a plural type spelling is folded once: the save, the verdict, the discard and the review route name the canonical singular', async () => {
    const { authoring, served } = await authorThroughDomain();
    const saved = await call(authoring, 'save_metadata_draft', { type: 'flows', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' });
    await call(authoring, 'delete_metadata_draft', { type: 'flows', name: 'lead_intake', package: 'com.acme.crm' });
    const typesSent = served.protocolCalls
      .filter((c: any) => ['saveMetaItem', 'draftPublishJudgement', 'deleteMetaItem'].includes(c[0]))
      .map((c: any) => [c[0], c[1].type]);
    expect(typesSent).toEqual([['saveMetaItem', 'flow'], ['draftPublishJudgement', 'flow'], ['deleteMetaItem', 'flow']]);
    expect(saved.body.saved.type).toBe('flow');
    expect(saved.body.review.item).toBe('/studio/com.acme.crm/metadata/flow/lead_intake?review=1');
  });

  it('a type the caller may not write is refused on the save and the discard before anything is written', async () => {
    const { authoring, served } = await authorThroughDomain();
    for (const type of ['datasource', 'datasources']) {
      const saved = await call(authoring, 'save_metadata_draft', { type, name: 'warehouse', item: { name: 'warehouse' }, package: 'com.acme.crm' });
      expect(saved.body.error, type).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      const discarded = await call(authoring, 'delete_metadata_draft', { type, name: 'warehouse', package: 'com.acme.crm' });
      expect(discarded.body.error, type).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    }
    expect(served.protocolCalls.filter((c: any) => ['saveMetaItem', 'deleteMetaItem', 'draftPublishJudgement'].includes(c[0]))).toEqual([]);

    // The control: a human who holds the type's capability writes it.
    const holder = [...ADMIN, 'manage_platform_settings'];
    const ec = await oauthEnvelope(['metadata:write'], holder);
    const allowed = await serve(ec, { systemPermissions: holder });
    expect((await call(allowed.authoring!, 'save_metadata_draft', { type: 'datasource', name: 'warehouse', item: { name: 'warehouse' }, package: 'com.acme.crm' })).isError).toBe(false);
    expect((await call(allowed.authoring!, 'delete_metadata_draft', { type: 'datasource', name: 'warehouse', package: 'com.acme.crm' })).isError).toBe(false);
    expect(allowed.protocolCalls.filter((c: any) => ['saveMetaItem', 'deleteMetaItem'].includes(c[0])).map((c: any) => [c[0], c[1].type])).toEqual(
      [['saveMetaItem', 'datasource'], ['deleteMetaItem', 'datasource']],
    );
  });

  it('a save of a type the caller may not read lands, and its verdict is withheld rather than read', async () => {
    const { authoring, served } = await authorThroughDomain();
    const saved = await call(authoring, 'save_metadata_draft', { type: 'external_catalog', name: 'warehouse_catalog', item: { name: 'warehouse_catalog' }, package: 'com.acme.crm' });
    expect(saved.isError).toBe(false);
    expect(saved.body.saved).toMatchObject({ type: 'external_catalog', name: 'warehouse_catalog' });
    expect(saved.body.verdict).toBeNull();
    expect(saved.body.verdictWithheld).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(served.protocolCalls.filter((c: any) => c[0] === 'draftPublishJudgement')).toEqual([]);
  });

  it('a save naming no package is refused 400 naming the writable packages, and nothing is written (seat ruling D4)', async () => {
    const store = {
      package: [
        { manifest: { id: 'com.acme.crm' }, writable: true },
        { manifest: { id: 'com.objectstack.platform' }, writable: false },
      ],
    };
    const { authoring, served } = await authorThroughDomain({ store });
    const refused = await call(authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT });

    expect(refused.isError).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(refused.body.error.message).toContain('com.acme.crm');
    expect(refused.body.error.message).not.toContain('com.objectstack.platform');
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
  });

  it('[#40333, ADR-0146 D3 merge question 18] the refusal names the organization customization package only for a type it takes', async () => {
    const ORG = 'com.objectstack.organization-customization';
    const store = {
      package: [
        { manifest: { id: 'com.acme.crm' }, writable: true },
        { manifest: { id: ORG, namespace: 'org_customization' }, writable: true },
      ],
    };
    const { authoring } = await authorThroughDomain({ store });
    const flow = await call(authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT });
    expect(flow.body.error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(flow.body.error.message).toContain('com.acme.crm');
    expect(flow.body.error.message).not.toContain(ORG);

    const position = await call(authoring, 'save_metadata_draft', { type: 'position', name: 'probe_clerk', item: { name: 'probe_clerk', label: 'Probe clerk' } });
    expect(position.body.error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(position.body.error.message).toContain(`Writable packages here: ${ORG}, com.acme.crm.`);
  });

  it('under a walled tenancy posture the save is refused 403 before anything is written', async () => {
    const { authoring, served } = await authorThroughDomain({ tenancy: { posture: 'isolated' }, posture: 'TENANT_ADMIN' });
    const refused = await call(authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' });
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
  });

  it('a verdict that cannot be read after the save landed is said beside the saved draft, never as a refused save', async () => {
    const { protocol, calls } = fakeProtocol();
    protocol.draftPublishJudgement = async () => { throw Object.assign(new Error('No pending draft exists for flow/lead_intake.'), { code: 'NO_DRAFT', status: 404 }); };
    const { authoring } = await authorThroughDomain({ protocol });
    const saved = await call(authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' });
    expect(saved.isError).toBe(false);
    expect(saved.body.saved).toMatchObject({ type: 'flow', name: 'lead_intake', package: 'com.acme.crm' });
    expect(saved.body.verdict).toBeNull();
    expect(saved.body.verdictError).toMatchObject({ code: 'NO_DRAFT', status: 404 });
    expect(calls.filter((c: any) => c[0] === 'saveMetaItem')).toHaveLength(1);
  });

  it('a registry handed no writer writes nothing', async () => {
    const { protocol, calls } = fakeProtocol();
    const registry = createOpenAuthoringRegistry({ admitted: true, userId: 'u1', getProtocol: async () => protocol, readGate: AUTHOR_READ_GATE });
    for (const [toolName, input] of [
      ['save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' }],
      ['delete_metadata_draft', { type: 'flow', name: 'lead_intake' }],
    ] as const) {
      const result = await registry.execute({ toolCallId: 't', toolName, input }, CONTEXT);
      expect(JSON.parse(result.output.value).error, toolName).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    }
    expect(calls).toEqual([]);
  });
});

/**
 * [ADR-0161 K4, guard one; ruled on #37304, Q2 = B] The draft door asks the
 * `/meta` type-level write admission (`metaTypeWriteRefusal`: a
 * `knowledge_source` needs `manage_knowledge_sources` beside
 * `manage_metadata`) with the HUMAN as the caller.
 */
describe('[ADR-0161 K4] a knowledge_source draft needs the human to hold manage_knowledge_sources too', () => {
  const SOURCE = { name: 'faq', label: 'FAQ', adapter: 'memory', source: { kind: 'object', object: 'article', content: ['body'] } };
  const save = (authoring: OpenAuthoringInjection, type = 'knowledge_source') =>
    call(authoring, 'save_metadata_draft', { type, name: 'faq', item: SOURCE, package: 'com.acme.crm' });
  const discard = (authoring: OpenAuthoringInjection, type = 'knowledge_source') =>
    call(authoring, 'delete_metadata_draft', { type, name: 'faq', package: 'com.acme.crm' });

  it('a human holding manage_metadata without it is refused 403 PERMISSION_DENIED on the save and the discard, naming the capability, before anything is written', async () => {
    const { authoring, served } = await authorThroughDomain({ systemPermissions: ['manage_metadata'] });
    for (const type of ['knowledge_source', 'knowledge_sources']) {
      const refused = await save(authoring, type);
      expect(refused.body.error, type).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(refused.body.error.message, type).toBe('Writing knowledge_source metadata requires the `manage_knowledge_sources` capability.');
      const discarded = await discard(authoring, type);
      expect(discarded.body.error, type).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(discarded.body.error.message, type).toContain('`manage_knowledge_sources`');
    }
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem' || c[0] === 'deleteMetaItem')).toEqual([]);
  });

  it("the grant read is the human's: an envelope that carries the capability does not stand in for a human who lacks it", async () => {
    // The request envelope is handed carrying both capabilities; the human's
    // own permission set, read by the door, carries `manage_metadata` only.
    const resolved = await oauthEnvelope(['metadata:write'], ['manage_metadata']);
    const envelope = { ...(resolved as object), systemPermissions: ['manage_metadata', 'manage_knowledge_sources'] };
    const served = await serve(envelope, { systemPermissions: ['manage_metadata'] });
    const refused = await save(served.authoring!);
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, message: expect.stringContaining('manage_knowledge_sources') });
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
  });

  it('CONTROL: a human holding both saves and discards; the same human still saves another type', async () => {
    // A deployment that mounts a knowledge service admitting the source (on one with none, ruled D refuses the save).
    const { authoring, served } = await authorThroughDomain({
      systemPermissions: ['manage_metadata', 'manage_knowledge_sources'],
      knowledge: { admitAuthoredSource: async () => ({ admitted: true }) },
    });
    expect((await save(authoring)).isError).toBe(false);
    expect((await discard(authoring)).body).toEqual({ discarded: { type: 'knowledge_source', name: 'faq', package: 'com.acme.crm' } });
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem').map((c: any) => c[1].type)).toEqual(['knowledge_source']);

    const author = await authorThroughDomain({ systemPermissions: ['manage_metadata'] });
    const flow = await call(author.authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' });
    expect(flow.isError).toBe(false);
  });
});

/**
 * [ADR-0161 K4, guard two] The draft save asks the environment's knowledge
 * service whether the HUMAN may search what the source would index.
 */
describe('[ADR-0161 K4] save_metadata_draft asks the knowledge service to admit a source for the human', () => {
  const SOURCE = { name: 'faq', label: 'FAQ', adapter: 'memory', source: { kind: 'object', object: 'article', content: ['body', 'salary'] } };
  const BOTH = ['manage_metadata', 'manage_knowledge_sources'];
  const REFUSAL = {
    admitted: false, status: 403, code: 'PERMISSION_DENIED',
    message: "The knowledge source 'faq' was not saved: you may not query field 'salary' of object 'article'.",
  };
  const save = (authoring: OpenAuthoringInjection, type = 'knowledge_source', item: unknown = SOURCE) =>
    call(authoring, 'save_metadata_draft', { type, name: 'faq', item, package: 'com.acme.crm' });

  it('a source the human may not search is refused 403 PERMISSION_DENIED with the gate\'s sentence, before anything is written', async () => {
    const admitAuthoredSource = vi.fn(async () => REFUSAL);
    const { authoring, served } = await authorThroughDomain({ systemPermissions: BOTH, knowledge: { admitAuthoredSource } });
    const refused = await save(authoring);
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, message: REFUSAL.message });
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
    // Judged for the admitted human: their id and grants, never a system identity.
    const [item, caller] = admitAuthoredSource.mock.calls[0] as unknown as [unknown, any];
    expect(item).toEqual(SOURCE);
    expect(caller).toMatchObject({ userId: 'u1', isSystem: false, systemPermissions: BOTH });
  });

  it('[ADR-0161 K4] a source refused 400 VALIDATION_ERROR keeps its code and status, and nothing is written', async () => {
    const message = "The knowledge source 'faq' was not saved: it names no adapter, and 2 adapters are registered (a, b) with none the deployment's store.";
    const admitAuthoredSource = vi.fn(async () => ({ admitted: false, status: 400, code: 'VALIDATION_ERROR', message }));
    const { authoring, served } = await authorThroughDomain({ systemPermissions: BOTH, knowledge: { admitAuthoredSource } });
    const refused = await save(authoring);
    expect(refused.body.error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400, message });
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
  });

  it('fails closed: a verdict that throws is 503 SERVICE_UNAVAILABLE, and nothing is written', async () => {
    const knowledge = { admitAuthoredSource: async () => { throw new Error('registry unavailable'); } };
    const { authoring, served } = await authorThroughDomain({ systemPermissions: BOTH, knowledge });
    const refused = await save(authoring);
    expect(refused.body.error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
  });

  it('fails closed: a knowledge service that is registered and cannot be resolved is 503 SERVICE_UNAVAILABLE, and nothing is written', async () => {
    const { authoring, served } = await authorThroughDomain({
      systemPermissions: BOTH,
      knowledgeFault: new Error('knowledge factory: datasource unreachable'),
    });
    const refused = await save(authoring);
    expect(refused.body.error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(refused.body.error.message).toContain('the knowledge service could not be resolved');
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
  });

  /**
   * Ruled D: on a deployment that registers no knowledge service, nothing
   * loads, indexes or searches a source, and nothing mounts the service while
   * the server runs. So the human's draft save is refused, naming the reason
   * and the remedy, instead of being kept and never served.
   */
  it('no knowledge service registered: the draft save is refused 503 SERVICE_UNAVAILABLE with the remedy, and nothing is written', async () => {
    const none = await authorThroughDomain({ systemPermissions: BOTH });
    const refused = await save(none.authoring);
    expect(refused.isError).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(refused.body.error.message).toMatch(/^The knowledge source 'faq' was not saved: this deployment runs no knowledge service/);
    expect(refused.body.error.message).toMatch(/requires: \['knowledge'\].*restart the server.*then save the source again/);
    expect(none.served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
    // Another type saves as before on the same deployment.
    expect((await call(none.authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' })).isError).toBe(false);
  });

  /**
   * [ADR-0161 K8, the dated note on item 12: ◆ an author's save, point 4] A
   * service the runtime composed and this boot read as not enabled holds its
   * sources: the draft save is refused with the service's own sentence,
   * naming the missing half and its remedy, and nothing is written.
   */
  it('a knowledge service held for want of an embedder: the draft save is refused 503 SERVICE_UNAVAILABLE naming the remedy, and nothing is written', async () => {
    const knowledge = new KnowledgeService({ enabledByConfiguration: true });
    knowledge.settleEnablement({ embedder: 'no embedder provider is saved' });
    const { authoring, served } = await authorThroughDomain({ systemPermissions: BOTH, knowledge });
    const refused = await save(authoring);
    expect(refused.isError).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(refused.body.error.message).toMatch(
      /^The knowledge source "faq" was not saved: the knowledge service is not enabled on this deployment: no embedder is configured \(no embedder provider is saved\)\./,
    );
    expect(refused.body.error.message).toContain('To have it served, save an embedder provider, restart, then save the source. Nothing was written.');
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
  });

  it('CONTROL: an admitted source is saved; another type is never asked about; a registered knowledge service that is not the platform\'s judges nothing', async () => {
    const admitAuthoredSource = vi.fn(async () => ({ admitted: true }));
    const { authoring, served } = await authorThroughDomain({ systemPermissions: BOTH, knowledge: { admitAuthoredSource } });
    expect((await save(authoring)).isError).toBe(false);
    expect((await call(authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' })).isError).toBe(false);
    expect(admitAuthoredSource).toHaveBeenCalledTimes(1);
    expect(served.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem').map((c: any) => c[1].type)).toEqual(['knowledge_source', 'flow']);

    const hostMounted = await authorThroughDomain({ systemPermissions: BOTH, knowledge: { search: async () => [] } });
    expect((await save(hostMounted.authoring)).isError).toBe(false);
  });
});

/** [#34774] `clientSpecVersion` on the save (#34659 ruling D4 = A). */
describe('[#34774] save_metadata_draft judges the client\'s declared spec version', () => {
  const SERVER = (createRequire(import.meta.url)('@objectstack/spec/package.json') as { version: string }).version;
  // Parsed with the SemVer 2.0.0 grammar the door itself judges with, never a
  // `split('.')`: on a prerelease line (`19.0.0-next.0`) the third dot-field is
  // `0-next`, and a patch read from it is NaN. The prerelease is DROPPED from
  // every version built below: each case is about major and minor, and a plain
  // release triple is the one shape every case means. The prerelease itself is
  // exercised by its own case, declared verbatim.
  const parsed = SEMVER_2_0_0_VERSION_PATTERN.exec(SERVER);
  if (!parsed) throw new Error(`@objectstack/spec resolves to ${SERVER}, which is not a SemVer 2.0.0 version`);
  const [major, minor, patch] = parsed.slice(1, 4).map(Number);
  const SAVE = { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' };
  const writes = (calls: unknown[]) => calls.filter((c: any) => ['saveMetaItem', 'draftPublishJudgement'].includes(c[0]));
  const save = async (clientSpecVersion?: unknown) => {
    const { authoring, served } = await authorThroughDomain();
    const input = clientSpecVersion === undefined ? SAVE : { ...SAVE, clientSpecVersion };
    const result = await authoring.registry.execute({ toolCallId: 't', toolName: 'save_metadata_draft', input }, CONTEXT);
    return { result, body: JSON.parse(result.output.value), writes: writes(served.protocolCalls), tool: authoring.registry.getAll().find((t) => t.name === 'save_metadata_draft') as any };
  };

  it('is an optional input; a save without it, or with the same major and minor, answers byte for byte as before', async () => {
    const without = await save();
    expect(without.tool.parameters.properties.clientSpecVersion).toMatchObject({ type: 'string' });
    expect(without.tool.parameters.required).toEqual(['type', 'name', 'item']);
    expect(Object.keys(without.body)).toEqual(['saved', 'verdict', 'review']);
    const same = await save(`${major}.${minor}.${patch + 1}`);
    expect(same.result.output.value).toBe(without.result.output.value);
    expect(same.writes).toEqual(without.writes);
  });

  it('a prerelease of the same major and minor saves as before, and so does the server\'s own version verbatim', async () => {
    const without = await save();
    for (const declared of [SERVER, `${major}.${minor}.0-next.0`]) {
      const { result, writes: written } = await save(declared);
      expect(result.isError, declared).toBeUndefined();
      expect(result.output.value, declared).toBe(without.result.output.value);
      expect(written, declared).toEqual(without.writes);
    }
  });

  it('done when: a client declaring the previous major is refused with the command to run, and nothing is written', async () => {
    for (const declared of [`${major - 1}.${minor}.0`, `${major + 1}.0.0`]) {
      const { body, writes: written } = await save(declared);
      expect(body.error, declared).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(body.error.message, declared).toContain(`npm i -D @objectstack/spec@${SERVER}`);
      expect(body.error.message, declared).toContain(declared);
      expect(written, declared).toEqual([]);
    }
  });

  it('another minor is saved as usual, with an advisory naming both versions', async () => {
    const declared = `${major}.${minor + 1}.0`;
    const { result, body, writes: written } = await save(declared);
    expect(result.isError).toBeUndefined();
    expect(body.verdict).toMatchObject({ publishable: false });
    expect(body.specVersionAdvisory).toContain(declared);
    expect(body.specVersionAdvisory).toContain(`npm i -D @objectstack/spec@${SERVER}`);
    expect(written.map((c: any) => c[0])).toEqual(['saveMetaItem', 'draftPublishJudgement']);
  });

  it('a value that is not a SemVer version is refused as an input error naming the form, before anything is written', async () => {
    for (const declared of ['18', 'v18.6.0', '18.6', 18, '']) {
      const { body, writes: written } = await save(declared);
      expect(body.error, String(declared)).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
      expect(body.error.message, String(declared)).toContain('SemVer');
      expect(written, String(declared)).toEqual([]);
    }
  });

  it('the parameter description and the SemVer refusal give this server\'s own version as the example, never a literal that ages into another major', async () => {
    const { body, tool } = await save('18');
    const description: string = tool.parameters.properties.clientSpecVersion.description;
    for (const [where, text] of [['description', description], ['refusal', body.error.message as string]] as const) {
      expect(text, where).toContain(`e.g. ${SERVER}`);
      expect(text, where).not.toContain('18.6.0');
    }
  });
});

describe('delete_metadata_draft discards a pending draft only', () => {
  it('deletes the draft state, at the package named, attributed to the human', async () => {
    const { authoring, served } = await authorThroughDomain();
    const discarded = await call(authoring, 'delete_metadata_draft', { type: 'flow', name: 'lead_intake', package: 'com.acme.crm' });
    expect(discarded.body).toEqual({ discarded: { type: 'flow', name: 'lead_intake', package: 'com.acme.crm' } });
    expect(served.protocolCalls.filter((c: any) => c[0] === 'deleteMetaItem')).toEqual(
      [['deleteMetaItem', { type: 'flow', name: 'lead_intake', state: 'draft', packageId: 'com.acme.crm', actor: 'u1' }]],
    );
  });

  it('under a walled tenancy posture the discard is refused 403 before anything is deleted', async () => {
    const { authoring, served } = await authorThroughDomain({ tenancy: { posture: 'isolated' }, posture: 'TENANT_ADMIN' });
    const refused = await call(authoring, 'delete_metadata_draft', { type: 'flow', name: 'lead_intake' });
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(served.protocolCalls.filter((c: any) => c[0] === 'deleteMetaItem')).toEqual([]);
  });
});

describe('list_drafts answers each draft with its publish verdict, told where the item gate admits the draft read', () => {
  it('a draft the human may read carries its verdict; one the item gate refuses them is listed with the verdict withheld', async () => {
    const store = {
      dashboard: [{ name: 'finance_board', label: 'Finance', requiredPermissions: ['finance.access'], widgets: [] }],
    };
    const { protocol, calls } = fakeProtocol(store);
    protocol.listDrafts = async () => ({
      drafts: [
        { type: 'flow', name: 'lead_intake', label: 'Lead intake', packageId: 'com.acme.crm', updatedAt: null, updatedBy: null },
        { type: 'dashboard', name: 'finance_board', label: 'Finance', packageId: 'com.acme.crm', updatedAt: null, updatedBy: null },
        { type: 'datasource', name: 'warehouse', label: 'Warehouse', packageId: 'com.acme.crm', updatedAt: null, updatedBy: null },
      ],
    } as any);
    const { authoring } = await authorThroughDomain({ protocol });
    const listed = await call(authoring, 'list_drafts', {});

    expect(listed.body.count).toBe(3);
    const [flow, dashboard, typeRefused] = listed.body.drafts;
    // A type the caller may not read: its body is not read and no verdict is told.
    expect(typeRefused).toMatchObject({ type: 'datasource', name: 'warehouse', verdict: null, verdictWithheld: { code: 'PERMISSION_DENIED', status: 403 } });
    expect(calls.some((c: any) => c[1]?.type === 'datasource')).toBe(false);
    // The list stays ungated, as /meta/_drafts: both drafts are listed.
    expect(flow).toMatchObject({ type: 'flow', name: 'lead_intake', verdict: { publishable: false, refusals: [UNROUTABLE_ISSUE] } });
    expect(dashboard).toMatchObject({ type: 'dashboard', name: 'finance_board', verdict: null, verdictWithheld: { code: 'PERMISSION_DENIED', status: 403 } });
  });
});

// ---------------------------------------------------------------------------
// Done when: the app-crm shape, end to end, on the real metadata protocol
// ---------------------------------------------------------------------------

/**
 * The card's done-when on the `examples/app-crm` shape (its `com.example.crm`
 * code package and its `crm_opportunity` object, declared here: this
 * package's tests read nothing outside it). A booted code package is
 * read-only, so the author saves into a Studio-created base beside it,
 * `com.example.crm_studio`, the writable package the D4 refusal would name. The metadata protocol is the real one over a
 * real SQL store, the envelope is the real identity door's for an OAuth token
 * with `metadata:write` alone, and the door is the real `/mcp` domain: the
 * reply's finding is the publish gate's own, not a fixture's.
 */
describe('done when: an OAuth author saves an app-crm flow draft with no routable trigger and gets that finding in the same reply', () => {
  let cleanup: Array<() => void> = [];
  afterEach(() => {
    for (const c of cleanup.reverse()) c();
    cleanup = [];
  });

  async function realProtocol(services?: Map<string, unknown>) {
    const dir = mkdtempSync(join(tmpdir(), 'os-34766-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    const platform = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject] as any[];
    await driver.initObjects(platform);
    const engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const o of platform) engine.registry.registerObject(o, '@objectstack/platform-objects');
    engine.registry.registerObject({
      name: 'crm_opportunity',
      label: 'Opportunity',
      sharingModel: 'private',
      fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'currency', label: 'Amount' } },
    } as any, 'com.example.crm');
    engine.registry.installPackage({ id: 'com.example.crm', name: 'CRM', version: '1.0.0', type: 'app', scope: 'project' } as any, 'code' as never);
    engine.registry.installPackage({ id: STUDIO_BASE, name: 'CRM Studio', version: '1.0.0', type: 'app' } as any, 'authored');
    cleanup.push(() => { void engine.destroy(); });
    return new ObjectStackProtocolImplementation(engine as any, services && (() => services as Map<string, any>)) as unknown as OpenAuthoringProtocol;
  }

  const STUDIO_BASE = 'com.example.crm_studio';

  /** A record-triggered flow on the opportunity whose start node names no trigger. */
  const unroutable = {
    name: 'crm_opportunity_followup',
    label: 'Opportunity follow-up',
    type: 'record_change',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'crm_opportunity' } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  };

  it('the save answers flow-trigger-unroutable with its rule id, path and hint, and list_drafts lists the draft with the same verdict', async () => {
    const protocol = await realProtocol();
    const { authoring } = await authorThroughDomain({ protocol });
    expect(authoring.registry.getAll().map((t) => t.name)).toEqual([...OPEN_AUTHORING_READ_TOOL_NAMES, ...OPEN_AUTHORING_WRITE_TOOL_NAMES]);

    // Seat ruling D4: a save naming no package is refused, naming the packages the
    // protocol's own writability verdict admits (the base among them).
    const unnamed = await call(authoring, 'save_metadata_draft', { type: 'flow', name: 'crm_opportunity_followup', item: unroutable });
    expect(unnamed.body.error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(unnamed.body.error.message).toContain(STUDIO_BASE);
    expect((await call(authoring, 'list_drafts', {})).body.drafts).toEqual([]);

    const saved = await call(authoring, 'save_metadata_draft', {
      type: 'flow', name: 'crm_opportunity_followup', item: unroutable, package: STUDIO_BASE,
    });
    expect(saved.isError, JSON.stringify(saved.body)).toBe(false);
    expect(saved.body.saved).toMatchObject({ type: 'flow', name: 'crm_opportunity_followup', package: STUDIO_BASE, state: 'draft' });
    const finding = saved.body.verdict.refusals.find((issue: any) => issue.rule === 'flow-trigger-unroutable');
    expect(finding, JSON.stringify(saved.body.verdict)).toBeDefined();
    expect(finding.path).toBe('flows[0].nodes[0].config.triggerType');
    expect(typeof finding.hint === 'string' && finding.hint.length > 0).toBe(true);
    expect(saved.body.verdict.publishable).toBe(false);
    expect(saved.body.review.changes).toBe(`/studio/${STUDIO_BASE}/data?changes=review`);

    // The Studio Changes source: the package's pending drafts.
    const listed = await call(authoring, 'list_drafts', { package: STUDIO_BASE });
    expect(listed.body.drafts.map((d: any) => [d.type, d.name, d.packageId])).toEqual([['flow', 'crm_opportunity_followup', STUDIO_BASE]]);
    expect(listed.body.drafts[0].verdict).toEqual(saved.body.verdict);

    // Discarded, it leaves the list; there was no active item to touch.
    expect((await call(authoring, 'delete_metadata_draft', { type: 'flow', name: 'crm_opportunity_followup', package: STUDIO_BASE })).isError).toBe(false);
    expect((await call(authoring, 'list_drafts', { package: STUDIO_BASE })).body.drafts).toEqual([]);
  });

  it('list_drafts collects a package\'s publish closure once for all its drafts, and each verdict equals the draft judged alone', async () => {
    const protocol = await realProtocol();
    const { authoring } = await authorThroughDomain({ protocol });
    const routed = structuredClone(unroutable);
    (routed.nodes[0]!.config as Record<string, unknown>).triggerType = 'record-after-create';
    const names = ['crm_opportunity_followup', 'crm_opportunity_followup_b', 'crm_opportunity_followup_c'];
    for (const [i, name] of names.entries()) {
      const item = { ...(i === 1 ? routed : unroutable), name };
      expect((await call(authoring, 'save_metadata_draft', { type: 'flow', name, item, package: STUDIO_BASE })).isError).toBe(false);
    }

    const collect = vi.spyOn(protocol as any, 'collectBatchPendingDeclarations');
    const listed = await call(authoring, 'list_drafts', { package: STUDIO_BASE });
    expect(listed.body.count).toBe(3);
    // [#39001] The strict draft reads (for the verdict each folds into its own
    // `_diagnostics`) and the door's judgements share one collection per package.
    expect(collect).toHaveBeenCalledTimes(1);

    // Each draft judged alone, one closure collection per call: the same verdict.
    collect.mockClear();
    for (const entry of listed.body.drafts) {
      const alone = await protocol.draftPublishJudgement!({ type: 'flow', name: entry.name, packageId: STUDIO_BASE });
      expect(entry.verdict, entry.name).toEqual({ publishable: alone.refusals.length === 0, refusals: alone.refusals, advisories: alone.advisories });
    }
    expect(collect).toHaveBeenCalledTimes(3);
    const unroutableOf = (d: any) => d.verdict.refusals.some((issue: any) => issue.rule === 'flow-trigger-unroutable');
    expect(listed.body.drafts.map((d: any) => [d.name, unroutableOf(d)]).sort())
      .toEqual([[names[0], true], [names[1], false], [names[2], true]]);
  });

  it('a save the schema refuses answers its structured findings beside the headline, and writes nothing', async () => {
    const protocol = await realProtocol();
    const { authoring } = await authorThroughDomain({ protocol });
    const refused = await call(authoring, 'save_metadata_draft', {
      type: 'flow', name: 'crm_opportunity_followup', item: { ...unroutable, bogus_key: 1 }, package: STUDIO_BASE,
    });
    expect(refused.isError).toBe(true);
    expect(refused.body.error).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
    // The message is the face's headline; the finding that names the key is in `issues`.
    expect(refused.body.error.message).not.toContain('bogus_key');
    expect(JSON.stringify(refused.body.error.issues)).toContain('bogus_key');
    expect((await call(authoring, 'list_drafts', {})).body.drafts).toEqual([]);
  });

  it('[#35761] the flow contract is the /meta/types entry: its required keys are getMetadataTypeSchema(\'flow\')\'s, with the create seed', async () => {
    // The type registry the metadata plugin sets at boot: `flow` is live with no flow item stored.
    const metadata = new MetadataManager({} as never);
    metadata.setTypeRegistry(DEFAULT_METADATA_TYPE_REGISTRY);
    const protocol = await realProtocol(new Map([['metadata', metadata]]));
    const { authoring } = await authorThroughDomain({ protocol });
    const read = await call(authoring, 'list_metadata_items', { type: 'flow', contract: true });
    expect(read.body.count, JSON.stringify(read.body)).toBe(0);
    const { contract } = read.body;
    const entry = (await protocol.getMetaTypes!()).entries!.find((e) => e.type === 'flow') as any;
    // The lean form projects the served schema: its top-level keys and required list, and the full schema one drill away.
    expect(contract.form).toBe('lean');
    expect(Object.keys(contract.schema.properties)).toEqual(Object.keys(entry.schema.properties));
    expect(contract.schema.required).toEqual(entry.schema.required);
    const reference = z.toJSONSchema(getMetadataTypeSchema('flow')!, { unrepresentable: 'any' }) as { required?: string[] };
    expect([...contract.schema.required].sort()).toEqual([...reference.required!].sort());
    expect(contract.createSeed).toEqual(getMetadataCreateSeed('flow'));
    const whole = await call(authoring, 'list_metadata_items', { type: 'flow', contract: true, contractPath: '' });
    expect(whole.body.contract).toEqual({ form: 'full', path: '', schema: entry.schema });
  });

  /** A protocol whose type listing is the one the metadata plugin sets at boot. */
  async function servedTypes() {
    const metadata = new MetadataManager({} as never);
    metadata.setTypeRegistry(DEFAULT_METADATA_TYPE_REGISTRY);
    const protocol = await realProtocol(new Map([['metadata', metadata]]));
    const { authoring } = await authorThroughDomain({ protocol });
    const entries = (await protocol.getMetaTypes!()).entries! as any[];
    return { authoring, served: (type: string) => entries.find((e) => e.type === type).schema };
  }

  it('[#35761] the lean contract of the largest skill-table types fits under the reply cap, and names every top-level key', async () => {
    const { authoring, served } = await servedTypes();
    for (const type of ['object', 'view', 'page', 'app']) {
      const { contract } = (await call(authoring, 'list_metadata_items', { type, contract: true })).body;
      expect(contract.form, type).toBe('lean');
      expect(contractReplyBytes(contract), type).toBeLessThanOrEqual(CONTRACT_REPLY_BYTE_CAP);
      // The full served schema is what would not fit.
      expect(contractReplyBytes({ schema: served(type) }), type).toBeGreaterThan(CONTRACT_REPLY_BYTE_CAP);
      const full = served(type);
      expect(Object.keys(contract.schema.properties ?? {}), type).toEqual(Object.keys(full.properties ?? {}));
      expect((contract.schema.anyOf ?? []).length, type).toBe((full.anyOf ?? []).length);
    }
  });

  it('the lean contract shows a defaulted key\'s default: a validation rule\'s events, priority and severity stay required and carry it; message carries none', async () => {
    const { authoring, served } = await servedTypes();
    // The rule schema sits behind `$ref`s off `validations.items`; follow them in the served schema.
    const object = served('object');
    let pointer = '';
    let node = object.properties.validations.items;
    while (typeof node.$ref === 'string') {
      pointer = node.$ref.slice(1);
      node = pointer.split('/').slice(1).reduce((at: any, k: string) => at[k], object);
    }
    const arms = node.oneOf as any[];
    expect(arms.length).toBeGreaterThan(1);
    const rule = (await call(authoring, 'list_metadata_items', { type: 'object', contract: true, contractPath: pointer })).body.contract;
    expect(rule.form).toBe('lean');
    expect(contractReplyBytes(rule)).toBeLessThanOrEqual(CONTRACT_REPLY_BYTE_CAP);
    const leanArms = rule.schema.oneOf as any[];
    expect(leanArms).toHaveLength(arms.length);
    leanArms.forEach((arm, i) => {
      // Still listed under `required` (the served list passes through unchanged), now with the default beside it.
      expect(arm.required, `arm ${i}`).toEqual(arms[i].required);
      expect(arm.required, `arm ${i}`).toEqual(expect.arrayContaining(['events', 'priority', 'severity', 'message']));
      expect(arm.properties.events.default, `arm ${i}`).toEqual(['insert', 'update']);
      expect(arm.properties.priority.default, `arm ${i}`).toBe(100);
      expect(arm.properties.severity.default, `arm ${i}`).toBe('error');
      // Control: a required key with no default reads as before, one the author must write.
      expect(arm.properties.message, `arm ${i}`).not.toHaveProperty('default');
      expect(arm.properties.message.type, `arm ${i}`).toBe('string');
    });
  });

  it('every served type\'s lean contract carries each top-level default as served and still fits under the reply cap with its descriptions', async () => {
    const { authoring, served } = await servedTypes();
    let defaulted = 0;
    for (const { type } of DEFAULT_METADATA_TYPE_REGISTRY) {
      const { contract } = (await call(authoring, 'list_metadata_items', { type, contract: true })).body;
      if (!contract?.schema) continue;
      expect(contractReplyBytes(contract), type).toBeLessThanOrEqual(CONTRACT_REPLY_BYTE_CAP);
      // The richest lean level still fits: no type was pushed down to a cut form by the defaults.
      expect(contract.truncated, type).toBeUndefined();
      for (const [key, property] of Object.entries<any>(served(type).properties ?? {})) {
        if (property?.default === undefined) continue;
        defaulted += 1;
        expect(contract.schema.properties[key].default, `${type}.${key}`).toEqual(property.default);
      }
    }
    expect(defaulted).toBeGreaterThan(0);
  });

  it('[#35879] the lean contract lists no key the platform stamps: not on object, not in its field entry, not in a view arm', async () => {
    // "Write only keys these show" reads this key set as the offer, and the
    // ADR-0010 envelope is the platform's to write. The control: the type's
    // own Zod shape still declares the envelope, so the absence is the served
    // schema's, not a shape that lost the keys.
    const stamped = Object.keys(MetadataProtectionFields);
    const declared = z.toJSONSchema(getMetadataTypeSchema('object')!, { unrepresentable: 'any' }) as { properties: Record<string, unknown> };
    expect(Object.keys(declared.properties)).toEqual(expect.arrayContaining(stamped));
    const { authoring } = await servedTypes();
    const object = (await call(authoring, 'list_metadata_items', { type: 'object', contract: true })).body.contract;
    expect(object.form).toBe('lean');
    expect(Object.keys(object.schema.properties)).toEqual(expect.arrayContaining(['name', 'label', 'fields']));
    expect(Object.keys(object.schema.properties).filter((k) => stamped.includes(k))).toEqual([]);
    const field = (await call(authoring, 'list_metadata_items', { type: 'object', contract: true, contractPath: '/properties/fields/additionalProperties' })).body.contract;
    expect(Object.keys(field.schema.properties)).toContain('type');
    expect(Object.keys(field.schema.properties).filter((k) => stamped.includes(k))).toEqual([]);
    const view = (await call(authoring, 'list_metadata_items', { type: 'view', contract: true })).body.contract;
    const arms = (view.schema.anyOf ?? []) as Array<{ properties?: Record<string, unknown> }>;
    expect(arms.length).toBeGreaterThan(0);
    expect(JSON.stringify(view.schema)).not.toMatch(/"_(lock|lockReason|lockSource|lockDocsUrl|provenance|packageId|packageVersion)"/);
  });

  it('[#35761] contractPath drills the served object schema under the cap; a key that fits answers whole; a missing path is refused naming the keys', async () => {
    const { authoring, served } = await servedTypes();
    const object = served('object');
    const fields = (await call(authoring, 'list_metadata_items', { type: 'object', contract: true, contractPath: '/properties/fields' })).body.contract;
    expect(contractReplyBytes(fields)).toBeLessThanOrEqual(CONTRACT_REPLY_BYTE_CAP);
    expect(fields).toMatchObject({ form: 'lean', path: '/properties/fields', truncated: true });
    // Its drill pointer is the next contractPath, and resolves in the same served schema.
    const next = fields.schema.additionalProperties.drill;
    expect(next).toBe('/properties/fields/additionalProperties');
    const field = (await call(authoring, 'list_metadata_items', { type: 'object', contract: true, contractPath: next })).body.contract;
    expect(contractReplyBytes(field)).toBeLessThanOrEqual(CONTRACT_REPLY_BYTE_CAP);
    expect(Object.keys(field.schema.properties)).toEqual(Object.keys(object.properties.fields.additionalProperties.properties));

    const label = (await call(authoring, 'list_metadata_items', { type: 'object', contract: true, contractPath: '/properties/label' })).body.contract;
    expect(label).toEqual({ form: 'full', path: '/properties/label', schema: object.properties.label });

    const missing = await call(authoring, 'list_metadata_items', { type: 'object', contract: true, contractPath: '/properties/no_such_key' });
    expect(missing.body.error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(missing.body.error.message).toContain('/properties/no_such_key');
    expect(missing.body.error.message).toContain('fields');
    expect(missing.body.contract).toBeUndefined();
  });

  it('[ADR-0161 K4, K5] the knowledge_source contract serves the content rule and no create seed; a source with one object and one content field saves, a wildcard or a retired key is refused', async () => {
    const metadata = new MetadataManager({} as never);
    metadata.setTypeRegistry(DEFAULT_METADATA_TYPE_REGISTRY);
    const protocol = await realProtocol(new Map([['metadata', metadata]]));
    // A deployment that mounts a knowledge service admitting the source (on one with none, ruled D refuses the save).
    const { authoring } = await authorThroughDomain({
      protocol,
      systemPermissions: ['manage_metadata', 'manage_knowledge_sources'],
      knowledge: { admitAuthoredSource: async () => ({ admitted: true }) },
    });
    const entry = (await protocol.getMetaTypes!()).entries!.find((e) => e.type === 'knowledge_source') as any;

    const { contract } = (await call(authoring, 'list_metadata_items', { type: 'knowledge_source', contract: true })).body;
    expect(contract.form).toBe('lean');
    // No seed is served: the type stays unseeded until the Studio form builds `source` (metadata-create-seeds.test.ts).
    expect(getMetadataCreateSeed('knowledge_source')).toBeUndefined();
    expect(contract).not.toHaveProperty('createSeed');
    expect(Object.keys(contract.schema.properties)).toEqual(Object.keys(entry.schema.properties));

    // The content rule, as the served schema states it: a non-empty list, no empty name, no `'*'` member.
    const contentPath = '/properties/source/properties/content';
    const content = (await call(authoring, 'list_metadata_items', { type: 'knowledge_source', contract: true, contractPath: contentPath })).body.contract;
    expect(content).toMatchObject({ form: 'full', path: contentPath });
    expect(content.schema).toEqual(entry.schema.properties.source.properties.content);
    expect(content.schema.minItems).toBe(1);
    expect(content.schema.items).toMatchObject({ minLength: 1 });
    expect(new RegExp(content.schema.items.pattern).test('*')).toBe(false);
    expect(new RegExp(content.schema.items.pattern).test('body')).toBe(true);

    // A tombstone is not served: the served schema publishes what an author MAY write (`{ not: {} }` is
    // dropped). Its prescription reaches the author through the save, below.
    expect(entry.schema.properties.id).toBeUndefined();
    expect(entry.schema.properties.source.properties.contentFields).toBeUndefined();

    // A source with one object and one content field saves as a draft; with a wildcard it is refused and nothing is written.
    const item = { name: 'crm_opportunity_notes', label: 'Opportunity notes', source: { kind: 'object', object: 'crm_opportunity', content: ['name'] } };
    const saved = await call(authoring, 'save_metadata_draft', { type: 'knowledge_source', name: item.name, item, package: STUDIO_BASE });
    expect(saved.isError, JSON.stringify(saved.body)).toBe(false);
    expect(saved.body.saved).toMatchObject({ type: 'knowledge_source', name: 'crm_opportunity_notes', package: STUDIO_BASE, state: 'draft' });

    const wildcard = { ...item, name: 'crm_opportunity_all', source: { ...item.source, content: ['*'] } };
    const refused = await call(authoring, 'save_metadata_draft', { type: 'knowledge_source', name: wildcard.name, item: wildcard, package: STUDIO_BASE });
    expect(refused.body.error).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
    expect(JSON.stringify(refused.body.error.issues)).toContain('content');

    // A retired key is refused with its tombstone's prescription, as the describe reads.
    for (const [retired, replacement] of [
      [{ ...item, name: 'crm_opportunity_id', id: 'crm_opportunity_id' }, '`name`'],
      [{ ...item, name: 'crm_opportunity_cf', source: { ...item.source, contentFields: ['name'] } }, '`content`'],
    ] as const) {
      const tomb = await call(authoring, 'save_metadata_draft', { type: 'knowledge_source', name: retired.name, item: retired, package: STUDIO_BASE });
      expect(tomb.body.error, replacement).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
      expect(JSON.stringify(tomb.body.error.issues), replacement).toContain(`use ${replacement}`);
    }
    expect((await call(authoring, 'list_drafts', { package: STUDIO_BASE })).body.drafts.map((d: any) => d.name)).toEqual(['crm_opportunity_notes']);
  });

  it('an inherited member\'s name as `type` is refused 400 as an unknown type and writes nothing', async () => {
    const protocol = await realProtocol();
    const { authoring } = await authorThroughDomain({ protocol });
    // [#40481] The discard answers an inherited member's name as it answers an
    // unknown word: `fieldz` at the same tool is the control.
    const control = await call(authoring, 'delete_metadata_draft', { type: 'fieldz', name: 'crm_opportunity_followup', package: STUDIO_BASE });
    for (const type of ['constructor', 'toString']) {
      // [#35120] Refused as any unknown type is, and not written.
      const saved = await call(authoring, 'save_metadata_draft', { type, name: 'crm_opportunity_followup', item: unroutable, package: STUDIO_BASE });
      expect(saved.isError, `${type}: ${JSON.stringify(saved.body)}`).toBe(true);
      expect(saved.body.error, type).toMatchObject({ code: 'INVALID_REQUEST', status: 400 });
      expect(saved.body.saved, type).toBeUndefined();
      const discarded = await call(authoring, 'delete_metadata_draft', { type, name: 'crm_opportunity_followup', package: STUDIO_BASE });
      expect(JSON.parse(JSON.stringify(discarded).split(type).join('TYPE')), type)
        .toEqual(JSON.parse(JSON.stringify(control).split('fieldz').join('TYPE')));
    }
    expect((await call(authoring, 'list_drafts', {})).body.drafts).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// [#37944] The in-process entry: the same tools, as the signed-in person
// ---------------------------------------------------------------------------

/**
 * One host kernel serving the door's services, as `dispatchAction`'s pins
 * build one: the recording protocol, the human's grant engine, the security
 * service, and `tenancy` / `kernel-resolver` when given. `scopes` records the
 * environment each scoped lookup was asked under.
 */
function inProcessHost(opts: {
  systemPermissions?: string[]; protocol?: OpenAuthoringProtocol; tenancy?: { posture: string };
  qlThrows?: boolean; resolveKernel?: (ctx: any) => unknown;
} = {}) {
  const { ql, reads } = userQl(opts.systemPermissions ?? ADMIN);
  const fake = fakeProtocol();
  const protocol = opts.protocol ?? fake.protocol;
  const security = { resolvePermissionSetNames: async (ctx: any) => (Array.isArray(ctx?.permissions) ? ctx.permissions : []) };
  const warnings: unknown[][] = [];
  const services: Record<string, unknown> = {
    protocol,
    security,
    ...(opts.tenancy ? { tenancy: opts.tenancy } : {}),
    ...(opts.resolveKernel ? { 'kernel-resolver': { resolveKernel: opts.resolveKernel } } : {}),
    logger: { warn: (...args: unknown[]) => { warnings.push(args); }, debug: () => {}, info: () => {}, error: () => {} },
  };
  const resolve = (name: string): any => {
    if (name === 'objectql') {
      if (opts.qlThrows) throw new Error('engine lookup failed');
      return ql;
    }
    return services[name] ?? null;
  };
  const scopes: string[] = [];
  const kernel: any = {
    getService: resolve,
    getServiceAsync: async (name: string, scopeId?: string) => {
      if (scopeId !== undefined) scopes.push(scopeId);
      return resolve(name);
    },
    context: { getService: resolve },
  };
  return { kernel, grantReads: reads, protocolCalls: fake.calls, scopes, warnings };
}

/** A signed-in person's session envelope, as a host's session door resolves it: no OAuth grant. */
const SESSION_EC = { userId: 'u1', isSystem: false, roles: [], permissions: [], systemPermissions: [] } as any;

async function inProcessCall(authoring: { execute: (call: any) => Promise<any> }, toolName: string, input: unknown) {
  const result = await authoring.execute({ toolCallId: `t-${toolName}`, toolName, input });
  return { isError: result.isError === true, body: JSON.parse(result.output.value) };
}

describe('[#37944] createInProcessAuthoringRegistry serves the MCP door\'s tools in process, as the signed-in person', () => {
  it('is the runtime package\'s public entry', async () => {
    const runtime = await import('../index.js');
    expect(runtime.createInProcessAuthoringRegistry).toBe(createInProcessAuthoringRegistry);
  });

  it('a person holding manage_metadata is listed the same tool definitions the MCP door lists, with no OAuth grant', async () => {
    const host = inProcessHost();
    const authoring = await createInProcessAuthoringRegistry(host.kernel, { executionContext: SESSION_EC });
    expect(authoring.admitted).toBe(true);
    // The admission read the person's own grants: the session envelope carries no capability.
    expect(host.grantReads.length).toBeGreaterThan(0);

    const { authoring: mcpDoor } = await authorThroughDomain();
    expect(authoring.getAll()).toEqual(mcpDoor.registry.getAll());
    expect(authoring.getAll().map((tool) => tool.name)).toEqual([...OPEN_AUTHORING_READ_TOOL_NAMES, ...OPEN_AUTHORING_WRITE_TOOL_NAMES]);
    // No publish tool rides in.
    expect(authoring.getAll().map((tool) => tool.name).some((name) => /publish/.test(name))).toBe(false);

    const listed = await inProcessCall(authoring, 'list_metadata_items', { type: 'flow' });
    expect(listed.isError).toBe(false);
    expect(listed.body.items.map((item: any) => item.name)).toEqual(['lead_intake', 'close_won']);
  });

  it('a person without manage_metadata is listed no tool and a call is refused 403, the MCP door\'s refusal shape, before any read', async () => {
    const host = inProcessHost({ systemPermissions: NOT_AN_AUTHOR });
    const authoring = await createInProcessAuthoringRegistry(host.kernel, { executionContext: SESSION_EC });
    expect(authoring.admitted).toBe(false);
    expect(authoring.getAll()).toEqual([]);

    const mcpEc = await oauthEnvelope(['metadata:write'], NOT_AN_AUTHOR);
    const mcpRefusal = await call((await serve(mcpEc, { systemPermissions: NOT_AN_AUTHOR })).authoring!, 'save_metadata_draft', {});
    for (const tool of [...OPEN_AUTHORING_READ_TOOL_NAMES, ...OPEN_AUTHORING_WRITE_TOOL_NAMES]) {
      const refused = await inProcessCall(authoring, tool, { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' });
      expect(refused.isError, tool).toBe(true);
      expect(refused.body.error, tool).toMatchObject({ code: mcpRefusal.body.error.code, status: mcpRefusal.body.error.status });
      expect(refused.body.error, tool).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      // No OAuth half to name: the sentence names only the capability.
      expect(refused.body.error.message, tool).not.toContain('metadata:write');
    }
    expect(host.protocolCalls).toEqual([]);
  });

  it('a draft save stamps surface copilot, not mcp, with no client, as the person, and answers the publish verdict', async () => {
    const host = inProcessHost();
    const authoring = await createInProcessAuthoringRegistry(host.kernel, { executionContext: SESSION_EC });
    const saved = await inProcessCall(authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm', ifMatch: 'v7' });

    expect(saved.isError).toBe(false);
    const save = host.protocolCalls.find((c: any) => c[0] === 'saveMetaItem') as any[];
    expect(save[1]).toMatchObject({
      type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, packageId: 'com.acme.crm',
      mode: 'draft', surface: 'copilot', writeFace: 'meta-dispatch', parentVersion: 'v7', actor: 'u1',
    });
    expect(save[1]).not.toHaveProperty('client');
    expect(saved.body).toMatchObject({
      saved: { type: 'flow', name: 'lead_intake', package: 'com.acme.crm', state: 'draft', version: 'v8' },
      verdict: { publishable: false, refusals: [UNROUTABLE_ISSUE], advisories: [] },
      review: { changes: '/studio/com.acme.crm/data?changes=review', item: '/studio/com.acme.crm/metadata/flow/lead_intake?review=1' },
    });

    // The MCP door's save, unchanged: `mcp` and the token's client.
    const { authoring: mcpDoor, served } = await authorThroughDomain();
    await call(mcpDoor, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' });
    expect((served.protocolCalls.find((c: any) => c[0] === 'saveMetaItem') as any[])[1]).toMatchObject({ surface: 'mcp', client: { id: 'c1' } });
  });

  it('the writer is the MCP door\'s: under a walled tenancy posture the save is refused 403 before anything is written', async () => {
    const host = inProcessHost({ tenancy: { posture: 'isolated' } });
    const authoring = await createInProcessAuthoringRegistry(host.kernel, { executionContext: { ...SESSION_EC, posture: 'TENANT_ADMIN' } });
    const refused = await inProcessCall(authoring, 'save_metadata_draft', { type: 'flow', name: 'lead_intake', item: FLOW_DRAFT, package: 'com.acme.crm' });
    expect(refused.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(host.protocolCalls.filter((c: any) => c[0] === 'saveMetaItem')).toEqual([]);
  });

  it('fails closed: no person, a system envelope, or a grant read that throws admits nothing', async () => {
    for (const executionContext of [{ isSystem: false } as any, { ...SESSION_EC, isSystem: true }]) {
      const host = inProcessHost();
      const authoring = await createInProcessAuthoringRegistry(host.kernel, { executionContext });
      expect(authoring.admitted).toBe(false);
      expect(authoring.getAll()).toEqual([]);
      expect((await inProcessCall(authoring, 'list_drafts', {})).body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      // No grant is read for it.
      expect(host.grantReads).toEqual([]);
      expect(host.protocolCalls).toEqual([]);
    }
    const throwing = inProcessHost({ qlThrows: true });
    const authoring = await createInProcessAuthoringRegistry(throwing.kernel, { executionContext: SESSION_EC });
    expect(authoring.admitted).toBe(false);
    expect(authoring.getAll()).toEqual([]);
  });

  it('is placed as dispatchAction places a host call: the named environment scopes the lookups, and a resolver that refuses rejects', async () => {
    const host = inProcessHost();
    const authoring = await createInProcessAuthoringRegistry(host.kernel, { executionContext: SESSION_EC, environmentId: 'env_named' });
    await inProcessCall(authoring, 'list_drafts', {});
    expect(host.scopes.length).toBeGreaterThan(0);
    expect(new Set(host.scopes)).toEqual(new Set(['env_named']));

    const refusing = inProcessHost({ resolveKernel: async () => { throw Object.assign(new Error('not a member of env_named'), { status: 403 }); } });
    await expect(createInProcessAuthoringRegistry(refusing.kernel, { executionContext: SESSION_EC, environmentId: 'env_named' }))
      .rejects.toThrow('not a member of env_named');
    expect(refusing.grantReads).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// A package row names the package
// ---------------------------------------------------------------------------

describe('list_metadata_items type package: each row names the package by its manifest id and display name', () => {
  let cleanup: Array<() => void> = [];
  afterEach(() => {
    for (const c of cleanup.reverse()) c();
    cleanup = [];
  });

  /**
   * The real metadata protocol over an in-memory SQLite driver, two packages
   * installed. A package item is an installed-package record: its id and name
   * are on its `manifest`, and it carries no top-level `name`, `label` or
   * `_packageId`.
   */
  async function realProtocol() {
    const dir = mkdtempSync(join(tmpdir(), 'os-package-rows-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    const platform = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject] as any[];
    await driver.initObjects(platform);
    const engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const o of platform) engine.registry.registerObject(o, '@objectstack/platform-objects');
    engine.registry.installPackage({ id: 'com.example.crm', name: 'CRM', version: '1.0.0', type: 'app', scope: 'project' } as any, 'code' as never);
    engine.registry.installPackage({ id: 'com.example.crm_studio', name: 'CRM Studio', version: '1.0.0', type: 'app' } as any, 'authored');
    engine.registry.registerObject({
      name: 'crm_opportunity',
      label: 'Opportunity',
      sharingModel: 'private',
      fields: { name: { type: 'text', label: 'Name' } },
    } as any, 'com.example.crm');
    engine.registry.registerItem('view', { name: 'crm_opportunity_all', label: 'All opportunities', object: 'crm_opportunity', type: 'grid' } as any, 'name', 'com.example.crm');
    cleanup.push(() => { void engine.destroy(); });
    return new ObjectStackProtocolImplementation(engine as any) as unknown as OpenAuthoringProtocol;
  }

  async function authorOn(protocol: OpenAuthoringProtocol): Promise<OpenAuthoringInjection> {
    return {
      registry: createOpenAuthoringRegistry({ admitted: true, userId: 'u1', getProtocol: async () => protocol, readGate: PACKAGE_READER_GATE }),
      principal: { userId: 'u1', scopes: ['metadata:write'] },
    };
  }

  it('answers each installed package with its id as name and packageId, and its display name as label', async () => {
    const protocol = await realProtocol();
    const authoring = await authorOn(protocol);
    const listed = await call(authoring, 'list_metadata_items', { type: 'package' });
    expect(listed.isError).toBe(false);
    expect(listed.body.type).toBe('package');
    expect(listed.body.count).toBe(2);
    expect(listed.body.items).toEqual([
      { name: 'com.example.crm', label: 'CRM', packageId: 'com.example.crm', draft: false },
      { name: 'com.example.crm_studio', label: 'CRM Studio', packageId: 'com.example.crm_studio', draft: false },
    ]);
    // A row's name is the name get_metadata_item reads the package by.
    for (const row of listed.body.items) {
      const read = await call(authoring, 'get_metadata_item', { type: 'package', name: row.name });
      expect(read.isError).toBe(false);
      expect(read.body.item.manifest.id).toBe(row.name);
    }
  });

  it('leaves an object and a view row as they were: the item\'s own name, label and owning package', async () => {
    const authoring = await authorOn(await realProtocol());
    const objects = (await call(authoring, 'list_metadata_items', { type: 'object' })).body.items;
    expect(objects.find((row: any) => row.name === 'crm_opportunity'))
      .toEqual({ name: 'crm_opportunity', label: 'Opportunity', packageId: 'com.example.crm', draft: false });
    const views = (await call(authoring, 'list_metadata_items', { type: 'view' })).body.items;
    expect(views.find((row: any) => row.name === 'crm_opportunity_all'))
      .toEqual({ name: 'crm_opportunity_all', label: 'All opportunities', packageId: 'com.example.crm', draft: false });
  });
});

// ---------------------------------------------------------------------------
// An object_extension row names the extension by its target
// ---------------------------------------------------------------------------

describe('list_metadata_items type object_extension: each row is named by its target and says what it extends', () => {
  let home: string;
  let priorHome: string | undefined;
  let cleanup: Array<() => void | Promise<void>> = [];
  afterEach(async () => {
    for (const c of cleanup.reverse()) await c();
    cleanup = [];
  });

  const BASE = 'com.acme.crm';
  const PAIR = 'com.acme.crm.custom';
  const TYPE = 'object_extension';

  /**
   * The real metadata protocol over an in-memory SQLite store: a code package
   * owning two objects, and its writable `.custom` pair. The pair extends
   * `crm_account` with a published extension and `crm_opportunity` with a
   * draft that was never published. An extension body carries `extend` and no
   * `name`; its row is stored under its target.
   */
  async function realProtocol() {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-extension-rows-'));
    process.env.OS_HOME = home;
    cleanup.push(() => {
      if (priorHome === undefined) delete process.env.OS_HOME;
      else process.env.OS_HOME = priorHome;
      rmSync(home, { recursive: true, force: true });
    });
    const engine = new ObjectQL();
    cleanup.push(async () => { try { await engine.destroy(); } catch { /* noop */ } });
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as any, true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject] as any[]) {
      engine.registry.registerObject(o, 'objectstack-test');
    }
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    engine.registerApp({
      id: BASE, name: 'crm', version: '3.4.1', type: 'app', namespace: 'crm',
      objects: [
        { name: 'crm_account', label: 'Account', fields: { name: { name: 'name', label: 'Name', type: 'text' } } },
        { name: 'crm_opportunity', label: 'Opportunity', fields: { name: { name: 'name', label: 'Name', type: 'text' } } },
      ],
    } as any);
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map()) as any;
    await protocol.installPackage({
      manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^3' } },
    });
    await protocol.saveMetaItem({ type: TYPE, name: 'crm_account', item: { extend: 'crm_account', fields: { region__c: { type: 'text', label: 'Region' } } }, mode: 'draft', packageId: PAIR });
    await protocol.publishMetaItem({ type: TYPE, name: 'crm_account', packageId: PAIR });
    await protocol.saveMetaItem({ type: TYPE, name: 'crm_opportunity', item: { extend: 'crm_opportunity', fields: { stage_note__c: { type: 'text', label: 'Stage note' } } }, mode: 'draft', packageId: PAIR });
    return protocol as OpenAuthoringProtocol;
  }

  /** The two doors that share the tool: the MCP door through the real `/mcp` domain, and the in-process entry. */
  async function doors(protocol: OpenAuthoringProtocol) {
    const { authoring: mcpDoor } = await authorThroughDomain({ protocol });
    const inProcess = await createInProcessAuthoringRegistry(inProcessHost({ protocol }).kernel, { executionContext: SESSION_EC });
    expect(inProcess.admitted).toBe(true);
    return [
      ['the MCP door', (tool: string, input: unknown) => call(mcpDoor, tool, input)],
      ['the in-process authoring door', (tool: string, input: unknown) => inProcessCall(inProcess, tool, input)],
    ] as const;
  }

  it('lists the published extension and the draft by their targets, each with extend, on both doors', async () => {
    const protocol = await realProtocol();
    for (const [door, run] of await doors(protocol)) {
      const listed = await run('list_metadata_items', { type: TYPE });
      expect(listed.isError, door).toBe(false);
      const rows = [...listed.body.items].sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));
      expect(rows, door).toEqual([
        { name: 'crm_account', label: null, packageId: PAIR, draft: false, extend: 'crm_account' },
        { name: 'crm_opportunity', label: null, packageId: PAIR, draft: true, extend: 'crm_opportunity' },
      ]);
      const active = await run('list_metadata_items', { type: TYPE, state: 'active' });
      expect(active.body.items.map((row: any) => [row.name, row.extend, row.draft]), door).toEqual([['crm_account', 'crm_account', false]]);
      const drafts = await run('list_metadata_items', { type: TYPE, state: 'draft' });
      expect(drafts.body.items.map((row: any) => [row.name, row.extend, row.draft]), door).toEqual([['crm_opportunity', 'crm_opportunity', true]]);
    }
  });

  it('round-trips: each listed name reads its extension back with get_metadata_item, published and draft, on both doors', async () => {
    const protocol = await realProtocol();
    for (const [door, run] of await doors(protocol)) {
      for (const state of ['active', 'draft'] as const) {
        const [row] = (await run('list_metadata_items', { type: TYPE, state })).body.items;
        expect(row, `${door} ${state}`).toBeDefined();
        const read = await run('get_metadata_item', { type: TYPE, name: row.name });
        expect(read.isError, `${door} ${state}`).toBe(false);
        expect(read.body.item.extend, `${door} ${state}`).toBe(row.extend);
        expect(read.body.item.extend, `${door} ${state}`).toBe(row.name);
        const pinned = await run('get_metadata_item', { type: TYPE, name: row.name, state });
        expect(pinned.isError, `${door} ${state}`).toBe(false);
        expect(pinned.body.item.extend, `${door} ${state}`).toBe(row.name);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// describe_object_access (objectstack-ai/cloud#5439)
// ---------------------------------------------------------------------------

describe('describe_object_access answers who may do what on one object, as the admitted human', () => {
  const HUMAN = { userId: 'u1', tenantId: 'org_1', systemPermissions: [...ADMIN, 'studio.access'], mayWriteItem: true };
  const ROWS: ObjectAccess = {
    object: 'account',
    registered: true,
    organizationId: 'org_1',
    permissionSets: [{
      permissionSet: 'sales_rep', label: 'Sales rep access', packageId: null, baseline: null, allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowDeleteOwn: true,
      allowExport: false, allowTransfer: false, readScope: 'own', writeScope: 'own', positions: ['sales'], holderCount: 4, directHolderCount: 0,
    }],
    positions: [{
      position: 'sales', label: 'Sales', holderCount: 4, allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowDeleteOwn: true,
      allowExport: false, allowTransfer: false, readScope: 'own', writeScope: 'own', grantedBy: ['sales_rep'],
    }],
  };
  const coded = (code: string, status: number, message: string) => Object.assign(new Error(message), { code, status });

  /** A token granting `metadata:write` and `data:read` unless `scopes` says otherwise. */
  function door(security: unknown, logger?: { warn: (...a: unknown[]) => void }, opts: { scopes?: string[]; surface?: 'mcp' | 'copilot'; resolveRejects?: boolean; userTextLocales?: string[] } = {}) {
    const { protocol, calls } = fakeProtocol();
    const readGate: OpenAuthoringReadGateSources = (p) => ({
      resolveCaller: async () => HUMAN,
      resolveSecurityService: async () => {
        if (opts.resolveRejects) throw new Error('service registry down');
        return security as never;
      },
      listMetaItems: (type) => p.getMetaItems?.({ type }),
      serviceProbe: () => null,
      navPruneLogged: new Set<string>(),
    });
    const authoring: OpenAuthoringInjection = {
      registry: createOpenAuthoringRegistry({
        admitted: true, userId: 'u1', getProtocol: async () => protocol, readGate, ...(logger ? { logger } : {}),
        surface: opts.surface ?? 'mcp',
        ...(opts.userTextLocales ? { writer: { userTextLocales: opts.userTextLocales } as unknown as OpenAuthoringWriter } : {}),
        ...(opts.surface === 'copilot' ? {} : { grantedScopes: opts.scopes ?? ['metadata:write', 'data:read'] }),
      }),
      principal: { userId: 'u1', scopes: ['metadata:write'] },
    };
    return { authoring, calls };
  }

  it('is listed among the read tools and answers the service\'s rows, asked with the human as the caller', async () => {
    const asked: unknown[][] = [];
    const { authoring, calls } = door({ describeObjectAccess: async (...a: unknown[]) => { asked.push(a); return ROWS; } });
    expect(authoring.registry.getAll().map((t) => t.name)).toContain('describe_object_access');
    const read = await call(authoring, 'describe_object_access', { object: 'account' });
    expect(read.isError).toBe(false);
    expect(read.body).toEqual({ ...ROWS, notRead: [] });
    expect(asked).toEqual([['account', HUMAN]]);
    // No metadata protocol read: the answer is the security service's.
    expect(calls).toEqual([]);
  });

  it('[#43451] asks for the rows in the request\'s locale; explain is asked as before', async () => {
    const asked: unknown[][] = [];
    const explain = vi.fn(async (request: any) => ({ allowed: true, object: 'account', operation: request.operation, principal: { userId: 'u1', positions: [], permissionSets: [] }, layers: [] }));
    const { authoring } = door(
      { describeObjectAccess: async (...a: unknown[]) => { asked.push(a); return ROWS; }, explain },
      undefined,
      { userTextLocales: ['zh-CN', 'en-US'] },
    );
    const read = await call(authoring, 'describe_object_access', { object: 'account', userId: 'u1' });
    expect(asked).toEqual([['account', { ...HUMAN, locale: 'zh-CN' }]]);
    expect(explain.mock.calls.every((c: unknown[]) => c[1] === HUMAN)).toBe(true);
    expect(read.body.permissionSets[0].label).toBe('Sales rep access');
    expect(read.body.positions[0].label).toBe('Sales');
  });

  it('[#43451] an object name no object carries answers the next step, and names no other object', async () => {
    const { authoring } = door({
      describeObjectAccess: async (object: string) => ({ object, registered: false, organizationId: 'org_1', permissionSets: [], positions: [] }),
    });
    const read = await call(authoring, 'describe_object_access', { object: 'contract' });
    expect(read.isError).toBe(false);
    expect(read.body).toMatchObject({ object: 'contract', registered: false, permissionSets: [], positions: [], notRead: [] });
    expect(read.body.hint).toContain('`contract`');
    // The object list, by the tool each host has; both are named (an in-app first turn has only the first).
    expect(read.body.hint).toContain('`list_objects`');
    expect(read.body.hint).toContain('`list_metadata_items` with type `object`');
    // Nothing else is quoted: the answer cannot disclose an object the caller may not read.
    expect([...read.body.hint.matchAll(/`([^`]+)`/g)].map((m: RegExpMatchArray) => m[1]))
      .toEqual(['contract', 'list_objects', 'list_metadata_items', 'object', 'describe_object_access']);
  });

  it('a security service that does not serve the read is a refusal naming it, never an empty answer', async () => {
    const { authoring } = door({});
    const read = await call(authoring, 'describe_object_access', { object: 'account' });
    expect(read.isError).toBe(true);
    expect(read.body.error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503, issues: [{ part: 'access', code: 'SERVICE_UNAVAILABLE' }] });
  });

  it('the service\'s own refusal (no studio.access) keeps its code and sentence', async () => {
    const { authoring } = door({
      describeObjectAccess: async () => { throw coded('PERMISSION_DENIED', 403, 'needs studio.access'); },
    });
    const read = await call(authoring, 'describe_object_access', { object: 'account' });
    expect(read.isError).toBe(true);
    expect(read.body.error).toMatchObject({ code: 'PERMISSION_DENIED', status: 403, message: 'needs studio.access' });
  });

  it('a named person is explained per verb with their id and the human as the asker; a refused verb is named in notRead', async () => {
    const explained: unknown[][] = [];
    const { authoring } = door({
      describeObjectAccess: async () => ROWS,
      explain: async (request: any, caller: unknown) => {
        explained.push([request, caller]);
        if (request.operation === 'delete') throw coded('PERMISSION_DENIED', 403, 'explaining another user requires manage_users');
        return {
          allowed: request.operation !== 'update',
          object: 'account',
          operation: request.operation,
          principal: { userId: 'u2', positions: ['sales'], permissionSets: ['sales_rep'] },
          layers: [
            { layer: 'object_crud', verdict: request.operation === 'update' ? 'denies' : 'grants', detail: 'from sales_rep' },
            { layer: 'depth', verdict: 'narrows', detail: 'own records' },
          ],
          ...(request.recordId ? { record: { recordId: request.recordId, visible: false, decidedBy: 'depth' } } : {}),
        };
      },
    });
    const read = await call(authoring, 'describe_object_access', { object: 'account', userId: 'u2', recordId: 'r9' });
    expect(read.isError).toBe(false);
    expect(explained.map(([r]) => (r as any).operation)).toEqual(['read', 'create', 'update', 'delete']);
    expect(explained.every(([r, c]) => (r as any).userId === 'u2' && (r as any).recordId === 'r9' && c === HUMAN)).toBe(true);
    expect(read.body.permissionSets).toEqual(ROWS.permissionSets);
    expect(read.body.person).toEqual({
      userId: 'u2',
      positions: ['sales'],
      permissionSets: ['sales_rep'],
      verbs: {
        read: { allowed: true, narrowedBy: ['depth'], record: { recordId: 'r9', allowed: false, decidedBy: 'depth' } },
        create: { allowed: true, narrowedBy: ['depth'], record: { recordId: 'r9', allowed: false, decidedBy: 'depth' } },
        update: { allowed: false, deniedBy: [{ layer: 'object_crud', detail: 'from sales_rep' }], record: { recordId: 'r9', allowed: false, decidedBy: 'depth' } },
      },
    });
    expect(read.body.notRead).toEqual([
      { part: 'person', code: 'PERMISSION_DENIED', message: 'explaining another user requires manage_users', status: 403 },
    ]);
  });

  it('a person the asker may not explain, or who does not exist, is named once, not once per verb', async () => {
    const explain = vi.fn(async () => { throw coded('USER_NOT_FOUND', 404, 'no such user'); });
    const { authoring } = door({ describeObjectAccess: async () => ROWS, explain });
    const read = await call(authoring, 'describe_object_access', { object: 'account', userId: 'u404' });
    expect(read.isError).toBe(false);
    expect(read.body.person).toBeUndefined();
    expect(read.body.notRead).toEqual([{ part: 'person', code: 'USER_NOT_FOUND', message: 'no such user', status: 404 }]);
    expect(explain).toHaveBeenCalledTimes(1);
  });

  it('[M1] an MCP token without data:read is served the rows, never a person, a record or a count, and is told why', async () => {
    const explain = vi.fn();
    const { authoring } = door({ describeObjectAccess: async () => ROWS, explain }, undefined, { scopes: ['metadata:write'] });
    const read = await call(authoring, 'describe_object_access', { object: 'account', userId: 'u2', recordId: 'r9' });
    expect(read.isError).toBe(false);
    expect(explain).not.toHaveBeenCalled();
    expect(read.body.person).toBeUndefined();
    expect(read.body.permissionSets).toEqual(ROWS.permissionSets.map((row) => ({ ...row, holderCount: null, directHolderCount: null })));
    expect(read.body.positions).toEqual(ROWS.positions.map((row) => ({ ...row, holderCount: null })));
    expect(read.body.notRead.map((n: any) => [n.part, n.code, n.status])).toEqual([['counts', 'PERMISSION_DENIED', 403], ['person', 'PERMISSION_DENIED', 403]]);
    expect(read.body.notRead.every((n: any) => n.message.includes('`data:read`'))).toBe(true);
  });

  it('[M1] the in-process entry has no token: the person and the counts are served without data:read', async () => {
    const explain = vi.fn(async (request: any) => ({ allowed: true, object: 'account', operation: request.operation, principal: { userId: 'u1', positions: [], permissionSets: [] }, layers: [] }));
    const { authoring } = door({ describeObjectAccess: async () => ROWS, explain }, undefined, { surface: 'copilot' });
    const read = await call(authoring, 'describe_object_access', { object: 'account', recordId: 'r1' });
    expect(read.body.permissionSets).toEqual(ROWS.permissionSets);
    expect(read.body.person.userId).toBe('u1');
    expect(read.body.notRead).toEqual([]);
    expect(explain).toHaveBeenCalledTimes(4);
  });

  it('a security service that could not be resolved is a fault, warned, never "not served"', async () => {
    const warn = vi.fn();
    const { authoring } = door({ describeObjectAccess: async () => ROWS }, { warn }, { resolveRejects: true });
    const read = await call(authoring, 'describe_object_access', { object: 'account', userId: 'u2' });
    expect(read.isError).toBe(true);
    expect(read.body.error).toMatchObject({ code: 'INTERNAL_ERROR', status: 500 });
    expect(read.body.error.issues.map((n: any) => n.part)).toEqual(['access', 'person']);
    expect(JSON.stringify(read.body)).not.toContain('service registry down');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a fault is named without its text beside what was read, and said once to the log', async () => {
    const warn = vi.fn();
    const { authoring } = door({
      describeObjectAccess: async () => { throw new Error('db connection reset'); },
      explain: async (request: any) => ({ allowed: true, object: 'account', operation: request.operation, principal: { userId: 'u1', positions: [], permissionSets: [] }, layers: [] }),
    }, { warn });
    const read = await call(authoring, 'describe_object_access', { object: 'account', recordId: 'r1' });
    expect(read.isError).toBe(false);
    expect(read.body.permissionSets).toBeUndefined();
    expect(read.body.person.userId).toBe('u1');
    expect(read.body.notRead).toEqual([{ part: 'access', code: 'INTERNAL_ERROR', message: 'This part could not be read because of a server fault.', status: 500 }]);
    expect(JSON.stringify(read.body)).not.toContain('db connection reset');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('refuses a call that names no object, and a blank userId or recordId, before any read', async () => {
    const describe = vi.fn(async () => ROWS);
    const { authoring } = door({ describeObjectAccess: describe });
    for (const input of [{}, { object: '' }, { object: 'account', userId: ' ' }, { object: 'account', recordId: '' }]) {
      const refused = await call(authoring, 'describe_object_access', input);
      expect(refused.isError).toBe(true);
      expect(refused.body.error).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    }
    expect(describe).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// describe_object_access over the REAL security service (cloud#5439, contract S1)
// ---------------------------------------------------------------------------

/**
 * The in-process entry over a real `SecurityPlugin` and the real grant
 * resolver, on one engine double that serves both: the rows are the
 * service's own, and `explain` is handed the enforcement context the resolver
 * describes for the person (`contextOfUserGrants`: organization reach, email),
 * never the read gates' thin caller alone.
 */
describe('describe_object_access over the real security service, as enforcement resolves the person', () => {
  const ORG = 'org_real';
  const SETS = [
    { name: 'member_default', label: 'Member', objects: {}, fields: {}, systemPermissions: [], tabPermissions: {} },
    { name: 'studio_admin', label: 'Studio admin', objects: {}, fields: {}, systemPermissions: ['manage_metadata', 'studio.access'], tabPermissions: {} },
    { name: 'crm_sales_user', label: 'Sales', objects: { account: { allowRead: true, allowEdit: true } }, fields: {}, systemPermissions: [], tabPermissions: {} },
  ];
  const POSITIONS = [{ name: 'sales_rep', label: 'Sales rep', permissionSets: ['crm_sales_user'] }];
  const OBJECTS = [{ name: 'account', fields: {} }];
  const PACKS: Record<string, Record<string, unknown>> = {
    en: {},
    'zh-CN': { permissions: { crm_sales_user: { label: '销售用户' } }, positions: { sales_rep: { label: '销售代表' } } },
  };
  const I18N = {
    t: (key: string) => key,
    getLocales: () => Object.keys(PACKS),
    getTranslations: (locale: string) => PACKS[locale],
    getDefaultLocale: () => 'en',
  };
  const TABLES: Record<string, Array<Record<string, unknown>>> = {
    sys_member: [
      { user_id: 'u1', organization_id: ORG, role: 'member' },
      { user_id: 'u2', organization_id: ORG, role: 'member' },
    ],
    sys_user: [{ id: 'u1', email: 'u1@example.invalid' }],
    sys_user_position: [{ user_id: 'u1', organization_id: ORG, position: 'sales_rep' }],
    sys_user_permission_set: [{ user_id: 'u1', organization_id: ORG, permission_set: 'studio_admin', granted_by: 'u9' }],
    sys_metadata_activation: [],
  };

  async function realHost() {
    const definitions = (type: string): any[] => (type === 'position' ? POSITIONS : type === 'permission' ? SETS : []);
    const matches = (row: Record<string, unknown>, where: Record<string, any> | undefined) =>
      Object.entries(where ?? {}).every(([k, v]) =>
        v !== null && typeof v === 'object' ? (Array.isArray(v.$in) ? v.$in.includes(row[k]) : true) : (v ?? null) === (row[k] ?? null));
    const ql: any = {
      registerMiddleware: () => {},
      getSchema: (name: string) => OBJECTS.find((o) => o.name === name) ?? null,
      registry: {
        getItem: (type: string, name: string) => definitions(type).find((d) => d.name === name),
        listItems: definitions,
        isPackageDisabled: () => false,
        getObject: (name: string) => OBJECTS.find((o) => o.name === name),
        getAllObjects: () => OBJECTS,
      },
      find: async (object: string, opts: any) =>
        (TABLES[object] ?? []).filter((row) => matches(row, opts?.where)).slice(0, opts?.limit ?? Infinity),
    };
    const pluginServices: Record<string, any> = {
      manifest: { register: () => {} },
      objectql: ql,
      metadata: { get: async () => null, list: async (type: string) => definitions(type) },
      i18n: I18N,
    };
    const quiet = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
    const ctx: any = {
      logger: quiet,
      registerService: (name: string, value: unknown) => { pluginServices[`registered:${name}`] = value; },
      getService: (name: string) => {
        if (!(name in pluginServices)) throw new Error(`service not registered: ${name}`);
        return pluginServices[name];
      },
    };
    const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' } as any);
    await plugin.init(ctx);
    await plugin.start(ctx);
    const security = pluginServices['registered:security'];
    const explained: unknown[] = [];
    const explain = security.explain.bind(security);
    security.explain = async (request: unknown, context: unknown) => {
      explained.push(context);
      return explain(request, context);
    };
    const fake = fakeProtocol();
    const services: Record<string, unknown> = { protocol: fake.protocol, security, objectql: ql, logger: quiet };
    const resolve = (name: string): any => services[name] ?? null;
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    return { kernel, explained };
  }

  it('answers the service\'s rows, and explains the person on the resolver\'s enforcement context', async () => {
    const host = await realHost();
    const authoring = await createInProcessAuthoringRegistry(host.kernel, { executionContext: { ...SESSION_EC, tenantId: ORG } });
    expect(authoring.admitted).toBe(true);
    const read = await inProcessCall(authoring, 'describe_object_access', { object: 'account', userId: 'u1' });
    expect(read.isError).toBe(false);
    expect(read.body.permissionSets.map((s: any) => [s.permissionSet, s.allowRead, s.allowEdit, s.positions])).toEqual([
      ['crm_sales_user', true, true, ['sales_rep']],
    ]);
    expect(read.body.positions.map((p: any) => [p.position, p.allowRead, p.allowEdit])).toEqual([['sales_rep', true, true]]);
    expect(read.body.person.positions).toContain('sales_rep');
    expect(read.body.person.verbs.read).toMatchObject({ allowed: true });
    expect(read.body.notRead).toEqual([]);
    // The asker's context is the resolver's, as REST `/security/explain` hands it.
    expect(host.explained.length).toBe(4);
    for (const context of host.explained as any[]) {
      expect(context).toMatchObject({ userId: 'u1', tenantId: ORG, isSystem: false });
      expect(context.org_user_ids).toEqual(expect.arrayContaining(['u1', 'u2']));
      expect(context.accessible_org_ids).toEqual(expect.arrayContaining([ORG]));
    }
  });

  it('[#43451] names each row as the metadata route serves it to the same reader, the list Setup shows', async () => {
    const host = await realHost();
    for (const [locale, expected] of [['zh-CN', ['销售用户', '销售代表']], ['en', ['Sales', 'Sales rep']]] as const) {
      const authoring = await createInProcessAuthoringRegistry(host.kernel, { executionContext: { ...SESSION_EC, tenantId: ORG, locale } });
      const read = await inProcessCall(authoring, 'describe_object_access', { object: 'account' });
      const served = async (type: string, items: unknown[]) => await translateMetaList(
        { resolveI18nService: async () => I18N, resolveProtocol: async () => undefined, requestLocale: () => locale }, type, items,
      ) as Array<{ name: string; label: string }>;
      const shown = [
        (await served('permission', SETS)).find((s) => s.name === 'crm_sales_user')!.label,
        (await served('position', POSITIONS)).find((p) => p.name === 'sales_rep')!.label,
      ];
      expect([read.body.permissionSets[0].label, read.body.positions[0].label], locale).toEqual(shown);
      expect(shown, locale).toEqual(expected);
    }
  });

  it('[#43451] a guessed object name is answered with where to look it up', async () => {
    const host = await realHost();
    const authoring = await createInProcessAuthoringRegistry(host.kernel, { executionContext: { ...SESSION_EC, tenantId: ORG } });
    const read = await inProcessCall(authoring, 'describe_object_access', { object: 'contract' });
    expect(read.isError).toBe(false);
    expect(read.body).toMatchObject({ registered: false, permissionSets: [], positions: [] });
    expect(read.body.hint).toContain('`contract`');
    expect(read.body.hint).not.toContain('account');
  });
});
