// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1] The object default visibility door,
 * `GET` / `PUT /security/object-default-visibility[/:object]`.
 *
 * The business case: an administrator sets the vendor's Opportunity
 * (declared `public_read_write`) to `private`, from Setup. The value is stored
 * as the `sharingModel` of the object extension row of the app's paired
 * `.custom` package, served at once on every read of the object, and the
 * object's sharing rules are reconciled.
 *
 * ## The rig
 *
 * A REAL store and protocol, the rig of `meta-object-extension-item.test.ts`:
 * better-sqlite3 `:memory:` behind the real `ObjectQL` engine, the real
 * `sys_metadata*` objects, a real `ObjectStackProtocolImplementation` over its
 * `SchemaRegistry`, and the real `HttpDispatcher`. The base is a code package
 * registered through `registerApp`; the pair is installed through the
 * protocol's package door. The `sharingRules` service is a recorder: the door's
 * duty is to call it after the write (ADR-0168 M1); what the reconcile does is
 * `SharingRuleService#evaluateAllRulesForObject`'s, pinned in plugin-sharing.
 *
 * Refusals assert the envelope (`code` + `status`) and that no row was left.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { HttpDispatcher, type HttpProtocolContext } from '../http-dispatcher.js';
import { servedSharingModelOf } from './object-default-visibility.js';
import '@objectstack/metadata';

let home: string;
let priorHome: string | undefined;
beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-object-default-visibility-'));
    process.env.OS_HOME = home;
});
afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const TEST_PACKAGE_ID = 'objectstack-test';
const BASE = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const TYPE = 'object_extension';
const OPPORTUNITY = 'crm_opportunity';
const LINE = 'crm_opportunity_line_item';

const baseManifest = () => ({
    id: BASE,
    name: 'crm',
    version: '4.0.0',
    type: 'app',
    namespace: 'crm',
    objects: [
        {
            name: OPPORTUNITY, label: 'Opportunity', sharingModel: 'public_read_write',
            fields: { name: { name: 'name', label: 'Name', type: 'text' } },
        },
        {
            name: LINE, label: 'Line Item', sharingModel: 'controlled_by_parent',
            fields: {
                name: { name: 'name', label: 'Name', type: 'text' },
                opportunity: { name: 'opportunity', label: 'Opportunity', type: 'master_detail', reference: OPPORTUNITY, required: true },
            },
        },
        {
            name: 'crm_case', label: 'Case', sharingModel: 'private',
            fields: { name: { name: 'name', label: 'Name', type: 'text' } },
        },
        {
            name: 'crm_region', label: 'Region', ownership: 'org', sharingModel: 'public_read_write',
            fields: { name: { name: 'name', label: 'Name', type: 'text' } },
        },
        {
            name: 'crm_audit_entry', label: 'Audit entry', isSystem: true,
            fields: { name: { name: 'name', label: 'Name', type: 'text' } },
        },
    ],
});

const ADMIN = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: { userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata'] },
} as unknown as HttpProtocolContext);

const MEMBER = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: { userId: 'u_member', isSystem: false, systemPermissions: [] },
} as unknown as HttpProtocolContext);

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
    while (liveEngines.length) {
        try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
    }
});

