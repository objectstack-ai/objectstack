// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43648] The operation a save records in `sys_metadata_history`: `create`
 * only for an item that did not exist, `update` for an edit, also when the
 * edit is the first row of its own.
 *
 * FROM (`main` 0bee510e): `put` answered `create` whenever the row it writes
 * was missing. Publishing removes the draft row, so every edit after a publish
 * was stored as a creation, and so was the first edit of an item an app ships.
 *
 * The real engine, registry and protocol over an in-memory store.
 */

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

const SHIPPER = 'com.acme.mail';
const OWN = 'com.acme.own';

/** In-memory driver, copied from `environment-overlay-five-types.test.ts`; equality-only WHERE. */
function makeMemoryDriver(stores: Map<string, Map<string, Record<string, unknown>>>) {
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    // `$and` / `$or` are conjoined WITH their sibling keys, the way a real
    // driver ANDs them.
    const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
        if (!where || typeof where !== 'object') return true;
        for (const [k, v] of Object.entries(where)) {
            if (k === '$and' && Array.isArray(v)) {
                if (!v.every((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k === '$or' && Array.isArray(v)) {
                if (!v.some((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k.startsWith('$')) continue;
            const rowVal = row[k];
            // [#24371] The by-name read's both-spellings `type: { $in: [...] }`.
            if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
                if (!(v as any).$in.includes(rowVal === undefined ? null : rowVal)) return false;
                continue;
            }
            const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
            const a = rowVal === undefined ? null : rowVal;
            const b = expected === undefined ? null : expected;
            if (a !== b) return false;
        }
        return true;
    };
    const driver: any = {
        name: 'memory', version: '0.0.0', supports: {} as any,
        async connect() {}, async disconnect() {}, async checkHealth() { return true; },
        async execute() { return null; },
        async find(object: string, ast: any) {
            const rows = Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
            // The caller's bound, after the filter, by presence (`check:objectql-double-limit`).
            return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
        },
        async findOne(object: string, ast: any) {
            for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(object: string, data: Record<string, unknown>) {
            // Unique across boots: a restart is a new driver over the same stores.
            const id = (data.id as string) ?? `r_${randomUUID()}`;
            const row = { ...data, id };
            storeFor(object).set(id, row);
            return row;
        },
        async update(object: string, id: string, data: Record<string, unknown>) {
            const s = storeFor(object);
            const cur = s.get(id);
            if (!cur) throw new Error(`not found: ${object}/${id}`);
            const updated = { ...cur, ...data, id };
            s.set(id, updated);
            return updated;
        },
        async upsert(object: string, data: Record<string, unknown>) {
            const id = data.id as string | undefined;
            if (id && storeFor(object).has(id)) return this.update(object, id, data);
            return this.create(object, data);
        },
        async delete(object: string, id: string) { return storeFor(object).delete(id); },
        async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
        async bulkCreate(object: string, rows: Record<string, unknown>[]) {
            return Promise.all(rows.map((r) => this.create(object, r)));
        },
        async bulkUpdate() { return []; }, async bulkDelete() {},
        async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
        async commit() {}, async rollback() {},
    };
    return driver;
}

const dashboard = (label: string, name = 'acmeown_board') => ({ name, label, widgets: [] });
const template = (name: string, locale: string, subject: string) => ({
    name, label: 'Welcome', locale, subject, bodyHtml: `<p>${subject}</p>`,
});

async function boot() {
    const stores = new Map<string, Map<string, Record<string, unknown>>>();
    const engine = new ObjectQL();
    engine.registerDriver(makeMemoryDriver(stores), true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    engine.registerApp({
        id: SHIPPER, name: 'acme_mail', version: '1.0.0', namespace: 'acmemail',
        dashboards: [dashboard('Shipped', 'acmemail_board')],
        emailTemplates: [template('acmemail.welcome', 'en-US', 'Shipped en'), template('acmemail.welcome', 'zh-CN', 'Shipped zh')],
    });
    engine.registry.installPackage({ id: OWN, name: 'acmeown', version: '1.0.0', namespace: 'acmeown', type: 'app' } as any, 'authored');
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_prod') as any;
    await protocol.loadMetaFromDb();
    const repo = protocol.getOverlayRepo();
    return {
        protocol,
        /** A write of a row that is not there yet, straight to the store. */
        async put(type: string, item: { name: string }, opts: Record<string, unknown> = {}) {
            const ref = { type, name: item.name, org: 'env' };
            return repo.put(ref, item, { parentVersion: null, actor: null, source: 'test', intent: 'runtime-only', packageId: null, ...opts });
        },
        /** The stored operations, oldest first. */
        operations: () => [...(stores.get('sys_metadata_history')?.values() ?? [])]
            .sort((a, b) => Number(a.event_seq) - Number(b.event_seq))
            .map((r) => r.operation_type),
    };
}

describe('[#43648] an item authored here', () => {
    it('is one create, then every edit is an update', async () => {
        const { protocol, operations } = await boot();
        const at = { type: 'dashboard', name: 'acmeown_board', packageId: OWN };
        const edit = (label: string) => protocol.saveMetaItem({ ...at, item: dashboard(label), mode: 'draft' });
        await edit('One');
        await protocol.publishMetaItem(at);
        await edit('Two');
        await edit('Three');
        await protocol.publishMetaItem(at);
        await edit('Four');
        expect(operations()).toEqual(['create', 'publish', 'update', 'update', 'publish', 'update']);
    });

    it('in no package: a draft of the published row is an update', async () => {
        const { protocol, put, operations } = await boot();
        await put('dashboard', dashboard('One'));
        await protocol.saveMetaItem({ type: 'dashboard', name: 'acmeown_board', item: dashboard('Two'), mode: 'draft' });
        expect(operations()).toEqual(['create', 'update']);
    });

    it('a package draft over the package-less published row it is served is an update', async () => {
        const { put, operations } = await boot();
        await put('dashboard', dashboard('One'));
        await put('dashboard', dashboard('Two'), { state: 'draft', packageId: OWN });
        expect(operations()).toEqual(['create', 'update']);
    });

    it('CONTROL: an item made again after it was deleted is a create', async () => {
        const { protocol, operations } = await boot();
        const at = { type: 'dashboard', name: 'acmeown_board', packageId: OWN };
        await protocol.saveMetaItem({ ...at, item: dashboard('One') });
        await protocol.deleteMetaItem(at);
        await protocol.saveMetaItem({ ...at, item: dashboard('Two'), mode: 'draft' });
        expect(operations()).toEqual(['create', 'delete', 'create']);
    });

    it('CONTROL: a published save of an item that exists only as a draft is a create', async () => {
        const { put, operations } = await boot();
        await put('dashboard', dashboard('One'), { state: 'draft' });
        await put('dashboard', dashboard('Two'));
        expect(operations()).toEqual(['create', 'create']);
    });
});

describe('[#43648] an item an app ships in code', () => {
    it.each(['draft', 'active'])('its first edit (%s) is an update', async (state) => {
        const { put, operations } = await boot();
        await put('dashboard', dashboard('Edited', 'acmemail_board'), { state, intent: 'override-artifact' });
        expect(operations()).toEqual(['update']);
    });

    it('customized in its customization package, every save is an update', async () => {
        const { protocol, operations } = await boot();
        await protocol.ensureCustomizationPackage({ basePackageId: SHIPPER });
        const at = { type: 'dashboard', name: 'acmemail_board', packageId: `${SHIPPER}.custom` };
        const edit = (label: string) => protocol.saveMetaItem({
            ...at, item: { ...dashboard(label, 'acmemail_board'), overrides: { package: SHIPPER, basedOn: '1.0.0' } }, mode: 'draft',
        });
        await edit('One');
        await protocol.publishMetaItem(at);
        await edit('Two');
        expect(operations()).toEqual(['update', 'publish', 'update']);
    });

    it('of a bundled type, a language the app ships is an update and one it does not is a create', async () => {
        const { put, operations } = await boot();
        const save = (locale: string) =>
            put('email_template', template('acmemail.welcome', locale, 'Edited'), { intent: 'override-artifact' });
        await save('en-US');
        await save('zh-CN');
        await save('fr-FR');
        expect(operations()).toEqual(['update', 'update', 'create']);
    });

    it('a new language of a published template is a create, and its next edit an update', async () => {
        const { put, operations } = await boot();
        const own = (locale: string, subject: string, state?: string) =>
            put('email_template', template('acmeown.notice', locale, subject), state ? { state } : {});
        await own('en-US', 'One');
        await own('fr-FR', 'Un', 'draft');
        await own('en-US', 'Two', 'draft');
        expect(operations()).toEqual(['create', 'create', 'update']);
    });
});
