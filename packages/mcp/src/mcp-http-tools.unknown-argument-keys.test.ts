// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Undeclared argument keys on an MCP tool are REFUSED, not stripped (#16913).
 *
 * THE DEFECT, as reported twice from two different spikes. `query_records`
 * answered `{"objectName":"crm_opportunity","sort":"-amount","limit":3}` with
 * `200` and rows in seed order, and
 * `{"objectName":"crm_opportunity","filters":[["name","contains","Meridian"]]}`
 * with `200` and the FULL 16-row set. No error, no warning, nothing in the
 * payload that distinguishes either from a real answer. The declared spellings
 * are `orderBy` and `where`; `sort`, `filters` and `filter` were never declared
 * and were silently discarded before the handler ran.
 *
 * The mechanism is zod's `.strip` default, reached through the SDK: a raw shape
 * handed to `registerTool` is wrapped with `objectFromShape()`, and
 * `validateToolInput()` parses the arguments against that wrap — so the handler
 * destructures a payload the undeclared keys have already been removed from and
 * cannot report what it never saw. `run_action`'s confirmation member carries
 * the same finding in its own docblock ("Under zod an undeclared key is
 * DROPPED, not rejected").
 *
 * WHY THAT IS WORSE THAN AN ERROR, and why it is this file that pins it: the
 * consumer of these tools is an AI agent. A human who asked for a sort and got
 * seed order eventually notices; an agent reads a successful response and
 * reports "the top N opportunities by amount". The failure is bidirectional and
 * invisible in both directions — a dropped `orderBy` answers a DIFFERENTLY
 * ORDERED set, a dropped `where` answers a WIDER one.
 *
 * THE SWEEP IS PART OF THE PIN. Triage's ruling was that one tool with two
 * postures is evidence there was never a rule, so the posture is asserted over
 * the tools `tools/list` actually advertises — not over a hand-written list.
 * A tool added without closing its shape fails `refuses an undeclared key`
 * here, which is the only place that rule can be enforced by construction.
 *
 * CONTROLS. Every refusal case is paired with the same call minus the
 * undeclared key, asserted to SUCCEED and to reach the bridge with exactly the
 * arguments it declared. A refusal pin alone would stay green if the tool
 * simply stopped working, and "still 200" is precisely what the defect looked
 * like.
 */

import { describe, it, expect, beforeEach } from 'vitest';

import { PROTOCOL_UPGRADE_GUIDE_URL } from '@objectstack/spec/shared';

import { MCPServerRuntime } from './mcp-server-runtime.js';
import type { McpActionBridge, McpDataBridge } from './mcp-http-tools.js';
import type { McpFileBridge } from './file-content.js';
import { keptDeletes } from './delete-door.testkit.js';

interface StubBridge extends McpDataBridge, McpActionBridge, McpFileBridge {
  calls: any[];
}

function makeBridge(): StubBridge {
  const calls: any[] = [];
  return {
    calls,
    async listObjects() { calls.push(['listObjects']); return [{ name: 'crm_opportunity', label: 'Opportunity' }]; },
    async describeObject(name: string) { calls.push(['describeObject', name]); return { name, fields: [{ name: 'amount', type: 'number' }] }; },
    async query(object: string, opts: any) { calls.push(['query', object, opts]); return { object, records: [] }; },
    async get(object: string, id: string) { calls.push(['get', object, id]); return { id }; },
    async aggregate(object: string, opts: any) { calls.push(['aggregate', object, opts]); return []; },
    async create(object: string, data: any) { calls.push(['create', object, data]); return { object, id: 'n1' }; },
    async update(object: string, id: string, data: any) { calls.push(['update', object, id, data]); return { object, id }; },
    // [ADR-0151 D3 rule 3] A person: the delete tools' caller gate lets the call through.
    async callerPrincipal() { return { principalKind: 'human' as const }; },
    async remove(object: string, id: string) { calls.push(['remove', object, id]); return { object, id, success: true }; },
    // A confirmed delete_records is answered: it waits on a person.
    deleteDoor: keptDeletes({ submit: async () => ({ pendingId: 'pending_1' }) }),
    async listActions() { calls.push(['listActions']); return [{ name: 'complete_task', objectName: 'crm_opportunity' }]; },
    async runAction(name: string, input: any) { calls.push(['runAction', name, input]); return { ok: true }; },
    async resumeRun(runId: string, input: any) { calls.push(['resumeRun', runId, input]); return { ok: true }; },
    // [#30892] The file pair's members, so `read_file` / `create_upload_link` are swept too.
    async listRecordFiles(object: string, recordId: string) { calls.push(['listRecordFiles', object, recordId]); return []; },
    async readRecordFile(object: string, recordId: string, target: any, options: any) {
      calls.push(['readRecordFile', object, recordId, target, options]);
      return { fileId: 'f1', name: 'a.txt', mimeType: 'text/plain', size: 1, maxBytes: options.maxBytes, bytes: new Uint8Array([0x61]), download: null };
    },
    async createUploadLink(object: string, recordId: string, target: any) {
      calls.push(['createUploadLink', object, recordId, target]);
      return { url: 'https://x.test/api/v1/storage/upload-links/t', expiresAt: '2026-11-06T12:10:00.000Z' };
    },
  };
}

let nextId = 100;

async function rpc(runtime: MCPServerRuntime, bridge: StubBridge, method: string, params?: unknown) {
  const body = { jsonrpc: '2.0', id: nextId++, method, ...(params === undefined ? {} : { params }) };
  const req = new Request('http://localhost/api/v1/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  });
  const res = await runtime.handleHttpRequest(req, { bridge, parsedBody: body });
  return (await res.json()) as any;
}

async function callTool(runtime: MCPServerRuntime, bridge: StubBridge, name: string, args: unknown) {
  const json = await rpc(runtime, bridge, 'tools/call', { name, arguments: args });
  const text = json.result?.content?.map((c: any) => c.text).join('\n') ?? json.error?.message ?? '';
  return {
    // A tool error arrives as `result.isError`; a protocol error as `error`.
    // Either is a refusal — what must never happen is a plain successful result.
    refused: json.result?.isError === true || Boolean(json.error),
    text: String(text),
    json,
  };
}

/**
 * The minimum VALID arguments for every tool the surface advertises, keyed by
 * tool name. The sweep below fails if `tools/list` grows a name this table does
 * not carry, so a tool cannot be added without someone deciding its posture.
 */
const VALID_ARGS: Record<string, Record<string, unknown>> = {
  list_objects: {},
  describe_object: { objectName: 'crm_opportunity' },
  validate_expression: { objectName: 'crm_opportunity', expression: 'record.amount' },
  query_records: { objectName: 'crm_opportunity' },
  aggregate_records: { objectName: 'crm_opportunity', aggregations: [{ function: 'count', alias: 'n' }] },
  get_record: { objectName: 'crm_opportunity', recordId: 'r1' },
  create_record: { objectName: 'crm_opportunity', data: { name: 'x' } },
  update_record: { objectName: 'crm_opportunity', recordId: 'r1', data: { name: 'x' } },
  // `confirm: true`: without it the confirmation gate refuses before the bridge.
  delete_record: { objectName: 'crm_opportunity', recordId: 'r1', confirm: true },
  // [#30891] A selection is required (`where` or `recordIds`); `confirm: true`
  // deletes, where an unconfirmed call is answered with the refusal and a preview.
  delete_records: { objectName: 'crm_opportunity', where: { stage: 'closed_lost' }, confirm: true },
  list_actions: {},
  run_action: { actionName: 'complete_task' },
  resume_run: { runId: 'run_1' },
  read_file: { objectName: 'crm_opportunity', recordId: 'r1', field: 'contract' },
  create_upload_link: { objectName: 'crm_opportunity', recordId: 'r1', field: 'contract' },
};

describe('MCP tool arguments — undeclared keys are refused (#16913)', () => {
  let runtime: MCPServerRuntime;
  let bridge: StubBridge;

  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    bridge = makeBridge();
  });

  // ── The two reported repros ────────────────────────────────────────────────

  it('the reported `sort` call is refused, and names `orderBy` as the spelling to send', async () => {
    const { refused, text } = await callTool(runtime, bridge, 'query_records', {
      objectName: 'crm_opportunity',
      sort: '-amount',
      limit: 3,
    });
    expect(refused).toBe(true);
    expect(text).toContain('sort');
    expect(text).toContain('orderBy');
    // The refusal is the whole answer: nothing ran, so no rows in seed order
    // can be mistaken for "the top 3 by amount".
    expect(bridge.calls.find((c: any[]) => c[0] === 'query')).toBeUndefined();
  });

  it('the reported `filters` call is refused, and names `where` as the spelling to send', async () => {
    const { refused, text } = await callTool(runtime, bridge, 'query_records', {
      objectName: 'crm_opportunity',
      filters: [['name', 'contains', 'Meridian']],
    });
    expect(refused).toBe(true);
    expect(text).toContain('filters');
    expect(text).toContain('where');
    expect(bridge.calls.find((c: any[]) => c[0] === 'query')).toBeUndefined();
  });

  it('the reported `filter` call is refused, and names `where` as the spelling to send', async () => {
    const { refused, text } = await callTool(runtime, bridge, 'query_records', {
      objectName: 'crm_opportunity',
      filter: "name contains 'Meridian'",
    });
    expect(refused).toBe(true);
    expect(text).toContain('filter');
    expect(text).toContain('where');
    expect(bridge.calls.find((c: any[]) => c[0] === 'query')).toBeUndefined();
  });

  // ── The preservation half: the declared spellings still work, unchanged ────

  it('the DECLARED spellings still reach the bridge with exactly the arguments sent', async () => {
    const { refused } = await callTool(runtime, bridge, 'query_records', {
      objectName: 'crm_opportunity',
      where: { status: 'open' },
      fields: ['name', 'amount'],
      orderBy: [{ field: 'amount', order: 'desc' }],
      limit: 3,
      offset: 6,
    });
    expect(refused).toBe(false);
    const call = bridge.calls.find((c: any[]) => c[0] === 'query');
    expect(call).toBeDefined();
    expect(call[1]).toBe('crm_opportunity');
    expect(call[2]).toMatchObject({
      where: { status: 'open' },
      fields: ['name', 'amount'],
      orderBy: [{ field: 'amount', order: 'desc' }],
      // [#35138] The page asked for plus the one probe row the handler's
      // `truncated` is decided by; the page served is still 3 rows.
      limit: 4,
      offset: 6,
    });
  });

  // [#15705] The REST resume door's body key is `inputs`, so it is the first
  // spelling a caller who knows that door sends. It is refused and the
  // refusal names `values`; the bridge is never reached.
  it('resume_run refuses the REST door\'s `inputs` key, and names `values` as the spelling to send', async () => {
    const { refused, text } = await callTool(runtime, bridge, 'resume_run', {
      runId: 'run_1',
      inputs: { subject: 'Call back' },
    });
    expect(refused).toBe(true);
    expect(text).toContain('inputs');
    expect(text).toContain('values');
    expect(bridge.calls.find((c: any[]) => c[0] === 'resumeRun')).toBeUndefined();

    // CONTROL — the declared spelling reaches the bridge unchanged.
    const ok = await callTool(runtime, bridge, 'resume_run', { runId: 'run_1', values: { subject: 'Call back' } });
    expect(ok.refused).toBe(false);
    expect(bridge.calls.find((c: any[]) => c[0] === 'resumeRun')?.[2])
      .toEqual({ values: { subject: 'Call back' }, confirm: undefined });
  });

  it('an argument-less tool still accepts an empty argument object', async () => {
    // The control for the closure: `{}` is a valid payload for a shape that
    // declares nothing, and closing the shape must not turn it into a refusal.
    const { refused } = await callTool(runtime, bridge, 'list_objects', {});
    expect(refused).toBe(false);
    expect(bridge.calls.find((c: any[]) => c[0] === 'listObjects')).toBeDefined();
  });

  // ── The sweep: every advertised tool holds the same posture ────────────────

  it('advertises the fifteen tools this sweep covers', async () => {
    const json = await rpc(runtime, bridge, 'tools/list');
    const names = (json.result?.tools ?? []).map((t: any) => t.name).sort();
    expect(names).toEqual(Object.keys(VALID_ARGS).sort());
    // [#15705] Twelve with `resume_run`, which this stub's bridge implements;
    // [#30891] thirteen with `delete_records`; [#30892] fifteen with
    // `read_file` and `create_upload_link`, which it implements too.
    expect(names).toHaveLength(15);
  });

  it('every advertised tool ACCEPTS its declared arguments (the sweep control)', async () => {
    const json = await rpc(runtime, bridge, 'tools/list');
    const names: string[] = (json.result?.tools ?? []).map((t: any) => t.name);
    const failures: string[] = [];
    for (const name of names) {
      const { refused, text } = await callTool(runtime, bridge, name, VALID_ARGS[name]);
      if (refused) failures.push(`${name}: ${text}`);
    }
    expect(failures).toEqual([]);
  });

  it('every advertised tool REFUSES an undeclared key, without touching the bridge', async () => {
    const json = await rpc(runtime, bridge, 'tools/list');
    const names: string[] = (json.result?.tools ?? []).map((t: any) => t.name);
    const accepted: string[] = [];
    for (const name of names) {
      const before = bridge.calls.length;
      const { refused, text } = await callTool(runtime, bridge, name, {
        ...VALID_ARGS[name],
        // A spelling no surface in this repo declares, so a match would be a
        // finding in itself rather than a coincidence.
        zzUndeclaredProbeKey: 'x',
      });
      if (!refused) accepted.push(name);
      // Refused means refused before execution — the bridge is untouched.
      else if (bridge.calls.length !== before) accepted.push(`${name} (refused but reached the bridge: ${text})`);
    }
    expect(accepted).toEqual([]);
  });

  it('the refusal echoes the offending key back, on every tool', async () => {
    const json = await rpc(runtime, bridge, 'tools/list');
    const names: string[] = (json.result?.tools ?? []).map((t: any) => t.name);
    const silent: string[] = [];
    for (const name of names) {
      const { text } = await callTool(runtime, bridge, name, {
        ...VALID_ARGS[name],
        zzUndeclaredProbeKey: 'x',
      });
      if (!text.includes('zzUndeclaredProbeKey')) silent.push(`${name}: ${text}`);
    }
    expect(silent).toEqual([]);
  });

  it('`tools/list` DECLARES the closed set, so an agent can read it off the schema', async () => {
    // Triage: "Refusing narrows what the tool accepts ⇒ declare it." The
    // narrowing is only discoverable if the advertised JSON Schema says so.
    const json = await rpc(runtime, bridge, 'tools/list');
    const open = (json.result?.tools ?? [])
      .filter((t: any) => t.inputSchema?.additionalProperties !== false)
      .map((t: any) => t.name);
    expect(open).toEqual([]);
  });
});