async function boot(options: { pair?: boolean; tenancyPosture?: 'single' | 'isolated' | 'group' } = {}) {
    const engine = new ObjectQL();
    liveEngines.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    engine.registry.registerObject(SysMetadata as any, TEST_PACKAGE_ID);
    engine.registry.registerObject(SysMetadataHistoryObject as any, TEST_PACKAGE_ID);
    engine.registry.registerObject(SysMetadataAuditObject as any, TEST_PACKAGE_ID);
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    engine.registerApp(baseManifest());
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map());
    const p = protocol as any;
    if (options.pair !== false) {
        await p.installPackage({
            manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^4' } },
        });
    }
    const reconciled: string[] = [];
    const sharingRules = { evaluateAllRulesForObject: async (object: string) => { reconciled.push(object); return 2; } };
    const named: Record<string, unknown> = {
        protocol, objectql: engine, sharingRules,
        ...(options.tenancyPosture !== undefined ? { tenancy: { posture: options.tenancyPosture } } : {}),
    };
    const get = (name: string) => named[name] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) };
    const dispatcher = new HttpDispatcher(kernel);
    const call = (method: 'GET' | 'PUT', path: string, body?: unknown, ctx: HttpProtocolContext = ADMIN(), query: Record<string, unknown> = {}) =>
        dispatcher.handleSecurity(`/object-default-visibility${path}`, method, body, query, ctx);
    const rows = async () => ((await engine.find('sys_metadata', { where: { type: TYPE }, context: { isSystem: true } })) ?? [])
        .map((r: any) => ({
            name: r.name, package_id: r.package_id ?? null, state: r.state,
            body: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata,
        }));
    const served = (name: string) => servedSharingModelOf(engine.registry.getObject(name));
    return { engine, protocol: p, call, rows, served, reconciled };
}

