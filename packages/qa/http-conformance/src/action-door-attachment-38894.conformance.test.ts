// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38894, ruling A] A declared `type: 'api'` action delivers a FILE through
 * the REST action door, over a real transport.
 *
 * The REST door relays a target's `2xx` answer that carries
 * `Content-Disposition: attachment` byte for byte; every other non-JSON `2xx`
 * stays the door's `502`. The door answers such a file as a `Response`
 * (`HttpDispatcherResult.result`), and each transport must write it as it is:
 *
 *  - **self-hosted**: `HonoServerPlugin` + `createDispatcherPlugin`, the
 *    composition `objectstack serve` runs, where the dispatcher's own
 *    `/actions` mounts write the answer (`dispatcher-plugin.ts`), over a real
 *    socket;
 *  - **catch-all**: `createHonoApp` over the same kind of kernel, whose
 *    catch-all writes a domain's `Response` as it is (`@objectstack/hono`).
 *
 * The target is a plain route on the kernel's `http.server` (the forward goes
 * in-process into that server's raw app), answering a binary body whose bytes
 * a text decode would mangle. What this pins, on both transports: the bytes
 * and the four file headers arrive unchanged; a non-attachment non-JSON `2xx`
 * answers `502`; a caller the door refuses gets the refusal and the target is
 * never called. The door's gates and the MCP door's `502` are pinned over
 * fakes in `packages/runtime/src/domains/api-action-forward.test.ts`.
 *
 * The print action end to end: the real `PrintServicePlugin` mounts its door
 * (`POST /api/v1/print/records`, `service-print`'s own route), and a declared
 * print action shaped as an app declares one (`recordIdParam` plus
 * `bodyExtra`) reaches it through the REST action door. The composed
 * service's whole `printRecordToPdf` verb is replaced by a stub (no browser
 * runs here), so its own checks and rendering do not run: the route's own
 * answer, `Content-Type` and `Content-Disposition` included, is what arrives.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { LiteKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createDispatcherPlugin } from '@objectstack/runtime';
import { createHonoApp } from '@objectstack/hono';
import { PrintServicePlugin, type IPrintService, type PrintRecordRequest } from '@objectstack/service-print';
import type { IHttpServer } from '@objectstack/spec/contracts';
import { installDefaultOrganization } from './default-organization.testkit.js';

const BOOT_TIMEOUT = 60_000;
const API = '/api/v1';
const OBJECT = 'c38894_doc';
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0xfe, 0x80, 0x0d, 0x0a, 0xc3, 0x28, 0x7f]);
const DISPOSITION = 'attachment; filename="invoice.pdf"; filename*=UTF-8\'\'%E5%8F%91%E7%A5%A8.pdf';
const PRINT_ENV_KEYS = ['OS_PRINT_CHROMIUM_PATH', 'OS_PRINT_BROWSER_ENDPOINT', 'OS_PRINT_CONSOLE_URL'];
/** The print action's constant body fields, as the showcase's Generate PDF declares them. */
const PRINT_BODY = { app: 'com.test.c38894', object: OBJECT, page: 'c38894_doc_print' };
/** The name the stub print gives its PDF, and the disposition the print route writes for it. */
const PRINT_FILENAME = '发票 INV-1.pdf';
const PRINT_DISPOSITION = 'attachment; filename="__ INV-1.pdf"; filename*=UTF-8\'\'%E5%8F%91%E7%A5%A8%20INV-1.pdf';

const ACTIONS = [
    {
        name: 'print_pdf', label: 'Generate PDF', objectName: OBJECT, type: 'api', method: 'POST', target: `${API}/print/records`,
        execution: 'perRecord', recordIdParam: 'recordId', bodyExtra: PRINT_BODY,
    },
    { name: 'download_pdf', label: 'Download', objectName: OBJECT, type: 'api', method: 'POST', target: `${API}/c38894/file` },
    { name: 'download_csv', label: 'CSV', objectName: OBJECT, type: 'api', method: 'POST', target: `${API}/c38894/csv` },
    { name: 'export_json', label: 'JSON export', objectName: OBJECT, type: 'api', method: 'POST', target: `${API}/c38894/json` },
    {
        name: 'download_gated', label: 'Gated', objectName: OBJECT, type: 'api', method: 'POST', target: `${API}/c38894/file`,
        requiredPermissions: ['c38894_download'],
    },
];

/**
 * The objects the authz resolver reads on every request, with only the columns
 * it reads, registered after boot (the shape `conformance.integration.test.ts`
 * spells, for the same reason: this stack stubs the `auth` service instead of
 * composing the auth and security plugins).
 */