// [#30126 row 15] The refusal tells the caller the fix and stops: the sentence
// on why such a key used to be dropped is for this file's readers, not for an
// agent mid-call.
describe('MCP tool arguments — the refusal ends at the fix, with no history sentence', () => {
  let runtime: MCPServerRuntime;
  let bridge: StubBridge;

  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    bridge = makeBridge();
  });

  it('names the key and the spelling to send, and says nothing about the old behaviour', async () => {
    const { refused, text } = await callTool(runtime, bridge, 'query_records', {
      objectName: 'crm_opportunity',
      sort: '-amount',
    });
    expect(refused).toBe(true);
    expect(text).toContain('`sort` → `orderBy`');
    expect(text).not.toMatch(/used to be dropped/i);
    expect(text).not.toMatch(/silently/i);
  });

  it('holds on every advertised tool, and no refusal ends in a dangling separator', async () => {
    const json = await rpc(runtime, bridge, 'tools/list');
    const names: string[] = (json.result?.tools ?? []).map((t: any) => t.name);
    expect(names.length).toBeGreaterThan(0);
    const offending: string[] = [];
    for (const name of names) {
      const { text } = await callTool(runtime, bridge, name, { ...VALID_ARGS[name], zzUndeclaredProbeKey: 'x' });
      if (/used to be dropped|silently/i.test(text) || /\s$/.test(text)) offending.push(`${name}: ${JSON.stringify(text)}`);
    }
    expect(offending).toEqual([]);
  });
});

