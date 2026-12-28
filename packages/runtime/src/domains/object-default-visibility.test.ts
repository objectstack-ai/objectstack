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
import { SysMetadataCommitObject } from '@objectstack/metadata-core';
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
    engine.registry.registerObject(SysMetadataCommitObject as any, TEST_PACKAGE_ID);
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
    return { engine, protocol: p, dispatcher, call, rows, served, reconciled };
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

        const note = 'deals stay with their owners';
        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private', changeNote: note });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        // Each write leaves a history row, the draft's too, and each carries the note.
        const events = (await rig.protocol.historyMetaItem({ type: TYPE, name: OPPORTUNITY })).events as Array<{ op?: string; message?: string }>;
        expect(events.map((e) => [e.op, e.message])).toEqual([['create', undefined], ['update', note], ['create', note]]);

        const after = await rig.rows();
        const draft = after.find((r) => r.state === 'draft')!.body;
        // Every key the draft held is byte-identical; the key the door writes, and its `basedOn`, are added.
        const { sharingModel, basedOn, ...rest } = draft;
        expect(JSON.stringify(rest)).toBe(JSON.stringify(before));
        expect(sharingModel).toBe('private');
        expect(basedOn).toBe('4.0.0');
        // The draft was not published: the live row carries the key alone.
        const active = after.find((r) => r.state === 'active')!.body;
        expect(active).toEqual(expect.objectContaining({ extend: OPPORTUNITY, sharingModel: 'private' }));
        expect(active.fields).toBeUndefined();
        expect(Object.keys((rig.engine.registry.getObject(OPPORTUNITY) as any).fields)).not.toContain('region__c');
    }, 60_000);

    it('acceptance 7: a widening without the confirmation and a note writes nothing; with both, it saves and the history row carries the note', async () => {
        const rig = await boot();
        const fieldsOf = (res: any) => (res.response?.body?.error?.details?.fields ?? []).map((f: any) => `${f.field}:${f.code}`);
        const refused = await rig.call('PUT', '/crm_case', { sharingModel: 'public_read' });
        expect(refused.response?.status).toBe(400);
        expect(refused.response?.body?.error?.code).toBe('VALIDATION_FAILED');
        expect(fieldsOf(refused)).toEqual(['confirmWidening:required', 'changeNote:required']);
        expect(await rig.rows()).toEqual([]);
        expect(rig.served('crm_case')).toBe('private');

        // Confirmed, but no note (a blank one is none): refused naming the note alone, nothing written.
        for (const body of [{ sharingModel: 'public_read', confirmWidening: true }, { sharingModel: 'public_read', confirmWidening: true, changeNote: '  ' }]) {
            const noNote = await rig.call('PUT', '/crm_case', body);
            expect(noNote.response?.status).toBe(400);
            expect(noNote.response?.body?.error?.code).toBe('VALIDATION_FAILED');
            expect(fieldsOf(noNote)).toEqual(['changeNote:required']);
        }
        // A note with no confirmation is still refused naming the confirmation.
        const noConfirm = await rig.call('PUT', '/crm_case', { sharingModel: 'public_read', changeNote: 'support reads every case' });
        expect(fieldsOf(noConfirm)).toEqual(['confirmWidening:required']);
        const badNote = await rig.call('PUT', '/crm_case', { sharingModel: 'public_read', confirmWidening: true, changeNote: 42 });
        expect(badNote.response?.status).toBe(400);
        expect(fieldsOf(badNote)).toEqual(['changeNote:invalid_type']);
        expect(await rig.rows()).toEqual([]);
        expect(rig.served('crm_case')).toBe('private');

        const confirmed = await rig.call('PUT', '/crm_case', { sharingModel: 'public_read', confirmWidening: true, changeNote: 'support reads every case' });
        expect(confirmed.response?.status, JSON.stringify(confirmed.response?.body)).toBe(200);
        expect(rig.served('crm_case')).toBe('public_read');
        const events = (await rig.protocol.historyMetaItem({ type: TYPE, name: 'crm_case' })).events as Array<{ message?: string; actor?: string | null }>;
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ message: 'support reads every case' });
        // A tightening needs no confirmation.
        const tightened = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'public_read' });
        expect(tightened.response?.status).toBe(200);
    }, 60_000);

    it('[#46270] an "own company" value saves; a wider one says who may do more: see, or see and change', async () => {
        const rig = await boot();
        const narrower = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'public_read_company_write' });
        expect(narrower.response?.status, JSON.stringify(narrower.response?.body)).toBe(200);
        expect(rig.served(OPPORTUNITY)).toBe('public_read_company_write');

        for (const [sharingModel, words] of [['company_read', 'see its records'], ['company_read_write', 'see and change its records']] as const) {
            const refused = await rig.call('PUT', '/crm_case', { sharingModel });
            expect(refused.response?.status).toBe(400);
            expect(refused.response?.body?.error?.message).toContain(`more members will ${words}`);
        }
        expect(rig.served('crm_case')).toBe('private');
        const confirmed = await rig.call('PUT', '/crm_case', { sharingModel: 'company_read', confirmWidening: true, changeNote: 'the company reads its cases' });
        expect(confirmed.response?.status, JSON.stringify(confirmed.response?.body)).toBe(200);
        expect(rig.served('crm_case')).toBe('company_read');
    }, 60_000);

    it('[#46270] an object whose records name no company takes no "own company" value, and an unknown value is refused', async () => {
        const rig = await boot();
        for (const [object, sharingModel] of [['crm_region', 'public_read_company_write'], [LINE, 'company_read'], ['crm_case', 'company_write'], ['crm_case', true]] as const) {
            const res = await rig.call('PUT', `/${object}`, { sharingModel, confirmWidening: true, changeNote: 'x' });
            expect(res.response?.status, `${object} ${sharingModel}`).toBe(400);
        }
        expect(await rig.rows()).toEqual([]);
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

    it('[ADR-0168 D3] each write stamps the app\'s version as `basedOn` beside the key; it is no content, and goes with the key', async () => {
        const rig = await boot();
        await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect((await rig.rows())[0]!.body).toEqual({ extend: OPPORTUNITY, sharingModel: 'private', basedOn: '4.0.0' });

        // A row kept under an earlier version: the same value written again re-stamps it, and leaves a history row.
        await rig.protocol.saveMetaItem({
            type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'publish',
            item: { extend: OPPORTUNITY, sharingModel: 'private', basedOn: '3.9.0' },
        });
        expect((await rig.rows())[0]!.body.basedOn).toBe('3.9.0');
        const eventsBefore = (await rig.protocol.historyMetaItem({ type: TYPE, name: OPPORTUNITY })).events.length;
        const again = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(again.response?.status, JSON.stringify(again.response?.body)).toBe(200);
        expect((await rig.rows())[0]!.body).toMatchObject({ sharingModel: 'private', basedOn: '4.0.0' });
        expect((await rig.protocol.historyMetaItem({ type: TYPE, name: OPPORTUNITY })).events.length).toBe(eventsBefore + 1);
        // Already stamped with this version: nothing is written.
        await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect((await rig.protocol.historyMetaItem({ type: TYPE, name: OPPORTUNITY })).events.length).toBe(eventsBefore + 1);

        // Back to the app's value: the row held only its target, the key and `basedOn`, so it is deleted.
        await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'public_read_write' });
        expect(await rig.rows()).toEqual([]);

        // A row with content of its own keeps it; the key and `basedOn` come off together.
        await rig.call('PUT', '/crm_case', { sharingModel: 'public_read', confirmWidening: true, changeNote: 'support reads every case' });
        const withField = { ...(await rig.rows())[0]!.body, fields: { region__c: { type: 'text', label: 'Region' } } };
        await rig.protocol.saveMetaItem({ type: TYPE, name: 'crm_case', packageId: PAIR, mode: 'publish', item: withField });
        await rig.call('PUT', '/crm_case', { sharingModel: 'private' });
        const kept = (await rig.rows())[0]!.body;
        expect(kept.fields).toBeDefined();
        expect(kept.sharingModel).toBeUndefined();
        expect(kept.basedOn).toBeUndefined();
    }, 60_000);

    it('[#41804] 「保持」: `acknowledge: true` writes the stored value again under the app\'s version, a wider one with no new confirmation', async () => {
        const rig = await boot();
        const fieldsOf = (res: any) => (res.response?.body?.error?.details?.fields ?? []).map((f: any) => `${f.field}:${f.code}`);
        // Nothing stored: nothing to keep, nothing written.
        const nothing = await rig.call('PUT', '/crm_case', { acknowledge: true });
        expect(nothing.response?.status).toBe(400);
        expect(fieldsOf(nothing)).toEqual(['acknowledge:invalid_value']);
        expect(await rig.rows()).toEqual([]);

        // A wider value set under 3.9.0 (the app has since moved to 4.0.0).
        await rig.call('PUT', '/crm_case', { sharingModel: 'public_read', confirmWidening: true, changeNote: 'support reads every case' });
        await rig.protocol.saveMetaItem({
            type: TYPE, name: 'crm_case', packageId: PAIR, mode: 'publish',
            item: { extend: 'crm_case', sharingModel: 'public_read', basedOn: '3.9.0' },
        });
        // Not beside a value or a confirmation, and only `true`.
        for (const [body, field] of [
            [{ acknowledge: true, sharingModel: 'public_read' }, 'sharingModel:unknown_field'],
            [{ acknowledge: true, confirmWidening: true }, 'confirmWidening:unknown_field'],
            [{ acknowledge: false }, 'acknowledge:invalid_value'],
        ] as const) {
            const refused = await rig.call('PUT', '/crm_case', body);
            expect(refused.response?.status, JSON.stringify(body)).toBe(400);
            expect(fieldsOf(refused)).toEqual([field]);
        }
        expect((await rig.rows())[0]!.body.basedOn).toBe('3.9.0');

        const kept = await rig.call('PUT', '/crm_case', { acknowledge: true });
        expect(kept.response?.status, JSON.stringify(kept.response?.body)).toBe(200);
        expect(kept.response?.body?.data).toMatchObject({ object: 'crm_case', effective: 'public_read', adjusted: true, reconciledRules: null });
        expect((await rig.rows())[0]!.body).toEqual({ extend: 'crm_case', sharingModel: 'public_read', basedOn: '4.0.0' });
        expect(rig.served('crm_case')).toBe('public_read');
        const events = (await rig.protocol.historyMetaItem({ type: TYPE, name: 'crm_case' })).events as Array<{ message?: string }>;
        expect(events.at(-1)?.message).toBe("Default visibility of 'crm_case' kept as it is under the app's version 4.0.0.");
    }, 60_000);

    it('the door is the metadata door\'s: a caller without manage_metadata is refused before anything is read', async () => {
        const rig = await boot();
        const reads = [vi.spyOn(rig.engine, 'find'), vi.spyOn(rig.engine.registry, 'getObject'), vi.spyOn(rig.protocol, 'getMetaItem')];
        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' }, MEMBER());
        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(res.response?.body?.error?.message).toMatch(/^Saving /);
        const read = await rig.call('GET', '', undefined, MEMBER());
        expect(read.response?.status).toBe(403);
        expect(read.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        // [#42598] A refused read names the read, not a save the caller never asked for.
        expect(read.response?.body?.error?.message).toMatch(/^Reading .*default visibility/);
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

    it('[#39769] an object segment that is not valid percent-encoding is refused 400 naming the segment, nothing written', async () => {
        const rig = await boot();
        for (const [method, segment] of [['GET', '%E0%A4%A'], ['GET', '100%'], ['PUT', '%zz']] as const) {
            const res = await rig.call(method, `/${segment}`, method === 'PUT' ? { sharingModel: 'private' } : undefined);
            expect(res.response?.status, `${method} ${segment}`).toBe(400);
            expect(res.response?.body?.error, `${method} ${segment}`).toMatchObject({
                code: 'VALIDATION_ERROR', message: 'The object name in the path is not a valid URL-encoded segment.',
            });
        }
        expect(await rig.rows()).toEqual([]);
        // The control: valid encoding is decoded, and the authority is asked before the path is judged.
        const encoded = await rig.call('GET', `/${OPPORTUNITY.replace('_', '%5F')}`);
        expect(encoded.response?.status).toBe(200);
        expect(encoded.response?.body?.data?.object).toBe(OPPORTUNITY);
        expect((await rig.call('GET', '/%zz', undefined, MEMBER())).response?.status).toBe(403);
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

/**
 * [ADR-0168 D3.1, D5] Only the Setup door moves the value: the generic doors
 * (save, draft promotion, restore, delete, and the revert of the package
 * commit that created the row) refuse an `object_extension` body
 * whose `sharingModel` differs from the published row's, by omission too,
 * with the sentence naming Setup → Access overview, and write nothing. A body
 * carrying the key unchanged (Studio's round trip) passes. The judge is
 * `protocol-object-default-visibility-judge.ts` (`@objectstack/metadata-protocol`).
 */
describe('[ADR-0168 D3.1] the generic doors do not move an object\'s default visibility', () => {
    const FIELD = { region__c: { type: 'text', label: 'Region' } };

    /** The refusal every generic door answers: envelope, the key located, the sentence's two instructions. */
    async function expectRefused(write: () => Promise<unknown>, act: string) {
        let caught: any;
        try { await write(); } catch (e) { caught = e; }
        expect({ code: caught?.code, status: caught?.status }, String(caught?.message ?? caught)).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(caught.issues?.[0]?.path).toBe('sharingModel');
        expect(caught.message).toContain(act);
        expect(caught.message).toContain('Setup → Access overview');
        return caught as Error;
    }

    /** Setup sets the Opportunity to `private` over the app's `public_read_write`. */
    async function adjusted() {
        const rig = await boot();
        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        return rig;
    }

    const active = async (rig: Awaited<ReturnType<typeof boot>>) => (await rig.rows()).find((r) => r.state === 'active')?.body;
    const draft = async (rig: Awaited<ReturnType<typeof boot>>) => (await rig.rows()).find((r) => r.state === 'draft')?.body;

    it('save (publish): a body that leaves the key out, or changes it, is refused; nothing is written', async () => {
        const rig = await adjusted();
        const omitted = await expectRefused(() => rig.protocol.saveMetaItem({
            type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'publish', item: { extend: OPPORTUNITY, fields: FIELD },
        }), 'this save');
        expect(omitted.message).toContain("from 'private' to the app's default");
        expect(omitted.message).toContain('reload');
        await expectRefused(() => rig.protocol.saveMetaItem({
            type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'publish', item: { extend: OPPORTUNITY, sharingModel: 'public_read_write' },
        }), 'this save');
        // A tighter value is refused too: only the Setup door reconciles the sharing rules.
        const tighter = await boot();
        await tighter.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'public_read' });
        await expectRefused(() => tighter.protocol.saveMetaItem({
            type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'publish', item: { extend: OPPORTUNITY, sharingModel: 'private' },
        }), 'this save');
        expect(await active(rig)).toEqual(expect.objectContaining({ sharingModel: 'private' }));
        expect((await active(rig))?.fields).toBeUndefined();
        expect(rig.served(OPPORTUNITY)).toBe('private');
    }, 60_000);

    it('save through the HTTP metadata door: the same refusal reaches the caller as 400 VALIDATION_ERROR', async () => {
        const rig = await adjusted();
        const res: any = await rig.dispatcher.handleMetadata(`/${TYPE}/${OPPORTUNITY}`, ADMIN(), 'PUT',
            { extend: OPPORTUNITY, sharingModel: 'public_read_write' }, { package: PAIR });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(400);
        expect(res.response?.body?.error?.code).toBe('VALIDATION_ERROR');
        expect(res.response?.body?.error?.message).toContain('Setup → Access overview');
        expect(rig.served(OPPORTUNITY)).toBe('private');
    }, 60_000);

    it('save (draft): a draft is compared with the published row, so a stale buffer is refused at once; no draft is stored', async () => {
        const rig = await adjusted();
        await expectRefused(() => rig.protocol.saveMetaItem({
            type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'draft', item: { extend: OPPORTUNITY, fields: FIELD },
        }), 'this draft, once published,');
        expect(await draft(rig)).toBeUndefined();
    }, 60_000);

    it('Studio round trip: the row as read, with a field added and the key unchanged, saves as a draft and publishes', async () => {
        const rig = await adjusted();
        const read = await rig.protocol.getMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR });
        const asRead = Object.fromEntries(Object.entries(read.item as Record<string, unknown>).filter(([k]) => !k.startsWith('_')));
        expect(asRead.sharingModel).toBe('private');
        const studio = { ...asRead, fields: FIELD };
        await rig.protocol.saveMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'draft', item: studio });
        expect(await draft(rig)).toEqual(expect.objectContaining({ sharingModel: 'private', fields: FIELD }));
        await rig.protocol.publishMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR });
        await rig.protocol.saveMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'publish', item: studio });
        expect(await active(rig)).toEqual(expect.objectContaining({ sharingModel: 'private', fields: FIELD }));
        expect(rig.served(OPPORTUNITY)).toBe('private');
    }, 60_000);

    it('draft promotion: a pending draft whose value differs from the published row\'s is not published', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'draft', item: { extend: OPPORTUNITY, fields: FIELD } });
        // The Setup door writes the pending draft first; its published write fails here, so the draft alone holds the value.
        const save = rig.protocol.saveMetaItem.bind(rig.protocol);
        const spy = vi.spyOn(rig.protocol, 'saveMetaItem').mockImplementation(async (request: any) => {
            if (request.mode === 'publish') throw Object.assign(new Error('store unavailable'), { status: 503, code: 'SERVICE_UNAVAILABLE' });
            return save(request);
        });
        const failed = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        spy.mockRestore();
        expect(failed.response?.status).toBe(503);
        expect(await draft(rig)).toEqual(expect.objectContaining({ sharingModel: 'private', fields: FIELD }));
        expect(await active(rig)).toBeUndefined();

        await expectRefused(() => rig.protocol.publishMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR }), 'publishing this draft');
        expect(await active(rig)).toBeUndefined();
        expect(rig.served(OPPORTUNITY)).toBe('public_read_write');
    }, 60_000);

    it('restore: rolling back to a version written before Setup changed the value is refused', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'publish', item: { extend: OPPORTUNITY, fields: FIELD } });
        const before = (await rig.protocol.historyMetaItem({ type: TYPE, name: OPPORTUNITY })).events as Array<{ version?: number }>;
        const studioVersion = Math.max(...before.map((e) => e.version ?? 0));
        expect(studioVersion).toBeGreaterThan(0);
        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);
        await expectRefused(() => rig.protocol.rollbackMetaItem({ type: TYPE, name: OPPORTUNITY, toVersion: studioVersion }), 'restoring this version');
        expect(await active(rig)).toEqual(expect.objectContaining({ sharingModel: 'private', fields: FIELD }));
        expect(rig.served(OPPORTUNITY)).toBe('private');
    }, 60_000);

    it('delete: removing the published row that holds the value is refused; discarding a draft is not', async () => {
        const rig = await adjusted();
        await expectRefused(() => rig.protocol.deleteMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR, state: 'active' }), 'deleting this row');
        expect(await active(rig)).toEqual(expect.objectContaining({ sharingModel: 'private' }));
        expect(rig.served(OPPORTUNITY)).toBe('private');
        // A draft carrying the value unchanged is discarded freely: the published value does not move.
        await rig.protocol.saveMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'draft', item: { extend: OPPORTUNITY, sharingModel: 'private', fields: FIELD } });
        await rig.protocol.deleteMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR, state: 'draft' });
        expect(await draft(rig)).toBeUndefined();
    }, 60_000);

    /** The pair's drafts published as one package commit; its id. */
    async function committed(rig: Awaited<ReturnType<typeof boot>>, object: string): Promise<string> {
        await rig.protocol.saveMetaItem({ type: TYPE, name: object, packageId: PAIR, mode: 'draft', item: { extend: object, fields: FIELD } });
        const published = await rig.protocol.publishPackageDrafts({ packageId: PAIR });
        expect(published.success, JSON.stringify(published)).toBe(true);
        expect(published.commitId).toEqual(expect.any(String));
        return published.commitId as string;
    }

    it('revert: undoing the commit that created the row, after Setup changed the value, is refused into failed[]; the value stays', async () => {
        const rig = await boot();
        const commitId = await committed(rig, OPPORTUNITY);
        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);

        const revert = await rig.protocol.revertCommit({ commitId, packageId: PAIR, laterEdits: 'replace' });

        expect(revert.success).toBe(false);
        expect(revert.reverted).toEqual([]);
        expect(revert.failed).toEqual([expect.objectContaining({ name: OPPORTUNITY, code: 'VALIDATION_ERROR' })]);
        expect(revert.failed[0].error).toContain('reverting this commit');
        expect(revert.failed[0].error).toContain("from 'private' to the app's default");
        expect(revert.failed[0].error).toContain('Setup → Access overview');
        expect(await active(rig)).toEqual(expect.objectContaining({ sharingModel: 'private', fields: FIELD }));
        expect(rig.served(OPPORTUNITY)).toBe('private');
    }, 60_000);

    it('rollback to an earlier package commit reaches the same limb: the newer commit is not undone; the value stays', async () => {
        const rig = await boot();
        const earlier = await committed(rig, 'crm_case');
        await committed(rig, OPPORTUNITY);
        const res = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'private' });
        expect(res.response?.status, JSON.stringify(res.response?.body)).toBe(200);

        const rollback = await rig.protocol.rollbackToPackageCommit({ commitId: earlier, packageId: PAIR });

        expect(rollback.success).toBe(false);
        expect(rollback.failed).toHaveLength(1);
        expect(rollback.failed[0].error).toContain('Setup → Access overview');
        expect((await rig.rows()).find((r) => r.name === OPPORTUNITY && r.state === 'active')?.body)
            .toEqual(expect.objectContaining({ sharingModel: 'private', fields: FIELD }));
        expect(rig.served(OPPORTUNITY)).toBe('private');
    }, 60_000);

    it('CONTROL: undoing the commit that created a row carrying no value removes it, as before', async () => {
        const rig = await boot();
        const commitId = await committed(rig, OPPORTUNITY);
        const revert = await rig.protocol.revertCommit({ commitId, packageId: PAIR });
        expect(revert.failed, JSON.stringify(revert.failed)).toEqual([]);
        expect(revert.success).toBe(true);
        expect(revert.reverted).toEqual([expect.objectContaining({ name: OPPORTUNITY, action: 'removed' })]);
        expect(await active(rig)).toBeUndefined();
        expect(rig.served(OPPORTUNITY)).toBe('public_read_write');
    }, 60_000);

    it('CONTROL: the Setup door moves the value through the same doors — set, change, and back to the app\'s (row deleted)', async () => {
        const rig = await adjusted();
        await rig.protocol.saveMetaItem({ type: TYPE, name: OPPORTUNITY, packageId: PAIR, mode: 'draft', item: { extend: OPPORTUNITY, sharingModel: 'private', fields: FIELD } });
        const wider = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: 'public_read' });
        expect(wider.response?.status, JSON.stringify(wider.response?.body)).toBe(200);
        expect(await draft(rig)).toEqual(expect.objectContaining({ sharingModel: 'public_read', fields: FIELD }));
        expect(rig.served(OPPORTUNITY)).toBe('public_read');
        const back = await rig.call('PUT', `/${OPPORTUNITY}`, { sharingModel: null });
        expect(back.response?.status, JSON.stringify(back.response?.body)).toBe(200);
        expect(await active(rig)).toBeUndefined();
        expect(rig.served(OPPORTUNITY)).toBe('public_read_write');
    }, 60_000);
});

