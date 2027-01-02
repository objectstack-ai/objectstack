// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47976] A package of 25 MB installs through POST /marketplace/install-local
// at default settings. The door reads its body under its own bound of 32 MiB;
// every other route keeps the transport's 10 MiB, and a caller who may not
// install is answered before the body is read.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { defineStack } from '@objectstack/spec';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';

const MIB = 1024 * 1024;
const BOUND = 32 * MIB;
const ROUTE = '/api/v1/marketplace/install-local';
/** The cases send 25 to 33 MB through a booted stack; a ceiling for a loaded machine, not a claim about speed. */
const LARGE_BODY_LIMIT_MS = 60_000;

const host = defineStack({
  manifest: { id: 'com.qa.bound.host', namespace: 'qabound', name: 'qa_bound_host', version: '1.0.0', type: 'app' },
  objects: [{ name: 'qabound_item', label: 'Item', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } }],
} as never);

/** An install body of exactly `bytes`, its weight in the script of one action. */
function bodyOf(id: string, ns: string, bytes: number): string {
  const body = (source: string) => JSON.stringify({
    manifest: {
      id, namespace: ns, name: id.split('.').join('_'), version: '1.0.0', type: 'app', scope: 'project',
      engines: { protocol: `^${PROTOCOL_MAJOR}` },
      objects: [{ name: `${ns}_order`, label: 'Order', sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } }],
      actions: [{ name: 'weigh', label: 'Weigh', type: 'script', objectName: `${ns}_order`, body: { language: 'js', source } }],
    },
  });
  const start = 'return { ok: true }; // ';
  return body(start + 'x'.repeat(bytes - body(start).length));
}

describe('[#47976] the install door reads a package under its own bound', () => {
  let stack: VerifyStack;
  let admin: string;
  let dir: string;

  const post = async (path: string, body: string | ReadableStream, headers: Record<string, string> = {}) => {
    const res = await (stack as any).raw(path, {
      method: 'POST', body, duplex: 'half',
      headers: {
        'content-type': 'application/json',
        ...(typeof body === 'string' ? { 'content-length': String(body.length) } : {}),
        ...headers,
      },
    });
    return { status: res.status as number, body: (await res.json().catch(() => null)) as any };
  };
  const signedIn = () => ({ authorization: `Bearer ${admin}` });
  /** `text` sent in pieces with no declared length. */
  const undeclared = (text: string) => {
    let at = 0;
    return new ReadableStream({
      pull(controller) {
        if (at >= text.length) return controller.close();
        controller.enqueue(new TextEncoder().encode(text.slice(at, at + MIB)));
        at += MIB;
      },
    });
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dogfood-install-bound-'));
    stack = await bootStack(host as never, {
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'installs') })],
    });
    admin = await stack.signIn();
  }, 300_000);
  afterAll(async () => {
    await stack?.stop().catch(() => undefined);
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('installs a package of 25 MB, with its action on its object', async () => {
    const answer = await post(ROUTE, bodyOf('com.qa.bound.large', 'qalarge', 25_000_000), signedIn());
    expect(answer.status, JSON.stringify(answer.body)?.slice(0, 2000)).toBe(200);
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    expect(ql.registry.getObject('qalarge_order').actions.map((a: any) => a.name)).toEqual(['weigh']);
  }, LARGE_BODY_LIMIT_MS);

  it.each([['declared', false], ['not declared', true]])('refuses a body over 32 MiB with its size and the bound, length %s', async (_label, streamed) => {
    const text = bodyOf('com.qa.bound.over', 'qaover', BOUND + 1);
    const answer = await post(ROUTE, streamed ? undeclared(text) : text, signedIn());
    expect([answer.status, answer.body?.success, answer.body?.error?.code]).toEqual([413, false, 'PAYLOAD_TOO_LARGE']);
    expect(answer.body.error.message).toContain(`up to 32.0 MiB (${BOUND} bytes)`);
    expect(answer.body.error.message).toContain(streamed ? 'is larger than that' : `is 32.0 MiB (${BOUND + 1} bytes)`);
    expect(answer.body.error.message).toContain('OS_HTTP_MAX_BODY_BYTES');
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    expect(ql.registry.getObject('qaover_order')).toBeUndefined();
  }, LARGE_BODY_LIMIT_MS);

  it('answers a caller without a session before it reads the body', async () => {
    let pulled = 0;
    const endless = new ReadableStream({ pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(MIB)); } }, { highWaterMark: 0 });
    const answer = await post(ROUTE, endless, { 'content-length': String(25_000_000) });
    expect([answer.status, pulled]).toEqual([401, 0]);
  });

  it.each([
    '/api/v1/packages',
    '/api/v1/data/qabound_item',
  ])('POST %s keeps the limit of 10 MiB', async (path) => {
    const answer = await post(path, JSON.stringify({ name: 'x'.repeat(11 * MIB) }), signedIn());
    expect([path, answer.status, JSON.stringify(answer.body)]).toEqual([path, 413, expect.stringContaining('PAYLOAD_TOO_LARGE')]);
  }, LARGE_BODY_LIMIT_MS);
});
