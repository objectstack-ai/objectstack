// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D5] The managed install-local answer names every `everyone`
 * suggestion of the package still waiting for an acceptance — the
 * `pendingSuggestions` key — at the real install seam (the plugin's own route,
 * mounted through `start()` + `kernel:ready`).
 *
 * ## The defect, read before the fix
 *
 * An install of a package declaring an `isDefault: true` permission set
 * answered 200 with "App is now available in this runtime", and no key of the
 * answer said that the set is only SUGGESTED for every signed-in member: until
 * a `manage_metadata` holder accepts it, every member without a grant of the
 * set is refused (403) on what it grants. Installing never accepts it (D5:
 * "It is never auto-bound").
 *
 * ## What this file pins
 *
 *  - an install whose body declares an `isDefault` set asks the security
 *    service's listing ONCE, as the system, for the pending rows of the
 *    package, and names each pending `everyone` row on the answer: rule id,
 *    the set, the row id, and where it is accepted (the confirm route with that
 *    id); the note no longer says "available" to everyone;
 *  - a CONTROL install whose body declares no `isDefault` set never asks, and
 *    its answer carries no `pendingSuggestions` key and the unchanged note;
 *  - a row that asks nothing of anyone (accepted, dismissed, `guest`, another
 *    package's) is not named, and when nothing is left the key is omitted;
 *  - no composed security service, or one whose listing throws, omits the key
 *    and the install stands; the throw is said once at `warn`, with its cause;
 *  - the install calls no acceptance verb of the security service.
 *
 * The listing itself — that it reconciles before it reads, and what a pending
 * row is — is plugin-security's, pinned in `suggested-audience-bindings.test.ts`;
 * on the real stack, in the CLI suite
 * `package-install-local-sample-owner.integration.test.ts`.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
// The runtime binder the door's step 1d loads lazily — paid here, at module
// top, never inside a clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import { MarketplaceInstallLocalPlugin } from './marketplace-install-local-plugin.js';
import { installerAuthService, withInstallerGrants } from './install-local-principal.fixtures.js';

const ROUTE = '/api/v1/marketplace/install-local';
const INSTALLER = 'usr_installer';
const APP_ID = 'com.example.helpdesk';
const SET = 'helpdesk_agent';

type Handler = (c: any) => Promise<any>;

function makeC(body: any) {
    const json = vi.fn((payload: any, status?: number) => ({ payload, status: status ?? 200 }));
    return {
        req: {
            url: `http://localhost:3000${ROUTE}`,
            raw: new Request(`http://localhost:3000${ROUTE}`),
            json: async () => body,
            param: () => undefined,
        },
        json,
    };
}

type SecurityMode =
    | { kind: 'rows'; rows: Array<Record<string, unknown>> }
    | { kind: 'throws'; message: string }
    | { kind: 'absent' }
    | { kind: 'no-listing' };

async function mount(dir: string, mode: SecurityMode) {
    const routes = new Map<string, Handler>();
    const rawApp = {
        get: (p: string, h: Handler) => routes.set(`GET ${p}`, h),
        post: (p: string, h: Handler) => routes.set(`POST ${p}`, h),
        delete: (p: string, h: Handler) => routes.set(`DELETE ${p}`, h),
    };
    const hooks = new Map<string, any>();
    const listAudienceBindingSuggestions = vi.fn(async (_ctx: unknown, _filter: unknown) => {
        if (mode.kind === 'throws') throw new Error(mode.message);
        return { suggestions: mode.kind === 'rows' ? mode.rows : [], synced: { created: 1, confirmedObserved: 0, pruned: 0 } };
    });
    const confirmAudienceBindingSuggestion = vi.fn(async () => { throw new Error('the install must never accept'); });
    const services: Record<string, any> = {
        manifest: { register: vi.fn(async () => undefined) },
        auth: installerAuthService(INSTALLER),
        objectql: withInstallerGrants({
            syncSchemas: vi.fn(async () => undefined),
            manifests: new Map(),
            registry: { getAllPackages: () => [], getNamespaceOwners: () => [], getPackage: () => undefined },
        }, INSTALLER),
    };
    if (mode.kind === 'rows' || mode.kind === 'throws') {
        services.security = { listAudienceBindingSuggestions, confirmAudienceBindingSuggestion };
    } else if (mode.kind === 'no-listing') {
        services.security = { confirmAudienceBindingSuggestion };
    }
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const ctx = {
        hook: (e: string, h: any) => hooks.set(e, h),
        getService: (name: string) => {
            if (name === 'http-server') return { getRawApp: () => rawApp };
            const svc = services[name];
            if (svc === undefined) throw new Error(`no ${name}`);
            return svc;
        },
        logger,
    };
    const plugin = new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir });
    await plugin.start(ctx as any);
    await hooks.get('kernel:ready')?.();
    return {
        install: (body: unknown) => routes.get(`POST ${ROUTE}`)!(makeC(body)),
        listAudienceBindingSuggestions,
        confirmAudienceBindingSuggestion,
        logger,
    };
}