describe('the save and delete requests\' change note (`message`) on the generic item doors', () => {
    const FIELD = { region__c: { type: 'text', label: 'Region' } };
    const events = async (rig: Awaited<ReturnType<typeof boot>>) =>
        (await rig.protocol.historyMetaItem({ type: TYPE, name: OPPORTUNITY })).events as Array<{ op?: string; message?: string; actor?: string | null }>;

    it('without a note a save and a delete record none, as before; with one, each history row carries it', async () => {
        const rig = await boot();
        const at = { type: TYPE, name: OPPORTUNITY, packageId: PAIR };
        await rig.protocol.saveMetaItem({ ...at, mode: 'publish', item: { extend: OPPORTUNITY, fields: FIELD }, actor: 'usr_li' });
        await rig.protocol.deleteMetaItem({ ...at, state: 'active', actor: 'usr_li' });
        const plain = await events(rig);
        expect(plain).toHaveLength(2);
        expect(plain.map((e) => e.message)).toEqual([undefined, undefined]);

        await rig.protocol.saveMetaItem({ ...at, mode: 'publish', item: { extend: OPPORTUNITY, fields: FIELD }, actor: 'usr_wang', message: 'region column for the field team' });
        await rig.protocol.deleteMetaItem({ ...at, state: 'active', actor: 'usr_wang', message: 'region column retired' });
        const noted = (await events(rig)).slice(2);
        expect(noted.map((e) => e.message).sort()).toEqual(['region column for the field team', 'region column retired']);
        expect(noted.every((e) => e.actor === 'usr_wang')).toBe(true);
    }, 60_000);
});