describe('[ADR-0168 D3.1] the door sets an installed app\'s object default visibility', () => {
    it('acceptance 1: private over the app\'s public_read_write is served at once and read back adjusted', async () => {
        const rig = await boot();
        expect(rig.served(OPPORTUNITY)).toBe('public_read_write');

        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        expect(res.response?.body?.data).toMatchObject({
            object: OPPORTUNITY, effective: 'private', appDefault: 'public_read_write', adjusted: true, adjustable: true, package: PAIR,
        });
        // The sharing service reads the served object: owner-only from now on.
        expect(rig.served(OPPORTUNITY)).toBe('private');
        // Stored as the one key of the pair's extension row.
        const stored = await rig.rows();
        expect(stored).toHaveLength(1);
        expect(stored[0]).toMatchObject({ name: OPPORTUNITY, package_id: PAIR, state: 'active' });
        expect(stored[0]!.body).toMatchObject({ extend: OPPORTUNITY, sharingModel: 'private' });

        const read = await rig.call('GET', `/${OPPORTUNITY}`);
        expect(read.response?.body?.data).toMatchObject({ adjusted: true, appDefault: 'public_read_write', effective: 'private' });
        const list = await rig.call('GET', '');
        const entries = list.response?.body?.data?.objects as Array<Record<string, unknown>>;
        expect(entries.find((e) => e.object === OPPORTUNITY)).toMatchObject({ adjusted: true });
        expect(entries.find((e) => e.object === LINE)).toMatchObject({ adjustable: false, reason: 'controlled_by_parent' });
    }, 60_000);

    it('acceptance 5: the object\'s sharing rules are reconciled after the save', async () => {
        const rig = await boot();
        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(res.response?.status).toBe(200);
        expect(rig.reconciled).toEqual([OPPORTUNITY]);
        expect(res.response?.body?.data?.reconciledRules).toBe(2);
    }, 60_000);

    it('acceptance 2: a detail (naming its master), an owner-less object and a platform object are refused, nothing written', async () => {
        const rig = await boot();
        const detail = await rig.call('PUT', `/${LINE}`, { sharingModel: 'private' });
        expect(detail.response?.status).toBe(400);
        expect(detail.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(detail.response?.body?.error?.message).toContain(`its master 'Opportunity' (${OPPORTUNITY})`);

        const ownerless = await rig.call('PUT', '/crm_region', { sharingModel: 'private' });
        expect(ownerless.response?.status).toBe(400);
        expect(ownerless.response?.body?.error?.code).toBe('VALIDATION_ERROR');

        const platform = await rig.call('PUT', '/crm_audit_entry', { sharingModel: 'private' });
        expect(platform.response?.status).toBe(400);
        expect(platform.response?.body?.error?.code).toBe('VALIDATION_ERROR');

        expect(await rig.rows()).toEqual([]);
        expect(rig.reconciled).toEqual([]);
    }, 60_000);

    it('acceptance 4: disabling the pair serves the app\'s value; enabling it again serves the customer\'s', async () => {
        const rig = await boot();
        await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(rig.served(OPPORTUNITY)).toBe('private');
        rig.engine.registry.disablePackage(PAIR);
        expect(rig.served(OPPORTUNITY)).toBe('public_read_write');
        rig.engine.registry.enablePackage(PAIR);
        expect(rig.served(OPPORTUNITY)).toBe('private');
    }, 60_000);

    it('acceptance 6: a pending Studio draft of the row is kept, carries the key, and is not published', async () => {
        const rig = await boot();
        const studio = { extend: OPPORTUNITY, fields: { region__c: { type: 'text', label: 'Region' } } };
        await rig.protocol.saveMetaItem({ type: TYPE, name: OPPORTUNITY, item: studio, mode: 'draft', packageId: PAIR });
        const before = (await rig.rows()).find((r) => r.state === 'draft')!.body;

        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);

        const after = await rig.rows();
        const draft = after.find((r) => r.state === 'draft')!.body;
        // Every key the draft held is byte-identical; the one key the door writes is added.
        const { sharingModel, ...rest } = draft;
        expect(JSON.stringify(rest)).toBe(JSON.stringify(before));
        expect(sharingModel).toBe('private');
        // The draft was not published: the live row carries the key alone.
        const active = after.find((r) => r.state === 'active')!.body;
        expect(active).toEqual(expect.objectContaining({ extend: OPPORTUNITY, sharingModel: 'private' }));
        expect(active.fields).toBeUndefined();
        expect(Object.keys((rig.engine.registry.getObject(OPPORTUNITY) as any).fields)).not.toContain('region__c');
    }, 60_000);

    it('acceptance 7: a widening without the confirmation writes nothing; with it, it saves', async () => {
        const rig = await boot();
        const refused = await rig.call('PUT', '/crm_case', { sharingModel: 'public_read' });
        expect(refused.response?.status).toBe(400);
        expect(refused.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(JSON.stringify(refused.response?.body)).toContain('confirmWidening');
        expect(await rig.rows()).toEqual([]);
        expect(rig.served('crm_case')).toBe('private');

        const confirmed = await rig.call('PUT', '/crm_case', { sharingModel: 'public_read', confirmWidening: true });
        expect(confirmed.response?.status, JSON.stringify(confirmed.response?.body)).toBe(200);
        expect(rig.served('crm_case')).toBe('public_read');
        // A tightening needs no confirmation.
        const tightened = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'public_read' });
        expect(tightened.response?.status).toBe(200);
    }, 60_000);

    it('acceptance 8: a value equal to the app\'s is not stored, and an emptied row is deleted', async () => {
        const rig = await boot();
        const equal = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'public_read_write' });
        expect(equal.response?.status).toBe(200);
        expect(equal.response?.body?.data).toMatchObject({ adjusted: false });
        expect(await rig.rows()).toEqual([]);

        await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(await rig.rows()).toHaveLength(1);
        const back = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'public_read_write' });
        expect(back.response?.status, JSON.stringify(back.response?.body)).toBe(200);
        expect(back.response?.body?.data).toMatchObject({ adjusted: false, effective: 'public_read_write' });
        expect(await rig.rows()).toEqual([]);
        expect(rig.served(OPPORTUNITY)).toBe('public_read_write');
    }, 60_000);

    it('the door is the metadata door\'s: a caller without manage_metadata is refused before anything is read', async () => {
        const rig = await boot();
        const reads = [vi.spyOn(rig.engine, 'find'), vi.spyOn(rig.engine.registry, 'getObject'), vi.spyOn(rig.protocol, 'getMetaItem')];
        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' }, MEMBER());
        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        const read = await rig.call('GET', '', undefined, MEMBER());
        expect(read.response?.status).toBe(403);
        expect(read.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        for (const spy of reads) expect(spy).not.toHaveBeenCalled();
        for (const spy of reads) spy.mockRestore();
        expect(await rig.rows()).toEqual([]);
        expect(rig.reconciled).toEqual([]);
    }, 60_000);

    it('the walled catalog: under isolated or group, an organization administrator is refused 403, nothing read or written', async () => {
        for (const tenancyPosture of ['isolated', 'group'] as const) {
            const rig = await boot({ tenancyPosture });
            const reads = [vi.spyOn(rig.engine, 'find'), vi.spyOn(rig.engine.registry, 'getObject'), vi.spyOn(rig.protocol, 'getMetaItem')];
            const writes = [vi.spyOn(rig.protocol, 'saveMetaItem'), vi.spyOn(rig.protocol, 'deleteMetaItem')];
            // ADMIN holds manage_metadata, so the metadata verdict admits it: the wall is what refuses.
            const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
            expect(res.response?.status, tenancyPosture).toBe(403);
            expect(res.response?.body?.error?.code, tenancyPosture).toBe('PERMISSION_DENIED');
            expect(res.response?.body?.error?.message, tenancyPosture).toContain(`'${tenancyPosture}' tenancy posture`);
            const read = await rig.call('GET', `/${OPPORTUNITY}`);
            expect(read.response?.status, tenancyPosture).toBe(403);
            expect(read.response?.body?.error?.code, tenancyPosture).toBe('PERMISSION_DENIED');
            for (const spy of [...reads, ...writes]) expect(spy, tenancyPosture).not.toHaveBeenCalled();
            for (const spy of [...reads, ...writes]) spy.mockRestore();
            expect(await rig.rows(), tenancyPosture).toEqual([]);
            expect(rig.served(OPPORTUNITY), tenancyPosture).toBe('public_read_write');
            expect(rig.reconciled, tenancyPosture).toEqual([]);

            // The control: the platform operator passes the same wall and writes.
            const operator = {
                ...ADMIN(),
                executionContext: { ...ADMIN().executionContext, posture: 'PLATFORM_ADMIN' },
            } as unknown as HttpProtocolContext;
            const passed = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' }, operator);
            expect(passed.response?.status, `${tenancyPosture}: ${JSON.stringify(passed.response?.body)}`).toBe(200);
            expect(rig.served(OPPORTUNITY), tenancyPosture).toBe('private');
        }
    }, 60_000);

    it('no pair yet, on a protocol that cannot ensure one: a 501 in the request\'s language, nothing written', async () => {
        const rig = await boot({ pair: false });
        // An instance member shadowing the protocol's own: this host cannot ensure a customization package.
        rig.protocol.ensureCustomizationPackage = undefined;
        for (const [locale, headers] of [['en', {}], ['ja-JP', { 'accept-language': 'ja-JP,ja;q=0.9' }]] as const) {
            const ctx = { ...ADMIN(), request: { headers } } as unknown as HttpProtocolContext;
            const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' }, ctx);
            expect(res.response?.status, locale).toBe(501);
            expect(res.response?.body?.error?.code, locale).toBe('NOT_IMPLEMENTED');
            expect(res.response?.body?.error?.message, locale).toBe(
                BUILTIN_OPERATION_MESSAGES[locale].object_default_visibility_pair_unsupported
                    .replace('{{name}}', OPPORTUNITY).replace('{{packageId}}', BASE),
            );
            expect(res.response?.headers?.Vary, locale).toBe('Accept-Language');
        }
        expect(await rig.rows()).toEqual([]);
        expect(rig.served(OPPORTUNITY)).toBe('public_read_write');
        expect(rig.reconciled).toEqual([]);
    }, 60_000);

    it('the body and the query are closed', async () => {
        const rig = await boot();
        const extra = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private', note: 'x' });
        expect(extra.response?.status).toBe(400);
        expect(extra.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(JSON.stringify(extra.response?.body?.error)).toContain('unknown_field');
        const detail = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'controlled_by_parent' });
        expect(detail.response?.status).toBe(400);
        expect(detail.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(JSON.stringify(detail.response?.body?.error)).toContain('invalid_format');
        const query = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' }, ADMIN(), { expand: '1' });
        expect(query.response?.status).toBe(400);
        expect(query.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(query.response?.body?.error?.message).toContain('expand');
        expect(await rig.rows()).toEqual([]);
        expect(rig.served(OPPORTUNITY)).toBe('public_read_write');
    }, 60_000);
});
