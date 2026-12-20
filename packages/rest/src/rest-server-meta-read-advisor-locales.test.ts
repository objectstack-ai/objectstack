// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42072] Every `/meta` by-name read states the caller's user-text locales
 * (`userTextLocalesOf`: the request's locale, then the workspace default) to
 * the protocol, so a host's read advisor answers in them: the cached item read
 * (`getMetaItemCached`), the uncached item read (`getMetaItem`, the active
 * read and not only `?state=draft`), and the layered read
 * (`getMetaItemLayered`). Before, only the draft read stated them.
 *
 * The cached arm's validator: the protocol hashes the served item, whose
 * `_diagnostics` carries the advisories, so a body composed in another
 * language answers another `etag` (pinned in `@objectstack/metadata-protocol`,
 * `metadata-read-advisor.test.ts`). Here the stub's `etag` follows the
 * language it was asked in, as that hash does, and the door is pinned to
 * answer the second language in full, never a `304` for the first one's
 * validator.
 */

import { describe, it, expect, vi } from 'vitest';
// The route modules load ObjectQL lazily; pay that load at collection, never in a clocked case.
import '@objectstack/objectql';
import { userTextLocalesOf } from '@objectstack/core';
// `.js` on purpose — NodeNext resolution requires the extension.
import { RestServer } from './rest-server.js';

const ITEM = '/api/v1/meta/:type/:name';
const TEMPLATE = { name: 'acme.welcome', label: 'Welcome', subject: 'hi', bodyHtml: '<p>hi</p>' };

function mockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
        use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
    };
}

function mockRes() {
    const res: any = {
        statusCode: 200,
        _headers: {} as Record<string, string>,
        json: vi.fn(function (this: any, body: any) { this._body = body; return this; }),
        send: vi.fn(function (this: any) { return this; }),
        write: vi.fn(function (this: any) { return true; }),
        end: vi.fn(function (this: any) { return this; }),
        setHeader: vi.fn(function (this: any) { return this; }),
        status: vi.fn(function (this: any, code: number) { this.statusCode = code; return this; }),
        header: vi.fn(function (this: any, k: string, v: string) { this._headers[k] = v; return this; }),
    };
    return res;
}

/** The served advisory, in the first locale the read states. */
const advised = (request: { userTextLocales?: readonly string[] }) => ({
    ...TEMPLATE,
    _diagnostics: {
        valid: true,
        warnings: [{ path: 'subject', message: `[${request.userTextLocales?.[0] ?? 'default'}] advisory` }],
    },
});

function boot(options: { enableCache: boolean }) {
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({
            version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' },
        }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn().mockResolvedValue({ items: [] }),
        getMetaItem: vi.fn(async (request: any) => ({
            type: 'email_template', name: 'acme.welcome', item: advised(request), lock: 'none',
        })),
        getMetaItemCached: vi.fn(async (request: any) => ({
            data: advised(request),
            etag: { value: `e-${(request.userTextLocales ?? []).join('+')}`, weak: false },
        })),
        getMetaItemLayered: vi.fn(async (request: any) => ({
            type: 'email_template', name: 'acme.welcome', code: null, overlay: null,
            effective: TEMPLATE, _diagnostics: advised(request)._diagnostics,
        })),
    };
    const rest = new RestServer(
        mockServer() as any,
        protocol as any,
        { api: { requireAuth: false }, metadata: { enableCache: options.enableCache } } as any,
    );
    // The caller's languages live on the resolved context, never the query.
    let caller: Record<string, unknown> = { isSystem: true, userId: 'u1', locale: 'zh-CN', workspaceLocale: 'en' };
    (rest as any).resolveExecCtx = async () => caller;
    rest.registerRoutes();

    const drive = async (path: string, query: Record<string, unknown>, headers: Record<string, string> = {}) => {
        const found = (rest as any).getRoutes().find((r: any) => r.method === 'GET' && r.path === path);
        if (!found) throw new Error(`route not registered: GET ${path}`);
        const res = mockRes();
        await found.handler({
            method: 'GET', path, params: { type: 'email_template', name: 'acme.welcome' }, query, headers, body: {},
        } as any, res);
        return { status: res.statusCode, body: res.json.mock.calls.at(-1)?.[0], etag: res._headers.ETag as string | undefined };
    };
    const setCaller = (next: Record<string, unknown>) => { caller = next; };
    return { protocol, drive, setCaller };
}

const ZH = userTextLocalesOf({ locale: 'zh-CN', workspaceLocale: 'en' });

describe('[#42072] every by-name read states the caller\'s user-text locales', () => {
    it('the ladder this file reads is the request locale, then the workspace default', () => {
        expect(ZH.length).toBeGreaterThan(0);
        expect(ZH[0]).toMatch(/^zh/);
    });

    it('the cached item read hands them to `getMetaItemCached`', async () => {
        const { protocol, drive } = boot({ enableCache: true });
        const answer = await drive(ITEM, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.getMetaItemCached).toHaveBeenCalledTimes(1);
        expect(protocol.getMetaItemCached.mock.calls[0][0].userTextLocales).toEqual(ZH);
    });

    it('the uncached active read hands them to `getMetaItem`', async () => {
        const { protocol, drive } = boot({ enableCache: false });
        const answer = await drive(ITEM, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.getMetaItem.mock.calls[0][0].state).toBeUndefined();
        expect(protocol.getMetaItem.mock.calls[0][0].userTextLocales).toEqual(ZH);
    });

    it('the layered read hands them to `getMetaItemLayered`', async () => {
        const { protocol, drive } = boot({ enableCache: false });
        const answer = await drive(`${ITEM}/layers`, {});
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(protocol.getMetaItemLayered.mock.calls[0][0].userTextLocales).toEqual(ZH);
    });

    it('the cached arm answers a second language in full, never a 304 for the first one\'s validator', async () => {
        const { drive, setCaller } = boot({ enableCache: true });
        const first = await drive(ITEM, {});
        expect(first.status).toBe(200);
        expect(first.etag).toBeDefined();

        // Control: the same caller sending the first validator is a 304.
        const again = await drive(ITEM, {}, { 'if-none-match': first.etag! });
        expect(again.status).toBe(304);

        setCaller({ isSystem: true, userId: 'u1', locale: 'fr', workspaceLocale: 'en' });
        const second = await drive(ITEM, {}, { 'if-none-match': first.etag! });
        expect(second.status).toBe(200);
        expect(second.etag).not.toBe(first.etag);
    });
});