// Tool arguments are not protocol metadata and never carried a retirement kit,
// so a refusal here names the right key and does NOT send the agent to the
// protocol upgrade guide. The record tools take the id as `recordId`, while
// `create_record` answers it as `id`; the hand-off is stated on every
// `recordId` argument rather than accepted under a second spelling.
describe('MCP tool arguments — no upgrade-guide pointer, and the recordId hand-off is stated', () => {
  let runtime: MCPServerRuntime;
  let bridge: StubBridge;

  beforeEach(() => {
    runtime = new MCPServerRuntime({ name: 't', version: '1.0.0' });
    bridge = makeBridge();
  });

  it('update_record sent `id`: refused, names `recordId`, no upgrade guide', async () => {
    const { refused, text, json } = await callTool(runtime, bridge, 'update_record', {
      objectName: 'crm_opportunity',
      id: 'n1',
      data: { name: 'x' },
    });
    expect(refused).toBe(true);
    expect(json.result?.isError).toBe(true);
    expect(JSON.parse(text).error.code).toBe('VALIDATION_ERROR');
    expect(text).toContain('`id` → `recordId`');
    expect(text).not.toContain(PROTOCOL_UPGRADE_GUIDE_URL);
    expect(bridge.calls.find((c: any[]) => c[0] === 'update')).toBeUndefined();
  });

  it('query_records sent `filter`: names `where`, no upgrade guide', async () => {
    const { refused, text } = await callTool(runtime, bridge, 'query_records', {
      objectName: 'crm_opportunity',
      filter: { stage: 'open' },
    });
    expect(refused).toBe(true);
    expect(JSON.parse(text).error.code).toBe('VALIDATION_ERROR');
    expect(text).toContain('`filter` → `where`');
    expect(text).not.toContain(PROTOCOL_UPGRADE_GUIDE_URL);
  });

  it('list_objects sent `includeSystem`: names the key, no upgrade guide', async () => {
    const { refused, text } = await callTool(runtime, bridge, 'list_objects', { includeSystem: true });
    expect(refused).toBe(true);
    expect(text).toContain('`includeSystem`');
    expect(text).not.toContain(PROTOCOL_UPGRADE_GUIDE_URL);
  });

  // The stub registers the fifteen `strictToolInput` tools only; the dataset
  // pair keeps the spec refusal, pinned as the CONTROL in
  // `mcp-dataset-tools.test.ts`.
  it('no tool closed by strictToolInput points its refusal at the upgrade guide', async () => {
    const json = await rpc(runtime, bridge, 'tools/list');
    const names: string[] = (json.result?.tools ?? []).map((t: any) => t.name);
    expect(names).toHaveLength(15);
    const pointing: string[] = [];
    for (const name of names) {
      const { refused, text } = await callTool(runtime, bridge, name, { ...VALID_ARGS[name], zzUndeclaredProbeKey: 'x' });
      expect(refused).toBe(true);
      if (text.includes(PROTOCOL_UPGRADE_GUIDE_URL)) pointing.push(name);
    }
    expect(pointing).toEqual([]);
  });

  it('every `recordId` argument says it is the `id` create_record answers', async () => {
    const json = await rpc(runtime, bridge, 'tools/list');
    const takers = (json.result?.tools ?? []).filter((t: any) => t.inputSchema?.properties?.recordId);
    expect(takers.map((t: any) => t.name).sort()).toEqual(
      ['create_upload_link', 'delete_record', 'get_record', 'read_file', 'run_action', 'update_record'],
    );
    const silent = takers
      .filter((t: any) => {
        const d: string = t.inputSchema.properties.recordId.description ?? '';
        return !(d.includes('`id`') && d.includes('create_record') && d.includes('query_records'));
      })
      .map((t: any) => t.name);
    expect(silent).toEqual([]);
  });

  it('create → update → get chains on the `id` create_record answered, under the one spelling', async () => {
    const created = await callTool(runtime, bridge, 'create_record', { objectName: 'crm_opportunity', data: { name: 'x' } });
    expect(created.refused).toBe(false);
    const id = JSON.parse(created.text).id;
    expect(id).toBe('n1');

    const updated = await callTool(runtime, bridge, 'update_record', { objectName: 'crm_opportunity', recordId: id, data: { name: 'y' } });
    expect(updated.refused).toBe(false);
    const fetched = await callTool(runtime, bridge, 'get_record', { objectName: 'crm_opportunity', recordId: id });
    expect(fetched.refused).toBe(false);

    expect(bridge.calls.filter((c: any[]) => c[0] === 'update' || c[0] === 'get')).toEqual([
      ['update', 'crm_opportunity', 'n1', { name: 'y' }],
      ['get', 'crm_opportunity', 'n1'],
    ]);
  });
});