describe('[#41804] the clearing request takes off a value the object no longer takes', () => {
    it('an object the app turned into a detail: null removes the stored value; any other value is still refused', async () => {
        const rig = await boot();
        const saved = await rig.call('PUT', '/crm_case', { sharingModel: 'public_read', confirmWidening: true, changeNote: 'support reads all cases' });
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        expect(await rig.rows()).toHaveLength(1);
        // The app's next version makes the case a detail of the opportunity: the stored value is inert.
        const manifest = baseManifest();
        rig.engine.registerApp({
            ...manifest, version: '4.1.0',
            objects: manifest.objects.map((o) => o.name !== 'crm_case' ? o : {
                ...o, sharingModel: 'controlled_by_parent',
                fields: { ...o.fields, opportunity: { name: 'opportunity', label: 'Opportunity', type: 'master_detail', reference: OPPORTUNITY, required: true } },
            }),
        } as any);
        const read = await rig.call('GET', '/crm_case');
        expect(read.response?.body?.data).toMatchObject({ adjustable: false, reason: 'controlled_by_parent' });

        const refused = await rig.call('PUT', '/crm_case', { sharingModel: 'private' });
        expect(refused.response?.status).toBe(400);
        expect(await rig.rows()).toHaveLength(1);
        // 「保持」 has nothing in force to keep: the value no longer applies. Refused naming `acknowledge`, nothing written.
        const rowsBefore = await rig.rows();
        const kept = await rig.call('PUT', '/crm_case', { acknowledge: true });
        expect(kept.response?.status, JSON.stringify(kept.response?.body)).toBe(400);
        expect(kept.response?.body?.error?.details?.fields?.[0]?.field).toBe('acknowledge');
        expect(await rig.rows()).toEqual(rowsBefore);

        const cleared = await rig.call('PUT', '/crm_case', { sharingModel: null, changeNote: 'the case follows its opportunity now' });
        expect(cleared.response?.status, JSON.stringify(cleared.response?.body)).toBe(200);
        expect(await rig.rows()).toEqual([]);

        // Nothing stored any more: the clearing request is refused like any other.
        expect((await rig.call('PUT', '/crm_case', { sharingModel: null })).response?.status).toBe(400);
    }, 60_000);
});
