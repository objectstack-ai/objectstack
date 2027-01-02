// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A bridge that will not serve an object may say why: `describeObject` throws a
 * 404 whose message is the reason, in place of the `null` of a hidden or made-up
 * name. Each record tool that asks the object's schema first gives that reason
 * with the code and status it had, and nothing else about the answer moves.
 */

import { describe, it, expect } from 'vitest';
import { MCPServerRuntime } from './mcp-server-runtime.js';
import type { McpDataBridge } from './mcp-http-tools.js';

const WHY = 'The app marks these records as private.';
const INVALID_FIELD = Object.assign(new Error('no such field'), { code: 'INVALID_FIELD', status: 400 });

/** `leave` is not served, and the bridge says why; `hidden` is not served, and it does not. */
function makeBridge(describeFails: unknown = Object.assign(new Error(WHY), { status: 404 })): McpDataBridge {
  const refuse = async () => { throw INVALID_FIELD; };
  return {
    async listObjects() { return []; },
    async describeObject(name: string) {
      if (name === 'leave') throw describeFails;
      return null;
    },
    async servedObjectDefinitionOf() { return null; },
    query: refuse, get: refuse, aggregate: refuse, create: refuse, update: refuse, remove: refuse,
  } as unknown as McpDataBridge;
}

async function call(bridge: McpDataBridge, name: string, args: Record<string, unknown>): Promise<string> {
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } };
  const res = await new MCPServerRuntime({ name: 't', version: '1.0.0' }).handleHttpRequest(new Request('http://localhost/api/v1/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(body),
  }), { bridge, parsedBody: body });
  const json: any = await res.json();
  expect(json.result.isError).toBe(true);
  return json.result.content[0].text;
}

const EXPAND = { expand: ['room'] };

describe('a bridge that says why an object is not served', () => {
  it('describe_object answers the sentence alone, where a hidden name is "not found"', async () => {
    expect(await call(makeBridge(), 'describe_object', { objectName: 'leave' })).toBe(WHY);
    expect(await call(makeBridge(), 'describe_object', { objectName: 'hidden' })).toBe('Object "hidden" not found');
  });

  it('a read with `expand` keeps its code and status and gives the sentence', async () => {
    expect(JSON.parse(await call(makeBridge(), 'query_records', { objectName: 'leave', ...EXPAND })).error)
      .toEqual({ code: 'OBJECT_NOT_FOUND', message: WHY, status: 404 });
    expect(JSON.parse(await call(makeBridge(), 'query_records', { objectName: 'hidden', ...EXPAND })).error.message)
      .toContain("'hidden'");
  });

  it('a failure that is no such answer is never given as a reason', async () => {
    const down = Object.assign(new Error('store down'), { status: 503 });
    expect(JSON.parse(await call(makeBridge(down), 'query_records', { objectName: 'leave', ...EXPAND })).error.message).toContain("'leave'");
  });

  it('a read refused for its own fault says of the object what it says of a hidden one', async () => {
    const [told, hidden] = await Promise.all(['leave', 'hidden'].map(async (objectName) => JSON.parse(await call(makeBridge(), 'query_records', { objectName }))));
    expect(told.error).toEqual(hidden.error);
    expect(told.notRecorded).toEqual({ object: 'leave' });
    expect(told.ifNotRecorded).toEqual(hidden.ifNotRecorded);
  });
});