const authzResolverObjects = [
  {
    owner: '@objectstack/plugin-auth',
    def: {
      name: 'sys_user',
      label: 'User',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        email: { name: 'email', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-auth',
    def: {
      name: 'sys_member',
      label: 'Member',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        user_id: { name: 'user_id', type: 'text' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
        role: { name: 'role', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-security',
    def: {
      name: 'sys_user_position',
      label: 'User Position',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        user_id: { name: 'user_id', type: 'text' as const },
        position: { name: 'position', type: 'text' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-security',
    def: {
      name: 'sys_user_permission_set',
      label: 'User Permission Set',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        user_id: { name: 'user_id', type: 'text' as const },
        permission_set_id: { name: 'permission_set_id', type: 'text' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
      },
    },
  },
  {
    owner: '@objectstack/plugin-security',
    def: {
      name: 'sys_position',
      label: 'Position',
      fields: {
        id: { name: 'id', type: 'text' as const, primaryKey: true },
        name: { name: 'name', type: 'text' as const },
        active: { name: 'active', type: 'boolean' as const },
        organization_id: { name: 'organization_id', type: 'text' as const },
      },
    },
  },
] as const;

interface Door {
    kernel: LiteKernel;
    send: (path: string, init?: RequestInit) => Promise<Response>;
    targetCalls: () => number;
    /** Every print the composed print service was asked for, with the caller it ran as. */
    prints: Array<{ request: PrintRecordRequest; userId: unknown }>;
    /** A record of {@link OBJECT} to print. */
    recordId: string;
}

async function boot(shape: 'self-hosted' | 'catch-all'): Promise<Door> {
    let calls = 0;
    const prints: Door['prints'] = [];
    const kernel = new LiteKernel();
    kernel.use(new ObjectQLPlugin());
    // Every request is a signed-in member (the transport is under test, not sign-in).
    kernel.use({
        metadata: { name: 'test-auth', version: '1.0.0' },
        init: (c: any) => c.registerService('auth', { api: { getSession: async () => ({ user: { id: 'u_member' } }) } }),
    } as any);
    kernel.use(new HonoServerPlugin({ port: 0 }));
    // The standalone transport with its default security headers on: a relayed
    // file carries them as every other answer does.
    if (shape === 'self-hosted') kernel.use(createDispatcherPlugin({ prefix: API }));
    const target: Plugin = {
        name: 'com.test.c38894-target',
        version: '0.0.0',
        init: () => undefined,
        start: (c: PluginContext) => {
            const server = c.getService<IHttpServer>('http.server');
            server.post(`${API}/c38894/file`, async (_req, res) => {
                calls++;
                res.status(200);
                res.header('Content-Type', 'application/pdf');
                res.header('Content-Disposition', DISPOSITION);
                res.header('Cache-Control', 'no-store');
                res.header('X-Content-Type-Options', 'nosniff');
                await res.send(PDF);
            });
            // The data export's `format=json` shape: JSON under an attachment disposition.
            server.post(`${API}/c38894/json`, async (_req, res) => {
                calls++;
                res.status(200);
                res.header('Content-Disposition', 'attachment; filename="rows.json"');
                res.json({ success: true, data: [{ id: 1 }, { id: 2 }] });
            });
            server.post(`${API}/c38894/csv`, async (_req, res) => {
                calls++;
                res.status(200);
                await res.send('id,name\n1,ada\n');
            });
        },
    };
    kernel.use(target);
    // The real print door, mounted on `http.server` at `kernel:ready`.
    kernel.use(new PrintServicePlugin());
    await kernel.bootstrap();

    // No browser runs here: the composed service's whole `printRecordToPdf`
    // verb is a stub, and everything around it (the print route, its answer
    // and headers) is real.
    const print = kernel.getService<IPrintService>('print');
    print.printRecordToPdf = async (request, context) => {
        prints.push({ request, userId: context.userId });
        return { pdf: PDF, size: PDF.byteLength, filename: PRINT_FILENAME, contentType: 'application/pdf' };
    };

    const ql = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    ql.registerDriver(driver as never, true);
    ql.registerObject({ name: OBJECT, label: 'Doc', fields: { title: { type: 'text', label: 'Title' } }, actions: ACTIONS } as never);
    await ql.syncObjectSchema(OBJECT);
    for (const o of authzResolverObjects) ql.registry.registerObject(o.def as never, o.owner);
    await installDefaultOrganization(ql as never);
    const recordId = String(((await ql.insert(OBJECT, { title: 'INV-1' })) as { id: unknown }).id);

    let send: Door['send'];
    if (shape === 'catch-all') {
        const app = createHonoApp({ kernel: kernel as never, prefix: API, cors: false });
        send = async (path, init) => app.request(`http://localhost${path}`, init);
    } else {
        const server = kernel.getService<IHttpServer>('http.server');
        const base = `http://127.0.0.1:${server.getPort!()}`;
        send = (path, init) => fetch(`${base}${path}`, init);
    }
    return { kernel, send, targetCalls: () => calls, prints, recordId };
}

const call = (body: unknown = {}): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer member' },
    body: JSON.stringify(body),
});

describe.each(['self-hosted', 'catch-all'] as const)('[#38894] the REST action door relays an attachment on the %s transport', (shape) => {
    let door: Door;
    const savedEnv: Record<string, string | undefined> = {};
    beforeAll(async () => {
        for (const k of PRINT_ENV_KEYS) {
            savedEnv[k] = process.env[k];
            delete process.env[k];
        }
        door = await boot(shape);
    }, BOOT_TIMEOUT);
    afterAll(async () => {
        await Promise.race([door?.kernel.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
        for (const k of PRINT_ENV_KEYS) {
            if (savedEnv[k] === undefined) delete process.env[k];
            else process.env[k] = savedEnv[k];
        }
    });

    it('a declared print action answers the print route\'s PDF as an attachment', async () => {
        const before = door.prints.length;
        const res = await door.send(`${API}/actions/${OBJECT}/print_pdf`, call({ recordId: door.recordId }));
        const bytes = new Uint8Array(await res.arrayBuffer());
        expect(res.status, new TextDecoder().decode(bytes)).toBe(200);
        expect(bytes).toEqual(PDF);
        expect(res.headers.get('content-type')).toBe('application/pdf');
        expect(res.headers.get('content-disposition')).toBe(PRINT_DISPOSITION);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
        // The route printed exactly the request the declaration assembles, as the caller.
        expect(door.prints.slice(before)).toEqual([
            { request: { ...PRINT_BODY, recordId: door.recordId }, userId: 'u_member' },
        ]);
    });

    it('a 2xx attachment arrives with identical bytes, status and file headers', async () => {
        const before = door.targetCalls();
        const res = await door.send(`${API}/actions/${OBJECT}/download_pdf`, call());
        const bytes = new Uint8Array(await res.arrayBuffer());
        expect(res.status, new TextDecoder().decode(bytes)).toBe(200);
        expect(door.targetCalls()).toBe(before + 1);
        expect(bytes).toEqual(PDF);
        expect(res.headers.get('content-type')).toBe('application/pdf');
        expect(res.headers.get('content-disposition')).toBe(DISPOSITION);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
        if (shape === 'self-hosted') {
            // The dispatcher's security headers ride the file as every answer.
            expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
            expect(res.headers.get('x-frame-options')).toBe('DENY');
        }
    });

    it('a 2xx JSON answer under an attachment disposition keeps the JSON path: the envelope, never a file', async () => {
        const res = await door.send(`${API}/actions/${OBJECT}/export_json`, call());
        expect(res.headers.get('content-disposition')).toBeNull();
        expect(res.headers.get('content-type')).toContain('application/json');
        const body = (await res.json()) as any;
        expect(res.status, JSON.stringify(body)).toBe(200);
        expect(body.success).toBe(true);
        expect(body.data).toEqual([{ id: 1 }, { id: 2 }]);
    });

    it('a 2xx non-JSON answer that is not an attachment still answers the door\'s 502', async () => {
        const res = await door.send(`${API}/actions/${OBJECT}/download_csv`, call());
        const body = (await res.json()) as any;
        expect(res.status).toBe(502);
        // The content type is the transport's (Hono's `send` of a string writes
        // `text/html`); what the door decides is that it is not JSON.
        expect(body.error.code).toBe('EXTERNAL_SERVICE_ERROR');
        expect(body.error.message).toContain('not JSON');
        expect(res.headers.get('content-disposition')).toBeNull();
    });

    it('a caller the door refuses gets the refusal, never the file, and the target is never called', async () => {
        const before = door.targetCalls();
        const res = await door.send(`${API}/actions/${OBJECT}/download_gated`, call());
        expect(res.headers.get('content-disposition')).toBeNull();
        const body = (await res.json()) as any;
        expect(res.status, JSON.stringify(body)).toBe(403);
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('PERMISSION_DENIED');
        expect(door.targetCalls()).toBe(before);
    });
});