/** A package body with one permission set; `isDefault` decides whether it suggests anything. */
function body(isDefault: boolean): Record<string, unknown> {
    return {
        id: APP_ID,
        name: 'helpdesk',
        version: '1.0.0',
        namespace: 'helpdesk',
        permissions: [{
            name: SET,
            label: 'Helpdesk Agent',
            ...(isDefault ? { isDefault: true } : {}),
            objects: {},
        }],
    };
}

const pendingRow = (extra: Record<string, unknown> = {}) => ({
    id: 'sug_01pending',
    package_id: APP_ID,
    permission_set_name: SET,
    anchor: 'everyone',
    status: 'pending',
    deployment_decision: false,
    ...extra,
});

const PLAIN_NOTE = 'App is now available in this runtime. Refresh the console to see it in the app switcher.';
const warnLines = (logger: { warn: ReturnType<typeof vi.fn> }) =>
    logger.warn.mock.calls.map((call) => String(call[0])).filter((l) => l.includes('audience-binding suggestion listing'));

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mil-pending-suggestions-')); });
afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
});

describe('install-local — the pending Everyone suggestions the install leaves (`pendingSuggestions`)', () => {
    it('an install with an isDefault set names its pending suggestion, and where to accept it', async () => {
        const h = await mount(dir, { kind: 'rows', rows: [pendingRow()] });
        const res = await h.install({ manifest: body(true) });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);

        expect(h.listAudienceBindingSuggestions).toHaveBeenCalledTimes(1);
        expect(h.listAudienceBindingSuggestions).toHaveBeenCalledWith({ isSystem: true }, { status: 'pending', packageId: APP_ID });

        const pending = res.payload.data.pendingSuggestions;
        expect(pending).toHaveLength(1);
        expect(pending[0]).toMatchObject({
            rule: 'audience-binding-suggestion-pending',
            severity: 'warning',
            suggestionId: 'sug_01pending',
            packageId: APP_ID,
            permissionSet: SET,
            anchor: 'everyone',
            path: `permissions.${SET}`,
        });
        expect(pending[0].hint).toContain('/api/v1/security/suggested-bindings/sug_01pending/confirm');
        expect(pending[0].message).toContain(SET);
        expect(res.payload.data.note).not.toBe(PLAIN_NOTE);
        expect(res.payload.data.note).toContain('pendingSuggestions');
    });

    it('CONTROL: an install without an isDefault set never asks, and its answer lists nothing', async () => {
        const h = await mount(dir, { kind: 'rows', rows: [pendingRow()] });
        const res = await h.install({ manifest: body(false) });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.listAudienceBindingSuggestions).not.toHaveBeenCalled();
        expect(res.payload.data).not.toHaveProperty('pendingSuggestions');
        expect(res.payload.data.note).toBe(PLAIN_NOTE);
    });

    it.each([
        ['accepted', pendingRow({ status: 'confirmed', deployment_decision: true })],
        ['observed in the baseline', pendingRow({ status: 'confirmed' })],
        ['dismissed', pendingRow({ status: 'dismissed', deployment_decision: true })],
        ['on the guest anchor', pendingRow({ anchor: 'guest' })],
        ["another package's", pendingRow({ package_id: 'com.example.other' })],
    ])('a row %s is not named, and with nothing left the key is omitted', async (_label, row) => {
        const h = await mount(dir, { kind: 'rows', rows: [row] });
        const res = await h.install({ manifest: body(true) });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.listAudienceBindingSuggestions).toHaveBeenCalledTimes(1);
        expect(res.payload.data).not.toHaveProperty('pendingSuggestions');
        expect(res.payload.data.note).toBe(PLAIN_NOTE);
    });

    it.each([['no security service', { kind: 'absent' }], ['a security service without the listing', { kind: 'no-listing' }]] as const)(
        '%s: the key is omitted and the install stands',
        async (_label, mode) => {
            const h = await mount(dir, mode);
            const res = await h.install({ manifest: body(true) });
            expect(res.status, JSON.stringify(res.payload)).toBe(200);
            expect(res.payload.data).not.toHaveProperty('pendingSuggestions');
            expect(warnLines(h.logger)).toHaveLength(0);
        },
    );

    it('a listing that throws omits the key, the install stands, and one warn line names the cause', async () => {
        const h = await mount(dir, { kind: 'throws', message: 'no organization can own the record' });
        const res = await h.install({ manifest: body(true) });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(res.payload.data).not.toHaveProperty('pendingSuggestions');
        const lines = warnLines(h.logger);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain(APP_ID);
        expect(lines[0]).toContain('no organization can own the record');
    });

    it('the install accepts nothing: no acceptance verb of the security service is called', async () => {
        const h = await mount(dir, { kind: 'rows', rows: [pendingRow()] });
        const res = await h.install({ manifest: body(true) });
        expect(res.status, JSON.stringify(res.payload)).toBe(200);
        expect(h.confirmAudienceBindingSuggestion).not.toHaveBeenCalled();
    });
});
