// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44895] The install ledger, registered for a boot that only reads the
 * deployment: what the `kernel:ready` rehydrate would load, in its order and by
 * its handshake, with every entry it would not load answered instead of logged,
 * and no other effect.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import '@objectstack/runtime';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';

let root: string;
let ledger: string;
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'installed-packages-reading-'));
    ledger = join(root, 'ledger');
});
afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    vi.unstubAllEnvs();
});

const install = (id: string, manifest: Record<string, unknown> = {}, into = ledger): void => {
    mkdirSync(into, { recursive: true });
    writeFileSync(join(into, `${id}.json`), JSON.stringify({
        packageId: id, versionId: '1.0.0', manifestId: id, version: '1.0.0',
        manifest: { id, name: id, version: '1.0.0', type: 'app', ...manifest },
        installedAt: '2026-01-01T00:00:00.000Z', installedBy: 'admin',
    }));
};

/** A kernel that takes manifests and holds nothing else: any other service asked for is a failure. */
function kernel(register: (m: any, options?: unknown) => void = () => undefined) {
    const registered = vi.fn(register);
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    return {
        registered, logger,
        ctx: {
            hook: vi.fn(), logger,
            getService: (name: string) => {
                if (name === 'manifest') return { register: registered };
                throw new Error(`no ${name}`);
            },
        } as any,
    };
}

const read = (ctx: any, storageDir: string | undefined = ledger) =>
    new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', ...(storageDir ? { storageDir } : {}) })
        .registerInstalledPackagesForReading(ctx);

describe('registerInstalledPackagesForReading (#44895)', () => {
    it('registers each installed package as the marketplace install it is, a declared parent first', async () => {
        install('com.acme.a-module', { type: 'module', dependencies: { 'com.acme.base': '1.x' } });
        install('com.acme.base');
        const { ctx, registered } = kernel();
        const reading = await read(ctx);
        expect(registered.mock.calls.map(([m, options]) => [m.id, options])).toEqual([
            ['com.acme.base', { source: 'marketplace' }],
            ['com.acme.a-module', { source: 'marketplace' }],
        ]);
        expect(reading).toEqual({
            ledger,
            read: [{ id: 'com.acme.base', version: '1.0.0' }, { id: 'com.acme.a-module', version: '1.0.0' }],
            notRead: [],
        });
        expect(ctx.hook).not.toHaveBeenCalled();
    });

    it('answers every entry it could not register, with the reason, and registers the rest', async () => {
        install('com.acme.fine');
        install('com.acme.old', { engines: { protocol: '^3' } });
        install('com.acme.refused');
        writeFileSync(join(ledger, 'null.json'), 'null');
        writeFileSync(join(ledger, 'torn.json'), '{"manifestId": "com.ac');
        const { ctx, logger } = kernel((m) => { if (m.id === 'com.acme.refused') throw new Error('namespace taken'); });
        const reading = await read(ctx);
        expect(reading.read).toEqual([{ id: 'com.acme.fine', version: '1.0.0' }]);
        const byFile = Object.fromEntries(reading.notRead.map((pkg) => [pkg.file, pkg]));
        expect(byFile).toEqual({
            'torn.json': expect.objectContaining({ id: null, reason: 'unreadable_file' }),
            'null.json': expect.objectContaining({ id: null, reason: 'unreadable_file' }),
            'com.acme.old.json': expect.objectContaining({ id: 'com.acme.old', version: '1.0.0', reason: 'incompatible_protocol' }),
            'com.acme.refused.json': expect.objectContaining({ id: 'com.acme.refused', reason: 'not_registered', message: 'namespace taken' }),
        });
        expect(logger.error).not.toHaveBeenCalled();
    });

    it('answers an empty reading when nothing was ever installed, and creates no directory', async () => {
        const { ctx } = kernel();
        expect(await read(ctx)).toEqual({ ledger, read: [], notRead: [] });
        expect(existsSync(ledger)).toBe(false);
    });

    it('reads the ledger the next boot would adopt from the working directory, and copies nothing', async () => {
        const legacy = join(root, '.objectstack', 'installed-packages');
        install('com.acme.earlier', {}, legacy);
        vi.stubEnv('OS_HOME', join(root, 'home'));
        const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
        try {
            const { ctx } = kernel();
            const reading = await read(ctx, '');
            expect(reading).toMatchObject({ ledger: legacy, read: [{ id: 'com.acme.earlier' }] });
        } finally {
            cwd.mockRestore();
        }
        expect(existsSync(join(root, 'home'))).toBe(false);
        expect(readdirSync(legacy)).toEqual(['com.acme.earlier.json']);
    });

    it('names its own directory when the one in the working directory holds no entry to adopt', async () => {
        mkdirSync(join(root, '.objectstack', 'installed-packages'), { recursive: true });
        vi.stubEnv('OS_HOME', join(root, 'home'));
        const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
        try {
            const { ctx } = kernel();
            expect(await read(ctx, '')).toEqual({ ledger: join(root, 'home', 'installed-packages'), read: [], notRead: [] });
        } finally {
            cwd.mockRestore();
        }
    });
});
