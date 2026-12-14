// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39179] A declared print action on a HOSTED environment kernel: the PDF is
 * answered by the runtime dispatcher's `/print` domain behind the REST action
 * door, end to end.
 *
 * The composition is a hosting distribution's in miniature. The host kernel
 * owns the transport: a `createHonoApp` catch-all over the host kernel, which
 * the host also registers as its `http.server` raw app, and a
 * `kernel-resolver` that places a request carrying the environment header on
 * the environment's kernel. The environment's kernel owns no `http.server`; it
 * composes the real `PrintServicePlugin`, whose door is therefore reachable
 * only as the service's `handlePrintDoor` member, through the dispatcher's
 * `/print` domain.
 *
 * The path a click takes, every hop real but the render:
 *  1. `POST /api/v1/actions/OBJECT/print_pdf` reaches the host's catch-all and
 *     is placed on the environment's kernel, where the REST action door loads
 *     the declared action;
 *  2. the door forwards `POST /api/v1/print/records` into the host's raw app
 *     (the environment owns no transport), placed in the same environment;
 *  3. the catch-all hands it to the `/print` domain, which calls the
 *     environment's `handlePrintDoor`, the print route's own registration;
 *  4. the route answers the PDF as an attachment, and the action door relays it
 *     byte for byte.
 *
 * `printRecordToPdf` on the composed service is replaced, since no browser
 * runs here: that replaces the whole verb (validation, the page lookup, the
 * caller's read, the session and the render), so what this pins is the route,
 * the domain and the door. The verb's own refusals are pinned in
 * `@objectstack/service-print`'s suite and its dogfood suite. The kernel's own
 * `http.server` mount behind the same door is pinned in
 * `action-door-attachment-38894.conformance.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { LiteKernel, ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { createHonoApp } from '@objectstack/hono';
import { PrintServicePlugin, type IPrintService, type PrintRecordRequest } from '@objectstack/service-print';
import { installDefaultOrganization } from './default-organization.testkit.js';

const BOOT_TIMEOUT = 60_000;
const API = '/api/v1';
const OBJECT = 'c39179_doc';
const ENVIRONMENT = 'x-environment-id';
const TENANT_ENV = 'env_c39179';
/** Bytes that are not valid UTF-8: a text decode anywhere on the way would change them. */
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a, 0xc3, 0x28, 0xe2, 0x82, 0x7f]);
const PRINT_ENV_KEYS = ['OS_PRINT_CHROMIUM_PATH', 'OS_PRINT_BROWSER_ENDPOINT', 'OS_PRINT_CONSOLE_URL'];
const PRINT_BODY = { app: 'com.test.c39179', object: OBJECT, page: 'c39179_doc_print' };
const PRINT_FILENAME = '报价 Q-1.pdf';
/** The print route's header for {@link PRINT_FILENAME}: the ASCII fallback, then the RFC 5987 form. */
const PRINT_DISPOSITION = `attachment; filename="__ Q-1.pdf"; filename*=UTF-8''${encodeURIComponent(PRINT_FILENAME)}`;

const ACTIONS = [
  {
    name: 'print_pdf', label: 'Generate PDF', objectName: OBJECT, type: 'api', method: 'POST', target: `${API}/print/records`,
    execution: 'perRecord', recordIdParam: 'recordId', bodyExtra: PRINT_BODY,
  },
];

/** The identity rows the caller resolution reads, with only the columns it reads (the 38894 pin's set). */
const authzResolverObjects = [
  ['@objectstack/plugin-auth', 'sys_user', { email: 'text' }],
  ['@objectstack/plugin-auth', 'sys_member', { user_id: 'text', organization_id: 'text', role: 'text' }],
  ['@objectstack/plugin-security', 'sys_user_position', { user_id: 'text', position: 'text', organization_id: 'text' }],
  ['@objectstack/plugin-security', 'sys_user_permission_set', { user_id: 'text', permission_set_id: 'text', organization_id: 'text' }],
  ['@objectstack/plugin-security', 'sys_position', { name: 'text', active: 'boolean', organization_id: 'text' }],
] as const;

/** Every request is a signed-in member: the route and the door are under test, not sign-in. */
const memberAuth: Plugin = {
  name: 'com.test.c39179-auth',
  version: '0.0.0',
  init: (c: PluginContext) => c.registerService('auth', { api: { getSession: async () => ({ user: { id: 'u_member' } }) } }),
};

interface Hosted {
  host: ObjectKernel;
  tenant: LiteKernel;
  send: (path: string, init: RequestInit) => Promise<Response>;
  prints: Array<{ request: PrintRecordRequest; userId: unknown }>;
  memberCalls: () => number;
  recordId: string;
}

async function bootHosted(): Promise<Hosted> {
  // The environment's kernel: data, the member's auth, the real print plugin, NO http.server.
  const tenant = new LiteKernel({ logger: { level: 'silent' } } as never);
  tenant.use(new ObjectQLPlugin());
  tenant.use(memberAuth);
  tenant.use(new PrintServicePlugin());
  await tenant.bootstrap();

  const prints: Hosted['prints'] = [];
  const print = tenant.getService<IPrintService & { handlePrintDoor?: (r: Request) => Promise<Response> }>('print');
  print.printRecordToPdf = async (request, context) => {
    prints.push({ request, userId: context.userId });
    return { pdf: PDF, size: PDF.byteLength, filename: PRINT_FILENAME, contentType: 'application/pdf' };
  };
  // Count the member's calls: the domain reads it per request.
  const member = print.handlePrintDoor!;
  let calls = 0;
  (print as { handlePrintDoor?: unknown }).handlePrintDoor = async (r: Request) => {
    calls++;
    return member(r);
  };

  const ql = tenant.getService<ObjectQL>('objectql');
  const driver = new SqliteWasmDriver({ filename: ':memory:' });
  await driver.connect();
  ql.registerDriver(driver as never, true);
  ql.registerObject({ name: OBJECT, label: 'Doc', fields: { title: { type: 'text', label: 'Title' } }, actions: ACTIONS } as never);
  await ql.syncObjectSchema(OBJECT);
  for (const [owner, name, columns] of authzResolverObjects) {
    const fields: Record<string, { name: string; type: string; primaryKey?: boolean }> = { id: { name: 'id', type: 'text', primaryKey: true } };
    for (const [column, type] of Object.entries(columns)) fields[column] = { name: column, type };
    ql.registry.registerObject({ name, label: name, fields } as never, owner);
  }
  await installDefaultOrganization(ql as never);
  const recordId = String(((await ql.insert(OBJECT, { title: 'Q-1' })) as { id: unknown }).id);

  // The host kernel: the transport and the resolver, no data and no print service of its own.
  // An `ObjectKernel`, as a hosting distribution runs: the dispatcher reads the
  // transport slot through its async accessor, which a `LiteKernel` lacks.
  let rawApp: { request: (url: string, init?: RequestInit) => Promise<Response> } | undefined;
  const host = new ObjectKernel({ logger: { level: 'silent' }, skipSystemValidation: true } as never);
  await host.use(memberAuth);
  await host.use({
    name: 'com.test.c39179-host-transport',
    version: '0.0.0',
    init: (c: PluginContext) => {
      c.registerService('kernel-resolver', {
        resolveKernel: async (context: any) => {
          const headers = context?.request?.headers;
          const env = typeof headers?.get === 'function' ? headers.get(ENVIRONMENT) : headers?.[ENVIRONMENT];
          if (env !== TENANT_ENV) return undefined;
          context.environmentId = TENANT_ENV;
          return tenant;
        },
      });
      // The host's `http.server`, whose raw app is the catch-all below: a
      // same-origin forward is injected into it like any request it receives.
      c.registerService('http.server', { getRawApp: () => rawApp });
    },
  } as Plugin);
  await host.bootstrap();
  const app = createHonoApp({ kernel: host as never, prefix: API, cors: false });
  rawApp = { request: async (url, init) => app.request(url, init) };

  return {
    host,
    tenant,
    send: async (path, init) => app.request(`http://localhost${path}`, init),
    prints,
    memberCalls: () => calls,
    recordId,
  };
}

