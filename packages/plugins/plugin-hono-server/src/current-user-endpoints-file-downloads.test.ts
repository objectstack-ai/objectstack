// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46121 — `/auth/me/permissions` carries `fileDownloadsRestricted` only when
 * the caller's organization restricts downloads, and [#46319]
 * `watermarkedCopiesOffered` only when it offers watermarked copies.
 */

import { describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { MePermissionsResponseSchema } from '@objectstack/spec/api';
import { FILE_DOWNLOAD_CONTROL_SERVICE } from '@objectstack/spec/contracts';
import { registerCurrentUserEndpoints } from './current-user-endpoints.js';

async function bodyWith(control?: {
    isRestricted(query: { organizationId?: string }): Promise<boolean>;
    watermarkedCopy?: { isOffered(query: { organizationId?: string }): Promise<boolean> };
}) {
    const services: Record<string, unknown> = {
        auth: { api: { getSession: async () => ({ user: { id: 'u1', email: 'member@example.com' }, session: {} }) } },
        objectql: {
            find: async (object: string) => (object === 'sys_user' ? [{ id: 'u1', email: 'member@example.com' }] : []),
            registry: { getAllApps: () => [], getAllObjects: () => [] },
            getSchema: () => undefined,
        },
        metadata: { list: async () => [] },
        security: {
            resolvePermissionSetsForContext: async () => [
                { name: 'member', objects: { contract: { allowRead: true } } },
            ],
        },
        ...(control ? { [FILE_DOWNLOAD_CONTROL_SERVICE]: control } : {}),
    };
    const warn = vi.fn();
    const app = new Hono();
    registerCurrentUserEndpoints({
        rawApp: app,
        ctx: {
            logger: { debug() {}, warn },
            getService: <T,>(name: string): T => {
                if (!(name in services)) throw new Error(`[Kernel] Service '${name}' not found`);
                return services[name] as T;
            },
        },
    });
    const body = await (await app.request('http://localhost/api/v1/auth/me/permissions')).json() as Record<string, any>;
    expect(MePermissionsResponseSchema.safeParse(body).error?.issues ?? []).toEqual([]);
    return { body, warn };
}

describe('[#46121] /auth/me/permissions carries fileDownloadsRestricted', () => {
    it('has no such key where the restriction is not offered, or not turned on', async () => {
        expect(Object.keys((await bodyWith()).body)).not.toContain('fileDownloadsRestricted');
        expect(Object.keys((await bodyWith({ isRestricted: async () => false })).body)).not.toContain('fileDownloadsRestricted');
    });

    it('is true when it is turned on, asked for the caller\'s organization', async () => {
        const isRestricted = vi.fn(async () => true);
        const { body } = await bodyWith({ isRestricted });
        expect(body.fileDownloadsRestricted).toBe(true);
        expect(isRestricted).toHaveBeenCalledWith(body.tenantId ? { organizationId: body.tenantId } : {});
    });

    it('is true, and says so in the log, when the switch cannot be read', async () => {
        const { body, warn } = await bodyWith({ isRestricted: async () => { throw new Error('down'); } });
        expect(body.fileDownloadsRestricted).toBe(true);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('fileDownloadsRestricted could not be resolved'), { err: 'down' });
    });
});

describe('[#46319] /auth/me/permissions carries watermarkedCopiesOffered', () => {
    const isRestricted = async () => false;

    it('has no such key where nobody offers a copy, it is not turned on, or the switch cannot be read', async () => {
        for (const control of [
            undefined,
            { isRestricted },
            { isRestricted, watermarkedCopy: { isOffered: async () => false } },
            { isRestricted, watermarkedCopy: { isOffered: async () => { throw new Error('down'); } } },
        ]) {
            expect(Object.keys((await bodyWith(control)).body)).not.toContain('watermarkedCopiesOffered');
        }
    });

    it('is true when it is turned on, whether downloads are restricted or not', async () => {
        const isOffered = vi.fn(async () => true);
        const { body } = await bodyWith({ isRestricted, watermarkedCopy: { isOffered } });
        expect(body.watermarkedCopiesOffered).toBe(true);
        expect(body).not.toHaveProperty('fileDownloadsRestricted');
        expect(isOffered).toHaveBeenCalledWith(body.tenantId ? { organizationId: body.tenantId } : {});
    });
});