describe('[#39179] a declared print action on a hosted environment kernel answers the PDF through the /print domain', () => {
  let hosted: Hosted;
  const savedEnv: Record<string, string | undefined> = {};
  beforeAll(async () => {
    for (const k of PRINT_ENV_KEYS) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }
    hosted = await bootHosted();
  }, BOOT_TIMEOUT);
  afterAll(async () => {
    const stop = (k?: { shutdown(): Promise<void> }) => Promise.race([k?.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
    await stop(hosted?.host);
    await stop(hosted?.tenant);
    for (const k of PRINT_ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
  });

  it('the environment kernel owns no http.server: the print route is reachable only as the service member', () => {
    expect(() => hosted.tenant.getService('http.server')).toThrow();
  });

  it('the action door relays the route\'s PDF, byte for byte, from the member the /print domain called', async () => {
    const before = { prints: hosted.prints.length, member: hosted.memberCalls() };
    const res = await hosted.send(`${API}/actions/${OBJECT}/print_pdf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer member', [ENVIRONMENT]: TENANT_ENV },
      body: JSON.stringify({ recordId: hosted.recordId }),
    });
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(res.status, new TextDecoder().decode(bytes)).toBe(200);
    expect(bytes).toEqual(PDF);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe(PRINT_DISPOSITION);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    // The forward reached the environment's member exactly once, and the route
    // printed the request the declaration assembles, as the caller.
    expect(hosted.memberCalls()).toBe(before.member + 1);
    expect(hosted.prints.slice(before.prints)).toEqual([
      { request: { ...PRINT_BODY, recordId: hosted.recordId }, userId: 'u_member' },
    ]);
  });

  it('control: the same action without the environment header is placed nowhere, and the member is never called', async () => {
    const before = hosted.memberCalls();
    const res = await hosted.send(`${API}/actions/${OBJECT}/print_pdf`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer member' },
      body: JSON.stringify({ recordId: hosted.recordId }),
    });
    expect(res.headers.get('content-disposition')).toBeNull();
    expect(res.status).not.toBe(200);
    expect(hosted.memberCalls()).toBe(before);
  });
});
